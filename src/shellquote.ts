/** POSIX 单引号转义单点（'…'\''…' 形态）：外部 agent 命令拼装与 taskboard 外部执行体同引。
 *  shell 决议本身交 sandbox 既有链；serve/remote-route 的 shq 属远端命令面独立形态，主仓引号
 *  收敛以本文件为准（远端面收敛另行评估）。 */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
