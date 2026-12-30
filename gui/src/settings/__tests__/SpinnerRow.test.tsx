import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SpinnerRow } from '../settings-rows';
import { RunSpinner } from '../../components/run-spinner';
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
    applySpinnerPreset('sunburst');
    expect(document.documentElement.dataset.spinner).toBe('sunburst');
    expect(localStorage.getItem('sunshinex.spinner-preset')).toBe('sunburst');
    expect(readSpinnerPreset()).toBe('sunburst');
    expect(onEvent).toHaveBeenCalledTimes(1);
    window.removeEventListener(SPINNER_PRESET_EVENT, onEvent);
  });

  it('RunSpinner 单点携带全部非转圈字形并保留可访问语义', () => {
    const r = render(<RunSpinner />);
    const el = r.container.querySelector('.run-spinner') as HTMLElement;
    expect(el).not.toBeNull();
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.querySelector('.run-spinner-glyph .sp-orbit')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-sunburst')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-pulse')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-comet')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-wave')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-dots')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-aurora')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-galaxy')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-morph')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-binary')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-wave')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-radar')).not.toBeNull();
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
    fireEvent.click(screen.getByRole('button', { name: 'Aurora' }));
    expect(document.documentElement.dataset.spinner).toBe('aurora');
    expect(screen.getByRole('button', { name: 'Aurora' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Ring' }).getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('.sx-spinner-tile[data-spinner-option="radar"] .run-spinner')?.getAttribute('data-spinner')).toBe('radar');
  });

  it('设置搜索索引收录运行中样式行', () => {
    const item = SETTINGS_SEARCH_ITEMS.find((i) => i.id === 'row:general:spinner');
    expect(item).toBeDefined();
    expect(item!.row).toBe('spinner');
    expect(item!.label).toEqual({ en: 'Running indicator', zh: '运行中样式' });
  });
});
