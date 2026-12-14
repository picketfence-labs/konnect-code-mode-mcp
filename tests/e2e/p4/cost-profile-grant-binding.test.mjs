import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createValidationTransport, validationFromEnv } from '../../../shared/runtime-controls.mjs'
import { requestRuntimeControl } from '../../../shared/validation-runtime-control.mjs'
import { initializeStageLedger, issueStageGrant, stageLedgerSnapshot } from '../../../shared/validation-stage-ledger.mjs'

const RUN = 'a'.repeat(32)
const endpoint = 'http://127.0.0.1:18180/e2e/llm/v1/chat/completions'
const requestBody = JSON.stringify({ model: 'synthetic-chat', messages: [{ role: 'user', content: 'synthetic' }],
  max_tokens: 32, stream: false })
const requestInit = { method: 'POST', body: requestBody }
const response = () => new Response(JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 5 } }), {
  headers: { 'content-type': 'application/json' },
})
const cli = new URL('../../../scripts/e2e_p4_stage_grant.mjs', import.meta.url).pathname
// Darwin's per-user tmpdir can exceed the control socket's path limit.
const fixtureRoot = process.platform === 'darwin' ? '/tmp' : tmpdir()

async function fixture(t) {
  const root = realpathSync(mkdtempSync(join(fixtureRoot, 'cost-profile-binding-')))
  const directory = join(root, 'runtime'), ledger = join(root, 'ledger')
  mkdirSync(ledger, { mode: 0o700 })
  initializeStageLedger({ directory: ledger, runId: RUN })
  const savedFetch = globalThis.fetch, savedLog = console.log
  let dispatches = 0
  const accounting = []
  globalThis.fetch = async () => { dispatches++; return response() }
  console.log = line => {
    try {
      const item = JSON.parse(line)
      if (item.event === 'validation_model_accounting') accounting.push(item)
    } catch { /* Ignore non-accounting output. */ }
  }
  const budget = validationFromEnv({ E2E_VALIDATION_STAGE_LEDGER: '1', E2E_VALIDATION_CONTROL: '1',
    E2E_VALIDATION_RUN_ID: RUN, POD_UID: 'profile-fixture-pod', E2E_VALIDATION_STATE_DIRECTORY: directory,
    E2E_VALIDATION_GRANT_FILE: join(directory, 'active-grant.json') }, 'probe', endpoint, 'synthetic-chat')
  t.after(async () => {
    await budget.control.close()
    globalThis.fetch = savedFetch; console.log = savedLog
    rmSync(root, { recursive: true, force: true })
  })
  await budget.control.ready
  const request = (operation, extra = {}) => ({ schema: 'e2e.runtime-control/v1', operation,
    expected: budget.descriptor(), ...extra })
  const send = (operation, extra = {}) => requestRuntimeControl(directory, request(operation, extra))
  const handoff = await send('handoff', { nonce: randomBytes(16).toString('hex') })
  return { root, directory, ledger, budget, handoff, send, accounting, dispatches: () => dispatches }
}

function ledgerFixture(t) {
  const root = realpathSync(mkdtempSync(join(fixtureRoot, 'cost-profile-ledger-')))
  const ledger = join(root, 'ledger')
  mkdirSync(ledger, { mode: 0o700 })
  initializeStageLedger({ directory: ledger, runId: RUN })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const budget = createValidationTransport({ role: 'probe', runId: RUN, podUid: 'profile-fixture-pod',
    grantFile: join(root, 'unused-grant.json'), endpoint, model: 'synthetic-chat' })
  const descriptor = budget.descriptor()
  const checkpoint = { attempts: 0, spent_usd: 0, reserved_usd: 0, stopped: false, stage: null }
  return { root, ledger, descriptor, checkpoint, dispatches: () => 0 }
}

function issueWithCli(f, { costProfile, includeCostProfile = false } = {}) {
  const requestFile = join(f.root, 'handoff.json')
  const grantFile = join(f.ledger, 'grant-S1-probe.json')
  const handoff = f.handoff?.handoff
  const request = handoff ?? { descriptor: f.descriptor, checkpoint: f.checkpoint }
  writeFileSync(requestFile, JSON.stringify(request), { mode: 0o600 })
  const args = [cli, 'issue', '--execute', '--directory', f.ledger, '--run-id', RUN,
    '--request-file', requestFile, '--grant-file', grantFile, '--stage', 'S1',
    '--expires-at', String(Date.now() + 60_000)]
  if (handoff) args.push('--handoff-nonce', handoff.nonce)
  if (includeCostProfile) args.push('--cost-profile', costProfile)
  const child = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 5000 })
  return { child, grantFile, output: child.stdout ? JSON.parse(child.stdout) : null }
}

async function deliverAndSend(f, grant) {
  const h = f.handoff.handoff
  return f.send('deliver', { nonce: h.nonce, state_sha256: h.state_sha256, grant })
}

test('Opus profile traverses CLI issue, hash-bound ledger, private delivery, and transport', async t => {
  const f = await fixture(t)
  const issued = issueWithCli(f, { costProfile: 'opus-5-5-ceiling', includeCostProfile: true })
  assert.equal(issued.child.status, 0, issued.child.stderr)
  assert.equal(issued.output.receipt.state, 'issued')
  const grant = JSON.parse(readFileSync(issued.grantFile, 'utf8'))
  assert.equal(grant.cost_profile, 'opus-5-5-ceiling')
  const saved = stageLedgerSnapshot({ directory: f.ledger, runId: RUN })
  assert.equal(saved.grants[0].grant_sha256, createHash('sha256').update(readFileSync(issued.grantFile)).digest('hex'))
  assert.equal(saved.grants[0].grant_sha256, issued.output.receipt.grant_sha256)

  await assert.rejects(deliverAndSend(f, { ...grant, cost_profile: 'unknown' }), /unconfirmed/)
  assert.equal(existsSync(join(f.directory, 'active-grant.json')), false)
  assert.equal(f.dispatches(), 0)

  await deliverAndSend(f, grant)
  await f.budget.fetch(endpoint, requestInit)
  assert.equal(f.dispatches(), 1)
  assert.equal(f.accounting.length, 1)
  assert.equal(f.accounting[0].cost_profile, 'opus-5-5-ceiling')
  assert.equal(f.accounting[0].input_usd_per_million, 5)
  assert.equal(f.accounting[0].output_usd_per_million, 20)
  assert.equal(f.accounting[0].cost_usd, (10 * 5 + 5 * 20) / 1e6)
  assert.equal(f.budget.snapshot().spent_usd, f.accounting[0].cost_usd)
  assert.equal(stageLedgerSnapshot({ directory: f.ledger, runId: RUN }).grants[0].grant_sha256,
    issued.output.receipt.grant_sha256)
})

test('omitted cost profile preserves the legacy grant and Gemini accounting', async t => {
  const f = await fixture(t)
  const issued = issueWithCli(f)
  assert.equal(issued.child.status, 0, issued.child.stderr)
  const grant = JSON.parse(readFileSync(issued.grantFile, 'utf8'))
  assert.equal(Object.hasOwn(grant, 'cost_profile'), false)
  assert.equal(stageLedgerSnapshot({ directory: f.ledger, runId: RUN }).grants[0].grant_sha256,
    issued.output.receipt.grant_sha256)
  await deliverAndSend(f, grant)
  await f.budget.fetch(endpoint, requestInit)
  assert.equal(f.dispatches(), 1)
  assert.equal(f.accounting.length, 1)
  assert.equal(Object.hasOwn(f.accounting[0], 'cost_profile'), false)
  assert.equal(f.accounting[0].cost_usd, (10 * 0.75 + 5 * 3.75) / 1e6)
})

test('invalid CLI values and API profile types fail before ledger or grant writes', async t => {
  const f = ledgerFixture(t)
  const before = readFileSync(join(f.ledger, 'stage-ledger.json'))
  const invalidCli = issueWithCli(f, { costProfile: 'Opus-5-5-ceiling', includeCostProfile: true })
  assert.equal(invalidCli.child.status, 1)
  assert.equal(invalidCli.output.reason, 'invalid_stage_cost_profile')
  assert.equal(existsSync(invalidCli.grantFile), false)

  const request = { descriptor: f.descriptor, checkpoint: f.checkpoint }
  for (const costProfile of [null, 1, [], {}]) {
    assert.throws(() => issueStageGrant({ directory: f.ledger, runId: RUN, ...request,
      stage: 'S1', grantFile: invalidCli.grantFile, expiresAt: Date.now() + 60_000, costProfile }),
    /invalid_stage_cost_profile/)
    assert.equal(existsSync(invalidCli.grantFile), false)
  }
  assert.deepEqual(readFileSync(join(f.ledger, 'stage-ledger.json')), before)
  assert.equal(stageLedgerSnapshot({ directory: f.ledger, runId: RUN }).grants.length, 0)
  assert.equal(f.dispatches(), 0)
})
