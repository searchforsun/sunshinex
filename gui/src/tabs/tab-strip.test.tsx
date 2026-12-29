import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TabStrip } from './TabStrip';
import { TAB_REGISTRY, registryProbe } from './registry';
import { ensureSession, openTab } from './tab-state';
import { installShortcutDispatcher } from '../shortcuts/dispatch';

const base = {
  onSelect: vi.fn(), onClose: vi.fn(), onOpenType: vi.fn(),
  onCycle: vi.fn(), onCloseActive: vi.fn(),
};

describe('TAB_REGISTRY(G8a 两类 + G8b terminal + G8d diff/agents/web)', () => {
  it('注册 file/diff/turndiff/tasks/agents/terminal/web + G10 context/bgtasks/memory;file 按 path、diff 按 callId、turndiff 按 run:path|callId、terminal 按 nonce 判重多实例,tasks/agents 单例,web 按 url 判重多实例', () => {
    expect(TAB_REGISTRY.map((e) => e.id)).toEqual([
      'file', 'diff', 'turndiff', 'tasks', 'goal', 'plans', 'agents', 'agent', 'bgtasks', 'subagents', 'memory', 'learned', 'terminal', 'web', 'sidechat', 'artifacts', 'sunxboard',
    ]); // G14.29:+ sidechat(尾插保位置型断言);G14.164:+ agent(子智能体只读页,菜单不列);2026-12-26:+ goal(/goal 目标页签,tasks 后邻位——同待办/目标会话域)
    // 2026-11-04:+ plans(计划页签,tasks 后邻位——同待办/计划域)
    // 2026-10-31:+ learned(学习技能,memory 后邻位);directory 页签退役(2026-10-27 目录树挪入左菜单 dirview,注册表除名)
    // 2026-11-10:+ turndiff(本轮单文件 diff,紧邻 diff 审查页——同改动域)
    // 2026-11-12:+ artifacts(产物库,尾插单例——被动入口为主)
    // 2026-11-15:+ sunxboard(SUNX 总览页,sunx P2 Task 8 spec §17.3——尾插应用级单例,tools 组)
    const file = TAB_REGISTRY[0]!;
    expect(file.singleton).toBe(false);
    expect(file.resolveKey({ path: 'a.ts' })).toBe('a.ts');
    expect(file.title({ path: 'a.ts' })).toBe('a.ts');
    expect(file.title({ path: 'D:\\w\\data\\memory\\MEMORY.md' })).toBe('MEMORY.md'); // G14.114 只显文件名
    const diff = TAB_REGISTRY[1]!;
    expect(diff.singleton).toBe(false);
    expect(diff.resolveKey({ callId: 'c1' })).toBe('c1');
    expect(diff.resolveKey({})).toBe('');
    expect(diff.title({ path: 'src/a.ts', callId: 'c1' })).toBe('a.ts'); // path 可读优先,只显文件名
    expect(diff.title({ callId: 'c1' })).toBe('c1');
    expect(diff.title({})).toBe('Review'); // G14.180 Diff 改审查(title t() 化;测试环境钉 en,zh 面=「审查」)
    const turndiff = TAB_REGISTRY[2]!;
    expect(turndiff.singleton).toBe(false);
    expect(turndiff.resolveKey({ run: 7, path: 'src/a.ts' })).toBe('7:src/a.ts'); // 轮次寻址(run+path)
    expect(turndiff.resolveKey({ callId: 'c1', path: 'src/a.ts' })).toBe('c1'); // callId 寻址优先(write 工具行复用)
    expect(turndiff.title({ path: 'src/a.ts', run: 7 })).toBe('a.ts');
    const tasks = TAB_REGISTRY[3]!;
    expect(tasks.singleton).toBe(true);
    expect(tasks.title({})).toBe('Todos'); // G14.174 重定位:任务页签 → 待办
    const plans = TAB_REGISTRY[5]!; // 2026-12-26:+ goal(tasks 后邻位)——plans 右移一位
    expect(plans.singleton).toBe(true); // 计划页签(2026-11-04:tasks 后邻位,会话域单例)
    expect(plans.group).toBe('session');
    expect(plans.title({})).toBe('Plans');
    expect(plans.resolveKey({})).toBe('');
    const agents = TAB_REGISTRY[6]!;
    expect(agents.singleton).toBe(true);
    expect(agents.group).toBe('session');
    expect(agents.title({})).toBe('Agent teams'); // 智能体团队页签
    expect(agents.resolveKey({})).toBe('');
    const agent = TAB_REGISTRY.find((e) => e.id === 'agent')!;
    expect(agent.singleton).toBe(false); // G14.164 by label 多实例:同 agent 重开=聚焦
    expect(agent.resolveKey({ label: 'task-t1' })).toBe('task-t1');
    expect(agent.title({ label: 'task-t1', agentTitle: '架构分析' })).toBe('架构分析'); // 开档定格名优先
    expect(agent.title({ label: 'task-t1' })).toBe('task-t1');
    const terminal = TAB_REGISTRY.find((e) => e.id === 'terminal')!;
    expect(terminal.singleton).toBe(false);
    expect(terminal.resolveKey({ nonce: 't1' })).toBe('t1');
    expect(terminal.resolveKey({})).toBe('');
    expect(terminal.title({})).toBe('Terminal');
    const web = TAB_REGISTRY.find((e) => e.id === 'web')!;
    expect(web.group).toBe('tools');
    expect(web.singleton).toBe(false);
    expect(web.resolveKey({ url: 'https://a.dev' })).toBe('https://a.dev');
    expect(web.resolveKey({ url: 'a.dev' })).toBe('https://a.dev'); // G14.2xx 判重键归一化(scheme 补全)
    expect(web.resolveKey({})).toBe('');
    expect(web.title({ url: 'https://a.dev' })).toBe('a.dev'); // G14.2xx 页名=host(剥 www.)
    expect(web.title({ url: 'https://a.dev', pageTitle: 'GitHub' })).toBe('GitHub'); // 回写页名优先
    expect(web.title({})).toBe('Browser'); // G14.2xx 裸开档名=浏览器(i18n en)
  });
  it('registryProbe 与注册表同口径', () => {
    const p = registryProbe();
    expect(p.isSingleton('tasks')).toBe(true);
    expect(p.isSingleton('file')).toBe(false);
    expect(p.resolveKey('file', { path: 'x' })).toBe('x');
  });
});

describe('TabStrip(spec §1 标签条)', () => {
  it('渲染标签 pill(图标+标题+×),活动高亮;点选/点×回调', () => {
    let s = ensureSession({}, 's1', registryProbe());
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, registryProbe());
    const handlers = { ...base, onSelect: vi.fn(), onClose: vi.fn() };
    render(<TabStrip {...handlers} tabs={s.s1.tabs} activeUid={s.s1.activeUid} />);
    expect(screen.getByText('a.ts').closest('.sx-tab')?.className).toContain('sx-tab');
    fireEvent.click(screen.getByText('a.ts').closest('.sx-tab') as HTMLElement);
    expect(handlers.onSelect).toHaveBeenCalledWith('file:a.ts');
    fireEvent.click(screen.getByRole('button', { name: 'close tab a.ts' }));
    expect(handlers.onClose).toHaveBeenCalledWith('file:a.ts');
  });

  it('2026-12-09 主区覆盖开关:mainToggle 在场渲染 [|] 钮(点击回调/tooltip 随态),缺席不渲染', () => {
    const onToggle = vi.fn();
    const { rerender, unmount } = render(<TabStrip {...base} tabs={[]} activeUid={null} mainToggle={{ hidden: false, onToggle }} />);
    const btn = screen.getByRole('button', { name: 'toggle main area' });
    expect(/覆盖主对话|Cover main chat/.test(btn.getAttribute('data-tip') ?? '')).toBe(true);
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(<TabStrip {...base} tabs={[]} activeUid={null} mainToggle={{ hidden: true, onToggle }} />);
    expect(/显示主对话|Show main chat/.test(screen.getByRole('button', { name: 'toggle main area' }).getAttribute('data-tip') ?? '')).toBe(true);
    unmount();
    render(<TabStrip {...base} tabs={[]} activeUid={null} />);
    expect(screen.queryByRole('button', { name: 'toggle main area' })).toBeNull();
  });

  it('2026-10-25 web 标签页名+站标:pageTitle 优先(百度一下),pageIcon 渲染 favicon img,加载失败退地球', () => {
    let s = ensureSession({}, 's1', registryProbe());
    s = openTab(s, 's1', 'web', { url: 'baidu.com', pageTitle: '百度一下，你就知道', pageIcon: 'https://www.baidu.com/img/baidu.ico' }, registryProbe());
    render(<TabStrip {...{ ...base, onSelect: vi.fn(), onClose: vi.fn() }} tabs={s.s1.tabs} activeUid={s.s1.activeUid} />);
    expect(screen.getByText('百度一下，你就知道')).toBeTruthy();
    const fav = document.querySelector('.sx-tab .sx-tab-fav') as HTMLImageElement | null;
    expect(fav?.getAttribute('src')).toBe('https://www.baidu.com/img/baidu.ico');
    fireEvent.error(fav!); // 加载失败退地球(lucide svg)
    expect(document.querySelector('.sx-tab .sx-tab-fav')).toBeNull();
  });

  it('「+」弹类型菜单,选中回调 onOpenType(折叠钮已迁右上窗控簇);弹层 portal→body 置顶', () => {
    const handlers = { ...base };
    render(<TabStrip {...handlers} tabs={[]} activeUid={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
    const menu = screen.getByRole('menu', { name: 'new tab types' });
    expect(menu.parentElement).toBe(document.body);
    expect((menu as HTMLElement).style.zIndex).toBe('200');
    fireEvent.click(screen.getAllByRole('menuitem', { name: /Todos|待办/ })[0]);
    expect(handlers.onOpenType).toHaveBeenCalledWith('tasks');
  });

  it('「+」菜单高度按视口余量自适应（不再被固定 480px 卡出滚动条；应用高度不足才限高）', () => {
    const orig = window.innerHeight;
    try {
      render(<TabStrip {...base} tabs={[]} activeUid={null} />);
      fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
      const menu = screen.getByRole('menu', { name: 'new tab types' }) as HTMLElement;
      const initialMax = parseFloat(menu.style.maxHeight);
      expect(initialMax).toBeGreaterThan(480);
      // 应用高度变小（无法完整显示菜单）→ maxHeight 跟随 shrink，由 overflow-y:auto 兜底滚动
      Object.defineProperty(window, 'innerHeight', { value: 260, configurable: true, writable: true });
      fireEvent(window, new Event('resize'));
      const shrunk = parseFloat(menu.style.maxHeight);
      expect(shrunk).toBeLessThanOrEqual(260);
      expect(shrunk).toBeGreaterThanOrEqual(120);
    } finally {
      Object.defineProperty(window, 'innerHeight', { value: orig, configurable: true, writable: true });
    }
  });

  it('2026-11-17 欢迎页普通态不渲染「更多」行(欢迎页分支不消费 showMore,死控件收口)', () => {
    render(<TabStrip {...base} tabs={[]} activeUid={null} welcomeOnly />);
    fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
    expect(screen.queryByRole('menuitem', { name: /More|更多/ })).toBeNull();
  });

  it('2026-11-17 普通态菜单:常驻四项保持原菜单序,「显示更多」居末且带变暗类', () => {
    render(<TabStrip {...base} tabs={[]} activeUid={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
    const labels = screen.getAllByRole('menuitem').map((el) => el.textContent);
    expect(labels).toEqual(['Artifacts', 'Todos', 'Side chat', 'Browser', 'Show more']);
    expect(screen.getByRole('menuitem', { name: 'Show more' }).classList.contains('sx-menuitem-more')).toBe(true);
    // 点显示更多:常驻四项仍固定在前,其余八项按原序补在其后,末行文案转「收起」
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show more' }));
    const expanded = screen.getAllByRole('menuitem').map((el) => el.textContent);
    expect(expanded).toEqual(['Artifacts', 'Todos', 'Side chat', 'Browser', 'Review', 'Goal', 'Plans', 'Agent teams', 'Background commands', 'Subagents', 'Memory', 'Learned skills', 'Terminal', 'Show less']); // 2026-12-07 页签拆分:后台任务→后台命令+子智能体两页;2026-12-26:+ Goal(/goal 目标页签)
  });

  it('2026-12-28 「+」类型菜单按作用分组横线:常驻常用|审查与规划|智能体与后台|记忆与学习|终端,控制项独立一组', () => {
    render(<TabStrip {...base} tabs={[]} activeUid={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'new tab' }));
    const menu = screen.getByRole('menu', { name: 'new tab types' });
    const seq = (): string[] => [...menu.children].map((el) => (el.classList.contains('sx-menu-divider') ? '---' : el.textContent ?? ''));
    // 折叠态:常驻四项后横线隔开「显示更多」
    expect(seq()).toEqual(['Artifacts', 'Todos', 'Side chat', 'Browser', '---', 'Show more']);
    expect(menu.querySelectorAll('[role="separator"]').length).toBe(1);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show more' }));
    expect(seq()).toEqual([
      'Artifacts', 'Todos', 'Side chat', 'Browser',
      '---',
      'Review', 'Goal', 'Plans',
      '---',
      'Agent teams', 'Background commands', 'Subagents',
      '---',
      'Memory', 'Learned skills',
      '---',
      'Terminal',
      '---',
      'Show less',
    ]);
    expect(menu.querySelectorAll('.sx-menu-divider[role="separator"]').length).toBe(5);
  });

  it('+ 在滚区内跟末签;宽裕不钉 is-pinned', () => {
    let s = ensureSession({}, 's1', registryProbe());
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, registryProbe());
    render(<TabStrip {...base} tabs={s.s1.tabs} activeUid={s.s1.activeUid} />);
    const add = document.querySelector('.sx-strip-newtab');
    expect(add?.parentElement?.classList.contains('sx-tabstrip-scroll')).toBe(true);
    expect(add?.previousElementSibling?.classList.contains('sx-tab')).toBe(true);
    // jsdom 无真实布局宽,溢不出 → 不钉;真浏览器溢出才加 is-pinned
    expect(add?.classList.contains('is-pinned')).toBe(false);
  });

  it('快捷键:Alt+W 关活动,Ctrl+Alt+→/← 切换(2026-11-25 注册表轮:键面匹配走集中分发器——独立装配面同装,链路=分发器匹配→bus→本组件处理器)', () => {
    const handlers = { ...base };
    const uninstall = installShortcutDispatcher();
    render(<TabStrip {...handlers} tabs={[]} activeUid={null} />);
    fireEvent.keyDown(window, { key: 'w', altKey: true });
    expect(handlers.onCloseActive).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'ArrowRight', ctrlKey: true, altKey: true });
    expect(handlers.onCycle).toHaveBeenCalledWith(1);
    fireEvent.keyDown(window, { key: 'ArrowLeft', ctrlKey: true, altKey: true });
    expect(handlers.onCycle).toHaveBeenCalledWith(-1);
    uninstall();
  });

  it('页签条空白处是窗口拖拽面', () => {
    render(<TabStrip {...base} tabs={[]} activeUid={null} />);
    expect(document.querySelector('.sx-tabstrip')?.hasAttribute('data-drag-band')).toBe(true);
  });

  it('disabled 态:+ 与标签不可点', () => {
    const handlers = { ...base };
    render(<TabStrip {...handlers} tabs={[]} activeUid={null} disabled />);
    expect((screen.getByRole('button', { name: 'new tab' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('页签拖拽重排(2026-12-04 用户裁定「拖动排序要顺滑」:拖动让位共享 use-drag-sort 接线)', () => {
  const dt = (): DataTransfer => ({ setData: vi.fn(), effectAllowed: '', dropEffect: '' } as unknown as DataTransfer);
  const dragTabs = (): ReturnType<typeof ensureSession> => {
    let s = ensureSession({}, 's1', registryProbe());
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, registryProbe());
    s = openTab(s, 's1', 'file', { path: 'b.ts' }, registryProbe());
    s = openTab(s, 's1', 'file', { path: 'c.ts' }, registryProbe());
    return s;
  };

  it('dragstart→dragover 活移落点→drop 交 onReorder(空档处 dragend=取消不落)', () => {
    const handlers = { ...base, onReorder: vi.fn() };
    render(<TabStrip {...handlers} tabs={dragTabs().s1.tabs} activeUid="file:a.ts" />);
    const tabs = document.querySelectorAll('.sx-tab');
    fireEvent.dragStart(tabs[0]!, { dataTransfer: dt() });
    // dragover 邻位:让位态激活(项挂 inline 过渡)但未落
    fireEvent.dragOver(tabs[1]!, { dataTransfer: dt() });
    expect(handlers.onReorder).not.toHaveBeenCalled();
    expect((tabs[1] as HTMLElement).style.transition).toContain('transform');
    // dragover 移到第三签再 drop:A 落 C 位,由 onReorder(fromUid,toUid) 落数组
    fireEvent.dragOver(tabs[2]!, { dataTransfer: dt() });
    fireEvent.drop(tabs[2]!, { dataTransfer: dt() });
    expect(handlers.onReorder).toHaveBeenCalledWith('file:a.ts', 'file:c.ts');
    // dragend 落于 drop 后:态已清,不误触取消滑回
    fireEvent.dragEnd(tabs[2]!, { dataTransfer: dt() });
    expect(handlers.onReorder).toHaveBeenCalledTimes(1);
  });

  it('取消路径:dragstart 后未 drop 即 dragend(松手在条外)→ 不回调 onReorder', () => {
    const handlers = { ...base, onReorder: vi.fn() };
    render(<TabStrip {...handlers} tabs={dragTabs().s1.tabs} activeUid="file:a.ts" />);
    const tabs = document.querySelectorAll('.sx-tab');
    fireEvent.dragStart(tabs[0]!, { dataTransfer: dt() });
    fireEvent.dragOver(tabs[2]!, { dataTransfer: dt() });
    fireEvent.dragEnd(tabs[0]!, { dataTransfer: dt() });
    expect(handlers.onReorder).not.toHaveBeenCalled();
  });
});

describe('页签拖拽 drop 允许面(2026-12-04 用户报障「移动后又弹回」回归钉)', () => {
  const dt = (): DataTransfer => ({ setData: vi.fn(), effectAllowed: '', dropEffect: '' } as unknown as DataTransfer);

  it('让位预览中源签会滑到指针下方:松手命中滚区容器(源签/空隙同此)也按最后经过页签位落', () => {
    const handlers = { ...base, onReorder: vi.fn() };
    let s = ensureSession({}, 's1', registryProbe());
    s = openTab(s, 's1', 'file', { path: 'a.ts' }, registryProbe());
    s = openTab(s, 's1', 'file', { path: 'b.ts' }, registryProbe());
    s = openTab(s, 's1', 'file', { path: 'c.ts' }, registryProbe());
    render(<TabStrip {...handlers} tabs={s.s1.tabs} activeUid="file:a.ts" />);
    const tabs = document.querySelectorAll('.sx-tab');
    fireEvent.dragStart(tabs[0]!, { dataTransfer: dt() });
    fireEvent.dragOver(tabs[2]!, { dataTransfer: dt() });
    // drop 直接落在滚区容器(非页签自身):容器级放行+提交,不再退回取消
    fireEvent.drop(document.querySelector('.sx-tabstrip-scroll')!, { dataTransfer: dt() });
    expect(handlers.onReorder).toHaveBeenCalledWith('file:a.ts', 'file:c.ts');
  });
});
