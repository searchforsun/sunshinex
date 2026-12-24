import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { ToolEntryView } from './ToolEntry';
import type { ChatEntry } from '../../chat-reducer';
import type { Connection } from '../../connection';
import { applyUiMode } from '../../ui-mode';
import { applyDeveloperMode } from '../../developer-mode';

/** GUI 与 agent 同长度观测：展开态渲染完整 full；折叠态隐藏展开体不预渲染长全文（避免大阈值拖慢首屏/滚动） */
const conn = {} as Connection;

beforeEach(() => {
  applyDeveloperMode(true);
  act(() => applyUiMode('code'));
});
afterEach(() => {
  cleanup();
  applyDeveloperMode(false);
});

describe('工具观测长度与折叠渲染', () => {
  it('长工具输出：折叠态不把全文写入隐藏展开体，展开后显示与 agent 同长度的完整观测', () => {
    const tail = 'TAIL-SENTINEL-9421';
    const full = `${'A'.repeat(5000)}${tail}`;
    const entry = {
      key: 'k-long-output',
      kind: 'tool',
      name: 'exec',
      input: { command: 'cat big.log' },
      result: { ok: true, text: 'short receipt', full },
    } as unknown as ChatEntry;
    const r = render(<ToolEntryView entry={entry} conn={conn} sessionId="long-output-scope" />);
    expect(r.container.querySelector('.tool-body')?.textContent).not.toContain(tail);
    fireEvent.click(r.container.querySelector('.tool-summary') as HTMLButtonElement);
    expect(r.container.querySelector('.tool-body .exec-output')?.textContent).toContain(tail);
  });
});
