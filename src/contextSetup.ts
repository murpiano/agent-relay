import { readFile, mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { atomicJson, locked } from './nativeContext';

type Json = Record<string, any>;
export function mergeContextHooks(config: Json, command: string, provider: 'codex' | 'claude', previousCommand?: string): Json {
  const next = structuredClone(config);
  next.hooks ??= {};
  if (!next.hooks || typeof next.hooks !== 'object' || Array.isArray(next.hooks)) throw new Error('Invalid hooks configuration.');
  const events = ['UserPromptSubmit', 'Stop', 'SessionStart', 'PostCompact', 'Interrupt', ...(provider === 'claude' ? ['StopFailure'] : [])];
  for (const event of events) {
    const groups = next.hooks[event] || [];
    if (!Array.isArray(groups)) throw new Error('Invalid hook groups: ' + event);
    // Remove only our named registrations, preserving all other handlers.
    next.hooks[event] = groups.map((group: Json) => ({ ...group, hooks: group.hooks.filter((hook: Json) => hook.command !== previousCommand || !previousCommand) })).filter((group: Json) => group.hooks.length);
    // A description is supported by both providers; ownership is identified by
    // our exact command, not by arbitrary third-party script names.
    const group = { hooks: [{ type: 'command', command, timeout: event === 'Interrupt' ? 3 : 15, ...(provider === 'codex' ? { additionalContextLimit: 0 } : {}) }] };
    next.hooks[event] = next.hooks[event].map((item: Json) => ({ ...item, hooks: item.hooks.filter((hook: Json) => hook.command !== command) })).filter((item: Json) => item.hooks.length);
    next.hooks[event].push(group);
  }
  return next;
}
function quote(text: string): string {
  if (process.platform === 'win32') {
    if (/["%\r\n]/.test(text)) throw new Error('Unsupported character in hook path.');
    return '"' + text + '"';
  }
  return "'" + text.replaceAll("'", "'\\''") + "'";
}
export async function installContextHooks(root: string, distribution: string, homes: { codex: string; claude: string }, node = process.execPath): Promise<boolean> {
  return locked(root, 'setup', async () => {
    if (/^(code|electron)(\.exe)?$/i.test(path.basename(node))) node = 'node';
    const files = ['nativeContext.js', 'contextHook.js'];
    const contents = await Promise.all(files.map(file => readFile(path.join(distribution, file))));
    const version = createHash('sha256').update(Buffer.concat(contents)).digest('hex');
    const runtime = path.join(root, 'runtime', version);
    await mkdir(runtime, { recursive: true, mode: 0o700 });
    for (let index = 0; index < files.length; index++) {
      try { await writeFile(path.join(runtime, files[index]), contents[index], { flag: 'wx', mode: 0o600 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
    let changed = false;
    const installedFile = path.join(root, 'installed-hooks.json');
    let installed: Record<string, string> = {};
    try { installed = JSON.parse(await readFile(installedFile, 'utf8')); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    for (const provider of ['codex', 'claude'] as const) {
      const file = path.join(homes[provider], provider === 'codex' ? 'hooks.json' : 'settings.json');
      let previous = '{}';
      try { previous = await readFile(file, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      const command = [node, path.join(runtime, 'contextHook.js'), root, provider].map(quote).join(' ');
      const next = mergeContextHooks(JSON.parse(previous), command, provider, installed[provider]);
      if (JSON.stringify(JSON.parse(previous)) === JSON.stringify(next)) continue;
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(file + '.agent-chat-backup-' + randomUUID(), previous, { mode: 0o600 });
      await atomicJson(file, next);
      changed = true;
      installed[provider] = command;
      await atomicJson(installedFile, installed);
    }
    return changed;
  });
}
