import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import {
  MarkdownCached,
  STREAM_FADE_DURATION_MS,
  STREAM_FADE_SLICE_MS,
  mdComponentsPlain,
  wrapStreamFade,
} from './md-render';
import { ChatEntryView } from './EntryViews';
import type { ChatEntry } from '../../chat-reducer';

const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const delays = (nodes: NodeListOf<Element>): string[] =>
  [...nodes].map((n) => (n as HTMLElement).style.animationDelay || '0ms');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('流式尾部平滑显示（时间片整体渐显）', () => {
  it('按输出时间片聚合：片内后续段负 delay 对齐片起点；超片宽开新片；过期旧片释放', () => {
    const t0 = 1000;
    const first = wrapStreamFade('第一行', undefined, t0);
    expect(first.next.chunks).toHaveLength(1);
    expect(first.next.chunks[0]).toMatchObject({ text: '第一行', delay: 0, expiresAt: t0 + STREAM_FADE_DURATION_MS });
    const firstId = first.next.chunks[0]!.id;

    // 40ms 后追加：仍属同一时间片，负 delay 对齐片起点（同片整体平滑收束）
    const second = wrapStreamFade('第一行\n第二行', first.next, t0 + 40);
    expect(second.next.chunks[0]).toMatchObject({ id: firstId, delay: 0, expiresAt: t0 + STREAM_FADE_DURATION_MS });
    expect(second.next.chunks[1]).toMatchObject({ text: '\n第二行', delay: -40, expiresAt: t0 + STREAM_FADE_DURATION_MS });

    // 140ms 后追加：超过片宽 ≤100ms，新开片、delay 归 0
    const third = wrapStreamFade('第一行\n第二行\n第三行', second.next, t0 + 140);
    expect(third.next.sliceStart).toBe(t0 + 140);
    expect(third.next.chunks[third.next.chunks.length - 1]).toMatchObject({
      text: '\n第三行',
      delay: 0,
      expiresAt: t0 + 140 + STREAM_FADE_DURATION_MS,
    });

    // 第二片到期后：旧片均释放回落普通文本，只包新尾段
    const late = t0 + 140 + STREAM_FADE_DURATION_MS;
    const fourth = wrapStreamFade('第一行\n第二行\n第三行\n末行', third.next, late);
    expect(fourth.next.chunks).toHaveLength(1);
    expect(fourth.next.chunks[0]).toMatchObject({ text: '\n末行', delay: 0 });
    expect(fourth.next.chunks.every((c) => c.expiresAt > late)).toBe(true);
    expect(STREAM_FADE_SLICE_MS).toBeLessThan(STREAM_FADE_DURATION_MS);
  });

  it('同一批次多元素共享同一条渐显时间线；旧节点/延迟冻结，过期后回落普通文本', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const stream = render(<MarkdownCached md={'第一段'} components={mdComponentsPlain} draft />);
    const initial = [...stream.container.querySelectorAll('.sx-stream-chunk')];
    expect(initial).toHaveLength(1);
    expect((initial[0] as HTMLElement).style.animationDelay).toBe('0ms');

    now.mockReturnValue(1040);
    stream.rerender(<MarkdownCached md={'第一段 第二段'} components={mdComponentsPlain} draft />);
    const chunks = [...stream.container.querySelectorAll('.sx-stream-chunk')];
    expect(chunks[0]).toBe(initial[0]);
    expect(chunks.map((n) => n.textContent).join('')).toBe('第一段 第二段');
    expect((chunks[1] as HTMLElement).style.animationDelay).toBe('-40ms');

    now.mockReturnValue(1200);
    stream.rerender(<MarkdownCached md={'第一段 第二段 第三段'} components={mdComponentsPlain} draft />);
    const latest = [...stream.container.querySelectorAll('.sx-stream-chunk')];
    expect((latest[latest.length - 1] as HTMLElement).style.animationDelay).toBe('0ms');

    now.mockReturnValue(2100);
    stream.rerender(<MarkdownCached md={'第一段 第二段 第三段 第四段'} components={mdComponentsPlain} draft />);
    expect(stream.container.textContent).toBe('第一段 第二段 第三段 第四段');
    const after = [...stream.container.querySelectorAll('.sx-stream-chunk')];
    expect(after.every((n) => (n.textContent ?? '').includes('第四段'))).toBe(true);
  });

  it('表格/链接/行内代码纳入同一时间片渐显；代码围栏/Mermaid 等重件跳过', () => {
    const md = [
      '| 列A | 列B |',
      '| --- | --- |',
      '| 一 | 二 |',
      '',
      '[外链](https://example.com) 与 `inlineCode`',
      '',
      '```ts',
      'const a = 1;',
      '```',
    ].join('\n');
    const { container } = render(<MarkdownCached md={md} components={mdComponentsPlain} draft />);
    const tableSpans = [...container.querySelectorAll('.table-block .sx-stream-chunk')];
    expect(tableSpans.length).toBeGreaterThan(0);
    expect(container.querySelector('table')?.textContent).toContain('列A');
    expect(container.querySelector('a .sx-stream-chunk')).not.toBeNull();
    expect(container.querySelector('code .sx-stream-chunk')).not.toBeNull();
    expect(container.querySelector('pre .sx-stream-chunk')).toBeNull();
    // 同批输出（无论跨表格单元格/链接/代码行）共享同一时间线
    expect(new Set(delays(container.querySelectorAll('.sx-stream-chunk')))).toEqual(new Set(['0ms']));
    expect(container.textContent).toContain('const a = 1;');
  });

  it('表格流式增行：旧单元格 DOM/span 与时间线不重挂（结构空白节点不击穿旧块，整表不闪）', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const md = '| A | B |\n| --- | --- |\n| 1 | 2 |\n';
    const view = render(<MarkdownCached md={md} components={mdComponentsPlain} draft />);
    const table = view.container.querySelector('table');
    const oldCellSpan = view.container.querySelector('tbody td .sx-stream-chunk');
    now.mockReturnValue(1016);
    view.rerender(<MarkdownCached md={`${md}| 3 | 4 |\n`} components={mdComponentsPlain} draft />);
    expect(view.container.querySelector('table')).toBe(table);
    expect(view.container.querySelector('tbody td .sx-stream-chunk')).toBe(oldCellSpan);
    expect((oldCellSpan as HTMLElement).style.animationDelay).toBe('0ms');
    const cells = [...view.container.querySelectorAll('tbody td .sx-stream-chunk')].map((s) => [
      s.textContent,
      (s as HTMLElement).style.animationDelay,
    ]);
    expect(cells).toEqual([['1', '0ms'], ['2', '0ms'], ['3', '-16ms'], ['4', '-16ms']]);
  });

  it('CSS 锚：时间片纯 opacity 线性渐显（无 blur 廉价模糊/不触发重栅格化）、prefers-reduced-motion 关动画', () => {
    expect(css).toContain('@keyframes sx-stream-fade { from { opacity: 0; } to { opacity: 1; } }');
    expect(css).toContain('.sx-stream-chunk { animation: sx-stream-fade 900ms linear both; will-change: opacity; }');
    expect(css).toContain(`${STREAM_FADE_DURATION_MS}ms`);
    expect(css.match(/@keyframes sx-stream-fade \{[\s\S]*?\n\}/)?.[0] ?? '').not.toContain('blur');
    expect(css).toMatch(/\.entry-stream-tail-md :is\(a, \.file-link, \.code-block, \.table-wrap, \.mermaid-block, \.md-image\) \{ animation: sx-stream-fade 480ms cubic-bezier\(0\.22, 0\.61, 0\.36, 1\) both; \}/);
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });
});

describe('流式半截链接不外露原始字段（集成）', () => {
  it('文件/目录/实体链接在途只显标签，闭合后恢复芯片', () => {
    const base: ChatEntry = { key: 's1', kind: 'assistant', md: '参考 [报告](D:/a/report', streaming: true };
    const view = render(<ChatEntryView entry={base} />);
    expect(view.container.textContent).toContain('报告');
    expect(view.container.textContent).not.toContain('D:/a');
    expect(view.container.textContent).not.toContain('](');
    view.rerender(<ChatEntryView entry={{ ...base, md: '参考 [报告](D:/a/report.md)' }} />);
    expect(view.container.querySelector('.file-link')?.textContent).toBe('report.md');

    const ent: ChatEntry = { key: 's2', kind: 'assistant', md: '看 [会话](session:sess_raw', streaming: true };
    view.rerender(<ChatEntryView entry={ent} />);
    expect(view.container.textContent).toContain('会话');
    expect(view.container.textContent).not.toContain('session:');
    view.rerender(<ChatEntryView entry={{ ...ent, md: '看 [会话](session:sess_raw)' }} />);
    expect(view.container.querySelector('.entity-link')?.textContent).toBe('会话');
  });
});
