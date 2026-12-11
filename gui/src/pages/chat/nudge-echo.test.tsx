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

/** flushStream 计数缝:flushStream 每次必经 coalesceStreamBatch(空队列亦然)——③ 用它钉
 *  「回显核销臂先冲刷流式队列再落权威帧」的结构序(排队 delta 不被回显气泡倒序插队) */
let coalesceCalls = 0;
vi.mock('./stream-coalesce', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./stream-coalesce')>();
  return {
    ...mod,
    coalesceStreamBatch: (queue: SessionEvent[]): SessionEvent[] => {
      coalesceCalls += 1;
      return mod.coalesceStreamBatch(queue);
    },
  };
});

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
  // 命令芯片形态(2026-12 实体链接协议):/status 渲染为「图标+status」芯片,textContent 无斜杠——
  // 按去斜杠归一判等,兼容纯文本与芯片两形态
  return [...document.querySelectorAll('.entry-user .user-bubble')]
    .filter((el) => (el.textContent ?? '').trim().replace(/^\//, '') === 'status')
    .length;
}

/** 转录行序面(.entry-user/.entry-notice 文档序;排除命令结果卡/fork 横幅两类特型 notice)——
 *  ④ 用它钉「误摘首个权威行」回归:同文重复发送后权威#1/回显#2 气泡同文同形,计数不可判别,
 *  只有行序可分辨摘掉的是权威#1(user,notice,user=对)还是它(notice,user,user=错) */
function transcriptKinds(): string[] {
  return [...document.querySelectorAll('.entry-user, .entry-notice')]
    .filter((el) => !(el.classList.contains('cmd-entry') || el.classList.contains('fork-origin')))
    .map((el) => (el.classList.contains('entry-user') ? 'user' : 'notice'));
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
    coalesceCalls = 0;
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

  it('③fix:回显核销臂先冲刷流式队列再落权威帧(结构序——排队 delta 不被回显气泡倒序插队)', async () => {
    // 结构钉法:生产 32ms 合批窗在 vitest 下被 Vite 静态替换(MODE 恒 'test'→STREAM_BATCH_MS=0,
    // delta 永不真排队),运行时无法构造真实倒序——改钉 flushStream 的执行序不变式:flushStream
    // 每次必经 coalesceStreamBatch(空队列亦然),回显核销臂处理 user 帧时计数必 +1(先冲刷后落账,
    // 同拍同步序即保证排队 delta 先于气泡落投影);漏掉 flushStream 即红(修前验证过)。
    mountWithSnapshot(() => emptySnap());
    await act(async () => {}); // 挂载播种落定
    await sendCommand();
    const before = coalesceCalls;
    // 同拍场景:更早 seq 的 assistant delta(生产在 32ms 合批窗内排队),随后匹配的 user 回显帧到达
    act(() => sinkRef.current!.on({ type: 'token', text: '回答内容', ts: Date.now() }, 4));
    const afterToken = coalesceCalls;
    act(() => sinkRef.current!.on({ type: 'user', text: '/status', ts: Date.now() }, 5));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(afterToken).toBe(before); // token 直投路径(test 模式)不触发冲刷——计数缝只量 flushStream
    expect(coalesceCalls).toBe(before + 1); // 回显核销臂落权威帧前先 flushStream(空队列亦冲刷)——漏掉即排队 delta 被气泡倒序插队
    expect(userBubbles()).toBe(1); // 双泡收敛面不回归(乐观去,权威留)
  });

  it('④fix:同文命令重复发送——两条权威行都保留,仅摘各乐观回显;后续全量 reseed 与盘面对位不丢行', async () => {
    // 4B-4 回归(修前此用例红):修前 dropIdx=首个匹配,重复发送时投影 [权威#1, 回显#2, 权威#2]
    // 的 dupCount=3 → 误摘权威#1(视图摘除+k.entries 按 seq 一并滤掉,直到下次全量 reseed 才
    // 回来)。修后摘倒数第二个匹配(=刚落权威行的紧邻前驱,即乐观回显)。判别面:两发之间垫一条
    // 权威 notice 回执行——同文气泡计数新旧都为 2,只有行序可分辨(user,notice,user=对 vs
    // notice,user,user=错)。
    let snap = emptySnap();
    mountWithSnapshot(() => snap);
    await act(async () => {}); // 挂载播种落定
    await sendCommand(); // 第 1 次发送:乐观回显#1 入列
    act(() => sinkRef.current!.on({ type: 'user', text: '/status', ts: Date.now() }, 5)); // 权威#1 实时帧:摘回显#1(单发场景与旧实现同径)
    act(() => sinkRef.current!.on({ type: 'notice', text: 'status: ok', ts: Date.now() }, 6)); // 命令回执 notice(权威行,垫在两发之间作行序锚)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(transcriptKinds()).toEqual(['user', 'notice']);
    await sendCommand(); // 第 2 次发送(同文):乐观回显#2 入列 → [权威#1, notice, 回显#2]
    act(() => sinkRef.current!.on({ type: 'user', text: '/status', ts: Date.now() }, 7)); // 权威#2 实时帧:应摘回显#2
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(transcriptKinds()).toEqual(['user', 'notice', 'user']); // 权威#1 仍在列(修前此处=notice,user,user 即红)
    expect(userBubbles()).toBe(2); // 两条权威行全保留
    // 后续全量 reseed(sink.reset):快照=双权威 user 行+notice——投影与盘面对位,不丢行不叠泡
    snap = {
      ...emptySnap(),
      messages: [
        { seq: 11, ts: 1, kind: 'user', md: '/status' },
        { seq: 12, ts: 2, kind: 'notice', md: 'status: ok' },
        { seq: 13, ts: 3, kind: 'user', md: '/status' },
      ],
      lastSeq: 13,
    };
    act(() => sinkRef.current!.reset());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(transcriptKinds()).toEqual(['user', 'notice', 'user']); // reseed 后同序同长——一致
    expect(userBubbles()).toBe(2);
  });
});
