import { SessionEvent } from '../types';
import { toolCallLine } from './tool-verbs';
import { commandActivityLabel } from './command-entry';
import type { ToolDisplayMeta } from '../harness/tools';

/** 活任务阶段（瞬态不落 journal，规格 §4）：idle=无任务、thinking=等待首 token/动作、responding=正文流式中、tool-pending=有未决调用、tool-awaiting=审批挂起 */
export type LiveTaskPhase = 'idle' | 'thinking' | 'responding' | 'tool-pending' | 'tool-awaiting';

export interface ActiveCall {
  callId: string;
  verb: string;
  /** 调用行全形（toolCallLine 同源口径，如 "SPAWN 调研:AI 层"）：活动行呈任务名而非裸动词 */
  target: string;
  startedAt: number;
}

/** 模型请求自动重连指示（瞬态）：attempt=第几次重连（1-based），max=重连上限 */
export interface RetryNotice {
  attempt: number;
  max: number;
  reason?: string;
}

export interface LiveTaskState {
  phase: LiveTaskPhase;
  activeCalls: ActiveCall[];
  retry?: RetryNotice;
}

export function initialTaskState(): LiveTaskState {
  return { phase: 'idle', activeCalls: [] };
}

function withoutRetry(s: LiveTaskState): LiveTaskState {
  if (s.retry === undefined) return s;
  const next = { ...s };
  delete next.retry;
  return next;
}

/** 事件流→活任务状态（单点纯函数，规格 §4.2）：只消费三态相关事件，其余零扰动返回原引用。
 *  meta 显式注入（P2 Task 1 去单例）：调用方传 runtime.toolDisplay（缺省回落进程级兜底表） */
export function applyTaskState(s: LiveTaskState, e: SessionEvent, meta?: Readonly<Record<string, ToolDisplayMeta>>): LiveTaskState {
  switch (e.type) {
    case 'model-start':
      return { phase: 'thinking', activeCalls: [] };
    case 'model-retry': {
      const p = e.payload ?? {};
      if (p.recovered === true) return withoutRetry(s);
      const attempt = typeof p.attempt === 'number' ? p.attempt : 0;
      const max = typeof p.max === 'number' ? p.max : 0;
      if (!(attempt > 0 && max > 0)) return s;
      if (s.retry?.attempt === attempt && s.retry.max === max && s.retry.reason === (typeof p.reason === 'string' && p.reason.length > 0 ? p.reason : undefined)) return s;
      const reason = typeof p.reason === 'string' && p.reason.length > 0 ? p.reason : undefined;
      return { ...s, retry: { attempt, max, ...(reason !== undefined ? { reason } : {}) } };
    }
    case 'token': {
      const clean = withoutRetry(s);
      return clean.phase === 'responding' ? clean : { ...clean, phase: 'responding' };
    }
    case 'reasoning':
      return withoutRetry(s);
    case 'tool-call': {
      const callId = typeof e.payload?.callId === 'string' ? e.payload.callId : '';
      if (callId.length === 0) return s;
      const clean = withoutRetry(s);
      if (clean.activeCalls.some((c) => c.callId === callId)) return { ...clean, phase: 'tool-pending' };
      const name = e.text ?? '';
      const call: ActiveCall = {
        callId,
        verb: name,
        target: name.startsWith('/') ? commandActivityLabel(name) : toolCallLine(name, e.payload?.input, meta),
        startedAt: Date.now(),
      };
      return { phase: 'tool-pending', activeCalls: [...clean.activeCalls, call] };
    }
    case 'tool-result': {
      const callId = typeof e.payload?.callId === 'string' ? e.payload.callId : '';
      if (callId.length === 0) return s;
      const clean = withoutRetry(s);
      const activeCalls = clean.activeCalls.filter((c) => c.callId !== callId);
      if (activeCalls.length === clean.activeCalls.length) return clean;
      if (activeCalls.length > 0) return { ...clean, activeCalls };
      return { phase: 'thinking', activeCalls };
    }
    case 'done':
    case 'error':
      return initialTaskState();
    default:
      return s;
  }
}
