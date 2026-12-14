import { createRuntimeControl } from './validation-runtime-control.mjs'
import { validationStageCostProfile, validationStageLimits, validationStageSequence } from './validation-stage-ledger.mjs'
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { createRuntimeStatePublisher, createRuntimeHandoff } from './validation-runtime-state.mjs'

const ROLE_LIMITS = Object.freeze({ ui: 16, insurance: 36, weather: 36, probe: 8 })
const RUN = /^[a-f0-9]{32}$/
const TYPES = new Set(['application/json'])
const REPORTED_PROVIDER_MODELS = new Set(['gemini/gemini-3.8-flash', 'gemini-3.8-flash', 'bedrock/claude-opus-5-5', 'claude-opus-5-5'])
function gatewayRequestId(response) {
  const value = response.headers.get('x-kong-request-id')
  if (typeof value !== 'string' || !/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(value)) return undefined
  return /^0+$/.test(value.replaceAll('-', '')) ? undefined : value.toLowerCase()
}
const COST_PROFILES = Object.freeze({
  'gemini-flash': Object.freeze({ name: 'gemini-flash', inputUsdPerMillion: 0.75, outputUsdPerMillion: 3.75 }),
  // Conservative accounting ceiling, not an exact provider invoice: $5 input also covers
  // cached input and cache writes without requiring the runtime to infer a cache breakdown.
  'opus-5-5-ceiling': Object.freeze({ name: 'opus-5-5-ceiling', inputUsdPerMillion: 5, outputUsdPerMillion: 20 }),
})
const costProfileForGrant = grant => {
  const explicit = Object.hasOwn(grant, 'cost_profile')
  const name = explicit ? grant.cost_profile : 'gemini-flash'
  const profile = typeof name === 'string' && Object.hasOwn(COST_PROFILES, name) ? COST_PROFILES[name] : null
  const required = validationStageCostProfile(grant.stage)
  if (required && (!explicit || name !== required)) return null
  return profile ? Object.freeze({ profile, explicit }) : null
}

/** A process starts disarmed. A grant binds one Pod/process instance to one finite run. */
export function createValidationTransport({ role, runId, podUid, grantFile, endpoint, model,
  fetchImpl = globalThis.fetch, now = Date.now, onReceipt = () => {}, onAccounting, staged = false }) {
  const limit = ROLE_LIMITS[role]
  let url
  try { url = new URL(endpoint) } catch { throw new Error('invalid_validation_config') }
  if (typeof staged !== 'boolean' || !limit || !RUN.test(runId ?? '') || !podUid || !grantFile || !model
      || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
      || !(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.svc.cluster.local'))
      || !url.pathname.endsWith('/chat/completions')) throw new Error('invalid_validation_config')
  const instanceId = randomUUID()
  const usdLimit = 10 * limit / 96
  let attempts = 0, spent = 0, reserved = 0, inFlight = 0, stopped = false
  let activeStage = null
  let sequenceStart = null
  const seenStages = new Set()
  const descriptor = () => ({ schema: staged ? 'e2e.validation-grant/v2' : 'e2e.validation-grant/v1', role, run_id: runId, pod_uid: podUid,
    instance_id: instanceId, max_requests: limit, max_usd: usdLimit })
  const snapshot = () => ({ ...descriptor(), attempts, spent_usd: spent, reserved_usd: reserved, stopped,
    ...(staged ? { stage: activeStage?.name ?? null } : {}) })

  function armed() {
    try {
      const info = lstatSync(grantFile)
      if (!info.isFile() || info.isSymbolicLink() || info.uid !== process.getuid()
          || ![0o400, 0o600].includes(info.mode & 0o777) || info.size > 4096) return false
      const grant = JSON.parse(readFileSync(grantFile, 'utf8'))
      if (!Object.entries(descriptor()).every(([key, value]) => grant[key] === value)
          || !Number.isSafeInteger(grant.expires_at) || grant.expires_at <= now()
          || grant.expires_at > now() + 2 * 60 * 60 * 1000) return false
      const cost = costProfileForGrant(grant)
      if (!cost) return false
      if (!staged) return cost
      const stageLimits = validationStageLimits(grant.stage, role)
      if (grant.stage_max_requests !== stageLimits.max_requests || grant.stage_max_usd !== stageLimits.max_usd) return false
      if (activeStage?.name !== grant.stage) {
        const firstStage = sequenceStart ?? grant.stage
        if (inFlight || reserved !== 0 || validationStageSequence(role, firstStage)[seenStages.size] !== grant.stage
            || grant.stage_start_attempts !== attempts || grant.stage_start_spent_usd !== spent) return false
        if (sequenceStart === null) sequenceStart = grant.stage
        activeStage = { name: grant.stage, startAttempts: attempts, startSpent: spent, ...stageLimits }
        seenStages.add(grant.stage)
      }
      return grant.stage_start_attempts === activeStage.startAttempts && grant.stage_start_spent_usd === activeStage.startSpent
        ? cost : false
    } catch { return false }
  }

  const transport = async (input, init = {}) => {
    if (stopped) throw new Error('validation_not_armed')
    const selectedCost = armed()
    if (!selectedCost) throw new Error('validation_not_armed')
    if (attempts >= limit || inFlight) throw new Error('validation_request_limit')
    if (staged && attempts - activeStage.startAttempts >= activeStage.max_requests) throw new Error('validation_stage_request_limit')
    const target = new URL(input instanceof Request ? input.url : String(input))
    if (target.href !== url.href || (init.method ?? 'GET').toUpperCase() !== 'POST'
        || typeof init.body !== 'string' || Buffer.byteLength(init.body) > 65536) throw new Error('invalid_validation_request')
    let body
    try { body = JSON.parse(init.body) } catch { throw new Error('invalid_validation_request') }
    if (body.max_tokens !== undefined && body.max_completion_tokens !== undefined) throw new Error('invalid_validation_request')
    const max = body.max_tokens ?? body.max_completion_tokens
    if (body.model !== model || body.stream || (body.n !== undefined && body.n !== 1)
        || !Number.isSafeInteger(max) || max < 1 || max > 2048) throw new Error('invalid_validation_request')
    // Capture the immutable grant profile before dispatch; never consult the response for rates.
    const { profile, explicit } = selectedCost
    // Reserve without cache savings. Two tokens/UTF-8 byte covers the visible request and framing.
    // This is a configured-price safety allowance, not a provider-side billing cap.
    const reservation = (Buffer.byteLength(init.body) * 2 * profile.inputUsdPerMillion
      + max * profile.outputUsdPerMillion) / 1e6
    if (spent + reserved + reservation > usdLimit) throw new Error('validation_cost_limit')
    if (staged && spent + reserved - activeStage.startSpent + reservation > activeStage.max_usd) throw new Error('validation_stage_cost_limit')
    init.signal?.throwIfAborted()
    attempts++; inFlight++; reserved += reservation
    // One terminal event per dispatched request. Pre-dispatch refusals have no charge to report.
    const accounting = { outcome: 'transport_error', http_status: null, usage_known: false,
      input_tokens: null, output_tokens: null, cost_usd: null }
    const costBasis = explicit ? { cost_profile: profile.name,
      input_usd_per_million: profile.inputUsdPerMillion, output_usd_per_million: profile.outputUsdPerMillion } : {}
    let forwarded
    try {
      try {
        const response = await fetchImpl(input, { ...init, redirect: 'error' })
        accounting.http_status = response.status
        const requestId = gatewayRequestId(response)
        if (requestId) accounting.gateway_request_id = requestId
        if (!response.ok) {
          accounting.outcome = 'http_error'
          throw new Error('validation_upstream_failed')
        }
        accounting.outcome = 'response_invalid'
        if (!TYPES.has(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase())) {
          throw new Error('validation_response_invalid')
        }
        const reader = response.body?.getReader()
        if (!reader) throw new Error('validation_response_invalid')
        const chunks = []; let bytes = 0
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            bytes += value.byteLength
            if (bytes > 262144) { void reader.cancel(); throw new Error('validation_response_invalid') }
            chunks.push(value)
          }
        } finally { reader.releaseLock() }
        let result
        try { result = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new Error('validation_response_invalid') }
        // A response-reported model is evidence from the response only, not proof
        // of serving identity or a provider CostEvent. Logical aliases are omitted.
        if (REPORTED_PROVIDER_MODELS.has(result?.model)) accounting.response_reported_model = result.model
        accounting.outcome = 'usage_unknown'
        const inputTokens = result?.usage?.prompt_tokens, outputTokens = result?.usage?.completion_tokens
        if (![inputTokens, outputTokens].every(v => Number.isSafeInteger(v) && v >= 0)
            || outputTokens > max) throw new Error('validation_usage_unknown')
        const cost = (inputTokens * profile.inputUsdPerMillion + outputTokens * profile.outputUsdPerMillion) / 1e6
        Object.assign(accounting, { outcome: 'cost_unexpected', usage_known: true,
          input_tokens: inputTokens, output_tokens: outputTokens, cost_usd: cost })
        if (cost > reservation || spent + cost > usdLimit) throw new Error('validation_cost_unexpected')
        const headers = new Headers(response.headers)
        headers.delete('content-length'); headers.delete('content-encoding')
        forwarded = new Response(Buffer.concat(chunks), { status: response.status, statusText: response.statusText, headers })
        spent += cost; reserved -= reservation
        accounting.outcome = 'success'
      } catch {
        stopped = true
        // Keep the reservation on failure: an abort or error does not prove no charge.
      }
      if (onAccounting !== undefined) {
        try {
          // Only fixed fields and validated numeric usage; never payloads, headers, URLs or errors.
          // Keep the request in flight until an asynchronous accounting sink has settled.
          await onAccounting(Object.freeze({ ...snapshot(), schema: 'e2e.validation-accounting/v1',
            attempt: attempts, reservation_usd: reservation, ...costBasis, ...accounting }))
        } catch {
          // A sink failure cannot undo a send or known spend; stop without a second notification.
          stopped = true
        }
      }
      if (stopped) throw new Error('validation_send_stopped')
      try { onReceipt({ ...snapshot(), input_tokens: accounting.input_tokens, output_tokens: accounting.output_tokens }) } catch { /* Legacy best-effort receipt. */ }
      return forwarded
    } finally { inFlight-- }
  }
  return { fetch: transport, descriptor, snapshot }
}

/** Each role runs once per conversation; serialize two roles even if the model calls in parallel. */
export function createDelegationGate() {
  const seen = new Set()
  let tail = Promise.resolve()
  return {
    async *once(role, source, signal) {
      if (!['insurance', 'weather'].includes(role) || seen.has(role)) throw new Error('guide_delegation_limit')
      seen.add(role)
      const previous = tail
      let release
      const done = new Promise(resolve => { release = resolve })
      tail = previous.then(() => done)
      let abortListener
      try {
        await Promise.race([previous, new Promise((_, reject) => {
          abortListener = () => reject(new Error('guide_delegation_aborted'))
          if (signal?.aborted) abortListener()
          else signal?.addEventListener('abort', abortListener, { once: true })
        })])
        signal?.throwIfAborted()
        yield* source()
      } finally {
        signal?.removeEventListener('abort', abortListener)
        release()
      }
    },
  }
}

export function validationFromEnv(env, role, endpoint, model, traceFields = () => ({})) {
  const staged = env.E2E_VALIDATION_STAGE_LEDGER === '1'
  const directory = env.E2E_VALIDATION_STATE_DIRECTORY
  if (staged) {
    if (!directory || !isAbsolute(directory) || resolve(directory) !== directory
        || env.E2E_VALIDATION_GRANT_FILE !== join(directory, 'active-grant.json')) throw new Error('invalid_validation_config')
  }
  function safeTrace() {
    try {
      const trace = traceFields(), safe = {}
      for (const key of ['trace_id', 'run_id', 'span_id']) {
        const value = trace[key], length = key === 'span_id' ? 16 : 32
        if (typeof value === 'string' && value.length === length && /^[a-f0-9]+$/.test(value) && !/^0+$/.test(value)) safe[key] = value
      }
      return safe
    } catch { return {} } // Optional trace acquisition cannot suppress a fixed terminal event.
  }
  const budget = createValidationTransport({ role, runId: env.E2E_VALIDATION_RUN_ID, podUid: env.POD_UID,
    grantFile: env.E2E_VALIDATION_GRANT_FILE, endpoint, model, staged,
    onAccounting: staged ? event => {
      console.log(JSON.stringify({ ...event, ...safeTrace(), event: 'validation_model_accounting', validation_run_id: event.run_id }))
    } : undefined,
    onReceipt: receipt => console.log(JSON.stringify({ event: 'validation_model_usage', ...receipt, validation_run_id: receipt.run_id, ...(staged ? safeTrace() : traceFields()) })) })
  if (!staged) return budget
  let publisher
  try { publisher = createRuntimeStatePublisher(directory) }
  catch { throw new Error('validation_runtime_state_stopped') }
  let active = 0, controlStopped = false, controlFrozen = false
  const snapshot = () => {
    const current = budget.snapshot()
    return { ...current, stopped: controlStopped || current.stopped }
  }
  function publish() {
    try { return publisher(budget.descriptor(), snapshot(), active === 0) }
    catch { controlStopped = true; throw new Error('validation_runtime_state_stopped') }
  }
  publish()
  const runtimeHandoff = nonce => {
    if (controlStopped || controlFrozen || active || budget.snapshot().stopped || budget.snapshot().reserved_usd !== 0) {
      throw new Error('validation_runtime_handoff_unavailable')
    }
    // This result is created only after the *whole* publish returned successfully,
    // including directory fsync. Visible state.json alone is not issuance authority.
    return createRuntimeHandoff(publish(), nonce)
  }
  const control = env.E2E_VALIDATION_CONTROL === '1' ? createRuntimeControl({ directory,
    descriptor: budget.descriptor, handoff: runtimeHandoff,
    freeze: value => { controlFrozen = value }, stop: () => { controlStopped = true; controlFrozen = true } }) : undefined
  return { descriptor: budget.descriptor, snapshot, runtimeHandoff, control, fetch: async (input, init) => {
    if (controlStopped) throw new Error('validation_runtime_state_stopped')
    if (controlFrozen) throw new Error('validation_runtime_quiesced')
    active++
    try { publish(); return await budget.fetch(input, init) }
    finally { active--; publish() }
  } }
}
