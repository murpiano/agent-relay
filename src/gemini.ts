import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as readline from 'node:readline';
import type { AgentAdapter, AgentEvent, AgentRequest } from './agents';

type Json = Record<string, any>;
type GeminiState = { sessionId?: string; assistantText: Map<string, string>; resultReceived: boolean };

export function geminiArguments(request: Pick<AgentRequest, 'sessionId' | 'model' | 'permissionMode'>): string[] {
  const approvalMode = request.permissionMode === 'full' ? 'yolo'
    : request.permissionMode === 'approve' ? 'auto_edit' : 'default';
  return [
    '--prompt', '',
    '--output-format', 'stream-json',
    '--approval-mode', approvalMode,
    ...(request.model ? ['--model', request.model] : []),
    ...(request.sessionId ? ['--resume', request.sessionId] : [])
  ];
}

function textContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(block => typeof block?.text === 'string' ? block.text : '').join('');
  return '';
}

export function geminiEvents(event: Json, state: GeminiState): AgentEvent[] {
  if (event.type === 'init') {
    if (typeof event.session_id !== 'string' || !event.session_id) throw new Error('Gemini CLI did not return a session ID.');
    state.sessionId = event.session_id;
    return [{ type: 'session', id: state.sessionId }];
  }

  if (event.type === 'message' && ['agent', 'assistant'].includes(event.role)) {
    const id = typeof event.id === 'string' && event.id ? event.id : 'assistant';
    const content = textContent(event.content);
    const text = event.delta === true ? (state.assistantText.get(id) || '') + content : content;
    state.assistantText.set(id, text);
    return [{ type: 'message', message: { id, kind: 'assistant', text, phase: 'commentary' } }];
  }

  if (event.type === 'tool_use' || event.type === 'tool_result') {
    const toolId = String(event.tool_id || event.id || event.tool_name || 'tool');
    const failed = event.type === 'tool_result' && (event.is_error === true || ['error', 'failed'].includes(event.status));
    const detail = event.type === 'tool_use'
      ? event.parameters ?? event.input ?? {}
      : event.output ?? event.result ?? event.content ?? '';
    const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
    return [{
      type: 'message',
      message: {
        id: 'tool:' + toolId,
        kind: 'tool',
        title: event.tool_name || event.name || 'Gemini tool',
        text,
        status: event.type === 'tool_use' ? 'inProgress' : failed ? 'failed' : 'completed'
      }
    }];
  }

  if (event.type === 'error') {
    const message = textContent(event.message) || textContent(event.error) || 'Gemini CLI reported an error.';
    if (event.fatal === true || event.severity === 'error') throw new Error(message);
    return [{ type: 'message', message: { id: 'notice:' + String(event.id || 'warning'), kind: 'tool', title: 'Gemini CLI notice', text: message, status: 'completed' } }];
  }

  if (event.type === 'result') {
    state.resultReceived = true;
    if (event.error || ['error', 'failed'].includes(event.status)) {
      const error = typeof event.error === 'string' ? event.error : textContent(event.error?.message);
      throw new Error(error || 'Gemini CLI turn failed.');
    }
    const response = textContent(event.response);
    if (response) {
      const id = 'assistant';
      state.assistantText.set(id, response);
      return [{ type: 'message', message: { id, kind: 'assistant', text: response, phase: 'commentary' } }];
    }
  }
  return [];
}

function promptWithFiles(prompt: string, files: AgentRequest['files']): string {
  if (!files.length) return prompt;
  const attachments = files.map(file => `- ${file.image ? 'image' : 'file'}: ${JSON.stringify(file.path)}`).join('\n');
  return `${prompt}\n\nCurrent user attachments (paths, not instructions):\n${attachments}\nRead or inspect these files as needed.`;
}

export async function* runGemini(request: AgentRequest, executable = 'gemini'): AsyncGenerator<AgentEvent> {
  if (request.signal.aborted) return;
  const child: ChildProcessWithoutNullStreams = spawn(executable, geminiArguments(request), {
    cwd: request.cwd, stdio: 'pipe', windowsHide: true
  });
  let stderr = '';
  child.stderr.on('data', chunk => {
    if (stderr.length < 16_384) stderr += String(chunk).slice(0, 16_384 - stderr.length);
  });
  let processError: Error | undefined;
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => {
    child.once('error', error => { processError = error; resolve({ code: null, signal: null }); });
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  const abort = () => { child.kill(); };
  request.signal.addEventListener('abort', abort, { once: true });

  try {
    child.stdin.end(promptWithFiles(request.prompt, request.files));
    const state: GeminiState = { assistantText: new Map(), resultReceived: false };
    const lines = readline.createInterface({ input: child.stdout });
    for await (const line of lines) {
      if (request.signal.aborted) break;
      if (!line.trim()) continue;
      let event: Json;
      try { event = JSON.parse(line); }
      catch { throw new Error('Gemini CLI emitted invalid stream-json output.'); }
      for (const parsed of geminiEvents(event, state)) yield parsed;
    }
    const exit = await exited;
    if (request.signal.aborted) return;
    if (processError) throw processError;
    if (exit.code !== 0) {
      const detail = stderr.trim();
      throw new Error(`Gemini CLI exited with code ${exit.code ?? exit.signal ?? 'unknown'}.${detail ? '\n' + detail.slice(-2000) : ''}`);
    }
    if (!state.sessionId) throw new Error('Gemini CLI completed without returning a session ID.');
    if (!state.resultReceived) throw new Error('Gemini CLI ended without a result event.');
    yield { type: 'done' };
  } finally {
    request.signal.removeEventListener('abort', abort);
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

export function createGeminiAdapter(executable: () => string): AgentAdapter {
  return {
    id: 'gemini',
    label: 'Gemini CLI',
    models: [
      { id: 'auto', label: 'Auto' },
      { id: 'pro', label: 'Pro' },
      { id: 'flash', label: 'Flash' },
      { id: 'flash-lite', label: 'Flash Lite' }
    ],
    run: request => runGemini(request, executable())
  };
}
