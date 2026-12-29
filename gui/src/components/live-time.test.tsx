import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { LiveTime, liveElapsed } from './live-time';
import { setLanguage } from '../i18n';

describe('会话行右侧计时 liveElapsed / LiveTime', () => {
  afterEach(() => {
    vi.useRealTimers();
    setLanguage('en');
  });

  it('事件时刻=刚刚;<1分恒刚刚不显秒(2026-12-27 裁定);<1时按分;<1天按时;否则按天', () => {
    setLanguage('zh');
    expect(liveElapsed(1_000, 1_000)).toBe('刚刚');
    expect(liveElapsed(1_000, 1_999)).toBe('刚刚');
    expect(liveElapsed(1_000, 2_000)).toBe('刚刚');
    expect(liveElapsed(1_000, 1_000 + 59_999)).toBe('刚刚');
    expect(liveElapsed(1_000, 1_000 + 60_000)).toBe('1分钟');
    expect(liveElapsed(1_000, 1_000 + 3_599_999)).toBe('59分钟');
    expect(liveElapsed(1_000, 1_000 + 3_600_000)).toBe('1小时');
    expect(liveElapsed(1_000, 1_000 + 86_400_000 * 2)).toBe('2天');
    expect(liveElapsed(0, 1_000)).toBe('');
  });

  it('LiveTime 到分边界自动累计:刚刚→1分钟,分界之内不更新', () => {
    setLanguage('zh');
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const { container } = render(<LiveTime ts={100_000 - 59_000} />);
    expect(container.textContent).toBe('刚刚');
    act(() => { vi.advanceTimersByTime(500); });
    expect(container.textContent).toBe('刚刚'); // 未跨分边界不重渲
    act(() => { vi.advanceTimersByTime(500); });
    expect(container.textContent).toBe('1分钟');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(container.textContent).toBe('2分钟');
  });

  it('事件时刻(ts=now)显示刚刚,1分钟后仍恒刚刚(不满 1 分钟不出秒)', () => {
    setLanguage('zh');
    vi.useFakeTimers();
    vi.setSystemTime(500_000);
    const { container } = render(<LiveTime ts={500_000} />);
    expect(container.textContent).toBe('刚刚');
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(container.textContent).toBe('刚刚');
  });
});
