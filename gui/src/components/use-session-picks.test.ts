import { describe, it, expect } from 'vitest';
import { atEntitiesOf, subagentRunsOf } from './use-session-picks';

/** 临时分配子智能体运行实例聚合单点：同步 spawn(转录派生)+后台账本 spawn 合并去重、倒序、
 *  externalAgent 透传；@ 面板实体桶含该组并与定义($)隔离。 */
describe('subagentRunsOf / @ 子智能体实体组', () => {
  it('sync 与 async 合并去重：async title 优先、时间倒序、externalAgent 透传', () => {
    const runs = subagentRunsOf(
      [
        { id: 'task_a', kind: 'subagent', label: 'raw-a', title: '异步任务 A', status: 'running', startedAt: 200, externalAgent: 'claude-1' },
        { id: 'task_b', kind: 'exec', label: 'cmd', status: 'running', startedAt: 300 },
        { id: 'task_c', kind: 'subagent', label: '同名同步', status: 'done', startedAt: 100 },
      ],
      [
        { key: 'task_c', name: '同名同步', status: 'done', ts: 100 },
        { key: 'sync-key', name: '同步探索', status: 'running', ts: 400, externalAgent: 'codex' },
      ],
    );
    expect(runs.map((r) => `${r.key}:${r.label}`)).toEqual([
      'sync-key:同步探索',
      'task_a:异步任务 A',
      'task_c:同名同步',
    ]);
    expect(runs[0]?.externalAgent).toBe('codex');
    expect(runs[1]?.externalAgent).toBe('claude-1');
  });

  it('atEntitiesOf 把运行实例放进独立组(subagent kind)，不混入后台命令组', () => {
    const rows = atEntitiesOf(
      null,
      [{ id: 'task_a', kind: 'subagent', label: 'raw-a', title: '异步任务 A', status: 'done', startedAt: 200 }],
      { tasks: {} } as never,
      subagentRunsOf([{ id: 'task_a', kind: 'subagent', label: 'raw-a', title: '异步任务 A', status: 'done', startedAt: 200 }]),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.ref).toMatchObject({ kind: 'subagent', id: 'task_a', label: '异步任务 A' });
  });
});
