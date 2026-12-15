const {it}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {NativeContext,sessionKey}=require('../dist/nativeContext');
const {mergeContextHooks,installContextHooks}=require('../dist/contextSetup');
async function fixture(){const root=await fs.mkdtemp(path.join(os.tmpdir(),'native-context-'));const store=new NativeContext(root);const pair=await store.link('Review',{codex:'cx',claude:'cl'},{codex:[{role:'user',text:'Original requirements'}],claude:[]});return {root,store,pair,cleanup:()=>fs.rm(root,{recursive:true,force:true})};}
const ask=(session_id,prompt,turn_id)=>({session_id,prompt,turn_id,hook_event_name:'UserPromptSubmit'});
const stop=(session_id,last_assistant_message,turn_id)=>({session_id,last_assistant_message,turn_id,hook_event_name:'Stop'});
const context=output=>output.hookSpecificOutput?.additionalContext||'';
it('shares finished answers in both directions and does not echo the target history',async()=>{
 const f=await fixture();try{
  assert.match(context(await f.store.hook('claude',ask('cl','Review it'))),/Original requirements/);
  await f.store.hook('claude',stop('cl','Found a race'));
  const output=await f.store.hook('codex',ask('cx','Fix the issue','turn-1'));
  assert.match(context(output),/Found a race/);assert.doesNotMatch(context(output),/Original requirements/);
  await f.store.hook('codex',stop('cx','Fixed and tested','turn-1'));
  const next=context(await f.store.hook('claude',ask('cl','Verify it')));
  assert.match(next,/Fixed and tested/);assert.doesNotMatch(next,/Found a race|Original requirements/);
 }finally{await f.cleanup();}
});
it('parallel turns see a snapshot, then receive the peer answer on the next prompt',async()=>{
 const f=await fixture();try{
  await Promise.all([f.store.hook('codex',ask('cx','Question A','a')),f.store.hook('claude',ask('cl','Question B'))]);
  await Promise.all([f.store.hook('codex',stop('cx','Answer A','a')),f.store.hook('claude',stop('cl','Answer B'))]);
  assert.match(context(await f.store.hook('codex',ask('cx','Next','b'))),/Answer B/);
  assert.match(context(await f.store.hook('claude',ask('cl','Next'))),/Answer A/);
 }finally{await f.cleanup();}
});
it('isolates pairs, refuses conflicting bindings, and stops exchange immediately after unlink',async()=>{
 const f=await fixture();try{
  await f.store.link('Other',{codex:'other-cx',claude:'other-cl'},{codex:[{role:'user',text:'PRIVATE OTHER CHAT'}],claude:[]});
  await assert.rejects(f.store.link('Conflict',{codex:'cx',claude:'other-cl'},{codex:[],claude:[]}),/already linked/);
  assert.doesNotMatch(context(await f.store.hook('claude',ask('cl','hello'))),/PRIVATE OTHER CHAT/);
  assert.deepEqual(await f.store.hook('claude',ask('unrelated','hello')),{});
  await f.store.unlink('codex','cx');assert.deepEqual(await f.store.hook('claude',ask('cl','hello')),{});
 }finally{await f.cleanup();}
});
it('replays context after interruption, failure, compaction and resume',async()=>{
 const f=await fixture();try{
  for(const event of ['Interrupt','StopFailure','PostCompact','SessionStart']){
   assert.match(context(await f.store.hook('claude',ask('cl','Try'))),/Original requirements/);
   if(event==='PostCompact'||event==='SessionStart')await f.store.hook('claude',stop('cl','Done'));
   await f.store.hook('claude',{session_id:'cl',hook_event_name:event,source:'resume'});
  }
  assert.match(context(await f.store.hook('claude',ask('cl','Retry'))),/Original requirements/);
 }finally{await f.cleanup();}
});
it('ignores repeated stop callbacks and excludes unfinished turns',async()=>{
 const f=await fixture();try{
  await f.store.hook('codex',ask('cx','Pending','a'));
  assert.doesNotMatch(context(await f.store.hook('claude',ask('cl','Read'))),/Pending/);
  await f.store.hook('codex',stop('cx','Final','a'));await f.store.hook('codex',stop('cx','Final','a'));
  assert.equal((await f.store.events(f.pair)).filter(e=>e.id==='codex:a').length,1);
  await f.store.hook('codex',ask('cx','New pending','b'));await f.store.hook('codex',stop('cx','Late stale answer','a'));
  assert.equal((await f.store.events(f.pair)).length,2);
 }finally{await f.cleanup();}
});
it('keeps large history in a private file and explicitly reports the inline window',async()=>{
 const f=await fixture();try{
  await f.store.hook('codex',ask('cx','Long answer','long'));await f.store.hook('codex',stop('cx','x'.repeat(70000),'long'));
  const output=context(await f.store.hook('claude',ask('cl','Read it')));
  assert.match(output,/Older content is not inline/);
  const directory=path.join(f.root,'discussions',f.pair.id);
  const file=path.join(directory,(await fs.readdir(directory)).find(name=>name.startsWith(sessionKey('claude','cl'))&&name.endsWith('.context.json')));
  assert.ok((await fs.readFile(file,'utf8')).includes('x'.repeat(70000)));
  assert.equal((await fs.stat(file)).mode&0o777,0o600);
 }finally{await f.cleanup();}
});
it('merges hooks idempotently without changing other handlers or settings',()=>{
 const config={permissions:{allow:['Read']},hooks:{Stop:[{matcher:'',hooks:[{type:'command',command:'existing-hook'}]}]}};
 const first=mergeContextHooks(config,'our-hook','codex');
 assert.deepEqual(mergeContextHooks(first,'our-hook','codex'),first);
 assert.equal(config.hooks.Stop[0].hooks.length,1);
 const second=mergeContextHooks(first,'new-hook','codex','our-hook');
 assert.deepEqual(second.permissions,config.permissions);
 assert.deepEqual(second.hooks.Stop.flatMap(g=>g.hooks.map(h=>h.command)),['existing-hook','new-hook']);
});
it('installs hook files with backups while preserving native trust configuration',async()=>{
 const f=await fixture();try{
  const homes={codex:path.join(f.root,'codex'),claude:path.join(f.root,'claude')};await fs.mkdir(homes.codex);await fs.mkdir(homes.claude);
  const original=JSON.stringify({hooks:{SessionStart:[{hooks:[{type:'command',command:'framework-start'}]}]}});
  await fs.writeFile(path.join(homes.codex,'hooks.json'),original);await fs.writeFile(path.join(homes.codex,'config.toml'),'# trust stays unchanged');
  await installContextHooks(f.root,path.join(__dirname,'../dist'),homes);
  assert.ok((await fs.readdir(homes.codex)).some(name=>name.startsWith('hooks.json.agent-chat-backup-')));
  assert.equal(await fs.readFile(path.join(homes.codex,'config.toml'),'utf8'),'# trust stays unchanged');
  const installed=JSON.parse(await fs.readFile(path.join(homes.codex,'hooks.json'),'utf8'));
  assert.ok(installed.hooks.SessionStart.some(g=>g.hooks.some(h=>h.command==='framework-start')));
  await installContextHooks(f.root,path.join(__dirname,'../dist'),homes);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(homes.codex,'hooks.json'),'utf8')),installed);
 }finally{await f.cleanup();}
});
function subprocess(root,provider,input){return new Promise((resolve,reject)=>{const p=spawn(process.execPath,[path.join(__dirname,'../dist/contextHook.js'),root,provider]);let stdout='',stderr='';p.stdout.on('data',d=>stdout+=d);p.stderr.on('data',d=>stderr+=d);p.on('error',reject);p.on('close',code=>resolve({code,stdout,stderr}));p.stdin.end(JSON.stringify(input));});}
it('runs the actual hook executable across concurrent processes',async()=>{
 const f=await fixture();try{
  const results=await Promise.all([subprocess(f.root,'codex',ask('cx','A','a')),subprocess(f.root,'claude',ask('cl','B'))]);
  for(const r of results){assert.equal(r.code,0,r.stderr);JSON.parse(r.stdout);}
  await Promise.all([subprocess(f.root,'codex',stop('cx','A done','a')),subprocess(f.root,'claude',stop('cl','B done'))]);
  const next=await subprocess(f.root,'codex',ask('cx','Next','b'));assert.equal(next.code,0,next.stderr);assert.match(context(JSON.parse(next.stdout)),/B done/);
 }finally{await f.cleanup();}
});
it('never turns a stop-time storage failure into an automatic continuation',async()=>{
 const f=await fixture();try{
  await fs.writeFile(path.join(f.root,'pairs.json'),'corrupt');
  const result=await subprocess(f.root,'codex',stop('cx','done','a'));assert.equal(result.code,0);assert.match(JSON.parse(result.stdout).systemMessage,/Shared context failed/);
  const submit=await subprocess(f.root,'codex',ask('cx','next','b'));assert.equal(submit.code,2);
 }finally{await f.cleanup();}
});
it('keeps the active answer through mid-turn compaction and replays lost peer context',async()=>{
 const f=await fixture();try{
  await f.store.hook('claude',ask('cl','Continue through compaction'));
  await f.store.hook('claude',{session_id:'cl',hook_event_name:'PostCompact'});
  await f.store.hook('claude',{session_id:'cl',hook_event_name:'SessionStart',source:'compact'});
  await f.store.hook('claude',stop('cl','Answer after compaction'));
  assert.match(context(await f.store.hook('codex',ask('cx','Check','a'))),/Answer after compaction/);
  assert.match(context(await f.store.hook('claude',ask('cl','More'))),/Original requirements/);
 }finally{await f.cleanup();}
});
