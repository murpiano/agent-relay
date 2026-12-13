export interface AgentAction {
  id: string;
  label: string;
  description?: string;
  group: 'commands' | 'skills' | 'plugins' | 'controls';
  prompt?: string;
}
export interface NativeAction extends AgentAction {
  input?: { type: 'skill' | 'mention'; name: string; path: string };
}
type Json = Record<string, any>;
export function codexSkills(value: Json): NativeAction[] {
  return (value.data || []).flatMap((entry: Json) => (entry.skills || []).filter((skill: Json) => skill.enabled && typeof skill.path === 'string').map((skill: Json) => ({
    id: 'skill:' + skill.path, label: skill.interface?.displayName || skill.name,
    description: skill.interface?.shortDescription || skill.shortDescription || skill.description,
    group: 'skills', input: { type: 'skill', name: skill.name, path: skill.path }
  })));
}
export function codexPlugins(value: Json): NativeAction[] {
  return (value.marketplaces || []).flatMap((market: Json) => (market.plugins || []).filter((plugin: Json) => plugin.installed && plugin.enabled).map((plugin: Json) => ({
    id: 'plugin:' + plugin.id, label: plugin.interface?.displayName || plugin.name,
    description: plugin.interface?.shortDescription || '', group: 'plugins',
    input: { type: 'mention', name: plugin.name, path: 'plugin://' + plugin.id }
  })));
}
export function claudeCommands(commands: Json[]): NativeAction[] {
  return commands.filter(command => typeof command.name === 'string' && !/\s/.test(command.name)).map(command => ({
    id: 'command:' + command.name, label: '/' + command.name,
    description: [command.description, command.argumentHint].filter(Boolean).join(' · '),
    group: command.builtin ? 'commands' : 'skills', prompt: '/' + command.name + ' '
  }));
}
export function claudePrompt(prompt: string, context: string): string {
  // Native commands must not receive handoff text as command arguments.
  // The next regular turn receives the still-unsynchronized history.
  return prompt.startsWith('/') ? prompt : context + prompt;
}

const pluginCache = new Map<string, { expires: number; value: Promise<NativeAction[]> }>();
export function installedPlugins(key: string, load: () => Promise<Json>, refresh = false): Promise<NativeAction[]> {
  const cached = pluginCache.get(key);
  if (!refresh && cached && cached.expires > Date.now()) return cached.value;
  // Retain only normalized installed entries, never the full marketplace catalog.
  const entry = { expires: Date.now() + 60_000, value: load().then(codexPlugins) };
  pluginCache.set(key, entry);
  void entry.value.catch(() => { if (pluginCache.get(key) === entry) pluginCache.delete(key); });
  return entry.value;
}
