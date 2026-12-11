import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ChatTopbar } from './ChatTopbar';
import type { Connection } from '../../connection';
import { applyUsageStats } from '../../usage-stats';
import { applyDeveloperMode } from '../../developer-mode';

/** 通道 Sunx 菜单归普通通道（2026-11-25 用户裁定「品行和工作区是在通道配置的,页面上不再支持
 *  配置,只可重命名会话」+「下拉选项和普通会话一样,显示归档/重命名会话/复制会话ID等」）：
 *  通道 Sunx（kind='sunx'+chatId）菜单=重命名会话/归档/复制会话 ID,「编辑 Sunx」「复制 Sunx ID」
 *  退役;手建 Sunx 保持 编辑 Sunx（品性入口）+复制 Sunx ID、无归档（SUNX 组头专域） */

const conn = {} as Connection;
const base = {
  fixedTitle: undefined,
  titleEditing: false,
  titleDraft: '',
  setTitleDraft: () => undefined,
  commitTitle: () => undefined,
  setTitleEditing: () => undefined,
  displayTitle: 'demo',
  sessionId: 's1',
  tokens: 0,
  steps: 0,
  running: false,
  conn,
  archived: false,
  onArchive: () => undefined,
};

async function openMenu(props: Record<string, unknown>): Promise<void> {
  render(<ChatTopbar {...base} {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Session actions' }));
  await screen.findByText('Rename session');
}

describe('标题信息卡:通道会话行数据源(2026-12-10 用户实测「顶栏缺轮次和时间/聊天名没解析」)', () => {
  it('hover 标题出卡:聊天名/轮次/建档经 /channels/sessions 命中(不在 sessionsOf 项目根里)+远程设备行', async () => {
    applyDeveloperMode(true); // 用量统计 devGated(普通态恒关,开发者模式开=存储值)
    applyUsageStats(true); // 轮/步行随用量开关(缺省关)
    try {
      const channelConn = {
        // 通道行(落 channels 容器,root=域目录):按 journalId 命中
        channelSessions: () =>
          Promise.resolve([
            { id: 'j1', file: 'j1.jsonl', updatedAt: 1, liveSessionId: 's1', runs: 4, steps: 6, createdAt: '2026-12-10T21:24:00', chatId: 'oc_857312', chatTitle: '曼楷（孙啊超）' },
          ]),
        remoteHosts: () =>
          Promise.resolve([{ id: 'h1', name: '192.168.10.110', host: 'root@192.168.10.110', state: 'ready', auth: 'password', hasPassphrase: false, hasPassword: true, enabled: true }]),
        gitBranches: () => Promise.resolve({ current: '' }),
        sunxGroups: () => Promise.resolve([]),
        sessionsOf: () => Promise.resolve([]),
      } as unknown as Connection;
      render(
        <ChatTopbar
          {...base}
          conn={channelConn}
          channelChatId="oc_857312"
          journalId="j1"
          root="ssh://h1/usr/local/games"
        />,
      );
      const title = document.querySelector('.chat-title');
      expect(title).not.toBeNull();
      fireEvent.mouseEnter(title!);
      // 桌面 hover 250ms 延时出卡
      await new Promise((r) => setTimeout(r, 320));
      const card = document.body.querySelector('.sx-sess-card.sx-title-meta-pop');
      expect(card).not.toBeNull();
      expect(card!.textContent).toContain('曼楷（孙啊超）'); // 聊天名(chatTitle)
      expect(card!.textContent).not.toContain('oc_857312'); // 有名字时不再裸显 id
      expect(card!.textContent).toContain('4 runs · 6 steps'); // 轮次/步数(通道行;本文件语言 en)
      expect(card!.textContent).toContain('created'); // 建档
      expect(card!.textContent).toContain('/usr/local/games'); // 远端路径
      expect(card!.textContent).toContain('192.168.10.110'); // 设备名
    } finally {
      applyUsageStats(false);
      applyDeveloperMode(false);
    }
  });
});

describe('通道 Sunx 顶栏菜单=普通通道（2026-11-25）', () => {
  it('通道 Sunx:重命名会话(非 编辑 Sunx)+归档+复制会话 ID;编辑 Sunx/复制 Sunx ID 退役', async () => {
    await openMenu({ sessionKind: 'sunx', channelChatId: 'oc-x' });
    expect(screen.getByText('Rename session')).toBeTruthy();
    expect(screen.queryByText('Edit Sunx')).toBeNull();
    expect(screen.getByText('Archive session')).toBeTruthy();
    expect(screen.getByText('Copy session ID')).toBeTruthy();
    expect(screen.queryByText('Copy Sunx ID')).toBeNull();
  });

  it('手建 Sunx:保持 编辑 Sunx+复制 Sunx ID,无归档（SUNX 组头专域）', async () => {
    render(<ChatTopbar {...base} sessionKind="sunx" />);
    fireEvent.click(screen.getByRole('button', { name: 'Session actions' }));
    expect(await screen.findByText('Edit Sunx')).toBeTruthy();
    expect(screen.queryByText('Archive session')).toBeNull();
    expect(screen.getByText('Copy Sunx ID')).toBeTruthy();
  });
});
