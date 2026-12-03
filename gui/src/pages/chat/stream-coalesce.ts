import type { SessionEvent } from '../../../../src/types';

/** 可合并增量判定(4A-3):仅主流(token/reasoning)且非子智能体轨道——payload.subagent 标记的
 *  帧走另轨投影(主流零条目),合并会跨轨拼接文本;其余事件类型是段边界/结构面,一律保持原样 */
function isCoalescableDelta(e: SessionEvent): boolean {
  if (e.type !== 'token' && e.type !== 'reasoning') return false;
  if (e.payload !== undefined && typeof e.payload.subagent === 'string') return false;
  return true;
}

/** Merge adjacent main-chain token/reasoning deltas inside one 32ms stream flush. */
export function coalesceStreamBatch(batch: ReadonlyArray<SessionEvent>): SessionEvent[] {
  if (batch.length <= 1) return batch.slice();
  const out: SessionEvent[] = [];
  for (const ev of batch) {
    const prev = out.length > 0 ? out[out.length - 1]! : undefined;
    if (
      prev !== undefined &&
      isCoalescableDelta(prev) &&
      isCoalescableDelta(ev) &&
      prev.type === ev.type
    ) {
      out[out.length - 1] = {
        ...prev,
        text: `${prev.text ?? ''}${ev.text ?? ''}`,
        ts: ev.ts,
      };
    } else {
      out.push(ev);
    }
  }
  return out;
}
