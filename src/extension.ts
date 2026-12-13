import { localization, t } from './i18n';
import * as vscode from 'vscode';
import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import * as readline from 'node:readline';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import * as os from 'node:os';
import MarkdownIt from 'markdown-it';
import { clipboardWindowsFiles, isWindowsDesktop, pickWindowsFiles } from './windows';

type Json = Record<string, any>;
type Message = { id: string; kind: 'user' | 'assistant' | 'tool' | 'divider'; text: string; images?: { path: string; name: string }[]; phase?: string; title?: string; status?: string; timestamp?: number; durationMs?: number };
type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };
type PermissionMode = 'ask' | 'approve' | 'full';
type ReasoningMode = 'detailed' | 'compact';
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
    const child = spawn(this.executable, ['app-server', '--stdio'], { cwd: this.cwd, stdio: 'pipe', windowsHide: true });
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
      clientInfo: { name: 'codex_claude_ui', title: 'Codex Conversation', version: vscode.extensions.getExtension('murpiano.codex-claude-ui')?.packageJSON.version || '0.1.0' },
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

  request(method: string, params: Json): Promise<any> {
    if (!this.process?.stdin.writable) return Promise.reject(new Error(t("ui.codex_app_server_is_unavailable")));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.process!.stdin.write(JSON.stringify({ id, method, params }) + '\n', error => {
        if (error) { this.pending.delete(id); reject(error); }
      });
    });
  }

  notify(method: string, params: Json): void {
    this.process?.stdin.write(JSON.stringify({ method, params }) + '\n');
  }

  respond(id: number | string, result: Json): void {
    this.process?.stdin.write(JSON.stringify({ id, result }) + '\n');
  }

  dispose(): void { this.process?.kill(); }
}

function webviewHtml(webview: vscode.Webview, context: vscode.ExtensionContext, script: string): string {
  webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')] };
  const nonce = crypto.randomBytes(16).toString('base64');
  const css = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'view.css'));
  const localeScript = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'i18n.js'));
  const initialLocale = JSON.stringify(localization()).replace(/</g, '\\u003c');
  const js = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', script));
  return `<!doctype html><html lang="${localization().language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';"><link rel="stylesheet" href="${css}"></head><body class="${script === 'sessions.js' ? 'sidebar' : 'chat'}"><main id="app"></main><script nonce="${nonce}">window.initialLocalization=${initialLocale};</script><script nonce="${nonce}" src="${localeScript}"></script><script nonce="${nonce}" src="${js}"></script></body></html>`;
}

class SessionsView implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private server?: AppServer;
  private account: Json | null = null;
  private limits: Json | null = null;
  private threads: Json[] = [];
  private sections: Json[] = [];
  private sectionsLoaded = false;
  private nextCursor: string | null = null;
  private loading = false;
  private error = '';
  private activeThreadId?: string;

  constructor(private readonly context: vscode.ExtensionContext, private readonly openThread: (id: string, title?: string) => void, private readonly newChat: () => void, private readonly renameOpenThread: (id: string, title: string) => void, private readonly closeOpenThread: (id: string) => void, private readonly onReasoningModeChange: (value: ReasoningMode) => void, private readonly onShowAnswerDotsChange: (value: boolean) => void) {}

  async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
    this.view = view;
    view.webview.html = webviewHtml(view.webview, this.context, 'sessions.js');
    view.webview.onDidReceiveMessage(message => void this.fromView(message));
    view.onDidDispose(() => { this.view = undefined; });
    this.postState();
    try { await this.connect(); await this.refresh(); } catch (error) { this.report(error); }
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
    void this.view?.webview.postMessage({ type: 'state', localization: localization(), account: this.account, limits: this.limits, threads: this.threads, sections: this.sections, sectionsLoaded: this.sectionsLoaded, nextCursor: this.nextCursor, loading: this.loading, error: this.error, cwdPath: workspaceCwd(), activeThreadId: this.activeThreadId, reasoningMode: reasoningMode(this.context), showAnswerDots: this.context.globalState.get<boolean>(showAnswerDotsKey, false) });
  }
  updateLanguage(): void { this.postState(); }
  openSettings(): void { void this.view?.webview.postMessage({ type: 'openSettings' }); }
  markActive(threadId?: string): void { this.activeThreadId = threadId; this.postState(); }
  private report(error: unknown): void { this.error = error instanceof Error ? error.message : String(error); this.postState(); }

  async refresh(loadMore = false): Promise<void> {
    if (this.loading) return;
    await this.connect();
    this.loading = true;
    this.error = '';
    this.postState();
    try {
      const requests = loadMore
        ? [this.server!.request('thread/list', { limit: 100, sortKey: 'updated_at', currentAccountOnly: true, cursor: this.nextCursor })]
        : [this.server!.request('account/read', {}), this.server!.request('account/rateLimits/read', {}), this.server!.request('threadSection/list', { limit: 100 }), this.server!.request('thread/list', { limit: 100, sortKey: 'updated_at', currentAccountOnly: true })];
      const results = await Promise.allSettled(requests);
      if (!loadMore && results[0].status === 'fulfilled') {
        const account = results[0].value.account;
        this.account = account ? { type: account.type, email: account.email, name: account.name, planType: account.planType } : null;
      }
      if (!loadMore && results[1].status === 'fulfilled') {
        const limits = results[1].value;
        this.limits = { ordinaryUsageAllowed: limits.ordinaryUsageAllowed, rateLimits: { primary: limits.rateLimits?.primary, secondary: limits.rateLimits?.secondary, planType: limits.rateLimits?.planType } };
      }
      if (!loadMore && results[2].status === 'fulfilled') {
        const sections: Json[] = [...(results[2].value.data || [])];
        let cursor = results[2].value.nextCursor;
        while (cursor) { const page = await this.server!.request('threadSection/list', { limit: 100, cursor }); sections.push(...(page.data || [])); cursor = page.nextCursor; }
        this.sections = sections.filter(section => section.name !== 'Pinned');
        this.sectionsLoaded = true;
      }
      const list = results[loadMore ? 0 : 3];
      if (list.status === 'fulfilled') {
        const incoming = (Array.isArray(list.value.data) ? list.value.data : []).map((thread: Json) => ({ id: thread.id, name: thread.name, preview: thread.preview, cwd: thread.cwd, updatedAt: thread.updatedAt, model: thread.model, sectionId: thread.section?.id || null }));
        this.threads = loadMore ? [...this.threads, ...incoming.filter((thread: Json) => !this.threads.some(existing => existing.id === thread.id))] : incoming;
        this.nextCursor = list.value.nextCursor || null;
      }
      const failures = results.filter(result => result.status === 'rejected') as PromiseRejectedResult[];
      if (failures.length) this.error = failures.map(result => result.reason instanceof Error ? result.reason.message : String(result.reason)).join('; ');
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
      if (['createFolder', 'renameFolder', 'deleteFolder', 'moveThread', 'renameThread', 'duplicateThread', 'deleteThread', 'exportThread', 'importThread'].includes(message.type)) await this.connect();
      if (message.type === 'setLanguage' && ['auto', 'en', 'ru'].includes(message.value)) {
        try {
          await vscode.workspace.getConfiguration('codexConversation').update('language', message.value, vscode.ConfigurationTarget.Global);
          this.error = '';
          this.postState();
        } catch { this.report(new Error(t('ui.could_not_save_the_language_try_again'))); }
      }
      if (message.type === 'ready') this.postState();
      if (message.type === 'setReasoningMode' && (message.value === 'detailed' || message.value === 'compact')) {
        await this.context.globalState.update(reasoningModeKey, message.value);
        this.onReasoningModeChange(message.value);
      }
      if (message.type === 'setShowAnswerDots' && typeof message.value === 'boolean') {
        await this.context.globalState.update(showAnswerDotsKey, message.value);
        this.onShowAnswerDotsChange(message.value);
      }
      if (message.type === 'new') this.newChat();
      if (message.type === 'openThread') {
        const thread = this.threads.find(item => item.id === message.threadId);
        if (thread) this.openThread(thread.id, thread.name || thread.preview);
      }
      if (message.type === 'refresh') await this.refresh();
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
  dispose(): void { this.server?.dispose(); }
}

class ChatPanel {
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
    this.permissionMode = permissionMode;
    if (title) panel.title = this.title(title);
    else if (!threadId) this.defaultPanelTitle = panel.title;
    this.markdown.validateLink = url => /^https?:\/\//i.test(url) || /^mailto:/i.test(url) || url.startsWith('#');
    this.markdown.renderer.rules.image = () => '';
    panel.webview.html = webviewHtml(panel.webview, context, 'view.js');
    panel.webview.onDidReceiveMessage(message => void this.fromView(message));
    panel.onDidDispose(() => { this.stopReconciliation(); this.server?.dispose(); this.onDisposed(this); });
    panel.onDidChangeViewState(() => { if (panel.visible && this.busy) void this.reconcileTurn(); });
    this.postState();
    void this.initialize();
  }

  private defaultPanelTitle?: string;
  get id(): string | undefined { return this.threadId; }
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
      let rendered = this.renderedMarkdown.get(message.id);
      if (!rendered || rendered.text !== message.text) {
        rendered = { text: message.text, html: this.markdown.render(message.text) };
        this.renderedMarkdown.set(message.id, rendered);
      }
      return { ...message, html: rendered.html };
    });
  }
  private postState(): void {
    if (this.stateTimer) { clearTimeout(this.stateTimer); this.stateTimer = undefined; }
    this.post({ type: 'state', localization: localization(), messages: this.serializeMessages(), busy: this.busy, turnStartedAt: this.turnStartedAt, cwd: path.basename(this.activeCwd), connected: !!this.server, threadId: this.threadId, models: this.models, model: this.model, effort: this.effort, tokenUsage: this.tokenUsage, limits: this.limits, permissionMode: this.permissionMode, reasoningMode: reasoningMode(this.context), showAnswerDots: this.context.globalState.get<boolean>(showAnswerDotsKey, false) });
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
    if (!this.busy || !this.threadId || !this.turnId || !this.server || this.reconciling) return;
    const threadId = this.threadId;
    const turnId = this.turnId;
    this.reconciling = true;
    try {
      const history = await this.server.request('thread/turns/list', { threadId, sortDirection: 'desc', limit: 3, itemsView: 'full' });
      if (!this.busy || this.threadId !== threadId || this.turnId !== turnId) return;
      const turn = (history.data || []).find((entry: Json) => entry.id === turnId);
      if (!turn) return;
      const items: Message[] = (turn.items || []).map((item: Json) => this.asMessage(item)).filter(Boolean);
      const final = items.find(item => item.kind === 'assistant' && item.phase === 'final_answer');
      if (final) {
        const index = this.messages.findIndex(item => item.id === final.id);
        if (index >= 0) this.messages[index] = final;
        else this.messages.push(final);
        this.postState();
      }
      if (!['completed', 'failed', 'interrupted'].includes(turn.status) && turn.durationMs == null) return;
      if (items.length && this.turnStartIndex !== undefined) this.messages.splice(this.turnStartIndex, this.messages.length - this.turnStartIndex, ...items);
      this.completeTurn(turn);
    } catch { /* Live notifications continue; retry the saved turn on the next tick. */ }
    finally { this.reconciling = false; }
  }
  private completeTurn(turn: Json): void {
    if (!this.busy) return;
    const durationMs = turn.durationMs ?? (this.turnStartedAt ? Date.now() - this.turnStartedAt * 1000 : null);
    if (durationMs != null && !this.messages.some(message => message.id === turn.id + ':duration')) {
      const divider: Message = { id: turn.id + ':duration', kind: 'divider', text: '', durationMs };
      let index = -1;
      for (let i = this.messages.length - 1; i >= (this.turnStartIndex ?? this.messages.length); i--) {
        if (this.messages[i].kind === 'assistant' && this.messages[i].phase === 'final_answer') { index = i; break; }
      }
      this.messages.splice(index < 0 ? this.messages.length : index + 1, 0, divider);
    }
    this.busy = false;
    this.turnId = undefined;
    this.turnStartedAt = undefined;
    this.turnStartIndex = undefined;
    this.stopReconciliation();
    if (turn.status === 'failed') this.report(new Error(turn.error?.message || t("ui.codex_turn_failed")));
    this.postState();
    this.onChanged();
  }
  private report(error: unknown): void { this.post({ type: 'error', text: error instanceof Error ? error.message : String(error) }); }

  private async initialize(): Promise<void> {
    try {
      await this.connect();
      const [models, limits] = await Promise.allSettled([this.server!.request('model/list', {}), this.server!.request('account/rateLimits/read', {})]);
      if (models.status === 'fulfilled') {
        this.models = (models.value.data || []).map((item: Json) => ({ model: item.model, displayName: item.displayName, isDefault: item.isDefault, efforts: (item.supportedReasoningEfforts || []).map((effort: Json) => effort.reasoningEffort), defaultEffort: item.defaultReasoningEffort }));
        if (!this.model) this.model = this.models.find(item => item.isDefault)?.model || this.models[0]?.model;
        if (!this.effort) this.effort = this.models.find(item => item.model === this.model)?.defaultEffort;
      }
      if (limits.status === 'fulfilled') this.limits = { rateLimits: { primary: limits.value.rateLimits?.primary, secondary: limits.value.rateLimits?.secondary } };
      if (this.threadId) await this.resume();
      this.postState();
    } catch (error) { this.report(error); }
  }

  private async connect(): Promise<void> {
    if (this.server) return;
    const executable = vscode.workspace.getConfiguration('codexConversation').get<string>('executable', 'codex');
    this.server = new AppServer(this.cwd, executable);
    this.server.onEvent = event => this.onServerEvent(event);
    try { await this.server.start(); } catch (error) { this.server.dispose(); this.server = undefined; throw error; }
  }

  private asMessage(item: Json): Message | undefined {
    const timestamp = item.startedAtMs ? item.startedAtMs / 1000 : undefined;
    const durationMs = item.durationMs ?? (item.startedAtMs && item.completedAtMs ? Math.max(0, item.completedAtMs - item.startedAtMs) : undefined);
    if (item.type === 'userMessage') return { id: item.id, kind: 'user', text: (item.content || []).map((c: Json) => c.type === 'text' ? c.text : c.type === 'mention' ? c.name : '').filter(Boolean).join('\n'), images: (item.content || []).filter((c: Json) => c.type === 'localImage' && c.path).map((c: Json) => ({ path: c.path, name: path.basename(c.path) })), timestamp };
    if (item.type === 'agentMessage') return { id: item.id, kind: 'assistant', text: item.text || '', phase: item.phase || 'final_answer', timestamp };
    if (item.type === 'commandExecution') return { id: item.id, kind: 'tool', title: item.command || 'Command', text: item.aggregatedOutput || '', status: item.status, timestamp, durationMs };
    if (item.type === 'fileChange') return { id: item.id, kind: 'tool', title: 'Files changed', text: (item.changes || []).map((c: Json) => c.path || c.filePath || '').join('\n'), status: item.status, timestamp, durationMs };
    if (item.type === 'mcpToolCall') return { id: item.id, kind: 'tool', title: `MCP · ${item.server}: ${item.tool}`, text: item.result ? JSON.stringify(item.result).slice(0, 12000) : item.error?.message || '', status: item.status, timestamp, durationMs };
    if (item.type === 'dynamicToolCall') return { id: item.id, kind: 'tool', title: `Tool · ${item.tool}`, text: item.contentItems ? JSON.stringify(item.contentItems).slice(0, 12000) : '', status: item.status, timestamp, durationMs };
    return undefined;
  }

  private async resume(): Promise<void> {
    const threadId = this.threadId!;
    const resumed = await this.server!.request('thread/resume', { threadId });
    this.activeCwd = resumed.thread?.cwd || this.cwd;
    this.model = resumed.thread?.model || this.model;
    this.effort = resumed.thread?.reasoningEffort || this.effort;
    const history = await this.server!.request('thread/turns/list', { threadId, sortDirection: 'desc', limit: 50, itemsView: 'full' });
    const turns: Json[] = (history.data || []).reverse();
    this.messages = turns.flatMap((turn: Json) => {
      const messages: Message[] = (turn.items || []).map((item: Json) => this.asMessage(item)).filter(Boolean);
      if (turn.durationMs != null) {
        const index = messages.findIndex(message => message.kind === 'assistant' && message.phase === 'final_answer');
        messages.splice(index < 0 ? messages.length : index + 1, 0, { id: turn.id + ':duration', kind: 'divider', text: '', durationMs: turn.durationMs });
      }
      return messages;
    });
    for (const message of this.messages) for (const image of message.images || []) void this.loadImagePreview(image.path);
    const latest = turns.at(-1);
    if (latest && ['inProgress', 'in_progress'].includes(latest.status)) {
      this.turnId = latest.id;
      this.turnStartedAt = latest.startedAt || (latest.startedAtMs ? latest.startedAtMs / 1000 : Date.now() / 1000);
      this.turnStartIndex = this.messages.length - (latest.items || []).map((item: Json) => this.asMessage(item)).filter(Boolean).length;
      this.busy = true;
      this.startReconciliation();
      void this.reconcileTurn();
    }
  }

  private async fromView(message: Json): Promise<void> {
    try {
      if (message.type === 'ready') {
        this.postState();
        for (const [file, preview] of this.imagePreviews) this.post({ type: 'imagePreview', path: file, preview });
      }
      if (message.type === 'send') {
        const files = (Array.isArray(message.files) ? message.files : []).flatMap((file: Json) => {
          const selected = this.selectedFiles.get(String(file.path || ''));
          return selected ? [{ path: file.path, ...selected }] : [];
        });
        await this.send(String(message.text || '').trim(), files);
      }
      if (message.type === 'new') await vscode.commands.executeCommand('codexConversation.newChat');
      if (message.type === 'selectModel') {
        const selected = this.models.find(item => item.model === message.model);
        if (selected) { this.model = selected.model; this.effort = selected.efforts.includes(message.effort) ? message.effort : selected.defaultEffort; this.postState(); }
      }
      if (message.type === 'filePickerOpen') await this.openFilePicker();
      if (message.type === 'pasteNativeClipboard') await this.pasteNativeClipboard(message.requestId, !!message.silent);
      if (message.type === 'pasteDataFiles') await this.pasteDataFiles(Array.isArray(message.files) ? message.files : []);
      if (message.type === 'pasteUris') {
        const files = String(message.uris || '').split(/\r?\n/).filter(uri => uri.startsWith('file://')).map(uri => vscode.Uri.parse(uri).fsPath);
        await this.attachFiles(files);
      }
      if (message.type === 'setPermissionMode' && ['ask', 'approve', 'full'].includes(message.mode)) {
        this.permissionMode = message.mode;
        this.postState();
      }
      if (message.type === 'stop' && this.threadId && this.turnId) await this.server?.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId });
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
    const directory = this.context.workspaceState.get<string>('filePickerDirectory') || this.cwd;
    const picked = isWindowsDesktop()
      ? await pickWindowsFiles(directory)
      : (await vscode.window.showOpenDialog({ defaultUri: vscode.Uri.file(directory), canSelectMany: true, canSelectFiles: true, canSelectFolders: false, openLabel: t("ui.add_files") }))?.map(uri => uri.fsPath) || [];
    if (!picked.length) return;
    await this.attachFiles(picked);
    await this.context.workspaceState.update('filePickerDirectory', path.dirname(picked[0]));
  }

  private async pasteNativeClipboard(requestId: unknown, silent: boolean): Promise<void> {
    try {
      const files = isWindowsDesktop() ? await clipboardWindowsFiles() : [];
      if (files.length) await this.attachFiles(files);
      this.post({ type: 'pasteNativeResult', requestId, count: files.length });
    } catch (error) {
      this.post({ type: 'pasteNativeResult', requestId, count: 0 });
      if (!silent) this.report(error);
    }
  }

  private async pasteDataFiles(files: Json[]): Promise<void> {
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
    await this.attachFiles(paths, names);
  }

  private async attachFiles(paths: unknown[], names = new Map<string, string>()): Promise<void> {
    const files = await Promise.all(paths.filter((file): file is string => typeof file === 'string').map(async file => {
      const resolved = path.resolve(file);
      if (!(await stat(resolved)).isFile()) throw new Error(`Not a file: ${resolved}`);
      return { path: resolved, name: names.get(resolved) || path.basename(resolved), image: !!imageMime(resolved) };
    }));
    for (const file of files) this.selectedFiles.set(file.path, { name: file.name, image: file.image });
    this.post({ type: 'files', files });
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

  private async send(text: string, files: Json[] = []): Promise<void> {
    if ((!text && !files.length) || this.busy) return;
    this.busy = true;
    this.postState();
    try {
      await this.connect();
      if (!this.threadId) {
        const started = await this.server!.request('thread/start', { cwd: this.cwd, model: this.model });
        this.threadId = started.thread.id;
        this.activeCwd = this.cwd;
        this.onThreadStarted(this.threadId!, this);
      }
      if (!this.messages.some(message => message.kind === 'user')) this.panel.title = this.title(text || files.map(file => file.name).join(', '));
      this.turnStartIndex = this.messages.length;
      this.messages.push({ id: crypto.randomUUID(), kind: 'user', text: [text, ...files.filter(file => !file.image).map(file => file.name)].filter(Boolean).join('\n'), images: files.filter(file => file.image).map(file => ({ path: file.path, name: file.name })), timestamp: Date.now() / 1000 });
      this.postState();
      this.onChanged();
      const input: Json[] = [];
      if (text) input.push({ type: 'text', text, text_elements: [] });
      for (const file of files) input.push(file.image ? { type: 'localImage', path: file.path } : { type: 'mention', name: file.name, path: file.path });
      const workspace = { type: 'workspaceWrite', writableRoots: [this.activeCwd], networkAccess: false };
      const permissions = this.permissionMode === 'full'
        ? { approvalPolicy: 'never', approvalsReviewer: 'user', sandboxPolicy: { type: 'dangerFullAccess' } }
        : this.permissionMode === 'approve'
          ? { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', sandboxPolicy: workspace }
          : { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: workspace };
      const result = await this.server!.request('turn/start', { threadId: this.threadId, input, model: this.model, effort: this.effort, ...permissions });
      for (const file of files) this.selectedFiles.delete(file.path);
      this.turnId = result.turn?.id;
      if (this.busy) { this.startReconciliation(); void this.reconcileTurn(); }
    } catch (error) { this.busy = false; this.stopReconciliation(); this.postState(); throw error; }
  }

  private answer(message: Json): void {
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
    if (event.method === 'transport/error') { this.server = undefined; this.busy = false; this.stopReconciliation(); this.report(new Error(p.message)); this.postState(); return; }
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
      this.scheduleState();
    }
    if (event.method === 'item/started' || event.method === 'item/completed') {
      const item = this.asMessage(p.item || {});
      if (item) {
        const index = this.messages.findIndex(m => m.id === item.id);
        if (index >= 0) this.messages[index] = item;
        else if (item.kind !== 'user') this.messages.push(item);
        this.postState();
      }
    }
    if (event.method === 'turn/completed') this.completeTurn(p.turn || { id: this.turnId });
  }
  dispose(): void { if (this.stateTimer) clearTimeout(this.stateTimer); this.stopReconciliation(); this.server?.dispose(); }
}

export function activate(context: vscode.ExtensionContext): void {
  let sessions: SessionsView;
  const chats = new Set<ChatPanel>();
  const byThread = new Map<string, ChatPanel>();
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('codexConversation.language')) {
      sessions?.updateLanguage();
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
        if (disposed.id && byThread.get(disposed.id) === disposed) byThread.delete(disposed.id);
        if (disposed.id) sessions.markActive();
      }, title, permissionMode);
    chats.add(chat);
    if (id) byThread.set(id, chat);
    return chat;
  };
  const newChat = (): void => {
    sessions.markActive();
    track(vscode.window.createWebviewPanel(viewType, t('ui.new_chat'), vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true }));
  };
  const openThread = (id: string, title?: string): void => {
    sessions.markActive(id);
    const existing = byThread.get(id);
    if (existing) { existing.reveal(); return; }
    track(vscode.window.createWebviewPanel(viewType, title || t('ui.codex_chat'), vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true }), id, title);
  };
  sessions = new SessionsView(context, openThread, newChat,
    (id, title) => byThread.get(id)?.renameTitle(title),
    id => byThread.get(id)?.panel.dispose(),
    value => { void context.globalState.update(reasoningModeKey, value); for (const chat of chats) chat.setReasoningMode(value); },
    value => { void context.globalState.update(showAnswerDotsKey, value); for (const chat of chats) chat.setShowAnswerDots(value); });
  context.subscriptions.push(sessions, vscode.window.registerWebviewViewProvider('codexConversation.view', sessions));
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.newChat', newChat));
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.open', () => vscode.commands.executeCommand('codexConversation.view.focus')));
  context.subscriptions.push(vscode.commands.registerCommand('codexConversation.openSettings', () => sessions.openSettings()));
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
}
