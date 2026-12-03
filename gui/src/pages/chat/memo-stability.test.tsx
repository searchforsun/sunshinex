import { Fragment, createElement } from 'react';
import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatEntry } from '../../chat-reducer';
import { RunChangesBar, TurnLatestContext, TurnUndoContext } from './RunFooter';

describe('4A-6 Chat memo stability & RunFooter hooks', () => {
  it('keeps RunChangesBar hook order valid when toggling isRunUndone', () => {
    const changes = [{ path: 'a.ts', status: 'M' as const, add: 1, del: 0 }];
    const run = { runSeq: 1, turn: [{ path: 'a.ts', before: 'old' }] };
    const latest = new Map([['a.ts', 1]]);

    const { rerender } = render(
      <TurnLatestContext.Provider value={latest}>
        <TurnUndoContext.Provider value={{ journalId: 'j1', isRunUndone: () => true, markRunUndone: vi.fn() } as never}>
          <RunChangesBar changes={changes as never} run={run as never} />
        </TurnUndoContext.Provider>
      </TurnLatestContext.Provider>,
    );

    expect(() =>
      rerender(
        <TurnLatestContext.Provider value={latest}>
          <TurnUndoContext.Provider value={{ journalId: 'j1', isRunUndone: () => false, markRunUndone: vi.fn() } as never}>
            <RunChangesBar changes={changes as never} run={run as never} />
          </TurnUndoContext.Provider>
        </TurnLatestContext.Provider>,
      ),
    ).not.toThrow();
  });

  it('stabilizes onOpenTodos and callIdOf identity across ChatTranscript streaming updates', async () => {
    vi.resetModules();
    const capturedOpenTodos: unknown[] = [];
    const capturedCallIdOf: unknown[] = [];
    vi.doMock('./MessageList', () => ({
      MessageList: (props: { onOpenTodos?: unknown; callIdOf?: unknown }) => {
        capturedOpenTodos.push(props.onOpenTodos);
        capturedCallIdOf.push(props.callIdOf);
        return <div data-testid="mock-ml" />;
      },
    }));
    try {
      const { ChatTranscript: MockedTranscript } = await import('./chat-transcript');

      const makeEntries = (md: string): ChatEntry[] => [
        { key: 'k1', seq: 1, ts: 1, kind: 'user', md: 'hi' } as ChatEntry,
        { key: 'k2', seq: 2, ts: 2, kind: 'tool', name: 'todo_write', md: '', status: 'done', input: { todos: [] } } as ChatEntry,
        { key: 'k3', seq: 3, ts: 3, kind: 'assistant', md, streaming: true } as ChatEntry,
      ];

      const baseProps = {
        sessionId: 's1',
        root: '/tmp',
        conn: {} as never,
        history: { complete: true },
        setChat: vi.fn(),
        onOpenMemory: vi.fn(),
        onOpenLearned: vi.fn(),
        onOpenTab: vi.fn(),
        onTodoLocate: vi.fn(),
        onSideAsk: vi.fn(),
        chatScrollRef: { current: null },
        hiddenKeys: new Set<string>(),
        collapsedRuns: new Set<string>(),
        runFooterByEntry: new Map(),
        structureVersion: 1,
        seedGen: 1,
        active: true,
        running: true,
      };

      const { rerender } = render(createElement(MockedTranscript, { ...baseProps, entries: makeEntries('a') } as never));
      for (let i = 0; i < 5; i += 1) {
        rerender(createElement(MockedTranscript, { ...baseProps, entries: makeEntries(`a${'x'.repeat(i + 1)}`) } as never));
      }
      expect(capturedOpenTodos).toHaveLength(6);
      expect(new Set(capturedOpenTodos).size).toBe(1);
      expect(new Set(capturedCallIdOf).size).toBe(1);
    } finally {
      vi.doUnmock('./MessageList');
      vi.resetModules();
    }
  });

  it('does not re-render historical ToolEntryView across streaming assistant token batches', async () => {
    // 结构面测试(jsdom 旁路反转):MessageList 在 jsdom 走 LAYOUT_FREE 整窗直渲(不经 UnitView memo),
    // 无法观测 renderUnit 引用稳定面。先伪造 UA(非 jsdom)再动态导入本件——LAYOUT_FREE=false,
    // viewH 走初值(innerHeight 推导)>0 → virtual=true,UnitView memo 判等路径真实生效
    // (RO 桩/test-setup 由 contentRect 0 守卫,不扰动视口态)。
    // 探针双层:ToolSegBlock(非 memo 计数壳)+ToolEntryView(非 memo 探针)——真实 ToolSegBlock 的
    // segPropsEqual 逐位判等会吸收 renderUnit 换新(条目引用恒定),只有 UnitView 层(=render prop)
    // 换新才穿透到段块;计数增长即证明历史块被流式帧重渲(memo 链破),恒 1 即链完好。
    vi.resetModules();
    const prevUa = window.navigator.userAgent;
    Object.defineProperty(window.navigator, 'userAgent', { value: 'Mozilla/5.0 (memo-stability-virtual)', configurable: true });
    let segRenders = 0;
    let toolRenders = 0;
    vi.doMock('./ToolGroups', () => ({
      ToolSegBlock: (props: { seg: ChatEntry[]; renderTool: (e: ChatEntry) => ReactNode }) => {
        segRenders += 1;
        return <>{props.seg.map((e) => <Fragment key={e.key}>{props.renderTool(e)}</Fragment>)}</>;
      },
    }));
    vi.doMock('./ToolEntry', () => ({
      ToolEntryView: (props: { entry: { key: string } }) => {
        toolRenders += 1;
        return <div data-testid={`tool-probe-${props.entry.key}`} />;
      },
    }));
    try {
      const { MessageList } = await import('./MessageList');
      const userEntry = { key: 'k1', seq: 1, ts: 1, kind: 'user', md: 'hi' } as ChatEntry;
      const toolEntry = { key: 'k2', seq: 2, ts: 2, kind: 'tool', name: 'bash', md: '', status: 'done', input: {} } as ChatEntry;
      const makeEntries = (assistantMd: string): ChatEntry[] => [
        userEntry,
        toolEntry,
        { key: 'k3', seq: 3, ts: 3, kind: 'assistant', md: assistantMd, streaming: true } as ChatEntry,
      ];
      const baseProps = {
        structureVersion: 1,
        seedGen: 1,
        hiddenKeys: new Set<string>(),
        callIdOf: (): string | undefined => undefined,
        conn: {} as never,
        sessionId: 's1',
        root: '/tmp',
        collapsedRuns: new Set<string>(),
        toggleRun: vi.fn(),
        runFooterByEntry: new Map(),
        taskNameOf: (): string => '',
        onEntryToggleClick: vi.fn(),
        chatScrollRef: { current: null },
        chatStickRef: { current: true },
        onScroll: vi.fn(),
        onWheel: vi.fn(),
        onEntryOpenDiff: vi.fn(),
        onEntryRestore: vi.fn(),
        running: true,
        liveSteps: 1,
        liveTokens: 10,
      };
      const first = render(createElement(MessageList, { ...baseProps, entries: makeEntries('a') } as never));
      expect(first.container.querySelector('[data-testid="tool-probe-k2"]')).not.toBeNull();
      expect(segRenders).toBe(1);
      expect(toolRenders).toBe(1);
      for (let i = 0; i < 4; i += 1) {
        first.rerender(createElement(MessageList, { ...baseProps, entries: makeEntries(`a${'x'.repeat(i + 1)}`) } as never));
      }
      // 历史工具段(条目引用恒定)在流式正文逐帧增长下零重渲:renderUnit 引用稳定
      // (liveRunSegs 恒 EMPTY_STRING_SET)→ UnitView memo bail-out → 段块/工具行整链不触
      expect(segRenders).toBe(1);
      expect(toolRenders).toBe(1);
    } finally {
      vi.doUnmock('./ToolGroups');
      vi.doUnmock('./ToolEntry');
      Object.defineProperty(window.navigator, 'userAgent', { value: prevUa, configurable: true });
      vi.resetModules();
    }
    // 虚拟窗口路径 + RO 桩探针在全量套件并行下超 5s 全局门——单测时长实测 ~4.3s,给 20s 余量
  }, 20_000);
});
