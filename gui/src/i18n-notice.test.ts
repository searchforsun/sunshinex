import { describe, expect, it, test, beforeEach } from 'vitest';
import { localizeNotice, localizeNoticeProgress, LEGACY_PATTERN_COUNT } from './i18n-notice';
import { setLanguage } from './i18n';

/**
 * 固定提示/告警头渲染面本地化单测（2026-11-04 裁定细化：固定系统提示与固定告警头随 GUI 语言
 * 渲染）。P4a 迁移完成后本文件现钉四事：①sidecar 渲染链（词库键+参数按当前语言渲染，en 通道
 * 与铸造英文逐字节同源）；②LEGACY_PATTERN_COUNT=0 终态（legacy 模式表清零退役，guard 单测
 * 另钉）；③contextBlock 整块豁免分支（非 PATTERNS 行的逐行标签映射，有据豁免）；④旧档英文
 * 透传取舍（无旁车旧档 zh 界面英文原样，spec §5.4）。daemon 文案防脱节由铸造面取代：
 * 词库双语逐字钉 src/i18n/messages.coverage.test.ts（旧「模式表↔daemon 文案人工同源」
 * 纪律随表清零退役）。
 */

/** 映射面用例钉 zh（语言门：en 整行透传，专测见末组） */
beforeEach(() => setLanguage('zh'));

describe('localizeNotice exit_plan 裁决回执族（P4a：表行撤除，sidecar 词库通道——builtin.ts executor userNotice 铸造随 ExecResult.i18n）', () => {
  it('sidecar 命中：批准两档+弃卡按当前语言渲染词库值', () => {
    expect(localizeNotice('plan approved — implement via full access; maintain progress with todo_write as you go', { key: 'notice.plan.approvedFullAccess' })).toBe(
      '计划已批准——以完全访问实施；用 todo_write 保持进度',
    );
    expect(localizeNotice('plan approved — implement via workspace edits; maintain progress with todo_write as you go', { key: 'notice.plan.approvedWorkspaceEdits' })).toBe(
      '计划已批准——以工作区编辑实施；用 todo_write 保持进度',
    );
    expect(localizeNotice('plan discarded — continue the current task normally; do not resubmit unless the user asks', { key: 'notice.plan.discarded' })).toBe(
      '计划已弃——继续当前任务；除非用户要求，不要重新提交',
    );
  });

  it('sidecar 命中：re-plan feedback 参数回填(多行反馈原样透传)', () => {
    expect(localizeNotice('re-plan requested — revise the plan per this feedback and call exit_plan again: 第二步拆细', { key: 'notice.plan.replan', params: { feedback: '第二步拆细' } })).toBe(
      '请求重新计划——按此反馈修订计划后再次调用 exit_plan：第二步拆细',
    );
    expect(localizeNotice('re-plan requested — revise the plan per this feedback and call exit_plan again: 第一步错了\n第二步缺验收', { key: 'notice.plan.replan', params: { feedback: '第一步错了\n第二步缺验收' } })).toBe(
      '请求重新计划——按此反馈修订计划后再次调用 exit_plan：第一步错了\n第二步缺验收',
    );
  });

  it('en 门:词库 en 通道与铸造英文逐字节同源（en 用户零观感）', () => {
    setLanguage('en');
    expect(localizeNotice('plan approved — implement via full access; maintain progress with todo_write as you go', { key: 'notice.plan.approvedFullAccess' })).toBe(
      'plan approved — implement via full access; maintain progress with todo_write as you go',
    );
    expect(localizeNotice('re-plan requested — revise the plan per this feedback and call exit_plan again: step 2 too coarse', { key: 'notice.plan.replan', params: { feedback: 'step 2 too coarse' } })).toBe(
      're-plan requested — revise the plan per this feedback and call exit_plan again: step 2 too coarse',
    );
  });

  it('legacy 表行已撤：无旁车旧档回执英文原样透出（旧档 zh 渲染=既定 §5.4 取舍，同 /compact /plan 族）', () => {
    expect(localizeNotice('plan approved — implement via full access; maintain progress with todo_write as you go')).toBe(
      'plan approved — implement via full access; maintain progress with todo_write as you go',
    );
    expect(localizeNotice('re-plan requested — revise the plan per this feedback and call exit_plan again: 旧档反馈')).toBe(
      're-plan requested — revise the plan per this feedback and call exit_plan again: 旧档反馈',
    );
    expect(localizeNotice('plan discarded — continue the current task normally; do not resubmit unless the user asks')).toBe(
      'plan discarded — continue the current task normally; do not resubmit unless the user asks',
    );
  });
});

describe('localizeNotice /plan 全族（P4a：表行撤除，sidecar 词库通道）', () => {
  it('sidecar 命中：modeOn/already/left/not 按当前语言渲染词库值', () => {
    expect(localizeNotice('Plan mode on — submissions will be planned first', { key: 'notice.plan.modeOn' })).toBe('已进入计划模式：提交将先规划再确认实施');
    expect(localizeNotice('Already in plan mode', { key: 'notice.plan.already' })).toBe('已处于计划模式');
    expect(localizeNotice('Left plan mode', { key: 'notice.plan.left' })).toBe('已退出计划模式');
    expect(localizeNotice('Not in plan mode', { key: 'notice.plan.not' })).toBe('当前不在计划模式');
  });

  it('sidecar 命中：busy/queued/interrupted(计划裁决诊断行已退役:2026-11-04 用户裁定「用户不关心,从底层去掉」——卡面即结果)', () => {
    expect(localizeNotice('Busy — leave plan mode when the session is idle', { key: 'notice.plan.busy' })).toBe('会话忙——空闲后再退出计划模式');
    expect(localizeNotice('Queued — planning will start when the current task finishes', { key: 'notice.plan.queued' })).toBe('已入队：当前任务收口后将先规划');
    expect(localizeNotice('Planning interrupted', { key: 'notice.plan.interrupted' })).toBe('规划已中断');
    // 计划裁决不再 pump 系统提示:英文原行透传(无 zh 映射)即证映射面已摘
    expect(localizeNotice('plan-approval p12 resolved: approved')).toBe('plan-approval p12 resolved: approved');
  });

  it('en 门:词库 en 通道与铸造英文逐字节同源（en 用户零观感）', () => {
    setLanguage('en');
    expect(localizeNotice('Plan mode on — submissions will be planned first', { key: 'notice.plan.modeOn' })).toBe(
      'Plan mode on — submissions will be planned first',
    );
    expect(localizeNotice('Planning interrupted', { key: 'notice.plan.interrupted' })).toBe('Planning interrupted');
  });

  it('legacy 表行已撤：无旁车旧档回执英文原样透出（旧档 zh 渲染=既定 §5.4 取舍，同 /compact 族）', () => {
    expect(localizeNotice('Plan mode on — submissions will be planned first')).toBe('Plan mode on — submissions will be planned first');
    expect(localizeNotice('Left plan mode')).toBe('Left plan mode');
    expect(localizeNotice('Planning interrupted')).toBe('Planning interrupted');
  });
});

describe('localizeNotice /compact 族（P4a：表行撤除，sidecar 词库通道）', () => {
  it('sidecar 命中：done/compressed/running/interrupted 按当前语言渲染词库值，参数回填', () => {
    expect(localizeNotice('Context compacted (ctx 90000 → 40000 tokens)', { key: 'notice.compact.done', params: { before: 90000, after: 40000 } })).toBe(
      '上下文已压缩（水位 90000 → 40000 tokens）',
    );
    expect(localizeNotice('Compressed: 3 summary chunks re-injected (ctx 90000 → 40000 tokens)', { key: 'notice.compact.compressed', params: { count: 3, before: 90000, after: 40000 } })).toBe(
      '已压缩：3 个摘要块重注入（水位 90000 → 40000 tokens）',
    );
    expect(localizeNotice('Compacting context', { key: 'notice.compact.running' })).toBe('上下文压缩中');
    expect(localizeNotice('Context compaction interrupted', { key: 'notice.compact.interrupted' })).toBe('上下文压缩已中断');
    expect(localizeNotice('Context compaction failed: quota exceeded', { key: 'notice.compact.failed', params: { text: 'quota exceeded' } })).toBe(
      '上下文压缩失败：quota exceeded',
    );
  });

  it('en 门:词库 en 通道与铸造英文逐字节同源（en 用户零观感）', () => {
    setLanguage('en');
    expect(localizeNotice('Context compacted (ctx 90000 → 40000 tokens)', { key: 'notice.compact.done', params: { before: 90000, after: 40000 } })).toBe(
      'Context compacted (ctx 90000 → 40000 tokens)',
    );
    expect(localizeNotice('Compressed: 3 summary chunks re-injected (ctx 90000 → 40000 tokens)', { key: 'notice.compact.compressed', params: { count: 3, before: 90000, after: 40000 } })).toBe(
      'Compressed: 3 summary chunks re-injected (ctx 90000 → 40000 tokens)',
    );
  });

  it('legacy 表行已撤：无旁车旧档回执英文原样透出（旧档 zh 渲染=既定 §5.4 取舍，同 BatchA/B）', () => {
    expect(localizeNotice('Compressed: 3 summary chunks re-injected (ctx 90000 → 40000 tokens)')).toBe(
      'Compressed: 3 summary chunks re-injected (ctx 90000 → 40000 tokens)',
    );
    expect(localizeNotice('Context compacted (ctx 90000 → 40000 tokens)')).toBe('Context compacted (ctx 90000 → 40000 tokens)');
    expect(localizeNotice('Compacting context')).toBe('Compacting context');
    expect(localizeNotice('Compacting context...')).toBe('Compacting context...');
    expect(localizeNotice('Context compaction interrupted')).toBe('Context compaction interrupted');
  });
});

describe('localizeNotice /context 构成回执', () => {
  it('/context 整块:头/明细标签/尾总量全本地化(2026-11-28 八轮「不要一边英文一边中文」)', () => {
    const md = 'Context breakdown:\nstable segment: 1200 (30%)\ninstructions: 10 (1%)\nsubagents: 5 (0%)\nchain: 2800 (69%)\ntotal 4000 / 200000';
    // 标签 zh 期望随 P4d 批D 术语统一轮换(稳定段→系统提示/指令→指令正文/主链→历史对话——
    // CTX_LABELS zh 值与 chat.ctx.* 词库值一字不差,i18n-notice.ts 同批同步)
    expect(localizeNotice(md)).toBe('上下文构成：\n系统提示: 1200 (30%)\n指令正文: 10 (1%)\n子智能体: 5 (0%)\n历史对话: 2800 (69%)\n合计 4000 / 200000');
  });

  it('/context 无 total 尾行的形态:前缀兜底保正文不吞(标签仍映射)', () => {
    expect(localizeNotice('Context breakdown:\nstable segment: 10 (100%)')).toBe('上下文构成：\n系统提示: 10 (100%)');
  });
});

describe('localizeNotice skills/memory/archive/delete 族', () => {
  it('/skills-rm 三态已迁 sidecar 词库（P4a：表行撤除,usage 参数携斜杠命令本体）', () => {
    expect(localizeNotice('Learned skill removed: web-docs', { key: 'notice.skills.learnedRemoved', params: { id: 'web-docs' } })).toBe('已删除学习技能：web-docs');
    expect(localizeNotice("No learned skill 'x' in this workspace", { key: 'notice.skills.learnedNone', params: { id: 'x' } })).toBe('本工作区没有学习技能 "x"');
    expect(localizeNotice('Usage: /skills-rm <id>. Removes a learned skill from this workspace', { key: 'notice.skills.learnedUsage', params: { usage: '/skills-rm <id>' } })).toBe(
      '用法：/skills-rm <id>。删除本工作区的一个学习技能',
    );
  });

  it('/skills-rm legacy 表行已撤：无旁车旧档回执英文原样透出（旧档 zh 渲染=既定 §5.4 取舍）', () => {
    expect(localizeNotice('Learned skill removed: web-docs')).toBe('Learned skill removed: web-docs');
    expect(localizeNotice("No learned skill 'x' in this workspace")).toBe("No learned skill 'x' in this workspace");
    expect(localizeNotice('Usage: /skills-rm <id>. Removes a learned skill from this workspace')).toBe('Usage: /skills-rm <id>. Removes a learned skill from this workspace');
  });

  it('/skills-rm en 门:词库 en 通道与铸造英文逐字节同源（en 用户零观感）', () => {
    setLanguage('en');
    expect(localizeNotice('Learned skill removed: web-docs', { key: 'notice.skills.learnedRemoved', params: { id: 'web-docs' } })).toBe('Learned skill removed: web-docs');
    expect(localizeNotice('Usage: /skills-rm <id>. Removes a learned skill from this workspace', { key: 'notice.skills.learnedUsage', params: { usage: '/skills-rm <id>' } })).toBe(
      'Usage: /skills-rm <id>. Removes a learned skill from this workspace',
    );
  });

  it('/memory 全族已迁 sidecar 词库（P2 BatchB 表行撤除,见 BatchB 组;此处钉无旁车旧档英文兜底不误翻）', () => {
    expect(localizeNotice('No memories yet')).toBe('No memories yet');
    expect(localizeNotice('Persistent memories (2):\n1. a [user] x\n2. b [feedback] y')).toBe('Persistent memories (2):\n1. a [user] x\n2. b [feedback] y');
    expect(localizeNotice('Persistent memory on for this session')).toBe('Persistent memory on for this session');
    expect(localizeNotice('Memory removed: foo')).toBe('Memory removed: foo');
  });

  it('群控制回执三行已迁 sidecar 词库（P4a Task 5：表行撤除,房间命令行 i18n 增量字段——mint 面 src/serve/remote.stage-sidecar.test 钉端到端）', () => {
    expect(localizeNotice('Execution paused', { key: 'notice.group.paused' })).toBe('已暂停执行');
    expect(localizeNotice('Cleared 3 queued messages', { key: 'notice.group.cleared', params: { count: 3 } })).toBe('已清理 3 条排队消息');
    expect(localizeNotice('Queue resumed', { key: 'notice.group.resumed' })).toBe('已恢复排队');
    // 铸造恒取 other 形态固定不变形模板（render.ts 铸造裁定,en 屈折归 P5）：n=1 同发 messages 串,zh 词库渲染不计数屈折
    expect(localizeNotice('Cleared 1 queued messages', { key: 'notice.group.cleared', params: { count: 1 } })).toBe('已清理 1 条排队消息');
  });

  it('群控制 legacy 表行已撤：无旁车旧档回执英文原样透出（旧档 zh 渲染=既定 §5.4 取舍）', () => {
    expect(localizeNotice('Execution paused')).toBe('Execution paused');
    expect(localizeNotice('Cleared 1 queued message')).toBe('Cleared 1 queued message');
    expect(localizeNotice('Cleared 3 queued messages')).toBe('Cleared 3 queued messages');
    expect(localizeNotice('Queue resumed')).toBe('Queue resumed');
  });

  it('/archive /unarchive /delete 八回执已迁 sidecar 词库（P4a：表行撤除）', () => {
    expect(localizeNotice('Nothing to archive yet', { key: 'notice.archive.none' })).toBe('暂无可归档的会话档');
    expect(localizeNotice('Session archived', { key: 'notice.archive.done' })).toBe('已归档');
    expect(localizeNotice('Nothing to unarchive yet', { key: 'notice.archive.unarchiveNone' })).toBe('暂无可撤销归档的会话档');
    expect(localizeNotice('Session is not archived', { key: 'notice.archive.notArchived' })).toBe('该会话未在归档中');
    expect(localizeNotice('Session unarchived', { key: 'notice.archive.unarchived' })).toBe('已撤销归档');
    expect(localizeNotice('Nothing to delete yet', { key: 'notice.archive.deleteNone' })).toBe('暂无可删除的会话档');
    expect(localizeNotice('Archive first (/archive), then /delete', { key: 'notice.archive.archiveFirst' })).toBe('先归档（/archive）再删除');
    expect(localizeNotice('Session deleted', { key: 'notice.archive.deleteDone' })).toBe('已删除');
  });

  it('/archive 族 legacy 表行已撤：无旁车旧档回执英文原样透出（旧档 zh 渲染=既定 §5.4 取舍）', () => {
    expect(localizeNotice('Nothing to archive yet')).toBe('Nothing to archive yet');
    expect(localizeNotice('Session archived')).toBe('Session archived');
    expect(localizeNotice('Session is not archived')).toBe('Session is not archived');
    expect(localizeNotice('Archive first (/archive), then /delete')).toBe('Archive first (/archive), then /delete');
    expect(localizeNotice('Session deleted')).toBe('Session deleted');
  });

  it('/archive 族 en 门:词库 en 通道与铸造英文逐字节同源（en 用户零观感）', () => {
    setLanguage('en');
    expect(localizeNotice('Session archived', { key: 'notice.archive.done' })).toBe('Session archived');
    expect(localizeNotice('Nothing to delete yet', { key: 'notice.archive.deleteNone' })).toBe('Nothing to delete yet');
  });
});

describe('localizeNotice 远程主机连接/部署阶段（P4a Task 5：表行撤除,RemoteTestStage.i18n 增量字段——mint 面 src/serve/remote.stage-sidecar.test 钉端到端）', () => {
  it('阶段行 sidecar 命中：十键词库值随语言,参数回填（nodeInstalled/probeComplete/downloading/autoInstalling）', () => {
    expect(localizeNotice('Remote environment ready', { key: 'notice.remote.ready' })).toBe('远程环境就绪');
    expect(localizeNotice('Node.js v22.14.0 installed', { key: 'notice.remote.nodeInstalled', params: { version: 'v22.14.0' } })).toBe('Node.js v22.14.0 安装完成');
    expect(localizeNotice('Environment probe complete — node v22.14.0', { key: 'notice.remote.probeComplete', params: { version: 'v22.14.0' } })).toBe('环境探测完成,node v22.14.0');
    expect(localizeNotice('Remote server ready — version matches', { key: 'notice.remote.serverReady' })).toBe('远程 server 已就绪,版本一致');
    expect(localizeNotice('Downloading Node.js v22.14.0 x64', { key: 'notice.remote.downloading', params: { version: 'v22.14.0', asset: 'x64' } })).toBe('下载 Node.js v22.14.0 x64 发行包');
  });

  it('进行中省略号不入键模板：localizeNoticeProgress 按原始行尾态补回,推进收口（剥尾）同键两态——zh 与 legacy 正则时代逐字节同形', () => {
    expect(localizeNoticeProgress('Connecting and authenticating over SSH...', { key: 'notice.remote.connecting' })).toBe('建立 SSH 连接与认证...');
    expect(localizeNoticeProgress('Connecting and authenticating over SSH', { key: 'notice.remote.connecting' })).toBe('建立 SSH 连接与认证');
    expect(localizeNoticeProgress('Checking remote environment...', { key: 'notice.remote.checking' })).toBe('检测远程环境...');
    expect(localizeNoticeProgress('Downloading Node.js v22.14.0 x64...', { key: 'notice.remote.downloading', params: { version: 'v22.14.0', asset: 'x64' } })).toBe('下载 Node.js v22.14.0 x64 发行包...');
    expect(localizeNoticeProgress('Uploading to remote host...', { key: 'notice.remote.uploading' })).toBe('上传到远程机...');
    expect(localizeNoticeProgress('Auto-installing Node.js v22.14.0...', { key: 'notice.remote.autoInstalling', params: { version: 'v22.14.0' } })).toBe('自动安装 Node.js v22.14.0...');
    expect(localizeNoticeProgress('Deploying remote server...', { key: 'notice.remote.deploying' })).toBe('部署远程 server...');
    // ok 终态行无省略号:补回逻辑零触碰
    expect(localizeNoticeProgress('Remote environment ready', { key: 'notice.remote.ready' })).toBe('远程环境就绪');
    // en 门:en 透传形态已带省略号不重复补回;词库 en 通道与铸造英文(含追加后缀)逐字节同源
    setLanguage('en');
    expect(localizeNoticeProgress('Downloading Node.js v22.14.0 x64...', { key: 'notice.remote.downloading', params: { version: 'v22.14.0', asset: 'x64' } })).toBe('Downloading Node.js v22.14.0 x64...');
    expect(localizeNoticeProgress('Remote environment ready', { key: 'notice.remote.ready' })).toBe('Remote environment ready');
    setLanguage('zh');
  });

  it('远程阶段 legacy 表行已撤：无旁车旧档行（含进行中省略号两态）英文原样透出（旧档 zh 渲染=既定 §5.4 取舍）', () => {
    expect(localizeNotice('Connecting and authenticating over SSH...')).toBe('Connecting and authenticating over SSH...');
    expect(localizeNotice('Connecting and authenticating over SSH')).toBe('Connecting and authenticating over SSH');
    expect(localizeNotice('Downloading Node.js v22.22.3 x64...')).toBe('Downloading Node.js v22.22.3 x64...');
    expect(localizeNotice('Remote environment ready')).toBe('Remote environment ready');
    expect(localizeNotice('Deploying remote server...')).toBe('Deploying remote server...');
  });
});

describe('localizeNotice /status、中断泛式与透传兜底', () => {
  it('/status 行已迁 sidecar 词库（P4a：三行撤除）:running/idle 闭集拆键,未知状态词落泛式透传键(status 参数原样过链)', () => {
    expect(localizeNotice('session abc · running · model gpt-x · mode plan', { key: 'notice.status.sessionRunning', params: { id: 'abc', model: 'gpt-x', mode: 'plan' } })).toBe(
      '会话 abc · 运行中 · 模型 gpt-x · 权限 plan',
    );
    expect(localizeNotice('session abc · idle · model gpt-x · mode acceptEdits', { key: 'notice.status.sessionIdle', params: { id: 'abc', model: 'gpt-x', mode: 'acceptEdits' } })).toBe(
      '会话 abc · 空闲 · 模型 gpt-x · 权限 acceptEdits',
    );
    expect(localizeNotice('session abc · busy · model gpt-x · mode plan', { key: 'notice.status.sessionGeneric', params: { id: 'abc', status: 'busy', model: 'gpt-x', mode: 'plan' } })).toBe(
      '会话 abc · busy · 模型 gpt-x · 权限 plan',
    );
  });

  it('/status 与中断泛式 legacy 表行已撤：无旁车旧档回执英文原样透出（旧档 zh 渲染=既定 §5.4 取舍）', () => {
    expect(localizeNotice('session abc · running · model gpt-x · mode plan')).toBe('session abc · running · model gpt-x · mode plan');
    expect(localizeNotice('session abc · busy · model gpt-x · mode plan')).toBe('session abc · busy · model gpt-x · mode plan');
    expect(localizeNotice('/status interrupted')).toBe('/status interrupted');
  });

  it('命令中断:/compact /plan 专有行已迁 sidecar 词库(表行撤除,见 /compact /plan 组),泛式行 P4a 迁 notice.session.interrupted', () => {
    expect(localizeNotice('Context compaction interrupted')).toBe('Context compaction interrupted');
    expect(localizeNotice('/status interrupted', { key: 'notice.session.interrupted', params: { command: '/status' } })).toBe('/status 已中断');
    setLanguage('en');
    expect(localizeNotice('/status interrupted', { key: 'notice.session.interrupted', params: { command: '/status' } })).toBe('/status interrupted');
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
    expect(localizeNotice('Execution paused')).toBe('Execution paused');
    expect(localizeNotice('Cleared 3 queued messages')).toBe('Cleared 3 queued messages');
    expect(localizeNotice('Session archived')).toBe('Session archived');
  });
});

test('bg-wake 连续唤醒触顶 notice 已迁 sidecar 词库（P2 BatchA 表行撤除,daemon session.ts onLimit 随行）', () => {
  expect(localizeNotice('auto-wake limit reached (no user message in between)', { key: 'notice.wake.autoWakeLimit' })).toBe('连续唤醒已达上限（期间无用户消息）');
  setLanguage('en');
  expect(localizeNotice('auto-wake limit reached (no user message in between)', { key: 'notice.wake.autoWakeLimit' })).toBe('auto-wake limit reached (no user message in between)');
});

describe('localizeNotice sidecar 委托（spec 2026-12-26 P2 Task 3：sidecar 优先/legacy 兜底）', () => {
  it('sidecar 命中词库：按当前语言渲染词库值，参数随词库模板回填（与模式表同文模式同值）', () => {
    expect(localizeNotice('Cleared 3 queued messages', { key: 'notice.group.cleared', params: { count: 3 } })).toBe(
      '已清理 3 条排队消息',
    );
  });

  it('sidecar 命中优先于模式表：md 为表内命中行且词库值分歧时词库值胜出（解析序单点）', () => {
    // 结构性分歧用例：md 'Execution paused' 走 legacy 表应得「已暂停执行」；
    // sidecar 在场且 key 在词库时词库值胜出——证明 sidecar 通道先于模式表被查询
    expect(localizeNotice('Execution paused', { key: 'common.action.save' })).toBe('保存');
  });

  it('sidecar key 不在词库→legacy 表已清零（P4a 目标态）：英文原样透出（未知/新增回执兜底不丢信息）', () => {
    expect(localizeNotice('Execution paused', { key: 'no.such.key' })).toBe('Execution paused');
  });

  it('sidecar 路径随当前语言：en 词库值与铸造英文逐字节同源（词库 en 通道即唯一英文来源）', () => {
    setLanguage('en');
    expect(localizeNotice('Cleared 3 queued messages', { key: 'notice.group.cleared', params: { count: 3 } })).toBe(
      'Cleared 3 queued messages',
    );
  });

  it('LEGACY_PATTERN_COUNT 导出且等于当前模式表条数（表冻结锚，守卫消费——P4a Task 5 尾批清零）', () => {
    expect(LEGACY_PATTERN_COUNT).toBe(0);
  });
});

describe('localizeNotice BatchA sidecar 迁移族（spec 2026-12-26 P2 Task 4：approval/ask/auto-wake/rewind 表行撤除，sidecar 词库通道）', () => {
  it('approval 裁决三态与 ask 作答:sidecar 命中词库按当前语言渲染,pid 参数回填', () => {
    expect(localizeNotice('approval p7 resolved: allow', { key: 'notice.approval.resolvedAllow', params: { pid: 'p7' } })).toBe('审批 p7 已裁决：允许');
    expect(localizeNotice('approval p7 resolved: deny', { key: 'notice.approval.resolvedDeny', params: { pid: 'p7' } })).toBe('审批 p7 已裁决：拒绝');
    expect(localizeNotice('approval p7 resolved: always', { key: 'notice.approval.resolvedAlways', params: { pid: 'p7' } })).toBe('审批 p7 已裁决：总是允许');
    expect(localizeNotice('ask p9 answered', { key: 'notice.ask.answered', params: { pid: 'p9' } })).toBe('问询 p9 已作答');
  });

  it('/rewind 文件回退:sidecar 命中词库,三计数参数回填', () => {
    expect(localizeNotice('Files rewound (2 restored, 1 removed, 0 skipped)', { key: 'notice.rewind.files', params: { restored: 2, removed: 1, skipped: 0 } })).toBe(
      '文件已回退(恢复 2、删除 1、跳过 0)',
    );
  });

  it('legacy 表行已撤:无 sidecar 同文行原样透出（表冻结只减不增,未知兜底不丢信息）', () => {
    expect(localizeNotice('approval p7 resolved: allow')).toBe('approval p7 resolved: allow');
    expect(localizeNotice('ask p9 answered')).toBe('ask p9 answered');
    expect(localizeNotice('Files rewound (2 restored, 1 removed, 0 skipped)')).toBe('Files rewound (2 restored, 1 removed, 0 skipped)');
    expect(localizeNotice('recovery round skipped: session busy')).toBe('recovery round skipped: session busy');
  });

  it('sidecar en 门:en 用户看词库 en 通道（与铸造英文逐字节同源,en 用户零观感）', () => {
    setLanguage('en');
    expect(localizeNotice('approval p7 resolved: allow', { key: 'notice.approval.resolvedAllow', params: { pid: 'p7' } })).toBe('approval p7 resolved: allow');
    expect(localizeNotice('Files rewound (2 restored, 1 removed, 0 skipped)', { key: 'notice.rewind.files', params: { restored: 2, removed: 1, skipped: 0 } })).toBe(
      'Files rewound (2 restored, 1 removed, 0 skipped)',
    );
  });
});

describe('localizeNotice BatchB /memory 回执族 sidecar 迁移（spec 2026-12-26 P2 Task 5：12 表行撤除，tool-row 双路径试点）', () => {
  // 铸造代表（session.sidecar.test 钉端到端双路径;此处钉 GUI 渲染面 zh 词库值与参数回填）
  const LIST = '1. user-pref [user] 用户偏好结论先行\n2. pnpm [project] 项目使用 pnpm';

  it('/memory 两态:sidecar 命中词库,count/list 参数回填（多行 list 原样透传）', () => {
    expect(localizeNotice('No memories yet', { key: 'notice.memory.none' })).toBe('暂无记忆');
    expect(
      localizeNotice(`Persistent memories (2):\n${LIST}`, { key: 'notice.memory.list', params: { count: 2, list: LIST } }),
    ).toBe(`持久记忆（2 条）：\n${LIST}`);
  });

  it('/memory-rm 全态:裸命令用法/未知/删除/失败/空库', () => {
    expect(localizeNotice('No memories yet — nothing to remove', { key: 'notice.memory.noneRemove' })).toBe('暂无记忆——没有可删除的内容');
    expect(localizeNotice(`Usage: /memory-rm <name or index>. Memories:\n${LIST}`, { key: 'notice.memory.removeUsage', params: { list: LIST } })).toBe(
      `用法：/memory-rm <名称或序号>。持久记忆：\n${LIST}`,
    );
    expect(localizeNotice('Unknown memory: nope', { key: 'notice.memory.unknown', params: { name: 'nope' } })).toBe('没有这条记忆：nope');
    expect(localizeNotice('Memory removed: foo-bar', { key: 'notice.memory.removed', params: { slug: 'foo-bar' } })).toBe('已删除记忆：foo-bar');
    expect(localizeNotice('Removal failed', { key: 'notice.memory.removalFailed' })).toBe('删除失败');
  });

  it('/memory-gc 三态与 /memory-on|off', () => {
    expect(localizeNotice('No memories yet — nothing to consolidate', { key: 'notice.memory.noneConsolidate' })).toBe('暂无记忆——没有可整理的内容');
    expect(localizeNotice('Consolidation requires a real model (current channel is stub/scripted)', { key: 'notice.memory.consolidateNeedsModel' })).toBe(
      '整理需要真实模型（当前通道为 stub/scripted）',
    );
    expect(localizeNotice('Memory consolidated', { key: 'notice.memory.consolidated' })).toBe('记忆整理完成');
    expect(localizeNotice('Persistent memory on for this session', { key: 'notice.memory.sessionOn' })).toBe('本会话持久记忆已开启');
    expect(localizeNotice('Persistent memory off for this session', { key: 'notice.memory.sessionOff' })).toBe('本会话持久记忆已关闭');
  });

  it('en 门:词库 en 通道与铸造英文逐字节同源（en 用户零观感）', () => {
    setLanguage('en');
    expect(localizeNotice('No memories yet', { key: 'notice.memory.none' })).toBe('No memories yet');
    expect(localizeNotice(`Persistent memories (2):\n${LIST}`, { key: 'notice.memory.list', params: { count: 2, list: LIST } })).toBe(
      `Persistent memories (2):\n${LIST}`,
    );
    expect(localizeNotice('Memory removed: foo-bar', { key: 'notice.memory.removed', params: { slug: 'foo-bar' } })).toBe('Memory removed: foo-bar');
  });

  it('沉淀族 updated/retracted rider（extractor notify 双通道同族）:zh 词库渲染', () => {
    expect(localizeNotice('[memory] updated: a, b', { key: 'notice.memory.updated', params: { slugs: 'a, b' } })).toBe('[memory] 已更新：a, b');
    expect(localizeNotice('[memory] retracted: c', { key: 'notice.memory.retracted', params: { slugs: 'c' } })).toBe('[memory] 已撤回：c');
    setLanguage('en');
    expect(localizeNotice('[memory] updated: a, b', { key: 'notice.memory.updated', params: { slugs: 'a, b' } })).toBe('[memory] updated: a, b');
  });
});
