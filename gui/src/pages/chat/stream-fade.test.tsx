import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { MarkdownCached, mdComponentsPlain, wrapStreamFade } from './md-render';
import { ChatEntryView } from './EntryViews';
import { STREAM_FADE_DELAY_MS, STREAM_FADE_DURATION_MS, STREAM_FADE_SLICE_MS, StreamFadeText } from '../../stream-fade';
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
    expect(first.next.chunks[0]).toMatchObject({ text: '第一行', delay: STREAM_FADE_DELAY_MS, expiresAt: t0 + STREAM_FADE_DELAY_MS + STREAM_FADE_DURATION_MS });
    const firstId = first.next.chunks[0]!.id;

    // 40ms 后追加：仍属同一时间片，delay 对齐片首 100ms 延迟（同片整体平滑收束）
    const second = wrapStreamFade('第一行\n第二行', first.next, t0 + 40);
    expect(second.next.chunks[0]).toMatchObject({ id: firstId, delay: STREAM_FADE_DELAY_MS, expiresAt: t0 + STREAM_FADE_DELAY_MS + STREAM_FADE_DURATION_MS });
    expect(second.next.chunks[1]).toMatchObject({ text: '\n第二行', delay: STREAM_FADE_DELAY_MS - 40, expiresAt: t0 + STREAM_FADE_DELAY_MS + STREAM_FADE_DURATION_MS });

    // 140ms 后追加：超过片宽 ≤100ms，新开片、delay 回片首延迟
    const third = wrapStreamFade('第一行\n第二行\n第三行', second.next, t0 + 140);
    expect(third.next.sliceStart).toBe(t0 + 140);
    expect(third.next.chunks[third.next.chunks.length - 1]).toMatchObject({
      text: '\n第三行',
      delay: STREAM_FADE_DELAY_MS,
      expiresAt: t0 + 140 + STREAM_FADE_DELAY_MS + STREAM_FADE_DURATION_MS,
    });

    // 第二片到期后：旧片均释放回落普通文本，只包新尾段
    const late = t0 + 140 + STREAM_FADE_DELAY_MS + STREAM_FADE_DURATION_MS;
    const fourth = wrapStreamFade('第一行\n第二行\n第三行\n末行', third.next, late);
    expect(fourth.next.chunks).toHaveLength(1);
    expect(fourth.next.chunks[0]).toMatchObject({ text: '\n末行', delay: STREAM_FADE_DELAY_MS });
    expect(fourth.next.chunks.every((c) => c.expiresAt > late)).toBe(true);
    expect(STREAM_FADE_SLICE_MS).toBeLessThan(STREAM_FADE_DURATION_MS);
  });

  it('输入框单段文本复用正文同一条时间片渐显（StreamFadeText）：旧 span 复用、相位折算、过期回落', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const view = render(<StreamFadeText text="继续" />);
    const first = [...view.container.querySelectorAll('.sx-stream-chunk')];
    expect(first).toHaveLength(1);
    expect(first[0]!.textContent).toBe('继续');
    expect((first[0] as HTMLElement).style.animationDelay).toBe('100ms');

    now.mockReturnValue(1040);
    view.rerender(<StreamFadeText text="继续运行测试" />);
    const merged = [...view.container.querySelectorAll('.sx-stream-chunk')];
    expect(merged[0]).toBe(first[0]);
    expect(merged.map((n) => n.textContent).join('')).toBe('继续运行测试');
    expect((merged[merged.length - 1] as HTMLElement).style.animationDelay).toBe('60ms');

    now.mockReturnValue(3000);
    view.rerender(<StreamFadeText text="继续运行测试并提交" />);
    expect(view.container.textContent).toBe('继续运行测试并提交');
    const after = [...view.container.querySelectorAll('.sx-stream-chunk')];
    expect(after.every((n) => (n.textContent ?? '').includes('并提交'))).toBe(true);
    expect((after[0] as HTMLElement).style.animationDelay).toBe('100ms');
  });

  it('同一批次多元素共享同一条渐显时间线；旧节点/延迟冻结，过期后回落普通文本', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const stream = render(<MarkdownCached md={'第一段'} components={mdComponentsPlain} draft />);
    const initial = [...stream.container.querySelectorAll('.sx-stream-chunk')];
    expect(initial).toHaveLength(1);
    expect((initial[0] as HTMLElement).style.animationDelay).toBe('100ms');

    now.mockReturnValue(1040);
    stream.rerender(<MarkdownCached md={'第一段 第二段'} components={mdComponentsPlain} draft />);
    const chunks = [...stream.container.querySelectorAll('.sx-stream-chunk')];
    expect(chunks[0]).toBe(initial[0]);
    expect(chunks.map((n) => n.textContent).join('')).toBe('第一段 第二段');
    expect((chunks[1] as HTMLElement).style.animationDelay).toBe('60ms');

    now.mockReturnValue(1200);
    stream.rerender(<MarkdownCached md={'第一段 第二段 第三段'} components={mdComponentsPlain} draft />);
    const latest = [...stream.container.querySelectorAll('.sx-stream-chunk')];
    expect((latest[latest.length - 1] as HTMLElement).style.animationDelay).toBe('100ms');

    now.mockReturnValue(3000);
    stream.rerender(<MarkdownCached md={'第一段 第二段 第三段 第四段'} components={mdComponentsPlain} draft />);
    expect(stream.container.textContent).toBe('第一段 第二段 第三段 第四段');
    const after = [...stream.container.querySelectorAll('.sx-stream-chunk')];
    expect(after.every((n) => (n.textContent ?? '').includes('第四段'))).toBe(true);
  });

  it('表格/链接/行内代码/代码块纳入同一时间片渐显（仅 Mermaid/图片跳过）', () => {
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
    const codeSpans = [...container.querySelectorAll('.code-block pre code .sx-stream-chunk')];
    expect(codeSpans.length).toBeGreaterThan(0);
    expect(codeSpans.map((n) => n.textContent ?? '').join('')).toBe('const a = 1;');
    // 高亮 token 结构保留（span.hljs-keyword 等仍在）
    expect(container.querySelector('.code-block pre code .hljs-keyword')).not.toBeNull();
    // 同批输出（无论跨表格单元格/链接/代码行）共享同一时间线
    expect(new Set(delays(container.querySelectorAll('.sx-stream-chunk')))).toEqual(new Set(['100ms']));
    expect(container.textContent).toContain('const a = 1;');
  });

  it('markdown 标记闭合改变渲染文本（**粗体**/反引号）不重触发整段渐显：后缀重映射并折算当前相位', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const view = render(<MarkdownCached md={'说明 **重点'} components={mdComponentsPlain} draft />);
    expect(view.container.textContent).toBe('说明 **重点');
    const before = [...view.container.querySelectorAll('.sx-stream-chunk')];
    expect(before.map((n) => n.textContent).join('')).toBe('说明 **重点');
    now.mockReturnValue(1040);
    view.rerender(<MarkdownCached md={'说明 **重点**'} components={mdComponentsPlain} draft />);
    expect(view.container.textContent).toBe('说明 重点');
    const after = [...view.container.querySelectorAll('.sx-stream-chunk')];
    expect(after.map((n) => n.textContent).join('')).toBe('说明 重点');
    // 旧文已显示过：不从头重播；映射后的“重点”按片首 100ms 延迟扣已过 40ms 续播
    expect(after.some((n) => (n as HTMLElement).style.animationDelay === '60ms')).toBe(true);
    // 前缀 DOM span 复用（无重挂闪）
    expect(after[0]).toBe(before[0]);
    // 行内代码闭合同理：`x -> x
    now.mockReturnValue(1000);
    view.rerender(<MarkdownCached md={'行内 `code'} components={mdComponentsPlain} draft />);
    now.mockReturnValue(1050);
    view.rerender(<MarkdownCached md={'行内 `code`'} components={mdComponentsPlain} draft />);
    expect(view.container.textContent).toBe('行内 code');
    const inline = [...view.container.querySelectorAll('code .sx-stream-chunk')];
    expect(inline.map((n) => n.textContent).join('')).toBe('code');
    expect((inline[0] as HTMLElement).style.animationDelay).toBe('50ms');
  });

  it('代码块流式 React 高亮节点：保留嵌套 hljs/实体文本，追加不重建 <code> 与旧渐显 span', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const view = render(<MarkdownCached md={'```ts\nconst a = 1;\n'} components={mdComponentsPlain} draft />);
    const code = view.container.querySelector('.code-block pre code')!;
    const oldSpan = code.querySelector('.sx-stream-chunk') as HTMLElement;
    expect(code.textContent).toBe('const a = 1;');
    expect(code.querySelector('.hljs-keyword')).not.toBeNull();
    expect(oldSpan).not.toBeNull();
    expect(oldSpan.style.animationDelay).toBe('100ms');

    now.mockReturnValue(1040);
    view.rerender(<MarkdownCached md={'```ts\nconst a = 1;\nconst b = 2;\n'} components={mdComponentsPlain} draft />);
    expect(view.container.querySelector('.code-block pre code')).toBe(code);
    expect(code.textContent).toBe('const a = 1;\nconst b = 2;');
    const spans = [...code.querySelectorAll('.sx-stream-chunk')];
    expect(spans[0]).toBe(oldSpan);
    expect((spans[spans.length - 1] as HTMLElement).style.animationDelay).toBe('60ms');
    expect(code.querySelector('.hljs-number')?.textContent).toBe('1');

    const nestedMd = '```ts\nconst s = `<b>${a}</b>`;\n```';
    view.rerender(<MarkdownCached md={nestedMd} components={mdComponentsPlain} draft />);
    const nestedCode = view.container.querySelector('.code-block pre code')!;
    expect(nestedCode.textContent).toBe('const s = `<b>${a}</b>`;');
    expect(nestedCode.querySelector('.hljs-string .hljs-subst')).not.toBeNull();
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
    expect((oldCellSpan as HTMLElement).style.animationDelay).toBe('100ms');
    const cells = [...view.container.querySelectorAll('tbody td .sx-stream-chunk')].map((s) => [
      s.textContent,
      (s as HTMLElement).style.animationDelay,
    ]);
    expect(cells).toEqual([['1', '100ms'], ['2', '100ms'], ['3', '84ms'], ['4', '84ms']]);
  });

  it('CSS 锚：适度时长+100ms 延迟纯 opacity 渐显（无 blur）、链接/代码/表格不整体重播容器淡入、prefers-reduced-motion 关动画', () => {
    expect(css).toContain('@keyframes sx-stream-fade { from { opacity: 0; } to { opacity: 1; } }');
    expect(css).toContain('.sx-stream-chunk { animation: sx-stream-fade 700ms linear 100ms both; will-change: opacity; }');
    expect(css).toContain(`${STREAM_FADE_DURATION_MS}ms`);
    expect(css).toContain(`${STREAM_FADE_DELAY_MS}ms`);
    expect(css).not.toContain('sx-stream-chunk-fade');
    expect(css).toMatch(/\.entry-stream-block :is\(\.mermaid-block, \.md-image\) \{ animation: sx-stream-fade 700ms linear 100ms both; \}/);
    const blockFadeSelectors = [...css.matchAll(/\.entry-stream-block :is\(([^)]*)\)/g)].map((m) => m[1] ?? '');
    expect(blockFadeSelectors.length).toBeGreaterThan(0);
    for (const sel of blockFadeSelectors) expect(sel).not.toMatch(/\ba\b|\.file-link|\.code-block|\.table-wrap/);
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toMatch(/\.entry-md-body > \.entry-stream-block:last-child > :last-child \{ margin-bottom: 0; \}/);
    expect(css).toMatch(/\.entry-md-body > \.entry-stream-block:first-child > :first-child \{ margin-top: 0; \}/);
  });

  it('markdown 结构闭合不动已显文本：外链闭合标签文本重挂到 <a> 时按当前相位续播，不拿旧 delay 从 0 重闪', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const base: ChatEntry = { key: 's-link', kind: 'assistant', md: '参考 [链接](https://example', streaming: true };
    const view = render(<ChatEntryView entry={base} />);
    expect(view.container.textContent).toBe('参考 链接');
    const before = [...view.container.querySelectorAll('.sx-stream-chunk')];
    expect(delays(view.container.querySelectorAll('.sx-stream-chunk'))).toEqual(['100ms']);
    now.mockReturnValue(1050);
    view.rerender(<ChatEntryView entry={{ ...base, md: '参考 [链接](https://example.com)' }} />);
    expect(view.container.textContent).toBe('参考 链接');
    expect(view.container.querySelector('a .sx-stream-chunk')?.textContent).toBe('链接');
    const after = [...view.container.querySelectorAll('.sx-stream-chunk')];
    // 前缀 span 原样复用；“链接”移入 <a> 重挂 → 片首(1100) 折算当前相位 50ms，而非旧 100ms
    expect(after[0]).toBe(before[0]);
    expect((view.container.querySelector('a .sx-stream-chunk') as HTMLElement).style.animationDelay).toBe('50ms');
    expect(after.every((n) => (n as HTMLElement).style.animationDelay === '50ms' || n === before[0])).toBe(true);
  });

  it('列表变松散（空行续列表项）重建 <p> 包裹层时，旧条目 span 重挂按当前相位续播而非归零重闪', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const view = render(<MarkdownCached md={'- 第一项\n- 第二项'} components={mdComponentsPlain} draft />);
    expect(delays(view.container.querySelectorAll('.sx-stream-chunk'))).toEqual(['100ms', '100ms']);
    now.mockReturnValue(1050);
    view.rerender(<MarkdownCached md={'- 第一项\n- 第二项\n\n- '} components={mdComponentsPlain} draft />);
    // 松散列表给 li 加 <p> 包裹 → span 重挂；文本未变（prev.text===text）也要按绝对片起点折算 50ms
    expect(delays(view.container.querySelectorAll('.sx-stream-chunk'))).toEqual(['50ms', '50ms']);
  });

  it('代码高亮重分词（co → const）移动旧文本到 hljs token 内时，重挂 span 按当前相位续播', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const view = render(<MarkdownCached md={'```ts\nco'} components={mdComponentsPlain} draft />);
    const before = [...view.container.querySelectorAll('.code-block pre code .sx-stream-chunk')];
    expect(before.map((n) => n.textContent).join('')).toBe('co');
    now.mockReturnValue(1050);
    view.rerender(<MarkdownCached md={'```ts\nconst'} components={mdComponentsPlain} draft />);
    const after = [...view.container.querySelectorAll('.code-block pre code .sx-stream-chunk')];
    expect(view.container.querySelector('.code-block pre code')?.textContent).toBe('const');
    expect(after.every((n) => (n as HTMLElement).style.animationDelay === '50ms')).toBe(true);
  });

  it('流式分块稳定：追加新段落不重挂已完成块（消渲染后闪一下）', () => {
    const entry: ChatEntry = { key: 's-block', kind: 'assistant', md: '第一段\n\n第二段', streaming: true };
    const view = render(<ChatEntryView entry={entry} />);
    const blocks0 = [...view.container.querySelectorAll('.entry-stream-block')];
    expect(blocks0).toHaveLength(2);
    const firstP = blocks0[0]!.querySelector('p');
    expect(blocks0[1]!.classList.contains('entry-stream-tail-md')).toBe(true);
    view.rerender(<ChatEntryView entry={{ ...entry, md: '第一段\n\n第二段\n\n第三段' }} />);
    const blocks1 = [...view.container.querySelectorAll('.entry-stream-block')];
    expect(blocks1).toHaveLength(3);
    expect(blocks1[0]).toBe(blocks0[0]);
    expect(blocks1[0]!.querySelector('p')).toBe(firstP);
    expect(blocks1[1]).toBe(blocks0[1]);
    expect(blocks1[1]!.classList.contains('entry-stream-tail-md')).toBe(false);
    expect(blocks1[2]!.classList.contains('entry-stream-tail-md')).toBe(true);
  });

  it('收流保持同一 head+tail DOM（不切静态整树）：已显段落节点原样保留，无重挂跳动', () => {
    const base: ChatEntry = { key: 's-keep', kind: 'assistant', md: '第一段', streaming: true };
    const view = render(<ChatEntryView entry={base} />);
    const p = view.container.querySelector('.entry-stream-tail-md p');
    expect(p).not.toBeNull();
    view.rerender(<ChatEntryView entry={{ key: 's-keep', kind: 'assistant', md: '第一段' }} />);
    expect(view.container.querySelector('.entry-stream-tail-md p')).toBe(p);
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
