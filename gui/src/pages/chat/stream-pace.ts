import { useEffect, useRef, useState } from 'react';

/**
 * 流式正文输出平滑器：移植开源 smooth-stream-text（MIT）的 pacing 核心算法——
 * 每帧按 `desired = pending / effectiveTargetLatency` 求目标速率，速率以 adaptMs 指数缓动，
 * 夹在 [minCharsPerSecond, maxCharsPerSecond]；游标以浮点 exact 累加、按 grapheme 边界切出，
 * 流结束（closed）后 targetLatency 在 settleMs 内线性衰减追平，超 maxLatencyMs 直接落到全文。
 * 与手写版本的关键差异：逐 rAF 帧推进（不按 30fps 批提交）、保留小数累积（不会在小 backlog
 * 时停摆）、closed 走 settle 而非立即弹全文。
 * 测试面同步直出（沿用 use-session-events 的 MODE=test 测试缝，用例逐帧即时断言）。
 */

export interface PacerOptions {
  /** 稳态目标延迟（ms）：pending / target 即期望速率 */
  readonly targetLatencyMs: number;
  /** 速率缓动时间常数（ms） */
  readonly adaptMs: number;
  readonly minCharsPerSecond: number;
  readonly maxCharsPerSecond: number;
  /** 闭流/静默后目标延迟线性衰减时长（ms） */
  readonly settleMs: number;
  /** 输入静默宽限（ms）：超过后才开始 settle 衰减 */
  readonly idleGraceMs: number;
  /** 积压预计排空时间超此值直接落到全文（切后台/大段历史等安全阀） */
  readonly maxLatencyMs: number;
  /** 单帧 dt 上限（ms） */
  readonly maxFrameMs: number;
}

/** 对齐开源默认 pacing 参数（smooth-stream-text defaultPacing） */
export const STREAM_PACE_CONFIG: PacerOptions = {
  targetLatencyMs: 180,
  adaptMs: 250,
  minCharsPerSecond: 12,
  maxCharsPerSecond: 900,
  settleMs: 400,
  idleGraceMs: 200,
  maxLatencyMs: 2000,
  maxFrameMs: 100,
};

export interface PacerState {
  rate: number;
  exact: number;
}

export function createPacerState(cursor = 0): PacerState {
  return { rate: STREAM_PACE_CONFIG.minCharsPerSecond / 1000, exact: cursor };
}

export function effectiveTargetLatency(
  closed: boolean,
  msSinceClose: number,
  msSinceLastInput: number,
  opts: PacerOptions = STREAM_PACE_CONFIG,
): number {
  const elapsed = closed ? msSinceClose : msSinceLastInput - opts.idleGraceMs;
  if (elapsed <= 0) return opts.targetLatencyMs;
  if (opts.settleMs <= 0) return 0;
  return opts.targetLatencyMs * Math.max(0, 1 - elapsed / opts.settleMs);
}

export function stepPacer(
  state: PacerState,
  input: { pending: number; dtMs: number; closed: boolean; msSinceLastInput: number; msSinceClose: number },
  opts: PacerOptions = STREAM_PACE_CONFIG,
): PacerState {
  const target = effectiveTargetLatency(input.closed, input.msSinceClose, input.msSinceLastInput, opts);
  const min = opts.minCharsPerSecond / 1000;
  const max = opts.maxCharsPerSecond / 1000;
  const desired = target > 0 ? input.pending / target : Number.POSITIVE_INFINITY;
  const alpha = opts.adaptMs > 0 ? 1 - Math.exp(-input.dtMs / opts.adaptMs) : 1;
  let rate: number;
  if (!Number.isFinite(desired)) rate = max;
  else if (Number.isFinite(state.rate)) rate = state.rate + (desired - state.rate) * alpha;
  else rate = desired;
  rate = Math.min(max, Math.max(min, rate));
  const exact = state.exact + (input.dtMs > 0 ? rate * input.dtMs : 0);
  return { rate, exact };
}

const graphemeSegmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

/** 行尾/代理对/组合字符安全边界（≤ index 的最近 grapheme 边界） */
function graphemeBoundary(text: string, index: number): number {
  if (index <= 0) return 0;
  if (index >= text.length) return text.length;
  if (graphemeSegmenter !== null) {
    const from = Math.max(0, index - 64);
    let best = from;
    for (const seg of graphemeSegmenter.segment(text.slice(from, Math.min(text.length, index + 8)))) {
      const at = from + seg.index;
      if (at > index) break;
      best = at;
    }
    return best;
  }
  const low = text.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = text.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) return index - 2;
  }
  return index;
}

const STREAM_SMOOTH_ON = (import.meta as { env?: { MODE?: string } }).env?.MODE !== 'test';

/** 流式正文平滑显示 hook：streaming 期间逐帧吐出前缀；结束走 settle 追平；测试态直出全文 */
export function useSmoothStreamText(fullText: string, streaming: boolean): string {
  const [shown, setShown] = useState(fullText);
  const shownRef = useRef(fullText);
  const sourceRef = useRef(fullText);
  const cursorRef = useRef(fullText.length);
  const pacerRef = useRef<PacerState>(createPacerState(fullText.length));
  const closedRef = useRef(false);
  const closedAtRef = useRef(Number.POSITIVE_INFINITY);
  const lastInputAtRef = useRef(0);
  const lastTickAtRef = useRef(0);
  const wasStreamingRef = useRef(streaming);
  const rafRef = useRef<number | null>(null);
  const tickRef = useRef<(ts: number) => void>(() => undefined);

  const cancelRaf = (): void => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };
  const commit = (next: string): void => {
    if (next === shownRef.current) return;
    shownRef.current = next;
    setShown(next);
  };
  const commitCursor = (): void => {
    commit(sourceRef.current.slice(0, cursorRef.current));
  };
  const resetTo = (text: string, now: number): void => {
    cancelRaf();
    sourceRef.current = text;
    cursorRef.current = text.length;
    pacerRef.current = createPacerState(text.length);
    closedRef.current = false;
    closedAtRef.current = Number.POSITIVE_INFINITY;
    lastInputAtRef.current = now;
    lastTickAtRef.current = 0;
    commit(text);
  };
  const schedule = (): void => {
    if (rafRef.current !== null) return;
    if (lastTickAtRef.current === 0) {
      lastTickAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
    rafRef.current = requestAnimationFrame((ts) => {
      rafRef.current = null;
      tickRef.current(ts);
    });
  };

  tickRef.current = (ts: number): void => {
    if (!STREAM_SMOOTH_ON) return;
    const source = sourceRef.current;
    if (cursorRef.current >= source.length) return;
    const last = lastTickAtRef.current;
    const dt = last === 0 ? 0 : Math.max(0, Math.min(STREAM_PACE_CONFIG.maxFrameMs, ts - last));
    lastTickAtRef.current = ts;
    const now = ts;
    const pending = source.length - cursorRef.current;
    const projectedLagMs = pending / (STREAM_PACE_CONFIG.maxCharsPerSecond / 1000);
    const pastDeadline = closedRef.current && now - closedAtRef.current > STREAM_PACE_CONFIG.settleMs * 2;
    if (projectedLagMs > STREAM_PACE_CONFIG.maxLatencyMs || pastDeadline) {
      cursorRef.current = source.length;
      pacerRef.current = { rate: pacerRef.current.rate, exact: cursorRef.current };
      commitCursor();
      closedRef.current = false;
      return;
    }
    const nextPacer = stepPacer(pacerRef.current, {
      pending,
      dtMs: dt,
      closed: closedRef.current,
      msSinceLastInput: now - lastInputAtRef.current,
      msSinceClose: closedRef.current ? now - closedAtRef.current : Number.POSITIVE_INFINITY,
    });
    pacerRef.current = nextPacer.exact > source.length
      ? { rate: nextPacer.rate, exact: source.length }
      : nextPacer;
    const desired = Math.min(Math.floor(pacerRef.current.exact), source.length);
    const next = graphemeBoundary(source, desired);
    if (next > cursorRef.current) cursorRef.current = next;
    commitCursor();
    if (cursorRef.current < source.length) {
      schedule();
    } else {
      closedRef.current = false;
    }
  };

  useEffect(() => {
    if (!STREAM_SMOOTH_ON) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prevSource = sourceRef.current;
    if (!fullText.startsWith(prevSource)) {
      // 非追加（重置/切换会话/改写）：直接对齐全文
      resetTo(fullText, now);
      return;
    }
    const appended = fullText.length > prevSource.length;
    if (fullText !== prevSource) {
      sourceRef.current = fullText;
      if (appended) lastInputAtRef.current = now;
    }
    if (streaming) {
      closedRef.current = false;
      closedAtRef.current = Number.POSITIVE_INFINITY;
      wasStreamingRef.current = true;
    } else if (wasStreamingRef.current) {
      if (cursorRef.current < fullText.length) {
        if (!closedRef.current) {
          closedRef.current = true;
          closedAtRef.current = now;
        }
      } else {
        wasStreamingRef.current = false;
      }
    } else if (cursorRef.current < fullText.length) {
      // 历史/非流式整段：直接显示，不做重放
      resetTo(fullText, now);
      return;
    }
    if (cursorRef.current < sourceRef.current.length) {
      // 空闲后新输入：重置帧时钟（同源实现 onInput:无在途 tick 时 lastTickAt=now），首帧 dt 不吞空档
      if (rafRef.current === null) lastTickAtRef.current = now;
      schedule();
    }
  }, [fullText, streaming]);

  useEffect(() => () => cancelRaf(), []);

  if (!STREAM_SMOOTH_ON) return fullText;
  return shown;
}
