/** Private same-UID IPC. No TCP listener, payloads or credentials in this protocol. */
import { createServer, createConnection } from 'node:net'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync,
  readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runtimeGrantRequest } from './validation-runtime-state.mjs'
import { isValidationCostProfile, validationStageCostProfile, validationStageLimits, validationStageSequence } from './validation-stage-ledger.mjs'

const MAX = 16384, NONCE = /^[a-f0-9]{32}$/
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const fail = () => { throw new Error('validation_control_refused') }
const keys = (x, expected) => x && typeof x === 'object' && !Array.isArray(x)
  && Object.keys(x).sort().join(',') === expected.split(',').sort().join(',')
const same = (a, b) => keys(a, Object.keys(b).join(',')) && Object.entries(b).every(([k, v]) => a[k] === v)

function privateDirectory(directory) {
  const s = lstatSync(directory)
  if (!s.isDirectory() || s.isSymbolicLink() || s.uid !== process.getuid()
      || (s.mode & 0o777) !== 0o700 || realpathSync(directory) !== directory) fail()
}
function readGrant(path) {
  let fd
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    const s = fstatSync(fd)
    if (!s.isFile() || s.uid !== process.getuid() || (s.mode & 0o777) !== 0o600 || s.size < 1 || s.size > 4096) fail()
    return readFileSync(fd)
  } catch (error) { if (error.code === 'ENOENT') return null; throw error }
  finally { if (fd !== undefined) closeSync(fd) }
}
function syncDirectory(directory) {
  const fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY)
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

/** Freeze is owned by the real budget; a lost reply never unfreezes the process. */
export function createRuntimeControl({ directory, descriptor, handoff, freeze, stop, now = Date.now }) {
  privateDirectory(directory)
  const path = join(directory, 'control.sock'), grantFile = join(directory, 'active-grant.json')
  const used = new Set(), sockets = new Set()
  let pending = null, closing = false, stopped = false
  const stopControl = () => { stopped = true; pending = null; stop() }
  function handle(r) {
    privateDirectory(directory)
    if (!r || r.schema !== 'e2e.runtime-control/v1' || !same(r.expected, descriptor())) fail()
    if (stopped && r.operation !== 'revoke') fail()
    if (r.operation === 'handoff') {
      if (!keys(r, 'schema,operation,expected,nonce') || !NONCE.test(r.nonce ?? '') || used.has(r.nonce) || pending) fail()
      // Busy/stopped/unknown-reservation checks precede freeze and issuance authority.
      const result = handoff(r.nonce)
      const old = readGrant(grantFile)
      freeze(true); used.add(r.nonce)
      pending = { handoff: result, previous_grant_sha256: old === null ? null : hash(old) }
      return { status: 'PASS', operation: 'handoff', ...pending }
    }
    if (r.operation === 'deliver') {
      if (!keys(r, 'schema,operation,expected,nonce,state_sha256,grant') || !pending
          || r.nonce !== pending.handoff.nonce || r.state_sha256 !== pending.handoff.state_sha256) fail()
      const { descriptor: d, checkpoint: c } = runtimeGrantRequest(pending.handoff, r.nonce)
      const g = r.grant, limits = validationStageLimits(g?.stage, d.role)
      const sequence = validationStageSequence(d.role, c.stage ?? g?.stage)
      const next = c.stage === null ? sequence[0] : sequence[sequence.indexOf(c.stage) + 1]
      const grantKeys = Object.keys(d).join(',') + ',stage,stage_start_attempts,stage_start_spent_usd,stage_max_requests,stage_max_usd,expires_at'
      const hasCostProfile = g && Object.hasOwn(g, 'cost_profile')
      const requiredCostProfile = validationStageCostProfile(g?.stage)
      if ((!keys(g, grantKeys) && !(hasCostProfile && keys(g, grantKeys + ',cost_profile')))
          || (hasCostProfile && !isValidationCostProfile(g.cost_profile))
          || (requiredCostProfile && (!hasCostProfile || g.cost_profile !== requiredCostProfile))
          || !Object.entries(d).every(([k, v]) => g[k] === v) || g.stage !== next
          || g.stage_start_attempts !== c.attempts || g.stage_start_spent_usd !== c.spent_usd
          || g.stage_max_requests !== limits.max_requests || g.stage_max_usd !== limits.max_usd
          || !Number.isSafeInteger(g.expires_at) || g.expires_at <= now() || g.expires_at > now() + 7200000) fail()
      const old = readGrant(grantFile)
      if ((old === null ? null : hash(old)) !== pending.previous_grant_sha256) fail()
      const bytes = JSON.stringify(g) + '\n', temporary = join(directory, '.grant-' + randomUUID())
      let fd, result
      try {
        fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
        writeFileSync(fd, bytes); fsyncSync(fd); closeSync(fd); fd = undefined
        renameSync(temporary, grantFile); syncDirectory(directory)
        result = { status: 'PASS', operation: 'deliver', grant_sha256: hash(bytes) }
      } catch {
        stopControl() // A visible rename is not evidence of successful durable delivery.
        throw new Error('validation_control_delivery_uncertain')
      } finally {
        try {
          if (fd !== undefined) closeSync(fd)
          try { unlinkSync(temporary) } catch (error) { if (error.code !== 'ENOENT') throw error }
        } catch {
          stopControl(); throw new Error('validation_control_delivery_uncertain')
        }
      }
      // Cleanup is part of success; no PASS or unfreeze can escape its failure.
      pending = null; freeze(false)
      return result
    }
    if (r.operation === 'revoke') {
      if (!keys(r, 'schema,operation,expected')) fail()
      stopControl() // Permanent for this instance, including when unlink/fsync fails.
      readGrant(grantFile)
      try { unlinkSync(grantFile) } catch (error) { if (error.code !== 'ENOENT') throw error }
      syncDirectory(directory); pending = null
      return { status: 'PASS', operation: 'revoke', stopped: true, grant_absent: true }
    }
    fail()
  }
  const server = createServer(socket => {
    sockets.add(socket); socket.setTimeout(3000, () => socket.destroy()); socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
    let bytes = Buffer.alloc(0), handled = false
    socket.on('data', chunk => {
      if (handled) { socket.destroy(); return }
      bytes = Buffer.concat([bytes, chunk])
      if (bytes.length > MAX) { socket.destroy(); return }
      if (!bytes.includes(10)) return
      handled = true
      let response
      try {
        if (bytes.indexOf(10) !== bytes.length - 1) fail()
        response = handle(JSON.parse(bytes.toString('utf8')))
      } catch { response = { status: 'STOP', reason: 'validation_control_refused' } }
      socket.end(JSON.stringify({ schema: 'e2e.runtime-control-result/v1', ...response }) + '\n')
    })
  })
  const ready = new Promise((resolve, reject) => {
    server.once('error', () => { stopControl(); reject(new Error('validation_control_unavailable')) })
    server.listen(path, () => {
      try { privateDirectory(directory); chmodSync(path, 0o600); server.unref(); resolve() }
      catch { stopControl(); server.close(); reject(new Error('validation_control_unavailable')) }
    })
  })
  server.on('error', () => stopControl())
  // Startup failure stops the budget even when the app does not await private control readiness.
  ready.catch(() => {})
  return { ready, close: async () => {
    if (closing) return
    closing = true; stopControl(); for (const socket of sockets) socket.destroy()
    await ready.catch(() => {})
    if (server.listening) await new Promise(resolve => server.close(resolve))
  } }
}

export async function requestRuntimeControl(directory, request, timeout = 3000) {
  privateDirectory(directory)
  const path = join(directory, 'control.sock'), s = lstatSync(path)
  if (!s.isSocket() || s.uid !== process.getuid() || (s.mode & 0o777) !== 0o600) fail()
  const input = Buffer.from(JSON.stringify(request) + '\n')
  if (input.length > MAX) fail()
  return new Promise((resolve, reject) => {
    const socket = createConnection(path), timer = setTimeout(() => socket.destroy(new Error('timeout')), timeout)
    let bytes = Buffer.alloc(0)
    socket.on('connect', () => socket.write(input))
    socket.on('data', chunk => { bytes = Buffer.concat([bytes, chunk]); if (bytes.length > MAX) socket.destroy(new Error('oversize')) })
    socket.on('error', () => reject(new Error('validation_control_unconfirmed')))
    socket.on('close', () => {
      clearTimeout(timer)
      try {
        if (bytes.at(-1) !== 10) fail()
        const r = JSON.parse(bytes.toString('utf8'))
        if (r.schema !== 'e2e.runtime-control-result/v1' || r.status !== 'PASS' || r.operation !== request.operation) fail()
        if (r.operation === 'handoff') {
          if (!keys(r, 'schema,status,operation,handoff,previous_grant_sha256')) fail()
          const validated = runtimeGrantRequest(r.handoff, request.nonce)
          if (!same(validated.descriptor, request.expected)
              || !(r.previous_grant_sha256 === null || /^[a-f0-9]{64}$/.test(r.previous_grant_sha256))) fail()
        } else if (r.operation === 'deliver') {
          if (!keys(r, 'schema,status,operation,grant_sha256')
              || r.grant_sha256 !== hash(JSON.stringify(request.grant) + '\n')) fail()
        } else if (r.operation === 'revoke') {
          if (!keys(r, 'schema,status,operation,stopped,grant_absent') || r.stopped !== true || r.grant_absent !== true) fail()
        } else fail()
        resolve(r)
      } catch { reject(new Error('validation_control_unconfirmed')) }
    })
  })
}
