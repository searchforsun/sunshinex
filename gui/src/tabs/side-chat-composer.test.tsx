import { describe, expect, it } from 'vitest';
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
