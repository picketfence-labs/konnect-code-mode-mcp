import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

const via = process.argv.find(value => value.startsWith('--via='))?.slice(6) ?? 'direct'
assert.ok(['direct', 'gateway'].includes(via))
const rows = []
const headers = version => ({ 'Content-Type': 'application/json', 'A2A-Version': version })
const body = (version, streaming) => ({ jsonrpc: '2.0', id: randomUUID(),
  method: version === '0.3' ? (streaming ? 'message/stream' : 'message/send') : (streaming ? 'SendStreamingMessage' : 'SendMessage'),
  params: { message: { messageId: randomUUID(), role: version === '0.3' ? 'user' : 'ROLE_USER',
    parts: [version === '0.3' ? { kind: 'text', text: 'canary' } : { text: 'canary', mediaType: 'text/plain' }] } } })

function replies(value) {
  if (Array.isArray(value)) return value.flatMap(replies)
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, child]) => {
    if (key === 'text' && typeof child === 'string') {
      try { const parsed = JSON.parse(child); if (parsed.mode === 'canary') return [parsed] } catch {}
    }
    return replies(child)
  })
  return []
}

for (const role of ['insurance', 'weather']) {
  const base = via === 'direct' ? 'http://' + role + '-guide.agent-mcp-e2e-demo.svc.cluster.local:8000'
    : 'http://e2e-ai-gateway.agent-mcp-e2e-demo.svc.cluster.local:8000/e2e/agents/' + role
  const card = await (await fetch(base + '/.well-known/agent-card.json', { signal: AbortSignal.timeout(5000) })).json()
  assert.equal(card.name, role === 'insurance' ? 'Insurance Guide' : 'Weather Guide')
  assert.equal(card.capabilities.streaming, true)
  for (const version of ['0.3', '1.0']) {
    const request = body(version, false)
    const buffered = await fetch(base + '/a2a/jsonrpc', { method: 'POST', headers: headers(version),
      body: JSON.stringify(request), signal: AbortSignal.timeout(5000) })
    assert.equal(buffered.status, 200)
    const result = await buffered.json()
    assert.equal(result.error, undefined)
    assert.ok(replies(result).some(p => p.role === role && p.provider_calls === 0 && p.business_calls === 0))
    rows.push({ role, version, case: 'buffered', pass: true })

    const started = Date.now()
    const response = await fetch(base + '/a2a/jsonrpc', { method: 'POST', headers: headers(version),
      body: JSON.stringify(body(version, true)), signal: AbortSignal.timeout(5000) })
    assert.equal(response.status, 200)
    assert.ok(response.headers.get('Content-Type').includes('text/event-stream'))
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let collected = ''
    let workingAt
    let artifactAt
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      collected += decoder.decode(value, { stream: true })
      if (workingAt === undefined && collected.toLowerCase().includes('working')) workingAt = Date.now()
      if (artifactAt === undefined && collected.includes('provider_calls')) artifactAt = Date.now()
    }
    assert.ok(workingAt !== undefined && artifactAt > workingAt)
    assert.ok(artifactAt - workingAt >= 100)
    assert.ok(collected.toLowerCase().includes('completed'))
    rows.push({ role, version, case: 'incremental-stream', working_ms: workingAt - started,
      artifact_ms: artifactAt - started, pass: true })
  }

  const response = await fetch(base + '/a2a/jsonrpc', { method: 'POST', headers: headers('0.3'),
    body: JSON.stringify(body('0.3', true)), signal: AbortSignal.timeout(5000) })
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let taskId
  while (!taskId) {
    const { value, done } = await reader.read()
    assert.equal(done, false)
    text += decoder.decode(value, { stream: true })
    const events = text.split('\n').filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5)))
    taskId = events.map(event => event.result).find(event => event?.kind === 'task')?.id
  }
  const cancelled = await fetch(base + '/a2a/jsonrpc', { method: 'POST', headers: headers('0.3'),
    body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'tasks/cancel', params: { id: taskId } }),
    signal: AbortSignal.timeout(5000) })
  assert.equal(cancelled.status, 200)
  assert.ok((await cancelled.text()).toLowerCase().includes('canceled'))
  while (true) { const part = await reader.read(); if (part.done) break; text += decoder.decode(part.value, { stream: true }) }
  assert.ok(text.toLowerCase().includes('canceled'))
  assert.ok(!text.includes('provider_calls'))
  rows.push({ role, version: '0.3', case: 'cancel', pass: true })
}
console.log(JSON.stringify({ schema: 'agent-mcp-e2e-p4-cluster-probe/v1', observed_at: new Date().toISOString(),
  via, cases: rows, pass: true, provider_calls: 0, business_calls: 0,
  limits: ['Protocol canary only', 'No UI/model/MCP/guard integration'] }))
