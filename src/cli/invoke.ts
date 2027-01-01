import { EFFORT_ORDER } from '../model/adapter';
import { SUPPORTED_LANGUAGES, isLanguage, msg } from '../i18n';
import { flagList } from '../entry-shared';
import type { CliArgs } from '../entry-shared';
import { isPathForm } from './dir-arg';

/** 可重复 flag 清单：出现多次不覆盖、依次收集为数组（--add-dir；mcp/external-agents 族的 --arg/--env/--header/--disabled-tool/--probe-arg；channels 族的 --allow-user-id/--allow-chat-id 同为多值旗） */
const REPEATABLE_FLAGS = new Set(['add-dir', 'arg', 'env', 'header', 'disabled-tool', 'probe-arg', 'allow-user-id', 'allow-chat-id']);

export function parseArgs(argv: string[]): CliArgs {
  const flags: Record<string, string | boolean | string[]> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq === -1 ? a.slice(2) : a.slice(2, eq);
      let value: string | boolean;
      if (eq !== -1) {
        value = a.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        value = argv[i + 1];
        i++;
      } else {
        value = true;
      }
      if (REPEATABLE_FLAGS.has(key) && typeof value === 'string') {
        // 归一追加（flagList 单点）：boolean（裸 flag 误用形态）回退空集后收集，避免对 boolean 直接迭代
        const list = flagList(flags, key);
        flags[key] = [...list, value];
      } else {
        flags[key] = value;
      }
    } else if (/^-[a-zA-Z]$/.test(a)) {
      // 单字符短旗（-h / -v）：等价长旗布尔形态；多字符/取值短旗不在此列，落 positional 走既有报错
      flags[a.slice(1)] = true;
    } else {
      positional.push(a);
    }
  }
  // 裸命令兜底：`sunshinex`（无任何参数）落到空命令，由 resolveInvocation 归一为 tui（当前工作区启动）
  return { command: positional.shift() ?? '', positional, flags };
}

/** 已知子命令清单：首个 positional 命中其一按子命令分发（tui 为内部派发键、非用户子命令） */
const COMMANDS = ['selfcheck', 'run', 'pipeline', 'serve', 'skills', 'kb-index', 'plugins', 'mcp', 'agents', 'providers', 'settings', 'prompts', 'rules', 'permissions', 'teams', 'voice-models', 'external-agents', 'channels', 'sunx', 'projects', 'remote-hosts', 'paths', 'expose', 'i18n', 'help'];

/**
 * 调用形态归一（规格 §6.2）：裸命令（无位置参数）= 当前工作区 TUI；已知子命令原样透传；
 * 路径形态首个 positional = 指定目录 TUI；其余裸词报 unrecognized（main 据此 stderr 透出并退出非零）。
 */
export function resolveInvocation(args: CliArgs): CliArgs {
  if (args.command === '') return { ...args, command: 'tui' };
  if (COMMANDS.includes(args.command)) return args;
  if (isPathForm(args.command)) return { command: 'tui', positional: [args.command, ...args.positional], flags: args.flags };
  return { ...args, command: 'unrecognized' };
}

/** CLI 帮助（运行期求值：语言随 --language 设定；词库单键 cli.usage.text，--language 行以
 *  {languages} 占位符参数化——注册表驱动，新增语言注册进 LOCALES 即自动更新该行）——导出供 USAGE 断言用例消费 */
export function usageText(): string {
  return msg('cli.usage.text', { languages: SUPPORTED_LANGUAGES.join('|') });
}

/** 会话参数旗的消费命令面（空串=resolveInvocation 前直调形态，tui 为裸命令归一态）：
 *  仅这些命令按会话白名单校验 --mode/--model/--tier/--effort；catalog 命令族的同名旗标是资源旗标
 *  （prompts set 的 --mode=append|replace、voice-models 的 --model=<id> 与 --mode=stream|batch、
 *  agents add 的 --model/--effort 等），归各自子命令解析面 */
const SESSION_FLAG_COMMANDS = new Set(['', 'tui', 'run', 'pipeline', 'serve']);

/** 用户显式传入的 flag 值合法性单点校验（环境变量兜底形态不在此列，保持既有回退语义）：非法值 fail-fast 报错退出，
 *  杜绝静默回落缺省（如 --mode=dontask 回落 manual 后审批行为与预期不符且无任何提示）；报错随附 help 指引 */
export function assertValidFlagValues(args: CliArgs): void {
  const invalid: string[] = [];
  const single = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
  const sessionCommand = SESSION_FLAG_COMMANDS.has(args.command);
  const mode = single(args.flags.mode);
  if (mode !== undefined && sessionCommand && mode !== 'read-only' && mode !== 'acceptEdits' && mode !== 'full-access')
    invalid.push(`--mode=${mode}(旧值 manual/dontAsk/plan 已退役:manual→acceptEdits、dontAsk→full-access、plan 已退为流程标记)`);
  const language = single(args.flags.language);
  if (language !== undefined && !isLanguage(language)) invalid.push(`--language=${language}`);
  // --model 白名单对齐 buildModel 消费面（runtime.ts：openai|scripted|stub，缺省 openai）——
  // 非法值（如 --model=typo）此前静默按 openai 装配，违背本函数自立的 fail-fast 纪律（J9a）
  const model = single(args.flags.model);
  if (model !== undefined && sessionCommand && model !== 'openai' && model !== 'scripted' && model !== 'stub') invalid.push(`--model=${model}`);
  const tier = single(args.flags.tier);
  if (tier !== undefined && sessionCommand && tier !== 'small' && tier !== 'medium' && tier !== 'large') invalid.push(`--tier=${tier}`);
  const effort = single(args.flags.effort);
  if (effort !== undefined && sessionCommand && !(EFFORT_ORDER as readonly string[]).includes(effort.trim().toLowerCase())) invalid.push(`--effort=${effort}`);
  if (invalid.length > 0) {
    throw new Error(msg('cli.error.invalidFlag', { keys: invalid.join(', ') }));
  }
}
