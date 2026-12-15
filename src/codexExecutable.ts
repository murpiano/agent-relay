import { access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import * as path from 'node:path';

export async function resolveCodexExecutable(configured: string, extensionPath?: string,
  platform = process.platform, arch = process.arch): Promise<string> {
  if (configured !== 'codex' || !extensionPath) return configured;
  const target = platform === 'win32' ? 'windows' : platform;
  const cpu = arch === 'x64' ? 'x86_64' : arch === 'arm64' ? 'aarch64' : arch;
  const binary = path.join(extensionPath, 'bin', `${target}-${cpu}`, platform === 'win32' ? 'codex.exe' : 'codex');
  try { await access(binary, platform === 'win32' ? constants.F_OK : constants.X_OK); return binary; }
  catch { return configured; }
}

export async function verifyCodexCwd(cwd: string): Promise<void> {
  if (!(await stat(cwd).catch(() => undefined))?.isDirectory()) {
    throw new Error(`Codex working directory does not exist: ${cwd}`);
  }
}

// A historical session path may no longer exist. This only selects the helper
// process directory; it does not recreate or rewrite the original project.
export async function availableCodexCwd(...candidates: string[]): Promise<string> {
  for (const candidate of candidates) if (candidate && (await stat(candidate).catch(() => undefined))?.isDirectory()) return candidate;
  throw new Error('No existing directory is available for Codex.');
}
