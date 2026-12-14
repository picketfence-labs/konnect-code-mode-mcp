import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createValidationTransport } from '../../../shared/runtime-controls.mjs'

test('enabled Guide A2A, real SDK model and MCP callsites deliver protected bodies with their caller spans', async t => {
  const logs = [], traces = []; let models = 0, executes = 0
  const server = http.createServer(async (req, res) => {
    if (req.method === 'DELETE') { res.writeHead(204); res.end(); return }
    if (req.method === 'GET') { res.writeHead(405); res.end(); return }
    let raw = ''; for await (const part of req) raw += part
    const body = JSON.parse(raw)
    res.setHeader('content-type', 'application/json')
    if (req.url === '/v1/logs') { logs.push(...body.resourceLogs.flatMap(r => r.scopeLogs.flatMap(s => s.logRecords))); res.end('{}'); return }
    if (req.url === '/v1/traces') { traces.push(body); res.end('{}'); return }
    if (req.url === '/v1/chat/completions') {
      models++
      res.end(JSON.stringify({ id: 'fixed', object: 'chat.completion', model: 'e2e-demo', created: 0,
        choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null,
          tool_calls: [{ id: 'fixed-tool', type: 'function', function: { name: 'execute', arguments: '{"code":"PRIVATE_SENTINEL"}' } }] } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })); return
    }
    assert.equal(req.url, '/mcp/read-only')
    let result
    if (body.method === 'initialize') result = { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
    else if (body.method.startsWith('notifications/')) { res.writeHead(202); res.end(); return }
    else if (body.method === 'tools/list') result = { tools: ['execute', 'get_schema', 'list_tools', 'search'].map(name => ({ name,
      inputSchema: { type: 'object', properties: name === 'execute' ? { code: { type: 'string' } } : {}, additionalProperties: false } })) }
    else if (body.method === 'tools/call') {
      if (body.params.name === 'list_tools') result = { content: [{ type: 'text', text: '- fixture_health_get: Read synthetic aggregate PRIVATE_SENTINEL' }] }
      else { assert.equal(body.params.name, 'execute'); executes++; result = { content: [{ type: 'text', text: '{"guide_result":{"count":10,"mean":11.09}}' }], private: 'PRIVATE_SENTINEL' } }
    } else throw new Error('unexpected_fixture_request')
    res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }))
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  const base = `http://127.0.0.1:${server.address().port}`
  Object.assign(process.env, { GUIDE_ROLE: 'weather', E2E_OTEL_ENABLED: 'true', E2E_BODY_LOG_ENABLED: 'true',
    E2E_OTLP_TRACES_URL: base + '/v1/traces', E2E_VALIDATION_RUN_ID: 'a'.repeat(32) })
  const { telemetry, bodyLog } = await import('../src/telemetry.mjs')
  t.after(() => telemetry.shutdown())
  const { createModelGuide } = await import('../src/model-guide.mjs')
  const { createGuideApp } = await import('../src/guide-app.mjs')
  const directory = mkdtempSync(join(tmpdir(), 'body-callsite-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const budget = createValidationTransport({ role: 'weather', runId: process.env.E2E_VALIDATION_RUN_ID, podUid: 'fixture',
    grantFile: join(directory, 'grant.json'), endpoint: base + '/v1/chat/completions', model: 'e2e-demo' })
  writeFileSync(join(directory, 'grant.json'), JSON.stringify({ ...budget.descriptor(), expires_at: Date.now() + 60000 }), { mode: 0o600 })
  const runGuide = createModelGuide({ role: 'weather', mcpURL: base + '/mcp/read-only', llmURL: base + '/v1', model: 'e2e-demo',
    apiKey: 'PRIVATE_SENTINEL', validationBudget: budget })
  const { app } = createGuideApp({ role: 'weather', baseUrl: base, runGuide: async input => {
    if (input.text === 'fail') throw new Error('PRIVATE_SENTINEL')
    return runGuide(input)
  } })
  const appServer = app.listen(0, '127.0.0.1'); await once(appServer, 'listening')
  t.after(() => { appServer.closeAllConnections(); return new Promise(resolve => appServer.close(resolve)) })
  async function call(text) {
    const response = await fetch(`http://127.0.0.1:${appServer.address().port}/a2a/jsonrpc`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'a2a-version': '0.3', traceparent: `00-${'b'.repeat(32)}-${'c'.repeat(16)}-01` },
      body: JSON.stringify({ jsonrpc: '2.0', id: text, method: 'message/send', params: { message: { messageId: text, role: 'user', parts: [{ kind: 'text', text }] } } }) })
    return response.json()
  }
  const success = await call('Return JSON only: PRIVATE_SENTINEL synthetic.person@example.invalid')
  assert.ok(JSON.stringify(success).includes('11.09')); assert.ok(JSON.stringify(success).includes('completed'))
  const failed = await call('fail')
  assert.ok(JSON.stringify(failed).includes('failed')); assert.ok(!JSON.stringify(failed).includes('PRIVATE_SENTINEL'))
  await telemetry.forceFlush()
  await bodyLog.flush()
  assert.equal(models, 1); assert.equal(executes, 1); assert.equal(budget.snapshot().attempts, 1)
  assert.ok(!JSON.stringify(logs).includes('PRIVATE_SENTINEL')); assert.ok(!JSON.stringify(logs).includes('synthetic.person@example.invalid'))
  const spans = traces.flatMap(packet => packet.resourceSpans.flatMap(r => r.scopeSpans.flatMap(s => s.spans)))
  const bodies = logs.map(log => Object.fromEntries(log.body.kvlistValue.values.map(item => [item.key, item.value.stringValue ?? item.value.boolValue])))
  assert.equal(bodies.length, 10)
  assert.ok(bodies.some(body => body.protocol === 'a2a' && body.direction === 'response' && body.payload.includes('11.09')))
  assert.ok(bodies.some(body => body.direction === 'refused' && body.error === 'TRANSPORT_ERROR'))
  for (const log of logs) {
    const span = spans.find(span => span.spanId === log.spanId && span.traceId === log.traceId)
    assert.ok(span); assert.equal(log.traceId, 'b'.repeat(32))
  }
  assert.deepEqual(bodyLog.snapshot(), { accepted: 10, failed: 0, skipped: 0, active: 0 })
})
