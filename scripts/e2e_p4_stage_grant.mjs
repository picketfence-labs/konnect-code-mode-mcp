/** Explicit host-operator ledger/grant operations. No network or Pod mutation. */
import { openSync, closeSync, fstatSync, readFileSync, constants } from 'node:fs'
import { initializeStageLedger, issueStageGrant, stageLedgerSnapshot, stopStageLedger } from '../shared/validation-stage-ledger.mjs'
import { runtimeGrantRequest } from '../shared/validation-runtime-state.mjs'

try {
  const [operation, ...args] = process.argv.slice(2)
  const allowed = new Set(['--directory', '--run-id', '--request-file', '--grant-file', '--stage', '--expires-at', '--handoff-nonce'])
  const options = {}
  for (let i = 0; i < args.length; i++) {
    const key = args[i]
    if (key === '--execute' && !Object.hasOwn(options, key)) options[key] = true
    else if (allowed.has(key) && args[i + 1] && !args[i + 1].startsWith('--') && !Object.hasOwn(options, key)) options[key] = args[++i]
    else throw new Error('invalid_stage_arguments')
  }
  if (!['init', 'issue', 'snapshot', 'stop'].includes(operation)) throw new Error('invalid_stage_operation')
  if (operation !== 'snapshot' && options['--execute'] !== true) {
    console.log(JSON.stringify({ state: 'PREVIEW_ONLY', operation, files_written: 0,
      requires: 'Explicit --execute; this command never delivers a grant into a Pod' }))
  } else {
    const config = { directory: options['--directory'], runId: options['--run-id'] }
    let receipt
    if (operation === 'init') receipt = initializeStageLedger(config)
    else if (operation === 'snapshot') receipt = stageLedgerSnapshot(config)
    else if (operation === 'stop') receipt = { ...stopStageLedger(config),
      scope: 'Stops host issuance; revoke already delivered grants separately' }
    else {
      const fd = openSync(options['--request-file'], constants.O_RDONLY | constants.O_NOFOLLOW)
      let request
      try {
        const info = fstatSync(fd)
        if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o600
            || info.size <= 0 || info.size > 16384) throw new Error('invalid_stage_request_file')
        request = JSON.parse(readFileSync(fd))
      } finally { closeSync(fd) }
      if (options['--handoff-nonce'] !== undefined || request?.schema === 'e2e.validation-runtime-handoff/v1') {
        request = runtimeGrantRequest(request, options['--handoff-nonce'])
      }
      if (!request || Object.keys(request).sort().join(',') !== 'checkpoint,descriptor') throw new Error('invalid_stage_request_file')
      receipt = issueStageGrant({ ...config, descriptor: request.descriptor, checkpoint: request.checkpoint,
        stage: options['--stage'], grantFile: options['--grant-file'], expiresAt: Number(options['--expires-at']) })
    }
    console.log(JSON.stringify({ operation, receipt, network_calls: 0, pod_writes: 0 }))
  }
} catch (error) {
  const reason = /^(?:invalid|stage|validation)_[a-z_]+$/.test(error.message) ? error.message : 'stage_grant_operation_failed'
  console.log(JSON.stringify({ status: 'STOP', reason, network_calls: 0, pod_writes: 0 }))
  process.exitCode = 1
}
