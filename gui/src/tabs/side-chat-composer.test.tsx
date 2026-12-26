import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SideChatComposer } from './side-chat-composer';
import type { Connection } from '../connection';

/** 2026-12-11 用户裁定「辅助对话的 @ 只有文件,应该对标主对话」回归锚：
 *  草稿 composer 的 @ 面板=会话(全域聚合)+后台命令+团队任务+文件，分组/过滤/插入与主对话同口径 */

const conn = {
  commands: async () => ({ commands: [], descriptions: {}, supported: [] }),
  skillsGroups: async () => ({ groups: [] }),
  settings: async () => ({ providers: { choices: [] } }),
  agentsView: async () => ({ builtins: [], view: { entries: [], warnings: [] } }),
  teamsView: async () => ({ view: { entries: [], warnings: [] } }),
  tree: async () => ({ entries: [] }),
  workspaceFiles: async () => ({ files: [{ path: 'src/a.ts', mtime: 1 }], dirs: [] }),
  workspaces: async () => [{ slug: 'app-1', root: 'D:/repo/app', mtime: 200, sessionCount: 1, name: 'App' }],
  sessionsOf: async () => [
    { id: 'sess_discuss', file: 'C:/u/.sunshinex/projects/app-1/data/sessions/sess_discuss.jsonl', updatedAt: 300, title: '团队讨论' },
  ],
  recentSessions: async () => [],
  sunxSessions: async () => [],
  sunxGroups: async () => [],
  channelSessions: async () => [],
  settingsChannels: async () => ({ channels: [] }),
} as unknown as Connection;

describe('辅助对话首问直发(autoSend,2026-12-26 用户裁定 /btw /side 随开随发)', () => {
  it('insert+autoSend=挂载首拍 onSend 直发首问一次', async () => {
    const onSend = vi.fn();
    render(
      <SideChatComposer
        conn={conn}
        root="D:/repo/app"
        busy={false}
        onSend={onSend}
        insert="这个函数是干嘛的"
        autoSend={String(Date.now())}
      />,
    );
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend.mock.calls[0]?.[0]).toBe('这个函数是干嘛的');
  });

  it('autoSend 缺席=零直发（既有插入面行为不变）', async () => {
    const onSend = vi.fn();
    render(
      <SideChatComposer
        conn={conn}
        root="D:/repo/app"
        busy={false}
        onSend={onSend}
        insert="这个函数是干嘛的"
      />,
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(onSend).not.toHaveBeenCalled();
    expect((screen.getByLabelText('side chat draft') as HTMLTextAreaElement).value).toBe('这个函数是干嘛的');
  });
});

describe('辅助对话 @ 面板对标主对话', () => {
  it('@ 面板同时列出会话/后台命令/团队任务实体行与文件行，点击实体插入 chip 短写', async () => {
    render(
      <SideChatComposer
        conn={conn}
        root="D:/repo/app"
        busy={false}
        onSend={() => undefined}
        bgTasks={[{ id: 'task_bg1', kind: 'exec', label: '跑构建', status: 'running', startedAt: 1 }]}
        board={{ tasks: { t7: { id: 't7', title: '修测试', spec: '', status: 'running', teamId: 'team_1', dependsOn: [], createdAt: 1, updatedAt: 2 } }, seq: 7 }}
      />,
    );
    const ta = screen.getByLabelText('side chat draft') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '@', selectionStart: 1 } });
    await waitFor(() => expect(screen.getByText('团队讨论')).toBeTruthy());
    expect(screen.getByText('跑构建')).toBeTruthy();
    expect(screen.getByText('修测试')).toBeTruthy();
    // 组头齐备（项目/后台命令/团队任务/文件——分组口径与主对话 FilePalette 同源）
    const heads = [...document.querySelectorAll('.sx-plus-sec')].map((el) => el.textContent ?? '');
    expect(heads.some((h) => /项目|Projects/.test(h))).toBe(true);
    expect(heads.some((h) => /后台命令|Background commands/.test(h))).toBe(true);
    expect(heads.some((h) => /团队任务|Team tasks/.test(h))).toBe(true);
    expect(heads.some((h) => /文件|Files/.test(h))).toBe(true);
    // 点击会话实体行 → 输入框落 ⟦  团队讨论⟧ 短芯片（发送期展开 session: 协议；3 空格垫宽）
    fireEvent.click(screen.getByText('团队讨论'));
    expect(ta.value).toContain('⟦   团队讨论⟧');
  });

  it('@query 过滤命中实体 id（与文件 fileHit 同口径）', async () => {
    render(
      <SideChatComposer
        conn={conn}
        root="D:/repo/app"
        busy={false}
        onSend={() => undefined}
        bgTasks={[{ id: 'task_bg1', kind: 'exec', label: '跑构建', status: 'running', startedAt: 1 }]}
      />,
    );
    const ta = screen.getByLabelText('side chat draft') as HTMLTextAreaElement;
    // @token 词面仅 ASCII（\w 口径，与主对话同式）——按 id 片段过滤
    fireEvent.change(ta, { target: { value: '@task_bg', selectionStart: 8 } });
    await waitFor(() => expect(screen.getByText('跑构建')).toBeTruthy());
    expect(screen.queryByText('团队讨论')).toBeNull();
  });
});

describe('辅助对话模型选择复用主对话数据面', () => {
  const modelConn = {
    ...conn,
    sessionModel: async () => ({
      current: 'a/m1',
      effort: 'low',
      choices: [
        { id: 'a/m1', model: 'm1', displayName: 'Alpha One', baseUrl: 'https://a/v1', effort: 'high', supportsImages: true },
        { id: 'b/m2', model: 'm2', displayName: 'Beta Two', baseUrl: 'https://b/v1' },
      ],
    }),
    setSessionModel: async () => undefined,
    setSessionEffort: async () => undefined,
  } as unknown as Connection;

  it('主会话 sessionModel：当前模型/强度与选项同源，显示名无前缀、视觉标记保留；发送携带选择', async () => {
    const onSend = vi.fn();
    render(<SideChatComposer conn={modelConn} sessionId="sess_main" root="D:/repo/app" busy={false} onSend={onSend} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'session model' }).textContent).toMatch(/Alpha One/));
    const pill = screen.getByRole('button', { name: 'session model' });
    expect(pill.textContent).toMatch(/Alpha One/);
    expect(pill.textContent).toMatch(/Low|低/);
    fireEvent.click(pill);
    const alpha = screen.getByRole('menuitem', { name: /Alpha One/ });
    const beta = screen.getByRole('menuitem', { name: /Beta Two/ });
    expect(alpha.textContent).not.toContain('a/');
    expect(beta.textContent).not.toContain('b/');
    expect(screen.getAllByText(/Vision|视觉/).length).toBeGreaterThan(0);
    fireEvent.click(beta);
    const ta = screen.getByLabelText('side chat draft') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: 'hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'send' }));
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('hello', { model: 'b/m2', effort: 'low' }));
  });

  it('无主会话 id（旧桩面）回退 settings.providers.choices 同字段映射，仍保留显示名/视觉标记', async () => {
    const fallbackConn = {
      ...conn,
      settings: async () => ({
        providers: {
          choices: [
            { id: 'a/m1', provider: 'a', model: 'm1', displayName: 'Alpha One', baseUrl: 'https://a/v1', reasoningEffort: 'high', supportsImages: true },
            { id: 'b/m2', provider: 'b', model: 'm2', displayName: 'Beta Two', baseUrl: 'https://b/v1' },
          ],
        },
        keys: [],
      }),
    } as unknown as Connection;
    render(<SideChatComposer conn={fallbackConn} root="D:/repo/app" busy={false} onSend={() => undefined} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'session model' }).textContent).toMatch(/Alpha One/));
    fireEvent.click(screen.getByRole('button', { name: 'session model' }));
    expect(screen.getByRole('menuitem', { name: /Alpha One/ }).textContent).not.toContain('a/');
    expect(screen.getAllByText(/Vision|视觉/).length).toBeGreaterThan(0);
  });
});
