import { context, isSpanContextValid, propagation, trace } from '@opentelemetry/api'

export function traceFields() {
  const span = trace.getSpan(context.active())?.spanContext()
  return span && isSpanContextValid(span) ? { trace_id: span.traceId, span_id: span.spanId, run_id: span.traceId } : {}
}

/** @param {RequestInfo | URL} input @param {RequestInit | undefined} [init] @returns {Headers} */
export function traceHeaders(input, init) {
  const headers = new Headers(input instanceof Request ? input.headers : undefined)
  new Headers(init?.headers).forEach((value, name) => headers.set(name, value))
  for (const name of ['traceparent', 'tracestate', 'baggage', 'x-demo-run-id']) headers.delete(name)
  const carrier = {}
  propagation.inject(context.active(), carrier)
  if (carrier.traceparent) {
    headers.set('traceparent', carrier.traceparent)
    const run = traceFields().run_id
    if (run) headers.set('x-demo-run-id', run)
  }
  return headers
}
