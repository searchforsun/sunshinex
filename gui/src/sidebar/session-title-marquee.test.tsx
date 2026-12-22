import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import {
  startTitleMarquee,
  titleOverflowOf,
  TITLE_MARQUEE_DELAY_MS,
  TITLE_MARQUEE_PAUSE_MS,
  TITLE_MARQUEE_SPEED_PX_PER_S,
} from './title-marquee';
import { SessionRow } from './project-menu-util';

/**
 * 主菜单截断会话标题 hover 跑马灯(2026-12-22 用户裁定):
 * hover 停留 1s 后开始,按固定像素速度匀速向左滚完溢出距离一圈(时长=距离/速度,不写死秒数),
 * 瞬时归位停 1s 再一圈,循环到移开;移开/点击/拖拽/卸载即停止并归位。
 */
function targets(overflow: number): { summary: HTMLSpanElement; inner: HTMLSpanElement } {
  const summary = document.createElement('span');
  const inner = document.createElement('span');
  summary.appendChild(inner);
  if (overflow > 0) summary.style.setProperty('--cut-overflow', `${overflow}px`);
  return { summary, inner };
}

describe('会话标题悬停跑马灯(固定速度)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('溢出距离优先读 --cut-overflow,缺省回退 DOM 实测', () => {
    const { summary } = targets(52);
    expect(titleOverflowOf(summary)).toBe(52);
    const fallback = document.createElement('span');
    Object.defineProperty(fallback, 'scrollWidth', { configurable: true, value: 180 });
    Object.defineProperty(fallback, 'clientWidth', { configurable: true, value: 120 });
    expect(titleOverflowOf(fallback)).toBe(60);
  });

  it('时长随溢出距离线性变化(同一 px/s 匀速),不是固定秒数', () => {
    for (const overflow of [40, 80, 120]) {
      const { summary, inner } = targets(overflow);
      const stop = startTitleMarquee(summary, inner);
      vi.advanceTimersByTime(TITLE_MARQUEE_DELAY_MS);
      expect(inner.style.transition).toBe(`transform ${(overflow / TITLE_MARQUEE_SPEED_PX_PER_S) * 1000}ms linear`);
      expect(inner.style.transform).toBe(`translateX(-${overflow}px)`);
      stop();
    }
  });

  it('hover 1s 后启动;滚完一圈瞬时归位,停 1s 再滚第二圈;中途停止立即归位', () => {
    const { summary, inner } = targets(40);
    const stop = startTitleMarquee(summary, inner);
    vi.advanceTimersByTime(TITLE_MARQUEE_DELAY_MS - 1);
    expect(inner.style.transform).toBe('');
    vi.advanceTimersByTime(1);
    expect(inner.style.transition).toBe('transform 1000ms linear');
    expect(inner.style.transform).toBe('translateX(-40px)');
    // 滚完一圈:回到原位
    vi.advanceTimersByTime(1000);
    expect(inner.style.transition).toBe('none');
    expect(inner.style.transform).toBe('translateX(0)');
    // 停 1s 后再起下一圈
    vi.advanceTimersByTime(TITLE_MARQUEE_PAUSE_MS - 1);
    expect(inner.style.transform).toBe('translateX(0)');
    vi.advanceTimersByTime(1);
    expect(inner.style.transition).toBe('transform 1000ms linear');
    expect(inner.style.transform).toBe('translateX(-40px)');
    // 松开/移开:清内联样式回基础态(归位)
    stop();
    expect(inner.style.transition).toBe('');
    expect(inner.style.transform).toBe('');
    vi.advanceTimersByTime(5000);
    expect(inner.style.transform).toBe('');
  });

  it('未溢出不启动', () => {
    const { summary, inner } = targets(0);
    const stop = startTitleMarquee(summary, inner);
    vi.advanceTimersByTime(5000);
    expect(inner.style.transform).toBe('');
    stop();
  });

  it('SessionRow 集成:悬停截断标题启动,移开归位', () => {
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
    summary.style.setProperty('--cut-overflow', '80px');
    fireEvent.mouseEnter(summary);
    vi.advanceTimersByTime(TITLE_MARQUEE_DELAY_MS);
    expect(inner.style.transition).toBe('transform 2000ms linear');
    expect(inner.style.transform).toBe('translateX(-80px)');
    fireEvent.mouseLeave(summary);
    expect(inner.style.transition).toBe('');
    expect(inner.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(200);
    });
    unmount();
  });
});
