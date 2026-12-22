import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyDeveloperMode } from '../../developer-mode';
import { applyUiMode } from '../../ui-mode';
import type { ChatEntry } from '../../chat-reducer';
import type { Connection } from '../../connection';
import { ThinkingEntryView } from './EntryViews';
import { ToolEntryView } from './ToolEntry';
import { useOpenMemory } from './row-view-memory';

/**
 * 行内展开态跨虚拟窗重挂持久:虚拟窗换界卸载滚出窗口的行→滚回重挂时
 * 「前面展开某行,滑动后自己折叠」=本地 state 随实例丢失。按会话+行键记忆续态。
 */
beforeEach(() => {
  applyDeveloperMode(true);
  applyUiMode('code');
});
afterEach(() => {
  cleanup();
  applyDeveloperMode(false);
});

function FlagHost({ scope, k }: { scope: string; k: string }): JSX.Element {
  const [open, setOpen] = useOpenMemory(scope, k);
  return (
    <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
      flag
    </button>
  );
}

describe('行内展开态跨虚拟窗重挂持久', () => {
  it('useOpenMemory:卸载重挂同 scope+key 续态;不同 scope 不串', () => {
    const a = render(<FlagHost scope="row-scope-a" k="row-1" />);
    fireEvent.click(a.container.querySelector('button') as HTMLButtonElement);
    expect(a.container.querySelector('button')!.getAttribute('aria-expanded')).toBe('true');
    a.unmount();
    const b = render(<FlagHost scope="row-scope-a" k="row-1" />);
    expect(b.container.querySelector('button')!.getAttribute('aria-expanded')).toBe('true');
    b.unmount();
    const c = render(<FlagHost scope="row-scope-b" k="row-1" />);
    expect(c.container.querySelector('button')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('ToolEntryView:展开行详情后卸载重挂仍展开(工具行不再滑动后自己折叠)', () => {
    const conn = {} as Connection;
    const e = { key: 'k901', kind: 'tool', name: 'exec', input: { command: 'ls' }, text: 'ok' } as unknown as ChatEntry;
    const first = render(<ToolEntryView entry={e} conn={conn} sessionId="row-scope-tool" callId="c1" />);
    const btn1 = first.container.querySelector('.tool-summary') as HTMLButtonElement;
    expect(btn1.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn1);
    expect(btn1.getAttribute('aria-expanded')).toBe('true');
    first.unmount();
    const second = render(<ToolEntryView entry={e} conn={conn} sessionId="row-scope-tool" callId="c1" />);
    expect(second.container.querySelector('.tool-summary')!.getAttribute('aria-expanded')).toBe('true');
    expect(second.container.querySelector('.entry-tool.open')).not.toBeNull();
  });

  it('ThinkingEntryView:展开思考全文后卸载重挂仍展开', () => {
    const e = { key: 'k902', kind: 'thinking', md: '思考内容' } as unknown as ChatEntry;
    const first = render(<ThinkingEntryView entry={e} foldScope="row-scope-thinking" />);
    const btn1 = first.container.querySelector('.thinking-summary') as HTMLButtonElement;
    expect(btn1.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn1);
    expect(btn1.getAttribute('aria-expanded')).toBe('true');
    first.unmount();
    const second = render(<ThinkingEntryView entry={e} foldScope="row-scope-thinking" />);
    expect(second.container.querySelector('.thinking-summary')!.getAttribute('aria-expanded')).toBe('true');
    expect(second.container.querySelector('.entry-thinking.open')).not.toBeNull();
  });
});
