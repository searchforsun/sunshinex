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
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { setLanguage } from '../../src/i18n';
import { Chat } from './Chat';
import type { ChatSink } from './Chat';
import type { Connection } from '../connection';

/** D30 判别用例：pauseAndSend 吞错收口（409/网络失败倒 error 条可见化）——
 *  换回 `.catch(() => {})` 旧实现时本用例红（错误条不出现）。 */

const sinkRef = { current: null as ChatSink | null };

function mountWithQueue(
  submitImpl: () => Promise<void | { compacting?: boolean }>,
  opts?: { interruptImpl?: () => Promise<void>; alwaysRunning?: boolean },
): { sessionSubmit: ReturnType<typeof vi.fn>; sessionInterrupt: ReturnType<typeof vi.fn>; cancelSteer: ReturnType<typeof vi.fn>; sessionSteer: ReturnType<typeof vi.fn> } {
  let snapCount = 0;
  const sessionSubmit = vi.fn(submitImpl);
  const sessionInterrupt = vi.fn(opts?.interruptImpl ?? (() => Promise.resolve()));
  const cancelSteer = vi.fn(() => Promise.resolve());
  const queuedRow = { seq: 7, text: '排队的一条' };
  const conn = {
    sessionSnapshot: () => {
      snapCount += 1;
      // 首拍=挂载播种（running+队列一行）;此后 idle(pauseAndSend 等 idle 窗即出);
      // alwaysRunning=收束窗永不结束（暂停闸用例）——openRun>=0 使 Chat 真入运行态
      // (P10 status 读内核游标,快照 status 字段已退役),停止钮才在座可点
      return Promise.resolve(
        snapCount <= 1 || opts?.alwaysRunning === true
          ? { messages: [], status: 'running', ...(opts?.alwaysRunning === true ? { openRun: 1 } : {}), board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [queuedRow] }
          : { messages: [], status: 'idle', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [] },
      );
    },
    sessionSubmit,
    sessionInterrupt,
    cancelSteer,
    queuePause: vi.fn(() => Promise.resolve()),
    queueResume: vi.fn(() => Promise.resolve()),
    whenOpen: vi.fn(async () => true), // 465e0c88 接力 whenOpen 门:FakeConn 最小桩(缺口归其线,共补)
    state: () => 'open', // 接力门判据 conn.state()==='open' 同批缺口
    sessionSteer: vi.fn(() => Promise.resolve()),
    deleteSession: vi.fn(() => Promise.resolve()),
    fetchDiff: vi.fn(() => Promise.resolve({ oldContent: '', newContent: '' })),
    replyApproval: vi.fn(() => Promise.resolve()),
    replyAsk: vi.fn(() => Promise.resolve()),
    sessionModel: vi.fn(() => Promise.resolve({ current: undefined, choices: [] })),
    setSessionModel: vi.fn(() => Promise.resolve()),
    setSessionMode: vi.fn(() => Promise.resolve()),
    runCommand: vi.fn(() => Promise.resolve()),
    commands: vi.fn(() => Promise.resolve({ commands: [], descriptions: {}, supported: [] })),
    sessionContext: vi.fn(() => Promise.resolve({ parts: [], chainByAction: [], total: 0, window: 1, free: 1 })),
  } as unknown as Connection;
  render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
  return { sessionSubmit, sessionInterrupt, cancelSteer, sessionSteer: conn.sessionSteer as ReturnType<typeof vi.fn> };
}

describe('D30 pauseAndSend 吞错收口（判别用例）', () => {
  beforeEach(() => {
    setLanguage('en');
  });

  it('「暂停并发送」submit 409 失败 → error 条可见（旧实现静默丢消息,本用例红）', async () => {
    const { sessionSubmit, sessionInterrupt } = mountWithQueue(() => Promise.reject(new Error('run in progress')));
    // 队列行渲染(running 态播种带 queued)
    await waitFor(() => expect(screen.getByText('排队的一条')).toBeTruthy());
    // 点击队列行的「Now」(pauseAndSend 入口)
    fireEvent.click(screen.getByText('Now'));
    // 中断已发起 + submit 已尝试;409 拒绝倒 error 条(可见化=收口判据)
    await waitFor(() => expect(sessionSubmit).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText(/run in progress/)).toBeTruthy());
    expect(sessionInterrupt).toHaveBeenCalled();
  });

  it('点击「Now」=行转圈 loading(插入同款),真正停止提交后气泡才落位(2026-12-22 用户裁定)', async () => {
    let releaseInterrupt: () => void = () => undefined;
    const { sessionSubmit } = mountWithQueue(() => Promise.resolve(), {
      interruptImpl: () =>
        new Promise<void>((res) => {
          releaseInterrupt = res;
        }),
    });
    await waitFor(() => expect(screen.getByText('排队的一条')).toBeTruthy());
    fireEvent.click(screen.getByText('Now'));
    // 中断在途(收束窗未结束)、提交未发生:零气泡(转圈即状态,不落乐观回显,无补丁链)
    await new Promise((r) => setTimeout(r, 60));
    expect(document.querySelector('.entry-user')).toBeNull();
    expect(document.querySelector('.run-spinner')).not.toBeNull(); // 行转圈(插入同款)
    expect(sessionSubmit).not.toHaveBeenCalled();
    releaseInterrupt();
    // 真正停止+提交完成:气泡落位,转圈随 entryTexts 命中即撤
    await waitFor(() => expect(document.querySelector('.entry-user')).not.toBeNull());
    await waitFor(() => expect(document.querySelector('.steer-row .run-spinner')).toBeNull());
  });

  it('立即单条队列：cancelSteer 队列帧清空后仍显示 ghost 转圈（SteerQueue 不卸载丢 loading）', async () => {
    let releaseInterrupt: () => void = () => undefined;
    mountWithQueue(() => Promise.resolve(), {
      interruptImpl: () =>
        new Promise<void>((res) => {
          releaseInterrupt = res;
        }),
    });
    await waitFor(() => expect(screen.getByText('排队的一条')).toBeTruthy());
    fireEvent.click(screen.getByText('Now'));
    // daemon 队列帧到达（cancelSteer 摘除唯一一条 → queued=[]）;中断仍在途
    act(() => sinkRef.current!.on({ type: 'queue', payload: { items: [] }, ts: Date.now() } as never, 5));
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.getByText('排队的一条')).toBeTruthy(); // ghost 行仍在
    expect(screen.queryByText('Now')).toBeNull(); // 队列面已空（ghost 无四动作）
    expect(document.querySelector('.run-spinner')).not.toBeNull(); // loading 不随队列清空/组件卸载丢失
    expect(document.querySelector('.entry-user')).toBeNull(); // 尚未提交,无气泡
    releaseInterrupt();
    await waitFor(() => expect(document.querySelector('.entry-user')).not.toBeNull());
    await waitFor(() => expect(document.querySelector('.run-spinner')).toBeNull());
  });

  it('转圈期点停止:消息重回队列(sessionSteer),零提交零气泡(假发送防线)', async () => {
    const { sessionSubmit, sessionSteer } = mountWithQueue(() => Promise.resolve(), { alwaysRunning: true });
    await waitFor(() => expect(screen.getByText('排队的一条')).toBeTruthy());
    fireEvent.click(screen.getByText('Now'));
    // 运行中停止钮联动队列暂停(暂停竞窗裁定):送出闸早退→原条重回队列,全程零气泡
    fireEvent.click(screen.getByRole('button', { name: 'stop' }));
    await waitFor(() => expect(sessionSteer).toHaveBeenCalledWith('s1', '排队的一条', undefined));
    await waitFor(() => expect(screen.getByText('排队的一条')).toBeTruthy()); // 队列行归位
    expect(document.querySelector('.entry-user')).toBeNull();
    expect(sessionSubmit).not.toHaveBeenCalled();
  });

  it('submit 成功路径:无 error 条,队列条目本地移除', async () => {
    const { cancelSteer } = mountWithQueue(() => Promise.resolve());
    await waitFor(() => expect(screen.getByText('排队的一条')).toBeTruthy());
    fireEvent.click(screen.getByText('Now'));
    await waitFor(() => expect(cancelSteer).toHaveBeenCalledWith('s1', 7));
    // 成功:错误条不出现(轮询数拍确认非时序假绿)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
    expect(screen.queryByText(/run in progress/)).toBeNull();
  });

  it('压缩路径:零本地回显(气泡不抢在压缩提示前面)——daemon user 帧压缩完成后落气泡,恰一条', async () => {
    const { sessionSubmit } = mountWithQueue(() => Promise.resolve({ compacting: true }));
    await waitFor(() => expect(screen.getByText('排队的一条')).toBeTruthy());
    fireEvent.click(screen.getByText('Now'));
    await waitFor(() => expect(sessionSubmit).toHaveBeenCalled());
    expect(document.querySelector('.entry-user')).toBeNull(); // compacting 零回显(submitText 同一裁定)
    // daemon 压缩完成后广播 user 帧落气泡
    act(() => sinkRef.current!.on({ type: 'user', text: '排队的一条', ts: Date.now() } as never, 5));
    await waitFor(() => expect(document.querySelectorAll('.entry-user').length).toBe(1));
  });
});

describe('409 临界窗转队列(2026-12-22 用户裁定:上一会话刚结束就发消息,不报错走排队)', () => {
  it('idle 提交撞 busy 409 → steer 转队列承接:零错误条,消息进队列 chips', async () => {
    setLanguage('en');
    let snapCount = 0;
    const sessionSubmit = vi.fn(() => Promise.reject(new Error('/session/s1/submit -> 409')));
    const sessionSteer = vi.fn(() => Promise.resolve());
    const conn = {
      sessionSnapshot: () => {
        snapCount += 1;
        // 首拍=挂载播种(idle 无队列);此后=refreshQueued 重拉(steer 归队后行在座)
        return Promise.resolve(
          snapCount <= 1
            ? { messages: [], status: 'idle', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [] }
            : { messages: [], status: 'running', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [{ seq: 0, text: '临界窗消息' }] },
        );
      },
      sessionSubmit,
      sessionSteer,
      sessionInterrupt: vi.fn(() => Promise.resolve()),
      cancelSteer: vi.fn(() => Promise.resolve()),
      queuePause: vi.fn(() => Promise.resolve()),
      queueResume: vi.fn(() => Promise.resolve()),
      whenOpen: vi.fn(async () => true),
      state: () => 'open',
      deleteSession: vi.fn(() => Promise.resolve()),
      fetchDiff: vi.fn(() => Promise.resolve({ oldContent: '', newContent: '' })),
      replyApproval: vi.fn(() => Promise.resolve()),
      replyAsk: vi.fn(() => Promise.resolve()),
      sessionModel: vi.fn(() => Promise.resolve({ current: undefined, choices: [] })),
      setSessionModel: vi.fn(() => Promise.resolve()),
      setSessionMode: vi.fn(() => Promise.resolve()),
      setSessionEffort: vi.fn(() => Promise.resolve()),
      runCommand: vi.fn(() => Promise.resolve()),
      commands: vi.fn(() => Promise.resolve({ commands: [], descriptions: {}, supported: [] })),
      skillsGroups: vi.fn(() => Promise.resolve({ groups: [] })),
      sessionContext: vi.fn(() => Promise.resolve({ parts: [], chainByAction: [], total: 0, window: 1, free: 1 })),
      settings: vi.fn(() => Promise.resolve({ keys: [], providers: { choices: [] } })),
    } as unknown as Connection;
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    const ta = (await screen.findByLabelText('message input')) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '临界窗消息' } });
    fireEvent.keyDown(ta, { key: 'Enter' });
    // busy 409 → 静默转队列:steer 承接,错误条不出现
    await waitFor(() => expect(sessionSteer).toHaveBeenCalledWith('s1', '临界窗消息', [])); // send 面 imgs=空数组原样透传(与运行中入队同口径)
    expect(sessionSubmit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByText('临界窗消息')).toBeTruthy()); // 队列 chips 归位
    expect(document.querySelector('.entry-error')).toBeNull();
    expect(document.querySelector('.entry-user')).toBeNull(); // 队列语义=还没发生,不落气泡
  });

  it('「立即发送」撞 busy 409 → steer 转队列,零错误条零气泡', async () => {
    setLanguage('en');
    let snapCount = 0;
    const sessionSubmit = vi.fn(() => Promise.reject(new Error('/session/s1/submit -> 409')));
    const sessionSteer = vi.fn(() => Promise.resolve());
    const conn = {
      sessionSnapshot: () => {
        snapCount += 1;
        // 首拍=挂载播种(running+队列一行);第 2 拍=pauseAndSend 等 idle 窗(idle);第 3 拍=归队重拉
        return Promise.resolve(
          snapCount === 1
            ? { messages: [], status: 'running', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [{ seq: 7, text: '排队的一条' }] }
            : snapCount === 2
              ? { messages: [], status: 'idle', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [] }
              : { messages: [], status: 'running', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [{ seq: 7, text: '排队的一条' }] },
        );
      },
      sessionSubmit,
      sessionSteer,
      sessionInterrupt: vi.fn(() => Promise.resolve()),
      cancelSteer: vi.fn(() => Promise.resolve()),
      queuePause: vi.fn(() => Promise.resolve()),
      queueResume: vi.fn(() => Promise.resolve()),
      whenOpen: vi.fn(async () => true),
      state: () => 'open',
      deleteSession: vi.fn(() => Promise.resolve()),
      fetchDiff: vi.fn(() => Promise.resolve({ oldContent: '', newContent: '' })),
      replyApproval: vi.fn(() => Promise.resolve()),
      replyAsk: vi.fn(() => Promise.resolve()),
      sessionModel: vi.fn(() => Promise.resolve({ current: undefined, choices: [] })),
      setSessionModel: vi.fn(() => Promise.resolve()),
      setSessionMode: vi.fn(() => Promise.resolve()),
      setSessionEffort: vi.fn(() => Promise.resolve()),
      runCommand: vi.fn(() => Promise.resolve()),
      commands: vi.fn(() => Promise.resolve({ commands: [], descriptions: {}, supported: [] })),
      skillsGroups: vi.fn(() => Promise.resolve({ groups: [] })),
      sessionContext: vi.fn(() => Promise.resolve({ parts: [], chainByAction: [], total: 0, window: 1, free: 1 })),
      settings: vi.fn(() => Promise.resolve({ keys: [], providers: { choices: [] } })),
    } as unknown as Connection;
    render(<Chat conn={conn} sessionId="s1" connState="open" onBack={() => {}} sinkRef={sinkRef} />);
    await waitFor(() => expect(screen.getByText('排队的一条')).toBeTruthy());
    fireEvent.click(screen.getByText('Now'));
    await waitFor(() => expect(sessionSubmit).toHaveBeenCalled());
    // 409 转队列承接(轮收束 daemon 自动发出):全程零气泡(转圈语义,无乐观回显)
    expect(document.querySelector('.entry-user')).toBeNull();
    await waitFor(() => expect(sessionSteer).toHaveBeenCalledWith('s1', '排队的一条', undefined));
    expect(document.querySelector('.entry-error')).toBeNull();
    await waitFor(() => expect(screen.getByText('排队的一条')).toBeTruthy()); // 队列行归位
  });
});

describe('D30 欢迎页接力判别用例', () => {
  it('接力目标提交失败 → error 条可见（submitText 单点路径,用户气泡不缺席）', async () => {
    let snapCount = 0;
    const sessionSubmit = vi.fn(() => Promise.reject(new Error('run in progress')));
    const conn = {
      sessionSnapshot: () => {
        snapCount += 1;
        return Promise.resolve({ messages: [], status: 'idle', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0 });
      },
      sessionSubmit,
      sessionSteer: vi.fn(() => Promise.resolve()),
      sessionInterrupt: vi.fn(() => Promise.resolve()),
      cancelSteer: vi.fn(() => Promise.resolve()),
      queuePause: vi.fn(() => Promise.resolve()),
      queueResume: vi.fn(() => Promise.resolve()),
      whenOpen: vi.fn(async () => true), // 465e0c88 接力 whenOpen 门:FakeConn 最小桩(缺口归其线,共补)
      state: () => 'open', // 接力门判据 conn.state()==='open' 同批缺口
      commands: vi.fn(() => Promise.resolve({ commands: [], descriptions: {}, supported: [] })),
      sessionModel: vi.fn(() => Promise.resolve({ current: undefined, choices: [] })),
      setSessionModel: vi.fn(() => Promise.resolve()),
      setSessionMode: vi.fn(() => Promise.resolve()),
      runCommand: vi.fn(() => Promise.resolve()),
      deleteSession: vi.fn(() => Promise.resolve()),
      fetchDiff: vi.fn(() => Promise.resolve({ oldContent: '', newContent: '' })),
      replyApproval: vi.fn(() => Promise.resolve()),
      replyAsk: vi.fn(() => Promise.resolve()),
      sessionContext: vi.fn(() => Promise.resolve({ parts: [], chainByAction: [], total: 0, window: 1, free: 1 })),
    } as unknown as Connection;
    render(
      <Chat
        conn={conn}
        sessionId="s1"
        connState="open"
        onBack={() => {}}
        sinkRef={sinkRef}
        pendingGoal={{ root: '/w', goal: '接力的一条' }}
        onPendingGoalDone={() => {}}
      />,
    );
    await waitFor(() => expect(screen.getAllByText('接力的一条')[0]).toBeTruthy());
    await waitFor(() => expect(screen.getByText(/run in progress/)).toBeTruthy());
    expect(sessionSubmit).toHaveBeenCalledWith('s1', '接力的一条');
  });

  it('接力开门超时(whenOpen=false)→ 目标落回输入框可见化,零提交零静默丢弃（2026-11-29 补直钉）', async () => {
    const sessionSubmit = vi.fn(() => Promise.resolve());
    const conn = {
      sessionSnapshot: () => Promise.resolve({ messages: [], status: 'idle', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0 }),
      sessionSubmit,
      sessionSteer: vi.fn(() => Promise.resolve()),
      sessionInterrupt: vi.fn(() => Promise.resolve()),
      cancelSteer: vi.fn(() => Promise.resolve()),
      queuePause: vi.fn(() => Promise.resolve()),
      queueResume: vi.fn(() => Promise.resolve()),
      whenOpen: vi.fn(async () => false), // 15s 超时档:连接持续未开
      state: () => 'connecting',
      commands: vi.fn(() => Promise.resolve({ commands: [], descriptions: {}, supported: [] })),
      sessionModel: vi.fn(() => Promise.resolve({ current: undefined, choices: [] })),
      setSessionModel: vi.fn(() => Promise.resolve()),
      setSessionMode: vi.fn(() => Promise.resolve()),
      runCommand: vi.fn(() => Promise.resolve()),
      deleteSession: vi.fn(() => Promise.resolve()),
      fetchDiff: vi.fn(() => Promise.resolve({ oldContent: '', newContent: '' })),
      replyApproval: vi.fn(() => Promise.resolve()),
      replyAsk: vi.fn(() => Promise.resolve()),
      sessionContext: vi.fn(() => Promise.resolve({ parts: [], chainByAction: [], total: 0, window: 1, free: 1 })),
    } as unknown as Connection;
    const { container } = render(
      <Chat
        conn={conn}
        sessionId="s1"
        connState="connecting"
        onBack={() => {}}
        sinkRef={sinkRef}
        pendingGoal={{ root: '/w', goal: '接力的一条' }}
        onPendingGoalDone={() => {}}
      />,
    );
    // 开门超时:文本落回输入框(可见化,换回静默丢弃实现即红),绝不出提交
    await waitFor(() => expect([...container.querySelectorAll('textarea')].some((t) => (t as HTMLTextAreaElement).value.includes('接力的一条'))).toBe(true));
    expect(sessionSubmit).not.toHaveBeenCalled();
  });
});
