import { describe, it, expect, vi, beforeEach } from 'vitest';
// mermaid/monaco stub(与 Chat.test 同款——jsdom 无布局)
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(() => Promise.resolve({ svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>' })),
  },
}));
vi.mock('monaco-editor', () => ({
  editor: { defineTheme: vi.fn(), setTheme: vi.fn() },
}));
vi.mock('@monaco-editor/react', () => ({
  loader: { config: vi.fn() },
  Editor: (props: { value?: string }) => <div className="mock-monaco-editor">{props.value}</div>,
  DiffEditor: () => <div className="mock-monaco-diff" />,
}));
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { setLanguage } from '../../i18n';
import { Chat } from '../Chat';
import type { ChatSink } from '../Chat';
import type { Connection } from '../../connection';
import type { SessionEvent } from '../../../../src/types';

/**
 * 4B-2 nudgeEcho 瘦身契约钉测（轻量命令回显对账,不再无条件 tail=2000 全量重播种）:
 * ①实时 user 帧已核销 pendingCmdEchoRef ⇒ 900ms 对账 0 次 HTTP（不再拉快照）;
 * ②未核销 ⇒ 恰 1 次 HTTP 且 URL 参数带 tail=20 小尾窗(bumpSeq=false 不抬 seq 门),合入后
 *   乐观气泡与权威行收敛为单气泡(不整替全量转录,不触发 tail=2000 下载)。
 */

const sinkRef = { current: null as ChatSink | null };

interface ConnSpy {
  sessionSnapshot: ReturnType<typeof vi.fn>;
  runCommand: ReturnType<typeof vi.fn>;
}

function mountWithSnapshot(snapImpl: () => unknown): ConnSpy {
  const sessionSnapshot = vi.fn(() => Promise.resolve(snapImpl()));
  const runCommand = vi.fn(() => Promise.resolve());
  const conn = {
    sessionSnapshot,
    sessionSubmit: vi.fn(() => Promise.resolve()),
    sessionSteer: vi.fn(() => Promise.resolve()),
    sessionInterrupt: vi.fn(() => Promise.resolve()),
    cancelSteer: vi.fn(() => Promise.resolve()),
    whenOpen: vi.fn(async () => true),
    state: () => 'open',
    runCommand,
    commands: vi.fn(() => Promise.resolve({ commands: ['/status'], descriptions: {}, supported: ['/status'] })),
    sessionModel: vi.fn(() => Promise.resolve({ current: undefined, choices: [] })),
    setSessionModel: vi.fn(() => Promise.resolve()),
    setSessionMode: vi.fn(() => Promise.resolve()),
    deleteSession: vi.fn(() => Promise.resolve()),
    fetchDiff: vi.fn(() => Promise.resolve({ oldContent: '', newContent: '' })),
    replyApproval: vi.fn(() => Promise.resolve()),
    replyAsk: vi.fn(() => Promise.resolve()),
    sessionContext: vi.fn(() => Promise.resolve({ parts: [], chainByAction: [], total: 0, window: 1, free: 1 })),
  } as unknown as Connection;
  render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
  return { sessionSnapshot, runCommand };
}

/** user 气泡计数(G9-B3b DOM 契约:.entry-user>.user-bubble)——乐观回显/权威行/合入收敛的判别面 */
function userBubbles(): number {
  return [...document.querySelectorAll('.entry-user .user-bubble')].filter((el) => (el.textContent ?? '').trim() === '/status').length;
}

function emptySnap(): Record<string, unknown> {
  return { messages: [], status: 'idle', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0 };
}

async function sendCommand(text = '/status'): Promise<void> {
  const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
  fireEvent.change(ta, { target: { value: text } });
  fireEvent.keyDown(ta, { key: 'Enter' });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30)); // /commands 门控与派发微任务排水
  });
  expect(sinkRef.current).not.toBeNull();
}

describe('4B-2 nudgeEcho 瘦身', () => {
  beforeEach(() => {
    setLanguage('en');
    cleanup();
    localStorage.clear();
  });

  it('①实时 user 帧核销登记 ⇒ 900ms 对账 0 次快照 HTTP;乐观气泡不翻倍', async () => {
    const { sessionSnapshot, runCommand } = mountWithSnapshot(() => emptySnap());
    await act(async () => {}); // 挂载播种落定
    expect(sessionSnapshot).toHaveBeenCalledTimes(1);
    await sendCommand();
    await act(async () => {
      await Promise.resolve();
    });
    expect(runCommand).toHaveBeenCalledWith('s1', '/status');
    // 命令成功面自身的 refreshQueued 快照(既有行为,与回显对账无关)=第 2 次
    expect(sessionSnapshot).toHaveBeenCalledTimes(2);
    // 实时帧核销:daemon pump 的 user 回显帧(与登记文本同文)
    const live: SessionEvent = { type: 'user', text: '/status', ts: Date.now() };
    act(() => sinkRef.current!.on(live, 5));
    // 900ms 对账窗走完:零新增快照请求(旧实现此处必再拉 tail=2000 全量)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1150));
    });
    expect(sessionSnapshot).toHaveBeenCalledTimes(2);
    // 气泡收敛:乐观回显+实时帧同文不叠双泡(DOM 契约 .entry-user>.user-bubble 计数)
    expect(userBubbles()).toBe(1);
  });

  it('②未核销 ⇒ 恰 1 次对账 HTTP 且 tail=20 小尾窗;合入后单气泡,不触发 tail=2000 全量', async () => {
    // 快照分拍:挂载播种=空转录(命令未发);对账拉起=权威行已落(user 99+回执 notice 100)
    let snapCalls = 0;
    const { sessionSnapshot } = mountWithSnapshot(() => {
      snapCalls += 1;
      return snapCalls === 1
        ? emptySnap()
        : {
            ...emptySnap(),
            messages: [
              { seq: 99, ts: 1, kind: 'user', md: '/status' },
              { seq: 100, ts: 2, kind: 'notice', md: 'status: ok' },
            ],
            lastSeq: 100,
          };
    });
    await act(async () => {});
    expect(sessionSnapshot).toHaveBeenCalledTimes(1);
    const mountArgs = sessionSnapshot.mock.calls[0] as unknown as Array<Record<string, unknown>>;
    expect(mountArgs[1]).toEqual({ tail: 2000 }); // 挂载播种:全量尾窗(kernel 档面上限)
    await sendCommand();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(sessionSnapshot).toHaveBeenCalledTimes(2); // 命令成功面 refreshQueued(既有行为,与对账无关)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1150)); // 900ms 对账窗走完
    });
    expect(sessionSnapshot).toHaveBeenCalledTimes(3); // 恰新增 1 次对账拉取
    const nudgeArgs = sessionSnapshot.mock.calls[2] as unknown as Array<Record<string, unknown>>;
    expect(nudgeArgs[0]).toBe('s1');
    expect(nudgeArgs[1]).toEqual({ tail: 20 }); // 小尾窗,绝不 tail=2000
    expect(nudgeArgs[2]).toEqual({ bumpSeq: false }); // 辅助拉取不抬 seq 门
    // 合入收敛:乐观气泡与权威行同文→单气泡(DOM 契约 .entry-user>.user-bubble 计数)
    expect(userBubbles()).toBe(1);
  });
});
