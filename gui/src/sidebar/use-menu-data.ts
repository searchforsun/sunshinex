import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { SessionRow, SunxGroupRow, WorkspaceRow } from '../connection';
import type { RemoteHost } from '../connection-types';
import { CHANNELS_CHANGED_EVENT } from '../channel-platforms';
import { swrGet, swrSet } from '../swr-cache';
import { listShallowEqual } from './project-menu-util';

/** 左栏数据装载连接面（结构满足即收；App 实传整只 Connection 运行时满足） */
interface MenuDataConn {
  /** 远程主机清单（设备地址/状态/名称三图 join；旧测试桩缺名=设备行降级主机名/通用标） */
  remoteHosts?(): Promise<RemoteHost[]>;
  workspaces(): Promise<WorkspaceRow[]>;
  /** 会话行 hover tooltip 分支信息（按工作区 root 拉 current 缓存；失败落 '' 防重试风暴） */
  gitBranches(root: string): Promise<{ current: string; branches: string[] }>;
  /** 跨工作区扁平最近会话（G10-C2 侧栏 Recents 区；daemon /sessions/recent 聚合） */
  recentSessions(): Promise<Array<SessionRow & { root: string; slug: string }>>;
  /** GET /sunx/groups（旧 daemon 404/缺名=[]） */
  sunxGroups?(): Promise<SunxGroupRow[]>;
  /** config-changed 帧订阅（旧测试桩缺名不订阅） */
  onConfigChanged?(cb: (f: { resource: string }) => void): () => void;
}

type HostState = 'ready' | 'idle' | 'connecting' | 'error';
type RecentRow = SessionRow & { root: string; slug: string };

interface MenuData {
  rows: WorkspaceRow[] | null;
  branchByRoot: Record<string, string>;
  /** 会话行 hover 信息卡按需取分支（懒加载：不随工作区清单预拉，避免启动时 N 个工作区齐发 git） */
  ensureBranch: (root: string) => void;
  hostAddrById: Record<string, string>;
  hostStateById: Record<string, HostState>;
  hostNameById: Record<string, string>;
  recents: RecentRow[] | null;
  sunxGroups: SunxGroupRow[] | null;
  openSlugs: ReadonlySet<string>;
  setOpenSlugs: Dispatch<SetStateAction<ReadonlySet<string>>>;
  openSlugsRef: MutableRefObject<ReadonlySet<string>>;
  sessionsBySlug: Record<string, SessionRow[] | null>;
  setSessionsBySlug: Dispatch<SetStateAction<Record<string, SessionRow[] | null>>>;
  sunxReload: number;
  channelReload: number;
  reloadSunx: () => void;
  reloadSunxGroups: () => void;
  reloadChannel: () => void;
  loadWorkspaces: () => void;
}

/**
 * 左栏数据装载面（ProjectMenu 外提，D73 批）：SWR 缓存九族（工作区/分支/设备地址·状态·名称/
 * 最近会话/SUNX 群列/展开组集/组会话行）+loadWorkspaces 装载回调+回写六 effect+订阅编排
 * （sunx 群变更/通道变更/config-changed 300ms 合帧）+30s/聚焦/回显轮询。
 * 交互态（busy/listError/弹窗开合/分区折叠）与 rows→useMenuSearch→openSessions→
 * useMenuSeen 派生链由宿主持有，本钩只做数据面。
 * refreshGroupsRef=轮询/聚焦时展开组会话行同步重拉（宿主 reloadOpenGroups 经 ref 注入，
 * 避免数据钩与组交互回调的声明序环）；onListError=工作区清单装载失败的上屏通道
 * （listError 属宿主 UI 态，钩内只上报——宿主转 toast，侧栏不画红字）。
 */
export function useMenuData(conn: MenuDataConn, refreshGroupsRef: MutableRefObject<() => void>, onListError: (message: string) => void): MenuData {
  const [rows, setRows] = useState<WorkspaceRow[] | null>(() => swrGet<WorkspaceRow[]>(conn, 'menu:workspaces') ?? null);
  /** 会话行 hover tooltip 附分支信息(如 dev1)——按工作区 root 拉 gitBranches
   *  current 缓存(失败落 '' 防重试风暴);ProjectsSection 消费 */
  const [branchByRoot, setBranchByRoot] = useState<Record<string, string>>(() => swrGet<Record<string, string>>(conn, 'menu:branchByRoot') ?? {});
  /** 远程设备地址映射(hostId→{label 主机显示名, addr 档案 host 串 user@hostname/ip};公共项目组件
   *  C3,「会话 hover 加所属设备信息 ip 用户」):loadWorkspaces 每轮随行,挂
   *  Sections hover 设备行;缺席键=设备行只显主机名/通用标 */
  const [hostAddrById, setHostAddrById] = useState<Record<string, string>>(() => swrGet<Record<string, string>>(conn, 'menu:hostAddrById') ?? {});
  /** 主机连接状态 join(「hover 信息也显示连接状态」):hostId→池观测态,SWR 同族键 */
  const [hostStateById, setHostStateById] = useState<Record<string, HostState>>(() => swrGet<Record<string, HostState>>(conn, 'menu:hostStateById') ?? {});
  /** 主机显示名映射(通道行 hover 设备行用:通道会话行无 WorkspaceRow.hostName,
   *  按 root 拆出的 hostId 查档名——与项目行「云+主机名」同语言) */
  const [hostNameById, setHostNameById] = useState<Record<string, string>>(() => swrGet<Record<string, string>>(conn, 'menu:hostNameById') ?? {});
  /** 分支缓存镜像 ref(「置顶/归档卡+Failed to fetch」根修):state 值原在
   *  loadWorkspaces 闭包与 effect deps 双现——每个分支应答都重跑全部加载请求=请求风暴,daemon
   *  忙时(会话运行中)同源 fetch 被重置=「Failed to fetch」+动作假卡。ref 直读即只拉一次 */
  const branchByRootRef = useRef(branchByRoot);
  branchByRootRef.current = branchByRoot;
  const branchPendingRef = useRef<Set<string>>(new Set());
  /** 分支信息按需加载单点：hover 触发、同 root 在途/已缓存不重拉；失败落 '' 负缓存防悬停重试风暴 */
  const ensureBranch = useCallback((root: string): void => {
    if (root === '' || branchByRootRef.current[root] !== undefined || branchPendingRef.current.has(root)) return;
    branchPendingRef.current.add(root);
    const remember = (value: string): void => {
      if (branchByRootRef.current[root] !== undefined) return;
      branchByRootRef.current = { ...branchByRootRef.current, [root]: value };
      setBranchByRoot((m) => (m[root] === undefined ? { ...m, [root]: value } : m));
    };
    conn.gitBranches(root).then(
      (r) => remember(r.current),
      () => remember(''),
    ).finally(() => { branchPendingRef.current.delete(root); });
  }, [conn]);
  /** Recents 扁平最近会话(G10-C2;跨工作区,daemon 聚合) */
  const [recents, setRecents] = useState<RecentRow[] | null>(
    () => swrGet<RecentRow[]>(conn, 'menu:recents') ?? null,
  );
  /** 展开中的组 slug 集(「左侧打开项目菜单,不要自动关闭另一个项目的」):
   *  多组可同开——旧单 openSlug 是手风琴语义(开一组=收上一组)。集合同步进 ref:惰拉应答守卫/
   *  30s 聚焦刷新/归档重拉都在异步回调里读现值 */
  const [openSlugs, setOpenSlugs] = useState<ReadonlySet<string>>(() => swrGet<ReadonlySet<string>>(conn, 'menu:openSlugs') ?? new Set());
  const openSlugsRef = useRef<ReadonlySet<string>>(openSlugs);
  openSlugsRef.current = openSlugs;
  /** 组会话行/「显示更多」按 slug 分桶:各组独立惰拉、独立放开。拉取失败静默降级
   *  (「经常爆出 Fail fetch 不应该显示」:30s 轮询/run bump 高频重拉下,
   *  daemon 忙时网络抖动 err.message 直上屏=导航面间歇爆错;对齐 recents/remoteHosts 静默先例,
   *  SWR 旧数据保留,下轮重拉自愈) */
  const [sessionsBySlug, setSessionsBySlug] = useState<Record<string, SessionRow[] | null>>(
    () => swrGet<Record<string, SessionRow[] | null>>(conn, 'menu:sessionsBySlug') ?? {},
  );
  /** 群列表（群组规格）：与 SUNX 行集同源刷新；旧 daemon 404/缺名=[]（渲染面合成默认群） */
  const [sunxGroups, setSunxGroups] = useState<SunxGroupRow[] | null>(
    () => swrGet<SunxGroupRow[]>(conn, 'menu:sunxGroups') ?? null,
  );
  /** SUNX 组即时重拉触发(「创建后没有立刻显示到 SUNX 下」):新建成功链
   *  reloadSunx——workspaces 未变(rows 保引用)时既有驱动点全不触发,nonce 即时缝兜底 */
  const [sunxReload, setSunxReload] = useState(0);
  const [sunxGroupsReload, setSunxGroupsReload] = useState(0);
  /** recentVersion+channelReload 作重拉 nonce(根修:通道会话 IM 侧外来创建,rows 引用不动它——run 起跑
   *  bump/归档动作链 bump 即时重拉,内置 30s tick 兜底) */
  const [channelReload, setChannelReload] = useState(0);
  const reloadSunx = useCallback((): void => setSunxReload((v) => v + 1), []);
  const reloadSunxGroups = useCallback((): void => setSunxGroupsReload((v) => v + 1), []);
  const reloadChannel = useCallback((): void => setChannelReload((v) => v + 1), []);

  const loadWorkspaces = useCallback((): void => {
    // 设备地址 join(C3):remoteHosts 与工作区清单同轮刷新;SWR 缓存键面 menu:hostAddrById 同族
    conn.remoteHosts?.().then(
      (list) => {
        const map: Record<string, string> = {};
        const states: Record<string, HostState> = {};
        const names: Record<string, string> = {};
        for (const h of list) {
          map[h.id] = h.host;
          states[h.id] = h.state;
          names[h.id] = h.name;
        }
        setHostNameById((prev) => {
          const next = { ...prev, ...names };
          swrSet<Record<string, string>>(conn, 'menu:hostNameById', next);
          return next;
        });
        setHostAddrById((prev) => {
          const next = { ...prev, ...map };
          swrSet<Record<string, string>>(conn, 'menu:hostAddrById', next);
          return Object.keys(next).length === Object.keys(prev).length && next === prev ? prev : next;
        });
        setHostStateById((prev) => {
          const next = { ...prev, ...states };
          swrSet<Record<string, HostState>>(conn, 'menu:hostStateById', next);
          return next === prev ? prev : next;
        });
      },
      () => undefined, // 静默:设备行降级主机名/通用标
    );
    conn.workspaces().then(
      (list) => {
        // 浅等守卫——30s 轮询/聚焦刷新内容未变时保旧引用,下游 memo 分区零重渲
        setRows((prev) => (listShallowEqual(prev, list) ? prev : list));
        onListError('');
      },
      (err: unknown) => onListError(err instanceof Error ? err.message : String(err)),
    );
    conn.recentSessions().then(
      (list) => setRecents((prev) => (listShallowEqual(prev, list) ? prev : list)), // Recents 静默降级:空列表即可用
      () => setRecents([]),
    );
  }, [conn, onListError]);

  /** SWR 写回单点：菜单抽屉关闭即卸载，重新划开时首帧直显上次数据零「加载工作区...」闪烁，
   *  挂载后照常后台静默刷新保持实时性 */
  useEffect(() => { if (rows !== null) swrSet(conn, 'menu:workspaces', rows); }, [conn, rows]);
  useEffect(() => { if (recents !== null) swrSet(conn, 'menu:recents', recents); }, [conn, recents]);
  useEffect(() => { if (sunxGroups !== null) swrSet(conn, 'menu:sunxGroups', sunxGroups); }, [conn, sunxGroups]);
  useEffect(() => { swrSet(conn, 'menu:branchByRoot', branchByRoot); }, [conn, branchByRoot]);
  useEffect(() => { swrSet(conn, 'menu:openSlugs', openSlugs); }, [conn, openSlugs]);
  useEffect(() => { swrSet(conn, 'menu:sessionsBySlug', sessionsBySlug); }, [conn, sessionsBySlug]);
  useEffect(() => {
    if (conn.sunxGroups === undefined) {
      setSunxGroups([]);
      return;
    }
    let alive = true;
    conn.sunxGroups().then(
      (g) => { if (alive) setSunxGroups(g); },
      () => { if (alive) setSunxGroups([]); },
    );
    return () => { alive = false; };
  }, [conn, sunxReload, sunxGroupsReload]);
  useEffect(() => {
    const bump = (): void => {
      setSunxGroupsReload((v) => v + 1);
      setSunxReload((v) => v + 1);
    };
    window.addEventListener('sunx-groups-changed', bump);
    return () => window.removeEventListener('sunx-groups-changed', bump);
  }, []);
  useEffect(() => {
    // 通道变更信号(「删除后要立即隐藏对应的通道显示」):设置页删除/保存
    // 成功即广播,此处 bump 通道域枚举 nonce——通道组立即重拉(容器域已删/配置已改双源即时)
    const onChannelsChanged = (): void => setChannelReload((v) => v + 1);
    window.addEventListener(CHANNELS_CHANGED_EVENT, onChannelsChanged);
    return () => window.removeEventListener(CHANNELS_CHANGED_EVENT, onChannelsChanged);
  }, []);

  /** config-changed 回源:他面(欢迎页输入框「添加工作区项目...」/他窗)创建/登记工作区后
   *  daemon afterCreate 广播帧——300ms 合帧防抖(skills 等高频帧幂等 GET)静默重拉组列表,新项目
   *  免切页即显;CLI/daemon 创建的 Sunx 会话与群组（resource=sessions/sunx-groups）同拍合帧
   *  bump sunxReload/sunxGroupsReload 即时可见。conn 缺 onConfigChanged(旧测试桩)不订阅 */
  useEffect(() => {
    if (typeof conn.onConfigChanged !== 'function') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let sunxTimer: ReturnType<typeof setTimeout> | null = null;
    const off = conn.onConfigChanged((f) => {
      if (timer === null) {
        timer = setTimeout(() => {
          timer = null;
          loadWorkspaces();
        }, 300);
      }
      if (f.resource === 'sessions' || f.resource === 'sunx-groups') {
        if (sunxTimer === null) {
          sunxTimer = setTimeout(() => {
            sunxTimer = null;
            setSunxReload((v) => v + 1);
            setSunxGroupsReload((v) => v + 1);
          }, 300);
        }
      }
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
      if (sunxTimer !== null) clearTimeout(sunxTimer);
    };
  }, [conn, loadWorkspaces]);

  // 30s 定时自动刷新(G10-C13)+ 窗口聚焦刷新(G14.9:回窗即见最新会话列表)。
  // 展开组会话行同拍重拉——后台会话收束后 liveSessionId 卡旧列表即「已完成仍在转圈」
  // (workspaces 只刷计数/recents,组行本不在此列;他端/他页起落的运行态 30s/聚焦自愈)
  useEffect(() => {
    const tick = (): void => {
      loadWorkspaces();
      refreshGroupsRef.current();
    };
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return; // 切后台/熄屏停轮询，回到前台由 focus/visibilitychange 补刷
      tick();
    }, 30_000);
    const onFocus = (): void => tick();
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') tick();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadWorkspaces, refreshGroupsRef]);

  return {
    rows,
    branchByRoot,
    ensureBranch,
    hostAddrById,
    hostStateById,
    hostNameById,
    recents,
    sunxGroups,
    openSlugs,
    setOpenSlugs,
    openSlugsRef,
    sessionsBySlug,
    setSessionsBySlug,
    sunxReload,
    channelReload,
    reloadSunx,
    reloadSunxGroups,
    reloadChannel,
    loadWorkspaces,
  };
}
