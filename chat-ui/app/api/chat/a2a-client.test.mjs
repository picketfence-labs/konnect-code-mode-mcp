import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import { delegateGuide, guideConfig } from './a2a-client.ts'

async function fixture(t, handle) {
  const server = http.createServer(handle)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  return { baseURL: `http://127.0.0.1:${server.address().port}`, headers: { 'X-E2E-Key': 'fixture-only' } }
}
async function body(req) { let value = ''; for await (const part of req) value += part; return JSON.parse(value) }
const event = value => `data: ${JSON.stringify({ jsonrpc: '2.0', id: 'fixture', result: value })}\n\n`
const task = { kind: 'task', id: 't1', status: { state: 'working' } }
const done = { kind: 'status-update', taskId: 't1', status: { state: 'completed' } }
const artifact = text => ({ kind: 'artifact-update', taskId: 't1', artifact: { artifactId: 'a1', parts: [{ kind: 'text', text }] } })

test('configuration rejects userinfo, query and reserved headers without returning secret values', () => {
  for (const env of [{}, { A2A_GATEWAY_BASE_URL: 'https://user:secret@example.com' },
    { A2A_GATEWAY_BASE_URL: 'https://example.com?key=secret' },
    { A2A_GATEWAY_BASE_URL: 'https://example.com', A2A_HEADERS_JSON: '{"Host":"another.example"}' }]) {
    assert.throws(() => guideConfig(env))
  }
  assert.deepEqual(guideConfig({ A2A_GATEWAY_BASE_URL: 'http://example.com///' }), { baseURL: 'http://example.com', headers: {} })
})

test('streams preliminary progress, accumulates fragmented artifacts and never sends caller keys in the body', async t => {
  const config = await fixture(t, async (req, res) => {
    assert.equal(req.url, '/e2e/agents/weather/a2a/jsonrpc')
    assert.equal(req.headers['a2a-version'], '0.3')
    assert.equal(req.headers['x-e2e-key'], 'fixture-only')
    const packet = await body(req)
    assert.equal(packet.method, 'message/stream')
    assert.equal(packet.params.message.parts[0].text, 'synthetic question')
    assert.ok(!JSON.stringify(packet).includes('fixture-only'))
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(event(task))
    const sse = event(artifact('aggregate ')) + event({ ...artifact('only'), append: true }) + event(done)
    setTimeout(() => { for (const part of [sse.slice(0, 27), sse.slice(27)]) res.write(part); res.end() }, 30)
  })
  const iterator = delegateGuide(config, 'weather', 'synthetic question')
  assert.equal((await iterator.next()).value.status, 'working')
  const values = []; for await (const value of iterator) values.push(value)
  assert.deepEqual(values, [{ guide: 'weather', status: 'completed', answer: 'aggregate only' }])
})

test('abort sends remote tasks/cancel with a fresh signal and verifies the canceled task', async t => {
  let canceled = 0
  const config = await fixture(t, async (req, res) => {
    const packet = await body(req)
    if (packet.method === 'tasks/cancel') {
      canceled++; assert.equal(packet.params.id, 't1')
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ result: { id: 't1', status: { state: 'canceled' } } }))
    } else { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(event(task)) }
  })
  const controller = new AbortController()
  const iterator = delegateGuide(config, 'insurance', 'synthetic', controller.signal)
  await iterator.next(); controller.abort()
  await assert.rejects(iterator.next())
  assert.equal(canceled, 1)
})

test('unconfirmed remote cancellation is reported rather than treated as cancellation success', async t => {
  const config = await fixture(t, async (req, res) => {
    const packet = await body(req)
    if (packet.method === 'tasks/cancel') { res.writeHead(503); res.end('{}') }
    else { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(event(task)) }
  })
  const iterator = delegateGuide(config, 'weather', 'synthetic')
  await iterator.next()
  await assert.rejects(iterator.return(), /guide_cancel_unconfirmed/)
})

test('failed tasks do not return a successful answer', async t => {
  const config = await fixture(t, async (req, res) => {
    const packet = await body(req)
    assert.equal(packet.method, 'message/stream')
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(event(task) + event({ kind: 'status-update', taskId: 't1', status: { state: 'failed' } }))
  })
  const values = []
  await assert.rejects(async () => { for await (const value of delegateGuide(config, 'insurance', 'synthetic')) values.push(value) }, /guide_unavailable/)
  assert.ok(values.every(value => value.status !== 'completed'))
})

test('abort rejects already-buffered events and still confirms remote cancellation', async t => {
  let canceled = 0
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const request = JSON.parse(init.body)
    if (request.method === 'tasks/cancel') {
      canceled++
      return Response.json({ result: { id: 't1', status: { state: 'canceled' } } })
    }
    return new Response(event(task) + event({ kind: 'status-update', taskId: 't1', status: { state: 'working' } }) + event(artifact('must not return')) + event(done),
      { headers: { 'content-type': 'text/event-stream' } })
  })
  const controller = new AbortController()
  const iterator = delegateGuide({ baseURL: 'http://fixture.invalid', headers: {} }, 'weather', 'canary', controller.signal)
  await iterator.next(); controller.abort()
  await assert.rejects(iterator.next(), /guide_request_aborted/)
  assert.equal(canceled, 1)
})
