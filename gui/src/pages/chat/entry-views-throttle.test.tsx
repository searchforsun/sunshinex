import { describe, expect, it } from 'vitest';
import { resolveTailThrottleMs } from './EntryViews';

describe('EntryViews streaming tail throttle（2026-12-28 全正文平滑口径）', () => {
  it('未闭合代码围栏不再降频渲染（mermaidDraft=false，throttleMs=0）', () => {
    const r = resolveTailThrottleMs(true, '```ts\nconst x = 1;');
    expect(r).toEqual({ mermaidDraft: false, throttleMs: 0 });
  });

  it('mermaid 未闭合保留草稿标记（成图链自带节流，throttleMs=0）', () => {
    const r = resolveTailThrottleMs(true, '```mermaid\ngraph TD\nA-->B');
    expect(r).toEqual({ mermaidDraft: true, throttleMs: 0 });
  });

  it('超长非围栏尾块（大表格/长清单）同样不降频', () => {
    const row = '| col1 | col2 | col3 | col4 |\n';
    const bigTable = row.repeat(80);
    expect(resolveTailThrottleMs(true, bigTable)).toEqual({ mermaidDraft: false, throttleMs: 0 });
  });

  it('短文本/围栏闭合/流结束均直通渲染', () => {
    expect(resolveTailThrottleMs(true, 'short paragraph')).toEqual({ mermaidDraft: false, throttleMs: 0 });
    expect(resolveTailThrottleMs(true, '```ts\nconst x = 1;\n```')).toEqual({ mermaidDraft: false, throttleMs: 0 });
    expect(resolveTailThrottleMs(false, '```ts\nconst x = 1;')).toEqual({ mermaidDraft: false, throttleMs: 0 });
  });
});
