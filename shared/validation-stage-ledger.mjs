import { randomUUID, createHash } from 'node:crypto'
import { constants, openSync, closeSync, fstatSync, fsyncSync, lstatSync,
  readFileSync, writeFileSync, renameSync, unlinkSync, realpathSync } from 'node:fs'
import { resolve, dirname, basename, join } from 'node:path'

// This host-owned ledger allocates entire grant ceilings, not observed charges.
// Unused or uncertain allocations are never refunded within a run.
const ROLES = Object.freeze({ ui: 16, insurance: 36, weather: 36, probe: 8 })
const STAGES = Object.freeze({ S0: {}, S1: { probe: 4 },
  S2: { insurance: 12, weather: 12 }, S3: { ui: 16, insurance: 24, weather: 24 },
  P5_OPUS: { ui: 8, insurance: 12, weather: 12 },
  P5_GEMINI: { ui: 8, insurance: 12, weather: 12 },
  reserve: { probe: 4 } })
const COST_PROFILES = Object.freeze(['gemini-flash', 'opus-5-5-ceiling'])
const P5_COST_PROFILES = Object.freeze({ P5_OPUS: 'opus-5-5-ceiling', P5_GEMINI: 'gemini-flash' })
const RUN = /^[a-f0-9]{32}$/
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const fail = reason => { throw new Error(reason) }
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

export function validationStageLimits(stage, role) {
  const count = Object.hasOwn(STAGES, stage) && Object.hasOwn(STAGES[stage], role) ? STAGES[stage][role] : 0
  if (!count) fail('validation_stage_not_allocated')
  return { max_requests: count, max_usd: Math.floor(10 * count / 96 * 1e9) / 1e9 }
}

export function isValidationCostProfile(value) {
  return typeof value === 'string' && COST_PROFILES.includes(value)
}

function rootPath(directory) {
  const root = resolve(directory)
  const info = lstatSync(root)
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid()
      || (info.mode & 0o777) !== 0o700 || realpathSync(root) !== root) fail('invalid_stage_directory')
  return root
}

function readPrivate(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o600
        || info.size <= 0 || info.size > 65536) fail('invalid_stage_file')
    return readFileSync(fd)
  } finally { closeSync(fd) }
}

function syncDirectory(root) {
  const fd = openSync(root, constants.O_RDONLY)
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

function writeExclusive(path, bytes) {
  const fd = openSync(path, 'wx', 0o600)
  try { writeFileSync(fd, bytes); fsyncSync(fd) } finally { closeSync(fd) }
}

function replaceState(root, state) {
  const temporary = join(root, '.stage-' + randomUUID() + '.tmp')
  writeExclusive(temporary, JSON.stringify(state) + '\n')
  // If rename/fsync fails, keep the lock and any temporary file for reconciliation.
  renameSync(temporary, join(root, 'stage-ledger.json'))
  syncDirectory(root)
}

export function validationStageSequence(role, firstStage = null) {
  // P5 is a deliberately finite two-profile run. The first proposed stage selects
  // the sequence, but P5_OPUS remains its only valid entry point.
  if (firstStage === 'P5_OPUS' || firstStage === 'P5_GEMINI') {
    if (role === 'ui' || role === 'insurance' || role === 'weather') return ['P5_OPUS', 'P5_GEMINI']
    fail('invalid_stage_role')
  }
  if (role === 'probe') return ['S1', 'reserve']
  if (role === 'ui') return ['S3']
  if (role === 'insurance' || role === 'weather') return ['S2', 'S3']
  fail('invalid_stage_role')
}

export function validationStageCostProfile(stage) {
  return Object.hasOwn(P5_COST_PROFILES, stage) ? P5_COST_PROFILES[stage] : null
}

function descriptorValid(d, runId) {
  if (!d || typeof d !== 'object' || Array.isArray(d)
      || Object.keys(d).sort().join(',') !== 'instance_id,max_requests,max_usd,pod_uid,role,run_id,schema'
      || d.schema !== 'e2e.validation-grant/v2' || d.run_id !== runId
      || typeof d.pod_uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(d.pod_uid)
      || !UUID.test(d.instance_id ?? '')) fail('invalid_stage_descriptor')
  if (!Object.hasOwn(ROLES, d.role) || d.max_requests !== ROLES[d.role]
      || d.max_usd !== 10 * ROLES[d.role] / 96) fail('invalid_stage_descriptor')
}

function checkedState(root, runId) {
  if (!RUN.test(runId ?? '')) fail('invalid_stage_run')
  const originBytes = readPrivate(join(root, 'stage-ledger.origin'))
  const origin = JSON.parse(originBytes.toString('utf8'))
  if (origin.schema !== 'e2e.stage-origin/v1' || origin.run_id !== runId || !UUID.test(origin.nonce ?? '')) fail('invalid_stage_origin')
  const s = JSON.parse(readPrivate(join(root, 'stage-ledger.json')).toString('utf8'))
  if (!s || Object.keys(s).sort().join(',') !== 'grants,origin_sha256,run_id,schema,stopped'
      || s.schema !== 'e2e.stage-ledger/v1' || s.run_id !== runId || s.origin_sha256 !== hash(originBytes)
      || typeof s.stopped !== 'boolean' || !Array.isArray(s.grants) || s.grants.length > 8) fail('invalid_stage_state')
  const slots = new Set(), files = new Set(), roleRequests = Object.fromEntries(Object.keys(ROLES).map(role => [role, 0]))
  let requests = 0, usd = 0
  for (const grant of s.grants) {
    if (!grant || Object.keys(grant).sort().join(',') !== 'checkpoint,descriptor,grant_file,grant_sha256,stage,state'
        || !['reserved', 'issued'].includes(grant.state)
        || !/^grant-[A-Za-z0-9_-]+\.json$/.test(grant.grant_file ?? '')
        || !/^[a-f0-9]{64}$/.test(grant.grant_sha256 ?? '')) fail('invalid_stage_state')
    const d = grant.descriptor
    descriptorValid(d, runId)
    const slot = grant.stage + ':' + d.role
    if (slots.has(slot) || files.has(grant.grant_file)) fail('invalid_stage_state')
    slots.add(slot); files.add(grant.grant_file)
    if (grant.state === 'issued' && hash(readPrivate(join(root, grant.grant_file))) !== grant.grant_sha256) fail('invalid_stage_grant_file')
    const limits = validationStageLimits(grant.stage, d.role)
    const earlier = s.grants.slice(0, s.grants.indexOf(grant)).filter(g => g.descriptor.role === d.role)
    checkpointValid(grant.checkpoint, d, grant.stage, earlier)
    requests += limits.max_requests; usd += limits.max_usd; roleRequests[d.role] += limits.max_requests
  }
  if (requests > 96 || usd > 10 || Object.entries(roleRequests).some(([role, count]) => count > ROLES[role])) fail('invalid_stage_state')
  return { state: s, allocated_requests: requests, allocated_usd: usd, role_requests: roleRequests }
}

function locked(root, action) {
  const path = join(root, 'stage-ledger.lock')
  let fd
  try { fd = openSync(path, 'wx', 0o600) } catch { fail('stage_ledger_locked') }
  let safeToUnlock = false
  try {
    const result = action(() => { safeToUnlock = true })
    safeToUnlock = true
    return result
  } finally {
    closeSync(fd)
    if (safeToUnlock) { unlinkSync(path); syncDirectory(root) }
  }
}

function checkpointValid(c, descriptor, stage, earlier) {
  if (!c || Object.keys(c).sort().join(',') !== 'attempts,reserved_usd,spent_usd,stage,stopped'
      || !Number.isSafeInteger(c.attempts) || c.attempts < 0 || c.attempts > descriptor.max_requests
      || !Number.isFinite(c.spent_usd) || c.spent_usd < 0 || c.spent_usd > descriptor.max_usd
      || c.reserved_usd !== 0 || c.stopped !== false) fail('invalid_stage_checkpoint')
  const firstStage = earlier.length ? earlier[0].stage : stage
  if (validationStageSequence(descriptor.role, firstStage)[earlier.length] !== stage) fail('invalid_stage_sequence')
  if (!earlier.length) {
    if (c.attempts !== 0 || c.spent_usd !== 0 || c.stage !== null) fail('invalid_stage_checkpoint')
  } else {
    const previous = earlier.at(-1), d = previous.descriptor
    const limits = validationStageLimits(previous.stage, descriptor.role)
    if (descriptor.pod_uid !== d.pod_uid || descriptor.instance_id !== d.instance_id) fail('stage_process_changed')
    if (c.stage !== previous.stage || c.attempts < previous.checkpoint.attempts
        || c.attempts - previous.checkpoint.attempts > limits.max_requests
        || c.spent_usd < previous.checkpoint.spent_usd
        || c.spent_usd - previous.checkpoint.spent_usd > limits.max_usd + 1e-12) fail('invalid_stage_checkpoint')
  }
}

export function initializeStageLedger({ directory, runId }) {
  const root = rootPath(directory)
  if (!RUN.test(runId ?? '')) fail('invalid_stage_run')
  return locked(root, allowUnlock => {
    try {
      readPrivate(join(root, 'stage-ledger.json'))
      checkedState(root, runId); allowUnlock(); fail('stage_ledger_already_initialized')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    // Keep a separate one-time origin marker: losing the state file must not permit init/reset.
    const originBytes = JSON.stringify({ schema: 'e2e.stage-origin/v1', run_id: runId, nonce: randomUUID() }) + '\n'
    try { writeExclusive(join(root, 'stage-ledger.origin'), originBytes) } catch (error) {
      if (error.code === 'EEXIST') { allowUnlock(); fail('stage_ledger_incomplete') }
      throw error
    }
    syncDirectory(root)
    writeExclusive(join(root, 'stage-ledger.json'), JSON.stringify({
      schema: 'e2e.stage-ledger/v1', origin_sha256: hash(originBytes), run_id: runId, stopped: false, grants: [] }) + '\n')
    syncDirectory(root)
    return stageLedgerSnapshot({ directory: root, runId })
  })
}

export function stageLedgerSnapshot({ directory, runId }) {
  const checked = checkedState(rootPath(directory), runId)
  return { ...checked.state, allocated_requests: checked.allocated_requests,
    allocated_usd: checked.allocated_usd, role_requests: checked.role_requests }
}

/** Trusted host operator only. Never auto-call from an application startup path. */
export function issueStageGrant(options) {
  const { directory, runId, descriptor, checkpoint, stage, grantFile, expiresAt, now = Date.now() } = options
  const hasCostProfile = Object.hasOwn(options, 'costProfile')
  const { costProfile } = options
  if (hasCostProfile && !isValidationCostProfile(costProfile)) fail('invalid_stage_cost_profile')
  const requiredCostProfile = validationStageCostProfile(stage)
  if (requiredCostProfile && (!hasCostProfile || costProfile !== requiredCostProfile)) fail('invalid_stage_cost_profile')
  const root = rootPath(directory)
  descriptorValid(descriptor, runId)
  const limits = validationStageLimits(stage, descriptor.role)
  if (!Number.isSafeInteger(expiresAt) || !Number.isSafeInteger(now)
      || expiresAt <= now || expiresAt > now + 2 * 60 * 60 * 1000) fail('invalid_stage_expiry')
  const file = resolve(grantFile)
  if (dirname(file) !== root || !/^grant-[A-Za-z0-9_-]+\.json$/.test(basename(file))) fail('invalid_stage_grant_path')
  const bytes = JSON.stringify({ ...descriptor, stage, stage_start_attempts: checkpoint?.attempts,
    stage_start_spent_usd: checkpoint?.spent_usd, stage_max_requests: limits.max_requests,
    stage_max_usd: limits.max_usd, expires_at: expiresAt,
    ...(hasCostProfile ? { cost_profile: costProfile } : {}) }) + '\n'
  return locked(root, allowUnlock => {
    const { state } = checkedState(root, runId)
    if (state.stopped || state.grants.some(g => g.state !== 'issued')) { allowUnlock(); fail('stage_ledger_stopped') }
    if (state.grants.some(g => (g.stage === stage && g.descriptor.role === descriptor.role)
        || g.grant_file === basename(file))) { allowUnlock(); fail('stage_grant_already_allocated') }
    if (checkpoint?.stopped === true) {
      state.stopped = true; replaceState(root, state); allowUnlock(); fail('stage_ledger_stopped')
    }
    const earlier = state.grants.filter(g => g.descriptor.role === descriptor.role)
    try { checkpointValid(checkpoint, descriptor, stage, earlier) } catch (error) {
      if (error.message === 'stage_process_changed') { state.stopped = true; replaceState(root, state) }
      allowUnlock(); throw error
    }
    const grant = { descriptor: { ...descriptor }, checkpoint: { ...checkpoint }, stage, grant_file: basename(file), grant_sha256: hash(bytes), state: 'reserved' }
    // Persist the entire ceiling before writing a grant that can arm a process.
    state.grants.push(grant)
    replaceState(root, state)
    try {
      writeExclusive(file, bytes)
      syncDirectory(root)
      grant.state = 'issued'
      replaceState(root, state)
    } catch {
      state.stopped = true
      replaceState(root, state)
      allowUnlock()
      fail('stage_grant_delivery_uncertain')
    }
    return { state: 'issued', grant_sha256: grant.grant_sha256,
      descriptor: { ...descriptor }, expires_at: expiresAt }
  })
}

export function stopStageLedger({ directory, runId }) {
  const root = rootPath(directory)
  return locked(root, () => {
    const { state } = checkedState(root, runId)
    state.stopped = true
    replaceState(root, state)
    return { stopped: true }
  })
}
