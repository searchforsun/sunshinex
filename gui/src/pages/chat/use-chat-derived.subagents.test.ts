import { describe, expect, it } from 'vitest';
import type { ChatEntry } from '../../chat-reducer';
import { syncSubagentsOf } from './use-chat-derived';

/** 2026-12-07 用户裁定「子智能体页签含同步和异步的」:同步腿=转录 spawn 未转后台者;异步腿=后台
 *  账本行(页签面直取,不入本函数)。无名 spawn 不入列 */
const mk = (key: string, input: Record<string, unknown>, result?: string, status?: ChatEntry['status']): ChatEntry =>
  ({ key, kind: 'tool', name: 'spawn', input, result: result !== undefined ? { text: result } : undefined, status, seq: 1, ts: 42 }) as unknown as ChatEntry;

describe('syncSubagentsOf(子智能体页同步腿派生)', () => {
  it('内联完成 spawn 入列(名/提示词/状态);转后台回执 spawn 排除(异步腿归账本);无名排除', () => {
    const entries = [
      mk('s1', { label: '评审员', prompt: 'review it' }, '结论: 通过', 'done'),
      mk('s2', { label: '后台构建' }, 'b1 started in background — 后台构建 (output: /x)', 'done'),
      mk('s3', { agent_id: '未命名' }, 'done inline', 'done'),
      mk('s4', { label: '' }, 'done', 'done'),
    ];
    const rows = syncSubagentsOf(entries);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ key: 's1', name: '评审员', prompt: 'review it', origin: 'sync', status: 'done', ts: 42 });
    expect(rows[1]).toMatchObject({ key: 's3', name: '未命名', origin: 'sync' });
    expect(rows.every((r) => r.origin === 'sync')).toBe(true);
  });

  it('运行中(无回执)=running;非 spawn 条目忽略', () => {
    const entries = [
      mk('r1', { label: '在跑' }, undefined, 'running'),
      { key: 'u1', kind: 'user', md: 'hi', seq: 1, ts: 1 } as unknown as ChatEntry,
    ];
    const rows = syncSubagentsOf(entries);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 'r1', name: '在跑', status: 'running' });
  });
});
