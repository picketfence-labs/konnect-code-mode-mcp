import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import { createProtectedBodyLogger, projectBody, projectAggregate } from '../../../shared/protected-body-log.mjs'

const env = { E2E_BODY_LOG_ENABLED: 'true', E2E_OTLP_TRACES_URL: 'http://127.0.0.1:4318/v1/traces', E2E_VALIDATION_RUN_ID: 'a'.repeat(32) }
const fields = () => ({ trace_id: 'b'.repeat(32), span_id: 'c'.repeat(16), password: 'PRIVATE_SENTINEL' })
test('unknown text, keys, credentials and person fields never survive the numeric projection', () => {
  const value = { messages: [{ role: 'user', content: 'PRIVATE_SENTINEL Alice synthetic.person@example.invalid 090-1234-5678' }],
    password: 'PRIVATE_SENTINEL', PRIVATE_SENTINEL: 'PRIVATE_SENTINEL', products: [{ applications: 12, customer_id: 123456, full_name: 'Alice', policies: 4 }],
    result: '{"total_applications":300,"total_policies":200,"address":"PRIVATE_SENTINEL"}' }
  const safe = projectBody(JSON.stringify(value))
  assert.ok(!safe.payload.includes('PRIVATE_SENTINEL')); assert.ok(!safe.payload.includes('Alice'))
  assert.ok(!safe.payload.includes('123456')); assert.ok(!safe.payload.includes('password'))
  assert.equal(JSON.parse(safe.payload).products[0].applications, undefined)
  assert.equal(JSON.parse(safe.payload).result, '[REDACTED]')
  assert.equal(JSON.parse(safe.payload).messages[0].content, '[REDACTED]')
})
test('code and unrecognized method names are redacted even when an envelope says sanitized', () => {
  const safe = projectBody({ protection: 'sanitized', choices: [{ message: { tool_calls: [{
    function: { name: 'PRIVATE_SENTINEL', arguments: '{"code":"PRIVATE_SENTINEL","count":10}' },
  }] } }] })
  assert.ok(!safe.payload.includes('PRIVATE_SENTINEL')); assert.ok(!safe.payload.includes('"count":10'))
})
test('limits are explicit and encoded output never exceeds 2048 bytes', () => {
  for (const value of ['x'.repeat(65537), { products: Array.from({ length: 25 }, () => ({ count: 10 })) },
    { messages: Array.from({ length: 20 }, () => ({ content: Array.from({ length: 20 }, () => ({ products: [{ count: 10 }] })) })) }]) {
    const safe = projectBody(value); assert.equal(safe.truncated, true); assert.ok(Buffer.byteLength(safe.payload) <= 2048)
  }
})
test('disabled logger makes no request; external collectors and zero IDs fail closed', async () => {
  assert.equal(createProtectedBodyLogger({}, 'chat-ui', fields), undefined)
  assert.throws(() => createProtectedBodyLogger({ ...env, E2E_OTLP_TRACES_URL: 'https://external.invalid/v1/traces' }, 'chat-ui', fields), /invalid_body_log_config/)
  assert.throws(() => createProtectedBodyLogger({ ...env, E2E_VALIDATION_RUN_ID: '0'.repeat(32) }, 'chat-ui', fields), /invalid_body_log_config/)
  let calls = 0
  const logger = createProtectedBodyLogger(env, 'chat-ui', () => ({ trace_id: '0'.repeat(32), span_id: 'c'.repeat(16) }), async () => { calls++; return new Response('{}') })
  assert.equal(await logger.record({ protocol: 'http', direction: 'request', stage: 'ui', value: {} }), false)
  assert.equal(calls, 0); assert.equal(logger.snapshot().skipped, 1)
})
test('HTTP delivery uses a separate OTLP logs endpoint, exact identities and a protected map body', async t => {
  const packets = []
  const server = http.createServer(async (req, res) => {
    assert.equal(req.url, '/v1/logs'); assert.equal(req.headers.authorization, undefined)
    let body = ''; for await (const part of req) body += part
    packets.push(JSON.parse(body)); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}')
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  const logger = createProtectedBodyLogger({ ...env, E2E_OTLP_TRACES_URL: `http://127.0.0.1:${server.address().port}/v1/traces` }, 'insurance-guide', fields)
  assert.equal(await logger.recordAggregate({ protocol: 'a2a', direction: 'response', stage: 'guide', value: '{"count":10,"mean":11.09}' }), true)
  assert.ok(!JSON.stringify(packets).includes('PRIVATE_SENTINEL'))
  const log = packets[0].resourceLogs[0].scopeLogs[0].logRecords[0]
  assert.equal(log.traceId, fields().trace_id); assert.equal(log.spanId, fields().span_id)
  const body = Object.fromEntries(log.body.kvlistValue.values.map(item => [item.key, item.value.stringValue ?? item.value.boolValue]))
  assert.equal(body.validation_run_id, env.E2E_VALIDATION_RUN_ID); assert.equal(body.stage, 'guide')
  assert.equal(body.truncated, false); assert.equal(body.protection, 'sanitized'); assert.equal(body.error, 'NONE')
  assert.deepEqual(JSON.parse(body.payload), { count: 10, mean: 11.09 })
})
test('failed, partial or rejected delivery is counted without changing business output or retrying', async () => {
  for (const send of [async () => { throw new Error('PRIVATE_SENTINEL') }, async () => new Response('{}', { status: 503 }),
    async () => new Response('{"partialSuccess":{"rejectedLogRecords":"1"}}'), async () => new Response('invalid')]) {
    let calls = 0
    const logger = createProtectedBodyLogger(env, 'chat-ui', fields, (...args) => { calls++; return send(...args) })
    const response = new Response('{"choices":[{"message":{"content":"PRIVATE_SENTINEL"}}]}')
    assert.equal(await logger.modelFetch(async () => response, 'http://localhost', { body: '{"messages":[]}' }), response)
    await logger.flush()
    assert.equal((await response.json()).choices[0].message.content, 'PRIVATE_SENTINEL')
    assert.deepEqual(logger.snapshot(), { accepted: 0, failed: 2, skipped: 0, active: 0 }); assert.equal(calls, 2)
  }
})
test('transport failure emits a fixed refusal and rethrows the same error without raw details', async () => {
  const packets = [], original = new Error('PRIVATE_SENTINEL')
  const logger = createProtectedBodyLogger(env, 'weather-guide', fields, async (_url, init) => { packets.push(JSON.parse(init.body)); return new Response('{}') })
  await assert.rejects(logger.modelFetch(async () => { throw original }, 'http://localhost', { body: '{}' }), error => error === original)
  await logger.flush()
  assert.equal(packets.length, 2); assert.ok(JSON.stringify(packets).includes('TRANSPORT_ERROR'))
  assert.ok(!JSON.stringify(packets).includes('PRIVATE_SENTINEL'))
})

test('user/model/tool JSON numbers never become generic aggregates; completed outputs have a separate bounded schema', () => {
  for (const value of [{ messages: [{ role: 'user', content: '{"count":9012345678}' }] },
    { choices: [{ message: { content: '{"count":9012345678}' } }] },
    { content: [{ type: 'text', text: '{"count":9012345678}' }] }, { arguments: { count: 9012345678 } }]) {
    assert.ok(!projectBody(value).payload.includes('9012345678'))
  }
  assert.equal(projectAggregate({ count: 9012345678, mean: 10 }), undefined)
  assert.equal(projectAggregate({ count: 10, mean: 11.09, customer_id: 12 }), undefined)
  assert.deepEqual(projectAggregate('{"city":"PRIVATE_SENTINEL","count":10,"mean":11.09}'), { city: '[REDACTED]', count: 10, mean: 11.09 })
})

test('a slow body-log sink cannot delay the model result; queued delivery is explicit and flushable', async () => {
  const releases = []
  const logger = createProtectedBodyLogger(env, 'chat-ui', fields, async () => new Promise(resolve => releases.push(() => resolve(new Response('{}')))))
  const response = new Response('{"choices":[]}')
  let timer
  try {
    const result = await Promise.race([logger.modelFetch(async () => response, 'http://localhost', { body: '{}' }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('model_result_delayed')), 100) })])
    assert.equal(result, response)
  } finally { clearTimeout(timer) }
  // The response observer runs independently of the returned business response.
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(logger.snapshot().active, 2)
  for (const release of releases) release()
  await logger.flush()
  assert.equal(logger.snapshot().accepted, 2)
})
