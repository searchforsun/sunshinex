/**
 * /goal 目标模式驱动器（人读镜像 docs/verify-gui/features/goal-mode.md）。
 * 真实用户路径：欢迎页输入 /goal 目标 → 发送建会话（命令通道派发）→ 命令用户气泡在场（2026-12-27
 * 用户复报「新的会话无法显示目标的用户气泡」——无 provider 下 run 快速失败,气泡/命令三态行/目标卡
 * 全在错误路径上,不等模型）→ 顶栏目标芯片 → 点击开目标页签（卡头=Goal 图标+状态+右侧 bg-dur/
 * todo-card-time;迭代行=环形数字徽标;控制钮含结束方块图标）→ 调整目标弹窗（goal-adjust-dialog
 * 版式）→ 刷新页面（持久化:目标卡与用户气泡回灌=快照权威面）。
 * 锚点：textarea[aria-label="welcome goal"]/button.send/.entry-user(命令气泡)/.goal-top-chip
 * （GoalBanner.tsx aria-label=Goal|目标）/.goal-card/.goal-iter-num/.goal-action/.modal-body.goal-adjust-dialog。
 * 每步 DOM 断言失败即 throw；四态截图证据落 .audit/gui-verify/。
 */
export const id = 'goal-mode';
export const description = '/goal 目标模式：新会话命令气泡 + 顶栏芯片 + 目标页签卡/迭代徽标/调整弹窗 + 刷新持久化';

const GOAL_TEXT = '/goal gui-verify smoke goal: write a one-line file line-report.txt (acceptance criteria: t1=line-report.txt exists)';

import fs from 'node:fs';
import path from 'node:path';
import { clickAria, settlePaint, setViewport, typeGoal, waitNode } from './_shared.mjs';
import { AUDIT, REGISTRY, connectCdp } from '../lib.mjs';

export async function drive(ctx) {
  const { send, evalJs, shot, log } = ctx;
  /** Node 侧轮询(等待单点):每轮独立短求值(毫秒级返回,不撞 lib 30s send 上限)——
   *  _shared.waitNode 的单条 awaitPromise 页内 IIFE 等待超 30s 即撞顶(实测收口/回灌长等待全在此翻车) */
  const pollFor = async (evalFn, expr, timeoutMs, label) => {
    const t0 = Date.now();
    for (;;) {
      let hit = false;
      try { hit = (await evalFn(expr)) ? true : false; } catch { hit = false; }
      if (hit) return true;
      if (Date.now() - t0 > timeoutMs) throw new Error(`等待超时（${timeoutMs}ms）：${label}`);
      await new Promise((r) => setTimeout(r, 300));
    }
};

  // 0. 稳定视口 + 落欢迎页（前次半程停在会话页则走侧栏「新对话」回去）
  await setViewport(send);
  const onWelcome = await evalJs(`!!document.querySelector('.sx-welcome[aria-label="welcome"]')`);
  if (!onWelcome) {
    await clickAria(evalJs, ['new chat'], '侧栏新对话钮');
    await waitNode(evalJs, `document.querySelector('.sx-welcome[aria-label="welcome"]')`, 8000, '欢迎页');
  }

  // 1. 输入 /goal 目标并发送：建会话 + 命令通道派发（/goal 在 daemon supported 清单内）
  await waitNode(
    evalJs,
    `(() => { const el = document.querySelector('textarea[aria-label="welcome goal"]'); return el ? el : null; })()`,
    15_000,
    '欢迎页 composer',
  );
  await typeGoal(evalJs, GOAL_TEXT);
  await waitNode(
    evalJs,
    `(() => { const b = document.querySelector('button.send[aria-label="send"]'); return b && !b.disabled ? b : null; })()`,
    15_000,
    '发送钮可用',
  );
  await settlePaint(evalJs);
  await clickAria(evalJs, ['send'], '发送钮');

  // 2. 新会话命令用户气泡在场（2026-12-27「新会话无法显示目标的用户气泡」——本跑的核心断言一）：
  //    命令通道在 daemon runCommand 起点即 pump user 行（/goal 原文),实时帧/对账/播种三面任一落屏
  await waitNode(
    evalJs,
    `[...document.querySelectorAll('.entry-user')].some((n) => (n.textContent || '').includes('gui-verify smoke goal')) ? true : null`,
    30_000,
    '新会话 /goal 命令用户气泡',
  );
  log('/goal 命令用户气泡在场（新会话）');
  await settlePaint(evalJs, false);
  await shot('goal-bubble-new-session');

  // 3. 等目标帧落账（run 无 provider 快速失败→finishGoal→goal 帧):目标卡出现在页签数据面
  await waitNode(
    evalJs,
    `!!document.querySelector('.goal-top-chip')`,
    45_000,
    '顶栏目标芯片（goal 帧落账）',
  );

  // 4. 点击顶栏芯片开目标页签:卡头=Goal 图标+状态+右侧 bg-dur/todo-card-time;迭代行环形徽标
  await evalJs(`document.querySelector('.goal-top-chip').click()`);
  await waitNode(evalJs, `!!document.querySelector('.goal-tab')`, 10_000, '目标页签');
  await waitNode(evalJs, `!!document.querySelector('.goal-card')`, 10_000, '目标卡');
  await waitNode(
    evalJs,
    `(() => {
      const head = document.querySelector('.goal-card-head');
      if (!head) return null;
      const okIcon = !!head.querySelector('.goal-card-icon svg.lucide-goal');
      const okDur = !!head.querySelector('.bg-dur');
      const okTime = !!head.querySelector('.todo-card-time');
      const okSpinFree = !head.querySelector('.goal-card-icon .run-spinner');
      return okIcon && okDur && okTime && okSpinFree ? head : null;
    })()`,
    10_000,
    '卡头=Goal 图标(不转圈)+右侧 bg-dur/todo-card-time',
  );
  await waitNode(
    evalJs,
    `(() => {
      const nums = [...document.querySelectorAll('.goal-iter-num')];
      return nums.length > 0 && nums.every((n) => !n.classList.contains('goal-iter-live') || n.querySelector('.run-spinner')) ? nums[0] : null;
    })()`,
    10_000,
    '迭代行数字徽标(非 live 轮=数字,无卡题转圈)',
  );
  log('目标页签卡头/徽标断言过');
  await settlePaint(evalJs, false);
  await shot('goal-tab-cards');

  // 5. 调整目标弹窗(运行态才有控制钮;失败目标卡=终态无控制钮——弹窗断言仅在控制钮在场时走)
  const hasAdjust = await evalJs(
    `[...document.querySelectorAll('.goal-action')].some((b) => /Adjust|调整目标/.test(b.textContent || ''))`,
  );
  if (hasAdjust) {
    await evalJs(
      `[...document.querySelectorAll('.goal-action')].find((b) => /Adjust|调整目标/.test(b.textContent || '')).click()`,
    );
    await waitNode(
      evalJs,
      `(() => { const m = document.querySelector('.modal-body.goal-adjust-dialog'); return m && m.querySelector('textarea') && m.querySelector('.dirpicker-foot button.primary') ? m : null; })()`,
      10_000,
      '调整目标弹窗(goal-adjust-dialog:标题+输入域+按钮脚)',
    );
    await settlePaint(evalJs, false);
    await shot('goal-adjust-dialog');
    log('弹窗截图落——取消点击(容错通道)');
    // 弹窗截图后 headless 渲染器偶发暂态饱和(实测两轮同点 30s 超时,页面随后自愈且点击已派发):
    // 取消点击走容错通道(超时不判失败),收口断言放宽等待窗轮询自愈
    await evalJs(
      `[...document.querySelectorAll('.modal-body.goal-adjust-dialog button')].find((b) => /Cancel|取消/.test(b.textContent || '')).click()`,
    ).catch(() => log('取消点击求值超时(点击已派发,等收口轮询自愈)'));
    log('收口轮询');
    await pollFor(evalJs, `!document.querySelector('.modal-body.goal-adjust-dialog')`, 45_000, '弹窗收口');
    log('弹窗收口过');
  } else {
    log('终态目标卡(无控制钮):弹窗态跳过(失败路径无 pause/adjust 面)');
  }

  // 渲染器自愈探测:弹窗截图后偶发暂态饱和(backdrop-filter 大面重绘),轮询探活至响应再续跑
  await pollFor(evalJs, `1 + 1 === 2`, 90_000, '渲染器探活恢复');
  log('渲染器响应恢复');

  // 6. 持久化(2026-12-27「重新进入会话目标就不见了」):刷新页面→快照播种回灌——目标卡与命令气泡俱在。
  //    **持久化阶段换新 CDP 会话**:弹窗交互后旧会话队列反复 30s 级 stalls(并行新会话探针毫秒回
  //    —页面健康,卡的是旧会话队列),新会话零历史队列=即时应答;reload 与回灌断言全部走新会话
  const inst = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
  const fresh = await connectCdp(inst.browserDebugPort);
  const freshEval = (expression) => fresh.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }).then((r) => {
    if (r.result?.exceptionDetails) throw new Error(`evalJs 失败：${JSON.stringify(r.result.exceptionDetails).slice(0, 300)}`);
    return r.result?.result?.value;
  });
  try {
    await freshEval(`setTimeout(() => location.reload(), 0)`).catch(() => log('reload 求值超时(导航已派发)'));
    await pollFor(freshEval, `document.readyState === 'complete' && !!document.querySelector('#root')`, 60_000, '页面重载就绪');
    // 回到会话=真实用户重进路径:刷新落欢迎页(新会话无 journal 记空,boot 回放回落工作区)→
    // 侧栏展开 home 工作区区段→点目标会话行重进(li[data-session-row]=会话行标记)
    await pollFor(freshEval, `[...document.querySelectorAll('button')].some((n) => (n.textContent || '').includes('home') && n.className.toString().includes('workspace-toggle'))`, 20_000, '侧栏工作区折叠钮');
    await freshEval(`(() => { const b = [...document.querySelectorAll('button')].find((n) => (n.textContent || '').includes('home') && n.className.toString().includes('workspace-toggle')); b && b.click(); return 'ok'; })()`);
    await pollFor(
      freshEval,
      `[...document.querySelectorAll('[data-session-row="1"]')].some((n) => (n.textContent || '').includes('gui-verify smoke goal'))`,
      20_000,
      '侧栏目标会话行',
    );
    await freshEval(`(() => { const row = [...document.querySelectorAll('[data-session-row="1"]')].find((n) => (n.textContent || '').includes('gui-verify smoke goal')); row && row.click(); return 'ok'; })()`);
    log('侧栏重进目标会话');
    await pollFor(
      freshEval,
      `[...document.querySelectorAll('.entry-user')].some((n) => (n.textContent || '').includes('gui-verify smoke goal'))`,
      45_000,
      '重进后命令用户气泡回灌（快照播种）',
    );
    await pollFor(freshEval, `!!document.querySelector('.goal-top-chip')`, 25_000, '重进后顶栏目标芯片回灌');
    await freshEval(`document.querySelector('.goal-top-chip').click()`);
    await pollFor(freshEval, `!!document.querySelector('.goal-card')`, 20_000, '重进后目标卡回灌（目标持久化）');
    log('重进回灌过:目标卡+命令气泡俱在(持久化面)');
    await settlePaint(freshEval, false);
    const r = await fresh.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(AUDIT, `${Date.now()}-${id}-goal-persisted-reload.png`);
    fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
    log(`shot: ${path.basename(file)}`);
  } finally {
    fresh.close();
  }
}
