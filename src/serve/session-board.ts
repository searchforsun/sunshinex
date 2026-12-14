import { applyBoardEvent } from '../taskboard/model';
import { applyDelegation } from '../delegation/projection';
import { boardEventFrom } from '../taskboard/translate';
import { boardTaskTitleOf } from '../session/wake-host';
import type { SessionEvent } from '../types';
import type { JournalEvent } from '../session/journal';
import type { KernelEvent } from '../session/kernel';
import type { SegRowLike } from '../session/seglog';
import type { SessionRuntime, SessionTodoBatch } from './session';

// D126 批G 拆分件（docs/TECH-DEBT-LOG.md D126；看板/影子面）：todo 批次权威投影（live 增量+attach
// 播种）、journal 影子回种、物理板权威收敛（pull/reconcile/停板补影）与板任务名解析自 session.ts 迁出——
// board/delegations/todoBatches 投影态与 emitShadowFrame 帧道仍留宿主（公开化注记「公开=拆分件
// session-board 消费」）,本族函数经 rt 单点读写（D116 批2/D126 批C 同构范式,宿主保留同名薄委托——
// session-lifecycle attach 全序/session-handlers 停板/daemon attach 序调用面零变化）。
// runtimeImpl 私字段一律走 rt.runtime 既有外窥（1004 getter）;pump 公有泵直呼。

/** 板任务名解析（daemon 侧板投影）：wake-host 单点委托，板投影来源（rt.board.tasks）为宿主差异面 */
export function boardTaskTitleOn(rt: SessionRuntime, ledgerId: string): string | undefined {
  return boardTaskTitleOf(ledgerId, rt.board.tasks);
}

/** todo 批次 live 增量(权威投影维护面):todo_write 工具段=按**标题**归并(2026-11-25:
 *  同标题跨轮更新=同一待办,首写 key/ts 不漂,updatedTs 推进;无标题退签名归并,旧行为) */
export function trackTodoEventOn(rt: SessionRuntime, ev: KernelEvent): void {
  if (ev.t !== 'seg-open') return;
  const en = ev.entry;
  if (en.kind !== 'tool' || en.name !== 'todo_write') return;
  const rawInput = en.input as { todos?: unknown; title?: unknown } | undefined;
  const arr = rawInput !== undefined && Array.isArray(rawInput.todos) ? rawInput.todos : [];
  const title = typeof rawInput?.title === 'string' ? rawInput.title.trim() : '';
  const items = arr
    .map((o) => {
      const x = (o ?? {}) as { text?: unknown; status?: unknown };
      const text = typeof x.text === 'string' ? x.text : '';
      const status: SessionTodoBatch['items'][number]['status'] = x.status === 'completed' ? 'completed' : x.status === 'in_progress' ? 'in_progress' : 'pending';
      return { text, status };
    })
    .filter((x) => x.text !== '');
  if (items.length === 0) return;
  // 归并键:标题优先(模型改写条目措辞也收敛同一待办);无标题退条目签名(旧行为)
  const groupOf = (b: SessionTodoBatch): string => (b.title !== undefined ? `t:${b.title}` : `s:${b.items.map((i) => i.text).join('|')}`);
  const mine = title !== '' ? `t:${title}` : `s:${items.map((i) => i.text).join('|')}`;
  const idx = rt.todoBatches.findIndex((b) => groupOf(b) === mine);
  if (idx >= 0) rt.todoBatches[idx] = { ...rt.todoBatches[idx], updatedTs: en.ts, items };
  else rt.todoBatches.push({ key: `t${en.seq}`, ts: en.ts, updatedTs: en.ts, ...(title !== '' ? { title } : {}), items });
}

/** journal 全量行 → todo 批次(attach 播种单点,2026-10-31 用户裁定「任务历史持久化可见」):
 *  todo_write tool 行按**标题**归并(2026-11-25:同标题跨轮=同一待办,首写 key/ts/updatedTs 落定;
 *  无标题退条目签名,旧行为),ts 正序。坏行字段缺省回落逐行跳过 */
export function seedTodoBatchesOn(rt: SessionRuntime, rows: ReadonlyArray<SegRowLike>): void {
  for (const row of rows) {
    if (row.t !== 'seg') continue;
    const kind = typeof row.kind === 'string' ? row.kind : undefined;
    if (kind !== 'tool') continue;
    const name = typeof row.name === 'string' ? row.name : undefined;
    const seq = typeof row.seq === 'number' ? row.seq : undefined;
    if (name !== 'todo_write' || seq === undefined) continue;
    const input = row.input !== undefined && typeof row.input === 'object' && row.input !== null ? (row.input as { todos?: unknown; title?: unknown }) : undefined;
    const arr = input !== undefined && Array.isArray(input.todos) ? input.todos : [];
    const title = typeof input?.title === 'string' ? input.title.trim() : '';
    const items = arr
      .map((o) => {
        const x = (o ?? {}) as { text?: unknown; status?: unknown };
        const text = typeof x.text === 'string' ? x.text : '';
        const status: SessionTodoBatch['items'][number]['status'] = x.status === 'completed' ? 'completed' : x.status === 'in_progress' ? 'in_progress' : 'pending';
        return { text, status };
      })
      .filter((x) => x.text !== '');
    if (items.length === 0) continue;
    const batch: SessionTodoBatch = { key: `t${seq}`, ts: typeof row.ts === 'number' ? row.ts : 0, updatedTs: typeof row.ts === 'number' ? row.ts : 0, ...(title !== '' ? { title } : {}), items };
    const idx = rt.todoBatches.findIndex((b) => b.key === batch.key);
    if (idx >= 0) rt.todoBatches[idx] = batch;
    else rt.todoBatches.push(batch);
  }
  // 2026-11-25:同标题(同一份待办)合并保留**首写** key/ts(唯一 id 稳定,创建时间=首写
  // 时刻),条目与 updatedTs 取最新——与 live 路径同口径;无标题退签名归并(旧行为)
  const groupOf = (b: SessionTodoBatch): string => (b.title !== undefined ? `t:${b.title}` : `s:${b.items.map((i) => i.text).join('|')}`);
  const byGroup = new Map<string, SessionTodoBatch>();
  for (const b of [...rt.todoBatches].sort((a, b) => (a.updatedTs ?? a.ts) - (b.updatedTs ?? b.ts))) {
    const g = groupOf(b);
    const prev = byGroup.get(g);
    byGroup.set(g, prev !== undefined ? { ...prev, updatedTs: b.updatedTs ?? b.ts, items: b.items } : b);
  }
  rt.todoBatches = [...byGroup.values()].sort((a, b) => a.ts - b.ts);
}

/** attach 回种(G14.2xx 内核层落库):journal 影子行折叠回影子投影——board/delegation 行经翻译
 *  折叠(快照即恢复,重启/重连/换渲染层不再空板空委派);subagent 行以**帧重放**交还渲染层
 *  (agent 页签的聚合面从帧重建,与实时流同一消费通道)。daemon.attach 序在 kernelSeed 后调用 */
export function seedShadowOn(rt: SessionRuntime, events: ReadonlyArray<JournalEvent>): void {
  for (const row of events) {
    if (row.t === 'board') {
      // 旧写面(serve 级短暂窗口)ev 键兼容:同义原始事件二取一;缺一跳过(坏行不得炸 attach)
      const raw = (row as { e?: SessionEvent }).e ?? (row as { ev?: SessionEvent }).ev;
      if (raw === undefined) continue;
      const bev = boardEventFrom(raw);
      if (bev !== undefined) rt.board = applyBoardEvent(rt.board, bev);
    } else if (row.t === 'delegation') {
      rt.delegations = applyDelegation(rt.delegations, row.e);
    } else if (row.t === 'subagent') {
      rt.emitShadowFrame(row.e);
    }
  }
}

/**
 * attachJournal 收养 TeamStore 后:GUI 影子板改以物理板快照为权威——journal 影子回放缺
 * artifact.durationMs(旧 emit 未带)且与盘面 createdAt 偶发不一致;物理板 event sourcing
 * 含完整 createdAt/耗时,重启后任务/编排时间面同源。盘空则保留 seedShadow 板(旧档兜底)。
 */
export function pullBoardFromHarnessOn(rt: SessionRuntime): void {
  const physical = rt.runtime.harness.taskboard.snapshot();
  if (Object.keys(physical.tasks).length === 0) return;
  rt.board = physical;
}

/**
 * attach 后板投影对齐:Harness TaskBoard.init 已把打开态自愈为 cancelled,但 seedShadow 会从
 * journal 回放旧 running/pending 盖回影子板——GUI 出现不可停孤儿(物理板已终态、stop 幂等无事件)。
 * 物理板为生命周期权威:影子打开态跟 harness 对齐,差异经 pump 落档+广播。
 */
export function reconcileBoardWithHarnessOn(rt: SessionRuntime): void {
  const physical = rt.runtime.harness.taskboard;
  const auth = physical.snapshot().tasks;
  for (const task of Object.values(rt.board.tasks)) {
    if (task.status !== 'pending' && task.status !== 'running') continue;
    const live = auth[task.id];
    // harness 仍打开 → stopTask 发事件经 onEvent→pump 同步影子
    if (live !== undefined && (live.status === 'pending' || live.status === 'running')) {
      physical.stopTask(task.id);
      continue;
    }
    // harness 已终态(或缺失):影子单独补 cancelled,落档防下次 attach 再孤儿
    const from = task.status;
    const note = from === 'running'
      ? 'interrupted by restart (execution lost — recreate the task if needed)'
      : 'no live executors after restart — recreate the task if needed';
    rt.pump({
      type: 'task-status-changed',
      ts: Date.now(),
      payload: { taskId: task.id, from, status: 'cancelled', note },
    });
  }
}

/** 板停后影子同步:物理板已终态时 stopBoardTask 不发事件——影子若仍打开则补 pump cancelled */
export function syncBoardStopToShadowOn(rt: SessionRuntime, taskId: string): void {
  const task = rt.board.tasks[taskId];
  if (task === undefined) return;
  if (task.status !== 'pending' && task.status !== 'running') return;
  rt.pump({
    type: 'task-status-changed',
    ts: Date.now(),
    payload: { taskId, from: task.status, status: 'cancelled', note: 'stopped' },
  });
}
