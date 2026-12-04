import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { highlightFence } from '../../highlight';
// 4C-2 契约常量与组件单点直出(折叠逻辑全在 CodeBlock 内面,不经 md 管线也可全测;
// 管线集成另设一条 renderMdCached 用例钉 pre→CodeBlock 接线)
import { CODE_COLLAPSE_THRESHOLD, CODE_PREVIEW_LINES, CodeBlock, mdComponentsPlain, renderMdCached } from './md-render';

/** 行数可控的围栏源码:每行独立单行语句(ts)——无跨行 token,textContent 按行数计稳妥 */
function fenceCode(n: number): string {
  const out: string[] = [];
  for (let i = 0; i < n; i += 1) out.push(`const a${i} = ${i};`);
  return out.join('\n');
}

/** pre>code 内 DOM 文本行数(textContent 保留原生 \n,span 不增字符) */
function domLines(container: HTMLElement): number {
  const code = container.querySelector('pre code');
  expect(code).not.toBeNull();
  return (code!.textContent ?? '').split('\n').length;
}

function footBtn(container: HTMLElement): HTMLButtonElement {
  return container.querySelector('button.code-foot') as HTMLButtonElement;
}

describe('4C-2 CodeBlock >300 行折叠', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(() => Promise.resolve()) },
      configurable: true,
    });
  });

  it('契约常量钉值:阈值 300 / 预览 80', () => {
    expect(CODE_COLLAPSE_THRESHOLD).toBe(300);
    expect(CODE_PREVIEW_LINES).toBe(80);
  });

  it('300 行(≤阈值)块 DOM 与无折叠基线逐位同构:高亮全文+无折叠条+无包裹层', () => {
    const code = fenceCode(CODE_COLLAPSE_THRESHOLD); // 300 行:恰好不折叠(>300 才折叠)
    const { container } = render(<CodeBlock code={code} lang="ts" />);
    // 无折叠条、无额外包裹层:code-block 子元素恰为 [code-head, pre](今日结构)
    const block = container.querySelector('.code-block')!;
    expect(block.children).toHaveLength(2);
    expect(block.children[0]!.classList.contains('code-head')).toBe(true);
    expect(block.children[1]!.tagName).toBe('PRE');
    expect(footBtn(container)).toBeNull();
    // 高亮面=无折叠基线(改前公式 highlightFence(全文, lang) 逐字节同值)
    const html = container.querySelector('pre code')!.innerHTML;
    expect(html).toBe(highlightFence(code, 'ts'));
    expect(domLines(container)).toBe(300);
  });

  it('301 行(>阈值)块默认只渲前 80 行预览+折叠条(行数 N 随流式帧更新)', () => {
    const code = fenceCode(301);
    const { container } = render(<CodeBlock code={code} lang="ts" />);
    expect(domLines(container)).toBe(CODE_PREVIEW_LINES);
    const previewHtml = container.querySelector('pre code')!.innerHTML;
    expect(previewHtml).toBe(highlightFence(fenceCode(CODE_PREVIEW_LINES), 'ts'));
    const text = container.querySelector('pre code')!.textContent ?? '';
    expect(text).toContain('const a0 = 0;');
    expect(text).toContain(`const a${CODE_PREVIEW_LINES - 1} = ${CODE_PREVIEW_LINES - 1};`);
    expect(text).not.toContain(`const a${CODE_PREVIEW_LINES} = ${CODE_PREVIEW_LINES};`);
    expect(text).not.toContain('const a300 = 300;');
    // 折叠条文案(测试语言钉 en):含总行数 N
    expect(footBtn(container).textContent).toBe(`Collapsed, 301 lines · Expand all`);
    expect(footBtn(container).getAttribute('aria-expanded')).toBe('false');
  });

  it('折叠条点开渲染全量 301 行,再点收起回 80 行预览(状态块实例私有)', () => {
    const code = fenceCode(301);
    const { container } = render(<CodeBlock code={code} lang="ts" />);
    expect(domLines(container)).toBe(CODE_PREVIEW_LINES);
    fireEvent.click(footBtn(container));
    expect(domLines(container)).toBe(301);
    expect(container.querySelector('pre code')!.textContent).toContain('const a300 = 300;');
    expect(footBtn(container).textContent).toBe('Collapse');
    expect(footBtn(container).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(footBtn(container));
    expect(domLines(container)).toBe(CODE_PREVIEW_LINES);
    expect(footBtn(container).textContent).toBe('Collapsed, 301 lines · Expand all');
  });

  it('复制钮恒取完整原文:折叠态与展开态各点一次,均收到 301 行全量源码', async () => {
    const code = fenceCode(301);
    const { container } = render(<CodeBlock code={code} lang="ts" />);
    fireEvent.click(container.querySelector('button[aria-label="copy code"]')!);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(code);
    fireEvent.click(footBtn(container)); // 展开
    fireEvent.click(container.querySelector('button[aria-label="copy code"]')!);
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(code);
    expect((navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mock.calls.every((c) => c[0] === code)).toBe(true);
  });

  it('流式增量跨阈值帧不闪挂全量:上一帧 ≤300 全量,跨过 301 的下一渲染直接落 80 行预览', () => {
    const { container, rerender } = render(<CodeBlock code={fenceCode(250)} lang="ts" />);
    expect(domLines(container)).toBe(250);
    rerender(<CodeBlock code={fenceCode(CODE_COLLAPSE_THRESHOLD)} lang="ts" />);
    expect(domLines(container)).toBe(300); // 阈值内维持今日全量行为
    rerender(<CodeBlock code={fenceCode(301)} lang="ts" />);
    expect(domLines(container)).toBe(CODE_PREVIEW_LINES); // 跨阈值帧=预览,无全量中间帧
    rerender(<CodeBlock code={fenceCode(305)} lang="ts" />);
    expect(domLines(container)).toBe(CODE_PREVIEW_LINES); // 继续流式仍只挂预览,N 跟涨
    expect(footBtn(container).textContent).toBe('Collapsed, 305 lines · Expand all');
    fireEvent.click(footBtn(container));
    expect(domLines(container)).toBe(305);
  });

  it('折叠态随块实例复位:重挂后同一 301 行块回到折叠预览(useState 内面,非模块级)', () => {
    const code = fenceCode(301);
    const first = render(<CodeBlock code={code} lang="ts" />);
    fireEvent.click(footBtn(first.container));
    expect(domLines(first.container)).toBe(301);
    first.unmount();
    const second = render(<CodeBlock code={code} lang="ts" />);
    expect(domLines(second.container)).toBe(CODE_PREVIEW_LINES); // 新实例折叠态复位
    expect(footBtn(second.container).textContent).toBe('Collapsed, 301 lines · Expand all');
  });

  it('管线集成:renderMdCached+组件工厂路径下 301 行围栏同样折叠为 80 行预览', () => {
    const md = '```ts\n' + fenceCode(301) + '\n```\n';
    const { container } = render(<>{renderMdCached(md, mdComponentsPlain)}</>);
    expect(container.querySelector('.code-block')).not.toBeNull();
    expect(domLines(container)).toBe(CODE_PREVIEW_LINES);
    expect(footBtn(container).textContent).toBe('Collapsed, 301 lines · Expand all');
  });
});
