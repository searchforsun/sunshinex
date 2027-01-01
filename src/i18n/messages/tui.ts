import { defineMessages } from '../define';

/**
 * TUI 交互面域（P4c 批A 命令回执面 + 批B chrome 面）。键族 `tui.<主体>.<角色>`：
 * - tui.common.*　批内多文件共用词（busy 守卫/shadowed/warning 行/徽标词）
 * - tui.catalog.*　catalog 命令族共件（commands-common 读/写遏制错误行，名词经参数注入；
 * 　　noun.* 五键在调用点以裸键字面量（NOUN 常量）传入 readListing/runCatalogWriteTui，
 * 　　不落 msg('键') 字面量形态——generator 的 unused 参照扫描（REF_RE 只认 msg/describe 直参）
 * 　　对这五键误报 unused（migration backlog），消费真源=各 commands-*.ts 的 NOUN 常量，勿按 unused 清键
 * - tui.memory/session/model/mcp/provider/teams/agents/plugins/plan/interrupt.*
 * 　各斜杠命令族回执、选择卡问句与状态行；值与被迁 t() 调用逐字同源。
 * - tui.help.*　/help 清单行（chat-model slashHelp）与命令面板描述（slash-commands）；整行单键保对齐空格逐字
 * - tui.hints.*　恒驻键提示条动作词与暂停键名（KeyHints）
 * - tui.input.placeholder.*　输入框占位文案按会话状态分流（App inputPlaceholder）
 * - tui.approval/ask/plan(option)　审批卡/问询卡/计划确认卡的标题、选项与键位提示行（App 选择卡）
 * - tui.context.*　/context 构成报表分段标签与行尾注（format）
 * - tui.status.state.*　状态栏状态词（StatusBar）；tui.stopReason.*　未完成终止文案（stop-reason）
 * - tui.menu/skills/stats/clipboard　命令面板溢出行/技能标注/任务收尾统计行/剪贴板贴图提示
 * - tui.status.state.* 六键经 StatusBar 的 Record<SessionStatus, MessageKey> 键表消费，
 * 　　不落 msg('键') 直参形态——generator 的 unused 参照扫描误报 unused（noun.* 同款 migration backlog），
 * 　　消费真源=StatusBar statusLabel 键表，勿按 unused 清键
 * 批C（session 余量 + 组件长尾）新增键族：
 * - tui.addDir/addHost.*　/add-dir /add-host 回执与缺参守卫行（session.ts）
 * - tui.archive/delete.*　/archive /delete 会话档回执（session.ts）
 * - tui.banner.*　横幅缺省值（banner-info）；tui.board/browse.*　列表卡空态/行态词（BoardList/BrowseList）
 * - tui.btw.usage　/btw 用法行（session.ts）
 * - tui.cache.*　轮首缓存未命中提示（event-route）
 * - tui.childInspector.*　子智能体卡徽标/完成态（ChildInspector）；tui.childPanel.*　归档 detail 委派词（child-panel）
 * - tui.entry.*　入口参数守卫与 settings 警告（entry.ts）
 * - tui.goal.*　/goal 横幅/回执/用法/续走提示（session.ts）
 * - tui.init.*　/init 派发回执（session.ts；派发 goal 本体恒英文字面量进链，§14，显示行走本族键）
 * - tui.page.indicator　翻页指示行（OptionSelector/BrowseList/BoardList/QueuePanel 共键）
 * - tui.queue.*　等待队列面板（QueuePanel.tsx；title/paused/empty/injectTag；draft 行编辑/插入复用
 * 　　tui.hints.edit|insert，分页行复用 tui.page.indicator）
 * - tui.selector.*　选择卡键位提示行（OptionSelector）
 * - tui.selfcheck.*　TUI 冒烟自检行（selfcheck-smoke）
 * - tui.spinner.*　Spinner 相位/重连词（Spinner）
 * - tui.terminal.*　/terminal-setup 回执行（session.ts；settingsNotFound 值含 JSON 字面量花括号，
 * 　　interpolate 只认 {word} 形态故零替换安全）
 * - tui.todo.*　待办进度词（TodoList）；tui.toolVerbs.*　task_wait target 兜底词（tool-verbs）
 * - tui.session.wake*　auto-wake 上限/唤醒前缀；tui.cache.roundFirstMiss　轮首 miss 提示
 */
export const tuiMessages = defineMessages({
  'tui.agentTeam.usage': {
    params: {},
    surface: 'tui',
    context: '/agent-team warn notice when the command is invoked without a request argument',
  },
  'tui.help.desc.agent-team': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /agent-team',
  },
  'tui.help.desc.scheduler': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /scheduler',
  },
  'tui.help.desc.swarm': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /swarm',
  },
  'tui.help.line.agent-team': {
    params: {},
    surface: 'tui',
    context: '/help line for /agent-team; leading and column-alignment spaces carry the layout verbatim',
  },
  'tui.help.line.scheduler': {
    params: {},
    surface: 'tui',
    context: '/help line for /scheduler; leading and column-alignment spaces carry the layout verbatim',
  },
  'tui.help.line.swarm': {
    params: {},
    surface: 'tui',
    context: '/help line for /swarm; leading and column-alignment spaces carry the layout verbatim',
  },
  'tui.recipe.banner': {
    params: { cmd: 'string', arg: 'string' },
    surface: 'tui',
    context: '/scheduler, /agent-team and /swarm start notice echoed after the recipe note is injected; cmd is the slash command word and arg the request text',
  },
  'tui.scheduler.desktopOnly': {
    params: {},
    surface: 'tui',
    context: '/scheduler warn notice when the create_scheduled_task tool is unavailable in non-desktop sessions',
  },
  'tui.scheduler.usage': {
    params: {},
    surface: 'tui',
    context: '/scheduler warn notice when the command is invoked without a request argument',
  },
  'tui.status.ledger': {
    params: { runs: 'number', tokens: 'number', messages: 'number', todos: 'number' },
    surface: 'tui',
    context: '/status receipt line summarizing the run ledger (runs and total tokens) plus session message and todo counts',
  },
  'tui.agents.disabled': {
    params: { id: 'string', scope: 'string' },
    surface: 'tui',
    context: '/agents disable receipt; scope is the catalog scope the entry lives in',
  },
  'tui.agents.empty': {
    params: {},
    surface: 'tui',
    context: '/agents listing empty state pointing at the two-level agent.md locations and the CLI add command',
  },
  'tui.agents.enabled': {
    params: { id: 'string', scope: 'string' },
    surface: 'tui',
    context: '/agents enable receipt; scope is the catalog scope the entry lives in',
  },
  'tui.agents.listHeader': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/agents listing header with the entry count',
  },
  'tui.agents.notFound': {
    params: { id: 'string' },
    surface: 'tui',
    context: '/agents enable|disable receipt when the id is not in the catalog',
  },
  'tui.agents.refUsage': {
    params: {},
    surface: 'tui',
    context: '/agents listing trailing hint for naming a single agent via $<agent-id> in a message',
  },
  'tui.agents.usage': {
    params: {},
    surface: 'tui',
    context: '/agents usage line for the enable|disable form',
  },
  'tui.catalog.listingFailed': {
    params: { noun: 'string', error: 'string' },
    surface: 'tui',
    context: 'commands-common readListing error line; noun is the catalog noun in the active language, prejoined by the caller',
  },
  'tui.catalog.writeError': {
    params: { code: 'string', message: 'string' },
    surface: 'tui',
    context: 'commands-common runCatalogWriteTui line for a CatalogWriteError (code: message)',
  },
  'tui.catalog.writeFailed': {
    params: { noun: 'string', error: 'string' },
    surface: 'tui',
    context: 'commands-common runCatalogWriteTui error line; noun is the catalog noun in the active language, prejoined by the caller',
  },
  'tui.catalog.noun.agents': {
    params: {},
    surface: 'tui',
    context: 'Catalog noun injected into /agents listing and write error lines',
  },
  'tui.catalog.noun.mcp': {
    params: {},
    surface: 'tui',
    context: 'Catalog noun injected into /mcp listing and write error lines',
  },
  'tui.catalog.noun.plugins': {
    params: {},
    surface: 'tui',
    context: 'Catalog noun injected into /plugins listing and write error lines',
  },
  'tui.catalog.noun.providers': {
    params: {},
    surface: 'tui',
    context: 'Catalog noun injected into /providers listing error lines',
  },
  'tui.catalog.noun.teams': {
    params: {},
    surface: 'tui',
    context: 'Catalog noun injected into /teams listing error lines',
  },
  'tui.common.busyCommand': {
    params: { cmd: 'string' },
    surface: 'tui',
    context: 'commands-common idleGuard warning when a slash command is rejected because a task is running; cmd is the bare command word',
  },
  'tui.common.currentBadge': {
    params: {},
    surface: 'tui',
    context: '/model option badge marking the currently selected model',
  },
  'tui.common.defaultBadge': {
    params: {},
    surface: 'tui',
    context: '/model and /providers badge marking the default entry',
  },
  'tui.common.members': {
    params: {},
    surface: 'tui',
    context: '/teams row label introducing the member id list',
  },
  'tui.common.shadowed': {
    params: {},
    surface: 'tui',
    context: 'listing row tag for an entry shadowed by a higher-priority scope',
  },
  'tui.common.warningLine': {
    params: { warning: 'string' },
    surface: 'tui',
    context: 'catalog listing line prefixing one assembly warning; warning text is prejoined by the caller',
  },
  'tui.interrupt.interrupted': {
    params: {},
    surface: 'tui',
    context: 'interrupt receipt noting that completed steps stay on the chain',
  },
  'tui.interrupt.queuePaused': {
    params: { count: 'number' },
    surface: 'tui',
    context: 'interrupt receipt when queued messages are kept and auto-send is paused; count is the pending queue depth',
  },
  'tui.mcp.approvalApproved': {
    params: {},
    surface: 'tui',
    context: '/mcp row approval segment for an approved project-scope server',
  },
  'tui.mcp.approvalDenied': {
    params: {},
    surface: 'tui',
    context: '/mcp row approval segment for a denied project-scope server',
  },
  'tui.mcp.approvalGlobalOnly': {
    params: { name: 'string' },
    surface: 'tui',
    context: '/mcp approve|deny warning when the target server is global-scope and never passes the project approval gate',
  },
  'tui.mcp.approvalPending': {
    params: { name: 'string' },
    surface: 'tui',
    context: '/mcp row approval segment for a pending server with the approve hint',
  },
  'tui.mcp.approved': {
    params: { name: 'string' },
    surface: 'tui',
    context: '/mcp approve receipt; the English verb stem keeps the source rendering verbatim',
  },
  'tui.mcp.denied': {
    params: { name: 'string' },
    surface: 'tui',
    context: '/mcp deny receipt; the English verb stem keeps the source rendering verbatim',
  },
  'tui.mcp.disabled': {
    params: { name: 'string', scope: 'string' },
    surface: 'tui',
    context: '/mcp disable receipt; scope is the mcp.json scope that was edited',
  },
  'tui.mcp.empty': {
    params: {},
    surface: 'tui',
    context: '/mcp listing empty state pointing at the two mcp.json locations and the CLI add command',
  },
  'tui.mcp.enabled': {
    params: { name: 'string', scope: 'string' },
    surface: 'tui',
    context: '/mcp enable receipt; scope is the mcp.json scope that was edited',
  },
  'tui.mcp.listHeader': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/mcp listing header with the server count',
  },
  'tui.mcp.notFound': {
    params: { name: 'string' },
    surface: 'tui',
    context: '/mcp enable|disable|approve|deny receipt when the server name is not in the catalog',
  },
  'tui.mcp.pendingHint': {
    params: { count: 'number', names: 'string' },
    surface: 'tui',
    context: 'startup notice listing project MCP servers awaiting approval; names is the prejoined server list',
  },
  'tui.mcp.pendingHintSkipped': {
    params: { error: 'string' },
    surface: 'tui',
    context: 'startup diagnostic when the pending-MCP hint is skipped because the project MCP listing failed',
  },
  'tui.mcp.usage': {
    params: {},
    surface: 'tui',
    context: '/mcp usage line for the enable|disable|approve|deny form',
  },
  'tui.memory.added': {
    params: { slug: 'string' },
    surface: 'tui',
    context: '/memory-add success receipt with the stored slug',
  },
  'tui.memory.addRejected': {
    params: { flagged: 'string' },
    surface: 'tui',
    context: '/memory-add rejection receipt; flagged is the guard reason for session-scoped or unsafe content',
  },
  'tui.memory.duplicateRejected': {
    params: { text: 'string' },
    surface: 'tui',
    context: '/memory-add rejection receipt for a duplicate memory; text is the submitted content',
  },
  'tui.memory.emptyHint': {
    params: {},
    surface: 'tui',
    context: '/memory and /memory-rm empty state pointing at /memory-add',
  },
  'tui.memory.gcDone': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/memory-gc receipt with the record count after consolidation',
  },
  'tui.memory.kbBuilt': {
    params: { chunks: 'number', backend: 'string', dataDir: 'string' },
    surface: 'tui',
    context: '/kb-index success receipt with chunk count, embedding backend and data directory',
  },
  'tui.memory.kbFailed': {
    params: { error: 'string' },
    surface: 'tui',
    context: '/kb-index error receipt when knowledge base assembly throws',
  },
  'tui.memory.kbIndexing': {
    params: { target: 'string' },
    surface: 'tui',
    context: '/kb-index progress notice with the resolved target directory',
  },
  'tui.memory.kbNotConfigured': {
    params: { missing: 'string' },
    surface: 'tui',
    context: '/kb-index receipt when embedding env is missing; missing is the prejoined env key list (join separator is language-specific)',
  },
  'tui.memory.listHeader': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/memory listing header with the record count',
  },
  'tui.memory.noneRemoved': {
    params: {},
    surface: 'tui',
    context: '/memory-rm receipt when the selection was cancelled or empty',
  },
  'tui.memory.removeFailedSuffix': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/memory-rm receipt suffix appended when some removals failed; count is the failure count',
  },
  'tui.memory.removed': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/memory-rm success receipt; count is the number of memories removed',
    plural: true,
  },
  'tui.memory.rmQuestion': {
    params: {},
    surface: 'tui',
    context: '/memory-rm selection card question for the non-filterable full list',
  },
  'tui.memory.rmQuestionFiltered': {
    params: {},
    surface: 'tui',
    context: '/memory-rm selection card question for the filterable large list',
  },
  'tui.memory.stateOff': {
    params: {},
    surface: 'tui',
    context: '/memory listing state line when persistent memory is off by configuration',
  },
  'tui.memory.stateOn': {
    params: {},
    surface: 'tui',
    context: '/memory listing state line when persistent memory is on by configuration',
  },
  'tui.memory.stateOverrideOff': {
    params: {},
    surface: 'tui',
    context: '/memory listing state line when a session-scoped override turned persistent memory off',
  },
  'tui.memory.stateOverrideOn': {
    params: {},
    surface: 'tui',
    context: '/memory listing state line when a session-scoped override turned persistent memory on',
  },
  'tui.memory.unknownCommand': {
    params: {},
    surface: 'tui',
    context: '/memory-add rejection when the command is invoked without content',
  },
  'tui.model.effortCleared': {
    params: {},
    surface: 'tui',
    context: '/model-effort receipt after clearing back to the adapter default',
  },
  'tui.model.effortQuestion': {
    params: { current: 'string' },
    surface: 'tui',
    context: '/model-effort card question with the current effort value',
  },
  'tui.model.effortQuestionDefault': {
    params: {},
    surface: 'tui',
    context: '/model-effort card question when no effort override is set',
  },
  'tui.model.effortSet': {
    params: { effort: 'string' },
    surface: 'tui',
    context: '/model-effort receipt with the resolved effort value',
  },
  'tui.model.effortUnchanged': {
    params: {},
    surface: 'tui',
    context: '/model-effort receipt when the card was dismissed',
  },
  'tui.model.currentOverrideBadge': {
    params: {},
    surface: 'tui',
    context: '/model-effort option badge marking the currently applied override',
  },
  'tui.model.currentTierBadge': {
    params: {},
    surface: 'tui',
    context: '/model-tier option badge marking the currently selected tier',
  },
  'tui.model.noSwitchable': {
    params: {},
    surface: 'tui',
    context: '/model receipt when settings.json has no providers array to switch between',
  },
  'tui.model.set': {
    params: { model: 'string' },
    surface: 'tui',
    context: '/model receipt with the newly selected model id',
  },
  'tui.model.switchQuestion': {
    params: { current: 'string' },
    surface: 'tui',
    context: '/model card question with the current model id',
  },
  'tui.model.switchQuestionFirst': {
    params: {},
    surface: 'tui',
    context: '/model card question when no model is explicitly selected yet',
  },
  'tui.model.tierQuestion': {
    params: { current: 'string' },
    surface: 'tui',
    context: '/model-tier card question with the current tier value',
  },
  'tui.model.tierQuestionDefault': {
    params: {},
    surface: 'tui',
    context: '/model-tier card question when no explicit tier is set',
  },
  'tui.model.tierSet': {
    params: { tier: 'string' },
    surface: 'tui',
    context: '/model-tier receipt with the newly selected tier',
  },
  'tui.model.tierUnchanged': {
    params: {},
    surface: 'tui',
    context: '/model-tier receipt when the card was dismissed',
  },
  'tui.model.unchanged': {
    params: {},
    surface: 'tui',
    context: '/model receipt when the card was dismissed',
  },
  'tui.plan.approved': {
    params: {},
    surface: 'tui',
    context: 'plan approval receipt telling the model to implement and maintain todos',
  },
  'tui.plan.cardTitle': {
    params: {},
    surface: 'tui',
    context: 'plan confirmation card header line',
  },
  'tui.plan.discarded': {
    params: {},
    surface: 'tui',
    context: 'plan discard receipt when the decision comes back empty',
  },
  'tui.plan.implEdits': {
    params: {},
    surface: 'tui',
    context: 'plan card keyline verb for implementing with workspace edits',
  },
  'tui.plan.implFull': {
    params: {},
    surface: 'tui',
    context: 'plan card keyline verb for implementing with full access',
  },
  'tui.plan.keylineThree': {
    params: { count: 'number' },
    surface: 'tui',
    context: 'plan card keyline in read-only/plan mode with the y/f/n/Esc key set; count is the step count',
  },
  'tui.plan.keylineTwo': {
    params: { count: 'number', impl: 'string' },
    surface: 'tui',
    context: 'plan card keyline in writable modes with the y/n/Esc key set; count is the step count, impl the localized implement verb',
  },
  'tui.plan.landedEdits': {
    params: {},
    surface: 'tui',
    context: 'receipt after the approved plan lands the workspace-edits mode',
  },
  'tui.plan.landedFull': {
    params: {},
    surface: 'tui',
    context: 'receipt after the approved plan lands the full-access mode',
  },
  'tui.plan.nameLine': {
    params: { name: 'string' },
    surface: 'tui',
    context: 'plan confirmation card line with the plan name',
  },
  'tui.plugins.disabled': {
    params: { id: 'string' },
    surface: 'tui',
    context: '/plugins disable receipt (writes are anchored to project settings)',
  },
  'tui.plugins.empty': {
    params: {},
    surface: 'tui',
    context: '/plugins listing empty state',
  },
  'tui.plugins.enabled': {
    params: { id: 'string' },
    surface: 'tui',
    context: '/plugins enable receipt (writes are anchored to project settings)',
  },
  'tui.plugins.listHeader': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/plugins listing header with the plugin count',
  },
  'tui.plugins.notFound': {
    params: { id: 'string' },
    surface: 'tui',
    context: '/plugins enable|disable receipt when the plugin id is not installed',
  },
  'tui.plugins.platformUnsupported': {
    params: {},
    surface: 'tui',
    context: '/plugins row tag for a plugin whose platform is unsupported',
  },
  'tui.plugins.usage': {
    params: {},
    surface: 'tui',
    context: '/plugins usage line for the enable|disable form',
  },
  'tui.provider.editHint': {
    params: {},
    surface: 'tui',
    context: '/providers listing trailing hint pointing at the CLI subcommands and $EDITOR settings.json',
  },
  'tui.provider.empty': {
    params: {},
    surface: 'tui',
    context: '/providers empty state pointing at the settings.json providers array and the CLI add command',
  },
  'tui.provider.keyMissing': {
    params: {},
    surface: 'tui',
    context: '/providers row key-status segment when no API key is configured',
  },
  'tui.provider.keyPresent': {
    params: {},
    surface: 'tui',
    context: '/providers row key-status segment when an API key is configured',
  },
  'tui.provider.listHeader': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/providers listing header with the provider count',
  },
  'tui.provider.modelsCount': {
    params: {},
    surface: 'tui',
    context: '/providers row unit word after the model count',
  },
  'tui.session.badJournalVersion': {
    params: {},
    surface: 'tui',
    context: 'restore error when the journal file version is unsupported',
  },
  'tui.session.branchFailed': {
    params: { error: 'string' },
    surface: 'tui',
    context: '/rewind|/fork error receipt when branching throws; error is prejoined by the caller',
  },
  'tui.session.btwNoJournal': {
    params: {},
    surface: 'tui',
    context: '/btw|/side rejection when there is no journaled session to fork from',
  },
  'tui.session.codeRestored': {
    params: { parts: 'string' },
    surface: 'tui',
    context: '/rewind receipt after code restore; parts is the prejoined restored/removed/skipped summary',
  },
  'tui.session.errorLine': {
    params: { body: 'string' },
    surface: 'tui',
    context: 'system line for an error entry shared by restore rebuild and live projection; body is the error text without the prefix',
  },
  'tui.session.forkCancelled': {
    params: {},
    surface: 'tui',
    context: '/fork receipt when the card was dismissed',
  },
  'tui.session.forkFailed': {
    params: { error: 'string' },
    surface: 'tui',
    context: '/btw|/side fork error receipt; error is prejoined by the caller',
  },
  'tui.session.forkParallelQuestion': {
    params: {},
    surface: 'tui',
    context: '/fork confirmation card question before forking from the chosen turn',
  },
  'tui.session.forked': {
    params: { turn: 'number' },
    surface: 'tui',
    context: '/fork receipt with the turn number the new session forked from',
  },
  'tui.session.forkQuestion': {
    params: {},
    surface: 'tui',
    context: '/fork anchor card question',
  },
  'tui.session.modelDrift': {
    params: { model: 'string' },
    surface: 'tui',
    context: 'restore warning when the saved model id is no longer present in settings.json providers',
  },
  'tui.session.noJournaledFork': {
    params: {},
    surface: 'tui',
    context: '/fork rejection when the current session has no journal to fork',
  },
  'tui.session.noJournaledRewind': {
    params: {},
    surface: 'tui',
    context: '/rewind rejection when the current session has no journal to rewind',
  },
  'tui.session.noSaved': {
    params: {},
    surface: 'tui',
    context: '/resume receipt when there are no saved sessions at all',
  },
  'tui.session.noSavedContinue': {
    params: {},
    surface: 'tui',
    context: '--continue receipt when there is nothing to continue; a fresh session starts',
  },
  'tui.session.noSuchSession': {
    params: { id: 'string' },
    surface: 'tui',
    context: '/resume|/unarchive receipt when the picked id does not resolve to a session',
  },
  'tui.session.noSuchTurn': {
    params: {},
    surface: 'tui',
    context: '/rewind|/fork receipt when the chosen turn number does not resolve to an anchor',
  },
  'tui.session.noTurnsFork': {
    params: {},
    surface: 'tui',
    context: '/fork rejection when the journal has no turns to fork',
  },
  'tui.session.noTurnsRewind': {
    params: {},
    surface: 'tui',
    context: '/rewind rejection when the journal has no turns to rewind',
  },
  'tui.session.noUserInput': {
    params: {},
    surface: 'tui',
    context: 'resume/unarchive option description fallback for sessions without a title or user input',
  },
  'tui.session.restoreOrForkQuestion': {
    params: {},
    surface: 'tui',
    context: '/resume second-stage card question after picking a session',
  },
  'tui.session.restored': {
    params: { id: 'string' },
    surface: 'tui',
    context: 'restore success receipt with the session id',
  },
  'tui.session.restoredTruncated': {
    params: { id: 'string' },
    surface: 'tui',
    context: 'restore receipt when the journal tail was truncated; restoration stopped at the last complete event',
  },
  'tui.session.restoreWhatQuestion': {
    params: {},
    surface: 'tui',
    context: '/rewind card question for choosing what to restore',
  },
  'tui.session.resumeCancelled': {
    params: {},
    surface: 'tui',
    context: '/resume receipt when the card was dismissed',
  },
  'tui.session.resumeQuestion': {
    params: {},
    surface: 'tui',
    context: '/resume card question for the non-filterable full list',
  },
  'tui.session.resumeQuestionFiltered': {
    params: {},
    surface: 'tui',
    context: '/resume card question for the filterable large list',
  },
  'tui.session.rewindCancelled': {
    params: {},
    surface: 'tui',
    context: '/rewind receipt when a card was dismissed',
  },
  'tui.session.rewound': {
    params: { turn: 'number' },
    surface: 'tui',
    context: '/rewind receipt with the turn number rewound to',
  },
  'tui.session.rewindQuestion': {
    params: {},
    surface: 'tui',
    context: '/rewind anchor card question',
  },
  'tui.session.sideFailed': {
    params: { error: 'string' },
    surface: 'tui',
    context: 'side-session error receipt; error is prejoined by the caller',
  },
  'tui.session.sideNoReply': {
    params: {},
    surface: 'tui',
    context: 'side-session receipt when the forked run returned no reply',
  },
  'tui.session.sideThinking': {
    params: {},
    surface: 'tui',
    context: 'side-session progress notice while the forked side chain is thinking',
  },
  'tui.session.unarchiveCancelled': {
    params: {},
    surface: 'tui',
    context: '/unarchive receipt when the card was dismissed',
  },
  'tui.session.unarchived': {
    params: { id: 'string' },
    surface: 'tui',
    context: '/unarchive success receipt with the session id',
  },
  'tui.session.unarchiveQuestion': {
    params: {},
    surface: 'tui',
    context: '/unarchive card question for picking an archived session',
  },
  'tui.swarm.usage': {
    params: {},
    surface: 'tui',
    context: '/swarm warn notice when the command is invoked without a task argument',
  },
  'tui.teams.empty': {
    params: {},
    surface: 'tui',
    context: '/teams listing empty state pointing at the two team.md locations and GUI management',
  },
  'tui.teams.listHeader': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/teams listing header with the team count',
  },
  'tui.teams.missingAgents': {
    params: { names: 'string' },
    surface: 'tui',
    context: '/teams listing warning under a team whose member ids are not registered; names is the prejoined id list',
  },
  'tui.teams.readOnlyHint': {
    params: {},
    surface: 'tui',
    context: '/teams receipt when invoked with arguments; edits live in GUI settings or the CLI catalog API',
  },
  'tui.teams.unknownRef': {
    params: { list: 'string' },
    surface: 'tui',
    context: 'aggregate hint for $/# references that match no registered agent or team; list is the prejoined token list',
  },
  'tui.teams.usage': {
    params: {},
    surface: 'tui',
    context: '/teams listing trailing hint for referencing a team via #<team-id> in a message',
  },
  'tui.approval.cardTitle': {
    params: {},
    surface: 'tui',
    context: 'approval card header word prefixed to the request id and kind',
  },
  'tui.approval.faKeyline': {
    params: {},
    surface: 'tui',
    context: 'full-access confirm card hint line with the y/n key set',
  },
  'tui.approval.faWarning': {
    params: {},
    surface: 'tui',
    context: 'full-access confirm card question spelling out the account-wide command risk',
  },
  'tui.approval.keyline': {
    params: {},
    surface: 'tui',
    context: 'approval card hint line with the y/a/n/Esc key set',
  },
  'tui.approval.localSuffix': {
    params: {},
    surface: 'tui',
    context: 'approval card title suffix marking a locally executed request',
  },
  'tui.approval.option.allowSession': {
    params: {},
    surface: 'tui',
    context: 'approval card second option label allowing the subject for the whole session',
  },
  'tui.approval.option.allowSessionHint': {
    params: {},
    surface: 'tui',
    context: 'approval card second option description; the same subject will not ask again',
  },
  'tui.approval.option.approveOnce': {
    params: {},
    surface: 'tui',
    context: 'approval card first option label approving only this action',
  },
  'tui.approval.option.approveOnceHint': {
    params: {},
    surface: 'tui',
    context: 'approval card first option description; scope is this action only',
  },
  'tui.approval.option.denyHint': {
    params: {},
    surface: 'tui',
    context: 'approval card third option description noting Esc denies too',
  },
  'tui.ask.hintCustom': {
    params: {},
    surface: 'tui',
    context: 'AskQuestion card hint in the free-form answer state',
  },
  'tui.ask.hintFilter': {
    params: {},
    surface: 'tui',
    context: 'AskQuestion card hint in the filterable options state',
  },
  'tui.ask.title': {
    params: {},
    surface: 'tui',
    context: 'AskQuestion card header word',
  },
  'tui.clipboard.noImage': {
    params: {},
    surface: 'tui',
    context: 'system line when Ctrl+V finds no image in the clipboard',
  },
  'tui.context.header': {
    params: { total: 'string', window: 'string', usedPct: 'string', free: 'string' },
    surface: 'tui',
    context: '/context report header line; totals are preformatted by the caller (locale-grouped digits, one-decimal percent)',
  },
  'tui.context.note.compacted': {
    params: { count: 'number', chainFrom: 'number' },
    surface: 'tui',
    context: '/context compacted-part note; count is the block count, chainFrom the folded chain-prefix steps',
  },
  'tui.context.note.lines': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/context instructions-part note; count is the instruction line count',
  },
  'tui.context.note.steps': {
    params: { count: 'number' },
    surface: 'tui',
    context: '/context chain-part note; count is the chain step count',
  },
  'tui.context.part.agents': {
    params: {},
    surface: 'tui',
    context: '/context row label for the sub-agents index segment',
  },
  'tui.context.part.chain': {
    params: {},
    surface: 'tui',
    context: '/context row label for the session chain segment',
  },
  'tui.context.part.compacted': {
    params: {},
    surface: 'tui',
    context: '/context row label for the compacted summary segment',
  },
  'tui.context.part.instructions': {
    params: {},
    surface: 'tui',
    context: '/context row label for the two-level AGENTS.md instructions segment',
  },
  'tui.context.part.memory': {
    params: {},
    surface: 'tui',
    context: '/context row label for the memory index segment',
  },
  'tui.context.part.skills': {
    params: {},
    surface: 'tui',
    context: '/context row label for the skills index segment',
  },
  'tui.context.part.stable': {
    params: {},
    surface: 'tui',
    context: '/context row label for the stable system prompt segment',
  },
  'tui.context.part.teams': {
    params: {},
    surface: 'tui',
    context: '/context row label for the agent teams index segment',
  },
  'tui.help.desc.add-dir': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /add-dir',
  },
  'tui.help.desc.add-host': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /add-host',
  },
  'tui.help.desc.agents': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /agents',
  },
  'tui.help.desc.archive': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /archive',
  },
  'tui.help.desc.btw': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /btw',
  },
  'tui.help.desc.compact': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /compact',
  },
  'tui.help.desc.context': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /context',
  },
  'tui.help.desc.delete': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /delete',
  },
  'tui.help.desc.fork': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /fork',
  },
  'tui.help.desc.goal': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /goal',
  },
  'tui.help.desc.help': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /help',
  },
  'tui.help.desc.init': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /init',
  },
  'tui.help.desc.kb-index': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /kb-index',
  },
  'tui.help.desc.mcp': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /mcp',
  },
  'tui.help.desc.memory': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /memory',
  },
  'tui.help.desc.memory-add': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /memory-add',
  },
  'tui.help.desc.memory-gc': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /memory-gc',
  },
  'tui.help.desc.memory-off': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /memory-off',
  },
  'tui.help.desc.memory-on': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /memory-on',
  },
  'tui.help.desc.memory-rm': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /memory-rm',
  },
  'tui.help.desc.model': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /model',
  },
  'tui.help.desc.model-effort': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /model-effort',
  },
  'tui.help.desc.model-tier': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /model-tier',
  },
  'tui.help.desc.new': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /new',
  },
  'tui.help.desc.plan': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /plan',
  },
  'tui.help.desc.plugins': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /plugins',
  },
  'tui.help.desc.providers': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /providers',
  },
  'tui.help.desc.resume': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /resume',
  },
  'tui.help.desc.rewind': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /rewind',
  },
  'tui.help.desc.side': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /side',
  },
  'tui.help.desc.skill': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /skill',
  },
  'tui.help.desc.status': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /status',
  },
  'tui.help.desc.tasks': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /tasks',
  },
  'tui.help.desc.teams': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /teams',
  },
  'tui.help.desc.terminal-setup': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /terminal-setup',
  },
  'tui.help.desc.unarchive': {
    params: {},
    surface: 'tui',
    context: 'slash menu description for /unarchive',
  },
  'tui.help.header': {
    params: {},
    surface: 'tui',
    context: '/help listing header word',
  },
  'tui.help.line.add-dir': {
    params: {},
    surface: 'tui',
    context: '/help line for /add-dir; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.add-host': {
    params: {},
    surface: 'tui',
    context: '/help line for /add-host; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.agents': {
    params: {},
    surface: 'tui',
    context: '/help line for /agents; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.archive': {
    params: {},
    surface: 'tui',
    context: '/help line for /archive; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.btw': {
    params: {},
    surface: 'tui',
    context: '/help line for /btw; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.compact': {
    params: {},
    surface: 'tui',
    context: '/help line for /compact; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.context': {
    params: {},
    surface: 'tui',
    context: '/help line for /context; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.delete': {
    params: {},
    surface: 'tui',
    context: '/help line for /delete; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.fork': {
    params: {},
    surface: 'tui',
    context: '/help line for /fork; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.goal': {
    params: {},
    surface: 'tui',
    context: '/help line for /goal; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.help': {
    params: {},
    surface: 'tui',
    context: '/help line for /help; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.init': {
    params: {},
    surface: 'tui',
    context: '/help line for /init; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.kb-index': {
    params: {},
    surface: 'tui',
    context: '/help line for /kb-index; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.mcp': {
    params: {},
    surface: 'tui',
    context: '/help line for /mcp; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.memory': {
    params: {},
    surface: 'tui',
    context: '/help line for /memory; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.memory-add': {
    params: {},
    surface: 'tui',
    context: '/help line for /memory-add; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.memory-gc': {
    params: {},
    surface: 'tui',
    context: '/help line for /memory-gc; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.memory-off': {
    params: {},
    surface: 'tui',
    context: '/help line for /memory-off; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.memory-on': {
    params: {},
    surface: 'tui',
    context: '/help line for /memory-on; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.memory-rm': {
    params: {},
    surface: 'tui',
    context: '/help line for /memory-rm; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.model': {
    params: {},
    surface: 'tui',
    context: '/help line for /model; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.model-effort': {
    params: {},
    surface: 'tui',
    context: '/help line for /model-effort; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.model-tier': {
    params: {},
    surface: 'tui',
    context: '/help line for /model-tier; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.new': {
    params: {},
    surface: 'tui',
    context: '/help line for /new; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.plan': {
    params: {},
    surface: 'tui',
    context: '/help line for /plan; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.plugins': {
    params: {},
    surface: 'tui',
    context: '/help line for /plugins; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.providers': {
    params: {},
    surface: 'tui',
    context: '/help line for /providers; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.resume': {
    params: {},
    surface: 'tui',
    context: '/help line for /resume; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.rewind': {
    params: {},
    surface: 'tui',
    context: '/help line for /rewind; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.side': {
    params: {},
    surface: 'tui',
    context: '/help line for /side; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.skill': {
    params: {},
    surface: 'tui',
    context: '/help line for /skill; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.status': {
    params: {},
    surface: 'tui',
    context: '/help line for /status; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.terminal-setup': {
    params: {},
    surface: 'tui',
    context: '/help line for /terminal-setup; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.tasks': {
    params: {},
    surface: 'tui',
    context: '/help line for /tasks; leading spaces carry the column alignment verbatim',
  },
  'tui.help.line.teams': {
    params: {},
    surface: 'tui',
    context: '/help line for /teams; leading spaces carry the column alignment verbatim',
  },
  'tui.hints.complete': {
    params: {},
    surface: 'tui',
    context: 'slash menu key hint action for Tab completion',
  },
  'tui.hints.delete': {
    params: {},
    surface: 'tui',
    context: 'queue panel key hint action for D delete',
  },
  'tui.hints.detail': {
    params: {},
    surface: 'tui',
    context: 'running key hint action for Ctrl+O latest-turn detail',
  },
  'tui.hints.edit': {
    params: {},
    surface: 'tui',
    context: 'queue panel key hint action for E edit; also the inline draft line label when editing',
  },
  'tui.hints.exit': {
    params: {},
    surface: 'tui',
    context: 'modal view key hint action for Esc exit',
  },
  'tui.hints.history': {
    params: {},
    surface: 'tui',
    context: 'idle key hint action for up-arrow input history',
  },
  'tui.hints.insert': {
    params: {},
    surface: 'tui',
    context: 'queue panel key hint action for I insert; also the inline draft line label when inserting',
  },
  'tui.hints.inspect': {
    params: {},
    surface: 'tui',
    context: 'browse key hint action for Enter inspect',
  },
  'tui.hints.keepRunning': {
    params: {},
    surface: 'tui',
    context: 'pause confirm card key hint action for Esc keep running',
  },
  'tui.hints.move': {
    params: {},
    surface: 'tui',
    context: 'list key hint action for up/down cursor move',
  },
  'tui.hints.newline': {
    params: {},
    surface: 'tui',
    context: 'input key hint action for Shift+Enter newline',
  },
  'tui.hints.pasteImage': {
    params: {},
    surface: 'tui',
    context: 'input key hint action for Ctrl+V clipboard image paste',
  },
  'tui.hints.pause': {
    params: {},
    surface: 'tui',
    context: 'running key hint action for Ctrl+C two-step pause',
  },
  'tui.hints.pressAgain': {
    params: {},
    surface: 'tui',
    context: 'pause confirm card key name for the second Ctrl+C',
  },
  'tui.hints.reorder': {
    params: {},
    surface: 'tui',
    context: 'queue panel key hint action for Ctrl+up/down reorder',
  },
  'tui.hints.sendNow': {
    params: {},
    surface: 'tui',
    context: 'queue panel key hint action for N send now',
  },
  'tui.hints.stop': {
    params: {},
    surface: 'tui',
    context: 'live inspector key hint action for Ctrl+C stop this subagent',
  },
  'tui.hints.stopSubagent': {
    params: {},
    surface: 'tui',
    context: 'pause confirm card key hint action in the live inspector; scope is this subagent only',
  },
  'tui.hints.subagents': {
    params: {},
    surface: 'tui',
    context: 'key hint action for Ctrl+B subagent browse',
  },
  'tui.hints.tasks': {
    params: {},
    surface: 'tui',
    context: 'key hint action for Ctrl+T task board',
  },
  'tui.hints.timeline': {
    params: {},
    surface: 'tui',
    context: 'inspector key hint action for Tab timeline expand',
  },
  'tui.hints.toFront': {
    params: {},
    surface: 'tui',
    context: 'queue panel key hint action for F move to front',
  },
  'tui.hints.todo': {
    params: {},
    surface: 'tui',
    context: 'running key hint action for Tab todo toggle',
  },
  'tui.hints.queued': {
    params: {},
    surface: 'tui',
    context: 'key hint action for Ctrl+Q queue panel',
  },
  'tui.input.placeholder.approval': {
    params: {},
    surface: 'tui',
    context: 'input placeholder while an approval card waits',
  },
  'tui.input.placeholder.default': {
    params: {},
    surface: 'tui',
    context: 'input placeholder in the idle default state',
  },
  'tui.input.placeholder.error': {
    params: {},
    surface: 'tui',
    context: 'input placeholder after a failed task',
  },
  'tui.input.placeholder.plan': {
    params: {},
    surface: 'tui',
    context: 'input placeholder while a plan card waits',
  },
  'tui.input.placeholder.planArmed': {
    params: {},
    surface: 'tui',
    context: 'input placeholder while plan mode is armed',
  },
  'tui.input.placeholder.question': {
    params: {},
    surface: 'tui',
    context: 'input placeholder while a question card waits',
  },
  'tui.input.placeholder.running': {
    params: {},
    surface: 'tui',
    context: 'input placeholder while a task runs and submissions queue',
  },
  'tui.menu.moreRows': {
    params: { count: 'number' },
    surface: 'tui',
    context: 'slash menu overflow line; count is the number of entries below the visible window',
  },
  'tui.plan.confirmKeyline': {
    params: {},
    surface: 'tui',
    context: 'plan confirm card hint line with the y/f/n/Esc key set',
  },
  'tui.plan.confirmQuestion': {
    params: {},
    surface: 'tui',
    context: 'plan confirm card question',
  },
  'tui.plan.option.implEdits': {
    params: {},
    surface: 'tui',
    context: 'plan confirm card option label for implementing with workspace edits',
  },
  'tui.plan.option.implEditsHint': {
    params: {},
    surface: 'tui',
    context: 'plan confirm card option description; lands acceptEdits and runs the steps (default)',
  },
  'tui.plan.option.implFull': {
    params: {},
    surface: 'tui',
    context: 'plan confirm card option label for implementing with full access',
  },
  'tui.plan.option.implFullHint': {
    params: {},
    surface: 'tui',
    context: 'plan confirm card option description; lands full-access and runs the steps',
  },
  'tui.plan.option.replan': {
    params: {},
    surface: 'tui',
    context: 'plan confirm card option label for re-planning with feedback',
  },
  'tui.plan.option.replanHint': {
    params: {},
    surface: 'tui',
    context: 'plan confirm card option description; typing revises, Esc discards the round',
  },
  'tui.skills.shadowedBy': {
    params: { by: 'string' },
    surface: 'tui',
    context: 'slash menu skill row annotation naming the shadowing source id',
  },
  'tui.skills.sourceLabel': {
    params: { source: 'string' },
    surface: 'tui',
    context: 'slash menu skill row annotation naming the skill source; source is the source id',
  },
  'tui.stats.baseLine': {
    params: { line: 'string' },
    surface: 'tui',
    context: 'task closing stats line without a subagent segment; line is the prejoined duration/steps/tokens body',
  },
  'tui.stats.withSubagents': {
    params: { line: 'string', child: 'string' },
    surface: 'tui',
    context: 'task closing stats line suffix; line is the prejoined body, child the formatted subagent token total',
  },
  'tui.status.state.awaitingApproval': {
    params: {},
    surface: 'tui',
    context: 'status bar state word while an approval card waits',
  },
  'tui.status.state.awaitingPlan': {
    params: {},
    surface: 'tui',
    context: 'status bar state word while a plan card waits',
  },
  'tui.status.state.awaitingQuestion': {
    params: {},
    surface: 'tui',
    context: 'status bar state word while a question card waits',
  },
  'tui.status.state.error': {
    params: {},
    surface: 'tui',
    context: 'status bar state word after a failed task',
  },
  'tui.status.state.idle': {
    params: {},
    surface: 'tui',
    context: 'status bar state word when idle',
  },
  'tui.status.state.running': {
    params: {},
    surface: 'tui',
    context: 'status bar state word while a task runs',
  },
  'tui.stopReason.budget': {
    params: {},
    surface: 'tui',
    context: 'incomplete-stop line when the token budget ran out and the run is resumable',
  },
  'tui.stopReason.deadline': {
    params: {},
    surface: 'tui',
    context: 'incomplete-stop line when the submission time limit was reached',
  },
  'tui.stopReason.maxSteps': {
    params: {},
    surface: 'tui',
    context: 'incomplete-stop line when the step cap was reached',
  },
  'tui.stopReason.unknown': {
    params: { reason: 'string' },
    surface: 'tui',
    context: 'incomplete-stop fallback line for an unrecognized stop reason; reason is the raw enum value',
  },
  // ===== 批C：session.ts 余量 + 组件长尾（值与被迁 t() 调用逐字同源） =====
  'tui.addDir.missingArg': {
    params: {},
    surface: 'tui',
    context: '/add-dir guard notice when no directory path argument is given',
  },
  'tui.addDir.added': {
    params: { message: 'string' },
    surface: 'tui',
    context: '/add-dir success receipt; message is the harness Result message',
  },
  'tui.addDir.failed': {
    params: { message: 'string' },
    surface: 'tui',
    context: '/add-dir failure receipt; message is the harness Result error message',
  },
  'tui.addHost.missingArg': {
    params: {},
    surface: 'tui',
    context: '/add-host guard notice when no host name argument is given',
  },
  'tui.addHost.added': {
    params: { message: 'string' },
    surface: 'tui',
    context: '/add-host success receipt; message is the harness Result message',
  },
  'tui.addHost.failed': {
    params: { message: 'string' },
    surface: 'tui',
    context: '/add-host failure receipt; message is the harness Result error message',
  },
  'tui.banner.modelNotSet': {
    params: {},
    surface: 'tui',
    context: 'startup banner fallback shown in place of the model name when none is configured',
  },
  'tui.board.empty': {
    params: {},
    surface: 'tui',
    context: 'BoardList dim hint rendered when agent teams are empty, pointing at the Ctrl+T toggle',
  },
  'tui.browse.running': {
    params: {},
    surface: 'tui',
    context: 'BrowseList inline state word appended to a row label while its task runs',
  },
  'tui.btw.usage': {
    params: {},
    surface: 'tui',
    context: '/btw usage guard notice when the question argument is missing',
  },
  'tui.cache.roundFirstMiss': {
    params: {},
    surface: 'tui',
    context: 'warn notice pushed when a round starts with zero cached tokens, hinting at an expired endpoint cache',
  },
  'tui.childInspector.subagent': {
    params: {},
    surface: 'tui',
    context: 'ChildInspector card head badge word marking the entry as a subagent',
  },
  'tui.childInspector.done': {
    params: {},
    surface: 'tui',
    context: 'ChildInspector card tail state word appended when the subagent finished',
  },
  'tui.childPanel.delegatedPrompt': {
    params: {},
    surface: 'tui',
    context: 'archived spawn row detail lead word introducing the delegated prompt line',
  },
  'tui.delete.done': {
    params: {},
    surface: 'tui',
    context: '/delete success receipt after purging the session and starting a new one',
  },
  'tui.entry.resumeContinueExclusive': {
    params: {},
    surface: 'tui',
    context: 'startup argument error thrown when --resume and --continue are both given',
  },
  'tui.goal.banner': {
    params: { goal: 'string' },
    surface: 'tui',
    context: 'notice echoing the /goal goal text when the verify-fix loop starts',
  },
  'tui.goal.done': {
    params: { iterations: 'number', tokensUsed: 'number' },
    surface: 'tui',
    context: '/goal done receipt head line with iteration count and tokens used',
  },
  'tui.goal.incomplete': {
    params: { status: 'string' },
    surface: 'tui',
    context: '/goal incomplete receipt head line; status is the raw run status; a trailing " — {error}" literal is appended at the call site when an error exists',
  },
  'tui.goal.resumeHint': {
    params: {},
    surface: 'tui',
    context: 'hint appended to a paused /goal receipt telling the user to rerun /goal',
  },
  'tui.goal.usage': {
    params: {},
    surface: 'tui',
    context: '/goal usage guard notice shown when no goal text follows the command',
  },
  'tui.init.analyzingUpdate': {
    params: {},
    surface: 'tui',
    context: '/init start notice when AGENTS.md already exists and will be updated',
  },
  'tui.init.analyzingCreate': {
    params: {},
    surface: 'tui',
    context: '/init start notice when AGENTS.md does not exist and will be generated',
  },
  'tui.init.writtenUpdate': {
    params: {},
    surface: 'tui',
    context: '/init success receipt when an existing AGENTS.md was updated and reloaded',
  },
  'tui.init.writtenCreate': {
    params: {},
    surface: 'tui',
    context: '/init success receipt when a new AGENTS.md was created and loaded',
  },
  'tui.init.notWritten': {
    params: {},
    surface: 'tui',
    context: '/init failure receipt when AGENTS.md was not written and the command can be rerun',
  },
  'tui.memory.sessionOn': {
    params: {},
    surface: 'tui',
    context: '/memory-on receipt when the session-scoped persistent-memory override is enabled',
  },
  'tui.memory.sessionOff': {
    params: {},
    surface: 'tui',
    context: '/memory-off receipt when the session-scoped persistent-memory override is disabled',
  },
  'tui.page.indicator': {
    params: { page: 'number', pages: 'number', cursor: 'number', total: 'number' },
    surface: 'tui',
    context: 'shared dim pagination indicator (page x/y · cursor/total) used by OptionSelector, BrowseList, BoardList and QueuePanel',
  },
  // ===== 批H：QueuePanel 残量显示面收口 =====
  'tui.queue.empty': {
    params: {},
    surface: 'tui',
    context: 'QueuePanel empty state dim hint when the steer queue has no entries',
  },
  'tui.queue.injectTag': {
    params: {},
    surface: 'tui',
    context: 'QueuePanel row marker prefix for entries flagged to be injected at the front (trailing space is verbatim)',
  },
  'tui.queue.paused': {
    params: {},
    surface: 'tui',
    context: 'QueuePanel header suffix shown while queue auto-send is paused (leading space is verbatim)',
  },
  'tui.queue.title': {
    params: {},
    surface: 'tui',
    context: 'QueuePanel header title before the item count',
  },
  'tui.plan.feedbackTextOnly': {
    params: {},
    surface: 'tui',
    context: 'notice when images submitted alongside plan feedback are ignored (feedback is text-only)',
  },
  'tui.plan.on': {
    params: {},
    surface: 'tui',
    context: 'notice confirming plan mode was armed; submissions will be planned first',
  },
  'tui.selector.hint': {
    params: {},
    surface: 'tui',
    context: 'OptionSelector default dim keybinding hint line (move/select/submit/cancel)',
  },
  'tui.selfcheck.tuiRow': {
    params: { messages: 'number', reply: 'string', thinking: 'number' },
    surface: 'tui',
    context: 'selfcheck stdout row reporting the TUI streaming smoke result (message count, reply text, thinking folds)',
  },
  'tui.session.waitIdleTimeout': {
    params: {},
    surface: 'tui',
    context: 'error thrown by waitIdle when the session does not settle before the deadline',
  },
  'tui.session.mcpWarning': {
    params: { warning: 'string' },
    surface: 'tui',
    context: 'warn notice per MCP server degradation warning at task start',
  },
  'tui.session.errorNotice': {
    params: { message: 'string' },
    surface: 'tui',
    context: 'error notice head for a task-flow exception; message is the thrown error message',
  },
  'tui.session.softReset': {
    params: {},
    surface: 'tui',
    context: 'soft reset receipt listing what was cleared and what was kept',
  },
  'tui.session.tasksEmpty': {
    params: {},
    surface: 'tui',
    context: '/tasks receipt when no background tasks exist',
  },
  'tui.session.tasksListing': {
    params: { rows: 'string' },
    surface: 'tui',
    context: '/tasks receipt body; rows is the prejoined tab-separated task table',
  },
  'tui.session.wokenByTask': {
    params: { name: 'string' },
    surface: 'tui',
    context: 'Spinner wake prefix when the waking background task has a known name',
  },
  'tui.session.wokenByTaskUnnamed': {
    params: {},
    surface: 'tui',
    context: 'Spinner wake prefix when no waking background task has a name',
  },
  'tui.skills.none': {
    params: {},
    surface: 'tui',
    context: '/skill guard notice when no skills are discoverable, pointing at the SKILL.md layout',
  },
  'tui.skills.insertQuestion': {
    params: {},
    surface: 'tui',
    context: '/skill selection card question asking which skill reference to insert',
  },
  'tui.spinner.awaitingApproval': {
    params: {},
    surface: 'tui',
    context: 'Spinner phase word while a tool call awaits approval',
  },
  'tui.spinner.reconnecting': {
    params: { attempt: 'number', max: 'number' },
    surface: 'tui',
    context: 'Spinner line during endpoint reconnect showing attempt x/y',
  },
  'tui.terminal.settingsNotFound': {
    params: {},
    surface: 'tui',
    context: '/terminal-setup warn notice when no Windows Terminal settings.json exists, with the VSCode keybinding JSON inline',
  },
  'tui.terminal.header': {
    params: {},
    surface: 'tui',
    context: '/terminal-setup receipt header line',
  },
  'tui.terminal.failed': {
    params: { path: 'string', message: 'string' },
    surface: 'tui',
    context: '/terminal-setup per-candidate failure line; message is the write error',
  },
  'tui.terminal.changed': {
    params: { path: 'string', backup: 'string' },
    surface: 'tui',
    context: '/terminal-setup per-candidate changed line with the backup path and a restart note',
  },
  'tui.terminal.unchanged': {
    params: { path: 'string' },
    surface: 'tui',
    context: '/terminal-setup per-candidate already-configured line',
  },
  'tui.todo.progressArrow': {
    params: { done: 'number', total: 'number' },
    surface: 'tui',
    context: 'TodoList dim header prefix with done/total counts and the pending arrow',
  },
  'tui.todo.progress': {
    params: { done: 'number', total: 'number' },
    surface: 'tui',
    context: 'TodoList dim trailing counter with done/total counts',
  },
  'tui.toolVerbs.allRunning': {
    params: {},
    surface: 'tui',
    context: 'task_wait target fallback word when no explicit task ids are given',
  },
});
