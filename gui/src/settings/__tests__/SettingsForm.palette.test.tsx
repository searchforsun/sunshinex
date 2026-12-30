import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsForm, SETTINGS_PANES } from '../SettingsForm';
import type { SettingsFormConn } from '../SettingsForm';
import type { SettingsView } from '../../connection';
import { applyTheme } from '../../theme';
import { applyDeveloperMode } from '../../developer-mode';

/**
 * 外观/功能分组桩测：外观区=界面主题总开关 + 配色/字体/代码/气泡/代码主题下拉预览 + 语言/放缩/字号；
 * 功能区=模式/统计/各类卡片/简洁/终端；配色与代码主题亮暗各 20 套，气泡含反色且置前。
 */

const view: SettingsView = {
  keys: [
    { key: 'language', value: null, source: 'global', envOverride: false },
    { key: 'terminalDock', value: 'on', source: 'global', envOverride: false },
  ],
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

describe('SettingsForm 外观与功能分组', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
    applyTheme('light');
  });
  afterEach(() => applyDeveloperMode(false));

  it('分组：外观区含主题五项+预览与语言/放缩/字号；功能区含其余功能开关', async () => {
    applyDeveloperMode(true);
    render(<SettingsForm conn={conn} root="" pane={SETTINGS_PANES[0]} />);
    await screen.findByText('Color theme');
    const cards = [...document.querySelectorAll('.sx-settings-card .sx-card-title')].map((n) => n.textContent);
    expect(cards).toContain('Appearance');
    expect(cards).toContain('Functionality');
    expect(cards).not.toContain('Theme');
    expect(cards).not.toContain('Non-theme');
    const labelsIn = (title: string): string[] => {
      const card = [...document.querySelectorAll('.sx-settings-card')].find((c) => c.querySelector('.sx-card-title')?.textContent === title)!;
      return [...card.querySelectorAll('.sx-setting-label')].map((n) => n.textContent ?? '');
    };
    const appearance = labelsIn('Appearance');
    expect(appearance).toEqual([
      'Language', 'UI zoom', 'UI font size', 'Code font size',
      'Interface theme', 'Color theme', 'UI font', 'Code font', 'Bubble theme', 'Code theme', 'Background image', 'Running indicator',
    ]);
    const funcs = labelsIn('Functionality');
    expect(funcs).toEqual([
      'Interface mode', 'Usage stats', 'Artifact cards', 'Change cards',
      'Session info card', 'Input suggestions', 'Concise mode', 'Terminal',
    ]);
    expect(funcs).not.toContain('Language');
    expect(funcs).not.toContain('UI zoom');
    // 接口主题无预览；五个下拉项各带预览框
    expect(document.querySelector('[data-setting-key="theme"] .sx-theme-pv')).toBeNull();
    for (const key of ['palette', 'font', 'codefont', 'bubbletheme', 'codetheme', 'appbackground']) {
      expect(document.querySelector(`[data-setting-key="${key}"] .sx-theme-pv`), key).not.toBeNull();
    }
  });

  it('运行中样式方格默认转圈，点击即选中并落根 data-spinner 与本地偏好', async () => {
    render(<SettingsForm conn={conn} root="" pane={SETTINGS_PANES[0]} />);
    await screen.findByText('Running indicator');
    const tiles = [...document.querySelectorAll('.sx-spinner-tile')];
    expect(tiles).toHaveLength(12);
    expect(tiles.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Ring', 'Sunx', 'Dual ring', 'Ring streak', 'Wireframe globe', 'Energy pulse', 'Particle pull',
      'Dot matrix', 'Hexagram', 'Data spiral', 'Aurora trail', 'Gyroscope',
    ]);
    expect(screen.getByRole('button', { name: 'Ring' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.sx-spinner-tile[data-spinner-option="globe"] .run-spinner')?.getAttribute('data-spinner')).toBe('globe');
    fireEvent.click(screen.getByRole('button', { name: 'Wireframe globe' }));
    expect(document.documentElement.dataset.spinner).toBe('globe');
    expect(localStorage.getItem('sunshinex.spinner-preset')).toBe('globe');
    expect(screen.getByRole('button', { name: 'Wireframe globe' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Ring' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('颜色主题亮暗成对，点击即生效；切界面主题自动换组且偏好保留', async () => {
    render(<SettingsForm conn={conn} root="" pane={SETTINGS_PANES[0]} />);
    await screen.findByText('Color theme');
    expect(screen.getByRole('button', { name: 'Color theme' }).textContent).toContain('Default');
    const lightNames = optionNames('Color theme');
    expect(lightNames).toHaveLength(21);
    expect(lightNames).toContain('Night Owl');
    expect(lightNames).toContain('Flexoki');
    expect(lightNames).not.toContain('Mist');
    expect(lightNames.slice(0, 5)).toEqual(['Default', 'VS Code', 'GitHub', 'One', 'Solarized']);

    fireEvent.click(screen.getByRole('button', { name: 'Color theme' }));
    fireEvent.click(screen.getByRole('option', { name: 'Flexoki' }));
    expect(document.documentElement.dataset.palette).toBe('light-flexoki');
    expect(document.documentElement.style.getPropertyValue('--surface')).toBe('#fffcf0');
    expect(screen.getByRole('button', { name: 'Color theme' }).textContent).toContain('Flexoki');

    act(() => applyTheme('dark'));
    await waitFor(() => expect(document.documentElement.dataset.palette).toBe('dark-default'));
    expect(screen.getByRole('button', { name: 'Color theme' }).textContent).toContain('Default');
    const darkNames = optionNames('Color theme');
    expect(darkNames).toHaveLength(21);
    expect(darkNames.slice(0, 5)).toEqual(['Default', 'VS Code', 'GitHub', 'One', 'Solarized']);

    act(() => applyTheme('light'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Color theme' }).textContent).toContain('Flexoki'));
    expect(document.documentElement.dataset.palette).toBe('light-flexoki');
  });

  it('气泡主题按颜色命名且亮暗成对，代码主题精选，预览随下拉即时换色', async () => {
    render(<SettingsForm conn={conn} root="" pane={SETTINGS_PANES[0]} />);
    await screen.findByText('Bubble theme');
    const bubbleNames = optionNames('Bubble theme');
    expect(bubbleNames).toHaveLength(22);
    expect(bubbleNames.slice(0, 3)).toEqual(['Default', 'Black', 'Blue']);
    expect(optionNames('Code theme')).toHaveLength(24);
    expect(optionNames('Code theme')).toContain('VS Code Dark');

    fireEvent.click(screen.getByRole('button', { name: 'Bubble theme' }));
    fireEvent.click(screen.getByRole('option', { name: 'Blue' }));
    expect(document.documentElement.dataset.bubbleTheme).toBe('light-blue');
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
    await waitFor(() => expect(document.documentElement.dataset.bubbleTheme).toBe('light-blue'));
    expect(document.documentElement.dataset.codeTheme).toBe('light-dracula');
  });

  it('代码字体下拉含默认选项（21 套），选中即改 --font-mono 与预览字族', async () => {
    render(<SettingsForm conn={conn} root="" pane={SETTINGS_PANES[0]} />);
    await screen.findByText('Code font');
    const names = optionNames('Code font');
    expect(names).toHaveLength(21);
    expect(names.slice(0, 2)).toEqual(['Default', 'Geist Mono']);
    fireEvent.click(screen.getByRole('button', { name: 'Code font' }));
    fireEvent.click(screen.getByRole('option', { name: 'Fira Code' }));
    expect(document.documentElement.style.getPropertyValue('--font-mono')).toContain('Fira Code');
    const pv = document.querySelector('.sx-theme-pv-codefont') as HTMLElement;
    expect(pv.style.fontFamily).toContain('Fira Code');
    fireEvent.click(screen.getByRole('button', { name: 'Code font' }));
    fireEvent.click(screen.getByRole('option', { name: 'Default' }));
    expect(document.documentElement.style.getPropertyValue('--font-mono')).toBe('');
  });
});
