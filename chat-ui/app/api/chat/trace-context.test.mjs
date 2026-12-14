import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { after, test } from 'node:test'
import { context, propagation, ROOT_CONTEXT, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import { traceFields, traceHeaders } from './trace-context.mjs'
import { delegateGuide, guideConfig } from './a2a-client.ts'
import { fetchChatCompletions } from './normalize-chat-stream.ts'

const manager = new AsyncLocalStorageContextManager().enable()
context.setGlobalContextManager(manager)
propagation.setGlobalPropagator(new W3CTraceContextPropagator())
after(() => manager.disable())

test('concurrent UI contexts reach model and A2A HTTP fixtures without mixing trace or credentials', async t => {
  const seen = []
  const event = result => `data: ${JSON.stringify({ jsonrpc: '2.0', id: 'fixture', result })}\n\n`
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part
    seen.push({ model: req.url === '/v1/chat/completions', trace: req.headers.traceparent,
      run: req.headers['x-demo-run-id'], baggage: req.headers.baggage,
      credential: req.headers['x-caller-key'] ?? req.headers.authorization, raw })
    if (req.url === '/v1/chat/completions') { res.setHeader('Content-Type', 'application/json'); res.end('{"synthetic":true}'); return }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end(event({ kind: 'task', id: 't1', status: { state: 'working' } })
      + event({ kind: 'artifact-update', taskId: 't1', artifact: { artifactId: 'a1', parts: [{ kind: 'text', text: 'synthetic aggregate' }] } })
      + event({ kind: 'status-update', taskId: 't1', status: { state: 'completed' } }))
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  const base = `http://127.0.0.1:${server.address().port}`
  const ids = ['a'.repeat(32), 'b'.repeat(32)]
  await Promise.all(ids.map((traceId, index) => context.with(trace.setSpan(ROOT_CONTEXT, trace.wrapSpanContext({
    traceId, spanId: String(index + 1).repeat(16), traceFlags: 1,
  })), async () => {
    await (await fetchChatCompletions(base + '/v1/chat/completions', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fixture-model', baggage: 'private=must-not-forward', traceparent: 'stale' },
      body: '{"model":"fixed-logical-model"}' })).json()
    const values = []
    for await (const value of delegateGuide({ baseURL: base, headers: { 'X-Caller-Key': 'fixture-a2a', baggage: 'private=must-not-forward' } },
      index ? 'insurance' : 'weather', 'synthetic question')) values.push(value)
    assert.equal(values.at(-1).answer, 'synthetic aggregate')
    assert.deepEqual(traceFields(), { trace_id: traceId, span_id: String(index + 1).repeat(16), run_id: traceId })
  })))
  assert.equal(seen.length, 4)
  for (const id of ids) {
    const own = seen.filter(request => request.run === id)
    assert.equal(own.length, 2)
    assert.ok(own.every(request => request.trace.split('-')[1] === id && request.baggage === undefined))
    assert.equal(own.find(request => request.model).credential, 'Bearer fixture-model')
    assert.equal(own.find(request => !request.model).credential, 'fixture-a2a')
    assert.ok(own.every(request => !request.raw.includes('fixture-model') && !request.raw.includes('fixture-a2a')))
  }
})

test('missing active trace creates no identity and removes stale caller trace/baggage values', () => {
  assert.deepEqual(traceFields(), {})
  const headers = traceHeaders('http://localhost', { headers: { traceparent: 'stale', tracestate: 'stale', baggage: 'private=value',
    'X-Demo-Run-ID': 'stale', 'X-Caller-Key': 'fixture' } })
  assert.equal(headers.get('X-Caller-Key'), 'fixture')
  for (const name of ['traceparent', 'tracestate', 'baggage', 'x-demo-run-id']) assert.equal(headers.get(name), null)
})

test('A2A credential configuration rejects reserved trace identity fields', () => {
  for (const header of ['traceparent', 'tracestate', 'baggage', 'X-Demo-Run-ID']) assert.throws(() => guideConfig({
    A2A_GATEWAY_BASE_URL: 'http://localhost', A2A_HEADERS_JSON: JSON.stringify({ [header]: 'stale' }),
  }))
})
