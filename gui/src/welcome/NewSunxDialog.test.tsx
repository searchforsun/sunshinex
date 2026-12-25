import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { NewSunxDialog } from './NewSunxDialog';
import type { NewSunxConn } from './NewSunxDialog';
import { RecentsSection } from '../sidebar/project-menu-recents';
import type { SessionRow } from '../connection';
import { openCreateInChat, setCreateInChatHandler } from '../settings/create-in-chat-bus';

/**
 * 新建 Sunx 创建弹窗(sunx P1 Task 6;2026-11-15 工作目录改版=欢迎页 useWelcomeWorkspaces 单点
 * 复用;公共项目组件 C2 起弹层=project-picker/ProjectSelect,底部入口=ProjectCreateDialog 组件一):
 * 姓名(必填,空禁提交)/工作区项目(下拉选已有工作区,添加工作区项目… 走创建项目弹窗登记,默认锚置顶)/
 * 品性(Charter,文本域可空=仅总章程)。提交 conn.newSession(target,undefined,undefined,undefined,
 * {kind:'sunx',name,charter?})→ 成功走既有 openSession 链路打开并关弹窗。附 RECENTS 头钮退役
 * 负断言与侧栏 kind 徽标两件(入口唯一化/徽标为已交付面,测试同档归置)。
 */

/** 双语容忍正解(D37 家族,dirpicker.test 同款):产品面 t() 化后,测试环境钉 en,单语钉必脆 */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

/** conn 桩:newSession 可 spy(载荷断言);workspaces 默认返回 sunshinex-default 锚行
 *  (hook 锚定后 picked=root,与既有载荷断言同值);createWorkspace 可 spy(添加新目录断言);
 *  sunxTemplates 缺省空清单(写入钮隐藏态),可注入模板行(写入默认品性面消费) */
type NewSessionFn = NewSunxConn['newSession'];
type NewSessionMock = ReturnType<typeof vi.fn<NewSessionFn>>;
type SunxTemplatesFn = NewSunxConn['sunxTemplates'];
function makeConn(
  newSessionImpl?: NewSessionFn,
  sunxTemplatesImpl?: SunxTemplatesFn,
): NewSunxConn & {
  newSession: NewSessionMock;
  sunxTemplates: ReturnType<typeof vi.fn<SunxTemplatesFn>>;
  workspaces: ReturnType<typeof vi.fn<() => Promise<Array<{ slug: string; root?: string; sessionCount: number }>>>>;
  createWorkspace: ReturnType<typeof vi.fn<NewSunxConn['createWorkspace']>>;
} {
  const fallback: NewSessionMock = vi.fn(
    async (..._: Parameters<NewSessionFn>): Promise<{ sessionId: string }> => ({ sessionId: 'sx-new-1' }),
  );
  const fallbackTemplates: ReturnType<typeof vi.fn<SunxTemplatesFn>> = vi.fn(
    async (..._: Parameters<SunxTemplatesFn>): Promise<{ entries: []; warnings: string[] }> => ({ entries: [], warnings: [] }),
  );
    return {
      newSession: newSessionImpl !== undefined ? vi.fn(newSessionImpl) : fallback,
      dirpicker: vi.fn(async (path?: string) => ({ path: path ?? '/home', parent: '/home', dirs: ['proj'] })),
      sunxTemplates: sunxTemplatesImpl !== undefined ? vi.fn(sunxTemplatesImpl) : fallbackTemplates,
      workspaces: vi.fn(async () => [{ slug: 'ws-sunshinex-default', root: 'D:/tmp/sunshinex-default', isDefault: true, sessionCount: 1 }]),
      createWorkspace: vi.fn(async (body: { path?: string }) => ({ ok: true as const, root: body.path ?? '', slug: body.path ?? '' })),
      sessionCharter: vi.fn(async () => ({ text: null, charterRev: 1 })),
      editCharter: vi.fn(async () => ({ ok: true as const, charterRev: 2 })),
      renameSession: vi.fn(async () => ({ ok: true as const, title: 'x' })),
    };
}

/** 受控开合宿主:open 态内持,onClose 翻 false(母体裁定 open prop + onClose) */
function Harness(props: { conn: NewSunxConn; onOpenSession?: (sessionId: string, root: string) => void }) {
  const [open, setOpen] = useState(true);
  return (
    <NewSunxDialog
      open={open}
      onClose={() => setOpen(false)}
      conn={props.conn}
      onOpenSession={props.onOpenSession ?? ((): void => undefined)}
    />
  );
}

afterEach(() => {
  // 壳 IPC 桩清理(添加新目录用例注入;漏清会漏到别的用例的浏览通道)
  delete (window as unknown as { sunshinex?: unknown }).sunshinex;
  setCreateInChatHandler(null);
});

describe('NewSunxDialog(新建 Sunx 弹窗:姓名/工作目录/品性三元组)', () => {
  it('受控开合:open=false 零渲染;open=true 弹窗在场且工作目录条=默认工作区(锚回源)', async () => {
    const conn = makeConn();
    const closed = render(
      <NewSunxDialog open={false} onClose={() => {}} conn={conn} onOpenSession={() => {}} />,
    );
    expect(screen.queryByRole('dialog', { name: 'New Sunx' })).toBeNull();
    closed.unmount();
    render(<Harness conn={conn} />);
    expect(screen.getByRole('dialog', { name: 'New Sunx' })).toBeDefined();
    expect(await screen.findByText(bi('Default workspace', '默认工作区'))).toBeDefined(); // 锚回源后显示名
  });

  it('校验:姓名空禁提交(钮 disabled);填名即解禁;品性留空照常可提交(仅总章程)', () => {
    const conn = makeConn();
    render(<Harness conn={conn} />);
    const create = screen.getByRole('button', { name: bi('Create', '创建') }) as HTMLButtonElement;
    expect(create.disabled).toBe(true); // 空名禁提交
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '编排者甲' } });
    expect(create.disabled).toBe(false); // charter 可空
  });

  it('提交载荷:{kind:"sunx", name(trim 后), charter?}——空品性不落 charter 键;填了原样透传', async () => {
    // 空品性:仅 kind+name(charter 键不落);成功即关弹窗,载荷断言用独立挂载
    const conn = makeConn();
    const first = render(<Harness conn={conn} />);
    await screen.findByText(bi('Default workspace', '默认工作区')); // 锚异步落地后再出牌( picked 回源时序 )
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '  编排者甲  ' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    await waitFor(() => expect(conn.newSession).toHaveBeenCalledTimes(1));
    expect(conn.newSession).toHaveBeenCalledWith('D:/tmp/sunshinex-default', undefined, undefined, undefined, {
      kind: 'sunx',
      name: '编排者甲',
    });
    const opts = conn.newSession.mock.calls[0][4] as { kind?: string; name?: string; charter?: string };
    expect(opts.kind).toBe('sunx');
    expect('charter' in opts).toBe(false); // 留空=仅总章程(无 charter 字段)
    first.unmount();
    // 带品性:原样透传(逐字进冻结层)
    const conn2 = makeConn();
    render(<Harness conn={conn2} />);
    await screen.findByText(bi('Default workspace', '默认工作区'));
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '乙' } });
    fireEvent.change(screen.getByLabelText(bi('Charter', '品性')), { target: { value: 'Be terse. Ship small.' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    await waitFor(() => expect(conn2.newSession).toHaveBeenCalledTimes(1));
    expect(conn2.newSession).toHaveBeenCalledWith('D:/tmp/sunshinex-default', undefined, undefined, undefined, {
      kind: 'sunx',
      name: '乙',
      charter: 'Be terse. Ship small.',
    });
  });

  it('成功后走既有 openSession 链路打开该会话并关弹窗', async () => {
    const conn = makeConn();
    const onOpenSession = vi.fn();
    render(<Harness conn={conn} onOpenSession={onOpenSession} />);
    await screen.findByText(bi('Default workspace', '默认工作区'));
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '甲' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    await waitFor(() => expect(onOpenSession).toHaveBeenCalledWith('sx-new-1', 'D:/tmp/sunshinex-default'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New Sunx' })).toBeNull()); // 关弹窗
  });

  it('ESC 关;点外(遮罩)不关(2026-11-25 用户裁定:编辑弹窗不点空白关闭,防误触丢草稿)', () => {
    const conn = makeConn();
    const { unmount } = render(<Harness conn={conn} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'New Sunx' })).toBeNull();
    unmount();
    render(<Harness conn={conn} />);
    fireEvent.click(document.querySelector('.modal-overlay')!); // 遮罩本体=点外
    expect(screen.getByRole('dialog', { name: 'New Sunx' })).toBeDefined(); // 点外不关
  });

  it('提交中禁重复提交(busy 锁:钮 disabled+在途再点不双发)', async () => {
    let release: ((v: { sessionId: string }) => void) | null = null;
    const conn = makeConn(
      () =>
        new Promise<{ sessionId: string }>((resolve) => {
          release = resolve;
        }),
    );
    render(<Harness conn={conn} />);
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '甲' } });
    const create = screen.getByRole('button', { name: bi('Create', '创建') }) as HTMLButtonElement;
    fireEvent.click(create);
    await waitFor(() => expect(create.disabled).toBe(true)); // 提交中禁用
    fireEvent.click(create); // 在途再点
    expect(conn.newSession).toHaveBeenCalledTimes(1); // 不双发
    release!({ sessionId: 'sx-1' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New Sunx' })).toBeNull());
  });

  it('busy 中关闭路径全部拒关(fix round 1:创建中不可取消——ESC/✕ 均不动;resolve 后照常走 openSession+关)', async () => {
    let release: ((v: { sessionId: string }) => void) | null = null;
    const conn = makeConn(
      () =>
        new Promise<{ sessionId: string }>((resolve) => {
          release = resolve;
        }),
    );
    render(<Harness conn={conn} />);
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '甲' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    await waitFor(() =>
      expect((screen.getByRole('button', { name: bi('Creating…', '创建中…') }) as HTMLButtonElement).disabled).toBe(true),
    );
    // busy 中 ESC / ✕(disabled):一律拒关——弹窗停留(点外已随 2026-11-25 裁定整体退役,无关闭面)
    fireEvent.keyDown(document, { key: 'Escape' });
    expect((screen.getByRole('button', { name: 'close sunx dialog' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'close sunx dialog' }));
    expect(screen.getByRole('dialog', { name: 'New Sunx' })).toBeDefined();
    // resolve 后照常:关弹窗(成功链照旧,非 busy 关闭路径回归由上方 ESC/点外独立用例钉)
    release!({ sessionId: 'sx-9' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New Sunx' })).toBeNull());
  });

  it('失败:错误示出(role=alert),弹窗停留可改再提交', async () => {
    const conn = makeConn(() => Promise.reject(new Error('/session/new -> 400')));
    render(<Harness conn={conn} />);
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '甲' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    expect(await screen.findByRole('alert')).toBeDefined();
    expect(screen.getByRole('dialog', { name: 'New Sunx' })).toBeDefined(); // 停留
    expect((screen.getByRole('button', { name: bi('Create', '创建') }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('onCreateInChat 在会话中创建入口:缺省不渲染;传入后点击=先关弹窗再触发 sunx 目标', () => {
    const conn = makeConn();
    const absent = render(<NewSunxDialog open onClose={() => {}} conn={conn} onOpenSession={() => {}} />);
    expect(screen.queryByRole('button', { name: bi('Create in chat', '在会话中创建') })).toBeNull();
    absent.unmount();
    const spy = vi.fn();
    setCreateInChatHandler(spy);
    const onClose = vi.fn();
    render(
      <NewSunxDialog
        open
        onClose={onClose}
        conn={conn}
        onOpenSession={() => {}}
        onCreateInChat={() => openCreateInChat('sunx')}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: bi('Create in chat', '在会话中创建') }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('sunx');
  });

  it('嵌套创建项目弹窗的「在会话中创建」:一并关闭外层新建 Sunx 弹窗并触发 project 目标', async () => {
    const conn = makeConn();
    conn.workspaces = vi.fn(async () => [
      { slug: 'ws-sunshinex-default', root: 'D:/tmp/sunshinex-default', isDefault: true, sessionCount: 1 },
    ]);
    const spy = vi.fn();
    setCreateInChatHandler(spy);
    render(<Harness conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('Choose workspace project', '选择工作区项目') }));
    fireEvent.click(await screen.findByRole('menuitem', { name: bi('Add workspace project…', '添加工作区项目…') }));
    const projectDialog = await screen.findByRole('dialog', { name: bi('Create project', '创建项目') });
    fireEvent.click(within(projectDialog).getByRole('button', { name: bi('Create in chat', '在会话中创建') }));
    expect(spy).toHaveBeenCalledWith('project');
    expect(screen.queryByRole('dialog', { name: bi('Create project', '创建项目') })).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'New Sunx' })).toBeNull();
  });
});

describe('NewSunxDialog 工作目录(sunx P2 2026-11-15 改版:欢迎页下拉选已有/添加新目录)', () => {
  it('下拉选已有工作区:弹层列默认锚+其余行,选中非默认行 → 载荷 root 跟随', async () => {
    const conn = makeConn();
    conn.workspaces = vi.fn(async () => [
      { slug: 'ws-sunshinex-default', root: 'D:/tmp/sunshinex-default', isDefault: true, sessionCount: 1 },
      { slug: 'p2', root: 'D:/w/shared-p', sessionCount: 3 },
    ]);
    render(<Harness conn={conn} />);
    expect(await screen.findByText(bi('Default workspace', '默认工作区'))).toBeDefined(); // 锚置顶显示名
    fireEvent.click(screen.getByRole('button', { name: bi('Choose workspace project', '选择工作区项目') }));
    const menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    expect(menu).toBeDefined();
    fireEvent.click(screen.getByRole('menuitem', { name: 'shared-p' })); // 选非默认行
    expect(screen.queryByRole('menu')).toBeNull(); // 选中即收
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '丙' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    await waitFor(() =>
      expect(conn.newSession).toHaveBeenCalledWith('D:/w/shared-p', undefined, undefined, undefined, { kind: 'sunx', name: '丙' }),
    );
  });

  it('添加工作区项目…=创建项目弹窗(公共项目组件 C2,组件一):桥选文件夹→创建登记→root 收编进载荷', async () => {
    const conn = makeConn();
    // 桌面壳假桥:pickFolder 回全路径(创建弹窗源文件夹第一臂;旧两段式 pickWorkspaceFolder 面退役)
    (window as unknown as { sunshinex: unknown }).sunshinex = {
      pickFolder: vi.fn(async () => 'D:/new-dir'),
    };
    // 创建=登记:stub 桥接 daemon 落档语义——createWorkspace 落定后 /workspaces 清单含新行
    // (真链:refreshRows 回源即见;不落则 useWelcomeWorkspaces 幽灵守卫会把 picked 拉回默认锚)
    conn.workspaces = vi.fn(async () => {
      const calls = (conn.createWorkspace as ReturnType<typeof vi.fn>).mock.calls as Array<[{ path?: string }]>;
      return [
        { slug: 'ws-sunshinex-default', root: 'D:/tmp/sunshinex-default', isDefault: true, sessionCount: 1 },
        ...calls.map((c) => ({ slug: c[0]?.path ?? '', root: c[0]?.path ?? '', sessionCount: 0 })),
      ];
    });
    render(<Harness conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('Choose workspace project', '选择工作区项目') }));
    // 底部入口行 → ProjectCreateDialog(portal 弹窗;旧 DirPicker 两段式登记面退役)
    fireEvent.click(await screen.findByRole('menuitem', { name: bi('Add workspace project…', '添加工作区项目…') }));
    expect(await screen.findByRole('dialog', { name: bi('Create project', '创建项目') })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Choose a folder', '选择文件夹') }));
    await waitFor(() => expect(screen.getByText('D:/new-dir')).toBeDefined()); // 路径行回填(桥回全路径)
    fireEvent.click(screen.getByRole('button', { name: bi('Create project', '创建项目') }));
    // 创建=登记链:{path} 注册(注册面不收 name;basename 名零补链)→ onConfirm(root) 回抛收编
    await waitFor(() => expect(conn.createWorkspace).toHaveBeenCalledWith({ path: 'D:/new-dir' }));
    await waitFor(() => expect(screen.getByText((c) => c.includes('new-dir'))).toBeDefined()); // 选择条统一样式(2026-12-07):设备段 · basename
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '丁' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    await waitFor(() =>
      expect(conn.newSession).toHaveBeenCalledWith('D:/new-dir', undefined, undefined, undefined, { kind: 'sunx', name: '丁' }),
    );
  });

  it('远程工作区行(Task 14,spec §9;C2 前缀分流):下拉行前缀 Monitor 小屏标,选中后载荷 root=ssh:// URI 原样透传(daemon 已支持)', async () => {
    const conn = makeConn();
    conn.workspaces = vi.fn(async () => [
      { slug: 'ws-sunshinex-default', root: 'D:/tmp/sunshinex-default', isDefault: true, sessionCount: 1 },
      { slug: 'ws-rem', root: 'ssh://h1/home/u/proj', sessionCount: 2 },
    ]);
    render(<Harness conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('Choose workspace project', '选择工作区项目') }));
    const menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    // 远程行前缀 Monitor(C2 前缀图标分流;basename 显示,ssh:// 前缀不示);默认锚行同带 Monitor
    // (cde6e19a 推翻 12-07「默认锚无图标」:此电脑语义与选中条一致)
    const remRow = within(menu).getByRole('menuitem', { name: 'proj' });
    expect(remRow.querySelector('.proj-remote')).not.toBeNull();
    expect(within(menu).getByRole('menuitem', { name: bi('Default workspace', '默认工作区') }).querySelector('svg')).not.toBeNull();
    fireEvent.click(remRow); // 选中远程工作区(确认链零改口)
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '戊' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    await waitFor(() =>
      // 载荷 root=ssh:// URI 原样透传(T6/T7 链;daemon createSession/注册已支持)
      expect(conn.newSession).toHaveBeenCalledWith('ssh://h1/home/u/proj', undefined, undefined, undefined, { kind: 'sunx', name: '戊' }),
    );
  });

  it('review Critical-1 回归锚:行菜单「编辑工作区项目」弹窗(ModalShell portal)内 mousedown 不收工作区项目弹层,弹窗可交互 Save 发出 rename', async () => {
    // 原缺陷:点外收面板串不含 ModalShell 背板 → 弹窗内首次 mousedown(点输入框/保存)即
    // setProjOpen(false) → {projOpen && <ProjectSelect/>} 整体卸载连带弹窗,click 永不落按钮,
    // 改名静默丢。锚须真发 mousedown(fireEvent.click 不发,旧锚全部逃逸即此因)。
    const conn = makeConn();
    conn.renameWorkspace = vi.fn(async () => ({ ok: true as const }));
    conn.workspaces = vi.fn(async () => [
      { slug: 'ws-sunshinex-default', root: 'D:/tmp/sunshinex-default', isDefault: true, sessionCount: 1 },
      { slug: 'p1', root: 'D:/w/alpha', sessionCount: 2 },
    ]);
    render(<Harness conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('Choose workspace project', '选择工作区项目') }));
    const menu = await screen.findByRole('menu', { name: bi('Projects', '项目') });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Project actions alpha' })); // 行 ⋯(menuitem 级联形)
    fireEvent.click(await screen.findByRole('menuitem', { name: bi('Edit workspace project', '编辑工作区项目') }));
    const dialog = await screen.findByRole('dialog', { name: bi('Edit project', '编辑项目') });
    const input = within(dialog).getByLabelText(bi('Project name', '项目名称')) as HTMLInputElement;
    expect(input.value).toBe('alpha'); // 预填=basename(无别名)
    fireEvent.mouseDown(input); // ← 缺陷路径:弹窗内原生 mousedown
    expect(screen.getByRole('menu', { name: bi('Projects', '项目') })).toBeDefined(); // 弹层未被误杀
    expect(within(dialog).getByLabelText(bi('Project name', '项目名称'))).toBeDefined(); // 弹窗未被连带卸载
    fireEvent.click(within(dialog).getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(conn.renameWorkspace).toHaveBeenCalledWith('p1', 'alpha')); // 改名真正发出
    await waitFor(() => expect(screen.queryByRole('dialog', { name: bi('Edit project', '编辑项目') })).toBeNull()); // 成功即关
  });
});

describe('NewSunxDialog 写入默认品性(2026-12-16 用户裁定:模板独立下拉撤除——GET /settings/sunx-templates 惰拉→「写入默认品性」钮回填首个未遮蔽模板章程,只写品性不动姓名)', () => {
  it('惰拉时机:打开/锚回源后取一次,root=锚定工作区;无模板数据=写入钮不显(表单照常可用)', async () => {
    const conn = makeConn();
    render(<Harness conn={conn} />);
    await waitFor(() => expect(conn.sunxTemplates).toHaveBeenCalled());
    await waitFor(() => expect(conn.sunxTemplates).toHaveBeenLastCalledWith('D:/tmp/sunshinex-default')); // 锚=默认工作区
    await new Promise((r) => setTimeout(r, 0)); // 空清单应答沉降
    expect(screen.queryByRole('button', { name: 'Insert default charter' })).toBeNull(); // 无模板=钮隐藏
    // 表单不被阻塞:填名照常可提交
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '甲' } });
    expect((screen.getByRole('button', { name: bi('Create', '创建') }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('惰拉失败静默=无模板态:error 不示出(零 alert)、弹窗停留、创建主流程不受扰', async () => {
    const conn = makeConn(undefined, () => Promise.reject(new Error('/settings/sunx-templates -> 500')));
    render(<Harness conn={conn} />);
    await waitFor(() => expect(conn.sunxTemplates).toHaveBeenCalled());
    // 微任务沉降后仍零错误示出
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Insert default charter' })).toBeNull(); // 失败=无模板态(钮隐藏)
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '乙' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    await waitFor(() => expect(conn.newSession).toHaveBeenCalledTimes(1)); // 主流程照常
  });

  it('点击回填:charter 全文→品性(只写品性,姓名不动);改后以改后为准(回填可编辑)', async () => {
    const conn = makeConn(undefined, async () => ({
      entries: [
        { id: 'steward', name: '仓库管家', description: 'repo caretaker', charter: 'Be terse.\nShip small.', source: 'global', shadowed: false },
      ],
      warnings: [],
    }));
    render(<Harness conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Insert default charter' }));
    expect((screen.getByLabelText(bi('Name', '姓名')) as HTMLInputElement).value).toBe(''); // 姓名不受模板影响
    expect((screen.getByLabelText(bi('Charter', '品性')) as HTMLTextAreaElement).value).toBe('Be terse.\nShip small.');
    // 用户改后以改后为准:回填只是播种,非锁定
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '改编者' } });
    fireEvent.change(screen.getByLabelText(bi('Charter', '品性')), { target: { value: '改后章程' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Create', '创建') }));
    await waitFor(() => expect(conn.newSession).toHaveBeenCalledTimes(1));
    expect(conn.newSession).toHaveBeenCalledWith('D:/tmp/sunshinex-default', undefined, undefined, undefined, {
      kind: 'sunx',
      name: '改编者',
      charter: '改后章程',
    });
  });

  it('被遮蔽行不入选(生效视图口径):同 id 两行,写入取项目生效行章程', async () => {
    const conn = makeConn(undefined, async () => ({
      entries: [
        { id: 'shared', name: 'Shared G', charter: 'global charter', source: 'global', shadowed: true },
        { id: 'shared', name: 'Shared P', charter: 'project charter', source: 'project', shadowed: false },
      ],
      warnings: [],
    }));
    render(<Harness conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Insert default charter' }));
    expect((screen.getByLabelText(bi('Charter', '品性')) as HTMLTextAreaElement).value).toBe('project charter'); // 生效版章程
  });
});

/** RecentsSection props 最小装配(本任务两交付面共用) */
function recentsProps(
  recents: Array<SessionRow & { root: string; slug: string }>,
): Parameters<typeof RecentsSection>[0] {
  return {
    recentsOpen: true,
    onToggleRecents: () => undefined,
    onNewChat: () => undefined,
    recents,
    recentLimit: 10,
    onShowMore: () => undefined,
    onCollapse: () => undefined,
    activeSessionId: '',
    runningIds: new Set<string>(),
    journalOfSession: new Map<string, string>(),
    isUnseen: () => false,
    busy: false,
    onAttach: () => undefined,
    onArchiveRow: () => undefined,
    pinnedIds: new Set<string>(),
    onPinRow: () => undefined,
  };
}

describe('RECENTS 头「新建 Sunx」钮退役 + 会话行零徽标(sunx P1 Task 6;2026-11-15 用户裁定「Sunx 标签去掉」)', () => {
  it('RECENTS 头不再渲染「new sunx」钮(入口唯一化到顶部快捷区,防同名可达名重复)', () => {
    render(<RecentsSection {...recentsProps([])} />);
    expect(screen.queryByRole('button', { name: 'new sunx' })).toBeNull();
  });

  it('kind=sunx 行零徽标(2026-11-15 用户裁定「Sunx 标签去掉」);行布局与 standard 行完全同款', () => {
    const row = (id: string, kind?: string) =>
      ({ id, file: `${id}.jsonl`, updatedAt: 1, title: `会话 ${id}`, root: 'D:/w', slug: 'w', ...(kind !== undefined ? { kind } : {}) }) as SessionRow & { root: string; slug: string };
    const { container } = render(
      <RecentsSection {...recentsProps([row('j1', 'sunx'), row('j2')])} />,
    );
    const rows = container.querySelectorAll('.sx-session-row');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('.sx-sunx-badge')).toBeNull(); // 徽标退役
    expect(rows[1].querySelector('.sx-sunx-badge')).toBeNull();
    expect(screen.getByText('会话 j1')).toBeDefined();
  });
});

describe('NewSunxDialog 编辑模式(2026-11-15 用户裁定「编辑 Sunx 复用创建弹窗,禁用工作区」;ChatTopbar 换挂)', () => {
  /** 编辑态宿主:edit prop 直挂(母体 ChatTopbar 同形) */
  function EditHarness(props: { conn: NewSunxConn; onEdited?: (name: string) => void; onClose?: () => void }) {
    const [open, setOpen] = useState(true);
    return (
      <NewSunxDialog
        open={open}
        onClose={() => {
          props.onClose?.();
          setOpen(false);
        }}
        conn={props.conn}
        edit={{ sessionId: 'sx-1', name: '旧名', root: 'D:/tmp/proj' }}
        onEdited={props.onEdited}
      />
    );
  }

  it('骨架:标题「编辑 Sunx」+姓名预填+工作目录禁用显示(出生根 basename)+品性预填(sessionCharter)+写入钮不渲染', async () => {
    const conn = makeConn();
    (conn.sessionCharter as ReturnType<typeof vi.fn>).mockResolvedValue({ text: '出生章程', charterRev: 3 });
    render(<EditHarness conn={conn} />);
    expect(screen.getByRole('dialog', { name: 'Edit Sunx' })).toBeDefined();
    expect((screen.getByLabelText(bi('Name', '姓名')) as HTMLInputElement).value).toBe('旧名');
    // 工作目录=禁用条,显示出生根 basename,点击不弹层(禁用零副作用)
    const bar = screen.getByRole('button', { name: bi('Workspace project', '工作区项目') }) as HTMLButtonElement;
    expect(bar.disabled).toBe(true);
    expect(bar.textContent).toContain('proj');
    fireEvent.click(bar);
    expect(screen.queryByRole('listbox')).toBeNull();
    // 品性预填:寻址=edit.sessionId
    await waitFor(() => expect(conn.sessionCharter).toHaveBeenCalledWith('sx-1'));
    await waitFor(() => expect((screen.getByLabelText(bi('Charter', '品性')) as HTMLTextAreaElement).value).toBe('出生章程'));
    expect(screen.queryByRole('button', { name: 'Insert default charter' })).toBeNull(); // 编辑态零写入钮(创建模式专属)
  });

  it('提交按变更分派:改名+改品性 → renameSession+editCharter 双端点;onEdited 回显新名+弹窗关', async () => {
    const conn = makeConn();
    (conn.sessionCharter as ReturnType<typeof vi.fn>).mockResolvedValue({ text: '出生章程', charterRev: 3 });
    const onEdited = vi.fn();
    const onClose = vi.fn();
    render(<EditHarness conn={conn} onEdited={onEdited} onClose={onClose} />);
    await waitFor(() => expect((screen.getByLabelText(bi('Charter', '品性')) as HTMLTextAreaElement).value).toBe('出生章程'));
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '新名' } });
    fireEvent.change(screen.getByLabelText(bi('Charter', '品性')), { target: { value: '改后章程' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(conn.renameSession).toHaveBeenCalledWith('sx-1', '新名');
    expect(conn.editCharter).toHaveBeenCalledWith('sx-1', '改后章程');
    expect(onEdited).toHaveBeenCalledWith('新名'); // 宿主 adoptTitle 通道(乐观上屏+侧栏联动)
    expect(conn.newSession).not.toHaveBeenCalled(); // 编辑态零创建
  });

  it('名与品性都未变 → 两端点零调用直关(onEdited 仍回显现名,宿主上屏无副作用)', async () => {
    const conn = makeConn();
    (conn.sessionCharter as ReturnType<typeof vi.fn>).mockResolvedValue({ text: '出生章程', charterRev: 3 });
    const onEdited = vi.fn();
    render(<EditHarness conn={conn} onEdited={onEdited} />);
    await waitFor(() => expect((screen.getByLabelText(bi('Charter', '品性')) as HTMLTextAreaElement).value).toBe('出生章程'));
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit Sunx' })).toBeNull());
    expect(conn.renameSession).not.toHaveBeenCalled(); // 同名不重发(防双尾追同步行)
    expect(conn.editCharter).not.toHaveBeenCalled();
    expect(onEdited).toHaveBeenCalledWith('旧名');
  });

  it('品性预填失败:错误行可见+textarea/保存禁用(2026-11-16 技术债补审 I2:静默放行吃裸 400 退役);重开弹窗重试复位', async () => {
    const conn = makeConn();
    (conn.sessionCharter as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('404'));
    const r = render(<EditHarness conn={conn} />);
    await waitFor(() => expect((screen.getByLabelText(bi('Name', '姓名')) as HTMLInputElement).value).toBe('旧名'));
    // 失败态:错误行 + textarea 锁 + 保存禁(改名也被拦——品性未回源不能半提交)
    expect(screen.getByRole('alert')).not.toBeNull();
    expect((screen.getByLabelText(bi('Charter', '品性')) as HTMLTextAreaElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: bi('Save', '保存') }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(bi('Name', '姓名')), { target: { value: '只改名' } });
    expect((screen.getByRole('button', { name: bi('Save', '保存') }) as HTMLButtonElement).disabled).toBe(true);
    expect(conn.renameSession).not.toHaveBeenCalled();
    expect(conn.editCharter).not.toHaveBeenCalled();
    // 重开弹窗=重试口:open 翻转复位错误态(成功路径下保存恢复可用)
    (conn.sessionCharter as ReturnType<typeof vi.fn>).mockResolvedValue({ text: '章程', charterRev: 1 });
    r.unmount();
    render(<EditHarness conn={conn} />);
    await waitFor(() => expect((screen.getByLabelText(bi('Charter', '品性')) as HTMLTextAreaElement).value).toBe('章程'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
