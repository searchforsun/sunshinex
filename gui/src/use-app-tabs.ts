import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { Connection } from './connection';
import type { ChatSink } from './pages/Chat';
import { SESSION_DELETED_EVENT, SESSION_ARCHIVED_EVENT } from './session-events';
import { lightFirstPanelRow } from './ui-util';
import { seatOfWebContents, seatsOfBrowserKey } from './tabs/WebTabPool';
import type { WebPoolItem } from './tabs/WebTabPool';
import { registryProbe, tabEntry } from './tabs/registry';
import { REFRESHABLE_TAB_TYPES } from './tabs/sidebar-refresh';
import { ensureSession, openTab, closeTab, setActive, cycleTab, reorderTab, setCollapsed, patchTurndiffAddressing, reopenClosed, addSideDismissed, replaceTab, WELCOME_TAB_SEAT } from './tabs/tab-state';
import type { TabStates, TabTypeId, TabParams } from './tabs/tab-state';
import { usePtyRegistry } from './use-pty-registry';
import { useSideChats } from './use-side-chats';
import { useStableCallback } from './use-stable-callback';

/** tabs 大钩(D62 专项 二段四段 自 App.tsx 逐字平迁,行为零变化):右栏页签条回调簇/openTab*族/
 *  closeTab 关闭链/sidechat 簇/pty 记账/web 池派生一条域一个文件。回调身份纪律随码:
 *  TabStrip 簇与 startSideChat 走 useStableCallback(共享模块),openTabInSession 保持
 *  isWelcome 依赖判例(5232DCE/fe55c46 注),closeTabInSession 保持逐渲染换身份原语义
 *  (消费面全经恒稳跳板/panes 直传)。 */
export function useAppTabs(opts: {
  connInstance: Connection | null;
  connRef: MutableRefObject<Connection | null>;
  sessionRef: MutableRefObject<string>;
  openJournalIdRef: MutableRefObject<string>;
  backHomeRef: MutableRefObject<() => void>;
  page: 'welcome' | 'chat';
  isWelcome: boolean;
  openSessionId: string;
  openRoot: string;
  tabStates: TabStates;
  tabState: TabStates[string];
  setTabStates: Dispatch<SetStateAction<TabStates>>;
  agentTeamsOn: boolean;
  sideSinksRef: MutableRefObject<Map<string, MutableRefObject<ChatSink | null>>>;
  sideParentRef: MutableRefObject<Map<string, string>>;
  /** 外置智能体路由键查询（label → 条目 id）：agent 页签开档时定格进 params.extAgent——
   *  标签条产品图标消费。ref 直读免依赖（活动桶高频整替,内联化会击穿 TabStripMemo） */
  agentExtRef?: MutableRefObject<(label: string) => string | undefined>;
  /** 用户意图下发失败上抛口（辅助会话草稿期模型/强度——透传 useSideChats） */
  onOpError?: (err: unknown) => void;
  probe: ReturnType<typeof registryProbe>;
}): {
  startSideChat: (insert?: string, insertContent?: string) => void;
  sideGoals: ReturnType<typeof useSideChats>['sideGoals'];
  setSideGoals: ReturnType<typeof useSideChats>['setSideGoals'];
  upgradeSideChat: ReturnType<typeof useSideChats>['upgradeSideChat'];
  sideListing: ReturnType<typeof useSideChats>['sideListing'];
  sideReleased: ReturnType<typeof useSideChats>['sideReleased'];
  tabSelectStable: (uid: string) => void;
  tabReorderStable: (fromUid: string, toUid: string) => void;
  tabCloseStable: (uid: string) => void;
  tabOpenTypeStable: (t: TabTypeId) => void;
  tabCycleStable: (d: 1 | -1) => void;
  tabReopenClosedStable: (i: number) => void;
  tabCloseActiveStable: () => void;
  panelRefreshNonce: number | undefined;
  openTabInSession: (type: TabTypeId, params?: TabParams) => void;
  /** 新标签页选型原地转换(New Tab → 目标页签,保持页签条位置;空态直显走 openTabInSession 常规开签) */
  openFromNewTab: (newTabUid: string, type: TabTypeId, params?: TabParams) => void;
  openDiffTab: (callId: string, path: string) => void;
  openTurndiffTab: (run: number, path: string) => void;
  openAgentTab: (label: string, agentTitle?: string, task?: string, focusTaskId?: string, activityKey?: string) => void;
  leaderFocus: { member: string; text: string; dir: 'toLeader' | 'fromLeader'; nonce: number } | null;
  openLeaderBubble: (m: { member: string; text: string; dir: 'toLeader' | 'fromLeader' }) => void;
  /** 跨 Sunx 归因行定位信号(「点击气泡上蓝色 sunx 名字定位到对应发送气泡的
   *  轮次中」):journalId=发送方档,runSeq=发送轮 run 条目 seq——Chat 播种后滚到该轮并闪光 */
  sunxPeerFocus: { journalId: string; nonce: number; runSeq?: number; text?: string } | null;
  focusSunxPeer: (f: { journalId: string; runSeq?: number; text?: string }) => void;
  clearSunxPeerFocus: () => void;
  openWebTab: (url: string) => void;
  openBoardTab: () => void;
  openTabType: (type: TabTypeId) => void;
  openTabLit: (type: TabTypeId) => void;
  openArtifactsTab: () => void;
  hiddenTabIds: ReadonlySet<string> | undefined;
  closeTabInSession: (uid: string) => void;
  closeDockTab: (uid: string) => void;
  handlePtyAllocated: ReturnType<typeof usePtyRegistry>['handlePtyAllocated'];
  ptyIdFor: ReturnType<typeof usePtyRegistry>['ptyIdFor'];
  webPoolItems: WebPoolItem[];
  curSeatRef: MutableRefObject<string>;
} {
  const { connInstance, connRef, sessionRef, openJournalIdRef, backHomeRef, page, isWelcome, openSessionId, openRoot, tabStates, tabState, setTabStates, agentTeamsOn, sideSinksRef, sideParentRef, onOpError, probe } = opts;

  /** tabStates 镜像:openTurndiffTab 等读面走 ref 免依赖——草稿直写
   *  (patchTabMeta 每击键 setTabStates)换掉回调身份会击穿 ChatMemo/TabStripMemo */
  const tabStatesRef = useRef<TabStates>({});
  tabStatesRef.current = tabStates;

  /** G14.29 辅助对话:右栏 sidechat 标签绑定旁路会话。帧路由经 sideSinksRef(onEvent 同键转投);
   *  卡点与 /btw /side 输入拦截同汇本口。
   *  「发送第一条才 fork」:点开只开草稿页签(不 fork;sidechat 判重键
   *  sideId 缺='' 互判重聚焦既有——类似欢迎页临时会话,每次打开复用同一草稿页),首条发送时
   *  才 fork 主对话整档(见 upgradeSideChat) */
  const startSideChat = useStableCallback((insert?: string, insertContent?: string, opts?: { autoSend?: boolean }): void => {
    if (openSessionId === '') return;
    // 串扰根修:token 内容随 insert 同路入参(辅助面私有账本收),全局注册表仅兜底;
    // autoSend=首问直发(2026-12-26 用户裁定「/btw /side 直接自动打开辅助会话,发送到辅助会话中」),
    // nonce 落 params(同值判等参与)——挂载首拍辅助面直发
    openTabInSession('sidechat', insert !== undefined && insert !== '' ? { insert, insertContent, autoSend: opts?.autoSend === true ? String(Date.now()) : undefined } : {});
  });
  const { sideGoals, setSideGoals, upgradeSideChat, sideListing, sideReleased } = useSideChats({
    connInstance, connRef, page, openSessionId, openRoot, tabStates, setTabStates, sideSinksRef, sideParentRef, onOpError, probe,
  });

  /** 右栏页签条回调簇(TabStripMemo 下发面) */
  const tabSelectStable = useStableCallback((uid: string): void => setTabStates((s) => setActive(s, isWelcome ? WELCOME_TAB_SEAT : openSessionId, uid)));
  const tabReorderStable = useStableCallback((fromUid: string, toUid: string): void => setTabStates((s) => reorderTab(s, isWelcome ? WELCOME_TAB_SEAT : openSessionId, fromUid, toUid)));
  const tabCloseStable = useStableCallback((uid: string): void => closeTabInSession(uid));
  const tabOpenTypeStable = useStableCallback((t: TabTypeId): void => {
    // G14.2xx 辅助对话特判:sidechat 需先 fork 出 side 会话(拿 sideId)再开页——
    // 直接 openTab 只会落无 sideId 的空壳档;startSideChat 完成装配+开页一条龙
    if (t === 'sidechat') {
      startSideChat();
      return;
    }
    if (t === 'agents' && !agentTeamsOn) return;
    openTabInSession(t, tabEntry(t).mintParams?.());
  });
  const tabCycleStable = useStableCallback((d: 1 | -1): void => setTabStates((s) => cycleTab(s, isWelcome ? WELCOME_TAB_SEAT : openSessionId, d)));
  const tabReopenClosedStable = useStableCallback((i: number): void => {
    const seat = isWelcome ? WELCOME_TAB_SEAT : openSessionId;
    const entry = tabStatesRef.current[seat]?.recentClosed[i];
    if (entry?.type === 'agents' && !agentTeamsOn) return;
    setTabStates((s) => reopenClosed(s, seat, i, probe));
  });
  const tabCloseActiveStable = useStableCallback((): void => {
    const uid = tabStatesRef.current[isWelcome ? WELCOME_TAB_SEAT : openSessionId]?.activeUid;
    if (uid !== null && uid !== undefined) closeTabInSession(uid);
  });

  /** G8a 开标签(会话内):Chat write 工具 path 按钮与新标签页类型卡共用——判重聚焦经
   *  tab-state(同目标重开=聚焦既有,单例类型单份)。G14.211 useCallback+sessionRef 零依赖
   *  稳定:内联闭包随 App 渲染换新,击穿 ChatEntryView memo——点一次文件=全列表重渲染闪帧
   *  (正文抖动源之一);sessionRef 恒同步 openSessionId,无过期闭包面 */
  /** 可刷新侧栏打开信号:正文/顶栏每次 open 递增,页签据此主动拉一次 */
  const [panelRefreshNonce, setPanelRefreshNonce] = useState<number | undefined>(undefined);
  const openTabInSession = useCallback((type: TabTypeId, params: TabParams = {}): void => {
    // 外置子智能体路由键定格（agent 页签开档/重开即刷新 params）:活动桶 label→条目 id——
    // ref 直读零依赖（桶高频整替不入 useCallback 依赖,防击穿 TabStripMemo/ChatMemo）
    let p2 = params;
    if (type === 'agent' && p2.extAgent === undefined) {
      const ext = opts.agentExtRef?.current(p2.label ?? '');
      if (ext !== undefined) p2 = { ...p2, extAgent: ext };
    }
    // 欢迎页全局草稿:无会话(欢迎页)写 '@welcome' 草稿座——临时会话思想:发出去
    // (欢迎页建席,openSession 第 4 参)才整座继承到新会话;开既有会话零交集(继承门见 openSession)
    const seat = isWelcome ? WELCOME_TAB_SEAT : openSessionId;
    // G14.38:程序化开标签即展开右栏(默认折叠下 write/diff/目录跳转/卡片开面板均可见)
    setTabStates((st) => setCollapsed(st, seat, false));
    setTabStates((s) => openTab(s, seat, type, p2, probe));
    // 带刷新钮的侧栏:打开即刷一次(keep-alive 常挂时仅切激活不会重挂载)
    if (REFRESHABLE_TAB_TYPES.has(type)) setPanelRefreshNonce(Date.now());
    // isWelcome 必入依赖:进欢迎页不清 openSessionId——chat→welcome 若 openSessionId 不变,
    // 本回调不重建,闭包滞留聊天页 isWelcome=false,落座写成会话座(渲染层读 '@welcome' 恒空)
  }, [openSessionId, isWelcome]);
  /** 新标签页原地转换(「点击打开这个新标签页原地变成对应页签」):
   *  replaceTab 保持位置替换;sidechat 走空白草稿页同 openTabInSession 判重;agents 门禁同菜单;
   *  terminal 等带 mintParams 的类型照旧铸唯一实例(同新标签页类型卡每次新开终端语义) */
  const openFromNewTab = useCallback((newTabUid: string, type: TabTypeId, params?: TabParams): void => {
    if (type === 'newtab') return;
    if (type === 'agents' && !agentTeamsOn) return;
    const seat = isWelcome ? WELCOME_TAB_SEAT : openSessionId;
    const p2 = params !== undefined && Object.keys(params).length > 0 ? params : (tabEntry(type).mintParams?.() ?? {});
    setTabStates((st) => replaceTab(st, seat, newTabUid, type, p2, probe));
    if (REFRESHABLE_TAB_TYPES.has(type)) setPanelRefreshNonce(Date.now());
    setTabStates((st) => setCollapsed(st, seat, false));
  }, [isWelcome, openSessionId, agentTeamsOn, probe]);
  // 「写入/编辑跳转复用本轮 diff 页签,不再跳审查页」:write/edit 工具行跳转
  // (callId 寻址)与轮尾改动条(run+path 寻址)统一开 turndiff 单文件页签;'diff' 型保留=审查页
  // 空入参守卫(「去掉本轮空页签入口」):无 callId 且无 path 的裸开=「没有可展示的内容」死页签,不开
  const openDiffTab = useCallback((callId: string, path: string): void => { if (callId === '' && path === '') return; openTabInSession('turndiff', { callId, path: path.replaceAll('\\', '/').replace(/^(\.\/)+/, '') }); }, [openTabInSession]);
  // 轮尾行点击(「当作一个区域处理」):同文件已有 turndiff 页签(刀级 callId
  // 寻址)就地处切 run+path 聚合寻址并激活——同文件恒一签,点轮尾=看聚合、点工具行=看那一刀
  const openTurndiffTab = useCallback((run: number, path: string): void => {
    if (path === '') return;
    // 路径归一:反斜杠统一+剥 ./ 前缀——'./edit-test.md' 与 'edit-test.md' 是同一文件,
    // 不归一则复用匹配打穿(实测三页签并存)
    const norm = path.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
    const seat = tabStatesRef.current[openSessionId];
    const existing = seat?.tabs.find((tb) => tb.type === 'turndiff' && (tb.params.path ?? '').replaceAll('\\', '/').replace(/^(\.\/)+/, '') === norm);
    if (seat !== undefined && existing !== undefined) {
      setTabStates((s) => setActive(patchTurndiffAddressing(s, openSessionId, existing.uid, { run, path: norm }), openSessionId, existing.uid));
      return;
    }
    openTabInSession('turndiff', { run, path: norm });
  }, [openTabInSession, openSessionId]);
  const openAgentTab = useCallback((label: string, agentTitle?: string, task?: string, focusTaskId?: string, activityKey?: string): void => { openTabInSession('agent', { label, ...(agentTitle !== undefined ? { agentTitle } : {}), ...(task !== undefined ? { task } : {}), ...(focusTaskId !== undefined ? { focusTaskId } : {}), ...(activityKey !== undefined ? { activityKey } : {}) }); }, [openTabInSession]);
  /** 成员转录 leader 链接点击(「定位到主对话对应发送位置,不打开页签」):
   *  记 {member,text,dir,nonce} 下发 Chat——主对话滚到对应消息气泡/发送工具行并闪光 */
  const [leaderFocus, setLeaderFocus] = useState<{ member: string; text: string; dir: 'toLeader' | 'fromLeader'; nonce: number } | null>(null);
  const openLeaderBubble = useCallback((m: { member: string; text: string; dir: 'toLeader' | 'fromLeader' }): void => { setLeaderFocus({ ...m, nonce: Date.now() }); }, []);
  /** 跨 Sunx 定位信号：App 组合 openSunxInstance 后下发——nonce 驱动 Chat 侧一次性消费 */
  const [sunxPeerFocus, setSunxPeerFocus] = useState<{ journalId: string; nonce: number; runSeq?: number; text?: string } | null>(null);
  const focusSunxPeer = useCallback((f: { journalId: string; runSeq?: number; text?: string }): void => { setSunxPeerFocus({ ...f, nonce: Date.now() }); }, []);
  /** 一次性消费收口（Chat 侧定位完成/放弃后清信号——切回该会话不重复跳转） */
  const clearSunxPeerFocus = useCallback((): void => { setSunxPeerFocus(null); }, []);
  /** 浏览器工具联动(「浏览器默认直接打开侧栏的浏览器」):agent 走
   *  browser_navigate 时 Chat 上抛 url,此处开 web 页签跟随(判重由 openTabInSession 承担) */
  const openWebTab = useCallback((url: string): void => { openTabInSession('web', { url }); }, [openTabInSession]);
  /** M2 融合(「页内超链接开新页签,和浏览器一样」):guest 弹窗 URL 由壳转发
   *  (main setWindowOpenHandler → builtin:open-url),此处开新侧栏 web 页签;判重由 openTab 承担 */
  // 订阅只挂一次,回调经 ref 取最新 openWebTab(闭包滞留首帧会话座=开签落错座,页签不可见)
  const openWebTabRef = useRef(openWebTab);
  openWebTabRef.current = openWebTab;
  // 会话删除:卸载其座位的页签(常驻池里的 webview 随之销毁,不再占资源);删的是正开会话则
  // 主对话回欢迎页(归档同裁定)
  useEffect(() => {
    const onDeleted = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail;
      if (id === sessionRef.current || id === openJournalIdRef.current) backHomeRef.current();
      const seats = new Set([id, ...seatsOfBrowserKey(id)]);
      setTabStates((s) => {
        if (![...seats].some((seat) => s[seat] !== undefined)) return s;
        const next = { ...s };
        for (const seat of seats) delete next[seat];
        return next;
      });
    };
    const onArchived = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail;
      if (id === sessionRef.current || id === openJournalIdRef.current) backHomeRef.current();
    };
    window.addEventListener(SESSION_DELETED_EVENT, onDeleted);
    window.addEventListener(SESSION_ARCHIVED_EVENT, onArchived);
    return () => {
      window.removeEventListener(SESSION_DELETED_EVENT, onDeleted);
      window.removeEventListener(SESSION_ARCHIVED_EVENT, onArchived);
    };
  }, []);
  const curSeatRef = useRef('');
  curSeatRef.current = isWelcome ? WELCOME_TAB_SEAT : openSessionId;
  useEffect(() => {
    const bridge = window.sunshinexWindow;
    if (bridge?.onOpenUrl === undefined) return;
    // 归座(浏览器状态按会话隔离):agent 开页带座位;页内弹窗按开启者 webview 所在座位;
    // 非当前座位只入该座位(后台会话的 agent 不打扰用户视图),当前座位走既有开签(展开侧栏)
    return bridge.onOpenUrl((url, target) => {
      const seat = target?.seat ?? (target?.openerWebContentsId !== undefined ? seatOfWebContents(target.openerWebContentsId) : undefined);
      if (seat === undefined || seat === '' || seat === curSeatRef.current) {
        openWebTabRef.current(url);
        return;
      }
      setTabStates((s) => openTab(ensureSession(s, seat, probe), seat, 'web', { url }, probe));
    });
  }, []);

  /** agents 页签 id=智能体团队页签(卡片流;tab 持久化档兼容保留旧 id);agentTeams 关闭时不挂载 */
  const openBoardTab = useCallback((): void => {
    if (!agentTeamsOn) return;
    openTabInSession('agents', {});
  }, [openTabInSession, agentTeamsOn]);
  const openTabType = useCallback((type: TabTypeId): void => {
    if (type === 'agents' && !agentTeamsOn) return;
    openTabInSession(type, {});
  }, [openTabInSession, agentTeamsOn]);
  /** 顶栏计数钮开签(「点击顶部的后台任务/待办/计划书/团队任务等触发点也要
   *  高亮」):开签后点亮面板**第一行**——顶栏钮=跳转触发点(区别于新标签页类型卡/命令面板手动开签);
   *  无行面页签(diff)轮询自然过期零副作用 */
  const openTabLit = useCallback((type: TabTypeId): void => {
    openTabType(type);
    lightFirstPanelRow(type);
  }, [openTabType]);
  const openArtifactsTab = useCallback((): void => {
    openTabInSession('artifacts', {});
  }, [openTabInSession]);
  /** 新标签页隐藏类型门禁(agentTeams 关闭时藏 agents) */
  const hiddenTabIds = useMemo(
    () => (agentTeamsOn ? undefined : new Set<string>(['agents'])),
    [agentTeamsOn],
  );

  /** pty 记账(use-pty-registry 单点,技术债 D53 批F 外提):terminal 标签 uid→ptyId */
  const { handlePtyAllocated, ptyIdFor, takePtyId } = usePtyRegistry(isWelcome ? WELCOME_TAB_SEAT : openSessionId, setTabStates);

  /** G8b 关标签链(TabStrip onClose/onCloseActive 共用):被关标签为 terminal 且 pty 已记账 →
   *  fire-and-forget killPty(拒约吞——关标签不等 HTTP;已关会话侧幂等)再关标签态 */
  const closeTabInSession = (uid: string): void => {
    // 辅助对话页签关闭即记忆(重进主会话不复活;切会话不误记——按当前席上该页签的 sideId 记)
    const seat = isWelcome ? WELCOME_TAB_SEAT : openSessionId;
    const tab = tabStates[seat]?.tabs.find((x) => x.uid === uid);
    if (tab !== undefined && tab.type === 'sidechat' && tab.params.sideId !== undefined) {
      // 关闭记忆入座档落盘(随 TabSessionState 持久化):sideId+sideJournal 双键——
      // daemon 重启后 live id 失效,恢复对账按 journal 判「关过不复活」
      const sj = tab.params.sideJournal;
      setTabStates((s) => addSideDismissed(s, seat, typeof sj === 'string' ? [tab.params.sideId!, sj] : [tab.params.sideId!]));
    }
    const t = tabState.tabs.find((x) => x.uid === uid);
    if (t?.type === 'terminal') {
      // 记账键=座位+uid:欢迎页转移入会话的终端账仍在 '@welcome' 座(注册表 curSeat 已切)——
      // 出账 miss 回落盘档 params.ptyId(转移链整座搬运,档必在);app 域 pty(draftPty 旗)走
      // killPtyAt 直杀(会话段 kill 归属校验不认 '@app')
      const ptyId = takePtyId(uid) ?? (typeof t.params.ptyId === 'string' ? t.params.ptyId : undefined);
      if (ptyId !== undefined) {
        const conn = connRef.current;
        // killPty 尽力而为:标签已关,失败=daemon 侧 pty 随会话 teardown 兜底回收,无用户可见后果
        if (conn !== null) {
          if (isWelcome || t.params.draftPty === true) void conn.killPtyAt(ptyId).catch(() => {});
          else void conn.killPty(openSessionId, ptyId).catch(() => {});
        }
      }
    }
    setTabStates((s) => closeTab(s, isWelcome ? WELCOME_TAB_SEAT : openSessionId, uid));
  };

  /** 终端下栏标签关闭:同一 kill 链单点复用(takePtyId 出账→killPty 尽力而为)——
   *  dock 标签 uid(dock-term-<n>)与右栏页签 uid 在同一座位记账表内不相交 */
  const closeDockTab = useCallback(
    (uid: string): void => {
      const ptyId = takePtyId(uid);
      if (ptyId === undefined) return;
      const conn = connRef.current;
      if (conn !== null) void conn.killPty(openSessionId, ptyId).catch(() => {});
    },
    [takePtyId, openSessionId],
  );

  /** 浏览器页签池:全部座位的 web 页签(切会话/收侧栏/进设置不卸载,后台会话 agent 仍可驱动)。
   *  4C-1 上限契约:本表只产页签清单(元数据真源在 tabStates,驱逐/重挂零感知);挂载 guest
   *  (webview 实例)数由 WebTabPool 按 WEB_TAB_POOL_MAX=6 LRU 治理——驱逐只卸实例,本清单
   *  与页签档不动,再激活经池挂载路径以 params.url 重挂回航。 */
  const webPoolItems = useMemo<WebPoolItem[]>(
    () => Object.entries(tabStates).flatMap(([seat, st]) => st.tabs.filter((t) => t.type === 'web').map((t) => ({ seat, uid: t.uid, params: t.params }))),
    [tabStates],
  );

  return {
    startSideChat, sideGoals, setSideGoals, upgradeSideChat, sideListing, sideReleased,
    tabSelectStable, tabReorderStable, tabCloseStable, tabOpenTypeStable, tabCycleStable, tabReopenClosedStable, tabCloseActiveStable,
    panelRefreshNonce, openTabInSession, openFromNewTab, openDiffTab, openTurndiffTab, openAgentTab, leaderFocus, openLeaderBubble, openWebTab,
    sunxPeerFocus, focusSunxPeer, clearSunxPeerFocus,
    openBoardTab, openTabType, openTabLit, openArtifactsTab, hiddenTabIds, closeTabInSession, closeDockTab,
    handlePtyAllocated, ptyIdFor, webPoolItems, curSeatRef,
  };
}
