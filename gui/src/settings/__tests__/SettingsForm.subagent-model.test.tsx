import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsForm, SETTINGS_PANES } from '../SettingsForm';
import type { SettingsFormConn } from '../SettingsForm';
import type { ProviderChoice, SettingsKeyRow, SettingsView } from '../../connection';
import { setLanguage } from '../../i18n';

/** 子智能体模型/思考强度选择器（设置·上下文与限额·子智能体与团队）：
 *  复用主对话 ModelMenu；默认「跟随主对话」；选模型写 subagentModel，滑强度写
 *  subagentReasoningEffort；点跟随主对话同时清除两键。 */

const CHOICES: ProviderChoice[] = [
  { id: 'a/m1', provider: 'a', model: 'm1', displayName: 'Model One', baseUrl: 'https://a/v1', reasoningEffort: 'high', supportsImages: true },
  { id: 'b/m2', provider: 'b', model: 'm2', baseUrl: 'https://b/v1' },
];

function makeConn(initial: { model?: string | null; effort?: string | null } = {}): {
  conn: SettingsFormConn;
  put: ReturnType<typeof vi.fn>;
} {
  const keys: SettingsKeyRow[] = [
    { key: 'subagentModel', value: initial.model ?? null, source: 'global', envOverride: false },
    { key: 'subagentReasoningEffort', value: initial.effort ?? null, source: 'global', envOverride: false },
    { key: 'subagentTokenCap', value: null, source: 'default', envOverride: false },
    { key: 'teamTokenCap', value: null, source: 'default', envOverride: false },
    { key: 'agentTeams', value: null, source: 'default', envOverride: false },
  ];
  const view: SettingsView = {
    keys,
    permissions: {
      merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
      project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
      global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
    },
    providers: { choices: CHOICES, apiKeyPresent: {}, warnings: [] },
  };
  const put = vi.fn((_scope: 'project' | 'global', _root: string | undefined, updates: Record<string, string | number | null>) => {
    for (const [key, v] of Object.entries(updates)) {
      const row = keys.find((k) => k.key === key);
      if (row !== undefined) {
        row.value = v === null ? null : String(v);
        row.source = 'global';
      }
    }
    return Promise.resolve();
  });
  const conn: SettingsFormConn = {
    settings: () => Promise.resolve(view),
    putSettings: put,
    memoryStats: () => Promise.resolve({ entries: 0, lastWriteAt: null }),
  };
  return { conn, put };
}

const limitsPane = SETTINGS_PANES.find((p) => p.id === 'limits')!;

describe('SettingsForm 子智能体模型选择器', () => {
  it('行在「子智能体与团队」卡;默认显示跟随主对话;点开复用 ModelMenu（分组/搜索/强度滑条/跟随行）', async () => {
    setLanguage('en');
    const { conn } = makeConn();
    render(<SettingsForm conn={conn} root="" pane={limitsPane} />);
    expect(await screen.findByText('Subagent model')).toBeDefined();
    const trigger = screen.getByRole('button', { name: 'subagentModel' });
    expect(trigger.textContent).toContain('Follow main conversation');
    expect(screen.getByText('Model and reasoning effort for subagents — defaults to following the main conversation')).toBeDefined();
    fireEvent.click(trigger);
    const menu = await screen.findByRole('menu', { name: 'Subagent model' });
    expect(menu).toBeDefined();
    expect(screen.getByRole('menuitem', { name: 'Follow main conversation' }).className).toContain('current');
    expect(screen.getAllByText('Model One').length).toBeGreaterThan(0);
    expect(screen.getByText('m2')).toBeDefined();
    expect(screen.getByLabelText('reasoning effort')).toBeDefined();
  });

  it('选择模型 → 写 subagentModel;滑动强度 → 写 subagentReasoningEffort;触发钮同步显示模型与强度', async () => {
    setLanguage('en');
    const { conn, put } = makeConn();
    render(<SettingsForm conn={conn} root="" pane={limitsPane} />);
    fireEvent.click(await screen.findByRole('button', { name: 'subagentModel' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Model One/ }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('global', undefined, { subagentModel: 'a/m1' }));
    const trigger = screen.getByRole('button', { name: 'subagentModel' });
    expect(trigger.textContent).toContain('Model One');

    fireEvent.change(screen.getByLabelText('reasoning effort'), { target: { value: '5' } });
    await waitFor(() => expect(put).toHaveBeenCalledWith('global', undefined, { subagentReasoningEffort: 'xhigh' }));
    expect(trigger.textContent).toContain('XHigh');
  });

  it('点「跟随主对话」→ 同时清除 subagentModel 与 subagentReasoningEffort（回缺省跟随态）', async () => {
    setLanguage('en');
    const { conn, put } = makeConn({ model: 'a/m1', effort: 'high' });
    render(<SettingsForm conn={conn} root="" pane={limitsPane} />);
    const trigger = await screen.findByRole('button', { name: 'subagentModel' });
    expect(trigger.textContent).toContain('Model One');
    expect(trigger.textContent).toContain('High');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Follow main conversation' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('global', undefined, { subagentModel: null, subagentReasoningEffort: null }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'subagentModel' }).textContent).toContain('Follow main conversation'));
  });

  it('行过滤可按思考强度键命中（extraKeys 纳入匹配）', async () => {
    setLanguage('en');
    const { conn } = makeConn();
    render(<SettingsForm conn={conn} root="" pane={limitsPane} />);
    await screen.findByText('Subagent model');
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'subagentReasoningEffort' } });
      await vi.advanceTimersByTimeAsync(200);
      expect(screen.getByText('Subagent model')).toBeDefined();
      expect(screen.queryByText('Subagent cap')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
