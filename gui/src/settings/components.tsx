import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { ChevronDown, FolderOpen, Globe } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { msg, t } from '../i18n';
import { isDefaultWorkspacePath, withMinSpin } from '../ui-util';
import { SourceBadge } from './SourceBadge';
import type { SourceBadgeProps } from './SourceBadge';
import { ModalShell } from '../components/modal-shell';
import { BusyContent } from '../components/busy';
import { ProjectSelect, projectRowIcon, projectRowLabel, type ProjectSelectConn, type ProjectSelectRow } from '../project-picker/ProjectSelect';
import { ProjectCreateDialog, type ProjectCreateConn } from '../project-picker/ProjectCreateDialog';
import { usePopOutsideClose } from '../use-pop-outside-close';
import { openCreateInChat } from './create-in-chat-bus';
import type { WorkspaceRow } from '../../src/connection';

/** 统一开关(「设置页所有开关换胶囊按钮,黑白灰配色,不要绿色,稍大」):
 *  sx-switch 令牌单点——胶囊形状(corner-shape:initial 拔出全局超椭园级联,端部正圆弧不被拉椭圆);
 *  on=var(--fg) 黑白反色(原 --ok 绿退役),off=fg 20% 灰;40×22 较原 26×15 大一档。
 *  设置页布尔行(DarkSurfaceRow)与各卡片头开关(MCP/插件/技能/资源卡)共用 */
export function Switch({ on, onToggle, ariaLabel, disabled, title }: {
  readonly on: boolean;
  readonly onToggle: () => void;
  readonly ariaLabel: string;
  readonly disabled?: boolean;
  /** env 覆盖禁编提示等(data-tip 全局单例气泡面) */
  readonly title?: string;
}): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={ariaLabel}
      className={`sx-switch${on ? ' on' : ''}`}
      onClick={onToggle}
      disabled={disabled}
      data-tip={title}
    >
      <span className="knob" aria-hidden="true" />
    </button>
  );
}

/**
 * Task 21 设置共享组件 kit(Phase F 六面板改版的统一消费面,T22-27 逐页verbatim消费):
 * - ScopeSelect:作用域目标选择器下拉(共享 Select 弹层控件,规则见下方组件注)——资源页
 *  工具栏内联目标选择面(工具栏三件套入页,壳顶分段控件撤除,
 *   目标状态留壳层统一下发)。
 * - SearchBar:受控输入+内置 200ms 防抖(契约见 SearchBarProps 注)——列表过滤统一入口。
 * - ResourceCard:资源卡(icon/标题/副题/来源徽标/chips/开关/actions)——结构沿 sx-mcp-card
 *   现行卡片语言(surface-elevated 面+border 圆角+头部行),开关=Switch 组件(sx-switch 令牌);
 *   children=折叠详情(<details>,summary「Details/详情」)。
 * - EditorModal:居中模态编辑对话框(遮罩+居中;Cancel/右上 ×/Esc/遮罩点击=onClose,Save=
 *  onSubmit)——raw/JSON 类编辑面统一容器(弹窗替换右滑抽屉;Esc 走
 *   document 捕获段并 stopPropagation——设置壳「Esc 回会话态」监听在 document 冒泡段,弹窗
 *   开着时 Esc 只关弹窗不退设置态;焦点落对话框,不做完整焦点陷阱)。
 * - ModalTabs:弹窗顶部 Tab 条(MCP/Plugins 配置弹窗改「配置|源码」两 Tab
 *   替代"表单+折叠 JSON 段"堆叠;共享件,role=tablist/tab)。同轮裁定:ScopeSelect 工具栏下拉
 *   定宽(sx-dd-fixed 150px,超长项目名 ellipsis+title tip 全名)。
 * - EmptyState/ErrorBanner:空态/错误条(role=alert,沿 home-error 的告警语义)。
 * - ModalField:弹窗表单行(弹窗内容对齐主设置面行形态)——label(+hint)
 *   行与控件行两段纵向,字级/间距对齐 .sx-setting-label/.sx-setting-desc;纯容器零逻辑
 *   (children 原样透传,受控件/aria-label 全由消费方持有)。
 * 样式零新依赖:全部走 app.css 既有令牌(--surface-elevated/--border/--radius 系列/--warn…),
 * 新类前缀 sx-scope-/sx-search-/sx-rc-/sx-drawer-field/sx-empty-/sx-error-(Task 21 追加段)+
 * sx-editor-modal-/sx-res-toolbar(追加段)+ sx-modal-field-(追加段,同纯加法纪律)。
 * 字符串一律渲染期 msg() 求值(词库键;G14.213 设置面 i18n 纪律)。
 */

/** 设置作用域(与 src/catalog/types 的 Scope 同形——gui 侧自持别名,面板 props 统一此名) */
export type SettingsScope = 'global' | 'project';

/** ScopeSelect 连接面(结构子集,Connection 实传满足):行数据源 + 行 ⋯ 编辑族 + 创建弹窗面 */
export interface ScopeSelectConn extends ProjectSelectConn, ProjectCreateConn {
  workspaces(): Promise<WorkspaceRow[]>;
}

/** ScopeSelect props(「设置页所有项目选择复用工作区项目下拉」):root=当前目标
 *  ('' = 全局,'all' = 全部项目可选面);conn=行数据源+⋯编辑族+添加弹窗面(缺席=纯静态行降级);
 *  allowAllProjects=「全部项目」行(跨项目视图语义由 pane 承载,缺省不渲染) */
interface ScopeSelectProps {
  readonly root: string;
  readonly onChange: (root: string) => void;
  readonly conn?: ScopeSelectConn;
  readonly allowAllProjects?: boolean;
  /** 行 ⋯ 改名/删除落档成功回调(宿主重拉注册表;缺席=回源交 daemon 广播链) */
  onRenamed?: () => void;
  onRemoved?: () => void;
  /** 行直注(测试/预置面):跳过异步拉取,行同步在座 */
  initialRows?: ProjectSelectRow[];
}

/** 作用域目标选择器 v2(「设置页所有项目选择复用工作区项目下拉框,同样支持
 *  添加和编辑项目,远程项目等」):ProjectSelect 完整组件嵌入——行前缀图标(默认锚 Monitor/本地
 *  Folder/远程 Cloud)、筛选行、行 ⋯ 改名/删除/远程主机配置、「添加工作区项目…」入口
 *  (ProjectCreateDialog 弹窗,远程源/设备下拉全量),顶部合成行「全局」(Globe)/「全部项目」
 *  (FolderOpen,allowAllProjects 在座)。触发条挂 sx-dd-trigger 既有族(aria-label=Settings
 *  scope,测试/读屏面不变),弹层 drop-down 定位(toolbar 锚定,CSS .sx-scope-bar 段)。 */
export function ScopeSelect({ root, onChange, conn, allowAllProjects = false, onRenamed, onRemoved, initialRows }: ScopeSelectProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<ProjectSelectRow[]>(initialRows ?? []);
  const [createOpen, setCreateOpen] = useState(false);
  const popRef = useRef<HTMLDivElement | null>(null);
  usePopOutsideClose(open, '.proj-pop', '.sx-scope-bar', () => setOpen(false));
  /** 行数据源:开弹层惰性拉 + 改名/删除/创建回源(宿主 onRenamed/onRemoved 旁挂上抛) */
  const fetchRows = (): void => {
    conn?.workspaces?.().then((ws) => {
      setRows(ws.map((w) => ({ slug: w.slug, root: w.root, name: w.name, kind: w.kind, hostId: w.hostId, hostName: w.hostName, ...(w.isDefault === true ? { isDefault: true } : {}), sessionCount: 0 })));
    }, () => setRows([]));
  };
  useEffect(() => {
    if (initialRows === undefined) fetchRows(); // 挂载即拉:选中条回显(label/别名/默认锚图标)不依赖展开弹层
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn]);
  useEffect(() => {
    if (open && initialRows === undefined) fetchRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, conn]);
  const refresh = (): void => {
    fetchRows();
    onRenamed?.();
  };
  const pickedRow = rows.find((r) => r.root === root);
  // 行未到达前用路径串判定兜底(默认锚 root 末段),避免默认工作区回显成裸目录名
  const pickedIsDefault = pickedRow?.isDefault === true || (pickedRow === undefined && isDefaultWorkspacePath(root));
  const pickedLabel = root === ''
    ? msg('agent.scope.global')
    : allowAllProjects && root === 'all'
      ? msg('settings.scope.allProjects')
      : projectRowLabel({ root, name: pickedRow?.name, isDefault: pickedIsDefault }, t);
  const topPicks: Array<{ id: string; label: string; icon: LucideIcon }> = [
    { id: '', label: msg('agent.scope.global'), icon: Globe },
    ...(allowAllProjects ? [{ id: 'all', label: msg('settings.scope.allProjects'), icon: FolderOpen }] : []),
  ];
  // 选中条前缀图标(「选中后,选中行前面显示对应图标」):全局 Globe/全部项目
  // FolderOpen/项目行=行图标同源单点(远程 Cloud/默认锚 Monitor/本地 Folder)
  const TriggerIcon = root === '' ? Globe : allowAllProjects && root === 'all' ? FolderOpen : projectRowIcon(root, pickedRow?.slug, pickedIsDefault);
  return (
    <div className="sx-dd sx-dd-fixed sx-scope-bar">
      <button
        type="button"
        className="sx-dd-trigger"
        aria-label="Settings scope"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="sx-dd-main">
          <TriggerIcon size={14} strokeWidth={1.75} aria-hidden="true" />
          <span className="sx-dd-value">{pickedLabel}</span>
        </span>
        <span className={`sx-dd-chevron${open ? ' up' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <ProjectSelect
          rows={rows}
          picked={root}
          query={query}
          onQuery={setQuery}
          onPick={(v) => {
            onChange(v);
            setOpen(false);
          }}
          conn={conn as ProjectSelectConn | undefined}
          topPicks={topPicks}
          onCreateProject={conn !== undefined ? () => setCreateOpen(true) : undefined}
          onRenamed={refresh}
          onRemoved={() => {
            refresh();
            onRemoved?.();
          }}
          hint=""
          projRef={popRef}
        />
      )}
      {createOpen && conn !== undefined && (
        <ProjectCreateDialog
          conn={conn}
          onConfirm={(created) => {
            onChange(created);
            setCreateOpen(false);
            setOpen(false);
            fetchRows();
          }}
          onCancel={() => setCreateOpen(false)}
          onCreateInChat={() => openCreateInChat('project')}
        />
      )}
    </div>
  );
}

/** ModalTabs 选项行:id=受控当值键;label=渲染期求值后的标签 */
interface ModalTabItem {
  readonly id: string;
  readonly label: string;
}

/** ModalTabs props:受控顶部 Tab 条(MCP/Plugins 配置弹窗改「配置|源码」
 *  两 Tab 替代"表单+折叠 JSON 段"堆叠;切 Tab 不清内容——内容留存由弹窗宿主持有)。
 *  role=tablist/tab+aria-selected(键盘焦点沿钮原生序,无 roving tabindex——弹窗内两 Tab 小集,
 *  Tab 键遍历即可达) */
interface ModalTabsProps {
  readonly tabs: readonly ModalTabItem[];
  readonly active: string;
  readonly onChange: (id: string) => void;
  /** 无障碍名(aria-label,如弹窗标题) */
  readonly ariaLabel?: string;
}

/** 弹窗顶部 Tab 条(共享件——MCP/Plugins 配置弹窗同构消费;样式 sx-modal-tabs 追加段) */
export function ModalTabs({ tabs, active, onChange, ariaLabel }: ModalTabsProps): JSX.Element {
  return (
    <div className="sx-modal-tabs" role="tablist" aria-label={ariaLabel}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === active}
          className={`sx-modal-tab${tab.id === active ? ' active' : ''}`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/** SearchBar 防抖窗(毫秒)——键入停顿 200ms 才上抛 onChange */
const SEARCH_DEBOUNCE_MS = 200;

/** SearchBar props(防抖契约):受控 value 是过滤真值源;键入即时回显输入框,onChange 防抖
 *  200ms(自最后一次键起算,窗内连击合并单次终值);value 外部变更(资源切换清空等)即时镜像
 *  回输入框并撤销在途未抛窗。消费方零再防抖 */
interface SearchBarProps {
  readonly value: string;
  readonly placeholder?: string;
  readonly onChange: (v: string) => void;
}

/** 受控防抖搜索框(列表过滤统一入口):input 沿 .sx-setting-input 令牌 */
export function SearchBar({ value, placeholder, onChange }: SearchBarProps): JSX.Element {
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** onChange 经 ref 直通(effect 依赖面只留 value——回调身份变化不重挂镜像面) */
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    setText(value);
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, [value]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  return (
    <input
      type="text"
      className="sx-setting-input sx-search-bar"
      aria-label={msg('common.action.search')}
      placeholder={placeholder}
      value={text}
      autoComplete="off"
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          timer.current = null;
          onChangeRef.current(next);
        }, SEARCH_DEBOUNCE_MS);
      }}
    />
  );
}

/** ResourceCard props:icon 任意节点(aria-hidden 装饰位);subtitle 副题行;chips 任意 chips 行
 *  (sx-chip 令牌);badge=SourceBadgeProps 直通;enabled+onToggle 同在才渲染开关(Switch 组件,
 *  aria-label=`Enable {title}`——enabled 缺省 true);actions=卡尾操作钮行;
 *  body=直显卡身(描述等内容不折「详情」,直接展示);children=折叠详情
 *  (<details>,summary「Details/详情」)。根元素 <li>——置于 ul.sx-rc-list(或既有 sx-mcp-list
 *  语言)列表内消费 */
interface ResourceCardProps {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly subtitle?: string;
  readonly chips?: ReactNode;
  readonly badge?: SourceBadgeProps;
  readonly enabled?: boolean;
  readonly onToggle?: () => void;
  /** 写面在途（开关禁用防连点） */
  readonly disabled?: boolean;
  readonly actions?: ReactNode;
  readonly body?: ReactNode;
  readonly children?: ReactNode;
}

/** 资源卡统一骨架(六面板改版共用):头部行(icon/标题/副题/徽标/开关)+chips 行+actions 行+
 *  body 直显行+折叠详情。开关=Switch 组件(sx-switch 令牌,on=黑白反色) */
export function ResourceCard({ icon, title, subtitle, chips, badge, enabled, onToggle, disabled, actions, body, children }: ResourceCardProps): JSX.Element {
  const on = enabled !== false;
  return (
    <li className="sx-rc">
      <div className="sx-rc-head">
        {icon !== undefined && (
          <span className="sx-rc-icon" aria-hidden="true">
            {icon}
          </span>
        )}
        <span className="sx-rc-title">{title}</span>
        {subtitle !== undefined && <span className="sx-rc-subtitle">{subtitle}</span>}
        {badge !== undefined && <SourceBadge {...badge} />}
        {onToggle !== undefined && (
          <Switch
            on={on}
            onToggle={onToggle}
            ariaLabel={msg('agent.aria.enable', { name: title })}
            disabled={disabled}
          />
        )}
      </div>
      {chips !== undefined && <div className="sx-rc-chips">{chips}</div>}
      {actions !== undefined && <div className="sx-card-actions">{actions}</div>}
      {/* 展开面板(对齐修复):操作行之后整宽块——团队章程等长内容左右与卡片内缘对称 */}
      {body !== undefined && <div className="sx-rc-body">{body}</div>}
      {children !== undefined && (
        <details className="sx-rc-details">
          {/*  原生三角退役→胶囊开关(chevron 随开合旋转,面底语言同 ghost 钮) */}
          <summary>
            {msg('settings.action.details')}
            <ChevronDown size={16} strokeWidth={2} className="sx-disc-chev" aria-hidden="true" />
          </summary>
          {children}
        </details>
      )}
    </li>
  );
}

/** 高级设置折叠壳（「除了一些必须设置的,其他的设置可以放到高级折叠中;
 *  折叠形式也是 C 端的样式」）:单行头钮(label+chevron 随开合旋转)+展开体——圆角卡面,
 *  非 fieldset 表单语言。开合态本组件自持;defaultOpen 供深链/测试面。展开体恒挂载+
 *  grid 0fr→1fr 高度过渡（铁律 3 平滑过渡;.sx-collapse 同族,内衬层承载 padding——
 *  折叠态行高归零零残高） */
export function AdvancedCollapse({ label, children, defaultOpen = false }: {
  readonly label: ReactNode;
  readonly children: ReactNode;
  readonly defaultOpen?: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`sx-adv${open ? ' open' : ''}`}>
      <button type="button" className="sx-adv-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="sx-adv-label">{label}</span>
        <ChevronDown size={16} strokeWidth={2} aria-hidden="true" className="sx-adv-chev" />
      </button>
      <div className="sx-adv-body">
        <div className="sx-adv-body-inner">{children}</div>
      </div>
    </div>
  );
}

/** EditorModal props:open=false 恒 null;onClose=遮罩点击/Cancel/×/Esc 统一闭面;onSubmit=Save
 *  (form submit 路径,preventDefault 由本件承担);children=弹窗体字段面 */
interface EditorModalProps {
  readonly open: boolean;
  readonly title: string;
  /** 标题图标（远程访问弹窗：标题前置图标；可选——缺省无图标零影响） */
  readonly titleIcon?: ReactNode;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
  readonly busy?: boolean;
  readonly children?: ReactNode;
  /** 透传 ModalShell 修饰类(尺寸/行为覆写钩子;缺省无) */
  readonly modifier?: string;
}

/** 居中模态编辑对话框(弹窗替换右滑抽屉;raw/JSON 编辑统一容器):ModalShell
 *  组合(D96)+form 体 Save/Cancel 尾栏;尺寸  加宽:min(92vw,680px)/max-height
 *  84vh 内滚动(app.css 覆写段)。modifier:透传 ModalShell 修饰类——通道新增弹窗
 *  固定高防抖(sx-channel-add)用 */
export function EditorModal({ open, title, onClose, onSubmit, busy = false, children, modifier }: EditorModalProps): JSX.Element | null {
  if (!open) return null;
  return (
    <ModalShell title={title} onClose={onClose} backdropClose={false} modifier={modifier}>
      <form
        className="sx-editor-modal-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          onSubmit();
        }}
      >
        <div className="sx-editor-modal-fields">{children}</div>
        <div className="sx-card-actions sx-editor-modal-actions">
          {/* 按钮位（「取消等在左侧,确认保存等在右侧」）：取消左/保存右,容器 space-between */}
          <button type="button" disabled={busy} onClick={onClose}>
            {msg('common.action.cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy} aria-busy={busy}>
            <BusyContent busy={busy}>{msg('common.action.save')}</BusyContent>
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/** 空态文本(列表空/过滤无果统一面;role=status 礼貌播报) */
export function EmptyState({ text }: { readonly text: string }): JSX.Element {
  return (
    <div className="sx-empty-state" role="status">
      {text}
    </div>
  );
}

/** 错误条(行内告警统一面;role=alert 沿 home-error 告警语义) */
export function ErrorBanner({ text }: { readonly text: string }): JSX.Element {
  return (
    <p className="sx-error-banner" role="alert">
      {text}
    </p>
  );
}

/** 两段式删除确认钮武装时长(毫秒):超时未确认自动解除回「删除」 */
const DELETE_CONFIRM_MS = 3000;

/** ConfirmDeleteButton props:ariaLabel 恒定(两段同名——测试/读屏按资源名寻钮不因换段漂移);
 *  dataTip 直通(不可写 tip 等);onConfirm 仅在武装段二次点击时触发 */
interface ConfirmDeleteButtonProps {
  readonly ariaLabel: string;
  readonly disabled?: boolean;
  readonly dataTip?: string;
  readonly onConfirm: () => void | Promise<unknown>;
}

/** 两段式删除确认钮(「删除按钮应该有二次确认,原地显示确认红按钮」):
 *  同一按钮原地两段——首击=武装(变红显「确认删除」并落焦,Enter 同确认),DELETE_CONFIRM_MS
 *  内再击才执行 onConfirm;超时/失焦(点击他处/Tab 离开)自动解除回「删除」。确认前零副作用,
 *  无弹窗无遮罩。aria-label 恒定不变段,accessible name 稳定 */
export function ConfirmDeleteButton({ ariaLabel, disabled, dataTip, onConfirm, icon = false }: ConfirmDeleteButtonProps & { icon?: boolean }): JSX.Element {
  const [armed, setArmed] = useState(false);
  const [pending, setPending] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const mounted = useRef(true);
  const disarm = (): void => {
    setArmed(false);
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      disarm();
    };
  }, []); // 卸载兜底:在途计时器不泄漏(含换段/关闭弹窗)
  useEffect(() => {
    if (armed) btnRef.current?.focus(); // 武装即落焦:Enter=确认;点击他处=失焦解除
  }, [armed]);
  const runConfirm = (): void => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    let result: void | Promise<unknown>;
    try {
      result = onConfirm();
    } catch (err) {
      disarm();
      throw err;
    }
    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
      setPending(true);
      withMinSpin(Promise.resolve(result)).catch(() => undefined).finally(() => {
        if (!mounted.current) return;
        setPending(false);
        setArmed(false);
      });
      return;
    }
    disarm();
  };
  return (
    <button
      ref={btnRef}
      type="button"
      className={`${armed ? 'sx-del-confirm' : ''}${icon ? ' sx-del-iconbtn' : ''}`.trim() || undefined}
      aria-label={ariaLabel}
      data-tip={dataTip}
      disabled={disabled === true || pending}
      aria-busy={pending}
      onClick={() => {
        if (disabled === true || pending) return;
        if (armed) {
          runConfirm();
          return;
        }
        setArmed(true);
        timer.current = setTimeout(disarm, DELETE_CONFIRM_MS);
      }}
      onBlur={() => {
        if (armed && !pending) disarm();
      }}
    >
      <BusyContent busy={pending}>
        {icon ? <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" /> : armed ? msg('settings.action.confirmDelete') : msg('common.action.delete')}
      </BusyContent>
    </button>
  );
}
