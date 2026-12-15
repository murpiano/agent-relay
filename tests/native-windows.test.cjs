const {it}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
function fixture({installed=true,claudeCommand=true}={}){
 const calls=[];
 const vscode={window:{tabGroups:{activeTabGroup:{}}},TabInputCustom:class {constructor(uri,viewType){this.uri=uri;this.viewType=viewType;}},TabInputWebview:class {},extensions:{getExtension:id=>installed?{activate:async()=>calls.push(['activate',id])}:undefined},commands:{getCommands:async()=>claudeCommand?['claude-vscode.editor.open']:[],executeCommand:async(...args)=>{calls.push(args);}},ViewColumn:{Active:-1},Uri:{from:value=>value}};
 const exports={};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dist/nativeWindows.js'),'utf8'),{exports,require:n=>n==='vscode'?vscode:n==='./i18n'?{t:(k,args)=>k+JSON.stringify(args||{})}:require(n)});
 return {bridge:new exports.NativeWindows(),calls,exports,vscode};
}
it('opens existing and new Codex conversations only as pinned custom editor tabs',async()=>{
 const f=fixture();await f.bridge.open('codex','thread-123');await f.bridge.open('codex');
 const actions=f.calls.filter(c=>c[0]!=='activate');assert.equal(actions.length,2);
 for(const c of actions){assert.equal(c[0],'vscode.openWith');assert.equal(c[1].scheme,'openai-codex');assert.equal(c[1].authority,'route');assert.equal(c[2],'chatgpt.conversationEditor');assert.equal(c[3].viewColumn,-1);assert.equal(c[3].preview,false);assert.equal(c[3].preserveFocus,false);}
 assert.equal(actions[0][1].path,'/local/thread-123');assert.equal(actions[1][1].path,'/extension/panel/new');
 assert.ok(f.calls.every(c=>!['chatgpt.newChat','chatgpt.openSidebar','chatgpt.addFileToThread'].includes(c[0])));
});
it('opens existing and new Claude conversations with fullEditor enabled',async()=>{
 const f=fixture();await f.bridge.open('claude','session-456');await f.bridge.open('claude');
 const actions=f.calls.filter(c=>c[0]!=='activate');assert.equal(actions.length,2);
 for(const c of actions){assert.equal(c[0],'claude-vscode.editor.open');assert.equal(c[3],-1);assert.equal(c[5],true);}
 assert.equal(actions[0][1],'session-456');assert.equal(actions[1][1],undefined);
});
it('reports unavailable native extensions or Claude commands without opening a different surface',async()=>{
 for(const provider of ['codex','claude']){const f=fixture({installed:false});await assert.rejects(f.bridge.open(provider));assert.equal(f.calls.length,0);}
 const f=fixture({claudeCommand:false});await assert.rejects(f.bridge.open('claude'));assert.ok(f.calls.every(c=>c[0]==='activate'));
});
it('keeps archive command compatibility routed through paired native tabs',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/extension.ts'),'utf8');
 const handler=source.slice(source.indexOf("registerCommand('codexConversation.nativeHandoff'"),source.indexOf('sessions = new SessionsView'));
 assert.match(handler,/linkedNative\.open\(id, provider\)/);assert.doesNotMatch(handler,/native\.handoff|chatgpt\.newChat/);
});
it('checks cancellation after preparation and opens in the original editor group',async()=>{
 for(const provider of ['codex','claude']){
  const f=fixture();await assert.rejects(f.bridge.open(provider,'session',()=>{throw new Error('closed');},2),/closed/);
  assert.ok(f.calls.every(c=>c[0]==='activate'));
  await f.bridge.open(provider,'session',()=>{},2);const action=f.calls.at(-1);
  assert.equal(provider==='codex'?action[3].viewColumn:action[3],2);
 }
});

it('identifies only the exact active Codex editor, never a sidebar selection',()=>{
 const f=fixture();const input=new f.vscode.TabInputCustom({scheme:'openai-codex',authority:'route',path:'/local/exact-chat'},'chatgpt.conversationEditor');
 f.vscode.window.tabGroups.activeTabGroup.activeTab={input};assert.equal(f.bridge.activeSession(),'exact-chat');
 input.uri.path='/extension/panel/new';assert.equal(f.bridge.activeSession(),undefined);
 f.vscode.window.tabGroups.activeTabGroup.activeTab={input:{}};assert.equal(f.bridge.activeSession(),undefined);
});
