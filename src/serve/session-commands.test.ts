import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runCommand } from './session-commands';
import { MemoryStore } from '../harness/memory/store';
import { learnedSkillsDir } from '../harness/skills';
import { markSessionArchived } from '../session/journal';
import type { I18nSidecar, SessionEvent } from '../types';
import type { SessionRuntime } from './session';

/** /memory 命令族测试（2026-11-25 用户裁定「/memory-gc /memory 等命令 gui 也要加上」）:
 *  rt 最小桩(root=临时目录+pump 静默)/MemoryStore 真档(tmp 隔离)——清单/删除/整理早退三面。 */

function makeRt(root: string): SessionRuntime {
  return {
    root,
    status: () => 'idle',
    pump: () => undefined,
    commandAbort: undefined,
    runtime: { harness: { model: null } },
  } as unknown as SessionRuntime;
}

async function capture(rt: SessionRuntime, line: string): Promise<{ result: string; text: string }> {
  let text = '';
  const result = await runCommand(rt, line, (t) => {
    text = t;
  });
  return { result, text };
}

// ——————————————————————————————————————————————————————————————————————————————
// P4a Task 4 回执族迁移锚：skills-rm/archive/status/interrupted 直文 notice 位点改 noticeUser 铸造
// （词库旁车随 tool-result 事件下行）。stub rt 事件收集桩钉全家族 text 逐字不变 + i18n 键值；
// 端到端真链三面代表钉 session.sidecar.test（Task 4 组），键值双语钉 messages.coverage 与 GUI 组。
// ——————————————————————————————————————————————————————————————————————————————

type PumpedEvent = Pick<SessionEvent, 'type' | 'text'> & { i18n?: I18nSidecar; payload?: Record<string, unknown> };

/** 事件收集桩（makeRt 同形+pump 收集;可选 snapshotResponse 形态与 attachedJournalId/dataDir 桩面） */
function makeRtCapture(root: string, opts?: { snapshot?: { status: string; model?: string; mode: string }; journalId?: string }): { rt: SessionRuntime; events: PumpedEvent[] } {
  const events: PumpedEvent[] = [];
  const rt = {
    root,
    id: 'sx1',
    status: () => 'idle',
    pump: (e: PumpedEvent) => events.push(e),
    commandAbort: undefined,
    runtime: { harness: { model: null } },
    ...(opts?.journalId !== undefined ? { attachedJournalId: opts.journalId, dataDir: path.join(root, 'data') } : {}),
    ...(opts?.snapshot !== undefined ? { snapshotResponse: () => opts.snapshot } : {}),
  } as unknown as SessionRuntime;
  return { rt, events };
}

function resultOf(events: PumpedEvent[], text: string): PumpedEvent | undefined {
  return events.find((e) => e.type === 'tool-result' && e.text === text);
}

test('/skills-rm 回执族迁移锚（P4a）：三态改词库键铸造（tool-result 事件携 sidecar,text 逐字不变）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-rm-cmds-'));
  try {
    // removed 分支前置：学习根播种一技能（learnedSkillsDir(root)=SUNSHINEX_DATA_DIR 钉定域,删除面只认学习根）
    const skillDir = path.join(learnedSkillsDir(root), 'web-docs');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: web-docs\ndescription: probe\nversion: 1.0.0\n---\nbody');
    const { rt, events } = makeRtCapture(root);
    // 裸命令=用法（usage 参数携斜杠命令本体,与 legacy 捕获组语义同形）
    assert.equal(await runCommand(rt, '/skills-rm'), 'ok');
    const usage = resultOf(events, 'Usage: /skills-rm <id> — remove a learned skill from this workspace');
    assert.ok(usage !== undefined, '用法回执帧在');
    assert.deepEqual(usage.i18n, { key: 'notice.skills.learnedUsage', params: { usage: '/skills-rm <id>' } });
    // 未知 id
    assert.equal(await runCommand(rt, '/skills-rm nope'), 'ok');
    const unknown = resultOf(events, "No learned skill 'nope' in this workspace");
    assert.ok(unknown !== undefined, '未知 id 回执帧在');
    assert.deepEqual(unknown.i18n, { key: 'notice.skills.learnedNone', params: { id: 'nope' } });
    // 命中删除
    assert.equal(await runCommand(rt, '/skills-rm web-docs'), 'ok');
    const removed = resultOf(events, 'Learned skill removed: web-docs');
    assert.ok(removed !== undefined, '删除回执帧在');
    assert.deepEqual(removed.i18n, { key: 'notice.skills.learnedRemoved', params: { id: 'web-docs' } });
    assert.equal(fs.existsSync(skillDir), false, '盘面已删');
  } finally {
    fs.rmSync(path.join(learnedSkillsDir(root), 'web-docs'), { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('/archive /unarchive /delete 空档族迁移锚（P4a）：六回执改词库键铸造（含 archived 门两分支）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-cmds-'));
  try {
    const { rt, events } = makeRtCapture(root, { journalId: 'jseed' });
    // 空档三早退（attachedJournalId undefined 桩面）
    const bare = makeRtCapture(root);
    assert.equal(await runCommand(bare.rt, '/archive'), 'ok');
    let e = resultOf(bare.events, 'Nothing to archive yet');
    assert.ok(e !== undefined, '空档归档回执帧在');
    assert.deepEqual(e.i18n, { key: 'notice.archive.none' });
    assert.equal(await runCommand(bare.rt, '/unarchive'), 'ok');
    e = resultOf(bare.events, 'Nothing to unarchive yet');
    assert.ok(e !== undefined, '空档撤销回执帧在');
    assert.deepEqual(e.i18n, { key: 'notice.archive.unarchiveNone' });
    assert.equal(await runCommand(bare.rt, '/delete'), 'ok');
    e = resultOf(bare.events, 'Nothing to delete yet');
    assert.ok(e !== undefined, '空档删除回执帧在');
    assert.deepEqual(e.i18n, { key: 'notice.archive.deleteNone' });
    // 未归档门两分支（meta 无 archived 标）
    assert.equal(await runCommand(rt, '/unarchive'), 'ok');
    e = resultOf(events, 'Session is not archived');
    assert.ok(e !== undefined, '未归档撤销回执帧在');
    assert.deepEqual(e.i18n, { key: 'notice.archive.notArchived' });
    assert.equal(await runCommand(rt, '/delete'), 'ok');
    e = resultOf(events, 'Archive first (/archive), then /delete');
    assert.ok(e !== undefined, '先归档删除回执帧在');
    assert.deepEqual(e.i18n, { key: 'notice.archive.archiveFirst' });
    // 已归档撤销（markSessionArchived true 原语播种）
    const dataDir = path.join(root, 'data');
    markSessionArchived(dataDir, 'jseed', true);
    assert.equal(await runCommand(rt, '/unarchive'), 'ok');
    e = resultOf(events, 'Session unarchived');
    assert.ok(e !== undefined, '撤销归档回执帧在');
    assert.deepEqual(e.i18n, { key: 'notice.archive.unarchived' });
    assert.equal(readSessionMetaArchived(dataDir, 'jseed'), false, '盘面 archived 标已撤');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** meta 读面小助手（免 import readSessionMeta 的窄口径：只看 archived 标） */
function readSessionMetaArchived(dataDir: string, id: string): boolean {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'sessions', `${id}.meta.json`), 'utf8')) as { archived?: boolean };
    return raw.archived === true;
  } catch {
    return false;
  }
}

test('/status 回执迁移锚（P4a）：idle 闭集键与未知状态词泛式透传键（stub snapshot 三分支两代表）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'status-cmds-'));
  try {
    // idle 闭集键（running 态代表钉 session.sidecar.test Task 4 组）
    const idle = makeRtCapture(root, { snapshot: { status: 'idle', model: undefined, mode: 'read-only' } });
    assert.equal(await runCommand(idle.rt, '/status'), 'ok');
    const idleE = resultOf(idle.events, 'session sx1 · idle · model default · mode read-only');
    assert.ok(idleE !== undefined, 'idle 回执帧在');
    assert.deepEqual(idleE.i18n, { key: 'notice.status.sessionIdle', params: { id: 'sx1', model: 'default', mode: 'read-only' } });
    // 未知状态词=泛式透传键（status 参数原样过链——zh 渲染不折词）
    const odd = makeRtCapture(root, { snapshot: { status: 'draining', model: 'gpt-x', mode: 'plan' } });
    assert.equal(await runCommand(odd.rt, '/status'), 'ok');
    const oddE = resultOf(odd.events, 'session sx1 · draining · model gpt-x · mode plan');
    assert.ok(oddE !== undefined, '泛式回执帧在');
    assert.deepEqual(oddE.i18n, { key: 'notice.status.sessionGeneric', params: { id: 'sx1', status: 'draining', model: 'gpt-x', mode: 'plan' } });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('命令中断泛式迁移锚（P4a）：/archive 中途中止铸 notice.session.interrupted（emitInterrupted 条件展开携行）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'interrupt-cmds-'));
  try {
    const { rt, events } = makeRtCapture(root);
    // 捕获闭包内中止=模拟「命令运行态中断」：emitInterrupted 先行落终态回执,体完成不再二次落行
    assert.equal(await runCommand(rt, '/archive', () => rt.commandAbort?.abort()), 'ok');
    const e = resultOf(events, '/archive interrupted');
    assert.ok(e !== undefined, '中断回执帧在');
    assert.equal(e.text, '/archive interrupted', '帧 text 与现行英文串逐字节一致');
    assert.equal(e.payload?.interrupted, true, '中断标记随行');
    assert.deepEqual(e.i18n, { key: 'notice.session.interrupted', params: { command: '/archive' } });
    assert.equal(resultOf(events, 'Nothing to archive yet'), undefined, '中断后命令体迟到回执不二次落行');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('/memory 命令族:空清单/清单/按序号删除/整理早退（2026-11-25 用户裁定）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-cmds-'));
  try {
    const rt = makeRt(root);
    // 空清单
    const empty = await capture(rt, '/memory');
    assert.equal(empty.result, 'ok');
    assert.ok(empty.text.includes('No memories yet'), '空清单如实提示(t() 随测试语言 en)');
    // 整理:空清单早退(零模型调用)
    const gc = await capture(rt, '/memory-gc');
    assert.equal(gc.result, 'ok');
    assert.ok(gc.text.includes('nothing to consolidate'), '空清单整理早退');
    // 播两条真记忆
    const store = new MemoryStore(root);
    const a = store.add({ type: 'user', description: '用户偏好结论先行', body: '回答先给结论', created: '2026-01-01' });
    const b = store.add({ type: 'project', description: '项目使用 pnpm', body: '包管理器 pnpm', created: '2026-01-02' });
    assert.ok(a.ok && b.ok, '种子记忆写入');
    // 清单:序号+slug+描述行
    const list = await capture(rt, '/memory');
    assert.ok(list.text.includes('Persistent memories (2)'), '清单计数');
    assert.ok(list.text.includes('用户偏好结论先行'), '描述随行');
    // 裸 /memory-rm=清单+用法(有记录期断言——清空后走空库早退分支)
    const bare = await capture(rt, '/memory-rm');
    assert.ok(bare.text.includes('Usage:'), '裸命令回清单+用法');
    // 未知条目(有记录期断言——清空后走空库早退分支)
    const unknown = await capture(rt, '/memory-rm nope');
    assert.ok(unknown.text.includes('Unknown memory'), '未知条目如实提示');
    // 按序号删除
    const rm = await capture(rt, '/memory-rm 1');
    assert.ok(rm.text.includes('Memory removed'), '序号删除回执');
    assert.equal(new MemoryStore(root).list().length, 1, '盘面减一');
    // 按名称删除
    const rm2 = await capture(rt, `/memory-rm ${b.value.slug}`);
    assert.ok(rm2.text.includes('Memory removed'), '名称删除回执');
    assert.equal(new MemoryStore(root).list().length, 0, '盘面清空');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
