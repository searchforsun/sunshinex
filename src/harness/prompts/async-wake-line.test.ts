// 异步与事件驱动提示词回归钉（2026-12-09 用户裁定「保守平衡版」）：
// ① ASYNC_WAKE_POLICY_LINE 进稳定段共享槽（PARALLEL 之后、ERROR_CONVERGENCE 之前），英文单语、零 dispatch 字样；
// ② 父链与 standard fork 稳定段逐字节一致（前缀缓存零击穿），fork 边界行 FORK_CONTEXT_BOUNDARY 尾追无自动唤醒栅栏；
// ③ 工具描述（spawn / exec / create_agent_team_task）零唤醒政策回声——政策唯一出处=稳定段共享行（T6，spec §5.4）；
// ④ Teammate 执行期落在独立 owner scope 内，成员内部后台 exec 不收 WAKE_HINT、不误唤醒主链 leader。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ASYNC_WAKE_POLICY_LINE, ERROR_CONVERGENCE_LINE, stableSegmentOf } from './shared';
import { FORK_CONTEXT_BOUNDARY } from '../subagent';
import { Harness } from '../index';
import { WAKE_HINT } from '../tasks';
import { textReplyToChatFace } from '../../model/chat-stub';
import type { ModelAdapter } from '../../model/adapter';
import type { ChatRequest } from '../../types';

test('ASYNC_WAKE_POLICY_LINE：稳定段槽位固定、英文单语、自条件清晰且零 dispatch 泄漏', () => {
  const seg = stableSegmentOf({ contextRoot: '/r' });
  const lines = seg.split('\n');
  const idx = lines.indexOf(ASYNC_WAKE_POLICY_LINE);
  assert.ok(idx > 0, '稳定段应包含 ASYNC_WAKE_POLICY_LINE');
  assert.equal(lines[idx + 1], ERROR_CONVERGENCE_LINE, '槽位紧邻 ERROR_CONVERGENCE_LINE 之前');
  assert.ok(!/[\u4e00-\u9fff]/.test(ASYNC_WAKE_POLICY_LINE), '提示词恒英文单语');
  assert.ok(!ASYNC_WAKE_POLICY_LINE.toLowerCase().includes('dispatch'), '共享稳定段不点名 sunx 专属 dispatch 工具');
  assert.ok(
    ASYNC_WAKE_POLICY_LINE.includes('automatic wake-up') && ASYNC_WAKE_POLICY_LINE.includes('subagent or worker'),
    '自条件同时覆盖有唤醒优先收轮与无唤醒/子智能体同步收束',
  );
  // standard 与 sunx 共享同一行，且 sunx 仅在身份行替换 + 末尾追加章程
  const sunxLines = stableSegmentOf({ contextRoot: '/r', kind: 'sunx' }).split('\n');
  assert.equal(sunxLines[idx], ASYNC_WAKE_POLICY_LINE, 'sunx 稳定段同槽位逐字节一致');
});

test('主链↔fork 前缀连续 + FORK_CONTEXT_BOUNDARY 链尾明示一次性子智能体无自动唤醒', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-async-fork-'));
  try {
    const captured: ChatRequest[] = [];
    let step = 0;
    const baseChat = textReplyToChatFace(async () => {
      step += 1;
      if (step === 1) return JSON.stringify({ tool: 'spawn', input: { prompt: 'do quick check', label: 'worker1' } });
      if (step === 2) return JSON.stringify({ done: true, reply: 'child ok' });
      return JSON.stringify({ done: true, reply: 'parent ok' });
    });
    const model: ModelAdapter = {
      provider: 'probe',
      chat: async (req, hooks) => {
        captured.push(req);
        return baseChat(req, hooks);
      },
    } as ModelAdapter;
    const h = new Harness({ root: tmp, mode: 'full-access', model, learnSkills: false, wake: { onFinished: () => {}, hint: true } });
    h.context.appendChain([{ action: 'task', observation: 'Current instruction: parent goal' }]);
    const r = await h.reactor.run({ goal: 'parent goal' }, { maxSteps: 5 });
    assert.equal(r.done, true);
    assert.ok(captured.length >= 2, '应捕获主链与 fork 首帧');
    // 前缀缓存核心不变量：主链与 standard chain fork 的稳定段（messages[0]）逐字节完全一致
    assert.equal(captured[1].messages[0]?.content, captured[0].messages[0]?.content, '主链与 fork 稳定段逐字节一致，零击穿缓存');
    // fork 链尾栅栏明确告知无自动唤醒（收口即 reap 杀后台）
    const forkAllText = captured[1].messages.map((m) => String(m.content)).join('\n');
    assert.ok(forkAllText.includes(FORK_CONTEXT_BOUNDARY), 'chain fork 应携带 FORK_CONTEXT_BOUNDARY');
    assert.ok(
      FORK_CONTEXT_BOUNDARY.includes('no automatic wake-up') && FORK_CONTEXT_BOUNDARY.includes('terminated when you exit'),
      '边界行应明示无自动唤醒且退出即终止后台任务',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('工具描述口径对齐：spawn / exec / create_agent_team_task 零唤醒政策回声——政策只住稳定段共享行（T6，spec §5.4）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-async-tools-'));
  try {
    const h = new Harness({ root: tmp, mode: 'full-access', learnSkills: false });
    const spawn = h.tools.get('spawn');
    const exec = h.tools.get('exec');
    const createTeamTask = h.tools.get('create_agent_team_task');
    assert.ok(spawn && exec && createTeamTask, '三件工具均已注册');

    // T6（spec §5.4）：唤醒政策回声句已从三件工具描述整体退役——政策唯一出处=稳定段
    // ASYNC_WAKE_POLICY_LINE（+运行期 wakeHintSuffix 回执尾段）。若有人把回声句塞回任何
    // 一处描述（'prefer finishing' / 'automatic wake-up' 字样），此处即红（反转锚）。
    for (const tool of [spawn, exec, createTeamTask]) {
      assert.ok(!tool.description.includes('prefer finishing'), `${tool.name} 描述不得回声「收轮优先」政策措辞`);
      assert.ok(!tool.description.includes('automatic wake-up'), `${tool.name} 描述不得回声自动唤醒政策措辞`);
    }
    const bgProp = (spawn.parameters?.properties as Record<string, { description?: string }> | undefined)?.background;
    assert.ok(bgProp?.description, 'spawn background 参数说明在场');
    assert.ok(
      !bgProp.description.includes('prefer finishing') && !bgProp.description.includes('automatic wake-up'),
      'spawn background 参数说明同样零政策回声（也不回写 reserve for the rare case）',
    );
    assert.ok(!bgProp.description.includes('rare case'), 'spawn background 参数不再写 reserve for the rare case');

    // 政策唯一出处锚：稳定段共享行仍完整承载同一政策（'Async & event-driven flow' 起手）。
    // 回声删除若误删了政策本体，此处即红。
    const seg = stableSegmentOf({ contextRoot: '/r' });
    assert.ok(seg.includes('Async & event-driven flow'), '唤醒政策仍住在稳定段共享行（唯一出处）');
    assert.ok(seg.includes(ASYNC_WAKE_POLICY_LINE), '稳定段逐字节包含 ASYNC_WAKE_POLICY_LINE 常量');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Teammate owner scope 隔离：成员内部起后台 exec 不收 WAKE_HINT、不误唤醒主链，但板任务终态仍唤醒主链', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-teammate-scope-'));
  try {
    const finished: Array<{ id: string; kind: string; ownerRun?: string; boardDispatch?: boolean }> = [];
    let toolResultSeen = '';
    let calls = 0;
    const baseChat = textReplyToChatFace(async () => {
      calls += 1;
      if (calls === 1) {
        return JSON.stringify({
          tool: 'exec',
          input: { command: 'node -e "setTimeout(() => {}, 50)"', purpose: 'bg check', background: true, kind: 'execute' },
        });
      }
      return JSON.stringify({ done: true, reply: 'board work done' });
    });
    const model: ModelAdapter = {
      provider: 'probe',
      chat: async (req, hooks) => {
        if (calls >= 1) toolResultSeen = req.messages.map((m) => String(m.content)).join('\n');
        return baseChat(req, hooks);
      },
    } as ModelAdapter;
    const h = new Harness({
      root: tmp,
      mode: 'full-access',
      model,
      learnSkills: false,
      wake: {
        hint: true,
        onFinished: (t) => finished.push({ id: t.id, kind: t.kind, ownerRun: t.ownerRun, boardDispatch: t.boardDispatch }),
      },
    });
    const team = h.agentTeams.create('demo');
    assert.ok(team.ok);
    const created = await h.tools.execute('create_agent_teammate', { teamId: team.value.teamId, name: 'alice', prompt: 'helper', agent_id: null }, h.safety);
    assert.ok(created.ok);
    const task = h.taskboard.create({ teamId: team.value.teamId, title: 'check', spec: 'run check', assignee: 'alice' });
    assert.ok(task.ok);
    // 等待板任务与后台 exec 都到终态
    for (let i = 0; i < 200; i++) {
      const snap = h.taskboard.snapshot().tasks[task.value.taskId];
      const allSettled = h.tasks.list().every((t) => t.status !== 'running');
      if (snap?.status === 'success' && allSettled) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(h.taskboard.snapshot().tasks[task.value.taskId]?.status, 'success', '板任务应正常完成');
    assert.ok(toolResultSeen.includes('started in background'), '成员应收到后台 exec 回执');
    assert.ok(!toolResultSeen.includes(WAKE_HINT), '成员内部 exec 回执不得带 WAKE_HINT（避免成员误以为会被自动唤醒）');
    const execRec = finished.find((f) => f.kind === 'exec');
    assert.ok(execRec, '成员内部 exec 应到终态');
    assert.equal(execRec!.ownerRun, 'teammate:alice', '成员内部 exec ownerRun 归属 teammate:alice（不触发主链唤醒）');
    const boardRec = finished.find((f) => f.boardDispatch === true);
    assert.ok(boardRec, '板任务终态仍带 boardDispatch=true，可正常唤醒主链 leader');
    h.team.stopAll();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
