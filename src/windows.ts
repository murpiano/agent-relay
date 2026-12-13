import { t } from './i18n';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function powerShell(script: string): Promise<string> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', encoded], {
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true
  });
  return stdout.trim();
}

async function toWindowsPath(file: string): Promise<string> {
  if (process.platform === 'win32') return file;
  const { stdout } = await execFileAsync('wslpath', ['-w', file]);
  return stdout.trim();
}

async function toHostPaths(windowsPaths: unknown): Promise<string[]> {
  if (!Array.isArray(windowsPaths) || !windowsPaths.every(file => typeof file === 'string')) {
    throw new Error('Windows returned invalid file paths.');
  }
  if (process.platform === 'win32') return windowsPaths;
  return Promise.all(windowsPaths.map(async windowsPath => {
    const { stdout } = await execFileAsync('wslpath', ['-u', windowsPath]);
    return stdout.trim();
  }));
}

export const isWindowsDesktop = (): boolean => process.platform === 'win32' || !!process.env.WSL_DISTRO_NAME || !!process.env.WSL_INTEROP;

export async function pickWindowsFiles(initialDirectory: string): Promise<string[]> {
  const windowsDirectory = await toWindowsPath(initialDirectory);
  const script = `
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CodexWindow {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
$screen = [System.Windows.Forms.Screen]::FromHandle([CodexWindow]::GetForegroundWindow())
$bounds = $screen.WorkingArea
$owner = New-Object System.Windows.Forms.Form
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$left = $bounds.Left + [int](($bounds.Width - 600) / 2)
$top = $bounds.Top + [int](($bounds.Height - 400) / 2)
$owner.SetBounds($left, $top, 600, 400)
$owner.ShowInTaskbar = $false
$owner.TopMost = $true
$owner.Opacity = 0
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = '${t('ui.add_files').replace(/'/g, "''")}'
$dialog.Filter = 'All files (*.*)|*.*'
$dialog.Multiselect = $true
$dialog.CheckFileExists = $true
$dialog.RestoreDirectory = $true
$dialog.InitialDirectory = '${windowsDirectory.replace(/'/g, "''")}'
try {
  $owner.Show()
  $result = $dialog.ShowDialog($owner)
  [string[]]$files = @()
  if ($result -eq [System.Windows.Forms.DialogResult]::OK) { $files = $dialog.FileNames }
  [Console]::WriteLine((ConvertTo-Json -InputObject $files -Compress))
} finally {
  $dialog.Dispose()
  $owner.Dispose()
}`;
  return toHostPaths(JSON.parse(await powerShell(script)));
}

export async function clipboardWindowsFiles(): Promise<string[]> {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[string[]]$files = @()
if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
  foreach ($file in [System.Windows.Forms.Clipboard]::GetFileDropList()) { $files += [string]$file }
}
[Console]::WriteLine((ConvertTo-Json -InputObject $files -Compress))`;
  return toHostPaths(JSON.parse(await powerShell(script)));
}

/** Normalize Explorer paths on the extension host, including Windows -> WSL. */
export async function attachmentPaths(paths: string[]): Promise<string[]> {
  return Promise.all(paths.map(async file => {
    const normalized = /^\/[a-z]:[\\/]/i.test(file) ? file.slice(1) : file.startsWith('//') ? file.replace(/\//g, '\\') : file;
    if (/^[a-z]:[\\/]/i.test(normalized) || normalized.startsWith('\\\\')) return (await toHostPaths([normalized]))[0];
    return file;
  }));
}
