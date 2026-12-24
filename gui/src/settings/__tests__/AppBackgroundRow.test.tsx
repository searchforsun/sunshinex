import { describe, it, expect, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppBackgroundRow } from '../settings-rows';
import { APP_BG_PRESETS, readAppBgCustom, readAppBgOpacity, readAppBgPreset } from '../../app-background';
import { applyTheme } from '../../theme';

describe('AppBackgroundRow 背景图片行', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
    delete document.documentElement.dataset.appBg;
    document.documentElement.dataset.theme = 'light';
  });

  it('下拉选预置图 + 滑块调透明度 + 渲染预览层', () => {
    render(<AppBackgroundRow />);
    expect(screen.getByText('No background image')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Upload image' }).querySelector('svg')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Background image' }));
    expect(screen.getByRole('option', { name: 'Select image' })).toBeDefined();
    fireEvent.click(screen.getByRole('option', { name: 'Aurora' }));
    expect(readAppBgPreset()).toBe('aurora');
    expect(document.documentElement.dataset.appBg).toBe('1');
    const layer = document.querySelector('.sx-bg-pv-layer') as HTMLElement;
    expect(layer.style.backgroundImage).toContain('data:image/svg+xml');
    const range = screen.getByRole('slider', { name: 'background opacity' }) as HTMLInputElement;
    fireEvent.change(range, { target: { value: '60' } });
    expect(readAppBgOpacity()).toBe(60);
    expect(layer.style.opacity).toBe('0.6');
    expect(screen.getByText('60%')).toBeDefined();
    expect(range.style.getPropertyValue('--sx-bg-pct')).toBe('60%');
  });

  it('切换明暗主题：预置图预览自动换亮/暗版本，自定义图保持原样', async () => {
    render(<AppBackgroundRow />);
    fireEvent.click(screen.getByRole('button', { name: 'Background image' }));
    fireEvent.click(screen.getByRole('option', { name: 'Aurora' }));
    const p = APP_BG_PRESETS.find((x) => x.id === 'aurora')!;
    const layer = (): HTMLElement => document.querySelector('.sx-bg-pv-layer') as HTMLElement;
    expect(layer().style.backgroundImage).toContain(p.light);
    act(() => applyTheme('dark'));
    await waitFor(() => expect(layer().style.backgroundImage).toContain(p.dark));
    expect(layer().style.backgroundImage).not.toContain(p.light);
  });

  it('上传自定义图片后切到 custom 并显示预览', async () => {
    const { container } = render(<AppBackgroundRow />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'bg.svg', { type: 'image/svg+xml' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(readAppBgPreset()).toBe('custom'));
    expect(readAppBgCustom().startsWith('data:image/svg+xml')).toBe(true);
    expect(document.documentElement.dataset.appBg).toBe('1');
    expect(screen.getByRole('button', { name: 'Background image' }).textContent).toContain('Custom image');
  });
});
