/**
 * 首方 CLI 安全放行判定（creator skills 会话内调用 sunshinex 配置/应用类命令）：
 * 单条简单命令 + 首方可执行名 + 白名单子命令三闸全过才 true。
 * read-only 档位不被本判定放宽——guard 只读闸门先于放行求值；deny 规则与底线亦先行。
 */
import * as path from 'node:path';
import { userConfigDir } from '../../config/env';
import { isWithin } from '../../paths';

/** 白名单子命令（配置类 + 应用类）；serve/run/pipeline/selfcheck/kb-index 与裸 sunshinex(TUI) 不在内 */
const SAFE_SUBCOMMANDS = new Set([
  'agents', 'teams', 'mcp', 'plugins', 'providers', 'voice-models', 'external-agents',
  'prompts', 'rules', 'permissions', 'skills', 'settings', 'sunx', 'projects', 'remote-hosts', 'channels', 'expose', 'paths', 'i18n',
]);

/** shell 控制/展开符：任何位置（含引号内）出现即拒——避免跨 shell 解析差异 */
const SHELL_META = /[;&|<>`$()%^!\r\n\x00]/;

/** 首方可执行名（裸名或位于 <userConfigDir>/bin 内） */
const CLI_EXECUTABLES = new Set(['sunshinex', 'sunshinex.cmd', 'sunshinex.exe']);

/** help/version 仅接受单独形态（作为第二 token 且无后续参数） */
const STANDALONE_FLAGS = new Set(['--help', '-h', '--version']);

export function isSafeCreatorCliCommand(specifier: string): boolean {
  if (typeof specifier !== 'string') return false;
  const cmd = specifier.trim();
  // 元字符/控制符在原始串上判（含首尾换行/回车/NUL；trim 只收空白）
  if (cmd === '' || SHELL_META.test(specifier)) return false;
  const tokens = cmd.split(/\s+/);
  if (!isFirstPartyExecutable(unquote(tokens[0] ?? ''))) return false;
  const sub = tokens[1];
  if (sub === undefined) return false;
  const subName = unquote(sub);
  if (STANDALONE_FLAGS.has(subName)) return tokens.length === 2;
  return SAFE_SUBCOMMANDS.has(subName);
}

function unquote(token: string): string {
  if (token.length < 2) return token;
  const head = token[0];
  const tail = token[token.length - 1];
  return (head === "'" && tail === "'") || (head === '"' && tail === '"') ? token.slice(1, -1) : token;
}

function isFirstPartyExecutable(token: string): boolean {
  if (token === '') return false;
  if (!token.includes('/') && !token.includes('\\')) return CLI_EXECUTABLES.has(token);
  const shimDir = path.resolve(path.join(userConfigDir(), 'bin'));
  const resolved = path.resolve(token);
  return isWithin(shimDir, resolved) && CLI_EXECUTABLES.has(path.basename(token));
}
