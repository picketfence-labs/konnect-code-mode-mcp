import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import * as api from '@opentelemetry/api'
import { TracerProvider, BatchSpanProcessor } from '@opentelemetry/sdk-trace'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { bootstrapTelemetry } from '../../../../shared/telemetry.mjs'
import { delegateGuide } from './a2a-client.ts'

const deps = { api, TracerProvider, BatchSpanProcessor, AsyncLocalStorageContextManager,
  W3CTraceContextPropagator, OTLPTraceExporter, resourceFromAttributes }
const event = result => `data: ${JSON.stringify({ result })}\n\n`

test('A2A exports a client child through streaming completion, cancellation and cancellation failure', async t => {
  const packets = [], requests = []
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part
    const packet = JSON.parse(raw)
    if (req.url === '/v1/traces') {
      packets.push(packet); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); return
    }
    requests.push({ traceparent: req.headers.traceparent, run: req.headers['x-demo-run-id'], method: packet.method })
    if (packet.method === 'tasks/cancel') {
      res.writeHead(cancelFails ? 503 : 200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ result: { id: 't1', status: { state: 'canceled' } } })); return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(event({ kind: 'task', id: 't1', status: { state: 'working' } }))
    if (complete) res.end(event({ kind: 'artifact-update', taskId: 't1', artifact: {
      artifactId: 'a1', parts: [{ kind: 'text', text: 'PRIVATE_SYNTHETIC_ANSWER' }],
    } }) + event({ kind: 'status-update', taskId: 't1', status: { state: 'completed' } }))
  })
  let complete = true, cancelFails = false
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  const baseURL = `http://127.0.0.1:${server.address().port}`
  const telemetry = bootstrapTelemetry({ E2E_OTEL_ENABLED: 'true', E2E_OTLP_TRACES_URL: `${baseURL}/v1/traces` }, 'chat-ui', deps)
  t.after(() => telemetry.shutdown())
  const traceId = 'a'.repeat(32)
  const response = await telemetry.request(new Request('http://localhost/chat-ui/api/chat', {
    headers: { traceparent: `00-${traceId}-${'b'.repeat(16)}-01` },
  }), async () => {
    const parentId = api.trace.getSpan(api.context.active()).spanContext().spanId
    const config = { baseURL, headers: { 'X-E2E-Key': 'PRIVATE_SYNTHETIC_KEY' } }
    const values = []
    for await (const value of delegateGuide(config, 'weather', 'PRIVATE_SYNTHETIC_QUESTION')) {
      values.push(value)
      assert.equal(api.trace.getSpan(api.context.active()).spanContext().spanId, parentId)
    }
    assert.equal(values.at(-1).answer, 'PRIVATE_SYNTHETIC_ANSWER')
    complete = false
    for (const failure of [false, true]) {
      cancelFails = failure
      const controller = new AbortController()
      const iterator = delegateGuide(config, 'insurance', 'PRIVATE_SYNTHETIC_QUESTION', controller.signal)
      await iterator.next(); controller.abort()
      await assert.rejects(iterator.next(), failure ? /guide_cancel_unconfirmed/ : /guide_request_aborted/)
      assert.equal(api.trace.getSpan(api.context.active()).spanContext().spanId, parentId)
    }
    cancelFails = false
    const returned = delegateGuide(config, 'weather', 'PRIVATE_SYNTHETIC_QUESTION')
    await returned.next()
    assert.equal((await returned.return()).done, true)
    assert.equal(api.trace.getSpan(api.context.active()).spanContext().spanId, parentId)
    return new Response('ok')
  })
  await response.text(); await telemetry.forceFlush()
  const spans = packets.flatMap(p => p.resourceSpans.flatMap(r => r.scopeSpans.flatMap(s => s.spans)))
  const root = spans.find(s => s.name === 'ui.request')
  const clients = spans.filter(s => s.name === 'a2a.request')
  assert.equal(clients.length, 4)
  assert.deepEqual(clients.map(s => s.status.code).sort(), [1, 2, 2, 2])
  for (const span of clients) {
    assert.equal(span.traceId, traceId); assert.equal(span.parentSpanId, root.spanId)
    assert.equal(span.kind, 3) // OTLP SPAN_KIND_CLIENT; SDK SpanKind.CLIENT is 2.
    assert.ok(Number(span.endTimeUnixNano) >= Number(span.startTimeUnixNano))
    assert.ok(requests.some(r => r.traceparent === `00-${traceId}-${span.spanId}-01`))
  }
  assert.equal(requests.length, 7)
  assert.ok(requests.every(r => r.run === traceId))
  assert.equal(requests[1].traceparent, requests[2].traceparent)
  assert.equal(requests[3].traceparent, requests[4].traceparent)
  assert.equal(requests[5].traceparent, requests[6].traceparent)
  assert.ok(!JSON.stringify(packets).includes('PRIVATE_SYNTHETIC'))
})
