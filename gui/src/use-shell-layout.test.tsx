import { describe, it, expect, afterEach } from 'vitest';
import { useRef, useState } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { useShellLayout } from './use-shell-layout';
import type { ShellLayoutDeps } from './use-shell-layout';
import type { TabStates } from './tabs/tab-state';

/**
 * use-shell-layout 窄宽钉(2026-10-30 用户裁定「设置页缩宽不产生抽屉浮窗」):settingsOpen
 * 期间 menuFloating 恒 false——菜单保持停靠(渲染期钳制 240 下限压缩,menuRenderW),设置内容
 * 由 ≤720px 响应式纵向布局兜底;settingsOpen=false 同宽照旧转浮窗(对照)。
 * 形态:仓库无 renderHook,用最小探针组件消费 useShellLayout,menuFloating 映射 sx-menu-float
 * 类(App.tsx :565 消费形态)。视口经 useState 初始化器取 window.innerWidth——render 前
 * defineProperty 钉 <856(856=240+320+296 浮窗沿);jsdom 无根 zoom,zoomScale()=1。
 */

/** 遮蔽 jsdom innerWidth(render 前——viewportW 走 useState 初始化器只取首渲染值) */
function setViewport(px: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: px });
}

afterEach(() => {
  cleanup();
  // 菜单拖宽持久档跨用例隔离(拖宽用例 mouseup 会写 sunshinex.menuWidth)
  localStorage.removeItem('sunshinex.menuWidth');
  // 删自有遮蔽属性,还原 jsdom 原型 getter(防跨用例泄漏)
  delete (window as { innerWidth?: unknown }).innerWidth;
});

/** 探针:deps 按 App.tsx useShellLayout 装配形态(page/settingsOpen/mainHidden 注入) */
function Probe(props: { settingsOpen: boolean; page?: string; mainHidden?: boolean }): React.ReactElement {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const [, setTabStates] = useState<TabStates>({});
  const deps: ShellLayoutDeps = {
    shellRef,
    sidebarRef,
    resizeCleanupRef,
    page: props.page ?? 'settings',
    settingsOpen: props.settingsOpen,
    openSessionId: '',
    mainHidden: props.mainHidden ?? false,
    tabCollapsed: false,
    tabWidth: 296,
    setTabStates,
  };
  const layout = useShellLayout(deps);
  return (
    <div
      ref={shellRef}
      data-testid="menu"
      data-menu-w={layout.menuRenderW}
      data-sidebar-w={layout.sidebarRenderW}
      data-narrow-drawer={layout.narrowDrawer ? '1' : '0'}
      data-sidebar-floating={layout.sidebarFloating ? '1' : '0'}
      data-covers={layout.drawerCoversControls ? '1' : '0'}
      className={layout.menuFloating ? 'sx-menu-float' : ''}
    >
      menu
      <aside ref={sidebarRef} data-testid="sb" />
      <button type="button" data-testid="resizer" onMouseDown={(e) => layout.startResize(e as never)} />
      <button type="button" data-testid="menu-resizer" onMouseDown={(e) => layout.startMenuResize(e as never)} />
      <button type="button" data-testid="close-menu" onClick={() => layout.setMenuClosed(true)} />
    </div>
  );
}

describe('use-shell-layout 设置页停靠例外(2026-10-30 用户裁定)', () => {
  it('settingsOpen=true 且视口 <856:菜单容器不带 sx-menu-float(停靠,240 钳制压缩兜底)', () => {
    setViewport(800);
    render(<Probe settingsOpen={true} />);
    const menu = screen.getByTestId('menu');
    expect(menu.className).not.toContain('sx-menu-float');
  });

  it('settingsOpen=false 同宽(<856):菜单容器带 sx-menu-float(原规则浮窗,对照)', () => {
    setViewport(800);
    render(<Probe settingsOpen={false} />);
    const menu = screen.getByTestId('menu');
    expect(menu.className).toContain('sx-menu-float');
  });
});

describe('use-shell-layout 窄屏浮窗抽屉(2026-12-09 二轮裁定「最窄宽度下也要支持调整菜单宽度」)', () => {
  it('手机视口 390:菜单宽=偏好宽钳制(260,可拖 240..视口−24);右栏窄屏缺省仍近全宽 366', () => {
    setViewport(390);
    render(<Probe settingsOpen={false} />);
    const menu = screen.getByTestId('menu');
    expect(menu.className).toContain('sx-menu-float');
    expect(menu.dataset.sidebarFloating).toBe('1');
    expect(menu.dataset.narrowDrawer).toBe('1');
    // 2026-12-09 二轮:窄屏菜单不再恒近全宽——偏好宽 260 直出,可拖范围 [240, 视口−24]
    expect(menu.dataset.menuW).toBe('260');
    expect(menu.dataset.sidebarW).toBe('366');
  });

  it('480 以上浮窗抽屉随偏好宽(2026-12-09 用户裁定③「浮窗可随意调宽」):600 视口菜单 260/右栏 296', () => {
    setViewport(600);
    render(<Probe settingsOpen={false} />);
    const menu = screen.getByTestId('menu');
    expect(menu.className).toContain('sx-menu-float');
    expect(menu.dataset.sidebarFloating).toBe('1');
    expect(menu.dataset.narrowDrawer).toBe('0');
    // 浮窗=覆盖层,菜单宽不再被「主栏+右栏最小宽」预留钳制——帽=视口−24,偏好宽 260 直出
    expect(menu.dataset.menuW).toBe('260');
    expect(menu.dataset.sidebarW).toBe('296');
  });

  it('窄屏但菜单停靠(设置页)与 800 宽浮窗维持既有钳制口径', () => {
    setViewport(390);
    render(<Probe settingsOpen={true} />);
    // 设置页例外:菜单停靠,渲染宽按 240 下限压缩(390−340−240 为负 → 240)
    expect(screen.getByTestId('menu').dataset.menuW).toBe('240');
    cleanup();

    setViewport(800);
    render(<Probe settingsOpen={false} />);
    // 800 本地 px 属宽视口浮窗:帽=视口−24(2026-12-09 浮窗可调宽),偏好宽 260 直出
    expect(screen.getByTestId('menu').dataset.menuW).toBe('260');
  });

  it('浮窗拖宽持久档(2026-12-09 用户裁定③):floatWidth 独立生效,钳 [296, 视口−24]', () => {
    localStorage.setItem('sunshinex.sidebarFloatWidth', '500');
    try {
      setViewport(600);
      render(<Probe settingsOpen={false} />);
      expect(screen.getByTestId('menu').dataset.sidebarW).toBe('500');
      cleanup();

      // 超帽残留(窗口缩窄)被钳到视口−24
      localStorage.setItem('sunshinex.sidebarFloatWidth', '2000');
      setViewport(600);
      render(<Probe settingsOpen={false} />);
      expect(screen.getByTestId('menu').dataset.sidebarW).toBe('576');
    } finally {
      localStorage.removeItem('sunshinex.sidebarFloatWidth');
    }
  });

  it('主区覆盖态(2026-12-09 用户裁定②):mainHidden=true 分栏右栏占满余宽(免主栏预留)', () => {
    setViewport(800);
    render(<Probe settingsOpen={false} page="chat" mainHidden={true} />);
    // 800 视口菜单已转浮窗(occ=0)→ 右栏占满 800;还原态(min(296, 800−320)=296)对照见首组钉
    expect(screen.getByTestId('menu').dataset.sidebarW).toBe('800');
  });

  it('主区隐藏态用菜单分割线调宽(2026-12-10 用户裁定):侧栏=视口−菜单联动,右侧区域恒≥636', () => {
    setViewport(1200); // 停靠态:菜单基准 240..564(1200−340−296)
    render(<Probe settingsOpen={false} page="chat" mainHidden={true} />);
    const menuResizer = screen.getByTestId('menu-resizer');
    const menu = screen.getByTestId('menu');
    // 隐藏态侧栏占满余宽:1200−260=940 起
    expect(menu.dataset.sidebarW).toBe('940');
    fireEvent.mouseDown(menuResizer, { clientX: 460 });
    fireEvent.mouseMove(window, { clientX: 560 }); // 右缘右移 100=菜单变宽 100 → 侧栏收窄 100
    expect(menu.dataset.menuW).toBe('360');
    expect(menu.dataset.sidebarW).toBe('840');
    fireEvent.mouseMove(window, { clientX: 1400 }); // 狂拖贴右:上界钉 1200−340−296=564(右侧区域 636)
    expect(menu.dataset.menuW).toBe('564');
    // 右侧区域(侧栏)=1200−564=636 = 主对话最小宽 340 + 侧栏最小宽 296(还原主对话时都放得下)
    expect(menu.dataset.sidebarW).toBe('636');
    fireEvent.mouseUp(window);
  });

  it('主区隐藏态右栏自身手柄不参与调宽(display:none + 早退,只有一条分割线)', () => {
    setViewport(1200);
    render(<Probe settingsOpen={false} page="chat" mainHidden={true} />);
    const sb = screen.getByTestId('sb') as HTMLElement;
    fireEvent.mouseDown(screen.getByTestId('resizer'), { clientX: 900 });
    fireEvent.mouseMove(window, { clientX: 700 });
    expect(sb.style.width).toBe(''); // 未接管:隐藏态该手柄零响应
    fireEvent.mouseUp(window);
  });

  it('主区可见态拖宽上界=视口−菜单−主栏最小宽(既有口径不受隐藏态改动影响)', () => {
    setViewport(1200);
    render(<Probe settingsOpen={false} page="chat" mainHidden={false} />);
    const resizer = screen.getByTestId('resizer');
    const sb = screen.getByTestId('sb') as HTMLElement;
    fireEvent.mouseDown(resizer, { clientX: 900 });
    fireEvent.mouseMove(window, { clientX: 900 - 2000 }); // 向左狂拖=要宽
    // 1200−260−340=600 触底即停(不是合并宽 940)
    expect(sb.style.width).toBe('600px');
    fireEvent.mouseUp(window);
  });

  it('手机档抽屉关闭时窗控簇不隐(2026-12-10 用户实测「手机控制下 [|] 不显示了」根修)', () => {
    setViewport(400); // 手机档:菜单恒浮窗 + 钳宽 260>视口−160=240(旧判定恒真)
    render(<Probe settingsOpen={false} page="chat" />);
    // 手机档右栏也浮窗(<636)→ 挂载即自动收左菜单;抽屉收起=无覆盖物,窗控簇必须恢复
    // ([|] 侧栏开关在此簇里;旧判定漏 menuClosed → sx-drawer-wide 恒挂=窄屏永不显示)
    expect(screen.getByTestId('menu').dataset.covers).toBe('0');
  });

  it('菜单抽屉真盖住窗控簇时仍隐簇(既有裁定不变):宽抽屉开着→1,收起→0', () => {
    localStorage.setItem('sunshinex.menuWidth', '600');
    try {
      setViewport(700); // 636≤700<876:菜单浮窗、右栏不浮窗(不会被自动收) → 可独立验开/关两态
      render(<Probe settingsOpen={false} page="chat" />);
      const menu = screen.getByTestId('menu');
      expect(menu.dataset.covers).toBe('1'); // 600 > 700−160=540 真覆盖
      fireEvent.click(screen.getByTestId('close-menu'));
      expect(menu.dataset.covers).toBe('0'); // 收起即恢复
    } finally {
      localStorage.removeItem('sunshinex.menuWidth');
    }
  });
});
