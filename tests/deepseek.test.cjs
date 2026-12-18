const { it } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, writeFile, readFile, mkdir, rm } = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const vm = require('node:vm');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const moduleExports = {};
const req = createRequire(path.join(__dirname, '../dist/deepseek.js'));
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/deepseek.js'), 'utf8'), { exports: moduleExports, Buffer, TextDecoder, AbortSignal, Blob, FormData, fetch,
  require: name => name === './i18n' ? { t: (key, values) => key + JSON.stringify(values || {}) } : req(name) });
const { runDeepSeek } = moduleExports;

async function serverFor(handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}
function request(cwd, files = [], approve = true) {
  return { cwd, files, prompt: 'Inspect and edit', history: [], signal: new AbortController().signal,
    requestPermission: async () => ({ behavior: approve ? 'allow' : 'deny' }) };
}
it('DeepSeek reads workspace files, rejects outside paths, and edits only after approval', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'relay-deepseek-'));
  await writeFile(path.join(root, 'app.txt'), 'old value');
  await writeFile(path.join(root, '.env'), 'SECRET=hidden');
  let turn = 0, last;
  const api = await serverFor(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    last = JSON.parse(raw);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(turn++ === 0 ? { choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [
      { id: 'read', type: 'function', function: { name: 'read_file', arguments: '{"path":"app.txt"}' } },
      { id: 'outside', type: 'function', function: { name: 'read_file', arguments: '{"path":"../outside.txt"}' } },
      { id: 'private', type: 'function', function: { name: 'read_file', arguments: '{"path":".env"}' } },
      { id: 'edit', type: 'function', function: { name: 'edit_file', arguments: '{"path":"app.txt","old_text":"old","new_text":"new"}' } }
    ] } }] } : { choices: [{ finish_reason: 'stop', message: { content: 'Updated app.txt' } }] }));
  });
  try {
    const events = []; for await (const event of runDeepSeek(request(root), 'deepseek-flash', 'key', api.url)) events.push(event);
    assert.equal(events.at(-1).type, 'done');
    assert.equal(await readFile(path.join(root, 'app.txt'), 'utf8'), 'new value');
    assert.deepEqual(last.messages.filter(item => item.role === 'tool').map(item => item.tool_call_id), ['read', 'outside', 'private', 'edit']);
    assert.match(last.messages.find(item => item.tool_call_id === 'read').content, /old value/);
    assert.match(last.messages.find(item => item.tool_call_id === 'outside').content, /outside the workspace/);
    assert.match(last.messages.find(item => item.tool_call_id === 'private').content, /Private or generated path/);
    assert.equal(last.messages.find(item => item.tool_call_id === 'edit').content, 'Updated app.txt');
    assert.equal(last.thinking.type, 'disabled');
    assert.match(last.messages[0].content, /DeepSeek API connection.*model ID deepseek-flash/);
  } finally { await api.close(); await rm(root, { recursive: true, force: true }); }
});
it('DeepSeek keeps denied edits unchanged and uploads a PDF while embedding an image', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'relay-deepseek-'));
  await writeFile(path.join(root, 'app.txt'), 'old');
  await writeFile(path.join(root, 'photo.png'), Buffer.from([137,80,78,71,13,10,26,10]));
  await writeFile(path.join(root, 'notes.pdf'), '%PDF-1.4 test');
  let turn = 0, uploaded = false, first;
  const api = await serverFor(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/files') { uploaded = raw.includes('rich_layout_recognition') && raw.includes('notes.pdf'); res.end(JSON.stringify({ id: 'file-api-test' })); return; }
    const body = JSON.parse(raw); if (!first) first = body;
    res.end(JSON.stringify(turn++ === 0 ? { choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [
      { id: 'edit', type: 'function', function: { name: 'edit_file', arguments: '{"path":"app.txt","old_text":"old","new_text":"new"}' } }
    ] } }] } : { choices: [{ finish_reason: 'stop', message: { content: 'No change' } }] }));
  });
  try {
    const files = [{ path: path.join(root, 'photo.png'), name: 'photo.png', image: true }, { path: path.join(root, 'notes.pdf'), name: 'notes.pdf' }];
    const events = []; for await (const event of runDeepSeek(request(root, files, false), 'deepseek-flash', 'key', api.url)) events.push(event);
    assert.equal(events.at(-1).type, 'done'); assert.equal(await readFile(path.join(root, 'app.txt'), 'utf8'), 'old');
    assert.ok(uploaded); assert.equal(first.messages.at(-1).content[1].type, 'image_url');
    assert.equal(first.messages.at(-1).content[2].file_id, 'file-api-test');
  } finally { await api.close(); await rm(root, { recursive: true, force: true }); }
});
it('DeepSeek runs a command only after approval', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'relay-deepseek-'));
  let turn = 0, last;
  const api = await serverFor(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    last = JSON.parse(raw); res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(turn++ === 0 ? { choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [
      { id: 'command', type: 'function', function: { name: 'run_command', arguments: '{"command":"printf command-ok"}' } }
    ] } }] } : { choices: [{ finish_reason: 'stop', message: { content: 'Done' } }] }));
  });
  try {
    for await (const event of runDeepSeek(request(root, [], true), 'deepseek-flash', 'key', api.url)) assert.ok(event);
    assert.match(last.messages.find(item => item.tool_call_id === 'command').content, /command-ok/);
    turn = 0;
    for await (const event of runDeepSeek(request(root, [], false), 'deepseek-flash', 'key', api.url)) assert.ok(event);
    assert.match(last.messages.find(item => item.tool_call_id === 'command').content, /Denied by user/);
  } finally { await api.close(); await rm(root, { recursive: true, force: true }); }
});
it('DeepSeek sends selected reasoning effort, preserves reasoning with tools, and reports context usage', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'relay-deepseek-'));
  let turn = 0, second;
  const api = await serverFor(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (turn++) second = body;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(turn === 1 ? { usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 25 },
      choices: [{ finish_reason: 'tool_calls', message: { content: null, reasoning_content: 'private reasoning', tool_calls: [
        { id: 'list', type: 'function', function: { name: 'list_files', arguments: '{}' } }
      ] } }] } : { usage: { prompt_tokens: 150, completion_tokens: 30, prompt_cache_hit_tokens: 50 },
      choices: [{ finish_reason: 'stop', message: { content: 'Done', reasoning_content: 'more private reasoning' } }] }));
  });
  try {
    const events = []; for await (const event of runDeepSeek({ ...request(root), effort: 'max' }, 'deepseek-v4-pro', 'key', api.url)) events.push(event);
    assert.equal(second.model, 'deepseek-v4-pro');
    assert.equal(second.reasoning_effort, 'max');
    assert.equal(second.thinking.type, 'enabled');
    assert.equal(second.messages.find(item => item.role === 'assistant').reasoning_content, 'private reasoning');
    assert.equal(events.filter(event => event.type === 'usage').at(-1).inputTokens, 150);
    assert.equal(events.filter(event => event.type === 'usage').at(-1).contextWindow, 1048576);
    assert.equal(events.find(event => event.type === 'message' && event.message.kind === 'assistant').message.reasoningContent, 'more private reasoning');
  } finally { await api.close(); await rm(root, { recursive: true, force: true }); }
});
it('DeepSeek Pro rejects image history before sending a request', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'relay-deepseek-'));
  try {
    await assert.rejects(async () => {
      for await (const event of runDeepSeek({ ...request(root), history: [{ kind: 'user', text: 'Image', files: [{ name: 'photo.png', path: path.join(root, 'photo.png') }] }] },
        'deepseek-v4-pro', 'key', 'http://127.0.0.1:1')) assert.ok(event);
    }, /deepseek_images_flash_only/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
it('answers connection identity from the adapter and omits old identity claims from later context', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'relay-deepseek-'));
  let requests = 0, body;
  const api = await serverFor(async (req, res) => {
    requests++; let raw = ''; for await (const chunk of req) raw += chunk;
    body = JSON.parse(raw); res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'Ready' } }] }));
  });
  try {
    const history = [{ kind: 'user', text: 'кто ты' }, { kind: 'assistant', phase: 'final_answer', text: 'I am another provider' }];
    const identity = []; for await (const event of runDeepSeek({ ...request(root), prompt: 'давай ещё раз. что ты за агент', history }, 'deepseek-flash', 'key', api.url)) identity.push(event);
    assert.equal(requests, 0); assert.match(identity[0].message.text, /ui.deepseek_identity/); assert.match(identity[0].message.text, /deepseek-flash/);
    for await (const event of runDeepSeek({ ...request(root), prompt: 'Explain the project', history }, 'deepseek-flash', 'key', api.url)) assert.ok(event);
    assert.equal(requests, 1); assert.equal(body.messages.length, 2);
    assert.match(body.messages[0].content, /adapter in this repository is the code that sent this request/);
  } finally { await api.close(); await rm(root, { recursive: true, force: true }); }
});
it('DeepSeek finishes long tool runs with an answer instead of a step-limit error', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'relay-deepseek-'));
  await writeFile(path.join(root, 'app.txt'), 'project content');
  const bodies = [];
  const api = await serverFor(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); bodies.push(body);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body.tool_choice === 'none'
      ? { choices: [{ finish_reason: 'stop', message: { content: 'Work remains; continue in a new turn.' } }] }
      : { choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [
          { id: String(bodies.length), type: 'function', function: { name: 'read_file', arguments: '{"path":"app.txt"}' } }
        ] } }] }));
  });
  try {
    const events = [];
    for await (const event of runDeepSeek(request(root), 'deepseek-flash', 'key', api.url)) events.push(event);
    assert.equal(bodies.length, 49);
    assert.equal(bodies[16].tool_choice, 'auto');
    assert.equal(bodies.at(-1).tool_choice, 'none');
    assert.equal(bodies.at(-1).messages.filter(message => message.role === 'tool').length, 48);
    assert.match(bodies.at(-1).messages.at(-1).content, /tool budget/);
    assert.equal(events.at(-2).message.text, 'Work remains; continue in a new turn.');
    assert.equal(events.at(-1).type, 'done');
  } finally { await api.close(); await rm(root, { recursive: true, force: true }); }
});
