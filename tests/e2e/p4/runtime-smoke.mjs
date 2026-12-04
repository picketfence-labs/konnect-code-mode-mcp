import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const missing = spawn(process.execPath, ['src/main.mjs'], { env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] })
assert.equal((await once(missing, 'exit'))[0], 1)
const results = []
for (const role of ['insurance', 'weather']) {
  const child = spawn(process.execPath, ['src/main.mjs'], { env: { PATH: process.env.PATH, GUIDE_ROLE: role,
    AGENT_MODE: 'canary', AGENT_PUBLIC_BASE_URL: 'http://gateway.example.invalid/e2e/agents/' + role, PORT: '18000' },
    stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    let health
    for (let i = 0; i < 30; i++) {
      try { health = await (await fetch('http://127.0.0.1:18000/health')).json(); break } catch { await delay(50) }
    }
    assert.deepEqual(health, { status: 'ok', role, mode: 'canary' })
    const response = await fetch('http://127.0.0.1:18000/a2a/jsonrpc', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'A2A-Version': '0.3' },
      body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method: 'message/send', params: {
        message: { messageId: randomUUID(), role: 'user', parts: [{ kind: 'text', text: 'canary' }] } } }) })
    const result = await response.json()
    assert.equal(result.result.status.state, 'completed')
    const payload = JSON.parse(result.result.artifacts[0].parts[0].text)
    assert.deepEqual(payload, { role, mode: 'canary', provider_calls: 0, business_calls: 0 })
    results.push({ role, ready: true, protocol: '0.3', provider_calls: 0, business_calls: 0 })
  } finally {
    child.kill('SIGTERM')
    await once(child, 'exit')
  }
}
console.log(JSON.stringify({ missing_mode_rejected: true, roles: results, pass: true }))
