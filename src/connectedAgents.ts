import { installNativeDetailsCommand } from './nativeCompatibility';
import * as vscode from 'vscode';
import type { ChatMessage } from './conversations';
import { languageSetting, t } from './i18n';

export interface NativeAgentIntegration {
  id: string;
  label: string;
  extensionId: string;
  /** Open the exact discussion in an editor tab; the integration owns session mapping. */
  openConversation(request: { discussionId?: string; title: string; cwd: string; messages: ChatMessage[]; language: 'en' | 'ru'; viewColumn: number }): Promise<void>;
  configure?(): Promise<void>;
  setLanguage?(language: string): Promise<void>;
}
const integrations = new Map<string, NativeAgentIntegration>();
const builtins = [
  { id: 'codex', label: 'Codex', extensionId: 'openai.chatgpt' },
  { id: 'claude', label: 'Claude Code', extensionId: 'anthropic.claude-code' },
  { id: 'gemini', label: 'Gemini CLI', extensionId: '' }
];
let storage: vscode.Memento;
const disabledKey = 'codexConversation.disabledAgents';
const enabledKey = 'codexConversation.connectedAgents';
export function initializeConnectedAgents(state: vscode.Memento): void { storage = state; }
export function availableAgents() {
  return [...builtins, ...integrations.values()].filter(agent => agent.id === 'gemini' || !!vscode.extensions.getExtension(agent.extensionId));
}
export function connectedAgents() {
  const enabled = storage?.get<string[]>(enabledKey) ?? ['codex', 'claude'];
  const disabled = storage?.get<string[]>(disabledKey, []) || [];
  return availableAgents().filter(agent => enabled.includes(agent.id)).map(({ id, label, extensionId }) => ({ id, label, extensionId, enabled: !disabled.includes(id), models: [] }));
}
export async function setAgentEnabled(id: string, enabled: boolean): Promise<void> {
  const disabled = new Set(storage.get<string[]>(disabledKey, []));
  enabled ? disabled.delete(id) : disabled.add(id);
  await storage.update(disabledKey, [...disabled]);
}
export async function setAgentConnected(id: string, enabled: boolean): Promise<void> {
  if (enabled && !availableAgents().some(agent => agent.id === id)) throw new Error(t('ui.agent_unavailable'));
  const ids = new Set(storage.get<string[]>(enabledKey) ?? ['codex', 'claude']);
  enabled ? ids.add(id) : ids.delete(id);
  await storage.update(enabledKey, [...ids]);
  if (enabled) await setAgentEnabled(id, true);
}
export function integrationFor(id: string): NativeAgentIntegration | undefined { return integrations.get(id); }
export function registerNativeAgent(agent: NativeAgentIntegration, changed: () => void): vscode.Disposable {
  if (!agent || !/^[a-z][a-z0-9.-]{1,63}$/.test(agent.id) || builtins.some(item => item.id === agent.id) || integrations.has(agent.id)
    || !agent.label?.trim() || !/^[\w-]+\.[\w.-]+$/.test(agent.extensionId) || typeof agent.openConversation !== 'function') throw new Error('Invalid native agent integration');
  const registered = { ...agent };
  integrations.set(agent.id, registered); changed();
  return new vscode.Disposable(() => { if (integrations.get(agent.id) === registered) { integrations.delete(agent.id); changed(); } });
}
export async function configureAgent(id: string): Promise<void> {
  const agent = availableAgents().find(agent => agent.id === id);
  if (!agent) throw new Error(t('ui.agent_unavailable'));
  if (id === 'gemini') {
    await vscode.commands.executeCommand('workbench.action.openSettings', '@id:codexConversation.geminiExecutable');
    return;
  }
  const integration = integrations.get(id);
  if (integration?.configure) await integration.configure();
  else await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:' + agent.extensionId);
}
let languageQueue: Promise<void> = Promise.resolve();
export function synchronizeAgentLanguages(): Promise<void> {
  const task = languageQueue.catch(() => undefined).then(applyAgentLanguages);
  languageQueue = task; return task;
}
async function applyAgentLanguages(): Promise<void> {
  const selected = languageSetting();
  const errors: string[] = [];
  for (const agent of connectedAgents().filter(agent => agent.enabled)) {
    try {
      if (agent.id === 'codex') {
        const config = vscode.workspace.getConfiguration('chatgpt');
        const value = selected === 'auto' ? '' : selected;
        if (config.get('localeOverride') !== value) await config.update('localeOverride', value, vscode.ConfigurationTarget.Global);
      } else if (integrations.get(agent.id)?.setLanguage) {
        await integrations.get(agent.id)!.setLanguage!(selected === 'auto' ? vscode.env.language : selected);
      }
    } catch (error) { errors.push(agent.label + ': ' + (error instanceof Error ? error.message : String(error))); }
  }
  if (errors.length) throw new Error(errors.join('\n'));
}
export async function addConnectedAgent(addApi: (presetId?: string) => Promise<void>, addDeepSeek?: () => Promise<void>, hasDeepSeek = false, presets: readonly { id: string; label: string; description?: string }[] = []): Promise<void> {
  const connected = new Set(connectedAgents().map(agent => agent.id));
  const candidates = availableAgents().filter(agent => !connected.has(agent.id));
  const selected = await vscode.window.showQuickPick([...candidates, ...(!hasDeepSeek && addDeepSeek ? [{ id: 'deepseek', label: 'DeepSeek', extensionId: '' }] : []), ...presets.map(preset => ({ id: preset.id, label: preset.label, description: preset.description || t('ui.api_connection'), extensionId: '' })), { id: 'api', label: t('ui.api_custom'), extensionId: '' }], { title: t('ui.add_agent'), placeHolder: t('ui.agents_choose') });
  if (!selected) return;
  if (selected.id === 'api') { await addApi(); return; }
  if (selected.id === 'deepseek') { await addDeepSeek?.(); return; }
  if (presets.some(preset => preset.id === selected.id)) { await addApi(selected.id); return; }
  await configureAgent(selected.id);
  await setAgentConnected(selected.id, true);
  await synchronizeAgentLanguages();
}

export async function showAgentDetails(id: string): Promise<void> {
  const agent = availableAgents().find(agent => agent.id === id);
  if (!agent) throw new Error(t('ui.agent_unavailable'));
  const extension = vscode.extensions.getExtension(agent.extensionId)!;
  if (id === 'codex' || id === 'claude') {
    // Patch before activation where possible; already running extensions require reload.
    try { await installNativeDetailsCommand(extension.extensionPath, id); } catch { /* Unknown builds retain their standard settings. */ }
    await extension.activate();
    const command = 'agentrelay.native.' + id + '.details';
    if ((await vscode.commands.getCommands(true)).includes(command)) {
      await vscode.commands.executeCommand(command); return;
    }
    await configureAgent(id);
    void vscode.window.showInformationMessage(t('ui.native_details_reload'));
    return;
  }
  await configureAgent(id);
}
