import { splitMentionTokens } from '../../mention-lexer';
export { atomicRange, atomicRangeOver, canonicalizeRefTokens, hasMentionTokens, splitMentionTokenSpans, splitMentionTokens, tokenDeleteRange, tokenDeleteRangeOver, tokenGuardVerdict, tokenGuardVerdictOver, tokenSpanAt, tokenSpanAtOver, type MentionToken, type TokenGuardVerdict } from '../../mention-lexer';
export { fileHit, rankFileHits, atEntityHeadOf, filterAtEntities, FilePalette, RefPalette, refKindOf, setRefLabels, setRefOpenHandler, setSlashIconResolver, renderMentionSpans, RefTokenChip, refContentRegistry, refContentRegister, refContentConsume, mintSnippetToken, splitBrowserFences, rebuildPickTokens, slashTokenAt, expandFileRefs, expandRefContents, type AtEntityRow } from '../../mention-palette';

/** @ 引用域（D32 批C-5 拆分自 Chat.tsx）：@ 文件模糊匹配与面板渲染件、mention token 解析/
 *  原子编辑判定（整删/原子区间/beforeinput 判定/caret 定位）/输入框高亮/发送期展开/用户气泡
 *  token 视觉化。纯函数域为主（FilePalette/renderMentionSpans 两渲染面随域）；composer 键
 *  处理管线消费侧留 Chat。行为零变化（Chat.test 与欢迎页复用为锚）。 */

/** 用户气泡 markdown 的 token 视觉化:token 包行内 code(特殊样式),原文不变(复制走 entry.md);
 *  P10:内核 `> ` 前缀已在投影层剥除(chat-reducer mapEntries)——此处收裸文本,仅对行内内容做 token 包装。
 *  G14.116 file token 显形去 @ 前缀(图标+名称由 buildUserMdComponents 接管)。
 *  2026-11-04 §3.1:$/# 软引用(agent/team)与 cmd/skill 同款行内 code 包装(尾分支自然覆盖,
 *  色别不在气泡处硬编码——composer 高亮层以 hn-agent/hn-team 类区分,CSS 侧取 --accent/--warn 变量) */
export function renderUserMd(md: string): string {
  const wrap = (line: string): string =>
    splitMentionTokens(line)
      .map((t) => {
        if (t.kind === 'plain') return t.text;
        if (t.kind === 'file') return '`' + (t.text.startsWith('@') ? t.text.slice(1) : t.text) + '`';
        if (t.kind === 'ref') return '`' + t.text.slice(1, -1) + '`';
        return '`' + t.text + '`';
      })
      .join('');
  return md
    .split('\n')
    .map((line) => {
      const m = /^(> ?)(.*)$/.exec(line);
      return m === null ? wrap(line) : m[1] + wrap(m[2] ?? '');
    })
    .join('\n');
}


/** 群聊 @成员/@全体成员 令牌区间（2026-11-28 五轮,群守卫/整删/归位用）：CJK 成员名不在
 *  splitMentionTokens 的 @ 词法（\w 不含中文）内,由群渲染同一份令牌清单在这里补区间。 */
export function groupMentionTokenSpans(text: string, memberNames: readonly string[]): Array<{ s: number; e: number }> {
  const tokens = [...(text.includes('@全体成员') ? ['@全体成员'] : []), ...memberNames.map((n) => `@${n}`)]
    .sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return [];
  const escaped = tokens.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'g');
  const out: Array<{ s: number; e: number }> = [];
  for (const m of text.matchAll(re)) {
    const s = m.index ?? 0;
    out.push({ s, e: s + m[0].length });
  }
  return out;
}

