import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { BoardEmptyState } from './tab-bits';

/**
 * 侧栏页签统一空态(2026-12-25 用户裁定):大号加黑标题 + 可选小号简短说明,上下左右居中。
 * jsdom 无布局,居中形态以 app.css 静态锚锁住;组件面锁 hint 可选语义。
 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
const rule = (selector: string): string => {
  const i = css.indexOf(selector);
  expect(i, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', i);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
};

describe('BoardEmptyState 统一空态', () => {
  it('标题必显、说明可选', () => {
    const noHint = render(<BoardEmptyState title="No items" />);
    expect(noHint.container.querySelector('.board-empty-title')?.textContent).toBe('No items');
    expect(noHint.container.querySelector('.board-empty-hint')).toBeNull();
    noHint.unmount();

    const withHint = render(<BoardEmptyState title="No items" hint="Items appear here." />);
    expect(withHint.container.querySelector('.board-empty-title')?.textContent).toBe('No items');
    expect(withHint.container.querySelector('.board-empty-hint')?.textContent).toBe('Items appear here.');
  });

  it('空态上下左右居中:flex:1 撑满父容器 + 双向 center', () => {
    const body = rule('.board-empty-state {');
    expect(body).toContain('flex: 1 1 auto');
    expect(body).toContain('align-items: center');
    expect(body).toContain('justify-content: center');
  });

  it('大号加黑标题 + 小号说明', () => {
    expect(rule('.board-empty-title {')).toContain('font-size: calc(18px * var(--fz))');
    expect(rule('.board-empty-title {')).toContain('font-weight: 600');
    expect(rule('.board-empty-hint {')).toContain('font-size: calc(14px * var(--fz))');
  });

  it('块级父容器补 flex 列,空态方可纵向居中', () => {
    expect(rule('.sx-changes-scroll {')).toContain('flex-direction: column');
    expect(rule('.sx-artifacts-page {')).toContain('flex-direction: column');
    // 欢迎页会话绑定页签空态在 .sx-tabbody 块级滚动体内：补 height:100% 才真正上下居中
    expect(rule('.sx-tabbody > .sx-tab-empty {')).toContain('height: 100%');
  });

  it('页签加载态用默认小号常规字重(14px/400),复用空态样式会变粗变大', () => {
    const loading = rule('.sx-tab-loading {');
    expect(loading).toContain('font-size: calc(14px * var(--fz))');
    expect(loading).toContain('font-weight: 400');
    expect(loading).toContain('color: var(--fg-tertiary)');
    const files = readFileSync(resolve(process.cwd(), 'src/pages/Files.tsx'), 'utf8');
    const registry = readFileSync(resolve(process.cwd(), 'src/tabs/registry.tsx'), 'utf8');
    expect(files).toContain('sx-tab-loading');
    expect(registry).toContain('sx-tab-loading');
  });
});
