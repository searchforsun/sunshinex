import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { ToolEntryView } from './ToolEntry';
import type { ChatEntry } from '../../chat-reducer';
import type { Connection } from '../../connection';
import { applyDeveloperMode } from '../../developer-mode';

/** 2026-11-26 用户裁定「发送消息后面跟上目标 sunx 蓝色名字，点击可以跳转到指定气泡。展开就是具体的
 *  sunx 信息」：目标名由程序按入参 ID 查会话/群清单补全，不解析回执文本；点击回调带目标
 *  journalId+正文；展开体=目标 Sunx（名称+寻址 id）+正文。 */
beforeEach(() => applyDeveloperMode(true));
afterEach(() => applyDeveloperMode(false));

function makeConn(): Connection {
  return {
    sunxSessions: vi.fn(async () => [
      { id: 'jid-b', title: '李明', file: '', updatedAt: 1 },
    ]),
    sunxGroups: vi.fn(async () => [
      { id: 'grp_abc', name: '研发群' },
    ]),
  } as unknown as Connection;
}

function sendEntry(resultText = 'message delivered to 小丙 - run started (real-time)', to = 'jid-b'): ChatEntry {
  return {
    key: 'k9',
    kind: 'tool',
    md: '',
    name: 'send_sunx_messages',
    input: { to, text: '乙已回执，收到甲的消息=是' },
    ...(resultText !== '' ? { result: { ok: true, text: resultText } } : {}),
  } as unknown as ChatEntry;
}

describe('发送 Sunx 消息行(目标蓝色名+气泡跳转+展开信息)', () => {
  it('折叠行=动词+按 ID 解析的目标名;点名字回调 (journalId, 正文);回执文本不参与取名', async () => {
    const onOpenSunxBubble = vi.fn();
    const r = render(<ToolEntryView entry={sendEntry()} conn={makeConn()} sessionId="s" onOpenSunxBubble={onOpenSunxBubble} />);
    await waitFor(() => expect(r.container.querySelector('.tool-summary')!.textContent).toContain('李明'));
    const summary = r.container.querySelector('.tool-summary')!;
    expect(summary.textContent).not.toContain('小丙'); // 回执里的名字不采用
    expect(summary.textContent).not.toContain('run started');
    expect(summary.textContent).not.toContain('乙已回执'); // 正文不进折叠行
    fireEvent.click(summary.querySelector('.tool-agent-link')!);
    expect(onOpenSunxBubble).toHaveBeenCalledWith('jid-b', '乙已回执，收到甲的消息=是');
  });

  it('群目标按群 ID 解析群名;点击打开群 chat', async () => {
    const onOpenSunxBubble = vi.fn();
    const r = render(<ToolEntryView entry={sendEntry('', 'grp_abc')} conn={makeConn()} sessionId="s" onOpenSunxBubble={onOpenSunxBubble} />);
    await waitFor(() => expect(r.container.querySelector('.tool-summary')!.textContent).toContain('研发群'));
    const summary = r.container.querySelector('.tool-summary')!;
    expect(summary.textContent).not.toContain('grp_abc');
    fireEvent.click(summary.querySelector('.tool-agent-link')!);
    expect(onOpenSunxBubble).toHaveBeenCalledWith('grp_abc', '乙已回执，收到甲的消息=是');
  });

  it('查不到目标名时回落显示 ID', async () => {
    const r = render(<ToolEntryView entry={sendEntry()} conn={{} as Connection} sessionId="s" onOpenSunxBubble={() => undefined} />);
    await waitFor(() => expect(r.container.querySelector('.tool-summary')!.textContent).toContain('jid-b'));
  });

  it('展开体=目标 Sunx(名称+id)+正文(用户裁定「展开就是具体的 sunx 信息」)', async () => {
    const r = render(<ToolEntryView entry={sendEntry()} conn={makeConn()} sessionId="s" onOpenSunxBubble={() => undefined} />);
    await waitFor(() => expect(r.container.querySelector('.tool-summary')!.textContent).toContain('李明'));
    fireEvent.click(r.container.querySelector('.tool-summary')!);
    const body = r.container.querySelector('.tool-md')?.textContent ?? '';
    expect(body).toMatch(/目标 Sunx|Target Sunx/);
    expect(body).toContain('李明 (jid-b)');
    expect(body).not.toContain('run started');
    expect(body).toContain('乙已回执，收到甲的消息=是');
  });

  it('展开体群目标=目标群(群名+id)', async () => {
    const r = render(<ToolEntryView entry={sendEntry('', 'grp_abc')} conn={makeConn()} sessionId="s" onOpenSunxBubble={() => undefined} />);
    await waitFor(() => expect(r.container.querySelector('.tool-summary')!.textContent).toContain('研发群'));
    fireEvent.click(r.container.querySelector('.tool-summary')!);
    const body = r.container.querySelector('.tool-md')?.textContent ?? '';
    expect(body).toMatch(/目标群|Target group/);
    expect(body).toContain('研发群 (grp_abc)');
  });

  it('运行中:只显动词,不显 id/名字;无跳转通道时名字纯文本', async () => {
    const conn = makeConn();
    const running = { ...sendEntry(''), result: undefined, status: 'running' } as unknown as ChatEntry;
    const first = render(<ToolEntryView entry={running} conn={conn} sessionId="s" onOpenSunxBubble={() => undefined} />);
    const summary = first.container.querySelector('.tool-summary')!.textContent ?? '';
    expect(summary).not.toContain('jid-b');
    expect(summary).not.toContain('李明');
    first.unmount();
    // 无跳转通道：名字在但不可点
    const second = render(<ToolEntryView entry={sendEntry()} conn={conn} sessionId="s" />);
    await waitFor(() => expect(second.container.querySelector('.tool-summary')!.textContent).toContain('李明'));
    expect(second.container.querySelector('.tool-summary .tool-agent-link')).toBeNull();
  });
});
