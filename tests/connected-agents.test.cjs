const {it}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
it('keeps disabled native agents listed, removes only connections and applies the Codex locale override',async()=>{
 const saved=new Map(),updates=[];let language='en',current='ru';const installed=new Set(['openai.chatgpt','anthropic.claude-code']);
 const vscode={extensions:{getExtension:id=>installed.has(id)?{}:undefined},ConfigurationTarget:{Global:1},env:{language:'ru'},workspace:{getConfiguration:()=>({get:()=>current,update:async(k,v)=>{updates.push([k,v]);current=v;}})},Disposable:class{constructor(dispose){this.dispose=dispose;}}};
 const exports={};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dist/connectedAgents.js'),'utf8'),{exports,require:n=>n==='vscode'?vscode:{languageSetting:()=>language,t:k=>k}});exports.initializeConnectedAgents({get:(k,d)=>saved.get(k)??d,update:async(k,v)=>saved.set(k,v)});
 assert.deepEqual(Array.from(exports.connectedAgents(),a=>a.id),['codex','claude']);await exports.synchronizeAgentLanguages();assert.equal(current,'en');
 await exports.setAgentEnabled('claude',false);assert.equal(exports.connectedAgents()[1].enabled,false);await exports.setAgentConnected('claude',false);assert.equal(exports.connectedAgents().length,1);assert.ok(installed.has('anthropic.claude-code'));
 await exports.setAgentConnected('claude',true);assert.equal(exports.connectedAgents()[1].enabled,true);language='auto';await exports.synchronizeAgentLanguages();assert.equal(current,'');assert.equal(updates.length,2);
});

it('offers Gemini CLI in Add Agent and connects it after opening its executable setting',async()=>{
 const saved=new Map([['codexConversation.connectedAgents',['codex','claude']]]);let selected;
 const picks=[],commands=[];const installed=new Set(['openai.chatgpt','anthropic.claude-code']);
 const vscode={extensions:{getExtension:id=>installed.has(id)?{}:undefined},ConfigurationTarget:{Global:1},env:{language:'en'},workspace:{getConfiguration:()=>({get:()=>'',update:async()=>{}})},window:{showQuickPick:async(items)=>{picks.push(...items);return items.find(item=>item.id===selected);}},commands:{executeCommand:async(...args)=>commands.push(args)},Disposable:class{constructor(dispose){this.dispose=dispose;}}};
 const exports={};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dist/connectedAgents.js'),'utf8'),{exports,require:n=>n==='vscode'?vscode:{languageSetting:()=> 'auto',t:k=>k}});
 exports.initializeConnectedAgents({get:(k,d)=>saved.get(k)??d,update:async(k,v)=>saved.set(k,v)});
 assert.deepEqual(Array.from(exports.connectedAgents(),agent=>agent.id),['codex','claude']);
 selected='gemini';await exports.addConnectedAgent(async()=>{},undefined,false);
 assert.ok(picks.some(item=>item.id==='gemini'));
 assert.deepEqual(commands,[['workbench.action.openSettings','@id:codexConversation.geminiExecutable']]);
 assert.deepEqual(Array.from(exports.connectedAgents(),agent=>agent.id),['codex','claude','gemini']);
 const presets=require('../dist/apiPresets').apiPresets;
 const calls=[];
 for(const preset of presets){selected=preset.id;await exports.addConnectedAgent(async id=>calls.push(id),undefined,false,presets);}
 assert.deepEqual(calls,presets.map(preset=>preset.id));
 assert.deepEqual(Array.from(exports.connectedAgents(),agent=>agent.id),['codex','claude','gemini']);
 selected='api';await exports.addConnectedAgent(async id=>calls.push(id),undefined,false,presets);assert.equal(calls.at(-1),undefined);
});
