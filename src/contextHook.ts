import { NativeContext, ContextProvider, HookInput } from './nativeContext';

export async function runHook(root: string, provider: ContextProvider, input: HookInput): Promise<Record<string, unknown>> {
  return new NativeContext(root).hook(provider, input);
}
if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    input += chunk;
    if (Buffer.byteLength(input) > 8 * 1024 * 1024) { process.stderr.write('Shared context hook input exceeds 8 MB.'); process.exit(2); }
  });
  process.stdin.on('end', () => void (async () => {
    const [root, provider] = process.argv.slice(2);
    if (!root || !['codex', 'claude'].includes(provider)) throw new Error('Invalid shared context hook configuration.');
    const result = await runHook(root, provider as ContextProvider, JSON.parse(input));
    process.stdout.write(JSON.stringify(result));
  })().catch(error => { const message = 'Shared context failed: ' + String(error);
    let event: string | undefined; try { event = JSON.parse(input).hook_event_name; } catch {}
    if (event === 'UserPromptSubmit') { process.stderr.write(message); process.exitCode = 2; }
    else { process.stdout.write(JSON.stringify({ systemMessage: message })); process.exitCode = 0; } }));
}
