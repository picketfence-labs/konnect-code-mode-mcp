import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createValidationTransport, createDelegationGate } from '../../../shared/runtime-controls.mjs'

function fixture(t, fetchImpl = async () => reply()) {
  const directory = mkdtempSync(join(tmpdir(), 'e2e-budget-fixture-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const grantFile = join(directory, 'grant.json')
  const config = { role: 'probe', runId: 'a'.repeat(32), podUid: 'fixture-pod', grantFile,
    endpoint: 'http://127.0.0.1:19000/e2e/llm/v1/chat/completions', model: 'e2e-chat', fetchImpl }
  const budget = createValidationTransport(config)
  const arm = (patch = {}) => writeFileSync(grantFile,
    JSON.stringify({ ...budget.descriptor(), expires_at: Date.now() + 60000, ...patch }), { mode: 0o600 })
  const request = (patch = {}) => budget.fetch(config.endpoint, { method: 'POST', body: JSON.stringify({
    model: 'e2e-chat', messages: [{ role: 'user', content: 'synthetic marker' }], max_tokens: 32, stream: false, ...patch }) })
  return { budget, arm, request, config }
}
function reply(patch = {}) {
  return new Response(JSON.stringify({ choices: [{ message: { content: 'synthetic' } }],
    usage: { prompt_tokens: 10, completion_tokens: 5 }, ...patch }), { headers: { 'content-type': 'application/json' } })
}

test('starts disarmed; a grant enables only this process and preserves the actual response', async t => {
  let wire = 0
  const f = fixture(t, async (_input, init) => { wire++; assert.equal(init.redirect, 'error'); return reply() })
  await assert.rejects(f.request(), /validation_not_armed/)
  assert.equal(wire, 0)
  f.arm()
  assert.equal((await (await f.request()).json()).choices[0].message.content, 'synthetic')
  assert.equal(wire, 1); assert.equal(f.budget.snapshot().attempts, 1)
  assert.equal(f.budget.snapshot().reserved_usd, 0)
  assert.ok(f.budget.snapshot().spent_usd > 0)
})

test('a process restart cannot reuse the old grant, even on the same Pod', async t => {
  let wire = 0
  const f = fixture(t, async () => { wire++; return reply() }); f.arm()
  const restarted = createValidationTransport(f.config)
  await assert.rejects(restarted.fetch(f.config.endpoint, { method: 'POST', body: '{}' }), /validation_not_armed/)
  assert.equal(wire, 0)
})

test('wrong Pod, expired grant, increased quota and unbounded expiry all reject before dispatch', async t => {
  let wire = 0
  const f = fixture(t, async () => { wire++; return reply() })
  for (const patch of [{ pod_uid: 'other-pod' }, { expires_at: Date.now() - 1 }, { max_requests: 96 },
    { expires_at: Date.now() + 3 * 3600000 }]) {
    f.arm(patch); await assert.rejects(f.request(), /validation_not_armed/)
  }
  assert.equal(wire, 0)
})

test('the ninth probe request never reaches the wire', async t => {
  let wire = 0
  const f = fixture(t, async () => { wire++; return reply() }); f.arm()
  for (let i = 0; i < 8; i++) await f.request()
  await assert.rejects(f.request(), /validation_request_limit/)
  assert.equal(wire, 8); assert.equal(f.budget.snapshot().attempts, 8)
})

test('concurrent attempts cannot consume the same final slot', async t => {
  let release, wire = 0
  const f = fixture(t, async () => { wire++; await new Promise(resolve => { release = resolve }); return reply() })
  f.arm()
  const first = f.request()
  await assert.rejects(f.request(), /validation_request_limit/)
  assert.equal(wire, 1); release(); await first
})

test('unknown usage and HTTP401 stop future dispatch without exposing private response text', async t => {
  for (const response of [reply({ usage: null }), new Response('PRIVATE_KEY_MUST_NOT_ESCAPE', { status: 401 })]) {
    let wire = 0
    const f = fixture(t, async () => { wire++; return response }); f.arm()
    await assert.rejects(f.request(), { message: 'validation_send_stopped' })
    await assert.rejects(f.request(), /validation_not_armed/)
    assert.equal(wire, 1); assert.equal(f.budget.snapshot().stopped, true)
    assert.ok(f.budget.snapshot().reserved_usd > 0)
    assert.ok(!JSON.stringify(f.budget.snapshot()).includes('PRIVATE_KEY'))
  }
})

test('model overrides, streaming, n>1, output/body overflow and redirects cannot expand the allowance', async t => {
  let wire = 0
  const f = fixture(t, async () => { wire++; return reply() }); f.arm()
  for (const patch of [{ model: 'opus-latest' }, { stream: true }, { n: 2 }, { max_tokens: 2049 },
    { messages: [{ role: 'user', content: 'x'.repeat(65536) }] }]) {
    await assert.rejects(f.request(patch), /invalid_validation_request/)
  }
  await assert.rejects(f.budget.fetch('http://127.0.0.1:19000/other', { method: 'POST', body: '{}' }), /invalid_validation_request/)
  assert.equal(wire, 0)
})

test('parallel Guide delegations serialize; a role cannot run twice', async () => {
  const gate = createDelegationGate(); const order = []
  async function* source(role) { order.push(role + ':start'); await new Promise(resolve => setTimeout(resolve, 5)); yield role; order.push(role + ':end') }
  const collect = async generator => { const items = []; for await (const item of generator) items.push(item); return items }
  const both = await Promise.all(['insurance', 'weather'].map(role => collect(gate.once(role, () => source(role)))))
  assert.deepEqual(both, [['insurance'], ['weather']])
  assert.deepEqual(order, ['insurance:start', 'insurance:end', 'weather:start', 'weather:end'])
  await assert.rejects(collect(gate.once('insurance', () => source('insurance'))), /guide_delegation_limit/)
})

test('a canceled queued delegation does not start its source', async () => {
  const gate = createDelegationGate(), controller = new AbortController(); let release, started = 0
  async function* first() { await new Promise(resolve => { release = resolve }); yield 'first' }
  async function* second() { started++; yield 'second' }
  const collect = async generator => { for await (const _item of generator) { /* Drain. */ } }
  const one = collect(gate.once('insurance', first))
  await new Promise(resolve => setImmediate(resolve))
  const two = collect(gate.once('weather', second, controller.signal)); controller.abort()
  await assert.rejects(two, /guide_delegation_aborted/)
  assert.equal(started, 0); release(); await one
})
