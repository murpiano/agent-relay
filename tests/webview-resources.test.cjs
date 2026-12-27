const {it}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
it('allows every sidebar asset through the webview resource boundary',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/extension.ts'),'utf8');
 const fn=source.slice(source.indexOf('function webviewHtml('),source.indexOf('\nclass SessionsView'));
 const root=path.resolve(__dirname,'..');
 const requested=[];
 const webview={cspSource:'https://webview.example',asWebviewUri:file=>{requested.push(file);return 'https://webview.example'+file;}};
 const sandbox={vscode:{Uri:{joinPath:path.join}},crypto:require('node:crypto'),localization:()=>({language:'en',messages:{}})};
 vm.createContext(sandbox);
 vm.runInContext(ts.transpile(fn)+'\nthis.render=webviewHtml;',sandbox);
 const html=sandbox.render(webview,{extensionUri:root},'sessions.js');
 for(const asset of requested){
  assert.ok(webview.options.localResourceRoots.some(allowed=>asset.startsWith(allowed+path.sep)),`Blocked asset: ${asset}`);
  assert.ok(fs.statSync(asset).size>0,`Empty asset: ${asset}`);
 }
 for(const provider of ['claude','codex'])assert.ok(requested.includes(path.join(root,'resources','providers',provider+'.svg')));
 assert.ok(!webview.options.localResourceRoots.includes(root),'Do not expose the entire extension');
 assert.match(html,/img-src https:\/\/webview.example data:/);
 const chatHtml=sandbox.render(webview,{extensionUri:root},'view.js');
 assert.ok(requested.includes(path.join(root,'media','promptHistory.js')));
 assert.match(chatHtml,/promptHistory\.js/);
});
