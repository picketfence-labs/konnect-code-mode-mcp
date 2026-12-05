import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { readFile, access } from 'node:fs/promises'

const caller='fixture-provider-probe-caller'
let requests=0,rejectValid=false
const server=http.createServer(async(req,res)=>{
 requests++;let raw='';for await(const part of req)raw+=part
 assert.ok(!raw.includes(caller));const body=JSON.parse(raw)
 res.setHeader('Content-Type','application/json');res.setHeader('X-Kong-Request-Id',`fixture-request-${requests}`)
 const key=req.headers['x-e2e-probe-key']
 if(key!==caller||rejectValid){
  res.writeHead(401);res.end(JSON.stringify({message:!key?'No API key found in request':'Invalid authentication credentials',debug:caller}));return
 }
 const hasTools=!!body.tools,final=body.messages.some(x=>x.role==='tool')
 const message=!hasTools?{role:'assistant',content:'E2E_CANARY_OK'}:final?{role:'assistant',content:'17'}:
  {role:'assistant',content:null,tool_calls:[{id:'toy-call',type:'function',function:{name:'demo_value',arguments:'{"value":17}'}}]}
 res.end(JSON.stringify({id:'fixture-response',object:'chat.completion',created:0,model:body.model,
  choices:[{index:0,message,finish_reason:hasTools&&!final?'tool_calls':'stop'}],usage:{prompt_tokens:20,completion_tokens:5,total_tokens:25}}))
})
server.listen(0,'127.0.0.1');await once(server,'listening')
const program=new URL('./provider-probe.mjs',import.meta.url).pathname,prefix=process.env.PROBE_FIXTURE_OUTPUT_PREFIX
if(!prefix)throw Error('fixture_output_prefix_required')
async function run(suffix,mode,used,cap,expectedCode,expectedRequests){
 const before=requests,output=`${prefix}-${suffix}.json`
 const child=spawn(process.execPath,[program,'--execute=true',`--mode=${mode}`,`--used-posts=${used}`,`--max-requests=${cap}`,
  '--settle-ms=0',`--base-url=http://127.0.0.1:${server.address().port}`,`--output=${output}`],
  {env:{PATH:process.env.PATH,E2E_PROVIDER_PROBE_CALLER_KEY:caller},stdio:['ignore','pipe','pipe']})
 let text='';child.stdout.on('data',x=>text+=x);child.stderr.on('data',x=>text+=x)
 const [code]=await once(child,'exit');assert.equal(code,expectedCode,text);assert.equal(requests-before,expectedRequests)
 assert.ok(!text.includes(caller))
 if(!expectedRequests){await assert.rejects(access(output));return}
 const raw=await readFile(output,'utf8'),receipt=JSON.parse(raw)
 assert.ok(!raw.includes(caller));assert.equal(receipt.requests,expectedRequests);assert.equal(receipt.cumulative_posts,used+expectedRequests)
 assert.equal(receipt.completed,expectedCode===0);return receipt
}
try{
 const all=await run('success','all',0,8,0,5)
 assert.equal(all.tool_executions,1);assert.equal(all.usage.input,60);assert.equal(all.usage.output,15)
 await run('bounded','all',0,1,1,1)
 const text=await run('staged-text','text',3,8,0,1);assert.equal(text.marker_matches,true)
 const tools=await run('staged-tools','tools',4,8,0,2);assert.equal(tools.tool_executions,1)
 const negative=await run('staged-negative','negatives',6,8,0,2)
 assert.deepEqual(negative.observations.map(x=>x.error_category),['caller_key_not_found','invalid_authentication_credentials'])
 await run('exhausted','text',8,8,1,0)
 rejectValid=true
 const rejected=await run('classified-auth','text',3,8,1,1)
 assert.equal(rejected.observations[0].intended_caller_header_sent,true)
 assert.equal(rejected.observations[0].error_category,'invalid_authentication_credentials')
 assert.equal(rejected.observations[0].upstream_latency_header_present,false)
 console.log(JSON.stringify({fixture_contracts:7,pass:true,live_provider_calls:0}))
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
