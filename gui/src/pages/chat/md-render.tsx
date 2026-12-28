import { memo, cloneElement, createContext, isValidElement, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactElement, ReactNode } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { LruMap } from '../../lru-map';
import { Check, Copy, Maximize2, Square, WrapText, X } from 'lucide-react';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { toJsxRuntime } from 'hast-util-to-jsx-runtime';
import type { Components } from 'react-markdown';
import { t } from '../../i18n';
import { highlightFence } from '../../highlight';
import { zoomScale } from '../../ui-zoom';
import { normRel, openExternalUrl } from '../../ui-util';
import { normalizeMarkdownLinkPaths } from '../../md-link-paths';
import { Mermaid } from '../../Mermaid';
import { FileIcon } from '../../file-icon';
import { useCopyFeedback } from '../../use-copy-feedback';
import { TipButton } from './RunFooter';
import { ImageLightbox } from '../../ImageLightbox';
import { PENDING_IMAGE_SRC } from './stream-md';
import { EntityLinkChip, isRawEntityTargetLabel, parseEntityHref, rawLinkFallbackLabel } from '../../components/entity-ref';

/** md 渲染插件单点(「数学公式没有渲染」+「特殊显示未渲染」):
 *  remark:gfm+math;rehype:raw(行内 HTML 如 <u>)+mark(==高亮==,自写文本切分;~下标~^上标^与 GFM 单波浪删除线语法冲突,不收录)+
 *  sanitize(注:protocols 删除——文件路径 href(C:/ 相对路径)不过协议滤网,导航面由 a
 *  组件全量拦截(openExternalUrl/file-link span),javascript: 不可达)+katex(throwOnError
 *  false+errorColor inherit——流式半截公式不闪红错,落定前以正文色呈现)。
 *  全部 ReactMarkdown 消费面(正文/气泡/尾块/技能体/计划卡/Files/agent 转录)共用同一引用
 *  (数组身份恒定,memo 内面比较不破)。 */
/** ==高亮== → <mark>(扩展语法):rehype 文本节点切分,零依赖手写遍历——
 *  remark-ins 语义是 <ins>(插入)且外件(sub-super 等)与当前 unified 不兼容,不引;后置执行
 *  (sanitize 之后,mark 在 tagNames 白名单) */
function rehypeMark(): (tree: unknown) => void {
  interface MdNode {
    type: string;
    value?: string;
    tagName?: string;
    properties?: Record<string, unknown>;
    children?: MdNode[];
  }
  const walk = (node: MdNode): void => {
    const kids = node.children;
    if (kids === undefined) return;
    for (let i = kids.length - 1; i >= 0; i -= 1) {
      const child = kids[i]!;
      if (child.type === 'element' || child.type === 'root') {
        walk(child);
        continue;
      }
      if (child.type !== 'text' || typeof child.value !== 'string' || !child.value.includes('==')) continue;
      const parts = child.value.split(/==([^=]+)==/);
      if (parts.length === 1) continue;
      const out: MdNode[] = [];
      parts.forEach((seg, idx) => {
        if (seg === '') return;
        out.push(idx % 2 === 1 ? { type: 'element', tagName: 'mark', properties: {}, children: [{ type: 'text', value: seg }] } : { type: 'text', value: seg });
      });
      kids.splice(i, 1, ...out);
    }
  };
  return (tree: unknown) => walk(tree as MdNode);
}

export const MD_REMARK_PLUGINS: import('unified').PluggableList = [remarkGfm, remarkMath];
export const MD_REHYPE_PLUGINS: import('unified').PluggableList = [
  rehypeRaw,
  [
    rehypeSanitize,
    {
      ...defaultSchema,
      tagNames: [...(defaultSchema.tagNames ?? []), 'u', 'mark', 'sub', 'sup', 'details', 'summary'],
      attributes: {
        ...defaultSchema.attributes,
        '*': [...(defaultSchema.attributes?.['*'] ?? []), 'className'],
        code: [...(defaultSchema.attributes?.code ?? []), 'className'],
        span: [...(defaultSchema.attributes?.span ?? []), 'className'],
        div: [...(defaultSchema.attributes?.div ?? []), 'className'],
      },
      protocols: undefined,
    } as typeof defaultSchema,
  ],
  rehypeMark,
  [
    rehypeKatex,
    { throwOnError: false, errorColor: 'inherit', strict: 'ignore' },
  ],
];

/** hast 级 md 渲染缓存(切会话/回放批免重解析)。react-markdown 每次 render
 *  重建 unified processor 并全量跑管线(remark 解析+gfm+math+raw(parse5)+sanitize+katex——
 *  单条正文数 KB 即毫秒级);会话切换=整树重挂,80 条尾窗 × 管线 = 切换长帧主源。此处:
 *  ①processor 模块单例(管线只装配一次);②解析产物(hast 树)按 md 原文模块级缓存——重挂载
 *  /空闲回放批命中即只走 toJsxRuntime(只读树,零管线)。树共享安全性:管线产出即定稿
 *  (rehype-raw 已整替 raw 节点,sanitize/katex 已内联),消费面(toJsxRuntime/自定义组件)
 *  只读;urlTransform=keepUrl 恒等,react-markdown post 的 URL 遍历对恒等函数无值差,免跑。
 *  流式尾块(draft)不进缓存——逐批新串只污染窗口。 */
const mdProcessor = unified()
  .use(remarkParse)
  .use(MD_REMARK_PLUGINS)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(MD_REHYPE_PLUGINS);

const MD_HAST_CACHE_MAX = 300;
/** 4C-1:整表 .clear() 悬崖 → 真 LRU(命中移尾,超帽淘汰最旧)——达到上限不再雪崩重解析 */
const mdHastCache = new LruMap<string, unknown>(MD_HAST_CACHE_MAX);

function hastOf(md: string): unknown {
  let tree = mdHastCache.get(md);
  if (tree === undefined) {
    tree = mdProcessor.runSync(mdProcessor.parse(normalizeMarkdownLinkPaths(md)));
    mdHastCache.set(md, tree);
  }
  return tree;
}

/** 与 <ReactMarkdown remarkPlugins={MD_REMARK_PLUGINS} rehypePlugins={MD_REHYPE_PLUGINS}
 *  urlTransform={keepUrl} components={...}> 输出逐字节同构(passNode/passKeys/ignoreInvalidStyle
 *  同 react-markdown post() 缺省装配);缓存命中时跳过整条解析管线 */
export function renderMdCached(md: string, components: Components): ReactNode {
  if (md === '') return null;
  return toJsxRuntime(hastOf(md) as Parameters<typeof toJsxRuntime>[0], toJsxOpts(components));
}

/** 实测记录(勿重蹈):曾试「md→JSX 元素树缓存」省切会话重挂的 toJsxRuntime——
 *  插桩证实命中率 100%(1185/0)但耗时仅 1261→1097ms:实测成本不在元素转换,而在 React
 *  挂载 DOM 本身,缓存元素树无收益且引入闭包时效风险,已撤。切会话卡顿的正解=首帧只挂
 *  视口级窗口(后台分批补齐),见 MessageList 窗口初值。 */

/** toJsxRuntime 装配单点:components 形.react-markdown post() 同款豁免——其 Components(ExtraProps)
 *  形与 h2xr Options 形不完全一致,react-markdown 本体亦以 @ts-expect-error 渡过 */
function toJsxOpts(components: Components): Parameters<typeof toJsxRuntime>[1] {
  const opts = { Fragment, ignoreInvalidStyle: true, jsx, jsxs, passKeys: true, passNode: true } as Parameters<typeof toJsxRuntime>[1];
  (opts as { components?: unknown }).components = components;
  return opts;
}

/** 流式尾部平滑显示（适度时间片渐显）：按输出时间片聚合新内容，同片共享一条纯 opacity 渐显
 *  时间线（linear；片首短暂延迟后淡入，片内后续到达段按绝对片起点折算 animation-delay）——新字符
 *  平滑淡入、无模糊无毛玻璃，尾巴短于旧 900ms 版而不失渐显观感。片过期后回落普通文本；仅
 *  Mermaid/图片跳过；代码块经 React 高亮节点分段渲染同款渐显（同 <code> DOM 不重建 innerHTML，消块闪）；
 *  span 重挂按绝对起点续播相位（markdown 闭合/列表松散化/高亮重分词不归零重闪）。 */
export const STREAM_FADE_DURATION_MS = 700;
export const STREAM_FADE_DELAY_MS = 100;
export const STREAM_FADE_SLICE_MS = 100;
const STREAM_FADE_SKIP_TAGS = new Set([
  'script', 'style', 'svg', 'math', 'semantics', 'annotation', 'mrow', 'mi', 'mo', 'mn', 'ms',
  'mtext', 'mspace', 'msqrt', 'mroot', 'mstyle', 'mpadded', 'mphantom', 'mfenced', 'menclose',
  'mtable', 'mtr', 'mtd', 'msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover', 'mmultiscripts', 'mprescripts', 'none',
]);
interface StreamFadeChunk { start: number; text: string; id: number; delay: number; expiresAt: number }
export interface StreamFadeState { text: string; chunks: StreamFadeChunk[]; nextId: number; sliceStart: number }
export interface StreamFadeSegment { start: number; end: number; key: string; delayMs: number }
const EMPTY_STREAM_FADE: StreamFadeState = { text: '', chunks: [], nextId: 1, sliceStart: Number.NEGATIVE_INFINITY };
/** 流式渐显穿透面：表格/链接/代码围栏组件映射函数（children 或 code prop 继续向下包 span） */
const STREAM_FADE_PASS_TYPES = new WeakSet<object>();
const STREAM_FADE_PRE_TYPES = new WeakSet<object>();
function streamClock(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
function chunkAnimationDelay(expiresAt: number, now: number): number {
  const animStart = expiresAt - STREAM_FADE_DURATION_MS; // sliceStart + STREAM_FADE_DELAY_MS
  return Math.round(animStart - now); // 正=未到片首等待；负=已进入渐显相位
}
function isSkippedStreamElement(el: ReactElement): boolean {
  if (el.type === Fragment) return false;
  if (typeof el.type !== 'string' && STREAM_FADE_PASS_TYPES.has(el.type as object)) return false; // 表格/链接纳入正文整体渐显
  if (typeof el.type !== 'string') return true; // MermaidBlock/MdImage 等重件跳过
  if (STREAM_FADE_SKIP_TAGS.has(el.type)) return true;
  const cn = (el.props as { className?: unknown }).className;
  return typeof cn === 'string' && cn.includes('katex');
}
interface FenceStreamInfo { mermaid: boolean; code: string; lang?: string }
/** pre 围栏提取（pre 组件与流式渐显遍历共用单点）：与 buildMdComponents.pre 同一口径 */
function fenceStreamInfo(props: { children?: ReactNode }): FenceStreamInfo {
  const child = Array.isArray(props.children) ? props.children[0] : props.children;
  const el = child as { props?: { className?: string; children?: unknown } } | null;
  const cls = el?.props?.className ?? '';
  const raw = el?.props?.children;
  // react-markdown 保留围栏末行换行(value 尾随 \n)——剥掉一个尾换行,复制面/高亮面拿净代码
  const code = (typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map(String).join('') : String(raw ?? '')).replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const m = /language-([\w-]+)/.exec(cls);
  return { mermaid: cls.includes('language-mermaid'), code, ...(m?.[1] !== undefined ? { lang: m[1] } : {}) };
}
function streamPreInfo(el: ReactElement): FenceStreamInfo | undefined {
  if (typeof el.type === 'string' || !STREAM_FADE_PRE_TYPES.has(el.type as object)) return undefined;
  return fenceStreamInfo(el.props as { children?: ReactNode });
}
const STREAM_WS_ONLY = /^\s+$/;
function isStreamTextSkipped(text: string): boolean {
  return text === '' || STREAM_WS_ONLY.test(text);
}
function collectStreamText(node: ReactNode, out: string[]): void {
  if (typeof node === 'string') { if (!isStreamTextSkipped(node)) out.push(node); return; }
  if (typeof node === 'number') { out.push(String(node)); return; }
  if (Array.isArray(node)) { for (const c of node) collectStreamText(c, out); return; }
  if (!isValidElement(node)) return;
  if (node.type === Fragment) { collectStreamText((node.props as { children?: ReactNode }).children, out); return; }
  const pre = streamPreInfo(node);
  if (pre !== undefined) {
    if (!pre.mermaid && pre.code.length > 0) out.push(pre.code);
    return;
  }
  if (isSkippedStreamElement(node)) return;
  collectStreamText((node.props as { children?: ReactNode }).children, out);
}
/** 由上一拍状态推进时间片：共同前缀/后缀内且未过期的旧块保留（markdown 标记闭合导致渲染文本
 *  去标记时不重触发整段渐显——后缀按偏移重映射并折算当前动画相位）；新内容加入当前时间片
 *  （超过片宽新开片），片内后续段用负 delay 对齐片起点；过期旧块释放回落普通文本。 */
function nextStreamFadeState(prev: StreamFadeState, text: string, now: number): StreamFadeState {
  if (prev.text === text) {
    if (prev.chunks.length === 0) return prev;
    const alive = prev.chunks.filter((c) => c.expiresAt > now);
    return alive.length === prev.chunks.length ? prev : { ...prev, chunks: alive };
  }
  const prevText = prev.text;
  let cp = 0;
  const minLen = Math.min(prevText.length, text.length);
  while (cp < minLen && prevText.charCodeAt(cp) === text.charCodeAt(cp)) cp += 1;
  let cs = 0;
  const maxCs = minLen - cp;
  while (cs < maxCs && prevText.charCodeAt(prevText.length - 1 - cs) === text.charCodeAt(text.length - 1 - cs)) cs += 1;
  const prevSuffixStart = prevText.length - cs;
  const nextSuffixStart = text.length - cs;
  // 旧文本在 new text 中仍存在的区段（前缀 + 后缀）——这些字符已显示过，不重新渐显
  const existingRanges: Array<[number, number]> = [];
  if (cp > 0) existingRanges.push([0, cp]);
  if (cs > 0 && nextSuffixStart >= cp) existingRanges.push([nextSuffixStart, text.length]);
  let tailPos = 0;
  let hasNew = false;
  for (const [s, e] of existingRanges) {
    if (s > tailPos) hasNew = true;
    tailPos = Math.max(tailPos, e);
  }
  if (tailPos < text.length) hasNew = true;
  let sliceStart = prev.sliceStart;
  let delay = 0;
  if (hasNew) {
    if (!Number.isFinite(sliceStart) || now < sliceStart || now - sliceStart >= STREAM_FADE_SLICE_MS) {
      sliceStart = now;
      delay = STREAM_FADE_DELAY_MS;
    } else {
      delay = STREAM_FADE_DELAY_MS - Math.max(0, Math.round(now - sliceStart));
    }
  }
  const expiresAt = sliceStart + STREAM_FADE_DELAY_MS + STREAM_FADE_DURATION_MS;
  let nextId = prev.nextId;
  const chunks: StreamFadeChunk[] = [];
  const push = (start: number, textPart: string, id: number, delayVal: number, exp: number): void => {
    if (textPart.length === 0) return;
    chunks.push({ start, text: textPart, id, delay: delayVal, expiresAt: exp });
  };
  for (const c of prev.chunks) {
    if (c.expiresAt <= now) continue;
    const cStart = c.start;
    const cEnd = cStart + c.text.length;
    // 共同前缀区段：保留原 id/delay（DOM 命中不重启动画）
    if (cp > 0 && cStart < cp) {
      const to = Math.min(cEnd, cp, text.length);
      if (to > cStart) push(cStart, prevText.slice(cStart, to), c.id, c.delay, c.expiresAt);
    }
    // 共同后缀区段：markdown 标记被隐藏/替换时按新偏移重映射，延迟折算当前相位避免重闪
    if (cs > 0 && cEnd > prevSuffixStart) {
      const from = Math.max(cStart, prevSuffixStart);
      const to = Math.min(cEnd, prevText.length);
      if (to > from) {
        const newStart = nextSuffixStart + (from - prevSuffixStart);
        const len = Math.min(to - from, text.length - newStart);
        if (len > 0) push(newStart, text.slice(newStart, newStart + len), nextId++, chunkAnimationDelay(c.expiresAt, now), c.expiresAt);
      }
    }
  }
  // 全新字符（不在旧文本映射区段内）：加入当前时间片渐显
  let pos = 0;
  const gaps: Array<[number, number]> = [];
  for (const [s, e] of existingRanges.sort((a, b) => a[0] - b[0])) {
    if (s > pos) gaps.push([pos, Math.min(s, text.length)]);
    pos = Math.max(pos, e);
  }
  if (pos < text.length) gaps.push([pos, text.length]);
  for (const [gStart, gEnd] of gaps) {
    if (gEnd > gStart) push(gStart, text.slice(gStart, gEnd), nextId++, delay, expiresAt);
  }
  chunks.sort((a, b) => a.start - b.start || a.id - b.id);
  return { text, chunks, nextId, sliceStart };
}
function fadeSegmentsForRange(at: number, length: number, chunks: readonly StreamFadeChunk[], now: number): StreamFadeSegment[] {
  const end = at + length;
  const out: StreamFadeSegment[] = [];
  for (const c of chunks) {
    if (c.expiresAt <= now) continue;
    const cStart = c.start;
    const cEnd = cStart + c.text.length;
    if (cEnd <= at) continue;
    if (cStart >= end) break;
    const s = Math.max(at, cStart);
    const e = Math.min(end, cEnd);
    if (e <= s) continue;
    out.push({ start: s - at, end: e - at, key: `sx-${c.id}-${s - cStart}`, delayMs: chunkAnimationDelay(c.expiresAt, now) });
  }
  return out;
}
/** 渐显 span：挂载时冻结本次渲染算出的当前相位 delay（片首绝对起点 - now），既有 DOM 复用不改
 *  style（动画自然前进）；markdown 结构闭合/列表变松散/高亮重分词导致 span 重挂时按当前相位
 *  续播，不把旧内容的旧 delay 当新延迟从 opacity 0 重闪。 */
const FadeChunkSpan = memo(function FadeChunkSpan({ children, delay }: { children: ReactNode; delay: number }): JSX.Element {
  const initialDelayRef = useRef(delay);
  return <span className="sx-stream-chunk" style={{ animationDelay: `${initialDelayRef.current}ms` }}>{children}</span>;
}, (prev, next) => prev.children === next.children);
/** 按绝对偏移把文本切出渐显 span（代码块/高亮节点共用；过期段不包裹） */
function renderFadedText(text: string, at: number, segments: readonly StreamFadeSegment[]): ReactNode[] {
  const end = at + text.length;
  const out: ReactNode[] = [];
  let pos = at;
  for (const seg of segments) {
    if (seg.end <= at) continue;
    if (seg.start >= end) break;
    const s = Math.max(at, seg.start);
    const e = Math.min(end, seg.end);
    if (e <= s) continue;
    if (s > pos) out.push(text.slice(pos - at, s - at));
    out.push(
      <FadeChunkSpan key={`${seg.key}-${s}`} delay={seg.delayMs}>
        {text.slice(s - at, e - at)}
      </FadeChunkSpan>,
    );
    pos = e;
  }
  if (pos < end) out.push(text.slice(pos - at));
  return out.length === 0 ? [text] : out;
}
interface HighlightNode { cls: string | null; children: Array<HighlightNode | string> }
/** hljs 输出仅由转义文本与 span 嵌套构成：解析为只读树供 React 稳定渲染（同 code DOM 不重建 innerHTML） */
function decodeHtmlEntity(name: string): string | null {
  if (name.startsWith('#')) {
    const hex = name[1] === 'x' || name[1] === 'X';
    const n = parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return null;
    try {
      return String.fromCodePoint(n);
    } catch {
      return null;
    }
  }
  if (name === 'amp') return '&';
  if (name === 'lt') return '<';
  if (name === 'gt') return '>';
  if (name === 'quot') return '"';
  if (name === 'apos') return "'";
  if (name === 'nbsp') return '\u00a0';
  return null;
}
function parseHighlightHtml(html: string): { nodes: Array<HighlightNode | string>; length: number } | null {
  const root: Array<HighlightNode | string> = [];
  const stack: Array<{ parent: Array<HighlightNode | string> }> = [];
  let current = root;
  let off = 0;
  let pos = 0;
  const pushText = (raw: string): void => {
    if (raw === '') return;
    let text = '';
    let i = 0;
    while (i < raw.length) {
      const amp = raw.indexOf('&', i);
      if (amp < 0) {
        text += raw.slice(i);
        break;
      }
      text += raw.slice(i, amp);
      const semi = raw.indexOf(';', amp);
      if (semi > amp && semi - amp <= 12) {
        const decoded = decodeHtmlEntity(raw.slice(amp + 1, semi));
        if (decoded !== null) {
          text += decoded;
          i = semi + 1;
          continue;
        }
      }
      text += '&';
      i = amp + 1;
    }
    if (text === '') return;
    current.push(text);
    off += text.length;
  };
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt < 0) {
      pushText(html.slice(pos));
      break;
    }
    if (lt > pos) pushText(html.slice(pos, lt));
    const gt = html.indexOf('>', lt);
    if (gt < 0) return null;
    const tag = html.slice(lt + 1, gt);
    if (tag === '/span') {
      const top = stack.pop();
      if (top === undefined) return null;
      current = top.parent;
    } else {
      const m = /^span(?:\s+class="([^"]*)")?\s*$/.exec(tag);
      if (m === null) return null;
      const node: HighlightNode = { cls: m[1] ?? null, children: [] };
      current.push(node);
      stack.push({ parent: current });
      current = node.children;
    }
    pos = gt + 1;
  }
  if (stack.length > 0) return null;
  return { nodes: root, length: off };
}
/** 高亮树渲染：span 键按字符起始偏移稳定（追加只增尾，旧节点/渐显 span 不重挂） */
function renderHighlightNodes(nodes: readonly (HighlightNode | string)[], state: { off: number }, segments: readonly StreamFadeSegment[]): ReactNode[] {
  const out: ReactNode[] = [];
  for (const node of nodes) {
    if (typeof node === 'string') {
      const at = state.off;
      state.off += node.length;
      out.push(...renderFadedText(node, at, segments));
      continue;
    }
    const start = state.off;
    const children = renderHighlightNodes(node.children, state, segments);
    if (children.length === 0) continue;
    out.push(<span key={`h-${start}`} className={node.cls ?? undefined}>{children}</span>);
  }
  return out;
}
function wrapRangeText(text: string, at: number, chunks: readonly StreamFadeChunk[], now: number): ReactNode {
  const end = at + text.length;
  const out: ReactNode[] = [];
  let pos = at;
  for (const c of chunks) {
    const cEnd = c.start + c.text.length;
    if (cEnd <= at) continue;
    if (c.start >= end) break;
    const segStart = Math.max(at, c.start);
    const segEnd = Math.min(end, cEnd);
    if (segEnd <= segStart) continue;
    if (segStart > pos) out.push(text.slice(pos - at, segStart - at));
    out.push(
      <FadeChunkSpan key={`sx-${c.id}-${segStart - c.start}`} delay={chunkAnimationDelay(c.expiresAt, now)}>
        {text.slice(segStart - at, segEnd - at)}
      </FadeChunkSpan>,
    );
    pos = segEnd;
  }
  if (pos < end) out.push(text.slice(pos - at));
  if (out.length === 0) return text;
  return out.length === 1 ? out[0] : out;
}
function wrapStreamText(node: ReactNode, ctx: { cursor: number; chunks: readonly StreamFadeChunk[]; now: number }): ReactNode {
  if (typeof node === 'string' || typeof node === 'number') {
    const text = String(node);
    if (typeof node === 'string' && isStreamTextSkipped(text)) return node; // 结构空白节点不参与偏移（表格增行重排空白不击穿旧块）
    const at = ctx.cursor;
    ctx.cursor += text.length;
    if (text.length === 0) return node;
    return wrapRangeText(text, at, ctx.chunks, ctx.now);
  }
  if (Array.isArray(node)) return node.map((c) => wrapStreamText(c, ctx));
  if (!isValidElement(node)) return node;
  if (node.type === Fragment) {
    return cloneElement(node as ReactElement<{ children?: ReactNode }>, undefined, wrapStreamText((node.props as { children?: ReactNode }).children, ctx));
  }
  const pre = streamPreInfo(node);
  if (pre !== undefined) {
    if (pre.mermaid || pre.code.length === 0) return node;
    const at = ctx.cursor;
    ctx.cursor += pre.code.length;
    const segments = fadeSegmentsForRange(at, pre.code.length, ctx.chunks, ctx.now);
    if (segments.length === 0) return node;
    return cloneElement(node as ReactElement<{ streamFade?: readonly StreamFadeSegment[] }>, { streamFade: segments });
  }
  if (isSkippedStreamElement(node)) return node;
  return cloneElement(node as ReactElement<{ children?: ReactNode }>, undefined, wrapStreamText((node.props as { children?: ReactNode }).children, ctx));
}
/** 流式尾部时间片渐显包装（纯函数直测）：按片聚合、旧块冻结、过期释放 */
export function wrapStreamFade(node: ReactNode, prev: StreamFadeState = EMPTY_STREAM_FADE, now: number = streamClock()): { node: ReactNode; next: StreamFadeState } {
  const parts: string[] = [];
  collectStreamText(node, parts);
  const text = parts.join('');
  const next = nextStreamFadeState(prev, text, now);
  if (next.chunks.length === 0) return { node, next };
  return { node: wrapStreamText(node, { cursor: 0, chunks: next.chunks, now }), next };
}

/** 缓存版 Markdown 组件(Chat 转录热路径消费):memo 按 md+components,流式增量只重渲尾块;
 *  draft=true(流式块)绕缓存——逐批新串不进窗口,但 processor 单例仍省装配;尾段追加平滑淡入;
 *  淡入结束后自动清掉 span 回落普通文本（块完成后不积留合成层） */
export const MarkdownCached = memo(function MarkdownCached({ md, components, draft = false }: { md: string; components: Components; draft?: boolean }): JSX.Element {
  const fadeRef = useRef<StreamFadeState>(EMPTY_STREAM_FADE);
  const nextFadeRef = useRef<StreamFadeState>(EMPTY_STREAM_FADE);
  const [, bumpFade] = useState(0);
  let body: ReactNode = null;
  let expiry = 0;
  if (md === '') {
    nextFadeRef.current = EMPTY_STREAM_FADE;
  } else {
    const tree = draft ? mdProcessor.runSync(mdProcessor.parse(normalizeMarkdownLinkPaths(md))) : hastOf(md);
    const rendered = toJsxRuntime(tree as Parameters<typeof toJsxRuntime>[0], toJsxOpts(components));
    if (draft) {
      const wrapped = wrapStreamFade(rendered, fadeRef.current, streamClock());
      nextFadeRef.current = wrapped.next;
      body = wrapped.node;
      for (const c of wrapped.next.chunks) expiry = Math.max(expiry, c.expiresAt);
    } else {
      nextFadeRef.current = EMPTY_STREAM_FADE;
      body = rendered;
    }
  }
  useLayoutEffect(() => {
    fadeRef.current = draft ? nextFadeRef.current : EMPTY_STREAM_FADE;
  });
  useEffect(() => {
    if (!draft || expiry <= 0) return;
    const timer = window.setTimeout(() => bumpFade((v) => v + 1), Math.max(0, expiry - streamClock()) + 20);
    return () => window.clearTimeout(timer);
  });
  if (md === '') return <></>;
  return <>{body}</>;
});

/** md 渲染域（D32 批C-5 拆分自 Chat.tsx）：链接放行/无链接组件面单例/文件 token 显形名/
 *  用户气泡与通用 md 组件工厂/代码块卡/Mermaid 容器（lightbox 缩放平移）。Files 页与
 *  chat/EntryViews 经 Chat 原路径再导出消费。行为零变化（Chat.test/files.test 为锚）。 */

/** G14.124 文件链接放行:react-markdown 缺省 urlTransform 剥非 web 协议(C:/... 全灭)——
 *  md 链接口径要求 href 原样抵达 a 覆写(file 链接渲染为 span 不产 <a href>,无注入面) */
export const keepUrl = (url: string): string => url;

/** G14.121 无链接版组件面(导出共享——Files 页 md 预览复用:mermaid/代码块/表格同源) */
export const mdComponentsPlain = buildMdComponents(() => undefined);

/** G14.121 文件 token 显形名:绝对/相对路径一律显末段文件名(全路径进 title 悬浮) */
function tokenDisplayName(p: string): string {
  const dec = safeDecodeHref(p);
  return dec.split(/[\\/]/).filter((s) => s.length > 0).pop() ?? dec;
}

/** 百分号编码还原(「中文渲染有问题」):CommonMark 归一把非 ASCII 的
 *  链接 href 落成 percent-encoded(中文文件名全中招,%E5%90%AF... 直出给用户,文件打开也必
 *  404)——显示与打开口径按段安全解码,非法序列(字面量 % 等)原样保留;分隔符原位保留 */
export function safeDecodeHref(p: string): string {
  return p.replace(/[^/\\]+/g, (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
}

/** 目录判定上下文(Chat 注入会话级解析:记账表/工作区索引的尾斜杠内部标记):md 链接面据此把
 *  目录 href 渲染成黄目录;缺省恒 false=文件口径(Files 预览/代理转录无会话索引,回落文件面) */
export const DirResolverContext = createContext<(p: string) => boolean>(() => false);
/** 未闭合 mermaid 围栏草稿态（仅尾块 Provider=true；完成块/静态面缺省 false） */
export const MermaidDraftContext = createContext(false);

/** 目录判定便捷 hook(md 工厂消费面):取上下文解析器(引用恒稳,memo 不破) */
export function useDirResolver(): (p: string) => boolean {
  return useContext(DirResolverContext);
}

/** 目录打开上下文(「正文点目录直接开左侧菜单对应目录并自动展开;目录不在
 *  左侧项目则按左上角配置的打开方式外开」):App 注入 openDirectoryPath(在册项目→左侧树定位
 *  展开;否则按 OPEN_DEFAULT_KEY 资源管理器/vscode... 外开)。null=宿主无目录面(代理转录等),
 *  目录芯片回落 onOpenFile(file 签→目录探测回抛链) */
export const DirOpenerContext = createContext<((p: string) => void) | null>(null);
export function useDirOpener(): ((p: string) => void) | null {
  return useContext(DirOpenerContext);
}

/** 正文 md 图片解析上下文(正文支持显示图片):宿主(Chat/Files)注入绑定会话的
 *  readFile——图片语法 ![alt](路径) 的**工作区路径**(相对/绝对/file:// 剥头)经它读成
 *  {type:'image',mime,data} 转 dataURL;web/data 形态不走解析直通。null=宿主无会话面
 *  (代理转录等),文件路径回落 file-chip 形态 */
export const MdImageContext = createContext<((p: string) => Promise<{ type?: string; mime?: string; data?: string }>) | null>(null);

/** 解析结果按 loader 身份分桶缓存(WeakMap):同一会话同路径只读一次,conn/session 切换自然换桶 */
const mdImageCache = new WeakMap<object, Map<string, Promise<string | null>>>();
/** 已落定结果同步镜像:流式尾块晋升头块会重挂 MdImage,首帧即取落定 dataURL——不闪占位 */
const mdImageResolved = new WeakMap<object, Map<string, string | null>>();

/** 会话座维图片缓存(切回卡顿):mdImageLoader 由 Chat 每次挂载新建(useCallback),
 *  WeakMap 按 loader 身份分桶 ⇒ 切走再切回=新 loader=桶换新,正文图片全部重拉+重解码(重挂后的
 *  异步 setDurl 再触发一轮重渲)。座键(archiveKey)跨重挂恒定:切回直接命中已落定 dataURL,
 *  首帧即成图零请求零闪烁。容量按会话数封顶(4C-1:LruMap 真 LRU 淘汰最旧座位,两表 twin 同汰
 *  ——不再整表 .clear() 雪崩) */
export const MdImageKeyContext = createContext<string>('');
const MD_IMAGE_SEAT_MAX = 6;
const mdImageSeatCache = new LruMap<string, Map<string, Promise<string | null>>>(MD_IMAGE_SEAT_MAX, (seat) => {
  mdImageSeatResolved.delete(seat); // 座位淘汰:resolved 孪生同步出(不触发对方 onEvict——显式 delete 口径)
});
const mdImageSeatResolved = new LruMap<string, Map<string, string | null>>(MD_IMAGE_SEAT_MAX, (seat) => {
  mdImageSeatCache.delete(seat);
});
function imageBuckets(seat: string): { cache: Map<string, Promise<string | null>>; resolved: Map<string, string | null> } {
  let cache = mdImageSeatCache.get(seat);
  if (cache === undefined) {
    cache = new Map();
    mdImageSeatCache.set(seat, cache);
  }
  let resolved = mdImageSeatResolved.get(seat);
  if (resolved === undefined) {
    resolved = new Map();
    mdImageSeatResolved.set(seat, resolved);
  }
  return { cache, resolved };
}

/** 正文 md 图片件:合理尺寸上限(md-image)+点击开灯箱预览;解析失败回落文件 chip 形态 */
export function MdImage({ src, alt, onOpenFile }: { src: string; alt: string; onOpenFile?: (p: string) => void }): JSX.Element {
  const loader = useContext(MdImageContext);
  const seat = useContext(MdImageKeyContext);
  const pending = src === PENDING_IMAGE_SRC;
  const isDirect = /^(https?:|\/\/|data:)/i.test(src);
  // 工作区路径与 Files 页同一归一口径(ui-util.normRel 单点):/docs/a.png·./docs/a.png 不再 404 落 chip;
  // 百分号编码同段还原(中文图片名 md 图链同样被 CommonMark 编码)
  const path = normRel(safeDecodeHref(src.replace(/^file:\/\//i, '')));
  const settled = seat !== ''
    ? mdImageSeatResolved.get(seat)?.get(path)
    : loader !== null ? mdImageResolved.get(loader)?.get(path) : undefined;
  const [durl, setDurl] = useState<string | null>(settled ?? null);
  const [failed, setFailed] = useState(settled === null);
  const [lightbox, setLightbox] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (pending || isDirect || loader === null) return;
    // 座键在场走会话座桶(跨重挂命中);缺省(面板/测试无宿主)回落 loader 身份桶(old 口径)
    const buckets = seat !== '' ? imageBuckets(seat) : null;
    let cache = buckets !== null ? buckets.cache : mdImageCache.get(loader);
    if (cache === undefined) {
      cache = new Map();
      mdImageCache.set(loader, cache);
    }
    let hit = cache.get(path);
    if (hit === undefined) {
      const resolved = buckets !== null ? buckets.resolved : (mdImageResolved.get(loader) ?? new Map<string, string | null>());
      if (buckets === null) mdImageResolved.set(loader, resolved);
      hit = loader(path)
        .then(
          (f) => (f.type === 'image' && f.mime !== undefined && f.data !== undefined ? `data:${f.mime};base64,${f.data}` : null),
          () => null,
        )
        .then((d) => {
          resolved.set(path, d);
          return d;
        });
      cache.set(path, hit);
    }
    let alive = true;
    void hit.then((d) => {
      if (!alive) return;
      if (d !== null) setDurl(d);
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [path, loader, isDirect, pending]);
  if (pending) return <span className="md-image-loading" aria-label={alt} />;
  if (isDirect) {
    return (
      <img
        className="md-image"
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        onClick={() => setLightbox(src)}
      />
    );
  }
  if (durl !== null) {
    return (
      <>
        <img className="md-image" src={durl} alt={alt} loading="lazy" decoding="async" onClick={() => setLightbox(durl)} />
        {lightbox !== undefined && <ImageLightbox src={lightbox} onClose={() => setLightbox(undefined)} />}
      </>
    );
  }
  if (failed) {
    return (
      <span
        role="button"
        tabIndex={0}
        className="file-link md-image-miss"
        data-tip={path}
        onClick={onOpenFile !== undefined ? () => onOpenFile(path) : undefined}
        onKeyDown={onOpenFile !== undefined ? (e) => { if (e.key === 'Enter') onOpenFile(path); } : undefined}
      >
        <FileIcon path={path} />
        <span className="file-link-name">{tokenDisplayName(path)}</span>
      </span>
    );
  }
  return <span className="md-image-loading" aria-label={alt} />;
}

/** G14.125 用户气泡组件面:标准 md 链接文件化(a 覆写,onOpenFile 在场才可点;web 新窗)——
 *  非标引用(@token code/裸路径)不做文件渲染(G14.125 去兼容),保持通用 chip 原样;
 *  isDir=目录解析(目录引用链接显黄目录,undefined=全按文件) */
/** G14.124 md 原生超链接渲染单件(技术债 G1 收敛——用户气泡/正文两工厂曾逐字双份约
 *  40 行):非 web 协议 href 视为文件路径,渲染 icon+文件名 file-link(token 同款),点击/回车开侧栏
 *  file 标签;web 链接点击走系统默认浏览器(preventDefault+openExternalUrl——Electron
 *  内默认行为是开自家子窗);mailto/锚点/无 onOpenFile 回落原生 <a>(onOpenFile 缺省守卫=用户气泡
 *  工厂原语义,正文工厂签名本就必传,守卫对其为防御性) */
function childrenTextOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(childrenTextOf).join('');
  if (node !== null && typeof node === 'object' && 'props' in node) {
    return childrenTextOf((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return '';
}

function MdLinkA(props: { href?: string; children?: ReactNode; onOpenFile?: (p: string) => void; isDir?: (p: string) => boolean; onOpenDirectory?: (p: string) => void }): JSX.Element {
  const href = props.href ?? '';
  const labelText = childrenTextOf(props.children).trim();
  // 实体芯片拦截：会话 .jsonl 绝对路径（含群聊 room.jsonl）及 session:/sunx:/channel:/
  // remote:/group:/subagent:/member:/team:/board:/bg: 协议优先渲染为带类型图标前缀的可点击实体
  // 芯片；普通文件（含 <dataDir>/tasks/<task_id>.log 任务日志——日志即普通文件）回落文件芯片
  const rawEntityLabel = labelText !== '' && isRawEntityTargetLabel(labelText, href);
  const entity = href !== '' ? parseEntityHref(href, rawEntityLabel ? undefined : { label: labelText }) : null;
  if (entity !== null) {
    return <EntityLinkChip entity={entity} label={rawEntityLabel || labelText === '' ? entity.label : labelText} />;
  }
  const onOpenFile = props.onOpenDirectory !== undefined || props.isDir !== undefined ? (p: string): void => {
    // 目录分流:isDir 命中或尾斜杠(既定内部标记,与 openFileTab/拖拽载荷同口径)
    // → onOpenDirectory(左侧树定位/外开);否则文件原链
    if (props.isDir?.(p) === true || /[\/]$/.test(p)) props.onOpenDirectory?.(p);
    else props.onOpenFile?.(p);
  } : props.onOpenFile;
  if (onOpenFile === undefined || href === '' || /^(mailto:|#)/i.test(href)) return <a href={href}>{props.children}</a>;
  if (/^(https?:|\/\/)/i.test(href)) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openExternalUrl(href);
        }}
      >
        {props.children}
      </a>
    );
  }
  const decoded = safeDecodeHref(href);
  // 行段锚(#L40-L57)不参与图标扩展名识别:label/tooltip 保留带锚全串,点击整串交给
  // openFileTab 拆分(path+line/lineEnd)
  const iconPath = decoded.replace(/#L\d+(?:-L?\d+)?$/i, '');
  // 未知语义协议(非 web/实体/file/盘符)或裸协议字段：显示链接标签而非原始目标串
  const unknownScheme = /^[a-z][a-z0-9+.-]{1,}:/.test(decoded) && !/^[a-z]:[\\/]/i.test(decoded) && !/^file:/i.test(decoded);
  const rawFileLabel = labelText !== '' && isRawEntityTargetLabel(labelText, href);
  const displayName = unknownScheme
    ? (labelText !== '' && !rawFileLabel ? labelText : (rawLinkFallbackLabel(decoded) || t('link', '链接')))
    : tokenDisplayName(decoded);
  return (
    <span
      role="button"
      tabIndex={0}
      className="file-link"
      data-tip={decoded}
      onClick={(e) => {
        e.stopPropagation();
        onOpenFile(decoded);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.stopPropagation();
          onOpenFile(decoded);
        }
      }}
    >
      <FileIcon path={iconPath} folder={props.isDir?.(decoded)} />
      <span className="file-link-name">{displayName}</span>
    </span>
  );
}

export function buildUserMdComponents(onOpenFile: ((p: string) => void) | undefined, isDir?: (p: string) => boolean, onOpenDirectory?: (p: string) => void): Record<string, (props: { children?: ReactNode; className?: string }) => JSX.Element> {
  return {
    ...mdComponentsPlain,
    // 用户气泡围栏：不走 CodeBlock/Mermaid 格式化卡，只保留相对空白位置（pre-wrap）
    pre(props: { children?: ReactNode }) {
      const child = Array.isArray(props.children) ? props.children[0] : props.children;
      const el = child as { props?: { children?: unknown } } | null;
      const raw = el?.props?.children;
      const code = (typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map(String).join('') : String(raw ?? '')).replace(/\r\n?/g, '\n').replace(/\n$/, '');
      return <pre className="user-bubble-fence">{code}</pre>;
    },
    // G14.124/125 用户气泡同款 md 链接文件化(onOpenFile 在场才可点)——渲染单件 MdLinkA
    a(props: { href?: string; children?: ReactNode }) {
      return <MdLinkA href={props.href} onOpenFile={onOpenFile} isDir={isDir} onOpenDirectory={onOpenDirectory}>{props.children}</MdLinkA>;
    },
  };
}

/** 全局内容预览弹窗（表格/代码块共用）：portal 挂 body，点遮罩/Esc 关闭；头部含复制与关闭 */
function PreviewModal({
  title,
  onClose,
  copyText,
  extraActions,
  children,
}: {
  title: string;
  onClose: () => void;
  copyText?: string;
  extraActions?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  const { status, copy } = useCopyFeedback();
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="sx-preview-overlay" onClick={onClose}>
      <div className="sx-preview-modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sx-preview-head">
          <span className="sx-preview-title">{title}</span>
          <span className="sx-preview-actions">
            {copyText !== undefined && (
              <TipButton
                className="sx-tip-right"
                tip={status === 'ok' ? t('Copied', '已复制') : t('Copy', '复制')}
                label="copy preview content"
                icon={status === 'ok' ? <Check size={14} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
                onClick={() => copy(copyText)}
              />
            )}
            {extraActions}
            <button
              type="button"
              className="sx-tip sx-tip-right"
              aria-label={t('Close', '关闭')}
              data-tip={t('Close', '关闭')}
              onClick={onClose}
            >
              <X size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </span>
        </div>
        <div className="sx-preview-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** md 表格容器：右上角预览/复制；预览弹全局窗，复制输出 Markdown 表格文本 */
function MdTable({ children }: { children?: ReactNode }): JSX.Element {
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [open, setOpen] = useState(false);
  const { status, copy } = useCopyFeedback();
  const serialize = (): string => {
    const table = tableRef.current;
    if (table === null) return '';
    const rows = [...table.querySelectorAll('tr')].map((tr) =>
      [...tr.querySelectorAll('th, td')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|')),
    );
    if (rows.length === 0) return '';
    const cols = Math.max(...rows.map((r) => r.length));
    const pad = (r: string[]): string[] => [...r, ...Array<string>(Math.max(0, cols - r.length)).fill('')];
    const head = `| ${pad(rows[0]!).join(' | ')} |`;
    const sep = `| ${Array<string>(cols).fill('---').join(' | ')} |`;
    return [head, sep, ...rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`)].join('\n');
  };
  return (
    <div className="table-block">
      <span className="table-actions">
        <TipButton
          className="sx-tip-right"
          tip={t('Preview table', '预览表格')}
          label="preview table"
          icon={<Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />}
          onClick={() => setOpen(true)}
        />
        <TipButton
          className="sx-tip-right"
          tip={status === 'ok' ? t('Copied', '已复制') : t('Copy table', '复制表格')}
          label="copy table"
          icon={status === 'ok' ? <Check size={14} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
          onClick={() => copy(serialize())}
        />
      </span>
      <div className="table-wrap">
        <div className="table-scroll">
          <table ref={tableRef}>{children}</table>
        </div>
      </div>
      {open && (
        <PreviewModal title={t('Table preview', '表格预览')} onClose={() => setOpen(false)} copyText={serialize()}>
          <div
            className="sx-preview-table"
            onClickCapture={(e) => {
              const target = e.target as HTMLElement | null;
              if (target?.closest('.file-link') != null) setOpen(false);
            }}
          >
            <table>{children}</table>
          </div>
        </PreviewModal>
      )}
    </div>
  );
}

type MdComponentsOpts = {
  /** 目录打开面:目录芯片(isDir/尾斜杠)点它 → 左侧树定位展开/区外按打开方式外开 */
  onOpenDirectory?: (p: string) => void;
};

/** G14.125 md 组件面工厂(导出——Files 页 md 预览复用,传各自 onOpenFile):pre 分流
 *  (mermaid 围栏→Mermaid 懒加载/失败回落,其余围栏→CodeBlock hljs+头部)+ table 横滚 +
 *  md 原生超链接文件化(G14.124:非 web href=文件路径 → icon+文件名 file-link,点击开侧栏;
 *  web 链接新窗 <a>;非标准 md 引用——裸路径/代码形态 token——不做文件渲染,G14.125 去兼容);
 *  isDir=目录解析(目录 href 显黄目录,缺省全按文件) */
export function buildMdComponents(
  onOpenFile: (p: string) => void,
  isDir?: (p: string) => boolean,
  opts?: MdComponentsOpts,
): Record<string, (props: { children?: ReactNode }) => JSX.Element> {
  const tableComponent = (props: { children?: ReactNode }): JSX.Element => <MdTable>{props.children}</MdTable>;
  STREAM_FADE_PASS_TYPES.add(tableComponent);
  const aComponent = (props: { children?: ReactNode; href?: string }): JSX.Element => (
    <MdLinkA href={props.href} onOpenFile={onOpenFile} isDir={isDir} onOpenDirectory={opts?.onOpenDirectory}>{props.children}</MdLinkA>
  );
  STREAM_FADE_PASS_TYPES.add(aComponent);
  const preComponent = (props: { children?: ReactNode; streamFade?: readonly StreamFadeSegment[] }): JSX.Element => {
    const mermaidDraft = useContext(MermaidDraftContext);
    const info = fenceStreamInfo(props);
    if (info.mermaid) return <MermaidBlock chart={info.code} draft={mermaidDraft} />;
    return <CodeBlock code={info.code} lang={info.lang} streamFade={props.streamFade} />;
  };
  STREAM_FADE_PRE_TYPES.add(preComponent);
  return {
    pre: preComponent,
    table: tableComponent,
    // 正文支持显示图片:web/data 直通;工作区路径经 MdImageContext 解析为
    // dataURL(合理尺寸上限+点击开灯箱预览;解析失败回落文件 chip)
    img(props: { src?: string; alt?: string; children?: ReactNode }) {
      return <MdImage src={props.src ?? ''} alt={props.alt ?? ''} onOpenFile={onOpenFile} />;
    },
    // G14.124 md 原生超链接 → 文件引用(web 链接新窗系统默认浏览器)——渲染单件 MdLinkA
    a: aComponent,
  };
}

/** 4C-2 长尾 DOM 控制常量(spec §5.2):围栏行数 >CODE_COLLAPSE_THRESHOLD 默认折叠,只把前
 *  CODE_PREVIEW_LINES 行送 highlightFence 与 DOM——agent 落盘 jsonl/日志整段直贴的围栏动辄
 *  数万行,全量高亮+挂载即数万 span 的长帧主源(切会话/流式双杀)。≤阈值块的渲染面逐字节
 *  保持原样(高亮入参不变、无折叠条、无包裹层);展开态为块实例私有(useState,重挂即复位);
 *  复制钮恒取完整原文,不受截断影响 */
export const CODE_COLLAPSE_THRESHOLD = 300;
export const CODE_PREVIEW_LINES = 80;

/** 代码块卡(G11 §5.2):surface-code 面+头部栏(语言名+复制钮 hover 浮现)+hljs 高亮;
 *  代码禁折行(white-space:pre+横滚)——排版错乱主因即旧版强折行。memo 按 code+lang,
 *  流式增量帧仅末块重算。
 *  4C-2:>阈值行且未手动展开 ⇒ 截断发生在高亮入参侧(非 DOM 裁剪)——流式跨阈值帧从上一帧
 *  全量(≤300 行)直接落预览,不存在「先挂全量再收」的中间帧;折叠条置 pre 尾(.code-foot)。 */
export const CodeBlock = memo(function CodeBlock({ code, lang, streamFade }: { code: string; lang?: string; streamFade?: readonly StreamFadeSegment[] }): JSX.Element {
  // G14.205 自动换行切换:默认横向滚动,开启后 pre-wrap 纵向排布(无横向滚动条)
  const [wrap, setWrap] = useState(false);
  // 4C-2 折叠态(块实例私有,重挂复位):false=未手动展开(>阈值行时吃预览截断)
  const [expanded, setExpanded] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewWrap, setPreviewWrap] = useState(false);
  const { status, copy } = useCopyFeedback();
  /** 流式过的块走 React 代码节点（同 <code> DOM 不重建 innerHTML；消逐批 innerHTML 重建闪） */
  const streamedRef = useRef(false);
  if (streamFade !== undefined) streamedRef.current = true;
  const reactCode = streamedRef.current;
  const lines = useMemo(() => code.split('\n'), [code]);
  const collapsed = lines.length > CODE_COLLAPSE_THRESHOLD && !expanded;
  const visibleCode = collapsed ? lines.slice(0, CODE_PREVIEW_LINES).join('\n') : code;
  const highlighted = useMemo(() => highlightFence(visibleCode, lang), [visibleCode, lang]);
  const parsed = useMemo(() => (reactCode ? parseHighlightHtml(highlighted) : null), [reactCode, highlighted]);
  const fadeKey = streamFade === undefined ? '' : streamFade.map((s) => `${s.key}:${s.start}:${s.end}`).join('|');
  const codeNodes = useMemo((): ReactNode[] | null => {
    if (!reactCode) return null;
    const segments = streamFade ?? [];
    if (parsed !== null && parsed.length === visibleCode.length) return renderHighlightNodes(parsed.nodes, { off: 0 }, segments);
    return renderFadedText(visibleCode, 0, segments);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fadeKey 覆盖 streamFade 区间变化
  }, [reactCode, parsed, visibleCode, fadeKey]);
  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{lang ?? ''}</span>
        <span className="code-head-actions">
          <TipButton
            className="sx-tip-right"
            tip={t('Preview', '预览')}
            label="preview code"
            icon={<Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => setPreviewOpen(true)}
          />
          <TipButton
            className="sx-tip-right"
            tip={wrap ? t('Overflow scroll', '横向滚动') : t('Wrap long lines', '自动换行')}
            label="toggle code wrap"
            icon={<WrapText size={14} strokeWidth={1.75} aria-hidden="true" className={wrap ? 'code-wrap-on' : undefined} />}
            onClick={() => setWrap((v) => !v)}
          />
          <TipButton
            className="sx-tip-right"
            tip={status === 'ok' ? t('Copied', '已复制') : t('Copy', '复制')}
            label="copy code"
            icon={status === 'ok' ? <Check size={14} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => copy(code)}
          />
        </span>
      </div>
      <pre className={wrap ? 'wrap' : undefined}>
        {codeNodes !== null
          ? <code className="hljs">{codeNodes}</code>
          : <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />}
      </pre>
      {lines.length > CODE_COLLAPSE_THRESHOLD && (
        <button type="button" className="code-foot" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {expanded ? t('Collapse', '收起') : t(`Collapsed, ${lines.length} lines · Expand all`, `已折叠，共 ${lines.length} 行 · 展开全部`)}
        </button>
      )}
      {previewOpen && (
        <PreviewModal
          title={lang !== undefined && lang !== '' ? `${lang} · ${t('Code preview', '代码预览')}` : t('Code preview', '代码预览')}
          onClose={() => setPreviewOpen(false)}
          copyText={code}
          extraActions={(
            <TipButton
              className="sx-tip-right"
              tip={previewWrap ? t('Overflow scroll', '横向滚动') : t('Wrap long lines', '自动换行')}
              label="toggle preview wrap"
              icon={<WrapText size={14} strokeWidth={1.75} aria-hidden="true" className={previewWrap ? 'code-wrap-on' : undefined} />}
              onClick={() => setPreviewWrap((v) => !v)}
            />
          )}
        >
          <pre className={previewWrap ? 'sx-preview-code wrap' : 'sx-preview-code'}>
            <code className="hljs" dangerouslySetInnerHTML={{ __html: highlightFence(code, lang) }} />
          </pre>
        </PreviewModal>
      )}
    </div>
  );
});

/** Mermaid 容器(G11 §5.4):hover 显放大/复制钮;放大=lightbox(遮罩 contain 居中,点击/Esc 关,
 *  Esc 监听随开关挂卸);复制=源码。回落态(fallback/pending)两钮同样在场——降级不失功能。
 *  G14.122:渲染失败 → 放大钮收起(浮层只属成功图);浮层内容=克隆已渲 SVG(不二次渲染,
 *  免 concurrent render 空白);浮层面板下移缩窄,不遮标签条钮
 *  G14.2xx 视图手感:拖动钳制(内容恒不全丢)、滚轮绕指针缩放、按钮绕视心缩放(不跳) */
export function MermaidBlock({ chart, onNodeClick, draft = false }: { chart: string; onNodeClick?: (nodeId: string) => void; draft?: boolean }): JSX.Element {
  const [zoom, setZoom] = useState(false);
  /** 渲染成败(null=在途/草稿):false 即收放大钮 */
  const [renderOk, setRenderOk] = useState<boolean | null>(null);
  /** 错误文案(Mermaid 上抛,展示面不變):在场时复制钮=报错+源码同复制(此前报错不可复制) */
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  /** G14.2xx 复制回显:useCopyFeedback 单点——图标换 ✓ + tooltip 变「已复制」,1.5s 自回 */
  const { status, copy: copyChart } = useCopyFeedback();
  // G14.107 lightbox 视图态:缩放(s)/平移(x,y);滚轮缩放+拖动平移+按钮组(+ % − [] X)
  const [view, setView] = useState({ x: 0, y: 0, s: 1 });
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  /** G14.213 节点点击绑定(消费方语义,如任务 DAG 跳子智能体):内联渲染落定与 lightbox 克隆后各绑一次 */
  const bindNodes = (root: HTMLElement | null): void => {
    if (root === null || onNodeClick === undefined) return;
    for (const g of Array.from(root.querySelectorAll('g.node'))) {
      const nodeId = g.getAttribute('data-id') ?? g.id.replace(/^flowchart-/, '').replace(/-\d+$/, '');
      if (nodeId === '') continue;
      (g as HTMLElement).style.cursor = onNodeClick !== undefined ? 'pointer' : '';
      g.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onNodeClick(nodeId);
      });
    }
  };
  /** G14.122 SVG 克隆源/宿:开盒把行内已渲 SVG 拷进浮层(轻秒开,无重渲竞态);
   *  baseRef=100% 基准尺寸(克隆时刻实测)——G14.123 真矢量缩放的参照 */
  const inlineRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const baseRef = useRef<{ w: number; h: number } | null>(null);
  /** G14.2xx 平移钳制:内容与面板每轴恒有 ≥56 本地 px 交集——图拖不出可视区
   *  (修「拖动后被截断/原始边框外没有渲染」:此前无界,图可整个拖出面板变全空) */
  const clampView = (v: { x: number; y: number; s: number }): { x: number; y: number; s: number } => {
    const body = bodyRef.current;
    const base = baseRef.current;
    if (body === null || base === null) return v;
    const z = zoomScale();
    const panelW = body.getBoundingClientRect().width / z / 2;
    const panelH = body.getBoundingClientRect().height / z / 2;
    const m = 56;
    const axis = (pos: number, half: number, panel: number): number => {
      const lo = m - panel - half;
      const hi = panel - m + half;
      if (lo > hi) return 0; // 极限小窗:居中
      return Math.min(hi, Math.max(lo, pos));
    };
    return { x: axis(v.x, (base.w * v.s) / 2, panelW), y: axis(v.y, (base.h * v.s) / 2, panelH), s: v.s };
  };
  /** G14.2xx 缩放:按钮(focal 缺省)绕当前视心——拖身后 +/− 不再跳回面板中心;
   *  滚轮(focal=指针面板本地坐标)绕指针定针——正在看的位置保持不动 */
  const zoomAt = (factor: number, focal?: { x: number; y: number }): void => {
    setView((v) => {
      const s1 = Math.min(8, Math.max(0.2, Math.round(v.s * factor * 100) / 100));
      if (s1 === v.s) return v;
      const k = s1 / v.s;
      return clampView({
        x: focal === undefined ? v.x * k : focal.x + (v.x - focal.x) * k,
        y: focal === undefined ? v.y * k : focal.y + (v.y - focal.y) * k,
        s: s1,
      });
    });
  };
  const zoomAtRef = useRef(zoomAt);
  zoomAtRef.current = zoomAt; // 滚轮原生监听取最新(组件体内函数每渲染换身份)
  useEffect(() => {
    if (zoom) setView({ x: 0, y: 0, s: 1 }); // 开盒复位
  }, [zoom]);
  useEffect(() => {
    if (renderOk !== true) return;
    const t = setTimeout(() => bindNodes(inlineRef.current), 0); // G14.213 内联渲染落定即绑节点点击
    return () => clearTimeout(t);
  }, [renderOk]);
  useEffect(() => {
    if (zoom && panRef.current !== null && inlineRef.current !== null) {
      panRef.current.innerHTML = inlineRef.current.innerHTML;
      const svg = panRef.current.querySelector('svg');
      if (svg !== null) {
        const z = zoomScale();
        const r = svg.getBoundingClientRect();
        // 「预览矢量渲染没了」:基准曾取 contain 适配尺寸——超高图(viewBox 983×8698)
        // 按高压到 8%,100% 档整图不可读、放到上限 800% 仍不足自然尺寸,观感即「小而糊」。基准改按宽
        // 适配且不超自然宽(普通/宽图与 contain 同值,行为不变;超高图开盒即可读,纵向靠拖动/滚轮);
        // 高于面板时初始视图对齐顶部(flex 居中会把顶部裁掉一半)
        const vb = (svg as SVGSVGElement).viewBox?.baseVal;
        const body = bodyRef.current?.getBoundingClientRect();
        if (vb !== undefined && vb.width > 0 && vb.height > 0 && body !== undefined) {
          const panelW = body.width / z - 32;
          const panelH = body.height / z - 32;
          const w = Math.min(vb.width, panelW);
          const h = (w * vb.height) / vb.width;
          baseRef.current = { w, h };
          if (h > panelH) setView((v) => ({ ...v, y: (h - panelH) / 2 }));
        } else {
          baseRef.current = { w: r.width / zoomScale(), h: r.height / zoomScale() }; // 视觉→本地(svg 宽高写本地)
        }
      }
      bindNodes(panRef.current); // G14.213 克隆面节点点击重绑(innerHTML 克隆不带监听)
    }
  }, [zoom, renderOk]);
  // G14.123 真矢量缩放:缩放改写 svg 布局宽高(viewBox 按档重排,逐档锐利),transform 只承担平移
  useEffect(() => {
    const svg = panRef.current?.querySelector('svg') ?? null;
    const base = baseRef.current;
    if (svg === null || base === null) return;
    svg.style.maxWidth = 'none';
    svg.style.maxHeight = 'none';
    // 宿主 .mermaid-svg 是 flex 容器:svg 作 flex 子项缺省可收缩,宽度超面板即被压回面板宽,放大到 ~120% 后
    // 图不再变大(只剩高度增长与横移)——禁收缩让写入的宽高原样生效
    svg.style.flexShrink = '0';
    svg.style.width = `${Math.round(base.w * view.s * 100) / 100}px`;
    svg.style.height = `${Math.round(base.h * view.s * 100) / 100}px`;
  }, [view.s, zoom, renderOk]);
  useEffect(() => {
    if (!zoom) return;
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') setZoom(false);
    };
    const onMove = (ev: MouseEvent): void => {
      const d = dragRef.current;
      if (d === null) return;
      // client 增量是视觉 px,view.x/y 写本地 transform=视觉/根放缩(ui-zoom.ts 契约)
      setView((v) => clampView({ ...v, x: d.ox + (ev.clientX - d.sx) / zoomScale(), y: d.oy + (ev.clientY - d.sy) / zoomScale() }));
    };
    const onUp = (): void => {
      dragRef.current = null;
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
  }, [zoom]);
  // G14.2xx 滚轮缩放挂原生非被动监听:preventDefault 挡背景聊天流跟滚(lightbox 在 .chat
  // 滚动祖先内),focal=指针位置绕点缩放
  useEffect(() => {
    if (!zoom) return;
    const el = bodyRef.current;
    if (el === null) return;
    const onWheel = (ev: WheelEvent): void => {
      ev.preventDefault();
      const r = el.getBoundingClientRect();
      const z = zoomScale();
      zoomAtRef.current(ev.deltaY < 0 ? 1.15 : 1 / 1.15, {
        x: (ev.clientX - r.left) / z - r.width / (2 * z),
        y: (ev.clientY - r.top) / z - r.height / (2 * z),
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom]);
  return (
    <div className="mermaid-block">
      <div ref={inlineRef} className="mermaid-inline">
        <Mermaid
          chart={chart}
          draft={draft}
          onStatus={(ok, msg) => {
            if (draft) {
              setRenderOk(null);
              return;
            }
            setRenderOk(ok);
            setErrorMsg(ok ? null : (msg ?? null));
          }}
        />
      </div>
      {/* 草稿/在途不挂动作钮;成败落定后再显 */}
      {renderOk !== null && !draft && (
        <div className="mermaid-actions">
          {renderOk && (
            <TipButton className="sx-tip-right" tip={t('Zoom', '放大')} label="zoom mermaid" icon={<Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />} onClick={() => setZoom(true)} />
          )}
          <TipButton
            className="sx-tip-right"
            tip={status === 'ok' ? t('Copied', '已复制') : t('Copy', '复制')}
            label="copy mermaid"
            icon={status === 'ok' ? <Check size={14} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => copyChart(errorMsg !== null ? `${errorMsg}\n\n${chart}` : chart)}
          />
        </div>
      )}
      {/* mermaid 预览 portal 到 body:.chat-unit 的 contain:layout 是其 fixed 后代的
          包含块,原地挂载会把 inset:0 面板压进消息块内——与产物菜单「飞了」同根 */}
      {zoom && createPortal(
        <div
          className="mermaid-lightbox"
          role="dialog"
          aria-label={t('Mermaid preview', 'Mermaid 预览')}
          onClick={() => setZoom(false)}
        >
          {/* 拖动平移:svg wrapper 上 mousedown 捕获,window move/up 驱动(钳制在 clampView);
              滚轮缩放=原生非被动监听挂 body(绕指针);内容=克隆 SVG(G14.122,开盒时 useEffect 填充);
              动作钮随体(不遮标签条) */}
          <div
            ref={bodyRef}
            className="mermaid-lightbox-body"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => {
              dragRef.current = { sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y };
            }}
          >
            <div className="mermaid-lb-actions" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
              <button type="button" aria-label={t('Zoom out', '缩小')} onClick={() => zoomAt(1 / 1.2)}>−</button>
              {/* G14.117 缩放百分比(− + 之间);方框钮=复位视图 */}
              <span className="mermaid-lb-zoom">{Math.round(view.s * 100)}%</span>
              <button type="button" aria-label={t('Zoom in', '放大')} onClick={() => zoomAt(1.2)}>+</button>
              <button type="button" aria-label={t('Reset view', '复位')} onClick={() => setView({ x: 0, y: 0, s: 1 })}>
                <Square size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button type="button" aria-label={t('Close', '关闭')} onClick={() => setZoom(false)}>✕</button>
            </div>
            <div
              ref={panRef}
              className="mermaid-lb-pan"
              style={{ transform: `translate(${view.x}px, ${view.y}px)`, cursor: dragRef.current !== null ? 'grabbing' : 'grab' }}
            />
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
