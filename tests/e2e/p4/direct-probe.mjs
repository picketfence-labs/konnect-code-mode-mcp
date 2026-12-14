import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

function payloads(value) {
  if (Array.isArray(value)) return value.flatMap(payloads)
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, child]) => {
    if (key === 'text' && typeof child === 'string') {
      try { const parsed = JSON.parse(child); if (parsed.mode === 'canary') return [parsed] } catch {}
    }
    return payloads(child)
  })
  return []
}
const runs = []
for (const role of ['insurance', 'weather']) {
  const base = 'http://' + role + '-guide.agent-mcp-e2e-demo.svc.cluster.local:8000'
  const health = await (await fetch(base + '/health')).json()
  assert.equal(health.role, role)
  assert.equal(health.mode, 'canary')
  const card = await (await fetch(base + '/.well-known/agent-card.json')).json()
  assert.equal(card.name, role === 'insurance' ? 'Insurance Guide' : 'Weather Guide')
  for (const version of ['0.3', '1.0']) {
    const params = { message: { messageId: randomUUID(), role: version === '0.3' ? 'user' : 'ROLE_USER',
      parts: [version === '0.3' ? { kind: 'text', text: 'canary' } : { text: 'canary', mediaType: 'text/plain' }] } }
    const result = await (await fetch(base + '/a2a/jsonrpc', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'A2A-Version': version },
      body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: version === '0.3' ? 'message/send' : 'SendMessage', params }),
      signal: AbortSignal.timeout(5000) })).json()
    assert.equal(result.error, undefined)
    const replies = payloads(result)
    assert.ok(replies.some(p => p.role === role && p.provider_calls === 0 && p.business_calls === 0))
    assert.ok(JSON.stringify(result).toLowerCase().includes('completed'))
    runs.push({ role, version, card_name: card.name, pass: true, provider_calls: 0, business_calls: 0 })
  }
}
console.log(JSON.stringify({ schema: 'agent-mcp-e2e-p4-direct/v1', observed_at: new Date().toISOString(),
  scope: 'Direct ClusterIP protocol canary; Gateway not yet registered', runs, pass: true }))
