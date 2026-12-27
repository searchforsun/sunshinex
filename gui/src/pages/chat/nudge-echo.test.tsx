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
  sessionSubmit: ReturnType<typeof vi.fn>;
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
  return { sessionSnapshot, runCommand, sessionSubmit: conn.sessionSubmit as ReturnType<typeof vi.fn> };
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
  fireEvent.keyDown(ta, { key: 'Enter' }); // 两段回车第一段:面板确认选择(插入芯片,2026-12-26 用户裁定)
  fireEvent.keyDown(ta, { key: 'Enter' }); // 第二段:提交/派发(面板已关,真伪判定在 submitText)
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
    const { sessionSnapshot, runCommand, sessionSubmit } = mountWithSnapshot(() => emptySnap());
    await act(async () => {}); // 挂载播种落定
    expect(sessionSnapshot).toHaveBeenCalledTimes(1);
    await sendCommand();
    await act(async () => {
      await Promise.resolve();
    });
    expect(sessionSubmit.mock.calls[0]?.[1]).toBe('[status](cmd:status)'); // 两段回车后=cmd 协议链接,daemon 系统层拦截执行
    expect(runCommand).not.toHaveBeenCalled(); // GUI runCommand 通道不经此面
    // 命令成功面自身的 refreshQueued 快照(既有行为,与回显对账无关)=第 2 次
    expect(sessionSnapshot).toHaveBeenCalledTimes(2);
    // 实时帧核销:daemon pump 的 user 回显帧(displayText=协议形态原文,与登记文本同文)
    const live: SessionEvent = { type: 'user', text: '[status](cmd:status)', ts: Date.now() };
    act(() => sinkRef.current!.on(live, 5));
    // 900ms 对账窗走完:零新增快照请求(旧实现此处必再拉 tail=2000 全量)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1150));
    });
    expect(sessionSnapshot).toHaveBeenCalledTimes(2);
    // 气泡收敛:乐观回显+实时帧同文不叠双泡(DOM 契约 .entry-user>.user-bubble 计数)
    expect(userBubbles()).toBe(1);
  });

  it('②mdlink 路由:受理后仅 refreshQueued 快照,900ms 无对账拉取(无 runCommand pending 臂);live user 帧合入单气泡', async () => {
    // 快照分拍:挂载播种=空转录(命令未发);daemon 拦截后权威行回投由测试直投 live 帧模拟
    const { sessionSnapshot, sessionSubmit } = mountWithSnapshot(() => emptySnap());
    await act(async () => {});
    expect(sessionSnapshot).toHaveBeenCalledTimes(1);
    const mountArgs = sessionSnapshot.mock.calls[0] as unknown as Array<Record<string, unknown>>;
    expect(mountArgs[1]).toEqual({ tail: 2000 }); // 挂载播种:全量尾窗(kernel 档面上限)
    await sendCommand();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(sessionSnapshot).toHaveBeenCalledTimes(2); // 命令成功面 refreshQueued(既有行为,与对账无关)
    expect(sessionSubmit.mock.calls[0]?.[1]).toBe('[status](cmd:status)'); // mdlink 协议形态
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1150)); // 900ms 窗走完
    });
    // 2026-12-27 协议命令也登记回显对账(「新会话看不到目标用户气泡」加固):900ms 恰 1 次 tail 小窗
    expect(sessionSnapshot).toHaveBeenCalledTimes(3);
    // daemon 拦截后权威 user 行回投(displayText=协议形态;测试直投 live 帧模拟):核销+单气泡
    act(() => sinkRef.current!.on({ type: 'user', text: '[status](cmd:status)', ts: Date.now() }, 5));
    await act(async () => {});
    expect(userBubbles()).toBe(1);
  });

  it('⑥gap 门禁:结构帧缺口(丢帧)时后继帧挂缓冲不投,缺口补齐依序沥干(「先运行中后气泡再纠序」闪现根除)', async () => {
    mountWithSnapshot(() => emptySnap());
    await act(async () => {});
    // seq 3 先到(缺口:1/2 丢失):挂缓冲不投——后至行不得先于缺口前行渲染
    act(() => sinkRef.current!.on({ type: 'tool-call', text: 'later', payload: { callId: 'c1', input: {} }, ts: Date.now() }, 3));
    await act(async () => {});
    expect(document.querySelectorAll('.entry-tool').length).toBe(0); // 缓冲未投=零闪现
    // 缺口补齐:seq 1(user)→2 依序沥干,三帧原序落位
    act(() => sinkRef.current!.on({ type: 'user', text: '先到气泡', ts: Date.now() }, 1));
    act(() => sinkRef.current!.on({ type: 'tool-call', text: 'middle', payload: { callId: 'c2', input: {} }, ts: Date.now() }, 2));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    const kinds = [...document.querySelectorAll('.entry-user, .entry-tool')].map((el) => (el.classList.contains('entry-user') ? 'user' : 'tool'));
    expect(kinds).toEqual(['user', 'tool', 'tool']); // 原序:user → tool(2) → tool(3)
  });

  it('⑤帧洞:权威行已落档而投影缺失(实时帧丢失)→ 全量 reseed 纠序(2026-12-27「首轮用户气泡渲染错位」根修)', async () => {
    let snap = emptySnap();
    const { sessionSnapshot } = mountWithSnapshot(() => snap);
    await act(async () => {});
    await sendCommand(); // 协议形态登记(无本地回显);实时帧本用例不投=帧丢失
    // 900ms 对账拉尾窗:权威行在档而投影缺失=帧洞 → reseed(全量 tail=2000,种子管线原序纠回)
    snap = {
      ...emptySnap(),
      messages: [{ seq: 11, ts: 1, kind: 'user', md: '[status](cmd:status)' }],
      lastSeq: 11,
    };
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1150));
    });
    const reseedCalls = sessionSnapshot.mock.calls.filter((c) => (c[1] as Record<string, unknown>)?.tail === 2000);
    expect(reseedCalls.length).toBeGreaterThanOrEqual(2); // 挂载播种 + 帧洞 reseed
    expect(userBubbles()).toBe(1); // reseed 后权威气泡原序落位
  });

  it('③mdlink 路由:token/user 帧直投不叠泡——权威 user 帧落账单气泡(无 pending 冲刷臂,结构面简化)', async () => {
    mountWithSnapshot(() => emptySnap());
    await act(async () => {});
    await sendCommand();
    const before = coalesceCalls;
    // 同拍场景:更早 seq 的 assistant delta(生产在 32ms 合批窗内排队),随后匹配的 user 回显帧到达
    act(() => sinkRef.current!.on({ type: 'token', text: '回答内容', ts: Date.now() }, 4));
    const afterToken = coalesceCalls;
    act(() => sinkRef.current!.on({ type: 'user', text: '[status](cmd:status)', ts: Date.now() }, 5));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(afterToken).toBe(before); // token 直投路径(test 模式)不触发冲刷
    expect(userBubbles()).toBe(1); // 权威 user 帧落账单气泡,乐观回显零残留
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
    act(() => sinkRef.current!.on({ type: 'user', text: '[status](cmd:status)', ts: Date.now() }, 5)); // 权威#1 实时帧:摘回显#1(单发场景与旧实现同径)
    act(() => sinkRef.current!.on({ type: 'notice', text: 'status: ok', ts: Date.now() }, 6)); // 命令回执 notice(权威行,垫在两发之间作行序锚)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(transcriptKinds()).toEqual(['user', 'notice']);
    await sendCommand(); // 第 2 次发送(同文):乐观回显#2 入列 → [权威#1, notice, 回显#2]
    act(() => sinkRef.current!.on({ type: 'user', text: '[status](cmd:status)', ts: Date.now() }, 7)); // 权威#2 实时帧:应摘回显#2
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
