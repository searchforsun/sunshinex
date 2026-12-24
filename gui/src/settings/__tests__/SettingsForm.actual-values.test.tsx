import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SettingsForm, SETTINGS_PANES } from '../SettingsForm';
import type { SettingsFormConn } from '../SettingsForm';
import type { SettingsKeyRow, SettingsView } from '../../connection';
import { setLanguage } from '../../i18n';

/** 设置页实际值展示：服务端 default 行带实际生效值（绝对路径/解析 shell/选项值/开关态），控件直接以 value 显示；placeholder 只承担空值提示 */
const row = (key: string, value: string): SettingsKeyRow => ({ key, value, source: 'default', envOverride: false });
const viewOf = (keys: SettingsKeyRow[]): SettingsView => ({
  keys,
  permissions: { merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] } },
  providers: { choices: [], apiKeyPresent: {}, warnings: [] },
});
const connOf = (view: SettingsView): SettingsFormConn => ({
  settings: () => Promise.resolve(view),
  putSettings: () => Promise.resolve(),
  memoryStats: () => Promise.resolve({ entries: 0, lastWriteAt: null }),
});
const paneOf = (id: string) => SETTINGS_PANES.find((p) => p.id === id)!;

describe('SettingsForm 实际值渲染', () => {
  it('路径与 Shell 输入框展示绝对路径实际值，placeholder 只作空值提示', async () => {
    setLanguage('en');
    const keys = [
      row('projectsDir', 'D:\\sunshinex'),
      row('sunxDir', 'C:\\Users\\me\\.sunshinex\\sunx'),
      row('channelsDir', 'C:\\Users\\me\\.sunshinex\\channels'),
      row('userSkillsDir', 'C:\\Users\\me\\.sunshinex\\skills'),
      row('globalAgents', 'C:\\Users\\me\\.sunshinex'),
      row('shell', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe'),
    ];
    render(<SettingsForm conn={connOf(viewOf(keys))} root="" pane={paneOf('paths')} />);
    const projects = (await screen.findByLabelText('projectsDir')) as HTMLInputElement;
    const shell = screen.getByLabelText('shell') as HTMLInputElement;
    expect(projects.value).toBe('D:\\sunshinex');
    expect(shell.value).toBe('C:\\Program Files\\Git\\usr\\bin\\bash.exe');
    expect(projects.placeholder).toBe('Absolute directory path');
    expect((screen.getByLabelText('globalAgents') as HTMLInputElement).placeholder).toBe('Directory holding AGENTS.md');
    expect(shell.placeholder).toBe('Shell executable path');
    expect(shell.placeholder).not.toBe(shell.value);
  });

  it('文本、模型与数字输入框配置示例或语义 placeholder，中英文随语言切换', async () => {
    setLanguage('en');
    const kbKeys = [
      row('embeddingBaseUrl', ''),
      row('embeddingModel', ''),
      row('websearchEndpoint', 'https://www.bing.com/search?q=x'),
    ];
    render(<SettingsForm conn={connOf(viewOf(kbKeys))} root="" pane={paneOf('kb')} />);
    const embUrl = (await screen.findByLabelText('embeddingBaseUrl')) as HTMLInputElement;
    expect(embUrl.placeholder).toBe('https://api.example.com/v1');
    expect((screen.getByLabelText('embeddingModel') as HTMLInputElement).placeholder).toBe('text-embedding-3-small');
    expect((screen.getByLabelText('websearchEndpoint') as HTMLInputElement).placeholder).toBe('https://search.example.com');
    setLanguage('zh');
    const limitKeys = [row('maxTokens', '0'), row('contextWindow', '200000'), row('toolOutputLimit', '30000')];
    render(<SettingsForm conn={connOf(viewOf(limitKeys))} root="" pane={paneOf('limits')} />);
    expect((await screen.findByLabelText('maxTokens') as HTMLInputElement).placeholder).toBe('0 = 不限制');
    expect((screen.getByLabelText('contextWindow') as HTMLInputElement).placeholder).toBe('如 128000');
    expect((screen.getByLabelText('toolOutputLimit') as HTMLInputElement).placeholder).toBe('如 20000');
  });

  it('下拉/开关按服务端实际值显示（语言英文、沙箱开启）', async () => {
    setLanguage('en');
    const keys = [row('language', 'en'), row('terminalDock', 'off')];
    render(<SettingsForm conn={connOf(viewOf(keys))} root="" pane={paneOf('general')} />);
    const lang = await screen.findByLabelText('language');
    expect(lang.textContent).toContain('English');
    const sandboxKeys = [row('readFence', 'off'), row('sandbox', 'on'), row('isolation', 'auto'), row('networkPolicy', 'off')];
    render(<SettingsForm conn={connOf(viewOf(sandboxKeys))} root="" pane={paneOf('limits')} />);
    const sw = await screen.findByRole('switch', { name: 'sandbox' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
  });
});
