import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { writeFile, access } from 'node:fs/promises'
const args=Object.fromEntries(process.argv.slice(2).map(x=>x.split(/=(.*)/s).slice(0,2)))
if(args['--execute']!=='true')throw Error('explicit_execution_required')
const mode=args['--mode']??'all',base=new URL(args['--base-url']),output=args['--output']
if(!['all','text','tools','negatives'].includes(mode)||base.protocol!=='http:'||base.hostname!=='127.0.0.1'||base.pathname!=='/'||base.username||base.password||base.search||base.hash)throw Error('invalid_probe_arguments')
const caller=process.env.E2E_PROVIDER_PROBE_CALLER_KEY
if(!caller||caller.length<16||!output)throw Error('caller_and_output_required')
try{await access(output);throw Error('new_output_required')}catch(error){if(error.code!=='ENOENT')throw error}
const require=createRequire(new URL('../../../services/guide-agent/package.json',import.meta.url))
const {generateText,tool,jsonSchema,stepCountIs}=await import(pathToFileURL(require.resolve('ai')))
const {createOpenAICompatible}=await import(pathToFileURL(require.resolve('@ai-sdk/openai-compatible')))
const used=Number(args['--used-posts']??0),cap=Number(args['--max-requests']??8)
const settleMs=Number(args['--settle-ms']??30000)
if(!Number.isInteger(cap)||cap<1||cap>8||!Number.isInteger(settleMs)||settleMs<0||settleMs>120000)throw Error('invalid_probe_limits')
if(!Number.isInteger(used)||used<0||used>=cap)throw Error('invalid_cumulative_ledger')
let count=used,phase='start'
const receipt={schema:'agent-mcp-e2e-provider-probe/v2',mode,requests:0,max_requests:cap,settle_ms:settleMs,previous_posts:used,cumulative_posts:used,observations:[],completed:false,usage_received:false,tool_executions:0,business_calls:0,mcp_calls:0,a2a_tasks:0,lakera_calls:0,max_total_posts:cap,max_output_tokens:1024,sdk_retries:0}
const persist=async()=>{receipt.requests=count-used;receipt.cumulative_posts=count;await writeFile(output,JSON.stringify(receipt,null,2)+'\n',{mode:0o600})}
const endpoint=new URL('/e2e/provider-probe/v1/chat/completions',base).href
function classify(parsed){
 const values=[parsed?.message,parsed?.error?.message,typeof parsed?.error==='string'?parsed.error:null].filter(x=>typeof x==='string').map(x=>x.toLowerCase())
 if(values.some(x=>x.includes('no api key found')))return 'caller_key_not_found'
 if(values.some(x=>x.includes('invalid authentication credentials')))return 'invalid_authentication_credentials'
 if(values.some(x=>x.includes('invalid api key')||x.includes('incorrect api key')||x.includes('invalid x-api-key')))return 'api_key_invalid'
 if(values.some(x=>x.includes('not allowed')||x.includes('cannot consume')))return 'acl_denied'
 if(values.some(x=>x.includes('vault')))return 'vault_resolution_error'
 if(values.some(x=>x.includes('unauthorized')))return 'unauthorized_unspecified'
 if(values.some(x=>x.includes('authentication')))return 'authentication_error_unspecified'
 return null
}
const bounded=async(input,init)=>{
 if(String(input)!==endpoint||init?.method!=='POST'||typeof init.body!=='string'||Buffer.byteLength(init.body)>4096||count>=cap||init.body.includes(caller))throw Error('transport_bound')
 const body=JSON.parse(init.body)
 if(body.model!=='e2e-provider-probe'||body.stream||(body.max_tokens??body.max_completion_tokens??1024)>1024)throw Error('payload_bound')
 const supplied=new Headers(init.headers).get('x-e2e-probe-key')
 if(phase!=='negatives'&&supplied!==caller)throw Error('caller_header_not_forwarded')
 const headers=new Headers({'Content-Type':'application/json',Accept:'application/json'})
 if(supplied)headers.set('X-E2E-Probe-Key',supplied)
 count++;const o={request:count,phase,intended_caller_header_sent:supplied===caller,status:null}
 receipt.observations.push(o);await persist()
 const response=await fetch(input,{...init,headers,redirect:'error',signal:AbortSignal.any([AbortSignal.timeout(45000),...(init.signal?[init.signal]:[])])})
 o.status=response.status
 const id=response.headers.get('x-kong-request-id');if(id&&/^[A-Za-z0-9_-]{8,128}$/.test(id))o.request_id=id
 for(const name of ['x-kong-proxy-latency','x-kong-upstream-latency','x-kong-response-latency']){
  const value=response.headers.get(name);if(value&&/^\d+(?:\.\d+)?$/.test(value))o[name]=Number(value)
 }
 o.upstream_latency_header_present=response.headers.has('x-kong-upstream-latency')
 const type=response.headers.get('content-type')??'';o.json_response=type.includes('json')
 const reader=response.clone().body.getReader();const parts=[];let bytes=0
 while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>65536){await reader.cancel();throw Error('response_bound')}parts.push(value)}
 let parsed;try{parsed=JSON.parse(Buffer.concat(parts).toString())}catch{}
 o.error_category=classify(parsed)
 if(parsed?.usage&&['prompt_tokens','completion_tokens','total_tokens'].every(k=>Number.isInteger(parsed.usage[k])&&parsed.usage[k]>=0))o.usage=Object.fromEntries(['prompt_tokens','completion_tokens','total_tokens'].map(k=>[k,parsed.usage[k]]))
 await persist();return response
}
try{
 await persist()
 await new Promise(resolve=>setTimeout(resolve,settleMs))
 const provider=createOpenAICompatible({name:'e2e-provider-probe',baseURL:new URL('/e2e/provider-probe/v1',base).href,headers:{'X-E2E-Probe-Key':caller},fetch:bounded})
 if(mode==='text'||mode==='all'){
  phase='text'
  const result=await generateText({model:provider.chatModel('e2e-provider-probe'),prompt:'Reply exactly E2E_CANARY_OK.',maxOutputTokens:1024,maxRetries:0,abortSignal:AbortSignal.timeout(60000)})
  if(!result.text.includes('E2E_CANARY_OK'))throw Error('marker_missing')
  receipt.marker_matches=true
 }
 if(mode==='tools'||mode==='all'){
  phase='tools'
  const result=await generateText({model:provider.chatModel('e2e-provider-probe'),prompt:'Call demo_value once with value17. After receiving the tool result, reply with that number.',
   tools:{demo_value:tool({description:'Return a synthetic number. Use value17.',inputSchema:jsonSchema({type:'object',properties:{value:{type:'integer'}},required:['value'],additionalProperties:false}),execute:async({value})=>{if(value!==17||receipt.tool_executions)throw Error('unexpected_tool');receipt.tool_executions++;return 17}})},
   stopWhen:stepCountIs(2),maxOutputTokens:1024,maxRetries:0,abortSignal:AbortSignal.timeout(90000)})
  if(receipt.tool_executions!==1||!/\b17\b/.test(result.text))throw Error('tool_result_missing')
  receipt.tool_result_matches=true
 }
 if(mode==='negatives'||mode==='all'){
  phase='negatives'
  for(const key of [undefined,'fixture-invalid-probe-key']){
   const response=await bounded(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(key?{'X-E2E-Probe-Key':key}:{})},body:JSON.stringify({model:'e2e-provider-probe',messages:[{role:'user',content:'Reply exactly E2E_CANARY_OK.'}],max_tokens:1024,stream:false})})
   if(![401,403].includes(response.status))throw Error('negative_auth_failed')
  }
 }
 const positive=receipt.observations.filter(x=>x.status===200)
 if(mode!=='negatives'){
  if(!positive.length||positive.some(x=>!x.usage))throw Error('usage_missing')
  receipt.usage_received=true;receipt.usage=positive.reduce((s,o)=>({input:s.input+o.usage.prompt_tokens,output:s.output+o.usage.completion_tokens}),{input:0,output:0})
  receipt.configured_price_estimate_usd=(receipt.usage.input*.75+receipt.usage.output*3.75)/1e6
 }
 receipt.completed=true;await persist()
 console.log(JSON.stringify({mode,completed:true,cumulative_posts:count}))
}catch{
 receipt.failed_phase=phase;await persist();console.log(JSON.stringify({mode,completed:false,cumulative_posts:count}));process.exitCode=1
}
