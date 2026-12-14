import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { validationFromEnv } from '../../../shared/runtime-controls.mjs'
import { requestRuntimeControl } from '../../../shared/validation-runtime-control.mjs'
import { initializeStageLedger, issueStageGrant, stageLedgerSnapshot,
  validationStageCostProfile, validationStageLimits, validationStageSequence } from '../../../shared/validation-stage-ledger.mjs'

const RUN = 'a'.repeat(32)
const endpoint = 'http://127.0.0.1:18180/e2e/llm/v1/chat/completions'
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
// Darwin's per-user tmpdir can also exceed the Unix socket path limit.
// mkdtemp still creates an owned, unique directory under this shorter root.
const defaultFixtureRoot = process.platform === 'darwin' ? '/tmp' : tmpdir()
const fixtureRoot = realpathSync(resolve(process.env.TASK249_P5_FIXTURE_ROOT ?? defaultFixtureRoot))
const cli = join(packageRoot, 'scripts/e2e_p4_stage_grant.mjs')
const roles = { ui: 16, insurance: 36, weather: 36, probe: 8 }
const zero = { attempts: 0, spent_usd: 0, reserved_usd: 0, stopped: false, stage: null }

function descriptor(role, runId = RUN, podUid = 'fresh-p5-pod', instanceId = '11111111-1111-4111-8111-111111111111') {
  const max = roles[role]
  return { schema: 'e2e.validation-grant/v2', role, run_id: runId, pod_uid: podUid,
    instance_id: instanceId, max_requests: max, max_usd: 10 * max / 96 }
}

function ledgerFixture(t, name = 'ledger') {
  const root = mkdtempSync(join(fixtureRoot, '.p5-fixture-'))
  const directory = join(root, name)
  mkdirSync(directory, { mode: 0o700 })
  initializeStageLedger({ directory, runId: RUN })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, directory }
}

function issue(directory, desc, checkpoint, stage, profile, suffix, expiresAt = Date.now() + 60_000) {
  return issueStageGrant({ directory, runId: desc.run_id, descriptor: desc, checkpoint, stage,
    grantFile: join(directory, `grant-${suffix}.json`), expiresAt, costProfile: profile })
}

test('P5 stage limits cap the two phases at64 total requests and preserve legacy sequences', () => {
  assert.deepEqual(validationStageSequence('probe'), ['S1', 'reserve'])
  assert.deepEqual(validationStageSequence('ui'), ['S3'])
  assert.deepEqual(validationStageSequence('weather'), ['S2', 'S3'])
  assert.deepEqual(validationStageSequence('insurance'), ['S2', 'S3'])
  assert.deepEqual(validationStageSequence('ui', 'P5_OPUS'), ['P5_OPUS', 'P5_GEMINI'])
  assert.deepEqual(validationStageSequence('weather', 'P5_OPUS'), ['P5_OPUS', 'P5_GEMINI'])
  assert.equal(validationStageCostProfile('P5_OPUS'), 'opus-5-5-ceiling')
  assert.equal(validationStageCostProfile('P5_GEMINI'), 'gemini-flash')
  assert.equal(validationStageLimits('P5_OPUS', 'ui').max_requests, 8)
  assert.equal(validationStageLimits('P5_GEMINI', 'ui').max_requests, 8)
  assert.equal(validationStageLimits('P5_OPUS', 'weather').max_requests, 12)
  assert.equal(validationStageLimits('P5_GEMINI', 'insurance').max_requests, 12)
  const phaseRequests = ['ui', 'weather', 'insurance'].reduce((sum, role) =>
    sum + validationStageLimits('P5_OPUS', role).max_requests, 0)
  assert.equal(phaseRequests, 32)
  assert.equal(phaseRequests * 2, 64)
  const phaseUsd = ['ui', 'weather', 'insurance'].reduce((sum, role) =>
    sum + validationStageLimits('P5_OPUS', role).max_usd, 0)
  assert.ok(Math.abs(phaseUsd * 2 - 10 * 64 / 96) < 1e-8)
})

test('ledger accepts fresh P5_OPUS then P5_GEMINI on the same descriptor and hashes each profile', t => {
  const f = ledgerFixture(t)
  const d = descriptor('ui')
  issue(f.directory, d, zero, 'P5_OPUS', 'opus-5-5-ceiling', 'ui-opus')
  const first = JSON.parse(readFileSync(join(f.directory, 'grant-ui-opus.json'), 'utf8'))
  assert.equal(first.cost_profile, 'opus-5-5-ceiling')
  const firstReceipt = stageLedgerSnapshot({ directory: f.directory, runId: RUN }).grants[0]
  assert.equal(firstReceipt.grant_sha256, createHash('sha256').update(readFileSync(join(f.directory, 'grant-ui-opus.json'))).digest('hex'))

  const afterOpus = { attempts: 3, spent_usd: 0.01, reserved_usd: 0, stopped: false, stage: 'P5_OPUS' }
  issue(f.directory, d, afterOpus, 'P5_GEMINI', 'gemini-flash', 'ui-gemini')
  const second = JSON.parse(readFileSync(join(f.directory, 'grant-ui-gemini.json'), 'utf8'))
  const snapshot = stageLedgerSnapshot({ directory: f.directory, runId: RUN })
  assert.equal(second.cost_profile, 'gemini-flash')
  assert.equal(snapshot.grants.length, 2)
  assert.equal(snapshot.allocated_requests, 16)
  assert.equal(snapshot.grants[0].descriptor.instance_id, snapshot.grants[1].descriptor.instance_id)
  assert.equal(snapshot.grants[0].descriptor.run_id, snapshot.grants[1].descriptor.run_id)
})

test('P5 rejects a warm start, skipped phase, duplicate grant, wrong profile, and P4/P5 mixing', t => {
  const f = ledgerFixture(t)
  const d = descriptor('ui')
  assert.throws(() => issue(f.directory, d, { ...zero, attempts: 1 }, 'P5_OPUS', 'opus-5-5-ceiling', 'warm'),
    /invalid_stage_checkpoint/)
  assert.throws(() => issue(f.directory, d, zero, 'P5_GEMINI', 'gemini-flash', 'skip'), /invalid_stage_sequence/)
  assert.throws(() => issue(f.directory, d, zero, 'P5_OPUS', 'gemini-flash', 'wrong-profile'), /invalid_stage_cost_profile/)
  assert.equal(existsSync(join(f.directory, 'grant-wrong-profile.json')), false)

  issue(f.directory, d, zero, 'P5_OPUS', 'opus-5-5-ceiling', 'first')
  assert.throws(() => issue(f.directory, d, zero, 'P5_OPUS', 'opus-5-5-ceiling', 'duplicate'), /stage_grant_already_allocated/)

  const legacy = ledgerFixture(t, 'legacy-ledger')
  const guide = descriptor('weather')
  issueStageGrant({ directory: legacy.directory, runId: RUN, descriptor: guide, checkpoint: zero,
    stage: 'S2', grantFile: join(legacy.directory, 'grant-s2.json'), expiresAt: Date.now() + 60_000 })
  const afterS2 = { attempts: 1, spent_usd: 0.01, reserved_usd: 0, stopped: false, stage: 'S2' }
  assert.throws(() => issue(legacy.directory, guide, afterS2, 'P5_GEMINI', 'gemini-flash', 'mixed'),
    /invalid_stage_sequence/)
})

test('legacy weather S2-to-S3 grants remain valid with their original checkpoints', t => {
  const f = ledgerFixture(t)
  const d = descriptor('weather')
  issueStageGrant({ directory: f.directory, runId: RUN, descriptor: d, checkpoint: zero,
    stage: 'S2', grantFile: join(f.directory, 'grant-legacy-s2.json'), expiresAt: Date.now() + 60_000,
    costProfile: 'gemini-flash' })
  const afterS2 = { attempts: 2, spent_usd: 0.01, reserved_usd: 0, stopped: false, stage: 'S2' }
  issueStageGrant({ directory: f.directory, runId: RUN, descriptor: d, checkpoint: afterS2,
    stage: 'S3', grantFile: join(f.directory, 'grant-legacy-s3.json'), expiresAt: Date.now() + 60_000 })
  const snapshot = stageLedgerSnapshot({ directory: f.directory, runId: RUN })
  assert.deepEqual(snapshot.grants.map(g => g.stage), ['S2', 'S3'])
  assert.equal(snapshot.allocated_requests, 36)
})

test('existing finite grant CLI issues P5 profiles without a new executor', t => {
  const f = ledgerFixture(t)
  const d = descriptor('ui')
  const requestFile = join(f.root, 'request.json')
  const grantFile = join(f.directory, 'grant-cli-opus.json')
  writeFileSync(requestFile, JSON.stringify({ descriptor: d, checkpoint: zero }), { mode: 0o600 })
  const result = spawnSync(process.execPath, [cli, 'issue', '--execute', '--directory', f.directory, '--run-id', RUN,
    '--request-file', requestFile, '--grant-file', grantFile, '--stage', 'P5_OPUS', '--expires-at', String(Date.now() + 60_000),
    '--cost-profile', 'opus-5-5-ceiling'], { encoding: 'utf8', timeout: 5_000 })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).receipt.state, 'issued')
  assert.equal(JSON.parse(readFileSync(grantFile, 'utf8')).cost_profile, 'opus-5-5-ceiling')
})

async function runtimeFixture(t, fetchResponse) {
  const root = mkdtempSync(join(fixtureRoot, '.p5-runtime-fixture-'))
  const runtimeParent = join(root, 'runtime')
  mkdirSync(runtimeParent, { mode: 0o700 })
  const runtime = join(runtimeParent, 'ui')
  const ledger = join(root, 'ledger')
  mkdirSync(ledger, { mode: 0o700 })
  initializeStageLedger({ directory: ledger, runId: RUN })
  const savedFetch = globalThis.fetch, savedLog = console.log
  const accounting = []
  let dispatches = 0
  globalThis.fetch = async (...args) => { dispatches++; return fetchResponse(...args) }
  console.log = line => {
    try {
      const event = JSON.parse(line)
      if (event.event === 'validation_model_accounting') accounting.push(event)
    } catch { /* Ignore non-accounting output. */ }
  }
  const budget = validationFromEnv({ E2E_VALIDATION_STAGE_LEDGER: '1', E2E_VALIDATION_CONTROL: '1',
    E2E_VALIDATION_RUN_ID: RUN, POD_UID: 'fresh-p5-ui-pod', E2E_VALIDATION_STATE_DIRECTORY: runtime,
    E2E_VALIDATION_GRANT_FILE: join(runtime, 'active-grant.json') }, 'ui', endpoint, 'e2e-provider')
  t.after(async () => {
    await budget.control.close()
    globalThis.fetch = savedFetch
    console.log = savedLog
    rmSync(root, { recursive: true, force: true })
  })
  await budget.control.ready
  const request = (operation, extra = {}) => ({ schema: 'e2e.runtime-control/v1', operation,
    expected: budget.descriptor(), ...extra })
  const send = (operation, extra = {}) => requestRuntimeControl(runtime, request(operation, extra))
  const grantStage = async (stage, profile, suffix) => {
    const nonce = randomBytes(16).toString('hex')
    const handoff = await send('handoff', { nonce })
    const state = handoff.handoff.state
    const receipt = issue(ledger, budget.descriptor(), state.checkpoint, stage, profile, suffix)
    const grant = JSON.parse(readFileSync(join(ledger, `grant-${suffix}.json`), 'utf8'))
    await send('deliver', { nonce, state_sha256: handoff.handoff.state_sha256, grant })
    return receipt
  }
  const body = JSON.stringify({ model: 'e2e-provider', messages: [{ role: 'user', content: 'synthetic fixture' }], max_tokens: 64, stream: false })
  const requestModel = () => budget.fetch(endpoint, { method: 'POST', body })
  return { root, ledger, runtime, budget, send, grantStage, requestModel, accounting,
    dispatches: () => dispatches, restore: () => { globalThis.fetch = savedFetch; console.log = savedLog } }
}

test('one UI runtime changes from Opus to Gemini only through the fresh second-stage handoff', async t => {
  const response = async () => new Response(JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 5 } }), {
    headers: { 'content-type': 'application/json' },
  })
  const f = await runtimeFixture(t, response)
  assert.deepEqual(f.budget.snapshot(), { ...f.budget.descriptor(), attempts: 0, spent_usd: 0,
    reserved_usd: 0, stopped: false, stage: null })
  await f.grantStage('P5_OPUS', 'opus-5-5-ceiling', 'ui-opus')
  await f.requestModel()
  await f.grantStage('P5_GEMINI', 'gemini-flash', 'ui-gemini')
  await f.requestModel()
  assert.equal(f.dispatches(), 2)
  assert.equal(f.budget.snapshot().attempts, 2)
  assert.equal(f.budget.snapshot().stage, 'P5_GEMINI')
  assert.deepEqual(f.accounting.map(e => [e.stage, e.cost_profile]), [
    ['P5_OPUS', 'opus-5-5-ceiling'], ['P5_GEMINI', 'gemini-flash'],
  ])
  assert.ok(f.accounting.every(e => e.run_id === RUN && e.pod_uid === 'fresh-p5-ui-pod'
    && e.instance_id === f.budget.descriptor().instance_id))
  await f.send('revoke')
})

test('unknown P5 reservation retains its ceiling and refuses the Gemini transition', async t => {
  const f = await runtimeFixture(t, async () => new Response(JSON.stringify({ usage: null }), {
    headers: { 'content-type': 'application/json' },
  }))
  await f.grantStage('P5_OPUS', 'opus-5-5-ceiling', 'ui-opus')
  await assert.rejects(f.requestModel(), /validation_send_stopped/)
  assert.equal(f.dispatches(), 1)
  assert.equal(f.budget.snapshot().stopped, true)
  assert.ok(f.budget.snapshot().reserved_usd > 0)
  assert.equal(f.accounting[0].outcome, 'usage_unknown')
  await assert.rejects(f.send('handoff', { nonce: randomBytes(16).toString('hex') }), /validation_control_unconfirmed/)
  assert.equal(stageLedgerSnapshot({ directory: f.ledger, runId: RUN }).grants.length, 1)
})
