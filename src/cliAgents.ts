import * as vscode from 'vscode';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { AgentAdapter, AgentEvent, AgentRequest, registerAgent } from './agents';
import { t } from './i18n';

export type CliConnection = { id: string; label: string; executable: string; args: string[]; enabled: boolean; models: never[] };
export const cliPresets = [
  { id: 'kimi-cli', label: 'Kimi Code CLI', executable: 'kimi', args: ['--print', '--output-format', 'text', '--final-message-only'] },
  { id: 'grok-cli', label: 'Grok CLI', executable: 'grok', args: ['--prompt-file', '{promptFile}', '--output-format', 'plain'] }
];
const key = 'codexConversation.cliConnections';
let context: vscode.ExtensionContext;
const registrations = new Map<string, { dispose(): void }>();
export function cliConnections(): CliConnection[] { return context?.globalState.get<CliConnection[]>(key, []) || []; }
export function initializeCliAgents(value: vscode.ExtensionContext): void { context = value; refresh(); }
function refresh(): void {
  for (const registration of registrations.values()) registration.dispose();
  registrations.clear();
  for (const connection of cliConnections().filter(item => item.enabled)) {
    registrations.set(connection.id, registerAgent(createCliAdapter(connection, () => cliConnections().some(item => item.id === connection.id && item.enabled))));
  }
}
async function save(connections: CliConnection[]): Promise<void> { await context.globalState.update(key, connections); refresh(); }
export async function updateCliConnection(id: string, enabled: boolean): Promise<void> {
  await save(cliConnections().map(item => item.id === id ? { ...item, enabled } : item));
}
export async function removeCliConnection(id: string): Promise<void> { await save(cliConnections().filter(item => item.id !== id)); }
export function parseCliArguments(value: string): string[] {
  const args: unknown = JSON.parse(value);
  if (!Array.isArray(args) || args.some(item => typeof item !== 'string' || item.includes('\0'))) throw new Error(t('ui.cli_args_invalid'));
  return args;
}
export async function configureCliConnection(id?: string, presetId?: string): Promise<void> {
  const old = cliConnections().find(item => item.id === id);
  const preset = cliPresets.find(item => item.id === presetId);
  const label = await vscode.window.showInputBox({ title: t('ui.cli_setup'), prompt: t('ui.api_name'), value: old?.label || preset?.label || '', ignoreFocusOut: true, validateInput: value => value.trim() ? undefined : t('ui.api_required') });
  if (label === undefined) return;
  const executable = await vscode.window.showInputBox({ title: t('ui.cli_setup'), prompt: t('ui.cli_executable'), value: old?.executable || preset?.executable || '', ignoreFocusOut: true, validateInput: value => value.trim() && !value.includes('\0') ? undefined : t('ui.api_required') });
  if (executable === undefined) return;
  const args = await vscode.window.showInputBox({ title: t('ui.cli_setup'), prompt: t('ui.cli_args'), value: JSON.stringify(old?.args || preset?.args || []), ignoreFocusOut: true, validateInput: value => { try { parseCliArguments(value); return undefined; } catch { return t('ui.cli_args_invalid'); } } });
  if (args === undefined) return;
  const connection: CliConnection = { id: old?.id || 'cli-' + randomUUID(), label: label.trim(), executable: executable.trim(), args: parseCliArguments(args), enabled: old?.enabled ?? true, models: [] };
  await save([...cliConnections().filter(item => item.id !== connection.id), connection]);
}
export function cliPrompt(request: AgentRequest): string {
  const history = (request.history || []).filter(message => message.kind === 'user' || (message.kind === 'assistant' && message.phase !== 'analysis'));
  return [
    ...(history.length ? ['Previous conversation (context):', ...history.map(message => message.kind + ': ' + message.text)] : []),
    'Current user request:', request.prompt,
    ...request.files.map(file => 'Attached local file: ' + JSON.stringify(file.path))
  ].join('\n\n');
}
export function createCliAdapter(connection: CliConnection, enabled = () => connection.enabled): AgentAdapter {
  return { id: connection.id, label: connection.label, async *run(request): AsyncIterable<AgentEvent> {
    if (!enabled()) throw new Error(t('ui.agent_unavailable'));
    if (request.signal.aborted) return;
    // Print-mode agents may auto-approve their own tools. Approval covers this entire invocation.
    if (request.permissionMode !== 'full') {
      const decision = await request.requestPermission('CLI agent', { executable: connection.executable, args: connection.args, cwd: request.cwd, description: t('ui.cli_permission') });
      if (decision.behavior !== 'allow') throw new Error(t('ui.cli_denied'));
    }
    if (request.signal.aborted) return;
    const prompt = cliPrompt(request);
    let temporary: string | undefined;
    try {
      let promptFile = '';
      if (connection.args.some(arg => arg.includes('{promptFile}'))) {
        temporary = await mkdtemp(path.join(os.tmpdir(), 'agent-relay-cli-'));
        promptFile = path.join(temporary, 'prompt.txt');
        await writeFile(promptFile, prompt, { mode: 0o600 });
      }
      const args = connection.args.map(arg => arg.replace(/\{promptFile\}|\{prompt\}/g, token => token === '{promptFile}' ? promptFile : prompt));
      if (request.signal.aborted) return;
      const child = spawn(connection.executable, args, { cwd: request.cwd, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: 'pipe' });
      let output = '', bytes = 0, failure: Error | undefined;
      let stopping = false;
      const stop = () => {
        if (stopping || !child.pid) return;
        stopping = true;
        if (process.platform === 'win32') {
          const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          killer.on('error', () => child.kill());
        } else {
          try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already exited. */ }
        }
      };
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > 8 * 1024 * 1024) { failure = new Error(t('ui.cli_output_large')); stop(); }
        else output += chunk;
      });
      child.stderr.resume(); // Avoid leaking arbitrary provider diagnostics or credentials.
      child.stdin.on('error', error => { if ((error as NodeJS.ErrnoException).code !== 'EPIPE') failure = error; });
      const closed = new Promise<number | null>(resolve => {
        child.once('error', () => { failure = new Error(t('ui.cli_start_failed')); resolve(null); });
        child.once('close', code => resolve(code));
      });
      request.signal.addEventListener('abort', stop, { once: true });
      try {
        if (request.signal.aborted) stop();
        child.stdin.end(connection.args.some(arg => arg.includes('{prompt}') || arg.includes('{promptFile}')) ? undefined : prompt);
        const code = await closed;
        if (request.signal.aborted) return;
        if (failure) throw failure;
        if (code !== 0) throw new Error(t('ui.cli_exit_failed', { code: code ?? 'signal' }));
        if (!output.trim()) throw new Error(t('ui.api_empty_response'));
        yield { type: 'message', message: { id: randomUUID(), kind: 'assistant', text: output, phase: 'final_answer' } };
        yield { type: 'done' };
      } finally { request.signal.removeEventListener('abort', stop); }
    } finally { if (temporary) await rm(temporary, { recursive: true, force: true }); }
  } };
}
