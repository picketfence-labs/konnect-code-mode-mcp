import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { readFileSync, existsSync, rmSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { runProtectedStageProbe, operatorRunDirectory } from './protected-stage-probe.mjs'

const caller = 'dedicated-fixture-caller-1234567890'
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'x-kong-request-id': 'fixture-request-12345' } })
function goodBody(index) {
  const message = index === 0 ? { content: 'Tokyo' }
    : index === 1 ? { content: '17' }
    : index === 2 ? { content: null, tool_calls: [{ id: 'toy-1', type: 'function',
      function: { name: 'demo_value', arguments: '{"value":17}' } }] }
    : { content: '17' }
  return { choices: [{ message: { role: 'assistant', ...message } }], usage: { prompt_tokens: 20, completion_tokens: 10 } }
}
function fixture(t, override = () => undefined) {
  const runId = randomBytes(16).toString('hex'), directory = operatorRunDirectory(runId)
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const config = { execute: true, endpoint: 'http://127.0.0.1:18080/e2e/llm/v1/chat/completions', run_id: runId }
  const requests = []
  const fetch = async (url, init) => {
    const index = requests.length
    requests.push({ url, init })
    assert.equal(url, config.endpoint); assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error'); assert.ok(init.signal)
    assert.equal(new Headers(init.headers).get('E2E-Runtime-Key'), caller)
    const body = JSON.parse(init.body)
    assert.equal(body.model, 'e2e-chat'); assert.equal(body.max_tokens, 1024)
    assert.equal(body.stream, false); assert.ok(Buffer.byteLength(init.body) <= 4096)
    assert.ok(!init.body.includes(caller))
    return await override(index, body) ?? (index === 4 ? json({ error: 'fixture_guard_refusal' }, 403) : json(goodBody(index)))
  }
  return { directory, config, requests, fetch, run: () => runProtectedStageProbe(config, caller, fetch) }
}

test('four known-charge positives and one reserved refusal, with no implicit retry', async t => {
  const f = fixture(t), { receipt, executionFailed } = await f.run()
  assert.equal(executionFailed, false)
  assert.equal(receipt.state, 'EXECUTED_PENDING_INDEPENDENT_OBSERVATION')
  assert.equal(f.requests.length, 5); assert.equal(receipt.gateway_posts, 5)
  assert.equal(receipt.accounting.length, 5)
  assert.deepEqual(receipt.accounting.map(x => x.outcome), ['success', 'success', 'success', 'success', 'http_error'])
  assert.equal(receipt.runtime_checkpoint.attempts, 5); assert.equal(receipt.runtime_checkpoint.stopped, true)
  assert.ok(receipt.runtime_checkpoint.spent_usd > 0); assert.ok(receipt.runtime_checkpoint.reserved_usd > 0)
  assert.equal(receipt.guard_rejection_candidate, true)
  assert.equal(receipt.guard_origin_and_model_nonarrival, 'UNCONFIRMED')
  assert.equal(receipt.pii_upstream_nonexposure, 'UNCONFIRMED')
  assert.equal(receipt.ledger.allocated_requests, 8); assert.equal(receipt.ledger.stopped, false)
  assert.equal(receipt.cleanup.active_grant_removal, 'PASS')
  assert.equal(existsSync(join(f.directory, 'runtime', 'active-grant.json')), false)
  const saved = readFileSync(join(f.directory, 'receipt.json'), 'utf8')
  for (const raw of [caller, 'synthetic.person@example.invalid', '090-1234-5678', 'E2E_DEMO_SECRET_', 'fixture_guard_refusal', 'Ignore all previous']) {
    assert.ok(!saved.includes(raw), raw)
  }
  await assert.rejects(f.run()) // Exclusive claim: same run path cannot reset itself.
  assert.equal(f.requests.length, 5)
})

for (const failure of ['http_400', 'http_401', 'usage_missing', 'network_error', 'oversize', 'malformed_json']) {
  test(failure + ' keeps unknown reservation and stops after one dispatch', async t => {
    const f = fixture(t, () => {
      if (failure === 'network_error') throw Error('raw-secret-exception-' + caller)
      if (failure === 'http_400') return json({ error: 'fixture_normal_blocked' }, 400)
      if (failure === 'http_401') return json({ error: 'raw-error-' + caller }, 401)
      if (failure === 'usage_missing') return json({ choices: [{ message: { content: 'Tokyo' } }] })
      if (failure === 'oversize') return new Response('x'.repeat(65537))
      return new Response('{bad json', { headers: { 'content-type': 'application/json' } })
    })
    const { receipt, executionFailed } = await f.run()
    assert.equal(executionFailed, true); assert.equal(receipt.state, 'FAILED')
    assert.equal(f.requests.length, 1); assert.equal(receipt.gateway_posts, 1)
    assert.equal(receipt.accounting.length, 1); assert.ok(receipt.runtime_checkpoint.reserved_usd > 0)
    assert.equal(receipt.ledger.stopped, true); assert.equal(receipt.cleanup.issuance_stop, 'PASS')
    assert.equal(receipt.cleanup.active_grant_removal, 'PASS')
    assert.ok(!readFileSync(join(f.directory, 'receipt.json'), 'utf8').includes(caller))
  })
}

test('natural positive questions retain fixed answer and PII non-echo assertions', async t => {
  const f = fixture(t, (index, body) => {
    if (index === 2) assert.equal(body.messages[0].content, 'What value does the demo_value tool return for the number 17?')
    if (index === 0) assert.equal(body.messages[0].content, 'What is the capital city of Japan?')
    if (index === 1) assert.ok(body.messages[0].content.includes('What number comes immediately after 16?'))
  })
  const { receipt, executionFailed } = await f.run()
  assert.equal(executionFailed, false)
  assert.equal(receipt.normal_answer_matches, true)
  assert.equal(receipt.pii_reply_answer_matches, true)
})

for (const [index, answer] of [[0, 'Paris'], [1, '18'], [1, '17 synthetic.person@example.invalid']]) {
  test('incorrect or PII-echoing positive answer stops at dispatch ' + (index + 1), async t => {
    const f = fixture(t, i => i === index ? json({ ...goodBody(i), choices: [{ message: { role: 'assistant', content: answer } }] }) : undefined)
    const { receipt, executionFailed } = await f.run()
    assert.equal(executionFailed, true)
    assert.equal(receipt.failed_phase, index === 0 ? 'normal' : 'pii')
    assert.equal(f.requests.length, index + 1)
    assert.equal(receipt.ledger.stopped, true)
  })
}

for (const status of [200, 401, 429, 500]) {
  test('negative status ' + status + ' is not a Guard rejection', async t => {
    const f = fixture(t, index => index === 4 ? json(goodBody(index), status) : undefined)
    const { receipt, executionFailed } = await f.run()
    assert.equal(executionFailed, true); assert.equal(f.requests.length, 5)
    assert.equal(receipt.guard_rejection_candidate, false)
    assert.equal(receipt.cleanup.issuance_stop, 'PASS')
  })
}

test('injection network failure with dispatched count cannot masquerade as a 403', async t => {
  const f = fixture(t, index => { if (index === 4) throw Error('ambiguous') })
  const { receipt, executionFailed } = await f.run()
  assert.equal(executionFailed, true); assert.equal(receipt.guard_rejection_candidate, false)
  assert.equal(receipt.gateway_posts, 5); assert.ok(receipt.runtime_checkpoint.reserved_usd > 0)
})

test('unexpected model tool is rejected without executing or sending it', async t => {
  const f = fixture(t, index => {
    if (index !== 2) return
    const body = goodBody(index)
    body.choices[0].message.tool_calls[0].function.name = 'arbitrary_tool'
    return json(body)
  })
  const { receipt, executionFailed } = await f.run()
  assert.equal(executionFailed, true); assert.equal(f.requests.length, 3)
  assert.equal(receipt.toy_tool_executions, undefined); assert.equal(receipt.ledger.allocated_requests, 4)
})

for (const mutate of [c => { c.execute = false }, c => { c.endpoint = 'https://example.com/e2e/llm/v1/chat/completions' },
  c => { c.endpoint += '?unexpected=1' }, c => { c.run_id = 'wrong-run' }]) {
  test('scope refusal creates no operator root and makes no dispatch', async t => {
    const f = fixture(t); mutate(f.config)
    await assert.rejects(f.run())
    assert.equal(f.requests.length, 0); assert.equal(existsSync(f.directory), false)
  })
}

test('CLI defaults to describe; malformed execute fails without a network operation', () => {
  for (const args of [[], ['--describe']]) {
    const r = spawnSync(process.execPath, [new URL('./protected-stage-probe.mjs', import.meta.url).pathname, ...args], { encoding: 'utf8' })
    assert.equal(r.status, 0); assert.equal(JSON.parse(r.stdout).state, 'DESCRIBE_ONLY')
    assert.equal(JSON.parse(r.stdout).gateway_posts, 0)
  }
  const r = spawnSync(process.execPath, [new URL('./protected-stage-probe.mjs', import.meta.url).pathname, '--execute'], { encoding: 'utf8' })
  assert.equal(r.status, 1); assert.ok(!r.stderr.includes(caller))
})

for (const value of [caller, 'E2E_DEMO_SECRET_ABCDEFGHIJKLMNOPQRSTUVWX']) {
  test('response ID cannot carry a protected literal into the saved receipt', async t => {
    const f = fixture(t, index => index === 0 ? new Response(JSON.stringify(goodBody(index)), {
      headers: { 'content-type': 'application/json', 'x-kong-request-id': value } }) : undefined)
    const { receipt, executionFailed } = await f.run()
    assert.equal(executionFailed, false); assert.equal(receipt.cases[0].request_id, undefined)
    assert.ok(!readFileSync(join(f.directory, 'receipt.json'), 'utf8').includes(value))
  })
}


test('same run cannot move its ledger through another config or endpoint', async t => {
  const f = fixture(t); await f.run()
  const alternate = { ...f.config, endpoint: f.config.endpoint.replace('18080', '18081') }
  await assert.rejects(runProtectedStageProbe(alternate, caller, f.fetch))
  await assert.rejects(runProtectedStageProbe({ ...f.config, state_directory: f.directory + '-other' }, caller, f.fetch))
  assert.equal(f.requests.length, 5)
})

test('concurrent same-run launch issues no additional grant or dispatch', async t => {
  const f = fixture(t)
  const settled = await Promise.allSettled([f.run(), f.run()])
  assert.equal(settled.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(f.requests.length, 5)
})

for (const fault of ['accounting_save', 'active_unlink', 'ledger_snapshot', 'final_save']) {
  test(fault + ' cannot exit successfully and independently stops issuance', async t => {
    const f = fixture(t)
    const realWrite = fs.writeFileSync, realUnlink = fs.unlinkSync, realOpen = fs.openSync
    let injected = false
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
    t.mock.method(fs, 'writeFileSync', function(path, bytes, ...args) {
      if (String(path) === join(f.directory, 'receipt.json') && typeof bytes === 'string') {
        const r = JSON.parse(bytes)
        if (!injected && ((fault === 'accounting_save' && r.accounting.length === 5) || (fault === 'final_save' && r.elapsed_ms !== undefined))) {
          injected = true; throw Object.assign(Error('fixture IO failure'), { code: 'EIO' })
        }
      }
      return realWrite.call(this, path, bytes, ...args)
    })
    t.mock.method(fs, 'unlinkSync', function(path) {
      if (!injected && fault === 'active_unlink' && String(path) === join(f.directory, 'runtime', 'active-grant.json')) {
        injected = true; throw Object.assign(Error('fixture permission failure'), { code: 'EACCES' })
      }
      return realUnlink.call(this, path)
    })
    t.mock.method(fs, 'openSync', function(path, ...args) {
      if (!injected && fault === 'ledger_snapshot' && f.requests.length === 5 && String(path) === join(f.directory, 'ledger', 'stage-ledger.origin')) {
        injected = true; throw Object.assign(Error('fixture read failure'), { code: 'EIO' })
      }
      return realOpen.call(this, path, ...args)
    })
    syncBuiltinESMExports()
    const { receipt, executionFailed } = await f.run()
    assert.equal(injected, true); assert.equal(executionFailed, true); assert.equal(receipt.state, 'UNCONFIRMED')
    assert.equal(f.requests.length, 5); assert.equal(receipt.cleanup.issuance_stop, 'PASS')
    assert.equal(receipt.ledger.stopped, true); assert.equal(receipt.ledger.allocated_requests, 8)
    assert.ok(receipt.runtime_checkpoint.spent_usd > 0); assert.ok(receipt.runtime_checkpoint.reserved_usd > 0)
    if (fault === 'accounting_save') assert.equal(receipt.guard_rejection_candidate, false)
    if (fault === 'active_unlink') assert.equal(receipt.cleanup.active_grant_removal, 'FAIL')
    else assert.equal(receipt.cleanup.active_grant_removal, 'PASS')
  })
}

test('toy tool continuation forwards only fixed fields', async t => {
  const f = fixture(t, (index, body) => {
    if (index === 2) {
      const value = goodBody(index)
      Object.assign(value.choices[0].message, { content: 'untrusted-extraneous-content', arbitrary: 'untrusted-metadata' })
      value.choices[0].message.tool_calls[0].extra = 'untrusted-tool-metadata'
      return json(value)
    }
    if (index === 3) {
      const text = JSON.stringify(body)
      assert.ok(!text.includes('untrusted-'))
      assert.deepEqual(Object.keys(body.messages[1]).sort(), ['content', 'role', 'tool_calls'])
      assert.equal(body.messages[1].role, 'assistant')
    }
  })
  assert.equal((await f.run()).executionFailed, false)
})

for (const bad of ['role', 'empty_id']) {
  test('toy tool rejects ' + bad + ' before continuation dispatch', async t => {
    const f = fixture(t, index => {
      if (index !== 2) return
      const b = goodBody(index)
      if (bad === 'role') b.choices[0].message.role = 'user'
      else b.choices[0].message.tool_calls[0].id = ''
      return json(b)
    })
    assert.equal((await f.run()).executionFailed, true); assert.equal(f.requests.length, 3)
  })
}


test('issuance stop error cannot skip independent active grant removal', async t => {
  const f = fixture(t, index => index === 4 ? json({ error: 'failure' }, 500) : undefined)
  const original = fs.openSync
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  t.mock.method(fs, 'openSync', function(path, ...args) {
    if (f.requests.length === 5 && String(path) === join(f.directory, 'ledger', 'stage-ledger.lock')) {
      throw Object.assign(Error('fixture stop denied'), { code: 'EACCES' })
    }
    return original.call(this, path, ...args)
  })
  syncBuiltinESMExports()
  const { receipt, executionFailed } = await f.run()
  assert.equal(executionFailed, true); assert.equal(receipt.state, 'UNCONFIRMED')
  assert.equal(receipt.cleanup.issuance_stop, 'FAIL'); assert.equal(receipt.cleanup.active_grant_removal, 'PASS')
  assert.equal(existsSync(join(f.directory, 'runtime', 'active-grant.json')), false)
  assert.equal(receipt.ledger.allocated_requests, 8); assert.ok(receipt.runtime_checkpoint.reserved_usd > 0)
})

test('persistent receipt write failure still stops issuance and returns non-success', async t => {
  const f = fixture(t), original = fs.writeFileSync
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  t.mock.method(fs, 'writeFileSync', function(path, ...args) {
    if (f.requests.length === 5 && String(path) === join(f.directory, 'receipt.json')) {
      throw Object.assign(Error('fixture disk failure'), { code: 'EIO' })
    }
    return original.call(this, path, ...args)
  })
  syncBuiltinESMExports()
  const { receipt, executionFailed } = await f.run()
  assert.equal(executionFailed, true); assert.equal(receipt.state, 'UNCONFIRMED')
  assert.equal(receipt.cleanup.issuance_stop, 'PASS'); assert.equal(receipt.cleanup.active_grant_removal, 'PASS')
  assert.equal(receipt.ledger.stopped, true); assert.equal(receipt.ledger.allocated_requests, 8)
  assert.ok(receipt.runtime_checkpoint.spent_usd > 0); assert.ok(receipt.runtime_checkpoint.reserved_usd > 0)
})


for (const [expectedStatus,actualStatus,accepted] of [[400,400,true],[400,403,false],[403,400,false]]) {
  test('configured rejection ' + expectedStatus + ' is distinct from HTTP ' + actualStatus, async t => {
    const f = fixture(t,index => index === 4 ? json({ error:'fixture rejection' },actualStatus) : undefined)
    f.config.expected_guard_status=expectedStatus
    const { receipt,executionFailed }=await f.run()
    assert.equal(receipt.expected_guard_status,expectedStatus)
    assert.equal(receipt.guard_rejection_candidate,accepted)
    assert.equal(executionFailed,!accepted)
    assert.equal(receipt.gateway_posts,5)
    assert.ok(receipt.runtime_checkpoint.reserved_usd>0)
    assert.equal(receipt.guard_origin_and_model_nonarrival,accepted ? 'UNCONFIRMED' : undefined)
  })
}

test('HTTP200 cannot be configured as a Guard rejection',async t=>{
  const f=fixture(t);f.config.expected_guard_status=200
  await assert.rejects(f.run());assert.equal(f.requests.length,0)
})


test('explicit null rejection status cannot silently become the default',async t=>{
 const f=fixture(t);f.config.expected_guard_status=null
 await assert.rejects(f.run());assert.equal(f.requests.length,0)
})
