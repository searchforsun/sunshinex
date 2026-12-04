import { Fragment, createElement } from 'react';
import type { ReactNode } from 'react';
import { render, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatEntry } from '../../chat-reducer';
import { RunChangesBar, TurnLatestContext, TurnUndoContext } from './RunFooter';
import { useTurnLatestByPath } from './use-chat-derived';

interface TurnLatestProps {
  entries: ChatEntry[];
  structureVersion: number;
  seedGen: number;
  running: boolean;
}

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

  it('freezes turnLatestByPath across streaming token frames and recomputes on idle runmeta turn patch (4A-6 fix round 1)', () => {
    // 生产实现直测(useTurnLatestByPath 即 Chat.tsx 调用面本体,零复制)。三段式钉死冻结判据四元组:
    // ①流式 token 帧(条目引用换新、sv/seedGen/running 恒定)→ Map 引用恒等;
    // ②done 帧(running 翻 false + run 条收口补丁)→ 失效重算(引用换新);
    // ③轮尾 runmeta 帧:running=false 且 sv/seedGen 全不变、仅末 run 条对象换新带 turn——
    //   lastRunEntry 信号单独失效(缺它即「轮尾 turn 漏冻到下次结构变更」的精确回归场景,
    //   src/serve/session.ts runmeta 帧晚于 done 广播、src/session/entry.ts 原位补丁末 run 条)
    const userEntry = { key: 'k1', seq: 1, ts: 1, kind: 'user', md: 'hi' } as ChatEntry;
    const runEntry = { key: 'k2', seq: 2, ts: 2, kind: 'run', md: '', runSeq: 7, streaming: true } as ChatEntry;
    const makeEntries = (assistantMd: string): ChatEntry[] => [
      userEntry,
      runEntry,
      { key: 'k3', seq: 3, ts: 3, kind: 'assistant', md: assistantMd, streaming: true } as ChatEntry,
    ];

    const { result, rerender } = renderHook(
      (props: TurnLatestProps) => useTurnLatestByPath(props),
      { initialProps: { entries: makeEntries('a'), structureVersion: 1, seedGen: 1, running: true } },
    );
    const frozen = result.current;
    expect(frozen.size).toBe(0); // 在飞轮无 turn
    for (let i = 0; i < 5; i += 1) {
      rerender({ entries: makeEntries(`a${'x'.repeat(i + 1)}`), structureVersion: 1, seedGen: 1, running: true });
    }
    expect(result.current).toBe(frozen); // 5 帧 token 批零重算零换新

    // done 帧:running 翻面 + run/assistant 条收口换新(reducer replaceAt 语义)→ 重算,内容仍空
    const sealedRun = { key: 'k2', seq: 2, ts: 2, kind: 'run', md: '', runSeq: 7, endedTs: 10 } as ChatEntry;
    const sealedAssistant = { key: 'k3', seq: 3, ts: 3, kind: 'assistant', md: 'axxxxx', streaming: undefined } as ChatEntry;
    rerender({ entries: [userEntry, sealedRun, sealedAssistant], structureVersion: 1, seedGen: 1, running: false });
    const afterDone = result.current;
    expect(afterDone).not.toBe(frozen);
    expect(afterDone.size).toBe(0);

    // 轮尾 runmeta 帧:idle 态仅末 run 条对象换新带 turn,sv/seedGen/running 三元全不变
    const runmetaRun = { key: 'k2', seq: 2, ts: 2, kind: 'run', md: '', runSeq: 7, endedTs: 10, turn: [{ path: 'src/b.ts', after: 'new' }] } as ChatEntry;
    rerender({ entries: [userEntry, runmetaRun, sealedAssistant], structureVersion: 1, seedGen: 1, running: false });
    expect(result.current).not.toBe(afterDone);
    expect(result.current.get('src/b.ts')).toBe(7);
    expect(result.current.size).toBe(1);
  });
});
