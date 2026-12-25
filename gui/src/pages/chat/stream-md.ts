/**
 * 流式 markdown 块切分：空行晋升头块，但未闭合围栏不得拦腰切断——
 * 否则 ```mermaid / 代码围栏上半截成图、下半截源码外泄，围栏后正文也被拆丢。
 */

/** CommonMark 围栏开/闭行（行首最多 3 空格 + 3 及以上 ` 或 ~） */
const FENCE_LINE = /^( {0,3})(`{3,}|~{3,})(.*)$/;

/** 返回末尾未闭合围栏的语言标识（小写首词；无语言返回 ''；全部闭合返回 null） */
export function unclosedFenceLang(md: string): string | null {
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceLang = '';
  let pos = 0;
  const len = md.length;
  while (pos <= len) {
    const nl = md.indexOf('\n', pos);
    const end = nl === -1 ? len : nl;
    const line = md.slice(pos, end);
    const m = FENCE_LINE.exec(line);
    if (m !== null) {
      const marker = m[2]!;
      const rest = m[3] ?? '';
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0]!;
        fenceLen = marker.length;
        fenceLang = rest.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? '';
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && rest.trim() === '') {
        inFence = false;
        fenceLang = '';
      }
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  return inFence ? fenceLang : null;
}

/** 文本是否含未闭合的 fenced code（开闭配对手算） */
export function hasUnclosedFence(md: string): boolean {
  return unclosedFenceLang(md) !== null;
}

/** 单遍正向扫描：定位最后一个不落在未闭合围栏内的 `\n\n` 切点；无安全切点则整段进尾块 */
export function streamMdCut(md: string): { head: string; tail: string } {
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let lastSafeCut = -1;
  let pos = 0;
  const len = md.length;
  while (pos <= len) {
    const nl = md.indexOf('\n', pos);
    const end = nl === -1 ? len : nl;
    const line = md.slice(pos, end);
    const m = FENCE_LINE.exec(line);
    if (m !== null) {
      const marker = m[2]!;
      const rest = m[3] ?? '';
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0]!;
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && rest.trim() === '') {
        inFence = false;
      }
    }
    if (!inFence && nl !== -1 && nl + 1 < len && md.charCodeAt(nl + 1) === 10) {
      lastSafeCut = nl;
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  if (lastSafeCut < 0) return { head: '', tail: md };
  return { head: md.slice(0, lastSafeCut), tail: md.slice(lastSafeCut).replace(/^\n+/, '') };
}

/** 在途图片占位 src(MdImage 识别为「语法未写完」→ 占位框,不触发读文件) */
export const PENDING_IMAGE_SRC = 'sx-pending-image:';

/** 尾部未写完的图片语法(`![alt`/`![alt](路径` 截至文末,不跨行) */
const PARTIAL_IMAGE_TAIL = /!\[([^\]\n]*)(\](\([^)\n]*)?)?$/;

/** 流式尾块图片语法收口(「正文图片中间出现 md 链接原文」):`![alt](路径` 未闭合
 *  期间 CommonMark 不认图片,原文逐字外露——替换为占位图(alt 已写完则保留);末字符单个 `!` 可能
 *  是图片起笔,先藏一帧。未闭合围栏内/行内反引号内的文本是代码,原样保留 */
export function sealPartialImage(tail: string): string {
  if (hasUnclosedFence(tail)) return tail;
  const lineStart = tail.lastIndexOf('\n') + 1;
  const inInlineCode = (at: number): boolean => ((tail.slice(lineStart, at).match(/`/g) ?? []).length % 2) === 1;
  const m = PARTIAL_IMAGE_TAIL.exec(tail);
  if (m !== null && !inInlineCode(m.index)) {
    const alt = m[2] !== undefined ? m[1]! : '';
    return `${tail.slice(0, m.index)}![${alt}](${PENDING_IMAGE_SRC})`;
  }
  if (tail.endsWith('!') && !inInlineCode(tail.length - 1)) return tail.slice(0, -1);
  return tail;
}

/** 行内文本 Markdown 转义：把未写完链接的标签按纯文本露出，避免 `*`/`[]` 等提前触发格式或吃字 */
function escapeInlineMd(text: string): string {
  return text.replace(/[\\`*_{}\[\]()#+\-.!|>~$<>]/g, '\\$&');
}

/** 流式尾块半截链接收口（「链接/文件夹文件/实体 chip 仍外露原始目标字段」）：
 *  `[label](kind:id` / `[file](D:/path` / `[dir](src/` 未闭合期间 CommonMark 不认链接，
 *  原文（含 `session:`/路径等原始字段）逐字外露——截断到目标前，只保留转义后的纯文本标签；
 *  闭合后恢复正常 markdown 链接（文件/目录/实体 chip）。未闭合围栏/行内反引号内原样保留；
 *  图片半截语法(`![...](...`)交 sealPartialImage 出占位框，不在此处理。 */
export function sealPartialLinks(tail: string): string {
  if (hasUnclosedFence(tail)) return tail;
  const lineStart = tail.lastIndexOf('\n') + 1;
  const line = tail.slice(lineStart);
  const inInlineCode = (at: number): boolean => ((line.slice(0, at).match(/`/g) ?? []).length % 2) === 1;
  let idx = line.lastIndexOf('](');
  while (idx >= 0 && inInlineCode(idx)) idx = line.lastIndexOf('](', idx - 1);
  if (idx < 0) return tail;
  // 配对扫描目标括号：未闭合（depth>0 到行尾）才是半截链接；闭合=完整链接原样放行
  let depth = 1;
  let e = idx + 2;
  while (e < line.length) {
    const c = line[e]!;
    if (c === '\\') {
      e += 2;
      continue;
    }
    if (c === '(') depth += 1;
    else if (c === ')') {
      depth -= 1;
      if (depth === 0) break;
    }
    e += 1;
  }
  if (depth === 0) return tail;
  const open = line.lastIndexOf('[', idx - 1);
  if (open < 0 || inInlineCode(open)) return tail;
  if (open > 0 && line[open - 1] === '!') return tail; // 图片半截语法交 sealPartialImage
  return `${tail.slice(0, lineStart)}${line.slice(0, open)}${escapeInlineMd(line.slice(open + 1, idx))}`;
}
