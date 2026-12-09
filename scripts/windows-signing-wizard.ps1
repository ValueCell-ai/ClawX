param(
    [Parameter(Mandatory)][string]$InstallerSha256,
    [Parameter(Mandatory)][string]$ReportDirectory,
    [Parameter(Mandatory)][string]$StopFile,
    [int]$TimeoutSeconds = 420
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Installer UI acceptance is restricted to disposable GitHub-hosted runners.'
}
$root = [IO.Path]::GetFullPath($ReportDirectory)
$temporaryRoot = [IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\') + '\'
if (-not $root.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid acceptance report directory.' }
New-Item -ItemType Directory -Path $root -Force | Out-Null
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class ClawXWizardWindows {
  public delegate bool Callback(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Callback f, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, Callback f, IntPtr p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public static string Text(IntPtr h) { var s=new StringBuilder(2048); GetWindowText(h,s,s.Capacity); return s.ToString(); }
  public static string Class(IntPtr h) { var s=new StringBuilder(256); GetClassName(h,s,s.Capacity); return s.ToString(); }
  public static IntPtr[] Windows() { var a=new List<IntPtr>(); EnumWindows((h,p)=>{a.Add(h);return true;},IntPtr.Zero);return a.ToArray(); }
  public static IntPtr[] Children(IntPtr h) { var a=new List<IntPtr>(); EnumChildWindows(h,(c,p)=>{a.Add(c);return true;},IntPtr.Zero);return a.ToArray(); }
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h,out p);return p; }
}
'@
$validated = @{}
$lastClick = @{}
$deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
$events = Join-Path $root 'wizard-events.jsonl'
while ([DateTime]::UtcNow -lt $deadline -and -not (Test-Path -LiteralPath $StopFile)) {
    foreach ($window in [ClawXWizardWindows]::Windows()) {
        if (-not [ClawXWizardWindows]::IsWindowVisible($window) -or [ClawXWizardWindows]::Class($window) -ne '#32770') { continue }
        $processId = [ClawXWizardWindows]::Pid($window)
        if (-not $validated.ContainsKey($processId)) {
            $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
            $executable = if ($process) { $process.Path } else { '' }
            if (-not $executable -or -not (Test-Path -LiteralPath $executable)) { continue }
            $allowed = $executable.StartsWith($env:RUNNER_TEMP, [StringComparison]::OrdinalIgnoreCase) -or
                $executable.StartsWith($env:TEMP, [StringComparison]::OrdinalIgnoreCase) -or
                $executable.StartsWith((Join-Path $env:LOCALAPPDATA 'clawx-updater'), [StringComparison]::OrdinalIgnoreCase)
            if (-not $allowed -or (Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash -ine $InstallerSha256) { continue }
            $validated[$processId] = $executable
        }
        foreach ($button in [ClawXWizardWindows]::Children($window)) {
            if ([ClawXWizardWindows]::Class($button) -ne 'Button' -or
                -not [ClawXWizardWindows]::IsWindowVisible($button) -or
                -not [ClawXWizardWindows]::IsWindowEnabled($button)) { continue }
            $text = [ClawXWizardWindows]::Text($button).Replace('&','').Trim()
            if ($text -notin @('Next >','I Agree','Install','Finish')) { continue }
            $key = "$processId/$text"
            if ($lastClick.ContainsKey($key) -and ([DateTime]::UtcNow - $lastClick[$key]).TotalSeconds -lt 2) { continue }
            [void][ClawXWizardWindows]::SetForegroundWindow($window)
            [ordered]@{at=[DateTime]::UtcNow.ToString('o'); processId=$processId; executable=$validated[$processId]; title=[ClawXWizardWindows]::Text($window); button=$text} |
                ConvertTo-Json -Compress | Add-Content -LiteralPath $events -Encoding utf8
            [void][ClawXWizardWindows]::SendMessage($button, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
            $lastClick[$key] = [DateTime]::UtcNow
            break
        }
    }
    Start-Sleep -Milliseconds 500
}
if (-not (Test-Path -LiteralPath $StopFile)) { throw 'Timed out waiting for the NSIS update wizard.' }
