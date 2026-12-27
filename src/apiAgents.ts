import { openRouterUsage, Usage } from './usage';
import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { AgentAdapter, AgentEvent, AgentRequest, adapters, registerAgent } from './agents';
import { t } from './i18n';
import { runDeepSeek } from './deepseek';
import { apiPresets } from './apiPresets';

export type ApiConnection = { id: string; label: string; baseUrl: string; enabled: boolean; providerType?: 'deepseek'; modelsRevision?: number; models: { id: string; label: string; enabled: boolean }[] };
const key = 'codexConversation.apiConnections';
let context: vscode.ExtensionContext;
const registrations = new Map<string, { dispose(): void }>();
export function initializeApiAgents(value: vscode.ExtensionContext): void { context = value; refreshApiAdapters(); }
export function apiConnections(): ApiConnection[] { return (context?.globalState.get<ApiConnection[]>(key, []) || []).map(connection =>
  connection.providerType === 'deepseek' && !connection.modelsRevision && !connection.models.some(model => model.id === 'deepseek-v4-pro')
    ? { ...connection, modelsRevision: 2, models: [...connection.models, { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', enabled: true }] }
    : connection); }
export function validateBaseUrl(value: string): string {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error(t('ui.api_invalid_url'));
  return url.toString().replace(/\/$/, '');
}
async function save(connections: ApiConnection[]): Promise<void> { await context.globalState.update(key, connections); refreshApiAdapters(); }
export async function updateApiConnection(id: string, enabled: boolean, modelId?: string): Promise<void> {
  const connections = apiConnections(); const connection = connections.find(item => item.id === id);
  if (!connection) throw new Error(t('ui.agent_unavailable'));
  if (modelId) { const model = connection.models.find(item => item.id === modelId); if (!model) throw new Error(t('ui.api_model_disabled')); model.enabled = enabled; }
  else connection.enabled = enabled;
  await save(connections);
}
export async function removeApiModel(id: string, modelId: string): Promise<void> {
  const connections = apiConnections(); const connection = connections.find(item => item.id === id);
  if (!connection) throw new Error(t('ui.agent_unavailable'));
  connection.models = connection.models.filter(model => model.id !== modelId);
  await save(connections);
}
export async function removeApiConnection(id: string): Promise<void> {
  await save(apiConnections().filter(item => item.id !== id));
  await context.secrets.delete('api-agent:' + id);
}
export async function configureDeepSeek(): Promise<void> {
  const old = apiConnections().find(item => item.providerType === 'deepseek');
  const token = await vscode.window.showInputBox({ title: t('ui.deepseek_setup'), prompt: t(old ? 'ui.deepseek_key_edit' : 'ui.deepseek_key'), password: true, ignoreFocusOut: true,
    validateInput: value => !old && !value.trim() ? t('ui.api_required') : undefined });
  if (token === undefined) return;
  const id = old?.id || 'api-deepseek';
  if (token.trim()) await context.secrets.store('api-agent:' + id, token.trim());
  const connection: ApiConnection = { id, label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', providerType: 'deepseek', modelsRevision: 2, enabled: old?.enabled ?? true,
    models: [
      { id: 'deepseek-flash', label: 'DeepSeek Flash', enabled: old?.models.find(model => model.id === 'deepseek-flash')?.enabled ?? true },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', enabled: old?.models.find(model => model.id === 'deepseek-v4-pro')?.enabled ?? true }
    ] };
  await save([...apiConnections().filter(item => item.id !== id), connection]);
}
async function fetchJson(baseUrl: string, route: string, token: string | undefined, signal: AbortSignal, body?: unknown): Promise<any> {
  const response = await fetch(validateBaseUrl(baseUrl) + route, { method: body ? 'POST' : 'GET', redirect: 'error', signal,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!response.ok) throw new Error(t('ui.api_http_error', { status: response.status }));
  // Never expose arbitrary server error bodies or authorization headers in notifications.
  return response.json();
}
export async function configureApiConnection(id?: string, presetId?: string): Promise<void> {
  const old = apiConnections().find(item => item.id === id);
  const preset = apiPresets.find(item => item.id === presetId);
  const label = await vscode.window.showInputBox({ title: t('ui.api_setup'), prompt: t('ui.api_name'), value: old?.label || preset?.label || '', ignoreFocusOut: true, validateInput: value => value.trim() ? undefined : t('ui.api_required') });
  if (label === undefined) return;
  const baseUrl = await vscode.window.showInputBox({ title: t('ui.api_setup'), prompt: t('ui.api_url'), value: old?.baseUrl || preset?.baseUrl || 'https://openrouter.ai/api/v1', ignoreFocusOut: true,
    validateInput: value => { try { validateBaseUrl(value); return undefined; } catch { return t('ui.api_invalid_url'); } } });
  if (baseUrl === undefined) return;
  const token = await vscode.window.showInputBox({ title: t('ui.api_setup'), prompt: t(old ? 'ui.api_key_edit' : 'ui.api_key'), password: true, ignoreFocusOut: true });
  if (token === undefined) return;
  const connectionId = old?.id || 'api-' + randomUUID();
  const savedToken = old ? await context.secrets.get('api-agent:' + old.id) : undefined;
  const effectiveToken = token.trim() || (old?.baseUrl === validateBaseUrl(baseUrl) ? savedToken : undefined);
  const methods = [{ label: t('ui.api_models_manual'), value: 'manual' }, { label: t('ui.api_models_fetch'), value: 'fetch' }];
  const mode = await vscode.window.showQuickPick(preset ? methods.reverse() : methods, { title: t('ui.api_setup') });
  if (!mode) return;
  let models: ApiConnection['models'];
  if (mode.value === 'fetch') {
    let response: any;
    try { response = await fetchJson(baseUrl, '/models', effectiveToken, AbortSignal.timeout(20000)); }
    catch { throw new Error(t('ui.api_models_failed')); }
    const ids = [...new Set<string>((Array.isArray(response.data) ? response.data : []).map((item: any) => item?.id).filter((value: unknown) => typeof value === 'string' && value))].sort();
    if (!ids.length) throw new Error(t('ui.models_unavailable'));
    const selected = await vscode.window.showQuickPick(ids.map(id => ({ label: id, picked: old?.models.some(model => model.id === id) || false })), { title: t('ui.choose_model'), canPickMany: true });
    if (!selected?.length) return;
    models = selected.map(item => ({ id: item.label, label: item.label, enabled: old?.models.find(model => model.id === item.label)?.enabled ?? true }));
  } else {
    const value = await vscode.window.showInputBox({ title: t('ui.api_setup'), prompt: t('ui.api_model_ids'), value: old?.models.map(model => model.id).join(', ') || '', ignoreFocusOut: true, validateInput: value => value.split(',').some(id => id.trim()) ? undefined : t('ui.api_required') });
    if (value === undefined) return;
    models = [...new Set(value.split(',').map(id => id.trim()).filter(Boolean))].map(id => ({ id, label: id, enabled: old?.models.find(model => model.id === id)?.enabled ?? true }));
  }
  // Configuration never sends a conversation or starts a paid completion.
  if (effectiveToken) await context.secrets.store('api-agent:' + connectionId, effectiveToken);
  else await context.secrets.delete('api-agent:' + connectionId);
  await save([...apiConnections().filter(item => item.id !== connectionId), { id: connectionId, label: label.trim(), baseUrl: validateBaseUrl(baseUrl), enabled: old?.enabled ?? true, models }]);
}
async function fileContent(file: { path: string; name: string; image?: boolean }): Promise<any> {
  if ((await stat(file.path)).size > 10 * 1024 * 1024) throw new Error(t('ui.api_file_large', { name: file.name }));
  const data = await readFile(file.path);
  const mime: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
  if (file.image && mime[path.extname(file.path).toLowerCase()]) return { type: 'image_url', image_url: { url: 'data:' + mime[path.extname(file.path).toLowerCase()] + ';base64,' + data.toString('base64') } };
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); if (text.includes('\0')) throw new Error(); }
  catch { throw new Error(t('ui.api_file_unsupported', { name: file.name })); }
  return { type: 'text', text: '\nFile: ' + file.name + '\n' + text };
}
export function createApiAdapter(connection: ApiConnection, secret: () => Promise<string | undefined>, current = () => connection): AgentAdapter {
  return { id: connection.id, label: connection.label, models: connection.models.filter(model => model.enabled).map(model => ({ ...model,
    ...(connection.providerType === 'deepseek' ? { efforts: ['none', 'low', 'high', 'max'], defaultEffort: 'none' } : {}) })), async *run(request: AgentRequest): AsyncIterable<AgentEvent> {
    const active = current();
    const model = request.model || active.models.find(item => item.enabled)?.id;
    if (!active.enabled || !active.models.some(item => item.id === model && item.enabled)) throw new Error(t('ui.api_model_disabled'));
    if (active.providerType === 'deepseek') { yield* runDeepSeek(request, model!, await secret(), active.baseUrl); return; }
    const messages: any[] = [];
    for (const message of request.history || []) {
      if (message.kind !== 'user' && !(message.kind === 'assistant' && message.phase !== 'analysis')) continue;
      const content: any[] = [{ type: 'text', text: message.text }];
      for (const file of message.files || (message.images || []).map(image => ({ ...image, image: true }))) content.push(await fileContent(file));
      messages.push({ role: message.kind === 'assistant' ? 'assistant' : 'user', content });
    }
    const content = [{ type: 'text', text: request.prompt }];
    for (const file of request.files) content.push(await fileContent(file));
    messages.push({ role: 'user', content });
    const response = await fetchJson(active.baseUrl, '/chat/completions', await secret(), AbortSignal.any([request.signal, AbortSignal.timeout(180000)]), { model, messages, stream: false });
    const choice = response.choices?.[0]; const answer = choice?.message?.content || choice?.message?.refusal;
    if (typeof answer !== 'string' || !answer.trim()) throw new Error(t('ui.api_empty_response'));
    yield { type: 'message', message: { id: randomUUID(), kind: 'assistant', text: answer, phase: 'final_answer' } };
    if (choice.finish_reason === 'length') throw new Error(t('ui.api_truncated'));
    yield { type: 'done' };
  } };
}
export function refreshApiAdapters(): void {
  for (const disposable of registrations.values()) disposable.dispose(); registrations.clear();
  for (const connection of apiConnections()) {
    if (!connection.enabled || !connection.models.some(model => model.enabled)) continue;
    if (adapters.has(connection.id)) continue;
    registrations.set(connection.id, registerAgent(createApiAdapter(connection, async () => context.secrets.get('api-agent:' + connection.id), () => apiConnections().find(item => item.id === connection.id) || { ...connection, enabled: false })));
  }
}

export async function readApiUsage(id: string): Promise<Usage> {
  const connection = apiConnections().find(item => item.id === id);
  if (!connection) return {};
  const token = await context.secrets.get('api-agent:' + id);
  if (!token) return {};
  if (connection.providerType === 'deepseek') {
    const data = await fetchJson(connection.baseUrl, '/user/balance', token, AbortSignal.timeout(10000));
    const balances: Usage[] = (data.balance_infos || []).filter((item: any) =>
      ['USD', 'CNY'].includes(item.currency) && item.total_balance !== null && item.total_balance !== undefined
      && String(item.total_balance).trim() !== '' && Number.isFinite(Number(item.total_balance)))
      .map((item: any) => ({ balance: Math.max(0, Number(item.total_balance)), unit: item.currency }));
    return balances.find(item => item.unit === 'USD') || balances[0] || {};
  }
  if (validateBaseUrl(connection.baseUrl) !== 'https://openrouter.ai/api/v1') return {};
  return openRouterUsage(await fetchJson(connection.baseUrl, '/key', token, AbortSignal.timeout(10000)));
}
