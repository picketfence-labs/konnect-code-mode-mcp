import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createGuideApp } from '../src/guide-app.mjs'

let base
let server
const calls = []
before(async () => {
  const { app } = createGuideApp({ role: 'insurance', baseUrl: 'http://127.0.0.1:19999/e2e/agents/insurance',
    runGuide: async ({ role, text, signal }) => {
      calls.push({ role, text })
      await delay(text === 'cancel' ? 1000 : 10, undefined, { signal })
      if (text === 'fail') throw new Error('SYNTH_PRIVATE_FAILURE_DETAIL')
      return 'synthetic:' + role + ':' + text
    } })
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
})
after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) })

function body(version, text, streaming = false) {
  return { jsonrpc: '2.0', id: randomUUID(), method: version === '0.3' ? (streaming ? 'message/stream' : 'message/send')
    : (streaming ? 'SendStreamingMessage' : 'SendMessage'),
    params: { message: { messageId: randomUUID(), role: version === '0.3' ? 'user' : 'ROLE_USER',
      parts: [version === '0.3' ? { kind: 'text', text } : { text, mediaType: 'text/plain' }] } } }
}

async function rpc(version, text, streaming = false) {
  const response = await fetch(base + '/a2a/jsonrpc', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'A2A-Version': version }, body: JSON.stringify(body(version, text, streaming)),
    signal: AbortSignal.timeout(5000) })
  assert.equal(response.status, 200)
  return response
}

test('legacy card default retains both explicit interface versions', async () => {
  const card = await (await fetch(base + '/.well-known/agent-card.json')).json()
  assert.equal(card.name, 'Insurance Guide')
  assert.equal(card.protocolVersion, '0.3')
  assert.equal(card.url, 'http://127.0.0.1:19999/e2e/agents/insurance/a2a/jsonrpc')
  assert.deepEqual(new Set(card.supportedInterfaces.map(i => i.protocolVersion)), new Set(['1.0', '0.3']))
})

test('v1 card and legacy well-known alias are discoverable', async () => {
  const modern = await (await fetch(base + '/.well-known/agent-card.json', { headers: { 'A2A-Version': '1.0' } })).json()
  const alias = await (await fetch(base + '/.well-known/agent.json')).json()
  assert.equal(modern.name, alias.name)
  assert.ok(modern.supportedInterfaces.some(i => i.protocolBinding === 'JSONRPC'))
})

for (const version of ['0.3', '1.0']) {
  test(version + ' buffered task uses the same business executor', async () => {
    const result = await (await rpc(version, 'contract-' + version)).json()
    assert.equal(result.error, undefined)
    assert.ok(JSON.stringify(result).includes('synthetic:insurance:contract-' + version))
    assert.ok(JSON.stringify(result).toLowerCase().includes('completed'))
    assert.ok(calls.some(c => c.text === 'contract-' + version))
  })
  test(version + ' stream publishes progress before artifact and completion', async () => {
    const response = await rpc(version, 'stream-' + version, true)
    assert.ok(response.headers.get('Content-Type').includes('text/event-stream'))
    const text = await response.text()
    const working = text.toLowerCase().indexOf('working')
    const artifact = text.indexOf('synthetic:insurance:stream-' + version)
    assert.ok(working >= 0 && artifact > working)
    assert.ok(text.toLowerCase().indexOf('completed') > artifact)
    assert.ok(text.toLowerCase().includes('completed'))
  })
}

test('executor failures return a fixed task failure without private details', async () => {
  const text = await (await rpc('0.3', 'fail')).text()
  assert.ok(text.toLowerCase().includes('failed'))
  assert.ok(text.includes('Guide execution failed'))
  assert.ok(!text.includes('SYNTH_PRIVATE_FAILURE_DETAIL'))
})

test('roles and advertised URLs fail closed on invalid configuration', () => {
  assert.throws(() => createGuideApp({ role: 'other', baseUrl: base, runGuide: async () => '' }))
  assert.throws(() => createGuideApp({ role: 'weather', baseUrl: 'https://user:synthetic@localhost', runGuide: async () => '' }))
  assert.throws(() => createGuideApp({ role: 'weather', baseUrl: 'http://localhost?token=synthetic', runGuide: async () => '' }))
  const { card } = createGuideApp({ role: 'weather', baseUrl: base, runGuide: async () => '' })
  assert.equal(card.name, 'Weather Guide')
})

test('legacy cancellation terminates an active streaming task', async () => {
  const response = await rpc('0.3', 'cancel', true)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let collected = ''
  let taskId
  while (!taskId) {
    const { value, done } = await reader.read()
    assert.equal(done, false)
    collected += decoder.decode(value, { stream: true })
    const events = collected.split('\n').filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5)))
    taskId = events.map(e => e.result).find(e => e?.kind === 'task')?.id
  }
  const cancelled = await fetch(base + '/a2a/jsonrpc', { method: 'POST', headers: { 'Content-Type': 'application/json', 'A2A-Version': '0.3' },
    body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'tasks/cancel', params: { id: taskId } }), signal: AbortSignal.timeout(5000) })
  assert.equal(cancelled.status, 200)
  assert.ok((await cancelled.text()).toLowerCase().includes('canceled'))
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    collected += decoder.decode(value, { stream: true })
  }
  assert.ok(collected.toLowerCase().includes('canceled'))
  assert.ok(!collected.includes('synthetic:insurance:cancel'))
})
