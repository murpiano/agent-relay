import * as path from 'node:path';
import * as os from 'node:os';
import { readdir, stat, readFile, mkdir, writeFile, rename } from 'node:fs/promises';
type Json = Record<string, any>;
type Rpc = { request(method: string, params: Json, timeout?: number): Promise<any>; onEvent: (message: Json) => void };
/** Use Codex's native Claude importer; no model turn or native-file rewriting. */
export async function createCodexPeer(server: Rpc, cwd: string, sourceId: string, title?: string, fallbackCwd?: string): Promise<string> {
  const history = await server.request('externalAgentConfig/import/readHistories', {}, 15000);
  const prior = (history.data || []).flatMap((record: Json) => record.successes || [])
    .find((item: Json) => item.itemType === 'SESSIONS' && typeof item.source === 'string'
      && path.basename(item.source) === sourceId + '.jsonl' && typeof item.target === 'string');
  const detected = await server.request('externalAgentConfig/detect', {
    includeHome: true, cwds: [cwd], migrationSource: 'claude', maxSessions: 10000, maxSessionAgeDays: 36500
  }, 30000);
  const candidates = (detected.items || []).filter((item: Json) => item.itemType === 'SESSIONS')
    .flatMap((item: Json) => item.details?.sessions || [])
    .filter((session: Json) => typeof session.path === 'string' && path.basename(session.path) === sourceId + '.jsonl');
  if (!candidates.length && prior) {
    await verifyHistory(server, prior.target);
    if (title?.trim()) await server.request('thread/name/set', { threadId: prior.target, name: title }, 15000);
    return prior.target;
  }
  if (!candidates.length) {
    // Native discovery omits some archived/moved-project sessions. Import the
    // exact selected UUID from Claude's own storage, never a similarly named chat.
    const file = await claudeSessionFile(sourceId);
    if (file) candidates.push({ path: await importableClaudeSnapshot(file, fallbackCwd || cwd), cwd: fallbackCwd || cwd, title: title || sourceId });
  }
  if (candidates.length !== 1) throw new Error('Codex could not identify this saved Claude conversation for import. No empty chat was created.');
  const source = candidates[0];
  const previous = server.onEvent;
  const completions = new Map<string, Json>();
  let transportError: string | undefined;
  server.onEvent = message => {
    previous(message);
    if (message.method === 'externalAgentConfig/import/completed') completions.set(message.params.importId, message.params);
    if (message.method === 'transport/error') transportError = message.params?.message || 'Connection closed during history import.';
  };
  try {
    const response = await server.request('externalAgentConfig/import', {
      migrationSource: 'claude', migrationItems: [{ itemType: 'SESSIONS', description: 'Import selected Claude conversation', details: { sessions: [source] } }]
    }, 30000);
    if (!response.importId) throw new Error('Codex did not return a history import ID.');
    const deadline = Date.now() + 120000;
    while (!completions.has(response.importId)) {
      if (transportError) throw new Error(transportError);
      if (Date.now() >= deadline) throw new Error('Claude history import timed out. Retry; Codex reuses the imported session.');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const results = completions.get(response.importId)!.itemTypeResults || [];
    const failures = results.flatMap((result: Json) => result.failures || []);
    if (failures.length) throw new Error(failures.map((failure: Json) => failure.message).join('\n'));
    const success = results.flatMap((result: Json) => result.successes || [])
      .find((item: Json) => item.itemType === 'SESSIONS' && item.source === source.path && typeof item.target === 'string')
      || (prior?.source === source.path ? prior : undefined);
    if (!success) throw new Error('Codex did not confirm the imported conversation.');
    // Native editor renders turns. Raw injected model context is insufficient.
    await verifyHistory(server, success.target);
    const name = title || source.title;
    if (name?.trim()) await server.request('thread/name/set', { threadId: success.target, name }, 15000);
    return success.target;
  } finally { server.onEvent = previous; }
}

/** Codex requires the embedded cwd to exist. Preserve the source and relocate
 * only cwd metadata in a durable import snapshot; messages and IDs stay intact. */
export async function importableClaudeSnapshot(file: string, fallbackCwd: string,
  // Codex only accepts sources inside ~/.claude/projects. An extra directory
  // level keeps snapshots out of the normal Claude session discovery scan.
  root = path.join(os.homedir(), '.claude', 'projects', '.agentrelay-imports', 'snapshots')): Promise<string> {
  const content = await readFile(file, 'utf8');
  const lines = content.split('\n');
  const records = lines.map(line => { try { return JSON.parse(line); } catch { return undefined; } });
  const cwd = records.find(record => typeof record?.cwd === 'string')?.cwd;
  if (!cwd || (await stat(cwd).catch(() => undefined))?.isDirectory()) return file;
  if (!(await stat(fallbackCwd).catch(() => undefined))?.isDirectory()) throw new Error('No existing directory is available for Claude history import.');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const target = path.join(root, path.basename(file));
  const snapshot = lines.map((line, index) => {
    const record = records[index];
    return typeof record?.cwd === 'string' ? JSON.stringify({ ...record, cwd: fallbackCwd }) : line;
  }).join('\n');
  if (await readFile(target, 'utf8').catch(() => undefined) !== snapshot) {
    const temporary = target + '.' + process.pid + '.tmp';
    await writeFile(temporary, snapshot, { mode: 0o600 });
    await rename(temporary, target);
  }
  return target;
}
async function verifyHistory(server: Rpc, threadId: string): Promise<void> {
  const history = await server.request('thread/turns/list', { threadId, sortDirection: 'asc', limit: 1, itemsView: 'full' }, 15000);
  if (!history.data?.length) throw new Error('The Claude conversation has no displayable turns to import.');
}

export async function claudeSessionFile(id: string, root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects')): Promise<string | undefined> {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return;
  let folders;
  try { folders = await readdir(root, { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  const found: string[] = [];
  for (const folder of folders.filter(folder => folder.isDirectory())) {
    const file = path.join(root, folder.name, id + '.jsonl');
    if ((await stat(file).catch(() => undefined))?.isFile()) found.push(file);
  }
  if (found.length > 1) throw new Error('Multiple Claude history files match this session ID. No import was started.');
  return found[0];
}
