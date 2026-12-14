import { traceHeaders } from './trace-context.mjs'
import { EventSourceParserStream, type EventSourceMessage } from 'eventsource-parser/stream'

function normalizeUsageEvent(data: string): string {
  try {
    const chunk = JSON.parse(data)
    // Some compatible APIs emit a usage-only event without the required choices array.
    if (chunk?.usage && typeof chunk.usage === 'object' && Object.keys(chunk).length === 1) {
      return JSON.stringify({ choices: [], usage: chunk.usage })
    }
  } catch {
    // The SDK handles sentinels and malformed events.
  }
  return data
}

export const fetchChatCompletions: typeof fetch = async (input, init) => {
  const response = await fetch(input, { ...init, headers: traceHeaders(input, init) })
  const mediaType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!response.ok || !response.body || mediaType !== 'text/event-stream') {
    return response
  }

  const body = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream())
    .pipeThrough(new TransformStream<EventSourceMessage, string>({
      transform({ data, event, id }, controller) {
        const lines = normalizeUsageEvent(data).split('\n').map(line => `data: ${line}`)
        if (event !== undefined) lines.unshift(`event: ${event}`)
        if (id !== undefined) lines.unshift(`id: ${id}`)
        controller.enqueue(lines.join('\n') + '\n\n')
      },
    }))
    .pipeThrough(new TextEncoderStream())

  const headers = new Headers(response.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  return new Response(body, { headers, status: response.status, statusText: response.statusText })
}
