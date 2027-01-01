/** 按 shell 方言安全引用命令 token 的单点：POSIX 单引号（'…'\''…'）；PowerShell 单引号串
 *  （内部单引号翻倍，首个 token 还需前置调用运算符 &——见 shellCommandPrefix）；cmd 双引号串
 *  （内部双引号翻倍）。外置 agent 命令/探测与 taskboard 外部执行体同引；shell 决议本身交
 *  sandbox 既有链；serve/remote-route 的 shq 属远端命令面独立形态，主仓引号收敛以本文件为准。 */
import type { ShellDialect } from './types';

export function shellDialectOf(file: string): ShellDialect {
  const slash = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'));
  const base = file.slice(slash + 1).toLowerCase();
  if (base === 'pwsh' || base === 'pwsh.exe' || base === 'powershell' || base === 'powershell.exe') return 'powershell';
  if (base === 'cmd' || base === 'cmd.exe') return 'cmd';
  return 'posix';
}

export function shellQuote(s: string, dialect: ShellDialect = 'posix'): string {
  if (dialect === 'powershell') return `'${s.replace(/'/g, "''")}'`;
  if (dialect === 'cmd') return `"${s.replace(/"/g, '""')}"`;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** PowerShell 中带引号的 command 名会被解析为字符串表达式（ParserError）——首 token 前置 & 作命令调用 */
export function shellCommandPrefix(dialect: ShellDialect): string {
  return dialect === 'powershell' ? '& ' : '';
}

export function shellCommandLine(tokens: readonly string[], dialect: ShellDialect = 'posix'): string {
  return shellCommandPrefix(dialect) + tokens.map((sh) => shellQuote(sh, dialect)).join(' ');
}
