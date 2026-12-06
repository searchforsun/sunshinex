import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { pruneRecentDirs, readRecentDirs, rememberDir } from './recent-dirs';
import { pathBasename } from '../ui-util';
import type { WelcomeComposerConn } from './welcome-conn';

/** 工作区清单行(WorkspaceRow 结构子集+别名/远程归属字段透传):conn.workspaces()(整只
 *  Connection=daemon GET /workspaces 行)运行时自带 name/kind/hostId/hostName——类型面显式
 *  放行,ProjectSelect 项目选择行消费(别名优先显示/远程行后缀) */
export type WelcomeWorkspaceRow = {
  slug: string;
  root?: string;
  sessionCount: number;
  name?: string;
  kind?: 'local' | 'remote';
  hostId?: string;
  hostName?: string;
};

/** 欢迎页工作区清单簇（D62 批C，2026-11-07 自 WelcomeComposer 外提;公共项目组件 Task C2 收敛:
 *  「选择工作目录…」两段式浏览登记面(browseFolder/registerFolder/locateWorkspace 定位链)随
 *  ProjectSelect 公共化退役——目录选择收编 ProjectCreateDialog 三臂,本 hook 只剩「清单+选中」）:
 *  rows 回源三通道（挂载/preset/config-changed 300ms 合帧）+ default 锚定去重投影 + 纯路径选中
 *  收口（2026-11-21 用户裁定「工作目录选择与底层项目解耦」——不调 createWorkspace 不写档,登记
 *  由发送期 createSession 在 daemon 侧完成）。picked/projOpen/hint 态留宿主,setter 直传零语义变化。 */
export function useWelcomeWorkspaces(
  /** 结构子集(C2 再放宽:数据面只消费这两成员+可选 dirpicker 浏览历史探活;原 createWorkspace/
   *  locateWorkspace 两成员随两段式退役摘除——旧测试桩多给键不受影响) */
  conn: Pick<WelcomeComposerConn, 'workspaces' | 'onConfigChanged'> & { dirpicker?: WelcomeComposerConn['dirpicker'] },
  presetRoot: string | undefined,
  presetSeq: number | undefined,
  io: {
    setPicked: Dispatch<SetStateAction<string>>;
    setProjOpen: (v: boolean) => void;
    /** 旧两段式浏览错误行槽位保留(宿主 hint 面自持;C2 后 hook 自身不再写) */
    setHint: (msg: string) => void;
  },
) {
  const { setPicked, setProjOpen } = io;
  const [rows, setRows] = useState<WelcomeWorkspaceRow[]>([]);
  /** 浏览历史（localStorage,非项目登记——2026-11-21）:未登记目录也留在下拉里可选 */
  const [recents, setRecents] = useState<string[]>(() => readRecentDirs());
  /** 打开组件时验证历史目录仍存在（2026-11-21 用户补充「文件夹被删除:打开时验证,不存在剔除」）：
   *  dirpicker 探测失败=已删 → 剪枝落盘（selected 路径的失效由创建期 daemon 校验兜底提示） */
  useEffect(() => {
    const list = readRecentDirs();
    if (list.length === 0) return;
    let alive = true;
    void Promise.all(
      list.map(async (p2) => ({ p2, ok: conn.dirpicker !== undefined ? await conn.dirpicker(p2).then(() => true, () => false) : true })),
    ).then((hits) => {
      if (!alive) return;
      const aliveSet = new Set(hits.filter((h) => h.ok).map((h) => h.p2.toLowerCase()));
      setRecents(pruneRecentDirs((x) => aliveSet.has(x.toLowerCase())));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** 下拉行 = 已登记项目 + 历史目录（按 root 去重,项目优先保序;slug 用 root 占位,标签仍走
   *  basename/别名;登记行携带的 name/kind/hostId/hostName 原样透传=ProjectSelect 行面数据源） */
  const displayRows = (() => {
    const seen = new Set(rows.map((r) => (r.root ?? r.slug).toLowerCase()));
    const extra = recents
      .filter((p2) => !seen.has(p2.toLowerCase()))
      .map((p2) => ({ slug: p2, root: p2, sessionCount: 0 }));
    return extra.length === 0 ? rows : [...rows, ...extra];
  })();
  /** 项目列表回源（挂载 + 创建/登记成功后静默重拉——本地 append 只保即时可见,mtime 排序/会话计数/
   *  侧栏对齐都要以 /workspaces 为准） */
  const refreshRows = (): void => {
    conn.workspaces().then(
      (list) => {
        const usable = list.filter((r) => r.root !== undefined && r.root !== '');
        // default 工作区(用户裁定):置顶缺省——非文件类任务与对话的落点
        // G14.10 B 方案:default 锚定专用临时目录(daemon 侧 <tmp>/sunshinex-default),按 basename
        // 识别('sunshinex-default' 为新锚,'default' 兼容旧仓库内工作区);无注册行时回落字面
        // 'default'(daemon createSession 同规则解析)。default 行置顶。basename 取 pathBasename 单点。
        // G14.34 去重:default 与 sunshinex-default*(含旧临时锚点的带尾哈希变体)同义——
        // 全部坍缩为唯一「默认工作区」项(root 取现存锚点行;全无则回落字面 'default')
        const isDefaultNm = (nm: string): boolean => nm === 'default' || nm.startsWith('sunshinex-default');
        const anchorRow =
          usable.find((r) => r.root !== undefined && pathBasename(r.root) === 'sunshinex-default') ??
          usable.find((r) => isDefaultNm(pathBasename(r.root ?? r.slug)));
        const deduped = usable.filter((r) => !isDefaultNm(pathBasename(r.root ?? r.slug)));
        const withDefault = anchorRow !== undefined
          ? [anchorRow, ...deduped]
          : [{ slug: 'default', root: 'default', sessionCount: 0 }, ...deduped];
        setRows(withDefault);
        setPicked((p) => {
          if (p === '') return anchorRow?.root ?? 'default';
          // 2026-11-12 用户裁定「欢迎页选择持久化」:持久化项目已注销(注册表无此根)→ 回默认,
          // 不把失效路径留在选择条上(gitBranches 对失效根仍可答,项目下拉却选不中,成幽灵选择)
          if (p !== 'default' && !usable.some((r) => r.root === p)) return anchorRow?.root ?? 'default';
          return p;
        });
      },
      () => setRows([]),
    );
  };
  useEffect(() => {
    refreshRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn]);
  /** 预选工作区(G10-C16):项目行「+」带来的 preset——每次入口(seq 递增)即选中(用户仍可在条上切换);
   *  「新对话」入口(无 preset,seq 递增)回默认工作区(2026-11-14 用户裁定「最近会话点新增,会话回不到
   *  默认工作区了？？」——翻案 2026-11-12「保留当前选择」档:持久化仍管切会话/重开,唯显式新对话
   *  入口强制回默认,持久档同步清写);同拍回源项目列表 */
  useEffect(() => {
    if (presetRoot !== undefined && presetRoot !== '') {
      setPicked(presetRoot);
      refreshRows();
    } else if (presetSeq !== undefined && presetSeq > 0) {
      // 显式新对话:持久选择清档+选默认锚(行表已在场用现值,否则 refreshRows 回填后由守卫落锚)
      try { localStorage.setItem('sx-welcome:project', ''); } catch { /* 隐私模式忽略 */ }
      const isDefaultNm = (nm: string): boolean => nm === 'default' || nm.startsWith('sunshinex-default');
      const anchor = rows.find((r) => r.root !== undefined && pathBasename(r.root) === 'sunshinex-default')
        ?? rows.find((r) => isDefaultNm(pathBasename(r.root ?? r.slug)));
      setPicked(anchor?.root ?? 'default');
      refreshRows();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetRoot, presetSeq]);
  /** 他面创建回源(2026-10-30 用户实测「侧栏建项目后欢迎页下拉不显,切页才出」的跨面收口):
   *  config-changed 任一帧即静默重拉 /workspaces(daemon afterCreate/afterRename 建项目/改名
   *  必广播;skills 等高频帧顺带重拉只是幂等 GET)。300ms 合帧防抖;conn 缺 onConfigChanged
   *  (旧桩)不订阅 */
  useEffect(() => {
    if (typeof conn.onConfigChanged !== 'function') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = conn.onConfigChanged(() => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        refreshRows();
      }, 300);
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn]);
  /** 纯路径收口(2026-11-21 用户裁定「工作目录选择与底层项目解耦:只有真正发送消息/创建 Sunx 时
   *  才创建项目」):选中即落 picked,不调 createWorkspace、不写 workspace.json——登记由发送期
   *  createSession(root) 在 daemon 侧完成(standard 才登记;sunx 域整块跳过,不进 /workspaces)。
   *  候选清单(rows)保持只读:未登记目录选完即用,basename 直接显示。
   *  C2 增补:ProjectCreateDialog 创建成功回抛亦走本收口(创建面已登记,本收口只选中+进历史) */
  const adoptPickedPath = (root: string): void => {
    setPicked(root);
    setProjOpen(false);
    if (root.trim() !== '') setRecents(rememberDir(root)); // 浏览/选中的目录进下拉历史（2026-11-21）
  };
  return { rows: displayRows, refreshRows, adoptWorkspace: adoptPickedPath };
}
