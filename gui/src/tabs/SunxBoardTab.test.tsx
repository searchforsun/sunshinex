import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { setLanguage } from '../i18n';
import { SunxBoardTab } from './SunxBoardTab';
import type { Connection } from '../connection';
import type { SessionRow } from '../connection';
import type { Delegation } from '../projection';

// i18n 语言钉:断言走中文文案(pinned-section.test 同款先例)
setLanguage('zh');

/**
 * SUNX 总览页直测(sunx P2 Task 8,spec §17.3;P3 Task 3 数据源改向适配):顶部聚合条(运行中
 * 实例/进行中任务/等待确认)+卡片网格(按工作区分节)+「新建 Sunx」入口卡开弹窗;卡片点击上抛开
 * 实例目标;刷新钮重拉;快照走 bumpSeq:false 只读通道;空态文案;快照失败行降级不炸。
 * P3 Task 3:数据源=GET /sunx/sessions(conn.sunxSessions 单点——不逐工作区 sessionsOf、不拉
 * workspaces;kind 服务端恒 'sunx',sunxRowsOf 前端 kind/root 守卫留作降级防线)。
 */

const del = (id: string, status: Delegation['status'], over: Partial<Delegation> = {}): Delegation => ({
  id,
  kind: 'subagent',
  label: `agent ${id}`,
  status,
  startedAt: 500,
  ...over,
});

const sunxRow = (id: string, over: Partial<SessionRow> = {}): SessionRow => ({
  id,
  file: `${id}.jsonl`,
  updatedAt: 1_000,
  title: `Sunx ${id}`,
  kind: 'sunx',
  root: 'D:/w/alpha',
  ...over,
} as SessionRow);

const snapResp = (delegations: Delegation[], pending?: unknown[]) => ({
  messages: [],
  board: { tasks: {}, seq: 0 },
  delegations,
  status: 'running',
  ...(pending !== undefined ? { pending } : {}),
});

/** conn 桩:sunxSessions/sessionSnapshot 两面 + NewSunxDialog 三方法(开弹窗才触)——
 *  P3 Task 3 数据源改向:总览页不再走 workspaces/sessionsOf(桩即无此面,误用即炸=红检) */
function stubConn(opts: {
  sunxRows?: SessionRow[];
  snapshot?: (id: string) => Promise<unknown>;
  snapshotBoom?: boolean;
  tasks?: (id: string) => Promise<unknown[]>;
}) {
  const calls = {
    snapshotArgs: [] as Array<{ id: string; opts: { bumpSeq?: boolean } | undefined }>,
    sunxCalls: 0,
  };
  const conn = {
    sunxSessions: () => {
      calls.sunxCalls += 1;
      return Promise.resolve(opts.sunxRows ?? []);
    },
    sessionSnapshot: (id: string, _page: unknown, o: { bumpSeq?: boolean } | undefined) => {
      calls.snapshotArgs.push({ id, opts: o });
      if (opts.snapshotBoom) return Promise.reject(new Error('snapshot 404'));
      return Promise.resolve(opts.snapshot?.(id) ?? snapResp([]));
    },
    sessionTasks: (id: string) => Promise.resolve(opts.tasks?.(id) ?? []),
    // NewSunxDialog 面(入口卡开弹窗才触;弹窗挂 use-welcome-workspaces 工作区下拉)
    workspaces: () => Promise.resolve([{ slug: 'alpha', root: 'D:/w/alpha', mtime: 1, sessionCount: 1 }]),
    createWorkspace: () => Promise.resolve({ ok: true as const, root: 'D:/w/alpha', slug: 'alpha' }),
    locateWorkspace: () => Promise.resolve({ path: null }),
    sunxTemplates: () => Promise.resolve({ entries: [], warnings: [] }),
    dirpicker: () => Promise.resolve({ path: 'D:/', parent: 'D:', dirs: [] }),
    newSession: () => Promise.resolve({ sessionId: 'sx-new' }),
  };
  return { conn: conn as unknown as Connection, calls };
}

const alphaJ1 = () => stubConn({
  sunxRows: [
    sunxRow('j1', { liveSessionId: 'sx1', updatedAt: 900 }),
    sunxRow('j3', { updatedAt: 800 }), // 未挂载(无 liveSessionId):零快照+零账本
    { ...sunxRow('j4', { updatedAt: 700 }), kind: undefined }, // 杂散行:sunxRowsOf 前端守卫滤除(服务端恒 sunx,降级防线)
  ],
  // 任务账本(dispatch_task 的 spawn=kind 'subagent' 在册;后台任务页签同源):running 2/done 1/stopped 1
  tasks: () =>
    Promise.resolve([
      { id: 't1', kind: 'subagent', label: '任务一', status: 'running', startedAt: 100 },
      { id: 't2', kind: 'subagent', label: '任务二', status: 'running', startedAt: 200 },
      { id: 't3', kind: 'subagent', label: '任务三', status: 'done', startedAt: 300, endedAt: 400 },
      { id: 't4', kind: 'subagent', label: '任务四', status: 'stopped', startedAt: 500, endedAt: 600 },
    ]),
  snapshot: () =>
    Promise.resolve(
      snapResp(
        [del('d1', 'running'), del('d2', 'paused'), del('d3', 'done'), del('d4', 'failed')],
        [{ pid: 'p1', kind: 'approval' }, { pid: 'p2', kind: 'ask' }],
      ),
    ),
});

describe('SunxBoardTab(SUNX 总览页 sunx P2 Task 8;P3 Task 3 数据源改向)', () => {
  it('数据源=GET /sunx/sessions:不拉 workspaces、不逐工作区 sessionsOf(sunxSessions 单点)', async () => {
    const { conn, calls } = alphaJ1();
    render(<SunxBoardTab conn={conn} />);
    await waitFor(() => expect(screen.getByText('Sunx j1')).toBeDefined(), { timeout: 2000 });
    expect(calls.sunxCalls).toBe(1);
    expect(calls.snapshotArgs).toHaveLength(1); // 仅 live 行拉快照
  });

  it('groupId 群隔离（2026-11-27）：只列本群未归档行，外群/归档不上面板', async () => {
    const { conn } = stubConn({
      sunxRows: [
        sunxRow('j1', { groupId: 'grp_x' }),
        sunxRow('j2', { groupId: 'grp_y' }),
        sunxRow('j3', { groupId: 'grp_x', archived: true }),
      ],
    });
    render(<SunxBoardTab conn={conn} groupId="grp_x" />);
    await waitFor(() => expect(screen.getByText('Sunx j1')).toBeDefined(), { timeout: 2000 });
    expect(screen.queryByText('Sunx j2')).toBeNull();
    expect(screen.queryByText('Sunx j3')).toBeNull();
  });

  it('卡片网格+聚合条:行过滤降级防线、按工作区分节(R10)、进行中/完成/等待确认计数;快照 bumpSeq:false 只读', async () => {
    const { conn, calls } = alphaJ1();
    render(<SunxBoardTab conn={conn} />);
    await waitFor(() => expect(screen.getByText('Sunx j1')).toBeDefined(), { timeout: 2000 });
    // 聚合条:运行中实例 1 / 账本五态(进行中任务 2·完成 1·已取消 1,等待/失败零不显)/等待确认 2
    // (仅 j1 挂载且带快照;卡片徽标另有「等待确认」文本,聚合条按 aria 容器定位)
    const stats = screen.getByLabelText('sunx board aggregate').textContent ?? '';
    expect(stats).toContain('运行中 1');
    expect(stats).toContain('进行中任务 2');
    expect(stats).toContain('完成 1');
    expect(stats).toContain('已取消 1');
    expect(stats).toContain('等待确认 2');
    expect(stats).not.toContain('等待 1'); // 零计数 chip 不显(团队板「等待」桶零=隐)
    // 卡片五态 chips:进行中 2/完成 1/已取消 1(账本同源计数,点=tb-status-dot 同件);未挂载零计数;杂散行滤除
    const card = screen.getByText('Sunx j1').closest('button')!;
    const progress = card.querySelector('.sx-sunxboard-progress')?.textContent ?? '';
    expect(progress).toContain('进行中 2');
    expect(progress).toContain('完成 1');
    expect(progress).toContain('已取消 1');
    expect(progress).not.toContain('等待'); // 「等待」桶零=不显
    expect(card.querySelector('.sx-sunxboard-progress .tb-status-dot.task-status-running')).not.toBeNull();
    expect(screen.queryByText('Sunx j4')).toBeNull();
    // 未挂载行在卡(降级零计数),快照只对 sx1 拉一次且带 bumpSeq:false
    expect(screen.getByText('Sunx j3')).toBeDefined();
    expect(calls.snapshotArgs).toHaveLength(1);
    expect(calls.snapshotArgs[0]!.id).toBe('sx1');
    expect(calls.snapshotArgs[0]!.opts).toEqual({ bumpSeq: false });
    // 等待确认徽标在场(挂起 2)
    expect(screen.getAllByText(/等待确认/).length).toBeGreaterThanOrEqual(2); // 聚合条+卡片徽标
    // 工作区小节头(R10):wsName 走行 root basename
    expect(screen.getByText('alpha')).toBeDefined();
  });

  it('点卡片上抛开实例目标(journalId+root,attachSunx 链由 App 承担)', async () => {
    const { conn } = alphaJ1();
    const onOpenInstance = vi.fn();
    render(<SunxBoardTab conn={conn} onOpenInstance={onOpenInstance} />);
    await waitFor(() => expect(screen.getByText('Sunx j1')).toBeDefined(), { timeout: 2000 });
    fireEvent.click(screen.getByText('Sunx j1'));
    expect(onOpenInstance).toHaveBeenCalledWith({ journalId: 'j1', root: 'D:/w/alpha' });
  });

  it('「新建 Sunx」入口卡开创建弹窗(复用 NewSunxDialog;portal 到 body)', async () => {
    const { conn } = alphaJ1();
    render(<SunxBoardTab conn={conn} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'new sunx' })).toBeDefined(), { timeout: 2000 });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'new sunx' }));
    expect(screen.getByRole('dialog', { name: '新建 Sunx' })).toBeDefined();
  });

  it('刷新钮重拉(sunxSessions 再走一轮);加载在途转圈', async () => {
    const { conn, calls } = alphaJ1();
    render(<SunxBoardTab conn={conn} />);
    await waitFor(() => expect(screen.getByText('Sunx j1')).toBeDefined(), { timeout: 2000 });
    expect(calls.sunxCalls).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }));
    await waitFor(() => expect(calls.sunxCalls).toBe(2), { timeout: 2000 });
    await waitFor(() => expect(calls.snapshotArgs).toHaveLength(2), { timeout: 2000 });
  });

  it('空态:空列=空态文案+入口卡仍在(零卡片零节)', async () => {
    const { conn } = stubConn({ sunxRows: [] });
    render(<SunxBoardTab conn={conn} />);
    await waitFor(() => expect(screen.getByText(/还没有 Sunx 实例/)).toBeDefined(), { timeout: 2000 });
    expect(screen.getByRole('button', { name: 'new sunx' })).toBeDefined();
  });

  it('快照失败行降级:live 点仍在(行标注,tb-status-dot 转动环)、五态归零(暂无任务)、无等待确认徽标,整页不炸', async () => {
    const { conn } = stubConn({
      sunxRows: [sunxRow('j1', { liveSessionId: 'sx1' })],
      snapshotBoom: true,
      tasks: () => Promise.resolve([{ id: 't1', kind: 'subagent', label: '任务一', status: 'done', startedAt: 100, endedAt: 200 }]),
    });
    render(<SunxBoardTab conn={conn} />);
    await waitFor(() => expect(screen.getByText('Sunx j1')).toBeDefined(), { timeout: 2000 });
    const card = screen.getByText('Sunx j1').closest('button')!;
    // live 点=tb-status-dot 转动环(团队板同件,2026-11-16 用户裁定图标对齐)
    expect(card.querySelector('.tb-status-dot.task-status-running')).not.toBeNull();
    // 快照缺席:等待确认退行级(行级 awaiting=false=0)→零徽标;账本计数照用(完成 1)
    expect(card.textContent).toContain('完成 1');
    // 聚合条等待确认=0(快照缺席不计)→零 chip 不显;卡片无徽标——整页零「等待确认」
    expect(screen.queryAllByText(/等待确认/)).toHaveLength(0);
  });

  it('sunxSessions 拉取失败:整页空卡网格降级不炸(空态文案在场)', async () => {
    const conn = {
      sunxSessions: () => Promise.reject(new Error('503')),
      sessionSnapshot: () => Promise.reject(new Error('404')),
      sessionTasks: () => Promise.reject(new Error('404')),
    } as unknown as Connection;
    render(<SunxBoardTab conn={conn} />);
    await waitFor(() => expect(screen.getByText(/还没有 Sunx 实例/)).toBeDefined(), { timeout: 2000 });
    expect(screen.getByRole('button', { name: 'new sunx' })).toBeDefined();
  });
});


describe('SunxBoardTab 顶部行结构', () => {
  it('第一行=刷新钮+搜索行,第二行=运行中/完成/等待确认等状态统计', async () => {
    const { conn } = stubConn({ sunxRows: [sunxRow('a', { title: 'Alpha Bot' })] });
    const { container } = render(<SunxBoardTab conn={conn} />);
    await waitFor(() => expect(container.querySelectorAll('.sx-sunxboard-card')).toHaveLength(1));
    const bar = container.querySelector('.sx-sunxboard .insight-bar')!;
    expect(bar.querySelector('button[aria-label="refresh"]')).not.toBeNull();
    expect(bar.querySelector('input[aria-label="搜索 Sunx 实例"]')).not.toBeNull();
    expect(bar.querySelector('.sx-sunxboard-stats')).toBeNull();
    const stats = container.querySelector('.sx-sunxboard .sx-sunxboard-stats')!;
    expect(stats).not.toBeNull();
    expect(stats.closest('.insight-bar')).toBeNull();
    expect(stats.textContent).toContain('运行中');
  });
});

describe('SunxBoardTab 搜索过滤', () => {
  it('顶部搜索过滤卡片(名称/工作区),无匹配显示空态', async () => {
    const { conn } = stubConn({
      sunxRows: [sunxRow('a', { title: 'Alpha Bot', root: 'D:/w/alpha' }), sunxRow('b', { title: 'Beta Bot', root: 'D:/w/beta' })],
    });
    const { container } = render(<SunxBoardTab conn={conn} />);
    await waitFor(() => expect(container.querySelectorAll('.sx-sunxboard-card')).toHaveLength(2));
    const input = container.querySelector('input[aria-label="搜索 Sunx 实例"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    fireEvent.change(input, { target: { value: 'Beta' } });
    expect(container.querySelectorAll('.sx-sunxboard-card')).toHaveLength(1);
    expect(container.textContent).toContain('Beta Bot');
    fireEvent.change(input, { target: { value: 'no-such' } });
    expect(container.textContent).toContain('无匹配 Sunx 实例');
  });
});
