import { useMemo } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { t } from './i18n';
import { setCollapsed, WELCOME_TAB_SEAT } from './tabs/tab-state';
import type { TabStates, TabTypeId, TabParams } from './tabs/tab-state';
import { creatorEntity, creatorToken, resolveInChatPrompt } from './settings/create-in-chat';
import { entityRefRegister } from './components/entity-ref';
import type { CreatorTarget } from './settings/create-in-chat';
import { useAppLinks } from './use-app-links';
import { useNavHistory } from './use-nav-history';
import { useStableCallback } from './use-stable-callback';
import { revealMain } from './main-reveal';

/** 定时任务「在会话中创建」示例提示词（点击时按当前语言求值）：只说时间 + 要做什么，
 *  名称由 agent 自动起；工作区/权限/强度全部沿用当前输入框（工具缺省随会话活值）。 */
function scheduleCreateExample(): string {
  return t(
    'Create a daily 9:00 scheduled task: review project changes and flag risks.',
    '帮我创建一个每天 9:00 的定时任务：检查项目代码变更并给出风险提示。',
  );
}

/** 菜单包装回调簇(D62 专项 二段五段 自 App.tsx 逐字平迁,行为零变化):菜单头导航对/侧栏入口
 *  包装/定时任务层开合/在座直达/新建与合成入口/文件树点开。原「延迟闭包判例」留宿主;
 *  环解(use-app-overlays 早位)后诸输入全数就位,收口成钩——全部 useStableCallback 恒稳面。 */
export function useAppMenu(opts: {
  page: 'welcome' | 'chat';
  isWelcome: boolean;
  openSessionId: string;
  tabState: TabStates[string];
  sidebarFloating: boolean;
  menuClosed: boolean;
  setMenuClosed: Dispatch<SetStateAction<boolean>>;
  closeMenuDrawer: () => void;
  navControls: ReturnType<typeof useNavHistory>['navControls'];
  recordNav: ReturnType<typeof useNavHistory>['recordNav'];
  openSession: (sessionId: string, root: string, journalId?: string, inheritWelcomeDraft?: boolean, kindHint?: string) => void;
  openTabInSession: (type: TabTypeId, params?: TabParams) => void;
  presetCompose: (root: string | null, goal?: string) => void;
  setSchedulesMain: Dispatch<SetStateAction<boolean>>;
  setScheduleFocus: Dispatch<SetStateAction<string | null>>;
  settingsOpen: boolean;
  openSettings: () => void;
  /** 设置态关闭(「在会话中创建」退层用:资源页钮→关设置层回欢迎页) */
  closeSettings: () => void;
  setSettingsPane: Dispatch<SetStateAction<{ readonly id: string; readonly row?: string } | undefined>>;
  setTabStates: Dispatch<SetStateAction<TabStates>>;
  liveSeatRef: MutableRefObject<Map<string, { sessionId: string; root: string; kind?: string }>>;
  setMenuDir: ReturnType<typeof useAppLinks>['setMenuDir'];
  openProjectDirectory: ReturnType<typeof useAppLinks>['openProjectDirectory'];
  openFileFromTree: ReturnType<typeof useAppLinks>['openFileFromTree'];
  setPage: Dispatch<SetStateAction<'welcome' | 'chat'>>;
  /** 关群聊覆盖层：回欢迎页/新建对话类导航必须同步收群聊页，否则覆盖层继续挡住欢迎页 */
  closeGroupChat: () => void;
}): {
  toggleMenuStable: () => void;
  menuNav: { canBack: ReturnType<typeof useNavHistory>['navControls']['canBack']; canForward: ReturnType<typeof useNavHistory>['navControls']['canForward']; back: () => void; forward: () => void };
  openSessionFromMenu: (sessionId: string, root: string, journalId?: string, kind?: string) => void;
  closeDirViewStable: () => void;
  openSettingsFromMenu: () => void;
  openSettingsPaneStable: (pane: string, row?: string) => void;
  openSchedulesFromMenu: () => void;
  openScheduleFromSearchStable: (id: string) => void;
  closeSchedulesStable: () => void;
  createScheduleInChatStable: () => void;
  /** 「在会话中创建」统一入口:target=创作者技能目标(设置页/弹窗共用) */
  createInChatStable: (target: CreatorTarget) => void;
  /** 旧名别名(设置资源页既有消费面):同 createInChatStable */
  createSettingsInChatStable: (pane: CreatorTarget) => void;
  /** 「在会话中解决」:退设置回欢迎页,预填 对应技能 token + 报错原文 + 排查说明 */
  resolveInChatStable: (target: CreatorTarget, errorText: string) => void;
  openLiveSeatStable: (journalId: string) => boolean;
  newChatFromMenu: () => void;
  composeInFromMenu: (root: string) => void;
  collapseMenuStable: () => void;
  openProjectDirectoryStable: (root: string) => void;
  openFileFromTreeStable: (filePath: string, root: string) => void;
} {
  const { page, isWelcome, openSessionId, tabState, sidebarFloating, menuClosed, setMenuClosed, closeMenuDrawer, navControls, recordNav, openSession, presetCompose, setSchedulesMain, setScheduleFocus, settingsOpen, openSettings, closeSettings, setSettingsPane, setTabStates, liveSeatRef, setMenuDir, openProjectDirectory, openFileFromTree, setPage, closeGroupChat } = opts;

  const toggleMenuStable = useStableCallback((): void => {
    const opening = menuClosed;
    setMenuClosed(!menuClosed);
    // 两侧抽屉互斥:开菜单抽屉即收右抽屉
    if (opening && sidebarFloating && !tabState.collapsed) {
      setTabStates((s) => setCollapsed(s, isWelcome ? WELCOME_TAB_SEAT : openSessionId, true));
    }
  });

  /** 菜单头导航钮对(全局史):浮窗抽屉态导航即收抽屉(会话/设置同类「选中即收」口径) */
  const navBackStable = useStableCallback((): void => { closeMenuDrawer(); navControls.back(); });
  const navForwardStable = useStableCallback((): void => { closeMenuDrawer(); navControls.forward(); });
  const menuNav = useMemo(
    () => ({ canBack: navControls.canBack, canForward: navControls.canForward, back: navBackStable, forward: navForwardStable }),
    [navControls.canBack, navControls.canForward, navBackStable, navForwardStable],
  );
  /** kind 透传(「加载会话时的占位是普通欢迎页」):侧栏 attach 链带回的会话形态
   *  在此曾丢失(只转 3 参)——Sunx 会话加载期落普通欢迎面;补齐第 5 参 */
  const openSessionFromMenu = useStableCallback((sessionId: string, root: string, journalId?: string, kind?: string): void => { closeMenuDrawer(); openSession(sessionId, root, journalId, false, kind); });
  const closeDirViewStable = useStableCallback((): void => setMenuDir(null));
  const openSettingsFromMenu = useStableCallback((): void => { closeMenuDrawer(); openSettings(); });
  /** 设置面板/行直达(全局搜索):开设置覆盖层并落指定面板;row=行锚(SettingsShell 滚动) */
  const openSettingsPaneStable = useStableCallback((pane: string, row?: string): void => {
    closeMenuDrawer();
    setSettingsPane({ id: pane, row });
    if (!settingsOpen) openSettings();
  });
  /** 定时任务层开合:侧栏入口开(抽屉态自动收),页内返回/Esc 关 */
  const openSchedulesFromMenu = useStableCallback((): void => {
    closeMenuDrawer();
    setScheduleFocus(null); // 手动开页:不继承上次搜索落点
    setSchedulesMain(true);
  });
  /** 搜索「定时任务」条目跳转:开任务页并把该卡滚入视野+短高亮 */
  const openScheduleFromSearchStable = useStableCallback((id: string): void => {
    closeMenuDrawer();
    setScheduleFocus(id);
    setSchedulesMain(true);
  });
  const closeSchedulesStable = useStableCallback((): void => {
    setScheduleFocus(null);
    setSchedulesMain(false);
  });
  /** 「在会话中创建」：退层 → 欢迎页 → 输入框预填示例提示词（用户可改后发送；agent 用
   *  create_scheduled_task 工具落档）——与 New chat 同路径，goal 走 preset 序号通道 */
  const createScheduleInChatStable = useStableCallback((): void => {
    revealMain(); // 落主区欢迎面,主区覆盖态先唤起(「开新对话类动作自动打开主对话」)
    closeGroupChat();
    setSchedulesMain(false);
    presetCompose(null, scheduleCreateExample());
    setPage('welcome');
    recordNav({ k: 'welcome' });
  });
  /** 「在会话中创建」(与定时任务同链路):退层(关设置覆盖层)→ 欢迎页预填对应目标
   *  创建技能实体 chip(见 settings/create-in-chat.ts) */
  const createInChatStable = useStableCallback((target: CreatorTarget): void => {
    revealMain(); // 落主区欢迎面,主区覆盖态先唤起(同上)
    closeGroupChat();
    closeMenuDrawer();
    setSchedulesMain(false);
    if (settingsOpen) closeSettings();
    const token = creatorToken(target);
    entityRefRegister(token, creatorEntity(target));
    presetCompose(null, token);
    setPage('welcome');
    recordNav({ k: 'welcome' });
  });
  /** 「在会话中解决」(报错弹窗动作):导航路径同「在会话中创建」,预填文案改为 技能 token + 报错原文
   *  + 排查/解决说明(见 create-in-chat.resolveInChatPrompt);技能 token 实体注册保证 chip 渲染 */
  const resolveInChatStable = useStableCallback((target: CreatorTarget, errorText: string): void => {
    revealMain();
    closeGroupChat();
    closeMenuDrawer();
    setSchedulesMain(false);
    if (settingsOpen) closeSettings();
    const token = creatorToken(target);
    entityRefRegister(token, creatorEntity(target));
    presetCompose(null, resolveInChatPrompt(target, errorText));
    setPage('welcome');
    recordNav({ k: 'welcome' });
  });
  /** 侧栏点会话直达:在座表命中=直接 openSession 复用运行时(零网络),未命中=false
   *  走既有 newSession+attach 两步链(首次冷开仍需日志装载,不可免)。
   *  「抽屉状态点击任意会话都关闭菜单栏」:直达路径同样先收浮窗抽屉——
   *  此前只有冷开路径经 openSessionFromMenu 收抽屉,live 命中路径漏收,抽屉留在原地 */
  const openLiveSeatStable = useStableCallback((journalId: string): boolean => {
    // 仅会话内切换走直达:从欢迎页点会话=一次「打开」(既有 newSession+attach 链语义/收编核对不变)
    if (journalId === '' || page !== 'chat') return false;
    const hit = liveSeatRef.current.get(journalId);
    if (hit === undefined) return false;
    closeMenuDrawer();
    openSession(hit.sessionId, hit.root, journalId, false, hit.kind);
    return true;
  });
  const newChatFromMenu = useStableCallback((): void => {
    revealMain(); // 落主区欢迎面,主区覆盖态先唤起(「侧栏需要打开主对话的操作都加上」)
    closeGroupChat();
    closeMenuDrawer();
    setSchedulesMain(false);
    presetCompose(null);
    setPage('welcome');
    recordNav({ k: 'welcome' });
  });
  const composeInFromMenu = useStableCallback((root: string): void => {
    revealMain(); // 同上
    closeGroupChat();
    closeMenuDrawer();
    setSchedulesMain(false);
    presetCompose(root);
    setPage('welcome');
    recordNav({ k: 'welcome' });
  });
  const collapseMenuStable = useStableCallback((): void => setMenuClosed(true));
  const openProjectDirectoryStable = useStableCallback((root: string): void => { openProjectDirectory(root); });
  /** 文件树点开:关定时任务层——层内无文件树,但层在时点击不应在层后开页签 */
  const openFileFromTreeStable = useStableCallback((filePath: string, root: string): void => {
    setSchedulesMain(false);
    openFileFromTree(filePath, root);
  });

  return {
    toggleMenuStable, menuNav, openSessionFromMenu, closeDirViewStable,
    openSettingsFromMenu, openSettingsPaneStable, openSchedulesFromMenu, openScheduleFromSearchStable,
    closeSchedulesStable, createScheduleInChatStable, createInChatStable, createSettingsInChatStable: createInChatStable, resolveInChatStable, openLiveSeatStable, newChatFromMenu,
    composeInFromMenu, collapseMenuStable, openProjectDirectoryStable, openFileFromTreeStable,
  };
}
