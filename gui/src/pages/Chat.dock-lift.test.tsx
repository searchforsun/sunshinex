import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { applyDeveloperMode } from '../developer-mode';
import { Chat } from './Chat';
import type { ChatSink } from './Chat';
import type { Connection } from '../connection';

/**
 * 终端下栏与输入卡共存（2026-12-24 改静态底栏后口径）：.chat 吃满剩余高度、.chat-dock 为
 * flex 静态底栏，终端下栏壳排在其后——同属 .sx-main 纵向 flex 流（keep-alive 座位壳
 * display:contents 展平），DOM 序天然保证输入卡在下栏上方且留 10px 呼吸缝，不再依赖
 * absolute + 内联 bottom 抬升，也不再存在遮字覆盖层 .chat-dock-fade。
 * TerminalDock 以桩替身(xterm/pty 装配属 terminal-dock.test.tsx 测面)。
 */

const dockState = vi.hoisted(() => ({ open: false }));

vi.mock('../tabs/terminal-dock', () => ({
  TerminalDock: () => <div className="terminal-dock" />,
  loadDockSession: () => ({ open: dockState.open, tabs: [], active: '' }),
}));

const sinkRef = { current: null as ChatSink | null };

beforeEach(() => {
  applyDeveloperMode(true); // 终端下栏显能门(2026-11-17 缺省关)需开发者模式
  dockState.open = false;
});
afterEach(() => {
  applyDeveloperMode(false);
});

/** 最小 conn 面:播种快照/模型/上下文/设置(terminalDock=on)/技能与命令清单 */
function connOf(): Connection {
  return {
    sessionSnapshot: () =>
      Promise.resolve({ messages: [], status: 'idle', openRun: -1, openSeg: -1, board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0 }),
    sessionSubmit: () => Promise.resolve(),
    sessionSteer: () => Promise.resolve(),
    sessionInterrupt: () => Promise.resolve(),
    deleteSession: () => Promise.resolve(),
    fetchDiff: () => Promise.resolve({ oldContent: '', newContent: '' }),
    replyApproval: () => Promise.resolve(),
    replyAsk: () => Promise.resolve(),
    sessionModel: () => Promise.resolve({ current: undefined, choices: [] }),
    setSessionModel: vi.fn(() => Promise.resolve()),
    setSessionMode: vi.fn(() => Promise.resolve()),
    cancelSteer: vi.fn(() => Promise.resolve()),
    runCommand: vi.fn(() => Promise.resolve()),
    commands: () => Promise.resolve({ commands: [], descriptions: {}, supported: [] }),
    skillsGroups: () => Promise.resolve({ groups: [] }),
    sessionContext: () => Promise.resolve({ parts: [], chainByAction: [], total: 0, window: 1_000_000, free: 1_000_000 }),
    settings: () => Promise.resolve({ keys: [{ key: 'terminalDock', value: 'on' }], providers: { choices: [] } }),
    agentsView: () => Promise.resolve({ builtins: [], view: { entries: [], warnings: [] } }),
    teamsView: () => Promise.resolve({ view: { entries: [], warnings: [] } }),
  } as unknown as Connection;
}

function mountChat(): void {
  render(
    <Chat
      conn={connOf()}
      sessionId="s1"
      connState="open"
      onBack={() => {}}
      sinkRef={sinkRef}
      ptyIdFor={() => undefined}
      onPtyAllocated={() => {}}
      onCloseDockTab={() => {}}
    />,
  );
}

describe('终端下栏在座 → composer 抬升(keep-alive 座位壳回归)', () => {
  it('下栏开:composer 作静态底栏排在终端下栏之前,无内联 bottom/无遮字覆盖层', async () => {
    dockState.open = true;
    mountChat();
    const dock = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.chat-dock');
      if (el === null) throw new Error('chat-dock not mounted');
      return el;
    });
    const shell = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.terminal-dock-shell');
      if (el === null) throw new Error('terminal-dock-shell not mounted');
      return el;
    });
    expect(document.querySelector('.terminal-dock')).not.toBeNull(); // 下栏桩真在座
    expect(dock.style.bottom).toBe('');
    expect(dock.compareDocumentPosition(shell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('.chat-dock-fade')).toBeNull();
  });

  it('下栏关:composer 仍为静态底栏,无覆盖层/内联 bottom', async () => {
    dockState.open = false;
    mountChat();
    const dock = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.chat-dock');
      if (el === null) throw new Error('chat-dock not mounted');
      return el;
    });
    await act(async () => {});
    expect(dock.style.bottom).toBe('');
    expect(document.querySelector('.terminal-dock')).toBeNull();
    expect(document.querySelector('.chat-dock-fade')).toBeNull();
  });
});
