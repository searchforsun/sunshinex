/** send_agent_team_message 双面工具——同队白名单 / 跨队拒绝 / text 非空≤4000 → FileInbox 落盘 →
 *  agent-message 事件 → 回执;from()/knownRecipients()/teamId() 经闭包注入。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FileInbox } from '../../taskboard/file-inbox';
import { RateGuard } from '../../rate-guard';
import { makeSendMessageTool } from './message-tools';
import { deriveTeammateRegistry } from './teammate-tools';
import { CodedToolError, RegisteredTool, ToolRegistry } from '../tools';
import { TASKBOARD_TOOL_NAMES } from '../tools/taskboard-tools';
import { SPAWN_TOOL_NAME } from '../subagent';
import { TaskBoard } from '../../taskboard/board';
import { TeamStore } from '../../taskboard/store';
import { SessionEvent } from '../../types';

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function isInvalidArg(e: unknown): e is CodedToolError {
  return e instanceof CodedToolError && e.code === 'INVALID_ARG';
}

test('合法投递:落盘 jsonl(from/to/text)+ 事件载荷 deepEqual + 回执文案 + from() 注入器闭包计数', async () => {
  const tmp = tmpdir('sunshinex-tb-msgtool-1-');
  try {
    const inbox = new FileInbox(path.join(tmp, 'inbox'));
    const events: SessionEvent[] = [];
    let fromCalls = 0;
    const tool = makeSendMessageTool({
      inbox,
      onEvent: (e) => events.push(e),
      knownRecipients: () => ['w1', 'w2'],
      from: () => {
        fromCalls += 1;
        return 'leader';
      },
    });
    assert.equal(tool.name, 'send_agent_team_message');
    assert.equal(tool.category, 'task');
    const out = (await tool.executor({ to: 'w1', text: 'hi' })) as { stdout: string };
    assert.match(out.stdout, /^message m1 delivered to w1$/, '回执文案 message <id> delivered to <to>');
    assert.equal(fromCalls, 1, 'from() 注入器每次投递求值一次(闭包计数生效)');
    // 事件载荷逐字段(与落档记录同源):messageId/from/to/text,ts 取消息 ts
    assert.equal(events.length, 1);
    const ev = events[0]!;
    assert.equal(ev.type, 'agent-message');
    assert.deepEqual(ev.payload, { messageId: 'm1', from: 'leader', to: 'w1', text: 'hi' });
    // 文件落盘:读 jsonl 断言 from/to/text,ts 与事件一致
    const raw = fs.readFileSync(path.join(tmp, 'inbox', 'w1.jsonl'), 'utf8').trim().split('\n');
    assert.equal(raw.length, 1);
    const rec = JSON.parse(raw[0]!) as { id: string; from: string; to: string; text: string; ts: number };
    assert.deepEqual([rec.id, rec.from, rec.to, rec.text], ['m1', 'leader', 'w1', 'hi']);
    assert.equal(ev.ts, rec.ts, '事件 ts 与落档消息 ts 同源');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('to 校验:未知名拒(INVALID_ARG, not a live member);lead 恒可达', async () => {
  const tmp = tmpdir('sunshinex-tb-msgtool-2-');
  try {
    const inbox = new FileInbox(path.join(tmp, 'inbox'));
    const events: SessionEvent[] = [];
    const tool = makeSendMessageTool({
      inbox,
      onEvent: (e) => events.push(e),
      knownRecipients: () => ['w1', 'w2'],
      from: () => 'leader',
      teamId: () => 'team-main',
    });
    await assert.rejects(
      tool.executor({ to: 'ghost', text: 'hi' }),
      (e: unknown) => isInvalidArg(e) && e.message === 'cannot send_agent_team_message to ghost: not a live member of team team-main',
      '未知 to 应 INVALID_ARG 且文案为 not a live member',
    );
    // lead 直达(knownRecipients 不含 lead 也合法——'leader' 恒可达)
    const out = (await tool.executor({ to: 'leader', text: 'to main' })) as { stdout: string };
    assert.match(out.stdout, /delivered to leader/);
    assert.equal(events.length, 1, '被拒调用不产生事件');
    assert.equal(events[0]?.payload?.from, 'leader');
    assert.equal(events[0]?.payload?.teamId, 'team-main', '发送方 teamId 进入 agent-message 投影');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('text 校验:空文本拒、4001 超长拒(≤4000 合法)', async () => {
  const tmp = tmpdir('sunshinex-tb-msgtool-3-');
  try {
    const inbox = new FileInbox(path.join(tmp, 'inbox'));
    const tool = makeSendMessageTool({ inbox, knownRecipients: () => ['w1'], from: () => 'leader' });
    await assert.rejects(tool.executor({ to: 'w1', text: '' }), isInvalidArg, '空 text 拒');
    await assert.rejects(tool.executor({ to: 'w1', text: 'x'.repeat(4001) }), isInvalidArg, '4001 字符超长拒');
    const out = (await tool.executor({ to: 'w1', text: 'y'.repeat(4000) })) as { stdout: string };
    assert.match(out.stdout, /delivered to w1/, '恰 4000 字符合法');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('teammate 面:deriveTeammateRegistry(base, board, tool) → send_agent_team_message/get_agent_team_board/get_task 在场、五件套不在场;排己 knownRecipients 闭包拒自发', async () => {
  const tmp = tmpdir('sunshinex-tb-msgtool-4-');
  try {
    const base = new ToolRegistry();
    const dummy = (name: string): RegisteredTool => ({
      name,
      description: `dummy ${name}`,
      parameters: { type: 'object', additionalProperties: false, required: [], properties: {} },
      category: 'read',
      executor: async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }),
    });
    for (const name of [SPAWN_TOOL_NAME, 'todo_write', 'ask_question', 'worktree', 'create_agent_teammate', 'agent_team_task_wait', 'task_wait', ...TASKBOARD_TOOL_NAMES]) {
      base.register(dummy(name));
    }
    const board = new TaskBoard({
      store: new TeamStore(path.join(tmp, 'teams', 'main')),
      registry: {} as never,
    });
    const team = { aliveNames: () => ['w1', 'w2', 'w3'] };
    const inbox = new FileInbox(path.join(tmp, 'inbox'));
    // teammate 面 knownRecipients(harness registryFactory 同款):lead + 其余活名(排己)
    const msgTool = makeSendMessageTool({
      inbox,
      knownRecipients: () => team.aliveNames().filter((n) => n !== 'w2'),
      from: () => 'w2',
      teamId: () => 'team-a',
      recipientTeamId: (n) => (team.aliveNames().includes(n) ? 'team-a' : undefined),
    });
    const face = deriveTeammateRegistry(base, board, { messageTool: msgTool });
    assert.ok(face.get('send_agent_team_message') !== undefined, 'teammate 面应含 send_agent_team_message');
    assert.ok(face.get('get_agent_team_board') !== undefined, 'teammate 面应含 get_agent_team_board');
    assert.ok(face.get('get_task') !== undefined, 'teammate 面应含 get_task');
    // 禁入=建成员+写板工具;get_agent_team_board/get_task 是成员面合法只读对(已注入)
    for (const name of [
      SPAWN_TOOL_NAME, 'todo_write', 'ask_question', 'worktree', 'create_agent_teammate', 'agent_team_task_wait',
      'create_agent_team', 'create_agent_team_task', 'update_agent_team_task',
    ]) {
      assert.equal(face.get(name), undefined, `teammate 面不得含 ${name}`);
    }
    // 无 TaskRegistry 注入时卸下 lead 版 task_wait(防残留板等待);有 tasks 时换装 exec-only
    assert.equal(face.get('task_wait'), undefined, '无 tasks 注入时 teammate 面不留 lead 版 task_wait');
    // 排己:自发(to=自己)不在白名单 → INVALID_ARG
    await assert.rejects(
      msgTool.executor({ to: 'w2', text: 'self' }),
      (e: unknown) => isInvalidArg(e) && e.message === 'cannot send_agent_team_message to w2: not a live member of team team-a',
      'teammate 面不得给自己发消息',
    );
    // teammate 面发给 lead/他队友合法,from 注入为 teammate 名
    const out = (await msgTool.executor({ to: 'leader', text: 'report' })) as { stdout: string };
    assert.match(out.stdout, /delivered to leader/);
    const rec = JSON.parse(fs.readFileSync(path.join(tmp, 'inbox', 'leader.jsonl'), 'utf8').trim()) as { from: string };
    assert.equal(rec.from, 'w2', '落档 from 来自注入器(teammate 名)');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('跨队 to 拒绝 cannot send_agent_team_message across teams;同队与 lead 放行且不落跨队档', async () => {
  const tmp = tmpdir('sunshinex-tb-msgtool-cross-');
  try {
    const inbox = new FileInbox(path.join(tmp, 'inbox'));
    const tool = makeSendMessageTool({
      inbox,
      knownRecipients: () => ['w2'],
      from: () => 'w1',
      teamId: () => 'team-a',
      recipientTeamId: (name) => (name === 'w1' || name === 'w2' ? 'team-a' : name === 'w9' ? 'team-b' : undefined),
    });
    await assert.rejects(
      tool.executor({ to: 'w9', text: 'cross' }),
      (e: unknown) => isInvalidArg(e) && e.message === 'cannot send_agent_team_message across teams',
      '跨队收件人应拒绝',
    );
    assert.equal(fs.existsSync(path.join(tmp, 'inbox', 'w9.jsonl')), false, '拒绝不得落档');
    await assert.rejects(
      tool.executor({ to: 'ghost', text: 'nope' }),
      (e: unknown) => isInvalidArg(e) && e.message === 'cannot send_agent_team_message to ghost: not a live member of team team-a',
    );
    const same = (await tool.executor({ to: 'w2', text: 'same team' })) as { stdout: string };
    assert.match(same.stdout, /^message m1 delivered to w2$/);
    const lead = (await tool.executor({ to: 'leader', text: 'report' })) as { stdout: string };
    assert.match(lead.stdout, /delivered to leader/);
    const rec = JSON.parse(fs.readFileSync(path.join(tmp, 'inbox', 'w2.jsonl'), 'utf8').trim()) as { from: string; text: string };
    assert.deepEqual([rec.from, rec.text], ['w1', 'same team']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('lead 无自身 teamId 时事件投影用收件人 teamId', async () => {
  const tmp = tmpdir('sunshinex-tb-msgtool-team-');
  try {
    const inbox = new FileInbox(path.join(tmp, 'inbox'));
    const events: SessionEvent[] = [];
    const tool = makeSendMessageTool({
      inbox,
      onEvent: (e) => events.push(e),
      knownRecipients: () => ['w1'],
      from: () => 'leader',
      recipientTeamId: (name) => (name === 'w1' ? 'team-alpha' : undefined),
    });
    await tool.executor({ to: 'w1', text: 'hi' });
    assert.equal(events[0]?.payload?.from, 'leader');
    assert.equal(events[0]?.payload?.teamId, 'team-alpha');
    assert.equal(events[0]?.payload?.to, 'w1');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ===== 发送方限流闸（2026-12-07 用户裁定「智能体团队之间也加上限流……逃生通道有主agent或当前
// 子智能体」）：teammate→teammate 平级互发受窗;teammate→leader 与 leader→teammate 双向豁免 =====

function isRateLimited(e: unknown): boolean {
  return isInvalidArg(e) && /rate limited/.test(e.message);
}

test('限流闸:teammate→teammate 窗内到顶拒发(错误内含 leader 逃生指引);teammate→leader 豁免', async () => {
  const tmp = tmpdir('sunshinex-tb-msgtool-rl-');
  try {
    const inbox = new FileInbox(path.join(tmp, 'inbox'));
    const guard = new RateGuard(() => 1_000_000, 60_000, 2);
    const tool = makeSendMessageTool({
      inbox,
      knownRecipients: () => ['w1', 'w2'],
      from: () => 'w1',
      teamId: () => 'team_a',
      rateGuard: guard,
    });
    assert.equal(((await tool.executor({ to: 'w2', text: 'm1' })) as { stdout: string }).stdout, 'message m1 delivered to w2');
    assert.equal(((await tool.executor({ to: 'w2', text: 'm2' })) as { stdout: string }).stdout, 'message m2 delivered to w2');
    await assert.rejects(tool.executor({ to: 'w2', text: 'm3' }), isRateLimited, '平级互发到顶拒发');
    // 逃生通道豁免：被拦后向主 agent 升级恒畅通（连发也不限）
    await tool.executor({ to: 'leader', text: 'escalate 1' });
    await tool.executor({ to: 'leader', text: 'escalate 2' });
    await tool.executor({ to: 'leader', text: 'escalate 3' });
    const recs = fs.readFileSync(path.join(tmp, 'inbox', 'leader.jsonl'), 'utf8').trim().split('\n');
    assert.equal(recs.length, 3, 'leader 通道三连发全部落档');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('限流闸:leader→teammate 豁免（主 agent 协调当前执行体恒不限流）;跨队同名不串账', async () => {
  const tmp = tmpdir('sunshinex-tb-msgtool-rl2-');
  try {
    const inbox = new FileInbox(path.join(tmp, 'inbox'));
    const guard = new RateGuard(() => 1_000_000, 60_000, 1);
    const tool = makeSendMessageTool({
      inbox,
      knownRecipients: () => ['w1'],
      from: () => 'leader',
      rateGuard: guard,
    });
    await tool.executor({ to: 'w1', text: 'l1' });
    await tool.executor({ to: 'w1', text: 'l2' });
    await tool.executor({ to: 'w1', text: 'l3' });
    const recs = fs.readFileSync(path.join(tmp, 'inbox', 'w1.jsonl'), 'utf8').trim().split('\n');
    assert.equal(recs.length, 3, 'leader 面三连发全部放行');
    // 跨队同名不串账：team_a:w1 与 team_b:w1 各自独立计窗
    const mk = (teamId: string): RegisteredTool =>
      makeSendMessageTool({ inbox: new FileInbox(path.join(tmp, `inbox-${teamId}`)), knownRecipients: () => ['w1'], from: () => 'w1', teamId: () => teamId, rateGuard: guard });
    await mk('team_a').executor({ to: 'w1', text: 'a1' });
    await assert.rejects(mk('team_a').executor({ to: 'w1', text: 'a2' }), isRateLimited, 'team_a 窗满');
    assert.equal(((await mk('team_b').executor({ to: 'w1', text: 'b1' })) as { stdout: string }).stdout, 'message m1 delivered to w1', 'team_b 独立计窗放行');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ===== 外部成员禁收消息闸（spec §4.5 收窄形态：外部 teammate 零 inbox 注入,落档即死信——
// 收件人解析后按 teammate 实例 isExternal 点名拒并引导板任务通道） =====

test('外部成员收件拒:recipientTeammate 解析 isExternal → INVALID_ARG 引导 create_agent_team_task;不落档;内部成员不受影响', async () => {
  const tmp = tmpdir('sunshinex-tb-msgtool-ext-');
  try {
    const inbox = new FileInbox(path.join(tmp, 'inbox'));
    const tool = makeSendMessageTool({
      inbox,
      knownRecipients: () => ['ext1', 'w2'],
      from: () => 'leader',
      recipientTeamId: (n) => (n === 'ext1' || n === 'w2' ? 'team-a' : undefined),
      recipientTeammate: (n) => (n === 'ext1' ? { isExternal: () => true } : n === 'w2' ? { isExternal: () => false } : undefined),
    });
    await assert.rejects(
      tool.executor({ to: 'ext1', text: 'hi' }),
      (e: unknown) =>
        isInvalidArg(e) &&
        /"ext1" is an external teammate — it does not take messages; assign work with create_agent_team_task/.test(e.message),
      '外部成员收件应点名拒并引导板任务通道',
    );
    assert.equal(fs.existsSync(path.join(tmp, 'inbox', 'ext1.jsonl')), false, '被拒消息不得落档');
    // 对照:内部成员照常可达(闸只命中 isExternal),lead 收件人(非 teammate)不触闸
    const out = (await tool.executor({ to: 'w2', text: 'internal ok' })) as { stdout: string };
    assert.match(out.stdout, /^message m1 delivered to w2$/, '内部成员收件不受影响');
    const lead = (await tool.executor({ to: 'leader', text: 'to lead' })) as { stdout: string };
    assert.match(lead.stdout, /delivered to leader/, 'lead 收件人不受影响');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
