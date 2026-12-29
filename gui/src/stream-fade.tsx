import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

/** 流式尾部平滑显示（适度时间片渐显）：按输出时间片聚合新内容，同片共享一条纯 opacity 渐显
 *  时间线（linear；片首短暂延迟后淡入，片内后续到达段按绝对片起点折算 animation-delay）——新字符
 *  平滑淡入、无模糊无毛玻璃，尾巴短于旧 900ms 版而不失渐显观感。片过期后回落普通文本；
 *  正文（MarkdownCached）与输入框建议（StreamFadeText）共用本模块同一时间线。 */
export const STREAM_FADE_DURATION_MS = 700;
export const STREAM_FADE_DELAY_MS = 100;
export const STREAM_FADE_SLICE_MS = 100;
export interface StreamFadeChunk { start: number; text: string; id: number; delay: number; expiresAt: number }
export interface StreamFadeState { text: string; chunks: StreamFadeChunk[]; nextId: number; sliceStart: number }
export interface StreamFadeSegment { start: number; end: number; key: string; delayMs: number }
export const EMPTY_STREAM_FADE: StreamFadeState = { text: '', chunks: [], nextId: 1, sliceStart: Number.NEGATIVE_INFINITY };

export function streamClock(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
function chunkAnimationDelay(expiresAt: number, now: number): number {
  const animStart = expiresAt - STREAM_FADE_DURATION_MS; // sliceStart + STREAM_FADE_DELAY_MS
  return Math.round(animStart - now); // 正=未到片首等待；负=已进入渐显相位
}
/** 由上一拍状态推进时间片：共同前缀/后缀内且未过期的旧块保留（markdown 标记闭合导致渲染文本
 *  去标记时不重触发整段渐显——后缀按偏移重映射并折算当前动画相位）；新内容加入当前时间片
 *  （超过片宽新开片），片内后续段用负 delay 对齐片起点；过期旧块释放回落普通文本。 */
export function nextStreamFadeState(prev: StreamFadeState, text: string, now: number): StreamFadeState {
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
export function fadeSegmentsForRange(at: number, length: number, chunks: readonly StreamFadeChunk[], now: number): StreamFadeSegment[] {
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
 *  style（动画自然前进）；markdown 结构闭合/列表变松散/高亮重分词/组件重挂导致 span 重挂时按
 *  当前相位续播，不把旧内容的旧 delay 当新延迟从 opacity 0 重闪。 */
const FadeChunkSpan = memo(function FadeChunkSpan({ children, delay }: { children: ReactNode; delay: number }): JSX.Element {
  const initialDelayRef = useRef(delay);
  return <span className="sx-stream-chunk" style={{ animationDelay: `${initialDelayRef.current}ms` }}>{children}</span>;
}, (prev, next) => prev.children === next.children);
/** 按绝对偏移把文本切出渐显 span（代码块/高亮节点共用；过期段不包裹） */
export function renderFadedText(text: string, at: number, segments: readonly StreamFadeSegment[]): ReactNode[] {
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
/** 按绝对字符偏移给文本段套渐显 span（正文遍历与纯文本建议共用） */
export function wrapRangeText(text: string, at: number, chunks: readonly StreamFadeChunk[], now: number): ReactNode {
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
/** 纯文本时间片渐显包装（输入框建议等无 markdown 结构的面复用正文同款时间线） */
export function wrapPlainStreamFade(
  text: string,
  prev: StreamFadeState = EMPTY_STREAM_FADE,
  now: number = streamClock(),
): { node: ReactNode; next: StreamFadeState } {
  const next = nextStreamFadeState(prev, text, now);
  if (next.chunks.length === 0) return { node: text, next };
  return { node: wrapRangeText(text, 0, next.chunks, now), next };
}
/** 流式渐显渲染生命周期（正文/输入框建议共用）：渲染期推进时间片、提交后落状态、到期定时
 *  bump 触发清理——过期 span 回落普通文本不积留合成层。active=false 时清空状态并返回 null。 */
export function useStreamFadeState(
  active: boolean,
  wrap: (prev: StreamFadeState, now: number) => { node: ReactNode; next: StreamFadeState },
): ReactNode | null {
  const fadeRef = useRef<StreamFadeState>(EMPTY_STREAM_FADE);
  const nextFadeRef = useRef<StreamFadeState>(EMPTY_STREAM_FADE);
  const [, bumpFade] = useState(0);
  let body: ReactNode | null = null;
  let expiry = 0;
  if (!active) {
    nextFadeRef.current = EMPTY_STREAM_FADE;
  } else {
    const wrapped = wrap(fadeRef.current, streamClock());
    nextFadeRef.current = wrapped.next;
    body = wrapped.node;
    for (const c of wrapped.next.chunks) expiry = Math.max(expiry, c.expiresAt);
  }
  useLayoutEffect(() => {
    fadeRef.current = active ? nextFadeRef.current : EMPTY_STREAM_FADE;
  });
  useEffect(() => {
    if (!active || expiry <= 0) return;
    const timer = window.setTimeout(() => bumpFade((v) => v + 1), Math.max(0, expiry - streamClock()) + 20);
    return () => window.clearTimeout(timer);
  });
  return body;
}
/** 单段流式文本渐显（输入框 ghost 建议等无 markdown 面）：与正文共用同一时间片渐显时间线 */
export function StreamFadeText({ text }: { text: string }): JSX.Element {
  const body = useStreamFadeState(text !== '', (prev, now) => wrapPlainStreamFade(text, prev, now));
  return <>{body ?? text}</>;
}
