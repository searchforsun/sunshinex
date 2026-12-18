/** POSIX 单引号转义单点（'…'\''…' 形态）：外部 agent 命令拼装与 taskboard 外部执行体共用。
 *  shell 决议本身交 sandbox 既有链，引号形态全仓只此一处。 */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
