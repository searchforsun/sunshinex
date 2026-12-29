/**
 * G8a 标签条(spec §1 / task-3 简报):标签 pill(类型图标+标题+×)、尾部「+」类型菜单
 * (按 group 分节,选中直调 onOpenType)、右端折叠钮、快捷键(Alt+W 关活动 /
 * Ctrl+Alt+→/← 环回切换)——纯受控组件,状态全部上抛(T5 以 setTab 消费 tab-state)。
 * 样式全用 app.css 既有 sx- 类;
 */

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Plus, FileText, ChevronsDown, Globe, PanelLeft } from 'lucide-react';
import { t } from '../i18n';
import { zoomScale } from '../ui-zoom';
import { FIXED_MENU_POP_Z } from '../ui-util';
import { FileIcon, hasFileTypeIcon } from '../file-icon';
import { TAB_REGISTRY, TAB_ICONS, tabEntry } from './registry';
import { TAB_CUT_FADE_MAX, markTitleCut } from './cut-fade';
import { disambiguateTabTitles, type ClosedTab } from './tab-state';
import { TabSearchPop } from './TabSearchPop';
import { useDeveloperMode } from '../developer-mode';
import { onShortcut } from '../shortcuts/dispatch';
import { useDragSort } from '../use-drag-sort';
import { extAgentIdOf, extAgentLogoOf } from '../ext-agent-logos';

/** web 站标(「页签只有地球图标,应显网站图标」):daemon /web/meta 代取的
 *  favicon URL;加载失败(防盗链/离线)退地球图标。img 独立组件——onError 是逐标签的本地态 */
function WebFavicon({ src }: { src: string }): JSX.Element {
  const [failed, setFailed] = useState(false);
  // 换页 favicon 变更即重试(error 态不复位会钉死在地球)
  useEffect(() => setFailed(false), [src]);
  if (failed) return <Globe size={16} strokeWidth={1.75} aria-hidden="true" />;
  return <img className="sx-tab-fav" src={src} alt="" aria-hidden="true" onError={() => setFailed(true)} />;
}

interface TabStripProps {
  readonly tabs: readonly import('./tab-state').TabInstance[];
  readonly activeUid: string | null;
  readonly disabled?: boolean; // 无会话:整条灰
  /** 欢迎页全局草稿:true = 「+」菜单只示浏览器(终端与会话根目录绑定,欢迎页无根目录不示) */
  readonly welcomeOnly?: boolean;
  readonly onSelect: (uid: string) => void;
  readonly onClose: (uid: string) => void;
  /** G14.111 拖拽重排回调(App 落 tabStates 数组重排) */
  readonly onReorder?: (fromUid: string, toUid: string) => void;
  readonly onOpenType: (type: import('./tab-state').TabTypeId) => void;
  readonly onCycle: (dir: 1 | -1) => void;
  readonly onCloseActive: () => void;
  /** G14.2xx 标签搜索弹窗:最近关闭历史(App 持有)+按索引重开;缺场=弹窗无「最近关闭」节 */
  readonly recentClosed?: readonly ClosedTab[];
  /** 终端标签题(「终端标签名显项目名,多个 1234 递增」):项目名由宿主注入 */
  readonly projectName?: string;
  readonly onReopenClosed?: (index: number) => void;
  /** 额外隐藏于「+」菜单的类型(如 agentTeams 关闭时藏 agents) */
  readonly hiddenMenuIds?: ReadonlySet<string>;
  /** 「侧栏左侧增加 [|] 图标按钮直接打开和关闭主对话区域」:主区覆盖/还原
   *  开关(主区隐藏时侧栏占满余宽);缺席=不渲染(浮窗抽屉态宿主不传——浮窗恒覆盖层无需本钮) */
  readonly mainToggle?: { hidden: boolean; onToggle: () => void };
}

/** 「+」菜单原序(「顺序不要动」):content → session → tools 拍平渲染,
 *  不分节但保持既有菜单顺序——常驻四项即该序中的待办/产物/辅助对话/浏览器 */
const GROUP_ORDER: readonly ('content' | 'session' | 'tools')[] = ['content', 'session', 'tools'];
/** G14.159 不入「+」菜单的标签类型(类型仍注册:目录树/工具行照常开 file 标签,既有标签照常渲染) */const MENU_HIDDEN = new Set(['file', 'context', 'agent', 'directory', 'turndiff', 'sunxboard']); // directory 已退役(「目录和页签都去掉」):不再入「+」菜单;注册表条目保留=存量页签/file 移交链不断;turndiff 被动入口只留轮尾改动条/工具行(「去掉本轮入口」:单文件 diff 落具体页签,无公共裸开面);sunxboard 入口收敛到群聊顶栏 Sunx 面板(「群隔离,去掉其他任何地方入口」),存量页签照常渲染

/** 常驻四项(「待办,产物,浏览器,辅助对话 这四个常驻」) */
const RESIDENT_MENU: ReadonlySet<string> = new Set(['tasks', 'artifacts', 'web', 'sidechat']);

/** 「+」菜单分组(2026-12-28 用户裁定「给侧栏页签类型下拉加上横线，用来分组，根据实际的作用，方式等」):
 *  0 常驻常用(产物/待办/辅助对话/浏览器) · 1 审查与规划(审查/目标/计划) ·
 *  2 智能体与后台执行(智能体团队/后台命令/子智能体) · 3 记忆与学习(记忆/学习技能) · 4 终端 */
const MENU_SECTION: Readonly<Record<string, number>> = {
  artifacts: 0, tasks: 0, sidechat: 0, web: 0,
  diff: 1, goal: 1, plans: 1,
  agents: 2, bgtasks: 2, subagents: 2,
  memory: 3, learned: 3,
  terminal: 4,
};

/** 「+」菜单可见性单点(纯函数——渲染与测试共用):
 *  普通态=四常驻,「更多」展开其余;欢迎页(无会话)只开能落地的 web(终端仅开发者模式)。 */
export function menuEntryVisible(id: string, opts: { dev: boolean; showMore: boolean; welcomeOnly: boolean }): boolean {
  if (opts.welcomeOnly) {
    if (id === 'web') return true;
    if (id === 'terminal') return opts.dev;
    return false;
  }
  return opts.dev || opts.showMore || RESIDENT_MENU.has(id);
}

export function TabStrip(props: TabStripProps): JSX.Element {
  const {
    tabs,
    activeUid,
    disabled = false,
    welcomeOnly = false,
    projectName,
    onSelect,
    onClose,
    onReorder,
    onOpenType,
    onCycle,
    onCloseActive,
    recentClosed,
    onReopenClosed,
    hiddenMenuIds,
    mainToggle,
  } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const dev = useDeveloperMode();
  const [showMore, setShowMore] = useState(false); // 会话内记忆(组件挂载期)
  /** 「+」菜单可见项(常驻四项恒前+其余按原序;分组横线按 MENU_SECTION 相邻组变化插入) */
  const menuOrdered = useMemo(() => {
    const visible = GROUP_ORDER.flatMap((g) => TAB_REGISTRY.filter((e) => e.group === g && !MENU_HIDDEN.has(e.id) && !(hiddenMenuIds?.has(e.id) ?? false) && menuEntryVisible(e.id, { dev, showMore, welcomeOnly })));
    return [...visible.filter((e) => RESIDENT_MENU.has(e.id)), ...visible.filter((e) => !RESIDENT_MENU.has(e.id))];
  }, [dev, showMore, hiddenMenuIds, welcomeOnly]);
  /** 「+」弹层 portal→body 的钉屏坐标(入滚动区后 absolute 会被 overflow 裁切/sticky 层叠压住页签体;
      开层瞬间以触发钮屏幕矩形定位,弹层右缘对齐钮右缘;maxHeight 按锚钮到底部视口余量算——
      菜单内容完整可显示时绝不出现滚动条,仅应用高度不足装下全部项时才纵滚) */
  const [popPos, setPopPos] = useState<{ top: number; right: number; maxHeight: number } | null>(null);
  const popPosOf = (btn: HTMLElement): { top: number; right: number; maxHeight: number } => {
    const r = btn.getBoundingClientRect();
    // fixed 钉屏偏移按 ui-zoom 跨空间契约归一:gBCR/innerWidth 是视觉 px,fixed 样式吃
    // 本地 px——zoom≠1 桌面不归一即漂移 zoom 倍(先例:821ea9d 两栏拖拽/db5bf3e④ tooltip)
    const z = zoomScale();
    const margin = 12;
    return {
      top: (r.bottom + 4) / z,
      right: (window.innerWidth - r.right) / z,
      maxHeight: Math.max(120, Math.floor((window.innerHeight - r.bottom - margin) / z)),
    };
  };
  useEffect(() => {
    if (!menuOpen) return;
    const recalc = (): void => {
      const btn = menuAnchorRef.current?.querySelector('button');
      if (btn !== null && btn !== undefined) setPopPos(popPosOf(btn));
    };
    window.addEventListener('resize', recalc);
    return () => window.removeEventListener('resize', recalc);
  }, [menuOpen]);
  // G14.2xx 标签搜索弹窗(最左触发,纵向列打开的/最近关闭的标签页)
  const [searchOpen, setSearchOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  /** G14.2xx 弹层锚容器(外点关闭的判定边界=各自触发钮容器,非整条——点条内标签/另一钮同样收) */
  const searchAnchorRef = useRef<HTMLDivElement>(null);
  const menuAnchorRef = useRef<HTMLDivElement>(null);
  /** portal 弹层根(不在锚容器内——外点判定须并入,点菜单项勿先被 document 收掉) */
  const menuPopRef = useRef<HTMLDivElement>(null);
  // 「拖动排序要顺滑」:拖动让位(共享 use-drag-sort)——dragover 活移落点,
  // 其余页签按真实落点平滑滑开,松手清位移像素恒等零跳变(drop 交 onReorder 落 tabStates 数组)
  const sort = useDragSort('x');
  // G14.2xx 同名消歧:file 标签撞名时显示最小区分相对路径(chrome 同位);引用随 tabs 变
  const titles = useMemo(() => disambiguateTabTitles(tabs), [tabs]);
  /** G14.2xx 标题截断隐现(chrome 同形:无省略号,溢出即右缘渐隐)——逐标题量溢出打 data-cut */
  const scrollRef = useRef<HTMLDivElement>(null);
  const titleRefs = useRef(new Map<string, HTMLSpanElement>());
  /** 滚区溢出时 + 才 sticky 贴右(盖下层);宽裕时跟在末签后——恒 sticky 会在 flex 下误钉死右侧 */
  const [plusPinned, setPlusPinned] = useState(false);
  useLayoutEffect(() => {
    const mark = (): void => {
      for (const [, el] of titleRefs.current) markTitleCut(el, TAB_CUT_FADE_MAX);
      const el = scrollRef.current;
      if (el !== null) setPlusPinned(el.scrollWidth > el.clientWidth + 1);
    };
    mark();
    const el = scrollRef.current;
    if (el === null) return;
    const ro = new ResizeObserver(mark); // 拖栏/标签增删改变 pill 宽 → 重量截断/+ 钉态
    ro.observe(el);
    return () => ro.disconnect();
  }, [titles, tabs]);

  // 激活页签滚动入滚区可视（窄栏多签滚区溢出时,新开/切换的页签不被隐藏）
  useEffect(() => {
    const el = scrollRef.current?.querySelector<HTMLElement>('.sx-tab.active');
    if (el !== null && el !== undefined && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
  }, [activeUid, tabs.length]);

  // 弹窗外点关闭:判定边界=各自锚容器(+ portal 弹层根)——点条内其他元素同属「其他地方」一律收;
  // 点弹层自身/触发钮不收(触发钮走 click 切换)
  useEffect(() => {
    if (!menuOpen && !searchOpen) return;
    const onDown = (e: MouseEvent): void => {
      if (!(e.target instanceof Node)) return;
      if (searchOpen && searchAnchorRef.current !== null && !searchAnchorRef.current.contains(e.target)) {
        setSearchOpen(false);
      }
      if (menuOpen) {
        const inAnchor = menuAnchorRef.current !== null && menuAnchorRef.current.contains(e.target);
        const inPop = menuPopRef.current !== null && menuPopRef.current.contains(e.target);
        if (!inAnchor && !inPop) setMenuOpen(false);
      }
    };
    // 外点收语义(各弹层各表其面,见 D49):本件=容器外 mousedown 即收(标签条无 Esc 面且不随滚动收——fixed 侧栏贴边)
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen, searchOpen]);

  // 快捷键(键面匹配移集中分发器 dispatch.ts,此处只接动作 bus;
  // 处理器回 true=已消费分发器才拦截)。disabled 不响应;e.repeat 长按连发守卫保留——
  // 按住 Alt+W 只关一次(连发即连关全部标签)
  useEffect(() => {
    const guard = (e: KeyboardEvent): boolean => {
      if (e.repeat || disabled) return false;
      return true;
    };
    const offs = [
      onShortcut('tabs.close', (e) => {
        if (!guard(e)) return false;
        onCloseActive();
        return true;
      }),
      onShortcut('tabs.next', (e) => {
        if (!guard(e)) return false;
        onCycle(1);
        return true;
      }),
      onShortcut('tabs.prev', (e) => {
        if (!guard(e)) return false;
        onCycle(-1);
        return true;
      }),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [disabled, onCloseActive, onCycle]);

  // 折叠钮退役——[|] 唯一渲染=固定窗控簇(页签条自有钮与收起迷你条
  // 双实现致切换变尺寸);本组件恒为展开态(App 仅在右栏展开时挂载)
  const stripStyle = disabled ? { opacity: 0.5 } : undefined;
  const stripTitle = disabled ? t('Select a session on the left first', '先从左侧选择会话') : undefined;

  return (
    <div className="sx-tabstrip" ref={rootRef} style={stripStyle} data-tip={stripTitle} data-drag-band>
      {/* 主区覆盖开关(「放最左侧,在搜索钮左边」;
          「图标用已有 [|] 同款,不要里面的箭头」:与窗控簇侧栏开关同一 PanelLeft 字形,态由 tooltip 区分;
          「展开图标比之前的两个大」:14px 与菜单/窗控簇 [|] 全家族同尺寸同粗细):
          点击隐藏/还原主对话区,侧栏占满余宽 */}
      {mainToggle !== undefined && (
        <div style={{ position: 'relative', display: 'inline-flex', flex: 'none' }}>
          <button
            type="button"
            aria-label="toggle main area"
            className="sx-iconbtn"
            data-tip={mainToggle.hidden ? t('Show main chat', '显示主对话') : t('Cover main chat', '覆盖主对话')}
            onClick={mainToggle.onToggle}
          >
            <PanelLeft size={14} strokeWidth={1.75} />
          </button>
        </div>
      )}
      {/* G14.2xx 标签搜索弹窗触发钮(主区开关右侧;纵向列打开的/最近关闭的标签页) */}
      <div style={{ position: 'relative', display: 'inline-flex', flex: 'none' }} ref={searchAnchorRef}>
        <button
          type="button"
          aria-label={t('Search tabs', '搜索标签页')}
          className="sx-iconbtn"
          disabled={disabled}
          onClick={() => setSearchOpen((o) => !o)}
        >
          <ChevronsDown size={15} strokeWidth={1.75} />
        </button>
        {searchOpen && (
          <TabSearchPop
            tabs={tabs}
            activeUid={activeUid}
            recentClosed={recentClosed ?? []}
            onSelect={onSelect}
            onCloseTab={onClose}
            onReopen={(i) => onReopenClosed?.(i)}
            onDone={() => setSearchOpen(false)}
          />
        )}
      </div>
      {/* 页签+加号同入滚区:宽裕 + 跟末签;溢出才 sticky 贴滚口右缘(= [|] 左,底色盖下层) */}
      {/* drop 允许面=整条滚区(容器级):让位预览中源页签会滑到指针下方,松手命中源签/片间空隙
          须同样落点(最后经过的页签位)——只逐签放行会让松手落空成「弹回」*/}
      <div
        className="sx-tabstrip-scroll"
        ref={scrollRef}
        onDragOver={(e) => {
          if (sort.drag !== null) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          const range = sort.drop();
          if (range === null || range.from === range.to) return;
          const fromTab = tabs[range.from];
          const toTab = tabs[range.to];
          if (fromTab !== undefined && toTab !== undefined) onReorder?.(fromTab.uid, toTab.uid);
        }}
      >
      {tabs.map((t, idx) => {
        const entry = tabEntry(t.type);
        // G14.2xx file 标签撞名 → 最小区分相对路径;其余回落 registry 原题
        // 终端标签题:项目名;多个终端 1234 递增(项目名 n)
        let title = titles.get(t.uid) ?? entry.title(t.params);
        if (t.type === 'terminal' && projectName !== undefined && projectName !== '') {
          const ord = tabs.filter((x) => x.type === 'terminal').indexOf(t) + 1;
          title = tabs.filter((x) => x.type === 'terminal').length > 1 ? `${projectName} ${ord}` : projectName;
        }
        const Icon = TAB_ICONS[t.type] ?? FileText;
        // G14.211 文件标签显对应文件类型图标(vscode-icons 集内);未命中回落通用文档图标
        const filePath = t.type === 'file' ? t.params.path : undefined;
        const useFileIcon = filePath !== undefined && hasFileTypeIcon(filePath);
        // 外置子智能体产品图标(agent 页签;开档定格 params.extAgent):id → command → 预置 logo,
        // custom/表外 command 与内置 fork=undefined → Bot 图标兜底
        const extLogo = t.type === 'agent' ? extAgentLogoOf(extAgentIdOf(t.params.extAgent, t.params.label)) : undefined;
        return (
          <button
            key={t.uid}
            type="button"
            className={`sx-tab${t.uid === activeUid ? ' active' : ''}`}
            data-title={title}
            data-tip={title}
            data-type={t.type}
            data-sort-item=""
            style={sort.style(idx)}
            disabled={disabled}
            draggable={!disabled}
            onDragStart={(e) => {
              sort.start(idx, scrollRef.current);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/tab-uid', t.uid);
            }}
            onDragOver={() => {
              if (sort.drag !== null && sort.drag.from !== idx) sort.hover(idx); // 落点=最后经过的页签位
            }}
            onDragEnd={() => sort.revert()}
            onClick={() => onSelect(t.uid)}
            onAuxClick={(e) => {
              // 鼠标中键关页签(浏览器同款):button 1=中键;preventDefault
              // 压掉 Chromium 中键自动滚动手势,避免误触发
              if (e.button === 1) {
                e.preventDefault();
                onClose(t.uid);
              }
            }}
          >
            {useFileIcon && filePath !== undefined ? (
              <FileIcon path={filePath} size={16} />
            ) : t.type === 'web' && t.params.pageIcon !== undefined && t.params.pageIcon !== '' ? (
              <WebFavicon src={t.params.pageIcon} />
            ) : extLogo !== undefined ? (
              <span className="sx-tab-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: extLogo }} />
            ) : (
              <Icon size={16} strokeWidth={1.75} />
            )}
            <span
              className="sx-tab-title"
              ref={(el) => {
                if (el === null) titleRefs.current.delete(t.uid);
                else titleRefs.current.set(t.uid, el);
              }}
            >
              {title}
            </span>
            <span
              role="button"
              aria-label={`close tab ${title}`}
              className="sx-tab-close"
              onClick={(e) => {
                e.stopPropagation();
                onClose(t.uid);
              }}
            >
              <X size={14} strokeWidth={1.75} />
            </span>
          </button>
        );
      })}
      <div className={`sx-strip-newtab${plusPinned ? ' is-pinned' : ''}`} ref={menuAnchorRef}>
        <button
          type="button"
          aria-label="new tab"
          className="sx-iconbtn"
          disabled={disabled}
          onClick={(e) => {
            setPopPos(popPosOf(e.currentTarget));
            setMenuOpen((o) => !o);
          }}
        >
          <Plus size={16} strokeWidth={1.75} />
        </button>
      </div>
      </div>
      {menuOpen && popPos !== null && createPortal(
        <div
          ref={menuPopRef}
          className="sx-menu-pop sx-strip-newtab-pop"
          style={{ position: 'fixed', top: popPos.top, right: popPos.right, maxHeight: popPos.maxHeight, zIndex: FIXED_MENU_POP_Z }}
          role="menu"
          aria-label="new tab types"
        >
          {/* 「前四个是固定的,显示更多也上面四个固定,不要回到之前的」:
              常驻四项恒居顶部(保持既有相对序),展开后其余项补在其后(仍按原菜单序),末行「显示更多/收起」;
              组间用横线分隔(按作用分组:MENU_SECTION 相邻组变化插线,末行控制项独立成组) */}
          {menuOrdered.map((e, idx) => {
            const MenuIcon = TAB_ICONS[e.id] ?? FileText;
            const section = MENU_SECTION[e.id] ?? -1;
            const prevSection = idx > 0 ? (MENU_SECTION[menuOrdered[idx - 1]!.id] ?? -1) : section;
            return (
              <Fragment key={e.id}>
                {idx > 0 && section !== prevSection && <div className="sx-menu-divider" role="separator" />}
                <button
                  type="button"
                  role="menuitem"
                  className="sx-menuitem"
                  disabled={disabled}
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenType(e.id);
                  }}
                >
                  <MenuIcon size={16} strokeWidth={1.75} />
                  {e.title({})}
                </button>
              </Fragment>
            );
          })}
          {!dev && !welcomeOnly && (
            <>
              {menuOrdered.length > 0 && <div className="sx-menu-divider" role="separator" />}
              <button type="button" role="menuitem" className="sx-menuitem sx-menuitem-more" aria-expanded={showMore} onClick={() => setShowMore((v) => !v)}>
                {showMore ? t('Show less', '收起') : t('Show more', '显示更多')}
              </button>
            </>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
