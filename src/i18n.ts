import * as vscode from 'vscode';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

export type Language = 'en' | 'ru';
const catalogs = new Map<Language, Record<string, string>>();
export function languageSetting(): string {
  return vscode.workspace.getConfiguration('codexConversation').get<string>('language', 'auto');
}
export function language(): Language {
  const selected = languageSetting();
  return selected === 'ru' || (selected === 'auto' && vscode.env.language.startsWith('ru')) ? 'ru' : 'en';
}
export function localization(): { language: Language; languageSetting: string; messages: Record<string, string> } {
  const selected = language();
  if (!catalogs.has(selected)) catalogs.set(selected, JSON.parse(readFileSync(path.join(__dirname, '..', 'locales', `${selected}.json`), 'utf8')));
  return { language: selected, languageSetting: languageSetting(), messages: catalogs.get(selected)! };
}
export function t(key: string, values: Record<string, string | number> = {}): string {
  return (localization().messages[key] || key).replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
}
