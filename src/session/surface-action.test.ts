import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SURFACE_ACTION_MAX_BYTES, checkSurfaceActionParam, parseSurfaceActionPayload } from './surface-action';
import { SessionKernel, type KernelEvent } from './kernel';
import { kernelEventRows, reduceSegRows, reduceSteerRows } from './seglog';
import type { SurfaceActionPayload } from '../types';

const ACTION: SurfaceActionPayload = {
  version: '1.0',
  action: {
    name: 'order',
    surfaceId: 'quote',
    sourceComponentId: 'submit',
    timestamp: '2026-12-31T00:00:00.000Z',
    context: { qty: 2 },
    userMessage: 'Order this quote',
    catalogId: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
    metadata: { source: 'gui' },
  },
  dataModel: { surfaceId: 'quote', dataModel: { qty: 2 } },
};

test('surfaceAction 校验：闭集结构、大小上限、缺省与坏形状', () => {
  assert.deepEqual(checkSurfaceActionParam(undefined), { ok: true });
  const ok = checkSurfaceActionParam(ACTION);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.ok ? ok.value : undefined, ACTION);

  assert.equal(checkSurfaceActionParam({ ...ACTION, extra: 1 }).ok, false, '顶层未知字段拒绝');
  assert.equal(checkSurfaceActionParam({ ...ACTION, action: { ...ACTION.action, extra: 1 } }).ok, false, 'action 未知字段拒绝');
  assert.equal(checkSurfaceActionParam({ ...ACTION, version: '2.0' }).ok, false);
  assert.equal(checkSurfaceActionParam({ ...ACTION, action: { ...ACTION.action, name: 1 } }).ok, false);
  assert.equal(checkSurfaceActionParam({ ...ACTION, action: { ...ACTION.action, context: [] } }).ok, false);
  const huge = { ...ACTION, action: { ...ACTION.action, metadata: { blob: 'x'.repeat(SURFACE_ACTION_MAX_BYTES) } } };
  assert.equal(checkSurfaceActionParam(huge).ok, false, '超过 64KB 拒绝');
  assert.equal(parseSurfaceActionPayload({ bad: true }), undefined);
  assert.deepEqual(parseSurfaceActionPayload(ACTION), ACTION);
});

test('kernel user 条目携带 surfaceAction 并经 seg 行往返', () => {
  const events: KernelEvent[] = [];
  const k = new SessionKernel({ onKernelEvent: (ev) => events.push(ev) });
  k.submit('Order this quote', undefined, undefined, ACTION);
  const entry = k.replay().find((e) => e.kind === 'user');
  assert.deepEqual(entry?.surfaceAction, ACTION);

  const rows = events.flatMap((ev) => kernelEventRows(ev));
  assert.deepEqual(reduceSegRows(rows).find((e) => e.kind === 'user')?.surfaceAction, ACTION);
});

test('坏 surfaceAction 在读侧被净化，旧档缺省不受影响', () => {
  const k = new SessionKernel();
  k.pump({ type: 'user', text: 'plain', ts: 1 });
  assert.equal(k.replay().find((e) => e.kind === 'user')?.surfaceAction, undefined);

  const bad = reduceSegRows([{ t: 'seg', kind: 'user', md: 'x', ts: 1, seq: 1, surfaceAction: { version: '1.0', action: { name: 'x' } } }]);
  assert.equal(bad[0]?.surfaceAction, undefined);
});

test('steer 队列 surfaceAction 随 steer 行往返', () => {
  const events: KernelEvent[] = [];
  const k = new SessionKernel({ onKernelEvent: (ev) => events.push(ev) });
  k.steerEnqueue('Order this quote', undefined, undefined, ACTION);
  const rows = events.flatMap((ev) => kernelEventRows(ev));
  const restored = reduceSteerRows(rows);
  assert.deepEqual(restored[0]?.surfaceAction, ACTION);
});
