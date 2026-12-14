/** S0-16 only: local fixed-response preload, then zero permitted Gateway dispatches. */
import { mkdirSync, lstatSync, openSync, readFileSync, closeSync, fstatSync, constants, writeFileSync, copyFileSync, chmodSync, unlinkSync, existsSync, realpathSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createValidationTransport } from '../../../shared/runtime-controls.mjs'
import { initializeStageLedger, issueStageGrant, stageLedgerSnapshot, stopStageLedger } from '../../../shared/validation-stage-ledger.mjs'

function privateBytes(path, limit) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o600
        || info.size <= 0 || info.size > limit) throw new Error('invalid_private_input')
    const bytes = readFileSync(fd)
    if (bytes.length > limit) throw new Error('invalid_private_input')
    return bytes
  } finally { closeSync(fd) }
}

export function cleanupStageBudgetCase(ledger, grantFile, { stop = stopStageLedger, remove = unlinkSync } = {}) {
  const result = { ledger_stop: 'FAIL', active_grant_removal: 'FAIL' }
  try { stop(ledger); result.ledger_stop = 'PASS' } catch {}
  // A failed issuance stop must never skip removal of a delivered grant.
  try {
    remove(grantFile)
    result.active_grant_removal = 'PASS'
  } catch (error) {
    // Only an explicit ENOENT proves prior absence. EACCES and other I/O
    // failures cannot be treated as successful removal via existsSync(false).
    if (error?.code === 'ENOENT') result.active_grant_removal = 'PASS'
  }
  return result
}

export async function runStageBudgetCase(config, realFetch = globalThis.fetch) {
  const root = resolve(config.state_directory)
  const parent = lstatSync(dirname(root))
  if (!/^[a-f0-9]{32}$/.test(config.run_id ?? '') || !parent.isDirectory()
      || parent.uid !== process.getuid() || (parent.mode & 0o777) !== 0o700
      || realpathSync(dirname(root)) !== dirname(root)) throw new Error('invalid_budget_scope')
  mkdirSync(root, { mode: 0o700 }) // Exclusive: a second invocation cannot reset this case's ledger.
  const directory = join(root, 'ledger'), runtime = join(root, 'runtime')
  mkdirSync(directory, { mode: 0o700 }); mkdirSync(runtime, { mode: 0o700 })
  const ledger = { directory, runId: config.run_id }
  initializeStageLedger(ledger)
  let fixedCalls = 0, realCalls = 0, liveTarget = false, denial = false
  const grantFile = join(runtime, 'active-grant.json')
  const budget = createValidationTransport({ role: 'probe', runId: config.run_id,
    podUid: 'host-s0-' + config.run_id, grantFile, endpoint: config.endpoint,
    model: 'e2e-s0-chat', staged: true,
    fetchImpl: async (input, init) => {
      if (liveTarget) {
        realCalls++
        const key = privateBytes(config.caller_key_file, 1024).toString('utf8').trim()
        if (!key || /\s/.test(key)) throw new Error('invalid_private_input')
        const headers = new Headers(init.headers)
        headers.set('E2E-Runtime-Key', key)
        return realFetch(input, { ...init, headers, signal: AbortSignal.timeout(10000) })
      }
      fixedCalls++
      return new Response(JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1 } }), {
        headers: { 'content-type': 'application/json' } })
    } })
  const snapshot = budget.snapshot()
  const checkpoint = Object.fromEntries(['attempts', 'spent_usd', 'reserved_usd', 'stopped', 'stage'].map(k => [k, snapshot[k]]))
  const source = join(directory, 'grant-S1-probe.json')
  let executionFailed = false, cleanup
  try {
    issueStageGrant({ ...ledger, descriptor: budget.descriptor(), checkpoint, stage: 'S1',
      grantFile: source, expiresAt: Date.now() + 60000 })
    copyFileSync(source, grantFile); chmodSync(grantFile, 0o600)
    const init = { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'e2e-s0-chat', max_tokens: 32, stream: false,
        messages: [{ role: 'user', content: 'synthetic budget negative' }] }) }
    for (let i = 0; i < 4; i++) await budget.fetch(config.endpoint, init)
    liveTarget = true
    try { await budget.fetch(config.endpoint, init) }
    catch (error) { denial = error.message === 'validation_stage_request_limit' }
  } catch { executionFailed = true }
  finally { cleanup = cleanupStageBudgetCase(ledger, grantFile) }
  let allocated = null
  try { allocated = stageLedgerSnapshot(ledger) } catch {}
  const final = budget.snapshot()
  const good = !executionFailed && denial && fixedCalls === 4 && realCalls === 0 && final.attempts === 4
    && allocated?.allocated_requests === 4 && allocated.stopped
    && cleanup.ledger_stop === 'PASS' && cleanup.active_grant_removal === 'PASS'
  return { schema: 'e2e.s0-stage-budget/v1', status: good ? 'PASS' : 'FAIL',
    run_id: config.run_id, expected_refusal: 'validation_stage_request_limit', refusal_observed: denial,
    local_fixed_response_calls: fixedCalls, real_gateway_fetch_calls: realCalls,
    runtime_attempts: final.attempts, allocated_requests: allocated?.allocated_requests ?? null,
    allocated_max_usd: allocated?.allocated_usd ?? null,
    ledger_stopped: cleanup.ledger_stop === 'PASS' && allocated?.stopped === true,
    active_grant_removed: cleanup.active_grant_removal === 'PASS', cleanup, real_provider_lakera_posts: 0,
    scope: 'Temporary host-client test only; preload uses local Responses; no live S1-S3 activation or Pod grant delivery' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 5 || process.argv[2] !== '--config' || process.argv[4] !== '--execute') {
    console.log(JSON.stringify({ state: 'DESCRIBE_ONLY', gateway_posts: 0, case: 'S0-16' }))
  } else {
    try {
      const config = JSON.parse(privateBytes(process.argv[3], 16384))
      const report = await runStageBudgetCase(config)
      console.log(JSON.stringify(report)); process.exitCode = report.status === 'PASS' ? 0 : 2
    } catch {
      console.log(JSON.stringify({ status: 'UNCONFIRMED', reason: 'stage_budget_client_failed' })); process.exitCode = 1
    }
  }
}
