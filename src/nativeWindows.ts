import * as vscode from 'vscode';
import type { ChatMessage } from './conversations';
import { t } from './i18n';

export type NativeProvider = 'codex' | 'claude';
export type NativeTranscript = { title: string; messages: ChatMessage[] };
const extensions = { codex: 'openai.chatgpt', claude: 'anthropic.claude-code' };
export const nativeProvider = (value: unknown): value is NativeProvider => value === 'codex' || value === 'claude';

export class NativeWindows {
  activeSession(): string | undefined {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (!tab) return;
    const input = tab.input;
    if (input instanceof vscode.TabInputCustom && input.viewType === 'chatgpt.conversationEditor' && input.uri.scheme === 'openai-codex' && input.uri.authority === 'route') {
      const match = /^\/local\/([^/]+)$/.exec(input.uri.path);
      if (match) return decodeURIComponent(match[1]);
    }
    // Claude webviews can navigate internally without exposing a session ID.
    return undefined;
  }
  constructor(private readonly prepareCodex?: (session: string) => Promise<void>) {}
  private async available(provider: NativeProvider, commands: string[]): Promise<void> {
    const extension = vscode.extensions.getExtension(extensions[provider]);
    if (!extension) throw new Error(t('ui.native_install', { extension: extensions[provider] }));
    await extension.activate();
    if (!commands.length) return;
    const registered = await vscode.commands.getCommands(true);
    for (const command of commands) if (!registered.includes(command)) throw new Error(t('ui.native_command_missing', { command }));
  }

  async open(provider: NativeProvider, session?: string, beforeShow?: () => void, column = vscode.ViewColumn.Active): Promise<void> {
    if (provider === 'claude') {
      await this.available(provider, ['claude-vscode.editor.open']);
      beforeShow?.();
      await vscode.commands.executeCommand('claude-vscode.editor.open', session, undefined, column, undefined, true);
      return;
    }
    await this.available(provider, []);
    if (session) await this.prepareCodex?.(session);
    // Use the official custom editor for both existing and new conversations.
    // Sidebar/newChat/addFileToThread commands must never enter this path.
    beforeShow?.();
    const uri = vscode.Uri.from({ scheme: 'openai-codex', authority: 'route',
      path: session ? '/local/' + encodeURIComponent(session) : '/extension/panel/new' });
    await vscode.commands.executeCommand('vscode.openWith', uri, 'chatgpt.conversationEditor', {
      viewColumn: column, preserveFocus: false, preview: false
    });
  }
}
