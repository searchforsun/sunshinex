/** cli 传输命令拼装单点（spec §3.3 prompt 投递约定）：command 与每个 arg 逐个 shellQuote（quote 单点
 *  src/shellquote.ts），占位符按条目 args 模板替换——`{prompt}` = argv 投递（占位处替换并整体单引号
 *  转义）、`{promptFile}` = 临时简报文件路径替换（文件由调用方先写后传路径）、两者皆无 = stdin 投递
 *  （stdin=prompt 原文，命令行零 prompt 足迹）。纯函数无 IO：占位探测与文件落盘归 runner，本文件只管
 *  命令串形态，单测直接钉 quote 形态。 */
import type { ExternalAgentSpec } from '../../../config/external-agents';
import { shellQuote } from '../../../shellquote';

export function buildCliCommand(spec: ExternalAgentSpec, prompt: string, promptFile?: string): { cmd: string; stdin?: string } {
  const parts: string[] = [shellQuote(spec.command)];
  let stdin: string | undefined = prompt;
  for (const arg of spec.args) {
    if (promptFile !== undefined && arg.includes('{promptFile}')) {
      parts.push(arg.split('{promptFile}').join(shellQuote(promptFile)));
      stdin = undefined;
    } else if (arg.includes('{prompt}')) {
      parts.push(arg.split('{prompt}').join(shellQuote(prompt)));
      stdin = undefined;
    } else {
      parts.push(shellQuote(arg));
    }
  }
  return { cmd: parts.join(' '), stdin };
}
