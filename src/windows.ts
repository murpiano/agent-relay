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
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public sealed class AgentRelayPickerOwner : IWin32Window {
  [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  private delegate bool EnumWindow(IntPtr window, IntPtr parameter);
  [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint thread, EnumWindow callback, IntPtr parameter);
  [DllImport("user32.dll")] private static extern int GetClassName(IntPtr window, StringBuilder name, int count);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
  public IntPtr Handle { get; private set; }
  public AgentRelayPickerOwner() {
    var window = GetForegroundWindow();
    uint process; GetWindowThreadProcessId(window, out process);
    try { if (Process.GetProcessById((int)process).ProcessName.StartsWith("Code", StringComparison.OrdinalIgnoreCase)) Handle = window; }
    catch (ArgumentException) { }
  }
  public static Timer KeepPickerVisible() {
    var timer = new Timer { Interval = 100 };
    timer.Tick += (sender, args) => EnumThreadWindows(GetCurrentThreadId(), (window, parameter) => {
      var name = new StringBuilder(64); GetClassName(window, name, name.Capacity);
      if (name.ToString() != "#32770" || !IsWindowVisible(window)) return true;
      // WSL-launched processes may be denied foreground activation. Topmost
      // still makes this picker visible; touch only our own modal dialog.
      SetWindowPos(window, new IntPtr(-1), 0, 0, 0, 0, 0x0043);
      SetForegroundWindow(window); timer.Stop(); return false;
    }, IntPtr.Zero);
    timer.Start(); return timer;
  }
}
'@ -ReferencedAssemblies System.Windows.Forms
# Own the dialog with the actual originating editor, never an invisible Form.
$owner = New-Object AgentRelayPickerOwner
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = '${t('ui.add_files').replace(/'/g, "''")}'
$dialog.Filter = 'All files (*.*)|*.*'
$dialog.Multiselect = $true
$dialog.CheckFileExists = $true
$dialog.RestoreDirectory = $true
$initialDirectory = '${windowsDirectory.replace(/'/g, "''")}'
# Windows Shell can block before displaying a dialog while resolving a WSL UNC.
# Start on the local Windows disk; users can still navigate to WSL explicitly.
if ($initialDirectory -like '*wsl.localhost*' -or $initialDirectory -like '*wsl$*') {
  $initialDirectory = [Environment]::GetFolderPath('UserProfile')
  $downloads = Join-Path $initialDirectory 'Downloads'
  if (Test-Path -LiteralPath $downloads -PathType Container) { $initialDirectory = $downloads }
}
$dialog.InitialDirectory = $initialDirectory
$visibilityTimer = [AgentRelayPickerOwner]::KeepPickerVisible()
try {
  $result = if ($owner.Handle -ne [IntPtr]::Zero) { $dialog.ShowDialog($owner) } else { $dialog.ShowDialog() }
  [string[]]$files = @()
  if ($result -eq [System.Windows.Forms.DialogResult]::OK) { $files = $dialog.FileNames }
  [Console]::WriteLine((ConvertTo-Json -InputObject $files -Compress))
} finally {
  $visibilityTimer.Dispose()
  $dialog.Dispose()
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

/** Explorer-compatible file clipboard. No text fallback and no file copies. */
export async function copyWindowsFiles(files: string[]): Promise<void> {
  if (!files.length) return;
  const paths = await Promise.all([...new Set(files)].map(toWindowsPath));
  const payload = Buffer.from(JSON.stringify(paths), 'utf8').toString('base64');
  await powerShell(`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$paths = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payload}')))
$list = New-Object System.Collections.Specialized.StringCollection
foreach ($file in $paths) {
  if (-not [IO.File]::Exists($file)) { throw "Selected file is no longer available: $file" }
  [void]$list.Add($file)
}
$data = New-Object System.Windows.Forms.DataObject
$data.SetFileDropList($list)
[System.Windows.Forms.Clipboard]::SetDataObject($data, $true, 10, 100)
$actual = [System.Windows.Forms.Clipboard]::GetFileDropList()
if ($actual.Count -ne $list.Count) { throw 'File clipboard verification failed.' }
for ($i = 0; $i -lt $list.Count; $i++) {
  if ($actual[$i] -cne $list[$i]) { throw 'File clipboard changed during copying.' }
}
`);
}
