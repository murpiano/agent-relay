const {test}=require('node:test');const assert=require('node:assert/strict');
const {codexUsage,claudeUsage,openRouterUsage}=require('../dist/usage');
test('Codex maps durations instead of assuming primary means 5h',()=>{
assert.deepEqual(codexUsage({primary:{windowDurationMins:10080,usedPercent:20},secondary:{windowDurationMins:300,usedPercent:100}}),{five:0,seven:80});
assert.deepEqual(codexUsage({primary:{windowDurationMins:60,usedPercent:0}}),{});
assert.equal(codexUsage({primary:{windowDurationMins:300,usedPercent:null}}).five,undefined);
});
test('Claude missing rate limits and null utilization are unknown, not 100%',()=>{
assert.deepEqual(claudeUsage({rate_limits_available:false,session:{total_cost_usd:10}}),{});
assert.deepEqual(claudeUsage({rate_limits_available:true,rate_limits:{five_hour:{utilization:0},seven_day:{utilization:null}}}),{five:100,seven:undefined});
});
test('OpenRouter uses effective USD budget and preserves exhausted balance',()=>{
assert.deepEqual(openRouterUsage({data:{limit_remaining:15,effective_budget:{remaining_usd:0}}}),{balance:0,unit:'USD'});
assert.deepEqual(openRouterUsage({data:{limit:null,limit_remaining:null}}),{});
assert.deepEqual(openRouterUsage({data:{limit_remaining:'secret'}}),{});
});
const {addNativeDetailsCommand}=require('../dist/nativeCompatibility');
test('native details compatibility is guarded and idempotent',()=>{
const source='async showSettings(e,r){};e.push(Mt.commands.registerCommand("chatgpt.openSidebar",Ru))';
const patched=addNativeDetailsCommand(source,'codex');
assert.match(patched,/agentrelay.native.codex.details/);assert.match(patched,/Pe.showSettings\(\{section:"usage"\}\)/);
assert.equal(addNativeDetailsCommand(patched,'codex'),patched);
assert.throws(()=>addNativeDetailsCommand('unknown build','codex'),/Unsupported/);
const claude='async openAccountUsageInChat(){};e.subscriptions.push(Hu("claude-vscode.editor.open",async(k,L,N,P,I,B)=>{}))';
assert.match(addNativeDetailsCommand(claude,'claude'),/c.openAccountUsageInChat\(\)/);
});
