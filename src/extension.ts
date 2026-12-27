import { codexUsage, Usage } from './usage';
import { readClaudeUsage } from './agentUsage';
import { initializeApiAgents, readApiUsage, apiConnections, configureApiConnection, configureDeepSeek, updateApiConnection, removeApiConnection, removeApiModel } from './apiAgents';
import { initializeConnectedAgents, connectedAgents, addConnectedAgent, showAgentDetails, configureAgent, setAgentConnected, setAgentEnabled, synchronizeAgentLanguages, registerNativeAgent, integrationFor } from './connectedAgents';
import { prepareResources, copyResources } from './resources';
import { OpeningTabs } from './openingTabs';
import { LinkedNative, NativeSelection, contextRoot } from './linkedNative';
import { resolveCodexExecutable, verifyCodexCwd, availableCodexCwd } from './codexExecutable';
import { createCodexPeer } from './codexPeer';
import { NativeContext } from './nativeContext';
import { NativeWindows, NativeTranscript, nativeProvider } from './nativeWindows';
import { NativeAction, codexSkills, installedPlugins, claudeCommands, claudePrompt } from './agentActions';
import { adapters, agentDescriptors, registerAgent, registerBuiltinAgent, AgentChatApi } from './agents';
import { ConversationStore, Conversation, ChatMessage, Provider, importedId, newConversation, transferContext, exportConversation, importConversation } from './conversations';
import { claudeSdk, claudeSessions, claudeMessages, readClaudeSession } from './claude';
import { createGeminiAdapter } from './gemini';
import { apiPresets } from './apiPresets';
import { cliConnections, cliPresets, initializeCliAgents, configureCliConnection, updateCliConnection, removeCliConnection } from './cliAgents';
import { localization, language, t } from './i18n';
import * as vscode from 'vscode';
import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import * as readline from 'node:readline';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import * as os from 'node:os';
import MarkdownIt from 'markdown-it';
import { attachmentPaths, clipboardWindowsFiles, copyWindowsFiles, isWindowsDesktop, pickWindowsFiles } from './windows';

type Json = Record<string, any>;
type Message = ChatMessage;
type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };
type PermissionMode = 'ask' | 'approve' | 'full';
type ReasoningMode = 'detailed' | 'compact';
const listedAgents = () => [...connectedAgents(), ...apiConnections(), ...cliConnections()];
const selectableAgents = () => listedAgents().filter(agent => agent.enabled && (!agent.id.startsWith('api-') || agent.models.some(model => model.enabled)));
const viewType = 'codexConversation.chat';
const showReasoningKey = 'codexConversation.showReasoning';
const reasoningModeKey = 'codexConversation.reasoningMode';
const showAnswerDotsKey = 'codexConversation.showAnswerDots';
const reasoningMode = (context: vscode.ExtensionContext): ReasoningMode => {
  const saved = context.globalState.get<ReasoningMode>(reasoningModeKey);
  if (saved === 'detailed' || saved === 'compact') return saved;
  return context.globalState.get<boolean>(showReasoningKey, false) ? 'detailed' : 'compact';
};
const workspaceCwd = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
const imageTypes: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const imageMime = (file: string): string | undefined => imageTypes[path.extname(file).toLowerCase()];

class AppServer {
  private process?: ChildProcessWithoutNullStreams;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private ready?: Promise<void>;
  onEvent: (message: Json) => void = () => {};

  constructor(private readonly cwd: string, private readonly executable: string) {}

  async start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = this.launch();
    try { await this.ready; } catch (error) { this.ready = undefined; throw error; }
  }

  private async launch(): Promise<void> {
    await verifyCodexCwd(this.cwd);
    const executable = await resolveCodexExecutable(this.executable, vscode.extensions.getExtension('openai.chatgpt')?.extensionPath);
    const child = spawn(executable, ['app-server', '--stdio'], { cwd: this.cwd, stdio: 'pipe', windowsHide: true });
    this.process = child;
    const reader = readline.createInterface({ input: child.stdout });
    reader.on('line', line => {
      let message: Json;
      try { message = JSON.parse(line); } catch { return; }
      if (message.id !== undefined && (message.result !== undefined || message.error !== undefined)) {
        const request = this.pending.get(message.id);
        if (!request) return;
        this.pending.delete(message.id);
        message.error ? request.reject(new Error(message.error.message || JSON.stringify(message.error))) : request.resolve(message.result);
      } else if (message.method) this.onEvent(message);
    });
    child.on('error', error => this.failAll(error));
    child.on('exit', (code, signal) => {
      this.failAll(new Error(`Codex app-server exited (${code ?? signal ?? 'unknown'}).`));
      this.process = undefined;
      this.ready = undefined;
    });
    const init = await this.request('initialize', {
      clientInfo: { name: 'codex_claude_ui', title: 'AgentRelay', version: vscode.extensions.getExtension('murpiano.codex-claude-ui')?.packageJSON.version || '0.1.0' },
      capabilities: { experimentalApi: true, requestAttestation: false }
    });
    if (!init) throw new Error(t("ui.codex_app_server_did_not_initialize"));
    this.notify('initialized', {});
  }

  private failAll(error: Error): void {
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
    this.onEvent({ method: 'transport/error', params: { message: error.message } });
  }

  request(method: string, params: Json, timeoutMs = 0): Promise<any> {
    if (!this.process?.stdin.writable) return Promise.reject(new Error(t("ui.codex_app_server_is_unavailable")));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs ? setTimeout(() => { this.pending.delete(id); reject(new Error(method + ' timed out')); }, timeoutMs) : undefined;
      this.pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
      this.process!.stdin.write(JSON.stringify({ id, method, params }) + '\n', error => {
        if (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
      });
    });
  }

  notify(method: string, params: Json): void {
    this.process?.stdin.write(JSON.stringify({ method, params }) + '\n');
  }

  respond(id: number | string, result: Json): void {
    this.process?.stdin.write(JSON.stringify({ id, result }) + '\n');
  }

  dispose(): void { this.onEvent = () => {}; this.failAll(new Error("Connection closed")); this.process?.kill(); }
}

function webviewHtml(webview: vscode.Webview, context: vscode.ExtensionContext, script: string): string {
  webview.options = {
    enableScripts: true,
    localResourceRoots: [
      vscode.Uri.joinPath(context.extensionUri, 'media'),
      vscode.Uri.joinPath(context.extensionUri, 'resources', 'providers'),
      vscode.Uri.joinPath(context.extensionUri, 'resources', 'logo')
    ]
  };
  const nonce = crypto.randomBytes(16).toString('base64');
  const css = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'view.css'));
  const localeScript = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'i18n.js'));
  const promptHistoryScript = script === 'view.js' ? webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'promptHistory.js')) : undefined;
  const providerIcons = Object.fromEntries(['codex', 'claude', 'gemini'].map(provider => [provider, webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'resources', 'providers', provider + '.svg')).toString()]));
  const agentRelayLogo = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'resources', 'logo', 'agent-relay-logo.png')).toString();
  const initialLocale = JSON.stringify(localization()).replace(/</g, '\\u003c');
  const js = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', script));
  return `<!doctype html><html lang="${localization().language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';"><link rel="stylesheet" href="${css}"></head><body class="${script === 'sessions.js' ? 'sidebar' : 'chat'}"><main id="app"></main><script nonce="${nonce}">window.initialLocalization=${initialLocale};window.agentRelayLogo=${JSON.stringify(agentRelayLogo).replace(/</g, '\\u003c')};window.providerIcons=${JSON.stringify(providerIcons).replace(/</g, '\\u003c')};</script><script nonce="${nonce}" src="${localeScript}"></script>${promptHistoryScript ? `<script nonce="${nonce}" src="${promptHistoryScript}"></script>` : ''}<script nonce="${nonce}" src="${js}"></script></body></html>`;
}

class SessionsView implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private server?: AppServer;
  private usage: Record<string, Usage> = {};
  private usagePending = false;
  private usageUpdated = 0;
  private account: Json | null = null;
  private limits: Json | null = null;
  private threads: Json[] = [];
  private sections: Json[] = [];
  private sectionsLoaded = false;
  private nextCursor: string | null = null;
  private loading = false;
  private error = '';
  private activeThreadId?: string;
  private store: ConversationStore;

  constructor(private readonly context: vscode.ExtensionContext, private readonly openThread: (id: string, title?: string) => void, private readonly newChat: () => void, private readonly renameOpenThread: (id: string, title: string) => void, private readonly closeOpenThread: (id: string) => void, private readonly onReasoningModeChange: (value: ReasoningMode) => void, private readonly onShowAnswerDotsChange: (value: boolean) => void) { this.store = new ConversationStore(path.join(context.globalStorageUri.fsPath, "conversations")); }

  async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
    this.view = view;
    view.webview.html = webviewHtml(view.webview, this.context, 'sessions.js');
    view.webview.onDidReceiveMessage(message => void this.fromView(message));
    const usageTimer = setInterval(() => { if (view.visible) void this.refreshUsage(); }, 60000);
    view.onDidChangeVisibility(() => { if (view.visible) void this.refreshUsage(); });
    view.onDidDispose(() => { clearInterval(usageTimer); this.view = undefined; });
    this.postState();
    try { await this.refresh(); } catch (error) { this.report(error); }
  }

  async chooseSource(): Promise<string | undefined> {
    await this.refresh();
    const chosen = await vscode.window.showQuickPick(this.threads.map(thread => ({ label: thread.name || thread.preview || thread.id, description: thread.provider || 'Codex', id: thread.id })), { placeHolder: t('ui.native_choose_source'), matchOnDescription: true });
    return chosen?.id;
  }

  private async connect(): Promise<void> {
    if (this.server) return;
    const executable = vscode.workspace.getConfiguration('codexConversation').get<string>('executable', 'codex');
    this.server = new AppServer(workspaceCwd(), executable);
    this.server.onEvent = event => {
      if (event.method === 'transport/error') { this.server = undefined; this.report(new Error(event.params?.message)); }
      else if (event.id !== undefined) this.server?.respond(event.id, { decision: 'decline' });
    };
    try { await this.server.start(); } catch (error) { this.server.dispose(); this.server = undefined; throw error; }
  }

  private postState(): void {
    if (this.view) this.view.title = t('ui.sessions_title');
    void this.view?.webview.postMessage({ type: 'state', localization: localization(), providers: agentDescriptors(), connectedAgents: listedAgents(), usage: this.usage, threads: this.threads, sections: this.sections, sectionsLoaded: this.sectionsLoaded, nextCursor: this.nextCursor, loading: this.loading, error: this.error, cwdPath: workspaceCwd(), activeThreadId: this.activeThreadId, reasoningMode: reasoningMode(this.context), showAnswerDots: this.context.globalState.get<boolean>(showAnswerDotsKey, false) });
  }
  private async refreshUsage(): Promise<void> {
    if (this.usagePending || Date.now() - this.usageUpdated < 30000) return;
    this.usagePending = true;
    try {
      await Promise.all(listedAgents().map(async agent => {
        if (!agent.enabled) { delete this.usage[agent.id]; return; }
        try {
          this.usage[agent.id] = agent.id === 'codex'
            ? codexUsage((await this.server?.request('account/rateLimits/read', {}, 12000))?.rateLimits)
            : agent.id === 'claude' ? await readClaudeUsage(workspaceCwd(), vscode.workspace.getConfiguration('codexConversation').get<string>('claudeExecutable', '').trim() || path.join(vscode.extensions.getExtension('anthropic.claude-code')!.extensionPath, 'resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude'))
            : agent.id.startsWith('api-') ? await readApiUsage(agent.id) : {};
        } catch { this.usage[agent.id] = { unavailable: true }; }
        this.postState();
      }));
      this.usageUpdated = Date.now();
    } finally { this.usagePending = false; }
  }
  updateLanguage(): void { this.usageUpdated = 0; void this.refreshUsage(); this.postState(); }
  openSettings(): void { void this.view?.webview.postMessage({ type: 'openSettings' }); }
  markActive(threadId?: string): void { this.activeThreadId = threadId; this.postState(); }
  async chooseResourceChat(): Promise<string | undefined> {
    if (!this.threads.length) await this.refresh();
    const choices = this.threads.map(thread => ({ label: thread.name || thread.preview || t('ui.new_session'), description: thread.cwd || '', detail: thread.id, id: thread.id }));
    choices.sort((a, b) => Number(b.id === this.activeThreadId) - Number(a.id === this.activeThreadId));
    if (!choices.length) { void vscode.window.showInformationMessage(t('ui.resources_no_chat')); return; }
    return (await vscode.window.showQuickPick(choices, { title: t('ui.resources_choose_chat'), placeHolder: t('ui.resources_choose_chat_hint'), matchOnDescription: true }))?.id;
  }
  private report(error: unknown): void { this.error = error instanceof Error ? error.message : String(error); this.postState(); }

  async refresh(loadMore = false): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    this.error = '';
    this.postState();
    try {
      try { await this.connect(); } catch (error) { this.error = String(error); }
      const request = (method: string, params: Json) => this.server ? this.server.request(method, params) : Promise.reject(new Error("Codex unavailable"));
      const requests = loadMore
        ? [request('thread/list', { limit: 100, sortKey: 'updated_at', currentAccountOnly: true, cursor: this.nextCursor })]
        : [request('account/read', {}), request('account/rateLimits/read', {}), request('threadSection/list', { limit: 100 }), request('thread/list', { limit: 100, sortKey: 'updated_at', currentAccountOnly: true })];
      void this.refreshUsage();
      const results = await Promise.allSettled(requests);
      if (!loadMore && results[0].status === 'fulfilled') {
        const account = results[0].value.account;
        this.account = account ? { type: account.type, email: account.email, name: account.name, planType: account.planType } : null;
      }
      if (!loadMore && results[1].status === 'fulfilled') {
        const limits = results[1].value;
        this.usage.codex = codexUsage(limits.rateLimits);
        this.limits = { ordinaryUsageAllowed: limits.ordinaryUsageAllowed, rateLimits: { primary: limits.rateLimits?.primary, secondary: limits.rateLimits?.secondary, planType: limits.rateLimits?.planType } };
      }
      if (!loadMore && results[2].status === 'fulfilled') {
        const sections: Json[] = [...(results[2].value.data || [])];
        let cursor = results[2].value.nextCursor;
        while (cursor) { const page = await request('threadSection/list', { limit: 100, cursor }); sections.push(...(page.data || [])); cursor = page.nextCursor; }
        this.sections = sections.filter(section => section.name !== 'Pinned');
        this.sectionsLoaded = true;
      }
      const list = results[loadMore ? 0 : 3];
      if (list.status === 'fulfilled') {
        const incoming = (Array.isArray(list.value.data) ? list.value.data : []).map((thread: Json) => ({ id: thread.id, name: thread.name, preview: thread.preview, cwd: thread.cwd, updatedAt: thread.updatedAt, model: thread.model, provider: 'codex', sectionId: thread.section?.id || null }));
        this.threads = loadMore ? [...this.threads, ...incoming.filter((thread: Json) => !this.threads.some(existing => existing.id === thread.id))] : incoming;
        this.nextCursor = list.value.nextCursor || null;
      }
      const failures = results.filter(result => result.status === 'rejected') as PromiseRejectedResult[];
      if (failures.length) this.error = failures.map(result => result.reason instanceof Error ? result.reason.message : String(result.reason)).join('; ');
      const shared = await this.store.list();
      const linked = new Set(shared.flatMap(chat => Object.entries(chat.bindings).map(([provider, binding]) => provider + ':' + binding!.id)));
      let nativeClaude: Json[] = [];
      try { nativeClaude = await claudeSessions(); } catch (error) { this.error += '\nClaude: ' + String(error); }
      this.threads = [...this.threads.filter(thread => !thread.id.startsWith('shared:') && !thread.id.startsWith('claude:') && !linked.has('codex:' + thread.id)), ...nativeClaude.filter(thread => !linked.has(thread.id)), ...shared.filter(chat => !chat.archived).map(chat => ({ id: chat.id, name: chat.name, cwd: chat.cwd, updatedAt: chat.updatedAt, sectionId: chat.sectionId || null, provider: chat.provider, shared: true }))].sort((a, b) => b.updatedAt - a.updatedAt);
      const pairs = await new NativeContext(contextRoot()).pairs();
      for (const thread of this.threads) {
        const bindings = shared.find(chat => chat.id === thread.id)?.bindings;
        thread.contextLinked = pairs.some(pair => thread.id === pair.bindings.codex || thread.id === 'claude:' + pair.bindings.claude || (bindings?.codex?.id === pair.bindings.codex) || (bindings?.claude?.id === pair.bindings.claude));
      }
      const visibleCodex = new Set(this.threads.map(thread => thread.id));
      this.threads = this.threads.filter(thread => !pairs.some(pair => thread.id === 'claude:' + pair.bindings.claude && visibleCodex.has(pair.bindings.codex)));
    } finally { this.loading = false; this.postState(); }
  }

  private thread(id: unknown): Json | undefined { return this.threads.find(item => item.id === id); }
  private async folderName(prompt: string, value = ''): Promise<string | undefined> {
    const entered = await vscode.window.showInputBox({ prompt, value, validateInput: text => text.trim() ? undefined : t("ui.enter_a_folder_name") });
    return entered?.trim() || undefined;
  }
  private async exportThread(thread: Json): Promise<void> {
    const safeName = String(thread.name || thread.preview || 'conversation').replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 60) || 'conversation';
    const destination = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(process.env.HOME || workspaceCwd(), safeName + '.codex-chat.json')), filters: { 'Codex chat': ['json'] }, saveLabel: t("ui.export_chat") });
    if (!destination) return;
    const read = await this.server!.request('thread/read', { threadId: thread.id });
    const rolloutPath = read.thread?.path;
    if (typeof rolloutPath !== 'string') throw new Error(t("ui.this_chat_s_history_file_is_unavailable_for_export"));
    const rollout = await readFile(rolloutPath);
    if (rollout.length > 100 * 1024 * 1024) throw new Error(t("ui.history_exceeds_the_100_mb_export_limit"));
    const imagePaths = new Set<string>();
    let cursor: string | null = null;
    do {
      const page = await this.server!.request('thread/turns/list', { threadId: thread.id, cursor, limit: 100, itemsView: 'full', sortDirection: 'desc' });
      for (const turn of page.data || []) for (const item of turn.items || []) if (item.type === 'userMessage') for (const content of item.content || []) if (content.type === 'localImage' && typeof content.path === 'string') imagePaths.add(content.path);
      cursor = page.nextCursor || null;
    } while (cursor);
    const assets: Json[] = [];
    const missingAssets: string[] = [];
    let assetBytes = 0;
    for (const imagePath of imagePaths) {
      try {
        const bytes = await readFile(imagePath);
        assetBytes += bytes.length;
        if (assetBytes > 100 * 1024 * 1024) throw new Error(t("ui.attachments_exceed_the_100_mb_export_limit"));
        assets.push({ path: imagePath, name: path.basename(imagePath), data: bytes.toString('base64') });
      } catch (error) {
        if (error instanceof Error && error.message.includes(t("ui.export_limit"))) throw error;
        missingAssets.push(imagePath);
      }
    }
    const bundle = { format: 'codex-conversation-export', version: 1, title: thread.name || thread.preview || t("ui.conversation"), sourceThreadId: thread.id, rollout: rollout.toString('base64'), assets, missingAssets };
    await vscode.workspace.fs.writeFile(destination, Buffer.from(JSON.stringify(bundle), 'utf8'));
    void vscode.window.showInformationMessage(missingAssets.length ? t('chat.export_missing', { count: missingAssets.length }) : t("ui.chat_exported"));
  }

  private async importThread(): Promise<void> {
    const picked = await vscode.window.showOpenDialog({ canSelectMany: false, canSelectFiles: true, canSelectFolders: false, filters: { 'Codex chat': ['json'] }, openLabel: t("ui.import_chat") });
    if (!picked?.length) return;
    const info = await vscode.workspace.fs.stat(picked[0]);
    if (info.size > 320 * 1024 * 1024) throw new Error(t("ui.import_file_exceeds_320_mb"));
    const bundle = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(picked[0])).toString('utf8'));
    if (bundle?.format === 'shared-agent-chat' && bundle.version === 1) {
      const chat = await importConversation(bundle, workspaceCwd(), path.join(this.context.globalStorageUri.fsPath, 'imported-chats'));
      await this.store.save(chat); await this.refresh(); this.openThread(chat.id, chat.name); return;
    }
    await this.connect();
    if (bundle?.format !== 'codex-conversation-export' || bundle.version !== 1 || typeof bundle.rollout !== 'string' || typeof bundle.sourceThreadId !== 'string' || !/^[0-9a-f-]{36}$/i.test(bundle.sourceThreadId) || !Array.isArray(bundle.assets)) throw new Error(t("ui.invalid_chat_export_format"));
    const folder = path.join(this.context.globalStorageUri.fsPath, 'imported-chats', crypto.randomUUID());
    await mkdir(folder, { recursive: true });
    const stagedId = crypto.randomUUID();
    const replacements = new Map<string, string>([[bundle.sourceThreadId, stagedId]]);
    for (const asset of bundle.assets) {
      if (typeof asset.path !== 'string' || typeof asset.data !== 'string') continue;
      const bytes = Buffer.from(asset.data, 'base64');
      if (bytes.length > 50 * 1024 * 1024) throw new Error(t("ui.an_exported_image_exceeds_50_mb"));
      const extension = path.extname(String(asset.name || '')).toLowerCase();
      const saved = path.join(folder, crypto.randomUUID() + (imageTypes[extension] ? extension : '.png'));
      await writeFile(saved, bytes);
      replacements.set(asset.path, saved);
    }
    const raw = Buffer.from(bundle.rollout, 'base64');
    if (raw.length > 100 * 1024 * 1024) throw new Error(t("ui.exported_history_exceeds_100_mb"));
    const replacePaths = (value: any): any => typeof value === 'string' ? replacements.get(value) || value : Array.isArray(value) ? value.map(replacePaths) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replacePaths(item)])) : value;
    const lines = raw.toString('utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.stringify(replacePaths(JSON.parse(line))));
    const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
    const [year, month, day] = stamp.split('T')[0].split('-');
    const sessionsDir = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions', year, month, day);
    await mkdir(sessionsDir, { recursive: true });
    const rolloutPath = path.join(sessionsDir, `rollout-${stamp}-${stagedId}.jsonl`);
    await writeFile(rolloutPath, lines.join('\n') + '\n', { mode: 0o600 });
    let importedId: string;
    try {
      await this.server!.request('thread/read', { threadId: stagedId });
      const fork = await this.server!.request('thread/fork', { threadId: stagedId, cwd: workspaceCwd(), excludeTurns: true });
      importedId = fork.thread?.id;
      if (typeof importedId !== 'string') throw new Error(t("ui.codex_did_not_create_the_imported_chat"));
    } finally {
      await this.server!.request('thread/delete', { threadId: stagedId }).catch(() => undefined);
      await rm(rolloutPath, { force: true });
    }
    const title = String(bundle.title || t("ui.imported_chat")).trim().slice(0, 80);
    await this.server!.request('thread/name/set', { threadId: importedId, name: title });
    await this.refresh();
    this.openThread(importedId, title);
  }

  private async fromView(message: Json): Promise<void> {
    try {
      if (typeof message.threadId === 'string' && message.threadId.startsWith('shared:') && ['renameThread', 'duplicateThread', 'deleteThread', 'exportThread', 'moveThread'].includes(message.type)) {
        await this.sharedAction(message); return;
      }
      if (typeof message.threadId === 'string' && message.threadId.startsWith('claude:') && !['openThread', 'nativeHandoff', 'openLinkedNative', 'unlinkNative'].includes(message.type)) {
        this.openThread(message.threadId, this.thread(message.threadId)?.name); return;
      }
      if (['createFolder', 'renameFolder', 'deleteFolder', 'moveThread', 'renameThread', 'duplicateThread', 'deleteThread', 'exportThread'].includes(message.type)) await this.connect();
      if (message.type === 'setLanguage' && ['auto', 'en', 'ru'].includes(message.value)) {
        try {
          await vscode.workspace.getConfiguration('codexConversation').update('language', message.value, vscode.ConfigurationTarget.Global);
          this.error = '';
          this.postState();
        } catch { this.report(new Error(t('ui.could_not_save_the_language_try_again'))); }
      }
      if (message.type === 'ready') this.postState();
      if (['addAgent', 'removeAgent', 'agentDetail', 'configureAgent', 'setDisplayLanguage', 'toggleAgent', 'toggleModel', 'removeModel'].includes(message.type)) {
        this.error = '';
        await vscode.commands.executeCommand('codexConversation.manageAgent', message.type, message.agentId, message.enabled, message.modelId);
        this.postState(); return;
      }
      if (message.type === 'setReasoningMode' && (message.value === 'detailed' || message.value === 'compact')) {
        await this.context.globalState.update(reasoningModeKey, message.value);
        this.onReasoningModeChange(message.value);
      }
      if (message.type === 'setShowAnswerDots' && typeof message.value === 'boolean') {
        await this.context.globalState.update(showAnswerDotsKey, message.value);
        this.onShowAnswerDotsChange(message.value);
      }
      if (message.type === 'openLinkedNative' && selectableAgents().some(agent => agent.id === message.provider) && this.thread(message.threadId)) {
        await vscode.commands.executeCommand('codexConversation.openLinkedNative', message.threadId, message.provider, this.thread(message.threadId)?.name || this.thread(message.threadId)?.preview, message.model);
        await this.refresh(); return;
      }
      if (message.type === 'unlinkNative' && this.thread(message.threadId)) {
        await vscode.commands.executeCommand('codexConversation.unlinkNative', message.threadId);
        await this.refresh(); return;
      }
      if (message.type === 'nativeHandoff' && nativeProvider(message.provider) && this.thread(message.threadId)) {
        await vscode.commands.executeCommand('codexConversation.nativeHandoff', message.threadId, message.provider, this.thread(message.threadId)?.name || this.thread(message.threadId)?.preview); return;
      }
      if (message.type === 'new') this.newChat();
      if (message.type === 'openThread') {
        const thread = this.threads.find(item => item.id === message.threadId);
        if (thread) this.openThread(thread.id, thread.name || thread.preview);
      }
      if (message.type === 'refresh') { this.usageUpdated = 0; await this.refresh(); }
      if (message.type === 'loadMore' && this.nextCursor) await this.refresh(true);
      if (message.type === 'createFolder') {
        const name = await this.folderName(t("ui.new_folder_name"));
        if (name) { await this.server!.request('threadSection/create', { name }); await this.refresh(); }
      }
      if (message.type === 'renameFolder') {
        const section = this.sections.find(item => item.id === message.sectionId);
        if (section) { const name = await this.folderName(t("ui.rename_folder"), section.name); if (name && name !== section.name) { await this.server!.request('threadSection/update', { sectionId: section.id, name }); await this.refresh(); } }
      }
      if (message.type === 'deleteFolder') {
        const section = this.sections.find(item => item.id === message.sectionId);
        if (section && await vscode.window.showWarningMessage(t('chat.delete_folder_confirm', { name: section.name }), { modal: true }, t("ui.delete_folder")) === t("ui.delete_folder")) { await this.server!.request('threadSection/delete', { sectionId: section.id }); await this.refresh(); }
      }
      if (message.type === 'moveThread') {
        const thread = this.thread(message.threadId);
        const sectionId = message.sectionId === null ? null : this.sections.find(item => item.id === message.sectionId)?.id;
        if (thread && sectionId !== undefined) { await this.server!.request('thread/section/move', { threadId: thread.id, sectionId }); await this.refresh(); }
      }
      if (message.type === 'renameThread') {
        const thread = this.thread(message.threadId);
        if (thread) { const name = await this.folderName(t("ui.chat_name"), thread.name || thread.preview || ''); if (name) { await this.server!.request('thread/name/set', { threadId: thread.id, name }); this.renameOpenThread(thread.id, name); await this.refresh(); } }
      }
      if (message.type === 'duplicateThread') {
        const thread = this.thread(message.threadId);
        if (thread) { const fork = await this.server!.request('thread/fork', { threadId: thread.id, cwd: thread.cwd || workspaceCwd(), excludeTurns: true }); const id = fork.thread?.id; if (typeof id !== 'string') throw new Error(t("ui.codex_did_not_create_a_chat_copy")); const name = t('chat.copy_name', { name: thread.name || thread.preview || t('ui.chat') }).slice(0, 80); await this.server!.request('thread/name/set', { threadId: id, name }); await this.refresh(); this.openThread(id, name); }
      }
      if (message.type === 'deleteThread') {
        const thread = this.thread(message.threadId);
        if (thread && await vscode.window.showWarningMessage(t('chat.delete_confirm', { name: thread.name || thread.preview || t('ui.chat') }), { modal: true }, t("ui.delete_chat")) === t("ui.delete_chat")) { await this.server!.request('thread/delete', { threadId: thread.id }); this.closeOpenThread(thread.id); await this.refresh(); }
      }
      if (message.type === 'exportThread') { const thread = this.thread(message.threadId); if (thread) await this.exportThread(thread); }
      if (message.type === 'importThread') await this.importThread();
    } catch (error) { this.report(error); }
  }
  private async sharedAction(message: Json): Promise<void> {
    const release = await this.store.lock(message.threadId);
    try {
      const chat = await this.store.load(message.threadId); if (!chat) return;
      if (message.type === 'renameThread') {
        const name = await this.folderName(t('ui.chat_name'), chat.name);
        if (name) { chat.name = name; await this.store.save(chat); this.renameOpenThread(chat.id, name); }
      }
      if (message.type === 'moveThread') { chat.sectionId = message.sectionId; await this.store.save(chat); }
      if (message.type === 'deleteThread' && await vscode.window.showWarningMessage(t('chat.delete_confirm', { name: chat.name }), { modal: true }, t('ui.delete_chat')) === t('ui.delete_chat')) {
        chat.archived = true; await this.store.save(chat); this.closeOpenThread(chat.id);
      }
      if (message.type === 'duplicateThread') {
        const copy = { ...chat, id: newConversation(chat.cwd).id, bindings: {}, name: t('chat.copy_name', { name: chat.name }), updatedAt: Date.now() / 1000 };
        await this.store.save(copy); this.openThread(copy.id, copy.name);
      }
      if (message.type === 'exportThread') {
        const destination = await vscode.window.showSaveDialog({ filters: { 'Chat': ['json'] }, saveLabel: t('ui.export_chat') });
        if (destination) {
          const bundle = await exportConversation(chat);
          await vscode.workspace.fs.writeFile(destination, Buffer.from(JSON.stringify(bundle)));
          const missing = bundle.missingAssets as string[];
          void vscode.window.showInformationMessage(missing.length ? t('chat.export_missing', { count: missing.length }) : t('ui.chat_exported'));
        }
      }
    } finally { await release(); }
    await this.refresh();
  }
  dispose(): void { this.server?.dispose(); }
}

class ChatPanel {
  private store: ConversationStore;
  private conversation?: Conversation;
  private provider: Provider = 'codex';
  private initializing = true;
  private finishing = false;
  private releaseLock?: () => Promise<void>;
  private claudeRun?: any;
  private claudeAbort?: AbortController;
  private actionAbort?: AbortController;
  private actionQuery?: any;
  private actions: NativeAction[] = [];
  private actionsLoading = false;
  private actionErrors: string[] = [];
  private selectedActions: NativeAction[] = [];
  private composerStates = new Map<string, { model?: string; effort?: string; permissionMode: PermissionMode; claudeMode: string; planning: boolean; pendingGoal?: string; activeGoal?: string; selectedActions: NativeAction[]; models: Json[]; actions: NativeAction[] }>();
  private claudeMode = 'default';
  private planning = false;
  private pendingGoal?: string;
  private activeGoal?: string;
  private turnSynchronizes = true;

  private claudePending = new Map<string, (answer: Json) => void>();
  private disposed = false;
  private server?: AppServer;
  private messages: Message[] = [];
  private turnId?: string;
  private busy = false;
  private questions = new Map<string, { id: number | string; questions: Json[]; availableDecisions?: string[] }>();
  private markdown = new MarkdownIt({ html: false, linkify: true, breaks: false });
  private cwd = workspaceCwd();
  private activeCwd = this.cwd;
  private models: Json[] = [];
  private model?: string;
  private effort?: string;
  private tokenUsage: Json | null = null;
  private limits: Json | null = null;
  private turnStartedAt?: number;
  private turnStartIndex?: number;
  private selectedFiles = new Map<string, { name: string; image: boolean }>();
  private imagePreviews = new Map<string, string>();
  private permissionMode: PermissionMode;
  private stateTimer?: NodeJS.Timeout;
  private reconciliationTimer?: NodeJS.Timeout;
  private reconciling = false;
  private renderedMarkdown = new Map<string, { text: string; html: string }>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    readonly panel: vscode.WebviewPanel,
    private threadId: string | undefined,
    private readonly onThreadStarted: (id: string, chat: ChatPanel) => void,
    private readonly onChanged: () => void,
    private readonly onDisposed: (chat: ChatPanel) => void,
    title?: string,
    permissionMode: PermissionMode = 'ask'
  ) {
    this.store = new ConversationStore(path.join(context.globalStorageUri.fsPath, "conversations"));
    this.permissionMode = permissionMode;
    if (title) panel.title = this.title(title);
    else if (!threadId) this.defaultPanelTitle = panel.title;
    this.markdown.validateLink = url => /^https?:\/\//i.test(url) || /^mailto:/i.test(url) || url.startsWith('#');
    this.markdown.renderer.rules.image = () => '';
    panel.webview.html = webviewHtml(panel.webview, context, 'view.js');
    panel.webview.onDidReceiveMessage(message => void this.fromView(message));
    panel.onDidDispose(() => { this.dispose(); this.onDisposed(this); });
    panel.onDidChangeViewState(() => { if (panel.visible && this.busy) void this.reconcileTurn(); });
    void this.initialize();
  }

  get isBusy(): boolean { return this.busy || this.initializing; }
  private defaultPanelTitle?: string;
  get id(): string | undefined { return this.conversation?.id || this.threadId; }
  reveal(): void { this.panel.reveal(); }
  addFiles(): Promise<void> { return this.openFilePicker(); }
  renameTitle(value: string): void { this.panel.title = this.title(value); }
  updateLanguage(): void {
    if (this.defaultPanelTitle && this.panel.title === this.defaultPanelTitle) {
      this.defaultPanelTitle = t('ui.new_chat');
      this.panel.title = this.defaultPanelTitle;
    }
    this.post({ type: 'localization', localization: localization() });
  }
  setReasoningMode(value: ReasoningMode): void { this.post({ type: 'reasoningMode', value }); }
  setShowAnswerDots(value: boolean): void { this.post({ type: 'showAnswerDots', value }); }
  private title(value: string): string { return value.trim().replace(/\s+/g, ' ').slice(0, 60) || t('ui.new_chat'); }
  private post(data: Json): void { void this.panel.webview.postMessage(data); }
  private serializeMessages(): Json[] {
    return this.messages.map(message => {
      if (message.kind !== 'assistant') return message;
      message = { ...message };
      delete message.reasoningContent;
      let rendered = this.renderedMarkdown.get(message.id);
      if (!rendered || rendered.text !== message.text) {
        rendered = { text: message.text, html: this.markdown.render(message.text) };
        this.renderedMarkdown.set(message.id, rendered);
      }
      return { ...message, provider: message.provider || 'codex', html: rendered.html };
    });
  }
  private postState(): void {
    if (!this.initializing) this.rememberComposer();
    if (this.stateTimer) { clearTimeout(this.stateTimer); this.stateTimer = undefined; }
    this.post({ type: 'state', nativeWindows: nativeProvider(this.provider), localization: localization(), messages: this.serializeMessages(), provider: this.provider, providers: agentDescriptors(), actions: this.actions, actionsLoading: this.actionsLoading, actionErrors: this.actionErrors, selectedActions: this.selectedActions.map(({id,label}) => ({id,label})), planning: this.planning, goal: this.pendingGoal || this.activeGoal, busy: this.busy || this.initializing, turnStartedAt: this.turnStartedAt, cwd: path.basename(this.activeCwd), connected: this.provider !== 'codex' ? (this.provider === 'claude' || adapters.has(this.provider)) : !!this.server, threadId: this.id, models: this.models, model: this.model, effort: this.effort, tokenUsage: this.tokenUsage, limits: this.limits, permissionMode: this.provider === 'claude' ? this.claudeMode : this.permissionMode, reasoningMode: reasoningMode(this.context), showAnswerDots: this.context.globalState.get<boolean>(showAnswerDotsKey, false) });
  }
  private scheduleState(): void {
    if (!this.stateTimer) this.stateTimer = setTimeout(() => { this.stateTimer = undefined; this.post({ type: 'messages', messages: this.serializeMessages() }); }, 32);
  }
  private startReconciliation(): void {
    if (!this.reconciliationTimer) this.reconciliationTimer = setInterval(() => void this.reconcileTurn(), 1500);
  }
  private stopReconciliation(): void {
    if (this.reconciliationTimer) clearInterval(this.reconciliationTimer);
    this.reconciliationTimer = undefined;
  }
  private async reconcileTurn(): Promise<void> {
    if (this.provider !== 'codex' || !this.busy || !this.threadId || !this.turnId || !this.server || this.reconciling) return;
    const threadId = this.threadId;
    const turnId = this.turnId;
    this.reconciling = true;
    try {
      const history = await this.server.request('thread/turns/list', { threadId, sortDirection: 'desc', limit: 3, itemsView: 'full' });
      if (!this.busy || this.threadId !== threadId || this.turnId !== turnId) return;
      const turn = (history.data || []).find((entry: Json) => entry.id === turnId);
      if (!turn) return;
      const items: Message[] = (turn.items || []).map((item: Json) => ChatPanel.nativeMessage(item)).filter(Boolean);
      const final = items.find(item => item.kind === 'assistant' && item.phase === 'final_answer');
      if (final) {
        const index = this.messages.findIndex(item => item.id === final.id);
        if (index >= 0) this.messages[index] = final;
        else this.messages.push(final);
        this.postState();
      }
      if (!['completed', 'failed', 'interrupted'].includes(turn.status) && turn.durationMs == null) return;
      if (items.length && this.turnStartIndex !== undefined) { const user = this.messages[this.turnStartIndex]; this.messages.splice(this.turnStartIndex, this.messages.length - this.turnStartIndex, ...[user, ...items.filter(m => m.kind !== 'user')].filter(Boolean)); }
      this.completeTurn(turn);
    } catch { /* Live notifications continue; retry the saved turn on the next tick. */ }
    finally { this.reconciling = false; }
  }
  private async completeTurn(turn: Json): Promise<void> {
    if (!this.busy || this.finishing) return;
    this.finishing = true;
    const durationMs = turn.durationMs ?? (this.turnStartedAt ? Date.now() - this.turnStartedAt * 1000 : null);
    if (durationMs != null && !this.messages.some(message => message.id === turn.id + ':duration')) {
      const divider: Message = { id: turn.id + ':duration', kind: 'divider', text: '', durationMs };
      let index = -1;
      for (let i = this.messages.length - 1; i >= (this.turnStartIndex ?? this.messages.length); i--) {
        if (this.messages[i].kind === 'assistant' && this.messages[i].phase === 'final_answer') { index = i; break; }
      }
      this.messages.splice(index < 0 ? this.messages.length : index + 1, 0, divider);
    }
    this.turnId = undefined;
    this.turnStartedAt = undefined;
    this.turnStartIndex = undefined;
    this.stopReconciliation();
    if (turn.status === 'failed') this.report(new Error(turn.error?.message || t("ui.codex_turn_failed")));
    await this.finishPersistence(turn.status === 'completed' && this.turnSynchronizes);
    this.busy = false; this.finishing = false;
    this.postState();
    this.onChanged();
  }
  private report(error: unknown): void { this.post({ type: 'error', text: error instanceof Error ? error.message : String(error) }); }

  private async initialize(): Promise<void> {
    this.initializing = true;
    try {
      if (this.threadId?.startsWith('shared:')) {
        this.conversation = await this.store.load(this.threadId);
        if (!this.conversation || this.conversation.archived) throw new Error(t('ui.chat_unavailable'));
        this.provider = this.conversation.provider; this.messages = this.conversation.messages;
        this.cwd = this.activeCwd = this.conversation.cwd;
        this.threadId = this.conversation.bindings.codex?.id;
        this.panel.title = this.title(this.conversation.name);
      } else if (this.threadId?.startsWith('claude:')) {
        const nativeId = this.threadId.slice(7);
        const rows = await claudeSessions(); const row = rows.find(row => row.id === this.threadId);
        this.cwd = this.activeCwd = row?.cwd || this.cwd;
        this.provider = 'claude'; this.messages = await readClaudeSession(nativeId, path.join(this.context.globalStorageUri.fsPath, 'claude-images'));
        this.conversation = newConversation(this.cwd, 'claude', importedId('claude', nativeId));
        this.conversation.messages = this.messages; this.conversation.name = row?.name || this.panel.title;
        this.conversation.bindings.claude = { id: nativeId, synced: this.messages.length };
        this.threadId = undefined;
        const release = await this.store.lock(this.conversation.id);
        try {
          const existing = await this.store.load(this.conversation.id);
          if (existing) { this.conversation = existing; this.messages = existing.messages; this.provider = existing.provider; }
          else await this.persistConversation();
        } finally { await release(); }
        this.onThreadStarted(this.conversation.id, this); this.onChanged();
      }
      this.restoreComposers();
      for (const message of this.messages) for (const image of message.images || []) void this.loadImagePreview(image.path);
      if (this.provider.startsWith('api-')) {
        this.models = this.providerModels();
        if (!this.models.some(item => item.model === this.model)) this.model = this.models[0]?.model;
        const selected = this.models.find(item => item.model === this.model);
        if (!selected?.efforts?.includes(this.effort)) this.effort = selected?.defaultEffort;
      }
      if (this.provider !== 'codex') { if (!this.models.length || this.provider.startsWith('api-')) this.models = this.providerModels(); return; }
      await this.connect();
      const [models, limits] = await Promise.allSettled([this.server!.request('model/list', {}), this.server!.request('account/rateLimits/read', {})]);
      if (models.status === 'fulfilled') {
        this.models = (models.value.data || []).map((item: Json) => ({ model: item.model, displayName: item.displayName, isDefault: item.isDefault, efforts: (item.supportedReasoningEfforts || []).map((effort: Json) => effort.reasoningEffort), defaultEffort: item.defaultReasoningEffort }));
        if (!this.model) this.model = this.models.find(item => item.isDefault)?.model || this.models[0]?.model;
        if (!this.effort) this.effort = this.models.find(item => item.model === this.model)?.defaultEffort;
      }
      if (limits.status === 'fulfilled') this.limits = { rateLimits: { primary: limits.value.rateLimits?.primary, secondary: limits.value.rateLimits?.secondary } };
      if (this.threadId && !this.conversation) { await this.resume(); await this.adoptCodex(); }
      this.postState();
    } catch (error) { this.report(error); } finally { this.initializing = false; this.postState(); }
  }

  private async connect(): Promise<void> {
    if (this.server) return;
    const executable = vscode.workspace.getConfiguration('codexConversation').get<string>('executable', 'codex');
    this.server = new AppServer(this.cwd, executable);
    this.server.onEvent = event => this.onServerEvent(event);
    try { await this.server.start(); } catch (error) { this.server.dispose(); this.server = undefined; throw error; }
  }

  static nativeMessage(item: Json, full = false): Message | undefined {
    const timestamp = item.startedAtMs ? item.startedAtMs / 1000 : undefined;
    const durationMs = item.durationMs ?? (item.startedAtMs && item.completedAtMs ? Math.max(0, item.completedAtMs - item.startedAtMs) : undefined);
    if (item.type === 'userMessage') return { id: item.id, kind: 'user', text: (item.content || []).map((c: Json) => c.type === 'text' ? c.text : c.type === 'mention' ? (c.name + (c.path ? ' (' + c.path + ')' : '')) : '').filter(Boolean).join('\n'), images: (item.content || []).filter((c: Json) => c.type === 'localImage' && c.path).map((c: Json) => ({ path: c.path, name: path.basename(c.path) })), timestamp };
    if (item.type === 'agentMessage') return { id: item.id, kind: 'assistant', text: item.text || '', phase: item.phase || 'final_answer', timestamp };
    if (item.type === 'commandExecution') return { id: item.id, kind: 'tool', title: item.command || 'Command', text: item.aggregatedOutput || '', status: item.status, timestamp, durationMs };
    if (item.type === 'fileChange') return { id: item.id, kind: 'tool', title: 'Files changed', text: (item.changes || []).map((c: Json) => c.path || c.filePath || '').join('\n'), status: item.status, timestamp, durationMs };
    if (item.type === 'mcpToolCall') return { id: item.id, kind: 'tool', title: `MCP · ${item.server}: ${item.tool}`, text: item.result ? JSON.stringify(item.result).slice(0, full ? undefined : 12000) : item.error?.message || '', status: item.status, timestamp, durationMs };
    if (item.type === 'dynamicToolCall') return { id: item.id, kind: 'tool', title: `Tool · ${item.tool}`, text: item.contentItems ? JSON.stringify(item.contentItems).slice(0, full ? undefined : 12000) : '', status: item.status, timestamp, durationMs };
    return undefined;
  }

  private async resume(): Promise<void> {
    const threadId = this.threadId!;
    const resumed = await this.server!.request('thread/read', { threadId });
    this.activeCwd = resumed.thread?.cwd || this.cwd;
    this.model = resumed.thread?.model || this.model;
    this.effort = resumed.thread?.reasoningEffort || this.effort;
    const turns: Json[] = []; let cursor: string | null = null;
    do { const history = await this.server!.request('thread/turns/list', { threadId, cursor, sortDirection: 'asc', limit: 100, itemsView: 'full' }); turns.push(...(history.data || [])); cursor = history.nextCursor || null; } while (cursor);
    this.messages = turns.flatMap((turn: Json) => {
      const messages: Message[] = (turn.items || []).map((item: Json) => ChatPanel.nativeMessage(item)).filter(Boolean);
      if (turn.durationMs != null) {
        const index = messages.findIndex(message => message.kind === 'assistant' && message.phase === 'final_answer');
        messages.splice(index < 0 ? messages.length : index + 1, 0, { id: turn.id + ':duration', kind: 'divider', text: '', durationMs: turn.durationMs });
      }
      return messages;
    });
    for (const message of this.messages) for (const image of message.images || []) void this.loadImagePreview(image.path);
    // Reading a native history must not acquire its writer or control a turn
    // running in another client. Resume only after the user sends a message.

  }

  private async fromView(message: Json): Promise<void> {
    try {
      if (message.type === 'nativeHandoff' && nativeProvider(message.provider)) {
        if (this.busy || this.initializing) return;
        await this.ensureConversation();
        await vscode.commands.executeCommand('codexConversation.nativeHandoff', this.id, message.provider); return;
      }
      if (message.type === 'ready') {
        if (!this.initializing) this.postState();
        for (const [file, preview] of this.imagePreviews) this.post({ type: 'imagePreview', path: file, preview });
      }
      if (message.type === 'send') {
        const files = (Array.isArray(message.files) ? message.files : []).flatMap((file: Json) => {
          const selected = this.selectedFiles.get(String(file.path || ''));
          return selected ? [{ path: file.path, ...selected }] : [];
        });
        await this.send(String(message.text || '').trim(), files);
      }
      if (message.type === 'copyMessage' && typeof message.messageId === 'string') {
        const source = this.messages.find(item => item.id === message.messageId && item.kind === 'user');
        if (!source) throw new Error(t('ui.message_unavailable'));
        await vscode.env.clipboard.writeText(source.text);
        this.post({ type: 'messageCopied', messageId: source.id });
      }
      if (message.type === 'new') await vscode.commands.executeCommand('codexConversation.newChat');
      if (message.type === 'loadAgentActions') await this.loadAgentActions(message.refresh === true);
      if (message.type === 'chooseAgentAction') await this.chooseAgentAction(message.id);
      if (message.type === 'removeAgentAction' && !this.busy) { this.selectedActions = this.selectedActions.filter(action => action.id !== message.id); this.postState(); }
      if (message.type === 'clearGoal') await this.clearAgentGoal();
      if (message.type === 'selectProvider') {
        if (this.provider.startsWith('api-') && nativeProvider(message.provider)) await vscode.commands.executeCommand('codexConversation.openLinkedNative', this.id, message.provider, this.panel.title);
        else await this.selectProvider(message.provider);
      }
      if (message.type === 'selectModel' && !this.busy && !this.initializing) {
        const selected = this.models.find(item => item.model === message.model);
        if (selected) { this.model = selected.model; this.effort = selected.efforts.includes(message.effort) ? message.effort : selected.defaultEffort; this.postState(); }
      }
      if (message.type === 'filePickerOpen') await this.openFilePicker();
      if (message.type === 'pasteNativeClipboard') await this.pasteNativeClipboard(message.requestId, !!message.silent);
      if (message.type === 'pasteDataFiles') await this.pasteDataFiles(Array.isArray(message.files) ? message.files : [], agentDescriptors().some(agent => agent.id === message.provider) ? message.provider : this.provider);
      if (message.type === 'dropPaths' && Array.isArray(message.paths)) await this.attachFiles(message.paths);
      if (message.type === 'pasteUris') {
        const authority = vscode.workspace.workspaceFolders?.[0]?.uri.authority;
        const files = String(message.uris || '').split(/\r?\n/).filter(uri => /^(file|vscode-remote):/.test(uri)).map(value => vscode.Uri.parse(value)).filter(uri => uri.scheme === 'file' || (authority && uri.authority === authority)).map(uri => uri.fsPath);
        await this.attachFiles(files);
      }
      if (message.type === 'setPermissionMode' && !this.busy && !this.initializing) {
        if (this.provider === 'claude' && ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions'].includes(message.mode)) this.claudeMode = message.mode;
        else if (this.provider !== 'claude' && ['ask', 'approve', 'full'].includes(message.mode)) this.permissionMode = message.mode;
        this.postState();
      }
      if (message.type === 'stop' && this.provider !== 'codex') { this.claudeAbort?.abort(); }
      if (message.type === 'stop' && this.provider === 'codex' && this.threadId && this.turnId) await this.server?.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId });
      if (message.type === 'answer') this.answer(message);
      if (message.type === 'openLink') {
        const url = String(message.url || '');
        if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) await vscode.env.openExternal(vscode.Uri.parse(url));
      }
      if (message.type === 'openFile') {
        const file = String(message.path || '');
        const uri = vscode.Uri.file(path.isAbsolute(file) ? file : path.join(this.activeCwd, file));
        await vscode.window.showTextDocument(uri);
      }
    } catch (error) {
      this.report(error);
    }
  }

  private async openFilePicker(): Promise<void> {
    const provider = this.provider;
    const directory = this.context.workspaceState.get<string>('filePickerDirectory') || this.cwd;
    const picked = isWindowsDesktop()
      ? await pickWindowsFiles(directory)
      : (await vscode.window.showOpenDialog({ defaultUri: vscode.Uri.file(directory), canSelectMany: true, canSelectFiles: true, canSelectFolders: false, openLabel: t("ui.add_files") }))?.map(uri => uri.fsPath) || [];
    if (!picked.length) return;
    await this.attachFiles(picked, undefined, provider);
    await this.context.workspaceState.update('filePickerDirectory', path.dirname(picked[0]));
  }

  private async pasteNativeClipboard(requestId: unknown, silent: boolean): Promise<void> {
    const provider = this.provider;
    try {
      const files = isWindowsDesktop() ? await clipboardWindowsFiles() : [];
      if (files.length) await this.attachFiles(files, undefined, provider);
      this.post({ type: 'pasteNativeResult', requestId, count: files.length });
    } catch (error) {
      this.post({ type: 'pasteNativeResult', requestId, count: 0 });
      if (!silent) this.report(error);
    }
  }

  private async pasteDataFiles(files: Json[], provider = this.provider): Promise<void> {
    const directory = path.join(this.context.globalStorageUri.fsPath, 'pasted-files');
    await mkdir(directory, { recursive: true });
    const names = new Map<string, string>();
    const paths: string[] = [];
    for (const file of files) {
      if (typeof file.base64 !== 'string' || typeof file.name !== 'string') continue;
      const bytes = Buffer.from(file.base64, 'base64');
      if (bytes.length > 50 * 1024 * 1024) throw new Error(t("ui.pasted_file_is_too_large_50_mb_limit"));
      const name = path.win32.basename(file.name);
      const mimeExtensions: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
      const extension = path.extname(name).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 12) || mimeExtensions[file.mime] || '';
      const destination = path.join(directory, crypto.randomUUID() + extension);
      await writeFile(destination, bytes);
      names.set(destination, name);
      paths.push(destination);
    }
    await this.attachFiles(paths, names, provider);
  }

  async attachFiles(paths: unknown[], names = new Map<string, string>(), provider = this.provider): Promise<void> {
    const normalized = await attachmentPaths(paths.filter((file): file is string => typeof file === 'string'));
    const files = await Promise.all(normalized.map(async file => {
      const resolved = path.resolve(file);
      if (!(await stat(resolved)).isFile()) throw new Error(`Not a file: ${resolved}`);
      return { path: resolved, name: names.get(resolved) || path.basename(resolved), image: !!imageMime(resolved) };
    }));
    await this.ensureConversation();
    for (const file of files) this.selectedFiles.set(file.path, { name: file.name, image: file.image });
    await this.context.workspaceState.update?.('attachments:' + this.conversation!.id, Object.fromEntries(this.selectedFiles));
    this.post({ type: 'files', files, provider });
    for (const file of files) if (file.image) void this.loadImagePreview(file.path);
  }

  private async loadImagePreview(file: string): Promise<void> {
    try {
      if (this.imagePreviews.has(file)) return;
      const mime = imageMime(file);
      if (!mime) return;
      const preview = `data:${mime};base64,${(await readFile(file)).toString('base64')}`;
      this.imagePreviews.set(file, preview);
      this.post({ type: 'imagePreview', path: file, preview });
    } catch { /* Missing historical images remain as filenames. */ }
  }

  private async persistConversation(): Promise<void> {
    if (!this.conversation) return;
    this.conversation.messages = this.messages;
    this.conversation.provider = this.provider;
    this.conversation.cwd = this.activeCwd;
    this.conversation.name = this.panel.title;
    this.conversation.updatedAt = Date.now() / 1000;
    await this.store.save(this.conversation);
  }
  private async finishPersistence(synced = false): Promise<void> {
    const release = this.releaseLock;
    if (!release) return;
    this.releaseLock = undefined;
    try {
      if (synced && this.conversation?.bindings[this.provider]) this.conversation.bindings[this.provider]!.synced = this.messages.length;
      await this.persistConversation();
    } catch (error) { this.report(error); }
    finally { await release(); }
    this.onChanged();
  }
  private async adoptCodex(): Promise<void> {
    if (this.conversation || !this.threadId) return;
    this.conversation = newConversation(this.activeCwd, 'codex', importedId('codex', this.threadId));
    this.messages = this.messages.map(message => ({ ...message, provider: 'codex' }));
    this.conversation.bindings.codex = { id: this.threadId, synced: this.messages.length };
    const release = await this.store.lock(this.conversation.id);
    try {
      const existing = await this.store.load(this.conversation.id);
      if (existing) { this.conversation = existing; this.messages = existing.messages; this.provider = existing.provider; }
      else await this.persistConversation();
    } finally { await release(); }
    this.onThreadStarted(this.conversation.id, this); this.onChanged();
  }
  private async ensureConversation(): Promise<void> {
    if (this.conversation) return;
    this.conversation = newConversation(this.activeCwd, this.provider);
    this.composersRestored = true;
    await this.persistConversation(); this.onThreadStarted(this.conversation.id, this);
  }
  private composerSnapshot = '';
  private composersRestored = false;
  private rememberComposer(): void {
    this.composerStates.set(this.provider, { model: this.model, effort: this.effort, permissionMode: this.permissionMode, claudeMode: this.claudeMode, planning: this.planning, pendingGoal: this.pendingGoal, activeGoal: this.activeGoal, selectedActions: this.selectedActions, models: this.models, actions: this.actions });
    if (!this.conversation) return;
    const value = Object.fromEntries(this.composerStates);
    const snapshot = JSON.stringify(value);
    if (snapshot === this.composerSnapshot) return;
    this.composerSnapshot = snapshot;
    void this.context.workspaceState.update?.('composers:' + this.conversation.id, value);
  }
  private restoreComposers(): void {
    if (this.composersRestored || !this.conversation) return;
    this.composersRestored = true;
    this.selectedFiles = new Map(Object.entries(this.context.workspaceState.get<Record<string, { name: string; image: boolean }>>('attachments:' + this.conversation.id, {})));
    for (const [file, metadata] of this.selectedFiles) if (metadata.image) void this.loadImagePreview(file);
    const value = this.context.workspaceState.get<Record<string, any>>('composers:' + this.conversation.id, {});
    this.composerStates = new Map(Object.entries(value));
    const composer = this.composerStates.get(this.provider);
    if (composer) Object.assign(this, composer);
  }
  private async selectProvider(provider: unknown): Promise<void> {
    if (this.initializing || this.busy || !agentDescriptors().some(agent => agent.id === provider) || this.provider === provider) return;
    this.initializing = true; this.postState();
    try {
    await this.ensureConversation();
    const release = await this.store.lock(this.conversation!.id);
    try {
      const current = await this.store.load(this.conversation!.id);
      if (current) { this.conversation = current; this.messages = current.messages; }
      this.rememberComposer();
      this.actionAbort?.abort(); this.actionQuery?.close(); this.actionAbort = undefined; this.actionQuery = undefined;
      this.actionErrors = []; this.actionsLoading = false;
      this.provider = provider as Provider;
      const composer = this.composerStates.get(this.provider);
      this.model = composer?.model; this.effort = composer?.effort;
      this.permissionMode = composer?.permissionMode || 'ask'; this.claudeMode = composer?.claudeMode || 'default';
      this.planning = composer?.planning || false; this.pendingGoal = composer?.pendingGoal; this.activeGoal = composer?.activeGoal;
      this.selectedActions = composer?.selectedActions || []; this.actions = composer?.actions || [];
      this.tokenUsage = null; this.limits = null; this.models = composer?.models || this.providerModels();
      if (this.provider.startsWith('api-')) {
        this.models = this.providerModels();
        if (!this.models.some(item => item.model === this.model)) this.model = this.models[0]?.model;
        const selected = this.models.find(item => item.model === this.model);
        if (!selected?.efforts?.includes(this.effort)) this.effort = selected?.defaultEffort;
      }
      this.server?.dispose(); this.server = undefined;
      await this.persistConversation();
    } finally { await release(); }
    this.postState(); this.onChanged();
    if (provider === 'codex') await this.initialize();
    } finally { this.initializing = false; this.postState(); }
    if (this.provider === 'claude' && !this.actions.length) await this.loadAgentActions();
  }
  private async loadAgentActions(refresh = false): Promise<void> {
    if (this.actionsLoading || this.busy || this.initializing) return;
    const provider = this.provider;
    const abort = this.actionAbort = new AbortController();
    this.actions = []; this.actionErrors = []; this.actionsLoading = true; this.postState();
    const current = () => !abort.signal.aborted && !this.disposed && this.provider === provider;
    let timer: NodeJS.Timeout | undefined;
    const add = (actions: NativeAction[]) => {
      if (!current()) return;
      for (const action of actions) if (!this.actions.some(old => old.id === action.id)) this.actions.push(action);
      this.postState();
    };
    try {
      if (provider === 'codex') {
        await this.connect();
        const reads = [
          this.server!.request('skills/list', { cwds: [this.activeCwd] }, 15000).then(result => add(codexSkills(result))),
          installedPlugins(vscode.workspace.getConfiguration('codexConversation').get<string>('executable', 'codex') + ':' + this.activeCwd, () => this.server!.request('plugin/list', { cwds: [this.activeCwd] }, 45000), refresh).then(add),
          this.server!.request('collaborationMode/list', {}, 15000).then(result => {
            if (result.data?.some((mode: Json) => mode.mode === 'plan')) add([{ id: 'plan', label: t('ui.agent_plan'), group: 'controls', description: t('ui.agent_plan_hint') }]);
          })
        ];
        // Selecting a goal stages an explicit user request for the next turn.
        if (this.threadId) reads.push(this.server!.request('thread/goal/get', { threadId: this.threadId }, 15000).then(result => { if (current()) { this.activeGoal = result.goal?.objective; this.postState(); } }));
        add([{ id: 'goal', label: t('ui.agent_goal'), group: 'controls', description: t('ui.agent_goal_hint') }]);
        const results = await Promise.allSettled(reads);
        if (current()) this.actionErrors = results.flatMap(result => result.status === 'rejected' ? [String(result.reason.message || result.reason)] : []);
      } else if (provider === 'claude') {
        const sdk = await claudeSdk();
        if (!current()) return;
        let release!: () => void;
        const parked = new Promise<void>(resolve => { release = resolve; });
        const input = async function* () { await parked; };
        abort.signal.addEventListener('abort', release, { once: true });
        const query = sdk.query({ prompt: input(), options: { cwd: this.activeCwd, pathToClaudeCodeExecutable: this.claudeExecutable(), settingSources: ['user', 'project', 'local'], abortController: abort } });
        this.actionQuery = query;
        try {
          const commands = await Promise.race([query.supportedCommands(), new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new Error(t('ui.agent_actions_timeout'))); abort.abort(); }, 45000); })]);
          add(claudeCommands(commands));
          const models = await Promise.race([query.supportedModels(), new Promise<never>((_, reject) => { clearTimeout(timer); timer = setTimeout(() => { reject(new Error(t('ui.agent_actions_timeout'))); abort.abort(); }, 45000); })]);
          if (current()) { this.models = this.claudeModels(models); this.postState(); }
        } finally { clearTimeout(timer); release(); query.close(); abort.signal.removeEventListener('abort', release); if (this.actionQuery === query) this.actionQuery = undefined; }
      } else {
        const adapter = adapters.get(provider);
        if (adapter?.listActions) {
          const actions = await Promise.race([adapter.listActions({ cwd: this.activeCwd, signal: abort.signal }), new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new Error(t('ui.agent_actions_timeout'))); abort.abort(); }, 15000); })]);
          add(actions.filter(action => typeof action.id === 'string' && typeof action.label === 'string' && typeof action.prompt === 'string').map(action => ({ id: action.id, label: action.label, description: action.description, group: action.group, prompt: action.prompt })));
        }
      }
    } catch (error) { if (this.actionAbort === abort && this.provider === provider && !this.disposed) this.actionErrors = [error instanceof Error ? error.message : String(error)]; }
    finally { clearTimeout(timer); if (this.actionAbort === abort) { this.actionsLoading = false; this.postState(); } }
  }
  private async clearAgentGoal(): Promise<void> {
    if (this.busy || this.initializing || this.provider !== 'codex') return;
    if (this.pendingGoal) { this.pendingGoal = undefined; this.postState(); return; }
    if (!this.activeGoal || !this.conversation || !this.threadId) return;
    this.initializing = true; this.postState();
    let release: (() => Promise<void>) | undefined;
    try {
      release = await this.store.lock(this.conversation.id);
      await this.connect();
      await this.server!.request('thread/goal/clear', { threadId: this.threadId, origin: 'user' }, 15000);
      this.activeGoal = undefined;
    } finally { await release?.(); this.initializing = false; this.postState(); }
  }
  private async chooseAgentAction(id: unknown): Promise<void> {
    if (this.busy || this.initializing || typeof id !== 'string') return;
    const action = this.actions.find(action => action.id === id);
    if (!action) return;
    if (id === 'plan' && this.provider === 'codex') this.planning = !this.planning;
    else if (id === 'goal' && this.provider === 'codex') {
      const objective = await vscode.window.showInputBox({ prompt: t('ui.agent_goal_hint'), value: this.pendingGoal || this.activeGoal || '', ignoreFocusOut: true });
      if (this.provider === 'codex' && !this.busy && objective?.trim()) this.pendingGoal = objective.trim();
    } else if (action.prompt) this.post({ type: 'agentPrompt', provider: this.provider, text: action.prompt });
    else if (action.input) {
      if (this.selectedActions.some(selected => selected.id === id)) this.selectedActions = this.selectedActions.filter(selected => selected.id !== id);
      else this.selectedActions.push(action);
    }
    this.postState();
  }
  refreshAgents(): void { if (this.provider.startsWith('api-')) this.models = this.providerModels(); this.postState(); }
  async useApiModel(provider: string, model: string): Promise<void> {
    if (this.isBusy) throw new Error(t('ui.native_wait_turn'));
    if (this.conversation) { const latest = await this.store.load(this.conversation.id); if (latest) { this.conversation = latest; this.messages = latest.messages; } }
    if (this.provider !== provider) await this.selectProvider(provider);
    this.models = this.providerModels();
    if (!this.models.some(item => item.model === model)) throw new Error(t('ui.api_model_disabled'));
    this.model = model; this.rememberComposer(); this.postState();
  }
  private claudeModels(models: Json[]): Json[] {
    return models.map(m => ({ model: m.value, resolvedModel: m.resolvedModel, displayName: m.displayName, efforts: m.supportsEffort ? (m.supportedEffortLevels || []) : [] }));
  }
  private providerModels(): Json[] {
    if (this.provider.startsWith('api-') && !adapters.has(this.provider)) return [];
    return adapters.get(this.provider)?.models?.map(model => ({ model: model.id, displayName: model.label, efforts: model.efforts || [], defaultEffort: model.defaultEffort })) || [{ model: '', displayName: t('ui.agent_default'), efforts: [] }];
  }
  private async sendAdapter(prompt: string, files: Json[]): Promise<void> {
    const adapter = adapters.get(this.provider);
    if (!adapter) throw new Error('Agent adapter unavailable: ' + this.provider);
    const abort = this.claudeAbort = new AbortController();
    let completed = false;
    try {
      for await (const event of adapter.run({
        prompt, history: this.messages.slice(0, this.turnStartIndex), cwd: this.activeCwd, sessionId: this.conversation!.bindings[this.provider]?.id,
        model: this.model, effort: this.effort, files: files.map(file => ({ path: file.path, name: file.name, image: file.image })),
        signal: abort.signal, permissionMode: this.permissionMode,
        requestPermission: (tool, input) => this.claudePermission(tool, input, { signal: abort.signal }) as any
      })) {
        if (abort.signal.aborted || this.disposed) break;
        if (event.type === 'session') {
          if (typeof event.id !== 'string' || !event.id) throw new Error('Adapter returned an invalid session ID');
          const old = this.conversation!.bindings[this.provider];
          this.conversation!.bindings[this.provider] = { id: event.id, synced: old?.id === event.id ? old.synced : 0 };
        } else if (event.type === 'message') {
          const message = event.message;
          if (!['assistant', 'tool'].includes(message.kind) || typeof message.text !== 'string' || typeof message.id !== 'string') throw new Error('Adapter returned an invalid message');
          const item: Message = { id: this.provider + ':' + this.turnId + ':' + message.id, kind: message.kind, text: message.text, provider: this.provider, title: message.title, status: message.status, phase: message.phase, reasoningContent: message.reasoningContent };
          const index = this.messages.findIndex(row => row.id === item.id);
          if (index >= 0) this.messages[index] = item; else this.messages.push(item);
        } else if (event.type === 'usage') {
          this.tokenUsage = { modelContextWindow: event.contextWindow, total: { inputTokens: event.inputTokens,
            cachedInputTokens: event.cachedInputTokens, outputTokens: event.outputTokens,
            totalTokens: event.inputTokens + event.outputTokens } };
        } else if (event.type === 'done') { completed = true; break; }
        await this.persistConversation(); this.scheduleState();
      }
      if (!completed && !abort.signal.aborted && !this.disposed) throw new Error('Agent ended without completing its response');
      if (completed) {
        const last = this.messages.slice(this.turnStartIndex).filter(message => message.kind === 'assistant').at(-1);
        if (last) last.phase = 'final_answer';
      }
    } finally {
      this.claudeAbort = undefined;
      for (const resolve of this.claudePending.values()) resolve({ cancelled: true });
      await this.completeTurn({ id: this.turnId, status: completed ? 'completed' : 'interrupted' });
    }
  }
  private claudeExecutable(): string {
    const configured = vscode.workspace.getConfiguration('codexConversation').get<string>('claudeExecutable', '').trim();
    if (configured) return configured;
    const extension = vscode.extensions.getExtension('anthropic.claude-code');
    return extension ? path.join(extension.extensionPath, 'resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude') : 'claude';
  }
  private async claudePermission(tool: string, input: Json, options: Json): Promise<Json> {
    if (this.provider === 'api-deepseek' &&
      (this.permissionMode === 'full' || (this.permissionMode === 'approve' && ['edit_file', 'create_file'].includes(tool))))
      return { behavior: 'allow' };
    const key = 'claude:' + crypto.randomUUID();
    return new Promise(resolve => {
      const finish = (result: Json) => {
        this.claudePending.delete(key); options.signal?.removeEventListener('abort', abort);
        this.post({ type: 'questionResolved', key }); resolve(result);
      };
      const abort = () => finish({ behavior: 'deny', message: 'Request cancelled' });
      if (options.signal?.aborted || this.disposed) { abort(); return; }
      options.signal?.addEventListener('abort', abort, { once: true });
      this.claudePending.set(key, answer => {
        if (answer.cancelled) { abort(); return; }
        if (tool === 'AskUserQuestion') {
          const questions = input.questions || [];
          if (!answer.answers || questions.some((_: Json, index: number) => !String(answer.answers[String(index)] || '').trim())) return;
          const answers: Json = {};
          questions.forEach((question: Json, index: number) => { answers[question.question] = String(answer.answers[String(index)]); });
          finish({ behavior: 'allow', updatedInput: { ...input, answers } });
        } else if (['accept', 'decline'].includes(answer.decision)) {
          finish(answer.decision === 'accept' ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'User declined this operation' });
        }
      });
      if (tool === 'AskUserQuestion') this.post({ type: 'question', key, questions: (input.questions || []).map((q: Json, index: number) => ({ id: String(index), header: q.header, question: q.question, options: q.options || [], isOther: true })) });
      else this.post({ type: 'approval', key, title: tool === 'CLI agent' ? t('ui.cli_run') : t('ui.agent_tool_approval', { tool }), summary: tool === 'CLI agent' ? t('ui.cli_permission') : undefined, detail: JSON.stringify(input, null, 2), availableDecisions: ['decline', 'accept'] });
    });
  }
  private async sendClaude(prompt: string, files: Json[]): Promise<void> {
    const sdk = await claudeSdk();
    if (this.disposed) throw new Error('Chat closed');
    this.claudeAbort = new AbortController();
    const content: Json[] = [{ type: 'text', text: prompt }];
    for (const file of files) {
      if (file.image) content.push({ type: 'image', source: { type: 'base64', media_type: imageMime(file.path), data: (await readFile(file.path)).toString('base64') } });
      else content.push({ type: 'text', text: `Attached file: ${file.path}` });
    }
    const input = async function* () { yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' }; };
    const query = sdk.query({ prompt: input(), options: {
      cwd: this.activeCwd, pathToClaudeCodeExecutable: this.claudeExecutable(),
      resume: this.conversation?.bindings.claude?.id, model: this.model || undefined,
      systemPrompt: { type: 'preset', preset: 'claude_code' }, settingSources: ['user', 'project', 'local'],
      includePartialMessages: true, abortController: this.claudeAbort,
      permissionMode: this.claudeMode,
      effort: this.effort || undefined,
      allowDangerouslySkipPermissions: this.claudeMode === 'bypassPermissions',
      canUseTool: (tool: string, value: Json, options: Json) => this.claudePermission(tool, value, options)
    } });
    this.claudeRun = query;
    let streamId = '', resultReceived = false;
    const update = (item: Message) => {
      const index = this.messages.findIndex(m => m.id === item.id);
      if (index >= 0) this.messages[index] = { ...this.messages[index], ...item };
      else this.messages.push(item);
    };
    try {
      for await (const event of query) {
        if (this.disposed) break;
        if (event.type === 'system' && event.subtype === 'init') {
          this.conversation!.bindings.claude = { id: event.session_id, synced: this.conversation!.bindings.claude?.synced || 0 };
          if (!this.model) this.model = this.models.find(m => m.resolvedModel === event.model)?.model || event.model;
          void query.supportedModels().then((models: Json[]) => { if (this.provider === 'claude') { this.models = this.claudeModels(models); this.postState(); } }).catch(() => {});
          await this.persistConversation();
        }
        if (event.type === 'system' && event.subtype === 'commands_changed') { this.actions = claudeCommands(event.commands || []); this.postState(); }
        if (event.type === 'system' && event.subtype === 'local_command_output') {
          resultReceived = true; update({ id: 'claude:command:' + event.uuid, kind: 'assistant', provider: 'claude', text: event.content, phase: 'final_answer' }); this.postState();
        }
        if (event.parent_tool_use_id) continue;
        if (event.type === 'stream_event') {
          if (event.event.type === 'message_start') streamId = 'claude:' + event.event.message.id;
          if (event.event.type === 'content_block_delta' && event.event.delta?.type === 'text_delta' && streamId) {
            const previous = this.messages.find(m => m.id === streamId);
            update({ id: streamId, kind: 'assistant', provider: 'claude', text: (previous?.text || '') + event.event.delta.text, phase: 'commentary' }); this.scheduleState();
          }
        }
        if (event.type === 'assistant' || event.type === 'user') {
          for (const item of claudeMessages(event)) { if (item.kind !== 'user') update({ ...item, phase: item.kind === 'assistant' ? 'commentary' : item.phase }); }
          this.postState(); await this.persistConversation();
        }
        if (event.type === 'result') {
          resultReceived = true;
          const answer = this.messages.slice(this.turnStartIndex).filter(m => m.kind === 'assistant').at(-1);
          if (answer) answer.phase = 'final_answer';
          else if (event.result) update({ id: crypto.randomUUID(), kind: 'assistant', provider: 'claude', text: event.result, phase: 'final_answer' });
          this.tokenUsage = { last: { inputTokens: event.usage?.input_tokens, outputTokens: event.usage?.output_tokens, totalTokens: (event.usage?.input_tokens || 0) + (event.usage?.output_tokens || 0) } };
          if (event.is_error) this.report(new Error((event.errors || []).join('\n') || event.result || t('ui.agent_failed')));
        }
      }
      if (!resultReceived && !this.claudeAbort.signal.aborted && !this.disposed) throw new Error(t('ui.agent_failed'));
    } finally {
      this.claudeRun = undefined; this.claudeAbort = undefined;
      for (const [key, resolve] of this.claudePending) resolve({ cancelled: true });
      this.claudePending.clear();
      await this.completeTurn({ id: this.turnId, status: resultReceived ? 'completed' : 'interrupted' });
    }
  }

  private async send(text: string, files: Json[] = []): Promise<void> {
    if ((!text && !files.length) || this.busy || this.initializing) return;
    this.busy = true; this.postState();
    let accepted = false;
    const requestedGoal = this.pendingGoal;
    try {
      await this.ensureConversation();
      this.releaseLock = await this.store.lock(this.conversation!.id);
      const latest = await this.store.load(this.conversation!.id);
      if (latest) { this.conversation = latest; this.messages = latest.messages; }
      if (this.conversation!.archived) throw new Error(t('ui.chat_unavailable'));
      if (this.provider !== 'codex' && this.provider !== 'claude' && !adapters.has(this.provider)) throw new Error('Agent adapter unavailable: ' + this.provider);
      this.turnSynchronizes = !(this.provider === 'claude' && text.startsWith('/'));
      let handoff = transferContext(this.conversation!, this.provider);
      if (this.provider === 'codex') {
        await this.connect();
        this.threadId = this.conversation!.bindings.codex?.id;
        if (this.threadId) {
          try { await this.server!.request('thread/resume', { threadId: this.threadId }); }
          catch (error) {
            if (!/already has an active writer/i.test(error instanceof Error ? error.message : String(error))) throw error;
            const proceed = t('ui.continue_separate');
            const choice = await vscode.window.showWarningMessage(t('ui.native_session_busy'), { modal: true }, proceed);
            if (choice !== proceed) throw new Error(t('ui.native_session_cancelled'));
            this.threadId = undefined;
          }
        }
        if (!this.threadId) {
          const started = await this.server!.request('thread/start', { cwd: this.activeCwd, model: this.model });
          this.threadId = started.thread.id;
          this.conversation!.bindings.codex = { id: this.threadId!, synced: 0 };
          handoff = transferContext(this.conversation!, this.provider);
        }
      }
      if (this.provider === 'codex' && this.pendingGoal) { await this.server!.request('thread/goal/set', { threadId: this.threadId, objective: this.pendingGoal, origin: 'user' }); this.activeGoal = this.pendingGoal; this.pendingGoal = undefined; }
      if (!this.messages.some(message => message.kind === 'user')) this.panel.title = this.title(text || files.map(file => file.name).join(', '));
      this.turnStartIndex = this.messages.length;
      this.turnStartedAt = Date.now() / 1000; this.turnId = crypto.randomUUID();
      this.messages.push({ id: crypto.randomUUID(), kind: 'user', provider: this.provider, text: [text, ...(requestedGoal ? ['Goal: ' + requestedGoal] : []), ...this.selectedActions.map(action => '[' + action.label + ']'), ...files.filter(file => !file.image).map(file => file.path)].filter(Boolean).join('\n'), files: this.provider.startsWith('api-') ? files.map(file => ({ path: file.path, name: file.name, image: file.image })) : undefined, images: files.filter(file => file.image).map(file => ({ path: file.path, name: file.name })), timestamp: Date.now() / 1000 });
      await this.persistConversation(); this.postState(); this.onChanged(); accepted = true;
      if (this.disposed) throw new Error('Chat closed');
      if (this.provider === 'claude') { await this.sendClaude(claudePrompt(text, handoff), files); return; }
      if (this.provider !== 'codex') { await this.sendAdapter(this.provider.startsWith('api-') ? text : handoff + text, files); return; }
      const input: Json[] = this.selectedActions.flatMap(action => action.input ? [action.input] : []);
      if (handoff || text) input.push({ type: 'text', text: handoff + text, text_elements: [] });
      for (const file of files) input.push(file.image ? { type: 'localImage', path: file.path } : { type: 'mention', name: file.name, path: file.path });
      const workspace = { type: 'workspaceWrite', writableRoots: [this.activeCwd], networkAccess: false };
      const permissions = this.permissionMode === 'full'
        ? { approvalPolicy: 'never', approvalsReviewer: 'user', sandboxPolicy: { type: 'dangerFullAccess' } }
        : this.permissionMode === 'approve'
          ? { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', sandboxPolicy: workspace }
          : { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: workspace };
      const result = await this.server!.request('turn/start', { threadId: this.threadId, input, model: this.model, effort: this.effort, collaborationMode: { mode: this.planning ? 'plan' : 'default', settings: { model: this.model, reasoning_effort: this.effort || null, developer_instructions: null } }, ...permissions });
      this.selectedActions = []; this.postState();
      this.turnId = result.turn?.id;
      if (this.busy) { this.startReconciliation(); void this.reconcileTurn(); }
    } catch (error) {
      this.busy = false; this.stopReconciliation();
      if (!accepted) this.post({ type: 'sendFailed', text, files });
      if (this.releaseLock) await this.persistConversation().catch(e => this.report(e));
      const release = this.releaseLock; this.releaseLock = undefined; await release?.();
      this.postState(); throw error;
    }
  }

  private answer(message: Json): void {
    const claude = this.claudePending.get(String(message.key));
    if (claude) { claude(message); return; }
    const pending = this.questions.get(String(message.key));
    if (!pending) return;
    if (message.answers) {
      if (!pending.questions.length || pending.questions.some(question => !String(message.answers[question.id] || '').trim())) return;
      const answers: Json = {};
      for (const question of pending.questions) answers[question.id] = { answers: [String(message.answers[question.id]).trim()] };
      this.server?.respond(pending.id, { answers });
    } else {
      const decision = String(message.decision || 'decline');
      if (!pending.availableDecisions?.includes(decision)) return;
      this.server?.respond(pending.id, { decision });
    }
    this.questions.delete(String(message.key));
    this.post({ type: 'questionResolved', key: message.key });
  }

  private onServerEvent(event: Json): void {
    const p = event.params || {};
    if (event.method === 'transport/error') { this.server = undefined; this.busy = false; this.stopReconciliation(); this.report(new Error(p.message)); void this.finishPersistence(); this.postState(); return; }
    if (event.id !== undefined) {
      const key = String(event.id);
      if (event.method === 'item/tool/requestUserInput') {
        this.questions.set(key, { id: event.id, questions: p.questions || [] });
        this.post({ type: 'question', key, questions: p.questions || [] });
      } else if (event.method === 'item/commandExecution/requestApproval' || event.method === 'item/fileChange/requestApproval') {
        const availableDecisions = event.method.includes('fileChange')
          ? ['decline', 'acceptForSession', 'accept']
          : (Array.isArray(p.availableDecisions) ? p.availableDecisions.filter((decision: unknown): decision is string => typeof decision === 'string') : ['decline', 'accept']);
        this.questions.set(key, { id: event.id, questions: [], availableDecisions });
        this.post({ type: 'approval', key, title: event.method.includes('fileChange') ? 'Apply file changes?' : 'Run command?', detail: p.command || p.reason || '', availableDecisions });
      } else this.server?.respond(event.id, { decision: 'decline' });
      return;
    }
    if (event.method === 'thread/tokenUsage/updated') { this.tokenUsage = p.tokenUsage || null; this.postState(); }
    if (event.method === 'account/rateLimits/updated') { this.limits = { rateLimits: { primary: p.rateLimits?.primary, secondary: p.rateLimits?.secondary } }; this.postState(); }
    if (event.method === 'thread/settings/updated' && p.threadSettings) { this.model = p.threadSettings.model || this.model; this.effort = p.threadSettings.effort || this.effort; this.postState(); }
    if (event.method === 'turn/started') { this.turnId = p.turn?.id; this.turnStartedAt = p.turn?.startedAt || Date.now() / 1000; this.turnStartIndex ??= this.messages.length; this.busy = true; this.startReconciliation(); this.postState(); }
    if (event.method === 'item/agentMessage/delta') {
      let item = this.messages.find(m => m.id === p.itemId);
      if (!item) { item = { id: p.itemId, kind: 'assistant', text: '', phase: 'commentary' }; this.messages.push(item); }
      item.text += p.delta || '';
      item.provider = 'codex'; this.scheduleState();
    }
    if (event.method === 'item/started' || event.method === 'item/completed') {
      const item = ChatPanel.nativeMessage(p.item || {});
      if (item) {
        const index = this.messages.findIndex(m => m.id === item.id);
        item.provider = 'codex';
        if (index >= 0) this.messages[index] = item;
        else if (item.kind !== 'user') this.messages.push(item);
        this.postState();
      }
    }
    if (event.method === 'turn/completed') this.completeTurn(p.turn || { id: this.turnId });
  }
  dispose(): void { this.disposed = true; this.actionAbort?.abort(); this.actionQuery?.close(); if (this.stateTimer) clearTimeout(this.stateTimer); this.stopReconciliation(); this.claudeAbort?.abort(); this.server?.dispose(); if (this.releaseLock) void this.finishPersistence(); }
}

export function activate(context: vscode.ExtensionContext): AgentChatApi {
  initializeConnectedAgents(context.globalState);
  initializeApiAgents(context);
  initializeCliAgents(context);
  let sessions: SessionsView;
  const chats = new Set<ChatPanel>();
  const byThread = new Map<string, ChatPanel>();
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('codexConversation.language')) {
      sessions?.updateLanguage();
      void synchronizeAgentLanguages().catch(reportOpenError);
      for (const chat of chats) chat.updateLanguage();
    }
  }));
  const reportOpenError = (error: unknown): void => {
    void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
  };
  const track = (panel: vscode.WebviewPanel, id?: string, title?: string, permissionMode?: PermissionMode): ChatPanel => {
    const chat = new ChatPanel(context, panel, id,
      (threadId, started) => { byThread.set(threadId, started); sessions.markActive(threadId); void sessions.refresh(); },
      () => void sessions.refresh(),
      disposed => {
        chats.delete(disposed);
        for (const [id, chat] of byThread) if (chat === disposed) byThread.delete(id);
        if (disposed.id) sessions.markActive();
      }, title, permissionMode);
    chats.add(chat);
    if (id) byThread.set(id, chat);
    return chat;
  };
  const store = new ConversationStore(path.join(context.globalStorageUri.fsPath, 'conversations'));
  const readNative = async (id: string): Promise<NativeTranscript> => {
    if (id.startsWith('shared:')) {
      const chat = await store.load(id);
      if (!chat || chat.archived) throw new Error(t('ui.chat_unavailable'));
      if ([...chats].some(panel => panel.id === id && panel.isBusy)) throw new Error(t('ui.native_wait_turn'));
      const messages = [...chat.messages];
      for (const [provider, binding] of Object.entries(chat.bindings)) {
        if (!binding || !nativeProvider(provider)) continue;
        const native = await readNative(provider === 'claude' ? 'claude:' + binding.id : binding.id);
        for (const message of native.messages) if (!messages.some(old => old.id === message.id && old.provider === message.provider)) messages.push(message);
      }
      return { title: chat.name, messages };
    }
    if (id.startsWith('claude:')) return { title: id, messages: await readClaudeSession(id.slice(7), path.join(context.globalStorageUri.fsPath, 'claude-images')) };
    const server = new AppServer(workspaceCwd(), vscode.workspace.getConfiguration('codexConversation').get<string>('executable', 'codex'));
    try {
      await server.start();
      const metadata = await server.request('thread/read', { threadId: id }, 15000);
      let cursor: string | null = null; const messages: Message[] = [];
      do {
        const page = await server.request('thread/turns/list', { threadId: id, cursor, sortDirection: 'asc', limit: 100, itemsView: 'full' }, 15000);
        for (const turn of page.data || []) {
          if (turn.status === 'inProgress') throw new Error(t('ui.native_wait_turn'));
          for (const item of turn.items || []) { const message = ChatPanel.nativeMessage(item, true); if (message) messages.push({ ...message, provider: 'codex' }); }
        }
        cursor = page.nextCursor || null;
      } while (cursor);
      return { title: metadata.thread?.name || id, messages };
    } finally { server.dispose(); }
  };
  const native = new NativeWindows(async id => {
    const pair = (await new NativeContext(contextRoot()).pairs()).find(pair => pair.bindings.codex === id);
    if (!pair) return;
    const source = (await claudeSessions()).find(row => row.id === 'claude:' + pair.bindings.claude);
    const title = source?.name || source?.preview || pair.title;
    if (!title) return;
    const server = new AppServer(workspaceCwd(), vscode.workspace.getConfiguration('codexConversation').get<string>('executable', 'codex'));
    try {
      await server.start();
      await server.request('thread/name/set', { threadId: id, name: title }, 15000);
    } finally { server.dispose(); }
  });
  const resolveNative = async (id: string): Promise<NativeSelection> => {
    if (id.startsWith('claude:')) {
      const row = (await claudeSessions()).find(row => row.id === id);
      return { provider: 'claude', id: id.slice(7), title: row?.name || row?.preview || id, cwd: row?.cwd };
    }
    if (!id.startsWith('shared:')) return { provider: id.startsWith('claude:') ? 'claude' : 'codex', id: id.replace(/^claude:/, ''), title: id };
    const chat = await store.load(id);
    if (!chat) throw new Error(t('ui.context_no_native'));
    const provider = nativeProvider(chat.provider) ? chat.provider : chat.bindings.codex ? 'codex' : 'claude';
    if (!chat.bindings[provider]) throw new Error(t('ui.context_no_native'));
    return { provider, id: chat.bindings[provider]!.id, title: chat.name, otherId: chat.bindings[provider === 'claude' ? 'codex' : 'claude']?.id };
  };
  const chooseNative = async (provider: 'codex' | 'claude', source: NativeSelection): Promise<NativeSelection | undefined> => {
    if (provider === 'codex') {
      const cwd = await availableCodexCwd(source.cwd || '', workspaceCwd(), os.homedir());
      const server = new AppServer(cwd, vscode.workspace.getConfiguration('codexConversation').get<string>('executable', 'codex'));
      try {
        await server.start();
        const id = await createCodexPeer(server, source.cwd || cwd, source.id, source.title, cwd);
        return { provider, id, title: source.title, cwd, importedHistory: true };
      } finally { server.dispose(); }
    }
    const pairs = await new NativeContext(contextRoot()).pairs();
    const rows = await claudeSessions();
    const choices = rows.filter(row => !pairs.some(pair => pair.bindings[provider] === row.id.replace(/^claude:/, '')))
      .map(row => ({ label: row.name || row.preview || row.id, description: row.cwd || '', detail: row.id, id: row.id.replace(/^claude:/, '') }));
    const create = { label: t('ui.context_create_native'), description: '', detail: '', id: '' };
    const chosen = await vscode.window.showQuickPick([create, ...choices], { title: t('ui.context_pair_title', { agent: provider === 'claude' ? 'Claude Code' : 'Codex' }), placeHolder: t('ui.context_pair_hint'), matchOnDescription: true });
    if (!chosen) return;
    if (!chosen.id) { await native.open(provider); void vscode.window.showInformationMessage(t('ui.context_created_hint')); return; }
    return { provider, id: chosen.id, title: chosen.label };
  };
  const linkedNative = new LinkedNative(context, native, resolveNative, chooseNative, readNative,
    new NativeContext(contextRoot()), async pair => {
      // Upgrade only the empty setup sessions created by 0.5.6. Never replace
      // a Codex conversation containing user work, or an explicitly linked one.
      const old = await readNative(pair.bindings.codex);
      if (old.messages.length) return;
      const server = new AppServer(workspaceCwd(), vscode.workspace.getConfiguration('codexConversation').get<string>('executable', 'codex'));
      let legacy = false;
      try {
        await server.start();
        const metadata = await server.request('thread/read', { threadId: pair.bindings.codex }, 15000);
        if (typeof metadata.thread?.path === 'string') {
          const contents = await readFile(metadata.thread.path, 'utf8');
          legacy = contents.includes('Linked discussion. Previous messages from Claude are supplied as shared context before your next request. No response is requested by this setup message.');
        }
      } finally { server.dispose(); }
      if (!legacy) return;
      const source = await resolveNative('claude:' + pair.bindings.claude);
      return (await chooseNative('codex', source))?.id;
    });
  const openApiChat = async (provider: string, sourceId?: string, title?: string, model?: string, column = vscode.ViewColumn.Active): Promise<void> => {
    const connection = listedAgents().find(agent => agent.id === provider && agent.enabled);
    if (!connection) throw new Error(t('ui.agent_unavailable'));
    const selectedModel = model || connection.models.find(model => model.enabled)?.id || adapters.get(provider)?.models?.[0]?.id || '';
    if (provider.startsWith('api-') && !connection.models.some(model => model.id === selectedModel && model.enabled)) throw new Error(t('ui.api_model_disabled'));
    const id = sourceId?.startsWith('shared:') ? sourceId : sourceId ? importedId('api-discussion', sourceId) : newConversation(workspaceCwd(), provider).id;
    const existingPanel = byThread.get(id);
    if (existingPanel?.isBusy) throw new Error(t('ui.native_wait_turn'));
    const release = await store.lock(id);
    try {
      let chat = await store.load(id);
      if (!chat) chat = newConversation(workspaceCwd(), provider, id);
      if (sourceId && !sourceId.startsWith('shared:')) {
        const transcript = await readNative(sourceId);
        const source = await resolveNative(sourceId);
        chat.cwd = source.cwd || chat.cwd;
        chat.name = title || source.title || transcript.title;
        for (const message of transcript.messages) if (!chat.messages.some(old => old.id === message.id && old.provider === message.provider)) chat.messages.push(message);
        chat.bindings[source.provider] ||= { id: source.id, synced: 0 };
      }
      chat.name ||= title || t('ui.new_session'); chat.provider = provider;
      await store.save(chat);
      const saved = context.workspaceState.get<Record<string, unknown>>('composers:' + id, {});
      await context.workspaceState.update('composers:' + id, { ...saved, [provider]: { model: selectedModel, permissionMode: 'ask', claudeMode: 'default', planning: false, selectedActions: [], models: [], actions: [] } });
    } finally { await release(); }
    if (existingPanel) { await existingPanel.useApiModel(provider, selectedModel!); existingPanel.reveal(); return; }
    const panel = vscode.window.createWebviewPanel(viewType, title || t('ui.new_session'), column, { enableScripts: true, retainContextWhenHidden: true });
    track(panel, id, title); await sessions.refresh();
  };
  const openingTabs = new OpeningTabs();
  context.subscriptions.push(openingTabs);
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.openLinkedNative', async (id: string, provider: string, title?: string, model?: string) => {
    if (typeof id !== 'string' || !selectableAgents().some(agent => agent.id === provider)) return;
    sessions.markActive(id);
    await openingTabs.run(id + ':' + provider, title || t('ui.new_session'), async progress => {
      await synchronizeAgentLanguages();
      if (nativeProvider(provider)) return linkedNative.open(id, provider, { ...progress, update: (phase, resolvedTitle) => progress.update(phase, resolvedTitle === id ? title : resolvedTitle) });
      if (adapters.has(provider)) { await openApiChat(provider, id, title, model, progress.column); return; }
      const integration = integrationFor(provider);
      if (!integration) throw new Error(t('ui.agent_unavailable'));
      const transcript = await readNative(id);
      progress.update('opening');
      await integration.openConversation({ discussionId: id, title: title || transcript.title, cwd: workspaceCwd(), messages: transcript.messages.filter(message => message.kind === 'user' || (message.kind === 'assistant' && message.phase !== 'analysis')), language: language(), viewColumn: progress.column });
    });
  }));
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.unlinkNative', async (id: string) => {
    if (typeof id !== 'string') return;
    try { await linkedNative.unlink(id); } catch (error) { reportOpenError(error); }
  }));

  const newChat = (): void => {
    const agents = selectableAgents();
    if (!agents.length) { sessions.openSettings(); return; }
    void vscode.window.showQuickPick(agents, { placeHolder: t('ui.choose_agent') }).then(async choice => {
      if (!choice) return;
      await synchronizeAgentLanguages();
      if (nativeProvider(choice.id)) await native.open(choice.id);
      else if (adapters.has(choice.id)) await openApiChat(choice.id);
      else await integrationFor(choice.id)?.openConversation({ title: t('ui.new_session'), cwd: workspaceCwd(), messages: [], language: language(), viewColumn: vscode.window.tabGroups.activeTabGroup.viewColumn });
    }).then(undefined, reportOpenError);
  };
  const openThread = (id: string, title?: string): void => {
    sessions.markActive(id);
    if (!id.startsWith('shared:') && !selectableAgents().some(agent => agent.id === (id.startsWith('claude:') ? 'claude' : 'codex'))) { sessions.openSettings(); return; }
    if (!id.startsWith('shared:')) {
      const provider = id.startsWith('claude:') ? 'claude' : 'codex';
      void openingTabs.run(id + ':' + provider, title || t('ui.new_session'), progress => native.open(provider, id.replace(/^claude:/, ''), () => progress.update('opening'), progress.column));
      return;
    }
    void store.load(id).then(chat => {
      const binding = chat?.bindings[chat.provider];
      if (chat && binding && nativeProvider(chat.provider)) return native.open(chat.provider, binding.id);
      const existing = byThread.get(id);
      if (existing) { existing.reveal(); return; }
      track(vscode.window.createWebviewPanel(viewType, title || t('ui.codex_chat'), vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true }), id, title);
    }).catch(reportOpenError);
  };
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.nativeHandoff', async (id?: string, provider?: string) => {
    try {
      id ||= await sessions.chooseSource(); if (!id) return;
      if (!nativeProvider(provider)) provider = (await vscode.window.showQuickPick([{ label: 'Codex', provider: 'codex' }, { label: 'Claude Code', provider: 'claude' }], { placeHolder: t('ui.choose_agent') }))?.provider;
      if (nativeProvider(provider)) await linkedNative.open(id, provider);
    } catch (error) { reportOpenError(error); }
  }));
  sessions = new SessionsView(context, openThread, newChat,
    (id, title) => byThread.get(id)?.renameTitle(title),
    id => byThread.get(id)?.panel.dispose(),
    value => { void context.globalState.update(reasoningModeKey, value); for (const chat of chats) chat.setReasoningMode(value); },
    value => { void context.globalState.update(showAnswerDotsKey, value); for (const chat of chats) chat.setShowAnswerDots(value); });
  context.subscriptions.push(registerBuiltinAgent(createGeminiAdapter(() => vscode.workspace.getConfiguration('codexConversation').get<string>('geminiExecutable', 'gemini').trim() || 'gemini'),
    () => { sessions.updateLanguage(); for (const chat of chats) chat.refreshAgents(); }));
  context.subscriptions.push(sessions, vscode.window.registerWebviewViewProvider('codexConversation.view', sessions));
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.newChat', newChat));
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.open', () => vscode.commands.executeCommand('codexConversation.view.focus')));
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.openSettings', () => sessions.openSettings()));
  let managingAgent = false;
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.manageAgent', async (action: string, id?: string, enabled?: boolean, modelId?: string) => {
    if (managingAgent) return;
    managingAgent = true;
    try {
      if (action === 'addAgent') await addConnectedAgent(preset => preset?.endsWith('-cli') || preset === 'cli-custom' ? configureCliConnection(undefined, preset) : configureApiConnection(undefined, preset), () => configureDeepSeek(), apiConnections().some(agent => agent.providerType === 'deepseek'), [...cliPresets.map(item => ({ ...item, description: t('ui.cli_connection') })), { id: 'cli-custom', label: t('ui.cli_custom'), description: t('ui.cli_connection') }, ...apiPresets]);
      if (action === 'removeAgent' && typeof id === 'string') { if (id.startsWith('cli-')) await removeCliConnection(id); else if (id.startsWith('api-')) await removeApiConnection(id); else await setAgentConnected(id, false); }
      if (['agentDetail', 'configureAgent'].includes(action) && id?.startsWith('cli-')) { await configureCliConnection(id); return; }
      if (action === 'agentDetail' && typeof id === 'string') { if (id.startsWith('api-')) await (apiConnections().find(agent => agent.id === id)?.providerType === 'deepseek' ? configureDeepSeek() : configureApiConnection(id)); else await showAgentDetails(id); }
      if (action === 'configureAgent' && typeof id === 'string') { if (id.startsWith('api-')) await (apiConnections().find(agent => agent.id === id)?.providerType === 'deepseek' ? configureDeepSeek() : configureApiConnection(id)); else await configureAgent(id); }
      if (['toggleAgent', 'toggleModel'].includes(action) && typeof id === 'string' && typeof enabled === 'boolean') {
        if (id.startsWith('cli-')) await updateCliConnection(id, enabled);
        else if (id.startsWith('api-')) await updateApiConnection(id, enabled, action === 'toggleModel' ? modelId : undefined);
        else if (action === 'toggleAgent') await setAgentEnabled(id, enabled);
      }
      if (action === 'removeModel' && id?.startsWith('api-') && typeof modelId === 'string') await removeApiModel(id, modelId);
      if (action === 'setDisplayLanguage') await vscode.commands.executeCommand('workbench.action.configureLocale');
    } finally { managingAgent = false; sessions.updateLanguage(); for (const chat of chats) chat.refreshAgents(); }
  }));
  context.subscriptions.push(vscode.extensions.onDidChange(() => { sessions.updateLanguage(); void synchronizeAgentLanguages().catch(reportOpenError); }));
  void synchronizeAgentLanguages().catch(reportOpenError);
  let importingResources = false;
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.importResources', async () => {
    if (importingResources) return;
    importingResources = true;
    try {
      // Capture the current workspace before the native picker takes focus.
      const root = workspaceCwd();
      const selected = isWindowsDesktop() ? await pickWindowsFiles(root)
        : (await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFiles: true, canSelectFolders: false, openLabel: t('ui.add_files') }))?.map(uri => uri.fsPath) || [];
      if (!selected.length) return;
      const directory = await prepareResources(root);
      const result = { directory, ...await copyResources(directory, [...new Set(selected)]) };
      let imagesCopied = false;
      const images = result.files.filter(file => !!imageMime(file));
      if (images.length && isWindowsDesktop()) {
        try { await copyWindowsFiles(images); imagesCopied = true; }
        catch (error) { void vscode.window.showWarningMessage(t('ui.resources_clipboard_failed', { path: result.directory, error: error instanceof Error ? error.message : String(error) })); }
      }
      if (result.files.length) void vscode.window.showInformationMessage(t(imagesCopied ? 'ui.resources_staged_images' : 'ui.resources_staged', { count: String(result.files.length), path: result.directory }), t('ui.resources_copy_path')).then(action => { if (action) return vscode.env.clipboard.writeText(result.directory); });
      if (result.errors.length) void vscode.window.showErrorMessage(t('ui.resources_errors', { errors: result.errors.join('\n') }));
    } catch (error) { reportOpenError(error); }
    finally { importingResources = false; }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.addFiles', async () => {
    const chat = [...chats].find(item => item.panel.active);
    if (!chat) { reportOpenError(new Error(t("ui.open_a_codex_conversation_chat_tab"))); return; }
    try { await chat.addFiles(); } catch (error) { reportOpenError(error); }
  }));
  context.subscriptions.push(vscode.window.registerWebviewPanelSerializer(viewType, {
    async deserializeWebviewPanel(panel, state: Json | undefined) {
      track(panel, typeof state?.threadId === 'string' ? state.threadId : undefined,
        typeof state?.title === 'string' ? state.title : undefined,
        ['ask', 'approve', 'full'].includes(state?.permissionMode) ? state?.permissionMode : undefined);
    }
  }));
  return { version: 1, registerNativeAgent: integration => registerNativeAgent(integration, () => { sessions.updateLanguage(); }), registerAgent: adapter => registerAgent(adapter, () => { sessions.updateLanguage(); for (const chat of chats) chat.refreshAgents(); }) };
}
