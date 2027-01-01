import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { AUTH_RESTORED_EVENT, ProjectMenu } from './ProjectMenu';
import type { ProjectMenuConn } from './ProjectMenu';
import { stampSeen } from './project-menu-util';
import { SESSION_ARCHIVE_CHANGED_EVENT } from '../session-events';

/**
 * G14.9 launcher IA:会话只在 RECENTS 列(顶部主列表,空态「暂无最近会话」占位);
 * PROJECTS 分组=启动器(点击回欢迎页预选该项目,不再内联列会话);搜索面板项目行同语义。
 * 历史锚:本文件前身为 brief task-4 落盘(适配注记见 git),launcher 化后按新 IA 重写用例。
 */

/** stub conn:一项目组(p1, root 在场)+ 一历史组(p2, root 缺场) */
const FIXED_TS = 1_728_000_000_000; // 会话行时间戳钉值(夹具确定性——见 sessionsOf 注)

function makeConn(): ProjectMenuConn & { roots: string[] } {
  const sessionsOfRoots: string[] = [];
  const conn: ProjectMenuConn & { roots: string[] } = {
    roots: sessionsOfRoots,
    workspaces: vi.fn(async () => [
      { slug: 'p1', root: 'D:/w/p1', sessionCount: 1, mtime: Date.now() },
      { slug: 'p2', root: undefined, sessionCount: 1, mtime: Date.now() },
      { slug: 'p3-junk', root: 'C:/Temp/sunshinex/harness-x', sessionCount: 1, mtime: Date.now() },
      // 2026-12-25:已登记项目 0 会话仍保留左侧菜单（visibleWorkspaces 不按 sessionCount 滤除）——见首例断言
      { slug: 'p4-empty', root: 'C:/Temp/sunshinex/empty-proj', sessionCount: 0, mtime: Date.now() },
    ] as never),
    sessionsOf: async (root: string) => {
      sessionsOfRoots.push(root);
      // 时间戳钉常量:点击后的 loadWorkspaces 重拉会再次取 updatedAt——取 Date.now() 时重拉值
      // 新于 markSeen 时刻即未读点复现(同毫秒才通过,毫秒掷硬币抖动源)
      return [{ id: 'j1', firstUser: 'demo goal', updatedAt: FIXED_TS }] as never;
    },
    recentSessions: async () =>
      [{ id: 'j1', firstUser: 'demo goal', updatedAt: FIXED_TS, root: 'D:/w/p1', slug: 'p1' }] as never,
    dirpicker: async () => ({ path: 'D:/w', parent: 'D:', dirs: ['p1'] }),
    newSession: async (root: string, mode?: 'acceptEdits' | 'full-access') => ({ sessionId: `new-${root}${mode ? '-m' : ''}` }),
    // sunx P2 Task 6:模板清单桩(空清单=选择器隐藏态;ProjectMenuConn 新增面)
    sunxTemplates: vi.fn(async () => ({ entries: [], warnings: [] })),
    createWorkspace: vi.fn(async (body: { name?: string; path?: string }) => ({
      ok: true as const,
      root: body.path ?? `D:/MyWorkStation/sunshinex/${body.name ?? 'project'}`,
      slug: `p-${body.name ?? 'ext'}`,
    })),
    attach: async (sessionId: string) => ({ sessionId, root: 'D:/w/p1' }), // 无收编形态:原样回 id+根(收编面在 daemon 钉测)
    archiveSession: vi.fn(async () => undefined), // T6 行内归档落库面(重拉断言消费 workspaces spy)
    appPins: vi.fn(async () => ({ pins: [] })), // 置顶档(归档区/置顶组测试消费)
    saveAppPins: vi.fn(async () => undefined),
    appSeen: vi.fn(async () => ({ seen: {} })), // 已读档(2026-10-23 落底层)
    saveAppSeen: vi.fn(async () => undefined),
    hideWorkspace: vi.fn(async () => undefined), // 移除工作区(2026-10-23)
    renameWorkspace: vi.fn(async () => ({ ok: true as const })), // 显示名别名(公共项目组件 C2 组头重命名)
    archivedSessions: vi.fn(async () => [
      // 归档区(2026-10-21 侧栏 ArchiveSection)数据面:跨工作区聚合行
      { id: 'a1', slug: 'p1', root: 'D:/w/p1', title: '已归档会话', updatedAt: FIXED_TS, archivedAt: FIXED_TS },
    ]) as never,
    recentArtifacts: vi.fn(async () => ({ items: [] })) as never,
    deleteSession: vi.fn(async () => undefined), // 受控删除(归档区红删除确认面)
    gitBranches: async () => ({ current: '', branches: [] }),
    // sunx P2 Task 7:品性读写面桩(CharterDialog 弹窗链;ProjectMenuConn 新增面)
    sessionCharter: vi.fn(async () => ({ text: 'STUB CHARTER', charterRev: 1 })),
    editCharter: vi.fn(async () => ({ ok: true as const, charterRev: 2 })),
    // sunx P3 Task 3:域枚举桩(空列=无 sunx 会话;SUNX 过滤组数据源单点)
    sunxSessions: vi.fn(async () => [] as never),
    attachSunx: vi.fn(async (journalId: string) => ({ sessionId: `sx-live-${journalId}`, root: 'D:/w/p1' })),
    renameSession: vi.fn(async () => ({ ok: true as const, title: 'x' })),
  };
  return conn;
}

const open = vi.fn();

function renderMenu(conn: ProjectMenuConn, props?: Partial<Parameters<typeof ProjectMenu>[0]>) {
  return render(
    <ProjectMenu
      conn={conn}
      connState="online"
      activeSessionId=""
      activeRoot=""
      onOpenSession={open}
      onNewChat={() => {}}
      onComposeIn={() => {}}
      onOpenDirectory={() => {}}
      {...props}
    />,
  );
}

describe('ProjectMenu(G14.9 launcher IA:RECENTS 主列表 + 项目启动器)', () => {
  it('项目行=展开器(G14.32):点击展开组内会话列表(惰拉 sessionsOf);hover 钮=onComposeIn;root 缺场组禁用', async () => {
    const onComposeIn = vi.fn();
    const conn = makeConn();
    renderMenu(conn, { onComposeIn });
    expect(await screen.findByText('p1')).toBeTruthy();
    expect(screen.getByText('p2')).toBeTruthy();
    expect(screen.getByText('harness-x')).toBeTruthy(); // 行文案=root basename(G14.189 回退;count≥1 行照常入册)
    expect(screen.getByText('empty-proj')).toBeTruthy(); // 已登记项目 0 会话仍保留左侧菜单（显式删除工作区项目才移除）
    expect((document.querySelector('.sx-group-head:disabled') as HTMLButtonElement).disabled).toBe(true); // root 缺场组禁用(路径 tooltip 已退役,disabled 即缺场标记)
    // 组行点击=展开:惰拉 sessionsOf,组内会话行在场(组行/RECENTS 行/recents 去重前同文——取首个)
    fireEvent.click(await screen.findByText('p1'));
    // sunx P2 Task 7:SUNX 过滤组挂载即按根聚合(sessionsOf 每工作区一次)——惰拉断言改「含组根」
    await waitFor(() => expect(conn.roots).toContain('D:/w/p1'));
    expect((await screen.findAllByText('demo goal'))[0]).toBeTruthy();
    // 新对话入口移至行尾 hover 钮:点击才 onComposeIn
    fireEvent.click(screen.getByLabelText('new session in p1'));
    expect(onComposeIn).toHaveBeenCalledWith('D:/w/p1');
  });

  it('多组同开(2026-11-18 用户裁定「打开项目菜单不要自动关闭另一个项目的」):展开第二组不收第一组,单点收起只收自己', async () => {
    const conn = makeConn();
    conn.workspaces = vi.fn(async () => [
      { slug: 'p1', root: 'D:/w/p1', sessionCount: 1, mtime: Date.now() },
      { slug: 'p2', root: 'D:/w/p2', sessionCount: 1, mtime: Date.now() },
    ] as never);
    conn.sessionsOf = async (root: string) =>
      [{ id: root === 'D:/w/p1' ? 'j1' : 'j2', firstUser: root === 'D:/w/p1' ? 'goal one' : 'goal two', updatedAt: FIXED_TS }] as never;
    renderMenu(conn, { activeRoot: '' });
    await screen.findByText('p1');
    const head1 = document.querySelector('.workspace-toggle[data-root="D:/w/p1"]')!;
    const head2 = document.querySelector('.workspace-toggle[data-root="D:/w/p2"]')!;
    fireEvent.click(head1);
    await waitFor(() => expect(screen.getByText('goal one')).toBeDefined());
    // 展开第二组:第一组保持展开(手风琴语义退役)
    fireEvent.click(head2);
    await waitFor(() => expect(screen.getByText('goal two')).toBeDefined());
    expect(head1.getAttribute('aria-expanded')).toBe('true');
    expect(head2.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('goal one')).toBeDefined(); // 第一组会话行仍在场
    // 收起第一组:只收自己,第二组不动(折叠是 CSS 高度过渡,行仍在 DOM——断言 collapse 开合类)
    const collapseOf = (head: Element): Element => head.closest('.workspace-item')!.querySelector('.sx-collapse')!;
    expect(collapseOf(head1).className).toContain('open');
    fireEvent.click(head1);
    await waitFor(() => expect(head1.getAttribute('aria-expanded')).toBe('false'));
    expect(head2.getAttribute('aria-expanded')).toBe('true');
    expect(collapseOf(head1).className).not.toContain('open');
    expect(collapseOf(head2).className).toContain('open');
  });

  it('RECENTS 行=Attach 两步(newSession+attach)→ onOpenSession + 行 active + 未读点消失', async () => {
    const conn = makeConn();
    renderMenu(conn, { activeSessionId: 'new-D:/w/p1' });
    const row = await screen.findByText('demo goal');
    fireEvent.click(row);
    await waitFor(() => expect(open).toHaveBeenCalledWith('new-D:/w/p1', 'D:/w/p1', 'j1', undefined)); // journalId 随行 + 形态 kind(标准会话无形态)
    await waitFor(() => expect(row.closest('.sx-session-row')!.className).toContain('active'));
    // 未读点消失晚于 active 类一帧(markRead 异步回写)——裸断言在帧隙必抖(waitFor 钉)
    await waitFor(() => expect(row.closest('.sx-session-row')!.querySelector('.sx-session-dot.unseen')).toBeNull());
  });

  it('侧栏会话行双击打开改名弹窗(不打开会话);确认后调 renameSession 并刷新列表', async () => {
    const conn = makeConn();
    conn.recentSessions = vi.fn(async () => [
      { id: 'j1', firstUser: 'demo goal', updatedAt: FIXED_TS, root: 'D:/w/p1', slug: 'p1', liveSessionId: 'live-j1' },
    ] as never);
    const onOpenSession = vi.fn();
    renderMenu(conn, { onOpenSession });
    const row = await screen.findByText('demo goal');
    fireEvent.doubleClick(row);
    const dialog = await screen.findByRole('dialog', { name: 'Rename session' });
    expect(onOpenSession).not.toHaveBeenCalled();
    const input = within(dialog).getByLabelText('Session title') as HTMLInputElement;
    expect(input.value).toBe('demo goal');
    fireEvent.change(input, { target: { value: '新标题' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(conn.renameSession).toHaveBeenCalledWith('live-j1', '新标题'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename session' })).toBeNull());
    expect(onOpenSession).not.toHaveBeenCalled();
    await waitFor(() => expect(conn.recentSessions).toHaveBeenCalledTimes(2)); // mount + 改名后刷新
  });

  it('冷开过渡面(2026-12-02):冷点会话 attach 在途先发 onOpenPending(先切面后加载);失败上抛 onOpenFailed 且不打开', async () => {
    const conn = makeConn();
    let rejectAttach!: (e: unknown) => void;
    (conn as unknown as { attach: unknown }).attach = vi.fn(
      () => new Promise((_resolve, reject) => { rejectAttach = reject; }),
    );
    const onOpenPending = vi.fn();
    const onOpenFailed = vi.fn();
    const onOpenSession = vi.fn();
    renderMenu(conn, { onOpenPending, onOpenFailed, onOpenSession });
    fireEvent.click(await screen.findByText('demo goal'));
    // attach 未落定:宿主已收到「开始打开」(关抽屉+主区过渡面),会话尚未接位
    await waitFor(() => expect(onOpenPending).toHaveBeenCalledWith('j1', 'D:/w/p1'));
    expect(onOpenSession).not.toHaveBeenCalled();
    rejectAttach(new Error('attach boom'));
    await waitFor(() => expect(onOpenFailed).toHaveBeenCalled());
    expect(onOpenSession).not.toHaveBeenCalled(); // 失败不打开(宿主清面+toast)
    expect(document.querySelector('.home-error')).toBeNull(); // 侧栏不画红色报错文字
  });

  /** 2026-12-22 用户实测「不要在左侧菜单中显示任务红色报错文字」:动作/装载失败改走宿主 toast,
   *  侧栏 DOM 零红字错误行。 */
  it('工作区清单装载失败 → 走 onActionError toast,侧栏不画红字错误行', async () => {
    const conn = makeConn();
    (conn as unknown as { workspaces: unknown }).workspaces = vi.fn(async () => {
      throw new Error('/workspaces -> 500');
    });
    const onActionError = vi.fn();
    renderMenu(conn, { onActionError });
    await waitFor(() => expect(onActionError).toHaveBeenCalled());
    expect(document.querySelector('.home-error')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('「+ 添加工作区」:开「创建项目」弹窗(Task B1 公共化)→ 无桥回落内嵌 web 浏览 → 确认登记既有目录(只登记不建目录)', async () => {
    const conn = makeConn();
    const onComposeIn = vi.fn();
    renderMenu(conn, { onComposeIn });
    fireEvent.click(screen.getByRole('button', { name: 'add workspace' }));
    // 创建项目弹窗(Task B1):设备下拉/源文件夹三臂移入弹窗——原两段式 DirPicker 直选面退役
    await screen.findByRole('dialog', { name: 'Create project' });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a folder' }));
    // 无桥(测试无 window.sunshinex):内嵌 web 浏览(现行 dirpicker 数据源,桩回 D:/w)
    await waitFor(() => expect((screen.getByLabelText('Directory path') as HTMLInputElement).value).toBe('D:/w'));
    fireEvent.click(screen.getByRole('button', { name: /^(?:Choose folder|选择文件夹)$/ }));
    await waitFor(() => expect(screen.getByText('D:/w').className).toContain('dirpicker-path')); // 路径行回填
    fireEvent.click(screen.getByRole('button', { name: 'Create project' })); // footer 主钮=创建链
    // {path} 分支=登记既有目录,创建 body 不传 name(daemon 注册面不收,Task B1 核证);
    // 旧 {name} 建目录分支不再被 GUI 触达
    await waitFor(() => expect(conn.createWorkspace).toHaveBeenCalledWith({ path: 'D:/w' }));
    // 成功链:宿主重拉清单+回欢迎页预选该项目(行为对齐现行 createWorkspace 后回源)
    await waitFor(() => expect(onComposeIn).toHaveBeenCalledWith('D:/w'));
  });

  it('「+ 添加工作区」:桌面壳 IPC(假桥 pickFolder)→ 弹窗路径行回填 → 创建项目直登', async () => {
    const conn = makeConn();
    const onComposeIn = vi.fn();
    Object.defineProperty(window, 'sunshinex', { configurable: true, value: { pickFolder: async () => 'D:/w/p9' } });
    renderMenu(conn, { onComposeIn });
    fireEvent.click(screen.getByRole('button', { name: 'add workspace' }));
    await screen.findByRole('dialog', { name: 'Create project' });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a folder' }));
    await waitFor(() => expect(screen.getByText('D:/w/p9')).toBeDefined()); // 桥回全路径:路径行回填
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    await waitFor(() => expect(conn.createWorkspace).toHaveBeenCalledWith({ path: 'D:/w/p9' }));
    await waitFor(() => expect(onComposeIn).toHaveBeenCalledWith('D:/w/p9'));
    delete (window as { sunshinex?: unknown }).sunshinex;
  });
});

describe('ProjectMenu G10-C2 侧栏(分区头与 Recents 恒显)', () => {
  it('品牌行/新对话行/Recents·Projects 分区头在场;RECENTS 列出跨工作区最近会话', async () => {
    renderMenu(makeConn(), { activeRoot: '' });
    expect(screen.getByText('Sunshinex')).toBeDefined();
    expect(screen.getAllByRole('button', { name: 'new chat' }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Recents')).toBeDefined();
    expect(screen.getByText('Projects')).toBeDefined();
    expect(await screen.findAllByText('demo goal')).toHaveLength(1); // 唯一会话列表
  });

  it('New chat:回欢迎页开新对话(onNewChat)', async () => {
    const onNewChat = vi.fn();
    renderMenu(makeConn(), { activeRoot: '', onNewChat });
    await screen.findByText('p1'); // 挂载期异步装载落定(免 act 警告)
    const btn = screen.getAllByRole('button', { name: 'new chat' })[0] as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onNewChat).toHaveBeenCalledTimes(1);
  });

  it('搜索面板项目行:点击同样回欢迎页预选该项目(onComposeIn)', async () => {
    const onComposeIn = vi.fn();
    const conn = makeConn();
    renderMenu(conn, { onComposeIn });
    await screen.findByText('p1');
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    // 搜索面板在前、组行在后——按容器内按钮精确定位(避免组行同名文本歧义)
    const searchRow = Array.from(document.querySelectorAll('.sx-search-modal button')).find((b) => (b.textContent ?? '').startsWith('p1'));
    fireEvent.click(searchRow!);
    await waitFor(() => expect(onComposeIn).toHaveBeenCalledWith('D:/w/p1'));
  });

  it('聚合搜索:搜索框下分类条(不显示数量),切分类只留对应组;↑↓+Enter 直达会话(附接打开)', async () => {
    const conn = makeConn();
    const newSession = vi.spyOn(conn, 'newSession');
    const attach = vi.spyOn(conn, 'attach');
    renderMenu(conn, { onComposeIn: vi.fn() });
    await screen.findByText('p1');
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    // 会话聚合回包落定(项目 4 + 会话 3:可见工作区 p1/p2/harness-x/empty-proj——前两者等各一条同题会话)
    await waitFor(() => expect(screen.getAllByText('demo goal').length).toBeGreaterThanOrEqual(2));
    const tabs = screen.getAllByRole('tab');
    // 'SUNX'→'Sunx':批D2 rider 收口 sidebar.section.sunx en 臂(§4.2.1 品牌 en/zh 同改)
    expect(tabs.map((t) => t.textContent)).toEqual(['All', 'Projects', 'Sessions', 'Sunx', 'Actions']);
    // 分类过滤:只留项目/只留会话(分组头同步只剩对应一节)
    fireEvent.click(screen.getByRole('tab', { name: /Projects/ }));
    expect(document.querySelectorAll('.sx-search-row')).toHaveLength(4);
    expect(document.querySelector('.sx-search-modal-list')!.textContent).not.toContain('demo goal');
    fireEvent.click(screen.getByRole('tab', { name: /Sessions/ }));
    expect(document.querySelectorAll('.sx-search-row')).toHaveLength(3);
    expect(document.querySelector('.sx-search-modal-list')!.textContent).not.toContain('harness-x');
    // 键盘:全部=4 项目+3 会话;ArrowDown×4 落到第一条会话,Enter 附接打开(root 取会话行所属项目)
    fireEvent.click(screen.getByRole('tab', { name: /All/ }));
    const input = document.querySelector('.sx-search-modal input') as HTMLInputElement;
    expect(document.activeElement).toBe(input); // 分类点击后焦点回搜索框
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(newSession).toHaveBeenCalledWith('D:/w/p1'));
    await waitFor(() => expect(attach).toHaveBeenCalledWith(expect.any(String), 'j1'));
  });

  it('聚合搜索 SUNX/定时任务:分类直达;点击分别 attachSunx / 开任务页定位', async () => {
    const conn = makeConn();
    conn.sunxSessions = vi.fn(async () => [{ id: 'sx1', title: 'SUNX 测试', updatedAt: FIXED_TS, root: 'D:/w/p1' }] as never);
    conn.schedules = vi.fn(async () => ({
      now: FIXED_TS,
      defaultModel: 'm',
      jobs: [{ id: 'job1', name: '每日报告', prompt: '生成日报', root: 'D:/w/p1', enabled: true, ended: false, nextRunAt: FIXED_TS + 3_600_000 }],
    })) as never;
    const attachSunx = vi.spyOn(conn, 'attachSunx');
    const onOpenSchedule = vi.fn();
    renderMenu(conn, { onOpenSchedule });
    await screen.findByText('p1');
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    await waitFor(() => expect(document.querySelector('.sx-search-modal')!.textContent).toContain('SUNX 测试'));
    await waitFor(() => expect(document.querySelector('.sx-search-modal')!.textContent).toContain('每日报告'));
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['All', 'Projects', 'Sessions', 'Sunx', 'Scheduled', 'Actions']);
    // Sunx 分类:只留 sunx 行,点击走域直寻址重开
    fireEvent.click(screen.getByRole('tab', { name: 'Sunx' }));
    expect(document.querySelectorAll('.sx-search-modal .sx-search-row')).toHaveLength(1);
    fireEvent.click(document.querySelector('.sx-search-modal .sx-search-row')!);
    await waitFor(() => expect(attachSunx).toHaveBeenCalledWith('sx1'));
    // 重开搜索 → 定时任务分类 → 点击开任务页定位
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    await waitFor(() => expect(document.querySelector('.sx-search-modal')!.textContent).toContain('每日报告'));
    fireEvent.click(screen.getByRole('tab', { name: 'Scheduled' }));
    fireEvent.click(document.querySelector('.sx-search-modal .sx-search-row')!);
    expect(onOpenSchedule).toHaveBeenCalledWith('job1');
  });

  it('全局最近产物含未知扩展名/无扩展名路径时正常渲染(不因标签查询抛错白屏)', async () => {
    const conn = makeConn();
    conn.recentArtifacts = vi.fn(async () => ({
      items: [
        { kind: 'file', path: 'src/app.ts', source: 'tool', runSeq: 2, root: 'D:/w/p1', journalId: 'j1', updatedAt: FIXED_TS },
        { kind: 'file', path: 'Makefile', source: 'tool', runSeq: 1, root: 'D:/w/p1', journalId: 'j1', updatedAt: FIXED_TS },
      ],
    })) as never;
    renderMenu(conn, { onOpenArtifact: vi.fn() });
    await screen.findByText('p1');
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    await waitFor(() => expect(document.querySelector('.sx-search-modal')!.textContent).toContain('app.ts'));
    const modal = document.querySelector('.sx-search-modal')!;
    expect(modal.textContent).toContain('Makefile');
    expect(modal.textContent).toContain('File · TS');
  });

  it('聚合搜索全局最近产物:分类直达、点击回调 onOpenArtifact 并收口', async () => {
    const conn = makeConn();
    const row = {
      kind: 'file' as const,
      path: 'docs/report.md',
      source: 'tool' as const,
      runSeq: 7,
      endedTs: FIXED_TS,
      root: 'D:/w/p1',
      journalId: 'j9',
      sessionTitle: '报告会话',
      updatedAt: FIXED_TS,
    };
    conn.recentArtifacts = vi.fn(async () => ({ items: [row] })) as never;
    const onOpenArtifact = vi.fn();
    renderMenu(conn, { onOpenArtifact });
    await screen.findByText('p1');
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    await waitFor(() => expect(document.querySelector('.sx-search-modal')!.textContent).toContain('report.md'));
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'All', 'Projects', 'Sessions', 'Sunx', 'Artifacts', 'Actions',
    ]);
    fireEvent.click(screen.getByRole('tab', { name: 'Artifacts' }));
    const rows = document.querySelectorAll('.sx-search-modal .sx-search-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('report.md');
    expect(rows[0]!.getAttribute('data-tip')).toContain('docs/report.md');
    expect(rows[0]!.getAttribute('data-tip')).toContain('报告会话');
    fireEvent.click(rows[0]!);
    expect(onOpenArtifact).toHaveBeenCalledWith(row);
    await waitFor(() => expect(document.querySelector('.sx-search-modal')).toBeNull());
    // 搜索过滤:按产物路径可命中,无命中显示空态
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    const input = document.querySelector('.sx-search-modal input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'report.md' } });
    await waitFor(() => expect(document.querySelector('.sx-search-modal')!.textContent).toContain('report.md'));
    fireEvent.change(input, { target: { value: 'zzz-no-hit' } });
    await waitFor(() => expect(document.querySelector('.sx-search-modal')!.textContent).toContain('No matching artifacts'));
  });

  it('聚合搜索设置项与操作:搜「外观」直达设置行,搜「切换侧栏」执行操作', async () => {
    const conn = makeConn();
    const onOpenSettingsItem = vi.fn();
    const run = vi.fn();
    renderMenu(conn, {
      onOpenSettingsItem,
      searchActions: [{ id: 'toggle-sidebar', key: 'app.search.toggleSidePanel', run }],
    });
    await screen.findByText('p1');
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    const input = document.querySelector('.sx-search-modal input') as HTMLInputElement;
    // 搜说明词「主题配色」=desc 索引面(行显形=label 界面主题,desc 走 data-tip)
    fireEvent.change(input, { target: { value: '主题配色' } });
    await waitFor(() => expect(document.querySelector('.sx-search-modal')!.textContent).toContain('Interface theme'));
    const settingRow = Array.from(document.querySelectorAll('.sx-search-modal .sx-search-row')).find((b) => (b.textContent ?? '').includes('Interface theme'));
    fireEvent.click(settingRow!);
    expect(onOpenSettingsItem).toHaveBeenCalledWith('general', 'theme');
    // 重开搜索:操作分类直达执行
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    const input2 = document.querySelector('.sx-search-modal input') as HTMLInputElement;
    fireEvent.change(input2, { target: { value: '切换侧栏' } });
    await waitFor(() => expect(document.querySelector('.sx-search-modal')!.textContent).toContain('Toggle side panel'));
    const actionRow = Array.from(document.querySelectorAll('.sx-search-modal .sx-search-row')).find((b) => (b.textContent ?? '').includes('Toggle side panel'));
    fireEvent.click(actionRow!);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('搜索弹窗运行环落行内状态槽;后台会话完成(recentVersion bump)后搜索与侧栏同步消环', async () => {
    const css = readFileSync(resolve(__dirname, '../app.css'), 'utf8');
    const ruleAt = css.indexOf('.sx-search-row > .sx-session-dot {');
    expect(ruleAt).toBeGreaterThan(-1);
    const ruleBody = css.slice(css.indexOf('{', ruleAt) + 1, css.indexOf('}', ruleAt));
    expect(ruleBody).toContain('position: static');
    expect(ruleBody).toContain('width: 12px');

    const conn = makeConn();
    let running = true;
    const row = () => ({ id: 'j1', title: '后台运行', updatedAt: FIXED_TS, ...(running ? { liveSessionId: 'live-1' } : {}) });
    conn.sessionsOf = vi.fn(async () => [row()] as never);
    conn.recentSessions = vi.fn(async () => [{ ...row(), root: 'D:/w/p1', slug: 'p1' }] as never);
    const menu = (recentVersion: number) => (
      <ProjectMenu
        conn={conn}
        connState="online"
        activeSessionId=""
        activeRoot=""
        recentVersion={recentVersion}
        onOpenSession={open}
        onNewChat={() => {}}
        onComposeIn={() => {}}
        onOpenDirectory={() => {}}
      />
    );
    const view = render(menu(0));
    await waitFor(() => expect(document.querySelector('.sx-session-row .sx-session-dot.running')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    // 运行环是搜索行直接子元素(不是绝对定位槽浮到弹窗左侧)
    await waitFor(() => expect(document.querySelector('.sx-search-row > .sx-session-dot.running')).not.toBeNull());
    running = false;
    view.rerender(menu(1));
    await waitFor(() => expect(document.querySelector('.sx-search-modal .sx-session-dot.running')).toBeNull());
    fireEvent.click(document.querySelector('.modal-overlay')!);
    await waitFor(() => expect(document.querySelector('.sx-search-modal')).toBeNull());
    await waitFor(() => expect(document.querySelector('.sx-session-row .sx-session-dot.running')).toBeNull());
  });

  it('SUNX 组运行环随 recentVersion bump 即时重拉(完成会话不残留转圈,不等 4s 轮询)', async () => {
    const conn = makeConn();
    let running = true;
    conn.sunxSessions = vi.fn(async () => [
      { id: 'sx1', title: 'SUNX 后台', updatedAt: FIXED_TS, kind: 'sunx', root: 'D:/w/p1', ...(running ? { liveSessionId: 'sx-live' } : {}) },
    ] as never);
    const menu = (recentVersion: number) => (
      <ProjectMenu
        conn={conn}
        connState="online"
        activeSessionId=""
        activeRoot=""
        recentVersion={recentVersion}
        onOpenSession={open}
        onNewChat={() => {}}
        onComposeIn={() => {}}
        onOpenDirectory={() => {}}
      />
    );
    const view = render(menu(0));
    await waitFor(() => expect(document.querySelector('.sx-session-row .sx-session-dot.running')).not.toBeNull());
    const callsBefore = (conn.sunxSessions as ReturnType<typeof vi.fn>).mock.calls.length;
    running = false;
    view.rerender(menu(1));
    await waitFor(() => expect((conn.sunxSessions as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(callsBefore));
    await waitFor(() => expect(document.querySelector('.sx-session-row .sx-session-dot.running')).toBeNull());
  });
});

describe('ProjectMenu G14.115 RECENTS 分页显形(默认 10 条,步进 5,无收起,折叠复位)', () => {
  it('默认只示 10 条+尾行「Show more」;每次 +5 可连点至全量;去掉「Collapse」;分区头折叠再展开回默认', async () => {
    const conn = makeConn();
    conn.recentSessions = async () =>
      Array.from({ length: 25 }, (_, i) => ({
        id: `j${i}`, firstUser: `session ${i}`, updatedAt: Date.now() - i * 1000, root: 'D:/w/p1', slug: 'p1',
      })) as never;
    renderMenu(conn, { activeRoot: '' });
    await waitFor(() => expect(screen.getByText('session 0')).toBeDefined());
    expect(screen.queryByText('session 10')).toBeNull(); // 默认只示 10
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('session 14')).toBeDefined();
    expect(screen.queryByText('session 15')).toBeNull(); // 每次步进 5
    // 主动折叠最近会话:已展开的 5 条随之收起,再展开回默认 10 条
    fireEvent.click(screen.getByRole('button', { name: 'Recents' }));
    fireEvent.click(screen.getByRole('button', { name: 'Recents' }));
    expect(screen.getByText('session 9')).toBeDefined();
    expect(screen.queryByText('session 10')).toBeNull();
    // 多次点击显示更多直到全量
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('session 24')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Collapse' })).toBeNull(); // 收起已退役
  });

  it('会话数 ≤ 10:无分页尾行(Show more 不示;Collapse 永不示)', async () => {
    const conn = makeConn();
    conn.recentSessions = async () =>
      Array.from({ length: 10 }, (_, i) => ({
        id: `k${i}`, firstUser: `few ${i}`, updatedAt: Date.now() - i * 1000, root: 'D:/w/p1', slug: 'p1',
      })) as never;
    renderMenu(conn, { activeRoot: '' });
    await waitFor(() => expect(screen.getByText('few 0')).toBeDefined());
    expect(screen.getByText('few 9')).toBeDefined(); // 全量在场
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Collapse' })).toBeNull();
  });
});

describe('ProjectMenu T6 侧栏行归档钮(确认 morph)+ 组头归档入口', () => {
  it('RECENTS 行 hover 归档钮:点击 morph 行内「确认」且 stopPropagation 不触发行 attach;确认→archiveSession(j1,true)+列表重拉(计数/Recents)', async () => {
    const conn = makeConn();
    renderMenu(conn);
    await screen.findByText('demo goal');
    const opensBefore = open.mock.calls.length;
    const rootsAtMount = conn.roots.length; // sunx P2 Task 7:SUNX 过滤组挂载即按根聚合(基线截取)
    // 归档钮点击:morph 为「确认」,不触发 attach 两步(stopPropagation)
    fireEvent.click(screen.getByRole('button', { name: 'Archive j1' }));
    expect(screen.queryByRole('button', { name: 'Archive j1' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Confirm archive j1' })).toBeDefined();
    fireEvent.mouseDown(document.body); // 行外点击:取消确认(用户裁定),还原归档钮
    expect(screen.getByRole('button', { name: 'Archive j1' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Confirm archive j1' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Archive j1' }));
    expect(screen.getByRole('button', { name: 'Confirm archive j1' })).toBeDefined();
    expect(open.mock.calls.length).toBe(opensBefore);
    expect(conn.roots.length).toBe(rootsAtMount); // 无新 sessionsOf 拉(未展开组;attach 未发生)
    // 确认点击:落库 archived=true + 重拉(workspaces=计数/Recents;SUNX 过滤组随 rows 换引用
    // 同拍重拉=新设计,attach 触发的 sessionsOf 仍为零——归档路径断言以 archiveSession 为准)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm archive j1' }));
    await waitFor(() => expect(conn.archiveSession).toHaveBeenCalledWith('j1', true));
    await waitFor(() => expect(conn.workspaces).toHaveBeenCalledTimes(2)); // 挂载 1 次 + 落库后重拉
    expect(open.mock.calls.length).toBe(opensBefore);
  });

  it('组头目录钮(2026-10-27 常驻裁定):root 在场即渲染(零会话点击即建席),点击上抛 onOpenDirectory(root);缺 root 不渲染', async () => {
    const onOpenDirectory = vi.fn();
    renderMenu(makeConn(), { onOpenDirectory });
    await screen.findByText('p1');
    // p1:root+1 会话 → 钮在,点击上抛 root
    fireEvent.click(screen.getByRole('button', { name: 'open directory p1' }));
    expect(onOpenDirectory).toHaveBeenCalledWith('D:/w/p1');
    // 2026-10-27 常驻裁定:root 在场 → 钮照渲染(点击即建席开树视图;0 会话行已随裁定③整体滤除)
    expect(screen.getByRole('button', { name: 'open directory p3-junk' })).toBeDefined();
    // p2:root 缺场(历史档) → 钮不渲染
    expect(screen.queryByRole('button', { name: 'open directory p2' })).toBeNull();
  });

  it('组头 ⋯→移除项目(2026-10-23 裁定+2026-12-08 二选弹窗):菜单项开 ModalShell,确认(默认仅移除)调 hideWorkspace(slug,false) 且清单重拉', async () => {
    const conn = makeConn();
    renderMenu(conn);
    await screen.findByText('demo goal');
    // slug-only 历史行同样可移除(⋯ 不设 root 门槛)
    fireEvent.click(screen.getByRole('button', { name: 'workspace actions p2' }));
    fireEvent.click(screen.getByText('Remove project')); // 菜单项更名(4ca78017:删除项对齐「编辑工作区项目」语序)
    // 二选弹窗(fee191f7 ⑤):默认仅移除(数据保留)——确认钮「Remove only」落库
    fireEvent.click(await screen.findByRole('button', { name: 'Remove only' }));
    await waitFor(() => expect(conn.hideWorkspace).toHaveBeenCalledWith('p2', false));
    await waitFor(() => expect(conn.workspaces).toHaveBeenCalledTimes(2)); // 挂载 1 + 移除后重拉
  });

  it('移除弹窗二选整卡：默认仅移除说明保留文件夹/会话/下拉可用；选永久删除后按钮转红并调 hideWorkspace(slug,true)', async () => {
    const conn = makeConn();
    renderMenu(conn);
    await screen.findByText('demo goal');
    fireEvent.click(screen.getByRole('button', { name: 'workspace actions p2' }));
    fireEvent.click(screen.getByText('Remove project'));
    const dialog = await screen.findByRole('dialog', { name: 'Remove project' });
    const keepOnly = within(dialog).getByRole('radio', { name: /Hides the project from the left project list/ });
    const deleteAll = within(dialog).getByRole('radio', { name: /permanently deletes every session/ });
    expect((keepOnly as HTMLInputElement).checked).toBe(true);
    expect((deleteAll as HTMLInputElement).checked).toBe(false);
    expect(within(dialog).getByText(/project folder and all sessions are kept/)).toBeDefined();
    expect(within(dialog).getByText(/The project folder itself is untouched/)).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Remove only' })).toBeDefined();

    fireEvent.click(deleteAll);
    expect((deleteAll as HTMLInputElement).checked).toBe(true);
    const dangerBtn = within(dialog).getByRole('button', { name: 'Remove and delete sessions' });
    expect(dangerBtn.className).toContain('sx-danger-solid');
    fireEvent.click(dangerBtn);
    await waitFor(() => expect(conn.hideWorkspace).toHaveBeenCalledWith('p2', true));
  });

  it('组头 ⋯→重命名(公共项目组件 C2):菜单项开 use-rename-workspace 单点弹窗(预填 basename),保存 renameWorkspace(slug,name) 且清单重拉', async () => {
    const conn = makeConn();
    renderMenu(conn);
    await screen.findByText('demo goal');
    // 重命名项与移除项同菜单(SessionRowMenu);项序=重命名在前(C2 新增)
    fireEvent.click(screen.getByRole('button', { name: 'workspace actions p1' }));
    fireEvent.click(screen.getByText('Edit workspace project'));
    const dialog = await screen.findByRole('dialog', { name: 'Edit project' });
    const input = within(dialog).getByLabelText('Project name') as HTMLInputElement;
    expect(input.value).toBe('p1'); // 预填=wsName(无别名回 basename)
    fireEvent.change(input, { target: { value: '仓库管家' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(conn.renameWorkspace).toHaveBeenCalledWith('p1', '仓库管家'));
    await waitFor(() => expect(conn.workspaces).toHaveBeenCalledTimes(2)); // 成功重拉(组头即时同名)
    expect(screen.queryByRole('dialog', { name: 'Edit project' })).toBeNull(); // 成功即关
  });

  it('归档层入口:点组头归档钮→下侧整替为归档列表(覆盖项目/最近会话,组头换「归档会话」+X);点 X 退出还原', async () => {
    const conn = makeConn();
    renderMenu(conn);
    await screen.findByText('demo goal');
    expect(screen.queryByRole('button', { name: 'exit archive' })).toBeNull(); // 非归档层无 X
    fireEvent.click(screen.getByRole('button', { name: 'archived sessions' }));
    await waitFor(() => expect(conn.archivedSessions).toHaveBeenCalledTimes(2)); // 挂载预取 1(置顶组滤除已归档钉需归档集)+ 开层重拉 1
    // 整替面:归档行在场;项目组行与最近会话区消失;组头 X 在场
    const list = screen.getByRole('list', { name: 'archived sessions' });
    expect(within(list).getByText('已归档会话')).toBeDefined(); // 行标题(无题回落 id)
    expect(within(list).getAllByText('p1').length).toBeGreaterThan(0); // 来源项目 slug 标注
    expect(screen.queryByText('demo goal')).toBeNull(); // 项目组行被覆盖
    expect(screen.queryByText('暂无最近会话')).toBeNull(); // Recents 区被覆盖
    expect(screen.getByRole('button', { name: 'exit archive' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'archived sessions' })).toBeNull(); // 归档/新增图标退役
    expect(screen.queryByRole('button', { name: 'add workspace' })).toBeNull();
    // X 退出:恢复项目/最近会话显示
    fireEvent.click(screen.getByRole('button', { name: 'exit archive' }));
    await screen.findByText('demo goal');
    expect(screen.queryByRole('list', { name: 'archived sessions' })).toBeNull();
    expect(screen.getByRole('button', { name: 'archived sessions' })).toBeDefined();
  });

  it('归档层删除末会话后重拉已开项目组与工作区清单:项目仍保留左侧菜单(sessionCount 0),会话行出列', async () => {
    const conn = makeConn();
    let deleted = false;
    conn.workspaces = vi.fn(async () => (deleted ? [{ slug: 'p1', root: 'D:/w/p1', sessionCount: 0, mtime: Date.now() }] : [{ slug: 'p1', root: 'D:/w/p1', sessionCount: 1, mtime: Date.now() }]) as never);
    conn.sessionsOf = vi.fn(async () => (deleted ? [] : [{ id: 'j1', firstUser: 'demo goal', updatedAt: FIXED_TS }]) as never);
    conn.recentSessions = vi.fn(async () => (deleted ? [] : [{ id: 'j1', firstUser: 'demo goal', updatedAt: FIXED_TS, root: 'D:/w/p1', slug: 'p1' }]) as never);
    conn.archivedSessions = vi.fn(async () => (deleted ? [] : [{ id: 'a1', slug: 'p1', root: 'D:/w/p1', title: '已归档会话', updatedAt: FIXED_TS, archivedAt: FIXED_TS }]) as never);
    conn.deleteSession = vi.fn(async () => { deleted = true; });
    renderMenu(conn, { activeRoot: 'D:/w/p1' }); // activeRoot 自动展开项目组（openSlugs 含 p1）
    expect(await screen.findByText('p1')).toBeDefined();
    await waitFor(() => expect(conn.sessionsOf).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'archived sessions' }));
    const list = await screen.findByRole('list', { name: 'archived sessions' });
    fireEvent.click(within(list).getByRole('button', { name: 'Delete a1' }));
    fireEvent.click(within(list).getByRole('button', { name: 'Confirm delete a1' }));
    await waitFor(() => expect(conn.deleteSession).toHaveBeenCalledWith('a1'));
    await waitFor(() => expect((conn.sessionsOf as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(1)); // reloadOpenGroups 同步重拉已开组
    fireEvent.click(screen.getByRole('button', { name: 'exit archive' }));
    await waitFor(() => expect(screen.getByText('p1')).toBeDefined()); // 项目夹/左侧菜单保留（仅显式删除工作区项目才移除）
    await waitFor(() => expect(screen.queryByText('demo goal')).toBeNull()); // 会话行已随重拉出列
  });

  it('项目组头 ⋯ 增加「删除工作区项目」：弹窗引用检查通过后调 deleteWorkspace 并重拉清单', async () => {
    const conn = makeConn();
    conn.workspaceRefs = vi.fn(async () => ({ sessions: { count: 0, items: [] }, channels: [] }));
    conn.deleteWorkspace = vi.fn(async () => ({ ok: true as const }));
    renderMenu(conn);
    expect(await screen.findByText('p1')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'workspace actions p1' }));
    fireEvent.click(await screen.findByText('Delete workspace project'));
    const dialog = await screen.findByRole('dialog', { name: 'Delete workspace project' });
    await waitFor(() => expect(within(dialog).getByText('No sessions in this project.')).toBeDefined());
    const before = (conn.workspaces as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete workspace project' }));
    await waitFor(() => expect(conn.deleteWorkspace).toHaveBeenCalledWith('p1'));
    await waitFor(() => expect((conn.workspaces as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(before)); // onRemoved 重拉清单
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete workspace project' })).toBeNull());
  });

  it('归档层行点击:经 attachJournal 同链打开(onOpenSession 收 new-<root> + journalId 随行)', async () => {
    const conn = makeConn();
    renderMenu(conn);
    await screen.findByText('demo goal');
    fireEvent.click(screen.getByRole('button', { name: 'archived sessions' }));
    const opensBefore = open.mock.calls.length;
    const list = await screen.findByRole('list', { name: 'archived sessions' });
    fireEvent.click(within(list).getByText('已归档会话'));
    await waitFor(() => expect(open).toHaveBeenCalledWith('new-D:/w/p1', 'D:/w/p1', 'a1', undefined));
    expect(open.mock.calls.length).toBe(opensBefore + 1);
  });
});

describe('ProjectMenu 新建 Sunx 入口(sunx P1 Task 6;2026-11-15 提为顶部快捷区行):创建弹窗链', () => {
  /** 双语容忍正解(D37 家族):测试环境钉 en,单语 zh 钉必脆——双语 regex(元字符转义) */
  const bi = (en: string, zh: string): RegExp =>
    new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

  it('「new sunx」钮开弹窗;提交三元组 newSession(root,...,{kind:"sunx",name}) → onOpenSession 直开新会话(不走欢迎页)且弹窗收', async () => {
    const conn = makeConn();
    conn.newSession = vi.fn(async () => ({ sessionId: 'sx-1' }));
    renderMenu(conn, { onOpenSession: open });
    await screen.findByText('demo goal');
    // 顶部快捷区行在场(可见文字自说明,无 data-tip;与「new default chat」判重)
    const btn = screen.getByRole('button', { name: 'new sunx' });
    expect(btn.textContent).toContain('New Sunx');
    fireEvent.click(btn);
    expect(await screen.findByRole('dialog', { name: 'New Sunx' })).toBeDefined();
    // 缺省锚:工作区清单(p1/p2/harness-x)无 sunshinex-default 行 → 字面 'default'
    expect(screen.getByText(/^(?:Default workspace|默认工作区)$/)).toBeDefined(); // hook 锚字面 'default' 显示名
    fireEvent.change(screen.getByLabelText(bi('Name', '名称')), { target: { value: '编排者' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    await waitFor(() => expect(conn.newSession).toHaveBeenCalledWith('default', undefined, undefined, undefined, { kind: 'sunx', name: '编排者' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('sx-1', 'default', undefined, 'sunx')); // 既有 openSession 链路 + 形态 kind
    expect(screen.queryByRole('dialog', { name: 'New Sunx' })).toBeNull(); // 关弹窗
  });
});

describe('ProjectMenu SUNX 过滤组(sunx P2 Task 7;P3 Task 3 数据源改向;2026-11-15 平铺改版):域枚举聚合+平铺单列+attachSunx 链+看板钮', () => {
  /** sunx 会话桩 conn:两工作区各一 sunx 行(GET /sunx/sessions 域枚举;行携出生 meta root)+空 RECENTS(聚焦过滤组) */
  function makeSunxConn(): ProjectMenuConn & { roots: string[] } {
    const conn = makeConn();
    conn.sunxSessions = vi.fn(async () =>
      [
        { id: 'sx-j1', firstUser: '编排一', updatedAt: 5, kind: 'sunx', root: 'D:/w/p1' },
        { id: 'sx-j3', firstUser: '编排三', updatedAt: 3, kind: 'sunx', root: 'D:/w/p2' },
      ] as never,
    );
    conn.recentSessions = vi.fn(async () => [] as never);
    return conn as ProjectMenuConn & { roots: string[] };
  }

  it('组聚合:两工作区各一 sunx 小节(数据源=sunxSessions,不再逐根 sessionsOf);全空=常驻组头+空态行', async () => {
    const conn = makeSunxConn();
    const first = renderMenu(conn);
    expect(await screen.findByText('Sunx')).toBeDefined(); // 组头=sidebar.section.sunx(批D2 rider en 臂 'SUNX'→'Sunx',§4.2.1 en/zh 同文)
    const list = first.container.querySelector('ul[aria-label="sunx sessions"]')!;
    expect(list.textContent).toContain('编排一');
    expect(list.textContent).toContain('编排三');
    // 平铺改版锚:零工作区分节头(sx-sunx-ws 退役)、零 Sunx 徽标
    expect(first.container.querySelector('.sx-sunx-ws')).toBeNull();
    expect(first.container.querySelectorAll('.sx-sunx-badge').length).toBe(0);
    // 数据源改向锚:挂载即拉域枚举(workspaces 回源 rows 换引用重拉同拍既有节奏),且不逐工作区
    // sessionsOf(sessionsOf 只在组展开惰拉)
    await waitFor(() => expect(conn.sunxSessions).toHaveBeenCalled());
    expect(conn.roots.length).toBe(0); // 零 sessionsOf 调用(域枚举替位)
    // 空态引导行(2026-12-06 用户裁定终版):伪默认群组行退役,全空列 → 组头恒显+「暂无群组」引导行
    first.unmount();
    const conn2 = makeConn(); // sunxSessions 空列桩
    const second = renderMenu(conn2);
    await second.findByText('demo goal');
    const emptyList = second.container.querySelector('ul[aria-label="sunx sessions"]');
    expect(emptyList).not.toBeNull(); // 列表壳常驻
    expect(emptyList!.querySelector('.workspace-item')).toBeNull(); // 伪「默认群组」行不出
    expect(emptyList!.querySelector('.no-sessions')?.textContent).toContain('No groups yet'); // 整段引导行(本文件不钉 zh)
  });

  it('条目点击=attachSunx 链(journalId 寻址重开,不再 newSession(root)+attach)→ onOpenSession', async () => {
    const conn = makeSunxConn();
    renderMenu(conn, { onOpenSession: open });
    fireEvent.click(await screen.findByText('编排一'));
    await waitFor(() => expect(conn.attachSunx).toHaveBeenCalledWith('sx-j1'));
    await waitFor(() => expect(open).toHaveBeenCalledWith('sx-live-sx-j1', 'D:/w/p1', 'sx-j1', 'sunx')); // journalId 随行 + 形态 kind
  });

  it('SUNX 行双击打开「编辑 Sunx」弹窗;保存走 renameSession/editCharter 端点并刷新', async () => {
    const conn = makeSunxConn();
    conn.sunxSessions = vi.fn(async () => [
      { id: 'sx-j1', title: '编排一', updatedAt: 5, kind: 'sunx', root: 'D:/w/p1', liveSessionId: 's-live-1' },
    ] as never);
    conn.sessionCharter = vi.fn(async () => ({ text: '出生品性', charterRev: 1 }));
    const onOpenSession = vi.fn();
    renderMenu(conn, { onOpenSession });
    fireEvent.doubleClick(await screen.findByText('编排一'));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Sunx' });
    expect(onOpenSession).not.toHaveBeenCalled();
    await waitFor(() => expect((within(dialog).getByLabelText('Charter') as HTMLTextAreaElement).value).toBe('出生品性'));
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: '编排改名' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(conn.renameSession).toHaveBeenCalledWith('s-live-1', '编排改名'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit Sunx' })).toBeNull());
    expect(onOpenSession).not.toHaveBeenCalled();
  });

  it('SUNX 组头看板入口退役（2026-11-27）：不再渲染 sunx board 钮（面板收敛到群聊顶栏）', async () => {
    const second = renderMenu(makeSunxConn());
    await second.findByText('Sunx');
    expect(second.queryByRole('button', { name: 'sunx board' })).toBeNull();
  });

  it('会话行 ⋯「会话操作」入口退役(2026-11-15 用户裁定):sunx 行零行菜单钮——编辑 Sunx 唯一入口=顶栏菜单', async () => {
    const conn = makeSunxConn();
    conn.sunxSessions = vi.fn(async () =>
      [
        { id: 'sx-j1', firstUser: '编排一', updatedAt: 5, kind: 'sunx', root: 'D:/w/p1', liveSessionId: 's-live-1' },
        { id: 'sx-j3', firstUser: '编排三', updatedAt: 3, kind: 'sunx', root: 'D:/w/p2' },
      ] as never,
    );
    renderMenu(conn);
    await screen.findByText('Sunx');
    expect(screen.queryByRole('button', { name: 'session actions sx-j1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'session actions sx-j3' })).toBeNull();
  });

  it('「定时任务」入口在「新建 Sunx」下方,点击回调 onOpenSchedules(scheduled-tasks Task 11)', async () => {
    const onOpenSchedules = vi.fn();
    const first = renderMenu(makeConn(), { onOpenSchedules });
    await first.findByText('demo goal'); // 等挂载期异步装载落定(免 act 警告)
    const scheduled = screen.getByRole('button', { name: 'scheduled tasks' });
    // 入口序:「新对话」→「新建 Sunx」→「定时任务」→「搜索」
    const labels = Array.from(document.querySelectorAll('.sx-new-chat')).map((b) => b.getAttribute('aria-label'));
    expect(labels.indexOf('scheduled tasks')).toBe(labels.indexOf('new sunx') + 1);
    expect(labels.indexOf('search')).toBe(labels.indexOf('scheduled tasks') + 1);
    fireEvent.click(scheduled);
    expect(onOpenSchedules).toHaveBeenCalledTimes(1);
    // 未接线不渲染(独立装配面免产死钮)
    first.unmount();
    const second = renderMenu(makeConn());
    await second.findByText('demo goal');
    expect(second.queryByRole('button', { name: 'scheduled tasks' })).toBeNull();
  });

  it('定时任务执行会话：相对时间左侧挂钟面图标；普通会话不挂', async () => {
    const conn = makeConn();
    conn.recentSessions = (async () => [
      { id: 'j1', firstUser: '定时巡检', updatedAt: FIXED_TS, root: 'D:/w/p1', slug: 'p1', scheduled: true },
      { id: 'j2', firstUser: '手工会话', updatedAt: FIXED_TS - 1000, root: 'D:/w/p1', slug: 'p1' },
    ]) as never;
    renderMenu(conn);
    await screen.findByText('定时巡检');
    const rows = Array.from(document.querySelectorAll('.sx-session-row'));
    const of = (text: string): Element => rows.find((r) => r.textContent?.includes(text))!;
    const sched = of('定时巡检');
    const plain = of('手工会话');
    expect(sched.querySelector('.session-meta .session-sched-icon')).not.toBeNull();
    expect(plain.querySelector('.session-sched-icon')).toBeNull();
  });

  it('归档联动即时缝(2026-11-24 顶栏归档生效):SESSION_ARCHIVE_CHANGED_EVENT 重拉域枚举,归档行即出组', async () => {
    // 顶栏 ⋯「归档 Sunx」等外部发起面不走侧栏 archiveRow 的显式重拉链;rows 浅等守卫下
    // workspaces 内容未变不换引用=useMenuSunx 恒旧。archiveSession 成功广播事件 → 本菜单
    // 监听 bump 域 nonce,归档行即时离开 SUNX 分组(并在归档层凭同源行集现身)
    const conn = makeSunxConn();
    renderMenu(conn);
    expect(await screen.findByText('编排一')).toBeDefined();
    expect(screen.getByText('编排三')).toBeDefined();
    conn.sunxSessions = vi.fn(async () =>
      [{ id: 'sx-j3', firstUser: '编排三', updatedAt: 3, kind: 'sunx', root: 'D:/w/p2' }] as never,
    );
    act(() => {
      window.dispatchEvent(new CustomEvent(SESSION_ARCHIVE_CHANGED_EVENT, { detail: { id: 'sx-j1', archived: true } }));
    });
    await waitFor(() => expect(screen.queryByText('编排一')).toBeNull());
    expect(screen.getByText('编排三')).toBeDefined(); // 未归档行原样
  });

  it('归档 SUNX 层行点击走 attachSunx 直寻址（2026-11-26 用户实测「归档的sunx无法打开」/session/sun-.../attach 400）', async () => {
    // 归档层行此前统一走 attachJournal（standard newSession+attach）——sunx 档在域容器不在 projects 区，
    // 必然 400；归档 SUNX 专域行必须走 attachSunx（域定位/壳铸造/attach 全链 daemon 单点）
    const conn = makeConn();
    conn.sunxSessions = vi.fn(async () =>
      [{ id: 'sx-arch', title: '归档编排', updatedAt: 9, kind: 'sunx', root: 'D:/w/p1', archived: true }] as never,
    );
    const open = vi.fn();
    const newSession = vi.spyOn(conn, 'newSession');
    renderMenu(conn, { onOpenSession: open });
    await screen.findByText('Sunx');
    fireEvent.click(screen.getByRole('button', { name: 'archive sunx' })); // 进「归档 SUNX」层
    fireEvent.click(await screen.findByText('归档编排'));
    await waitFor(() => expect(conn.attachSunx).toHaveBeenCalledWith('sx-arch'));
    await waitFor(() => expect(open).toHaveBeenCalledWith('sx-live-sx-arch', 'D:/w/p1', 'sx-arch', 'sunx'));
    expect(newSession).not.toHaveBeenCalled(); // 不再铸 standard 壳（400 根因路径）
  });

  it('底栏主题快捷钮退役(2026-11-29 反馈轮①):footer 无 Palette 钮无弹层,主题入口只留设置壳 ThemeRow', async () => {
    // 主题快捷入口随用户反馈撤除——footer 收敛为[手机控制,设置];设置壳内 ThemeRow 不在本组件(另测)
    localStorage.setItem('sunshinex.theme', 'dark'); // 预置一档:组件退役后不再有任何读写面
    renderMenu(makeConn(), { onOpenSettings: () => {} }); // 设置钮在座(footer 收敛后仍渲染)
    await screen.findByText('Sunx'); // 菜单主体在座
    expect(screen.queryByRole('button', { name: 'quick theme' })).toBeNull(); // Palette 钮已撤
    expect(screen.queryByRole('menu', { name: 'Theme' })).toBeNull(); // 快捷弹层不再存在
    fireEvent.click(screen.getByRole('button', { name: 'open settings' })); // 设置钮照常
    expect(screen.queryByRole('menu', { name: 'Theme' })).toBeNull();
    expect(localStorage.getItem('sunshinex.theme')).toBe('dark'); // 侧栏不再触碰主题档
  });

  it('底栏手机图标钮(远程暴露 Task 6):onOpenExpose 在场渲染且连接态标绿;exposeHidden 为真不渲染;GitHub 钮桌面/手机均显示', async () => {
    const onOpenExpose = vi.fn();
    const conn = makeConn();
    const { unmount: u1 } = renderMenu(conn, { onOpenExpose, exposeConnected: true });
    const phoneBtn = await screen.findByRole('button', { name: 'open expose' });
    expect(phoneBtn.className).toContain('connected'); // 已连接呈绿色线条
    expect(screen.getByRole('button', { name: 'GitHub' })).toBeTruthy(); // 桌面端显示 GitHub 图标
    u1();
    const { unmount } = renderMenu(conn, { onOpenExpose, onOpenSettings: () => {}, exposeHidden: true }); // 手机档(sessionStorage sx-expose 标记由 App 换 prop;onOpenSettings 在座=设置钮不受牵连断言的前置)
    await screen.findByText('Sunx');
    expect(screen.queryByRole('button', { name: 'open expose' })).toBeNull(); // 钮不渲染
    expect(screen.getByRole('button', { name: 'GitHub' })).toBeTruthy(); // 手机端同样显示 GitHub 图标
    expect(screen.getByRole('button', { name: 'open settings' })).toBeTruthy(); // 设置钮不受牵连
    unmount();
  });

  it('远程冷端防擦除已读档(2026-12-01 回归钉):appSeen 401 未水合前 stampSeen 不发残表 PUT;水合后合并写回不丢桌面端历史', async () => {
    localStorage.removeItem('sunshinex.seen-sessions');
    let authed = false;
    const saved: Array<Record<string, number>> = [];
    const conn = {
      appSeen: vi.fn(async () => {
        if (!authed) throw new Error('HTTP 401');
        return { seen: { 'old-a': 1000, 'old-b': 2000 } };
      }),
      saveAppSeen: vi.fn(async (m: Record<string, number>) => { saved.push(m); }),
    };
    // 鉴权前点开新会话：appSeen 401 → 绝不发残表 PUT 擦除服务端 seen.json
    await stampSeen(conn, 'new-c', 3000);
    expect(saved).toHaveLength(0);
    // 鉴权完成后再压读：先 GET 拉回桌面端历史并合并新戳，再写回完整集合
    authed = true;
    await stampSeen(conn, 'new-c', 3000);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toEqual({ 'old-a': 1000, 'old-b': 2000, 'new-c': 3000 });
  });

  it('AUTH_RESTORED_EVENT 触发 loadSeen 重拉(2026-12-01 回归钉):挂载首拉 401 后鉴权落定自动消去假未读蓝点', async () => {
    localStorage.removeItem('sunshinex.seen-sessions');
    let authed = false;
    const conn = makeConn();
    conn.recentSessions = vi.fn(async () => [
      { id: 'r1', file: '/d/r1.jsonl', updatedAt: FIXED_TS, firstUser: '已读历史会话', root: '/w/p1', slug: 'p1' },
    ]);
    conn.appSeen = vi.fn(async () => {
      if (!authed) throw new Error('HTTP 401');
      return { seen: { r1: FIXED_TS } };
    });
    const { container, unmount } = renderMenu(conn);
    expect(await screen.findByText('已读历史会话')).toBeTruthy();
    expect(container.querySelector('.sx-session-dot.unseen')).not.toBeNull(); // 首拉 401 阶段显示未读点
    authed = true;
    act(() => { window.dispatchEvent(new Event(AUTH_RESTORED_EVENT)); });
    await waitFor(() => expect(container.querySelector('.sx-session-dot.unseen')).toBeNull()); // 鉴权后重拉已读档，蓝点消失
    unmount();
  });

  it('浮窗抽屉态打开「新建 Sunx」弹窗即刻隐藏左浮窗，关闭弹窗后触发 onCollapse 收起抽屉(收起全程保持隐藏不闪回)', async () => {
    const onCollapse = vi.fn();
    const { container, unmount } = renderMenu(makeConn(), { floating: true, onCollapse });
    await screen.findByText('Sunx');
    const nav = container.querySelector('nav.sx-menu')!;
    expect(nav.className).not.toContain('sx-menu-behind-modal');
    fireEvent.click(screen.getByRole('button', { name: 'new sunx' }));
    expect(nav.className).toContain('sx-menu-behind-modal');
    expect(onCollapse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Cancel|取消/ }));
    await waitFor(() => expect(onCollapse).toHaveBeenCalledTimes(1));
    // 收起动画期继续挂 behind-modal(抑制窗):抽屉不在收起首帧重新可见(用户裁定无闪回)
    expect(nav.className).toContain('sx-menu-behind-modal');
    unmount();
  });

  it('远程连接模式隐藏项目组「添加工作区」按钮（手机端只选已有项目）', async () => {
    sessionStorage.setItem('sx-expose', '1');
    try {
      const { unmount } = renderMenu(makeConn());
      await screen.findByText('Sunx');
      expect(screen.queryByRole('button', { name: 'add workspace' })).toBeNull();
      unmount();
    } finally {
      sessionStorage.removeItem('sx-expose');
    }
  });
});
