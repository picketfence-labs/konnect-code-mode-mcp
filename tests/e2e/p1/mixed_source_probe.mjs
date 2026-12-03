// Read-only P1 check: API health and one-city Weather aggregate through Context Mesh.
// Run from the repository root. No provider, Lakera, or resource management calls.
import { readFileSync } from 'node:fs'

const endpoint = process.env.MCP_URL
let phase = 'validate-input'

function unwrap(value) {
  if (typeof value === 'string') {
    try { return unwrap(JSON.parse(value)) } catch { return value }
  }
  if (value?.isError) throw new Error('mcp-tool-error')
  if (value?.structuredContent) return unwrap(value.structuredContent)
  if (Array.isArray(value?.content)) {
    const item = value.content.find(c => c.type === 'text')
    if (item) return unwrap(item.text)
  }
  if (value && typeof value === 'object' && Object.hasOwn(value, 'result') && Object.keys(value).length <= 2) return unwrap(value.result)
  return value
}

function uniqueOperation(discovery, suffix) {
  const text = unwrap(discovery)
  if (typeof text !== 'string') throw new Error('unsupported-tool-catalog')
  const names = [...text.matchAll(/^\s*-\s+([A-Za-z0-9_.-]+)\s*:/gm)].map(m => m[1])
  const candidates = names.filter(name => name.endsWith(suffix))
  if (candidates.length !== 1) throw new Error('ambiguous-read-only-operation')
  return candidates[0]
}

try {
  if (!endpoint) throw new Error('missing-mcp-url')
  const url = new URL(endpoint)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.svc.cluster.local')
  if (!local || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !url.pathname.startsWith('/mcp/')) throw new Error('non-local-mcp-url')
  // Independent fixture expectation, never obtained from the service under test.
  const rows = JSON.parse(readFileSync(new URL('../../../mock-api/data/temperatures.json', import.meta.url), 'utf8'))
    .filter(row => row.city_id === 1 && row.month === 3)
  if (rows.length !== 10) throw new Error('unexpected-fixture')
  const expected = { city_id: 1, month: 3, count: rows.length, mean: Math.round(rows.reduce((sum, row) => sum + row.temp, 0) / rows.length * 100) / 100 }
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  let id = 1
  async function rpc(method, params, notification = false) {
    const body = { jsonrpc: '2.0', method, params }
    if (!notification) body.id = id++
    const response = await fetch(url, { method: 'POST', headers, redirect: 'manual', body: JSON.stringify(body), signal: AbortSignal.timeout(30000) })
    if (!response.ok) throw new Error('mcp-http-status')
    const session = response.headers.get('mcp-session-id')
    if (session) headers['Mcp-Session-Id'] = session
    const raw = await response.text()
    if (notification) return
    const data = response.headers.get('content-type')?.includes('text/event-stream')
      ? raw.split('\n').filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5))).find(item => item.id === body.id)
      : JSON.parse(raw)
    if (!data || data.error) throw new Error('mcp-rpc-error')
    return data.result
  }
  phase = 'initialize'
  const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'agent-mcp-mixed-source-probe', version: '1' } })
  headers['MCP-Protocol-Version'] = init.protocolVersion
  await rpc('notifications/initialized', {}, true)
  phase = 'discover-read-only-operations'
  const tools = (await rpc('tools/list', {})).tools.map(tool => tool.name).sort()
  if (JSON.stringify(tools) !== JSON.stringify(['execute', 'get_schema', 'list_tools', 'search'])) throw new Error('unexpected-meta-tools')
  const discovery = await rpc('tools/call', { name: 'list_tools', arguments: {} })
  const healthTool = uniqueOperation(discovery, '_product_dash_api_health_health_get')
  const remoteList = uniqueOperation(discovery, '_weather_dash_proxy_dash_p1_list_tools')
  const remoteExecute = uniqueOperation(discovery, '_weather_dash_proxy_dash_p1_execute')
  async function execute(code) {
    return unwrap(await rpc('tools/call', { name: 'execute', arguments: { code } }))
  }
  phase = 'product-health-get'
  const health = await execute(`return await call_tool(${JSON.stringify(healthTool)}, {})`)
  phase = 'remote-mcp-discovery'
  const remoteCatalog = await execute(`return await call_tool(${JSON.stringify(remoteList)}, {})`)
  const weatherTool = uniqueOperation(remoteCatalog, '_getTemperatures')
  const innerCode = `rows = (await call_tool(${JSON.stringify(weatherTool)}, {"city_id": 1, "month": 3}))["results"]\ntotal = 0\nfor row in rows:\n    total = total + row["temp"]\nreturn {"city_id": 1, "month": 3, "count": len(rows), "mean": round(total / len(rows), 2)}`
  phase = 'weather-read-only-aggregate'
  const weather = await execute(`return await call_tool(${JSON.stringify(remoteExecute)}, ${JSON.stringify({ code: innerCode })})`)
  const pass = health?.status === 'ok' && health?.service === 'product' && Object.entries(expected).every(([key, value]) => weather?.[key] === value)
  console.log(JSON.stringify({ schema: 'agent-mcp-real-mixed-roundtrip/v1', observed_at: new Date().toISOString(), pass,
    runtime_version: init.serverInfo.version, meta_tools: tools, product_health: { status: health?.status, service: health?.service },
    weather, expected, provider_calls: 0, lakera_calls: 0, limits: ['Read-only health and one-city aggregate', 'Two Code Mode layers on Weather', 'No Agent/A2A/LLM/Tempo'] }))
  process.exitCode = pass ? 0 : 1
} catch (error) {
  const known = ['mcp-tool-error', 'unsupported-tool-catalog', 'ambiguous-read-only-operation', 'missing-mcp-url', 'non-local-mcp-url', 'unexpected-fixture', 'mcp-http-status', 'mcp-rpc-error', 'unexpected-meta-tools']
  console.log(JSON.stringify({ schema: 'agent-mcp-real-mixed-roundtrip/v1', observed_at: new Date().toISOString(), pass: false, phase,
    reason: known.includes(error.message) ? error.message : error.name, provider_calls: 0, lakera_calls: 0 }))
  process.exitCode = 1
}
