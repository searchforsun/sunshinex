import { useEffect, useState } from 'react';
import { Cloud, Folder, Monitor, MoreHorizontal, SquarePen, Trash2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { SunxIcon } from '../sunx-icon';
import { platformMeta } from '../channel-platforms';
import type { RemoteHost } from '../connection';
import { t } from '../i18n';
import { isRemoteExpose, pathBasename } from '../ui-util';
import { isRemoteRoot } from '../root-scheme';
import { FolderAddIcon, CardCopy } from '../components/project-row-ui';
import { splitHostField } from '../components/remote-host-form';
import { SessionRowMenu } from '../components/session-row-menu';
import { useRenameWorkspace, workspaceEditSnapshot } from './use-rename-workspace';
import { ModalShell } from '../components/modal-shell';

/**
 * 项目选择下拉(公共项目组件·组件二 Task C2,2026-12-06)——自 welcome/welcome-project-pop.tsx
 * 公共化:筛选行+工作区行滚动区+底部入口三段结构、默认工作区/默认锚特殊行(basename 'default'/
 * 'sunshinex-default*' 同义坍缩为「默认工作区」置顶)、Enter 唯一命中即选(多命中选首个,空列表
 * 不动作)等现行语义逐字保留;三消费方(欢迎页 WelcomeComposer/新建 Sunx 弹窗/定时任务
 * ScheduleConfig)同件装配,清单/选中/提示全经 props 注入零闭包依赖。
 *
 * 行改动点(相对旧 WelcomeProjectPop):
 * ①前缀图标——本地 Folder / 远程 Monitor(≥14px 硬门,§13.1 icon-min;远程判定用 isRemoteRoot
 *   谓词,禁手拼 startsWith);默认工作区/默认锚行不带图标(缺省锚非实体项目)。
 * ②项目名 = WorkspaceRow.name 别名优先(Task A daemon 透出),无别名回 basename;筛选同步
 *   匹配别名(别名也是「项目名」的一部分)。
 * ③后置所属——远程行追加**设备名**(2026-12-07 用户裁定「只包含设备名称,不包含用户名」;
 *   conn.remoteHosts 在场才拉清单;数据:row.hostId → join 主机档案取 name/host,主机名
 *   row.hostName 优先,缺失回档案 name、再回 host 按最后一个 '@' 拆 hostname 段——
 *   splitHostField(C1)同口径;conn 缺 remoteHosts=降级无后缀,清单拉取失败静默同降)。
 * ④行 hover ⋯ → 行菜单「编辑工作区项目」(SessionRowMenu 小菜单)→ use-rename-workspace 单点回显弹窗(设备/文件夹禁用展示)
 *   (ModalShell 小输入窗,名称预填别名/basename,60 码元限长)→ conn.renameWorkspace 落档 →
 *   成功 onRenamed 回调(宿主重拉清单即时上屏)。conn 缺 renameWorkspace=无行菜单(降级)。
 *   默认工作区/默认锚行不带图标后缀菜单(缺省锚非实体项目,现行语义)。
 *
 * 底部入口「添加工作区项目…」(2026-12-06 用户裁定「入口处是工作区项目,内部弹窗还是使用项目」:
 * 弹层内部文案=「项目」族,入口按钮带全名):onClick=onCreateProject(宿主开组件一 ProjectCreateDialog,成功
 * onConfirm(root) 回抛宿主收编选中);onCreateProject 缺席=入口不渲染。conn 缺席=
 * 降级无后缀无行菜单无创建入口(纯本地桩无感);远程暴露面(isRemoteExpose)不出入口。
 */

/** 行数据面(rows 注入;WorkspaceRow 结构子集+useWelcomeWorkspaces 合成的 default 锚行兼容) */
export interface ProjectSelectRow {
  slug: string;
  root?: string;
  sessionCount?: number;
  /** 工作区形态(remote-workspace-ssh T7;前缀分流判据走 isRemoteRoot 谓词,kind 仅透传) */
  kind?: 'local' | 'remote';
  /** 工作区显示名别名(Task A 透出;空串/缺档=无别名,显示回 basename) */
  name?: string;
  /** remote 行:主机档案 id(后置所属 join 键;缺档=无后缀降级) */
  hostId?: string;
  /** remote 行:主机显示名(HostStore 档案查;空串=「主机已删」占位——回档案 name/host 拆段) */
  hostName?: string;
}

/** 连接面(收窄子集;App 实传整只 Connection 运行时满足,旧测试桩可选成员缺名即降级) */
export interface ProjectSelectConn {
  /** 显示名别名写面(POST /workspaces/rename;缺席=无行菜单) */
  renameWorkspace?(slug: string, name: string): Promise<{ ok: true }>;
  /** 远程主机清单(后置所属数据源;缺席=无后缀) */
  remoteHosts?(): Promise<RemoteHost[]>;
  /** 项目引用面(2026-12-08 用户裁定「删除项目弹窗提示相关的 sunx 和通道名称,否则阻断」;
   *  缺席=行菜单删除项降级隐藏) */
  workspaceRefs?(slug: string): Promise<{ sessions: { count: number; items: Array<{ title: string; kind: string; parent: string; platform: string }> }; channels: Array<{ name: string; platform: string }> }>;
  /** 项目注销(2026-12-08 用户裁定「项目删除=删除下拉选项;承载[会话/通道]先清否则 409」;
   *  缺席=删除项降级隐藏) */
  deleteWorkspace?(slug: string): Promise<{ ok: true }>;
  /** 删除/移除成功后的清单回源回调(宿主重拉 /workspaces;缺席=回源交 daemon 广播链) */
  onRemoved?: () => void;
}

/** 默认锚判定单点(basename 'default'/'sunshinex-default*' 同义;use-welcome-workspaces 同规则) */
const isDefaultName = (nm: string): boolean => nm === 'default' || nm.startsWith('sunshinex-default');

/** 行显示名公共单点(组件内行渲染/筛选 + 消费方选中条回显共用,2026-12-06 用户裁定「回显也要显示
 *  定义的项目别名」):默认锚=「默认工作区」;其余别名优先回 basename。r.slug 可缺(消费方合成行)。 */
export function projectRowLabel(r: { root?: string; slug?: string; name?: string }, t: (en: string, zh: string) => string): string {
  const nm = pathBasename(r.root ?? r.slug ?? '');
  if (isDefaultName(nm)) return t('Default workspace', '默认工作区');
  const alias = (r.name ?? '').trim();
  return alias !== '' ? alias : nm;
}

/** 选中条设备段公共单点(2026-12-07 用户裁定「欢迎页选中显示 图标(电脑或云) 此电脑|远程名称
 *  项目名称,全局统一」):远程=主机别名(缺档回「远程工作区」通称)/本地=「此电脑」。图标随
 *  设备分流(远程 Cloud/本地 Monitor),默认锚不带设备段(非实体项目)。 */
export function pillDeviceLabel(root: string, row: { hostName?: string } | undefined, t: (en: string, zh: string) => string): string {
  if (!isRemoteRoot(root)) return t('This PC', '此电脑');
  const hn = (row?.hostName ?? '').trim();
  return hn !== '' ? hn : t('Remote workspace', '远程工作区');
}

/** 复合标签两段渲染(2026-12-07 用户裁定「全局所有 · 分隔改一主一副:主要信息+定位信息,副段
 *  小一点暗一点」):文本按首个 ' · ' 拆主/副两段,副段 two-part-sub(12px 暗色);无分隔=单段
 *  原样。生产者侧负责把「主信息」拼在前(pill=项目名 · 设备名;sunx 行=会话名 · 群组;通道行
 *  =会话/通道名 · 聊天名),本件只管拆分显形——落档文本(targetLabel 等)仍整串原样。 */
export function TwoPartLabel(props: { readonly text: string }): JSX.Element {
  const i = props.text.indexOf(' · ');
  if (i < 0) return <>{props.text}</>;
  return (
    <>
      <span className="two-part-main">{props.text.slice(0, i)}</span>
      <span className="two-part-sub">{props.text.slice(i + 3)}</span>
    </>
  );
}

export function ProjectSelect({
  rows,
  picked,
  query,
  onQuery,
  onPick,
  conn,
  onCreateProject,
  onRenamed,
  onRemoved,
  onOpenRemoteHostSettings,
  hint,
  projRef,
  topPicks,
}: {
  rows: ProjectSelectRow[];
  picked: string;
  query: string;
  onQuery: (v: string) => void;
  onPick: (root: string) => void;
  /** 连接面(可选;缺席=降级无后缀无行菜单无创建入口,纯本地无感) */
  conn?: ProjectSelectConn;
  /** 底部入口回调(宿主开 ProjectCreateDialog;缺席=入口不渲染) */
  onCreateProject?: () => void;
  /** 行菜单改名落档成功回调(宿主重拉 /workspaces 清单;缺席=回源交 daemon 广播链) */
  onRenamed?: () => void;
  /** 行菜单删除/移除落档成功回调(2026-12-08 用户裁定「删除项目」;宿主重拉清单,缺席=回源
   *  交 daemon 广播链) */
  onRemoved?: () => void;
  /** 远程行菜单「远程主机配置」回调(2026-12-09 用户裁定「远程项目三个点下加远程主机配置,
   *  点击跳转设置页」):宿主组合 onClose+openSettingsPane('remote')(ui-util 事件,App 壳监听
   *  openSettingsPaneStable)。缺席=项不渲染(接缝缺席不渲染惯例,纯本地桩无感) */
  onOpenRemoteHostSettings?: () => void;
  hint: string;
  projRef: React.Ref<HTMLDivElement>;
  /** 顶部合成可选行（settings 作用域面,2026-12-16 用户裁定「复用工作区项目下拉」:全局/全部项目
   *  等非工作区行——图标+标签,filter 命中时显示,pick 回抛 id,picked 命中高亮;缺席不渲染） */
  topPicks?: Array<{ id: string; label: string; icon: LucideIcon }>;
}): JSX.Element {
  // eslint-disable-next-line no-console
  console.log('[dbg] PS rows:', rows.length, 'picked:', picked, 'topPicks:', (topPicks ?? []).length);
  const q = query.trim().toLowerCase();
  /** 行显示名单点(行渲染/筛选同源):委托公共单点(消费方选中条回显同源,别名回显一致) */
  const rowLabel = (r: ProjectSelectRow): string => projectRowLabel(r, t);
  const projRows =
    q === ''
      ? rows
      : rows.filter((r) => rowLabel(r).toLowerCase().includes(q) || (r.root ?? '').toLowerCase().includes(q));
  // eslint-disable-next-line no-console
  console.log('[dbg] PS q:', JSON.stringify(q), 'projRows:', projRows.length, 'labels:', JSON.stringify(projRows.map((r) => rowLabel(r))));
  /** 远程主机档案清单(挂载拉取;conn 缺 remoteHosts=不拉=后缀恒缺;失败静默=空档无 join 同降) */
  const [hosts, setHosts] = useState<RemoteHost[] | null>(null);
  useEffect(() => {
    if (typeof conn?.remoteHosts !== 'function') return;
    let alive = true;
    conn.remoteHosts().then(
      (list) => {
        if (alive) setHosts(list);
      },
      () => {
        if (alive) setHosts([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [conn]);
  /** 行尾设备名称单点(仅远程行消费;空=无后缀):row.hostName 优先 → 档案 name → host '@' 尾段
   *  (hostname)。2026-12-07 用户裁定「只包含设备名称,不包含用户名」——旧「主机名 · 用户」
   *  复合段退役;显示面紧跟项目名(样式 .proj-own) */
  const hostOwn = (r: ProjectSelectRow): string => {
    const host = (hosts ?? []).find((h) => h.id === r.hostId);
    const addr = host?.host ?? '';
    const hn = (r.hostName ?? '').trim() !== '' ? (r.hostName ?? '').trim() : (host?.name ?? '').trim();
    return hn !== '' ? hn : splitHostField(addr).hostname;
  };
  /** 行菜单「重命名」(SessionRowMenu;use-rename-workspace 单点弹窗) */
  const { beginRename, renameDialog } = useRenameWorkspace(conn, onRenamed);
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; slug: string; name: string } | null>(null);
  const canRename = conn?.renameWorkspace !== undefined;
  /** 删除项目弹窗态(2026-12-08 用户裁定④):refs=null=拉取中;会话/通道承载在场=删除钮不渲染 */
  const [deleteDlg, setDeleteDlg] = useState<{ slug: string; name: string; refs: { sessions: { count: number; items: Array<{ title: string; kind: string; parent: string; platform: string }> }; channels: Array<{ name: string; platform: string }> } | null; error: string } | null>(null);
  useEffect(() => {
    if (deleteDlg === null || deleteDlg.refs !== null || conn?.workspaceRefs === undefined) return;
    let alive = true;
    conn.workspaceRefs(deleteDlg.slug).then(
      (refs) => {
        if (alive) setDeleteDlg((v) => (v !== null && v.slug === deleteDlg.slug ? { ...v, refs } : v));
      },
      (e: unknown) => {
        if (alive) setDeleteDlg((v) => (v !== null && v.slug === deleteDlg.slug ? { ...v, refs: { sessions: { count: 0, items: [] }, channels: [] }, error: e instanceof Error ? e.message : String(e) } : v));
      },
    );
    return () => {
      alive = false;
    };
  }, [deleteDlg, conn]);
  return (
    <div className="proj-pop" role="menu" aria-label={t('Projects', '项目')} ref={projRef}>
      {/* 筛选行(2026-11-11 用户裁定:与分支弹层同款,仅筛不建);按项目名(含别名)/路径包含匹配 */}
      <div className="branch-pop-filter">
        <input
          autoFocus
          value={query}
          aria-label={t('Filter projects', '筛选项目')}
          placeholder={t('Filter projects…', '筛选项目…')}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter=唯一命中即选,多命中选首个,空列表不动作(现行语义逐字保留)
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const first = projRows[0];
            if (first !== undefined) onPick(first.root ?? '');
          }}
        />
      </div>
      {/* 工作区行滚动区(2026-11-21 用户裁定「最多显示四个,筛选/浏览固定」):仅此层纵向滚动。
          2026-12-08 用户裁定:默认工作区常驻第一(稳定排序,其余保持原序)+默认锚行补前置图标
          (Monitor,此电脑语义与选中条一致) */}
      <div className="proj-rows-scroll">
        {topPicks !== undefined &&
          topPicks
            .filter((tp) => q === '' || tp.label.toLowerCase().includes(q))
            .map((tp) => (
              <button
                key={tp.id}
                type="button"
                role="menuitem"
                className={`sx-menuitem${picked === tp.id ? ' active' : ''}`}
                onClick={() => onPick(tp.id)}
              >
                <tp.icon size={14} strokeWidth={1.75} aria-hidden="true" />
                {tp.label}
              </button>
            ))}
        {[...projRows]
          .sort((a, b) => Number(isDefaultName(pathBasename(b.root ?? b.slug))) - Number(isDefaultName(pathBasename(a.root ?? a.slug))))
          .map((r) => {
          const label = rowLabel(r);
          const isDefault = isDefaultName(pathBasename(r.root ?? r.slug));
          const remote = r.root !== undefined && isRemoteRoot(r.root); // 谓词判定(Task 14;禁手拼)
          const own = remote ? hostOwn(r) : '';
          return (
            // role=presentation:行包装 div(定位锚)不入 menu 子项语义(ARIA menu 子项须
            // menuitem 族——审查 M-2);⋯ 钮同取 menuitem+haspopup=级联子菜单正确形态
            <div className="proj-row-wrap" role="presentation" key={r.slug}>
              <button
                type="button"
                role="menuitem"
                className={`sx-menuitem${r.root === picked ? ' active' : ''}`}
                onClick={() => onPick(r.root ?? '')}
              >
                {/* 前缀图标分流(2026-12-08 用户裁定:默认锚=Monitor 此电脑语义,常驻第一;
                    远程 Cloud/本地 Folder)。14px(§13.1 icon-min 硬门) */}
                {remote ? (
                  <Cloud size={14} strokeWidth={1.75} aria-hidden="true" className="proj-remote" />
                ) : isDefault ? (
                  <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
                {label}
                {/* 后置所属(行改动点③):远程行设备名,弱化小字贴行右缘;aria-hidden=
                    补充视觉信息不入可及名(行名保持=项目名,读屏主语义不混入主机档案) */}
                {own !== '' && (
                  <span className="proj-own" aria-hidden="true" data-tip={t('Remote workspace', '远程工作区')}>
                    {own}
                  </span>
                )}
              </button>
              {/* 行 hover ⋯(行改动点④;CSS 显形同侧栏 ws-row-actions 惯例,focus-within 兜键盘):
                  默认锚行不出(非实体项目);conn 缺 renameWorkspace=不出(降级)。role=menuitem+
                  haspopup/expanded=menu 内级联子菜单项的 ARIA 正形(裸 role=button 打破 menu
                  父子——审查 M-2) */}
              {canRename && !isDefault && !isRemoteExpose() && (
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={rowMenu?.slug === r.slug}
                  className="sx-iconbtn proj-row-more"
                  aria-label={`${t('Project actions', '项目操作')} ${label}`}
                  data-tip={t('Project actions', '项目操作')}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const b = e.currentTarget.getBoundingClientRect();
                    setRowMenu((v) => (v?.slug === r.slug ? null : { x: Math.round(b.right), y: Math.round(b.bottom), slug: r.slug, name: label }));
                  }}
                >
                  <MoreHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {projRows.length === 0 && <div className="proj-empty">{t('No matching project', '无匹配项目')}</div>}
      {/* 底部入口(远程暴露面不出):onClick=onCreateProject——宿主开 ProjectCreateDialog;
          onCreateProject/conn 缺席=入口不渲染 */}
      {!isRemoteExpose() && conn !== undefined && onCreateProject !== undefined && (
        <button type="button" role="menuitem" className="sx-menuitem proj-browse" onClick={onCreateProject}>
          <FolderAddIcon size={14} /> {t('Add workspace project…', '添加工作区项目…')}
        </button>
      )}
      {hint !== '' && <div className="proj-hint">{hint}</div>}
      {/* 行菜单(SessionRowMenu 小菜单,portal 到 body fixed 定位随锚点;选择即回调+关) */}
      {rowMenu !== null && (
        <SessionRowMenu
          x={rowMenu.x}
          y={rowMenu.y}
          onClose={() => setRowMenu(null)}
          items={!isRemoteExpose() ? [
            {
              id: 'edit',
              label: t('Edit workspace project', '编辑工作区项目'),
              icon: <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />,
              onSelect: () => {
                // 编辑快照按 slug 回查全形行(设备/文件夹禁用展示的标签合成源)
                const row = rows.find((x) => x.slug === rowMenu.slug);
                if (row === undefined) return;
                beginRename(workspaceEditSnapshot(row));
              },
            },
            // 远程主机配置(2026-12-09 用户裁定「远程项目三个点下加远程主机配置,点击跳转设置页」):
            // 仅远程行+宿主回调在场(接缝缺席不渲染);跳转=ui-util 事件,App 壳 openSettingsPaneStable('remote')
            ...(onOpenRemoteHostSettings !== undefined && (() => {
              const mr = rows.find((x) => x.slug === rowMenu.slug);
              return mr !== undefined && mr.root !== undefined && isRemoteRoot(mr.root);
            })()
              ? [
                  {
                    id: 'remote-host',
                    label: t('Remote host settings', '远程主机配置'),
                    icon: <Cloud size={14} strokeWidth={1.75} aria-hidden="true" />,
                    onSelect: () => onOpenRemoteHostSettings(),
                  },
                ]
              : []),
            // 删除项目(2026-12-08 用户裁定「项目右侧三个点,删除图标+按钮,红色标识,点击弹窗
            // 确认,提示相关的 sunx 和通道名称,否则阻断」):conn 缺 refs/注销面=项不渲染(降级)
            ...(conn?.workspaceRefs !== undefined && conn?.deleteWorkspace !== undefined
              ? [
                  {
                    id: 'delete',
                    label: t('Delete workspace project', '删除工作区项目'),
                    icon: <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />,
                    danger: true,
                    onSelect: () => {
                      const row = rows.find((x) => x.slug === rowMenu.slug);
                      setDeleteDlg({ slug: rowMenu.slug, name: row !== undefined ? rowLabel(row) : rowMenu.slug, refs: null, error: '' });
                    },
                  },
                ]
              : []),
          ] : []}
        />
      )}
      {/* 删除项目弹窗(2026-12-08 用户裁定语义「项目删除=删除下拉选项;绑定的 [项目][通道]
          [SUNX] 是会话数据承载,需先删除承载或更换绑定(通道可更换)」):refs 拉取中→会话标题+
          通道名逐行展示(每行右侧复制钮);承载未清(会话>0 或通道引用)=只显「知道了」(②裁定
          禁用删除钮不渲染,避免三次确认观感);全清后确认→deleteWorkspace(注销注册)→onRemoved */}
      {deleteDlg !== null && (
        <ModalShell
          title={t('Delete workspace project', '删除工作区项目')}
          onClose={() => setDeleteDlg(null)}
          modifier="sx-turn-confirm"
          portal
          closeButton={false}
        >
          <div className="sx-turn-confirm-body">
            <p>{t(`Delete project "${deleteDlg.name}"?`, `删除项目「${deleteDlg.name}」?`)}</p>
            {deleteDlg.refs === null ? (
              <p className="sx-turn-confirm-note">{t('Checking references…', '正在检查引用…')}</p>
            ) : (
              <>
                {deleteDlg.refs.channels.length > 0 && (
                  <>
                    <p className="sx-turn-confirm-note" style={{ color: 'var(--err)' }}>
                      {t('Channels still bound to this project. Delete them or switch their workspace first:', '以下通道仍绑定该项目,请先删除通道或在设置中更换其工作区绑定:')}
                    </p>
                    <ul className="sx-turn-confirm-files">
                      {deleteDlg.refs.channels.map((c) => (
                        <li key={c.name}>
                          <span>{c.name}</span>
                          <span className="sx-turn-confirm-tag">{c.platform}</span>
                          <CardCopy text={c.name} label={t('Copy channel name', '复制通道名')} />
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {deleteDlg.refs.sessions.count > 0 ? (
                  <>
                    <p className="sx-turn-confirm-note" style={{ color: deleteDlg.refs.channels.length > 0 ? undefined : 'var(--err)' }}>
                      {t(`This project still has ${deleteDlg.refs.sessions.count} sessions. Delete them in the sidebar first:`, `该项目仍有 ${deleteDlg.refs.sessions.count} 个会话,请先在侧栏项目组中删除这些会话:`)}
                    </p>
                    <ul className="sx-turn-confirm-files">
                      {deleteDlg.refs.sessions.items.map((s, i) => {
                        // 副标题后缀(2026-12-08 用户裁定「不是单纯类别名,是对应的项目名称/sunx
                        // 群聊名称/通道名称,前置对应图标区分」):承载图标+承载实名随行
                        const ParentIcon = s.kind === 'sunx' ? SunxIcon : s.kind === 'channel' && s.platform !== '' ? platformMeta(s.platform).Icon : Folder;
                        return (
                        <li key={i}>
                          <span>
                            {s.title}
                            <span className="sx-turn-confirm-tag" style={{ marginLeft: 8, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <ParentIcon size={14} strokeWidth={1.75} aria-hidden="true" />
                              {s.parent}
                            </span>
                          </span>
                          <CardCopy text={s.title} label={t('Copy session title', '复制会话标题')} />
                        </li>
                        );
                      })}
                    </ul>
                  </>
                ) : (
                  <p className="sx-turn-confirm-note">{t('No sessions in this project.', '该项目暂无会话。')}</p>
                )}
                {deleteDlg.refs.sessions.count === 0 && deleteDlg.refs.channels.length === 0 && (
                  <p className="sx-turn-confirm-note">
                    {t('Deleting removes the project from the picker. Your project files are not touched.', '删除只移除下拉选项,项目文件不受影响。')}
                  </p>
                )}
              </>
            )}
            {deleteDlg.error !== '' && <p className="sx-turn-confirm-note" style={{ color: 'var(--err)' }}>{deleteDlg.error}</p>}
          </div>
          <div className="sx-turn-confirm-actions">
            {(() => {
              const blocked = deleteDlg.refs !== null && (deleteDlg.refs.channels.length > 0 || deleteDlg.refs.sessions.count > 0);
              if (blocked) {
                return (
                  <button type="button" onClick={() => setDeleteDlg(null)}>
                    {t('Got it', '知道了')}
                  </button>
                );
              }
              return (
                <>
                  <button type="button" onClick={() => setDeleteDlg(null)}>
                    {t('Cancel', '取消')}
                  </button>
                  <button
                    type="button"
                    className="sx-danger-solid"
                    disabled={deleteDlg.refs === null}
                    onClick={() => {
                      conn?.deleteWorkspace?.(deleteDlg.slug).then(
                        () => {
                          setDeleteDlg(null);
                          onRemoved?.();
                        },
                        (e: unknown) => setDeleteDlg({ ...deleteDlg, error: e instanceof Error ? e.message : String(e) }),
                      );
                    }}
                  >
                    {t('Delete workspace project', '删除工作区项目')}
                  </button>
                </>
              );
            })()}
          </div>
        </ModalShell>
      )}
      {/* 重命名弹窗(use-rename-workspace 单点;conn 缺写面=恒 null) */}
      {renameDialog}
    </div>
  );
}
