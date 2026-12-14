import {test} from 'node:test'
import assert from 'node:assert/strict'
import {withToolResponseNames} from '../../../shared/openai-tool-history.mjs'
const fixture=()=>({model:'e2e-chat',max_tokens:2048,tools:[{type:'function',function:{name:'list_tools'}},{type:'function',function:{name:'get_schema'}}],messages:[{role:'user',content:'synthetic'},{role:'assistant',content:null,tool_calls:[{id:'a',type:'function',function:{name:'list_tools',arguments:'{}'},extra_content:{google:{thought_signature:'opaque-fixture-signature'}}},{id:'b',type:'function',function:{name:'get_schema',arguments:'{}'}}]},{role:'tool',tool_call_id:'b',content:'fixture schema'},{role:'tool',tool_call_id:'a',content:'fixture catalog'}]})
test('binds parallel results by ID, preserves opaque metadata and reserves the final bytes',()=>{
 const body=fixture(),signal=new AbortController().signal,headers={'X-Fixture':'fixture'},init={method:'POST',body:JSON.stringify(body),headers,signal};const result=withToolResponseNames(init),after=JSON.parse(result.body)
 assert.equal(after.messages[2].name,'get_schema');assert.equal(after.messages[3].name,'list_tools');assert.deepEqual(after.messages.slice(0,2),body.messages.slice(0,2));assert.equal(result.headers,headers);assert.equal(result.signal,signal);assert.equal(result.method,'POST');assert.ok(Buffer.byteLength(result.body)>Buffer.byteLength(init.body));assert.equal(body.messages[2].name,undefined)
})
test('initial requests and already bound results retain the exact original body bytes',()=>{
 const body=fixture();body.messages=body.messages.slice(0,1);const init={body:JSON.stringify(body,null,2)};assert.equal(withToolResponseNames(init),init)
 const named=withToolResponseNames({body:JSON.stringify(fixture())});assert.equal(withToolResponseNames(named),named)
})
for(const [name,mutate] of [
 ['unmatched result',b=>b.messages[2].tool_call_id='missing'],
 ['duplicate call ID',b=>b.messages[1].tool_calls[1].id='a'],
 ['duplicate result',b=>b.messages[3].tool_call_id='b'],
 ['undeclared function',b=>b.messages[1].tool_calls[0].function.name='external_write'],
 ['mismatched supplied name',b=>b.messages[2].name='list_tools'],
 ['result preceding call',b=>b.messages.unshift(b.messages.pop())],
 ['one parallel result missing',b=>b.messages.pop()],
 ['non-tool speech before all results',b=>b.messages.splice(3,0,{role:'user',content:'synthetic'})],
 ['all pending results missing',b=>b.messages=b.messages.slice(0,2)],
])test(`refuses ${name} before the sender receives a request`,()=>{const b=fixture();mutate(b);let sent=0;assert.throws(()=>{const request=withToolResponseNames({body:JSON.stringify(b)});sent++;return request},/invalid_tool_history/);assert.equal(sent,0)})

for (const value of [[],[{type:'text',text:'synthetic'}],null,17,true,'synthetic']) test(`wraps JSON ${JSON.stringify(value)} as an object without losing its value`,()=>{
 const b=fixture();b.messages[2].content=JSON.stringify(value);b.messages[3].content='{"items":[]}';let stats
 const result=JSON.parse(withToolResponseNames({body:JSON.stringify(b)},x=>stats=x).body)
 assert.deepEqual(JSON.parse(result.messages[2].content),{result:value})
 assert.equal(result.messages[3].content,b.messages[3].content)
 assert.deepEqual(stats,{tool_results:2,matched_results:2,added_names:2,wrapped_results:1})
 assert.deepEqual(result.messages[1],b.messages[1])
})
test('wraps plain text once, preserves object bytes and refuses nontext content',()=>{
 const b=fixture();b.messages[3].content=' { "items" : [] } '
 const named=withToolResponseNames({body:JSON.stringify(b)}),after=JSON.parse(named.body)
 assert.deepEqual(JSON.parse(after.messages[2].content),{result:'fixture schema'})
 assert.equal(after.messages[3].content,b.messages[3].content)
 assert.equal(withToolResponseNames(named),named)
 b.messages[2].content=[];assert.throws(()=>withToolResponseNames({body:JSON.stringify(b)}),/invalid_tool_history/)
})
test('preserves exact numeric JSON tokens when wrapping arrays and scalars',()=>{
 for(const raw of ['[9007199254740993,1e400]','9007199254740993','1e400']) {
  const b=fixture();b.messages[2].content=raw
  const after=JSON.parse(withToolResponseNames({body:JSON.stringify(b)}).body)
  assert.equal(after.messages[2].content,'{"result":'+raw+'}')
 }
})
