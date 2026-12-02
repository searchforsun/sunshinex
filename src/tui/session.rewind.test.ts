import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SessionController } from './session';
import { ScriptedAdapter } from '../model/adapter';
import type { AskUserRequest } from '../types';
import { resolveDataDir } from '../config/data-dir';
import { listAnchors, listSessions, parseJournalFile, sessionsDir } from '../session/journal';

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** env 钉私有数据目录（须在 SessionController 构造前——writeSnapshot sink 的 blobsDir 构造期固定）；返回恢复函数 */
function pinDataDir(dataDir: string): () => void {
  const saved = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = dataDir;
  return () => {
    if (saved === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = saved;
  };
}

async function waitFor(pred: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** 等待含指定子串的问题卡挂起并返回（跨两次 askUser 的 idle 空窗安全） */
async function waitQuestion(ctrl: SessionController, substr: string): Promise<AskUserRequest> {
  await waitFor(() => ctrl.getState().question?.question.includes(substr) ?? false);
  return ctrl.getState().question!;
}

async function twoTurnSession(tmp: string): Promise<SessionController> {
  const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter([
    '{"done":true,"reply":"first done"}',
    '{"done":true,"reply":"second done"}',
  ]) });
  await ctrl.submit('任务一');
  await ctrl.waitIdle();
  await ctrl.submit('任务二');
  await ctrl.waitIdle();
  return ctrl;
}

test('listAnchors: 斜杠命令（含 /rewind 自身入档行）不产生锚点', () => {
  const dataDir = tmpdir('rewind-t5e-');
  try {
    fs.mkdirSync(sessionsDir(dataDir), { recursive: true });
    fs.writeFileSync(path.join(sessionsDir(dataDir), 'sl.jsonl'), [
      '{"t":"header","v":1,"id":"sl","createdAt":"x"}',
      '{"t":"user","text":"真实任务"}',
      '{"t":"user","text":"/rewind"}',
    ].join('\n') + '\n', 'utf8');
    const anchors = listAnchors(parseJournalFile(path.join(sessionsDir(dataDir), 'sl.jsonl')));
    assert.deepEqual(anchors.map((a) => a.text), ['真实任务']);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('/rewind：回退到任务二 → 对话面=仅任务一，任务二文本回填输入框，源档保留', async () => {
  const tmp = tmpdir('rewind-t5a-');
  const restore = pinDataDir(path.join(tmp, 'data'));
  try {
    const ctrl = await twoTurnSession(tmp);
    const dataDir = resolveDataDir(tmp);
    const srcId = listSessions(dataDir)[0]!.id;

    const p = ctrl.submit('/rewind');
    const anchorsQ = await waitQuestion(ctrl, 'Rewind to which turn?');
    assert.equal(anchorsQ.options.length, 2);
    ctrl.resolveAskAnswer({ type: 'selected', labels: [anchorsQ.options[1].label] });
    const actionQ = await waitQuestion(ctrl, 'What to restore?');
    assert.deepEqual(actionQ.options.map((o) => o.label), ['conversation only']);
    ctrl.resolveAskAnswer({ type: 'selected', labels: ['conversation only'] });
    await p;

    const s = ctrl.getState();
    assert.equal(s.status, 'idle');
    const texts = s.messages.filter((m) => m.role === 'user').map((m) => m.text);
    assert.ok(texts.includes('任务一'), '对话面应保留任务一');
    assert.ok(!texts.includes('任务二'), '任务二应被回退');
    assert.equal(ctrl.takeBackfill(), '任务二');
    const metas = listSessions(dataDir);
    assert.equal(metas.length, 2);
    const branched = metas.find((m) => m.id !== srcId)!;
    // D82 批A 语义对齐（daemon GUI 回退同款）：rewind 新档=同一会话延续（branchFrom
    // inheritLineage）——不记 rewind 血缘，/resume 列表不出「↳ rewind from」（旧钉在此断言
    // lineage 存在，随批翻转）
    assert.equal(branched.forkedFrom, undefined);
  } finally {
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('/rewind 含 write 轮：Restore code 把文件回退到锚点时点', async () => {
  const tmp = tmpdir('rewind-t5b-');
  const restore = pinDataDir(path.join(tmp, 'data'));
  try {
    fs.writeFileSync(path.join(tmp, 'a.txt'), 'v0');
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter([
      '{"phase":"act","tool":"write","input":{"path":"a.txt","content":"v1"}}',
      '{"done":true,"reply":"t1 done"}',
      '{"phase":"act","tool":"write","input":{"path":"a.txt","content":"v2"}}',
      '{"done":true,"reply":"t2 done"}',
    ]) });
    await ctrl.submit('任务一：写 v1');
    await ctrl.waitIdle();
    await ctrl.submit('任务二：写 v2');
    await ctrl.waitIdle();
    assert.equal(fs.readFileSync(path.join(tmp, 'a.txt')).toString(), 'v2');

    const p = ctrl.submit('/rewind');
    const anchorsQ = await waitQuestion(ctrl, 'Rewind to which turn?');
    ctrl.resolveAskAnswer({ type: 'selected', labels: [anchorsQ.options[1].label] });
    const actionQ = await waitQuestion(ctrl, 'What to restore?');
    assert.deepEqual(actionQ.options.map((o) => o.label), ['code and conversation', 'conversation only', 'code only']);
    ctrl.resolveAskAnswer({ type: 'selected', labels: ['code and conversation'] });
    await p;

    assert.equal(fs.readFileSync(path.join(tmp, 'a.txt')).toString(), 'v1', '代码应回到任务二开场时点（任务一写完的 v1）');
    assert.equal(ctrl.takeBackfill(), '任务二：写 v2');
  } finally {
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('/fork：复制平行会话，源档字节不动、两者血缘正确', async () => {
  const tmp = tmpdir('rewind-t5c-');
  const restore = pinDataDir(path.join(tmp, 'data'));
  try {
    const ctrl = await twoTurnSession(tmp);
    const dataDir = resolveDataDir(tmp);
    const srcId = listSessions(dataDir)[0]!.id;
    const srcFile = path.join(sessionsDir(dataDir), srcId + '.jsonl');
    const srcBytes = fs.readFileSync(srcFile, 'utf8');

    const p = ctrl.submit('/fork');
    const anchorsQ = await waitQuestion(ctrl, 'Fork from which turn?');
    ctrl.resolveAskAnswer({ type: 'selected', labels: [anchorsQ.options[0].label] });
    await waitQuestion(ctrl, 'Fork a parallel session');
    ctrl.resolveAskAnswer({ type: 'selected', labels: ['fork'] });
    await p;

    assert.equal(fs.readFileSync(srcFile, 'utf8').startsWith(srcBytes), true, '源档前缀应逐字节不变（仅允许尾部追加：/fork 命令行与快照事件）');
    assert.equal(ctrl.takeBackfill(), '任务一');
    const metas = listSessions(dataDir);
    const fork = metas.find((m) => m.forkedFrom?.kind === 'fork')!;
    assert.equal(fork.forkedFrom?.sourceSessionId, srcId);
    assert.ok(fs.readFileSync(srcFile, 'utf8').includes('任务二'), 'fork 不丢弃未来：源档仍含任务二');
  } finally {
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('/resume Fork from…：从非活动历史会话分叉（入口 B，规格 §7.2）', async () => {
  const tmp = tmpdir('rewind-t5g-');
  const restore = pinDataDir(path.join(tmp, 'data'));
  try {
    // 造档：源会话两轮（独立控制器，分叉发起方是另一个会话——目标无需是当前会话）
    await twoTurnSession(tmp);
    const dataDir = resolveDataDir(tmp);
    const srcId = listSessions(dataDir)[0]!.id;
    const srcFile = path.join(sessionsDir(dataDir), srcId + '.jsonl');
    const srcBytes = fs.readFileSync(srcFile, 'utf8');

    // 新会话：/resume 选中源会话 → Fork from… → 锚点任务二 → 确认
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter(['{"done":true,"reply":"忽略"}']) });
    const p = ctrl.submit('/resume');
    const pickQ = await waitQuestion(ctrl, 'Resume which session?');
    ctrl.resolveAskAnswer({ type: 'selected', labels: [pickQ.options.find((o) => o.label === srcId)!.label] });
    const modeQ = await waitQuestion(ctrl, 'Restore this session, or fork from it?');
    assert.deepEqual(modeQ.options.map((o) => o.label), ['restore', 'Fork from…'], '二级动作卡：restore 默认首项 + Fork from…');
    ctrl.resolveAskAnswer({ type: 'selected', labels: ['Fork from…'] });
    const anchorsQ = await waitQuestion(ctrl, 'Fork from which turn?');
    assert.equal(anchorsQ.options.length, 2, '锚点来自被选中的源会话而非当前会话');
    ctrl.resolveAskAnswer({ type: 'selected', labels: [anchorsQ.options[1].label] });
    await waitQuestion(ctrl, 'Fork a parallel session');
    ctrl.resolveAskAnswer({ type: 'selected', labels: ['fork'] });
    await p;

    const s = ctrl.getState();
    assert.equal(s.status, 'idle');
    // 源档逐字节不动（/resume 命令行落在发起方自建档，不触碰源档）
    assert.equal(fs.readFileSync(srcFile, 'utf8'), srcBytes, '源档应完全不变');
    // 新档血缘指向源会话；活动指针切换
    const metas = listSessions(dataDir);
    const fork = metas.find((m) => m.forkedFrom?.kind === 'fork')!;
    assert.equal(fork.forkedFrom?.sourceSessionId, srcId, '血缘指向被选中的历史会话');
    assert.ok((fork.forkedFrom?.upToLine ?? 0) > 1, '分档含锚点前真实前缀（非空档）');
    assert.equal(ctrl.journal?.currentId, fork.id, '活动会话切到分叉新档');
    // 对话面=源会话锚点前重放（任务一轮在、任务二轮不在链上）；锚点输入回填
    const texts = s.messages.filter((m) => m.role === 'user').map((m) => m.text);
    assert.ok(texts.includes('任务一'), '分叉档重放源会话前缀');
    // D82 批A 语义对齐（2026-11-04 裁定「点哪轮 fork 其上全部」=forkIncludeCut,daemon 先行）：
    // fork 含点击轮整轮——任务二=被点击轮,其输入进子档（旧钉「锚点轮输入不进链」=裁定前裸切点形态,随批翻转）
    assert.ok(texts.includes('任务二'), 'fork 含点击轮整轮（任务二=被点击轮）');
    assert.equal(ctrl.takeBackfill(), '任务二');
  } finally {
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('/resume 列表血缘：fork 出的新档列表行带 ↳ 标注', async () => {
  const tmp = tmpdir('rewind-t5d-');
  const restore = pinDataDir(path.join(tmp, 'data'));
  try {
    const ctrl = await twoTurnSession(tmp);
    const dataDir = resolveDataDir(tmp);
    const srcId = listSessions(dataDir)[0]!.id;
    const p = ctrl.submit('/fork');
    const anchorsQ = await waitQuestion(ctrl, 'Fork from which turn?');
    ctrl.resolveAskAnswer({ type: 'selected', labels: [anchorsQ.options[0].label] });
    await waitQuestion(ctrl, 'Fork a parallel session');
    ctrl.resolveAskAnswer({ type: 'selected', labels: ['fork'] });
    await p;
    const metas = listSessions(dataDir);
    const fork = metas.find((m) => m.forkedFrom)!;
    const src = metas.find((m) => !m.forkedFrom)!;
    assert.ok(fork.firstUser?.startsWith('↳'), '血缘标注应拼入列表摘要');
    assert.ok(fork.firstUser!.includes(src.id.slice(0, 8)));
    assert.equal(fork.forkedFrom?.sourceSessionId, srcId);
  } finally {
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('/rewind 含 write 多轮：snapshots 事件跨轮合并回退（事件级落盘形态）', async () => {
  // 现场惯例照抄「/rewind 含 write 轮」用例（env 钉私有数据目录、ScriptedAdapter 两轮 write、root 内预置 a.txt='v0'）
  const tmp = tmpdir('rewind-t5f-');
  const restore = pinDataDir(path.join(tmp, 'data'));
  try {
    fs.writeFileSync(path.join(tmp, 'a.txt'), 'v0');
    const ctrl = new SessionController({ root: tmp, model: new ScriptedAdapter([
      '{"phase":"act","tool":"write","input":{"path":"a.txt","content":"v1"}}',
      '{"done":true,"reply":"t1 done"}',
      '{"phase":"act","tool":"write","input":{"path":"a.txt","content":"v2"}}',
      '{"done":true,"reply":"t2 done"}',
    ]) });
    await ctrl.submit('任务一：写 v1');
    await ctrl.waitIdle();
    await ctrl.submit('任务二：写 v2');
    await ctrl.waitIdle();
    assert.equal(fs.readFileSync(path.join(tmp, 'a.txt')).toString(), 'v2');

    // 断言 1：任务收口后读档，两轮各尾追一条 snapshots 事件且 files 非空（事件级载体，规格 2026-09-22 D2）
    const dataDir = resolveDataDir(tmp);
    const srcId = listSessions(dataDir)[0]!.id;
    const srcEvents = parseJournalFile(path.join(sessionsDir(dataDir), srcId + '.jsonl')).events;
    const snapEvents = srcEvents.filter((e) => e.t === 'snapshots');
    assert.equal(snapEvents.length, 2, '两轮收口各一条 snapshots 事件');
    assert.ok(snapEvents.every((e) => e.t === 'snapshots' && e.files.length > 0), 'snapshots 事件清单非空');

    const p = ctrl.submit('/rewind');
    const anchorsQ = await waitQuestion(ctrl, 'Rewind to which turn?');
    ctrl.resolveAskAnswer({ type: 'selected', labels: [anchorsQ.options[0].label] }); // 锚点=任务一起点：回退窗口覆盖两轮 snapshots 事件（评审 Important I-2）
    await waitQuestion(ctrl, 'What to restore?');
    ctrl.resolveAskAnswer({ type: 'selected', labels: ['code and conversation'] });
    await p;

    // 断言 2：collectRestorePlan 合并两轮 snapshots 清单、每路径取最早 pre-image → a.txt 回到任务一开场时点 v0
    assert.equal(fs.readFileSync(path.join(tmp, 'a.txt')).toString(), 'v0', '回退窗口应覆盖两轮 snapshots，a.txt 回到最早 pre-image');
    assert.equal(ctrl.takeBackfill(), '任务一：写 v1');
    // 断言 3：回执含 restored=1
    assert.ok(ctrl.getState().messages.some((m) => m.text.includes('1 restored')), '回执含 restored=1');
    // 断言 4：/resume 列表无 rewind 血缘（D82 批A 语义对齐：rewind 新档 inheritLineage=同一
    // 会话延续——旧钉「带 ↳ rewind 血缘」随批翻转，fork 分叉的 ↳ 标注不受影响另钉在 /fork 用例）
    const metas = listSessions(dataDir);
    const branched = metas.find((m) => m.id !== srcId)!;
    assert.equal(branched.forkedFrom, undefined);
  } finally {
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
