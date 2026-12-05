import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'

const caller = 'fixture-provider-probe-caller'
let requests = 0
const server = http.createServer(async (req, res) => {
  requests++
  let raw = ''; for await (const part of req) raw += part
  assert.ok(!raw.includes(caller)); const body = JSON.parse(raw)
  res.setHeader('Content-Type', 'application/json'); res.setHeader('X-Kong-Request-Id', `fixture-request-${requests}`)
  if (req.headers['x-e2e-probe-key'] !== caller) { res.writeHead(401); res.end('{"error":{"message":"fixture unauthorized"}}'); return }
  const hasTools = !!body.tools
  const final = body.messages.some(message => message.role === 'tool')
  const message = !hasTools ? { role: 'assistant', content: 'E2E_CANARY_OK' } : final
    ? { role: 'assistant', content: '17' }
    : { role: 'assistant', content: null, tool_calls: [{ id: 'toy-call', type: 'function', function: { name: 'demo_value', arguments: '{"value":17}' } }] }
  res.end(JSON.stringify({ id: 'fixture-response', object: 'chat.completion', created: 0, model: body.model,
    choices: [{ index: 0, message, finish_reason: hasTools && !final ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 } }))
})
server.listen(0, '127.0.0.1'); await once(server, 'listening')
const program = new URL('./provider-probe.mjs', import.meta.url).pathname
const prefix = process.env.PROBE_FIXTURE_OUTPUT_PREFIX
if (!prefix) throw new Error('fixture_output_prefix_required')
try {
  for (const [suffix, cap, expectedCode, expectedRequests] of [['success', 8, 0, 5], ['bounded', 1, 1, 1]]) {
    const before = requests, output = `${prefix}-${suffix}.json`
    const child = spawn(process.execPath, [program, '--execute=true', `--base-url=http://127.0.0.1:${server.address().port}`,
      `--output=${output}`, `--max-requests=${cap}`], { env: { ...process.env, E2E_PROVIDER_PROBE_CALLER_KEY: caller }, stdio: ['ignore', 'pipe', 'pipe'] })
    let text = ''; child.stdout.on('data', data => { text += data }); child.stderr.on('data', data => { text += data })
    const [code] = await once(child, 'exit')
    assert.equal(code, expectedCode, text)
    assert.equal(requests - before, expectedRequests)
    const raw = await readFile(output, 'utf8'); const receipt = JSON.parse(raw)
    assert.equal(receipt.requests, expectedRequests); assert.equal(receipt.completed, expectedCode === 0)
    assert.ok(!raw.includes(caller) && !text.includes(caller))
    if (expectedCode === 0) { assert.equal(receipt.tool_executions, 1); assert.equal(receipt.usage.input, 60); assert.equal(receipt.usage.output, 15) }
  }
  console.log(JSON.stringify({ fixture_contracts: 2, pass: true, live_provider_calls: 0 }))
} finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
