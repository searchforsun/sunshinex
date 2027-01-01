import { defineMessages } from '../define';

export const noticeMessages = defineMessages({
  'acp.elicitation.completed': {
    params: { id: 'string' },
    surface: 'notice',
    context: 'ACP external agent protocol notice: an elicitation request was completed; id is the protocol elicitation identifier',
  },
  'acp.session.exited': {
    params: { id: 'string', code: 'number' },
    surface: 'notice',
    context: 'ACP external agent protocol notice: the external agent session process exited; id is the external agent id, code is the process exit code',
  },
  'notice.agentTeam.creating': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt for /agent-team with a request: creating the agent team from the recipe',
  },
  'notice.agentTeam.usage': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt for /agent-team invoked without an argument: usage hint',
  },
  'notice.approval.resolvedAllow': {
    params: { pid: 'string' },
    surface: 'notice',
    context: 'Approval pending resolved with decision allow; pid is the daemon-minted pending ticket id',
  },
  'notice.approval.resolvedAlways': {
    params: { pid: 'string' },
    surface: 'notice',
    context: 'Approval pending resolved with decision always (allow and remember); pid is the daemon-minted pending ticket id',
  },
  'notice.approval.resolvedDeny': {
    params: { pid: 'string' },
    surface: 'notice',
    context: 'Approval pending resolved with decision deny; pid is the daemon-minted pending ticket id',
  },
  'notice.archive.archiveFirst': {
    params: {},
    surface: 'notice',
    context: '/delete receipt when the attached session journal is not archived; archive it first via /archive',
  },
  'notice.archive.deleteDone': {
    params: {},
    surface: 'notice',
    context: '/delete receipt after the attached session journal was purged from disk',
  },
  'notice.archive.deleteNone': {
    params: {},
    surface: 'notice',
    context: '/delete receipt when no journal is attached to this session so there is nothing to delete',
  },
  'notice.archive.done': {
    params: {},
    surface: 'notice',
    context: '/archive receipt after the attached session journal was marked archived',
  },
  'notice.archive.none': {
    params: {},
    surface: 'notice',
    context: '/archive receipt when no journal is attached to this session so there is nothing to archive',
  },
  'notice.archive.notArchived': {
    params: {},
    surface: 'notice',
    context: '/unarchive receipt when the attached session journal is not marked archived',
  },
  'notice.archive.unarchiveNone': {
    params: {},
    surface: 'notice',
    context: '/unarchive receipt when no journal is attached to this session so there is nothing to unarchive',
  },
  'notice.archive.unarchived': {
    params: {},
    surface: 'notice',
    context: '/unarchive receipt after the archive mark was removed from the attached session journal',
  },
  'notice.ask.answered': {
    params: { pid: 'string' },
    surface: 'notice',
    context: 'Ask-user pending received an answer; pid is the daemon-minted pending ticket id',
  },
  'notice.compact.activity': {
    params: {},
    surface: 'notice',
    context: 'Short activity label shown on the spinner activity line while a /compact context compaction is in progress (no spaces, spinner splits the verb at the first space)',
  },
  'notice.compact.compressed': {
    params: { count: 'number', before: 'number', after: 'number' },
    surface: 'notice',
    context: '/compact receipt after a successful manual compaction with summary chunks re-injected; count is the number of summary chunks, before/after are the context watermark token counts before and after compaction',
  },
  'notice.compact.done': {
    params: { before: 'number', after: 'number' },
    surface: 'notice',
    context: '/compact receipt after a successful context compaction (auto compaction before submit and reactor threshold/reactive compaction); before/after are the context watermark token counts before and after compaction',
  },
  'notice.compact.failed': {
    params: { text: 'string' },
    surface: 'notice',
    context: '/compact receipt when context compaction failed; text is the failure reason passed through verbatim',
  },
  'notice.compact.interrupted': {
    params: {},
    surface: 'notice',
    context: '/compact receipt when the context compaction was interrupted by the user; grey system line, user-initiated stop rather than failure',
  },
  'notice.compact.running': {
    params: {},
    surface: 'notice',
    context: 'Running-state line shown in the static transcript while a /compact context compaction is in progress',
  },
  'notice.goal.completed': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt when a /goal verify-fix loop ends with all acceptance checks passed',
  },
  'notice.goal.ended': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt when a /goal run was ended by the user stop or adjust action',
  },
  'notice.goal.notCompleted': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt when a /goal verify-fix loop ends without passing all acceptance checks',
  },
  'notice.goal.paused': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt when a /goal verify-fix loop is paused and can be resumed later',
  },
  'notice.goal.started': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt for /goal with an argument: the automatic verify-fix loop has started',
  },
  'notice.goal.usage': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt for /goal invoked without an argument: usage hint describing how to state a measurable goal or inline acceptance criteria',
  },
  'notice.group.cleared': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Group room /clear control receipt after queued member messages were discarded; count is the number of queued messages removed',
  },
  'notice.group.paused': {
    params: {},
    surface: 'notice',
    context: 'Group room /stop control receipt after interrupting the current run and pausing the member queue',
  },
  'notice.group.resumed': {
    params: {},
    surface: 'notice',
    context: 'Group room /continue control receipt after queue resume (a queued run restarts when the member is idle)',
  },
  'notice.init.analyzingCreate': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt for /init when AGENTS.md does not exist yet: analyzing the project and generating the conventions file',
  },
  'notice.init.analyzingUpdate': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt for /init when AGENTS.md already exists: analyzing the project and updating the conventions file',
  },
  'notice.memory.capacity': {
    params: { slugs: 'string', lines: 'number', maxLines: 'number', bytes: 'number', maxBytes: 'number' },
    surface: 'notice',
    context: 'Memory settle notice with near-limit capacity suffix; slugs is the comma-joined saved record names, lines/bytes are the current index usage and maxLines/maxBytes the caps',
  },
  'notice.memory.consolidated': {
    params: {},
    surface: 'notice',
    context: '/memory-gc receipt: forced consolidation finished successfully',
  },
  'notice.memory.consolidateNeedsModel': {
    params: {},
    surface: 'notice',
    context: '/memory-gc receipt rejected: current model channel is stub/scripted so consolidation cannot run',
  },
  'notice.memory.consolidationNotApplied': {
    params: { reason: 'string' },
    surface: 'notice',
    context: 'Memory consolidation produced no applicable result and was skipped; reason is the short skip cause (malformed payload / empty set / only-reduce violated)',
  },
  'notice.memory.list': {
    params: { count: 'number', list: 'string' },
    surface: 'notice',
    context: '/memory receipt; count is the number of persistent memory records, list is the pre-rendered numbered listing lines (index. slug [type] description) passed through verbatim',
  },
  'notice.memory.none': {
    params: {},
    surface: 'notice',
    context: '/memory receipt when the persistent memory store is empty',
  },
  'notice.memory.noneConsolidate': {
    params: {},
    surface: 'notice',
    context: '/memory-gc receipt when the persistent memory store is empty so there is nothing to consolidate',
  },
  'notice.memory.noneRemove': {
    params: {},
    surface: 'notice',
    context: '/memory-rm receipt when the persistent memory store is empty so there is nothing to remove',
  },
  'notice.memory.removalFailed': {
    params: {},
    surface: 'notice',
    context: '/memory-rm receipt when the store remove call failed',
  },
  'notice.memory.removed': {
    params: { slug: 'string' },
    surface: 'notice',
    context: '/memory-rm receipt after a successful removal; slug is the removed record name',
  },
  'notice.memory.removeUsage': {
    params: { list: 'string' },
    surface: 'notice',
    context: 'Bare /memory-rm receipt; list is the pre-rendered numbered listing lines (index. slug [type] description) passed through verbatim so the user can pick a name or index',
  },
  'notice.memory.retracted': {
    params: { slugs: 'string' },
    surface: 'notice',
    context: 'Memory settle retracted obsolete records; slugs is the comma-joined retracted record names',
  },
  'notice.memory.saved': {
    params: { slugs: 'string' },
    surface: 'notice',
    context: 'Memory settle saved new records; slugs is the comma-joined saved record names',
  },
  'notice.memory.sessionOff': {
    params: {},
    surface: 'notice',
    context: '/memory-off receipt: persistent memory disabled for this session',
  },
  'notice.memory.sessionOn': {
    params: {},
    surface: 'notice',
    context: '/memory-on receipt: persistent memory enabled for this session',
  },
  'notice.memory.unknown': {
    params: { name: 'string' },
    surface: 'notice',
    context: '/memory-rm receipt when the argument matches neither an index nor a slug; name is the raw argument',
  },
  'notice.memory.updated': {
    params: { slugs: 'string' },
    surface: 'notice',
    context: 'Memory settle updated existing records in place; slugs is the comma-joined updated record names',
  },
  'notice.memory.topicPagesNotUpdated': {
    params: { error: 'string' },
    surface: 'notice',
    context: 'Memory topic pages rebuild failed after a committed consolidation; error is the failure message and records stay intact',
  },
  'notice.model.switched': {
    params: { from: 'string', to: 'string' },
    surface: 'notice',
    context: 'Model switch notice shown to the user after the next message is sent; from/to are model display ids; the model itself is never told',
  },
  'notice.plan.already': {
    params: {},
    surface: 'notice',
    context: 'Bare /plan receipt when plan mode was already armed (idempotent re-arm, nothing changed)',
  },
  'notice.plan.approvedFullAccess': {
    params: {},
    surface: 'notice',
    context: 'exit_plan approval receipt steering the model to implement in full-access mode; fixed system prompt wrapped in the tool row, English body is the model-visible chain line',
  },
  'notice.plan.approvedWorkspaceEdits': {
    params: {},
    surface: 'notice',
    context: 'exit_plan approval receipt steering the model to implement within workspace edits; fixed system prompt wrapped in the tool row, English body is the model-visible chain line',
  },
  'notice.plan.busy': {
    params: {},
    surface: 'notice',
    context: '/plan off receipt when the session cannot leave plan mode because a run is in flight; the user should retry when the session is idle',
  },
  'notice.plan.discarded': {
    params: {},
    surface: 'notice',
    context: 'exit_plan discard receipt (no re-plan feedback) telling the model to continue normally; fixed system prompt wrapped in the tool row, English body is the model-visible chain line',
  },
  'notice.plan.interrupted': {
    params: {},
    surface: 'notice',
    context: 'Receipt when the /plan planning run was interrupted by the user; grey system line, user-initiated stop rather than failure',
  },
  'notice.plan.left': {
    params: {},
    surface: 'notice',
    context: '/plan off receipt after plan mode was disarmed successfully',
  },
  'notice.plan.modeOn': {
    params: {},
    surface: 'notice',
    context: 'Bare /plan receipt when plan mode was newly armed; subsequent submissions will be planned first instead of executing',
  },
  'notice.plan.not': {
    params: {},
    surface: 'notice',
    context: '/plan off receipt when plan mode was not armed, so there is nothing to leave',
  },
  'notice.plan.queued': {
    params: {},
    surface: 'notice',
    context: '/plan with a goal receipt while a run is in flight; the goal was queued and planning starts when the current task finishes',
  },
  'notice.plan.replan': {
    params: { feedback: 'string' },
    surface: 'notice',
    context: 'exit_plan re-plan receipt carrying the user feedback verbatim (multi-line passthrough) for the model to revise and resubmit; English body is the model-visible chain line',
  },
  'notice.remote.autoInstalling': {
    params: { version: 'string' },
    surface: 'notice',
    context: 'Remote host connection stage while Node.js is being auto-installed on the remote machine; version is the pinned Node.js distribution version; run row, daemon appends the progress ellipsis to the composed text',
  },
  'notice.remote.checking': {
    params: {},
    surface: 'notice',
    context: 'Remote host connection stage while the remote environment (kernel/arch) is being checked before Node.js auto-install; run row, daemon appends the progress ellipsis to the composed text',
  },
  'notice.remote.connecting': {
    params: {},
    surface: 'notice',
    context: 'Remote host connection stage while the SSH connection and authentication handshake is in progress; run row, daemon appends the progress ellipsis to the composed text',
  },
  'notice.remote.deploying': {
    params: {},
    surface: 'notice',
    context: 'Remote host connection stage while the server bundle is being uploaded and swapped into place on the remote host; run row, daemon appends the progress ellipsis to the composed text',
  },
  'notice.remote.downloading': {
    params: { version: 'string', asset: 'string' },
    surface: 'notice',
    context: 'Remote host connection stage while the Node.js distribution tarball is being downloaded locally before upload; version is the pinned Node.js version and asset the architecture segment (x64/arm64); run row, daemon appends the progress ellipsis to the composed text',
  },
  'notice.remote.mirror.incomplete': {
    params: { detail: 'string' },
    surface: 'notice',
    context: 'One-time notice pumped into a newly created remote-workspace session when the last config mirror pull succeeded with files skipped over the size cap (mirror incomplete); detail is the skipped relative path list passed through verbatim',
  },
  'notice.remote.mirror.unavailable': {
    params: { reason: 'string' },
    surface: 'notice',
    context: 'One-time notice pumped into a newly created remote-workspace session when the last config mirror pull failed (mirror absent — AGENTS.md/skills/prompts assembly surface may miss files); reason is the pull failure passed through verbatim',
  },
  'notice.remote.nodeInstalled': {
    params: { version: 'string' },
    surface: 'notice',
    context: 'Remote host connection stage after Node.js auto-install verified on the remote machine; version is the installed Node.js version line',
  },
  'notice.remote.probeComplete': {
    params: { version: 'string' },
    surface: 'notice',
    context: 'Remote host connection stage after the environment probe returned HOME and node version; version is the remote node version line',
  },
  'notice.remote.ready': {
    params: {},
    surface: 'notice',
    context: 'Remote host connection final stage row after the channel is established and the server bundle verified',
  },
  'notice.remote.serverReady': {
    params: {},
    surface: 'notice',
    context: 'Remote host connection stage when the remote version manifest matches the local bundle so deployment is skipped',
  },
  'notice.remote.uploading': {
    params: {},
    surface: 'notice',
    context: 'Remote host connection stage while the downloaded Node.js tarball is being uploaded to the remote machine; run row, daemon appends the progress ellipsis to the composed text',
  },
  'notice.rewind.files': {
    params: { restored: 'number', removed: 'number', skipped: 'number' },
    surface: 'notice',
    context: 'Files rewound by /rewind restore plan; counts of restored/removed/skipped file operations',
  },
  'notice.scheduler.creating': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt for /scheduler with a request: creating the scheduled task from the recipe',
  },
  'notice.scheduler.usage': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt for /scheduler invoked without an argument: usage hint',
  },
  'notice.session.interrupted': {
    params: { command: 'string' },
    surface: 'notice',
    context: 'Receipt when a command run was interrupted by the user; command is the slash-command name; grey system line, user-initiated stop rather than failure',
  },
  'notice.skills.learnedNone': {
    params: { id: 'string' },
    surface: 'notice',
    context: '/skills-rm receipt when no learned skill with this id exists in the workspace; id is the raw argument',
  },
  'notice.skills.learnedOrUpdated': {
    params: { id: 'string' },
    surface: 'notice',
    context: 'Learned-skill settle created a new skill (learned variant of the settle line); id is the skill id',
  },
  'notice.skills.learnedRemoved': {
    params: { id: 'string' },
    surface: 'notice',
    context: '/skills-rm receipt after a successful removal from the learned root; id is the removed skill id',
  },
  'notice.skills.learnedUsage': {
    params: { usage: 'string' },
    surface: 'notice',
    context: 'Bare /skills-rm receipt; usage is the literal command skeleton (/skills-rm <id>) passed through so templates can position it',
  },
  'notice.skills.updated': {
    params: { id: 'string' },
    surface: 'notice',
    context: 'Learned-skill settle merged into an existing skill in place; id is the skill id',
  },
  'notice.status.sessionGeneric': {
    params: { id: 'string', status: 'string', model: 'string', mode: 'string' },
    surface: 'notice',
    context: '/status receipt for a session status outside the running/idle closed set; status is passed through verbatim, id is the session id, model the model display id (default when unset) and mode the permission mode',
  },
  'notice.status.sessionIdle': {
    params: { id: 'string', model: 'string', mode: 'string' },
    surface: 'notice',
    context: '/status receipt for an idle session; id is the session id, model the model display id (default when unset) and mode the permission mode',
  },
  'notice.status.sessionRunning': {
    params: { id: 'string', model: 'string', mode: 'string' },
    surface: 'notice',
    context: '/status receipt for a running session; id is the session id, model the model display id (default when unset) and mode the permission mode',
  },
  'notice.swarm.creating': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt for /swarm with a task: assembling the team to complete the task',
  },
  'notice.swarm.usage': {
    params: {},
    surface: 'notice',
    context: 'daemon receipt for /swarm invoked without an argument: usage hint',
  },
  'notice.task.questionCancelled': {
    params: { label: 'string', taskId: 'string' },
    surface: 'notice',
    context: 'Pending ask_question cancelled because its owning background task was stopped; label is the task label and taskId the task id',
  },
  'notice.wake.autoWakeLimit': {
    params: {},
    surface: 'notice',
    context: 'Consecutive auto-wake chain hit its cap with no user message in between; no further auto-wakes until user activity',
  },
  'notice.wake.recoveryBusy': {
    params: {},
    surface: 'notice',
    context: 'Post-attach recovery round skipped because a run is already in progress; materials stay in the chain for the next round',
  },
});
