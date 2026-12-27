import { useEffect, useState } from 'react';
import { ChevronDown, Cloud, FolderOpen, FolderPlus, Monitor, MoreHorizontal, SquarePen } from 'lucide-react';
import type { DirPickerResp, RemoteHost, RemoteHostInput } from '../connection';
import { msg } from '../i18n';
import { errText, pathBasename } from '../ui-util';
import { ModalField, ModalShell } from '../components/modal-shell';
import { BusyContent } from '../components/busy';
import { NAME_MAX } from './use-rename-workspace';
import { RemoteHostForm } from '../components/remote-host-form';
import { DirBrowsePanel } from './DirBrowsePanel';
import { usePopOutsideClose } from '../use-pop-outside-close';
import { RemoteStatusBadge } from '../components/project-row-ui';
import { openCreateInChat } from '../settings/create-in-chat-bus';

/**
 * 创建项目弹窗（公共项目组件·组件一,Task B1）——「添加工作区」公共入口:
 * ModalShell 三段表单（项目名称 / 设备 / 源文件夹）+ footer（取消 / 创建项目）。视觉遵循仓库
 * 既有设计语言:ModalShell（settings/components 单点壳）+ ModalField/sx-setting-input 设置
 * 表单控件 + sx-sunx-ws-anchor/proj-pop 弹层形态（NewSunxDialog 工作目录下拉同构）+ dirpicker
 * 类族浏览区 + lucide 14px 图标硬门;产品示意图仅取功能与信息结构。
 *
 * 三段契约（用户已定案,spec 公共项目组件 B1）:
 * - 项目名称:可空;缺省=取目录 basename（选中文件夹回填,用户手改后以手改为准——nameDirty 单向闩）;
 *   上限 60 **UTF-16 码元**（native maxLength 计数与后端 name.length 对齐,勿用「码点」量纲）。
 * - 设备:popover 下拉——「此电脑」/ 各 enabled 远程主机行（name 主行·`host:port` 副行·
 *   状态标,DirPicker 源行同语言;行区 proj-rows-scroll 138px=4 行内滚,入口行固定区外,
 *   「参考项目选择」）/「＋ 添加远程设备…」→ 既有「添加远程主机」ModalShell
 *   （RemoteHostForm,portal,T12 同款）→ 成功关 SSH 弹窗+清单回源+**设备下拉自动选中新设备**
 *   （创建完自动返回语义）。弹层不体裁剪:.sx-pcd-body overflow visible,
 *   proj-pop 逸出覆盖 footer（z30 静态 footer 之上,同日用户裁定「下拉框在最上层」）。
 * - 源文件夹:大按钮区（图标+「选择文件夹」,min-height 与选中态同高——弹窗高度不随选中变化）;
 *   选中后回填路径行（「更换」无省略号,重选定位到当前目录）。三臂:
 *   ①本机+桌面壳（window.sunshinex.pickFolder 在,env-global.d.ts 桥）→ 系统资源管理器;
 *   ②本机+浏览器（无桥）→ 独立目录浏览弹窗（「单独一个弹窗」——内层
 *   ModalShell+DirBrowsePanel,现行 dirpicker 数据源）;
 *   ③远程设备 → 同一浏览弹窗（remoteDirpicker + 「显示隐藏目录」toggle:缺省过滤 `.` 前缀,
 *   开=全列——纯前端过滤零 daemon 改动）。设备下拉远程行 hover ⋯ →「编辑主机」弹窗
 *   （RemoteHostForm 编辑臂复用）。
 *
 * 创建链（Task B1 daemon 核证裁定）:POST /workspace/create 注册面（path/remote 分支）**不收
 * name**（daemon 仅「按名建目录」分支消费 name;Task A 只做了 rename 面）——故创建 body 一律
 * 不带 name,非 basename 缺省名的显示名在创建成功后经 renameWorkspace(slug, name) 补链（rename
 * 端点;本地/远程同链）;conn 缺 renameWorkspace（旧桩）或名=basename（显示本就回落
 * basename,零冗余别名落档）时跳过。rename 失败=项目已建但别名未落:错误行可见+弹窗不关
 * （重按创建=幂等 create+rename 重试）。成功 onConfirm(root, name)——root=daemon 应答原样
 * （本地绝对路径 / 远程 ssh:// URI,GUI 零手拼）;name=回抛生效显示名（手改名或 basename）。
 *
 * 降级面（旧桩容忍,DirPicker 先例）:conn 缺 remoteHosts/remoteDirpicker=设备下拉坍缩为仅
 * 「此电脑」;缺 remoteHostCreate=「添加远程设备…」入口不渲染;缺 renameWorkspace=创建后不补链。
 */

/** 连接面（收窄子集;App 实传整只 Connection 运行时满足,旧测试桩可选成员缺名即降级） */
export interface ProjectCreateConn {
  dirpicker(path?: string): Promise<DirPickerResp>;
  /** 建项目注册面:本地={path}（原生选择器确认后注册既有目录,幂等）/远程={remote:{hostId,path}};
   *  **不传 name**（daemon 注册面不收,见头注） */
  createWorkspace(body: { path?: string; remote?: { hostId: string; path: string } }): Promise<{ ok: true; root: string; slug: string }>;
  /** 显示名别名补链（rename 面）;缺席（旧桩/旧 daemon）=创建后跳过 */
  renameWorkspace?(slug: string, name: string): Promise<{ ok: true }>;
  /** 远程主机清单(enabled 过滤在组件面做):缺席=设备下拉坍缩为仅此电脑(纯本地降级锚) */
  remoteHosts?(): Promise<RemoteHost[]>;
  /** 远程目录浏览(spec §8 通道 readdir 面):与 remoteHosts 同时在场才出远程源行 */
  remoteDirpicker?(host: string, path?: string): Promise<DirPickerResp>;
  /** 添加远程主机表单写面(缺席=「＋ 添加远程设备…」入口不渲染,清单只读降级) */
  remoteHostCreate?(input: RemoteHostInput): Promise<{ ok: true; host: RemoteHost }>;
  /** 远程主机编辑写面(「设备下拉右侧三个点弹编辑弹窗」;缺席=行 ⋯ 不渲染) */
  remoteHostUpdate?(id: string, patch: Partial<RemoteHostInput>): Promise<{ ok: true; host: RemoteHost }>;
  /** 连接测试(缺席=表单只创建不测试) */
  remoteHostTest?(id: string): Promise<{ ok: true; state: 'ready' }>;
  /** 项目引用面/注销(「通道 sunx 项目 欢迎页各个地方组件统一」:通道表单
   *  project.conn 穿线给内嵌 ProjectSelect 的行菜单删除项;缺席=删除项降级隐藏) */
  workspaceRefs?(slug: string): Promise<{ sessions: { count: number; items: Array<{ title: string; kind: string; parent: string; platform: string }> }; channels: Array<{ name: string; platform: string }> }>;
  deleteWorkspace?(slug: string): Promise<{ ok: true }>;
}

interface ProjectCreateDialogProps {
  readonly conn: ProjectCreateConn;
  /** 创建成功:root=注册真根(本地绝对路径/远程 ssh:// URI);name=生效显示名(宿主重拉清单自决) */
  readonly onConfirm: (root: string, name: string) => void;
  readonly onCancel: () => void;
  /** 「在会话中创建」入口(可选):传入即渲染按钮,点击先关弹窗(onCancel)再上抛 */
  readonly onCreateInChat?: () => void;
}

export function ProjectCreateDialog({ conn, onConfirm, onCancel, onCreateInChat }: ProjectCreateDialogProps): JSX.Element {
  /** 远程能力(双成员同时在场才出远程源行——部分注入桩的降级守卫,DirPicker 同判) */
  const remoteCapable = conn.remoteHosts !== undefined && conn.remoteDirpicker !== undefined;
  /** 项目名称草稿;nameDirty=用户手改闩(选中文件夹仅在未手改时回填 basename) */
  const [name, setName] = useState('');
  const [nameDirty, setNameDirty] = useState(false);
  /** 设备:'local' | 主机 id */
  const [device, setDevice] = useState('local');
  /** enabled 主机行(null=清单拉取中);hostError=清单拉取失败(降级仅此电脑+错误行) */
  const [hosts, setHosts] = useState<RemoteHost[] | null>(null);
  const [hostError, setHostError] = useState('');
  /** 设备下拉弹层开合 */
  const [devPop, setDevPop] = useState(false);
  /** 「＋ 添加远程设备…」→ 既有「添加远程主机」ModalShell(T12 同款);editHost=设备下拉行 ⋯
   *  →「编辑主机」弹窗(RemoteHostForm 编辑臂单点复用);browseSel=浏览
   *  弹窗内实时有效选中(footer 确认钮数据源,DirBrowsePanel onSelectionChange 上报) */
  const [showAdd, setShowAdd] = useState(false);
  const [editHost, setEditHost] = useState<RemoteHost | null>(null);
  const [browseSel, setBrowseSel] = useState('');
  /** 源文件夹选中路径(本地=绝对路径 / 远程=远端绝对路径——create body 原样直发,GUI 零 URI 拼装) */
  const [folder, setFolder] = useState('');
  /** 内嵌浏览面板开合:null=收;'local'=本地 web 浏览(无桥回落);主机 id=远程浏览 */
  const [browse, setBrowse] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /** 设备下拉点外收(弹层面+锚钮之外 mousedown;use-pop-outside-close 单点,NewSunxDialog 同款) */
  usePopOutsideClose(devPop, '.proj-pop', '.sx-sunx-ws-bar', () => setDevPop(false));

  /** 主机清单挂载拉取(缺远程面=空列坍缩;失败=错误行降级仅此电脑) */
  useEffect(() => {
    if (!remoteCapable) {
      setHosts([]);
      return;
    }
    let alive = true;
    conn.remoteHosts!().then(
      (list) => {
        if (alive) setHosts(list.filter((h) => h.enabled));
      },
      () => {
        if (alive) setHostError(msg('project.create.error.loadHosts'));
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, remoteCapable]);

  /** 主机清单静默回源(SSH 弹窗创建成功后新行即时出列;失败保旧清单,DirPicker 同款) */
  const refreshHosts = (): void => {
    if (conn.remoteHosts === undefined) return;
    conn.remoteHosts().then(
      (list) => setHosts(list.filter((h) => h.enabled)),
      () => undefined,
    );
  };

  /** 名称缺省回填(选中文件夹即取 basename;用户手改过则以手改为准——单向闩不清) */
  useEffect(() => {
    if (folder !== '' && !nameDirty) setName(pathBasename(folder));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- folder 驱动;nameDirty 读现值
  }, [folder]);

  /** 换设备单点(下拉行/SSH 创建自动选中共用):清源文件夹+收浏览面板+清错误——设备与源强绑定 */
  const pickDevice = (id: string): void => {
    setDevice(id);
    setDevPop(false);
    setFolder('');
    setBrowse(null);
    setError('');
  };

  /** 「选择文件夹」三臂(头注):桌面壳桥 → 系统资源管理器;本机无桥 → 浏览弹窗;远程 → 浏览弹窗。
   *  已在选中态(路径行)再按=重选(更换语义同臂);重选定位到当前选中目录(
   *  桥臂 defaultPath 直传/浏览弹窗臂 initialPath——非首次选择不再回落起径)。 */
  const chooseFolder = (): void => {
    setBrowseSel('');
    if (device === 'local') {
      const shell = window.sunshinex;
      if (typeof shell?.pickFolder === 'function') {
        void shell.pickFolder(folder !== '' ? folder : undefined).then((p) => {
          if (p !== null && p !== '') {
            setFolder(p); // 桥回全路径:回填路径行(取消=null 静默)
            setBrowse(null);
          }
        });
        return;
      }
      setBrowse('local'); // 无桥回落:内嵌 web 目录浏览(现行 dirpicker 数据源)
      return;
    }
    setBrowse(device); // 远程设备:内嵌远程目录浏览(remoteDirpicker + 隐藏目录 toggle)
  };

  /** 创建链:create(注册面不传 name)→ 非 basename 显示名经 renameWorkspace 补链 → onConfirm。
   *  rename 失败=项目已建别名未落:错误行可见+弹窗不关(重按=幂等 create+rename 重试)。 */
  const submit = (): void => {
    if (busy || folder === '') return;
    setBusy(true);
    setError('');
    const body = device === 'local' ? { path: folder } : { remote: { hostId: device, path: folder } };
    conn.createWorkspace(body).then(
      (res) => {
        const typed = name.trim();
        const base = pathBasename(res.root);
        if (conn.renameWorkspace === undefined || typed === '' || typed === base) {
          // 无补链臂:旧桩缺面 / 名留缺省(basename 即显示本真,零冗余别名落档)
          setBusy(false);
          onConfirm(res.root, typed !== '' ? typed : base);
          return;
        }
        conn.renameWorkspace(res.slug, typed).then(
          () => {
            setBusy(false);
            onConfirm(res.root, typed);
          },
          (e: unknown) => {
            setBusy(false);
            setError(errText(e));
          },
        );
      },
      (e: unknown) => {
        setBusy(false);
        setError(errText(e));
      },
    );
  };

  /** SSH 弹窗/文件夹浏览弹窗/编辑主机弹窗在座时 Esc 归内层弹窗(本壳 onClose 哑——多壳 document
   *  捕获段都会被触发,守卫防双关) */
  const shellClose = (): void => {
    if (!showAdd && browse === null && editHost === null) onCancel();
  };

  const deviceLabel =
    device === 'local'
      ? msg('common.field.thisPc')
      : (hosts ?? []).find((h) => h.id === device)?.name ?? device;

  return (
    <ModalShell
      title={msg('project.create.title')}
      portal
      backdropClose={false}
      modifier="sx-pcd"
      onClose={shellClose}
    >
      <div className="sx-pcd-body">
        {/* ---- 项目名称(可空;缺省=文件夹 basename;60 码元限长。说明 hint 退役(「多余提示」
                ——placeholder 如:web-shop 足示样例) ---- */}
        <ModalField label={msg('common.field.projectName')}>
          <input
            className="sx-setting-input"
            aria-label={msg('common.field.projectName')}
            value={name}
            maxLength={NAME_MAX} // native maxLength=UTF-16 码元计数,与后端 name.length 判长对齐
            placeholder={msg('project.create.placeholder.name')}
            onChange={(e) => {
              setName(e.target.value);
              setNameDirty(true);
            }}
          />
        </ModalField>
        {/* ---- 设备(popover 下拉:此电脑/主机行(状态点)/添加远程设备…;sx-sunx-ws-anchor 弹层锚
                为 NewSunxDialog 工作目录下拉同构) ---- */}
        <ModalField label={msg('common.field.device')}>
          <div className="sx-sunx-ws-anchor">
            <button
              type="button"
              className="choose-project-bar sx-sunx-ws-bar"
              aria-label={msg('common.field.device')}
              onClick={() => setDevPop((v) => !v)}
            >
              {/* 设备图标分流(「非本机电脑显示云图标」):此电脑 Monitor/远程 Cloud */}
              {device === 'local' ? <Monitor size={14} strokeWidth={1.75} aria-hidden="true" /> : <Cloud size={14} strokeWidth={1.75} aria-hidden="true" />}
              <span className="wc-pill-label">{deviceLabel}</span>
              <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" className="sx-pcd-chev" />
            </button>
            {devPop && (
              <div className="proj-pop" role="menu" aria-label={msg('common.field.device')}>
                {/* 设备行区(「最多显示 4 个行高,多的内部纵向滚动,参考项目选择」):
                    此电脑+主机行收进 proj-rows-scroll(138px=4 行内滚,sx-sunx-ws-anchor 作用域既有
                    规则),「添加远程设备…」入口固定区外(.proj-browse 惯例) */}
                <div className="proj-rows-scroll">
                  {/* 此电脑行:Monitor 14px(§13.1 icon-min 硬门);远程面缺席也恒显(纯本地零坍缩) */}
                  <button
                    type="button"
                    role="menuitem"
                    className={`sx-menuitem${device === 'local' ? ' active' : ''}`}
                    onClick={() => pickDevice('local')}
                  >
                    <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />
                    {msg('common.field.thisPc')}
                  </button>
                  {(hosts ?? []).map((h) => {
                    return (
                      // 行包装 div(proj-row-wrap 定位锚):hover ⋯ 绝对定位右缘;行形=云图标+设备名+
                      // 地址跟随+状态标独占最右(「左侧云图标,ip和用户跟在设备名
                      // 后面,状态图标显示在最右侧」——统一状态标 RemoteStatusBadge)
                      <div className="proj-row-wrap" role="presentation" key={h.id}>
                        <button
                          type="button"
                          role="menuitem"
                          className={`sx-menuitem${device === h.id ? ' active' : ''}`}
                          title={h.lastError}
                          onClick={() => pickDevice(h.id)}
                        >
                          <Cloud size={14} strokeWidth={1.75} aria-hidden="true" className="proj-remote" />
                          <span className="dp-src-main">{h.name}</span>
                          <span className="dp-src-sub">{`${h.host}${h.port !== undefined ? `:${h.port}` : ''}`}</span>
                          <RemoteStatusBadge state={h.state} title={h.lastError} />
                        </button>
                        {conn.remoteHostUpdate !== undefined && (
                          <button
                            type="button"
                            role="menuitem"
                            aria-haspopup="dialog"
                            className="sx-iconbtn proj-row-more"
                            aria-label={`${msg('common.action.edit')} ${h.name}`}
                            data-tip={msg('common.action.edit')}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditHost(h);
                            }}
                          >
                            <MoreHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {hosts === null && hostError === '' && <div className="proj-empty">{msg('common.status.loading')}</div>}
                  {hostError !== '' && (
                    <p className="dirpicker-error" role="alert">
                      {hostError}
                    </p>
                  )}
                </div>
                {/* 「＋ 添加远程设备…」→ 既有「添加远程主机」ModalShell(portal 脱离本弹窗层);
                    清单拉取失败降级不渲染(防误操作),缺 remoteHostCreate=入口不渲染(只读桩降级) */}
                {conn.remoteHostCreate !== undefined && hostError === '' && (
                  <button type="button" role="menuitem" className="sx-menuitem proj-browse" onClick={() => { setDevPop(false); setShowAdd(true); }}>
                    <FolderPlus size={14} strokeWidth={1.75} aria-hidden="true" /> {msg('project.create.action.addRemoteDevice')}
                  </button>
                )}
              </div>
            )}
          </div>
        </ModalField>
        {/* ---- 源文件夹(大按钮区 → 选中回填路径行;三臂见头注。浏览态独立成弹窗(
                「选择文件夹是单独一个弹窗」)——本弹窗内只留大按钮/路径行,浏览面板在
                ModalShell 内层壳展开) ---- */}
        <ModalField label={msg('project.ops.rename.sourceFolder')}>
          {folder === '' ? (
            <div className="sx-pcd-srczone">
              {/* 大按钮(图标+主文案;说明文案出钮外=可及名纯净,读屏直达「选择文件夹」动作) */}
              <button type="button" className="sx-pcd-src" onClick={chooseFolder} disabled={busy}>
                <FolderOpen size={16} strokeWidth={1.75} aria-hidden="true" />
                <span className="sx-pcd-src-main">{msg('project.create.action.chooseFolder')}</span>
              </button>
            </div>
          ) : (
            <div className="sx-pcd-picked sx-pcd-zone">
              <FolderOpen size={14} strokeWidth={1.75} aria-hidden="true" />
              <span className="dirpicker-path">{folder}</span>
              <button type="button" className="sx-pcd-repick" onClick={chooseFolder} disabled={busy}>
                {msg('project.create.action.changeFolder')}
              </button>
            </div>
          )}
        </ModalField>
        {error !== '' && (
          <p className="dirpicker-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer className="dirpicker-foot sx-pcd-foot">
        {onCreateInChat !== undefined && (
          <button
            type="button"
            className="sx-add-button sx-create-in-chat"
            aria-label={msg('common.action.createInChat')}
            disabled={busy}
            onClick={() => {
              onCancel();
              onCreateInChat();
            }}
          >
            <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
            {msg('common.action.createInChat')}
          </button>
        )}
        <button type="button" disabled={busy} onClick={onCancel}>
          {msg('common.action.cancel')}
        </button>
        <button type="button" className="primary" disabled={busy || folder === ''} aria-busy={busy} onClick={submit}>
          <BusyContent busy={busy}>{busy ? msg('common.status.creating') : msg('project.create.title')}</BusyContent>
        </button>
      </footer>
      {/* 「选择文件夹」浏览弹窗(独立弹窗+「显示文件区域,footer 取消/
          选择文件夹」):无桌面壳桥(浏览器态)本机/远程设备两臂在内层 ModalShell 展开目录浏览
          面板(portal 到 body=叠顶;本机有桥臂走系统资源管理器不经此)。面板内建确认页脚收起,
          确认上移弹窗 footer=取消/选择文件夹;Esc/× =收浏览弹窗(shellClose 守卫) */}
      {browse !== null && (
        <ModalShell
          title={msg('settings.action.chooseFolder')}
          portal
          backdropClose={false}
          modifier="sx-pcd sx-pcd-browse-shell"
          onClose={() => setBrowse(null)}
        >
          <div className="sx-pcd-browse">
            <DirBrowsePanel
              load={(path) =>
                browse === 'local'
                  ? conn.dirpicker(path)
                  : conn.remoteDirpicker!(browse, path)
              }
              initialPath={folder !== '' ? folder : undefined}
              hiddenToggle={browse !== 'local'}
              hideConfirm
              onSelectionChange={setBrowseSel}
            />
          </div>
          <footer className="dirpicker-foot sx-pcd-foot">
            <button type="button" onClick={() => setBrowse(null)}>
              {msg('common.action.cancel')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={browseSel === ''}
              onClick={() => {
                if (browseSel === '') return;
                setFolder(browseSel);
                setBrowse(null);
              }}
            >
              {msg('settings.action.chooseFolder')}
            </button>
          </footer>
        </ModalShell>
      )}
      {/* 设备下拉行 ⋯ →「编辑主机」弹窗:RemoteHostForm 编辑臂单点复用
          (initial 预填+onUpdate PATCH);成功=清单回源+收弹窗(设备选中态不变——id 寻档,改名不断链) */}
      {editHost !== null && conn.remoteHostUpdate !== undefined && (
        <ModalShell
          title={msg('project.create.title.editHost', { name: editHost.name })}
          portal
          backdropClose={false}
          onClose={() => setEditHost(null)}
        >
          <RemoteHostForm
            key={editHost.id}
            initial={editHost}
            onUpdate={(patch) => conn.remoteHostUpdate!(editHost.id, patch)}
            onCreateInChat={() => {
              onCancel();
              openCreateInChat('remote-hosts');
            }}
            onCreated={() => {
              refreshHosts();
              setEditHost(null);
            }}
            onCancel={() => setEditHost(null)}
          />
        </ModalShell>
      )}
      {/* 「＋ 添加远程设备…」→「添加远程主机」正经弹窗(RemoteHostForm 单点表单件,T12 同款;
          portal 到 body 后于本壳挂载=叠顶)。成功=关 SSH 弹窗+清单回源+设备下拉自动选中新设备
          (创建完自动返回语义) */}
      {showAdd && (
        <ModalShell
          title={msg('remote.host.title.add')}
          portal
          backdropClose={false}
          onClose={() => setShowAdd(false)}
        >
          <RemoteHostForm
            onCreate={conn.remoteHostCreate!}
            {...(conn.remoteHostTest !== undefined ? { onTest: conn.remoteHostTest } : {})}
            onCreateInChat={() => {
              onCancel();
              openCreateInChat('remote-hosts');
            }}
            onCreated={(h: RemoteHost) => {
              refreshHosts();
              setShowAdd(false);
              pickDevice(h.id);
            }}
            onCancel={() => setShowAdd(false)}
          />
        </ModalShell>
      )}
    </ModalShell>
  );
}

