// 子智能体视图 running 升级幂等钉测(2026-10-19 真机「结果渲染到最后一个工具上」):
// batch-runner 执行起点补发同 callId 的二次 tool-call(pending→running),子面板转录必须幂等不重复追加——
// 双行入列时 pairChildResults 按 callId 归位后写覆盖前写,结果行挂到升级条、pending 条裸奔即错位病根
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SessionController } from './session';
import { ScriptedAdapter } from '../model/adapter';
import { onChildEvent } from './child-panel';
import { pairChildResults } from './chat-model';
import type { I18nSidecar, SessionEvent } from '../types';
import { getLanguage, setLanguage } from '../i18n';

test('onChildEvent:同 callId 的 running 升级不重复追加调用行,结果行归位唯一调用', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-child-callup-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']) });
    const base = { ts: Date.now() };
    const ev = (type: string, payload: Record<string, unknown>, text = ''): SessionEvent =>
      ({ type, text, payload: { ...payload, subagent: 'w1' }, ...base }) as never;
    onChildEvent(ctrl, ev('tool-call', { input: { command: 'wc -l' }, callId: 'step:3-idx:0', status: 'pending' }, 'exec'), 'w1');
    onChildEvent(ctrl, ev('tool-call', { input: { command: 'wc -l' }, callId: 'step:3-idx:0', status: 'running' }, 'exec'), 'w1');
    onChildEvent(ctrl, ev('tool-result', { ok: true, callId: 'step:3-idx:0' }, '439'), 'w1');
    const child = ctrl.state.children.find((c) => c.label === 'w1');
    assert.ok(child, '子智能体面板态已建');
    const calls = child.transcript.filter((l) => l.kind === 'call');
    assert.equal(calls.length, 1, `调用行恰一条(升级幂等),实际 ${calls.length}`);
    const paired = pairChildResults(child.transcript);
    const callIdx = paired.findIndex((l) => l.kind === 'call');
    assert.equal(paired[callIdx + 1]?.kind, 'result', '结果行紧随唯一调用行(不再挂到升级副本)');
    assert.equal(paired[callIdx + 1]?.text, '439');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// P4c 携带项收口：子面板命令回执旁车渲染——tool-result 事件 i18n sidecar 命中词库优先出当前语言；
// interrupted 形态是 RED 锚（regex 兜底两形都不命中=sidecar 缺席期恒英文透传）。
test('onChildEvent:命令回执携 sidecar 经词库渲染(interrupted zh 出词库值,compact-done 旁车路径同值)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-child-sidecar-'));
  const prev = getLanguage();
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']) });
    const base = { ts: Date.now() };
    const ev = (type: string, payload: Record<string, unknown>, text: string, i18n?: I18nSidecar): SessionEvent =>
      ({ type, text, payload: { ...payload, subagent: 'w1' }, ...(i18n !== undefined ? { i18n } : {}), ...base }) as never;
    setLanguage('zh');
    // /compact 调用行(无旁车=现行铸造面) + interrupted 回执(带旁车):词库 zh 出「上下文压缩已中断」
    onChildEvent(ctrl, ev('tool-call', { input: {}, callId: 'c1', status: 'pending' }, '/compact'), 'w1');
    onChildEvent(
      ctrl,
      ev('tool-result', { ok: true, callId: 'c1', interrupted: true }, 'Context compaction interrupted', { key: 'notice.compact.interrupted' }),
      'w1',
    );
    let child = ctrl.state.children.find((c) => c.label === 'w1');
    assert.ok(child, '面板态已建');
    const interrupted = child.transcript.find((l) => l.kind === 'result');
    assert.ok(interrupted !== undefined, '结果行在档');
    assert.equal(interrupted.text, '上下文压缩已中断', 'interrupted 旁车命中词库出 zh(缺席期=英文透传)');
    // compact-done 回执(带旁车):旁车渲染与 regex 兜底同值——旁车路径优先的字节锚
    onChildEvent(
      ctrl,
      ev('tool-result', { ok: true, callId: 'c2' }, 'Context compacted (ctx 12000 → 4000 tokens)', {
        key: 'notice.compact.done',
        params: { before: 12000, after: 4000 },
      }),
      'w1',
    );
    child = ctrl.state.children.find((c) => c.label === 'w1')!;
    const done = child.transcript.filter((l) => l.kind === 'result')[1];
    assert.ok(done !== undefined, 'done 结果行在档');
    assert.equal(done.text, '上下文已压缩（水位 12000 → 4000 tokens）', 'done 旁车出词库 zh(与 regex 兜底同值)');
  } finally {
    setLanguage(prev);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('onChildEvent: notice 事件（plan/脏树提示）落文本转录行，不触主链', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-child-notice-'));
  try {
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']) });
    const ev = (text: string, payload: Record<string, unknown>): SessionEvent =>
      ({ type: 'notice', text, payload: { subagent: 'w1', ...payload }, ts: Date.now() }) as never;
    onChildEvent(ctrl, ev('Plan:\n- [pending] A', { kind: 'plan', entries: [{ content: 'A', status: 'pending' }] }), 'w1');
    onChildEvent(ctrl, ev('worktree kept for inspection: /tree', { kind: 'worktree-kept' }), 'w1');
    const child = ctrl.state.children.find((c) => c.label === 'w1');
    assert.ok(child, '子智能体面板态已建');
    const texts = child.transcript.filter((l) => l.kind === 'text').map((l) => l.text);
    assert.ok(texts.some((t) => t.includes('Plan:') && t.includes('[pending] A')), 'plan notice 落转录');
    assert.ok(texts.some((t) => t.includes('worktree kept for inspection')), '脏树保留 notice 落转录');
    assert.equal(ctrl.state.board.tasks !== undefined, true, '主链板态正常');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
