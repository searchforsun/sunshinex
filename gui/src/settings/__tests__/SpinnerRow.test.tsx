import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SpinnerRow } from '../settings-rows';
import { RunSpinner } from '../../components/run-spinner';
import { BusyContent } from '../../components/busy';
import { SPINNER_PRESETS, SPINNER_PRESET_EVENT, applySpinnerPreset, readSpinnerPreset, spinnerPresetOf } from '../../spinner-preset';
import { SETTINGS_SEARCH_ITEMS } from '../settings-search';

describe('运行中样式预设', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.spinner;
  });

  it('默认转圈、非法值归一、落根属性并派发事件', () => {
    expect(readSpinnerPreset()).toBe('ring');
    expect(spinnerPresetOf('bogus')).toBe('ring');
    const onEvent = vi.fn();
    window.addEventListener(SPINNER_PRESET_EVENT, onEvent);
    applySpinnerPreset('globe');
    expect(document.documentElement.dataset.spinner).toBe('globe');
    expect(localStorage.getItem('sunshinex.spinner-preset')).toBe('globe');
    expect(readSpinnerPreset()).toBe('globe');
    expect(onEvent).toHaveBeenCalledTimes(1);
    window.removeEventListener(SPINNER_PRESET_EVENT, onEvent);
  });

  it('RunSpinner 单点携带全部非转圈字形并保留可访问语义', () => {
    const r = render(<RunSpinner />);
    const el = r.container.querySelector('.run-spinner') as HTMLElement;
    expect(el).not.toBeNull();
    expect(el.getAttribute('aria-hidden')).toBe('true');
    for (const cls of ['sp-sunx', 'sp-dualring', 'sp-streak', 'sp-globe', 'sp-pulse', 'sp-particles', 'sp-matrix', 'sp-hexagram', 'sp-spiral', 'sp-trail', 'sp-gyro']) {
      expect(el.querySelector(`.run-spinner-glyph .${cls}`), cls).not.toBeNull();
    }
    expect(el.querySelectorAll('.sp-sunx-arc')).toHaveLength(4); // 产品图标四段弧 + 四形态 path 形变
    expect(el.querySelectorAll('.sp-sunx-arc > animate')).toHaveLength(4);
    expect(SPINNER_PRESETS[1]!.id).toBe('sunx'); // 产品图标排第二格
    r.unmount();
    const labeled = render(<RunSpinner label="正在送出排队消息" />);
    const el2 = labeled.container.querySelector('.run-spinner') as HTMLElement;
    expect(el2.getAttribute('aria-label')).toBe('正在送出排队消息');
    expect(el2.getAttribute('aria-hidden')).toBeNull();
  });

  it('设置行方格每格独立演示自身预设，点击即选中并同步全局样式', () => {
    render(<SpinnerRow />);
    const tiles = [...document.querySelectorAll('.sx-spinner-tile')];
    expect(tiles).toHaveLength(SPINNER_PRESETS.length);
    expect(tiles.map((t) => t.getAttribute('aria-label'))).toEqual(SPINNER_PRESETS.map((p) => p.name.en));
    for (const tile of tiles) {
      const id = tile.getAttribute('data-spinner-option');
      expect(tile.querySelector('.run-spinner')?.getAttribute('data-spinner')).toBe(id);
      expect(tile.getAttribute('data-tip')).toBeNull(); // 方格只示图标，不悬浮显示样式名
    }
    expect(screen.getByRole('button', { name: 'Ring' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Ring' }).className).toContain('active');
    fireEvent.click(screen.getByRole('button', { name: 'Wireframe globe' }));
    expect(document.documentElement.dataset.spinner).toBe('globe');
    expect(screen.getByRole('button', { name: 'Wireframe globe' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Ring' }).getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('.sx-spinner-tile[data-spinner-option="sunx"] .run-spinner')?.getAttribute('data-spinner')).toBe('sunx');
  });

  it('普通按钮 loading 保持默认 Loader2 转圈，不消费任务型预设', () => {
    applySpinnerPreset('globe');
    const r = render(<BusyContent busy>保存</BusyContent>);
    expect(r.container.querySelector('.sx-busy-icon svg')).not.toBeNull();
    expect(r.container.querySelector('.run-spinner')).toBeNull();
    r.unmount();
    const fixed = render(<RunSpinner preset="ring" />);
    expect(fixed.container.querySelector('.run-spinner')?.getAttribute('data-spinner')).toBe('ring');
  });

  it('设置搜索索引收录运行中样式行', () => {
    const item = SETTINGS_SEARCH_ITEMS.find((i) => i.id === 'row:general:spinner');
    expect(item).toBeDefined();
    expect(item!.row).toBe('spinner');
    expect(item!.label).toEqual({ en: 'Running indicator', zh: '运行中样式' });
  });
});
