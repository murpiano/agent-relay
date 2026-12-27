import type { NativeAgentIntegration } from './connectedAgents';
import type { AgentAction } from './agentActions';
import type { ChatMessage } from './conversations';

/** Public API v1. Adapters run in the same VS Code extension host. */
export interface AgentRequest {
  prompt: string;
  history?: ChatMessage[];
  cwd: string;
  sessionId?: string;
  model?: string;
  effort?: string;
  files: { path: string; name: string; image?: boolean }[];
  signal: AbortSignal;
  permissionMode: 'ask' | 'approve' | 'full';
  requestPermission(tool: string, input: Record<string, unknown>): Promise<{
    behavior: 'allow' | 'deny'; updatedInput?: Record<string, unknown>; message?: string;
  }>;
}
export type AgentEvent =
  | { type: 'session'; id: string }
  | { type: 'message'; message: Pick<ChatMessage, 'id' | 'text' | 'title' | 'status' | 'phase' | 'reasoningContent'> & { kind: 'assistant' | 'tool' } }
  | { type: 'usage'; inputTokens: number; cachedInputTokens: number; outputTokens: number; contextWindow: number }
  | { type: 'done' };
export interface AgentAdapter {
  id: string;
  label: string;
  models?: { id: string; label: string; efforts?: string[]; defaultEffort?: string }[];
  /** Actions insert a prompt into the draft; they never execute on selection. */
  listActions?(context: { cwd: string; signal: AbortSignal }): Promise<AgentAction[]>;
  run(request: AgentRequest): AsyncIterable<AgentEvent>;
}
export interface AgentChatApi {
  readonly version: 1;
  registerNativeAgent(integration: NativeAgentIntegration): { dispose(): void };
  registerAgent(adapter: AgentAdapter): { dispose(): void };
}
export const adapters = new Map<string, AgentAdapter>();
export function agentDescriptors(): { id: string; label: string }[] {
  return [{ id: 'codex', label: 'Codex' }, { id: 'claude', label: 'Claude' }, ...[...adapters.values()].map(({ id, label }) => ({ id, label }))];
}
export function registerAgent(adapter: AgentAdapter, changed = () => {}): { dispose(): void } {
  return registerAdapter(adapter, changed, false);
}
/** Internal built-in registration; reserved IDs stay unavailable to extension adapters. */
export function registerBuiltinAgent(adapter: AgentAdapter, changed = () => {}): { dispose(): void } {
  if (adapter?.id !== 'gemini') throw new Error('Unknown built-in agent ID');
  return registerAdapter(adapter, changed, true);
}
function registerAdapter(adapter: AgentAdapter, changed: () => void, builtin: boolean): { dispose(): void } {
  if (!adapter || !/^[a-z][a-z0-9.-]{1,63}$/.test(adapter.id) || ['codex', 'claude'].includes(adapter.id) || (!builtin && adapter.id === 'gemini')) throw new Error('Invalid or reserved agent ID');
  if (adapters.has(adapter.id)) throw new Error('Agent already registered: ' + adapter.id);
  if (typeof adapter.label !== 'string' || !adapter.label.trim() || typeof adapter.run !== 'function') throw new Error('An agent needs a label and run()');
  const registered = { ...adapter, models: adapter.models?.map(model => ({ ...model })) };
  adapters.set(registered.id, registered); changed();
  return { dispose() { if (adapters.get(registered.id) === registered) { adapters.delete(registered.id); changed(); } } };
}
