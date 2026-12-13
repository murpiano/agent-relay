const {it}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const vm=require('node:vm');
async function fixture({installed=true,readError=false}={}){
 const directory=await fsp.mkdtemp(path.join(os.tmpdir(),'native-windows-'));const calls=[];
 const commands=['vscode.openWith','chatgpt.newCodexPanel','chatgpt.newChat','chatgpt.addFileToThread','claude-vscode.editor.open','claude-vscode.addToChat'];
 const vscode={extensions:{getExtension:id=>installed?{activate:async()=>calls.push(['activate',id])}:undefined},commands:{getCommands:async()=>commands,executeCommand:async(...args)=>{calls.push(args);}},window:{showInformationMessage:async text=>calls.push(['notice',text])},ViewColumn:{Active:-1},Uri:{file:fsPath=>({scheme:'file',fsPath}),from:value=>value}};
 const exports={};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dist/nativeWindows.js'),'utf8'),{exports,require:n=>n==='vscode'?vscode:n==='./i18n'?{t:(k,args)=>k+JSON.stringify(args||{})}:require(n)});
 const source={title:'Review',messages:[{id:'one',kind:'user',provider:'codex',text:'Keep the original design',images:[{path:'/workspace/diagram.png',name:'diagram.png'}]},{id:'two',kind:'assistant',provider:'codex',text:'Design complete'},{id:'three',kind:'divider',text:''}]};
 const bridge=new exports.NativeWindows({globalStorageUri:{fsPath:directory}},async()=>{if(readError)throw new Error('History unavailable');return source;});
 return {bridge,calls,source,exports,directory,commands,cleanup:()=>fsp.rm(directory,{recursive:true,force:true})};
}
it('opens official conversation editors with the exact selected session',async()=>{
 const f=await fixture();try{
  await f.bridge.open('codex','thread-123');await f.bridge.open('claude','session-456');
  const codex=f.calls.find(c=>c[0]==='vscode.openWith');assert.equal(codex[1].scheme,'openai-codex');assert.equal(codex[1].path,'/local/thread-123');assert.equal(codex[2],'chatgpt.conversationEditor');
  const claude=f.calls.find(c=>c[0]==='claude-vscode.editor.open');assert.equal(claude[1],'session-456');assert.equal(claude[5],true);
  await f.bridge.open('codex');assert.ok(f.calls.some(c=>c[0]==='chatgpt.newCodexPanel'));
 }finally{await f.cleanup();}
});
it('transfers untruncated quoted history to a new native draft without sending',async()=>{
 const f=await fixture();try{
  f.source.messages[1].text='Complete answer '+ 'x'.repeat(260000);
  await f.bridge.handoff('source','codex');
  const actions=f.calls.filter(c=>!['activate','notice'].includes(c[0]));assert.deepEqual(actions.map(c=>c[0]),['chatgpt.newChat','chatgpt.addFileToThread']);
  const file=actions[1][1].fsPath;const text=await fsp.readFile(file,'utf8');assert.ok(text.includes(f.source.messages[1].text));assert.match(text,/quoted conversation history/);assert.match(text,/\/workspace\/diagram.png/);assert.doesNotMatch(text,/## divider/);
  assert.equal((await fsp.stat(file)).mode&0o777,0o600);
  f.calls.length=0;await f.bridge.handoff('source','claude');
  assert.deepEqual(f.calls.filter(c=>!['activate','notice'].includes(c[0])).map(c=>c[0]),['claude-vscode.editor.open','claude-vscode.addToChat']);
  assert.equal(f.calls.find(c=>c[0]==='claude-vscode.editor.open')[2],undefined);
 }finally{await f.cleanup();}
});
it('blocks missing extensions, unsupported commands and failed history reads before opening destinations',async()=>{
 for(const options of [{installed:false},{readError:true},{}]){
  const f=await fixture(options);try{
   if(!Object.keys(options).length)f.commands.splice(f.commands.indexOf('chatgpt.addFileToThread'),1);
   await assert.rejects(f.bridge.handoff('source','codex'));
   assert.ok(f.calls.every(c=>c[0]==='activate'));assert.equal((await fsp.readdir(f.directory)).length,0);
  }finally{await f.cleanup();}
 }
});
it('rejects empty histories instead of pretending that context was transferred',async()=>{
 const f=await fixture();try{f.source.messages=[];await assert.rejects(f.bridge.handoff('source','claude'),/native_empty_history/);assert.ok(f.calls.every(c=>c[0]==='activate'));}finally{await f.cleanup();}
});
