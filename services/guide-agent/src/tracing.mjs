import { context, createContextKey, isSpanContextValid, propagation, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'

const RUN = createContextKey('agent-mcp-e2e-run')
const validRun = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value)
const tracer = trace.getTracer('agent-mcp-e2e-guide', '0.2.0')

// Only W3C trace identity crosses this boundary. Do not accept/forward baggage.
export function extractGuideTrace(req, _res, next) {
  const current = context.active()
  const local = trace.getSpan(current)?.spanContext()
  const parent = local && isSpanContextValid(local) ? current
    : propagation.extract(ROOT_CONTEXT, { traceparent: req.headers.traceparent })
  const run = req.headers['x-demo-run-id']
  context.with(validRun(run) ? parent.setValue(RUN, run) : parent, next)
}

export function traceMetadata() {
  const span = trace.getSpan(context.active())?.spanContext()
  if (!span || !isSpanContextValid(span)) return {}
  return { trace_id: span.traceId, span_id: span.spanId,
    run_id: context.active().getValue(RUN) ?? span.traceId }
}

export function guideSpan(operation, fn) {
  return tracer.startActiveSpan(operation, { kind: ['mcp.call', 'llm.request'].includes(operation) ? SpanKind.CLIENT : SpanKind.INTERNAL,
    attributes: { 'demo.operation': operation } }, async span => {
    const run = context.active().getValue(RUN) ?? span.spanContext().traceId
    if (validRun(run)) span.setAttribute('run_id', run)
    try { const result = await fn(); span.setStatus({ code: SpanStatusCode.OK }); return result }
    catch (error) { span.setStatus({ code: SpanStatusCode.ERROR }); throw error }
    finally { span.end() }
  })
}

// AI SDK MCP2.0.44 has no public per-call _meta hook. Adapt its JSON transport,
// preserving the protocol's existing metadata, rather than changing tool inputs.
export function tracedRequest(input, init = {}, mcp = false) {
  const carrier = {}
  propagation.inject(context.active(), carrier)
  const headers = new Headers(input instanceof Request ? input.headers : undefined)
  new Headers(init.headers).forEach((value, name) => headers.set(name, value))
  for (const name of ['traceparent', 'tracestate', 'baggage', 'x-demo-run-id']) headers.delete(name)
  let body = init.body
  if (carrier.traceparent) {
    headers.set('traceparent', carrier.traceparent)
    const run = traceMetadata().run_id
    if (run) headers.set('x-demo-run-id', run)
    if (mcp && init.method?.toUpperCase() === 'POST') {
      if (typeof body !== 'string') throw new Error('invalid_mcp_trace_request')
      let packet
      try { packet = JSON.parse(body) } catch { throw new Error('invalid_mcp_trace_request') }
      if (packet.method === 'tools/call') {
        packet.params = { ...packet.params, _meta: { ...packet.params?._meta, traceparent: carrier.traceparent } }
        delete packet.params._meta.baggage
        delete packet.params._meta.tracestate
        body = JSON.stringify(packet)
        headers.delete('content-length')
      }
    }
  }
  return { ...init, headers, body }
}
