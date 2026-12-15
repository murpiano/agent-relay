const {it}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture(){
 const panels=[];let lang='ru';const listeners=new Set();
 const catalogs={ru:require('../locales/ru.json'),en:require('../locales/en.json')};
 const vscode={window:{tabGroups:{activeTabGroup:{viewColumn:2}},createWebviewPanel:(_kind,title,column)=>{let disposeListener;const panel={title,column,webview:{html:''},closed:false,reveals:0,onDidDispose:fn=>{disposeListener=fn;},dispose(){this.closed=true;disposeListener?.();},reveal(){this.reveals++;}};panels.push(panel);return panel;}},workspace:{onDidChangeConfiguration:fn=>{listeners.add(fn);return{dispose:()=>listeners.delete(fn)};}}};
 const exports={};vm.runInNewContext(fs.readFileSync(require.resolve('../dist/openingTabs'),'utf8'),{exports,require:id=>id==='vscode'?vscode:{language:()=>lang,t:key=>catalogs[lang][key]||key}});
 return{manager:new exports.OpeningTabs(),panels,exports,setLanguage(value){lang=value;for(const listener of listeners)listener({affectsConfiguration:()=>true});}};
}
it('shows a named localized tab synchronously, deduplicates clicks, then closes after native opening',async()=>{
 const f=fixture();let finish,progress,started=false;
 const work=f.manager.run('id','Original <name>',async p=>{started=true;progress=p;assert.equal(f.panels.length,1);await new Promise(r=>finish=r);p.update('opening');});
 assert.ok(started);assert.equal(f.panels[0].title,'Original <name>');assert.match(f.panels[0].webview.html,/Подготовка чата/);assert.match(f.panels[0].webview.html,/Original &lt;name&gt;/);
 await f.manager.run('id','duplicate',async()=>assert.fail('duplicate operation'));assert.equal(f.panels.length,1);assert.equal(f.panels[0].reveals,1);
 progress.update('importing');assert.match(f.panels[0].webview.html,/Импорт истории/);f.setLanguage('en');assert.match(f.panels[0].webview.html,/Importing history/);assert.equal(progress.column,2);
 finish();await work;assert.ok(f.panels[0].closed);
});
it('keeps escaped failure visible and allows retry; closing during work cancels later opening',async()=>{
 const f=fixture();await f.manager.run('id','Chat',async()=>{throw new Error('<bad>');});assert.match(f.panels[0].webview.html,/role="alert"/);assert.match(f.panels[0].webview.html,/&lt;bad&gt;/);assert.equal(f.panels[0].closed,false);
 let finish,opened=false;const pending=f.manager.run('id','Chat',async p=>{await new Promise(r=>finish=r);p.update('opening');opened=true;});assert.equal(f.panels.length,2);f.panels[1].dispose();finish();await pending;assert.equal(opened,false);f.manager.dispose();assert.equal(f.panels[0].closed,true);
});
