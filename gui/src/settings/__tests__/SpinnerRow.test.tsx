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
    expect(el.querySelector('.run-spinner-glyph .sp-scan')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-bounce')).not.toBeNull();
    expect(el.querySelector('.run-spinner-glyph .sp-binary')).not.toBeNull();
    r.unmount();
    const labeled = render(<RunSpinner label="正在送出排队消息" />);
    const el2 = labeled.container.querySelector('.run-spinner') as HTMLElement;
    expect(el2.getAttribute('aria-label')).toBe('正在送出排队消息');
    expect(el2.getAttribute('aria-hidden')).toBeNull();
  });

  it('设置行下拉六档，选择即切换全局样式并同步样张', () => {
    render(<SpinnerRow />);
    expect(screen.getByRole('button', { name: 'Running indicator' }).textContent).toContain('Ring');
    fireEvent.click(screen.getByRole('button', { name: 'Running indicator' }));
    const names = screen.getAllByRole('option').map((o) => (o.textContent ?? '').replace('✓', ''));
    expect(names).toEqual(SPINNER_PRESETS.map((p) => p.name.en));
    fireEvent.click(screen.getByRole('option', { name: 'Waveform' }));
    expect(document.documentElement.dataset.spinner).toBe('wave');
    expect(screen.getByRole('button', { name: 'Running indicator' }).textContent).toContain('Waveform');
    expect(document.querySelector('.sx-theme-pv-spinner .run-spinner')).not.toBeNull();
  });

  it('设置搜索索引收录运行中样式行', () => {
    const item = SETTINGS_SEARCH_ITEMS.find((i) => i.id === 'row:general:spinner');
    expect(item).toBeDefined();
    expect(item!.row).toBe('spinner');
    expect(item!.label).toEqual({ en: 'Running indicator', zh: '运行中样式' });
  });
});
