import { defineMessages } from '../define';

export const noticeMessages = defineMessages({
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
  'notice.ask.answered': {
    params: { pid: 'string' },
    surface: 'notice',
    context: 'Ask-user pending received an answer; pid is the daemon-minted pending ticket id',
  },
  'notice.chat.cleared': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Chat command /clear finished; count is the number of queued messages removed',
    plural: true,
  },
  'notice.memory.capacity': {
    params: { slugs: 'string', lines: 'number', maxLines: 'number', bytes: 'number', maxBytes: 'number' },
    surface: 'notice',
    context: 'Memory settle notice with near-limit capacity suffix; slugs is the comma-joined saved record names, lines/bytes are the current index usage and maxLines/maxBytes the caps',
  },
  'notice.memory.consolidationNotApplied': {
    params: { reason: 'string' },
    surface: 'notice',
    context: 'Memory consolidation produced no applicable result and was skipped; reason is the short skip cause (malformed payload / empty set / only-reduce violated)',
  },
  'notice.memory.saved': {
    params: { slugs: 'string' },
    surface: 'notice',
    context: 'Memory settle saved new records; slugs is the comma-joined saved record names',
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
  'notice.rewind.files': {
    params: { restored: 'number', removed: 'number', skipped: 'number' },
    surface: 'notice',
    context: 'Files rewound by /rewind restore plan; counts of restored/removed/skipped file operations',
  },
  'notice.skills.learnedOrUpdated': {
    params: { id: 'string' },
    surface: 'notice',
    context: 'Learned-skill settle created a new skill (learned variant of the settle line); id is the skill id',
  },
  'notice.skills.updated': {
    params: { id: 'string' },
    surface: 'notice',
    context: 'Learned-skill settle merged into an existing skill in place; id is the skill id',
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
