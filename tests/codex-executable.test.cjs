const {it}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {resolveCodexExecutable,verifyCodexCwd}=require('../dist/codexExecutable');
it('uses the installed native binary without PATH and respects explicit overrides',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'codex-bin-'));
 try { const file=path.join(root,'bin/linux-x86_64/codex');await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'',{mode:0o700});
 assert.equal(await resolveCodexExecutable('codex',root,'linux','x64'),file);
 assert.equal(await resolveCodexExecutable('/custom/codex',root,'linux','x64'),'/custom/codex');
 assert.equal(await resolveCodexExecutable('codex',root,'linux','arm64'),'codex');
 await verifyCodexCwd(root);await assert.rejects(verifyCodexCwd(file),/working directory/);
 await assert.rejects(verifyCodexCwd(path.join(root,'missing')),/working directory/);
 } finally {await fs.rm(root,{recursive:true,force:true});}
});

it('uses the current project when a historical directory no longer exists',async()=>{
 const {availableCodexCwd}=require('../dist/codexExecutable');const root=await fs.mkdtemp(path.join(os.tmpdir(),'codex-cwd-'));
 try {const missing=path.join(root,'removed-project');assert.equal(await availableCodexCwd(missing,root),root);await assert.rejects(fs.stat(missing));await assert.rejects(availableCodexCwd(missing),/No existing/);}finally{await fs.rm(root,{recursive:true,force:true})}
});
