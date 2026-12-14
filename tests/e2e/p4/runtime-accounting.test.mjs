import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createValidationTransport } from '../../../shared/runtime-controls.mjs'

const privateText = 'PRIVATE_PAYLOAD_MUST_NOT_ESCAPE'
function reply(patch = {}) {
  return new Response(JSON.stringify({ choices: [{ message: { content: privateText } }],
    usage: { prompt_tokens: 10, completion_tokens: 5 }, ...patch }), {
    headers: { 'content-type': 'application/json', 'x-private': privateText },
  })
}
function fixture(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'e2e-accounting-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const events = [], receipts = []; let wire = 0
  const config = { role: 'probe', runId: 'a'.repeat(32), podUid: 'fixture-pod',
    grantFile: join(directory, 'grant.json'),
    endpoint: 'http://127.0.0.1:19000/e2e/llm/v1/chat/completions', model: 'e2e-chat',
    onReceipt: event => receipts.push(event), onAccounting: event => events.push(event), ...options }
  const send = config.fetchImpl ?? (async () => reply())
  const budget = createValidationTransport({ ...config, fetchImpl: (...args) => { wire++; return send(...args) } })
  const arm = (patch = {}) => writeFileSync(config.grantFile,
    JSON.stringify({ ...budget.descriptor(), expires_at: Date.now() + 60000, ...patch }), { mode: 0o600 })
  const request = (patch = {}, init = {}) => budget.fetch(config.endpoint, { method: 'POST', body: JSON.stringify({
    model: config.model, messages: [{ role: 'user', content: privateText }], max_tokens: 32, stream: false, ...patch }), ...init })
  return { events, receipts, budget, arm, request, wire: () => wire }
}
function terminal(f, outcome) {
  assert.equal(f.events.length, 1)
  const event = f.events[0]
  assert.equal(event.schema, 'e2e.validation-accounting/v1')
  assert.equal(event.outcome, outcome)
  assert.equal(event.attempt, 1)
  assert.equal(event.attempts, 1)
  assert.equal(event.instance_id, f.budget.descriptor().instance_id)
  assert.ok(event.reservation_usd > 0)
  assert.ok(Object.isFrozen(event))
  assert.deepEqual(Object.keys(event).sort(), ['schema', 'role', 'run_id', 'pod_uid', 'instance_id',
    'max_requests', 'max_usd', 'attempts', 'spent_usd', 'reserved_usd', 'stopped', 'attempt',
    'reservation_usd', 'outcome', 'http_status', 'usage_known', 'input_tokens', 'output_tokens', 'cost_usd'].sort())
  assert.ok(!JSON.stringify(event).includes(privateText))
  return event
}

test('success reports settled usage once before the legacy receipt and preserves the response', async t => {
  const order = []
  const f = fixture(t, { onAccounting: event => { f.events.push(event); order.push('accounting') },
    onReceipt: event => { f.receipts.push(event); order.push('receipt') } })
  f.arm()
  const response = await f.request()
  assert.equal((await response.json()).choices[0].message.content, privateText)
  const event = terminal(f, 'success')
  assert.deepEqual(order, ['accounting', 'receipt'])
  assert.equal(event.http_status, 200)
  assert.equal(event.usage_known, true)
  assert.equal(event.input_tokens, 10); assert.equal(event.output_tokens, 5)
  assert.equal(event.cost_usd, (10 * 0.75 + 5 * 3.75) / 1e6)
  assert.equal(event.spent_usd, event.cost_usd)
  assert.equal(event.reserved_usd, 0); assert.equal(event.stopped, false)
  assert.equal(f.receipts.length, 1)
})

test('HTTP failure, fetch rejection and abort after dispatch report unknown charge and retain reservation', async t => {
  for (const [outcome, send, status] of [
    ['http_error', async () => new Response(privateText, { status: 401 }), 401],
    ['transport_error', async () => { throw new Error(privateText) }, null],
    ['transport_error', async () => { throw new DOMException(privateText, 'AbortError') }, null],
  ]) {
    await t.test(outcome + ':' + status, async t => {
      const f = fixture(t, { fetchImpl: send }); f.arm()
      await assert.rejects(f.request(), { message: 'validation_send_stopped' })
      const event = terminal(f, outcome)
      assert.equal(event.http_status, status); assert.equal(event.usage_known, false)
      assert.equal(event.input_tokens, null); assert.equal(event.output_tokens, null); assert.equal(event.cost_usd, null)
      assert.equal(event.reserved_usd, event.reservation_usd)
      assert.equal(event.spent_usd, 0); assert.equal(event.stopped, true)
      await assert.rejects(f.request(), /validation_not_armed/)
      assert.equal(f.events.length, 1); assert.equal(f.wire(), 1); assert.equal(f.receipts.length, 0)
    })
  }
})

test('missing or invalid usage stays unknown and stops without a receipt', async t => {
  for (const usage of [undefined, null, {}, { prompt_tokens: -1, completion_tokens: 5 },
    { prompt_tokens: 10, completion_tokens: 33 }, { prompt_tokens: '10', completion_tokens: 5 }]) {
    const f = fixture(t, { fetchImpl: async () => reply({ usage }) }); f.arm()
    await assert.rejects(f.request(), { message: 'validation_send_stopped' })
    const event = terminal(f, 'usage_unknown')
    assert.equal(event.usage_known, false); assert.equal(event.cost_usd, null)
    assert.equal(event.reserved_usd, event.reservation_usd); assert.equal(f.receipts.length, 0)
  }
})

test('malformed response and body read failure produce one sanitized terminal event', async t => {
  for (const send of [
    async () => new Response(privateText, { headers: { 'content-type': 'text/plain' } }),
    async () => new Response(privateText, { headers: { 'content-type': 'application/json' } }),
    async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error(privateText)) } }),
      { headers: { 'content-type': 'application/json' } }),
  ]) {
    const f = fixture(t, { fetchImpl: send }); f.arm()
    await assert.rejects(f.request(), { message: 'validation_send_stopped' })
    const event = terminal(f, 'response_invalid')
    assert.equal(event.stopped, true); assert.equal(event.reserved_usd, event.reservation_usd)
  }
})

test('unexpected cost reports observed usage but does not release the failure reservation', async t => {
  const f = fixture(t, { fetchImpl: async () => reply({ usage: { prompt_tokens: 1000000, completion_tokens: 5 } }) })
  f.arm(); await assert.rejects(f.request(), { message: 'validation_send_stopped' })
  const event = terminal(f, 'cost_unexpected')
  assert.equal(event.usage_known, true); assert.ok(event.cost_usd > event.reservation_usd)
  assert.equal(event.spent_usd, 0); assert.equal(event.reserved_usd, event.reservation_usd)
})

test('accounting throw or rejection stops sends without hiding known spend or retrying notification', async t => {
  for (const fail of [() => { throw new Error(privateText) }, async () => { throw new Error(privateText) }]) {
    const f = fixture(t, { onAccounting: event => { f.events.push(event); return fail() } }); f.arm()
    await assert.rejects(f.request(), { message: 'validation_send_stopped' })
    terminal(f, 'success')
    assert.equal(f.budget.snapshot().stopped, true)
    assert.equal(f.budget.snapshot().reserved_usd, 0)
    assert.ok(f.budget.snapshot().spent_usd > 0)
    assert.equal(f.receipts.length, 0)
    await assert.rejects(f.request(), /validation_not_armed/)
    assert.equal(f.events.length, 1); assert.equal(f.wire(), 1)
  }
})

test('a failure of the accounting sink on an upstream error preserves the unknown reservation', async t => {
  const f = fixture(t, { fetchImpl: async () => { throw new Error(privateText) },
    onAccounting: async event => { f.events.push(event); throw new Error(privateText) } })
  f.arm(); await assert.rejects(f.request(), { message: 'validation_send_stopped' })
  const event = terminal(f, 'transport_error')
  assert.equal(f.budget.snapshot().reserved_usd, event.reservation_usd)
  assert.equal(f.budget.snapshot().stopped, true)
})

test('async accounting is awaited and keeps concurrent sends out until it settles', async t => {
  let release
  const f = fixture(t, { onAccounting: event => { f.events.push(event); return new Promise(resolve => { release = resolve }) } })
  f.arm(); let completed = false
  const first = f.request().then(response => { completed = true; return response })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(completed, false); assert.equal(f.receipts.length, 0)
  await assert.rejects(f.request(), /validation_request_limit/)
  assert.equal(f.events.length, 1); assert.equal(f.wire(), 1)
  release(); await first
  assert.equal(f.receipts.length, 1)
})

test('disarmed, invalid request and abort before dispatch emit no accounting events', async t => {
  const f = fixture(t)
  await assert.rejects(f.request(), /validation_not_armed/)
  f.arm()
  await assert.rejects(f.request({ model: 'other' }), /invalid_validation_request/)
  const controller = new AbortController(); controller.abort()
  await assert.rejects(f.request({}, { signal: controller.signal }))
  assert.equal(f.wire(), 0); assert.equal(f.events.length, 0); assert.equal(f.budget.snapshot().attempts, 0)
})

test('request limit emits eight distinct successful terminal events and no ninth event', async t => {
  const f = fixture(t); f.arm()
  for (let i = 0; i < 8; i++) await f.request()
  await assert.rejects(f.request(), /validation_request_limit/)
  assert.deepEqual(f.events.map(event => event.attempt), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(f.wire(), 8); assert.equal(f.receipts.length, 8)
})

test('cost allowance rejection is pre-dispatch and cannot create a phantom accounting event', async t => {
  const f = fixture(t, { fetchImpl: async (_input, init) => reply({
    usage: { prompt_tokens: Buffer.byteLength(init.body) * 2, completion_tokens: 2048 },
  }) }); f.arm()
  const body = { messages: [{ role: 'user', content: 'x'.repeat(65000) }], max_tokens: 2048 }
  for (let i = 0; i < 7; i++) await f.request(body)
  await assert.rejects(f.request(body), /validation_cost_limit/)
  assert.equal(f.wire(), 7); assert.equal(f.events.length, 7)
  assert.equal(f.budget.snapshot().attempts, 7); assert.equal(f.budget.snapshot().stopped, false)
})

test('omitting accounting preserves legacy success and best-effort onReceipt behavior', async t => {
  const f = fixture(t, { onAccounting: undefined, onReceipt: () => { throw new Error(privateText) } }); f.arm()
  assert.equal((await (await f.request()).json()).choices[0].message.content, privateText)
  assert.equal(f.budget.snapshot().stopped, false); assert.equal(f.events.length, 0)
})

test('entry Gateway request identity stays attached to the exact attempt including HTTP failure', async t => {
  const ids = ['12345678-1234-1234-1234-123456789ABC', 'd'.repeat(32)]
  let index = 0
  const f = fixture(t, { fetchImpl: async () => new Response(JSON.stringify({ model: 'gemini/gemini-3.8-flash',
    usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: index === 0 ? 200 : 503,
    headers: { 'content-type': 'application/json', 'x-kong-request-id': ids[index++] } }) })
  f.arm(); await f.request(); await assert.rejects(f.request(), /validation_send_stopped/)
  assert.deepEqual(f.events.map(event => [event.attempt, event.gateway_request_id]), [[1, ids[0].toLowerCase()], [2, ids[1]]])
  assert.equal(f.events[0].response_reported_model, 'gemini/gemini-3.8-flash')
  assert.equal(f.events[1].response_reported_model, undefined)
  assert.equal(f.events[1].usage_known, false); assert.ok(f.events[1].reserved_usd > 0)
})

test('unknown header/model strings and logical model echoes cannot enter accounting', async t => {
  for (const id of [privateText, '0'.repeat(32), '00000000-0000-0000-0000-000000000000', 'abc', 'a'.repeat(129)]) {
    const f = fixture(t, { fetchImpl: async () => new Response(JSON.stringify({ model: privateText,
      usage: { prompt_tokens: 10, completion_tokens: 5 } }), {
      headers: { 'content-type': 'application/json', 'x-kong-request-id': id, authorization: privateText },
    }) }); f.arm(); await f.request()
    assert.equal(f.events[0].gateway_request_id, undefined); assert.equal(f.events[0].response_reported_model, undefined)
    assert.ok(!JSON.stringify(f.events).includes(privateText))
  }
  const f = fixture(t, { fetchImpl: async () => reply({ model: 'e2e-chat' }) }); f.arm(); await f.request()
  assert.equal(f.events[0].response_reported_model, undefined)
})
