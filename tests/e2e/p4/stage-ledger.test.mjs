import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, copyFileSync, chmodSync, existsSync, symlinkSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { createValidationTransport } from '../../../shared/runtime-controls.mjs'
import { initializeStageLedger, issueStageGrant, stageLedgerSnapshot, validationStageLimits, stopStageLedger } from '../../../shared/validation-stage-ledger.mjs'
import { runStageBudgetCase, cleanupStageBudgetCase } from './stage-budget-client.mjs'

const RUN = 'a'.repeat(32), NOW = 1800000000000
const endpoint = 'http://127.0.0.1:18180/e2e/s0/llm/v1/chat/completions'
const body = JSON.stringify({ model: 'e2e-s0-chat', messages: [{ role: 'user', content: 'synthetic' }], max_tokens: 32, stream: false })
const init = { method: 'POST', body }
const ok = () => new Response(JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1 } }), { headers: { 'content-type': 'application/json' } })

function context(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 's0-stage-')))
  const directory = join(root, 'ledger'), runtime = join(root, 'runtime')
  mkdirSync(directory, { mode: 0o700 }); mkdirSync(runtime, { mode: 0o700 })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const config = { directory, runId: RUN }
  initializeStageLedger(config)
  return { ...config, root, runtime }
}

function budget(c, role = 'probe', extra = {}) {
  let calls = 0
  const grantFile = join(c.runtime, 'active-grant.json')
  const b = createValidationTransport({ role, runId: RUN, podUid: 'pod-stable', grantFile, endpoint,
    model: 'e2e-s0-chat', staged: true, now: () => NOW, fetchImpl: async () => { calls++; return ok() }, ...extra })
  return { ...b, grantFile, calls: () => calls }
}

function issue(c, b, stage, extra = {}) {
  const snapshot = b.snapshot()
  const checkpoint = Object.fromEntries(['attempts', 'spent_usd', 'reserved_usd', 'stopped', 'stage'].map(k => [k, snapshot[k]]))
  const grantFile = join(c.directory, `grant-${stage}-${b.descriptor().role}.json`)
  const receipt = issueStageGrant({ ...c, descriptor: b.descriptor(), checkpoint, stage,
    grantFile, expiresAt: NOW + 60000, now: NOW, ...extra })
  return { receipt, grantFile }
}

function install(b, source) { copyFileSync(source.grantFile, b.grantFile); chmodSync(b.grantFile, 0o600) }

test('stage grant is disarmed until explicit delivery; fifth S1 send is rejected before transport', async t => {
  const c = context(t), b = budget(c)
  await assert.rejects(b.fetch(endpoint, init), /validation_not_armed/)
  assert.equal(b.calls(), 0)
  const issued = issue(c, b, 'S1')
  await assert.rejects(b.fetch(endpoint, init), /validation_not_armed/)
  install(b, issued)
  for (let i = 0; i < 4; i++) await b.fetch(endpoint, init)
  await assert.rejects(b.fetch(endpoint, init), /validation_stage_request_limit/)
  assert.equal(b.calls(), 4)
  assert.equal(b.snapshot().attempts, 4)
  assert.equal(stageLedgerSnapshot(c).allocated_requests, 4)
})

test('reserve transition keeps the same instance/counter and cannot replay an earlier stage', async t => {
  const c = context(t), b = budget(c), instance = b.descriptor().instance_id
  const first = issue(c, b, 'S1'); install(b, first)
  for (let i = 0; i < 4; i++) await b.fetch(endpoint, init)
  const next = issue(c, b, 'reserve'); install(b, next)
  for (let i = 0; i < 4; i++) await b.fetch(endpoint, init)
  assert.equal(b.snapshot().attempts, 8)
  assert.equal(b.descriptor().instance_id, instance)
  await assert.rejects(b.fetch(endpoint, init), /validation_request_limit/)
  install(b, first)
  await assert.rejects(b.fetch(endpoint, init), /validation_not_armed/)
  assert.equal(b.calls(), 8)
  assert.equal(stageLedgerSnapshot(c).allocated_requests, 8)
})

test('S2/S3 use per-stage ceilings without resetting Guide process counters', async t => {
  const c = context(t), b = budget(c, 'weather')
  const first = issue(c, b, 'S2'); install(b, first)
  for (let i = 0; i < 12; i++) await b.fetch(endpoint, init)
  await assert.rejects(b.fetch(endpoint, init), /validation_stage_request_limit/)
  const next = issue(c, b, 'S3'); install(b, next)
  for (let i = 0; i < 24; i++) await b.fetch(endpoint, init)
  await assert.rejects(b.fetch(endpoint, init), /validation_request_limit/)
  assert.equal(b.snapshot().attempts, 36)
  assert.equal(stageLedgerSnapshot(c).role_requests.weather, 36)
})

test('ledger reopen and duplicate initialization/issuance cannot reset allocations', t => {
  const c = context(t), b = budget(c)
  issue(c, b, 'S1')
  const before = readFileSync(join(c.directory, 'stage-ledger.json'))
  assert.throws(() => initializeStageLedger(c), /already_initialized/)
  assert.throws(() => issue(c, b, 'S1'), /already_allocated/)
  assert.deepEqual(readFileSync(join(c.directory, 'stage-ledger.json')), before)
  assert.equal(stageLedgerSnapshot({ directory: c.directory, runId: RUN }).allocated_requests, 4)
})

test('new process cannot reuse a grant or acquire a later-stage replacement', async t => {
  const c = context(t), b = budget(c)
  const issued = issue(c, b, 'S1'); install(b, issued)
  await b.fetch(endpoint, init)
  const fresh = budget(c)
  await assert.rejects(fresh.fetch(endpoint, init), /validation_not_armed/)
  assert.equal(fresh.calls(), 0)
  const checkpoint = { attempts: 1, spent_usd: b.snapshot().spent_usd, reserved_usd: 0, stopped: false, stage: 'S1' }
  assert.throws(() => issue(c, fresh, 'reserve', { checkpoint }), /stage_process_changed/)
  assert.equal(stageLedgerSnapshot(c).stopped, true)
  assert.equal(stageLedgerSnapshot(c).allocated_requests, 4)
})

test('uncertain grant write retains the whole allocation and stops further issuance', t => {
  const c = context(t), b = budget(c)
  const path = join(c.directory, 'grant-S1-probe.json')
  writeFileSync(path, 'occupied', { mode: 0o600 })
  assert.throws(() => issue(c, b, 'S1'), /delivery_uncertain/)
  const after = stageLedgerSnapshot(c)
  assert.equal(after.stopped, true)
  assert.equal(after.allocated_requests, 4)
  assert.equal(after.grants[0].state, 'reserved')
  assert.equal(readFileSync(path, 'utf8'), 'occupied')
  assert.throws(() => issue(c, budget(c, 'ui'), 'S3'), /ledger_stopped/)
})

test('missing/wrong-run/malformed/unsafe-mode/symlink state fails closed', t => {
  for (const variant of ['missing', 'run', 'malformed', 'mode', 'symlink']) {
    const c = context(t), path = join(c.directory, 'stage-ledger.json')
    if (variant === 'missing') rmSync(path)
    if (variant === 'run') { const s = JSON.parse(readFileSync(path)); s.run_id = 'b'.repeat(32); writeFileSync(path, JSON.stringify(s)) }
    if (variant === 'malformed') writeFileSync(path, '{')
    if (variant === 'mode') chmodSync(path, 0o644)
    if (variant === 'symlink') { const target = join(c.root, 'other'); copyFileSync(path, target); rmSync(path); symlinkSync(target, path) }
    assert.throws(() => issue(c, budget(c), 'S1'))
    assert.equal(existsSync(join(c.directory, 'grant-S1-probe.json')), false)
  }
})

test('existing lock is not cleared; a stopped ledger cannot issue a new grant', t => {
  const c = context(t), lock = join(c.directory, 'stage-ledger.lock')
  writeFileSync(lock, 'interrupted', { mode: 0o600 })
  assert.throws(() => issue(c, budget(c), 'S1'), /locked/)
  assert.equal(readFileSync(lock, 'utf8'), 'interrupted')
  rmSync(lock)
  stopStageLedger(c)
  assert.throws(() => issue(c, budget(c), 'S1'), /ledger_stopped/)
})

test('S0 allocation, unknown stage, changed limits, invalid expiry, and skipped stage never issue', t => {
  const c = context(t), b = budget(c)
  assert.throws(() => validationStageLimits('S0', 'probe'), /not_allocated/)
  for (const stage of ['S0', 'unknown', 'reserve']) assert.throws(() => issue(c, b, stage))
  assert.throws(() => issue(c, b, 'S1', { descriptor: { ...b.descriptor(), max_requests: 999 } }))
  assert.throws(() => issue(c, b, 'S1', { expiresAt: NOW - 1 }))
  assert.equal(stageLedgerSnapshot(c).allocated_requests, 0)
})

test('old v1 process refuses v2 grants and staged process refuses legacy grants', async t => {
  const c = context(t), b = budget(c)
  const issued = issue(c, b, 'S1'); install(b, issued)
  const old = createValidationTransport({ role: 'probe', runId: RUN, podUid: 'pod-stable',
    grantFile: b.grantFile, endpoint, model: 'e2e-s0-chat', now: () => NOW,
    fetchImpl: async () => { assert.fail('must not dispatch') } })
  const v1 = { ...b.descriptor(), schema: 'e2e.validation-grant/v1', expires_at: NOW + 60000 }
  writeFileSync(b.grantFile, JSON.stringify(v1))
  await assert.rejects(b.fetch(endpoint, init), /not_armed/)
  writeFileSync(b.grantFile, JSON.stringify({ ...old.descriptor(), schema: 'e2e.validation-grant/v2',
    stage: 'S1', stage_start_attempts: 0, stage_start_spent_usd: 0,
    ...Object.fromEntries(Object.entries(validationStageLimits('S1', 'probe')).map(([k, v]) => ['stage_' + k, v])), expires_at: NOW + 60000 }))
  await assert.rejects(old.fetch(endpoint, init), /not_armed/)
  assert.equal(b.calls(), 0)
})

test('all fixed stage slices total96 and at most10 configured USD, with no refund', async t => {
  const c = context(t)
  for (const [role, stages] of [['probe', ['S1', 'reserve']], ['insurance', ['S2', 'S3']],
    ['weather', ['S2', 'S3']], ['ui', ['S3']]]) {
    const b = budget(c, role)
    for (const stage of stages) {
      install(b, issue(c, b, stage))
      await b.fetch(endpoint, init)
    }
  }
  const snapshot = stageLedgerSnapshot(c)
  assert.equal(snapshot.allocated_requests, 96)
  assert.ok(snapshot.allocated_usd <= 10)
  assert.deepEqual(snapshot.role_requests, { ui: 16, insurance: 36, weather: 36, probe: 8 })
  assert.equal(snapshot.grants.length, 7)
  stopStageLedger(c)
  assert.equal(stageLedgerSnapshot(c).allocated_requests, 96)
})

test('stage cost ceiling refuses the next reservation while the role ceiling still has room', async t => {
  const c = context(t)
  const b = budget(c, 'probe', { fetchImpl: async () => new Response(JSON.stringify({
    usage: { prompt_tokens: 131072, completion_tokens: 2048 } }), { headers: { 'content-type': 'application/json' } }) })
  install(b, issue(c, b, 'S1'))
  const large = { model: 'e2e-s0-chat', max_tokens: 2048, messages: [{ role: 'user', content: '' }] }
  large.messages[0].content = 'x'.repeat(65536 - Buffer.byteLength(JSON.stringify(large)))
  const request = { method: 'POST', body: JSON.stringify(large) }
  assert.equal(Buffer.byteLength(request.body), 65536)
  for (let i = 0; i < 3; i++) await b.fetch(endpoint, request)
  await assert.rejects(b.fetch(endpoint, request), /validation_stage_cost_limit/)
  assert.equal(b.snapshot().attempts, 3)
  assert.ok(b.snapshot().spent_usd < b.descriptor().max_usd)
})

test('unknown usage retains allocation/reservation and stops later grant issuance', async t => {
  const c = context(t), b = budget(c, 'probe', { fetchImpl: async () => new Response('{}', {
    headers: { 'content-type': 'application/json' } }) })
  install(b, issue(c, b, 'S1'))
  await assert.rejects(b.fetch(endpoint, init), /validation_send_stopped/)
  assert.ok(b.snapshot().reserved_usd > 0)
  assert.throws(() => issue(c, b, 'reserve'), /stage_ledger_stopped/)
  const after = stageLedgerSnapshot(c)
  assert.equal(after.stopped, true)
  assert.equal(after.allocated_requests, 4)
})

test('two operator processes racing for the same slice issue at most one grant', async t => {
  const c = context(t), b = budget(c), snapshot = b.snapshot()
  const checkpoint = Object.fromEntries(['attempts', 'spent_usd', 'reserved_usd', 'stopped', 'stage'].map(k => [k, snapshot[k]]))
  const module = new URL('../../../shared/validation-stage-ledger.mjs', import.meta.url).href
  const code = `import { issueStageGrant } from ${JSON.stringify(module)};
    try { issueStageGrant(JSON.parse(process.argv[1])); process.stdout.write('issued') }
    catch { process.stdout.write('refused') }`
  const start = n => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, JSON.stringify({
      ...c, descriptor: b.descriptor(), checkpoint, stage: 'S1', now: NOW,
      expiresAt: NOW + 60000, grantFile: join(c.directory, `grant-race-${n}.json`) })])
    let output = ''
    child.stdout.on('data', bytes => { output += bytes })
    child.on('error', reject)
    child.on('exit', exit => exit === 0 ? resolve(output) : reject(new Error('operator_failed')))
  })
  const results = await Promise.all([start(1), start(2)])
  assert.equal(results.filter(r => r === 'issued').length, 1)
  assert.equal(stageLedgerSnapshot(c).allocated_requests, 4)
  assert.equal(stageLedgerSnapshot(c).grants.length, 1)
})

test('a lost state file cannot be reinitialized under the existing run origin', t => {
  const c = context(t), b = budget(c)
  issue(c, b, 'S1')
  const origin = readFileSync(join(c.directory, 'stage-ledger.origin'))
  rmSync(join(c.directory, 'stage-ledger.json'))
  assert.throws(() => initializeStageLedger(c), /stage_ledger_incomplete/)
  assert.deepEqual(readFileSync(join(c.directory, 'stage-ledger.origin')), origin)
  assert.equal(existsSync(join(c.directory, 'stage-ledger.json')), false)
  assert.throws(() => issue(c, b, 'reserve'))
})

test('S0-16 client exhausts only local Responses and never invokes the Gateway fetch', async t => {
  const c = context(t)
  let real = 0
  const report = await runStageBudgetCase({ run_id: RUN, state_directory: join(c.root, 'case-state'),
    endpoint, caller_key_file: join(c.root, 'never-read.key') }, async () => { real++; assert.fail('Gateway dispatch forbidden') })
  assert.equal(report.status, 'PASS')
  assert.equal(report.local_fixed_response_calls, 4)
  assert.equal(report.real_gateway_fetch_calls, 0)
  assert.equal(report.runtime_attempts, 4)
  assert.equal(report.active_grant_removed, true)
  assert.equal(real, 0)
  await assert.rejects(runStageBudgetCase({ run_id: RUN, state_directory: join(c.root, 'case-state'),
    endpoint, caller_key_file: join(c.root, 'never-read.key') }), /EEXIST/)
})

test('S0-16 cleanup removes the active grant even when stopping issuance throws', t => {
  const c = context(t), file = join(c.runtime, 'active-grant.json')
  writeFileSync(file, 'synthetic', { mode: 0o600 })
  const result = cleanupStageBudgetCase(c, file, { stop: () => { throw new Error('synthetic failure') } })
  assert.deepEqual(result, { ledger_stop: 'FAIL', active_grant_removal: 'PASS' })
  assert.equal(existsSync(file), false)
  assert.equal(stageLedgerSnapshot(c).stopped, false)
})

test('S0-16 cleanup reports failed grant removal independently of successful issuance stop', t => {
  const c = context(t), file = join(c.runtime, 'active-grant.json')
  writeFileSync(file, 'synthetic', { mode: 0o600 })
  const result = cleanupStageBudgetCase(c, file, { remove: () => { throw new Error('synthetic failure') } })
  assert.deepEqual(result, { ledger_stop: 'PASS', active_grant_removal: 'FAIL' })
  assert.equal(existsSync(file), true)
  assert.equal(stageLedgerSnapshot(c).stopped, true)
})

test('S0-16 cleanup accepts only ENOENT as absence and rejects EACCES or other IO failures', t => {
  const c = context(t), file = join(c.runtime, 'missing-grant.json')
  for (const code of ['ENOENT', 'EACCES', 'EIO']) {
    const result = cleanupStageBudgetCase(c, file, {
      remove: () => { throw Object.assign(new Error('synthetic IO failure'), { code }) }
    })
    assert.deepEqual(result, { ledger_stop: 'PASS', active_grant_removal: code === 'ENOENT' ? 'PASS' : 'FAIL' })
  }
  assert.deepEqual(cleanupStageBudgetCase(c, file), { ledger_stop: 'PASS', active_grant_removal: 'PASS' })
})
