import type { MessageKey } from '../messages';
import type { MessageTable } from '../types';

const en = {
  'agent.action.filterExecutors': 'Filter executors',
  'agent.action.newAgent': 'New agent',
  'agent.action.searchAgents': 'Search agents',
  'agent.aria.delete': 'Delete {name}',
  'agent.aria.edit': 'Edit {name}',
  'agent.aria.enable': 'Enable {name}',
  'agent.field.customAgents': 'Custom agents',
  'agent.field.defaultModel': 'Default model',
  'agent.field.defaultReasoningLevel': 'Default reasoning level',
  'agent.field.executor': 'Executor',
  'agent.field.executorDefault': 'Default (built-in agent)',
  'agent.field.id': 'Id',
  'agent.field.instructions': 'Instructions',
  'agent.field.presetAgents': 'Preset agents',
  'agent.hint.bodyLoadFailed': 'Failed to load full body; fell back to preview: {error}',
  'agent.hint.bodyTruncated':
    'Body may exceed {cap} chars and was preview-truncated — rewrite the full body before saving, or edit agents/{id}/agent.md directly',
  'agent.hint.descriptionPlaceholder': 'One-line role for the model to pick this agent',
  'agent.hint.executorDefault': 'Runs in this harness with the model below',
  'agent.hint.idFormat': 'id must match /^[A-Za-z0-9][A-Za-z0-9_-]*$/ (used as directory name)',
  'agent.hint.instructionsPlaceholder': 'Role, responsibilities and working style',
  'agent.hint.nameRequired': 'name is required (first frontmatter key)',
  'agent.hint.switchToGlobalToEdit': 'Switch to Global scope to edit',
  'agent.scope.global': 'Global',
  'agent.scope.project': 'Project',
  'agent.status.loading': 'Loading agents…',
  'agent.status.noCustom': 'No custom agents.',
  'agent.status.noPresetMatch': 'No preset agents match.',
  'agent.status.shadowedByProject': 'Shadowed by project',
  'approval.action.allow': 'Allow',
  'approval.action.alwaysAllow': 'Always allow',
  'approval.action.approve': 'Approve',
  'approval.action.ask': 'Ask',
  'approval.action.deny': 'Deny',
  'approval.status.pendingApproval': 'Pending approval',
  'approval.status.pendingConfirmation': 'Pending confirmation',
  'cli.error.invalidFlag': 'Invalid flag value: {keys}. Run sunshinex help for usage.',
  'cli.usage.text': `SunshineX CLI
  sunshinex                               enter the interactive session terminal in the current workspace (default)
  sunshinex [dir]                         start in the given directory (path-form arg: /abs, ./x, ../x, a/b; or --workdir=<dir>)
  sunshinex help                          show this usage (--help / -h)
  sunshinex selfcheck                     skeleton self-check (perception/tools/security/context/Loop/Graph)
  sunshinex run <dir> --goal="..."        run the standard verify-fix loop (exit code 1 unless done)
  sunshinex pipeline <dir> --goal="..." [--yes]
                                          five-node pipeline with gate approvals (--yes auto-approves)
  sunshinex serve [dir] [--port=N] [--token=T]
                                          GUI daemon (HTTP control + WS events)
  sunshinex skills list [--scope=all|project|global] [--json]
                                          list skills along the source chain (project/user/learned/plugin, shadow marks)
  sunshinex skills install <git-url | owner/repo | local-dir> [--as <plugin-id>] [--force] [--json]
                                          install skills into the global skills root (~/.sunshinex/skills); --as <plugin-id> installs the whole directory as a plugin
  sunshinex skills remove <plugin-id> [--json]
                                          remove an installed skill plugin (readback-guarded)
  sunshinex kb-index [dir]                build the knowledge-base index for md/txt files (billed embedding; kb_search source)
  sunshinex plugins list [--root <abs>] [--json] | validate <dir> [--json] | install <dir> [--as <id>] [--force] [--json] | enable|disable <id> [--scope=global|project] [--json]
                                          list installed plugins / validate or install a plugin directory / toggle plugin enabled state
  sunshinex agents list|add|remove|enable|disable [--scope=global|project] [--root <dir>] [--json]
                                          manage the agent catalog (add <id> --name=<n> [--description=<d>] [--memory] [--isolation=worktree] [--executor=external:<agent-id>] [--model=<m>] [--effort=<e>] [--enabled|--disabled] [--body-file=<path>] | --spec-file=<abs>)
  sunshinex settings get <key> | set <key> <value> [--scope=global|project]
                                          read or write a semantic settings key (unknown keys fail with exit 1)
  sunshinex prompts list [--scope=all|global|project] [--root <dir>] [--json]
  sunshinex prompts get <slot> | set <slot> (--content-file=<path> | --spec-file=<abs>) [--mode=append|replace] | delete <slot> [--scope=global|project] [--root <dir>] [--json]
                                          manage prompt policy slot overrides (seven fixed slots; delete restores the builtin default)
  sunshinex rules get [--json] | set (--file=<path> | --spec-file=<abs>) [--json]
                                          read or write the global AGENTS.md rules file
  sunshinex teams list|add|remove|enable|disable [--scope=global|project] [--root <dir>] [--json]
                                          manage the agent team catalog (default scope global; add <id> --name=<n> [--description=<d>] [--version=<v>] [--members=a,b] [--lead=<id>] [--body-file=<path>] | --spec-file=<abs>)
  sunshinex voice-models list|add|update|remove|enable|disable|test [--scope=global|project] [--root <dir>] [--json]
                                          manage voice models (default scope global; add|update <name> --base-url=<u> --model=<m> [--mode=stream|batch] [--api-key=<k>] [--params-file=<json>] [--enabled] | --spec-file=<abs>; test probes compatibility)
  sunshinex external-agents list|add|update|remove|enable|disable|test [--json]
                                          manage external coding agents (global only; add|update <id> --preset=<p> | --command=<cmd> [--arg=<a>] [--env=K=V] [--dialect=<d>] [--approval=ask|deny|allow] [--probe-arg=<a>] | --spec-file=<abs>; test probes installation)
  sunshinex paths [--json]                print config/spec/skills/plugins dirs and daemon discovery status
  sunshinex i18n [--keys=<key,key,...>] [--labels=<en,en,...>] [--json]
                                          look up current-language UI text and descriptions (--keys: semantic catalog; --labels: legacy UI labels)
  sunshinex expose status [--json] | config (--host=<domain> --token=<token|install command> | --clear) [--json] | enable [--start] [--json] | disable [--json] | start [--json] | stop [--json] | refresh [--json]
                                          manage the remote-access tunnel via the running daemon (tokens are never printed)
  sunshinex mcp list|add|remove|enable|disable|test|approve|deny [--scope=global|project] [--root <dir>] [--json]
                                          manage the MCP server catalog (add <name> --command=<cmd> [--arg=a] [--env=K=V] [--disabled-tool=<t>] | --url=<u> [--header=K:V] [--disabled-tool=<t>] | --spec-file=<abs>; project .sunshinex/mcp.json or global ~/.sunshinex/mcp.json)
  sunshinex providers list|add|set|remove|key|test|model ... [--scope=global|project] [--root <dir>] [--json]
                                          manage model providers (add <name> --base-url=<u> --models=m1,m2,... [--api-key=<k>] [--context-window=<n>] [--reasoning-effort=<e>] [--supports-images] | --spec-file=<abs> [--consume-spec]; set <name> incremental; model add <provider> <model> [--display-name=<n>] [--context-window=<n>] [--max-output-tokens=<n>] [--supports-images] [--supports-video] [--reasoning-effort=<e>] [--tier=small|medium|large] [--params-file=<json>]; model remove|move <provider> <model> [--direction=up|down]; model test <provider> <model> [--json]; key <name> prompts hidden input; test <name> probes <baseUrl>/models; list --json prints {providers, choices})
  sunshinex channels list [--json] | add --platform=feishu|telegram [--name=<n>] [--secret=<s>] [--app-id=<id>] [--root=auto|<root>] [--mode=read-only|acceptEdits|full-access] [--model=<m>] [--effort=<e>] [--allow=first-user|list|all] [--allow-user-id=<u>]... [--allow-chat-id=<c>]... [--session-kind=sunx] [--charter-file=<path>] [--commands=<csv>] | --spec-file=<abs> [--consume-spec] [--json]
  sunshinex channels update <id> (channel flags | --spec-file=<abs>) [--json] | remove <id> [--json] | test <id> [--json] | permissions <id> [--json]
  sunshinex channels quick-create begin [--spec-file=<abs>] [--json] | finish <deviceCode> [--spec-file=<abs> | channel flags] [--timeout=<sec>] [--interval=<sec>] [--json]
                                          manage channels via the running daemon (identity dedupe; quick-create runs the Feishu device flow)
  sunshinex sunx list [--json] | create --name=<n> [--root=default|<abs>|ssh://...] [--group=<id|name>] [--charter-file=<path>] [--model=<id>] [--effort=<e>] [--mode=read-only|acceptEdits|full-access] [--json] | show <id|title> [--json] | update <id|title> [--name=<n>] [--group=<id|name>] [--charter-file=<path>] [--model=<id|default>] [--effort=<e|default>] [--mode=read-only|acceptEdits|full-access] [--json] | groups list|create <name>|rename <id> <name> [--json] | templates list [--json]
                                          manage Sunx sessions, groups and charter templates via the running daemon (show/update read and edit an existing Sunx; root is fixed after creation)
  sunshinex projects list [--json] | add (--path=<abs> | --remote-host=<host-id> --path=<abs>) [--name=<display>] [--json] | rename <slug> --name=<display> [--json] | refs <slug> [--json] | delete <slug> [--json]
                                          manage project workspaces via the running daemon (add registers a local or remote directory; rename changes the display name; refs lists blocking sessions/channels; delete removes app data for the project without touching its source folder)
  sunshinex remote-hosts list [--json] | add --host=<host> [--username=<u>] [--name=<n>] [--port=<n>] --auth=agent|key|password [--key-path=<path>] [--key-passphrase=<p>] [--password=<p>] [--test] [--json] | update <id> [host flags] [--test] [--json] | remove <id> [--json] | test <id> [--json]
                                          manage remote SSH hosts via the running daemon (credentials are never printed)
  flags:
  --mode=read-only|acceptEdits|full-access
                                          permission mode (default acceptEdits)
  --manual / --mode=acceptEdits           serve, preselected session uses acceptEdits permission mode (approvals/asks via GUI)
  --language={languages}                        UI language (default en)
  --version                               print CLI version and exit
  --model=openai|scripted|stub            model backend (default openai)
  --tier=small|medium|large               model tier (user-level, session-constant)
  --effort=none|minimal|low|medium|high|xhigh|max
                                          reasoning effort (request-level)
  --continue                              TUI, resume latest session
  --resume                                TUI, open the session picker to resume
  --worktree[=<name>]                     TUI or run, launch in an isolated git worktree
  --workdir=<dir>                         workspace directory
  --add-dir=<dir>                         extend trusted dirs (repeatable)
  unrecognized bare words exit with an error; run sunshinex help for usage`,
  'common.action.add': 'Add',
  'common.action.back': 'Back',
  'common.action.cancel': 'Cancel',
  'common.action.clear': 'Clear',
  'common.action.close': 'Close',
  'common.action.configure': 'Configure',
  'common.action.copy': 'Copy',
  'common.action.create': 'Create',
  'common.action.delete': 'Delete',
  'common.action.disable': 'Disable',
  'common.action.done': 'Done',
  'common.action.edit': 'Edit',
  'common.action.enable': 'Enable',
  'common.action.filter': 'Filter',
  'common.action.hide': 'Hide',
  'common.action.new': 'New',
  'common.action.next': 'Next',
  'common.action.open': 'Open',
  'common.action.refresh': 'Refresh',
  'common.action.reload': 'Reload',
  'common.action.remove': 'Remove',
  'common.action.reset': 'Reset',
  'common.action.restoreDefault': 'Restore default',
  'common.action.retry': 'Retry',
  'common.action.save': 'Save',
  'common.action.search': 'Search',
  'common.action.show': 'Show',
  'common.action.test': 'Test',
  'common.action.testConnection': 'Test connection',
  'common.action.uninstall': 'Uninstall',
  'common.field.all': 'All',
  'common.field.description': 'Description',
  'common.field.group': 'Group',
  'common.field.key': 'Key',
  'common.field.members': 'Members',
  'common.field.mode': 'Mode',
  'common.field.model': 'Model',
  'common.field.name': 'Name',
  'common.field.none': 'None',
  'common.field.source': 'Source',
  'common.field.status': 'Status',
  'common.field.type': 'Type',
  'common.field.value': 'Value',
  'common.field.version': 'Version',
  'common.status.default': 'Default',
  'common.status.disabled': 'Disabled',
  'common.status.enabled': 'Enabled',
  'common.status.idle': 'Idle',
  'common.status.loading': 'Loading…',
  'common.status.noDataYet': 'No data yet',
  'common.status.noMatches': 'No matches',
  'common.status.optional': 'Optional',
  'common.status.queued': 'Queued',
  'common.status.running': 'Running',
  'common.status.saved': 'Saved',
  'error.channel.duplicate': 'A channel named "{name}" already exists. Edit the existing channel or choose another name.',
  'error.context.overflow': 'Context overflow at the endpoint — compacting and retrying once',
  'notice.approval.resolvedAllow': 'approval {pid} resolved: allow',
  'notice.approval.resolvedAlways': 'approval {pid} resolved: always',
  'notice.approval.resolvedDeny': 'approval {pid} resolved: deny',
  'notice.archive.archiveFirst': 'Archive first (/archive), then /delete',
  'notice.archive.deleteDone': 'Session deleted',
  'notice.archive.deleteNone': 'Nothing to delete yet',
  'notice.archive.done': 'Session archived',
  'notice.archive.none': 'Nothing to archive yet',
  'notice.archive.notArchived': 'Session is not archived',
  'notice.archive.unarchiveNone': 'Nothing to unarchive yet',
  'notice.archive.unarchived': 'Session unarchived',
  'notice.ask.answered': 'ask {pid} answered',
  'notice.chat.cleared': {
    one: 'Cleared {count} queued message',
    other: 'Cleared {count} queued messages',
  },
  'notice.compact.activity': 'Compacting',
  'notice.compact.compressed': 'Compressed: {count} summary chunks re-injected (ctx {before} → {after} tokens)',
  'notice.compact.done': 'Context compacted (ctx {before} → {after} tokens)',
  'notice.compact.failed': 'Context compaction failed: {text}',
  'notice.compact.interrupted': 'Context compaction interrupted',
  'notice.compact.running': 'Compacting context',
  'notice.group.cleared': 'Cleared {count} queued messages',
  'notice.group.paused': 'Execution paused',
  'notice.group.resumed': 'Queue resumed',
  'notice.memory.capacity':
    '[memory] saved: {slugs} — Memory index near limit: {lines}/{maxLines} lines, {bytes}/{maxBytes} bytes — merge entries or move detail into record bodies',
  'notice.memory.consolidated': 'Memory consolidated',
  'notice.memory.consolidateNeedsModel': 'Consolidation requires a real model (current channel is stub/scripted)',
  'notice.memory.consolidationNotApplied':
    '[memory] consolidation not applied ({reason}); the store is unchanged — it retries on the next task settle or via /memory gc',
  'notice.memory.list': 'Persistent memories ({count}):\n{list}',
  'notice.memory.none': 'No memories yet',
  'notice.memory.noneConsolidate': 'No memories yet — nothing to consolidate',
  'notice.memory.noneRemove': 'No memories yet — nothing to remove',
  'notice.memory.removalFailed': 'Removal failed',
  'notice.memory.removed': 'Memory removed: {slug}',
  'notice.memory.removeUsage': 'Usage: /memory-rm <name or index>. Memories:\n{list}',
  'notice.memory.retracted': '[memory] retracted: {slugs}',
  'notice.memory.saved': '[memory] saved: {slugs}',
  'notice.memory.sessionOff': 'Persistent memory off for this session',
  'notice.memory.sessionOn': 'Persistent memory on for this session',
  'notice.memory.topicPagesNotUpdated':
    '[memory] topic pages not updated ({error}); records are committed — topics rebuild on the next consolidation',
  'notice.memory.unknown': 'Unknown memory: {name}',
  'notice.memory.updated': '[memory] updated: {slugs}',
  'notice.model.switched': 'Model switched from {from} to {to}',
  'notice.plan.already': 'Already in plan mode',
  'notice.plan.approvedFullAccess': 'plan approved — implement via full access; maintain progress with todo_write as you go',
  'notice.plan.approvedWorkspaceEdits': 'plan approved — implement via workspace edits; maintain progress with todo_write as you go',
  'notice.plan.busy': 'Busy — leave plan mode when the session is idle',
  'notice.plan.discarded': 'plan discarded — continue the current task normally; do not resubmit unless the user asks',
  'notice.plan.interrupted': 'Planning interrupted',
  'notice.plan.left': 'Left plan mode',
  'notice.plan.modeOn': 'Plan mode on — submissions will be planned first',
  'notice.plan.not': 'Not in plan mode',
  'notice.plan.queued': 'Queued — planning will start when the current task finishes',
  'notice.plan.replan': 're-plan requested — revise the plan per this feedback and call exit_plan again: {feedback}',
  'notice.remote.autoInstalling': 'Auto-installing Node.js {version}',
  'notice.remote.checking': 'Checking remote environment',
  'notice.remote.connecting': 'Connecting and authenticating over SSH',
  'notice.remote.deploying': 'Deploying remote server',
  'notice.remote.downloading': 'Downloading Node.js {version} {asset}',
  'notice.remote.nodeInstalled': 'Node.js {version} installed',
  'notice.remote.probeComplete': 'Environment probe complete — node {version}',
  'notice.remote.ready': 'Remote environment ready',
  'notice.remote.serverReady': 'Remote server ready — version matches',
  'notice.remote.uploading': 'Uploading to remote host',
  'notice.rewind.files': 'Files rewound ({restored} restored, {removed} removed, {skipped} skipped)',
  'notice.session.interrupted': '{command} interrupted',
  'notice.skills.learnedNone': "No learned skill '{id}' in this workspace",
  'notice.skills.learnedOrUpdated': '[skills] learned: {id}',
  'notice.skills.learnedRemoved': 'Learned skill removed: {id}',
  'notice.skills.learnedUsage': 'Usage: {usage} — remove a learned skill from this workspace',
  'notice.skills.updated': '[skills] updated: {id}',
  'notice.status.sessionGeneric': 'session {id} · {status} · model {model} · mode {mode}',
  'notice.status.sessionIdle': 'session {id} · idle · model {model} · mode {mode}',
  'notice.status.sessionRunning': 'session {id} · running · model {model} · mode {mode}',
  'notice.task.questionCancelled': '[{label}] Question cancelled together with the stopped task (task {taskId})',
  'notice.wake.autoWakeLimit': 'auto-wake limit reached (no user message in between)',
  'notice.wake.recoveryBusy': 'recovery round skipped: session busy',
  'settings.agent.crossSessionMemory': {
    text: 'Cross-session memory',
    description: "Keeps this role's own memory across conversations.",
  },
  'settings.agent.isolatedWorkspace': {
    text: 'Isolated workspace',
    description: 'Runs this role in a separate Git worktree.',
  },
  'settings.effort.high': 'High',
  'settings.effort.low': 'Low',
  'settings.effort.max': 'Max',
  'settings.effort.medium': 'Medium',
  'settings.effort.minimal': 'Minimal',
  'settings.effort.none': 'None',
  'settings.effort.xhigh': 'XHigh',
  'settings.field.defaultModel': 'Default model',
  'settings.field.reasoningEffort': 'Reasoning effort',
  'settings.key.agentTeams': { text: 'Agent teams', description: 'When off, hides the Agent teams tab and does not inject team tools' },
  'settings.key.archiveRetentionDays': { text: 'Archive retention', description: 'Archived sessions older than this many days are purged daily. 0 keeps them forever' },
  'settings.key.autoMemory': { text: 'Memory pipeline', description: 'Persistent memory pipeline' },
  'settings.key.baseUrl': { text: 'API base URL', description: 'OpenAI-compatible API base URL' },
  'settings.key.channelsDir': { text: 'Channels data directory', description: 'Channels persistence container directory' },
  'settings.key.compactionThreshold': { text: 'Compaction threshold', description: 'Auto-compact when context usage reaches this percent, valid from 10 to 95' },
  'settings.key.contextWindow': { text: 'Context window', description: 'Model context window in tokens' },
  'settings.key.embeddingBaseUrl': { text: 'Embedding API URL', description: 'Embedding API base URL. Empty falls back to the main model endpoint' },
  'settings.key.embeddingModel': { text: 'Embedding model', description: 'Embedding model id. Empty falls back to the main model' },
  'settings.key.globalAgents': { text: 'Global AGENTS.md', description: 'Directory holding the global AGENTS.md' },
  'settings.key.isolation': { text: 'Isolation', description: 'Isolation backend' },
  'settings.key.kbBackend': { text: 'Vector backend', description: 'Knowledge-base vector backend' },
  'settings.key.kbDataDir': { text: 'KB data directory', description: 'Knowledge-base data directory' },
  'settings.key.language': { text: 'Language', description: 'Language for the app UI' },
  'settings.key.learnedSkillLimit': { text: 'Skill capacity', description: 'Learned skill capacity' },
  'settings.key.learnedSkills': { text: 'Learned skills', description: 'Learned skills pipeline' },
  'settings.key.maxGraphNodes': { text: 'Graph nodes', description: 'Max graph nodes per pipeline' },
  'settings.key.maxLoopIterations': { text: 'Loop iterations', description: 'Max verify-fix loop iterations' },
  'settings.key.maxSteps': { text: 'Max steps', description: 'Max reactor steps per run' },
  'settings.key.maxTokens': { text: 'Max tokens', description: 'Hard cap on tokens per request. 0 means no limit' },
  'settings.key.maxWakeChain': { text: 'Auto-wake limit', description: 'Max consecutive auto-wakes with no user message in between' },
  'settings.key.memoryIdleKickMs': { text: 'Memory idle kick', description: 'Idle kick for memory pipeline in milliseconds' },
  'settings.key.model': { text: 'Default model', description: 'Default model id' },
  'settings.key.modelLarge': { text: 'Large-tier model', description: 'Model bound to large tier' },
  'settings.key.modelMedium': { text: 'Medium-tier model', description: 'Model bound to medium tier' },
  'settings.key.modelSmall': { text: 'Small-tier model', description: 'Model bound to small tier' },
  'settings.key.networkPolicy': { text: 'Network policy', description: 'When on, subprocess traffic goes through the local filter proxy and only loopback and allowlisted hosts are reachable. Off connects directly' },
  'settings.key.projectsDir': { text: 'Projects directory', description: 'Root directory of workspace registry' },
  'settings.key.readFence': { text: 'Read fence', description: 'Read-approval fence mode' },
  'settings.key.reasoningEffort': { text: 'Reasoning effort', description: 'Reasoning effort for requests' },
  'settings.key.sandbox': { text: 'Sandbox', description: 'Command sandbox policy' },
  'settings.key.shell': { text: 'Shell', description: 'Shell used for command execution' },
  'settings.key.stepDigestItemChars': { text: 'Digest item chars', description: 'Digest: per-item char budget' },
  'settings.key.stepDigestMaxSteps': { text: 'Digest max steps', description: 'Digest: max steps summarized' },
  'settings.key.stepDigestTotalChars': { text: 'Digest total chars', description: 'Digest: total char budget' },
  'settings.key.subagentModel': { text: 'Subagent model', description: 'Model and reasoning effort for subagents. Empty follows the main conversation' },
  'settings.key.subagentReasoningEffort': { text: 'Subagent reasoning effort', description: 'Reasoning effort for subagents' },
  'settings.key.subagentTokenCap': { text: 'Subagent cap', description: 'Token cap for subagents. 0 means no limit' },
  'settings.key.sunxDir': { text: 'Sunx data directory', description: 'Sunx persistence container directory' },
  'settings.key.teamTokenCap': { text: 'Team cap', description: 'Token cap for the team registry. 0 means no limit' },
  'settings.key.terminalDock': { text: 'Terminal', description: 'Terminal dock under the chat composer' },
  'settings.key.tier': { text: 'Model tier', description: 'Default model tier' },
  'settings.key.toolOutputLimit': { text: 'Tool output limit', description: 'Max characters in a single tool result. Longer output is truncated to the preview length and the full text is saved to disk' },
  'settings.key.toolOutputPreview': { text: 'Truncated preview length', description: 'Leading characters kept in context when a tool result exceeds the limit. Cannot exceed the limit above' },
  'settings.key.userSkillsDir': { text: 'User skills directory', description: 'Global user skills directory' },
  'settings.key.websearchEndpoint': { text: 'Search endpoint', description: 'Web search endpoint. Empty uses the provider built-in endpoint' },
  'settings.key.websearchProvider': { text: 'Search provider', description: 'Web search provider' },
  'settings.level.large': 'Large',
  'settings.level.medium': 'Medium',
  'settings.level.small': 'Small',
  'settings.nav.agents': 'Agents',
  'settings.nav.external-agents': 'External agents',
  'settings.nav.general': 'General',
  'settings.nav.global-rules': 'Global norms',
  'settings.nav.kb': 'Knowledge & search',
  'settings.nav.limits': 'Context & limits',
  'settings.nav.mcp': 'MCP',
  'settings.nav.memory': 'Memory',
  'settings.nav.paths': 'Paths & shell',
  'settings.nav.permissions': 'Permissions',
  'settings.nav.plugins': 'Plugins',
  'settings.nav.prompts': 'Prompt policies',
  'settings.nav.providers': 'Models & providers',
  'settings.nav.raw': 'Advanced',
  'settings.nav.remote': 'Remote hosts',
  'settings.nav.section.agents': 'Agents',
  'settings.nav.section.basics': 'Basics',
  'settings.nav.section.context-memory': 'Context & memory',
  'settings.nav.section.execution-extensions': 'Execution & extensions',
  'settings.nav.section.system': 'System',
  'settings.nav.shortcuts': 'Shortcuts',
  'settings.nav.skills': 'Skills',
  'settings.nav.storage': 'Storage',
  'settings.nav.teams': 'Agent Teams',
  'settings.nav.voice': 'Voice input',
  'settings.pane.general': 'General',
  'settings.pane.kb': 'Knowledge & search',
  'settings.pane.limits': 'Context & limits',
  'settings.pane.memory': 'Memory',
  'settings.pane.paths': 'Paths & shell',
  'settings.pane.providers': 'Models & providers',
  'settings.permission.acceptEdits': 'Accept edits',
  'settings.permission.fullAccess': 'Full access',
  'settings.permission.mode': 'Permission mode',
  'settings.permission.readOnly': 'Read-only',
  'shell.dialog.daemonStartFailed': 'daemon failed to start: {message}',
  'shell.session.untitled': 'New session',
  'shell.tray.clearCache': 'Clear cache',
  'shell.tray.newChat': 'New chat',
  'shell.tray.quit': 'Quit',
  'shell.tray.settings': 'Settings',
  'shell.tray.shortcuts': 'Keyboard shortcuts',
  'shell.tray.show': 'Open Sunshinex',
  'sunx.field.charter': {
    text: 'Charter',
    description: 'Personality and rules for this Sunx.',
  },
  'team.field.charter': {
    text: 'Team charter',
    description: 'Goals, workflow and handoff rules for this team.',
  },
  'tui.status.ledger': 'Ledger: {runs} runs / {tokens} tokens; messages: {messages}; todos: {todos}',
} satisfies MessageTable<MessageKey>;

export default en;
