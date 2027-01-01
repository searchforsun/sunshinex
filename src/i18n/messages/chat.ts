import { defineMessages } from '../define';

/**
 * 会话域（P4b 批11）：会话输入 dock 周边的调度/挂起/确认面——队列条（SteerQueue，chat.steer）、
 * 挂起审批与问询卡（PendingCards，chat.pending）、回退二次确认弹窗（rewind-confirm，chat.rewind）、
 * 权限档菜单与 full-access 升档确认（mode-menu/full-access-confirm，chat.mode）、md 渲染 chrome
 * 与 diff 折叠条/run 尾条（md-render/diff-lines/RunFooter，chat.render）的用户可见文案。
 * 权限档「Full access」标签与设置页同文复用 settings.permission.fullAccess；Allow/Deny 复用
 * approval.action、Queued 复用 common.status、Cancel/Delete 复用 common.action，本域不重复登记。
 * 动态 HTML app 块（HtmlAppBlock 与宿主确认弹窗，chat.htmlApp）：预览/源码切换、沙箱 iframe、
 * 发送链路错误与确认弹窗文案；Copy/Cancel/Close/Copied 复用 common.action 与 common.status。
 * 批13（P4b）：顶栏（ChatTopbar 动态计数钮/⋯ 菜单/打开分体钮/改名弹窗/归档确认，chat.topbar）、
 * 刻度导航（ChatRail，chat.rail）、转录面（chat-transcript 分页条与 error 固定告警头，
 * chat.transcript）、完成通知（use-chat-notify，chat.notify）、标题信息卡用量行（chat.topbar.meta）。
 */
export const chatMessages = defineMessages({
  'chat.goal.bannerAria': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the top-bar goal chip button in the chat view',
  },
  'chat.htmlApp.dialog.body': {
    params: {},
    surface: 'notice',
    context: 'Explains that the previewed message will be sent as the user turn to the current conversation',
  },
  'chat.htmlApp.dialog.send': {
    params: {},
    surface: 'button',
    context: 'Confirm button in the dynamic HTML app message dialog',
  },
  'chat.htmlApp.dialog.sending': {
    params: {},
    surface: 'button',
    context: 'Busy state of the confirm button in the dynamic HTML app message dialog',
  },
  'chat.htmlApp.dialog.title': {
    params: {},
    surface: 'label',
    context: 'Title of the host confirmation dialog for sending a message from an interactive HTML page',
  },
  'chat.htmlApp.generating': {
    params: {},
    surface: 'notice',
    context: 'Streaming indicator of a dynamic HTML app block while the fence is still open',
  },
  'chat.htmlApp.iframeTitle': {
    params: {},
    surface: 'label',
    context: 'Accessible title of the sandbox iframe for a dynamic HTML app',
  },
  'chat.htmlApp.label': {
    params: {},
    surface: 'label',
    context: 'Language tag shown in the header of a dynamic HTML app block',
  },
  'chat.htmlApp.messageEmpty': {
    params: {},
    surface: 'error',
    context: 'Shown by the host when an interactive HTML page attempts to send an empty message',
  },
  'chat.htmlApp.messageTooLong': {
    params: { max: 'number' },
    surface: 'error',
    context: 'Shown by the host when an interactive HTML page message exceeds the character limit',
  },
  'chat.htmlApp.preview': {
    params: {},
    surface: 'button',
    context: 'Button that switches a dynamic HTML app block from source code to rendered preview',
  },
  'chat.htmlApp.renderError': {
    params: { detail: 'string' },
    surface: 'error',
    context: 'Shown with a source fallback when a dynamic HTML app fails to load',
  },
  'chat.htmlApp.runtimeError': {
    params: { detail: 'string' },
    surface: 'error',
    context: 'Non-blocking error reported by a finished dynamic HTML app page',
  },
  'chat.htmlApp.zoom': {
    params: {},
    surface: 'button',
    context: 'Button that opens the dynamic HTML app page in an enlarged fullscreen preview',
  },
  'chat.htmlApp.sandboxUnavailable': {
    params: {},
    surface: 'error',
    context: 'Shown with a source fallback when the HTML sandbox proxy origin is unavailable',
  },
  'chat.htmlApp.sendFailed': {
    params: { detail: 'string' },
    surface: 'error',
    context: 'Shown in the confirmation dialog when sending the message fails',
  },
  'chat.htmlApp.sendUnavailable': {
    params: {},
    surface: 'error',
    context: 'Shown in the confirmation dialog when the current view cannot submit user messages',
  },
  'chat.htmlApp.source': {
    params: {},
    surface: 'button',
    context: 'Button that switches a dynamic HTML app block from preview to source code',
  },
  'chat.htmlApp.tooLarge': {
    params: { max: 'number' },
    surface: 'error',
    context: 'Shown with a source fallback when a dynamic HTML app exceeds its byte limit',
  },
  'chat.mode.comingSoon': {
    params: {},
    surface: 'label',
    context: 'Tooltip of a disabled permission-mode row in the mode menu',
  },
  'chat.mode.desc.acceptEdits': {
    params: {},
    surface: 'description',
    context: 'Explanation line of the workspace-edits permission row in the mode menu',
  },
  'chat.mode.desc.fullAccess': {
    params: {},
    surface: 'description',
    context: 'Explanation line of the full-access permission row in the mode menu',
  },
  'chat.mode.desc.plan': {
    params: {},
    surface: 'description',
    context: 'Explanation line of the plan permission row in the mode menu',
  },
  'chat.mode.desc.readOnly': {
    params: {},
    surface: 'description',
    context: 'Explanation line of the read-only permission row in the mode menu',
  },
  'chat.mode.faConfirm.bodyAccount': {
    params: {},
    surface: 'notice',
    context: 'First warning paragraph of the full-access confirmation dialog',
  },
  'chat.mode.faConfirm.bodyCredentials': {
    params: {},
    surface: 'notice',
    context: 'Second warning paragraph of the full-access confirmation dialog',
  },
  'chat.mode.faConfirm.confirm': {
    params: {},
    surface: 'button',
    context: 'Confirm button of the full-access confirmation dialog',
  },
  'chat.mode.faConfirm.title': {
    params: {},
    surface: 'label',
    context: 'Title of the full-access confirmation dialog',
  },
  'chat.mode.label.plan': {
    params: {},
    surface: 'label',
    context: 'Plan permission-mode label used by the mode pill echo and the mode menu row',
  },
  'chat.mode.label.readOnly': {
    params: {},
    surface: 'label',
    context: 'Read-only permission-mode label used by the mode pill echo and the mode menu row',
  },
  'chat.mode.remoteNote': {
    params: {},
    surface: 'description',
    context: 'Footnote appended to full-access surfaces when the workspace root is a remote machine',
  },
  'chat.notify.completed': {
    params: {},
    surface: 'notice',
    context: 'Desktop notification body when the finished run has no session title',
  },
  'chat.notify.runFinished': {
    params: {},
    surface: 'label',
    context: 'Title of the desktop notification shown when a run finishes while the window is unfocused',
  },
  'chat.notify.taskBody': {
    params: { name: 'string' },
    surface: 'notice',
    context: 'Desktop notification body naming the finished session title',
  },
  'chat.pending.always': {
    params: {},
    surface: 'button',
    context: 'Third approval-card button allowing this tool for the rest of the session',
  },
  'chat.pending.approvalTitle': {
    params: { kind: 'string' },
    surface: 'label',
    context: 'Approval-card title bracket with the request kind, local-host variant omitted',
  },
  'chat.pending.approvalTitleLocal': {
    params: { kind: 'string' },
    surface: 'label',
    context: 'Approval-card title bracket with the request kind, marked as executed on the local host',
  },
  'chat.pending.askedBySubagent': {
    params: {},
    surface: 'label',
    context: 'Source line above an ask card routed from a sub-agent',
  },
  'chat.pending.otherFreeInput': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the free-input answer card in an ask card',
  },
  'chat.pending.untitled': {
    params: {},
    surface: 'label',
    context: 'Approval-card subject fallback when the request carries no subject',
  },
  'chat.rail.aria': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the session outline rail pinned to the chat left edge',
  },
  'chat.rail.image': {
    params: {},
    surface: 'label',
    context: 'Placeholder replacing an image segment in the rail tick hover preview text',
  },
  'chat.rail.messageN': {
    params: { n: 'number' },
    surface: 'label',
    context: 'Accessible name of a rail tick with its one-based message index',
  },
  'chat.render.blockLoadError': {
    params: {},
    surface: 'error',
    context: 'Alert shown in place of a markdown block renderer when the block fails to load',
  },
  'chat.render.codePreview': {
    params: {},
    surface: 'label',
    context: 'Title of the code block preview dialog',
  },
  'chat.render.copyTable': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the md table copy button',
  },
  'chat.render.diffCollapse': {
    params: {},
    surface: 'button',
    context: 'Fold bar that collapses an expanded diff hunk',
  },
  'chat.render.diffExpand': {
    params: { count: 'number' },
    surface: 'button',
    context: 'Fold bar that expands a collapsible diff hunk',
  },
  'chat.render.diffUnchanged': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Static truncation bar listing the omitted unchanged diff lines',
  },
  'chat.render.expandAll': {
    params: { count: 'number' },
    surface: 'button',
    context: 'Fold bar of an over-threshold code block with its total line count',
  },
  'chat.render.linkFallback': {
    params: {},
    surface: 'label',
    context: 'Fallback display label for a markdown link with an unknown scheme and no usable text or target label',
  },
  'chat.render.mermaidPreview': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the mermaid lightbox dialog',
  },
  'chat.render.previewTable': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the md table preview button',
  },
  'chat.render.resetView': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the mermaid lightbox reset-view button',
  },
  'chat.render.runFork': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the run footer fork button',
  },
  'chat.render.runSteps': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Run footer step count',
  },
  'chat.render.runChangesAria': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the run changes bar',
  },
  'chat.render.runFilesChanged': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Run changes bar toggle with the changed file count',
  },
  'chat.render.runOverwritten': {
    params: {},
    surface: 'label',
    context: 'Tooltip of a change row overwritten by a later turn',
  },
  'chat.render.runRevertAll': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the run changes bar revert-all button',
  },
  'chat.render.runUndo': {
    params: {},
    surface: 'label',
    context: 'Visible text of the run changes undo buttons',
  },
  'chat.render.tablePreview': {
    params: {},
    surface: 'label',
    context: 'Title of the md table preview dialog',
  },
  'chat.render.zoom': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the mermaid zoom button',
  },
  'chat.render.zoomIn': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the mermaid lightbox zoom-in button',
  },
  'chat.render.zoomOut': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the mermaid lightbox zoom-out button',
  },
  'chat.rewind.bodyResend': {
    params: {},
    surface: 'notice',
    context: 'Body of the rewind dialog in edit-resend variant, where the edited text is sent after the rewind',
  },
  'chat.rewind.bodyTurn': {
    params: {},
    surface: 'notice',
    context: 'Body of the rewind dialog in pure-rewind variant',
  },
  'chat.rewind.checking': {
    params: {},
    surface: 'notice',
    context: 'Note line while the rewind dialog is still loading the file restore plan',
  },
  'chat.rewind.confirmFiles': {
    params: {},
    surface: 'button',
    context: 'Confirm button of the rewind dialog that also restores tracked file changes',
  },
  'chat.rewind.confirmSession': {
    params: {},
    surface: 'button',
    context: 'Confirm button of the rewind dialog that only rewinds the session transcript',
  },
  'chat.rewind.fileToolsNote': {
    params: {},
    surface: 'notice',
    context: 'Note under the file list explaining only file-tool edits are tracked and rewound',
  },
  'chat.rewind.filesAffected': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Note line introducing the list of files affected by the rewind',
  },
  'chat.rewind.noChanges': {
    params: {},
    surface: 'notice',
    context: 'Note line when there are no recorded file changes to rewind',
  },
  'chat.rewind.titleResend': {
    params: {},
    surface: 'label',
    context: 'Title of the rewind dialog in edit-resend variant',
  },
  'chat.rewind.titleTurn': {
    params: {},
    surface: 'label',
    context: 'Title of the rewind dialog in pure-rewind variant',
  },
  'chat.rewind.willBeDeleted': {
    params: {},
    surface: 'label',
    context: 'Tag on a rewind file row whose change was a deletion',
  },
  'chat.steer.cancelEdit': {
    params: {},
    surface: 'button',
    context: 'Icon button that cancels editing a queued message in the steer queue',
  },
  'chat.steer.dragReorder': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the drag grip on a queued-message row',
  },
  'chat.steer.editBlocked': {
    params: {},
    surface: 'notice',
    context: 'Toast when putting a queued message back into a non-empty input box is blocked',
  },
  'chat.steer.editInBox': {
    params: {},
    surface: 'label',
    context: 'Accessible name and tooltip of the put-back-into-input action on a queued-message row',
  },
  'chat.steer.editingBelow': {
    params: {},
    surface: 'label',
    context: 'Inline hint on a queued message row being edited in the composer input below it',
  },
  'chat.steer.imageOnly': {
    params: {},
    surface: 'label',
    context: 'Text placeholder of a queued message that carries only images',
  },
  'chat.steer.insert': {
    params: {},
    surface: 'button',
    context: 'Queued-row action that inserts the message into the session without pausing',
  },
  'chat.steer.insertTip': {
    params: {},
    surface: 'description',
    context: 'Tooltip of the insert action on a queued-message row',
  },
  'chat.steer.pausedNotice': {
    params: {},
    surface: 'notice',
    context: 'Banner text above the queue after the session was interrupted and the queue paused',
  },
  'chat.steer.resume': {
    params: {},
    surface: 'button',
    context: 'Banner button that resumes the paused queue',
  },
  'chat.steer.sendNow': {
    params: {},
    surface: 'button',
    context: 'Queued-row action that pauses the session and sends this message immediately',
  },
  'chat.steer.sendNowTip': {
    params: {},
    surface: 'description',
    context: 'Tooltip of the send-now action on a queued-message row',
  },
  'chat.steer.sending': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the in-flight spinner on a queued-message row being sent',
  },
  'chat.topbar.changes.openReview': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the workspace changes button that opens the review tab',
  },
  'chat.topbar.menu.actions': {
    params: {},
    surface: 'label',
    context: 'Tooltip and accessible name of the session actions (⋯) button in the chat topbar',
  },
  'chat.topbar.menu.archive': {
    params: {},
    surface: 'button',
    context: 'Session actions menu item that archives the session',
  },
  'chat.topbar.menu.copyPath': {
    params: {},
    surface: 'button',
    context: 'Session actions menu item copying the session workspace path',
  },
  'chat.topbar.menu.copySessionId': {
    params: {},
    surface: 'button',
    context: 'Session actions menu item copying the internal session id',
  },
  'chat.topbar.menu.copySunxId': {
    params: {},
    surface: 'button',
    context: 'Session actions menu item copying the Sunx id on hand-built Sunx sessions',
  },
  'chat.topbar.menu.markUnread': {
    params: {},
    surface: 'button',
    context: 'Session actions menu item marking the session unread',
  },
  'chat.topbar.menu.pin': {
    params: {},
    surface: 'button',
    context: 'Session actions menu item pinning the session',
  },
  'chat.topbar.menu.rename': {
    params: {},
    surface: 'label',
    context: 'Session actions menu item renaming the session; also the rename dialog title and accessible name',
  },
  'chat.topbar.menu.unarchive': {
    params: {},
    surface: 'button',
    context: 'Session actions menu item unarchiving the session',
  },
  'chat.topbar.menu.unpin': {
    params: {},
    surface: 'button',
    context: 'Session actions menu item unpinning the session',
  },
  'chat.topbar.open.with': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the caret button listing installed editors for the workspace',
  },
  'chat.topbar.open.workspace': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the main split button opening the workspace in the default app',
  },
  'chat.topbar.rename.titleLabel': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the title input in the rename dialog',
  },
  'chat.transcript.errorHeader': {
    params: {},
    surface: 'label',
    context: 'Fixed alert header prefixed to error entries in the chat transcript; the localized body follows after the colon',
  },
  'chat.transcript.loadingOlder': {
    params: {},
    surface: 'notice',
    context: 'Bar shown while earlier history is being loaded into the transcript',
  },
  'chat.transcript.olderFailed': {
    params: {},
    surface: 'button',
    context: 'Click-to-retry bar shown when loading older transcript history failed',
  },
  'chat.ctx.cacheHit': {
    params: {},
    surface: 'label',
    context: 'Context ring details row label for the prompt-cache hit rate',
  },
  'chat.ctx.chain': {
    params: {},
    surface: 'label',
    context: 'Context ring segment name for the conversation history',
  },
  'chat.ctx.compacted': {
    params: {},
    surface: 'label',
    context: 'Context ring segment name for the compaction summary of earlier history',
  },
  'chat.ctx.details': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the context ring details popover',
  },
  'chat.ctx.instructions': {
    params: {},
    surface: 'label',
    context: 'Context ring segment name for the frozen instructions body',
  },
  'chat.ctx.label': {
    params: {},
    surface: 'label',
    context: 'Short label heading the context ring details popover',
  },
  'chat.ctx.memory': {
    params: {},
    surface: 'label',
    context: 'Context ring segment name for persistent memory',
  },
  'chat.ctx.pendingSkill': {
    params: {},
    surface: 'label',
    context: 'Context ring segment name for the skill pending injection into the next turn',
  },
  'chat.ctx.skills': {
    params: {},
    surface: 'label',
    context: 'Context ring segment name for the injected skills',
  },
  'chat.ctx.system': {
    params: {},
    surface: 'label',
    context: 'Context ring segment name for the system prompt (stable segment)',
  },
  'chat.ctx.teams': {
    params: {},
    surface: 'label',
    context: 'Context ring segment name for agent teams',
  },
  'chat.ctx.tokenSpeed': {
    params: {},
    surface: 'label',
    context: 'Context ring details row label for the token throughput speed',
  },
  'chat.ctx.ttft': {
    params: {},
    surface: 'label',
    context: 'Context ring details row label for time-to-first-token latency',
  },
  'chat.ctx.turnsSteps': {
    params: {},
    surface: 'label',
    context: 'Context ring details row label pairing turn count with step count',
  },
  'chat.ctx.usage': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the context usage ring in the chat topbar',
  },
  'chat.dur.daysHours': {
    params: { days: 'number', hours: 'number' },
    surface: 'label',
    context: 'Run elapsed time in days and hours (transcript run summaries)',
  },
  'chat.dur.hoursMin': {
    params: { hours: 'number', minutes: 'number' },
    surface: 'label',
    context: 'Run elapsed time in hours and minutes (transcript run summaries)',
  },
  'chat.dur.minSec': {
    params: { minutes: 'number', seconds: 'number' },
    surface: 'label',
    context: 'Run elapsed time in minutes and seconds (transcript run summaries)',
  },
  'chat.dur.seconds': {
    params: { seconds: 'number' },
    surface: 'label',
    context: 'Run elapsed time under a minute (transcript run summaries)',
  },
  'chat.edit.maxImages': {
    params: { n: 'number' },
    surface: 'error',
    context: 'Edit-card hint when attached images exceed the per-message limit',
  },
  'chat.edit.runningBlocked': {
    params: {},
    surface: 'error',
    context: 'Edit-card hint telling the user to stop the running session before editing and resending',
  },
  'chat.empty.giveGoal': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Welcome tagline variant addressing a named Sunx instance',
  },
  'chat.entry.comma': {
    params: {},
    surface: 'label',
    context: 'Full-width comma separator between run prefix and run status in transcript summaries',
  },
  'chat.entry.forkedFrom': {
    params: {},
    surface: 'label',
    context: 'Fork-origin notice lead declaring the content above forked from another session',
  },
  'chat.entry.showEarlier': {
    params: { n: 'number' },
    surface: 'button',
    context: 'Bar button loading earlier hidden transcript entries',
  },
  'chat.entry.steps': {
    params: { n: 'number' },
    surface: 'label',
    context: 'Live run status line step counter',
  },
  'chat.entry.thinking': {
    params: { seconds: 'number' },
    surface: 'label',
    context: 'Thinking-row live label while the model is streaming a thought',
  },
  'chat.entry.thought': {
    params: {},
    surface: 'label',
    context: 'Thinking-row label when the round had a thought without recorded duration',
  },
  'chat.entry.thoughtFor': {
    params: { seconds: 'number' },
    surface: 'label',
    context: 'Thinking-row settled label with the thought duration in seconds',
  },
  'chat.entry.workedFor': {
    params: { elapsed: 'string' },
    surface: 'label',
    context: 'Run summary status with elapsed time (preformatted duration follows the label)',
  },
  'chat.entry.working': {
    params: {},
    surface: 'label',
    context: 'Run summary status while the round is still streaming',
  },
  'chat.img.unavailable': {
    params: {},
    surface: 'label',
    context: 'Placeholder for an image that failed to resolve (accessible name and tooltip lead)',
  },
  'chat.notice.memorySaved': {
    params: {},
    surface: 'label',
    context: 'Localized verb lead of a [memory] saved system notice',
  },
  'chat.notice.memoryUpdated': {
    params: {},
    surface: 'label',
    context: 'Localized verb lead of a [memory] updated system notice',
  },
  'chat.notice.reconnecting': {
    params: { attempt: 'number', max: 'number' },
    surface: 'notice',
    context: 'Reconnect indicator with attempt and max counters (reason, when present, follows after a separator)',
  },
  'chat.notice.skillAdded': {
    params: {},
    surface: 'label',
    context: 'Localized verb lead of a [skills] learned system notice',
  },
  'chat.notice.skillUpdated': {
    params: {},
    surface: 'label',
    context: 'Localized verb lead of a [skills] updated system notice',
  },
  'chat.sel.addToMain': {
    params: {},
    surface: 'button',
    context: 'Selection overlay button inserting the selected body text into the main chat as a reference chip',
  },
  'chat.sel.askSide': {
    params: {},
    surface: 'button',
    context: 'Selection overlay button asking about the selection in the side chat',
  },
  'chat.uid.copy': {
    params: {},
    surface: 'button',
    context: 'Copy button on a channel source badge copying the sender user id',
  },
  'chat.wake.commandLead': {
    params: {},
    surface: 'label',
    context: 'Wake prefix lead before the background command name (trailing space separates the name; zh appends a wake tail after it)',
  },
  'chat.wake.commandName': {
    params: {},
    surface: 'label',
    context: 'Wake prefix when a background command woke the round and no task name is available',
  },
  'chat.wake.goalAdjusted': {
    params: {},
    surface: 'label',
    context: 'Leading prefix of a goal wake line when the /goal loop adjusted the goal (trailing space is significant)',
  },
  'chat.wake.goalContinued': {
    params: {},
    surface: 'label',
    context: 'Leading prefix of a goal wake line when the /goal loop resumed a goal (trailing space is significant)',
  },
  'chat.wake.goalIteration': {
    params: {},
    surface: 'label',
    context: 'Leading prefix of a goal wake line for a regular /goal loop iteration (trailing space is significant)',
  },
  'chat.wake.interrupted': {
    params: {},
    surface: 'label',
    context: 'Wake prefix for a round resumed after daemon restart (interrupted auto-wake)',
  },
  'chat.wake.scheduled': {
    params: {},
    surface: 'label',
    context: 'Wake prefix for a schedule-triggered round',
  },
  'chat.wake.subagentLead': {
    params: {},
    surface: 'label',
    context: 'Wake prefix lead before the subagent name (trailing space separates the name; zh appends a wake tail after it)',
  },
  'chat.wake.subagentName': {
    params: {},
    surface: 'label',
    context: 'Wake prefix when a subagent woke the round and no task name is available',
  },
  'chat.wake.taskLead': {
    params: {},
    surface: 'label',
    context: 'Generic wake prefix lead before the background task name when no finer origin is known',
  },
  'chat.wake.taskName': {
    params: {},
    surface: 'label',
    context: 'Wake prefix when a background task woke the round and no task name is available',
  },
});
