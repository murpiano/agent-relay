const {it}=require('node:test');const assert=require('node:assert/strict');
const {codexSkills,codexPlugins,claudeCommands,claudePrompt}=require('../dist/agentActions');
it('uses enabled installed features and keeps native invocation identities',()=>{
 const skills=codexSkills({data:[{skills:[{name:'review',path:'/review.md',enabled:true},{name:'off',path:'/off.md',enabled:false}]}]});
 assert.equal(skills.length,1);assert.deepEqual(skills[0].input,{type:'skill',name:'review',path:'/review.md'});
 const plugins=codexPlugins({marketplaces:[{plugins:[{id:'a@b',name:'a',installed:true,enabled:true},{id:'missing',installed:false,enabled:true}]}]});
 assert.equal(plugins.length,1);assert.equal(plugins[0].input.path,'plugin://a@b');
});
it('keeps native command arguments separate from conversation context',()=>{
 const actions=claudeCommands([{name:'review',description:'Review code',argumentHint:'<file>'},{name:'display name',description:'Not callable'}]);
 assert.equal(actions.length,1);assert.equal(actions[0].prompt,'/review ');
 assert.equal(claudePrompt('/review file.ts','Quoted context'),'/review file.ts');
 assert.equal(claudePrompt('Question','Context\n'),'Context\nQuestion');
});
