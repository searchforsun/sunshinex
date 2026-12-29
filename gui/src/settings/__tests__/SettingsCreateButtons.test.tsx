import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PluginsPane } from '../PluginsPane';
import type { PluginsPaneConn } from '../PluginsPane';
import { ExternalAgentsPane } from '../ExternalAgentsPane';
import type { ExternalAgentsPaneConn } from '../ExternalAgentsPane';
import { ProvidersPane } from '../ProvidersPane';
import type { ProvidersPaneConn } from '../ProvidersPane';
import { VoicePane } from '../VoicePane';
import type { VoicePaneConn } from '../VoicePane';
import { GlobalRulesPane } from '../GlobalRulesPane';
import type { GlobalRulesPaneConn } from '../GlobalRulesPane';
import { RemoteHostsPane } from '../RemoteHostsPane';
import type { RemoteHostsPaneConn } from '../RemoteHostsPane';
import { SettingsShell } from '../SettingsShell';
import type { SettingsShellConn } from '../SettingsShell';
import type { CreatorTarget } from '../create-in-chat';
import type { SettingsView } from '../../connection-types';

/**
 * 设置页新增六面板「在会话中创建」钮（Task 29）：插件/外置智能体/提供方/语音模型/
 * 全局规范/远程主机——传 onCreateInChat 即渲染并点击上抛一次；缺省（直接渲染/旧桩测）
 * 不渲染按钮。conn 全空桩零出网，只看工具栏/页头按钮面。
 */

// Monaco json 编辑器桩（JsonSourceEditor 共享件面）：textarea 承接 value/onChange/aria-label
vi.mock('monaco-editor', () => ({
  editor: { defineTheme: vi.fn(), setTheme: vi.fn() },
}));
vi.mock('@monaco-editor/react', () => ({
  loader: { config: vi.fn() },
  Editor: (props: { value?: string; onChange?: (v: string | undefined) => void; wrapperProps?: Record<string, unknown>; options?: { placeholder?: string } }) => (
    <textarea
      className="mock-monaco-editor"
      aria-label={(props.wrapperProps as { 'aria-label'?: string } | undefined)?.['aria-label']}
      placeholder={props.options?.placeholder}
      value={props.value}
      onChange={(e) => props.onChange?.(e.target.value)}
    />
  ),
}));

const settingsView = (): SettingsView => ({
  keys: [],
  permissions: {
    merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
    project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
    global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
  },
  providers: { choices: [], apiKeyPresent: {}, warnings: [] },
});

const pluginsConn = (): PluginsPaneConn => ({
  plugins: () => Promise.resolve({ plugins: [] }),
  putPlugin: () => Promise.resolve(),
});

const externalAgentsConn = (): ExternalAgentsPaneConn => ({
  settings: () => Promise.resolve(settingsView()),
  putExternalAgentsOp: () => Promise.resolve(),
  probeExternalAgent: () => Promise.resolve({ status: 'ok' }),
  externalRegistryList: () => Promise.resolve([]),
  externalRegistryInstall: () => Promise.resolve({ ok: true, id: 'x', probe: { status: 'ok' } }),
});

const providersConn = (): ProvidersPaneConn => ({
  settings: () => Promise.resolve(settingsView()),
  putSettings: () => Promise.resolve(),
  memoryStats: () => Promise.resolve({ entries: 0, lastWriteAt: null }),
  putProviderOp: () => Promise.resolve(),
  probeProvider: () => Promise.resolve({ ok: true }),
  testProviderModel: () => Promise.resolve({ ok: true }),
});

const voiceConn = (): VoicePaneConn => ({
  settings: () => Promise.resolve(settingsView()),
  putSettings: () => Promise.resolve(),
  putVoiceModelsOp: () => Promise.resolve(),
  probeVoiceModel: () => Promise.resolve({ ok: true }),
});

const globalRulesConn = (): GlobalRulesPaneConn => ({
  agentsDocGet: () => Promise.resolve({ content: '', path: '/h/.sunshinex/AGENTS.md', exists: false }),
  agentsDocPut: () => Promise.resolve(),
});

const remoteHostsConn = (): RemoteHostsPaneConn => ({
  remoteHosts: () => Promise.resolve([]),
  remoteHostCreate: () => Promise.reject(new Error('unused')),
  remoteHostUpdate: () => Promise.reject(new Error('unused')),
  remoteHostDelete: () => Promise.reject(new Error('unused')),
  remoteHostTest: () => Promise.reject(new Error('unused')),
});

describe('新设置面板在会话中创建按钮', () => {
  it('PluginsPane：传入 onCreateInChat 时渲染并点击上抛；缺省不渲染', async () => {
    const on = vi.fn();
    const view = render(<PluginsPane conn={pluginsConn()} root="" refreshTick={0} onCreateInChat={on} />);
    await screen.findByText('No plugins.');
    fireEvent.click(screen.getByRole('button', { name: 'Create in chat' }));
    expect(on).toHaveBeenCalledTimes(1);
    view.unmount();

    render(<PluginsPane conn={pluginsConn()} root="" refreshTick={0} />);
    await screen.findByText('No plugins.');
    expect(screen.queryByRole('button', { name: 'Create in chat' })).toBeNull();
  });

  it('ExternalAgentsPane：传入 onCreateInChat 时渲染并点击上抛；缺省不渲染', async () => {
    const on = vi.fn();
    const view = render(<ExternalAgentsPane conn={externalAgentsConn()} refreshTick={0} onCreateInChat={on} />);
    await screen.findByText('No external agents yet');
    fireEvent.click(screen.getByRole('button', { name: 'Create in chat' }));
    expect(on).toHaveBeenCalledTimes(1);
    view.unmount();

    render(<ExternalAgentsPane conn={externalAgentsConn()} refreshTick={0} />);
    await screen.findByText('No external agents yet');
    expect(screen.queryByRole('button', { name: 'Create in chat' })).toBeNull();
  });

  it('ProvidersPane：传入 onCreateInChat 时渲染并点击上抛；缺省不渲染', async () => {
    const on = vi.fn();
    const view = render(<ProvidersPane conn={providersConn()} refreshTick={0} onCreateInChat={on} />);
    await screen.findByText('No providers configured.');
    fireEvent.click(screen.getByRole('button', { name: 'Create in chat' }));
    expect(on).toHaveBeenCalledTimes(1);
    view.unmount();

    render(<ProvidersPane conn={providersConn()} refreshTick={0} />);
    await screen.findByText('No providers configured.');
    expect(screen.queryByRole('button', { name: 'Create in chat' })).toBeNull();
  });

  it('VoicePane：传入 onCreateInChat 时渲染并点击上抛；缺省不渲染', async () => {
    const on = vi.fn();
    const view = render(<VoicePane conn={voiceConn()} refreshTick={0} onCreateInChat={on} />);
    await screen.findByText('No voice models yet');
    fireEvent.click(screen.getByRole('button', { name: 'Create in chat' }));
    expect(on).toHaveBeenCalledTimes(1);
    view.unmount();

    render(<VoicePane conn={voiceConn()} refreshTick={0} />);
    await screen.findByText('No voice models yet');
    expect(screen.queryByRole('button', { name: 'Create in chat' })).toBeNull();
  });

  it('GlobalRulesPane：传入 onCreateInChat 时渲染（与 Reload 并排）并点击上抛；缺省不渲染', async () => {
    const on = vi.fn();
    const view = render(<GlobalRulesPane conn={globalRulesConn()} refreshTick={0} onCreateInChat={on} />);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Create in chat' }));
    expect(on).toHaveBeenCalledTimes(1);
    view.unmount();

    render(<GlobalRulesPane conn={globalRulesConn()} refreshTick={0} />);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('button', { name: 'Create in chat' })).toBeNull();
  });

  it('RemoteHostsPane：传入 onCreateInChat 时渲染并点击上抛；缺省不渲染', async () => {
    const on = vi.fn();
    const view = render(<RemoteHostsPane conn={remoteHostsConn()} refreshTick={0} onCreateInChat={on} />);
    await screen.findByText('No hosts yet.');
    fireEvent.click(screen.getByRole('button', { name: 'Create in chat' }));
    expect(on).toHaveBeenCalledTimes(1);
    view.unmount();

    render(<RemoteHostsPane conn={remoteHostsConn()} refreshTick={0} />);
    await screen.findByText('No hosts yet.');
    expect(screen.queryByRole('button', { name: 'Create in chat' })).toBeNull();
  });
});

/** 设置壳连接面桩（六面板所需成员并集；壳挂载只消费当前面板面 + onConfigChanged/workspaces） */
const shellConn = (): SettingsShellConn => ({
  ...pluginsConn(),
  ...externalAgentsConn(),
  ...providersConn(),
  ...voiceConn(),
  ...globalRulesConn(),
  ...remoteHostsConn(),
  workspaces: () => Promise.resolve([]),
  onConfigChanged: () => () => undefined,
} as unknown as SettingsShellConn);

describe('SettingsShell 六面板 onCreateInChat 目标映射', () => {
  it('各面板按钮上抛对应 CreatorTarget', async () => {
    const cases: Array<{ pane: string; target: CreatorTarget; ready: () => Promise<unknown> }> = [
      { pane: 'plugins', target: 'plugins', ready: () => screen.findByText('No plugins.') },
      { pane: 'external-agents', target: 'external-agents', ready: () => screen.findByText('No external agents yet') },
      { pane: 'providers', target: 'providers', ready: () => screen.findByText('No providers configured.') },
      { pane: 'voice', target: 'voice-models', ready: () => screen.findByText('No voice models yet') },
      { pane: 'global-rules', target: 'global-rules', ready: () => waitFor(() => expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false)) },
      { pane: 'remote', target: 'remote-hosts', ready: () => screen.findByText('No hosts yet.') },
    ];
    for (const c of cases) {
      const on = vi.fn();
      const view = render(<SettingsShell conn={shellConn()} root="" onBack={vi.fn()} requestedPane={{ id: c.pane }} onCreateInChat={on} />);
      await c.ready();
      fireEvent.click(screen.getByRole('button', { name: 'Create in chat' }));
      expect(on).toHaveBeenCalledWith(c.target);
      view.unmount();
    }
  });
});
