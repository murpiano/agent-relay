const {it}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const {prepareResources,copyResources}=require('../dist/resources');
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8'});
it('creates locally ignored resources, preserves originals and duplicate names',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'resources-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 git(root,'init','-q');
 const dest=await prepareResources(root);await prepareResources(root);
 const exclude=await fs.readFile(path.join(root,'.git/info/exclude'),'utf8');assert.equal(exclude.split('.AGENT_RELAY/').length,2);
 const a=path.join(root,'a'),b=path.join(root,'b');await fs.mkdir(a);await fs.mkdir(b);
 const name='фото one.png';await fs.writeFile(path.join(a,name),Buffer.from([0,1,255]));await fs.writeFile(path.join(b,name),'second');
 const result=await copyResources(dest,[path.join(a,name),path.join(b,name),path.join(root,'missing')]);
 assert.equal(result.files.length,2);assert.equal(result.errors.length,1);
 assert.deepEqual(await fs.readFile(result.files[0]),Buffer.from([0,1,255]));assert.equal(await fs.readFile(result.files[1],'utf8'),'second');
 assert.equal(path.basename(result.files[1]),'фото one (1).png');assert.ok(await fs.stat(path.join(a,name)));
 assert.match(git(root,'check-ignore',result.files[0]),/AGENT_RELAY/);
 assert.doesNotMatch(git(root,'status','--porcelain','--untracked-files=all'),/AGENT_RELAY/);
 const same=await copyResources(dest,[result.files[0]]);assert.deepEqual(same.files,[result.files[0]]);
});
it('rejects tracked resources and symlink destinations',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'resources-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));git(root,'init','-q');
 const dest=path.join(root,'.AGENT_RELAY');await fs.mkdir(dest);await fs.writeFile(path.join(dest,'tracked'),'x');git(root,'add','.AGENT_RELAY');
 await assert.rejects(prepareResources(root),/tracked/);
 await fs.rm(dest,{recursive:true});await fs.symlink(root,dest);await assert.rejects(prepareResources(root),/symbolic link/);
});
it('keeps resources ignored before a folder is initialized as a repository',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'resources-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.writeFile(path.join(root,'.gitignore'),'existing');await prepareResources(root);assert.equal(await fs.readFile(path.join(root,'.gitignore'),'utf8'),'existing\n.AGENT_RELAY/\n');
});
it('routes header plus and Ctrl+Shift+F to the same project import command',()=>{
 const manifest=require('../package.json'),command='codexConversation.importResources';
 const menus=manifest.contributes.menus['view/title'];const add=menus.find(x=>x.command===command),settings=menus.find(x=>x.command.endsWith('openSettings'));
 assert.equal(add.when,settings.when);assert.ok(add.group<settings.group);
 assert.equal(manifest.contributes.commands.find(x=>x.command===command).icon,'$(add)');
 assert.ok(manifest.contributes.keybindings.some(x=>x.command===command&&x.key==='ctrl+shift+f'&&x.when==='workspaceFolderCount != 0'));
});
it('stages all file types and copies images to clipboard without losing files on clipboard failure',async()=>{
 const vm=require('node:vm'),ts=require('typescript');
 const source=await fs.readFile(path.join(__dirname,'../src/extension.ts'),'utf8');
 const block=source.slice(source.indexOf('  let importingResources = false;'),source.indexOf("  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.addFiles'"));
 let handler,finishPicker,pickers=0,staged=[],copied=[],fail=false,partial=false;const messages=[],errors=[],warnings=[];
 const sandbox={context:{subscriptions:[]},chats:[],native:{activeSession:()=> 'native-id'},sessions:{chooseResourceChat:async()=>{throw new Error('Chat picker must not open');}},linkedNative:{store:{pairs:async()=>[]}},workspaceCwd:()=>'/project',path,os:{homedir:()=>'/home/test'},vscode:{workspace:{workspaceFolders:[{uri:{fsPath:'/project'}}]},commands:{registerCommand:(_id,fn)=>{handler=fn;}},window:{showInformationMessage:async m=>{messages.push(m);},showErrorMessage:m=>errors.push(m),showWarningMessage:m=>warnings.push(m)}},prepareResources:async root=>{assert.equal(root,'/project');return '/project/.AGENT_RELAY';},copyResources:async(dest,files)=>{assert.equal(dest,'/project/.AGENT_RELAY');staged.push(Array.from(files));return {files:files.map(f=>dest+'/'+path.basename(f)),errors:partial?['missing file']:[]};},imageMime:f=>f.endsWith('.png')?'image/png':undefined,copyWindowsFiles:async files=>{if(fail)throw new Error('clipboard locked');copied.push(Array.from(files));},isWindowsDesktop:()=>true,pickWindowsFiles:async root=>{assert.equal(root,'/project');pickers++;return new Promise(resolve=>{finishPicker=resolve;});},t:(key,args)=>key+JSON.stringify(args||{}),reportOpenError:e=>errors.push(e.message)};
 vm.createContext(sandbox);vm.runInContext(ts.transpile(block,{target:ts.ScriptTarget.ES2022}),sandbox);
 const first=handler();await new Promise(r=>setImmediate(r));await handler();assert.equal(pickers,1);finishPicker([]);await first;assert.equal(staged.length,0);assert.equal(copied.length,0);
 const paths=['/mnt/c/фото one.png','/mnt/c/report.pdf','/mnt/c/archive.zip','/mnt/c/file.unknown'];
 const second=handler();await new Promise(r=>setImmediate(r));finishPicker([...paths,paths[0]]);await second;assert.deepEqual(staged,[paths]);assert.deepEqual(copied,[['/project/.AGENT_RELAY/фото one.png']]);assert.match(messages.at(-1),/resources_staged_images/);
 fail=true;const bad=handler();await new Promise(r=>setImmediate(r));finishPicker(paths);await bad;assert.equal(staged.length,2);assert.match(warnings[0],/clipboard locked/);assert.match(messages.at(-1),/resources_staged\{/);
 fail=false;partial=true;const retry=handler();await new Promise(r=>setImmediate(r));finishPicker(['/mnt/c/report.pdf']);await retry;assert.equal(staged.length,3);assert.equal(copied.length,1);assert.match(errors[0],/missing file/);
});
it('shares files across projects and paired agents without breaking old paths',async t=>{
 const {stageChatResources}=require('../dist/resources');
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'relay-attachments-'));t.after(()=>fs.rm(temp,{recursive:true,force:true}));
 const root=path.join(temp,'global'),a=path.join(temp,'project-a'),b=path.join(temp,'project-b');await fs.mkdir(a);await fs.mkdir(b);
 const sourceA=path.join(a,'report.pdf'),sourceB=path.join(b,'report.pdf');await fs.writeFile(sourceA,'first');await fs.writeFile(sourceB,'second');
 const first=await stageChatResources(root,['claude:chat-a'],[sourceA]);
 const other=await stageChatResources(root,['codex:chat-b'],[sourceB]);
 assert.notEqual(first.directory,other.directory);
 const joined=await stageChatResources(root,['claude:chat-a','codex:chat-b'],[]);
 assert.equal((await fs.readdir(joined.directory)).length,2);
 assert.equal(await fs.readFile(other.files[0],'utf8'),'second'); // Existing references survive joining.
 const again=await stageChatResources(root,['codex:chat-b'],[]);assert.equal(joined.directory,again.directory);
 const shared=await stageChatResources(root,['shared:api','codex:chat-b'],[]);assert.equal(shared.directory,again.directory);
 const fromAnotherProject=await stageChatResources(root,['shared:api'],[sourceA]);assert.equal(fromAnotherProject.directory,first.directory);
 assert.equal(await fs.readFile(sourceA,'utf8'),'first');
 assert.deepEqual(await fs.readdir(a),['report.pdf']);assert.deepEqual(await fs.readdir(b),['report.pdf']);
 const different=await stageChatResources(root,['claude:unrelated'],[]);assert.notEqual(different.directory,joined.directory);
});
it('serializes simultaneous imports from different windows without overwrites',async t=>{
 const {stageChatResources}=require('../dist/resources');
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'relay-race-'));t.after(()=>fs.rm(temp,{recursive:true,force:true}));
 const source=path.join(temp,'image.png');await fs.writeFile(source,'image');const root=path.join(temp,'global');
 const results=await Promise.all([stageChatResources(root,['codex:one'],[source]),stageChatResources(root,['codex:one'],[source])]);
 assert.equal(results[0].directory,results[1].directory);assert.notEqual(results[0].files[0],results[1].files[0]);
 assert.equal((await fs.readdir(results[0].directory)).length,2);
 await assert.rejects(stageChatResources(root,[],[source]),/conversation/);
});
