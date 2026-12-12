import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, mkdirSync, rmSync, readFileSync, writeFileSync, chmodSync, statSync, existsSync } from 'node:fs'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { validationFromEnv } from '../../../shared/runtime-controls.mjs'
import { requestRuntimeControl } from '../../../shared/validation-runtime-control.mjs'
import { runtimeGrantRequest } from '../../../shared/validation-runtime-state.mjs'
import { initializeStageLedger, issueStageGrant, stageLedgerSnapshot } from '../../../shared/validation-stage-ledger.mjs'

const RUN='a'.repeat(32), endpoint='http://127.0.0.1:18180/llm/v1/chat/completions'
const init={method:'POST',body:JSON.stringify({model:'synthetic',max_tokens:32})}
const ok=()=>new Response(JSON.stringify({usage:{prompt_tokens:1,completion_tokens:1}}),{headers:{'content-type':'application/json'}})
async function setup(t, fetchImpl=async()=>ok()) {
  const root=realpathSync(mkdtempSync(join(tmpdir(),'ipc-'))), directory=join(root,'p'), ledger=join(root,'l')
  mkdirSync(ledger,{mode:0o700}); initializeStageLedger({directory:ledger,runId:RUN})
  const saved=globalThis.fetch, log=console.log; globalThis.fetch=fetchImpl; console.log=()=>{}
  const b=validationFromEnv({E2E_VALIDATION_STAGE_LEDGER:'1',E2E_VALIDATION_CONTROL:'1',
    E2E_VALIDATION_RUN_ID:RUN,POD_UID:'synthetic-pod',E2E_VALIDATION_STATE_DIRECTORY:directory,
    E2E_VALIDATION_GRANT_FILE:join(directory,'active-grant.json')},'probe',endpoint,'synthetic')
  t.after(async()=>{await b.control.close();globalThis.fetch=saved;console.log=log;rmSync(root,{recursive:true,force:true})})
  await b.control.ready
  const req=(operation,extra={})=>({schema:'e2e.runtime-control/v1',operation,expected:b.descriptor(),...extra})
  const send=(operation,extra={})=>requestRuntimeControl(directory,req(operation,extra))
  const acquire=async()=>send('handoff',{nonce:randomBytes(16).toString('hex')})
  const grant=(h,stage)=>{
    const request=runtimeGrantRequest(h.handoff,h.handoff.nonce), file=join(ledger,'grant-'+stage+'.json')
    issueStageGrant({directory:ledger,runId:RUN,...request,stage,grantFile:file,expiresAt:Date.now()+60000})
    return JSON.parse(readFileSync(file))
  }
  const deliver=(h,g)=>send('deliver',{nonce:h.handoff.nonce,state_sha256:h.handoff.state_sha256,grant:g})
  return {root,directory,ledger,b,req,send,acquire,grant,deliver}
}
test('private IPC freezes acquisition and delivers successive grants to the same counters/instance',async t=>{
  let calls=0;const c=await setup(t,async()=>{calls++;return ok()}),instance=c.b.descriptor().instance_id
  assert.equal(statSync(join(c.directory,'control.sock')).mode&0o777,0o600)
  const h=await c.acquire(), g=c.grant(h,'S1')
  await assert.rejects(c.b.fetch(endpoint,init),/quiesced/);assert.equal(calls,0)
  assert.throws(()=>c.b.runtimeHandoff(RUN),/unavailable/)
  await c.deliver(h,g)
  for(let i=0;i<4;i++)await c.b.fetch(endpoint,init)
  const next=await c.acquire();await c.deliver(next,c.grant(next,'reserve'));await c.b.fetch(endpoint,init)
  assert.equal(calls,5);assert.equal(c.b.snapshot().attempts,5);assert.equal(c.b.descriptor().instance_id,instance)
  assert.equal(stageLedgerSnapshot({directory:c.ledger,runId:RUN}).allocated_requests,8)
})
test('identity, nonce, stale handoff, invalid grant and replay are refused without dispatch',async t=>{
  const c=await setup(t),h=await c.acquire(),g=c.grant(h,'S1')
  await assert.rejects(requestRuntimeControl(c.directory,{...c.req('revoke'),expected:{...c.b.descriptor(),pod_uid:'other'}}))
  for(const change of [{nonce:RUN},{state_sha256:'0'.repeat(64)},{grant:{...g,instance_id:'other'}},
    {grant:{...g,expires_at:0}},{grant:{...g,extra:true}},{grant:{...g,stage_start_attempts:1}}]) {
    await assert.rejects(c.send('deliver',{nonce:h.handoff.nonce,state_sha256:h.handoff.state_sha256,grant:g,...change}))
    assert.equal(existsSync(join(c.directory,'active-grant.json')),false)
  }
  await assert.rejects(c.acquire());await c.deliver(h,g);await assert.rejects(c.deliver(h,g))
  await assert.rejects(c.send('handoff',{nonce:h.handoff.nonce}));assert.equal(c.b.snapshot().attempts,0)
})
test('busy and unknown-charge runtimes cannot authorize another allocation',async t=>{
  let finish;const c=await setup(t,()=>new Promise(resolve=>{finish=resolve})),h=await c.acquire()
  await c.deliver(h,c.grant(h,'S1'));const pending=c.b.fetch(endpoint,init)
  await assert.rejects(c.acquire());finish(new Response('synthetic',{status:401}));await assert.rejects(pending)
  await assert.rejects(c.acquire());assert.ok(c.b.snapshot().reserved_usd>0)
  assert.equal(stageLedgerSnapshot({directory:c.ledger,runId:RUN}).allocated_requests,4)
})
test('grant drift and permissions are refused; revoke permanently stops the instance',async t=>{
  const c=await setup(t),h=await c.acquire(),g=c.grant(h,'S1'),file=join(c.directory,'active-grant.json')
  writeFileSync(file,'{}',{mode:0o600});await assert.rejects(c.deliver(h,g))
  chmodSync(file,0o644);await assert.rejects(c.deliver(h,g));chmodSync(file,0o600)
  const r=await c.send('revoke');assert.equal(r.grant_absent,true);assert.equal(existsSync(file),false)
  await assert.rejects(c.b.fetch(endpoint,init));await assert.rejects(c.acquire());assert.equal(c.b.snapshot().stopped,true)
})
test('delivery rename followed by directory fsync failure remains stopped, allocation retained',async t=>{
  const c=await setup(t),h=await c.acquire(),g=c.grant(h,'S1'),original=fs.fsyncSync
  fs.fsyncSync=fd=>{if(fs.fstatSync(fd).isDirectory())throw new Error('private-error');return original(fd)}
  syncBuiltinESMExports()
  try{await assert.rejects(c.deliver(h,g))}finally{fs.fsyncSync=original;syncBuiltinESMExports()}
  assert.equal(c.b.snapshot().stopped,true);await assert.rejects(c.b.fetch(endpoint,init));await assert.rejects(c.acquire())
  assert.equal(stageLedgerSnapshot({directory:c.ledger,runId:RUN}).allocated_requests,4)
  await assert.rejects(c.deliver(h,g))
})
test('pre-rename failure invalidates pending authority and cleanup failure cannot return PASS',async t=>{
  for(const kind of ['rename','cleanup'])await t.test(kind,async st=>{
    const c=await setup(st),h=await c.acquire(),g=c.grant(h,'S1')
    const rename=fs.renameSync,unlink=fs.unlinkSync
    fs.renameSync=(...args)=>{if(kind==='rename'&&String(args[0]).includes('/.grant-'))throw new Error('private-rename');return rename(...args)}
    fs.unlinkSync=(...args)=>{if(kind==='cleanup'&&String(args[0]).includes('/.grant-'))throw new Error('private-cleanup');return unlink(...args)}
    syncBuiltinESMExports()
    try{await assert.rejects(c.deliver(h,g))}finally{fs.renameSync=rename;fs.unlinkSync=unlink;syncBuiltinESMExports()}
    await assert.rejects(c.deliver(h,g));await assert.rejects(c.acquire());await assert.rejects(c.b.fetch(endpoint,init))
    assert.equal(c.b.snapshot().stopped,true);assert.equal(stageLedgerSnapshot({directory:c.ledger,runId:RUN}).allocated_requests,4)
  })
})
test('client permission refusal cannot release an acquired freeze',async t=>{
  const c=await setup(t);await c.acquire()
  chmodSync(join(c.directory,'control.sock'),0o644);await assert.rejects(c.send('revoke'))
  chmodSync(join(c.directory,'control.sock'),0o600)
  await assert.rejects(c.b.fetch(endpoint,init),/quiesced/);assert.equal(c.b.snapshot().attempts,0)
  await c.send('revoke')
})
test('stalled socket has a bounded timeout and no success result',async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'ipc-stall-')));chmodSync(root,0o700)
  let connection
  const server=createServer(s=>{connection=s})
  await new Promise(resolve=>server.listen(join(root,'control.sock'),resolve));chmodSync(join(root,'control.sock'),0o600)
  try{await assert.rejects(requestRuntimeControl(root,{operation:'handoff'},20),/unconfirmed/)}
  finally{connection?.destroy();await new Promise(resolve=>server.close(resolve));rmSync(root,{recursive:true,force:true})}
})
test('real exec client carries only the bounded protocol on stdin and returns a validated handoff',async t=>{
  const c=await setup(t),request=c.req('handoff',{nonce:randomBytes(16).toString('hex')})
  const child=execFile(process.execPath,[new URL('../../../shared/validation-runtime-client.mjs',import.meta.url).pathname,c.directory],
    {timeout:5000,maxBuffer:16384})
  child.stdin.end(JSON.stringify(request))
  const result=await new Promise((resolve,reject)=>{let bytes='';child.stdout.on('data',c=>{bytes+=c});child.on('error',reject);child.on('close',code=>code===0?resolve(JSON.parse(bytes)):reject(new Error('client_failed')))})
  assert.equal(result.handoff.nonce,request.nonce);assert.equal(result.handoff.state.descriptor.instance_id,c.b.descriptor().instance_id)
  await assert.rejects(c.b.fetch(endpoint,init),/quiesced/);await c.send('revoke')
})
