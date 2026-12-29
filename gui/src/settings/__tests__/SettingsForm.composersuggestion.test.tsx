import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SettingsForm, SETTINGS_PANES } from '../SettingsForm';
import type { SettingsFormConn } from '../SettingsForm';
import { applyComposerSuggestion, readComposerSuggestion } from '../../composer-suggestion';
import { setLanguage } from '../../i18n';

const conn: SettingsFormConn = {
  settings: () => Promise.resolve({ keys: [], permissions: { merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] }, global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] } }, providers: { choices: [], apiKeyPresent: {}, warnings: [] } }),
  putSettings: () => Promise.resolve(),
  memoryStats: () => Promise.resolve({ entries: 0, lastWriteAt: null }),
};

/** 输入建议开关(2026-12-29 用户裁定「设置页功能增加一个开关,默认打开」):
 *  普通态功能组可见；缺省开；拨动落 localStorage、读取面同步翻转 */
describe('通用页输入建议开关', () => {
  beforeEach(() => {
    localStorage.clear();
    setLanguage('en');
  });
  afterEach(() => applyComposerSuggestion(true));

  it('缺省打开；功能组渲染「Input suggestions」行，拨动即写 localStorage', async () => {
    render(<SettingsForm conn={conn} root="" pane={SETTINGS_PANES[0]!} />);
    expect(await screen.findByText('Input suggestions')).toBeDefined();
    expect(localStorage.getItem('sunshinex.composer-suggestion')).toBeNull();
    expect(readComposerSuggestion()).toBe(true);
    const sw = screen.getByRole('switch', { name: 'input suggestions' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    expect(localStorage.getItem('sunshinex.composer-suggestion')).toBe('0');
    expect(readComposerSuggestion()).toBe(false);
    expect(sw.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw);
    expect(localStorage.getItem('sunshinex.composer-suggestion')).toBe('1');
    expect(readComposerSuggestion()).toBe(true);
    expect(sw.getAttribute('aria-checked')).toBe('true');
  });
});
