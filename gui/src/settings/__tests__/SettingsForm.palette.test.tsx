import { describe, it, expect, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsForm, SETTINGS_PANES } from '../SettingsForm';
import type { SettingsFormConn } from '../SettingsForm';
import type { SettingsView } from '../../connection';
import { applyTheme } from '../../theme';

/**
 * 主题区行为桩测：接口主题为总开关（system/light/dark，无预览）；配色/界面字体/代码字体/
 * 气泡主题/代码主题均为下拉 + 预览；配色/气泡/代码主题按当前亮暗模式显示 20 套且随界面主题换组。
 */

const view: SettingsView = {
  keys: [{ key: 'language', value: null, source: 'global', envOverride: false }],
  permissions: {
    merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
    project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
    global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
  },
  providers: { choices: [], apiKeyPresent: {}, warnings: [] },
};

const conn: SettingsFormConn = {
  settings: () => Promise.resolve(view),
  putSettings: () => Promise.resolve(),
  memoryStats: () => Promise.resolve({ entries: 0, lastWriteAt: null }),
};

const optionNames = (aria: string): string[] => {
  fireEvent.click(screen.getByRole('button', { name: aria }));
  const names = screen.getAllByRole('option').map((o) => (o.textContent ?? '').replace('✓', ''));
  fireEvent.mouseDown(document.body);
  return names;
};

describe('SettingsForm 主题区', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
    applyTheme('light');
  });

  it('分组：主题区含总开关与五个下拉+预览；非主题区独立', async () => {
    render(<SettingsForm conn={conn} root="" pane={SETTINGS_PANES[0]} />);
    await screen.findByText('Color theme');
    const cards = [...document.querySelectorAll('.sx-settings-card .sx-card-title')].map((n) => n.textContent);
    expect(cards).toContain('Theme');
    expect(cards).toContain('Non-theme');
    const labels = [...document.querySelectorAll('.sx-setting-label')].map((n) => n.textContent);
    expect(labels.indexOf('Color theme')).toBe(labels.indexOf('Interface theme') + 1);
    expect(labels.indexOf('UI font')).toBe(labels.indexOf('Color theme') + 1);
    expect(labels.indexOf('Code font')).toBe(labels.indexOf('UI font') + 1);
    expect(labels.indexOf('Bubble theme')).toBe(labels.indexOf('Code font') + 1);
    expect(labels.indexOf('Code theme')).toBe(labels.indexOf('Bubble theme') + 1);
    // 接口主题无预览；五个下拉项各带预览框
    expect(document.querySelector('[data-setting-key="theme"] .sx-theme-pv')).toBeNull();
    for (const key of ['palette', 'font', 'codefont', 'bubbletheme', 'codetheme']) {
      expect(document.querySelector(`[data-setting-key="${key}"] .sx-theme-pv`), key).not.toBeNull();
    }
    // 非主题区独立成卡：语言/放缩/字号等不混入主题区
    expect(labels.indexOf('Language')).toBeGreaterThan(labels.indexOf('Code theme'));
    expect(labels.indexOf('UI zoom')).toBeGreaterThan(labels.indexOf('Language'));
  });

  it('颜色主题亮暗各 20 套，点击即生效；切界面主题自动换组且偏好保留', async () => {
    render(<SettingsForm conn={conn} root="" pane={SETTINGS_PANES[0]} />);
    await screen.findByText('Color theme');
    expect(screen.getByRole('button', { name: 'Color theme' }).textContent).toContain('Default');
    const lightNames = optionNames('Color theme');
    expect(lightNames).toHaveLength(20);
    expect(lightNames.slice(0, 5)).toEqual(['Default', 'VS Code', 'GitHub', 'One', 'Solarized']);

    fireEvent.click(screen.getByRole('button', { name: 'Color theme' }));
    fireEvent.click(screen.getByRole('option', { name: 'Sage' }));
    expect(document.documentElement.dataset.palette).toBe('light-sage');
    expect(document.documentElement.style.getPropertyValue('--surface')).toBe('#f2f5f0');
    expect(screen.getByRole('button', { name: 'Color theme' }).textContent).toContain('Sage');

    act(() => applyTheme('dark'));
    await waitFor(() => expect(document.documentElement.dataset.palette).toBe('dark-default'));
    expect(screen.getByRole('button', { name: 'Color theme' }).textContent).toContain('Default');
    const darkNames = optionNames('Color theme');
    expect(darkNames).toHaveLength(20);
    expect(darkNames.slice(0, 5)).toEqual(['Default', 'VS Code', 'GitHub', 'One', 'Solarized']);

    act(() => applyTheme('light'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Color theme' }).textContent).toContain('Sage'));
    expect(document.documentElement.dataset.palette).toBe('light-sage');
  });

  it('气泡主题与代码主题亮暗各 20 套，预览随下拉即时换色', async () => {
    render(<SettingsForm conn={conn} root="" pane={SETTINGS_PANES[0]} />);
    await screen.findByText('Bubble theme');
    expect(optionNames('Bubble theme')).toHaveLength(20);
    expect(optionNames('Code theme')).toHaveLength(20);

    fireEvent.click(screen.getByRole('button', { name: 'Bubble theme' }));
    fireEvent.click(screen.getByRole('option', { name: 'Nord' }));
    expect(document.documentElement.dataset.bubbleTheme).toBe('light-nord');
    const bubblePv = document.querySelector('.sx-theme-pv-bubble-user') as HTMLElement;
    expect(bubblePv.style.background).not.toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Code theme' }));
    fireEvent.click(screen.getByRole('option', { name: 'Dracula' }));
    expect(document.documentElement.dataset.codeTheme).toBe('light-dracula');
    const codePv = document.querySelector('.sx-theme-pv-code') as HTMLElement;
    expect(codePv.style.background).not.toBe('');

    act(() => applyTheme('dark'));
    await waitFor(() => expect(document.documentElement.dataset.bubbleTheme).toBe('dark-default'));
    expect(document.documentElement.dataset.codeTheme).toBe('dark-default');
    act(() => applyTheme('light'));
    await waitFor(() => expect(document.documentElement.dataset.bubbleTheme).toBe('light-nord'));
    expect(document.documentElement.dataset.codeTheme).toBe('light-dracula');
  });

  it('代码字体下拉 20 套，选中即改 --font-mono 与预览字族', async () => {
    render(<SettingsForm conn={conn} root="" pane={SETTINGS_PANES[0]} />);
    await screen.findByText('Code font');
    const names = optionNames('Code font');
    expect(names).toHaveLength(20);
    expect(names[0]).toBe('Geist Mono');
    fireEvent.click(screen.getByRole('button', { name: 'Code font' }));
    fireEvent.click(screen.getByRole('option', { name: 'Fira Code' }));
    expect(document.documentElement.style.getPropertyValue('--font-mono')).toContain('Fira Code');
    const pv = document.querySelector('.sx-theme-pv-codefont') as HTMLElement;
    expect(pv.style.fontFamily).toContain('Fira Code');
  });
});
