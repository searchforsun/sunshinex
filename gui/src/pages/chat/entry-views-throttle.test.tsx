import { describe, expect, it } from 'vitest';
import { resolveTailThrottleMs, STREAM_FENCE_TAIL_MS, STREAM_LONG_TAIL_CHARS } from './EntryViews';

describe('EntryViews streaming tail throttle (4A-2)', () => {
  it('throttles unclosed code fences at STREAM_FENCE_TAIL_MS (fixes dead A && !A bug)', () => {
    const r = resolveTailThrottleMs(true, '```ts\nconst x = 1;');
    expect(r.mermaidDraft).toBe(false);
    expect(r.throttleMs).toBe(STREAM_FENCE_TAIL_MS);
  });

  it('keeps mermaid draft on its own throttle path (throttleMs=0, mermaidDraft=true)', () => {
    const r = resolveTailThrottleMs(true, '```mermaid\ngraph TD\nA-->B');
    expect(r.mermaidDraft).toBe(true);
    expect(r.throttleMs).toBe(0);
  });

  it('throttles long non-fenced tails (e.g., large tables) once >= STREAM_LONG_TAIL_CHARS', () => {
    const row = '| col1 | col2 | col3 | col4 |\n';
    const bigTable = row.repeat(Math.ceil(STREAM_LONG_TAIL_CHARS / row.length) + 1);
    expect(resolveTailThrottleMs(true, bigTable)).toEqual({ mermaidDraft: false, throttleMs: STREAM_FENCE_TAIL_MS });
  });

  it('flushes immediately (throttleMs=0) for short text, closed fences, or when streaming ends', () => {
    expect(resolveTailThrottleMs(true, 'short paragraph')).toEqual({ mermaidDraft: false, throttleMs: 0 });
    expect(resolveTailThrottleMs(true, '```ts\nconst x = 1;\n```')).toEqual({ mermaidDraft: false, throttleMs: 0 });
    expect(resolveTailThrottleMs(false, '```ts\nconst x = 1;')).toEqual({ mermaidDraft: false, throttleMs: 0 });
  });
});
