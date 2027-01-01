import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGES, LOCALES } from './index';
import { msg, setLanguage, getLanguage } from './index';

test('common/approval domains expose spec §4.2 core terms', () => {
  for (const key of [
    'common.action.save', 'common.action.cancel', 'common.action.close', 'common.action.create',
    'common.action.add', 'common.action.new', 'common.action.edit', 'common.action.configure',
    'common.action.delete', 'common.action.remove', 'common.action.uninstall', 'common.action.clear',
    'common.action.enable', 'common.action.disable', 'common.action.refresh', 'common.action.reload',
    'common.action.restoreDefault', 'common.action.reset', 'common.action.test', 'common.action.testConnection',
    'common.action.retry', 'common.action.back', 'common.action.next', 'common.action.done',
    'common.action.search', 'common.action.filter', 'common.action.copy', 'common.action.open',
    'common.action.hide', 'common.action.show',
    'common.status.loading', 'common.status.saved', 'common.status.noMatches', 'common.status.noDataYet',
    'common.status.default', 'common.status.optional', 'common.status.enabled', 'common.status.disabled',
    'common.status.running', 'common.status.idle', 'common.status.queued',
    'common.field.name', 'common.field.description', 'common.field.version', 'common.field.status',
    'common.field.type', 'common.field.source', 'common.field.model', 'common.field.mode',
    'common.field.group', 'common.field.key', 'common.field.value', 'common.field.none',
    'common.field.all', 'common.field.members',
    'approval.action.approve', 'approval.action.deny', 'approval.action.ask', 'approval.action.allow',
    'approval.action.alwaysAllow',
    'approval.status.pendingApproval', 'approval.status.pendingConfirmation',
    'settings.permission.mode', 'settings.permission.readOnly', 'settings.permission.acceptEdits',
    'settings.permission.fullAccess',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
    assert.ok(typeof (MESSAGES as Record<string, { params: Record<string, string> }>)[key].params === 'object');
  }
});

test('core terms render per language with spec §4.2 canonical values', () => {
  const prev = getLanguage();
  try {
    setLanguage('zh');
    assert.equal(msg('common.action.save'), '保存');
    assert.equal(msg('common.action.testConnection'), '测试连接');
    assert.equal(msg('common.status.noMatches'), '无匹配结果');
    assert.equal(msg('settings.permission.readOnly'), '只读');
    assert.equal(msg('settings.permission.fullAccess'), '完全访问');
    assert.equal(msg('approval.action.alwaysAllow'), '始终允许');
    setLanguage('en');
    assert.equal(msg('common.action.restoreDefault'), 'Restore default');
    assert.equal(msg('settings.permission.acceptEdits'), 'Accept edits');
  } finally {
    setLanguage(prev);
  }
});

test('settings panes/nav/effort/level and entity splits registered', () => {
  // 设置区块标题单键化（P4d 批E 同值裁决）：pane 标题并回 nav 键（同一区块名两处呈现共用一键），
  // settings.field.defaultModel/reasoningEffort 与 agent.field.defaultModel/defaultReasoningLevel
  // 死键并回活 canonical（settings.key.model / provider.field.defaultTier / settings.key.reasoningEffort）
  for (const key of [
    'settings.nav.general', 'settings.nav.paths', 'settings.nav.limits', 'settings.nav.memory', 'settings.nav.kb',
    'settings.nav.providers', 'settings.nav.voice', 'settings.nav.remote', 'settings.nav.storage',
    'settings.nav.shortcuts', 'settings.nav.global-rules',
    'settings.nav.prompts', 'settings.nav.skills', 'settings.nav.mcp', 'settings.nav.plugins',
    'settings.nav.agents', 'settings.nav.external-agents', 'settings.nav.teams', 'settings.nav.permissions', 'settings.nav.raw',
    'settings.effort.none', 'settings.effort.minimal', 'settings.effort.low', 'settings.effort.medium',
    'settings.effort.high', 'settings.effort.xhigh', 'settings.effort.max',
    'settings.level.small', 'settings.level.medium', 'settings.level.large',
    'settings.key.reasoningEffort', 'settings.key.model',
    'provider.field.defaultTier',
    'agent.field.instructions', 'agent.field.executor', 'agent.field.presetAgents',
    'agent.scope.global', 'agent.scope.project',
    'agent.hint.switchToGlobalToEdit', 'agent.status.shadowedByProject',
    'agent.aria.enable', 'agent.aria.edit', 'agent.aria.delete',
    'sunx.field.charter', 'team.field.charter',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
  }
  // 分挡：effort 档位随语言（spec 4.2.3：不开启/最低/低/中/高/超高/最高）
  const prev = getLanguage();
  try {
    setLanguage('zh');
    assert.equal(msg('settings.effort.none'), '不开启');
    assert.equal(msg('settings.effort.xhigh'), '超高');
    assert.equal(msg('settings.level.small'), '小');
    assert.equal(msg('settings.key.reasoningEffort'), '思考强度');
    assert.equal(msg('sunx.field.charter'), '品性');
    assert.equal(msg('team.field.charter'), '团队章程');
    assert.equal(msg('agent.aria.enable', { name: 'x' }), '启用 x');
    setLanguage('en');
    assert.equal(msg('settings.effort.none'), 'None');
    assert.equal(msg('agent.aria.enable', { name: 'x' }), 'Enable x');
    assert.equal(msg('agent.field.instructions'), 'Instructions');
  } finally {
    setLanguage(prev);
  }
});

test('cli usage 块与 flag 错误入词库：usage 单键双语全文（{languages} 占位符 + --worktree 行），flag 错误双语渲染', () => {
  for (const key of ['cli.usage.text', 'cli.error.invalidFlag']) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
  }
  for (const lang of ['en', 'zh'] as const) {
    const usage = (LOCALES[lang].messages as unknown as Record<string, string>)['cli.usage.text'];
    assert.ok(typeof usage === 'string', `${lang} cli.usage.text 应为纯字符串条目`);
    assert.ok(usage.includes('{languages}'), `${lang} cli.usage.text 缺 {languages} 占位符`);
    assert.ok(usage.includes('--worktree[=<name>]'), `${lang} cli.usage.text 缺 --worktree[=<name>] 行`);
  }
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.ok(msg('cli.usage.text', { languages: 'en|zh' }).includes('--language=en|zh'));
    assert.equal(msg('cli.error.invalidFlag', { keys: '--model=typo' }), 'Invalid flag value: --model=typo. Run sunshinex help for usage.');
    setLanguage('zh');
    assert.ok(msg('cli.usage.text', { languages: 'en|zh' }).includes('--language=en|zh'));
    assert.equal(msg('cli.error.invalidFlag', { keys: '--model=typo' }), '非法的 flag 取值：--model=typo。使用 sunshinex help 查看使用方法');
  } finally {
    setLanguage(prev);
  }
});

test('TUI 运行态标签与 /status 账本行入词库：notice.compact.activity / tui.status.ledger 键与双语值', () => {
  for (const key of ['notice.compact.activity', 'tui.status.ledger']) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
  }
  assert.deepEqual(Object.keys((MESSAGES as Record<string, { params: Record<string, string> }>)['tui.status.ledger']!.params), [
    'runs', 'tokens', 'messages', 'todos',
  ]);
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(msg('notice.compact.activity'), 'Compacting');
    assert.equal(
      msg('tui.status.ledger', { runs: 3, tokens: 12000, messages: 8, todos: 2 }),
      'Ledger: 3 runs / 12000 tokens; messages: 8; todos: 2',
    );
    setLanguage('zh');
    assert.equal(msg('notice.compact.activity'), '压缩中');
    assert.equal(
      msg('tui.status.ledger', { runs: 3, tokens: 12000, messages: 8, todos: 2 }),
      '账本：3 runs / 12000 tokens；消息 8 条；待办 2 项',
    );
  } finally {
    setLanguage(prev);
  }
});

test('/compact 六键 canonical=notice.compact.*：键集在册且双语值逐字（P4a 改名复用+新键）', () => {
  for (const key of [
    'notice.compact.running', 'notice.compact.activity', 'notice.compact.done',
    'notice.compact.failed', 'notice.compact.interrupted', 'notice.compact.compressed',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
  }
  for (const key of Object.keys(MESSAGES).filter((k) => k.startsWith('tui.compact.'))) {
    assert.fail(`legacy tui.compact key must not remain: ${key}`);
  }
  assert.deepEqual(Object.keys((MESSAGES as Record<string, { params: Record<string, string> }>)['notice.compact.done']!.params), [
    'before', 'after',
  ]);
  assert.deepEqual(Object.keys((MESSAGES as Record<string, { params: Record<string, string> }>)['notice.compact.compressed']!.params), [
    'count', 'before', 'after',
  ]);
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(msg('notice.compact.running'), 'Compacting context');
    assert.equal(msg('notice.compact.done', { before: 12000, after: 4000 }), 'Context compacted (ctx 12000 → 4000 tokens)');
    assert.equal(msg('notice.compact.failed', { text: 'quota exceeded' }), 'Context compaction failed: quota exceeded');
    assert.equal(msg('notice.compact.interrupted'), 'Context compaction interrupted');
    assert.equal(msg('notice.compact.compressed', { count: 3, before: 90000, after: 40000 }), 'Compressed: 3 summary chunks re-injected (ctx 90000 → 40000 tokens)');
    setLanguage('zh');
    assert.equal(msg('notice.compact.running'), '上下文压缩中');
    assert.equal(msg('notice.compact.done', { before: 12000, after: 4000 }), '上下文已压缩（水位 12000 → 4000 tokens）');
    assert.equal(msg('notice.compact.failed', { text: 'quota exceeded' }), '上下文压缩失败：quota exceeded');
    assert.equal(msg('notice.compact.interrupted'), '上下文压缩已中断');
    assert.equal(msg('notice.compact.compressed', { count: 3, before: 90000, after: 40000 }), '已压缩：3 个摘要块重注入（水位 90000 → 40000 tokens）');
  } finally {
    setLanguage(prev);
  }
});

test('/plan 七键 canonical=notice.plan.*：键集在册且双语值逐字（P4a 表行撤除改 daemon userNotice 铸 sidecar 词库通道）', () => {
  for (const key of [
    'notice.plan.modeOn', 'notice.plan.already', 'notice.plan.left',
    'notice.plan.not', 'notice.plan.busy', 'notice.plan.queued', 'notice.plan.interrupted',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
  }
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(msg('notice.plan.modeOn'), 'Plan mode on — submissions will be planned first');
    assert.equal(msg('notice.plan.already'), 'Already in plan mode');
    assert.equal(msg('notice.plan.left'), 'Left plan mode');
    assert.equal(msg('notice.plan.not'), 'Not in plan mode');
    assert.equal(msg('notice.plan.busy'), 'Busy — leave plan mode when the session is idle');
    assert.equal(msg('notice.plan.queued'), 'Queued — planning will start when the current task finishes');
    assert.equal(msg('notice.plan.interrupted'), 'Planning interrupted');
    setLanguage('zh');
    assert.equal(msg('notice.plan.modeOn'), '已进入计划模式：提交将先规划再确认实施');
    assert.equal(msg('notice.plan.already'), '已处于计划模式');
    assert.equal(msg('notice.plan.left'), '已退出计划模式');
    assert.equal(msg('notice.plan.not'), '当前不在计划模式');
    assert.equal(msg('notice.plan.busy'), '会话忙——空闲后再退出计划模式');
    assert.equal(msg('notice.plan.queued'), '已入队：当前任务收口后将先规划');
    assert.equal(msg('notice.plan.interrupted'), '规划已中断');
  } finally {
    setLanguage(prev);
  }
});

test('exit_plan 裁决回执四键：键集在册且双语值逐字（P4a Task 3 表行撤除改 executor userNotice 铸造随 ExecResult.i18n 旁车）', () => {
  for (const key of [
    'notice.plan.approvedFullAccess', 'notice.plan.approvedWorkspaceEdits',
    'notice.plan.replan', 'notice.plan.discarded',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
  }
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(msg('notice.plan.approvedFullAccess'), 'plan approved — implement via full access; maintain progress with todo_write as you go');
    assert.equal(msg('notice.plan.approvedWorkspaceEdits'), 'plan approved — implement via workspace edits; maintain progress with todo_write as you go');
    assert.equal(msg('notice.plan.replan', { feedback: 'step 2 too coarse' }), 're-plan requested — revise the plan per this feedback and call exit_plan again: step 2 too coarse');
    assert.equal(msg('notice.plan.discarded'), 'plan discarded — continue the current task normally; do not resubmit unless the user asks');
    setLanguage('zh');
    assert.equal(msg('notice.plan.approvedFullAccess'), '计划已批准——以完全访问实施；用 todo_write 保持进度');
    assert.equal(msg('notice.plan.approvedWorkspaceEdits'), '计划已批准——以工作区编辑实施；用 todo_write 保持进度');
    assert.equal(msg('notice.plan.replan', { feedback: '第一步错了\n第二步缺验收' }), '请求重新计划——按此反馈修订计划后再次调用 exit_plan：第一步错了\n第二步缺验收');
    assert.equal(msg('notice.plan.discarded'), '计划已弃——继续当前任务；除非用户要求，不要重新提交');
  } finally {
    setLanguage(prev);
  }
});

test('skills-rm/archive/status/interrupted 十五键 canonical=notice.skills.*/notice.archive.*/notice.status.session*/notice.session.interrupted：键集在册且双语值逐字（P4a 表行撤除改 daemon userNotice 铸 sidecar 词库通道）', () => {
  for (const key of [
    'notice.skills.learnedRemoved', 'notice.skills.learnedNone', 'notice.skills.learnedUsage',
    'notice.archive.none', 'notice.archive.done', 'notice.archive.unarchiveNone',
    'notice.archive.notArchived', 'notice.archive.unarchived', 'notice.archive.deleteNone',
    'notice.archive.archiveFirst', 'notice.archive.deleteDone',
    'notice.status.sessionRunning', 'notice.status.sessionIdle', 'notice.status.sessionGeneric',
    'notice.session.interrupted',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
  }
  assert.deepEqual(Object.keys((MESSAGES as Record<string, { params: Record<string, string> }>)['notice.status.sessionGeneric']!.params), [
    'id', 'status', 'model', 'mode',
  ]);
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(msg('notice.skills.learnedRemoved', { id: 'web-docs' }), 'Learned skill removed: web-docs');
    assert.equal(msg('notice.skills.learnedNone', { id: 'x' }), "No learned skill 'x' in this workspace");
    // merge dev1：/skills-rm 用法文案随 dev1 改写更新（旧串 'Usage: /skills-rm <id> — remove a learned skill from this workspace'）
    assert.equal(msg('notice.skills.learnedUsage', { usage: '/skills-rm <id>' }), 'Usage: /skills-rm <id>. Removes a learned skill from this workspace');
    assert.equal(msg('notice.archive.none'), 'Nothing to archive yet');
    assert.equal(msg('notice.archive.done'), 'Session archived');
    assert.equal(msg('notice.archive.unarchiveNone'), 'Nothing to unarchive yet');
    assert.equal(msg('notice.archive.notArchived'), 'Session is not archived');
    assert.equal(msg('notice.archive.unarchived'), 'Session unarchived');
    assert.equal(msg('notice.archive.deleteNone'), 'Nothing to delete yet');
    assert.equal(msg('notice.archive.archiveFirst'), 'Archive first (/archive), then /delete');
    assert.equal(msg('notice.archive.deleteDone'), 'Session deleted');
    assert.equal(msg('notice.status.sessionRunning', { id: 'abc', model: 'gpt-x', mode: 'plan' }), 'session abc · running · model gpt-x · mode plan');
    assert.equal(msg('notice.status.sessionIdle', { id: 'abc', model: 'gpt-x', mode: 'acceptEdits' }), 'session abc · idle · model gpt-x · mode acceptEdits');
    assert.equal(msg('notice.status.sessionGeneric', { id: 'abc', status: 'busy', model: 'gpt-x', mode: 'plan' }), 'session abc · busy · model gpt-x · mode plan');
    assert.equal(msg('notice.session.interrupted', { command: '/status' }), '/status interrupted');
    setLanguage('zh');
    assert.equal(msg('notice.skills.learnedRemoved', { id: 'web-docs' }), '已删除学习技能：web-docs');
    assert.equal(msg('notice.skills.learnedNone', { id: 'x' }), '本工作区没有学习技能 "x"');
    // merge dev1：/skills-rm 用法文案随 dev1 改写更新（旧串 '用法：/skills-rm <id>——删除本工作区的一个学习技能'）
    assert.equal(msg('notice.skills.learnedUsage', { usage: '/skills-rm <id>' }), '用法：/skills-rm <id>。删除本工作区的一个学习技能');
    assert.equal(msg('notice.archive.none'), '暂无可归档的会话档');
    assert.equal(msg('notice.archive.done'), '已归档');
    assert.equal(msg('notice.archive.unarchiveNone'), '暂无可撤销归档的会话档');
    assert.equal(msg('notice.archive.notArchived'), '该会话未在归档中');
    assert.equal(msg('notice.archive.unarchived'), '已撤销归档');
    assert.equal(msg('notice.archive.deleteNone'), '暂无可删除的会话档');
    assert.equal(msg('notice.archive.archiveFirst'), '先归档（/archive）再删除');
    assert.equal(msg('notice.archive.deleteDone'), '已删除');
    assert.equal(msg('notice.status.sessionRunning', { id: 'abc', model: 'gpt-x', mode: 'plan' }), '会话 abc · 运行中 · 模型 gpt-x · 权限 plan');
    assert.equal(msg('notice.status.sessionIdle', { id: 'abc', model: 'gpt-x', mode: 'acceptEdits' }), '会话 abc · 空闲 · 模型 gpt-x · 权限 acceptEdits');
    assert.equal(msg('notice.status.sessionGeneric', { id: 'abc', status: 'busy', model: 'gpt-x', mode: 'plan' }), '会话 abc · busy · 模型 gpt-x · 权限 plan');
    assert.equal(msg('notice.session.interrupted', { command: '/status' }), '/status 已中断');
  } finally {
    setLanguage(prev);
  }
});

test('群控制三键+远程 stages 十键 canonical=notice.group.*/notice.remote.*：键集在册且双语值逐字（P4a Task 5 表行撤除改 daemon userNotice 铸 sidecar——群控制随房间命令行、远程阶段随 RemoteTestStage.i18n 增量字段）', () => {
  for (const key of [
    'notice.group.paused', 'notice.group.cleared', 'notice.group.resumed',
    'notice.remote.connecting', 'notice.remote.ready', 'notice.remote.checking',
    'notice.remote.downloading', 'notice.remote.uploading', 'notice.remote.nodeInstalled',
    'notice.remote.probeComplete', 'notice.remote.autoInstalling', 'notice.remote.serverReady',
    'notice.remote.deploying',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
  }
  assert.deepEqual(Object.keys((MESSAGES as Record<string, { params: Record<string, string> }>)['notice.group.cleared']!.params), ['count']);
  assert.deepEqual(Object.keys((MESSAGES as Record<string, { params: Record<string, string> }>)['notice.remote.downloading']!.params), ['version', 'asset']);
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(msg('notice.group.paused'), 'Execution paused');
    assert.equal(msg('notice.group.cleared', { count: 3 }), 'Cleared 3 queued messages');
    assert.equal(msg('notice.group.resumed'), 'Queue resumed');
    // 远程键 en=生产者组合串去进度省略号的基形逐字（省略号由 run 位点组合时追加,不入键模板）
    assert.equal(msg('notice.remote.connecting'), 'Connecting and authenticating over SSH');
    assert.equal(msg('notice.remote.ready'), 'Remote environment ready');
    assert.equal(msg('notice.remote.checking'), 'Checking remote environment');
    assert.equal(msg('notice.remote.downloading', { version: 'v22.14.0', asset: 'x64' }), 'Downloading Node.js v22.14.0 x64');
    assert.equal(msg('notice.remote.uploading'), 'Uploading to remote host');
    assert.equal(msg('notice.remote.nodeInstalled', { version: 'v22.14.0' }), 'Node.js v22.14.0 installed');
    assert.equal(msg('notice.remote.probeComplete', { version: 'v22.14.0' }), 'Environment probe complete — node v22.14.0');
    assert.equal(msg('notice.remote.autoInstalling', { version: 'v22.14.0' }), 'Auto-installing Node.js v22.14.0');
    assert.equal(msg('notice.remote.serverReady'), 'Remote server ready — version matches');
    assert.equal(msg('notice.remote.deploying'), 'Deploying remote server');
    setLanguage('zh');
    assert.equal(msg('notice.group.paused'), '已暂停执行');
    assert.equal(msg('notice.group.cleared', { count: 1 }), '已清理 1 条排队消息');
    assert.equal(msg('notice.group.resumed'), '已恢复排队');
    assert.equal(msg('notice.remote.connecting'), '建立 SSH 连接与认证');
    assert.equal(msg('notice.remote.ready'), '远程环境就绪');
    assert.equal(msg('notice.remote.checking'), '检测远程环境');
    assert.equal(msg('notice.remote.downloading', { version: 'v22.14.0', asset: 'x64' }), '下载 Node.js v22.14.0 x64 发行包');
    assert.equal(msg('notice.remote.uploading'), '上传到远程机');
    assert.equal(msg('notice.remote.nodeInstalled', { version: 'v22.14.0' }), 'Node.js v22.14.0 安装完成');
    assert.equal(msg('notice.remote.probeComplete', { version: 'v22.14.0' }), '环境探测完成,node v22.14.0');
    assert.equal(msg('notice.remote.autoInstalling', { version: 'v22.14.0' }), '自动安装 Node.js v22.14.0');
    assert.equal(msg('notice.remote.serverReady'), '远程 server 已就绪,版本一致');
    assert.equal(msg('notice.remote.deploying'), '部署远程 server');
  } finally {
    setLanguage(prev);
  }
});

test('settings.key.* skeletons cleared: all 47 rows carry real bilingual text/description in both locales', () => {
  const settingKeys = Object.keys(MESSAGES).filter((key) => key.startsWith('settings.key.'));
  assert.equal(settingKeys.length, 47);
  for (const key of settingKeys) {
    for (const lang of ['en', 'zh'] as const) {
      const entry = (LOCALES[lang].messages as Record<string, { text?: string; description?: string }>)[key];
      assert.ok(entry !== undefined, `missing ${lang} entry for ${key}`);
      assert.notEqual(entry.text, 'NO-OP', `${lang} ${key} text still the skeleton placeholder`);
      assert.notEqual(entry.description, 'NO-OP', `${lang} ${key} description still the skeleton placeholder`);
      assert.ok((entry.text ?? '').length > 0, `${lang} ${key} text empty`);
      assert.ok((entry.description ?? '').length > 0, `${lang} ${key} description empty`);
    }
  }
});

test('tui.queue.* 残量收口四键值与共享键复用渲染逐字（P4d 批H）', () => {
  for (const key of ['tui.queue.empty', 'tui.queue.injectTag', 'tui.queue.paused', 'tui.queue.title']) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
  }
  const prev = getLanguage();
  try {
    setLanguage('en');
    assert.equal(msg('tui.queue.title'), 'Queued messages');
    assert.equal(msg('tui.queue.paused'), ' · PAUSED (R to resume)');
    assert.equal(msg('tui.queue.empty'), 'empty — press I to insert');
    assert.equal(msg('tui.queue.injectTag'), '[inject] ');
    assert.equal(msg('tui.hints.edit'), 'edit');
    assert.equal(msg('tui.hints.insert'), 'insert');
    assert.equal(msg('tui.page.indicator', { page: 1, pages: 2, cursor: 1, total: 2 }), 'page 1/2 · 1/2');
    assert.equal(msg('tui.session.errorLine', { body: 'boom' }), 'Error: boom');
    setLanguage('zh');
    assert.equal(msg('tui.queue.title'), '等待队列');
    assert.equal(msg('tui.queue.paused'), ' · 已暂停（R 恢复自动发送）');
    assert.equal(msg('tui.queue.empty'), '空 — 按 I 插入新条');
    assert.equal(msg('tui.queue.injectTag'), '[插入发送] ');
    assert.equal(msg('tui.hints.edit'), '编辑');
    assert.equal(msg('tui.hints.insert'), '插入');
    assert.equal(msg('tui.page.indicator', { page: 1, pages: 2, cursor: 1, total: 2 }), '第 1/2 页 · 1/2');
    assert.equal(msg('tui.session.errorLine', { body: 'boom' }), '错误：boom');
  } finally {
    setLanguage(prev);
  }
});
