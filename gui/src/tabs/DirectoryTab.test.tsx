/**
 * DirectoryTab 组件级测试(自 App.test G8b 目录标签簇下沉——2026-10-27 目录页签退役,树挪入
 * 左菜单 dirview 后,App 级「+菜单开目录」入口不存在;树惰拉/截断/重试/会话切换重置行为在
 * 组件面 verbatim 承接。文件行开标签经 openTab 回调断言,不再经 App 标签条)
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { DirectoryTab, TREE_POLL_MS } from './DirectoryTab';
import { notifyGitChanged } from '../pages/chat/use-live-changes';
import type { Connection, TreeResp } from '../connection';
// 语言由 test-setup 钉 en(断言面以 en 书写)

/** 目录树桩:treeByPath(会话无关)/treeBySession(会话维)/treeReject(错误注入);调用记录。
 *  changesSets=/changes 信号队列(按调用序取,末位粘滞;缺省 branch='' = 非 git → 信号缺场,
 *  既有用例零行为变化) */
interface TreeStub {
  treeCalls: Array<[string, string]>;
  openTabCalls: Array<[string, { path?: string } | undefined]>;
  treeByPath: Record<string, TreeResp>;
  treeBySession: Record<string, Record<string, TreeResp>>;
  treeReject: Error | null;
  changesSets: Array<{ branch: string; files: Array<{ path: string; status: string; added: number | null; deleted: number | null }> }>;
  changesCalls: number;
  tree(sessionId: string, path?: string): Promise<TreeResp>;
  sessionChanges(sessionId: string): Promise<{ branch: string; files: Array<{ path: string; status: string; added: number | null; deleted: number | null }> }>;
}

function stubConn(): { conn: Connection & TreeStub; treeCalls: Array<[string, string]>; openTabCalls: Array<[string, { path?: string } | undefined]> } {
  const treeCalls: Array<[string, string]> = [];
  const openTabCalls: Array<[string, { path?: string } | undefined]> = [];
  const conn = {
    treeCalls,
    openTabCalls,
    treeByPath: {} as Record<string, TreeResp>,
    treeBySession: {} as Record<string, Record<string, TreeResp>>,
    treeReject: null as Error | null,
    changesSets: [] as Array<{ branch: string; files: Array<{ path: string; status: string; added: number | null; deleted: number | null }> }>,
    changesCalls: 0,
    tree(sessionId: string, path?: string): Promise<TreeResp> {
      treeCalls.push([sessionId, path ?? '']);
      if (this.treeReject !== null) return Promise.reject(this.treeReject);
      const p = path ?? '';
      const bySession = this.treeBySession[sessionId]?.[p];
      if (bySession !== undefined) return Promise.resolve(bySession);
      return Promise.resolve(this.treeByPath[p] ?? { entries: [] });
    },
    sessionChanges(_sessionId: string): Promise<{ branch: string; files: Array<{ path: string; status: string; added: number | null; deleted: number | null }> }> {
      this.changesCalls += 1;
      const i = Math.min(this.changesCalls - 1, this.changesSets.length - 1);
      const set = this.changesSets[i];
      if (set === undefined) return Promise.resolve({ branch: '', files: [] });
      return Promise.resolve(set);
    },
  };
  return { conn: conn as Connection & TreeStub, treeCalls, openTabCalls };
}

function mountTab(conn: Connection, sessionId: string, openTabCalls: Array<[string, { path?: string } | undefined]>): void {
  render(
    <DirectoryTab
      conn={conn}
      sessionId={sessionId}
      root="/w/root-a"
      openTab={(type, params) => openTabCalls.push([type, params])}
    />,
  );
}

const click = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};

beforeEach(() => {
  cleanup();
  localStorage.clear(); // 目录展开态按项目持久化:用例间隔离
});

describe('DirectoryTab(左菜单 dirview 承载的目录树;原 G8b 目录标签簇)', () => {
  it('mount 拉 root → 展开 dirA 惰拉单层 → 点文件行走 openTab(file);收起保留缓存零重拉', async () => {
    const { conn, treeCalls, openTabCalls } = stubConn();
    conn.treeByPath = {
      '': { entries: [{ name: 'dirA', kind: 'dir' }, { name: 'fileB.ts', kind: 'file' }] },
      dirA: { entries: [{ name: 'fileA.ts', kind: 'file' }] },
    };
    mountTab(conn, 's1', openTabCalls);
    // mount 拉 root:tree(s1, '') 一笔;根级行列表在场(目录行+文件行)
    await waitFor(() => expect(treeCalls).toEqual([['s1', '']]));
    expect(screen.getByRole('button', { name: 'dirA' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'fileB.ts' })).toBeDefined();
    // 展开 dirA:惰拉单层(path 拼合 = name)→ 子文件行在场
    click('dirA');
    await waitFor(() => expect(treeCalls).toEqual([['s1', ''], ['s1', 'dirA']]));
    expect(screen.getByRole('button', { name: 'fileA.ts' })).toBeDefined();
    // 收起:子层退场但缓存保留——再展开不再拉(treeCalls 仍两笔)
    click('dirA');
    expect(screen.queryByRole('button', { name: 'fileA.ts' })).toBeNull();
    click('dirA');
    expect(screen.getByRole('button', { name: 'fileA.ts' })).toBeDefined();
    expect(treeCalls).toHaveLength(2);
    // 点文件行:绝对路径开签(root=/w/root-a)
    click('fileA.ts');
    expect(openTabCalls).toEqual([['file', { path: '/w/root-a/dirA/fileA.ts' }]]);
    // 拖文件/目录载荷亦为绝对路径(跨项目 composer @ 账本)
    const fileBtn = screen.getByRole('button', { name: 'fileB.ts' });
    const dt = { setData: vi.fn(), effectAllowed: '' } as unknown as DataTransfer;
    fireEvent.dragStart(fileBtn, { dataTransfer: dt });
    expect(dt.setData).toHaveBeenCalledWith('text/sunshinex-file', '/w/root-a/fileB.ts');
    const dirBtn = screen.getByRole('button', { name: 'dirA' });
    const dt2 = { setData: vi.fn(), effectAllowed: '' } as unknown as DataTransfer;
    fireEvent.dragStart(dirBtn, { dataTransfer: dt2 });
    expect(dt2.setData).toHaveBeenCalledWith('text/sunshinex-file', '/w/root-a/dirA/');
  });

  it('git 忽略目录整棵子树灰显:ignored 折叠映射下子目录/文件继承 sx-tree-ignored', async () => {
    const { conn, openTabCalls } = stubConn();
    conn.treeByPath = {
      '': { entries: [{ name: '.agents', kind: 'dir' }, { name: 'src', kind: 'dir' }] },
      '.agents': { entries: [{ name: 'skills', kind: 'dir' }] },
      '.agents/skills': { entries: [{ name: 'foo.md', kind: 'file' }] },
      src: { entries: [{ name: 'main.ts', kind: 'file' }] },
    };
    (conn as unknown as { gitStatus: () => Promise<{ branch: string; map: Record<string, string> }> }).gitStatus = vi.fn(async () => ({
      branch: 'main',
      map: { '.agents': 'ignored' },
    }));
    mountTab(conn, 's1', openTabCalls);
    await waitFor(() => expect(screen.getByRole('button', { name: '.agents' }).className).toContain('sx-tree-ignored'));
    click('.agents');
    await waitFor(() => expect(screen.getByRole('button', { name: 'skills' })).toBeDefined());
    expect(screen.getByRole('button', { name: 'skills' }).className).toContain('sx-tree-ignored');
    click('skills');
    await waitFor(() => expect(screen.getByRole('button', { name: 'foo.md' })).toBeDefined());
    expect(screen.getByRole('button', { name: 'foo.md' }).className).toContain('sx-tree-ignored');
    click('src');
    await waitFor(() => expect(screen.getByRole('button', { name: 'main.ts' })).toBeDefined());
    expect(screen.getByRole('button', { name: 'main.ts' }).className).not.toContain('sx-tree-ignored');
  });

  it('项目名头行与搜索头固定在滚动区外,滑动目录树不隐藏项目名', async () => {
    const { conn, openTabCalls } = stubConn();
    conn.treeByPath = { '': { entries: [{ name: 'dirA', kind: 'dir' }] } };
    const { container } = render(
      <DirectoryTab conn={conn} sessionId="s1" root="/w/root-a" openTab={(type, params) => openTabCalls.push([type, params])} />,
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'dirA' })).toBeDefined());
    const tree = container.querySelector('.sx-tree')!;
    expect(Array.from(tree.children).slice(0, 2).map((el) => el.className)).toEqual(['sx-tree-head', 'sx-tree-searchhead']);
    const scroll = Array.from(tree.children).find((el) => el.classList.contains('sx-tree-scroll'))!;
    expect(scroll).toBeDefined();
    expect(scroll.querySelector('.sx-tree-head')).toBeNull();
    expect(scroll.querySelector('.sx-tree-searchhead')).toBeNull();
    expect(scroll.querySelector('.sx-tree-row')).not.toBeNull();
  });

  it('目录展开态按项目持久化:返回重开自动恢复展开并加载已展开层;其他项目不继承', async () => {
    const { conn, openTabCalls } = stubConn();
    conn.treeByPath = {
      '': { entries: [{ name: '.agents', kind: 'dir' }] },
      '.agents': { entries: [{ name: 'skills', kind: 'dir' }] },
      '.agents/skills': { entries: [{ name: 'foo.md', kind: 'file' }] },
    };
    const open = (sessionId: string, root: string) => (
      <DirectoryTab conn={conn} sessionId={sessionId} root={root} openTab={(type, params) => openTabCalls.push([type, params])} />
    );
    const first = render(open('s1', '/w/root-a'));
    await waitFor(() => expect(screen.getByRole('button', { name: '.agents' })).toBeDefined());
    click('.agents');
    await waitFor(() => expect(screen.getByRole('button', { name: 'skills' })).toBeDefined());
    click('skills');
    await waitFor(() => expect(screen.getByRole('button', { name: 'foo.md' })).toBeDefined());
    first.unmount();
    const second = render(open('s2', '/w/root-a'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'foo.md' })).toBeDefined());
    expect(screen.getByRole('button', { name: '.agents' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'skills' }).getAttribute('aria-expanded')).toBe('true');
    second.unmount();
    render(open('s3', '/w/root-b'));
    await waitFor(() => expect(screen.getByRole('button', { name: '.agents' })).toBeDefined());
    expect(screen.getByRole('button', { name: '.agents' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'foo.md' })).toBeNull();
  });

  it('truncated 标记:桩返 truncated:true → 行尾「...已截断」;子层拉失败 → 行内错误消息', async () => {
    const { conn, openTabCalls } = stubConn();
    conn.treeByPath = { '': { entries: [{ name: 'dirA', kind: 'dir' }], truncated: true } };
    mountTab(conn, 's1', openTabCalls);
    await waitFor(() => expect(screen.getByText(/已截断|truncated/)).toBeDefined()); // root 级截断标记
    conn.treeReject = new Error('/session/s1/tree?path=dirA -> 404');
    click('dirA');
    await waitFor(() => expect(screen.getByText('/session/s1/tree?path=dirA -> 404')).toBeDefined()); // 行内错误态
  });

  it('错误层重试:展开失败 → 收起再展开重拉(错误态缓存不命中跳过)→ 第二笔成功行在场', async () => {
    const { conn, treeCalls, openTabCalls } = stubConn();
    conn.treeByPath = {
      '': { entries: [{ name: 'dirA', kind: 'dir' }] },
      dirA: { entries: [{ name: 'fileA.ts', kind: 'file' }] },
    };
    mountTab(conn, 's1', openTabCalls);
    await waitFor(() => expect(screen.getByRole('button', { name: 'dirA' })).toBeDefined());
    // 首拉 dirA 失败:层落 error 行内态
    conn.treeReject = new Error('/session/s1/tree?path=dirA -> 500');
    click('dirA');
    await waitFor(() => expect(screen.getByText('/session/s1/tree?path=dirA -> 500')).toBeDefined());
    // 收起再展开:错误层清除重拉(而非 nodes.has 命中跳过)→ 第二笔 dirA 成功 → 子文件行在场
    conn.treeReject = null;
    click('dirA'); // 收起
    click('dirA'); // 再展开 → 重拉
    await waitFor(() => expect(screen.getByRole('button', { name: 'fileA.ts' })).toBeDefined());
    expect(treeCalls).toEqual([['s1', ''], ['s1', 'dirA'], ['s1', 'dirA']]); // dirA 两笔(重试面)
  });

  it('会话切换:层缓存+展开集随 sessionId 整体重置 + root 重拉——前会话陈旧子层根除', async () => {
    const { conn, treeCalls, openTabCalls } = stubConn();
    // 两会话同名目录 dirA 而子层各异(s1 层=fileA.ts / s2 层=fileB.ts)——陈旧层缓存唯一可观测形
    conn.treeBySession = {
      s1: {
        '': { entries: [{ name: 'dirA', kind: 'dir' }] },
        dirA: { entries: [{ name: 'fileA.ts', kind: 'file' }] },
      },
      s2: {
        '': { entries: [{ name: 'dirA', kind: 'dir' }] },
        dirA: { entries: [{ name: 'fileB.ts', kind: 'file' }] },
      },
    };
    const { rerender } = render(
      <DirectoryTab conn={conn} sessionId="s1" root="/w/root-a" openTab={(type, params) => openTabCalls.push([type, params])} />,
    );
    await waitFor(() => expect(treeCalls).toEqual([['s1', '']]));
    click('dirA');
    await waitFor(() => expect(treeCalls).toEqual([['s1', ''], ['s1', 'dirA']]));
    expect(screen.getByRole('button', { name: 'fileA.ts' })).toBeDefined();
    // 直切 s2:重挂面(key 变更)由父层保证;本契约断言 sessionId prop 变更即整体重置
    rerender(
      <DirectoryTab conn={conn} sessionId="s2" root="/w/root-a" openTab={(type, params) => openTabCalls.push([type, params])} />,
    );
    await waitFor(() => expect(treeCalls).toEqual([['s1', ''], ['s1', 'dirA'], ['s2', '']]));
    expect(screen.queryByRole('button', { name: 'fileA.ts' })).toBeNull(); // 展开集已清:未展开不渲染
    click('dirA');
    await waitFor(() => expect(treeCalls).toEqual([['s1', ''], ['s1', 'dirA'], ['s2', ''], ['s2', 'dirA']]));
    expect(screen.getByRole('button', { name: 'fileB.ts' })).toBeDefined(); // s2 层(非陈旧 s1 层)
    expect(screen.queryByRole('button', { name: 'fileA.ts' })).toBeNull();
    // 文件行绝对路径开档(跨会话同 root 仍 abs;readFile 由 App 标签体承接)
    click('fileB.ts');
    expect(openTabCalls).toEqual([['file', { path: '/w/root-a/dirA/fileB.ts' }]]);
  });

  it('工作区变动感知(2026-12-16 用户裁定):/changes 信号差 → 已载层原位静默重拉(root+展开层,展开态保留);同值信号零重拉', async () => {
    const { conn, treeCalls } = stubConn();
    conn.treeByPath = {
      '': { entries: [{ name: 'dirA', kind: 'dir' }] },
      dirA: { entries: [{ name: 'fileA.ts', kind: 'file' }] },
    };
    // 信号队列按调用序取、末位粘滞:①mount 基线 ②同值事件(不触发刷新) ③差异事件(触发刷新)
    conn.changesSets = [
      { branch: 'main', files: [{ path: 'dirA/fileA.ts', status: 'untracked', added: null, deleted: null }] },
      { branch: 'main', files: [{ path: 'dirA/fileA.ts', status: 'untracked', added: null, deleted: null }] },
      {
        branch: 'main',
        files: [
          { path: 'dirA/fileA.ts', status: 'untracked', added: null, deleted: null },
          { path: 'newfile.ts', status: 'untracked', added: null, deleted: null },
        ],
      },
    ];
    mountTab(conn, 's1', []);
    await waitFor(() => expect(treeCalls).toEqual([['s1', '']])); // mount:root 一笔+基线信号落定
    click('dirA');
    await waitFor(() => expect(treeCalls).toEqual([['s1', ''], ['s1', 'dirA']]));
    // 同值信号:git-changed 事件触发 /changes 重拉,变动集未变 → 树层零重拉
    // (先出 250ms 同会话在途共享窗——窗口内事件命中共享 Promise,fetcher 不再调用)
    await new Promise((r) => setTimeout(r, 260));
    notifyGitChanged();
    await waitFor(() => expect(conn.changesCalls).toBe(2));
    await new Promise((r) => setTimeout(r, 260)); // 重拉落定+信号效应跑完+出共享窗
    expect(treeCalls).toHaveLength(2);
    // 差异信号:变动集多了 newfile.ts → root+已载 dirA 层原位重拉(树桩已备新内容)
    conn.treeByPath[''] = { entries: [{ name: 'dirA', kind: 'dir' }, { name: 'newfile.ts', kind: 'file' }] };
    notifyGitChanged();
    await waitFor(() => expect(treeCalls).toEqual([['s1', ''], ['s1', 'dirA'], ['s1', ''], ['s1', 'dirA']]));
    expect(screen.getByRole('button', { name: 'newfile.ts' })).toBeDefined(); // 根层新内容原位呈现
    expect(screen.getByRole('button', { name: 'dirA' })).toBeDefined(); // 展开态保留(不折叠)
    expect(screen.getByRole('button', { name: 'fileA.ts' })).toBeDefined(); // 已载子层同批刷新
  });

  it('已载层 3s 轮询:非 git 工作区删除/新增自动入树(/changes 信号缺场也刷新)', async () => {
    const { conn, treeCalls } = stubConn();
    conn.treeByPath = {
      '': { entries: [{ name: 'agent-workspace', kind: 'dir' }] },
      'agent-workspace': { entries: [{ name: 'defect-1.md', kind: 'file' }, { name: 'keep.json', kind: 'file' }] },
    };
    // 捕获 DirectoryTab 的 3s 轮询回调:真实定时器保留(不扰 waitFor),测试手动触发一拍
    let poll: (() => void) | undefined;
    const origSetInterval = window.setInterval.bind(window) as (fn: TimerHandler, ms?: number) => number;
    const capture = ((fn: TimerHandler, ms?: number): number => {
      if (ms === TREE_POLL_MS) poll = fn as () => void;
      return origSetInterval(fn, ms);
    }) as unknown as typeof window.setInterval;
    const spy = vi.spyOn(window, 'setInterval').mockImplementation(capture);
    try {
      mountTab(conn, 's1', []);
      await waitFor(() => expect(treeCalls).toEqual([['s1', '']]));
      click('agent-workspace');
      await waitFor(() => expect(treeCalls).toEqual([['s1', ''], ['s1', 'agent-workspace']]));
      expect(screen.getByRole('button', { name: 'defect-1.md' })).toBeDefined();
      // 非 git 工作区(changes 分支空→信号恒 null):删除一个文件、新增一个文件
      conn.treeByPath[''] = { entries: [{ name: 'agent-workspace', kind: 'dir' }, { name: 'root-new.txt', kind: 'file' }] };
      conn.treeByPath['agent-workspace'] = { entries: [{ name: 'keep.json', kind: 'file' }] };
      expect(poll).toBeDefined();
      await act(async () => {
        poll!();
        await new Promise((r) => setTimeout(r, 0));
      });
      await waitFor(() => expect(screen.queryByRole('button', { name: 'defect-1.md' })).toBeNull());
      expect(screen.getByRole('button', { name: 'keep.json' })).toBeDefined();
      expect(screen.getByRole('button', { name: 'root-new.txt' })).toBeDefined();
      expect(treeCalls.filter(([, p]) => p === 'agent-workspace')).toHaveLength(2);
      expect(conn.changesCalls).toBe(1); // 全程只有挂载首拉:刷新来自轮询而非 /changes
    } finally {
      spy.mockRestore();
    }
  });

  it('静默重拉失败:保旧树且回滚信号基线,同信号下一拍可重试成功', async () => {
    const { conn, treeCalls } = stubConn();
    conn.treeByPath = {
      '': { entries: [{ name: 'dirA', kind: 'dir' }] },
      dirA: { entries: [{ name: 'fileA.ts', kind: 'file' }] },
    };
    conn.changesSets = [
      { branch: 'main', files: [{ path: 'dirA/fileA.ts', status: 'untracked', added: null, deleted: null }] },
      { branch: 'main', files: [{ path: 'new.ts', status: 'untracked', added: null, deleted: null }] },
    ];
    const baseChanges = conn.sessionChanges.bind(conn);
    conn.sessionChanges = async (sessionId: string) => {
      const r = await baseChanges(sessionId);
      return { branch: r.branch, files: r.files.map((f) => ({ ...f })) }; // 真实 /changes 每次新数组
    };
    mountTab(conn, 's1', []);
    await waitFor(() => expect(treeCalls).toEqual([['s1', '']]));
    click('dirA');
    await waitFor(() => expect(treeCalls).toEqual([['s1', ''], ['s1', 'dirA']]));
    await new Promise((r) => setTimeout(r, 260)); // 出 /changes 250ms 在途共享窗
    conn.treeReject = new Error('refetch boom');
    notifyGitChanged();
    await waitFor(() => expect(treeCalls).toHaveLength(4)); // root+dirA 静默重拉各失败一次
    expect(screen.getByRole('button', { name: 'dirA' })).toBeDefined(); // 失败保旧内容零破坏
    expect(screen.getByRole('button', { name: 'fileA.ts' })).toBeDefined();
    conn.treeReject = null;
    conn.treeByPath[''] = { entries: [{ name: 'dirA', kind: 'dir' }, { name: 'new.ts', kind: 'file' }] };
    await new Promise((r) => setTimeout(r, 260)); // 出共享窗
    notifyGitChanged(); // 同信号重拍:基线已回滚,须重试
    await waitFor(() => expect(treeCalls).toHaveLength(6));
    await waitFor(() => expect(screen.getByRole('button', { name: 'new.ts' })).toBeDefined());
  });

  it('全层级搜索:文件/目录分类条带计数;↑↓+Enter 打开命中(目录回树面定位,文件开签)', async () => {
    const { conn, openTabCalls } = stubConn();
    const searchTree = vi.fn(async () => ({
      results: [
        { name: 'dirA', path: 'dirA', kind: 'dir' as const },
        { name: 'a.ts', path: 'dirA/a.ts', kind: 'file' as const },
        { name: 'b.ts', path: 'b.ts', kind: 'file' as const },
      ],
    }));
    (conn as unknown as { searchTree: typeof searchTree }).searchTree = searchTree;
    conn.treeByPath = { '': { entries: [{ name: 'dirA', kind: 'dir' }] }, dirA: { entries: [{ name: 'a.ts', kind: 'file' }] } };
    mountTab(conn, 's1', openTabCalls);
    await waitFor(() => expect(conn.treeCalls).toEqual([['s1', '']]));
    const input = screen.getByLabelText('filter files') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'ts' } });
    await waitFor(() => expect(document.querySelectorAll('.sx-tree-file')).toHaveLength(3));
    // 分类条在搜索框下:全部/文件/目录(不显示数量)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['All', 'Files', 'Folders']);
    // 键盘:全部态第一条=目录 → Enter 清过滤回树面并逐层展开定位
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'a.ts' })).toBeDefined());
    expect(screen.queryAllByRole('tab')).toHaveLength(0); // 回树面分类条收起
    // 再搜:切文件分类,↓ 到 b.ts,Enter 开文件标签(绝对路径)
    fireEvent.change(input, { target: { value: 'ts' } });
    await waitFor(() => expect(document.querySelectorAll('.sx-tree-file')).toHaveLength(3));
    fireEvent.click(screen.getByRole('tab', { name: /Files/ }));
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(openTabCalls).toEqual([['file', { path: '/w/root-a/b.ts' }]]);
  });
});


/** 2026-12-09 用户裁定「侧栏本地和远程的目录都能打开」:远程会话树头设备切换段——此电脑档走
 *  treeByRoot(root 寻址 /app/tree,基=本机用户目录,行携带 abs),行开签载荷=行 abs(宿主机绝对
 *  路径,Files 读面形状判机接手);切回远程走会话树。 */
describe('DirectoryTab 此电脑设备切换', () => {
  it('远程会话切此电脑:treeByRoot 拉 homedir 树,行 abs 开签;切回远程走会话树', async () => {
    const { conn, treeCalls, openTabCalls } = stubConn();
    const treeByRootCalls: Array<[string, string]> = [];
    (conn as unknown as { treeByRoot: (root: string, path?: string) => Promise<TreeResp> }).treeByRoot = (root: string, path = '') => {
      treeByRootCalls.push([root, path]);
      return Promise.resolve({
        base: 'C:/Users/u',
        entries: [
          { name: 'docs', kind: 'dir' as const, abs: 'C:/Users/u/docs' },
          { name: 'n.txt', kind: 'file' as const, abs: 'C:/Users/u/n.txt' },
        ],
      });
    };
    render(
      <DirectoryTab
        conn={conn}
        sessionId="s1"
        root="ssh://h1/root/gitproj"
        openTab={(type, params) => openTabCalls.push([type, params])}
      />,
    );
    // 切此电脑:treeByRoot('', '') 拉 homedir 树;头行显「此电脑」
    fireEvent.click(screen.getByRole('button', { name: 'This PC' }));
    await waitFor(() => expect(treeByRootCalls).toEqual([['', '']]));
    expect(screen.getByText('This PC')).toBeDefined();
    // 点文件行:开签载荷=行 abs(宿主机绝对路径)
    click('n.txt');
    expect(openTabCalls).toEqual([['file', { path: 'C:/Users/u/n.txt' }]]);
    // 切回远程:走会话树(sessionId 寻址,零变化钉)
    fireEvent.click(screen.getByRole('button', { name: 'Remote host' }));
    await waitFor(() => expect(treeCalls).toEqual([['s1', ''], ['s1', '']]));
  });
});
