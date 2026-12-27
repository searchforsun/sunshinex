import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Cloud, FileText, FolderPlus, MessagesSquare, Monitor, SquarePen } from 'lucide-react';
import { SunxMark } from '../sunx-icon';
import type { DirPickerResp, SunxTemplateEntry } from '../connection';
import type { SunxGroupRow } from '../connection-types';
import { msg } from '../i18n';
import { BusyContent } from '../components/busy';
import { ExpandableTextarea } from '../components/expandable-textarea';
import { DEFAULT_GROUP_ID } from '../group-contract';
import { isRemoteRoot } from '../root-scheme';
import { errText, isDefaultWorkspacePath, openSettingsPane, pathBasename } from '../ui-util';
import { ProjectSelect, pillDeviceLabel, projectRowLabel, TwoPartLabel } from '../project-picker/ProjectSelect';
import { ProjectCreateDialog } from '../project-picker/ProjectCreateDialog';
import { NewGroupDialog } from './NewGroupDialog';
import { useWelcomeWorkspaces } from './use-welcome-workspaces';
import { usePopOutsideClose } from '../use-pop-outside-close';
import { swrGet, swrSet } from '../swr-cache';
import { openCreateInChat } from '../settings/create-in-chat-bus';

/**
 * 「新建 Sunx」弹窗——创建/编辑双模式(sunx P1 Task 6; 「编辑 Sunx 复用创建
 * 弹窗,禁用工作区」+「编辑 Sunx 支持修改名称和品性」)。
 *
 * 创建模式(缺省):三元组表单——姓名(必填)/工作目录(欢迎页 useWelcomeWorkspaces 下拉,创建定死;
 * 底部入口=ProjectCreateDialog 组件一,公共项目组件 C2)/品性(留空=仅总章程)。提交 conn.newSession(target, undefined, undefined, undefined,
 * { kind:'sunx', name, charter? }) → 成功走既有 openSession 链路并关弹窗。
 *
 * 编辑模式(edit prop 在场):姓名可改(meta.title 显示链+rename 尾追同步行进链——模型下一轮即知
 * 新名)/工作目录禁用显示(创建定死不可改,域绑定语义)/品性可改(GET /session/:id/charter 预填 →
 * editCharter 全文替换+尾追替代行)。提交=两端点按变更分派,全 settlement 后 onClose。
 *
 * 关闭三径:ESC/点外(遮罩)/取消钮;提交中 busy 锁禁重复提交且三关闭路径拒关(创建=「发出即必建」
 * 不可取消;编辑=保存在途不可取消)。全局 portal 到 body(WelcomeIsoDialog 同款)。
 *
 * 默认品性写入(创建模式, 「模板独立下拉撤除——就一条模板不必要单独下拉框」):
 * 品性字段头「写入默认品性」钮(GET /settings/sunx-templates 惰拉),点击回填生效清单首个未遮蔽
 * 模板章程全文(回填只是播种——改后以改后为准;只写品性不动姓名);清单空/惰拉失败=钮隐藏。
 * 模板维护位置:<root>/.sunshinex/sunx/<id>/sunx.md(项目)遮蔽 ~/.sunshinex/sunx/<id>/sunx.md
 * (全局),再垫底程序内置(catalog/sunx BUILTIN_SUNX_TEMPLATES)。
 */

/** 连接面(收窄子集,Connection/ProjectMenuConn 均满足) */
export interface NewSunxConn {
  dirpicker(path?: string): Promise<DirPickerResp>;
  /** 行形=WorkspaceRow 结构子集+别名/远程归属透传(ProjectSelect 行面;可选字段兼容旧测试桩) */
  workspaces(): Promise<Array<{ slug: string; root?: string; sessionCount: number; name?: string; kind?: 'local' | 'remote'; hostId?: string; hostName?: string }>>;
  /** 建项目(ProjectCreateDialog 消费):本地={path} 注册既有目录(幂等,同 root 直返 ok)/
   *  远程={remote:{hostId,path}}(T7 形态;注册面不收 name——别名经 renameWorkspace 补链) */
  createWorkspace(body: { path?: string; remote?: { hostId: string; path: string } }): Promise<{ ok: true; root: string; slug: string }>;
  /** 工作区显示名别名(公共项目组件 C2:ProjectSelect 行菜单「重命名」/创建弹窗补链;可选——
   *  旧测试桩缺名=行菜单降级,App 实传整只 Connection 运行时满足) */
  renameWorkspace?(slug: string, name: string): Promise<{ ok: true }>;
  /** 远程主机清单/目录浏览/SSH 表单写面(ProjectCreateDialog 设备下拉+源文件夹远程臂;可选声明
   *  同 renameWorkspace 先例:旧测试桩缺名=设备下拉坍缩为仅此电脑) */
  remoteHosts?(): Promise<import('../connection-types').RemoteHost[]>;
  remoteDirpicker?(host: string, path?: string): Promise<DirPickerResp>;
  remoteHostCreate?(input: import('../connection-types').RemoteHostInput): Promise<{ ok: true; host: import('../connection-types').RemoteHost }>;
  remoteHostTest?(id: string): Promise<{ ok: true; state: 'ready' }>;
  /** 工作区在他面创建落库时广播(旧桩/降级面缺名即不订阅) */
  onConfigChanged?(cb: (info: { resource: string; scope?: string; root?: string | null }) => void): () => void;
  /** 第 5 参 opts(Task 4):kind/name/charter 透传——缺席字段省发,body 与旧形态逐字节相同 */
  newSession(root: string, mode?: 'acceptEdits' | 'full-access', worktree?: boolean, branch?: string, opts?: { kind?: 'sunx'; name?: string; charter?: string; groupId?: string }): Promise<{ sessionId: string }>;
  /** 群列表（群组规格）：创建/编辑弹窗群字段；缺名=旧 daemon，降级默认群 */
  sunxGroups?(): Promise<SunxGroupRow[]>;
  /** 行内新建群组（下拉底部入口） */
  createSunxGroup?(name: string): Promise<{ ok: true; group: { id: string; name: string } }>;
  /** 编辑模式换群 */
  setSessionGroup?(id: string, groupId: string): Promise<{ ok: true; groupId: string }>;
  /** GET /settings/sunx-templates(sunx P2 Task 6,模板挑选数据源):打开/切换工作目录时惰拉,失败静默 */
  sunxTemplates(root?: string): Promise<{ entries: SunxTemplateEntry[]; warnings: string[] }>;
  /** GET /session/:id/charter(编辑模式品性预填) */
  sessionCharter(id: string): Promise<{ text: string | null; charterRev: number }>;
  /** POST /session/:id/charter {text}:全文替换,成功回新 rev */
  editCharter(id: string, text: string): Promise<{ ok: true; charterRev: number }>;
  /** POST /session/:id/rename {title}:显示名+sunx 尾追同步行(daemon 侧) */
  renameSession(id: string, title: string): Promise<{ ok: true; title: string }>;
}


interface NewSunxDialogProps {
  /** 受控开合:母体持态(false=零渲染) */
  readonly open: boolean;
  readonly onClose: () => void;
  readonly conn: NewSunxConn;
  /** 创建模式:成功后打开新会话(既有 openSession 链路);编辑模式不消费 */
  readonly onOpenSession?: (sessionId: string, root: string) => void;
  /** 编辑模式(「编辑 Sunx 复用创建弹窗,禁用工作区,支持改名+品性」):
   *  sessionId 寻址;name=当前显示名(预填);root=工作目录(禁用显示,创建定死不可改——域绑定语义);
   *  提交走 rename+editCharter 双端点 */
  readonly edit?: { sessionId: string; name: string; root?: string; groupId?: string };
  /** 创建模式缺省工作目录锚(当前默认工作区 root;宿主 defaultWorkspaceAnchor 单点供值) */
  readonly defaultRoot?: string;
  /** 创建模式缺省群（群行 + 进入时=该群；缺省=默认群） */
  readonly defaultGroupId?: string;
  /** 编辑模式成功回显(换挂 ChatTopbar):改名落盘后宿主乐观上屏+侧栏联动
   *  (adoptTitle 通道——弹窗自管 renameSession,通道不重发,防双尾追同步行) */
  readonly onEdited?: (name: string) => void;
  /** 「在会话中创建」入口(可选):传入即渲染按钮,点击先关弹窗再上抛(宿主接 bus 目标) */
  readonly onCreateInChat?: () => void;
}

export function NewSunxDialog(props: NewSunxDialogProps): JSX.Element | null {
  const { open, onClose, conn, onOpenSession, onCreateInChat } = props;
  const edit = props.edit;
  const isEdit = edit !== undefined;
  const [name, setName] = useState('');
  const [charter, setCharter] = useState('');
  /** 工作目录选择面(创建模式):欢迎页同款下拉;编辑模式同字段禁用显示(只示出生根,不可改)。
   *  「创建项目」弹窗开合:底部入口开 ProjectCreateDialog(公共项目组件) */
  const [browse, setBrowse] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** 模板清单(创建模式):空数组=无模板态(写入钮隐藏);首帧吃 SWR 缓存,重开不回退空清单闪钮 */
  const [templates, setTemplates] = useState<SunxTemplateEntry[]>(() => swrGet<SunxTemplateEntry[]>(conn, 'sunxDialog:templates') ?? []);
  /** 群组字段（群组规格 §6.3）：groups=清单；groupId=选中；pop=下拉；query=筛选；
   *  新建群组改为项目选择弹层同款的「新建群组…」行 → NewGroupDialog（样式重做）
   *  首帧优先吃左栏群清单缓存,避免打开瞬间把 groupId 原串当群名闪现 */
  const cachedGroups = swrGet<SunxGroupRow[]>(conn, 'sunxDialog:groups') ?? swrGet<SunxGroupRow[]>(conn, 'menu:sunxGroups');
  const [groups, setGroups] = useState<SunxGroupRow[]>(() => cachedGroups ?? []);
  const [groupsLoaded, setGroupsLoaded] = useState(cachedGroups !== undefined);
  const [groupId, setGroupId] = useState('');
  const [groupPop, setGroupPop] = useState(false);
  const [groupQuery, setGroupQuery] = useState('');
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  /** 编辑模式品性预填(GET /session/:id/charter;失败=加载失败态,保存禁用+错误行可见——
   *  技术债补审 I2:原失败静默置 loaded=true,用户保存吃裸 400 无前置提示) */
  const [charterLoaded, setCharterLoaded] = useState(false);
  const [charterError, setCharterError] = useState(false);
  /** 编辑模式品性回源基线(GET 应答原文;提交时与现文比较——未变不重发) */
  const [fetchedCharter, setFetchedCharter] = useState<string | null>(null);
  /** 工作目录(欢迎页 hook 单点复用):picked=选中根(空串=未锚,回源后落默认锚);
   *  projOpen=下拉弹层(ProjectSelect);hint=弹层提示行 */
  const [picked, setPicked] = useState('');
  const [projOpen, setProjOpen] = useState(false);
  const [projQuery, setProjQuery] = useState('');
  const [hint, setHint] = useState('');
  const projRef = useRef<HTMLDivElement>(null);

  const { rows, refreshRows, adoptWorkspace } = useWelcomeWorkspaces(conn, undefined, undefined, {
    setPicked,
    setProjOpen,
    setHint,
  });

  /** open 翻真即重置表单(创建:草稿不残留;编辑:名=当前显示名,品性异步预填) */
  useEffect(() => {
    if (!open) return;
    setName(isEdit ? (edit?.name ?? '') : '');
    setCharter('');
    setBrowse(false);
    setBusy(false);
    setError('');
    setProjOpen(false);
    setHint('');
    setCreateOpen(false);
    setCharterError(false);
    setGroupId(isEdit ? (edit?.groupId ?? '') : (props.defaultGroupId ?? DEFAULT_GROUP_ID));
    setGroupPop(false);
    setGroupQuery('');
    setGroupDialogOpen(false);
  }, [open]);

  /** 群列表惰拉（创建/编辑群字段）：失败=默认群兜底，不阻塞提交 */
  useEffect(() => {
    if (!open) return;
    if (conn.sunxGroups === undefined) {
      setGroupsLoaded(true);
      return;
    }
    let alive = true;
    conn.sunxGroups().then(
      (g) => {
        if (!alive) return;
        setGroups(g);
        setGroupsLoaded(true);
        swrSet(conn, 'sunxDialog:groups', g);
        setGroupId((prev) => prev !== '' ? prev : (g.find((x) => x.isDefault === true)?.id ?? g[0]?.id ?? DEFAULT_GROUP_ID));
      },
      () => {
        if (!alive) return;
        setGroupsLoaded(true);
        setGroupId((prev) => (prev !== '' ? prev : DEFAULT_GROUP_ID));
      },
    );
    return () => { alive = false; };
  }, [conn, open]);

  /** 编辑模式品性预填(GET /session/:id/charter;失败=charterError 可见态) */
  useEffect(() => {
    if (!open || !isEdit || edit === undefined) return;
    let alive = true;
    conn
      .sessionCharter(edit.sessionId)
      .then((r) => {
        if (!alive) return;
        setCharter(r.text ?? '');
        setFetchedCharter(r.text ?? '');
        setCharterLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setCharter('');
        setFetchedCharter('');
        setCharterLoaded(true);
        setCharterError(true); // 预填失败:禁保存+错误行(替代静默放行吃裸 400)
      });
    return () => {
      alive = false;
    };
  }, [open]);

  /** 模板清单惰拉(创建模式):弹窗打开取一次,root=当前 picked;失败静默(清单保持当前态)。
   *  不回退空数组——picked 从空锚回源到默认工作区会触发二次取数,清空会闪隐「写入默认品性」钮 */
  useEffect(() => {
    if (!open || isEdit) return;
    let alive = true;
    conn
      .sunxTemplates(picked.trim() === '' ? undefined : picked)
      .then((r) => {
        if (!alive) return;
        setTemplates(r.entries);
        swrSet(conn, 'sunxDialog:templates', r.entries);
      })
      .catch(() => undefined); // 失败静默:清单保持当前态
    return () => {
      alive = false;
    };
  }, [open, conn, picked]);

  /** 关闭三径之一:ESC。busy(提交在途)拒关;浏览面先回表单(创建模式),表单面才整弹窗关 */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      if (busy) return;
      if (browse) {
        setBrowse(false);
        return;
      }
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, browse, busy, onClose]);

  /** 下拉弹层点外收(弹层面+.sx-sunx-ws-bar 锚外 mousedown;面板选择器并 .sx-session-row-pop——
   *  行菜单在座点选不收,并 .sx-editor-modal-backdrop——「重命名」弹窗(ModalShell portal)在座
   *  弹窗内 mousedown 不收本弹层,否则首点输入框/保存即连带卸载弹窗改名静默丢(review Critical-1) */
  usePopOutsideClose(projOpen, '.proj-pop, .sx-session-row-pop, .sx-editor-modal-backdrop', '.sx-sunx-ws-bar', () => setProjOpen(false));
  usePopOutsideClose(groupPop, '.proj-pop', '.sx-sunx-ws-bar', () => setGroupPop(false));

  if (!open) return null;

  /** 提交根(创建=picked 锚定;编辑不消费) */
  const target = picked.trim() === '' ? 'default' : picked.trim();
  const isDefaultPicked = isDefaultWorkspacePath(target); // 2026-12-18 单点收敛(路径串场景)
  /** 远程锚面(Task 14):picked 为 ssh:// 形态时选择条换云图标——确认链零改口
      (newSession(root) URI 原样透传,daemon 侧已支持) */
  const targetRemote = isRemoteRoot(target);
  /** 选中条统一样式(「图标(电脑或云) 全局统一;默认锚不带设备段」+同日
   *  「全局 · 分隔改一主一副:项目主信息+设备定位信息」):主段=项目名(别名回显),副段=设备,
   *  TwoPartLabel 拆段显形 */
  const wsLabel = isDefaultPicked
    ? msg('common.field.defaultWorkspace')
    : `${projectRowLabel({ root: target, name: (rows.find((r) => r.root === target) as { name?: string } | undefined)?.name, isDefault: (rows.find((r) => r.root === target) as { isDefault?: boolean } | undefined)?.isDefault })} · ${pillDeviceLabel(target, rows.find((r) => r.root === target) as { hostName?: string } | undefined)}`; // 别名回显(回显同显工作区项目别名)
  /** 编辑模式工作目录显示(禁用态):会话出生根 项目名(basename) · 设备段;缺省/默认锚同款「默认工作区」 */
  const editRootLabel = (() => {
    const r = edit?.root ?? '';
    if (r.trim() === '') return msg('common.field.defaultWorkspace');
    const nm = pathBasename(r);
    if (isDefaultWorkspacePath(r)) return msg('common.field.defaultWorkspace');
    return `${nm} · ${pillDeviceLabel(r, rows.find((x) => x.root === r) as { hostName?: string } | undefined)}`;
  })();
  /** 姓名必填(trim 后非空)+ busy 锁(提交中禁重复提交) */
  const canSubmit = name.trim() !== '' && !busy && (isEdit ? charterLoaded && !charterError : groupId !== '');

  /** 创建提交 */
  const submitCreate = (): void => {
    if (!canSubmit || onOpenSession === undefined) return;
    setBusy(true);
    setError('');
    // charter 空白不落键(留空=仅总章程);非空原样透传(用户自撰物料逐字进冻结层,连接层同纪律)
    const text = charter;
    conn
      .newSession(target, undefined, undefined, undefined, {
        kind: 'sunx',
        name: name.trim(),
        ...(text.trim() !== '' ? { charter: text } : {}),
        ...(groupId !== '' && groupId !== DEFAULT_GROUP_ID ? { groupId } : {}),
      })
      .then(
        ({ sessionId }) => {
          setBusy(false);
          window.dispatchEvent(new CustomEvent('sunx-groups-changed'));
          onOpenSession(sessionId, target); // 既有 openSession 链路(宿主装配)
          onClose();
        },
        (err: unknown) => {
          setBusy(false);
          // 工作目录被删(「选择后创建时文件夹不存在,提示文件夹不存在」):
          // daemon 报 root does not exist:<path> → 友好化(目录可能已被移动或删除)
          const detail = errText(err);
          setError(/root does not exist/i.test(detail)
            ? msg('welcome.error.dirMissing')
            : detail);
        },
      );
  };

  /** 编辑提交(双端点按变更分派):名称=renameSession(meta.title 显示链+daemon 尾追同步行——模型
   *  下一轮即知新名;名未变不发,防同名双尾追行);品性=editCharter(全文替换+尾追替代行;文未变不
   *  重发)。全 settlement 后 onEdited 回显+关弹窗 */
  const submitEdit = (): void => {
    if (!canSubmit || edit === undefined) return;
    setBusy(true);
    setError('');
    const nextName = name.trim();
    const jobs: Array<Promise<unknown>> = [];
    if (nextName !== edit.name) jobs.push(conn.renameSession(edit.sessionId, nextName));
    if (charter !== (fetchedCharter ?? '')) jobs.push(conn.editCharter(edit.sessionId, charter));
    if (edit.groupId !== undefined && groupId !== '' && groupId !== edit.groupId && conn.setSessionGroup !== undefined) {
      jobs.push(conn.setSessionGroup(edit.sessionId, groupId));
    }
    Promise.all(jobs).then(
      () => {
        setBusy(false);
        props.onEdited?.(nextName);
        onClose();
      },
      (err: unknown) => {
        setBusy(false);
        setError(errText(err));
      },
    );
  };

  /** 群字段展示/筛选/行内创建（群组规格 §6.3） */
  const selectedGroup = groups.find((g) => g.id === groupId);
  const groupLabel = selectedGroup?.name
    ?? (groupId === DEFAULT_GROUP_ID
      ? msg('schedule.field.defaultGroup')
      : groupsLoaded
        ? groupId
        : msg('common.status.loading'));
  const filteredGroups = groups.filter((g) => g.name.toLowerCase().includes(groupQuery.trim().toLowerCase()));

  const submit = isEdit ? submitEdit : submitCreate;

  return createPortal(
    // 点外不关（「编辑性弹窗不点空白关闭」——误触空白不丢已填表单;关闭走
    // ×/取消/Esc）
    <div className="modal-overlay">
      <div className="modal-body sx-sunx-dialog" role="dialog" aria-label={isEdit ? msg('welcome.newSunx.title.edit') : msg('welcome.newSunx.title.new')}>
        <header className="dirpicker-head">
          {/* 弹窗头名片标(「Sunx 图标是产品名片,欢迎页要加上」):与标题同簇,
              24px 小号;编辑模式同标(同一实例身份) */}
          <SunxMark size={24} strokeWidth={3.2} className="sx-sunx-dialog-mark" />
          <span>{isEdit ? msg('welcome.newSunx.title.edit') : msg('welcome.newSunx.title.new')}</span>
          {/* ✕ 同取消钮 disabled={busy}——第三关闭路径 busy 拒关(fix round 1) */}
          <button type="button" aria-label="close sunx dialog" disabled={busy} onClick={onClose}>
            ✕
          </button>
        </header>
        <label className="sx-sunx-field">
          <span>{msg('welcome.newSunx.field.name')}</span>
          <input
            aria-label={msg('welcome.newSunx.field.name')}
            value={name}
            maxLength={80} // daemon name trim 帽 80 同口径(Task 4)
            autoFocus
            placeholder={msg('welcome.newSunx.placeholder.name')}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
          />
        </label>
        {(!isEdit || edit?.groupId !== undefined) && (
          <div className="sx-sunx-field">
            <span>{msg('common.field.group')}</span>
            {isEdit ? (
              /* 编辑模式=固定群组（四轮裁定「编辑 Sunx 怎么没有固定的群组」）：
                 禁用态展示所属群名（与工作目录禁用行同款,域归属语义不可在此改） */
              <div className="sx-sunx-ws-anchor">
                <button type="button" className="choose-project-bar sx-sunx-ws-bar" aria-label={msg('common.field.group')} disabled>
                  <MessagesSquare size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span className="wc-pill-label">{groupLabel}</span>
                </button>
              </div>
            ) : (
            <div className="sx-sunx-ws-anchor">
              <button
                type="button"
                className="choose-project-bar sx-sunx-ws-bar"
                aria-label={msg('welcome.newSunx.action.chooseGroup')}
                onClick={() => { setGroupQuery(''); setProjOpen(false); setGroupPop((v) => !v); }}
              >
                <MessagesSquare size={14} strokeWidth={1.75} aria-hidden="true" />
                <span className="wc-pill-label">{groupLabel}</span>
              </button>
              {groupPop && (
                <div className="proj-pop" role="menu" aria-label={msg('welcome.newSunx.action.chooseGroup')}>
                  {/* 与项目选择弹层同构（样式重做）：筛选行/行滚动区/底部新建入口 */}
                  <div className="branch-pop-filter">
                    <input
                      autoFocus
                      value={groupQuery}
                      aria-label={msg('welcome.newSunx.filter.groups')}
                      placeholder={msg('welcome.newSunx.placeholder.filterGroups')}
                      onChange={(e) => setGroupQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter') return;
                        e.preventDefault();
                        const first = filteredGroups[0];
                        if (first !== undefined) { setGroupId(first.id); setGroupPop(false); }
                      }}
                    />
                  </div>
                  <div className="proj-rows-scroll">
                    {filteredGroups.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        role="menuitem"
                        className={`sx-menuitem${g.id === groupId ? ' active' : ''}`}
                        onClick={() => { setGroupId(g.id); setGroupPop(false); }}
                      >
                        <MessagesSquare size={14} strokeWidth={1.75} aria-hidden="true" />
                        {g.name}
                      </button>
                    ))}
                  </div>
                  {filteredGroups.length === 0 && <div className="proj-empty">{msg('welcome.newSunx.empty.groups')}</div>}
                  {conn.createSunxGroup !== undefined && (
                    <button
                      type="button"
                      role="menuitem"
                      className="sx-menuitem proj-browse"
                      onClick={() => { setGroupPop(false); setGroupDialogOpen(true); }}
                    >
                      <FolderPlus size={14} strokeWidth={1.75} aria-hidden="true" /> {msg('welcome.newSunx.action.newGroup')}
                    </button>
                  )}
                </div>
              )}
            </div>
            )}
          </div>
        )}
        {/* 工作区项目(反馈「不支持手写,参考欢迎页」; 术语裁定
            「入口处是工作区项目」——字段名从「工作目录」改挂公共组件名):choose-project-bar 同款
            选择条+ProjectSelect 弹层(公共项目组件 C2:筛选/别名/远程后置所属/行菜单重命名/默认
            工作区锚),底部入口=ProjectCreateDialog(组件一,登记走创建链)。anchor 相对容器使弹层
            向下展开(dialog 内无 welcome-dock 锚)。编辑模式=禁用显示(「复用
            创建的弹窗,禁用工作区就可以」——创建定死不可改,域绑定语义;只示出生根,无下拉无浏览) */}
        <div className="sx-sunx-field">
          <span>{msg('channel.field.workspaceProject')}</span>
          {isEdit ? (
            <div className="sx-sunx-ws-anchor">
              <button type="button" className="choose-project-bar sx-sunx-ws-bar" aria-label={msg('channel.field.workspaceProject')} disabled>
                {isRemoteRoot(edit?.root ?? '') ? <Cloud size={14} strokeWidth={1.75} aria-hidden="true" /> : <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />}
                <span className="wc-pill-label"><TwoPartLabel text={editRootLabel} /></span>
              </button>
            </div>
          ) : (
          <div className="sx-sunx-ws-anchor">
            <button
              type="button"
              className="choose-project-bar sx-sunx-ws-bar"
              aria-label={msg('welcome.action.chooseWorkspaceProject')}
              onClick={() => {
                setProjQuery('');
                setGroupPop(false);
                setProjOpen((v) => !v);
              }}
            >
              {targetRemote ? <Cloud size={14} strokeWidth={1.75} aria-hidden="true" /> : <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />}
              <span className="wc-pill-label"><TwoPartLabel text={wsLabel} /></span>
            </button>
            {projOpen && (
              <ProjectSelect
                rows={rows}
                picked={picked}
                query={projQuery}
                onQuery={setProjQuery}
                onPick={(r) => {
                  setPicked(r);
                  setProjOpen(false);
                }}
                conn={conn}
                onCreateProject={() => setCreateOpen(true)}
                onRenamed={refreshRows}
                onRemoved={refreshRows}
                onOpenRemoteHostSettings={() => {
                  onClose(); // 跳转设置页先收本弹窗(设置是页级面,被弹窗盖住即不可见)
                  openSettingsPane('remote');
                }}
                hint={hint}
                projRef={projRef}
              />
            )}
            {/* 创建项目弹窗(组件一):成功 onConfirm(root) 回抛=收编选中+清单静默回源(同欢迎页口径) */}
            {createOpen && (
              <ProjectCreateDialog
                conn={conn}
                onConfirm={(root) => {
                  setCreateOpen(false);
                  adoptWorkspace(root);
                  refreshRows();
                }}
                onCancel={() => setCreateOpen(false)}
                onCreateInChat={() => {
                  setCreateOpen(false);
                  onClose();
                  openCreateInChat('project');
                }}
              />
            )}
          </div>
          )}
        </div>
        <div className="sx-sunx-field">
          <div className="sx-sunx-field-head">
            <span>{msg('welcome.newSunx.field.charter')}</span>
            {/* 写入默认品性(模块头注):回填生效清单首个未遮蔽模板章程全文
                (只写品性不动姓名;回填可改);无模板数据=不渲染(不阻塞手填) */}
            {!isEdit && templates.length > 0 && (
              <button
                type="button"
                className="sx-add-button sx-create-in-chat"
                onClick={() => {
                  const tpl = templates.find((x) => !x.shadowed);
                  if (tpl !== undefined) setCharter(tpl.charter);
                }}
              >
                <FileText size={14} strokeWidth={1.75} aria-hidden="true" />
                {msg('channel.action.insertCharter')}
              </button>
            )}
          </div>
          <ExpandableTextarea
            ariaLabel={msg('welcome.newSunx.field.charter')}
            modalTitle={msg('welcome.newSunx.field.charter')}
            rows={6}
            value={charter}
            disabled={charterError}
            placeholder={msg('welcome.newSunx.placeholder.charter')}
            onChange={setCharter}
          />
        </div>
        {charterError && (
          <p className="dirpicker-error" role="alert">
            {msg('welcome.newSunx.error.charterLoad')}
          </p>
        )}
        {error !== '' && (
          <p className="dirpicker-error" role="alert">
            {error}
          </p>
        )}
        <footer className="dirpicker-foot">
          {onCreateInChat !== undefined && (
            <button
              type="button"
              className="sx-add-button sx-create-in-chat"
              aria-label={msg('common.action.createInChat')}
              disabled={busy}
              onClick={() => {
                onClose();
                onCreateInChat();
              }}
            >
              <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
              {msg('common.action.createInChat')}
            </button>
          )}
          <button type="button" disabled={busy} onClick={onClose}>
            {msg('common.action.cancel')}
          </button>
          <button type="button" className="primary" disabled={!canSubmit} aria-busy={busy} onClick={submit}>
            <BusyContent busy={busy}>
              {busy
                ? isEdit
                  ? msg('common.status.saving')
                  : msg('common.status.creating')
                : isEdit
                  ? msg('common.action.save')
                  : msg('common.action.create')}
            </BusyContent>
          </button>
        </footer>
        {groupDialogOpen && (
          <NewGroupDialog
            open
            conn={conn}
            onClose={() => setGroupDialogOpen(false)}
            onCreateInChat={() => {
              setGroupDialogOpen(false);
              onClose();
              openCreateInChat('sunx-group');
            }}
            onCreated={(g) => {
              setGroupDialogOpen(false);
              setGroups((prev) => [...prev.filter((x) => x.id !== g.id), { id: g.id, name: g.name }]);
              setGroupId(g.id);
              window.dispatchEvent(new CustomEvent('sunx-groups-changed'));
            }}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}
