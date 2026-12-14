import { traceMetadata } from './tracing.mjs'
import { validationFromEnv } from '../../../shared/runtime-controls.mjs'
import { telemetry, bodyLog } from './telemetry.mjs'
import { createGuideApp } from './guide-app.mjs'
import { createModelGuide, guideRuntimeConfig } from './model-guide.mjs'
import { setTimeout as delay } from 'node:timers/promises'

// Both modes are explicit; missing/unknown modes never enable model traffic.
const mode = process.env.AGENT_MODE
if (!['canary', 'live'].includes(mode)) {
  console.error(JSON.stringify({ event: 'guide_start_failed', reason: 'explicit_agent_mode_required' }))
  process.exit(1)
}
const port = Number(process.env.PORT ?? 8000)
try {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('invalid_port')
  const role = process.env.GUIDE_ROLE
  const config = mode === 'live' ? guideRuntimeConfig(process.env) : undefined
  const budget = config ? validationFromEnv(process.env, role, config.llmURL + '/chat/completions', config.model, traceMetadata) : undefined
  if (budget) console.log(JSON.stringify({ event: 'validation_disarmed', ...budget.descriptor() }))
  const runGuide = config ? createModelGuide({ ...config, validationBudget: budget }, event => console.log(JSON.stringify(event)))
    : async ({ role, text, signal }) => {
      if (signal.aborted) throw new Error('cancelled')
      if (!['canary', 'health'].includes(text.trim())) throw new Error('canary_input_required')
      // A bounded fixture delay makes progress delivery/cancellation observable.
      if (text.trim() === 'canary') await delay(250, undefined, { signal })
      return JSON.stringify({ role, mode: 'canary', provider_calls: 0, business_calls: 0 })
    }
  const { app, abortActive } = createGuideApp({ role, mode, baseUrl: process.env.AGENT_PUBLIC_BASE_URL, runGuide })
  const server = app.listen(port, '0.0.0.0', () => console.log(JSON.stringify({ event: 'guide_ready', role, mode })))
  server.on('error', () => { console.error(JSON.stringify({ event: 'guide_start_failed', reason: 'listener_failed' })); process.exitCode = 1 })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { abortActive(); server.close(async () => { await bodyLog?.flush(); await telemetry?.shutdown().catch(() => {}); process.exit(0) }); setTimeout(() => process.exit(1), 5000).unref() })
} catch {
  console.error(JSON.stringify({ event: 'guide_start_failed', reason: 'invalid_config' }))
  process.exit(1)
}
