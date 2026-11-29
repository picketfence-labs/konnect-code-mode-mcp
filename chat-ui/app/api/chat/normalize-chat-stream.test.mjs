import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchChatCompletions } from './normalize-chat-stream.ts'

test('normalizes a fragmented usage event without changing normal SSE data', async t => {
  const encoder = new TextEncoder()
  const body = new ReadableStream({
    start(controller) {
      for (const fragment of [
        'id: one\r\ndata: {"choices":[{"delta":{"content":"OK"}}]}\r\n\r\n',
        'data: {"usage":{"prompt_tokens":7,',
        '"completion_tokens":2,"total_tokens":9}}\r\n\r\n',
        'data: {"choices":[],"usage":{"total_tokens":10}}\n\n',
        'data: [DONE]\n\n',
      ]) {
        controller.enqueue(encoder.encode(fragment))
      }
      controller.close()
    },
  })
  t.mock.method(globalThis, 'fetch', async () => new Response(body, {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'content-length': '234' },
  }))

  const response = await fetchChatCompletions('https://example.com/chat/completions')
  assert.equal(response.headers.get('content-length'), null)
  assert.equal(await response.text(), [
    'id: one\ndata: {"choices":[{"delta":{"content":"OK"}}]}',
    'data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2,"total_tokens":9}}',
    'data: {"choices":[],"usage":{"total_tokens":10}}',
    'data: [DONE]',
    '',
  ].join('\n\n'))
})

test('preserves upstream status and body for HTTP errors', async t => {
  const error = Response.json({ error: { message: 'Unavailable' } }, { status: 503 })
  t.mock.method(globalThis, 'fetch', async () => error)
  const response = await fetchChatCompletions('https://example.com/chat/completions')
  assert.equal(response, error)
})
