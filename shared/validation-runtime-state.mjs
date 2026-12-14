/** Private, operator-readable checkpoints for the opt-in staged validation runtime. */
import { randomUUID } from 'node:crypto'
import { createHash } from 'node:crypto'
import { closeSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'

const SCHEMA = 'e2e.validation-runtime-state/v1'
const fail = () => { throw new Error('validation_runtime_state_invalid') }

/** Structural envelope gate; issueStageGrant independently validates descriptor and checkpoint. */
function idleRequest(state) {
  if (!state || Object.keys(state).sort().join(',') !== 'checkpoint,descriptor,idle,schema,sequence'
      || state.schema !== SCHEMA || !Number.isSafeInteger(state.sequence) || state.sequence < 1
      || state.idle !== true || state.descriptor?.schema !== 'e2e.validation-grant/v2'
      || !state.checkpoint || state.checkpoint.reserved_usd !== 0 || state.checkpoint.stopped !== false) fail()
  return { descriptor: state.descriptor, checkpoint: state.checkpoint }
}

export function createRuntimeHandoff(state, nonce) {
  idleRequest(state)
  if (typeof nonce !== 'string' || !/^[a-f0-9]{32}$/.test(nonce)) fail()
  return { schema: 'e2e.validation-runtime-handoff/v1', nonce, state,
    state_sha256: createHash('sha256').update(JSON.stringify(state)).digest('hex') }
}

export function runtimeGrantRequest(handoff, expectedNonce) {
  if (!handoff || Object.keys(handoff).sort().join(',') !== 'nonce,schema,state,state_sha256'
      || handoff.schema !== 'e2e.validation-runtime-handoff/v1'
      || typeof expectedNonce !== 'string' || !/^[a-f0-9]{32}$/.test(expectedNonce)
      || handoff.nonce !== expectedNonce
      || typeof handoff.state_sha256 !== 'string'
      || handoff.state_sha256 !== createHash('sha256').update(JSON.stringify(handoff.state)).digest('hex')) fail()
  return idleRequest(handoff.state)
}

export function createRuntimeStatePublisher(directory) {
  // One fresh directory per process. A restart cannot replace a previous process's state.
  if (!isAbsolute(directory) || realpathSync(dirname(directory)) !== dirname(directory)) fail()
  mkdirSync(directory, { mode: 0o700 })
  let sequence = 0
  return (descriptor, snapshot, idle) => {
    const info = lstatSync(directory)
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid()
        || (info.mode & 0o777) !== 0o700 || realpathSync(directory) !== directory) fail()
    const target = join(directory, 'state.json')
    try {
      const old = lstatSync(target)
      if (!old.isFile() || old.isSymbolicLink() || old.uid !== process.getuid() || (old.mode & 0o777) !== 0o600) fail()
    } catch (error) { if (error.code !== 'ENOENT') throw error }
    // Select fixed fields only, never endpoint, credential, payload, response or exception text.
    const checkpoint = Object.fromEntries(['attempts', 'spent_usd', 'reserved_usd', 'stopped', 'stage'].map(k => [k, snapshot[k]]))
    const selected = Object.fromEntries(['schema', 'role', 'run_id', 'pod_uid', 'instance_id', 'max_requests', 'max_usd'].map(k => [k, descriptor[k]]))
    const state = { schema: SCHEMA, sequence: ++sequence, idle: idle === true, descriptor: selected, checkpoint }
    const temporary = join(directory, '.state-' + randomUUID() + '.tmp')
    let fd
    try {
      fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
      writeFileSync(fd, JSON.stringify(state)); fsyncSync(fd); closeSync(fd); fd = undefined
      renameSync(temporary, target)
      const parent = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY)
      try { fsyncSync(parent) } finally { closeSync(parent) }
    } finally {
      if (fd !== undefined) closeSync(fd)
      try { unlinkSync(temporary) } catch (error) { if (error.code !== 'ENOENT') throw error }
    }
    return state
  }
}
