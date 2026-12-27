const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
function fixture(vscode = {}) {
  const exports = {}, filename = path.join(__dirname, '../dist/cliAgents.js'), req = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { exports, process, Buffer, setTimeout, clearTimeout,
    require: name => name === 'vscode' ? vscode : name === './i18n' ? { t: (key, args) => key + JSON.stringify(args || {}) } : req(name) });
  return exports;
}
const request = extra => ({ prompt: 'Current $& {prompt}', cwd: os.tmpdir(), history: [{ kind: 'user', text: 'Old question' }, { kind: 'assistant', text: 'Answer', phase: 'final_answer' }, { kind: 'assistant', text: 'PRIVATE', phase: 'analysis' }], files: [{ path: '/tmp/attachment.txt' }], permissionMode: 'ask', signal: new AbortController().signal, requestPermission: async () => ({ behavior: 'allow' }), ...extra });
const connection = args => ({ id: 'cli-test', label: 'Test CLI', executable: process.execPath, args, enabled: true, models: [] });
async function collect(adapter, input) { const result = []; for await (const event of adapter.run(input)) result.push(event); return result; }
it('runs a real CLI with visible history and attachments on stdin only after approval', async () => {
  const cli = fixture(); let permission;
  const adapter = cli.createCliAdapter(connection(['-e', 'process.stdin.pipe(process.stdout)']));
  const events = await collect(adapter, request({ requestPermission: async (tool, input) => { permission = input; return { behavior: 'allow' }; } }));
  assert.equal(permission.executable, process.execPath);
  assert.match(events[0].message.text, /Old question/); assert.match(events[0].message.text, /Answer/);
  assert.match(events[0].message.text, /attachment.txt/); assert.doesNotMatch(events[0].message.text, /PRIVATE/);
  assert.equal(events.at(-1).type, 'done');
  await assert.rejects(collect(adapter, request({ requestPermission: async () => ({ behavior: 'deny' }) })), /cli_denied/);
});
it('passes prompt arguments literally without shell expansion and cleans temporary prompt files', async () => {
  const cli = fixture();
  const literal = await collect(cli.createCliAdapter(connection(['-e', 'console.log(process.argv[1])', '{prompt}'])), request());
  assert.match(literal[0].message.text, /Current \$& \{prompt\}/);
  const file = await collect(cli.createCliAdapter(connection(['-e', 'const fs=require("fs");console.log(process.argv[1]);console.log(fs.readFileSync(process.argv[1],"utf8"))', '{promptFile}'])), request());
  const filename = file[0].message.text.split('\n')[0]; assert.equal(fs.existsSync(filename), false);
  assert.match(file[0].message.text, /Old question/);
});
it('stops a running CLI, rejects missing executables and failures, and skips aborted or disabled runs', async () => {
  const cli = fixture(); const controller = new AbortController();
  const pending = collect(cli.createCliAdapter(connection(['-e', 'setInterval(()=>{},1000)'])), request({ signal: controller.signal }));
  setTimeout(() => controller.abort(), 150);
  assert.deepEqual(await pending, []);
  await assert.rejects(collect(cli.createCliAdapter({ ...connection([]), executable: '/nonexistent/agent-relay-test' }), request()), /cli_start_failed/);
  await assert.rejects(collect(cli.createCliAdapter(connection(['-e', 'process.exit(3)'])), request()), /cli_exit_failed/);
  await assert.rejects(collect(cli.createCliAdapter(connection([]), () => false), request()), /agent_unavailable/);
  assert.deepEqual(await collect(cli.createCliAdapter(connection([])), request({ signal: controller.signal })), []);
});
it('saves CLI configuration without launching it and preserves settings on cancellation', async () => {
  const saved = new Map(); let inputs = ['Kimi', 'kimi', '["--print"]'];
  const cli = fixture({ window: { showInputBox: async () => inputs.shift() } });
  cli.initializeCliAgents({ globalState: { get: (key, fallback) => saved.get(key) ?? fallback, update: async (key, value) => saved.set(key, value) } });
  await cli.configureCliConnection(undefined, 'kimi-cli');
  const [agent] = cli.cliConnections(); assert.equal(agent.executable, 'kimi');
  inputs = [undefined]; await cli.configureCliConnection(agent.id); assert.equal(cli.cliConnections().length, 1);
  await cli.updateCliConnection(agent.id, false); assert.equal(cli.cliConnections()[0].enabled, false);
  await cli.removeCliConnection(agent.id); assert.equal(cli.cliConnections().length, 0);
  assert.throws(() => cli.parseCliArguments('{"shell":true}'), /cli_args_invalid/);
});
