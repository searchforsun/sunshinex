import { defineMessages } from '../define';

/**
 * TUI 交互面域（P4c 批A 命令回执面为主）。键族 `tui.<主体>.<角色>`：
 * - tui.common.*　批内多文件共用词（busy 守卫/shadowed/warning 行/徽标词）
 * - tui.catalog.*　catalog 命令族共件（commands-common 读/写遏制错误行，名词经参数注入；
 * 　　noun.* 五键在调用点以裸键字面量（NOUN 常量）传入 readListing/runCatalogWriteTui，
 * 　　不落 msg('键') 字面量形态——generator 的 unused 参照扫描（REF_RE 只认 msg/describe 直参）
 * 　　对这五键误报 unused（migration backlog），消费真源=各 commands-*.ts 的 NOUN 常量，勿按 unused 清键
 * - tui.memory/session/model/mcp/provider/teams/agents/plugins/plan/interrupt.*
 * 　各斜杠命令族回执、选择卡问句与状态行；值与被迁 t() 调用逐字同源。
 */
export const tuiMessages = defineMessages({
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
  'tui.memory.kbNotDir': {
    params: { dir: 'string' },
    surface: 'tui',
    context: '/kb-index error receipt when the target is not a directory',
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
    context: 'rebuild system line for an error entry; body is the error text without the prefix',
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
});
