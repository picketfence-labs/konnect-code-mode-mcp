import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, mkdirSync, rmSync, readFileSync, writeFileSync, copyFileSync, chmodSync, statSync, existsSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { validationFromEnv } from '../../../shared/runtime-controls.mjs'
import { runtimeGrantRequest, createRuntimeStatePublisher } from '../../../shared/validation-runtime-state.mjs'
import { initializeStageLedger, issueStageGrant, stageLedgerSnapshot } from '../../../shared/validation-stage-ledger.mjs'

const RUN = 'a'.repeat(32), endpoint = 'http://127.0.0.1:18180/e2e/s0/llm/v1/chat/completions'
const init = { method: 'POST', body: JSON.stringify({ model: 'e2e-s0-chat', max_tokens: 32, messages: [{ role: 'user', content: 'synthetic' }] }) }
const ok = () => new Response(JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1 } }), { headers: { 'content-type': 'application/json' } })
function context(t, fetchImpl = async () => ok()) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'runtime-state-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'process'), ledger = join(root, 'ledger'), grantFile = join(directory, 'active-grant.json')
  mkdirSync(ledger, { mode: 0o700 }); initializeStageLedger({ directory: ledger, runId: RUN })
  const env = { E2E_VALIDATION_RUN_ID: RUN, POD_UID: 'pod-synthetic', E2E_VALIDATION_STAGE_LEDGER: '1',
    E2E_VALIDATION_STATE_DIRECTORY: directory, E2E_VALIDATION_GRANT_FILE: grantFile }
  const savedFetch = globalThis.fetch, savedLog = console.log, logs = []
  globalThis.fetch = fetchImpl; console.log = (...args) => logs.push(args.join(' '))
  t.after(() => { globalThis.fetch = savedFetch; console.log = savedLog })
  let current
  const create = (changes = {}, trace = () => ({})) => current = validationFromEnv({ ...env, ...changes }, 'probe', endpoint, 'e2e-s0-chat', trace)
  return { root, directory, ledger, grantFile, env, logs, create,
    handoff: nonce => current.runtimeHandoff(nonce),
    state: () => JSON.parse(readFileSync(join(directory, 'state.json'), 'utf8')) }
}
function issue(c, stage) {
  const nonce = randomUUID().replaceAll('-', '')
  const request = runtimeGrantRequest(c.handoff(nonce), nonce), source = join(c.ledger, 'grant-' + stage + '.json')
  issueStageGrant({ directory: c.ledger, runId: RUN, ...request, stage, grantFile: source, expiresAt: Date.now() + 60000 })
  copyFileSync(source, c.grantFile); chmodSync(c.grantFile, 0o600)
}

test('staged env publishes a private disarmed checkpoint, excluding unrelated input fields', t => {
  const c = context(t), b = c.create(), state = c.state()
  assert.deepEqual(state.descriptor, b.descriptor())
  assert.deepEqual(state.checkpoint, { attempts: 0, spent_usd: 0, reserved_usd: 0, stopped: false, stage: null })
  assert.equal(state.idle, true); assert.equal(state.sequence, 1)
  assert.equal(statSync(c.directory).mode & 0o777, 0o700)
  assert.equal(statSync(join(c.directory, 'state.json')).mode & 0o777, 0o600)
  assert.equal(existsSync(c.grantFile), false)
  assert.ok(!JSON.stringify(state).includes(endpoint))
  const publisher = createRuntimeStatePublisher(join(c.root, 'fixed-fields'))
  const selected = publisher({ ...b.descriptor(), secret: 'never-copy' }, { ...b.snapshot(), payload: 'never-copy' }, true)
  assert.ok(!JSON.stringify(selected).includes('never-copy'))
})

test('checkpoint is busy during a request and idle only after usage settles', async t => {
  let finish
  const c = context(t, () => new Promise(resolve => { finish = resolve })), b = c.create()
  issue(c, 'S1')
  const pending = b.fetch(endpoint, init)
  assert.equal(c.state().idle, false)
  assert.throws(() => b.runtimeHandoff(RUN), /validation_runtime_handoff_unavailable/)
  const sequence = c.state().sequence
  await assert.rejects(b.fetch(endpoint, init), /validation_request_limit/)
  assert.equal(c.state().idle, false)
  finish(ok()); await pending
  assert.equal(c.state().idle, true)
  assert.ok(c.state().sequence > sequence)
  assert.equal(c.state().checkpoint.attempts, 1)
  assert.equal(c.state().checkpoint.reserved_usd, 0)
})

test('operator uses the process checkpoint for a stage transition without resetting its instance or counters', async t => {
  const c = context(t), b = c.create(), instance = b.descriptor().instance_id
  issue(c, 'S1')
  for (let i = 0; i < 4; i++) await b.fetch(endpoint, init)
  assert.equal(c.state().checkpoint.stage, 'S1')
  issue(c, 'reserve'); await b.fetch(endpoint, init)
  assert.equal(c.state().checkpoint.attempts, 5)
  assert.equal(c.state().checkpoint.stage, 'reserve')
  assert.equal(c.state().descriptor.instance_id, instance)
  assert.equal(stageLedgerSnapshot({ directory: c.ledger, runId: RUN }).allocated_requests, 8)
})

test('staged terminal accounting includes failures without raw exceptions or arbitrary trace fields', async t => {
  const c = context(t, async () => { throw new Error('private-upstream-payload') })
  const b = c.create({}, () => ({ trace_id: 'b'.repeat(32), span_id: 'c'.repeat(16), raw: 'private-trace-value' }))
  issue(c, 'S1')
  await assert.rejects(b.fetch(endpoint, init), /validation_send_stopped/)
  const records = c.logs.map(line => JSON.parse(line))
  assert.equal(records.length, 1)
  assert.equal(records[0].event, 'validation_model_accounting')
  assert.equal(records[0].outcome, 'transport_error')
  assert.equal(records[0].usage_known, false)
  assert.equal(records[0].validation_run_id, RUN)
  assert.equal(records[0].trace_id, 'b'.repeat(32))
  assert.ok(!c.logs.join('').includes('private-'))
  assert.equal(c.state().idle, true); assert.equal(c.state().checkpoint.stopped, true)
  assert.ok(c.state().checkpoint.reserved_usd > 0)
  assert.throws(() => runtimeGrantRequest(c.state()))
})

test('checkpoint failure before dispatch latches stop and sends nothing', async t => {
  let calls = 0
  const c = context(t, async () => { calls++; return ok() }), b = c.create()
  issue(c, 'S1'); chmodSync(join(c.directory, 'state.json'), 0o644)
  await assert.rejects(b.fetch(endpoint, init), /validation_runtime_state_stopped/)
  assert.equal(calls, 0); assert.equal(b.snapshot().stopped, true)
  chmodSync(join(c.directory, 'state.json'), 0o600)
  await assert.rejects(b.fetch(endpoint, init), /validation_runtime_state_stopped/)
  assert.equal(calls, 0)
})

test('checkpoint failure after dispatch preserves known spend but prevents future sends', async t => {
  let c, calls = 0
  c = context(t, async () => { calls++; chmodSync(join(c.directory, 'state.json'), 0o644); return ok() })
  const b = c.create(); issue(c, 'S1')
  await assert.rejects(b.fetch(endpoint, init), /validation_runtime_state_stopped/)
  assert.equal(calls, 1); assert.equal(b.snapshot().stopped, true)
  assert.ok(b.snapshot().spent_usd > 0)
  assert.equal(b.snapshot().reserved_usd, 0)
  assert.equal(JSON.parse(c.logs[0]).outcome, 'success')
  await assert.rejects(b.fetch(endpoint, init), /validation_runtime_state_stopped/)
  assert.equal(calls, 1)
})

test('a process restart or symlink parent cannot reset the private state directory', t => {
  const c = context(t); c.create()
  const before = readFileSync(join(c.directory, 'state.json'))
  assert.throws(() => c.create(), /validation_runtime_state_stopped/)
  assert.deepEqual(readFileSync(join(c.directory, 'state.json')), before)
  const link = join(c.root, 'alias'); symlinkSync(c.root, link)
  assert.throws(() => c.create({ E2E_VALIDATION_STATE_DIRECTORY: join(link, 'other'),
    E2E_VALIDATION_GRANT_FILE: join(link, 'other', 'active-grant.json') }), /validation_runtime_state_stopped/)
  assert.equal(existsSync(join(c.root, 'other')), false)
})

test('state path and grant path must match before staged startup', t => {
  const c = context(t)
  for (const change of [{ E2E_VALIDATION_STATE_DIRECTORY: undefined }, { E2E_VALIDATION_STATE_DIRECTORY: './relative' },
    { E2E_VALIDATION_GRANT_FILE: join(c.root, 'elsewhere.json') }]) assert.throws(() => c.create(change), /invalid_validation_config/)
  assert.equal(existsSync(c.directory), false)
})

test('runtime envelope rejects busy, stopped, reserved, malformed and extra-field states', t => {
  const c = context(t); c.create(); const state = c.state()
  for (const changed of [{ ...state, idle: false }, { ...state, sequence: 0 }, { ...state, extra: true },
    { ...state, descriptor: { ...state.descriptor, schema: 'e2e.validation-grant/v1' } },
    { ...state, checkpoint: { ...state.checkpoint, reserved_usd: 1 } },
    { ...state, checkpoint: { ...state.checkpoint, stopped: true } }]) {
      const handoff = { schema: 'e2e.validation-runtime-handoff/v1', nonce: RUN, state: changed,
        state_sha256: createHash('sha256').update(JSON.stringify(changed)).digest('hex') }
      assert.throws(() => runtimeGrantRequest(handoff, RUN))
    }
  assert.throws(() => runtimeGrantRequest(state, RUN))
  const handoff = c.handoff(RUN)
  assert.throws(() => runtimeGrantRequest(handoff, 'b'.repeat(32)))
  assert.throws(() => runtimeGrantRequest({ ...handoff, state_sha256: '0'.repeat(64) }, RUN))
})

test('host CLI rejects a visible state file and accepts only the nonce-bound in-process handoff', t => {
  const c = context(t); const budget = c.create()
  const script = fileURLToPath(new URL('../../../scripts/e2e_p4_stage_grant.mjs', import.meta.url))
  const requestFile = join(c.root, 'handoff.json')
  const args = ['issue', '--directory', c.ledger, '--run-id', RUN, '--request-file', requestFile,
    '--handoff-nonce', RUN,
    '--grant-file', join(c.ledger, 'grant-cli.json'), '--stage', 'S1', '--expires-at', String(Date.now() + 60000), '--execute']
  const original = c.state()
  writeFileSync(requestFile, JSON.stringify(original), { mode: 0o600 })
  const refused = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  assert.equal(refused.status, 1)
  assert.equal(stageLedgerSnapshot({ directory: c.ledger, runId: RUN }).allocated_requests, 0)
  writeFileSync(requestFile, JSON.stringify({ descriptor: original.descriptor, checkpoint: original.checkpoint }))
  const downgraded = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  assert.equal(downgraded.status, 1)
  assert.equal(stageLedgerSnapshot({ directory: c.ledger, runId: RUN }).allocated_requests, 0)
  writeFileSync(requestFile, JSON.stringify(budget.runtimeHandoff(RUN)))
  const accepted = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr)
  assert.equal(JSON.parse(accepted.stdout).pod_writes, 0)
  assert.equal(stageLedgerSnapshot({ directory: c.ledger, runId: RUN }).allocated_requests, 4)
})

test('post-rename directory fsync failure cannot authorize host allocation from visible state', async t => {
  for (const outcome of ['success', 'unknown']) await t.test(outcome, async st => {
    let failDirectorySync = false, calls = 0
    const originalSync = fs.fsyncSync
    fs.fsyncSync = fd => {
      if (failDirectorySync && fs.fstatSync(fd).isDirectory()) throw Object.assign(new Error('private-sync-error'), { code: 'EIO' })
      return originalSync(fd)
    }
    syncBuiltinESMExports()
    const restore = () => { fs.fsyncSync = originalSync; syncBuiltinESMExports() }
    st.after(restore)
    const c = context(st, async () => {
      calls++
      if (calls === 4) {
        failDirectorySync = true
        if (outcome === 'unknown') throw new Error('private-network-error')
      }
      return ok()
    }), b = c.create()
    issue(c, 'S1')
    for (let i = 0; i < 3; i++) await b.fetch(endpoint, init)
    await assert.rejects(b.fetch(endpoint, init), /validation_runtime_state_stopped/)
    restore()
    const visible = c.state()
    assert.equal(visible.idle, true)
    assert.equal(visible.checkpoint.attempts, 4)
    assert.equal(visible.checkpoint.stopped, outcome === 'unknown')
    assert.ok(visible.checkpoint.spent_usd > 0)
    assert.equal(visible.checkpoint.reserved_usd > 0, outcome === 'unknown')
    assert.equal(b.snapshot().stopped, true)
    await assert.rejects(b.fetch(endpoint, init), /validation_runtime_state_stopped/)
    assert.equal(calls, 4)
    const nonce = randomUUID().replaceAll('-', '')
    assert.throws(() => b.runtimeHandoff(nonce), /validation_runtime_handoff_unavailable/)
    const script = fileURLToPath(new URL('../../../scripts/e2e_p4_stage_grant.mjs', import.meta.url))
    const issued = spawnSync(process.execPath, [script, 'issue', '--directory', c.ledger, '--run-id', RUN,
      '--request-file', join(c.directory, 'state.json'), '--handoff-nonce', nonce,
      '--grant-file', join(c.ledger, 'grant-reserve.json'), '--stage', 'reserve',
      '--expires-at', String(Date.now() + 60000), '--execute'], { encoding: 'utf8' })
    assert.equal(issued.status, 1)
    assert.equal(stageLedgerSnapshot({ directory: c.ledger, runId: RUN }).allocated_requests, 4)
    assert.equal(existsSync(join(c.ledger, 'grant-reserve.json')), false)
  })
})

test('trace acquisition failures cannot suppress the fixed terminal accounting event', async t => {
  for (const outcome of ['success', 'http_error']) await t.test(outcome, async st => {
    const c = context(st, async () => outcome === 'success' ? ok() : new Response('private-body', { status: 401 }))
    const trace = outcome === 'success' ? () => { throw new Error('private-trace-error') }
      : () => Object.defineProperty({}, 'trace_id', { get() { throw new Error('private-trace-property') } })
    const b = c.create({}, trace); issue(c, 'S1')
    if (outcome === 'success') await b.fetch(endpoint, init)
    else await assert.rejects(b.fetch(endpoint, init), /validation_send_stopped/)
    const events = c.logs.map(line => JSON.parse(line)).filter(event => event.event === 'validation_model_accounting')
    assert.equal(events.length, 1)
    assert.equal(events[0].outcome, outcome)
    assert.equal(events[0].validation_run_id, RUN)
    assert.equal(events[0].trace_id, undefined)
    assert.ok(!c.logs.join('').includes('private-'))
    assert.ok(outcome === 'success' ? b.snapshot().spent_usd > 0 : b.snapshot().reserved_usd > 0)
  })
})

test('legacy env keeps v1 receipt behavior and creates no staged state directory', async t => {
  const c = context(t); mkdirSync(c.directory, { mode: 0o700 })
  const b = c.create({ E2E_VALIDATION_STAGE_LEDGER: undefined, E2E_VALIDATION_STATE_DIRECTORY: undefined })
  writeFileSync(c.grantFile, JSON.stringify({ ...b.descriptor(), expires_at: Date.now() + 60000 }), { mode: 0o600 })
  await b.fetch(endpoint, init)
  assert.equal(b.descriptor().schema, 'e2e.validation-grant/v1')
  assert.equal(existsSync(join(c.directory, 'state.json')), false)
  assert.deepEqual(c.logs.map(line => JSON.parse(line).event), ['validation_model_usage'])
})
