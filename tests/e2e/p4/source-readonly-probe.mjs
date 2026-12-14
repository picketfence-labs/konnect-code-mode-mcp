// Requires the fixed lock installed in services/guide-agent. No management API or model calls.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../../services/guide-agent/package.json', import.meta.url))
const { createMCPClient } = require('@ai-sdk/mcp')
const profile = JSON.parse(readFileSync(new URL('../../../config/context-mesh/e2e-readonly-profile.json', import.meta.url)))
const raw = process.argv.find(value => value.startsWith('--url='))?.slice(6)
if (!raw) throw new Error('Supply --url=http://localhost/mcp/agent-mcp-e2e-p1-mixed')
const url = new URL(raw)
assert.ok(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash)
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.svc.cluster.local'))
assert.equal(url.pathname, '/mcp/' + profile.interface_name)
let phase = 'initialize'
let client
function unwrap(value) {
  if (typeof value === 'string') { try { return unwrap(JSON.parse(value)) } catch { return value } }
  if (Array.isArray(value)) { const part = value.find(item => item?.type === 'text'); return part ? unwrap(part.text) : value }
  if (value?.isError) throw new Error('mcp_tool_error')
  if (value?.structuredContent) return unwrap(value.structuredContent)
  if (Array.isArray(value?.content)) return unwrap(value.content)
  if (value && typeof value === 'object' && Object.hasOwn(value, 'result') && Object.keys(value).length <= 2) return unwrap(value.result)
  return value
}
function names(value) {
  return [...unwrap(value).matchAll(/^\s*-\s+([A-Za-z0-9_.-]+)\s*:/gm)].map(match => match[1])
}
function unique(values, suffix) {
  const candidates = values.filter(value => value.endsWith(suffix))
  assert.equal(candidates.length, 1)
  return candidates[0]
}
try {
  const headers = JSON.parse(process.env.MCP_HEADERS_JSON || '{}')
  assert.ok(headers && typeof headers === 'object' && !Array.isArray(headers))
  for (const [name, value] of Object.entries(headers)) {
    assert.equal(typeof value, 'string')
    assert.ok(!['host', 'content-length', 'content-type'].includes(name.toLowerCase()))
  }
  client = await createMCPClient({ transport: { type: 'http', url: raw, headers,
    fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }) }, protocolVersionDiscovery: false,
    maxRetries: 0, initializationOptions: { timeout: 15000 } })
  const definitions = await client.listTools()
  assert.deepEqual(definitions.tools.map(tool => tool.name).sort(), ['execute', 'get_schema', 'list_tools', 'search'])
  const call = (name, args) => client.callTool({ name, arguments: args, options: { timeout: 30000 } })
  phase = 'catalog'
  const catalog = names(await call('list_tools', {}))
  assert.deepEqual([...catalog].sort(), [...profile.expected_catalog].sort())
  phase = 'denied_schemas'
  for (const name of profile.blocked_tools) {
    assert.equal(unwrap(await call('get_schema', { tools: [name], detail: 'full' })), 'Tools not found: ' + name)
  }
  let roundtrip
  if (process.argv.includes('--roundtrip')) {
    phase = 'product_health'
    const healthName = unique(catalog, '_product_dash_api_health_health_get')
    const health = unwrap(await call('execute', { code: `return await call_tool(${JSON.stringify(healthName)}, {})` }))
    assert.equal(health.status, 'ok'); assert.equal(health.service, 'product')
    phase = 'weather_aggregate'
    const remoteList = unique(catalog, '_weather_dash_proxy_dash_p1_list_tools')
    const remoteExecute = unique(catalog, '_weather_dash_proxy_dash_p1_execute')
    const remoteCatalog = names(await call('execute', { code: `return await call_tool(${JSON.stringify(remoteList)}, {})` }))
    const temperature = unique(remoteCatalog, '_getTemperatures')
    const rows = JSON.parse(readFileSync(new URL('../../../mock-api/data/temperatures.json', import.meta.url)))
      .filter(row => row.city_id === 1 && row.month === 3)
    const expected = { city_id: 1, month: 3, count: rows.length, mean: Math.round(rows.reduce((total, row) => total + row.temp, 0) / rows.length * 100) / 100 }
    const inner = `rows = (await call_tool(${JSON.stringify(temperature)}, {"city_id":1,"month":3}))["results"]\ntotal = 0\nfor row in rows:\n    total = total + row["temp"]\nreturn {"city_id":1,"month":3,"count":len(rows),"mean":round(total/len(rows),2)}`
    const weather = unwrap(await call('execute', { code: `return await call_tool(${JSON.stringify(remoteExecute)}, ${JSON.stringify({ code: inner })})` }))
    assert.deepEqual(weather, expected)
    roundtrip = { product_health: { status: health.status, service: health.service }, weather, expected }
  }
  console.log(JSON.stringify({ schema: 'agent-mcp-e2e-readonly-source-probe/v1', observed_at: new Date().toISOString(),
    pass: true, runtime_version: client.initializeResult.serverInfo.version, catalog_count: catalog.length,
    denied_schemas: profile.blocked_tools.length, roundtrip, provider_calls: 0, lakera_calls: 0, mutating_api_calls: 0,
    limits: ['No management API writes', 'No Guide/real Provider/guard/trace acceptance', 'No customer records'] }))
} catch {
  console.log(JSON.stringify({ schema: 'agent-mcp-e2e-readonly-source-probe/v1', pass: false, phase,
    provider_calls: 0, lakera_calls: 0, mutating_api_calls: 0 }))
  process.exitCode = 1
} finally { try { await client?.close() } catch { /* Never output raw URLs/headers. */ } }
