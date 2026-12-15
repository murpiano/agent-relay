import { constants } from 'node:fs';
import { mkdir, lstat, readFile, appendFile, copyFile } from 'node:fs/promises';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
export const resourceFolder = '.AGENT_RELAY';
export async function prepareResources(root: string): Promise<string> {
  const destination = path.join(root, resourceFolder);
  await mkdir(destination, { recursive: true });
  if ((await lstat(destination)).isSymbolicLink()) throw new Error('Resource directory must not be a symbolic link.');
  let exclude: string;
  let tracked = '';
  try {
    const result = await exec('git', ['rev-parse', '--git-path', 'info/exclude'], { cwd: root });
    exclude = path.resolve(root, result.stdout.trim());
    tracked = (await exec('git', ['ls-files', '--', resourceFolder], { cwd: root })).stdout;
  } catch {
    // Also keep the directory ignored if this folder becomes a repository later.
    exclude = path.join(root, '.gitignore');
  }
  if (tracked.trim()) throw new Error('.AGENT_RELAY already contains tracked files; remove them from the Git index before importing.');
  await mkdir(path.dirname(exclude), { recursive: true });
  const existing = await readFile(exclude, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return ''; throw error; });
  const rule = resourceFolder + '/';
  if (!existing.split(/\r?\n/).includes(rule)) await appendFile(exclude, (existing && !existing.endsWith('\n') ? '\n' : '') + rule + '\n');
  return destination;
}
export async function copyResources(destination: string, sources: string[]): Promise<{ files: string[]; errors: string[] }> {
  const files: string[] = [], errors: string[] = [];
  for (const source of sources) {
    try {
      const name = path.basename(source), parts = path.parse(name);
      if (path.resolve(path.dirname(source)) === path.resolve(destination)) { files.push(source); continue; }
      for (let index = 0; ; index++) {
        const target = path.join(destination, index ? `${parts.name} (${index})${parts.ext}` : name);
        try { await copyFile(source, target, constants.COPYFILE_EXCL); files.push(target); break; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      }
    } catch (error) { errors.push(`${path.basename(source)}: ${String(error)}`); }
  }
  return { files, errors };
}

// Host-wide storage: aliases join native sessions and their shared conversation.
// Keep old folders after joining: already attached absolute paths must stay valid.
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { atomicJson, locked } from './nativeContext';
type ResourceGroup = { folder: string; aliases: string[] };
export async function stageChatResources(root: string, aliases: string[], sources: string[]): Promise<{ directory: string; files: string[]; errors: string[] }> {
  const keys = [...new Set(aliases.filter(Boolean))];
  if (!keys.length) throw new Error('A conversation is required for attachments.');
  await mkdir(root, { recursive: true, mode: 0o700 });
  if ((await lstat(root)).isSymbolicLink()) throw new Error('Attachment storage must not be a symbolic link.');
  return locked(root, 'registry', async () => {
    const registry = path.join(root, 'index.json');
    let groups: ResourceGroup[] = [];
    try { groups = JSON.parse(await readFile(registry, 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (!Array.isArray(groups) || groups.some(group => !/^[a-f0-9-]{36}$/.test(group.folder) || !Array.isArray(group.aliases) || group.aliases.some(alias => typeof alias !== 'string'))) throw new Error('Invalid attachment registry.');
    const matches = groups.filter(group => group.aliases.some(alias => keys.includes(alias)));
    const target = matches[0] || { folder: randomUUID(), aliases: [] };
    const directory = path.join(root, target.folder);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if ((await lstat(directory)).isSymbolicLink()) throw new Error('Attachment directory must not be a symbolic link.');
    for (const previous of matches.slice(1)) {
      const old = path.join(root, previous.folder);
      if ((await lstat(old)).isSymbolicLink()) throw new Error('Attachment directory must not be a symbolic link.');
      const entries = await readdir(old, { withFileTypes: true });
      const copied = await copyResources(directory, entries.filter(entry => entry.isFile()).map(entry => path.join(old, entry.name)));
      if (copied.errors.length) throw new Error(copied.errors.join('\n'));
    }
    target.aliases = [...new Set([...keys, ...matches.flatMap(group => group.aliases)])];
    await atomicJson(registry, [...groups.filter(group => !matches.includes(group)), target]);
    return { directory, ...await copyResources(directory, sources) };
  });
}
