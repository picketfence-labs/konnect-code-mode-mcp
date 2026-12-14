import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createValidationTransport } from '../../../shared/runtime-controls.mjs'

function reply(patch = {}) {
  return new Response(JSON.stringify({ choices: [{ message: { content: 'synthetic' } }],
    usage: { prompt_tokens: 10, completion_tokens: 5 }, ...patch }), {
    headers: { 'content-type': 'application/json' },
  })
}

function fixture(t, fetchImpl = async () => reply()) {
  const directory = mkdtempSync(join(tmpdir(), 'e2e-cost-profile-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const events = []; let wire = 0
  const config = { role: 'probe', runId: 'a'.repeat(32), podUid: 'fixture-pod',
    grantFile: join(directory, 'grant.json'),
    endpoint: 'http://127.0.0.1:19000/e2e/llm/v1/chat/completions', model: 'e2e-chat',
    onAccounting: event => events.push(event), fetchImpl: (...args) => { wire++; return fetchImpl(...args) } }
  const budget = createValidationTransport(config)
  const arm = (patch = {}) => writeFileSync(config.grantFile,
    JSON.stringify({ ...budget.descriptor(), expires_at: Date.now() + 60000, ...patch }), { mode: 0o600 })
  const body = patch => JSON.stringify({ model: config.model,
    messages: [{ role: 'user', content: 'synthetic marker' }], max_tokens: 32, stream: false, ...patch })
  const request = (patch = {}) => budget.fetch(config.endpoint, { method: 'POST', body: body(patch) })
  return { budget, arm, request, config, events, wire: () => wire, body }
}

test('default accounting keeps the legacy event shape and Gemini rates', async t => {
  const f = fixture(t); f.arm()
  await f.request()
  const event = f.events[0]
  assert.equal(event.cost_usd, (10 * 0.75 + 5 * 3.75) / 1e6)
  assert.equal(event.reservation_usd,
    (Buffer.byteLength(f.body({})) * 2 * 0.75 + 32 * 3.75) / 1e6)
  assert.equal(Object.hasOwn(event, 'cost_profile'), false)
  assert.equal(Object.hasOwn(event, 'input_usd_per_million'), false)
  assert.equal(Object.hasOwn(event, 'output_usd_per_million'), false)
})

test('explicit Gemini and Opus profiles use exact configured reservation and settlement rates', async t => {
  for (const [name, inputRate, outputRate] of [
    ['gemini-flash', 0.75, 3.75],
    ['opus-5-5-ceiling', 5, 20],
  ]) {
    await t.test(name, async t => {
      const f = fixture(t, async () => reply({ cost_profile: 'model-response-must-not-select-price' }))
      f.arm({ cost_profile: name })
      await f.request()
      const event = f.events[0]
      assert.equal(event.cost_profile, name)
      assert.equal(event.input_usd_per_million, inputRate)
      assert.equal(event.output_usd_per_million, outputRate)
      assert.equal(event.reservation_usd,
        (Buffer.byteLength(f.body({})) * 2 * inputRate + 32 * outputRate) / 1e6)
      assert.equal(event.cost_usd, (10 * inputRate + 5 * outputRate) / 1e6)
      assert.equal(f.budget.snapshot().spent_usd, event.cost_usd)
      assert.equal(f.budget.snapshot().reserved_usd, 0)
    })
  }
})

test('invalid profile values refuse before dispatch, attempt, or reservation', async t => {
  for (const value of ['Gemini-flash', 'unknown', 'toString', '__proto__', null, 1,
    ['gemini-flash'], {}]) {
    await t.test(String(value), async t => {
      const f = fixture(t); f.arm({ cost_profile: value })
      await assert.rejects(f.request(), /validation_not_armed/)
      assert.equal(f.wire(), 0)
      assert.equal(f.budget.snapshot().attempts, 0)
      assert.equal(f.budget.snapshot().reserved_usd, 0)
      assert.equal(f.events.length, 0)
    })
  }
})

test('changing the grant profile in flight does not change the accepted request rates', async t => {
  let started, release
  const dispatched = new Promise(resolve => { started = resolve })
  const f = fixture(t, async (_input, init) => {
    started(init.body)
    await new Promise(resolve => { release = resolve })
    return reply()
  })
  f.arm({ cost_profile: 'gemini-flash' })
  const first = f.request()
  const body = await dispatched
  f.arm({ cost_profile: 'opus-5-5-ceiling' })
  release()
  await first
  const event = f.events[0]
  assert.equal(event.cost_profile, 'gemini-flash')
  assert.equal(event.input_usd_per_million, 0.75)
  assert.equal(event.output_usd_per_million, 3.75)
  assert.equal(event.reservation_usd, (Buffer.byteLength(body) * 2 * 0.75 + 32 * 3.75) / 1e6)
  assert.equal(event.cost_usd, (10 * 0.75 + 5 * 3.75) / 1e6)
})

test('a rejected concurrent dispatch cannot mutate the accepted profile', async t => {
  let started, release
  const dispatched = new Promise(resolve => { started = resolve })
  const f = fixture(t, async () => {
    started()
    await new Promise(resolve => { release = resolve })
    return reply()
  })
  f.arm({ cost_profile: 'opus-5-5-ceiling' })
  const first = f.request()
  await dispatched
  f.arm({ cost_profile: 'gemini-flash' })
  await assert.rejects(f.request(), /validation_request_limit/)
  release()
  await first
  assert.equal(f.events.length, 1)
  assert.equal(f.events[0].cost_profile, 'opus-5-5-ceiling')
  assert.equal(f.events[0].input_usd_per_million, 5)
  assert.equal(f.events[0].output_usd_per_million, 20)
  assert.equal(f.events[0].cost_usd, (10 * 5 + 5 * 20) / 1e6)
})

test('unknown usage retains the captured profile reservation and stops future dispatch', async t => {
  const f = fixture(t, async () => reply({ usage: null }))
  f.arm({ cost_profile: 'opus-5-5-ceiling' })
  await assert.rejects(f.request(), { message: 'validation_send_stopped' })
  const event = f.events[0]
  assert.equal(event.outcome, 'usage_unknown')
  assert.equal(event.usage_known, false)
  assert.equal(event.cost_profile, 'opus-5-5-ceiling')
  assert.equal(event.input_usd_per_million, 5)
  assert.equal(event.output_usd_per_million, 20)
  assert.equal(event.reservation_usd, (Buffer.byteLength(f.body({})) * 2 * 5 + 32 * 20) / 1e6)
  assert.equal(f.budget.snapshot().reserved_usd, event.reservation_usd)
  assert.equal(f.budget.snapshot().stopped, true)
  await assert.rejects(f.request(), /validation_not_armed/)
  assert.equal(f.wire(), 1)
  assert.equal(f.events.length, 1)
})
