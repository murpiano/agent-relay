const {it}=require('node:test');const assert=require('node:assert/strict');
const {createCodexPeer}=require('../dist/codexPeer');
function fixture({failures=[],target='native-import',source='/claude/projects/p/claude-id.jsonl',turns=[{id:'turn',items:[]}],beforeResponse=true}={}){
 const calls=[];const previous=()=>{};
 const rpc={onEvent:previous,request:async(method,params)=>{
  calls.push({method,params});
  if(method==='externalAgentConfig/import/readHistories')return {data:[]};
  if(method==='externalAgentConfig/detect')return {items:[{itemType:'CONFIG',details:{}},{itemType:'SESSIONS',details:{sessions:[{path:'/claude/projects/p/unrelated.jsonl',cwd:'/other'}, {path:'/claude/projects/p/claude-id.jsonl',cwd:'/source',title:'Original'}]}}]};
  if(method==='externalAgentConfig/import'){
   const event={method:'externalAgentConfig/import/completed',params:{importId:'import-1',itemTypeResults:[{itemType:'SESSIONS',failures,successes:[{itemType:'SESSIONS',source,target}]}]}};
   if(beforeResponse)rpc.onEvent(event);else setTimeout(()=>rpc.onEvent(event),5);
   return {importId:'import-1'};
  }
  if(method==='thread/name/set')return {};
  if(method==='thread/turns/list')return {data:turns};
  throw new Error('Unexpected '+method);
 }};
 return {rpc,calls,previous};
}
it('imports only the exact Claude session through the native importer, retaining visible history',async()=>{
 for(const beforeResponse of [true,false]){const f=fixture({beforeResponse});assert.equal(await createCodexPeer(f.rpc,'/source','claude-id'),'native-import');assert.equal(f.rpc.onEvent,f.previous);
 assert.deepEqual(f.calls.map(x=>x.method),['externalAgentConfig/import/readHistories','externalAgentConfig/detect','externalAgentConfig/import','thread/turns/list','thread/name/set']);
 assert.deepEqual(f.calls.at(-1).params,{threadId:'native-import',name:'Original'});
 const items=f.calls[2].params.migrationItems;assert.equal(items.length,1);assert.equal(items[0].itemType,'SESSIONS');assert.equal(items[0].details.sessions.length,1);assert.equal(items[0].details.sessions[0].path,'/claude/projects/p/claude-id.jsonl');
 }
});
it('rejects failures, wrong-source results and imports with no visible history',async()=>{
 for(const options of [{failures:[{message:'Import failed'}]},{source:'/other'},{turns:[]}]){const f=fixture(options);await assert.rejects(createCodexPeer(f.rpc,'/source','claude-id'));assert.equal(f.rpc.onEvent,f.previous);}
 const f=fixture();await assert.rejects(createCodexPeer(f.rpc,'/source','missing'),/identify/);assert.equal(f.calls.length,2);
});
it('restores notification handling after an RPC error',async()=>{
 const f=fixture();const request=f.rpc.request;f.rpc.request=async(method,params)=>{if(method==='externalAgentConfig/import')throw new Error('RPC failed');return request(method,params);};
 await assert.rejects(createCodexPeer(f.rpc,'/source','claude-id'),/RPC failed/);assert.equal(f.rpc.onEvent,f.previous);
});

it('reuses an exact recorded import when unchanged history is absent from detection',async()=>{
 const f=fixture();const request=f.rpc.request;f.rpc.request=async(method,params)=>{
 if(method==='externalAgentConfig/import/readHistories')return {data:[{successes:[{itemType:'SESSIONS',source:'/claude/projects/p/claude-id.jsonl',target:'existing-import'}]}]};
 if(method==='externalAgentConfig/detect')return {items:[]};return request(method,params);};
 assert.equal(await createCodexPeer(f.rpc,'/source','claude-id'),'existing-import');assert.ok(f.calls.every(c=>c.method!=='externalAgentConfig/import'));
});
it('finds an exact saved session after its original project directory is removed',async()=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const {claudeSessionFile}=require('../dist/codexPeer');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'relay-claude-history-'));
 const id='11111111-2222-4333-8444-555555555555';
 try {
  const folder=path.join(root,'removed-project');await fs.mkdir(folder);const file=path.join(folder,id+'.jsonl');await fs.writeFile(file,'{}\n');
  assert.equal(await claudeSessionFile(id,root),file);assert.equal(await claudeSessionFile('../outside',root),undefined);
  await fs.mkdir(path.join(root,'duplicate'));await fs.writeFile(path.join(root,'duplicate',id+'.jsonl'),'{}\n');
  await assert.rejects(claudeSessionFile(id,root),/Multiple Claude/);
 } finally {await fs.rm(root,{recursive:true,force:true})}
});
it('imports moved-project history from a private snapshot without changing messages or the original',async()=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const {importableClaudeSnapshot}=require('../dist/codexPeer');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'relay-import-snapshot-'));
 try {
  const file=path.join(root,'session.jsonl'),store=path.join(root,'store');
  const record={type:'user',cwd:path.join(root,'removed'),uuid:'original-id',message:{content:'Keep /old/path unchanged'}};
  const content=JSON.stringify(record)+'\n';await fs.writeFile(file,content);
  const snapshot=await importableClaudeSnapshot(file,root,store);
  assert.notEqual(snapshot,file);assert.equal(await fs.readFile(file,'utf8'),content);
  assert.deepEqual(JSON.parse(await fs.readFile(snapshot,'utf8')),{...record,cwd:root});
  assert.equal((await fs.stat(snapshot)).mode & 0o777,0o600);
  assert.equal(await importableClaudeSnapshot(file,root,store),snapshot);
  await fs.mkdir(record.cwd);assert.equal(await importableClaudeSnapshot(file,root,store),file);
 } finally {await fs.rm(root,{recursive:true,force:true})}
});
