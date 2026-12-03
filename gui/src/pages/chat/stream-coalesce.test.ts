import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '../../../../src/types';
import { applyChatEvent, initialChatState } from '../../chat-reducer';
import { coalesceStreamBatch } from './stream-coalesce';

describe('coalesceStreamBatch (4A-3)', () => {
  it('merges adjacent main-chain token and reasoning events while preserving boundaries', () => {
    const batch: SessionEvent[] = [
      { type: 'reasoning', text: 'think ', ts: 1 },
      { type: 'reasoning', text: 'more', ts: 2 },
      { type: 'token', text: 'hel', ts: 3 },
      { type: 'token', text: 'lo', ts: 4 },
      { type: 'token', text: 'sub', ts: 5, payload: { subagent: 'w1' } },
      { type: 'token', text: '!', ts: 6 },
      { type: 'tool-call', text: 'read', ts: 7, payload: { callId: 'c1', input: { path: 'a.ts' } } },
      { type: 'token', text: 'after', ts: 8 },
    ];
    const merged = coalesceStreamBatch(batch);
    expect(merged).toHaveLength(6);
    expect(merged[0]).toEqual({ type: 'reasoning', text: 'think more', ts: 2 });
    expect(merged[1]).toEqual({ type: 'token', text: 'hello', ts: 4 });
    expect(merged[2]?.payload?.subagent).toBe('w1');
    expect(merged[3]).toEqual({ type: 'token', text: '!', ts: 6 });

    // Reducer output is identical to reducing unmerged batch event-by-event
    let sRaw = initialChatState();
    for (const ev of batch) sRaw = applyChatEvent(sRaw, ev);
    let sMerged = initialChatState();
    for (const ev of merged) sMerged = applyChatEvent(sMerged, ev);
    expect(sMerged.entries.map((e) => [e.kind, e.md])).toEqual(sRaw.entries.map((e) => [e.kind, e.md]));
  });
});
