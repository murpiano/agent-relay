const {it}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const http=require('node:http');
const {createRequire}=require('node:module');
const root=path.join(__dirname,'..');
function fixture(vscode={}) {
 const exports={}; const req=createRequire(path.join(root,'dist/apiAgents.js'));
 vm.runInNewContext(fs.readFileSync(path.join(root,'dist/apiAgents.js'),'utf8'),{exports,Buffer,TextDecoder,AbortSignal,URL,fetch,require:n=>n==='vscode'?vscode:n==='./i18n'?{t:(k,v)=>k+JSON.stringify(v||{})}:n==='./deepseek'?{runDeepSeek:()=>{}}:req(n)});return exports;
}
it('sends full visible history to the selected API model and enforces disabled models before network access',async()=>{
 let calls=[];let status=200;
 const server=http.createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;calls.push({url:req.url,headers:req.headers,body:JSON.parse(raw)});res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(status===200?{choices:[{message:{content:'API reply'},finish_reason:'stop'}]}:{error:'SECRET SERVER DETAIL'}));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try {
  const api=fixture();let active={id:'api-test',label:'Local',baseUrl:`http://127.0.0.1:${server.address().port}/v1`,enabled:true,models:[{id:'one',label:'One',enabled:true},{id:'two',label:'Two',enabled:false}]};
  const adapter=api.createApiAdapter(active,async()=>'test-secret',()=>active);
  const request={prompt:'Continue',model:'one',history:[{kind:'user',text:'Question'},{kind:'assistant',phase:'final_answer',text:'Claude answer'},{kind:'assistant',phase:'analysis',text:'Do not share'}],files:[],signal:new AbortController().signal};
  const events=[];for await(const event of adapter.run(request))events.push(event);
  assert.equal(events.at(-1).type,'done');assert.equal(events[0].message.text,'API reply');assert.equal(calls[0].url,'/v1/chat/completions');assert.equal(calls[0].headers.authorization,'Bearer test-secret');assert.equal(calls[0].body.model,'one');assert.equal(calls[0].body.messages.length,3);assert.equal(calls[0].body.messages[1].content[0].text,'Claude answer');assert.doesNotMatch(JSON.stringify(calls[0].body),/Do not share/);
  await assert.rejects(async()=>{for await(const event of adapter.run({...request,model:'two'})){}},/api_model_disabled/);assert.equal(calls.length,1);
  active={...active,enabled:false};await assert.rejects(async()=>{for await(const event of adapter.run(request)){}},/api_model_disabled/);assert.equal(calls.length,1);
  active={...active,enabled:true};status=401;await assert.rejects(async()=>{for await(const event of adapter.run(request)){}},error=>error.message.includes('401')&&!error.message.includes('SECRET'));
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
it('saves API keys separately, preserves disabled models on edit, and cancellation changes nothing',async()=>{
 const values=new Map(),secrets=new Map();let inputs=['Local','http://localhost:11434/v1','secret','one, two, one'];
 const vscode={window:{showInputBox:async()=>inputs.shift(),showQuickPick:async()=>({value:'manual'})}};
 const api=fixture(vscode);api.initializeApiAgents({globalState:{get:(k,d)=>values.get(k)??d,update:async(k,v)=>values.set(k,v)},secrets:{get:async k=>secrets.get(k),store:async(k,v)=>secrets.set(k,v),delete:async k=>secrets.delete(k)}});
 await api.configureApiConnection();const connection=api.apiConnections()[0];assert.equal(connection.models.length,2);assert.doesNotMatch(JSON.stringify([...values.values()]),/secret/);assert.equal(secrets.size,1);
 await api.updateApiConnection(connection.id,false,'two');inputs=['Renamed',connection.baseUrl,'','one,two'];await api.configureApiConnection(connection.id);assert.equal(api.apiConnections()[0].models[1].enabled,false);assert.equal([...secrets.values()][0],'secret');
 inputs=[undefined];await api.configureApiConnection();assert.equal(api.apiConnections().length,1);
 await api.removeApiConnection(connection.id);assert.equal(api.apiConnections().length,0);assert.equal(secrets.size,0);
});
it('adds DeepSeek with a fixed endpoint and keeps its key in SecretStorage',async()=>{
 const values=new Map(),secrets=new Map();let input='deepseek-secret';
 const api=fixture({window:{showInputBox:async()=>input}});
 api.initializeApiAgents({globalState:{get:(k,d)=>values.get(k)??d,update:async(k,v)=>values.set(k,v)},secrets:{get:async k=>secrets.get(k),store:async(k,v)=>secrets.set(k,v),delete:async k=>secrets.delete(k)}});
 await api.configureDeepSeek();const connection=api.apiConnections()[0];
 assert.equal(connection.id,'api-deepseek');assert.equal(connection.baseUrl,'https://api.deepseek.com');assert.deepEqual(Array.from(connection.models,model=>model.id),['deepseek-flash','deepseek-v4-pro']);
 assert.equal(secrets.get('api-agent:api-deepseek'),'deepseek-secret');assert.doesNotMatch(JSON.stringify([...values.values()]),/deepseek-secret/);
 input='';await api.configureDeepSeek();assert.equal(secrets.get('api-agent:api-deepseek'),'deepseek-secret');assert.equal(api.apiConnections().length,1);
});
it('reads DeepSeek account balance without treating it as a message quota',async()=>{
 let route,authorization;
 const server=http.createServer((req,res)=>{route=req.url;authorization=req.headers.authorization;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({is_available:true,balance_infos:[{currency:'USD',total_balance:'12.34',granted_balance:'2.00',topped_up_balance:'10.34'}]}));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const connection={id:'api-deepseek',providerType:'deepseek',baseUrl:`http://127.0.0.1:${server.address().port}`,enabled:true,models:[{id:'deepseek-flash',label:'Flash',enabled:true}]};
  const api=fixture();api.initializeApiAgents({globalState:{get:()=>[connection],update:async()=>{}},secrets:{get:async()=> 'test-key'}});
  const usage=await api.readApiUsage(connection.id);
  assert.equal(route,'/user/balance');assert.equal(authorization,'Bearer test-key');assert.equal(usage.balance,12.34);assert.equal(usage.unit,'USD');assert.equal(usage.five,undefined);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
it('makes Pro available for an existing DeepSeek connection',async()=>{
 const old={id:'api-deepseek',label:'DeepSeek',baseUrl:'https://api.deepseek.com',providerType:'deepseek',enabled:true,models:[{id:'deepseek-flash',label:'DeepSeek Flash',enabled:true}]};
 const api=fixture();api.initializeApiAgents({globalState:{get:()=>[old],update:async()=>{}},secrets:{get:async()=> 'key'}});
 assert.deepEqual(Array.from(api.apiConnections()[0].models,model=>model.id),['deepseek-flash','deepseek-v4-pro']);
 assert.deepEqual(Array.from(api.createApiAdapter(api.apiConnections()[0],async()=> 'key').models[1].efforts),['none','low','high','max']);
});

it('prefills each provider and discovers account models without sending a chat or saving a cancelled setup',async()=>{
 const presets=require('../dist/apiPresets').apiPresets;
 const values=new Map(),secrets=new Map(),calls=[];let active,options=[],cancel=false;
 const vscode={window:{showInputBox:async option=>{options.push(option);return option.password?'  provider-secret  ':option.value;},showQuickPick:async(items,option)=>option.canPickMany?(cancel?undefined:items.slice(0,1)):items.find(item=>item.value==='fetch')}};
 const exports={};const req=createRequire(path.join(root,'dist/apiAgents.js'));
 vm.runInNewContext(fs.readFileSync(path.join(root,'dist/apiAgents.js'),'utf8'),{exports,Buffer,TextDecoder,AbortSignal,URL,fetch:async(url,init)=>{calls.push({url,init});return {ok:true,json:async()=>({data:[{id:'current-model'},{id:'current-model'},null]})};},require:n=>n==='vscode'?vscode:n==='./i18n'?{t:k=>k}:n==='./deepseek'?{runDeepSeek:()=>{}}:req(n)});
 exports.initializeApiAgents({globalState:{get:(k,d)=>values.get(k)??d,update:async(k,v)=>values.set(k,v)},secrets:{get:async k=>secrets.get(k),store:async(k,v)=>secrets.set(k,v),delete:async k=>secrets.delete(k)}});
 for(active of presets){options=[];await exports.configureApiConnection(undefined,active.id);assert.equal(options[0].value,active.label);assert.equal(options[1].value,active.baseUrl);const connection=exports.apiConnections().at(-1);assert.equal(connection.baseUrl,active.baseUrl);assert.equal(connection.models.length,1);assert.equal(connection.models[0].id,'current-model');assert.equal(secrets.get('api-agent:'+connection.id),'provider-secret');}
 assert.ok(calls.every(call=>call.url.endsWith('/models')&&call.init.method==='GET'&&!call.init.body));
 assert.doesNotMatch(JSON.stringify([...values.values()]),/provider-secret/);
 const before=JSON.stringify([...values.values()]);cancel=true;await exports.configureApiConnection(undefined,presets[0].id);assert.equal(JSON.stringify([...values.values()]),before);assert.equal(secrets.size,presets.length);
});
