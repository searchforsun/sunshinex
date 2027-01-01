// jsx: react-jsx 自动运行时——React 默认导入不引入(gui tsconfig noUnusedLocals)
import { memo } from 'react';
import { render, act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AgentActivitiesContext, useAgentActivities } from './agent-activities-context';
import { shouldBumpRecentVersion } from './use-connection-wiring';
import { TabPaneSlot, tabPaneSlotsEqual } from './app-shell-panes';
import type { AgentActivities } from './tabs/agent-activity';
import type { TabInstance } from './tabs/tab-state';
import type { TabRenderProps } from './tabs/registry';

// 4A-5 Fix Round 1 结构回归桩:注册表 render 换成计数 spy——TabPaneSlot 槽体 render 执行次数
// 直读(hoisted 计数器在 vi.mock 工厂与用例间共享;本文件内 './tabs/registry' 全图换桩,
// 仅 app-shell-panes 运行时引用 tabEntry,其余消费方 type-only 不受影响)
const slotCounts = vi.hoisted(() => ({ render: 0 }));
vi.mock('./tabs/registry', () => ({
  tabEntry: (_id: string) => ({
    render: () => {
      slotCounts.render += 1;
      return null as unknown as JSX.Element;
    },
  }),
}));

describe('4A-5 subagent isolation', () => {
  it('ignores subagent model-start/done for recentVersion bumps', () => {
    expect(shouldBumpRecentVersion({ type: 'model-start', ts: 1 })).toBe(true);
    expect(shouldBumpRecentVersion({ type: 'done', ts: 2 })).toBe(true);
    expect(shouldBumpRecentVersion({ type: 'model-start', ts: 3, payload: { subagent: 'w1' } })).toBe(false);
    expect(shouldBumpRecentVersion({ type: 'done', ts: 4, payload: { subagent: 'w1' } })).toBe(false);
    expect(shouldBumpRecentVersion({ type: 'error', ts: 6 })).toBe(true);
    expect(shouldBumpRecentVersion({ type: 'error', ts: 7, payload: { subagent: 'w1' } })).toBe(false);
    expect(shouldBumpRecentVersion({ type: 'token', ts: 5 })).toBe(false);
  });

  it('does not re-render non-agent memoized tab panes when AgentActivitiesContext updates 20 times', () => {
    let diffRenders = 0;
    let agentRenders = 0;

    const MockDiffTab = memo(function MockDiffTab({ services }: { services: { id: number } }) {
      diffRenders += 1;
      return <div data-testid="diff">{services.id}</div>;
    });

    const MockAgentTab = memo(function MockAgentTab() {
      const acts = useAgentActivities();
      agentRenders += 1;
      return <div data-testid="agent">{Object.keys(acts).length}</div>;
    });

    const stableServices = { id: 1 };
    const Harness = ({ acts }: { acts: AgentActivities }) => (
      <AgentActivitiesContext.Provider value={acts}>
        <MockDiffTab services={stableServices} />
        <MockAgentTab />
      </AgentActivitiesContext.Provider>
    );

    const { rerender } = render(<Harness acts={{}} />);
    expect(diffRenders).toBe(1);
    expect(agentRenders).toBe(1);

    for (let i = 1; i <= 20; i += 1) {
      act(() => {
        rerender(<Harness acts={{ [`w${i}`]: {} as never }} />);
      });
    }

    expect(diffRenders).toBe(1);
    expect(agentRenders).toBe(21);
  });

  // 4A-5 Fix Round 1:sideGate 判定值必须作为值 prop 进 memo 比较——sideReadyStable 是零依赖恒稳
  // 闭包,函数身份比较恒等判不出 sideReleased 放闸(修复前 tautology:比较器两侧调同一闭包读
  // 同一 ref,同一瞬间恒等)。本用例证明:比较面全等(含 sideGate)时槽体零重渲染;仅 sideGate
  // false→true 翻转(tab/services/sideReady 引用全部不变)即恰好一次重渲染
  it('TabPaneSlot bails on equal props (incl. sideGate) and re-renders only when sideGate flips', () => {
    slotCounts.render = 0;
    const tab = { uid: 'agent:w1', type: 'agent', params: { label: 'w1' } } as unknown as TabInstance;
    const conn = {} as unknown as TabRenderProps['conn'];
    const services = { id: 1 } as unknown as TabRenderProps['services'];
    const sideReady = (): boolean => false; // 恒稳闭包形(sideReadyStable 同语义:引用永不换新)
    const makeRp = (): TabRenderProps =>
      ({
        conn,
        sessionId: 's1',
        root: '/w',
        params: tab.params,
        services,
        uid: tab.uid,
        ptyIdFor: () => undefined,
        onPtyAllocated: () => undefined,
        openTab: () => undefined,
        closeTab: () => undefined,
        sideReady,
      }) as unknown as TabRenderProps;

    const Harness = ({ n, gate }: { n: number; gate: boolean }) => (
      // 每轮 Provider 值换新=模拟 10Hz 子智能体桶整替;renderProps 换新对象(AppShellPanes 同形)
      <AgentActivitiesContext.Provider value={{ w1: {} as never, [`tick${n}`]: {} as never } as AgentActivities}>
        <TabPaneSlot tab={tab} renderProps={makeRp()} sideGate={gate} />
      </AgentActivitiesContext.Provider>
    );

    const { rerender } = render(<Harness n={0} gate={false} />);
    expect(slotCounts.render).toBe(1); // 初挂:注册表 render 恰执行一次

    // 阶段 A:10 次重渲染——context 值换新+renderProps 新对象,但比较面全等且 sideGate 恒 false
    // → memo bail out,槽体 0 次额外渲染
    for (let i = 1; i <= 10; i += 1) {
      act(() => {
        rerender(<Harness n={i} gate={false} />);
      });
    }
    expect(slotCounts.render).toBe(1);

    // 阶段 B:仅 sideGate false→true(tab/services/sideReady 引用不变)→ 恰好一次槽体重渲染
    act(() => {
      rerender(<Harness n={11} gate={true} />);
    });
    expect(slotCounts.render).toBe(2);

    // 比较器结构直证:全等(含 sideGate 同值)→true(=bail);仅 sideGate 翻转→false(=重渲染)
    expect(tabPaneSlotsEqual({ tab, renderProps: makeRp(), sideGate: false }, { tab, renderProps: makeRp(), sideGate: false })).toBe(true);
    const prev = { tab, renderProps: makeRp(), sideGate: false };
    const next = { tab, renderProps: makeRp(), sideGate: true };
    expect(tabPaneSlotsEqual(prev, next)).toBe(false);
  });
});
