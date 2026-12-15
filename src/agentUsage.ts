import { claudeSdk } from './claude';
import { claudeUsage, Usage } from './usage';
export async function readClaudeUsage(cwd: string, executable: string): Promise<Usage> {
  const sdk = await claudeSdk();
  const abort = new AbortController();
  let release!: () => void;
  const parked = new Promise<void>(resolve => { release = resolve; });
  const input = async function* () { await parked; };
  const query = sdk.query({ prompt: input(), options: { cwd, pathToClaudeCodeExecutable: executable, abortController: abort,
    persistSession: false, settingsDelivery: 'argv', settingSources: ['user'], settings: { disableAllHooks: true }, strictMcpConfig: true, mcpServers: {} } });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (typeof query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET !== 'function') return {};
    return claudeUsage(await Promise.race([query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Usage timeout')), 12000); })]));
  } finally { clearTimeout(timer); abort.abort(); release(); query.close(); }
}
