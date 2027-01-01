/** cli 传输命令拼装单点（spec §3.3 prompt 投递约定 + §5.7 续跑模板）：command 与每个 arg 逐个
 *  shellQuote（quote 单点 src/shellquote.ts），占位符按 args 模板替换——`{prompt}` = argv 投递
 *  （占位处替换并整体单引号转义）、`{promptFile}` = 临时简报文件路径替换（文件由调用方先写后传路径）、
 *  两者皆无 = stdin 投递（stdin=prompt 原文，命令行零 prompt 足迹）。续跑轮（resumeArgs 在场）换用
 *  resumeArgs 为完整 args 模板（首跑 args 整体让位，非追加），`{session}` 占位替换为已登记 session id，
 *  投递约定与首跑同一条逻辑。纯函数无 IO：占位探测与文件落盘归 runner，本文件只管命令串形态，单测直接
 *  钉 quote 形态。 */
import type { ExternalAgentSpec } from '../../../config/external-agents';
import { shellCommandPrefix, shellQuote } from '../../../shellquote';
import type { ShellDialect } from '../../../types';

export function buildCliCommand(spec: ExternalAgentSpec, prompt: string, promptFile?: string, resumeArgs?: string[], sessionId?: string, dialect: ShellDialect = 'posix'): { cmd: string; stdin?: string } {
  const q = (s: string): string => shellQuote(s, dialect);
  const parts: string[] = [q(spec.command)];
  let stdin: string | undefined = prompt;
  // 续跑轮模板换装（§5.7）：resumeArgs 为完整模板且经 validateResume 保证在册；sessionId 随模板在册同真
  const template = resumeArgs ?? spec.args;
  for (const arg of template) {
    if (promptFile !== undefined && arg.includes('{promptFile}')) {
      parts.push(arg.split('{promptFile}').join(q(promptFile)));
      stdin = undefined;
    } else if (arg.includes('{prompt}')) {
      parts.push(arg.split('{prompt}').join(q(prompt)));
      stdin = undefined;
    } else if (sessionId !== undefined && arg.includes('{session}')) {
      parts.push(arg.split('{session}').join(q(sessionId)));
    } else {
      parts.push(q(arg));
    }
  }
  return { cmd: shellCommandPrefix(dialect) + parts.join(' '), stdin };
}
