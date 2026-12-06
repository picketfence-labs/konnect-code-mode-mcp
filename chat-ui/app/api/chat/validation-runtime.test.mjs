import assert from 'node:assert/strict'
import { test } from 'node:test'

test('separate Next bundles share one process budget instance instead of resetting the quota', async () => {
  const names = ['E2E_VALIDATION_RUN_ID', 'POD_UID', 'E2E_VALIDATION_GRANT_FILE', 'OPENAI_COMPATIBLE_BASE_URL', 'OPENAI_COMPATIBLE_MODEL']
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]))
  Object.assign(process.env, { E2E_VALIDATION_RUN_ID: 'd'.repeat(32), POD_UID: 'fixture-ui-pod',
    E2E_VALIDATION_GRANT_FILE: '/tmp/nonexistent-e2e-ui-fixture-grant',
    OPENAI_COMPATIBLE_BASE_URL: 'http://127.0.0.1:19000/e2e/llm/v1', OPENAI_COMPATIBLE_MODEL: 'e2e-chat' })
  try {
    const first = await import('./validation-runtime.mjs?bundle=one')
    const second = await import('./validation-runtime.mjs?bundle=two')
    assert.equal(first.getUiValidationBudget(), second.getUiValidationBudget())
    assert.equal(first.getUiValidationBudget().snapshot().attempts, 0)
    assert.equal(first.getUiValidationBudget().descriptor().max_requests, 16)
  } finally {
    delete globalThis[Symbol.for('agent-mcp-e2e.validation.ui')]
    for (const name of names) { if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name] }
  }
})
