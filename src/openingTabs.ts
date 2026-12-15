import * as vscode from 'vscode';
import { language, t } from './i18n';
export type OpeningPhase = 'preparing' | 'importing' | 'opening';
export type OpeningProgress = { update: (phase: OpeningPhase, title?: string) => void; column: vscode.ViewColumn };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export function openingHtml(title: string, status: string, failed = false): string {
  return `<!DOCTYPE html><html lang="${language()}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
body{color:var(--vscode-editor-foreground);background:var(--vscode-editor-background);font:var(--vscode-chat-font-size,13px)/1.5 var(--vscode-chat-font-family,system-ui,sans-serif);padding:20px;}
main{max-width:760px;margin:24px auto;}h1{font-size:inherit;font-weight:600;overflow-wrap:anywhere;}p{color:var(--vscode-descriptionForeground);line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere;}
</style></head><body><main><h1>${escapeHtml(title)}</h1><p role="${failed ? 'alert' : 'status'}" aria-live="polite">${escapeHtml(status)}</p></main></body></html>`;
}
class OpeningCancelled extends Error {}
/** Visible feedback is created before the first asynchronous history read. */
export class OpeningTabs implements vscode.Disposable {
  private allPanels = new Set<vscode.WebviewPanel>();
  private panels = new Map<string, vscode.WebviewPanel>();
  async run(key: string, title: string, work: (progress: OpeningProgress) => Promise<void>): Promise<void> {
    const existing = this.panels.get(key);
    if (existing) { existing.reveal(); return; }
    const column = vscode.window.tabGroups.activeTabGroup.viewColumn;
    const panel = vscode.window.createWebviewPanel('codexConversation.opening', title, column, { enableScripts: false });
    this.panels.set(key, panel);
    this.allPanels.add(panel);
    let closed = false, phase: OpeningPhase = 'preparing', errorText: string | undefined;
    const render = () => { if (!closed) panel.webview.html = openingHtml(panel.title, errorText === undefined ? t('ui.native_' + phase) : t('ui.native_open_failed') + '\n' + errorText, errorText !== undefined); };
    const languageChange = vscode.workspace.onDidChangeConfiguration(event => { if (event.affectsConfiguration('codexConversation.language')) render(); });
    panel.onDidDispose(() => { closed = true; this.allPanels.delete(panel); languageChange.dispose(); if (this.panels.get(key) === panel) this.panels.delete(key); });
    const update: OpeningProgress['update'] = (next, name) => {
      if (closed) throw new OpeningCancelled();
      phase = next;
      if (name) panel.title = name;
      render();
    };
    render();
    try { await work({ update, column }); if (!closed) panel.dispose(); }
    catch (error) {
      if (error instanceof OpeningCancelled || closed) return;
      errorText = error instanceof Error ? error.message : String(error); render();
      // Leave the error visible; a new click can retry independently.
      if (this.panels.get(key) === panel) this.panels.delete(key);
    }
  }
  dispose(): void { for (const panel of this.allPanels) panel.dispose(); this.panels.clear(); }
}
