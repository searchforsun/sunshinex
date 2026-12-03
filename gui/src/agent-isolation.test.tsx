// jsx: react-jsx 自动运行时——React 默认导入与未用 vi 不引入(gui tsconfig noUnusedLocals)
import { memo } from 'react';
import { render, act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AgentActivitiesContext, useAgentActivities } from './agent-activities-context';
import { shouldBumpRecentVersion } from './use-connection-wiring';
import type { AgentActivities } from './tabs/agent-activity';

describe('4A-5 subagent isolation', () => {
  it('ignores subagent model-start/done for recentVersion bumps', () => {
    expect(shouldBumpRecentVersion({ type: 'model-start', ts: 1 })).toBe(true);
    expect(shouldBumpRecentVersion({ type: 'done', ts: 2 })).toBe(true);
    expect(shouldBumpRecentVersion({ type: 'model-start', ts: 3, payload: { subagent: 'w1' } })).toBe(false);
    expect(shouldBumpRecentVersion({ type: 'done', ts: 4, payload: { subagent: 'w1' } })).toBe(false);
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
});
