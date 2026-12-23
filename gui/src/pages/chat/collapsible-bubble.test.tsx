import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CollapsibleBubble } from './entry-user-bubble';

/**
 * 折叠用户气泡首帧/切签钉(2026-12-23「进入带折叠气泡的子智能体一瞬展开残影」):
 * ① 隐藏页签(keep-alive display:none)量得 scrollHeight=0 不清 clamped——切回不撤限高滚动态;
 * ② 限高自首帧常驻 + CSS overflow hidden 兜底——隐藏挂载首帧也不会溢出底框;
 * ③ 超限阈值=限高本身(不再 +8 静默裁切,170 即出展开钮)。
 * jsdom 无布局:scrollHeight 由 prototype 桩驱动;RO 手动触发模拟隐藏/显形。
 */
class RoStub {
  static instances: RoStub[] = [];
  cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
    RoStub.instances.push(this);
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  trigger(): void {
    this.cb([], this as unknown as ResizeObserver);
  }
}

let scrollHeight = 0;

beforeEach(() => {
  scrollHeight = 0;
  RoStub.instances = [];
  globalThis.ResizeObserver = RoStub;
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => scrollHeight });
});

afterEach(() => {
  delete (HTMLElement.prototype as unknown as { scrollHeight?: unknown }).scrollHeight;
  // @ts-expect-error test stub cleanup
  delete globalThis.ResizeObserver;
});

const LONG_TEXT = 'x'.repeat(4000);
const bubble = (): JSX.Element => <CollapsibleBubble text={LONG_TEXT} render={(md) => <div>{md}</div>} />;
const scrollEl = (): HTMLElement => document.querySelector('.user-bubble-scroll') as HTMLElement;
const fireRo = (): void => {
  act(() => RoStub.instances.forEach((r) => r.trigger()));
};

describe('CollapsibleBubble 首帧限高与切签驻留', () => {
  it('切走(量测 0)不清 clamped,切回不闪:限高滚动态与展开钮保持', () => {
    scrollHeight = 500;
    render(bubble());
    expect(scrollEl().className).toContain('user-bubble-clamped');
    expect(screen.getByRole('button', { name: 'Expand' })).toBeDefined();
    // 页签切走:display:none → RO 量得 0
    scrollHeight = 0;
    fireRo();
    expect(scrollEl().className).toContain('user-bubble-clamped'); // 不被清 false
    expect(screen.getByRole('button', { name: 'Expand' })).toBeDefined();
    // 切回:首帧即滚动态(无需等下一次 RO 才补类)
    scrollHeight = 500;
    fireRo();
    expect(scrollEl().className).toContain('user-bubble-clamped');
  });

  it('隐藏挂载首帧已有限高(maxHeight 内联)且 CSS 底限 overflow hidden 兜溢出', () => {
    scrollHeight = 0; // 隐藏挂载:量测不可得
    render(bubble());
    expect(scrollEl().className).not.toContain('user-bubble-clamped'); // 未量测不谎报滚动态
    expect(scrollEl().style.maxHeight).toBe('168px'); // 首帧即限高(不必等 RO 状态回灌)
    const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
    const i = css.indexOf('.user-bubble-scroll {');
    expect(i).toBeGreaterThanOrEqual(0);
    const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
    expect(body).toContain('overflow-y: hidden');
    // 显形后 RO 量得真值→补滚动态与展开钮
    scrollHeight = 500;
    fireRo();
    expect(scrollEl().className).toContain('user-bubble-clamped');
    expect(screen.getByRole('button', { name: 'Expand' })).toBeDefined();
  });

  it('超限阈值=限高本身:scrollHeight 170(>168,<=176)即判超限出展开钮', () => {
    scrollHeight = 170;
    render(bubble());
    expect(scrollEl().className).toContain('user-bubble-clamped');
    expect(screen.getByRole('button', { name: 'Expand' })).toBeDefined();
  });

  it('短气泡不受影响:无限高滚动态无展开钮', () => {
    scrollHeight = 100;
    render(bubble());
    expect(scrollEl().className).not.toContain('user-bubble-clamped');
    expect(screen.queryByRole('button', { name: 'Expand' })).toBeNull();
  });
});
