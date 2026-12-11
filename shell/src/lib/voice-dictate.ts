import { spawn } from 'node:child_process';

/**
 * Windows 语音键入唤起(2026-12-05 桌面实时听写,方案①):发 Win+H 系统热键,Windows 语音
 * 键入面板直接往焦点输入框逐字打字——零配置(无密钥/无模型/无下载)、实时(逐字上屏)、
 * 文本走正常键入链路(令牌守卫/高亮天然兼容)。面板由系统管理(静音自动收束),壳层只负责
 * 唤起。user32.keybd_event 合成 Win 和弦(LWIN↓ H↓ H↑ LWIN↑);PowerShell Add-Type 一次性
 * 编译(每击 ~0.5-1s 启动延迟,面板出现前有短暂空窗,可接受)。
 * 仅 Windows;Win10 老版走旧语音条需联网,Win11 语音键入开箱即用。
 */

const PS_SCRIPT = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SxVoiceDictate {
  [DllImport("user32.dll", SetLastError = false)]
  private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void WinH() {
    const byte VK_LWIN = 0x5B;
    const byte VK_H = 0x48;
    const uint KEYUP = 0x0002;
    keybd_event(VK_LWIN, 0, 0, UIntPtr.Zero);
    keybd_event(VK_H, 0, 0, UIntPtr.Zero);
    keybd_event(VK_H, 0, KEYUP, UIntPtr.Zero);
    keybd_event(VK_LWIN, 0, KEYUP, UIntPtr.Zero);
  }
}
'@
[SxVoiceDictate]::WinH()
`;

/** 发 Win+H(点击语音钮后由 main IPC 调;窗口前台性由调用序保证——渲染层先聚焦输入框,
 *  用户刚点击过壳窗即前台)。spawn 即忘:编译+发键在子进程,失败只留 stderr 日志不 UI 报错 */
export function sendWinH(): void {
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_SCRIPT],
    { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
  );
  child.stderr?.on('data', (chunk: Buffer) => {
    console.error('[voice-dictate]', chunk.toString().trim());
  });
  child.on('error', (err) => {
    console.error('[voice-dictate] spawn failed:', err.message);
  });
}
