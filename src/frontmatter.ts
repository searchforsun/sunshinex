/** 简易 YAML frontmatter 词法叶（零依赖：skills/subagent/agent-defs 共用词法单点，策略各自治）。 */

export const FRONTMATTER_RE = /^---\s*\n([\s\S]*?)\n---/;

/** `---` 块内 `key: value` 行抽取（key 须标识符形态，其余行忽略）。
 *  skills 宽容策略（缺省回退）与 subagent 严格策略（无块/缺 name 即拒）只共用本词法、策略各自保留 */
export function parseFrontmatterKV(md: string): Record<string, string> {
  const out: Record<string, string> = {};
  const m = FRONTMATTER_RE.exec(md);
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w]*)\s*:\s*(.*)$/.exec(line.trim());
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}
