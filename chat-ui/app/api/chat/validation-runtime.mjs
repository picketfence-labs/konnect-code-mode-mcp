import { traceFields } from './trace-context.mjs'
import { validationFromEnv } from '../../../../shared/runtime-controls.mjs'
const KEY = Symbol.for('agent-mcp-e2e.validation.ui')
export function getUiValidationBudget() {
  if (!globalThis[KEY]) {
    const base = process.env.OPENAI_COMPATIBLE_BASE_URL?.replace(/\/+$/, '')
    const budget = validationFromEnv(process.env, 'ui', base + '/chat/completions', process.env.OPENAI_COMPATIBLE_MODEL, traceFields)
    globalThis[KEY] = budget
    console.log(JSON.stringify({ event: 'validation_disarmed', ...budget.descriptor() }))
  }
  return globalThis[KEY]
}
