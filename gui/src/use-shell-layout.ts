import { useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, MouseEvent as ReactMouseEvent, SetStateAction } from 'react';
import { useMenuResize } from './use-menu-resize';
import { MIN_TAB_WIDTH, setCollapsed, setWidth, WELCOME_TAB_SEAT, type TabStates } from './tabs/tab-state';
import { MAIN_MIN_WIDTH } from './thread-width';
import { zoomScale } from './ui-zoom';

/**
 * 三栏几何簇 hook(2026-10-27 技术债轮 D53 批C-1 自 App.tsx 外提,行为零变化):视口跟踪→
 * 浮窗阈值→抽屉态→菜单/右栏渲染期钳制→占宽→拖宽手柄,一条几何链一个文件。
 * 压缩顺序裁定(2026-10-24):右缘缩窗=侧栏→主栏→菜单→菜单关闭;左缘反向(先左菜单 <856
 * 后右栏 <616 相继转抽屉,后显者自动关先显者)。
 */

export interface ShellLayoutDeps {
  readonly shellRef: MutableRefObject<HTMLDivElement | null>;
  /** 右栏根元素(拖宽期直写 width——绕开 React 重渲果冻,见 startResize) */
  readonly sidebarRef: MutableRefObject<HTMLElement | null>;
  /** 拖宽在途的清理句柄(卸载兜底解绑由宿主持有——App 卸载 useEffect 消费) */
  readonly resizeCleanupRef: MutableRefObject<(() => void) | null>;
  readonly page: string;
  readonly settingsOpen: boolean;
  readonly openSessionId: string;
  /** 2026-12-09 主区覆盖态([|] 开关):true=主对话区隐藏,右栏占满余宽(拖宽手柄停用) */
  readonly mainHidden: boolean;
  /** 2026-12-10 用户裁定「主对话关闭时也能调分割线宽度」:隐藏态起拖首次移动即唤起主区
   *  (拖拽=把主对话的宽度交给分割线,侧栏收窄的空间由主区补上,不留空白) */
  readonly revealMain: () => void;
  /** 会话标签态的两项几何入参(width=持久宽,collapsed=折叠) */
  readonly tabCollapsed: boolean;
  readonly tabWidth: number;
  readonly setTabStates: Dispatch<SetStateAction<TabStates>>;
}

interface ShellLayout {
  startMenuResize: (e: ReactMouseEvent<HTMLDivElement>) => void;
  /** 右栏浮窗(视口 <616):覆盖层不占布局宽 */
  readonly sidebarFloating: boolean;
  /** 菜单浮窗(视口 <856 自动关,手动重开呈抽屉;设置页停靠例外——不转浮窗,见实现) */
  readonly menuFloating: boolean;
  readonly menuClosed: boolean;
  readonly setMenuClosed: Dispatch<SetStateAction<boolean>>;
  /** 抽屉选中即收(会话/设置/新会话/目录;仅浮窗沿有效) */
  readonly closeMenuDrawer: () => void;
  /** 菜单渲染期钳制宽(拖宽态 menuWidth 不丢,只钳渲染;CSS --menu-w 消费) */
  readonly menuRenderW: number;
  /** 右栏实际占宽(未渲染=0:欢迎页/折叠/settings/浮窗态——浮窗不挤占主栏/composer) */
  readonly sidebarOccupied: number;
  /** 真窄屏(≤480 本地 px):浮窗抽屉取近全宽,窗控簇隐簇由 .sx-drawer-wide 消费 */
  readonly narrowDrawer: boolean;
  /** 右栏渲染期钳制宽(浮窗态=抽屉宽 drawerWideW/window 折算;CSS --drawer-w 消费) */
  readonly sidebarRenderW: number;
  /** 右栏拖宽边条 mousedown 手柄 */
  readonly startResize: (e: ReactMouseEvent<HTMLDivElement>) => void;
  /** 右栏布局宽(折叠=32 骨架宽) */
  readonly sidebarWidth: number;
  /** 2026-12-09 菜单抽屉可调宽后,窗控簇隐簇按**实际覆盖**判:浮窗抽屉右缘已盖住窗控簇(距视口
   *  右 <160)才隐簇——窄抽屉窗控正常可见可点(壳级 className sx-drawer-wide 消费) */
  readonly drawerCoversControls: boolean;
}

/** 浮窗抽屉近全宽(2026-12-02 用户裁定二轮「这么宽不应该占这么多,还应该是窄的;再窄一点时才覆盖 90%
 *  以上」):仅**真窄屏**(≤480 本地 px,手机竖屏/极窄窗)抽屉取 视口−24(≈94vw,留 24px 边供点外
 *  关闭);480 以上浮窗维持原「窄抽屉」口径(左菜单=偏好宽钳制 240..余量 / 右栏=296 下限钳制),
 *  不随视口等比放大。原 drawerMin()=应用最小物理宽 500 折算的固定宽在 3x 手机只剩 ~143 CSS px(已废) */
const NARROW_DRAWER_BP = 480;

export function useShellLayout(deps: ShellLayoutDeps): ShellLayout {
  const { shellRef, sidebarRef, resizeCleanupRef, page, settingsOpen, openSessionId, mainHidden, tabCollapsed, tabWidth, setTabStates, revealMain } = deps;

  /** 视口宽跟踪(2026-10-23 越视口修复的数据源):持久宽只在拖拽中钳制,窗口缩窄/换页后
   *  渲染态从不重钳——残留宽令 .sx-menu 被 max-width 挤成缝隙、三栏行整体溢出视口。
   *  resize 即重渲,渲染期钳制以实时视口重算。(2026-12-09 上移至 useMenuResize 之前:
   *  浮窗拖宽帽需要 menuFloating 先成值) */
  const [viewportW, setViewportW] = useState(() => window.innerWidth);
  useEffect(() => {
    // resize 响应降频(2026-10-28 迟滞感续修):窗口拖大/缩小每事件一整树重渲,渲染+全窗 reflow
    // 叠加超帧预算=内容落后窗缘一两帧(双侧迟滞)。rAF 合并之上再加 100ms 时限——几何类右缘
    // 已纯 CSS 逐帧跟随不受影响;此处状态只喂阈值翻转(抽屉模式)与窄宽钳制,10Hz 足够。
    // 续帧等待必须是独立函数(2026-10-29 用户实测截图冻结根修):原实现重试调度 onResize 自身,
    // 重试帧触发时 raf 已是新 rAF id(非 0),进门被下方守卫静默吞掉且永不清零——首个 <100ms
    // 连续拖动后所有 resize 事件永久丢弃,viewportW 冻结=抽屉阈值/窄宽钳制全按旧宽计算
    // (实测:696 视口三栏按 856 溢出渲染,右栏被窗缘裁掉,抽屉模式再也不翻转)
    let raf = 0;
    let last = 0;
    const flush = (): void => {
      const now = performance.now();
      if (now - last < 100) {
        raf = requestAnimationFrame(flush); // 未到时限:续帧等待(flush 不走事件入口守卫)
        return;
      }
      raf = 0;
      last = now;
      setViewportW(window.innerWidth);
    };
    const onResize = (): void => {
      if (raf !== 0) return;
      raf = requestAnimationFrame(flush);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (raf !== 0) cancelAnimationFrame(raf);
    };
  }, []);
  /** 右栏浮窗切换(2026-10-24 三轮裁定):右栏浮窗下移为「主栏+抽屉双触底」——视口(本地/zoom)
   *  <340+296=636 才浮;876~636 区间=菜单已自动关闭(见 menuFloating),主栏吃满,侧栏仍分栏 */
  const sidebarFloating = viewportW / zoomScale() < MAIN_MIN_WIDTH + MIN_TAB_WIDTH;
  /** 左菜单浮窗/自动关闭(2026-10-24 用户裁定):视口 <240+340+296=876 时菜单自动关闭;手动重开
   *  (顶栏 logo/搜索)后以悬浮抽屉呈现,选中会话/设置/新会话/搜索选会话即自动收——产品可缩到
   *  主栏+侧栏双触底 616。压缩顺序:右缘缩=侧栏→主栏→菜单→菜单关闭;左缘反向。
   *  设置页例外(2026-10-30 用户裁定「设置页面宽度缩小时不应该产生抽屉浮窗」):settingsOpen
   *  期间不判浮窗,菜单保持停靠,由既有渲染期钳制按 240 下限压缩让位(menuRenderW),设置内容
   *  由 ≤720px 响应式纵向布局兜底。旁路影响面:仅设置页(settingsOpen)窄宽不再 sx-menu-float
   *  (--menu-occ 由 0 改为钳后 menuRenderW);chat/welcome 页行为零变化;设置关闭后窄宽仍按
   *  上式原规则转浮窗。sidebarFloating(右栏)不在此判定,设置页本就不渲染右栏,不受影响 */
  const menuFloating = !settingsOpen && viewportW / zoomScale() < 240 + MAIN_MIN_WIDTH + MIN_TAB_WIDTH;
  /** G12 左栏宽度可调(use-menu-resize 单点):菜单宽与拖宽手柄逻辑见钩子;占宽 thunk 延迟求值
   *  (sidebarOccupied 在本链后段才成值,箭头体消费时已定义)。2026-12-09 浮窗抽屉=覆盖层,
   *  拖宽帽放宽为视口−24(floatMode 传入) */
  const { menuWidth, startMenuResize } = useMenuResize(shellRef, () => sidebarOccupied, menuFloating);
  /** 菜单关闭态(手动点品牌收起/<856 自动关;顶栏 logo 重开) */
  const [menuClosed, setMenuClosed] = useState(false);
  const closeMenuDrawer = (): void => {
    if (menuFloating && !menuClosed) setMenuClosed(true);
  };
  /** 缩窗抽屉沿(2026-10-24 四轮裁定):先左菜单(<856)后右栏(<616)相继转抽屉,后显者自动关先显者——
   *  右抽屉出现沿=关菜单抽屉;加宽回分栏不自动恢复抽屉态(用户手动)。 */
  const prevSbFloating = useRef(false);
  useEffect(() => {
    if (sidebarFloating && !prevSbFloating.current) setMenuClosed(true);
    prevSbFloating.current = sidebarFloating;
  }, [sidebarFloating]);
  /** 浮窗抽屉点外自动关闭（用户反馈 2026-12-01「左右两侧变成浮窗时，点击非浮窗区域可以关闭浮窗」）：
   *  放行抽屉本体、各自呼出/切换钮、以及模态弹窗/弹层菜单（避免在抽屉内点开右键菜单或确认框时误关抽屉） */
  const leftFloatOpen = menuFloating && !menuClosed;
  const rightFloatOpen = sidebarFloating && !tabCollapsed && !settingsOpen && (page === 'chat' || page === 'welcome');
  useEffect(() => {
    if (!leftFloatOpen && !rightFloatOpen) return;
    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target instanceof Element ? e.target : null;
      if (target === null) return;
      // 模态/菜单弹层在浮窗之上，点击弹层不关底层抽屉
      if (target.closest('.sx-editor-modal-backdrop, .modal-overlay, .sx-menu-pop, .sx-dd-pop, .sx-settings-overlay, .sx-expose-gate') !== null) return;
      if (leftFloatOpen && target.closest('.sx-menu, .sx-menu-resizer, .sx-menu-toggle, .sx-menu-reopen, [aria-label="toggle menu"]') === null) {
        setMenuClosed(true);
      }
      if (rightFloatOpen && target.closest('.sx-sidebar, [aria-label="toggle side panel"]') === null) {
        setTabStates((s) => setCollapsed(s, page === 'welcome' ? WELCOME_TAB_SEAT : openSessionId, true));
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [leftFloatOpen, rightFloatOpen, page, openSessionId, setTabStates]);
  /** 菜单渲染期钳制(2026-10-24 用户裁定压缩顺序:右缘缩窗=侧栏→主栏→菜单→浮窗):视口装不下
   *  右栏最小 296+主栏最小 320 时,菜单先让出富余宽(拖宽态 menuWidth 不丢,只钳渲染),下限 240。
   *  2026-12-09 用户裁定「浮窗抽屉可随意调宽,有最大最小宽度」:浮窗=覆盖层,帽放宽为
   *  视口−24(留点外关闭边);**窄屏(≤480)不再恒近全宽**——同口径可调(2026-12-09 二轮
   *  「最窄宽度下也要支持调整菜单的宽度,不要固定宽度」,2026-12-02 恒近全宽裁定撤销) */
  const narrowDrawer = viewportW / zoomScale() <= NARROW_DRAWER_BP;
  const drawerWideW = Math.max(200, Math.round(viewportW / zoomScale()) - 24);
  const menuRenderW = menuFloating
    ? Math.min(menuWidth, Math.max(240, Math.round(viewportW / zoomScale()) - 24))
    : Math.min(menuWidth, Math.max(240, viewportW / zoomScale() - MAIN_MIN_WIDTH - MIN_TAB_WIDTH));
  /** 右栏浮窗宽(2026-12-09 用户裁定「浮窗抽屉可随意调宽」):floatWidth=拖宽持久值(localStorage,
   *  null=未拖过走旧缺省——窄屏近全宽/其余沿用分栏钳制口径);钳制 [296, 视口−24] */
  const [floatWidth, setFloatWidth] = useState<number | null>(() => {
    try {
      const raw = Number(localStorage.getItem('sunshinex.sidebarFloatWidth'));
      return Number.isFinite(raw) && raw >= MIN_TAB_WIDTH ? raw : null;
    } catch {
      return null;
    }
  });
  /** 右栏渲染期钳制宽——分栏态:预留主栏最小宽(320),下限 296;**主区覆盖态(mainHidden)=占满
   *  余宽**(不预留主栏、不受持久宽钳)。菜单让宽口径 menuOccW 与壳根 --menu-occ 完全同式
   *  (menuClosed||menuFloating→0;2026-12-09 用户实测「左菜单关闭后右栏出现空白区」根修:
   *  旧口径只判 menuFloating,菜单关闭后占满宽仍减菜单宽=右缘留白)。视觉/本地换算 /zoomScale() 契约同前 */
  const menuOccW = menuClosed || menuFloating ? 0 : menuRenderW;
  const clampedSidebarW = mainHidden
    ? Math.max(MIN_TAB_WIDTH, Math.round(viewportW / zoomScale()) - menuOccW)
    : Math.min(tabWidth, Math.max(MIN_TAB_WIDTH, viewportW / zoomScale() - menuOccW - MAIN_MIN_WIDTH));
  const floatDefaultW = narrowDrawer ? drawerWideW : Math.min(tabWidth, Math.max(MIN_TAB_WIDTH, viewportW / zoomScale() - menuOccW - MAIN_MIN_WIDTH));
  const floatClampedW = Math.min(
    Math.max(floatWidth ?? floatDefaultW, MIN_TAB_WIDTH),
    Math.max(MIN_TAB_WIDTH, Math.round(viewportW / zoomScale()) - 24),
  );
  const sidebarRenderW = sidebarFloating ? floatClampedW : clampedSidebarW;
  /** 右栏实际占宽(未渲染=0:欢迎页/折叠/settings/浮窗态——浮窗不占布局宽,菜单/主栏不受钳) */
  const sidebarOccupied = !settingsOpen && (page === 'chat' || page === 'welcome') && !tabCollapsed && !sidebarFloating ? sidebarRenderW : 0;

  /** 拖宽边条 mousedown:window mousemove 计算宽(右栏在右侧,向左拖=变宽;min 296 在
   *  tab-state.setWidth 单点,拖拽上界=视口−菜单−主栏最小宽——无固定最大宽但不越视口,G14.2xx 用户
   *  裁定),mouseup 解绑 + 移 active 类;拖拽期 **直写 sidebarRef.style.width**(2026-10-26
   *  用户实测「拖右缘果冻左右晃动」根修:每帧 setTabStates 整树重渲滞后于光标呈橡皮筋;
   *  直写后一帧只走 layout+paint,与左栏观感对齐),终值只在 mouseup 一次性落 React 态
   *  (持久化/护栏/--sidebar-w 均随该次重渲收口);拖拽中无关重渲不动 width——React 对
   *  style 的 vdom diff 前后相等不回写,直写值得以存续。sessionId 起拖时定格(拖拽中会话
   *  切换属病态,不追)。G14.2xx 起拖基线取「当前渲染宽」:状态可能滞留护栏外(先拖宽菜单
   *  再拖本边条),不取渲染宽则向窄拖先空走死区。
   *  2026-12-10 用户裁定「主对话关闭时也能调分割线宽度,侧栏宽应覆盖主对话+侧栏合并宽」:
   *  fromHidden=起拖时主区被 [|] 覆盖——上界放宽为 视口−菜单(合并宽,不留 340 预留),
   *  上界内任意位置可拖;首次移动即唤起主区(拖拽语义=把主对话宽度交给分割线,收窄出的
   *  空间由主区补上,不留空白),内联宽先行落位再唤起(同帧无中间绘制=分割线不跳)。 */
  const startResize = (e: ReactMouseEvent<HTMLDivElement>, fromHidden = mainHidden): void => {
    if (tabCollapsed || (page !== 'chat' && page !== 'welcome')) return;
    e.preventDefault(); // 拖宽期间禁原生文本选择拖选(G8e 终审 B;.sx-resizer 另挂 user-select:none)
    const el = e.currentTarget;
    el.classList.add('active');
    const startX = e.clientX;
    // 合并宽上界(隐藏态起拖专用):视口本地宽−菜单占宽;本地/zoom 归一契约同下
    const mergedCap = (): number => window.innerWidth / zoomScale() - menuOccW;
    // 拖拽上界:分栏=预留主栏最小宽(菜单已关口径同 sidebarRenderW);浮窗抽屉(2026-12-09 用户
    // 裁定「浮窗可随意调宽,有最大最小宽度」)=覆盖层不占布局宽,帽放宽为视口−24(留点外关闭边),
    // 下限 296 在 setWidth/floatWidth 单点。视口项 /zoomScale 归一;菜单让宽/主栏最小宽
    // 为本地 px 常数不除 zoom——与渲染钳制同一口径(2026-10-27 技术债轮:常数误除 zoom 致非 100%
    // 缩放下拖宽上界松于渲染钳制,mouseup 落态>渲染宽=可见回跳+持久档失真)
    const cap = (): number =>
      sidebarFloating
        ? window.innerWidth / zoomScale() - 24
        : fromHidden
          ? mergedCap()
          : window.innerWidth / zoomScale() - menuOccW - MAIN_MIN_WIDTH;
    // 起拖基线取「当前渲染宽」(G14.2xx 纪律):浮窗=floatWidth 持久值/缺省,分栏=持久宽钳制,
    // 隐藏态起拖=当前占满宽(mergedCap;dragging 期 CSS 放宽 max-width 使直写不输给护栏)
    const curW = sidebarFloating ? floatClampedW : fromHidden ? mergedCap() : Math.min(tabWidth, cap());
    const startWidth = Math.min(curW, cap());
    let next = startWidth;
    let revealed = !fromHidden;
    shellRef.current?.classList.add('sx-dragging'); // 拖拽期 iframe 指针事件让位+护栏放宽(见 CSS .sx-dragging)
    const sessionId = page === 'welcome' ? WELCOME_TAB_SEAT : openSessionId; // 草稿座宽度档(常量单点,App 座同源)
    const onMove = (ev: MouseEvent): void => {
      // G14.2xx 用户裁定:无固定最大宽,但受触底约束——分栏=中栏最小宽,浮窗=视口−24。
      // zoom 契约:clientX/startX 与上界均为视觉 px,宽度状态是本地 px——delta 与上界同 /zoomScale()
      next = Math.max(MIN_TAB_WIDTH, Math.min(cap(), startWidth + (startX - ev.clientX) / zoomScale()));
      // 内联宽先行(同步);隐藏态首次移动再唤起主区(React 提交后 --sb-w 换值不会盖过内联宽)
      if (sidebarRef.current !== null) sidebarRef.current.style.width = `${next}px`;
      if (!revealed) {
        revealed = true;
        revealMain();
      }
    };
    const stop = (): void => {
      el.classList.remove('active');
      shellRef.current?.classList.remove('sx-dragging');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', stop);
      resizeCleanupRef.current = null;
      // 内联宽清场+终值落态同批提交(同一事件任务内,无中间绘制帧)——宽度自此归 CSS
      // var(--sb-w/--drawer-w) 管(窗口缩放纯 CSS 逐帧钳,果冻根除),拖拽直写值不残留覆盖
      if (sidebarRef.current !== null) sidebarRef.current.style.width = '';
      if (sidebarFloating) {
        // 浮窗抽屉宽独立持久(2026-12-09):不写分栏偏好档(tabWidth),两态互不串宽
        setFloatWidth(next);
        try {
          localStorage.setItem('sunshinex.sidebarFloatWidth', String(next));
        } catch { /* 隐私模式降级:内存态生效 */ }
      } else {
        // 隐藏态起拖落态钳到「合并宽−主栏最小宽」:主区已唤起,渲染护栏(width≤视口−菜单−340)
        // 生效——终值与渲染同口径,持久档不留超出护栏的虚宽(收尾由 CSS 过渡补一帧平滑)
        const finalW = fromHidden ? Math.min(next, Math.max(MIN_TAB_WIDTH, mergedCap() - MAIN_MIN_WIDTH)) : next;
        setTabStates((s) => setWidth(s, sessionId, Math.round(finalW)));
      }
    };
    resizeCleanupRef.current = stop;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', stop);
  };

  const sidebarWidth = (page === 'chat' || page === 'welcome') && !(openSessionId === '' && tabCollapsed) ? (tabCollapsed ? 32 : sidebarRenderW) : 32;
  /** 抽屉覆盖窗控簇判定(菜单可调宽后按实际覆盖,见 ShellLayout 注)。
   *  2026-12-10 用户实测「手机控制下打开侧栏的 [|] 不显示了」根修:漏判 menuClosed——
   *  手机档 menuFloating 恒真且钳宽(视口−24)必然 > 视口−160,抽屉**关着**也判覆盖,
   *  sx-drawer-wide 恒挂 → 窗控簇(含 [|] 侧栏开关)整簇 visibility:hidden 在窄屏永不显示。
   *  补 !menuClosed:抽屉收起=无覆盖物,窗控簇恢复可见(真窄屏抽屉开着时仍隐簇,裁定不变) */
  const drawerCoversControls =
    menuFloating && !menuClosed && menuRenderW > Math.round(viewportW / zoomScale()) - 160;

  return {
    startMenuResize,
    sidebarFloating,
    menuFloating,
    menuClosed,
    setMenuClosed,
    closeMenuDrawer,
    menuRenderW,
    narrowDrawer,
    sidebarOccupied,
    sidebarRenderW,
    startResize,
    sidebarWidth,
    drawerCoversControls,
  };
}
