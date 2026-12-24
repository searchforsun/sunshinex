// create_scheduled_task 工具面单测（2026-11-20）：入参归一/默认值（root=当前会话、effort=medium、
// mode=full-access、start_at=now）/ISO 解析/宿主接缝 Result 错误转译/NOT_SUPPORTED 确定降级/回执方言。
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { makeCreateScheduledTaskTool } from './schedule-create-tool';
import type { ScheduleCreateDraft, ScheduleCreateSeam } from './schedule-create-tool';
import { CodedToolError } from '../tools';

type Exec = (input: unknown) => Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean }>;

function seamStub(): { calls: ScheduleCreateDraft[]; seam: ScheduleCreateSeam } {
  const calls: ScheduleCreateDraft[] = [];
  return {
    calls,
    seam: {
      create: (draft) => {
        calls.push(draft);
        return { ok: true, value: { id: 'sch-abc', name: draft.name, nextRunAt: 1_800_000_000_000, enabled: true } };
      },
    },
  };
}

const execOf = (tool: ReturnType<typeof makeCreateScheduledTaskTool>): Exec => tool.executor as Exec;

function input(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: '晨间巡检',
    prompt: '总结昨天以来的提交并给出风险提示',
    recurrence: { unit: 'day', every: 1, at: '09:00', weekdays: null, day_of_month: null, month: null, day: null },
    start_at: null,
    until: null,
    ...over,
  };
}

describe('create_scheduled_task', () => {
  test('缺省值单点：root=当前会话、effort=medium、mode=full-access、start_at=now；回执含 id/下次/周期', async () => {
    const { seam, calls } = seamStub();
    const now = 1_700_000_000_000;
    const exec = execOf(makeCreateScheduledTaskTool(seam, '/w/session-root', () => now));
    const r = await exec(input());
    assert.equal(r.exitCode, 0);
    assert.equal(calls.length, 1);
    const d = calls[0]!;
    assert.equal(d.name, '晨间巡检');
    assert.equal(d.prompt, '总结昨天以来的提交并给出风险提示');
    assert.equal(d.root, '/w/session-root');
    assert.equal(d.effort, 'medium');
    assert.equal(d.mode, 'full-access');
    assert.equal(d.startAt, now);
    assert.equal(d.until, undefined);
    assert.deepEqual(d.recurrence, { unit: 'day', every: 1, at: '09:00' });
    assert.match(r.stdout, /^created scheduled task "晨间巡检" \(sch-abc\)\n/);
    assert.match(r.stdout, /next run: /);
    assert.match(r.stdout, /workspace: \/w\/session-root/);
    assert.match(r.stdout, /cadence: every 1 day\(s\) at 09:00/);
  });

  test('显式时间参数：ISO start_at/until/weekdays 原样落草稿；root/effort/mode 同名键一律忽略', async () => {
    const { seam, calls } = seamStub();
    const exec = execOf(makeCreateScheduledTaskTool(seam, '/w/session-root', () => 0));
    const start = '2026-11-21T10:30:00+08:00';
    const until = '2026-12-01T00:00:00+08:00';
    const r = await exec(
      input({
        recurrence: { unit: 'week', every: 1, at: '10:30', weekdays: [1, 3, 5], day_of_month: null, month: null, day: null },
        start_at: start,
        until,
        // 模型旧记忆/幻觉多发这三个键：工具面无权覆盖输入框配置
        root: '/w/other',
        effort: 'high',
        mode: 'acceptEdits',
      }),
    );
    assert.equal(r.exitCode, 0);
    const d = calls[0]!;
    assert.equal(d.startAt, Date.parse(start));
    assert.equal(d.until, Date.parse(until));
    assert.equal(d.root, '/w/session-root');
    assert.equal(d.effort, 'medium');
    assert.equal(d.mode, 'full-access');
    assert.deepEqual(d.recurrence.weekdays, [1, 3, 5]);
    assert.match(r.stdout, /cadence: every 1 week\(s\) on days 1,3,5/);
  });

  test('month/year 字段映射：day_of_month→dayOfMonth、month/day', async () => {
    const { seam, calls } = seamStub();
    const exec = execOf(makeCreateScheduledTaskTool(seam, '/w', () => 0));
    await exec(input({ recurrence: { unit: 'month', every: 1, at: '08:00', weekdays: null, day_of_month: 1, month: null, day: null } }));
    await exec(input({ recurrence: { unit: 'year', every: 1, at: '08:00', weekdays: null, day_of_month: null, month: 3, day: 5 } }));
    assert.equal(calls[0]!.recurrence.dayOfMonth, 1);
    assert.equal(calls[1]!.recurrence.month, 3);
    assert.equal(calls[1]!.recurrence.day, 5);
  });

  test('执行边界剥 null 键后（undefined 缺席）仍按缺省处理', async () => {
    const { seam, calls } = seamStub();
    const now = 1_700_000_000_000;
    const exec = execOf(makeCreateScheduledTaskTool(seam, '/w/session-root', () => now));
    // stripNullInputArgs 的真实形态：可选项整键消失（不是 null）
    const r = await exec({
      name: '晨间巡检',
      prompt: '总结昨天以来的提交',
      recurrence: { unit: 'day', every: 1, at: '09:00' },
    });
    assert.equal(r.exitCode, 0);
    const d = calls[0]!;
    assert.equal(d.startAt, now);
    assert.equal(d.root, '/w/session-root');
    assert.equal(d.effort, 'medium');
    assert.equal(d.mode, 'full-access');
    assert.deepEqual(d.recurrence, { unit: 'day', every: 1, at: '09:00' });
  });

  test('配置继承：始终用当前输入框缺省（模型/强度/权限活值）；raw 同名键不覆盖', async () => {
    const { seam, calls } = seamStub();
    const now = 1_700_000_000_000;
    const exec = execOf(
      makeCreateScheduledTaskTool(seam, '/w', () => now, () => ({ model: 'glm-4.7', effort: 'high', mode: 'read-only' })),
    );
    await exec(input());
    assert.equal(calls[0]!.model, 'glm-4.7');
    assert.equal(calls[0]!.effort, 'high');
    assert.equal(calls[0]!.mode, 'read-only');
    await exec(input({ effort: 'low', mode: 'acceptEdits', root: '/w/other', model: 'other' }));
    assert.equal(calls[1]!.model, 'glm-4.7');
    assert.equal(calls[1]!.effort, 'high');
    assert.equal(calls[1]!.mode, 'read-only');
    assert.equal(calls[1]!.root, '/w');
  });

  test('入参拒绝：空 name/prompt、缺 recurrence、坏 ISO、until<=start_at', async () => {
    const { seam } = seamStub();
    const exec = execOf(makeCreateScheduledTaskTool(seam, '/w', () => 1_700_000_000_000));
    const bad = async (over: Record<string, unknown>, why: string): Promise<void> => {
      await assert.rejects(() => exec(input(over)), (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG', why);
    };
    await bad({ name: '' }, '空 name 拒');
    await bad({ prompt: '   ' }, '空 prompt 拒');
    await bad({ recurrence: null }, 'recurrence 缺失拒');
    await bad({ start_at: 'not-a-time' }, '坏 start_at 拒');
    await bad({ until: 'not-a-time' }, '坏 until 拒');
    await bad({ until: '2026-01-01T00:00:00Z', start_at: '2026-06-01T00:00:00Z' }, 'until 早于 start_at 拒');
  });

  test('宿主校验失败 → 同码 CodedToolError；接缝缺席 → NOT_SUPPORTED', async () => {
    const errSeam: ScheduleCreateSeam = { create: () => ({ ok: false, code: 'INVALID_ARG', message: 'recurrence.at must be HH:mm' }) };
    const exec = execOf(makeCreateScheduledTaskTool(errSeam, '/w'));
    await assert.rejects(
      () => exec(input()),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /HH:mm/.test(e.message),
    );
    const missing = execOf(makeCreateScheduledTaskTool(undefined, '/w'));
    await assert.rejects(() => missing(input()), (e: unknown) => e instanceof CodedToolError && e.code === 'NOT_SUPPORTED');
  });

  test('落点解析（2026-12-07 用户确认设计：缺省新会话；显式 self=本会话；sunx/通道恒自己）', async () => {
    const { seam, calls } = seamStub();
    const now = 1_700_000_000_000;

    // 项目身份 + 缺省 → project 无 journal（每次新建，历史语义）
    const execProj = execOf(makeCreateScheduledTaskTool(seam, '/w/p', () => now, () => ({
      effort: 'medium', mode: 'full-access',
      target: { kind: 'project', journalId: 'self-jid', label: '迁移方案' },
    })));
    const r1 = await execProj(input());
    assert.equal(calls[0]!.target, 'project');
    assert.equal(calls[0]!.targetJournalId, undefined, '缺省=每次新建');
    assert.match(r1.stdout, /opens a new session/);

    // 项目身份 + target:'self' → project+自身 journal；模型缺省跟随当前会话（2026-12-22 用户裁定：不继承输入框）
    const execSelf = execOf(makeCreateScheduledTaskTool(seam, '/w/p', () => now, () => ({
      model: 'glm-4.7', effort: 'medium', mode: 'read-only',
      target: { kind: 'project', journalId: 'self-jid', label: '迁移方案' },
    })));
    const r2 = await execSelf(input({ target: 'self' }));
    assert.equal(calls[1]!.target, 'project');
    assert.equal(calls[1]!.targetJournalId, 'self-jid');
    assert.equal(calls[1]!.targetLabel, '迁移方案');
    assert.equal(calls[1]!.model, undefined, 'self 落点缺省跟随当前会话');
    assert.match(r2.stdout, /into this very session/);

    // 项目身份 + 'new_session' 显式 → 同缺省；新建落点仍继承输入框模型
    await execSelf(input({ target: 'new_session' }));
    assert.equal(calls[2]!.targetJournalId, undefined);
    assert.equal(calls[2]!.model, 'glm-4.7');

    // 非法值 INVALID_ARG
    await assert.rejects(() => execSelf(input({ target: 'weird' })), (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG');

    // 项目身份未铸档 + 'self' → INVALID_ARG
    const execNoJ = execOf(makeCreateScheduledTaskTool(seam, '/w/p', () => now, () => ({
      effort: 'medium', mode: 'full-access', target: { kind: 'project' },
    })));
    await assert.rejects(() => execNoJ(input({ target: 'self' })), (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG');

    // sunx 身份：恒发自己，target 参数忽略
    const execSunx = execOf(makeCreateScheduledTaskTool(seam, '/w/x', () => now, () => ({
      model: 'm1', effort: 'high', mode: 'full-access',
      target: { kind: 'sunx', journalId: 'sx-jid', groupId: 'grp_default', label: '佳佳' },
    })));
    const r3 = await execSunx(input({ target: 'new_session' }));
    assert.equal(calls[3]!.target, 'sunx');
    assert.equal(calls[3]!.targetJournalId, 'sx-jid');
    assert.equal(calls[3]!.targetGroupId, 'grp_default');
    assert.equal(calls[3]!.model, undefined, 'sunx 落点恒当前会话 → 缺省跟随');
    assert.match(r3.stdout, /into this Sunx session/);

    // 通道身份：恒发绑定聊天（含平台快照）
    const execChan = execOf(makeCreateScheduledTaskTool(seam, '/w/c', () => now, () => ({
      effort: 'medium', mode: 'full-access',
      target: { kind: 'channel', channelId: 'feishu-1', chatId: 'oc_9', platform: 'feishu', label: '项目群' },
    })));
    const r4 = await execChan(input());
    assert.equal(calls[4]!.target, 'channel');
    assert.equal(calls[4]!.targetChannelId, 'feishu-1');
    assert.equal(calls[4]!.targetPlatform, 'feishu');
    assert.equal(calls[4]!.model, undefined, '通道落点恒当前会话 → 缺省跟随');
    assert.match(r4.stdout, /into this channel chat session/);

    // 身份缺席（TUI/CLI）：'self' INVALID_ARG；缺省=纯 project
    const execBare = execOf(makeCreateScheduledTaskTool(seam, '/w/b', () => now));
    await assert.rejects(() => execBare(input({ target: 'self' })), (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG');
    await execBare(input());
    assert.equal(calls[5]!.target, undefined);
  });

  test('工具描述英文单语且示例字段与 schema 同形(day_of_month 非 dayOfMonth)', () => {
    const tool = makeCreateScheduledTaskTool(seamStub().seam);
    assert.equal(/[\u4e00-\u9fff]/.test(tool.description), false, '工具描述英文单语(无中文示例)');
    assert.ok(tool.description.includes('day_of_month:1'), 'month 示例使用 schema 字段名 day_of_month');
    assert.ok(!tool.description.includes('dayOfMonth'), '示例不混入 camelCase 字段名');
  });
});
