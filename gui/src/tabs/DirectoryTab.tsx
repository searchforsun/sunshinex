import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Cloud, Monitor, RefreshCw, ChevronsDownUp, Search, X } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Connection, TreeEntry, TreeSearchHit } from '../connection';
import type { TabTypeId, TabParams } from './tab-state';
import { FileIcon } from '../file-icon';
import { msg } from '../i18n';
import { joinWsPath } from '../ui-util';
import { isRemoteRoot } from '../root-scheme';
import { SearchCatBar, useSearchListNav } from '../search-kit';
import { useLiveGitChanges } from '../pages/chat/use-live-changes';
import { readDirViewExpanded, writeDirViewExpanded } from './dirview-expanded-store';

/**
 * G8b 目录标签体(T7):会话 root 的逐层惰拉树——G14.7 对齐 VSCode 资源管理器:
 * 头行(工作区名 + 刷新/全部折叠动作)+ 文件过滤框(VSCode「搜索文件」同位)+ 行树
 * (chevron/缩进参考线,--depth 供参考线背景;目录行免图标,文件行保 vscode-icons)。
 * G14.2xx 搜索改全层级:过滤非空 = 防抖 200ms 走 conn.searchTree 服务端项目路径索引
 * (TTL 缓存,refresh=1 强制重建——刷新钮;忽略集外全层级,100 条有界,不受「已加载层」限),
 * quick-open 式面包屑命中行(相对目录段暗淡 / 分隔,文件行末段亮;目录行 chevron 标识)——
 * 文件行点击开文件标签,目录行点击回树面并逐层展开定位(原地显示到对应目录)。git 状态
 * mount/刷新钮/每次提交搜索即重拉——多层级文件状态实时渲染。目录行点击 = 惰拉
 * 单层(展开态缓存保留,错误层重拉重试,G8e-T2),拖拽 = @目录引用(同文件行私有类型);
 * 文件行点击 = openTab('file', { path })。会话切换整体重置(G8b-T7 评审 #1)。
 * 工作区变动感知刷新(「目录树能感知变化并刷新」):两路信号——
 * ①已载层 3s 静默轮询(root+已载/缓存层,回包与原 entries 比对,仅变化才落态):覆盖所有文件
 *   系统增删改,含非 git 工作区、gitignore 项、未跟踪目录内部变动(git status 不可见面);
 * ②/changes 信号族(D127 裁定口径——useLiveGitChanges 轮询 10s→30s 退避+回焦/恢复可见/
 *   git-changed 事件刷新,与 Chat 改动条同源共享去重):变动集(路径+状态)与上次不同即已载层
 *   原位静默重拉+git 徽标重拉;与①共用 refetchLayer,展开态不动(刷新钮才是折叠重置语义)。
 *   两路均静默替换不置 loading;内容级修改树面无观感不重拉。
 */

interface DirectoryTabProps {
  readonly conn: Connection;
  /** 当前会话（:id 寻址维） */
  readonly sessionId: string;
  /** 会话工作区 root（头行工作区名显示；undefined = 不示头行） */
  readonly root?: string;
  /** 会话内开标签面(registry render props 直通 App openTabInSession——文件行跳转判重/聚焦) */
  readonly openTab: (type: TabTypeId, params?: TabParams) => void;
  /** G14.2xx 定位(Files 页目录移交):相对目录路径变更即逐层展开定位;undefined = 无定位 */
  readonly locate?: string;
}

/** 单层节点态:loading/error 行内瞬态;loaded = entries + truncated 标 */
type NodeState =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'loaded'; readonly entries: readonly TreeEntry[]; readonly truncated: boolean };

/** 展开层缓存初始态:root 在途(mount 即拉);兼作会话切换重置态(模块级只读,可安全共享) */
const INITIAL_NODES: ReadonlyMap<string, NodeState> = new Map([['', { status: 'loading' }]]);

/** G14.2xx 全层级搜索态:idle=树面(renderLevel(''));loading/loaded/error=命中面(替代树面) */
type SearchState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'loaded'; readonly hits: readonly TreeSearchHit[]; readonly truncated: boolean }
  | { readonly status: 'error'; readonly message: string };

/** 展开集初始/重置态(模块级共享只读引用——mount 重置同引用 React bail out,零多余重渲染) */
const INITIAL_EXPANDED: ReadonlySet<string> = new Set([]);

/** 行缩进(深度 × 14px + 6 基距)+ --depth(缩进参考线消费) */
const indent = (depth: number): CSSProperties =>
  ({ paddingLeft: `${6 + depth * 14}px`, '--depth': depth } as CSSProperties);

/** 子层 path 拼合:root 直出名,深层 `${父}/${name}`(与 tree?path= 相对口径一致) */
const childPath = (dirPath: string, name: string): string => (dirPath === '' ? name : `${dirPath}/${name}`);

/** 已载层静默轮询间隔:覆盖 git status 看不见的变动(非 git 工作区/gitignore/未跟踪目录内部),
 *  3s 与 Files 页磁盘变更轮询同频 */
export const TREE_POLL_MS = 3000;

/** 单层内容等价判定(轮询静默刷新用):服务端 tree 排序确定,逐项 name/kind/abs 全同即无变化 */
function sameTreeEntries(a: readonly TreeEntry[], b: readonly TreeEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.name !== y.name || x.kind !== y.kind || x.abs !== y.abs) return false;
  }
  return true;
}

/** 祖先链拼合(相对路径 → 逐级累计 path;locate 定位与搜索命中目录行两处同构) */
const chainOf = (rel: string): string[] => {
  const parts = rel.split('/').filter(Boolean);
  const chain: string[] = [];
  for (const seg of parts) chain.push(chain.length === 0 ? seg : chain[chain.length - 1] + '/' + seg);
  return chain;
};

export function DirectoryTab({ conn, sessionId, root, openTab, locate }: DirectoryTabProps): JSX.Element {
  const [nodes, setNodes] = useState<ReadonlyMap<string, NodeState>>(INITIAL_NODES);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => readDirViewExpanded(root));
  /** 当前展开态归属的项目 root(根切换首帧写效应不把旧展开集写进新项目档) */
  const expandedRootRef = useRef(root ?? '');
  /** 作用域快照:StrictMode 二次执行同作用域不重复重置/重拉 */
  const mountScopeRef = useRef<{ conn: Connection; root: string | undefined; sessionId: string; dev: 'session' | 'local' } | null>(null);
  /** G14.7 文件过滤(VSCode「搜索文件」同位):非空 = 全层级服务端搜索(命中面替代树面) */
  const [filter, setFilter] = useState('');
  /** 刷新在途(全局刷新按钮都要转圈) */
  const [refreshing, setRefreshing] = useState(false);
  /** G14.2xx 搜索态机(见 SearchState) */
  const [search, setSearch] = useState<SearchState>({ status: 'idle' });
  /** 「所有搜索框下边可以置顶分类」:命中面 全部/文件/目录 三档 */
  const [hitCat, setHitCat] = useState<'all' | 'file' | 'dir'>('all');
  /** 搜索框 ref(键盘 ↑↓/Enter 跳转;分类切换后回焦) */
  const hitInputRef = useRef<HTMLInputElement>(null);
  /** 搜索回包乱序守卫:仅最新 seq 可落态(防抖连打,慢包不覆盖新词结果) */
  const searchSeq = useRef(0);
  /** G14.2xx 定位去重:同一路径只定位一次(重开同路径不重放) */
  const locatedRef = useRef<string | undefined>(undefined);
  /** 浏览设备(「侧栏本地和远程的目录都能打开」):'session'=会话设备
   *  (缺省,既有语义);'local'=宿主机「此电脑」浏览(root 寻址 /app/tree,基=本机用户目录)。
   *  仅远程会话出切换段(本地会话的树本来就是本机,零分叉);会话切换回会话设备 */
  const [dev, setDev] = useState<'session' | 'local'>('session');
  /** 此电脑浏览基目录(/app/tree 响应回带,本机用户目录绝对路径)——命中面 abs→rel 剥离用 */
  const [localBase, setLocalBase] = useState('');
  /** 此电脑行 rel→abs 映射(树层拉取时随 entries.abs 累计;开签/拖拽载荷直用绝对路径) */
  const absByRelRef = useRef<Record<string, string>>({});
  /** 已载层最新快照与作用域(root/session/dev/connection):静默重拉回包落态前的等价比对
   *  与过期应答守卫(会话/设备切换在途回包不得串写新树) */
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const scopeRef = useRef({ conn, sessionId, dev });
  scopeRef.current = { conn, sessionId, dev };
  /** 工作区变动信号(「目录树感知变化并刷新」;D127 口径=/changes 轮询族):
   *  useLiveGitChanges 与 Chat 改动条同件——轮询 10s→30s 自适应退避+回焦/恢复可见/git-changed
   *  事件刷新+同会话 250ms 在途共享去重;非 git 目录(branch='')映射 null=信号缺场,树刷新由
   *  下方 3s 已载层轮询兜底。此电脑浏览面(dev='local')无会话 root 的 git 语义,不接信号 */
  const liveChanges = useLiveGitChanges(
    dev === 'session' && typeof conn.sessionChanges === 'function'
      ? () =>
          conn
            .sessionChanges(sessionId)
            .then((r) => (r.branch === '' ? null : { files: r.files }))
            .catch(() => null)
      : undefined,
    sessionId,
    false,
    true,
    conn,
  );

  const setNode = useCallback((path: string, s: NodeState): void => {
    setNodes((m) => new Map(m).set(path, s));
  }, []);

  /** G14.112 git 状态映射(path → modified/untracked/deleted/renamed/ignored):树节点着色/徽标/暗淡 */
  const [gitMap, setGitMap] = useState<Record<string, string>>({});
  /** 状态新鲜度:git 状态重拉单点(mount/刷新钮/每次提交搜索顺带——多层级文件状态实时渲染面);
   *  此电脑浏览面无 git 语义(git 状态是会话根概念,本机任意目录无)——空集即无徽标无暗淡 */
  const gitRefresh = useCallback((): void => {
    if (dev === 'local') {
      setGitMap({});
      return;
    }
    (conn.gitStatus?.(sessionId) ?? Promise.resolve({ branch: '', map: {} })).then(
      (r) => setGitMap(r.map ?? {}),
      // 拉取失败回空集:未知状态不显示徽标/暗淡——保留旧值会让上一会话的 M/U 徽标跨会话脏态
      // (非权威辅助数据降级口径,不弹错误面)
      () => setGitMap({}),
    );
  }, [conn, sessionId]);

  /** root 单层拉取单点(mount/刷新钮两处同构;重置语义=恒重拉无缓存判定)。此电脑面走 root 寻址
   *  /app/tree(基=本机用户目录,行携带 abs——开签/拖拽载荷直用绝对路径,rel→abs 映射随层累计) */
  const fetchRoot = useCallback((): void => {
    if (dev === 'local') {
      void conn.treeByRoot('').then(
        (r) => {
          setLocalBase(r.base ?? '');
          const map: Record<string, string> = {};
          for (const e of r.entries) if (e.abs !== undefined) map[e.name] = e.abs;
          absByRelRef.current = map;
          setNode('', { status: 'loaded', entries: r.entries, truncated: r.truncated === true });
        },
        (err: unknown) => setNode('', { status: 'error', message: err instanceof Error ? err.message : String(err) }),
      );
      return;
    }
    void conn.tree(sessionId).then(
      (r) => setNode('', { status: 'loaded', entries: r.entries, truncated: r.truncated === true }),
      (err: unknown) => setNode('', { status: 'error', message: err instanceof Error ? err.message : String(err) }),
    );
  }, [conn, sessionId, dev, setNode]);

  /** 单层拉取单点(locate/命中目录行/toggleDir 三处同构);缓存判定归一口径=「已载或在途免拉,
   *  错误层重试」(调用方判,与 toggleDir 既有口径一致——原 locate 恒重拉/命中行 loading 态重拉
   *  两种漂移口径随之收编,重复请求消失、可见结果不变) */
  const fetchLayer = useCallback(
    (dir: string): void => {
      setNode(dir, { status: 'loading' });
      const req =
        dev === 'local'
          ? conn.treeByRoot('', dir).then((r) => {
              const map: Record<string, string> = {};
              for (const e of r.entries) if (e.abs !== undefined) map[`${dir}/${e.name}`] = e.abs;
              absByRelRef.current = { ...absByRelRef.current, ...map };
              return r;
            })
          : conn.tree(sessionId, dir);
      void req.then(
        (r) => setNode(dir, { status: 'loaded', entries: r.entries, truncated: r.truncated === true }),
        (err: unknown) => setNode(dir, { status: 'error', message: err instanceof Error ? err.message : String(err) }),
      );
    },
    [conn, sessionId, dev, setNode],
  );

  /** 静默重拉单层(轮询/变动信号刷新共用):不置 loading 行——旧内容留座,回包原位替换(树面无
   *  闪动);内容未变零落态(轮询免无谓重渲染);失败保旧内容零声张(错误态展示归 fetchLayer/
   *  手动刷新管,下轮信号/轮询自然再试);会话/设备切换在途回包判 stale 丢弃。
   *  dir='' 即 root 层同径。服务端 tree 列举直读盘(readdirSync 无缓存),回包即实态 */
  const refetchLayer = useCallback(
    (dir: string): Promise<'changed' | 'same' | 'failed' | 'stale'> => {
      const req = dev === 'local' ? conn.treeByRoot('', dir) : conn.tree(sessionId, dir);
      return req.then(
        (r) => {
          const scope = scopeRef.current;
          if (scope.conn !== conn || scope.sessionId !== sessionId || scope.dev !== dev) return 'stale';
          const truncated = r.truncated === true;
          const cur = nodesRef.current.get(dir);
          if (cur !== undefined && cur.status === 'loaded' && cur.truncated === truncated && sameTreeEntries(cur.entries, r.entries)) {
            return 'same';
          }
          if (dev === 'local') {
            const map: Record<string, string> = {};
            for (const e of r.entries) if (e.abs !== undefined) map[dir === '' ? e.name : `${dir}/${e.name}`] = e.abs;
            absByRelRef.current = { ...absByRelRef.current, ...map };
          }
          setNodes((m) => {
            const next = new Map(m);
            next.set(dir, { status: 'loaded', entries: r.entries, truncated });
            // 父层更新时摘除已消失目录的缓存子层:已删目录不再被轮询反复 404/残留脏缓存
            // (截断层只列前 500 条,未列出≠不存在,跳过摘除)
            if (!truncated) {
              const liveDirs = new Set(r.entries.filter((e) => e.kind === 'dir').map((e) => e.name));
              for (const key of [...next.keys()]) {
                if (key === dir) continue;
                if (dir !== '' && !key.startsWith(`${dir}/`)) continue;
                const rest = dir === '' ? key : key.slice(dir.length + 1);
                if (!liveDirs.has(rest.split('/')[0]!)) next.delete(key);
              }
            }
            return next;
          });
          return 'changed';
        },
        () => 'failed',
      );
    },
    [conn, sessionId, dev],
  );

  /** 变动信号 → 刷新消费效应:首拉只定基线(mount 已拉,免双拉);其后变动集(路径+状态)与上次
   *  不同即已载层原位静默重拉(root+已载/缓存层,展开态不动——刷新钮才是折叠重置语义)+
   *  git 徽标重拉。内容级修改(status 不变)树面无观感,不触发重拉 */
  const changesSigRef = useRef<string | null>(null);
  useEffect(() => {
    if (liveChanges === undefined || liveChanges === null) {
      changesSigRef.current = null;
      return;
    }
    const sig = liveChanges
      .map((f) => `${f.path}\u0000${f.status}`)
      .sort()
      .join('\u0001');
    const prev = changesSigRef.current;
    changesSigRef.current = sig;
    if (prev === null || prev === sig) return;
    gitRefresh();
    const targets: string[] = [];
    for (const [dir, st] of nodes) {
      if (st.status === 'loaded') targets.push(dir);
    }
    void Promise.all(targets.map((dir) => refetchLayer(dir))).then((results) => {
      // 任一层静默重拉失败：回滚信号基线，下一轮轮询同信号可重试（不把失败吞成永久陈旧树）
      if (results.includes('failed') && changesSigRef.current === sig) changesSigRef.current = prev;
    });
  }, [liveChanges, gitRefresh, nodes, refetchLayer]);

  /** 已载层通用轮询(/changes 信号只覆盖 git 可观测变动——非 git 工作区、gitignore 命中项、
   *  未跟踪目录内部增删均不可见):3s 静默重拉 root+已载/缓存层,仅内容变化才落态并重拉 git
   *  徽标;不可见暂停;在途单飞;卸载/切会话清理定时器 */
  useEffect(() => {
    let busy = false;
    let disposed = false;
    const timer = window.setInterval(() => {
      if (busy || disposed) return;
      if (document.visibilityState !== 'visible') return;
      const targets = [...nodesRef.current.entries()]
        .filter(([, st]) => st.status === 'loaded')
        .map(([dir]) => dir);
      if (targets.length === 0) return;
      busy = true;
      void Promise.all(targets.map((dir) => refetchLayer(dir))).then((results) => {
        busy = false;
        if (disposed) return;
        if (results.includes('changed')) gitRefresh();
      });
    }, TREE_POLL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [refetchLayer, gitRefresh]);

  /** 目录树展开态按项目 root 持久化(返回重开续看;刷新/全部折叠清空展开态同步清档) */
  useEffect(() => {
    if (dev !== 'session' || root === undefined || root === '') return;
    if (expandedRootRef.current !== root) return;
    writeDirViewExpanded(root, expanded);
  }, [dev, root, expanded]);

  /** mount/会话切换拉 root:整体重置(层缓存+展开集+过滤)再拉新会话 root;设备切换同款重置;
   *  首挂/切项目/切回会话设备恢复该项目持久化的展开目录并拉取对应层 */
  useEffect(() => {
    const prev = mountScopeRef.current;
    const first = prev === null;
    const connChanged = prev !== null && prev.conn !== conn;
    const rootChanged = prev !== null && prev.root !== root;
    const sessionChanged = prev !== null && prev.sessionId !== sessionId;
    const devChanged = prev !== null && prev.dev !== dev;
    if (!first && !connChanged && !rootChanged && !sessionChanged && !devChanged) return;
    mountScopeRef.current = { conn, root, sessionId, dev };
    setNodes(INITIAL_NODES);
    setFilter('');
    absByRelRef.current = {};
    expandedRootRef.current = dev === 'session' ? (root ?? '') : '';
    gitRefresh();
    fetchRoot();
    const restore = dev === 'session' && (first || rootChanged || devChanged || connChanged);
    if (restore) {
      const saved = readDirViewExpanded(root);
      setExpanded(saved);
      for (const dir of saved) fetchLayer(dir);
    } else {
      setExpanded(INITIAL_EXPANDED);
    }
  }, [conn, sessionId, dev, root, setNode, gitRefresh, fetchRoot, fetchLayer]);

  /** 会话切换回会话设备(此电脑浏览不跨会话续留——每台设备是会话维的临视面) */
  useEffect(() => {
    setDev('session');
  }, [sessionId]);

  /** 搜索单点(防抖定时器/刷新钮共用):git 状态顺带重拉(文件状态实时渲染);refreshIndex=true
   *  强制服务端索引重建重搜(服务端 refresh=1)。seq 守卫乱序回包(慢包不覆盖新词结果)。
   *  此电脑面走 root 寻址搜索(命中 path=宿主机绝对路径,开签直用)。 */
  const runSearch = useCallback(
    (q: string, refreshIndex: boolean): void => {
      const seq = ++searchSeq.current;
      setSearch({ status: 'loading' });
      gitRefresh();
      const req =
        dev === 'local'
          ? conn.searchTreeByRoot('', q, refreshIndex)
          : (conn.searchTree?.(sessionId, q, refreshIndex) ?? Promise.resolve({ results: [] }));
      void req.then(
        (r) => {
          if (searchSeq.current === seq) setSearch({ status: 'loaded', hits: r.results ?? [], truncated: r.truncated === true });
        },
        (err: unknown) => {
          if (searchSeq.current === seq) setSearch({ status: 'error', message: err instanceof Error ? err.message : String(err) });
        },
      );
    },
    [conn, sessionId, dev, gitRefresh],
  );

  /** 动作钮:刷新 = 整树重置重拉 + git 状态重拉;搜索在场时强制索引重建重搜(服务端 refresh=1) */
  const refresh = useCallback((): void => {
    if (refreshing) return;
    setRefreshing(true);
    setNodes(new Map([['', { status: 'loading' }]]));
    setExpanded(new Set());
    gitRefresh();
    fetchRoot();
    const q = filter.trim();
    if (q !== '') runSearch(q, true);
    // 树载荷本身逐目录异步落位,转圈走短窗(600ms)兜底——避免无 in-flight 信号时永转
    window.setTimeout(() => setRefreshing(false), 600);
  }, [conn, sessionId, setNode, gitRefresh, fetchRoot, filter, runSearch, refreshing, dev]);

  const collapseAll = useCallback((): void => setExpanded(new Set()), []);

  /** G14.2xx 定位(Files 页目录移交):locate 相对目录变更 → 祖先链逐层展开+拉取(目标目录全可见);
   *  此电脑面无会话根定位语义(locate 是会话根相对形态),跳过 */
  useEffect(() => {
    if (dev === 'local') return;
    if (locate === undefined || locate === '' || locatedRef.current === locate) return;
    locatedRef.current = locate;
    const rel = locate.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '').replace(/\/+$/, '');
    const chain = chainOf(rel);
    if (chain.length === 0) return;
    setExpanded((s) => new Set([...s, ...chain]));
    for (const dir of chain) {
      const cached = nodes.get(dir);
      if (cached !== undefined && cached.status !== 'error') continue; // 已载/在途免拉(归一口径)
      fetchLayer(dir);
    }
  }, [locate, nodes, fetchLayer]);

  /** G14.2xx 全层级搜索:filter 非空防抖 200ms → runSearch(服务端项目索引内存过滤,全层级
   *  命中,GUI 不再受「已加载层」限);空串即刻回树面。 */
  useEffect(() => {
    const q = filter.trim();
    if (q === '') {
      setSearch({ status: 'idle' });
      return;
    }
    const timer = setTimeout(() => runSearch(q, false), 200);
    return () => clearTimeout(timer);
  }, [filter, runSearch]);

  /** G14.143 目录级 git 聚合:变更文件的祖先目录标记聚合状态(modified 压过 untracked)——
   *  目录行名着色 + 右缘圆点(VSCode 同位) */
  const dirGit = useMemo(() => {
    const rank: Record<string, number> = { modified: 3, renamed: 3, deleted: 3, untracked: 1 };
    const out: Record<string, string> = {};
    for (const raw of Object.keys(gitMap)) {
      const st = gitMap[raw]!;
      if (st !== 'modified' && st !== 'renamed' && st !== 'deleted' && st !== 'untracked') continue;
      const clean = raw.replace(/\/$/, '');
      const parts = clean.split('/');
      for (let i = 1; i < parts.length; i += 1) {
        const dir = parts.slice(0, i).join('/');
        const cur = out[dir];
        if (cur === undefined || (rank[st] ?? 0) > (rank[cur] ?? 0)) out[dir] = (rank[st] ?? 0) >= 3 ? 'modified' : 'untracked';
      }
    }
    return out;
  }, [gitMap]);

  const toggleDir = (dirPath: string): void => {
    if (expanded.has(dirPath)) {
      setExpanded((s) => {
        const next = new Set(s);
        next.delete(dirPath);
        return next;
      });
      return;
    }
    setExpanded((s) => new Set(s).add(dirPath));
    const cached = nodes.get(dirPath);
    if (cached !== undefined && cached.status !== 'error') return; // 缓存命中:收起再展开零请求
    fetchLayer(dirPath);
  };

  /** 开签/拖拽载荷:有 root 时一律绝对路径——欢迎页与跨项目会话树相对路径会绑错会话根 404。
   *  此电脑面:rel→abs 映射直取(树层拉取随行累计;命中面未载层回落原样——命中 path 本身就是
   *  宿主机绝对路径,Files 读面形状判机接手) */
  const absOf = (rel: string, asDir = false): string => {
    const marked = asDir && !/[\\/]$/.test(rel) ? `${rel}/` : rel;
    if (dev === 'local') {
      const a = absByRelRef.current[marked.replace(/[\\/]+$/, '')];
      return a !== undefined ? (asDir ? `${a}/` : a) : marked;
    }
    return root !== undefined && root !== '' ? joinWsPath(root, marked) : marked;
  };

  const openFile = (filePath: string): void => {
    openTab('file', { path: absOf(filePath) });
  };

  /** G14.2xx 目录命中点击:回树面并逐层展开定位(祖先链全可见;缓存口径与 toggleDir 同源) */
  const openDirResult = (rel: string): void => {
    setFilter('');
    const chain = chainOf(rel);
    setExpanded((s) => new Set([...s, ...chain]));
    for (const dir of chain) {
      const cached = nodes.get(dir);
      if (cached !== undefined && cached.status !== 'error') continue; // 已载/在途免拉(归一口径,原 loaded 才免拉近重复请求)
      fetchLayer(dir);
    }
  };

  /** 命中面分类过滤(空串回树面时复位全部):文件/目录各成类,顺序沿服务端相关性 */
  const hits = search.status === 'loaded' ? search.hits : [];
  const fileHits = hits.filter((h) => h.kind === 'file');
  const dirHits = hits.filter((h) => h.kind === 'dir');
  const shownHits = hitCat === 'file' ? fileHits : hitCat === 'dir' ? dirHits : hits;
  useEffect(() => {
    if (filter.trim() === '') setHitCat('all');
  }, [filter]);
  const hitNav = useSearchListNav({
    count: shownHits.length,
    resetKey: filter + '|' + hitCat,
    onPick: (i) => {
      const h = shownHits[i];
      if (h === undefined) return;
      if (h.kind === 'dir') openDirResult(h.path);
      else openFile(h.path);
    },
  });
  const pickHitCat = (id: string): void => {
    setHitCat(id as 'all' | 'file' | 'dir');
    hitInputRef.current?.focus(); // 分类点击后回搜索框:方向键/Enter 连续可用
  };

  /** G14.2xx 命中面(VSCode quick-open 形):相对目录面包屑——目录段暗淡 / 分隔,文件行末段亮;
   *  目录行(chevron 标识)点击回树面原地逐层展开定位,文件行点击开文件页签。git 装饰同树面
   *  口径:ignored 整行灰/文件字母徽标/目录聚合圆点。 */
  const renderSearch = (): JSX.Element => {
    if (search.status === 'loading') {
      return <div className="sx-tree-row sx-tree-status">{msg('tabs.directory.searching')}</div>;
    }
    if (search.status === 'error') {
      return <div className="sx-tree-row sx-tree-error">{search.message}</div>;
    }
    if (search.status === 'idle') return renderLevel('', 0); // 不可达(调用面 idle 才走树面)——类型收窄兜底
    if (shownHits.length === 0) {
      return <div className="sx-tree-row sx-tree-status">{msg('tabs.directory.noMatches')}</div>;
    }
    return (
      <>
        {shownHits.map((h, i) => {
          const gst = gitMap[h.path];
          //  服务端忽略标记(git check-ignore)与 gitMap ignored 双源,命中行暗淡
          const dimmed = h.ignored === true || gst === 'ignored';
          const badge = gst === 'modified' ? 'M' : gst === 'untracked' ? 'U' : gst === 'deleted' ? 'D' : gst === 'renamed' ? 'R' : null;
          const dirGitSt = h.kind === 'dir' ? (gst === 'untracked' ? 'untracked' : dirGit[h.path]) : undefined;
          const parts = h.path.split('/');
          const isFile = h.kind === 'file';
          const dirSegs = isFile ? parts.slice(0, -1) : parts; // 目录行整条都是目录段(全暗淡,同 quick-open)
          const fileName = isFile ? parts[parts.length - 1]! : null;
          return (
            <button
              key={h.path}
              ref={i === hitNav.active ? hitNav.activeRef : undefined}
              type="button"
              className={`sx-tree-row sx-tree-file${dimmed ? ' sx-tree-ignored' : ''}${gst !== undefined && gst !== 'ignored' ? ` sx-tree-git-${gst}` : ''}${i === hitNav.active ? ' sx-kbd-active' : ''}`}
              style={indent(0)}
              data-tip={h.path}
              onMouseEnter={() => hitNav.setActive(i)}
              onClick={() => (h.kind === 'dir' ? openDirResult(h.path) : openFile(h.path))}
            >
              {h.kind === 'dir' ? (
                <ChevronRight size={16} strokeWidth={1.75} className="sx-tree-chevron" />
              ) : (
                <FileIcon path={h.name} size={16} />
              )}
              <span className="sx-tree-crumb">
                {dirSegs.map((d, i) => {
                  // 分隔符只出现在段间:目录行末段不缀尾斜杠(quick-open 同款);文件行末段是文件名,目录段全带分隔
                  const sep = isFile || i < dirSegs.length - 1;
                  return (
                    <Fragment key={`${i}:${d}`}>
                      <span className="sx-tree-crumb-dir" style={{ flexShrink: dirSegs.length - i }}>{d}</span>
                      {sep && <span className="sx-tree-crumb-sep" aria-hidden="true">/</span>}
                    </Fragment>
                  );
                })}
                {fileName !== null && <span className="sx-tree-name">{fileName}</span>}
              </span>
              {dirGitSt !== undefined ? (
                <span className={`sx-tree-dot st-${dirGitSt}`} aria-hidden="true" />
              ) : (
                badge !== null && <span className={`sx-tree-badge st-${gst}`}>{badge}</span>
              )}
            </button>
          );
        })}
        {search.truncated && <div className="sx-tree-row sx-tree-truncated">…{msg('tabs.directory.truncated')}</div>}
      </>
    );
  };

  /** 递归渲染一层(G14.2xx 起过滤面由 renderSearch 承担,此函数恒全量渲染);
   *  inheritedIgnored=祖先目录已被 git 忽略 → 整棵子树继承灰显(ignored 折叠映射不带子项) */
  const renderLevel = (dirPath: string, depth: number, inheritedIgnored = false): JSX.Element => {
    const st = nodes.get(dirPath);
    if (st === undefined) return <></>;
    if (st.status === 'loading') {
      return (
        <div className="sx-tree-row sx-tree-status" style={indent(depth)} key={`${dirPath}\u0000loading`}>
          {msg('common.status.loading')}
        </div>
      );
    }
    if (st.status === 'error') {
      return (
        <div className="sx-tree-row sx-tree-error" style={indent(depth)} key={`${dirPath}\u0000error`}>
          {st.message}
        </div>
      );
    }
    const visible = st.entries;
    return (
      <Fragment key={dirPath === '' ? '\u0000root' : dirPath}>
        {/* G14.7 修复:展开子层紧跟父行(原「子层集中尾渲染」把子项顶到列表末尾——VSCode 是就地展开) */}
        {visible.map((e) => {
          const p = childPath(dirPath, e.name);
          // G14.112 git 状态(相对 root 归一后查映射):文件/折叠 ignored 目录均命中;
          // ignored → 整行暗淡;文件 → 尾缀状态徽标(M/U/D/R)
          const relNorm = p.split('\\').join('/');
          const gst = gitMap[relNorm] ?? (e.kind === 'dir' ? gitMap[relNorm + '/'] : undefined);
          const dimmed = inheritedIgnored || gst === 'ignored';
          const badge = gst === 'modified' ? 'M' : gst === 'untracked' ? 'U' : gst === 'deleted' ? 'D' : gst === 'renamed' ? 'R' : null;
          // G14.143 目录级聚合状态:自身 untracked(整目录新)优先,否则取祖先聚合(modified 压 untracked)
          const dirGitSt = e.kind === 'dir' ? (gst === 'untracked' ? 'untracked' : dirGit[relNorm]) : undefined;
          return (
            <Fragment key={e.name}>
              {e.kind === 'dir' ? (
                <button
                  type="button"
                  className={`sx-tree-row sx-tree-dir${dimmed ? ' sx-tree-ignored' : ''}${dirGitSt !== undefined ? ` sx-tree-git-${dirGitSt}` : ''}`}
                  style={indent(depth)}
                  aria-expanded={expanded.has(p)}
                  onClick={() => toggleDir(p)}
                  draggable
                  onDragStart={(e) => {
                    // 拖目录=@目录引用;载荷绝对路径(跨项目/欢迎页账本可解析开签)
                    const payload = absOf(relNorm, true);
                    e.dataTransfer.setData('text/sunshinex-file', payload);
                    e.dataTransfer.setData('text/plain', payload);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                >
                  <ChevronRight
                    size={16}
                    strokeWidth={1.75}
                    className={`sx-tree-chevron${expanded.has(p) ? ' open' : ''}`}
                  />
                  <span className="sx-tree-name">{e.name}</span>
                  {/* G14.143 目录态=右缘圆点(VSCode 同位),不走字母徽标 */}
                  {dirGitSt !== undefined ? (
                    <span className={`sx-tree-dot st-${dirGitSt}`} aria-hidden="true" />
                  ) : (
                    badge !== null && <span className={`sx-tree-badge st-${gst}`}>{badge}</span>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  className={`sx-tree-row sx-tree-file${dimmed ? ' sx-tree-ignored' : ''}${gst !== undefined && gst !== 'ignored' ? ` sx-tree-git-${gst}` : ''}`}
                  style={indent(depth)}
                  onClick={() => openFile(p)}
                  draggable
                  onDragStart={(e) => {
                    // G14.144 拖文件=@文件;载荷绝对路径(同开签口径)
                    const payload = absOf(relNorm);
                    e.dataTransfer.setData('text/sunshinex-file', payload);
                    e.dataTransfer.setData('text/plain', payload);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                >
                  <FileIcon path={e.name} size={16} />
                  <span className="sx-tree-name">{e.name}</span>
                  {badge !== null && <span className={`sx-tree-badge st-${gst}`}>{badge}</span>}
                </button>
              )}
              {e.kind === 'dir' && expanded.has(p) ? renderLevel(p, depth + 1, dimmed) : null}
            </Fragment>
          );
        })}
        {st.truncated && (
          <div className="sx-tree-row sx-tree-truncated" style={indent(depth)}>
            …{msg('tabs.directory.truncated')}
          </div>
        )}
      </Fragment>
    );
  };

  const wsName = root !== undefined && root !== '' ? (root.split(/[\\/]+/).filter(Boolean).pop() ?? root) : undefined;
  const isRemote = root !== undefined && isRemoteRoot(root);

  return (
    <div className="sx-tree" aria-label="directory tree">
      {/* 头行(VSCode explorer 同位):工作区名 + 设备切换(远程会话:☁ 远程主机/💻 此电脑,
          用户裁定「侧栏本地和远程的目录都能打开」) + 刷新/全部折叠 */}
      {wsName !== undefined && (
        <div className="sx-tree-head">
          <span className="sx-tree-head-name" data-tip={dev === 'local' ? localBase || msg('common.field.thisPc') : root}>
            {dev === 'local' ? msg('common.field.thisPc') : wsName}
          </span>
          <span className="sx-tree-head-actions">
            {isRemote && (
              <span className="sx-tree-devseg" role="group" aria-label={msg('tabs.directory.browseDevice')}>
                <button
                  type="button"
                  className={`sx-tree-devbtn${dev === 'session' ? ' active' : ''}`}
                  aria-pressed={dev === 'session'}
                  aria-label={msg('tabs.directory.remoteHost')}
                  data-tip={msg('tabs.directory.browseRemote')}
                  onClick={() => setDev('session')}
                >
                  <Cloud size={14} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  className={`sx-tree-devbtn${dev === 'local' ? ' active' : ''}`}
                  aria-pressed={dev === 'local'}
                  aria-label={msg('common.field.thisPc')}
                  data-tip={msg('tabs.directory.browseThisPc')}
                  onClick={() => setDev('local')}
                >
                  <Monitor size={14} strokeWidth={1.75} />
                </button>
              </span>
            )}
            <button type="button" className="sx-iconbtn" aria-label="refresh" aria-busy={refreshing} data-tip={msg('common.action.refresh')} disabled={refreshing} onClick={refresh}>
              <RefreshCw size={14} strokeWidth={1.75} className={refreshing ? 'sx-fetching' : undefined} />
            </button>
            <button type="button" className="sx-iconbtn" aria-label="collapse all" data-tip={msg('tabs.directory.collapseAll')} onClick={collapseAll}>
              <ChevronsDownUp size={14} strokeWidth={1.75} />
            </button>
          </span>
        </div>
      )}
      {/* 文件过滤 + 分类(VSCode「搜索文件」同位;G14.2xx 起非空即全层级服务端搜索)。
           「所有搜索框下边可以置顶分类」:搜索头整条吸顶,列表内滚不带走
          搜索框/分类条;↑↓/Enter 直接打开命中。 */}
      <div className="sx-tree-searchhead">
        <div className="sx-tree-filter">
          <Search size={14} strokeWidth={1.75} aria-hidden="true" />
          <input
            ref={hitInputRef}
            aria-label="filter files"
            value={filter}
            placeholder={msg('tabs.directory.searchPlaceholder')}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setFilter('');
                return;
              }
              hitNav.onKeyDown(e);
            }}
          />
          {filter !== '' && (
            <button type="button" aria-label="clear filter" onClick={() => setFilter('')}>
              <X size={14} strokeWidth={1.75} />
            </button>
          )}
        </div>
        {filter.trim() !== '' && (
          <SearchCatBar
            cats={[
              { id: 'all', en: msg('common.field.all'), zh: msg('common.field.all') },
              { id: 'file', en: msg('tabs.directory.catFiles'), zh: msg('tabs.directory.catFiles') },
              { id: 'dir', en: msg('tabs.directory.catFolders'), zh: msg('tabs.directory.catFolders') },
            ]}
            active={hitCat}
            onPick={pickHitCat}
          />
        )}
      </div>
      <div className="sx-tree-scroll">
        {search.status === 'idle' ? renderLevel('', 0) : renderSearch()}
      </div>
    </div>
  );
}
