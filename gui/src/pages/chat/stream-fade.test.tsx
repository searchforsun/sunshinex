import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { MarkdownCached, STREAM_FADE_WINDOW, mdComponentsPlain, wrapStreamFade } from './md-render';
import { ChatEntryView } from './EntryViews';
import type { ChatEntry } from '../../chat-reducer';

const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('流式尾块平滑淡入（增量段挂载淡入）', () => {
  it('只包裹末尾窗口文本、新段整段落 sx-stream-chunk；总量与文本不变', () => {
    const md = `${'a'.repeat(70)}尾部`;
    const { container } = render(<MarkdownCached md={md} components={mdComponentsPlain} draft />);
    expect(container.textContent).toBe(md);
    const spans = [...container.querySelectorAll('.sx-stream-chunk')];
    expect(spans.length).toBe(1);
    expect(spans[0]!.textContent).toBe(md.slice(-STREAM_FADE_WINDOW));
  });

  it('流式追加只给新段包 span：旧段文本/节点冻结，窗口外旧段回落普通文本；结构等价全新挂载', () => {
    const stream = render(<MarkdownCached md={'开始'} components={mdComponentsPlain} draft />);
    expect(stream.container.querySelector('.sx-stream-chunk')?.textContent).toBe('开始');
    const firstSpan = stream.container.querySelector('.sx-stream-chunk');
    stream.rerender(<MarkdownCached md={'开始 流式输出一段新文本'} components={mdComponentsPlain} draft />);
    const chunks = [...stream.container.querySelectorAll('.sx-stream-chunk')];
    expect(chunks.map((n) => n.textContent).join('')).toBe('开始 流式输出一段新文本');
    expect(chunks[0]).toBe(firstSpan);
    expect(chunks.map((n) => n.textContent)).toEqual(['开始', ' 流式输出一段新文本']);
    // 超过窗口的旧段退出淡入窗口（回落普通文本）
    const long = `开始 流式输出一段新文本${'续'.repeat(STREAM_FADE_WINDOW)}`;
    stream.rerender(<MarkdownCached md={long} components={mdComponentsPlain} draft />);
    expect(stream.container.textContent).toBe(long);
    const wrappedChars = [...stream.container.querySelectorAll('.sx-stream-chunk')].reduce((n, el) => n + (el.textContent ?? '').length, 0);
    expect(wrappedChars).toBeLessThanOrEqual(STREAM_FADE_WINDOW);
    // 淡入 span 只是瞬时视觉层：剥掉后与全新挂载的 markdown DOM 结构等价
    const strip = (html: string): string => html.replace(/<span class="sx-stream-chunk">([^<]*)<\/span>/g, '$1');
    const fresh = render(<MarkdownCached md={long} components={mdComponentsPlain} draft />);
    expect(strip(stream.container.innerHTML)).toBe(strip(fresh.container.innerHTML));
  });

  it('代码围栏与自定义芯片件不被包文本 span；普通正文照常淡入', () => {
    const md = '正文 **加粗** [app.ts](./src/app.ts)\n\n```ts\nconst a = 1;\n```';
    const { container } = render(<MarkdownCached md={md} components={mdComponentsPlain} draft />);
    expect(container.querySelector('pre .sx-stream-chunk')).toBeNull();
    expect(container.querySelector('.file-link .sx-stream-chunk')).toBeNull();
    expect(container.querySelector('strong .sx-stream-chunk')).not.toBeNull();
    expect(container.textContent).toContain('const a = 1;');
  });

  it('wrapStreamFade 纯函数：空节点原样、追加新段新 id、旧段保留、超窗裁剪', () => {
    expect(wrapStreamFade(null).node).toBeNull();
    const first = wrapStreamFade('abc');
    expect(first.next.chunks.map((c) => c.text)).toEqual(['abc']);
    const firstView = render(<>{first.node}</>);
    expect(firstView.container.querySelector('.sx-stream-chunk')?.textContent).toBe('abc');
    const second = wrapStreamFade('abcdef', first.next);
    expect(second.next.chunks.map((c) => [c.text, c.id])).toEqual([['abc', first.next.chunks[0]!.id], ['def', first.next.nextId]]);
    const long = wrapStreamFade('x'.repeat(STREAM_FADE_WINDOW + 10));
    expect(long.next.chunks.map((c) => c.text)).toEqual(['x'.repeat(STREAM_FADE_WINDOW)]);
  });

  it('CSS 锚：文本段与流式芯片挂载淡入动画、opacity 合成不改布局', () => {
    expect(css).toContain('@keyframes sx-stream-fade { from { opacity: 0; } to { opacity: 1; } }');
    expect(css).toContain('.sx-stream-chunk { animation: sx-stream-fade 220ms var(--ease-enter) 100ms both; }');
    expect(css).toMatch(/\.entry-stream-tail-md :is\(a, \.file-link, \.code-block, \.table-wrap, \.mermaid-block, \.md-image\) \{ animation: sx-stream-fade 220ms var\(--ease-enter\) both; \}/);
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
