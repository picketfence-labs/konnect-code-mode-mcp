import { traceHeaders } from './trace-context.mjs'
import { bodyLog } from './telemetry.mjs'
import { context, trace, SpanKind, SpanStatusCode } from '@opentelemetry/api'
import { randomUUID } from 'node:crypto'
import { EventSourceParserStream } from 'eventsource-parser/stream'

export type GuideRole = 'insurance' | 'weather'
export type GuideUpdate = { guide: GuideRole; status: 'working' | 'completed'; answer?: string }
export type GuideConfig = { baseURL: string; headers: Record<string, string> }

export function guideConfig(env: Record<string, string | undefined>): GuideConfig {
  const raw = env.A2A_GATEWAY_BASE_URL?.trim()
  if (!raw) throw new Error('a2a_gateway_required')
  const url = new URL(raw)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('invalid_a2a_gateway')
  }
  const headers = new Headers()
  if (env.A2A_HEADERS_JSON) {
    const parsed: unknown = JSON.parse(env.A2A_HEADERS_JSON)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid_a2a_headers')
    for (const [name, value] of Object.entries(parsed)) {
      if (typeof value !== 'string' || ['host', 'content-length', 'content-type', 'a2a-version', 'traceparent', 'tracestate', 'baggage', 'x-demo-run-id'].includes(name.toLowerCase())) {
        throw new Error('invalid_a2a_headers')
      }
      headers.set(name, value)
    }
  }
  // Server-owned configuration only. Tool/user input never chooses destinations or headers.
  return { baseURL: raw.replace(/\/+$/, ''), headers: Object.fromEntries(headers) }
}

/** A2A0.3 JSON-RPC/SSE; validated against the dedicated Gateway canary. */
export async function* delegateGuide(config: GuideConfig, role: GuideRole, text: string,
  signal?: AbortSignal): AsyncGenerator<GuideUpdate> {
  if (!['insurance', 'weather'].includes(role) || !text.trim() || text.length > 4000) throw new Error('invalid_guide_input')
  const url = `${config.baseURL}/e2e/agents/${role}/a2a/jsonrpc`
  const bounded = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(120000)])
  let taskId: string | undefined
  let terminal = false
  let reader: ReadableStreamDefaultReader<{ data: string }> | undefined
  const artifacts = new Map<string, string>()
  const span = trace.getTracer('agent-mcp-e2e', '1').startSpan('a2a.request', {
    kind: SpanKind.CLIENT, attributes: { 'demo.operation': 'a2a.request' },
  })
  const clientContext = trace.setSpan(context.active(), span)
  // A consumer can close the generator before the remote task completes.
  span.setStatus({ code: SpanStatusCode.ERROR })
  let headers: Headers | undefined
  try {
    void context.with(clientContext, () => bodyLog?.record({ protocol: 'a2a', direction: 'request', stage: 'guide', value: { content: text } }))
    headers = context.with(clientContext, () => traceHeaders(url, { headers: { ...config.headers, 'Content-Type': 'application/json', 'A2A-Version': '0.3' } }))
    const response = await context.with(clientContext, () => fetch(url, { method: 'POST', headers, redirect: 'error', signal: bounded,
      body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'message/stream',
        params: { message: { messageId: randomUUID(), role: 'user', parts: [{ kind: 'text', text }] } } }) }))
    span.setAttribute('http.response.status_code', response.status)
    if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
      throw new Error('guide_stream_unavailable')
    }
    reader = response.body.pipeThrough(new TextDecoderStream())
      .pipeThrough(new EventSourceParserStream({ onError: 'terminate', maxBufferSize: 262144 })).getReader()
    let size = 0
    while (true) {
      bounded.throwIfAborted()
      const { value, done } = await reader.read()
      bounded.throwIfAborted()
      if (done) break
      size += Buffer.byteLength(value.data, "utf8")
      if (size > 262144) throw new Error('guide_stream_too_large')
      const packet = JSON.parse(value.data)
      if (packet.error || !packet.result) throw new Error('guide_rpc_failed')
      const event = packet.result
      const id = event.kind === 'task' ? event.id : event.taskId
      if (typeof id !== 'string' || !id || (taskId && id !== taskId)) throw new Error('guide_task_mismatch')
      taskId = id
      if (event.kind === 'artifact-update') {
        const artifact = event.artifact
        if (!artifact || typeof artifact.artifactId !== 'string' || !Array.isArray(artifact.parts)) throw new Error('invalid_guide_artifact')
        const value = artifact.parts.filter((part: { kind?: string; text?: unknown }) => part.kind === 'text' && typeof part.text === 'string')
          .map((part: { text: string }) => part.text).join('\n')
        artifacts.set(artifact.artifactId, (event.append ? artifacts.get(artifact.artifactId) ?? '' : '') + value)
        if (Buffer.byteLength([...artifacts.values()].join('\n'), 'utf8') > 65536) throw new Error('guide_result_too_large')
      }
      const state = event.status?.state
      if (['failed', 'canceled', 'rejected', 'input-required', 'auth-required'].includes(state)) {
        terminal = ['failed', 'canceled', 'rejected'].includes(state)
        throw new Error('guide_did_not_complete')
      }
      if (state === 'completed') {
        terminal = true
        const answer = [...artifacts.values()].join('\n').trim()
        if (!answer) throw new Error('guide_result_missing')
        void context.with(clientContext, () => bodyLog?.recordAggregate({ protocol: 'a2a', direction: 'response', stage: 'guide', value: answer }))
        span.setStatus({ code: SpanStatusCode.OK })
        yield { guide: role, status: 'completed', answer }
        return
      }
      if (state === 'working' || state === 'submitted') yield { guide: role, status: 'working' }
    }
    throw new Error('guide_stream_incomplete')
  } catch {
    void context.with(clientContext, () => bodyLog?.record({ protocol: 'a2a', direction: 'refused', stage: 'guide', value: null, error: 'TRANSPORT_ERROR' }))
    // Provider/transport errors can contain URLs or response bodies. Expose fixed codes only.
    throw new Error(bounded.aborted ? "guide_request_aborted" : "guide_unavailable")
  } finally {
    try {
      try { await reader?.cancel() } catch { /* Do not log URLs or credentials from SDK exceptions. */ }
      if (taskId && !terminal) {
        try {
          const response = await context.with(clientContext, () => fetch(url, { method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(3000),
            body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'tasks/cancel', params: { id: taskId } }) }))
          const packet = await response.json()
          if (!response.ok || packet.result?.id !== taskId || packet.result?.status?.state !== 'canceled') throw new Error('not_confirmed')
        } catch { throw new Error('guide_cancel_unconfirmed') }
      }
    } finally { span.end() }
  }
}
