import { describe, expect, it, test, beforeEach } from 'vitest';
import { localizeNotice } from './i18n-notice';
import { setLanguage } from './i18n';

/**
 * 固定提示/告警头渲染面本地化单测（2026-11-04 裁定细化：固定系统提示与固定告警头随 GUI 语言
 * 渲染，动态内容按捕获组透传）。模式表与 daemon 文案人工同源——本表即防脱节锚：
 * daemon 侧文案变更（src/serve/session-commands.ts、src/serve/session.ts）不更新模式表即测红。
 */

/** 映射面用例钉 zh（语言门：en 整行透传，专测见末组） */
beforeEach(() => setLanguage('zh'));

describe('localizeNotice exit_plan 裁决回执(工具行包裹的固定系统提示)', () => {
  it('批准两档:档位词进中文(完全访问/工作区编辑,与模式 pill 同源措辞)', () => {
    expect(localizeNotice('plan approved — implement via full access; maintain progress with todo_write as you go')).toBe(
      '计划已批准——以完全访问实施；用 todo_write 保持进度',
    );
    expect(localizeNotice('plan approved — implement via workspace edits; maintain progress with todo_write as you go')).toBe(
      '计划已批准——以工作区编辑实施；用 todo_write 保持进度',
    );
  });

  it('重新计划:反馈动态内容捕获透传(含多行反馈)', () => {
    expect(localizeNotice('re-plan requested — revise the plan per this feedback and call exit_plan again: 第二步拆细')).toBe(
      '请求重新计划——按此反馈修订计划后再次调用 exit_plan：第二步拆细',
    );
    expect(localizeNotice('re-plan requested — revise the plan per this feedback and call exit_plan again: 第一步错了\n第二步缺验收')).toBe(
      '请求重新计划——按此反馈修订计划后再次调用 exit_plan：第一步错了\n第二步缺验收',
    );
  });

  it('弃卡提示与 en 门透传', () => {
    expect(localizeNotice('plan discarded — continue the current task normally; do not resubmit unless the user asks')).toBe(
      '计划已弃——继续当前任务；除非用户要求，不要重新提交',
    );
    setLanguage('en');
    expect(localizeNotice('plan approved — implement via full access; maintain progress with todo_write as you go')).toBe(
      'plan approved — implement via full access; maintain progress with todo_write as you go',
    );
  });
});

describe('localizeNotice /plan 全族', () => {
  it('bare /plan 武装与幂等提示', () => {
    expect(localizeNotice('Plan mode on — submissions will be planned first')).toBe('已进入计划模式：提交将先规划再确认实施');
    expect(localizeNotice('Already in plan mode')).toBe('已处于计划模式');
  });

  it('/plan off 解除武装三态', () => {
    expect(localizeNotice('Left plan mode')).toBe('已退出计划模式');
    expect(localizeNotice('Not in plan mode')).toBe('当前不在计划模式');
    expect(localizeNotice('Busy — leave plan mode when the session is idle')).toBe('会话忙——空闲后再退出计划模式');
  });

  it('带目标提交的入队提示(计划裁决诊断行已退役:2026-11-04 用户裁定「用户不关心,从底层去掉」——卡面即结果)', () => {
    expect(localizeNotice('Queued — planning will start when the current task finishes')).toBe('已入队：当前任务收口后将先规划');
    // 计划裁决不再 pump 系统提示:英文原行透传(无 zh 映射)即证映射面已摘
    expect(localizeNotice('plan-approval p12 resolved: approved')).toBe('plan-approval p12 resolved: approved');
  });

  it('规划中断标签', () => {
    expect(localizeNotice('Planning interrupted')).toBe('规划已中断');
  });
});

describe('localizeNotice 挂起裁决与压缩/构成回执', () => {
  it('approval 裁决三态与 ask 作答:pid 透传', () => {
    expect(localizeNotice('approval p7 resolved: allow')).toBe('审批 p7 已裁决：允许');
    expect(localizeNotice('approval p7 resolved: deny')).toBe('审批 p7 已裁决：拒绝');
    expect(localizeNotice('approval p7 resolved: always')).toBe('审批 p7 已裁决：总是允许');
    expect(localizeNotice('ask p9 answered')).toBe('问询 p9 已作答');
  });

  it('压缩完成行捕获组回填', () => {
    expect(localizeNotice('Compressed: 3 summary chunks re-injected (ctx 90000 → 40000 tokens)')).toBe(
      '已压缩：3 个摘要块重注入（水位 90000 → 40000 tokens）',
    );
  });

  it('压缩中提示:daemon 现文案无省略号,ASCII 三点进行态同样命中', () => {
    expect(localizeNotice('Compacting context')).toBe('上下文压缩中');
    expect(localizeNotice('Compacting context...')).toBe('上下文压缩中');
  });

  it('/context 整块:头/明细标签/尾总量全本地化(2026-11-28 八轮「不要一边英文一边中文」)', () => {
    const md = 'Context breakdown:\nstable segment: 1200 (30%)\ninstructions: 10 (1%)\nsubagents: 5 (0%)\nchain: 2800 (69%)\ntotal 4000 / 200000';
    expect(localizeNotice(md)).toBe('上下文构成：\n稳定段: 1200 (30%)\n指令: 10 (1%)\n子智能体: 5 (0%)\n主链: 2800 (69%)\n合计 4000 / 200000');
  });

  it('/context 无 total 尾行的形态:前缀兜底保正文不吞(标签仍映射)', () => {
    expect(localizeNotice('Context breakdown:\nstable segment: 10 (100%)')).toBe('上下文构成：\n稳定段: 10 (100%)');
  });
});

describe('localizeNotice 命令族(/init /scheduler /agent-team /swarm 注入 + /goal 验收修正环;session-commands.ts 分支,两处同添锚)', () => {
  it('/init 启动回执:生成/完善两面向', () => {
    expect(localizeNotice('Analyzing project, generating AGENTS.md')).toBe('正在分析项目，生成 AGENTS.md');
    expect(localizeNotice('Analyzing project, updating AGENTS.md')).toBe('正在分析项目，完善 AGENTS.md');
  });
  it('/goal 用法与 /scheduler /agent-team /swarm 启动与用法回执', () => {
    expect(localizeNotice('Creating scheduled task')).toBe('正在创建定时任务');
    expect(localizeNotice('Usage: /scheduler <request> — creates a scheduled task from your natural-language request')).toBe(
      '用法：/scheduler <需求>——按自然语言需求创建定时任务',
    );
    expect(localizeNotice('Creating agent team')).toBe('正在创建智能体团队');
    expect(localizeNotice('Usage: /agent-team <request> — creates an agent team for your request')).toBe(
      '用法：/agent-team <需求>——为需求创建智能体团队',
    );
    expect(localizeNotice('Assembling team to work the task')).toBe('正在组建团队执行任务');
    expect(localizeNotice('Usage: /swarm <task> — assembles a team and completes the task in collaboration')).toBe(
      '用法：/swarm <任务>——组建团队协作完成任务',
    );
    expect(localizeNotice('Goal started. I will verify the result automatically.')).toBe('目标已开始，完成后会自动验收');
    expect(localizeNotice('Goal completed. All checks passed.')).toBe('目标已完成，全部验收通过');
    expect(localizeNotice('Goal paused. You can continue it anytime.')).toBe('目标已暂停，可随时继续');
    expect(localizeNotice('Goal ended')).toBe('目标已结束');
    expect(localizeNotice('Goal not completed')).toBe('目标未完成');
    expect(localizeNotice('Usage: /goal <goal>. Runs the verify-fix loop until your condition is met. State the goal as one measurable end state (e.g. /goal all tests in src/auth pass), or embed multiple criteria inline (acceptance criteria: t1=...)')).toContain(
      '自动验收修正环',
    );
    expect(localizeNotice('✻ /goal done: 2 iteration(s) · 123 tokens\n  ✓ t1 build passes')).toBe(
      '✻ /goal 完成：2 轮 · 123 tokens\n  ✓ t1 build passes',
    );
    expect(localizeNotice('✻ /goal incomplete: paused — Judge temporarily unavailable\n  ✗ t1 build passes')).toBe(
      '✻ /goal 未完成：paused — Judge temporarily unavailable\n  ✗ t1 build passes',
    );
    expect(localizeNotice('Run /goal again to continue (the session chain keeps the context)')).toBe('重跑 /goal 可续走（会话链保留上下文）');
  });
});

describe('localizeNotice skills/memory/archive/delete 族', () => {
  it('/skills-rm 三态', () => {
    expect(localizeNotice('Learned skill removed: web-docs')).toBe('已删除学习技能：web-docs');
    expect(localizeNotice("No learned skill 'x' in this workspace")).toBe('本工作区没有学习技能 "x"');
    expect(localizeNotice('Usage: /skills-rm <id> — remove a learned skill from this workspace')).toBe('用法：/skills-rm <id>——删除本工作区的一个学习技能');
  });

  it('/memory 全族（/memory /memory-rm /memory-gc /memory-on|off）', () => {
    expect(localizeNotice('No memories yet')).toBe('暂无记忆');
    expect(localizeNotice('Persistent memories (2):\n1. a [user] x\n2. b [feedback] y')).toBe('持久记忆（2 条）：\n1. a [user] x\n2. b [feedback] y');
    expect(localizeNotice('No memories yet — nothing to remove')).toBe('暂无记忆——没有可删除的内容');
    expect(localizeNotice('Usage: /memory-rm <name or index>. Memories:\n1. a [user] x')).toBe('用法：/memory-rm <名称或序号>。持久记忆：\n1. a [user] x');
    expect(localizeNotice('Unknown memory: foo')).toBe('没有这条记忆：foo');
    expect(localizeNotice('Memory removed: foo')).toBe('已删除记忆：foo');
    expect(localizeNotice('Removal failed')).toBe('删除失败');
    expect(localizeNotice('No memories yet — nothing to consolidate')).toBe('暂无记忆——没有可整理的内容');
    expect(localizeNotice('Consolidation requires a real model (current channel is stub/scripted)')).toBe('整理需要真实模型（当前通道为 stub/scripted）');
    expect(localizeNotice('Memory consolidated')).toBe('记忆整理完成');
    expect(localizeNotice('Persistent memory on for this session')).toBe('本会话持久记忆已开启');
    expect(localizeNotice('Persistent memory off for this session')).toBe('本会话持久记忆已关闭');
  });

  it('文件回退与群控制回执（/rewind /stop /clear /continue）', () => {
    expect(localizeNotice('Files rewound (2 restored, 1 removed, 0 skipped)')).toBe('文件已回退(恢复 2、删除 1、跳过 0)');
    expect(localizeNotice('Execution paused')).toBe('已暂停执行');
    expect(localizeNotice('Cleared 1 queued message')).toBe('已清理 1 条排队消息');
    expect(localizeNotice('Cleared 3 queued messages')).toBe('已清理 3 条排队消息');
    expect(localizeNotice('Queue resumed')).toBe('已恢复排队');
  });

  it('/archive /unarchive /delete 全部固定回执', () => {
    expect(localizeNotice('Nothing to archive yet')).toBe('暂无可归档的会话档');
    expect(localizeNotice('Session archived')).toBe('已归档');
    expect(localizeNotice('Nothing to unarchive yet')).toBe('暂无可撤销归档的会话档');
    expect(localizeNotice('Session is not archived')).toBe('该会话未在归档中');
    expect(localizeNotice('Session unarchived')).toBe('已撤销归档');
    expect(localizeNotice('Nothing to delete yet')).toBe('暂无可删除的会话档');
    expect(localizeNotice('Archive first (/archive), then /delete')).toBe('先归档（/archive）再删除');
    expect(localizeNotice('Session deleted')).toBe('已删除');
  });
});

describe('localizeNotice 远程主机连接/部署阶段(daemon 恒英文)', () => {
  it('阶段行中英映射:进行中 ASCII 三点原样保留,推进收口后无省略号同样命中', () => {
    expect(localizeNotice('Connecting and authenticating over SSH...')).toBe('建立 SSH 连接与认证...');
    expect(localizeNotice('Connecting and authenticating over SSH')).toBe('建立 SSH 连接与认证');
    expect(localizeNotice('Checking remote environment...')).toBe('检测远程环境...');
    expect(localizeNotice('Downloading Node.js v22.22.3 x64...')).toBe('下载 Node.js v22.22.3 x64 发行包...');
    expect(localizeNotice('Uploading to remote host...')).toBe('上传到远程机...');
    expect(localizeNotice('Node.js v22.22.3 installed')).toBe('Node.js v22.22.3 安装完成');
    expect(localizeNotice('Environment probe complete — node v22.22.3')).toBe('环境探测完成,node v22.22.3');
    expect(localizeNotice('Auto-installing Node.js v22.22.3...')).toBe('自动安装 Node.js v22.22.3...');
    expect(localizeNotice('Remote server ready — version matches')).toBe('远程 server 已就绪,版本一致');
    expect(localizeNotice('Deploying remote server...')).toBe('部署远程 server...');
    expect(localizeNotice('Remote environment ready')).toBe('远程环境就绪');
  });
});

describe('localizeNotice /status、中断泛式与透传兜底', () => {
  it('/status 行:状态闭集词拆分映射(running/idle),未知状态词落泛式透传', () => {
    expect(localizeNotice('session abc · running · model gpt-x · mode plan')).toBe('会话 abc · 运行中 · 模型 gpt-x · 权限 plan');
    expect(localizeNotice('session abc · idle · model gpt-x · mode acceptEdits')).toBe('会话 abc · 空闲 · 模型 gpt-x · 权限 acceptEdits');
    expect(localizeNotice('session abc · busy · model gpt-x · mode plan')).toBe('会话 abc · busy · 模型 gpt-x · 权限 plan');
  });

  it('命令中断:专有名先命中,泛式按命令词透传', () => {
    expect(localizeNotice('Context compaction interrupted')).toBe('上下文压缩已中断');
    expect(localizeNotice('/status interrupted')).toBe('/status 已中断');
  });

  it('未命中模式原样透出(未知/新命令回执英文兜底不丢信息;模型正文/动态内容零触碰)', () => {
    const md = 'Plan for the migration:\n1. do X\n2. do Y';
    expect(localizeNotice(md)).toBe(md);
    expect(localizeNotice('')).toBe('');
  });

  it('daemon 中文回执(表不命中)原样透出', () => {
    expect(localizeNotice('已退出计划模式')).toBe('已退出计划模式');
  });

  it('语言门:GUI 英文整行透传(en 用户看 en——命中表也不强翻中文,e2e 断言撕裂根因)', () => {
    setLanguage('en');
    expect(localizeNotice('Left plan mode')).toBe('Left plan mode');
    expect(localizeNotice('approval p1 resolved: allow')).toBe('approval p1 resolved: allow');
    expect(localizeNotice('Compressed: 3 summary chunks re-injected (ctx 90000 → 40000 tokens)')).toBe(
      'Compressed: 3 summary chunks re-injected (ctx 90000 → 40000 tokens)',
    );
  });
});

test('bg-wake 连续唤醒触顶 notice 进模式表（daemon session.ts WakeController onLimit；措辞与 TUI t() 同源，防脱节锚）', () => {
  expect(localizeNotice('auto-wake limit reached (no user message in between)')).toBe('连续唤醒已达上限（期间无用户消息）');
  setLanguage('en');
  expect(localizeNotice('auto-wake limit reached (no user message in between)')).toBe('auto-wake limit reached (no user message in between)');
});
