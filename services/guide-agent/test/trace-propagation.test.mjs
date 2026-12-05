import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import { once } from 'node:events'
import { after, test } from 'node:test'
import { context, propagation, ROOT_CONTEXT, trace } from '@opentelemetry/api'
import { InMemorySpanExporter, TracerProvider, SimpleSpanProcessor } from '@opentelemetry/sdk-trace'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import { createGuideApp } from '../src/guide-app.mjs'
import { createModelGuide, guideRuntimeConfig } from '../src/model-guide.mjs'
import { guideSpan, tracedRequest } from '../src/tracing.mjs'

// A real SDK with only an in-memory exporter: no collector or provider traffic.
const exporter = new InMemorySpanExporter()
const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] })
const manager = new AsyncLocalStorageContextManager().enable()
trace.setGlobalTracerProvider(provider)
context.setGlobalContextManager(manager)
propagation.setGlobalPropagator(new W3CTraceContextPropagator())
after(async () => { await provider.shutdown(); manager.disable() })
const tracer = trace.getTracer('trace-fixture')

async function listen(t, server) {
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  return `http://127.0.0.1:${server.address().port}`
}

test('two concurrent A2A tasks keep independent real SDK parents through model headers and MCP _meta', async t => {
  const requests = [], metrics = [], errors = []
  const upstream = await listen(t, http.createServer(async (req, res) => {
    try {
      if (req.method === 'DELETE') { res.writeHead(204); res.end(); return }
      if (req.method === 'GET') { res.writeHead(405); res.end(); return }
      let raw = ''; for await (const chunk of req) raw += chunk
      const packet = JSON.parse(raw)
      res.setHeader('Content-Type', 'application/json')
      const model = req.url === '/v1/chat/completions'
      const parent = model ? req.headers.traceparent : packet.params?._meta?.traceparent
      if (model || packet.method === 'tools/call') {
        assert.equal(req.headers.baggage, undefined)
        const span = tracer.startSpan(model ? 'fixture.model' : 'fixture.mcp', {},
          propagation.extract(ROOT_CONTEXT, { traceparent: parent }))
        requests.push({ run: req.headers['x-demo-run-id'], parent, trace: span.spanContext().traceId,
          span: span.spanContext().spanId, model, operation: packet.params?.name })
        span.end()
      }
      if (model) {
        const final = packet.messages.some(message => message.role === 'tool')
        res.end(JSON.stringify({ id: randomUUID(), object: 'chat.completion', created: 0, model: 'e2e-demo',
          choices: [{ index: 0, finish_reason: final ? 'stop' : 'tool_calls', message: final
            ? { role: 'assistant', content: 'Synthetic count: 10' }
            : { role: 'assistant', content: null, tool_calls: [{ id: 'execute-fixture', type: 'function',
              function: { name: 'execute', arguments: '{"code":"return 10"}' } }] } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }))
        return
      }
      let result
      if (packet.method === 'initialize') {
        res.setHeader('Mcp-Session-Id', randomUUID())
        result = { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
      } else if (packet.method.startsWith('notifications/')) { res.writeHead(202); res.end(); return }
      else if (packet.method === 'tools/list') result = { tools: ['execute', 'get_schema', 'list_tools', 'search'].map(name => ({
        name, description: name, inputSchema: { type: 'object', properties: name === 'execute' ? { code: { type: 'string' } } : {} } })) }
      else if (packet.method === 'tools/call') result = { content: [{ type: 'text', text: packet.params.name === 'list_tools'
        ? '- fixture_health_get: Synthetic aggregate' : '10' }] }
      else throw new Error('unexpected_fixture_request')
      res.end(JSON.stringify({ jsonrpc: '2.0', id: packet.id, result }))
    } catch (error) { errors.push(error.message); res.writeHead(500); res.end('{}') }
  }))
  const config = guideRuntimeConfig({ GUIDE_ROLE: 'weather', GUIDE_LLM_BASE_URL: upstream + '/v1',
    GUIDE_LLM_MODEL: 'e2e-demo', GUIDE_LLM_API_KEY: 'fixture-only', GUIDE_MCP_URL: upstream + '/mcp/read-only' })
  const host = createGuideApp({ role: 'weather', baseUrl: 'http://localhost/e2e/agents/weather', mode: 'live',
    runGuide: createModelGuide(config, value => metrics.push(value)) })
  t.after(host.abortActive)
  const url = await listen(t, http.createServer(host.app))
  const origins = [tracer.startSpan('origin.one'), tracer.startSpan('origin.two')]
  const runs = [randomUUID().replaceAll('-', ''), randomUUID().replaceAll('-', '')]
  const packets = await Promise.all(origins.map(async (origin, index) => {
    const carrier = {}
    propagation.inject(trace.setSpan(ROOT_CONTEXT, origin), carrier)
    const response = await fetch(url + '/a2a/jsonrpc', { method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json', 'A2A-Version': '0.3', traceparent: carrier.traceparent,
        'x-demo-run-id': runs[index], baggage: 'private=DO_NOT_PROPAGATE' },
      body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'message/send', params: {
        message: { messageId: randomUUID(), role: 'user', parts: [{ kind: 'text', text: 'SYNTH_PRIVATE_QUESTION' }] } } }) })
    return response.json()
  }))
  origins.forEach(span => span.end())
  await provider.forceFlush()
  assert.deepEqual(errors, [])
  assert.ok(packets.every(packet => packet.result.status.state === 'completed'))
  const spans = exporter.getFinishedSpans()
  for (const [index, origin] of origins.entries()) {
    const traceId = origin.spanContext().traceId
    const own = spans.filter(span => span.spanContext().traceId === traceId)
    const task = own.find(span => span.name === 'guide.task')
    assert.ok(task)
    assert.equal(task.parentSpanContext.spanId, origin.spanContext().spanId)
    assert.equal(task.attributes.run_id, runs[index])
    const calls = own.filter(span => span.name === 'mcp.call')
    assert.equal(calls.length, 2)
    const remote = requests.filter(request => request.run === runs[index])
    assert.equal(remote.length, 4)
    assert.ok(remote.every(request => request.trace === traceId))
    for (const request of remote.filter(request => !request.model)) {
      const parentId = request.parent.split('-')[2]
      assert.ok(calls.some(span => span.spanContext().spanId === parentId))
      assert.equal(own.find(span => span.spanContext().spanId === request.span).parentSpanContext.spanId, parentId)
    }
    assert.equal(metrics.find(value => value.run_id === runs[index]).trace_id, traceId)
  }
  const stored = JSON.stringify(spans.map(span => ({ name: span.name, attributes: span.attributes, status: span.status })))
  assert.ok(!stored.includes('SYNTH_PRIVATE_QUESTION'))
  assert.ok(!stored.includes('fixture-only'))
  assert.ok(!stored.includes('DO_NOT_PROPAGATE'))
})

test('MCP adaptation keeps existing metadata and credentials while removing baggage and stale trace overrides', async () => {
  await guideSpan('mcp.call', async () => {
    const request = tracedRequest('http://localhost/mcp/read-only', { method: 'POST',
      headers: { 'X-MCP-Key': 'fixture-key', baggage: 'private=value', traceparent: 'stale', 'content-length': '1' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'execute',
        arguments: { code: 'return 10' }, _meta: { existing: 'preserved', baggage: 'private=value', tracestate: 'stale' } } }) }, true)
    const packet = JSON.parse(request.body)
    assert.equal(packet.params._meta.existing, 'preserved')
    assert.equal(packet.params._meta.baggage, undefined)
    assert.equal(packet.params._meta.tracestate, undefined)
    assert.deepEqual(packet.params.arguments, { code: 'return 10' })
    assert.equal(packet.params._meta.traceparent, request.headers.get('traceparent'))
    assert.equal(request.headers.get('X-MCP-Key'), 'fixture-key')
    assert.equal(request.headers.get('baggage'), null)
    assert.equal(request.headers.get('content-length'), null)
    assert.notEqual(request.headers.get('traceparent'), 'stale')
  })
})

test('caller header configuration cannot pin a stale trace or introduce baggage', () => {
  const env = { GUIDE_ROLE: 'weather', GUIDE_LLM_BASE_URL: 'http://localhost/v1', GUIDE_LLM_MODEL: 'e2e-demo',
    GUIDE_LLM_API_KEY: 'fixture', GUIDE_MCP_URL: 'http://localhost/mcp/read-only' }
  for (const header of ['traceparent', 'tracestate', 'baggage', 'X-Demo-Run-ID']) {
    assert.throws(() => guideRuntimeConfig({ ...env, GUIDE_LLM_HEADERS_JSON: JSON.stringify({ [header]: 'stale' }) }))
    assert.throws(() => guideRuntimeConfig({ ...env, GUIDE_MCP_HEADERS_JSON: JSON.stringify({ [header]: 'stale' }) }))
  }
})

test('failed Guide spans end with a fixed error status and no captured exception body', async () => {
  const before = exporter.getFinishedSpans().length
  await assert.rejects(guideSpan('guide.task', async () => { throw new Error('SYNTH_SECRET_FAILURE') }))
  await provider.forceFlush()
  const added = exporter.getFinishedSpans().slice(before)
  assert.equal(added.length, 1)
  assert.equal(added[0].status.code, 2)
  assert.equal(added[0].status.message, undefined)
  assert.deepEqual(added[0].events, [])
  assert.ok(!JSON.stringify(added[0].attributes).includes('SYNTH_SECRET_FAILURE'))
})
