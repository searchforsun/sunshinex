import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { SettingsShell } from '../SettingsShell';

/**
 * 默认锚哨兵 'default' 解析（2026-12-18 用户报障「每次进入提示词页都报 root must be an
 * absolute workspace path: default，选一次下拉才正常」）：默认工作区会话的 openRoot 为字面
 * 'default'，本壳在挂载时把哨兵映射为注册表默认锚行真 root（root/slug 末段
 * default|sunshinex-default*，isDefaultWorkspaceRow 单点——别名 name 可缺）；解析在途/失败
 * 不把哨兵下发给 pane（哨兵作 root 发端点被 400 拒），失败回落全局（''）。
 * 用例：①锚行无 name（真实注册表形态）也命中；②在途零请求（无 400 首屏报错）；③失败回落全局。
 */

const EMPTY_SETTINGS = { keys: [], permissions: { merged: { deny: [], allow: [], additionalDirs: [] }, project: { deny: [], allow: [], additionalDirs: [] }, global: { deny: [], allow: [], additionalDirs: [] } }, providers: { choices: [], apiKeyPresent: {}, warnings: [] } };

function makeConn(workspaces: () => Promise<Array<{ slug: string; root?: string; name?: string; isDefault?: boolean }>>) {
  const promptsList = vi.fn(() => Promise.resolve([]));
  const conn = {
    settings: () => Promise.resolve(EMPTY_SETTINGS),
    putSettings: () => Promise.resolve(),
    memoryStats: () => Promise.resolve({ entries: 0, lastWriteAt: null }),
    settingsRaw: () => Promise.resolve({ content: null }),
    putSettingsRaw: () => Promise.resolve(),
    mcpServers: () => Promise.resolve({ servers: [] }),
    mcpProbe: () => Promise.resolve({ ok: true, tools: [] }),
    putMcpOp: () => Promise.resolve(),
    plugins: () => Promise.resolve({ plugins: [] }),
    putPlugin: () => Promise.resolve(),
    agentsView: () => Promise.resolve({ builtins: [], view: { agents: [] } }),
    putAgentOp: () => Promise.resolve(),
    agentBody: () => Promise.resolve({ body: '' }),
    teamsView: () => Promise.resolve({ view: { teams: [] } }),
    putTeamOp: () => Promise.resolve(),
    teamBody: () => Promise.resolve({ body: '' }),
    skillsGroups: () => Promise.resolve({ groups: [] }),
    putProviderOp: () => Promise.resolve(),
    putPermissionOp: () => Promise.resolve(),
    agentsDocGet: () => Promise.resolve({ content: '', path: '', exists: false }),
    agentsDocPut: () => Promise.resolve(),
    onConfigChanged: () => () => undefined,
    workspaces,
    promptsList,
    promptGet: () => Promise.resolve({ content: null }),
    promptPut: () => Promise.resolve(),
    promptDelete: () => Promise.resolve(),
  } as unknown as Parameters<typeof SettingsShell>[0]['conn'];
  return { conn, promptsList };
}

describe('SettingsShell 默认锚哨兵 default 解析', () => {
  it('锚行无 name（真实注册表形态）也命中：真 root 下发 promptsList，哨兵从不外泄', async () => {
    const { conn, promptsList } = makeConn(() =>
      Promise.resolve([
        { slug: 'D-MyWorkStation-sx-biz-lab-5343dfbf7746', root: 'D:\\MyWorkStation\\sx-biz-lab' },
        { slug: 'C-Users-sunshine-AppData-Local-Temp-sunshinex-default-5898ce7a4018', root: 'C:\\Users\\sunshine\\AppData\\Local\\Temp\\sunshinex-default', isDefault: true },
      ]),
    );
    render(<SettingsShell conn={conn} root="default" onBack={vi.fn()} requestedPane={{ id: 'prompts' }} />);
    await waitFor(() => expect(promptsList).toHaveBeenCalled());
    const calls = promptsList.mock.calls as unknown as Array<[string | undefined]>;
    expect(calls.some((c) => c[0] === 'default')).toBe(false); // 哨兵零外泄
    expect(calls[0]![0]).toBe('C:\\Users\\sunshine\\AppData\\Local\\Temp\\sunshinex-default'); // 锚行真 root
    expect(await screen.findByRole('button', { name: 'Settings scope' })).toBeDefined();
    expect(screen.queryByText(/root must be an absolute workspace path/)).toBeNull();
  });

  it('解析在途零请求（不把哨兵发给端点）', async () => {
    let resolveRows: (rows: Array<{ slug: string; root?: string; isDefault?: boolean }>) => void = () => undefined;
    const pending = new Promise<Array<{ slug: string; root?: string; isDefault?: boolean }>>((r) => {
      resolveRows = r;
    });
    const { conn, promptsList } = makeConn(() => pending);
    render(<SettingsShell conn={conn} root="default" onBack={vi.fn()} requestedPane={{ id: 'prompts' }} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(promptsList).not.toHaveBeenCalled(); // 在途:不挂 pane
    resolveRows([{ slug: 'C-Users-sunshine-AppData-Local-Temp-sunshinex-default-x', root: 'C:\\tmp\\sunshinex-default', isDefault: true }]);
    await waitFor(() => expect(promptsList).toHaveBeenCalledWith('C:\\tmp\\sunshinex-default'));
  });

  it('daemon isDefault 只读字段优先（2026-12-18 统一收敛）：root 末段非默认命名也按锚行解析', async () => {
    const { conn, promptsList } = makeConn(() =>
      Promise.resolve([{ slug: 'ws-anchor', root: 'C:\\custom\\anchor-dir', isDefault: true }]),
    );
    render(<SettingsShell conn={conn} root="default" onBack={vi.fn()} requestedPane={{ id: 'prompts' }} />);
    await waitFor(() => expect(promptsList).toHaveBeenCalledWith('C:\\custom\\anchor-dir'));
  });

  it('解析失败回落全局（root 省参），哨兵零外泄、不卡加载态', async () => {
    const { conn, promptsList } = makeConn(() => Promise.reject(new Error('offline')));
    render(<SettingsShell conn={conn} root="default" onBack={vi.fn()} requestedPane={{ id: 'prompts' }} />);
    await waitFor(() => expect(promptsList).toHaveBeenCalled());
    expect(promptsList).toHaveBeenCalledWith(undefined); // 全局:root 省参
    const calls = promptsList.mock.calls as unknown as Array<[string | undefined]>;
    expect(calls.some((c) => c[0] === 'default')).toBe(false);
  });
});
