import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SubagentsTab } from './InsightTabs';
import { AgentActivitiesContext } from '../agent-activities-context';
import type { Connection } from '../connection';
import type { ExternalSessionOpBody, ExternalSessionView } from '../connection-types';
import type { AgentActivity } from './agent-activity';
import type { SubagentListRow } from '../pages/chat/use-chat-derived';

/** 子智能体卡外置控制条锚（external-acp P4 T7）：external 行（r.externalAgent 在场）追加
 *  状态点（state 映射色）+ mode 下拉（catalog.modes 在场才显）+ model 下拉
 *  （configOptions category==='model' select 在场才显）+ Stop（cancel）。
 *  数据面=externalSessionsList 懒拉（有 external 行才拉、每页签会话一次）以 key=label 匹配
 *  行（此处 label 行面=name）；op 成功重拉清单、失败静默降级（控制条隐藏、零错误横幅）。
 *  在途 loading 沿 loading-feedback 纪律：原地旋转+禁连点（下拉一并禁用）。 */

const rowOf = (over: Partial<SubagentListRow> & Pick<SubagentListRow, 'key' | 'name'>): SubagentListRow => ({
  origin: 'async',
  status: 'running',
  ts: Date.now() - 5_000,
  ...over,
});

const viewOf = (over: Partial<ExternalSessionView> & Pick<ExternalSessionView, 'key'>): ExternalSessionView => ({
  specId: 'dsh',
  state: 'ready',
  approval: 'ask',
  catalog: { configOptions: [], commands: [] },
  capabilities: { loadSession: false, sessionCapabilities: {}, promptCapabilities: {} },
  startedAt: 1,
  lastActivityAt: 1,
  pinned: false,
  ...over,
});

const CATALOG_FULL = {
  modes: { currentModeId: 'code', availableModes: [{ id: 'code', name: 'Code' }, { id: 'plan', name: 'Plan' }] },
  configOptions: [
    { id: 'model', name: 'Model', type: 'select' as const, category: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] },
    { id: 'other', name: 'Other', type: 'boolean' as const, currentValue: false },
  ],
  commands: [],
};

const connStub = (list: () => Promise<ExternalSessionView[]>, agents: () => Promise<unknown> = () => Promise.resolve([])) => {
  const externalSessionsList = vi.fn(list);
  const externalSessionOp = vi.fn((_sessionId: string, _body: ExternalSessionOpBody) => Promise.resolve<unknown>(undefined));
  const externalAgentsList = vi.fn(agents);
  return { conn: { externalSessionsList, externalSessionOp, externalAgentsList } as unknown as Connection, externalSessionsList, externalSessionOp, externalAgentsList };
};

const EXT_AGENTS = [
  { id: 'dsh', name: 'DeepSeek', description: 'd1', command: 'dsh' },
  { id: 'codex', name: 'Codex', command: 'codex' },
];

const openViewOf = (key: string): ExternalSessionView => ({
  key,
  specId: 'dsh',
  state: 'ready',
  approval: 'ask',
  catalog: { configOptions: [], commands: [] },
  capabilities: { loadSession: false, sessionCapabilities: {}, promptCapabilities: {} },
  startedAt: 1,
  lastActivityAt: 1,
  pinned: false,
});

const btn = (name: string): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('SubagentsTab 外置控制条渲染', () => {
  it('external 行渲染控制条：状态点(state 映射类)+mode 下拉选项+model 下拉选项+Stop', async () => {
    const { conn } = connStub(() => Promise.resolve([viewOf({ key: 'bg-agent', state: 'ready', catalog: CATALOG_FULL })]));
    const { container } = render(
      <SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />,
    );
    const strip = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-ext-strip="bg-agent"]');
      expect(el).not.toBeNull();
      return el!;
    });
    // 状态点:ready → ok 类(turn → accent 类在下方用例);行自身状态点(灰转圈)不受影响
    expect(strip.querySelector('.tb-status-dot.ext-state-ready')).not.toBeNull();
    // mode 下拉:当值触发钮在,开弹层见 availableModes 两行
    fireEvent.click(btn('mode bg-agent'));
    expect(screen.getByRole('option', { name: 'Code' })).not.toBeNull();
    expect(screen.getByRole('option', { name: 'Plan' })).not.toBeNull();
    // model 下拉:configOptions category==='model' select 的 options 两行(boolean 行不进下拉)
    fireEvent.click(btn('model bg-agent'));
    expect(screen.getByRole('option', { name: 'M1' })).not.toBeNull();
    expect(screen.getByRole('option', { name: 'M2' })).not.toBeNull();
    expect(screen.queryByRole('option', { name: 'false' })).toBeNull();
    // Stop 在场
    expect(btn('stop external bg-agent')).not.toBeNull();
    // 清单恰拉一次(每页签会话一次缓存)
    expect(conn.externalSessionsList).toHaveBeenCalledTimes(1);
  });

  it('turn 状态行状态点用 accent 转圈类；非 external 行/视图缺席行零控制条且不拉清单', async () => {
    const { conn, externalSessionsList } = connStub(() =>
      Promise.resolve([
        viewOf({ key: 'turn-agent', state: 'turn', catalog: CATALOG_FULL }),
        viewOf({ key: 'unmatched' }),
      ]),
    );
    const { container } = render(
      <SubagentsTab
        conn={conn}
        sessionId="s1"
        rows={[
          rowOf({ key: 'task_1', name: 'turn-agent', externalAgent: 'dsh' }),
          rowOf({ key: 'call_1', name: 'sync-agent', origin: 'sync', status: 'done' }),
          rowOf({ key: 'task_2', name: 'no-view-agent', externalAgent: 'codex' }),
        ]}
      />,
    );
    // turn → accent 转圈类
    const turnStrip = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-ext-strip="turn-agent"]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(turnStrip.querySelector('.tb-status-dot.ext-state-turn')).not.toBeNull();
    // 无视图可匹配的 external 行/非 external 行:零控制条(静默降级)
    expect(container.querySelector('[data-ext-strip="no-view-agent"]')).toBeNull();
    expect(container.querySelector('[data-ext-strip="sync-agent"]')).toBeNull();
    // 有 external 行才拉清单(恰一次)
    await waitFor(() => expect(externalSessionsList).toHaveBeenCalledTimes(1));
  });

  it('acts 回流外置行(r.externalAgent 缺席):控制条照常渲染+清单拉取门与行显示同口径', async () => {
    const { conn, externalSessionsList } = connStub(() => Promise.resolve([viewOf({ key: 'acts-agent', catalog: CATALOG_FULL })]));
    const acts = { 'acts-agent': { label: 'acts-agent', status: 'done', tokens: 0, externalAgent: 'dsh' } } as unknown as Record<string, AgentActivity>;
    const { container } = render(
      <AgentActivitiesContext.Provider value={acts}>
        <SubagentsTab
          conn={conn}
          sessionId="s1"
          rows={[rowOf({ key: 'call_1', name: 'acts-agent', origin: 'sync', status: 'done' })]}
        />
      </AgentActivitiesContext.Provider>,
    );
    // 行标(externalAgent)缺席、仅 acts 回流 → 条照常渲染(拉取门/条门与行显示同一 expression)
    const strip = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-ext-strip="acts-agent"]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(strip.querySelector('.tb-status-dot.ext-state-ready')).not.toBeNull();
    expect(btn('stop external acts-agent')).not.toBeNull();
    await waitFor(() => expect(externalSessionsList).toHaveBeenCalledTimes(1));
  });
});

describe('SubagentsTab 外置控制条动作', () => {
  it('mode 切换 → op {action:set, key, set:{mode}} + 成功重拉清单', async () => {
    const { conn, externalSessionsList, externalSessionOp } = connStub(() =>
      Promise.resolve([viewOf({ key: 'bg-agent', catalog: CATALOG_FULL })]),
    );
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />);
    await waitFor(() => expect(externalSessionsList).toHaveBeenCalledTimes(1));
    fireEvent.click(btn('mode bg-agent'));
    fireEvent.click(screen.getByRole('option', { name: 'Plan' }));
    await waitFor(() =>
      expect(externalSessionOp).toHaveBeenCalledWith('s1', { action: 'set', key: 'bg-agent', set: { mode: 'plan' } }),
    );
    // op 成功 → 清单重拉(首次+重拉=2)
    await waitFor(() => expect(externalSessionsList).toHaveBeenCalledTimes(2));
  });

  it('model 切换 → op {action:set, key, set:{model}}(config 缺省不携)', async () => {
    const { conn, externalSessionOp } = connStub(() => Promise.resolve([viewOf({ key: 'bg-agent', catalog: CATALOG_FULL })]));
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'model bg-agent' }));
    fireEvent.click(screen.getByRole('option', { name: 'M2' }));
    await waitFor(() =>
      expect(externalSessionOp).toHaveBeenCalledWith('s1', { action: 'set', key: 'bg-agent', set: { model: 'm2' } }),
    );
    expect(JSON.stringify(externalSessionOp.mock.calls[0]?.[1])).not.contains('config');
  });

  it('Stop → op {action:cancel, key};在途禁连点+下拉禁用,收尾复位', async () => {
    let resolveOp: (() => void) | undefined;
    const { conn, externalSessionOp } = connStub(() => Promise.resolve([viewOf({ key: 'bg-agent', catalog: CATALOG_FULL })]));
    externalSessionOp.mockImplementation(
      () => new Promise<void>((resolve) => { resolveOp = () => resolve(); }),
    );
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'stop external bg-agent' }));
    await waitFor(() => expect(externalSessionOp).toHaveBeenCalledWith('s1', { action: 'cancel', key: 'bg-agent' }));
    // 在途:Stop 禁用+aria-busy,下拉禁用;连点不重复发 op
    expect(btn('stop external bg-agent').disabled).toBe(true);
    expect(btn('stop external bg-agent').getAttribute('aria-busy')).toBe('true');
    expect(btn('mode bg-agent').disabled).toBe(true);
    expect(btn('model bg-agent').disabled).toBe(true);
    fireEvent.click(btn('stop external bg-agent'));
    expect(externalSessionOp).toHaveBeenCalledTimes(1);
    // 收尾复位
    act(() => resolveOp?.());
    await waitFor(() => expect(btn('stop external bg-agent').disabled).toBe(false), { timeout: 3000 });
    expect(btn('mode bg-agent').disabled).toBe(false);
  });

  it('op 失败 → 错误横幅(页面既有呈现)+控制条不炸', async () => {
    const { conn, externalSessionOp } = connStub(() => Promise.resolve([viewOf({ key: 'bg-agent', catalog: CATALOG_FULL })]));
    externalSessionOp.mockImplementation(() => Promise.reject(new Error('endpoint dead')));
    const { container } = render(
      <SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'stop external bg-agent' }));
    await waitFor(() => expect(container.querySelector('.home-error')).not.toBeNull());
    expect(container.querySelector('[data-ext-strip="bg-agent"]')).not.toBeNull();
  });
});

describe('SubagentsTab 外置清单降级', () => {
  it('清单拉取失败 → 控制条隐藏、零错误横幅(静默降级不刷屏)', async () => {
    const { conn, externalSessionsList } = connStub(() => Promise.reject(new Error('daemon gone')));
    const { container } = render(
      <SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />,
    );
    await waitFor(() => expect(externalSessionsList).toHaveBeenCalledTimes(1));
    // 失败即负缓存:控制条隐藏、无错误横幅、行本体照常渲染
    expect(container.querySelector('[data-ext-strip="bg-agent"]')).toBeNull();
    expect(container.querySelector('.home-error')).toBeNull();
    expect(screen.getByText('bg-agent')).not.toBeNull();
  });
});

describe('SubagentsTab 新建外部会话入口（external-acp P4 T8）', () => {
  it('外置档案非空 → 页头入口在场;档案空/拉取失败 → 入口隐藏且零横幅', async () => {
    const ok = connStub(() => Promise.resolve([]), () => Promise.resolve(EXT_AGENTS));
    const { unmount } = render(<SubagentsTab conn={ok.conn} sessionId="s1" rows={[]} />);
    await waitFor(() => expect(ok.externalAgentsList).toHaveBeenCalledTimes(1));
    expect(btn('new external session')).not.toBeNull();
    unmount();
    // 空清单:入口不渲染
    const empty = connStub(() => Promise.resolve([]));
    const e2 = render(<SubagentsTab conn={empty.conn} sessionId="s1" rows={[]} />);
    await waitFor(() => expect(empty.externalAgentsList).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'new external session' })).toBeNull();
    e2.unmount();
    // 拉取失败:静默降级零入口零横幅
    const dead = connStub(() => Promise.resolve([]), () => Promise.reject(new Error('gone')));
    const e3 = render(<SubagentsTab conn={dead.conn} sessionId="s1" rows={[]} />);
    await waitFor(() => expect(dead.externalAgentsList).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'new external session' })).toBeNull();
    expect(e3.container.querySelector('.home-error')).toBeNull();
    e3.unmount();
  });

  it('入口 → 弹窗 → 提交 {action:open, specId, prompt} 精确体 → 成功关弹窗+清单重拉+新键开转录页', async () => {
    const { conn, externalSessionOp, externalSessionsList } = connStub(
      () => Promise.resolve([]),
      () => Promise.resolve(EXT_AGENTS),
    );
    externalSessionOp.mockImplementation(() => Promise.resolve<unknown>(openViewOf('ext-dsh-1')));
    const openSubagent = vi.fn();
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[]} openSubagent={openSubagent} />);
    fireEvent.click(await screen.findByRole('button', { name: 'new external session' }));
    // 弹窗开:档案下拉+首条消息在场
    expect(btn('external profile')).not.toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'first message' }), { target: { value: 'hi' } });
    fireEvent.click(btn('Open session'));
    await waitFor(() =>
      expect(externalSessionOp).toHaveBeenCalledWith('s1', { action: 'open', specId: 'dsh', prompt: 'hi' }),
    );
    // 成功:弹窗关、清单重拉(rows 无外置行 → 挂载零拉取,open 后重拉=首拉 1 次)、新行转录页按 label 开
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'first message' })).toBeNull());
    await waitFor(() => expect(externalSessionsList).toHaveBeenCalledTimes(1));
    expect(openSubagent).toHaveBeenCalledWith('ext-dsh-1', 'dsh');
  });

  it('弹窗提交失败 → 页面横幅不在弹窗内重复、弹窗不关', async () => {
    const { conn, externalSessionOp } = connStub(
      () => Promise.resolve([]),
      () => Promise.resolve(EXT_AGENTS),
    );
    externalSessionOp.mockImplementation(() => Promise.reject(new Error('endpoint dead')));
    const { container } = render(<SubagentsTab conn={conn} sessionId="s1" rows={[]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'new external session' }));
    fireEvent.click(btn('Open session'));
    // 弹窗保持开(表单保留可重试);错误归弹窗内行内呈现
    await waitFor(() => expect(screen.getByRole('alert').textContent).contains('endpoint dead'));
    expect(screen.queryByRole('textbox', { name: 'first message' })).not.toBeNull();
    expect(container.querySelector('.insight-tab > .home-error')).toBeNull();
  });
});

describe('SubagentsTab 控制条续轮 prompt（external-acp P4 T8）', () => {
  it('ready 态行内输入+发送 → op {action:prompt, key, prompt};成功后输入清空', async () => {
    const { conn, externalSessionOp } = connStub(() => Promise.resolve([viewOf({ key: 'bg-agent', state: 'ready' })]));
    externalSessionOp.mockImplementation(() => Promise.resolve<unknown>({ started: true, key: 'bg-agent' }));
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />);
    const input = (await screen.findByRole('textbox', { name: 'prompt bg-agent' })) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'follow up' } });
    fireEvent.click(btn('send prompt bg-agent'));
    await waitFor(() =>
      expect(externalSessionOp).toHaveBeenCalledWith('s1', { action: 'prompt', key: 'bg-agent', prompt: 'follow up' }),
    );
    await waitFor(() => expect((screen.getByRole('textbox', { name: 'prompt bg-agent' }) as HTMLInputElement).value).toBe(''));
  });

  it('Enter 键同发送;空输入发送钮不触发 op', async () => {
    const { conn, externalSessionOp } = connStub(() => Promise.resolve([viewOf({ key: 'bg-agent', state: 'ready' })]));
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />);
    const input = await screen.findByRole('textbox', { name: 'prompt bg-agent' });
    // 空输入:点击/回车零 op
    fireEvent.click(btn('send prompt bg-agent'));
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(externalSessionOp).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'via enter' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(externalSessionOp).toHaveBeenCalledWith('s1', { action: 'prompt', key: 'bg-agent', prompt: 'via enter' }),
    );
  });

  it('IME 组字期 Enter(nativeEvent.isComposing)不发送,普通 Enter 照常(Chat 同位守卫)', async () => {
    const { conn, externalSessionOp } = connStub(() => Promise.resolve([viewOf({ key: 'bg-agent', state: 'ready' })]));
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />);
    const input = await screen.findByRole('textbox', { name: 'prompt bg-agent' });
    fireEvent.change(input, { target: { value: '组字中的半句话' } });
    // 组字期候选确认 Enter(key=Enter / Chromium key=Process+code=Enter 两形态)均不发送
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Process', code: 'Enter', isComposing: true });
    expect(externalSessionOp).not.toHaveBeenCalled();
    expect((input as HTMLInputElement).value).toBe('组字中的半句话');
    // 组字收束后的普通 Enter 照常发送
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(externalSessionOp).toHaveBeenCalledWith('s1', { action: 'prompt', key: 'bg-agent', prompt: '组字中的半句话' }),
    );
  });

  it('turn 态零输入行(仅 ready 显)', async () => {
    const { conn, externalSessionOp } = connStub(() =>
      Promise.resolve([viewOf({ key: 'bg-agent', state: 'turn', catalog: CATALOG_FULL })]),
    );
    const { container } = render(
      <SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />,
    );
    await waitFor(() => expect(container.querySelector('[data-ext-strip="bg-agent"]')).not.toBeNull());
    expect(screen.queryByRole('textbox', { name: 'prompt bg-agent' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'send prompt bg-agent' })).toBeNull();
    expect(externalSessionOp).not.toHaveBeenCalled();
  });

  it('在途:输入/发送/既有控件全禁用+连点零重复,收尾复位', async () => {
    let resolveOp: (() => void) | undefined;
    const { conn, externalSessionOp } = connStub(() => Promise.resolve([viewOf({ key: 'bg-agent', catalog: CATALOG_FULL })]));
    externalSessionOp.mockImplementation(
      () => new Promise<void>((resolve) => { resolveOp = () => resolve(); }),
    );
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', externalAgent: 'dsh' })]} />);
    const input = await screen.findByRole('textbox', { name: 'prompt bg-agent' });
    fireEvent.change(input, { target: { value: 'busy send' } });
    fireEvent.click(btn('send prompt bg-agent'));
    await waitFor(() => expect(externalSessionOp).toHaveBeenCalledTimes(1));
    expect((screen.getByRole('textbox', { name: 'prompt bg-agent' }) as HTMLInputElement).disabled).toBe(true);
    expect(btn('send prompt bg-agent').disabled).toBe(true);
    expect(btn('send prompt bg-agent').getAttribute('aria-busy')).toBe('true');
    // 既有控件一并禁用(mode/model/Stop)
    expect(btn('mode bg-agent').disabled).toBe(true);
    expect(btn('stop external bg-agent').disabled).toBe(true);
    fireEvent.click(btn('send prompt bg-agent'));
    expect(externalSessionOp).toHaveBeenCalledTimes(1);
    // 收尾复位
    await act(async () => { resolveOp?.(); });
    await waitFor(() => expect(btn('send prompt bg-agent').disabled).toBe(false), { timeout: 3000 });
    expect((screen.getByRole('textbox', { name: 'prompt bg-agent' }) as HTMLInputElement).disabled).toBe(false);
  });
});
