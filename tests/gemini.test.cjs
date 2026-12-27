const { it } = require('node:test');
const assert = require('node:assert/strict');
const { geminiArguments, geminiEvents } = require('../dist/gemini');
const { registerAgent, registerBuiltinAgent, adapters } = require('../dist/agents');
const { createGeminiAdapter } = require('../dist/gemini');

it('reserves the built-in Gemini adapter ID', () => {
  assert.throws(() => registerAgent({ id: 'gemini', label: 'Duplicate', run: async function* () {} }), /reserved agent ID/);
});

it('registers the actual built-in Gemini adapter without allowing duplicate registrations', () => {
  const adapter = createGeminiAdapter(() => 'gemini');
  const registration = registerBuiltinAgent(adapter);
  try {
    assert.equal(adapters.get('gemini').label, 'Gemini CLI');
    assert.throws(() => registerBuiltinAgent(adapter), /already registered/);
    assert.throws(() => registerAgent(adapter), /reserved agent ID/);
  } finally { registration.dispose(); }
  assert.equal(adapters.has('gemini'), false);
});

it('builds safe Gemini CLI arguments for approval mode, model choice, and session resume', () => {
  const base = { model: 'flash', sessionId: 'session-id' };
  assert.deepEqual(geminiArguments({ ...base, permissionMode: 'ask' }), [
    '--prompt', '', '--output-format', 'stream-json', '--approval-mode', 'default',
    '--model', 'flash', '--resume', 'session-id'
  ]);
  assert.equal(geminiArguments({ ...base, permissionMode: 'approve' })[5], 'auto_edit');
  assert.equal(geminiArguments({ ...base, permissionMode: 'full' })[5], 'yolo');
  assert.deepEqual(geminiArguments({ permissionMode: 'ask' }), [
    '--prompt', '', '--output-format', 'stream-json', '--approval-mode', 'default'
  ]);
});

it('translates streamed Gemini messages, tools, session IDs, and final response', () => {
  const state = { assistantText: new Map(), resultReceived: false };
  assert.deepEqual(geminiEvents({ type: 'init', session_id: 'gemini-session' }, state), [
    { type: 'session', id: 'gemini-session' }
  ]);
  const first = geminiEvents({ type: 'message', role: 'agent', delta: true, content: 'Hello' }, state);
  const second = geminiEvents({ type: 'message', role: 'agent', delta: true, content: ' Gemini' }, state);
  assert.equal(first[0].message.text, 'Hello');
  assert.equal(second[0].message.text, 'Hello Gemini');

  const [started] = geminiEvents({ type: 'tool_use', tool_id: 'read-1', tool_name: 'read_file', parameters: { path: 'a.ts' } }, state);
  const [finished] = geminiEvents({ type: 'tool_result', tool_id: 'read-1', tool_name: 'read_file', output: 'source' }, state);
  assert.equal(started.message.status, 'inProgress');
  assert.equal(finished.message.status, 'completed');
  assert.equal(finished.message.text, 'source');

  const [result] = geminiEvents({ type: 'result', status: 'success', response: 'Final answer' }, state);
  assert.equal(result.message.text, 'Final answer');
  assert.equal(state.resultReceived, true);
});

it('surfaces fatal Gemini stream errors and rejects missing session metadata', () => {
  const state = { assistantText: new Map(), resultReceived: false };
  assert.throws(() => geminiEvents({ type: 'init' }, state), /session ID/);
  assert.throws(() => geminiEvents({ type: 'error', severity: 'error', message: 'Provider unavailable' }, state), /Provider unavailable/);
  assert.throws(() => geminiEvents({ type: 'result', status: 'failed' }, state), /turn failed/);
});
