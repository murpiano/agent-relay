import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import * as path from 'node:path';

// Compatibility repair for the installed Codex custom editor. Its top-50 list
// overwrites titles of older sessions with "Codex". Match exact code, never guess
// against an unknown vendor version. Keep an exclusive backup for rollback.
const oldLookup = 'this.previewLoader.fetchConversationPreviews().then(u=>{let c=u.get(i);this.isPanelAlive(r)&&(r.title=jje(c))})';
const newLookup = 'this.previewLoader.agentRelayConversationTitle(i).then(c=>{this.isPanelAlive(r)&&(r.title=jje(c||s))})';
const anchor = 'async fetchConversationPreviews(){let e=await this.requestThreadList()';
const method = 'async agentRelayConversationTitle(id){let key=String(this.nextRequestId++);return new Promise(resolve=>{let timer=setTimeout(()=>{this.callbacks.delete(key);resolve(null)},15000);this.callbacks.set(key,response=>{clearTimeout(timer);let thread=response.result?.thread;resolve(thread?.name?.trim()||thread?.preview||null)});try{this.codexMcpConnection.sendRequest(vWe,key,"thread/read",{threadId:id,includeTurns:false})}catch{clearTimeout(timer);this.callbacks.delete(key);resolve(null)}})}';
export function repairCodexTitles(source: string): string {
  const variants = [
    { oldLookup, newLookup, method },
    { oldLookup: oldLookup.replace('let c=u.get(i)', 'let l=u.get(i)').replace('jje(c)', 'TKe(l)'),
      newLookup: newLookup.replace('jje(c||s)', 'TKe(c||s)'), method: method.replace('sendRequest(vWe,', 'sendRequest(uze,') }
  ];
  if (variants.some(v => source.includes(v.newLookup) && source.includes(v.method))) return source;
  const match = variants.find(v => source.split(v.oldLookup).length === 2);
  if (!match || source.split(anchor).length !== 2) throw new Error('Unsupported Codex title implementation; no files changed.');
  return source.replace(match.oldLookup, match.newLookup).replace(anchor, match.method + anchor);
}
export async function installCodexTitleRepair(extensionPath: string): Promise<boolean> {
  const file = path.join(extensionPath, 'out', 'extension.js');
  const source = await readFile(file, 'utf8');
  const updated = repairCodexTitles(source);
  if (updated === source) return false;
  try { await copyFile(file, file + '.agentrelay-backup', constants.COPYFILE_EXCL); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  await writeFile(file, updated);
  return true;
}

// Native extensions do not export their account dialogs. Expose only their
// existing UI actions, on exact known builds, with a separate rollback copy.
export function addNativeDetailsCommand(source: string, agent: 'codex' | 'claude'): string {
  const command = 'agentrelay.native.' + agent + '.details';
  if (source.includes('"' + command + '"')) return source;
  const variants = agent === 'codex' ? [
    ['e.push(Mt.commands.registerCommand("chatgpt.openSidebar",Ru))', 'e.push(Mt.commands.registerCommand("' + command + '",()=>Pe.showSettings({section:"usage"})))'],
    ['e.push(Ot.commands.registerCommand("chatgpt.openSidebar",ru))', 'e.push(Ot.commands.registerCommand("' + command + '",()=>$e.showSettings({section:"usage"})))']
  ] : [
    ['e.subscriptions.push(Hu("claude-vscode.editor.open",async(k,L,N,P,I,B)=>', 'e.subscriptions.push(Hu("' + command + '",()=>c.openAccountUsageInChat())),'],
    ['e.subscriptions.push(ap("claude-vscode.editor.open",async(k,I,N,L,P,B)=>', 'e.subscriptions.push(ap("' + command + '",()=>c.openAccountUsageInChat())),']
  ];
  const matched = variants.find(([anchor]) => source.split(anchor).length === 2);
  if (!matched || !source.includes(agent === 'codex' ? 'async showSettings(' : 'async openAccountUsageInChat(')) throw new Error('Unsupported native details implementation; no files changed.');
  return agent === 'codex' ? source.replace(matched[0], matched[0] + ',' + matched[1]) : source.replace(matched[0], matched[1] + matched[0]);
}
export async function installNativeDetailsCommand(extensionPath: string, agent: 'codex' | 'claude'): Promise<boolean> {
  const file = path.join(extensionPath, ...(agent === 'codex' ? ['out', 'extension.js'] : ['extension.js']));
  const source = await readFile(file, 'utf8');
  const updated = addNativeDetailsCommand(source, agent);
  if (updated === source) return false;
  try { await copyFile(file, file + '.agentrelay-details-backup', constants.COPYFILE_EXCL); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  await writeFile(file, updated); return true;
}
