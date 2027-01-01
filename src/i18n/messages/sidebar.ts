import { defineMessages } from '../define';

/**
 * 侧栏/项目菜单域（P4b 批9）：ProjectMenu 及其分区件（projects/search/util/sunx/channels/
 * recents/archive-group/pinned-section）+ 分支切换确认弹窗（branch-switch）+ 会话候选聚合
 * （use-session-picks）的用户可见文案。同文已登记键直接复用（common/shell/welcome/schedule/
 * project.select/channel/storage 各域），本域不重复登记。
 */
export const sidebarMessages = defineMessages({
  'sidebar.action.archive': {
    params: {},
    surface: 'button',
    context: 'Row-level archive icon button on sidebar session rows and pinned rows',
  },
  'sidebar.action.confirmArchive': {
    params: {},
    surface: 'button',
    context: 'Armed red confirm state of the row-level archive morph button on sidebar rows',
  },
  'sidebar.action.pin': {
    params: {},
    surface: 'button',
    context: 'Row-level pin button on sidebar session rows',
  },
  'sidebar.action.unpin': {
    params: {},
    surface: 'button',
    context: 'Row-level unpin button on pinned session rows',
  },
  'sidebar.archive.emptyChannels': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the archive layer scoped to archived channel sessions',
  },
  'sidebar.archive.emptySessions': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the general archive layer scoped to regular sessions',
  },
  'sidebar.archive.emptySunx': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the archive layer scoped to archived Sunx sessions',
  },
  'sidebar.archive.exit': {
    params: {},
    surface: 'button',
    context: 'X button that leaves the archive layer back to the project list',
  },
  'sidebar.archive.titleChannels': {
    params: {},
    surface: 'label',
    context: 'Projects section head title when the archive layer is scoped to channel sessions',
  },
  'sidebar.archive.titleSunx': {
    params: {},
    surface: 'label',
    context: 'Projects section head title when the archive layer is scoped to Sunx sessions',
  },
  'sidebar.archive.unarchive': {
    params: {},
    surface: 'button',
    context: 'Row-level unarchive (restore) button on archived session rows',
  },
  'sidebar.branch.commitAndSwitch': {
    params: {},
    surface: 'button',
    context: 'Confirm button that commits dirty changes and checks out the selected branch',
  },
  'sidebar.branch.commitLabel': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the commit message input in the dirty-tree branch switch dialog',
  },
  'sidebar.branch.commitPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the commit message input; empty input uses the default commit message',
  },
  'sidebar.branch.committing': {
    params: {},
    surface: 'button',
    context: 'Busy label of the confirm button while the commit-and-checkout is in flight',
  },
  'sidebar.branch.counting': {
    params: {},
    surface: 'notice',
    context: 'Dialog body while the branch diff stat is still loading',
  },
  'sidebar.branch.countingShort': {
    params: {},
    surface: 'button',
    context: 'Busy label of the confirm button while the branch diff stat is still loading',
  },
  'sidebar.branch.createSwitchTo': {
    params: {},
    surface: 'notice',
    context: 'Dialog target line prefix when the selected branch will be created first',
  },
  'sidebar.branch.dirtyCommit': {
    params: { added: 'number', deleted: 'number' },
    surface: 'notice',
    context: 'Dirty-tree dialog body: uncommitted +/- lines will be committed before switching',
  },
  'sidebar.branch.mayBlock': {
    params: {},
    surface: 'notice',
    context: 'Dialog body fallback when the diff stat is unavailable (fetch failed)',
  },
  'sidebar.branch.noDiff': {
    params: {},
    surface: 'notice',
    context: 'Dialog body when the two branches have zero differing files',
  },
  'sidebar.branch.switchAria': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the branch switch confirmation dialog',
  },
  'sidebar.branch.switchBtn': {
    params: {},
    surface: 'button',
    context: 'Confirm button label for a clean-tree branch checkout',
  },
  'sidebar.branch.switching': {
    params: {},
    surface: 'button',
    context: 'Busy label of the confirm button while the branch checkout is in flight',
  },
  'sidebar.branch.switchTo': {
    params: {},
    surface: 'notice',
    context: 'Dialog target line prefix for an existing branch checkout',
  },
  'sidebar.branch.willUpdate': {
    params: { added: 'number', deleted: 'number', files: 'number' },
    surface: 'notice',
    context: 'Clean-tree dialog body: workspace file count and +/- line totals after switching',
  },
  'sidebar.card.copyBranch': {
    params: {},
    surface: 'button',
    context: 'Copy button on the session hover card branch row',
  },
  'sidebar.card.copyChatId': {
    params: {},
    surface: 'button',
    context: 'Copy button on the session hover card chat id row (channel sessions)',
  },
  'sidebar.card.copyName': {
    params: {},
    surface: 'button',
    context: 'Copy button on the session hover card name row',
  },
  'sidebar.card.copyProjectPath': {
    params: {},
    surface: 'button',
    context: 'Copy button on the session hover card path row for project sessions',
  },
  'sidebar.card.copyWorkspacePath': {
    params: {},
    surface: 'button',
    context: 'Copy button on the session hover card path row for channel sessions (chat workspace)',
  },
  'sidebar.channels.archivedEntry': {
    params: {},
    surface: 'button',
    context: 'Channel group head archive button that opens the channel-scoped archive layer',
  },
  'sidebar.channels.settings': {
    params: {},
    surface: 'button',
    context: 'Channel group row settings icon button that opens the remote access dialog',
  },
  'sidebar.group.collapse': {
    params: {},
    surface: 'button',
    context: 'Recents tail control that resets the visible window back to the default size',
  },
  'sidebar.group.noSessions': {
    params: {},
    surface: 'notice',
    context: 'Empty state line inside an expanded project group with zero sessions',
  },
  'sidebar.group.sessionCount': {
    params: {},
    surface: 'label',
    context: 'Accessible name prefix of the group count chip; the count number is appended by the caller',
  },
  'sidebar.group.showMore': {
    params: {},
    surface: 'button',
    context: 'Tail control that extends a truncated session list to its full size',
  },
  'sidebar.menu.close': {
    params: {},
    surface: 'button',
    context: 'Tooltip of the panel-left button that collapses the project menu',
  },
  'sidebar.menu.remoteConnected': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the footer phone icon while a mobile remote-control tunnel is connected',
  },
  'sidebar.menu.remoteControl': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the footer phone icon that opens the mobile expose dialog',
  },
  'sidebar.menu.tokenExpired': {
    params: {},
    surface: 'error',
    context: 'Sidebar action error message when the daemon answered 401 with a stale serve token',
  },
  'sidebar.projects.actions': {
    params: {},
    surface: 'button',
    context: 'Tooltip of the group head more (…) actions button',
  },
  'sidebar.projects.addFolder': {
    params: {},
    surface: 'button',
    context: 'Section head button that opens the create-project dialog for a folder',
  },
  'sidebar.projects.empty': {
    params: {},
    surface: 'notice',
    context: 'Projects section empty state when no visible workspace remains',
  },
  'sidebar.projects.hostSettings': {
    params: {},
    surface: 'button',
    context: 'Remote row menu item that opens the remote host settings pane',
  },
  'sidebar.projects.loading': {
    params: {},
    surface: 'notice',
    context: 'First-load placeholder while the workspace list is being fetched',
  },
  'sidebar.projects.newChatIn': {
    params: {},
    surface: 'button',
    context: 'Group row plus button that opens a new chat composed in that project',
  },
  'sidebar.projects.openDirectory': {
    params: {},
    surface: 'button',
    context: 'Group row directory button that opens the project directory tab',
  },
  'sidebar.projects.removalMode': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the radio group choosing how a project is removed in the remove-project dialog',
  },
  'sidebar.projects.remove': {
    params: {},
    surface: 'button',
    context: 'Group menu item and dialog title for removing a project from the sidebar (data kept)',
  },
  'sidebar.projects.removeAndDelete': {
    params: {},
    surface: 'button',
    context: 'Confirm button of the remove dialog in its delete-sessions variant',
  },
  'sidebar.projects.removeAsk': {
    params: { name: 'string' },
    surface: 'notice',
    context: 'Remove dialog question naming the project being removed from the sidebar list',
  },
  'sidebar.projects.removeDanger': {
    params: {},
    surface: 'notice',
    context: 'Remove dialog warning shown while the delete-all-sessions checkbox is checked',
  },
  'sidebar.projects.removeDeleteAll': {
    params: {},
    surface: 'label',
    context: 'Checkbox label that escalates the remove dialog into a permanent session purge',
  },
  'sidebar.projects.removeDeleteAllSessions': {
    params: {},
    surface: 'label',
    context: 'Option title of the destructive removal mode in the remove-project dialog',
  },
  'sidebar.projects.removeDeleteAllSessionsDesc': {
    params: {},
    surface: 'description',
    context: 'Consequence description under the remove-and-delete-all-sessions option in the remove-project dialog',
  },
  'sidebar.projects.removeKeep': {
    params: {},
    surface: 'notice',
    context: 'Remove dialog note shown while the delete checkbox is unchecked',
  },
  'sidebar.projects.removeLeftAsk': {
    params: { name: 'string' },
    surface: 'notice',
    context: 'Lead question of the two-option remove-project dialog in the sidebar project menu',
  },
  'sidebar.projects.removeNote': {
    params: {},
    surface: 'notice',
    context: 'Remove dialog explainer that removing only hides the project and re-adding restores sessions',
  },
  'sidebar.projects.removeOnly': {
    params: {},
    surface: 'button',
    context: 'Confirm button of the remove-project dialog when sessions are kept',
  },
  'sidebar.projects.removeSidebarOnly': {
    params: {},
    surface: 'label',
    context: 'Option title of the non-destructive removal mode in the remove-project dialog',
  },
  'sidebar.projects.removeSidebarOnlyDesc': {
    params: {},
    surface: 'description',
    context: 'Consequence description under the remove-from-sidebar-only option in the remove-project dialog',
  },
  'sidebar.projects.runningSession': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the collapsed group running-session blue dot',
  },
  'sidebar.projects.runningTip': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the collapsed group running-session blue dot',
  },
  'sidebar.projects.sortCreated': {
    params: {},
    surface: 'button',
    context: 'Project sort option: order by creation time, newest first',
  },
  'sidebar.projects.sortLabel': {
    params: {},
    surface: 'button',
    context: 'Projects section head sort button tooltip and menu accessible name',
  },
  'sidebar.projects.sortNatural': {
    params: {},
    surface: 'button',
    context: 'Project sort option: natural order by project name',
  },
  'sidebar.projects.sortUpdated': {
    params: {},
    surface: 'button',
    context: 'Project sort option: order by last activity time, newest first',
  },
  'sidebar.recents.empty': {
    params: {},
    surface: 'notice',
    context: 'Recents section empty state when no recent session exists',
  },
  'sidebar.search.catActions': {
    params: {},
    surface: 'label',
    context: 'Search category chip for runnable actions',
  },
  'sidebar.search.catScheduled': {
    params: {},
    surface: 'label',
    context: 'Search category chip for scheduled tasks',
  },
  'sidebar.search.dueNow': {
    params: {},
    surface: 'label',
    context: 'Schedule row meta when the next run time has already passed',
  },
  'sidebar.search.inDays': {
    params: { d: 'number' },
    surface: 'label',
    context: 'Schedule row meta countdown in days until the next run',
  },
  'sidebar.search.inHours': {
    params: { h: 'number' },
    surface: 'label',
    context: 'Schedule row meta countdown in hours until the next run',
  },
  'sidebar.search.inMinutes': {
    params: { m: 'number' },
    surface: 'label',
    context: 'Schedule row meta countdown in minutes until the next run',
  },
  'sidebar.search.loadingArtifacts': {
    params: {},
    surface: 'notice',
    context: 'Loading placeholder of the recent artifacts section in the sidebar global search',
  },
  'sidebar.search.loadingSchedules': {
    params: {},
    surface: 'notice',
    context: 'Loading placeholder of the search scheduled-tasks section',
  },
  'sidebar.search.loadingSessions': {
    params: {},
    surface: 'notice',
    context: 'Loading placeholder of the search sessions section',
  },
  'sidebar.search.loadingSunx': {
    params: {},
    surface: 'notice',
    context: 'Loading placeholder of the search SUNX section',
  },
  'sidebar.search.noActions': {
    params: {},
    surface: 'notice',
    context: 'Empty result line of the search actions section',
  },
  'sidebar.search.noProjects': {
    params: {},
    surface: 'notice',
    context: 'Empty result line of the search projects section',
  },
  'sidebar.search.noSchedules': {
    params: {},
    surface: 'notice',
    context: 'Empty result line of the search scheduled-tasks section',
  },
  'sidebar.search.noSessions': {
    params: {},
    surface: 'notice',
    context: 'Empty result line of the search sessions section',
  },
  'sidebar.search.noSettings': {
    params: {},
    surface: 'notice',
    context: 'Empty result line of the search settings section',
  },
  'sidebar.search.noSunx': {
    params: {},
    surface: 'notice',
    context: 'Empty result line of the search SUNX section',
  },
  'sidebar.search.placeholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the global sidebar search input',
  },
  'sidebar.search.recentArtifacts': {
    params: {},
    surface: 'label',
    context: 'Section head for recent artifact hits in the sidebar global search',
  },
  'sidebar.search.scheduledIdle': {
    params: {},
    surface: 'label',
    context: 'Schedule row meta when the job has a next run time but is idle',
  },
  'sidebar.search.title': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the global sidebar search dialog',
  },
  'sidebar.section.pinned': {
    params: {},
    surface: 'label',
    context: 'Section head title of the pinned sessions group',
  },
  'sidebar.section.recents': {
    params: {},
    surface: 'label',
    context: 'Section head title of the recent sessions group; also the source label of recent session picks',
  },
  'sidebar.section.sessions': {
    params: {},
    surface: 'label',
    context: 'Search results section head for sessions; also the search category chip',
  },
  'sidebar.section.sunx': {
    params: {},
    surface: 'label',
    context: 'Search results section head and category chip for Sunx sessions',
  },
  'sidebar.session.createdAt': {
    params: { time: 'string' },
    surface: 'label',
    context: 'Session meta segment: local creation time (hover card row and tooltip meta line)',
  },
  'sidebar.session.runs': {
    params: { runs: 'number' },
    surface: 'label',
    context: 'Session meta segment: agent run count (usage stats opt-in)',
    plural: true,
  },
  'sidebar.session.scheduledIcon': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the clock icon marking a schedule-executed session row',
  },
  'sidebar.session.steps': {
    params: { steps: 'number' },
    surface: 'label',
    context: 'Session meta segment: agent step count (usage stats opt-in)',
    plural: true,
  },
  'sidebar.subagent.definitions': {
    params: {},
    surface: 'label',
    context: 'At-mention panel group head for sub-agent catalog definitions',
  },
  'sidebar.subagent.done': {
    params: {},
    surface: 'label',
    context: 'Sub-agent run status label for a finished run',
  },
  'sidebar.subagent.failed': {
    params: {},
    surface: 'label',
    context: 'Sub-agent run status label for a failed run',
  },
  'sidebar.subagent.running': {
    params: {},
    surface: 'label',
    context: 'Sub-agent run status label for a running or pending run',
  },
  'sidebar.subagent.stopped': {
    params: {},
    surface: 'label',
    context: 'Sub-agent run status label for a stopped run',
  },
  'sidebar.sunx.groupSource': {
    params: {},
    surface: 'label',
    context: 'Source label of SUNX group rows in the session picks panel',
  },
  'sidebar.sunx.memberCount': {
    params: {},
    surface: 'label',
    context: 'Accessible name prefix of the SUNX group member count chip; the count number is appended by the caller',
  },
  'sidebar.sunx.newGroup': {
    params: {},
    surface: 'button',
    context: 'SUNX section head button that opens the new group dialog',
  },
  'sidebar.sunx.newInGroup': {
    params: {},
    surface: 'button',
    context: 'SUNX group row button that creates a new Sunx inside that group',
  },
  'sidebar.sunx.noGroups': {
    params: {},
    surface: 'notice',
    context: 'SUNX section empty state when no group remains after default-group elision',
  },
  'sidebar.sunx.noSunx': {
    params: {},
    surface: 'notice',
    context: 'Empty state line inside an expanded SUNX group with zero members',
  },
  'sidebar.sunx.openGroupChat': {
    params: {},
    surface: 'button',
    context: 'SUNX group row button that opens the group chat page',
  },
  'sidebar.sunx.sortLabel': {
    params: {},
    surface: 'button',
    context: 'SUNX section head sort button tooltip and menu accessible name',
  },
  'sidebar.sunx.sortName': {
    params: {},
    surface: 'button',
    context: 'SUNX sort option: order by display name',
  },
  'sidebar.sunx.sortRecent': {
    params: {},
    surface: 'button',
    context: 'SUNX sort option: order by recent activity',
  },
});
