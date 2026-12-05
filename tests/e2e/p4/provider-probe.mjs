import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { writeFile, chmod, access } from 'node:fs/promises'

const args = Object.fromEntries(process.argv.slice(2).map(value => value.split(/=(.*)/s).slice(0, 2)))
if (args['--execute'] !== 'true' || !args['--base-url'] || !args['--output']) throw new Error('explicit_probe_arguments_required')
const base = new URL(args['--base-url'])
if (base.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
    || base.username || base.password || base.search || base.hash || !['', '/'].includes(base.pathname)) throw new Error('loopback_forward_required')
const caller = process.env.E2E_PROVIDER_PROBE_CALLER_KEY
if (!caller || caller.length < 16 || /\s/.test(caller)) throw new Error('probe_caller_key_required')
const maxRequests = Number(args['--max-requests'] ?? 8)
if (!Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 8) throw new Error('probe_request_limit')
try { await access(args['--output']); throw new Error('new_output_required') } catch (error) { if (error.code !== 'ENOENT') throw error }
const require = createRequire(new URL('../../../services/guide-agent/package.json', import.meta.url))
const { generateText, jsonSchema, stepCountIs, tool } = await import(pathToFileURL(require.resolve('ai')))
const { createOpenAICompatible } = await import(pathToFileURL(require.resolve('@ai-sdk/openai-compatible')))
const endpoint = new URL('/e2e/provider-probe/v1/chat/completions', base).href
let requests = 0, phase = 'start'
const observations = []
const receipt = { schema: 'agent-mcp-e2e-provider-probe/v1', requests: 0, max_requests: maxRequests,
  max_output_tokens: 1024, max_request_body_bytes: 4096, sdk_retries: 0, observations,
  completed: false, business_calls: 0, mcp_calls: 0, a2a_tasks: 0, lakera_calls: 0,
  limits: ['host SDK buffered protocol probe; not deployed Agent/UI or all-hop acceptance',
    'response usage/configured-price estimate is not billing acceptance'] }
const persist = async () => { receipt.requests = requests; await writeFile(args['--output'], JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 }); await chmod(args['--output'], 0o600) }
const boundedFetch = async (input, init) => {
  if (String(input) !== endpoint || init?.method !== 'POST' || requests >= maxRequests || typeof init.body !== 'string'
      || Buffer.byteLength(init.body) > 4096 || init.body.includes(caller)) throw new Error('probe_transport_bound')
  const body = JSON.parse(init.body)
  if (body.model !== 'e2e-provider-probe' || body.stream || (body.max_tokens ?? body.max_completion_tokens ?? 1024) > 1024) throw new Error('probe_payload_bound')
  requests++
  const observation = { phase, request: requests, status: null, usage: null }
  observations.push(observation); await persist()
  const supplied = new Headers(init.headers).get('x-e2e-probe-key')
  const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'application/json' })
  if (supplied) headers.set('X-E2E-Probe-Key', supplied)
  const response = await fetch(input, { ...init, headers, redirect: 'error', signal: AbortSignal.any([
    AbortSignal.timeout(30000), ...(init.signal ? [init.signal] : [])]) })
  observation.status = response.status
  const requestId = response.headers.get('x-kong-request-id') ?? response.headers.get('x-kong-llm-request-id')
  if (requestId && /^[A-Za-z0-9_-]{8,128}$/.test(requestId) && !requestId.includes(caller)) observation.request_id = requestId
  // Parse only a bounded copy for numeric usage. Never save prompts/error bodies/headers.
  const reader = response.clone().body?.getReader(); let size = 0; const parts = []
  if (reader) while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength
    if (size > 65536) { await reader.cancel(); throw new Error('probe_response_bound') } parts.push(value) }
  try {
    const parsed = JSON.parse(Buffer.concat(parts).toString())
    const usage = parsed.usage
    if (usage && ['prompt_tokens', 'completion_tokens', 'total_tokens'].every(key => Number.isInteger(usage[key]) && usage[key] >= 0)) {
      observation.usage = Object.fromEntries(['prompt_tokens', 'completion_tokens', 'total_tokens'].map(key => [key, usage[key]]))
    }
  } catch { /* The SDK handles the response; do not persist raw parse errors. */ }
  await persist(); return response
}
const minimal = { model: 'e2e-provider-probe', messages: [{ role: 'user', content: 'Reply exactly E2E_CANARY_OK.' }], max_tokens: 1024, stream: false }
try {
  await persist()
  for (const [name, key] of [['missing_key', undefined], ['wrong_key', 'fixture-invalid-probe-key']]) {
    phase = name
    const response = await boundedFetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { 'X-E2E-Probe-Key': key } : {}) }, body: JSON.stringify(minimal) })
    if (![401, 403].includes(response.status)) throw new Error('caller_auth_not_enforced')
  }
  const provider = createOpenAICompatible({ name: 'e2e-provider-probe', baseURL: new URL('/e2e/provider-probe/v1', base).href,
    headers: { 'X-E2E-Probe-Key': caller }, fetch: boundedFetch })
  phase = 'buffered_text'
  const normal = await generateText({ model: provider.chatModel('e2e-provider-probe'), prompt: minimal.messages[0].content,
    maxOutputTokens: 1024, maxRetries: 0, abortSignal: AbortSignal.timeout(60000) })
  if (!normal.text.includes('E2E_CANARY_OK')) throw new Error('missing_canary_marker')
  receipt.buffered_text_matches = true
  let executions = 0
  phase = 'tool_roundtrip'
  const result = await generateText({ model: provider.chatModel('e2e-provider-probe'),
    prompt: 'Call demo_value once with value17. After receiving the tool result, reply with that number.',
    tools: { demo_value: tool({ description: 'Return a synthetic number. Use value17.', inputSchema: jsonSchema({ type: 'object',
      properties: { value: { type: 'integer' } }, required: ['value'], additionalProperties: false }),
      execute: async ({ value }) => { if (value !== 17 || executions) throw new Error('unexpected_toy_call'); executions++; return 17 } }) },
    stopWhen: stepCountIs(2), maxOutputTokens: 1024, maxRetries: 0, abortSignal: AbortSignal.timeout(90000) })
  if (executions !== 1 || !/\b17\b/.test(result.text)) throw new Error('toy_roundtrip_failed')
  const positives = observations.filter(value => value.status === 200)
  if (!positives.length || positives.some(value => !value.usage)) throw new Error('usage_missing')
  receipt.tool_executions = executions; receipt.tool_result_matches = true
  receipt.usage = positives.reduce((sum, item) => ({ input: sum.input + item.usage.prompt_tokens, output: sum.output + item.usage.completion_tokens }), { input: 0, output: 0 })
  receipt.configured_price_estimate_usd = (receipt.usage.input * 0.75 + receipt.usage.output * 3.75) / 1e6
  receipt.completed = true; await persist(); console.log(JSON.stringify({ completed: true, requests, tool_executions: executions, usage: receipt.usage }))
} catch {
  receipt.failed_phase = phase; await persist(); console.error(JSON.stringify({ completed: false, requests, failed_phase: phase })); process.exitCode = 1
}
