# Sends real system keystrokes, only while the window whose title starts with
# -Title is in front. One command per line on stdin, one answer line:
#   front                 "ok" or "other"
#   activate              brings the window to the front, then as front
#   keys <vk>[+<vk>...]   presses them in order, lets go in reverse ("other": nothing sent)
#   hold <vk> <ms>        holds one key down
param([Parameter(Mandatory)][string]$Title)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Keys {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  public static string Front() { var s = new StringBuilder(512); GetWindowText(GetForegroundWindow(), s, 512); return s.ToString(); }
  public static void Down(byte vk) { keybd_event(vk, (byte)MapVirtualKey(vk, 0), 0u, UIntPtr.Zero); }
  public static void Up(byte vk) { keybd_event(vk, (byte)MapVirtualKey(vk, 0), 2u, UIntPtr.Zero); }
}
'@
$shell = New-Object -ComObject WScript.Shell
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $parts = $line.Trim().Split(' ')
  $front = [Keys]::Front().StartsWith($Title)
  switch ($parts[0]) {
    'activate' {
      if (-not $front) { [void]$shell.AppActivate($Title); Start-Sleep -Milliseconds 300; $front = [Keys]::Front().StartsWith($Title) }
      $r = if ($front) { 'ok' } else { 'other' }
    }
    'front' { $r = if ($front) { 'ok' } else { 'other' } }
    'keys' {
      if (-not $front) { $r = 'other'; break }
      $vks = $parts[1].Split('+') | ForEach-Object { [byte][Convert]::ToInt32($_, 16) }
      foreach ($k in $vks) { [Keys]::Down($k); Start-Sleep -Milliseconds 40 }
      [array]::Reverse($vks)
      foreach ($k in $vks) { [Keys]::Up($k); Start-Sleep -Milliseconds 40 }
      $r = 'ok'
    }
    'hold' {
      if (-not $front) { $r = 'other'; break }
      $k = [byte][Convert]::ToInt32($parts[1], 16)
      [Keys]::Down($k); Start-Sleep -Milliseconds ([int]$parts[2]); [Keys]::Up($k)
      $r = 'ok'
    }
    default { $r = 'unknown' }
  }
  [Console]::Out.WriteLine($r)
}
