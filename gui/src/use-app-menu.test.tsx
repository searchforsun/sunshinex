import { describe, it, expect, vi } from 'vitest';
import { useRef } from 'react';
import { render, screen } from '@testing-library/react';
import { useAppMenu } from './use-app-menu';

/**
 * 2026-12-02 用户裁定「处于抽屉状态时，点击任意会话都关闭菜单栏」：在座直达（live seat）
 * 路径此前只 openSession 未收浮窗抽屉（冷开路径经 openSessionFromMenu 已收），抽屉留在原地。
 * 探针最小化装配 useAppMenu：只驱动 openLiveSeatStable，其余依赖以 stub 满足形态。
 */

interface SeatHit {
  readonly sessionId: string;
  readonly root: string;
  readonly kind?: string;
}

function Probe(props: {
  readonly page: 'welcome' | 'chat';
  readonly seats: ReadonlyArray<readonly [string, SeatHit]>;
  readonly onCloseDrawer: () => void;
  readonly onCloseGroupChat: () => void;
  readonly onOpenSession: (...args: unknown[]) => void;
  readonly expose: (api: ReturnType<typeof useAppMenu>) => void;
}): JSX.Element {
  const liveSeatRef = useRef(new Map<string, SeatHit>(props.seats));
  const api = useAppMenu({
    page: props.page,
    isWelcome: props.page === 'welcome',
    openSessionId: '',
    tabState: { collapsed: false, width: 420, tabs: [], activeUid: '' } as never,
    sidebarFloating: false,
    menuClosed: false,
    setMenuClosed: vi.fn(),
    closeMenuDrawer: props.onCloseDrawer,
    navControls: { canBack: false, canForward: false, back: vi.fn(), forward: vi.fn() } as never,
    recordNav: vi.fn() as never,
    openSession: props.onOpenSession as never,
    openTabInSession: vi.fn(),
    presetCompose: vi.fn(),
    setSchedulesMain: vi.fn(),
    setScheduleFocus: vi.fn(),
    settingsOpen: false,
    openSettings: vi.fn(),
    closeSettings: vi.fn(),
    setSettingsPane: vi.fn(),
    setTabStates: vi.fn(),
    liveSeatRef,
    setMenuDir: vi.fn(),
    openProjectDirectory: vi.fn(),
    openFileFromTree: vi.fn(),
    setPage: vi.fn(),
    closeGroupChat: props.onCloseGroupChat,
  });
  props.expose(api);
  return <div data-testid="probe" />;
}

describe('use-app-menu 抽屉态会话点击收抽屉(2026-12-02 用户裁定)', () => {
  it('在座直达命中:先收浮窗抽屉再复用运行时打开会话', () => {
    const onCloseDrawer = vi.fn();
    const onOpenSession = vi.fn();
    let api: ReturnType<typeof useAppMenu> | undefined;
    render(
      <Probe
        page="chat"
        seats={[['j1', { sessionId: 's1', root: '/w', kind: 'sunx' }]]}
        onCloseDrawer={onCloseDrawer}
        onCloseGroupChat={vi.fn()}
        onOpenSession={onOpenSession}
        expose={(a) => { api = a; }}
      />,
    );
    expect(screen.getByTestId('probe')).toBeDefined();
    expect(api!.openLiveSeatStable('j1')).toBe(true);
    expect(onCloseDrawer).toHaveBeenCalledTimes(1);
    expect(onOpenSession).toHaveBeenCalledWith('s1', '/w', 'j1', false, 'sunx');
  });

  it('未命中/非会话页:不收抽屉(交冷开链 openSessionFromMenu 收)', () => {
    const onCloseDrawer = vi.fn();
    let api: ReturnType<typeof useAppMenu> | undefined;
    render(
      <Probe
        page="chat"
        seats={[]}
        onCloseDrawer={onCloseDrawer}
        onCloseGroupChat={vi.fn()}
        onOpenSession={vi.fn()}
        expose={(a) => { api = a; }}
      />,
    );
    expect(api!.openLiveSeatStable('nope')).toBe(false);
    expect(onCloseDrawer).not.toHaveBeenCalled();
  });
});

describe('use-app-menu 新对话/项目对话导航收群聊覆盖层', () => {
  it('新对话、指定项目对话、在会话中创建(定时任务/设置)都先关群聊覆盖层', () => {
    const onCloseGroupChat = vi.fn();
    let api: ReturnType<typeof useAppMenu> | undefined;
    render(
      <Probe
        page="welcome"
        seats={[]}
        onCloseDrawer={vi.fn()}
        onCloseGroupChat={onCloseGroupChat}
        onOpenSession={vi.fn()}
        expose={(a) => { api = a; }}
      />,
    );
    api!.newChatFromMenu();
    expect(onCloseGroupChat).toHaveBeenCalledTimes(1);
    api!.composeInFromMenu('D:/w/p1');
    expect(onCloseGroupChat).toHaveBeenCalledTimes(2);
    api!.createScheduleInChatStable();
    expect(onCloseGroupChat).toHaveBeenCalledTimes(3);
    api!.createSettingsInChatStable('prompts');
    expect(onCloseGroupChat).toHaveBeenCalledTimes(4);
  });
});
