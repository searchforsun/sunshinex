import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TeamStore, TeammateRosterStore } from './store';
import { applyBoardEvent, emptyBoard, TaskBoardState } from './model';

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('成员名册 externalId 往返:外部成员行落 externalId;内置成员行零 externalId(旧档缺席=合法态)', () => {
  const tmp = tmpdir('sunshinex-tb-store-roster-ext-');
  try {
    const store = new TeammateRosterStore(path.join(tmp, 'teams'));
    store.save([
      { name: 'w1', teamId: 't1', framing: 'f', createdAt: 1 },
      { name: 'ext1', teamId: 't1', framing: '', createdAt: 2, externalId: 'opencode' },
    ]);
    const rows = new TeammateRosterStore(path.join(tmp, 'teams')).load();
    assert.deepEqual(
      rows.find((r) => r.name === 'w1'),
      { name: 'w1', teamId: 't1', framing: 'f', createdAt: 1 },
      '内置成员行零 externalId(缺席=内置 Reactor 形态)',
    );
    assert.equal(rows.find((r) => r.name === 'ext1')?.externalId, 'opencode', '外部成员行带 externalId(restore 复原真相源)');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('append/load 往返:事件重放与内存 fold 一致;快照文件在', () => {
  const tmp = tmpdir('sunshinex-tb-store-');
  try {
    const store = new TeamStore(path.join(tmp, 'teams', 'main'));
    store.append({ t: 'task-created', taskId: 't1', title: 'A', spec: 'do A', dependsOn: [], teamId: 'tm1', ts: 1 });
    store.append({ t: 'task-created', taskId: 't2', title: 'B', spec: 'do B', dependsOn: ['t1'], teamId: 'tm1', ts: 2 });
    store.append({ t: 'status-changed', taskId: 't1', from: 'pending', to: 'running', ts: 3 });
    let expected = emptyBoard();
    for (const ev of [
      { t: 'task-created' as const, taskId: 't1', title: 'A', spec: 'do A', dependsOn: [] as string[], teamId: 'tm1', ts: 1 },
      { t: 'task-created' as const, taskId: 't2', title: 'B', spec: 'do B', dependsOn: ['t1'], teamId: 'tm1', ts: 2 },
      { t: 'status-changed' as const, taskId: 't1', from: 'pending' as const, to: 'running' as const, ts: 3 },
    ]) expected = applyBoardEvent(expected, ev);
    const loaded = store.load();
    assert.deepEqual(loaded, expected);
    store.writeSnapshot(loaded);
    assert.ok(fs.existsSync(path.join(tmp, 'teams', 'main', 'board.json')), '快照已写');
    assert.ok(!fs.existsSync(path.join(tmp, 'teams', 'main', 'board.json.' + process.pid)), '无 tmp 残留');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('load 容错:尾行截断跳过、中段损坏行跳过、缺文件空板', () => {
  const tmp = tmpdir('sunshinex-tb-store2-');
  try {
    const dir = path.join(tmp, 'teams', 'main');
    const store = new TeamStore(dir);
    assert.deepEqual(store.load(), emptyBoard(), '缺文件空板');
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, 'events.jsonl');
    fs.writeFileSync(p, [
      JSON.stringify({ t: 'task-created', taskId: 't1', title: 'A', spec: 'do A', dependsOn: [], teamId: 'tm1', ts: 1 }),
      '{ "t": "task-cr', // 崩溃截断行(无换行)
      JSON.stringify({ t: 'task-created', taskId: 't2', title: 'B', spec: 'do B', dependsOn: [], teamId: 'tm1', ts: 2 }),
    ].join('\n'), 'utf8');
    const loaded = store.load();
    assert.equal(loaded.tasks['t1'] !== undefined && loaded.tasks['t2'] !== undefined, true, '完好两行生效');
    assert.equal(loaded.seq, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('load:旧事件 gate-set 与 claimed 迁移跳过，任务停在创建时的 pending', () => {
  const tmp = tmpdir('sunshinex-tb-store-legacy-');
  try {
    const dir = path.join(tmp, 'teams', 'main');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'events.jsonl'), [
      JSON.stringify({ t: 'task-created', taskId: 't1', title: 'A', spec: 'do A', dependsOn: [], teamId: 'tm1', ts: 1 }),
      JSON.stringify({ t: 'gate-set', taskId: 't1', ts: 2 }),
      JSON.stringify({ t: 'status-changed', taskId: 't1', from: 'claimed', to: 'in-review', ts: 3 }),
      JSON.stringify({ t: 'gate-resolved', taskId: 't1', ts: 4 }),
      JSON.stringify({ t: 'status-changed', taskId: 't1', from: 'in-review', to: 'done', ts: 5 }),
      JSON.stringify({ t: 'task-created', taskId: 't2', title: 'B', spec: 'do B', dependsOn: [], teamId: 'tm1', ts: 6 }),
      JSON.stringify({ t: 'status-changed', taskId: 't2', from: 'pending', to: 'running', ts: 7 }),
    ].join('\n') + '\n', 'utf8');
    const loaded = new TeamStore(dir).load();
    assert.equal(loaded.tasks['t1']!.status, 'pending');
    assert.equal(loaded.tasks['t1']!.teamId, 'tm1');
    assert.equal(loaded.tasks['t2']!.status, 'running');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('load 后可继续 append(恢复写入路径畅通)', () => {
  const tmp = tmpdir('sunshinex-tb-store3-');
  try {
    const dir = path.join(tmp, 'teams', 'main');
    const store = new TeamStore(dir);
    store.append({ t: 'task-created', taskId: 't1', title: 'A', spec: 'do A', dependsOn: [], teamId: 'tm1', ts: 1 });
    const s1: TaskBoardState = store.load();
    assert.equal(s1.tasks['t1']!.status, 'pending');
    store.append({ t: 'status-changed', taskId: 't1', from: 'pending', to: 'running', ts: 2 });
    store.append({ t: 'status-changed', taskId: 't1', from: 'running', to: 'success', ts: 3 });
    const s2 = store.load();
    assert.notEqual(s2.tasks['t1']!.updatedAt, s1.tasks['t1']!.updatedAt, '追加已生效');
    assert.equal(s2.tasks['t1']!.status, 'success', '合法链后 success 可达');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
