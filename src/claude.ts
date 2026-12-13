import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { ChatMessage } from './conversations';
type Json = Record<string, any>;
let loaded: Promise<any> | undefined;
export const claudeSdk = (): Promise<any> => loaded ||= (new Function('url', 'return import(url)'))(pathToFileURL(require.resolve('@anthropic-ai/claude-agent-sdk')).href);
export async function claudeSessions(): Promise<Json[]> {
  const sdk = await claudeSdk();
  return (await sdk.listSessions()).map((s: Json) => ({ id: 'claude:' + s.sessionId, name: s.summary, preview: s.firstPrompt, cwd: s.cwd, updatedAt: s.lastModified / 1000, provider: 'claude', sectionId: null }));
}
export function claudeMessages(entry: Json): ChatMessage[] {
  if (entry.parent_tool_use_id) return [];
  const content = entry.message?.content;
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
  const messages: ChatMessage[] = [];
  const text = blocks.filter((b: Json) => b.type === 'text').map((b: Json) => b.text).join('\n');
  if (text) messages.push({ id: 'claude:' + (entry.message?.id || entry.uuid), kind: entry.type === 'assistant' ? 'assistant' : 'user', text, provider: 'claude', phase: entry.type === 'assistant' ? 'final_answer' : undefined });
  for (const b of blocks) {
    if (b.type === 'tool_use') messages.push({ id: 'claude:tool:' + b.id, kind: 'tool', provider: 'claude', title: b.name === 'Bash' ? b.input?.command : `${b.name} · ${b.input?.file_path || b.input?.pattern || ''}`, text: JSON.stringify(b.input || {}), status: 'inProgress' });
    if (b.type === 'tool_result') messages.push({ id: 'claude:tool:' + b.tool_use_id, kind: 'tool', provider: 'claude', text: typeof b.content === 'string' ? b.content : JSON.stringify(b.content || []), status: b.is_error ? 'failed' : 'completed' });
  }
  return messages;
}
export async function readClaudeSession(id: string, imageDirectory?: string): Promise<ChatMessage[]> {
  const sdk = await claudeSdk();
  const rows = await sdk.getSessionMessages(id);
  const messages: ChatMessage[] = [];
  for (const row of rows) {
    const parsed = claudeMessages(row);
    const images: { path: string; name: string }[] = [];
    for (const block of Array.isArray(row.message?.content) ? row.message.content : []) {
      if (block.type !== 'image') continue;
      if (!imageDirectory || block.source?.type !== 'base64') {
        parsed.push({ id: 'claude:image:' + row.uuid, kind: 'user', text: '[Historical image unavailable]', provider: 'claude' }); continue;
      }
      const extension = ({ 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' } as Record<string, string>)[block.source.media_type];
      if (!extension || typeof block.source.data !== 'string') throw new Error('Unsupported historical image');
      const data = Buffer.from(block.source.data, 'base64');
      if (data.length > 50 * 1024 * 1024) throw new Error('Historical image exceeds 50 MB');
      await mkdir(imageDirectory, { recursive: true, mode: 0o700 });
      const name = createHash('sha256').update(data).digest('hex') + extension, file = path.join(imageDirectory, name);
      await writeFile(file, data, { mode: 0o600 }); images.push({ path: file, name });
    }
    if (images.length) {
      let message = parsed.find(message => message.kind === 'user');
      if (!message) { message = { id: 'claude:' + row.uuid, kind: 'user', text: '', provider: 'claude' }; parsed.push(message); }
      message.images = images;
    }
    for (const message of parsed) {
    const index = messages.findIndex(m => m.id === message.id);
    if (index >= 0) messages[index] = { ...messages[index], ...message };
    else messages.push(message);
  }
  }
  return messages;
}
