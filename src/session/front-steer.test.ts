import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrontSteerGate } from './front-steer';

test('FrontSteerGate：pending 委托读态，request 仅在 pending 时广播订阅者', () => {
  let pending = false;
  const gate = new FrontSteerGate(() => pending);
  let hits = 0;
  const off = gate.subscribe(() => {
    hits += 1;
  });
  gate.request();
  assert.equal(hits, 0, '无待注入条目时置首广播不触发');
  pending = true;
  assert.equal(gate.pending(), true);
  gate.request();
  assert.equal(hits, 1, 'pending 时广播订阅者');
  off();
  gate.request();
  assert.equal(hits, 1, '退订后不再收到广播');
});

test('FrontSteerGate：单个订阅者抛错不阻断其余订阅者', () => {
  const gate = new FrontSteerGate(() => true);
  let ok = false;
  gate.subscribe(() => {
    throw new Error('boom');
  });
  gate.subscribe(() => {
    ok = true;
  });
  gate.request();
  assert.equal(ok, true);
});
