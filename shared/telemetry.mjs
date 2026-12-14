const OPERATIONS = new Set(['ui.request', 'guide.task', 'a2a.request', 'mcp.call', 'llm.request'])
const SERVICES = new Set(['chat-ui', 'insurance-guide', 'weather-guide'])

/** Use the caller's fixed SDK dependencies; this module never auto-instruments or records bodies. */
export function bootstrapTelemetry(env, service, deps) {
  if (env.E2E_OTEL_ENABLED !== 'true') return undefined
  const { api, TracerProvider, BatchSpanProcessor, AsyncLocalStorageContextManager,
    W3CTraceContextPropagator, OTLPTraceExporter, resourceFromAttributes } = deps
  if (!SERVICES.has(service)) throw new Error('invalid_telemetry_service')
  let endpoint
  try { endpoint = new URL(env.E2E_OTLP_TRACES_URL) } catch { throw new Error('invalid_telemetry_endpoint') }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
      || !(['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) || endpoint.hostname.endsWith('.svc.cluster.local'))
      || endpoint.pathname !== '/v1/traces') throw new Error('invalid_telemetry_endpoint')
  const resource = resourceFromAttributes({ project: 'agent-mcp-e2e-demo', 'service.name': service })
  const exporter = new OTLPTraceExporter({ url: endpoint.href, headers: {}, timeoutMillis: 2000, concurrencyLimit: 1 })
  const batch = new BatchSpanProcessor({ exporter, maxQueueSize: 128, maxExportBatchSize: 32,
    scheduledDelayMillis: 250, exportTimeoutMillis: 2500 })
  const processor = {
    onStart() {},
    onEnd(span) {
      const operation = OPERATIONS.has(span.attributes['demo.operation']) ? span.attributes['demo.operation']
        : service === 'chat-ui' ? 'ui.request' : 'guide.task'
      const sc = span.spanContext()
      const parent = span.parentSpanContext
      const attributes = { 'demo.operation': operation, run_id: sc.traceId }
      const status = span.attributes['http.response.status_code']
      if (Number.isInteger(status)) attributes['http.response.status_code'] = status
      // Build a new ReadableSpan. Never mutate the live span or forward arbitrary SDK fields.
      batch.onEnd({ name: operation, kind: span.kind,
        spanContext: () => ({ traceId: sc.traceId, spanId: sc.spanId, traceFlags: sc.traceFlags }),
        parentSpanContext: parent && { traceId: parent.traceId, spanId: parent.spanId, traceFlags: parent.traceFlags },
        startTime: span.startTime, endTime: span.endTime, duration: span.duration,
        status: { code: span.status.code }, attributes, events: [], links: [], resource,
        instrumentationScope: { name: 'agent-mcp-e2e', version: '1' },
        droppedAttributesCount: 0, droppedEventsCount: 0, droppedLinksCount: 0, ended: true })
    },
    forceFlush: () => batch.forceFlush(),
    shutdown: () => batch.shutdown(),
  }
  const provider = new TracerProvider({ resource, spanProcessors: [processor] })
  if (!api.trace.setGlobalTracerProvider(provider)) { void provider.shutdown(); throw new Error('telemetry_already_registered') }
  const manager = new AsyncLocalStorageContextManager().enable()
  if (!api.context.setGlobalContextManager(manager) || !api.propagation.setGlobalPropagator(new W3CTraceContextPropagator())) {
    manager.disable(); void provider.shutdown(); api.trace.disable(); throw new Error('telemetry_context_already_registered')
  }
  const tracer = api.trace.getTracer('agent-mcp-e2e', '1')
  async function run(operation, fn) {
    return tracer.startActiveSpan(operation, { kind: api.SpanKind.CLIENT,
      attributes: { 'demo.operation': operation } }, async span => {
      try { const result = await fn(); span.setStatus({ code: api.SpanStatusCode.OK }); return result }
      catch (error) { span.setStatus({ code: api.SpanStatusCode.ERROR }); throw error }
      finally { span.end() }
    })
  }
  async function request(req, handler) {
    const existing = api.trace.getSpan(api.context.active())
    const parent = existing && api.isSpanContextValid(existing.spanContext())
      ? api.trace.setSpan(api.ROOT_CONTEXT, existing)
      : api.propagation.extract(api.ROOT_CONTEXT, { traceparent: req.headers.get('traceparent') })
    return api.context.with(parent, () => tracer.startActiveSpan('ui.request', {
      kind: api.SpanKind.SERVER, attributes: { 'demo.operation': 'ui.request' } }, async span => {
      let ended = false
      const end = async error => {
        if (ended) return
        ended = true; span.setStatus({ code: error ? api.SpanStatusCode.ERROR : api.SpanStatusCode.OK }); span.end()
        await provider.forceFlush().catch(() => {})
      }
      try {
        const response = await handler()
        span.setAttribute('http.response.status_code', response.status)
        if (!response.body) { await end(response.status >= 400); return response }
        const reader = response.body.getReader()
        return new Response(new ReadableStream({
          async pull(target) {
            try { const { done, value } = await reader.read(); if (done) { await end(response.status >= 400); target.close() } else target.enqueue(value) }
            catch (error) { await end(true); target.error(error) }
          },
          async cancel(reason) { try { await reader.cancel(reason) } finally { await end(true) } },
        }), { status: response.status, statusText: response.statusText, headers: response.headers })
      } catch (error) { await end(true); throw error }
    }))
  }
  return { run, request, forceFlush: () => provider.forceFlush(), shutdown: async () => {
    await provider.shutdown(); manager.disable(); api.context.disable(); api.propagation.disable(); api.trace.disable()
  } }
}
