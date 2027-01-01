import { describe, it, expect, vi } from 'vitest';
import { useRef } from 'react';
import { render, screen } from '@testing-library/react';
import { useAppMenu } from './use-app-menu';
import { creatorToken } from './settings/create-in-chat';
import { lookupEntityRef } from './components/entity-ref';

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
  readonly settingsOpen?: boolean;
  readonly onCloseSettings?: () => void;
  readonly presetCompose?: (...args: unknown[]) => void;
  readonly recordNav?: (...args: unknown[]) => void;
  readonly setPage?: (...args: unknown[]) => void;
  readonly setSchedulesMain?: (...args: unknown[]) => void;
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
    recordNav: (props.recordNav ?? vi.fn()) as never,
    openSession: props.onOpenSession as never,
    openTabInSession: vi.fn(),
    presetCompose: (props.presetCompose ?? vi.fn()) as never,
    setSchedulesMain: (props.setSchedulesMain ?? vi.fn()) as never,
    setScheduleFocus: vi.fn(),
    settingsOpen: props.settingsOpen ?? false,
    openSettings: vi.fn(),
    closeSettings: props.onCloseSettings ?? vi.fn(),
    setSettingsPane: vi.fn(),
    setTabStates: vi.fn(),
    liveSeatRef,
    setMenuDir: vi.fn(),
    openProjectDirectory: vi.fn(),
    openFileFromTree: vi.fn(),
    setPage: (props.setPage ?? vi.fn()) as never,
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

describe('use-app-menu createInChatStable（设置/弹窗统一目标）', () => {
  it('createInChatStable(target):注册技能实体 chip、预填 token、关设置层/定时层/抽屉回欢迎页', () => {
    const presetCompose = vi.fn();
    const closeSettings = vi.fn();
    const setPage = vi.fn();
    const recordNav = vi.fn();
    const closeDrawer = vi.fn();
    const setSchedulesMain = vi.fn();
    let api: ReturnType<typeof useAppMenu> | undefined;
    render(
      <Probe
        page="welcome"
        seats={[]}
        onCloseDrawer={closeDrawer}
        onCloseGroupChat={vi.fn()}
        onOpenSession={vi.fn()}
        settingsOpen
        onCloseSettings={closeSettings}
        presetCompose={presetCompose}
        recordNav={recordNav}
        setSchedulesMain={setSchedulesMain}
        setPage={setPage}
        expose={(a) => { api = a; }}
      />,
    );
    api!.createInChatStable('prompts');
    expect(closeSettings).toHaveBeenCalledTimes(1);
    expect(closeDrawer).toHaveBeenCalledTimes(1);
    expect(setSchedulesMain).toHaveBeenCalledWith(false);
    expect(presetCompose).toHaveBeenCalledWith(null, creatorToken('prompts'));
    expect(presetCompose).toHaveBeenCalledWith(null, '⟦   prompt-strategy-creator⟧');
    expect(setPage).toHaveBeenCalledWith('welcome');
    expect(recordNav).toHaveBeenCalledWith({ k: 'welcome' });
    expect(lookupEntityRef(creatorToken('prompts'))?.id).toBe('sunshinex:prompt-strategy-creator');
  });

  it('createSettingsInChatStable 保留为别名:旧四面板预填各自创作者 chip 并注册实体', () => {
    const presetCompose = vi.fn();
    let api: ReturnType<typeof useAppMenu> | undefined;
    render(
      <Probe
        page="welcome"
        seats={[]}
        onCloseDrawer={vi.fn()}
        onCloseGroupChat={vi.fn()}
        onOpenSession={vi.fn()}
        presetCompose={presetCompose}
        expose={(a) => { api = a; }}
      />,
    );
    for (const target of ['agents', 'teams', 'mcp', 'prompts'] as const) {
      presetCompose.mockClear();
      api!.createSettingsInChatStable(target);
      expect(presetCompose).toHaveBeenCalledWith(null, creatorToken(target));
      expect(lookupEntityRef(creatorToken(target))?.id).toBe(
        target === 'agents' ? 'sunshinex:agent-creator'
          : target === 'teams' ? 'sunshinex:team-creator'
            : target === 'mcp' ? 'sunshinex:mcp-creator'
              : 'sunshinex:prompt-strategy-creator',
      );
    }
  });
});

describe('use-app-menu resolveInChatStable（在会话中解决报错）', () => {
  it('resolveInChatStable(target, error):注册技能实体 chip、预填 技能 token+报错原文+排查说明、关设置层回欢迎页', () => {
    const presetCompose = vi.fn();
    const closeSettings = vi.fn();
    const setPage = vi.fn();
    const recordNav = vi.fn();
    const closeDrawer = vi.fn();
    const setSchedulesMain = vi.fn();
    let api: ReturnType<typeof useAppMenu> | undefined;
    render(
      <Probe
        page="welcome"
        seats={[]}
        onCloseDrawer={closeDrawer}
        onCloseGroupChat={vi.fn()}
        onOpenSession={vi.fn()}
        settingsOpen
        onCloseSettings={closeSettings}
        presetCompose={presetCompose}
        recordNav={recordNav}
        setSchedulesMain={setSchedulesMain}
        setPage={setPage}
        expose={(a) => { api = a; }}
      />,
    );
    api!.resolveInChatStable('external-agents', 'not_installed: codex: command not found');
    expect(closeSettings).toHaveBeenCalledTimes(1);
    expect(closeDrawer).toHaveBeenCalledTimes(1);
    expect(setSchedulesMain).toHaveBeenCalledWith(false);
    expect(setPage).toHaveBeenCalledWith('welcome');
    expect(recordNav).toHaveBeenCalledWith({ k: 'welcome' });
    const composed = presetCompose.mock.calls[0]!;
    expect(composed[0]).toBeNull();
    expect(String(composed[1]).startsWith(creatorToken('external-agents'))).toBe(true);
    expect(String(composed[1])).toContain('not_installed: codex: command not found');
    expect(lookupEntityRef(creatorToken('external-agents'))?.id).toBe('sunshinex:external-agent-creator');
  });
});
