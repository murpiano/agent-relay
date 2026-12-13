const { it } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, readFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ConversationStore, newConversation, transferContext, importedId } = require('../dist/conversations');
const { claudeMessages } = require('../dist/claude');

it('persists shared history and sends only the missing segment on alternating agents', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'shared-chat-'));
  try {
    const store = new ConversationStore(dir), chat = newConversation('/project');
    chat.messages = [{id:'1',kind:'user',text:'Keep the API stable'}, {id:'2',kind:'assistant',provider:'codex',text:'Added the tests',phase:'final_answer'}];
    chat.bindings.codex = {id:'codex-1',synced:2};
    assert.equal(transferContext(chat,'codex'),'');
    assert.match(transferContext(chat,'claude'),/Keep the API stable/);
    chat.messages.push({id:'3',kind:'assistant',provider:'claude',text:'Reviewed the tests',phase:'final_answer'});
    chat.bindings.claude = {id:'claude-1',synced:3};
    await store.save(chat);
    const restored = await new ConversationStore(dir).load(chat.id);
    assert.match(transferContext(restored,'codex'),/Reviewed the tests/);
    assert.doesNotMatch(transferContext(restored,'codex'),/Added the tests/);
    assert.equal(transferContext(restored,'claude'),'');
    assert.deepEqual(restored.messages,chat.messages);
    assert.equal(importedId('codex','a'), importedId('codex','a'));
    assert.notEqual(importedId('codex','a'), importedId('claude','a'));
  } finally { await rm(dir,{recursive:true,force:true}); }
});
it('serializes atomic snapshots and prevents concurrent writers across stores', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'shared-lock-'));
  try {
    const first = new ConversationStore(dir), second = new ConversationStore(dir), chat = newConversation('/project');
    const release = await first.lock(chat.id);
    await assert.rejects(second.lock(chat.id),/busy/);
    const a=first.save(chat);chat.name='New title';const b=first.save(chat);await Promise.all([a,b]);
    assert.equal((await second.load(chat.id)).name,'New title');
    await release();await (await second.lock(chat.id))();
    await assert.rejects(first.load('shared:../../escape'),/Invalid/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
it('refuses oversized transfers instead of silently losing history', () => {
  const chat=newConversation('/project');chat.messages=[{id:'a',kind:'user',text:'x'.repeat(250001)}];
  assert.throws(()=>transferContext(chat,'claude'),/Nothing was omitted/);
  assert.equal(chat.messages[0].text.length,250001);
});
it('imports visible Claude messages and tool results without hidden thinking or nested-agent turns', () => {
  const result=claudeMessages({type:'assistant',uuid:'a',message:{id:'m',content:[{type:'thinking',thinking:'private'},{type:'text',text:'Answer'},{type:'tool_use',id:'t',name:'Bash',input:{command:'pwd'}}]}});
  assert.equal(result.length,2);assert.equal(result[0].text,'Answer');assert.equal(result[1].title,'pwd');
  assert.doesNotMatch(JSON.stringify(result),/private/);
  assert.deepEqual(claudeMessages({parent_tool_use_id:'parent',type:'assistant',message:{content:'nested'}}),[]);
});
it('exports images and imports them into new local paths without trusting source paths',async()=>{
 const {exportConversation,importConversation,newConversation}=require('../dist/conversations');
 const os=require('node:os'),fs=require('node:fs/promises'),path=require('node:path');
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'chat-assets-'));
 try {
  const image=path.join(directory,'sample.png');await fs.writeFile(image,Buffer.from('test-image'));
  const chat=newConversation(directory,'example.agent');chat.name='Example';chat.bindings['example.agent']={id:'secret-session',synced:1};chat.messages=[{id:'one',kind:'user',text:'Inspect',images:[{path:image,name:'sample.png'}]}];
  const bundle=await exportConversation(chat);assert.deepEqual(bundle.conversation.bindings,{});
  const imported=await importConversation(bundle,directory,path.join(directory,'import'));
  assert.notEqual(imported.id,chat.id);assert.equal(imported.provider,'example.agent');assert.deepEqual(imported.bindings,{});
  assert.notEqual(imported.messages[0].images[0].path,image);assert.equal(await fs.readFile(imported.messages[0].images[0].path,'utf8'),'test-image');
  bundle.assets=[];const missing=await importConversation(bundle,directory,directory);assert.match(missing.messages[0].text,/Unavailable attachments/);assert.deepEqual(missing.messages[0].images,[]);
 }finally{await fs.rm(directory,{recursive:true,force:true});}
});
