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
import { bootstrapTelemetry } from '../../../shared/telemetry.mjs'

const deps = { api, TracerProvider, BatchSpanProcessor, AsyncLocalStorageContextManager,
  W3CTraceContextPropagator, OTLPTraceExporter, resourceFromAttributes }

test('disabled SDK makes no registration; an external collector is rejected before startup', () => {
  assert.equal(bootstrapTelemetry({}, 'weather-guide', deps), undefined)
  assert.throws(() => bootstrapTelemetry({ E2E_OTEL_ENABLED: 'true',
    E2E_OTLP_TRACES_URL: 'https://unapproved.example.com/v1/traces' }, 'weather-guide', deps), /invalid_telemetry_endpoint/)
})

test('real SDK exports parent/child identity and strips bodies, errors, events, links and unknown resource fields', async t => {
  const packets = []
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk
    packets.push(JSON.parse(raw)); assert.equal(req.url, '/v1/traces')
    assert.equal(req.headers.authorization, undefined)
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}')
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  const telemetry = bootstrapTelemetry({ E2E_OTEL_ENABLED: 'true',
    E2E_OTLP_TRACES_URL: `http://127.0.0.1:${server.address().port}/v1/traces` }, 'chat-ui', deps)
  t.after(() => telemetry.shutdown())
  const traceId = 'a'.repeat(32), parentId = 'b'.repeat(16)
  const response = await telemetry.request(new Request('http://localhost/chat-ui/api/chat', {
    headers: { traceparent: `00-${traceId}-${parentId}-01`, baggage: 'secret=PRIVATE_FIXTURE' } }), async () => {
    await telemetry.run('llm.request', async () => {
      const span = api.trace.getSpan(api.context.active())
      span.setAttribute('private.prompt', 'PRIVATE_FIXTURE')
      span.addEvent('PRIVATE_FIXTURE', { password: 'PRIVATE_FIXTURE' })
      span.setStatus({ code: api.SpanStatusCode.ERROR, message: 'PRIVATE_FIXTURE' })
    })
    return new Response('synthetic reply')
  })
  assert.equal(await response.text(), 'synthetic reply')
  await telemetry.forceFlush()
  const spans = packets.flatMap(packet => packet.resourceSpans.flatMap(resource => resource.scopeSpans.flatMap(scope => scope.spans)))
  const root = spans.find(span => span.name === 'ui.request'), child = spans.find(span => span.name === 'llm.request')
  assert.ok(root); assert.ok(child)
  assert.equal(root.traceId, traceId); assert.equal(root.parentSpanId, parentId)
  assert.equal(child.traceId, traceId); assert.equal(child.parentSpanId, root.spanId)
  assert.ok(!JSON.stringify(packets).includes('PRIVATE_FIXTURE'))
  for (const packet of packets) for (const resource of packet.resourceSpans) {
    assert.deepEqual(resource.resource.attributes.map(attribute => attribute.key).sort(), ['project', 'service.name'])
    for (const scope of resource.scopeSpans) for (const span of scope.spans) {
      assert.ok(!span.events?.length); assert.ok(!span.links?.length)
      assert.ok(!span.status?.message)
      assert.ok(span.attributes.every(attribute => ['demo.operation', 'run_id', 'http.response.status_code'].includes(attribute.key)))
    }
  }
})
