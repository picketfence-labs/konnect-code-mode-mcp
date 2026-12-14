// Dedicated demo body projection. No raw strings, headers, URLs, errors or
// unknown field names cross this boundary, even when a caller labels them safe.
const SERVICES = new Set(['chat-ui', 'insurance-guide', 'weather-guide'])
const PROTOCOLS = new Set(['http', 'a2a', 'mcp', 'llm'])
const DIRECTIONS = new Set(['request', 'response', 'refused'])
const STAGES = new Set(['ui', 'guide', 'model', 'tool'])
const ERRORS = new Set(['NONE', 'HTTP_ERROR', 'TRANSPORT_ERROR', 'INVALID_BODY', 'BODY_LIMIT'])
const CONTAINERS = new Set(['messages', 'parts', 'content', 'text', 'choices', 'message', 'delta', 'tool_calls',
  'function', 'arguments', 'result', 'structuredContent', 'guide_result', 'products', 'usage', 'data'])
const ENUMS = { role: new Set(['system', 'user', 'assistant', 'tool']),
  type: new Set(['text', 'function']), finish_reason: new Set(['stop', 'length', 'tool_calls', 'content_filter']),
  name: new Set(['execute', 'get_schema', 'list_tools', 'search', 'insurance_guide', 'weather_guide']) }
const hex = (value, length) => typeof value === 'string' && new RegExp('^[a-f0-9]{' + length + '}$').test(value) && !/^0+$/.test(value)

export function projectBody(value) {
  let nodes = 0, limited = false
  function walk(current, depth = 0) {
    if (++nodes > 512 || depth > 10) { limited = true; return '[LIMIT]' }
    if (typeof current === 'string') return '[REDACTED]'
    if (Array.isArray(current)) {
      if (current.length > 20) limited = true
      return current.slice(0, 20).map(item => walk(item, depth + 1))
    }
    if (!current || typeof current !== 'object') return current === null ? null : '[REDACTED]'
    const output = {}; let removed = 0
    for (const key of Object.keys(current)) {
      if (++nodes > 512) { limited = true; break }
      const item = current[key]
      if (CONTAINERS.has(key)) output[key] = walk(item, depth + 1)
      else if (Object.hasOwn(ENUMS, key) && ENUMS[key].has(item)) output[key] = item
      else if (key === 'isError' && typeof item === 'boolean') output[key] = item
      else removed++
    }
    if (removed) output.redacted_fields = removed
    return output
  }
  let parsed = value
  if (typeof value === 'string' && value.length > 65536) return { payload: '[LIMIT]', truncated: true }
  // Parse only the outer wire envelope. Nested user, model and tool strings are
  // never interpreted as an aggregate by the generic request/response logger.
  if (typeof value === 'string') { try { parsed = JSON.parse(value) } catch { parsed = null } }
  const safe = walk(parsed)
  const serialized = JSON.stringify(safe)
  // Bound encoded UTF-8 bytes, never a cut through a multibyte character.
  let payload = '', bytes = 0
  for (const character of serialized) {
    const size = Buffer.byteLength(character)
    if (bytes + size > 2048) { limited = true; break }
    payload += character; bytes += size
  }
  return { payload, truncated: limited }
}

// Separate output-only contract for the two fixed acceptance tasks. Individual
// identifiers/names are never kept; arbitrary numeric keys/rows are rejected.
// Callers use this only for completed Guide output, never user/model requests.
export function projectAggregate(value) {
  let current = value
  try { if (typeof current === 'string' && current.length <= 65536) current = JSON.parse(current) } catch { return undefined }
  if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined
  const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 12000
  const exact = (object, keys) => object && typeof object === 'object' && !Array.isArray(object)
    && Object.keys(object).sort().join(',') === [...keys].sort().join(',')
  if ((exact(current, ['city', 'count', 'mean']) || exact(current, ['count', 'mean']))
      && count(current.count) && current.count > 0 && typeof current.mean === 'number' && Number.isFinite(current.mean)
      && current.mean >= -100 && current.mean <= 100
      && (!Object.hasOwn(current, 'city') || typeof current.city === 'string')) {
    return { count: current.count, mean: current.mean, ...(Object.hasOwn(current, 'city') ? { city: '[REDACTED]' } : {}) }
  }
  if (!exact(current, ['total_applications', 'total_policies', 'products'])
      || !count(current.total_applications) || !count(current.total_policies) || !Array.isArray(current.products)
      || current.products.length < 1 || current.products.length > 20) return undefined
  const products = []
  for (const product of current.products) {
    if (!exact(product, ['product_id', 'applications', 'policies', 'conversion_rate_percent'])
        || typeof product.product_id !== 'string' || !count(product.applications) || !count(product.policies)
        || typeof product.conversion_rate_percent !== 'number' || !Number.isFinite(product.conversion_rate_percent)
        || product.conversion_rate_percent < 0 || product.conversion_rate_percent > 100) return undefined
    products.push({ applications: product.applications, policies: product.policies,
      conversion_rate_percent: product.conversion_rate_percent, product_id: '[REDACTED]' })
  }
  if (products.reduce((sum, row) => sum + row.applications, 0) !== current.total_applications
      || products.reduce((sum, row) => sum + row.policies, 0) !== current.total_policies) return undefined
  return { total_applications: current.total_applications, total_policies: current.total_policies, products }
}

function any(value) {
  if (typeof value === 'string') return { stringValue: value }
  if (typeof value === 'boolean') return { boolValue: value }
  return { kvlistValue: { values: Object.entries(value).map(([key, item]) => ({ key, value: any(item) })) } }
}

export function createProtectedBodyLogger(env, service, traceFields, send = globalThis.fetch) {
  if (env.E2E_BODY_LOG_ENABLED !== 'true') return undefined
  let endpoint
  try { endpoint = new URL(env.E2E_OTLP_TRACES_URL) } catch { throw new Error('invalid_body_log_config') }
  if (!SERVICES.has(service) || !hex(env.E2E_VALIDATION_RUN_ID, 32)
      || !['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
      || endpoint.pathname !== '/v1/traces'
      || !(['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) || endpoint.hostname.endsWith('.svc.cluster.local'))) throw new Error('invalid_body_log_config')
  endpoint.pathname = '/v1/logs'
  const validationRunId = env.E2E_VALIDATION_RUN_ID
  let accepted = 0, failed = 0, skipped = 0, active = 0
  const pending = new Set()
  const track = promise => { pending.add(promise); void promise.finally(() => pending.delete(promise)); return promise }
  async function emit({ protocol, direction, stage, value, error = 'NONE' }, aggregate) {
    if (!PROTOCOLS.has(protocol) || !DIRECTIONS.has(direction) || !STAGES.has(stage) || !ERRORS.has(error)) { skipped++; return false }
    let trace
    try { trace = traceFields() } catch { skipped++; return false }
    if (!hex(trace?.trace_id, 32) || !hex(trace?.span_id, 16) || active >= 32) { skipped++; return false }
    let projection
    try { projection = aggregate ? { payload: JSON.stringify(aggregate), truncated: false } : projectBody(value) } catch { skipped++; return false }
    if (Buffer.byteLength(projection.payload) > 2048) { skipped++; return false }
    const body = { schema: 'e2e.body-log/v1', protocol, direction, stage, error, ...projection, run_id: trace.trace_id,
      validation_run_id: validationRunId, protection: 'sanitized' }
    const packet = { resourceLogs: [{ resource: { attributes: [
      { key: 'service.name', value: any(service) }, { key: 'project', value: any('agent-mcp-e2e-demo') },
    ] }, scopeLogs: [{ scope: { name: 'agent-mcp-e2e', version: '1' }, logRecords: [{
      timeUnixNano: String(BigInt(Date.now()) * 1000000n), traceId: trace.trace_id, spanId: trace.span_id,
      severityNumber: 9, severityText: 'INFO', body: any(body),
    }] }] }] }
    active++
    try {
      const response = await send(endpoint.href, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(packet), redirect: 'error', signal: AbortSignal.timeout(2000) })
      if (!response.ok) throw new Error('body_log_delivery_failed')
      const reader = response.body?.getReader()
      if (!reader) throw new Error('body_log_delivery_failed')
      const chunks = []; let bytes = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          bytes += value.byteLength
          if (bytes > 4096) { void reader.cancel(); throw new Error('body_log_delivery_failed') }
          chunks.push(value)
        }
      } finally { reader.releaseLock() }
      const reply = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (Number(reply.partialSuccess?.rejectedLogRecords ?? 0) !== 0 || reply.partialSuccess?.errorMessage) throw new Error('body_log_delivery_failed')
      accepted++; return true
    } catch { failed++; return false }
    finally { active-- }
  }
  const record = event => track(emit(event))
  const recordAggregate = event => {
    const aggregate = event.direction === 'response' ? projectAggregate(event.value) : undefined
    return track(emit(event, aggregate))
  }
  async function modelFetch(sendModel, input, init) {
    void record({ protocol: 'llm', direction: 'request', stage: 'model', value: init?.body })
    try {
      const response = await sendModel(input, init)
      // The validation transport has already bounded and buffered this body.
      // Only use this adapter after that transport, never on arbitrary streams.
      void track(response.clone().json().then(value => record({ protocol: 'llm', direction: response.ok ? 'response' : 'refused',
        stage: 'model', value, error: response.ok ? 'NONE' : 'HTTP_ERROR' }), () => record({ protocol: 'llm',
        direction: 'refused', stage: 'model', value: null, error: 'INVALID_BODY' })))
      return response
    } catch (error) {
      void record({ protocol: 'llm', direction: 'refused', stage: 'model', error: 'TRANSPORT_ERROR', value: null })
      throw error
    }
  }
  return { record, recordAggregate, modelFetch, flush: async () => {
    while (pending.size) await Promise.allSettled([...pending])
  }, snapshot: () => ({ accepted, failed, skipped, active }) }
}
