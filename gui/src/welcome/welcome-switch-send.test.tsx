import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WelcomeComposer } from './WelcomeComposer';
import { setLanguage } from '../i18n';
import type { WelcomeComposerConn } from './welcome-conn';

/** 欢迎页「切换并发送」弹窗编排测(2026-11-16 用户实测四反馈回归锚):
 *  ①弹窗不可点击=确认钮曾指回 send() 回环重开弹窗(重拉代价面+清提交信息),永远到不了 doSend
 *  ②统计中缺加载态:误导性未提交文案+确认钮可盲点
 *  ③弹窗在场 composer 发送钮未禁用。
 *  桩面:project/branch 经 localStorage 持久键播种(恢复单次闸即选中分支,免点穿分支菜单) */

type Stat = { files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean };

function mkConn(): WelcomeComposerConn & Record<string, ReturnType<typeof vi.fn>> {
  const conn = {
    dirpicker: vi.fn(async () => ({ path: '/w', parent: '/', dirs: [] })),
    workspaces: vi.fn(async () => [{ slug: 'repo', root: '/w/repo', sessionCount: 0 }]),
    newSession: vi.fn(async () => ({ sessionId: 's9' })),
    createWorkspace: vi.fn(async () => ({ ok: true as const, root: '/w/repo', slug: 'repo' })),
    locateWorkspace: vi.fn(async () => ({ path: null })),
    gitBranches: vi.fn(async () => ({ current: 'main', branches: ['main', 'feature'] })),
    gitCheckout: vi.fn(async () => undefined),
    gitCommitCheckout: vi.fn(async () => undefined),
    gitBranchCreate: vi.fn(async () => undefined),
    gitFetchRemote: vi.fn(async () => ({ fetched: [] })),
    branchDiffStat: vi.fn(async (): Promise<Stat> => ({ files: 3, added: 9, deleted: 2, dirty: 1, dirtyAdded: 4, dirtyDeleted: 1, missing: false })),
    commands: vi.fn(async () => ({ commands: [], descriptions: {}, supported: [] })),
    skillsGroups: vi.fn(async () => ({ groups: [] })),
    tree: vi.fn(async () => ({ entries: [] })),
    settings: vi.fn(async () => ({ keys: [], providers: { choices: [] } })),
    workspaceFiles: vi.fn(async () => ({ files: [] })),
    setSessionModel: vi.fn(async () => undefined),
    setSessionEffort: vi.fn(async () => undefined),
    setSessionMode: vi.fn(async () => undefined),
  };
  return conn as unknown as WelcomeComposerConn & Record<string, ReturnType<typeof vi.fn>>;
}

async function mountPickedFeature(conn: WelcomeComposerConn, onOpened: (id: string, root: string, goal: string) => void): Promise<void> {
  render(<WelcomeComposer conn={conn} onOpened={onOpened} />);
  const goal = await screen.findByLabelText('welcome goal');
  fireEvent.change(goal, { target: { value: 'do it' } });
  // 分支恢复单次闸:gitBr 到位后 sx-welcome:branch 播种即预选 feature(选项条文案可见)
  await screen.findByText('feature');
}

beforeEach(() => {
  setLanguage('en');
  localStorage.clear();
});

describe('欢迎页「切换并发送」弹窗(2026-11-16 实测四反馈)', () => {
  it('确认直进提交并切换再建会话,代价面只拉一次(回环根修:不再重开弹窗清提交信息)', async () => {
    localStorage.setItem('sx-welcome:project', '/w/repo');
    localStorage.setItem('sx-welcome:branch', 'feature');
    const conn = mkConn();
    const onOpened = vi.fn();
    await mountPickedFeature(conn, onOpened);
    fireEvent.click(screen.getByRole('button', { name: 'send' }));
    await screen.findByRole('dialog', { name: 'Switch and send' });
    expect(conn.branchDiffStat).toHaveBeenCalledWith('/w/repo', 'feature');
    await screen.findByText(/will be committed first/); // 脏面代价到齐
    fireEvent.change(screen.getByLabelText('Commit message'), { target: { value: 'WIP_ before switch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch and send' }));
    await waitFor(() => expect(conn.gitCommitCheckout).toHaveBeenCalledTimes(1));
    expect(conn.gitCommitCheckout).toHaveBeenCalledWith('/w/repo', 'feature', false, 'WIP_ before switch');
    await waitFor(() => expect(conn.newSession).toHaveBeenCalledWith('/w/repo', undefined, false, undefined));
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith('s9', '/w/repo', 'do it', undefined));
    expect(conn.branchDiffStat).toHaveBeenCalledTimes(1); // 回环回归:确认不再重拉代价面
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Switch and send' })).toBeNull());
  });

  it('统计中显式加载态:误导性未提交文案退场,确认钮与 composer 发送钮均禁用;取消即恢复', async () => {
    localStorage.setItem('sx-welcome:project', '/w/repo');
    localStorage.setItem('sx-welcome:branch', 'feature');
    const conn = mkConn();
    let resolveStat: ((v: Stat) => void) | null = null;
    conn.branchDiffStat = vi.fn(
      () =>
        new Promise<Stat>((res) => {
          resolveStat = res;
        }),
    );
    await mountPickedFeature(conn, vi.fn());
    fireEvent.click(screen.getByRole('button', { name: 'send' }));
    await screen.findByRole('dialog', { name: 'Switch and send' });
    expect(screen.getByText('Counting branch differences...')).toBeTruthy();
    expect(screen.queryByText(/may block the switch/)).toBeNull(); // 统计中不再误示未提交文案
    const primary = screen.getByRole('button', { name: 'Counting...' });
    expect((primary as HTMLButtonElement).disabled).toBe(true); // 待数盲确认禁令
    expect(primary.querySelector('.sx-busy-icon')).not.toBeNull(); // 原地 loading 图标

    expect((screen.getByRole('button', { name: 'send' }) as HTMLButtonElement).disabled).toBe(true); // 弹窗在场发送钮禁用
    expect(resolveStat).not.toBeNull();
    resolveStat!({ files: 3, added: 9, deleted: 2, dirty: 1, dirtyAdded: 4, dirtyDeleted: 1, missing: false });
    await screen.findByText(/will be committed first/);
    expect((screen.getByRole('button', { name: 'Switch and send' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((screen.getByRole('button', { name: 'send' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('提交并切换失败:收弹窗回 composer 错误条,发送钮恢复可重发(不困于覆盖层之下)', async () => {
    localStorage.setItem('sx-welcome:project', '/w/repo');
    localStorage.setItem('sx-welcome:branch', 'feature');
    const conn = mkConn();
    conn.gitCommitCheckout = vi.fn(async () => {
      throw new Error('identity not configured');
    });
    await mountPickedFeature(conn, vi.fn());
    fireEvent.click(screen.getByRole('button', { name: 'send' }));
    await screen.findByRole('dialog', { name: 'Switch and send' });
    await screen.findByText(/will be committed first/);
    fireEvent.click(screen.getByRole('button', { name: 'Switch and send' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Switch and send' })).toBeNull());
    await screen.findByText('identity not configured'); // 错误在 composer 错误条可见
    expect((screen.getByRole('button', { name: 'send' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

/** 远程工作区降级隐藏 + full-access 远程提示(remote-workspace-ssh Task 14,spec §9):
 *  worktree 隔离入口对远程 root 不渲染(harness T8 服务端单点拒,前端隐藏=双保险;分支 pill 不受
 *  影响——git 通道 T9 已支持远程);full-access 会话提示注明「将在远程机器执行」。 */
describe('欢迎页选择持久与下发(模式/模型/强度/项目)', () => {
  it('sx-welcome:mode 读回并随新会话下发;模型/强度落定后才 onOpened(含 acceptEdits 持久链)', async () => {
    localStorage.setItem('sx-welcome:project', '/w/repo');
    localStorage.setItem('sx-welcome:mode', 'read-only');
    localStorage.setItem('sx-welcome:model', 'a/m1');
    localStorage.setItem('sx-welcome:effort', 'high');
    const conn = mkConn();
    conn.settings = vi.fn(async () => ({ keys: [], providers: { choices: [{ id: 'a/m1', model: 'm1' }] } }));
    const onOpened = vi.fn();
    render(<WelcomeComposer conn={conn} onOpened={onOpened} />);
    const goal = await screen.findByLabelText('welcome goal');
    const pill = await screen.findByRole('button', { name: 'approval mode' });
    expect(pill.textContent).toContain('Read-only');
    fireEvent.change(goal, { target: { value: 'do it' } });
    fireEvent.click(screen.getByRole('button', { name: 'send' }));
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith('s9', '/w/repo', 'do it', undefined));
    expect(conn.setSessionModel).toHaveBeenCalledWith('s9', 'a/m1');
    expect(conn.setSessionEffort).toHaveBeenCalledWith('s9', 'high');
    expect(conn.setSessionMode).toHaveBeenCalledWith('s9', 'read-only');
  });

  it('欢迎页切换模式写 localStorage;项目选择切换写 sx-welcome:project', async () => {
    localStorage.setItem('sx-welcome:project', '/w/repo');
    const conn = mkConn();
    conn.workspaces = vi.fn(async () => [
      { slug: 'repo', root: '/w/repo', sessionCount: 0 },
      { slug: 'other', root: '/w/other', sessionCount: 0 },
    ]);
    render(<WelcomeComposer conn={conn} onOpened={vi.fn()} />);
    await screen.findByText('main');
    fireEvent.click(await screen.findByRole('button', { name: 'approval mode' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Workspace edits/ }));
    await waitFor(() => expect(localStorage.getItem('sx-welcome:mode')).toBe('acceptEdits'));
    fireEvent.click(screen.getByRole('button', { name: 'Choose workspace project' }));
    const menu = await screen.findByRole('menu', { name: 'Projects' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'other' }));
    await waitFor(() => expect(localStorage.getItem('sx-welcome:project')).toBe('/w/other'));
  });

  it('显式新对话(presetSeq 递增)回默认工作区:已挂载与首挂两面均清退上次项目', async () => {
    const defaultRoot = '/tmp/sunshinex-default';
    const workspaces = vi.fn(async () => [
      { slug: 'default', root: defaultRoot, isDefault: true, sessionCount: 0 },
      { slug: 'repo', root: '/w/repo', sessionCount: 0 },
    ]);
    localStorage.setItem('sx-welcome:project', '/w/repo');
    const conn = mkConn();
    conn.workspaces = workspaces;
    const { rerender, unmount } = render(<WelcomeComposer conn={conn} presetSeq={0} onOpened={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose workspace project' }).textContent).toContain('repo'));
    rerender(<WelcomeComposer conn={conn} presetSeq={1} onOpened={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose workspace project' }).textContent).toContain('Default workspace'));
    await waitFor(() => expect(localStorage.getItem('sx-welcome:project')).toBe(defaultRoot));
    unmount();

    // 从会话页回欢迎页=欢迎页重挂(presetSeq 已在递增态):同样落默认锚,不读回上次项目
    localStorage.setItem('sx-welcome:project', '/w/repo');
    render(<WelcomeComposer conn={conn} presetSeq={2} onOpened={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose workspace project' }).textContent).toContain('Default workspace'));
    await waitFor(() => expect(localStorage.getItem('sx-welcome:project')).toBe(defaultRoot));
  });
});

describe('欢迎页远程工作区降级隐藏(Task 14)', () => {
  it('远程 root:隔离 pill 不渲染,分支 pill 照常(git 通道已支持远程);本地 root:隔离 pill 在', async () => {
    localStorage.setItem('sx-welcome:project', 'ssh://h1/home/u/repo');
    const conn = mkConn();
    // workspaces 桩同含远程行(useWelcomeWorkspaces 回源校验:登记表无此根会把 picked 回默认,
    // 远程门控便失真——数据面按 T7 真实形态出列)
    conn.workspaces = vi.fn(async () => [{ slug: 'repo', root: 'ssh://h1/home/u/repo', sessionCount: 0 }]);
    render(<WelcomeComposer conn={conn} onOpened={vi.fn()} />);
    await screen.findByText('main'); // 分支清单到齐(gitBranches 远程可答,当前分支入 pill)
    expect(screen.queryByRole('button', { name: 'isolate workspace' })).toBeNull(); // worktree 入口隐藏
    expect(screen.getByRole('button', { name: 'git branch' })).toBeDefined(); // 分支 pill 不受累
  });

  it('本地 root:隔离 pill 照常渲染(现行语义零变化)', async () => {
    localStorage.setItem('sx-welcome:project', '/w/repo');
    const conn = mkConn();
    render(<WelcomeComposer conn={conn} onOpened={vi.fn()} />);
    await screen.findByText('main'); // 分支清单到齐(分支未播种,pill 显当前分支)
    expect(screen.getByRole('button', { name: 'isolate workspace' })).toBeDefined();
  });

  it('full-access 远程提示:权限菜单 full-access 行与 pill 悬浮提示注明「将在远程机器执行」;本地无注脚', async () => {
    localStorage.setItem('sx-welcome:project', 'ssh://h1/home/u/repo');
    const conn = mkConn();
    conn.workspaces = vi.fn(async () => [{ slug: 'repo', root: 'ssh://h1/home/u/repo', sessionCount: 0 }]); // 远程行在册(防 picked 回默认)
    render(<WelcomeComposer conn={conn} onOpened={vi.fn()} />);
    const pill = await screen.findByRole('button', { name: 'approval mode' });
    expect(pill.getAttribute('data-tip')).toContain('Runs on the remote machine'); // 缺省 full-access
    fireEvent.click(pill); // 权限菜单
    const menu = await screen.findByRole('menu', { name: 'approval mode menu' });
    expect(menu.textContent).toContain('Runs on the remote machine');
  });

  it('修复环 F1:本地武装隔离后切远程根 → 发送载荷不携 worktree=true(发送单点远程守卫)', async () => {
    localStorage.setItem('sx-welcome:project', '/w/repo');
    localStorage.setItem('sx-welcome:isolate', '1'); // 本地 git 仓武装(持久恢复单闸)
    const conn = mkConn();
    // 清单本地+远程两行(远程 basename 唯一,防同名命中本地行;远程行在册防 picked 回默认)
    conn.workspaces = vi.fn(async () => [
      { slug: 'repo', root: '/w/repo', sessionCount: 0 },
      { slug: 'remote', root: 'ssh://h1/home/remote-proj', sessionCount: 0 },
    ]);
    const onOpened = vi.fn();
    render(<WelcomeComposer conn={conn} onOpened={onOpened} />);
    await screen.findByText('main'); // 本地分支到齐
    const pill = screen.getByRole('button', { name: 'isolate workspace' });
    expect(pill.getAttribute('aria-pressed')).toBe('true'); // 武装态已恢复
    fireEvent.change(screen.getByLabelText('welcome goal'), { target: { value: 'do it' } });
    // 切远程 git 根(T9 通道拉到分支清单)
    fireEvent.click(screen.getByRole('button', { name: 'Choose workspace project' }));
    const menu = await screen.findByRole('menu', { name: 'Projects' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'remote-proj' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'isolate workspace' })).toBeNull()); // pill 随远程根隐藏
    fireEvent.click(screen.getByRole('button', { name: 'send' }));
    await waitFor(() =>
      // 守卫锚:worktree 参数恒 false——未修前 isolateArmed=true 会弹「将创建新分支」框,发送不发生
      expect(conn.newSession).toHaveBeenCalledWith('ssh://h1/home/remote-proj', undefined, false, undefined),
    );
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith('s9', 'ssh://h1/home/remote-proj', 'do it', undefined));
  });

  it('full-access 本地:零远程注脚(菜单与 pill tip 均不注)', async () => {
    localStorage.setItem('sx-welcome:project', '/w/repo');
    const conn = mkConn();
    render(<WelcomeComposer conn={conn} onOpened={vi.fn()} />);
    const pill = await screen.findByRole('button', { name: 'approval mode' });
    expect(pill.getAttribute('data-tip')).not.toContain('Runs on the remote machine');
    fireEvent.click(pill);
    const menu = await screen.findByRole('menu', { name: 'approval mode menu' });
    expect(menu.textContent).not.toContain('Runs on the remote machine');
  });
});

describe('欢迎页模型清单 config-changed 重拉(2026-12-06 用户报障「新加的模型不在模型列表」)', () => {
  it('设置页加模型落库帧到来即重拉 settings:模型菜单出现新模型,不再滞留挂载快照', async () => {
    const conn = mkConn();
    const subscribers: Array<(f: { resource: string }) => void> = [];
    (conn as unknown as { onConfigChanged: unknown }).onConfigChanged = vi.fn((cb: (f: { resource: string }) => void) => {
      subscribers.push(cb);
      return () => undefined;
    });
    const choices: { list: Array<{ id: string }> } = { list: [{ id: 'glm-5.3' }] };
    let pulls = 0;
    const settingsMock = vi.fn(async () => {
      pulls += 1;
      return { keys: [], providers: { choices: choices.list } };
    });
    (conn as unknown as { settings: unknown }).settings = settingsMock;
    render(<WelcomeComposer conn={conn} onOpened={vi.fn()} />);
    // 挂载快照:菜单只有旧清单一枚
    fireEvent.click(await screen.findByRole('button', { name: 'model' }));
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['glm-5.3']);
    // 设置页 modelAdd 落库:daemon config-changed('providers') 帧直发 → 重拉 settings
    choices.list = [{ id: 'glm-5.3' }, { id: 'glm-5.4' }];
    const pullsBefore = pulls;
    for (const cb of subscribers) cb({ resource: 'providers' });
    await screen.findByText('glm-5.4'); // 菜单在场,重拉后新模型即刻出现
    expect(pulls).toBeGreaterThan(pullsBefore); // 帧到即重拉(composer 内 voice-input 等他消费面不钉绝对次数)
  });
});
