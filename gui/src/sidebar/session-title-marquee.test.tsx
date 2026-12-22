import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render } from '@testing-library/react';
import {
  startTitleMarquee,
  titleGapOf,
  titleOverflowOf,
  TITLE_MARQUEE_DELAY_MS,
  TITLE_MARQUEE_GAP_EM,
  TITLE_MARQUEE_PAUSE_MS,
  TITLE_MARQUEE_SPEED_PX_PER_S,
} from './title-marquee';
import { SessionRow } from './project-menu-util';

/**
 * 主菜单截断会话标题 hover 环形跑马灯(2026-12-22 用户裁定):
 * 标题当成一个环——末尾与下一标题开头留固定字符间距(2em),hover 停留 1s 后按固定像素速度
 * 匀速向左走完一整圈(标题整宽+间距)正好回到原位,停 1s 再走一圈;移开/点击/拖拽即归位。
 * 时长=一圈距离/速度(不是固定秒数);环形副本走 CSS ::after 伪元素(不进 DOM 文本)。
 */
function targets(titleWidth = 180, clientWidth = 140): { summary: HTMLSpanElement; inner: HTMLSpanElement } {
  const summary = document.createElement('span');
  const inner = document.createElement('span');
  inner.textContent = '截断标题示例';
  summary.appendChild(inner);
  summary.style.fontSize = '14px';
  summary.style.setProperty('--cut-overflow', `${titleWidth - clientWidth}px`);
  Object.defineProperty(summary, 'scrollWidth', { configurable: true, value: titleWidth });
  Object.defineProperty(summary, 'clientWidth', { configurable: true, value: clientWidth });
  return { summary, inner };
}

describe('会话标题悬停环形跑马灯(固定速度 · 一圈回到原位)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('溢出距离优先读 --cut-overflow,缺省回退 DOM 实测;收尾间距=2em', () => {
    const { summary } = targets(180, 140);
    expect(titleOverflowOf(summary)).toBe(40);
    expect(titleGapOf(summary)).toBe(14 * TITLE_MARQUEE_GAP_EM);
    const fallback = document.createElement('span');
    Object.defineProperty(fallback, 'scrollWidth', { configurable: true, value: 180 });
    Object.defineProperty(fallback, 'clientWidth', { configurable: true, value: 120 });
    expect(titleOverflowOf(fallback)).toBe(60);
  });

  it('一圈距离=标题整宽+字符间距,时长按固定速度随整圈距离线性变化', () => {
    for (const titleWidth of [140, 200, 260]) {
      const { summary, inner } = targets(titleWidth, 100);
      const lap = titleWidth + 14 * TITLE_MARQUEE_GAP_EM;
      const stop = startTitleMarquee(summary, inner);
      vi.advanceTimersByTime(TITLE_MARQUEE_DELAY_MS);
      expect(inner.getAttribute('data-marquee-copy')).toBe('截断标题示例');
      expect(inner.style.getPropertyValue('--cut-marquee-gap')).toBe(`${14 * TITLE_MARQUEE_GAP_EM}px`);
      expect(inner.style.transition).toBe(`transform ${Math.round((lap / TITLE_MARQUEE_SPEED_PX_PER_S) * 1000)}ms linear`);
      expect(inner.style.transform).toBe(`translateX(-${lap}px)`);
      stop();
    }
  });

  it('hover 1s 后启动;走完一整圈副本落回原位,停 1s 再走下一圈;中途停止立即归位', () => {
    const { summary, inner } = targets(180, 140);
    const gap = 14 * TITLE_MARQUEE_GAP_EM;
    const lap = 180 + gap;
    const scrollMs = Math.round((lap / TITLE_MARQUEE_SPEED_PX_PER_S) * 1000);
    const stop = startTitleMarquee(summary, inner);
    vi.advanceTimersByTime(TITLE_MARQUEE_DELAY_MS - 1);
    expect(inner.style.transform).toBe('');
    vi.advanceTimersByTime(1);
    expect(inner.style.transition).toBe(`transform ${scrollMs}ms linear`);
    expect(inner.style.transform).toBe(`translateX(-${lap}px)`);
    // 走完一整圈:回到原位(与副本帧重合)
    vi.advanceTimersByTime(scrollMs);
    expect(inner.style.transition).toBe('none');
    expect(inner.style.transform).toBe('translateX(0)');
    // 停 1s 后再走下一圈
    vi.advanceTimersByTime(TITLE_MARQUEE_PAUSE_MS - 1);
    expect(inner.style.transform).toBe('translateX(0)');
    vi.advanceTimersByTime(1);
    expect(inner.style.transition).toBe(`transform ${scrollMs}ms linear`);
    expect(inner.style.transform).toBe(`translateX(-${lap}px)`);
    // 松开/移开:撤副本并清内联样式回基础态(归位)
    stop();
    expect(inner.hasAttribute('data-marquee-copy')).toBe(false);
    expect(inner.style.getPropertyValue('--cut-marquee-gap')).toBe('');
    expect(inner.style.transition).toBe('');
    expect(inner.style.transform).toBe('');
    vi.advanceTimersByTime(10000);
    expect(inner.style.transform).toBe('');
    expect(inner.hasAttribute('data-marquee-copy')).toBe(false);
  });

  it('未溢出不启动', () => {
    const { summary, inner } = targets(100, 100);
    const stop = startTitleMarquee(summary, inner);
    vi.advanceTimersByTime(5000);
    expect(inner.style.transform).toBe('');
    expect(inner.hasAttribute('data-marquee-copy')).toBe(false);
    stop();
  });

  it('CSS 环形副本伪元素带间距(收尾字符距离)', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
    const rule = '.sx-session-row .session-summary-inner[data-marquee-copy]::after';
    const i = css.indexOf(rule);
    expect(i).toBeGreaterThanOrEqual(0);
    const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
    expect(body).toContain('content: attr(data-marquee-copy)');
    expect(body).toContain('margin-left: var(--cut-marquee-gap, 28px)');
  });

  it('SessionRow 集成:悬停截断标题启动环形跑马灯,移开撤副本归位', () => {
    const { container, unmount } = render(
      <SessionRow
        rowId="r1"
        label="很长的截断会话标题"
        info={{}}
        updatedAt={Date.now()}
        active={false}
        running={false}
        unseen={false}
        busy={false}
        onOpen={() => {}}
        confirmId=""
        onArm={() => {}}
        onConfirm={() => {}}
      />,
    );
    const summary = container.querySelector('.session-summary') as HTMLElement;
    const inner = container.querySelector('.session-summary-inner') as HTMLElement;
    summary.setAttribute('data-cut', '');
    summary.style.fontSize = '14px';
    summary.style.setProperty('--cut-overflow', '50px');
    Object.defineProperty(summary, 'scrollWidth', { configurable: true, value: 200 });
    Object.defineProperty(summary, 'clientWidth', { configurable: true, value: 150 });
    fireEvent.mouseEnter(summary);
    const lap = 200 + 28;
    vi.advanceTimersByTime(TITLE_MARQUEE_DELAY_MS);
    expect(inner.getAttribute('data-marquee-copy')).toBe('很长的截断会话标题');
    expect(inner.style.getPropertyValue('--cut-marquee-gap')).toBe('28px');
    expect(inner.style.transform).toBe(`translateX(-${lap}px)`);
    fireEvent.mouseLeave(summary);
    expect(inner.hasAttribute('data-marquee-copy')).toBe(false);
    expect(inner.style.transition).toBe('');
    expect(inner.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(200);
    });
    unmount();
  });
});
