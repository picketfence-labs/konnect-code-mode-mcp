import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { once } from 'node:events'
import { dirname, resolve } from 'node:path'
import { cpSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Requires a built UI and an explicit loopback forward to the protocol-only canaries.
// Never inherit management/provider credentials or load the source checkout's .env.local.
const gateway = new URL(process.argv.find(arg => arg.startsWith('--gateway-base-url='))?.split('=')[1] ?? '')
assert.ok(gateway.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(gateway.hostname))
assert.ok(!gateway.username && !gateway.password && !gateway.search && !gateway.hash && gateway.pathname === '/')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
for (const asset of ['.next/static', 'public']) {
  const source = resolve(root, 'chat-ui', asset)
  if (existsSync(source)) cpSync(source, resolve(root, 'chat-ui/.next/standalone', asset), { recursive: true })
}
let modelCalls = 0
const stub = http.createServer(async (req, res) => {
  try {
    assert.equal(req.url, '/v1/chat/completions')
    let raw = ''; for await (const part of req) raw += part
    const body = JSON.parse(raw)
    assert.equal(body.model, 'fixture-guide-router')
    assert.equal(body.stream, true)
    modelCalls++
    const role = body.messages.filter(message => message.role === 'user').at(-1).content.includes('insurance') ? 'insurance' : 'weather'
    const hasResult = body.messages.some(message => message.role === 'tool')
    const delta = hasResult ? { content: `${role} Guide canary verified` }
      : { tool_calls: [{ index: 0, id: `fixture-${role}`, type: 'function', function: { name: `${role}_guide`, arguments: '{"question":"canary"}' } }] }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const packet of [
      { id: 'fixture', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] },
      { id: 'fixture', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [{ index: 0, delta: {}, finish_reason: hasResult ? 'stop' : 'tool_calls' }] },
    ]) res.write(`data: ${JSON.stringify(packet)}\n\n`)
    res.end('data: [DONE]\n\n')
  } catch { res.writeHead(400); res.end('{}') }
})
stub.listen(0, '127.0.0.1'); await once(stub, 'listening')
const portServer = http.createServer(); portServer.listen(0, '127.0.0.1'); await once(portServer, 'listening')
const port = portServer.address().port; await new Promise(resolve => portServer.close(resolve))
const ui = spawn(process.execPath, [resolve(root, 'chat-ui/.next/standalone/server.js')], {
  cwd: resolve(root, 'chat-ui/.next/standalone'),
  env: { PATH: process.env.PATH, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', HOSTNAME: '127.0.0.1', PORT: String(port),
    CHAT_EXECUTION_MODE: 'a2a', LLM_PROVIDER: 'openai-compatible', OPENAI_COMPATIBLE_BASE_URL: `http://127.0.0.1:${stub.address().port}/v1`,
    OPENAI_COMPATIBLE_MODEL: 'fixture-guide-router', OPENAI_COMPATIBLE_API_KEY: 'fixture-only', OPENAI_COMPATIBLE_HEADERS_JSON: '{}',
    A2A_GATEWAY_BASE_URL: gateway.origin, A2A_HEADERS_JSON: '{}' }, stdio: ['ignore', 'pipe', 'pipe'],
})
// Drain output to avoid a blocked child. Diagnostic text is not forwarded to public evidence.
ui.stdout.resume(); ui.stderr.resume()
const base = `http://127.0.0.1:${port}/chat-ui`
const stop = async () => {
  ui.kill('SIGTERM')
  if (ui.exitCode === null) await Promise.race([once(ui, 'exit'), new Promise(resolve => setTimeout(resolve, 3000))])
  if (ui.exitCode === null) ui.kill('SIGKILL')
  stub.closeAllConnections(); await new Promise(resolve => stub.close(resolve))
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stop().finally(() => process.exit(0)) })
try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
    try { ready = (await fetch(base, { signal: AbortSignal.timeout(500) })).ok } catch {}
    if (ready) break
    if (ui.exitCode !== null) throw new Error('fixture_ui_start_failed')
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.ok(ready, 'fixture_ui_not_ready')
  const cases = []
  for (const role of ['weather', 'insurance']) {
    const response = await fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ id: `fixture-${role}`, role: 'user', parts: [{ type: 'text', text: `${role} canary` }] }] }),
      signal: AbortSignal.timeout(15000) })
    assert.equal(response.status, 200)
    const text = await response.text()
    const events = text.split('\n').filter(line => line.startsWith('data: ') && line !== 'data: [DONE]')
      .map(line => JSON.parse(line.slice(6)))
    assert.ok(!events.some(event => event.type === 'error'), 'fixture_ui_reported_error')
    assert.ok(events.some(event => event.type === 'tool-output-available' && event.preliminary && event.output.status === 'working'))
    assert.ok(events.some(event => event.type === 'tool-output-available' && event.output?.status === 'completed'
      && JSON.parse(event.output.answer).provider_calls === 0))
    assert.ok(events.some(event => event.type === 'text-delta' && event.delta.includes(`${role} Guide canary verified`)))
    cases.push({ role, case: 'ui-model-fixture-gateway-a2a-canary', pass: true })
  }
  assert.equal(modelCalls, 4)
  console.log(JSON.stringify({ schema: 'agent-mcp-e2e-p4-ui-smoke/v1', pass: true, cases,
    model_fixture_requests: modelCalls, real_provider_calls: 0, business_calls: 0,
    limits: ['Model is a local deterministic fixture', 'Guide is a protocol canary; no MCP/business execution'] }))
  if (process.argv.includes('--serve')) {
    console.log(JSON.stringify({ fixture_ui_url: base, mode: 'local-model-fixture-only' }))
    await new Promise(() => {})
  }
} finally { await stop() }
