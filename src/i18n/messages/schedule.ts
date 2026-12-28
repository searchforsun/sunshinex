import { defineMessages } from '../define';

export const scheduleMessages = defineMessages({
  'schedule.action.create': {
    params: {},
    surface: 'button',
    context: 'Schedule page primary button that opens the new-task configuration page',
  },
  'schedule.action.createExample': {
    params: {},
    surface: 'label',
    context: 'Sample prompt prefilled into the composer when creating a schedule in-chat (menu entry for schedule creation)',
  },
  'schedule.action.customKeep': {
    params: {},
    surface: 'label',
    context: 'Cadence dropdown option shown only while editing a task whose stored recurrence is outside the five supported units',
  },
  'schedule.action.more': {
    params: {},
    surface: 'button',
    context: 'Per-card icon button that opens the schedule card action menu',
  },
  'schedule.action.moreCreate': {
    params: {},
    surface: 'button',
    context: 'Caret button next to the schedule page create button that opens the additional creation methods menu',
  },
  'schedule.action.openSession': {
    params: {},
    surface: 'button',
    context: 'Schedule runs table link that opens the session of a run',
  },
  'schedule.action.runHistory': {
    params: {},
    surface: 'button',
    context: 'Schedule card menu item that opens the run records; also reused as the records page heading',
  },
  'schedule.action.runNow': {
    params: {},
    surface: 'button',
    context: 'Schedule card menu item that triggers one immediate run',
  },
  'schedule.action.selectChannel': {
    params: {},
    surface: 'button',
    context: 'Channel-target pill placeholder text shown before a channel chat is picked',
  },
  'schedule.action.selectSunx': {
    params: {},
    surface: 'button',
    context: 'Sunx-target pill placeholder text shown before a Sunx session is picked',
  },
  'schedule.aria.deadlineHour': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the deadline picker hour wheel',
  },
  'schedule.aria.deadlineMinute': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the deadline picker minute wheel',
  },
  'schedule.aria.every': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the every-N numeric input in the schedule row',
  },
  'schedule.aria.instructionTarget': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the instruction target tab group in the schedule editor',
  },
  'schedule.aria.nextMonth': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the deadline calendar next-month button',
  },
  'schedule.aria.openMenu': {
    params: {},
    surface: 'label',
    context: 'Accessible name and tooltip of the floating button that reopens the collapsed main menu on the schedule page',
  },
  'schedule.aria.prevMonth': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the deadline calendar previous-month button',
  },
  'schedule.aria.repeat': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the cadence dropdown in the schedule row',
  },
  'schedule.chip.runs': {
    params: { count: 'number' },
    surface: 'label',
    context: 'Schedule card trailing chip stating how many times the task has run',
  },
  'schedule.col.duration': {
    params: {},
    surface: 'label',
    context: 'Schedule runs table column header for run duration',
  },
  'schedule.col.scheduled': {
    params: {},
    surface: 'label',
    context: 'Schedule runs table column header for the planned run time',
  },
  'schedule.col.session': {
    params: {},
    surface: 'label',
    context: 'Schedule runs table column header for the run session link',
  },
  'schedule.col.started': {
    params: {},
    surface: 'label',
    context: 'Schedule runs table column header for the actual start time',
  },
  'schedule.col.target': {
    params: {},
    surface: 'label',
    context: 'Schedule runs table column header for the run target',
  },
  'schedule.col.trigger': {
    params: {},
    surface: 'label',
    context: 'Schedule runs table column header for how the run was triggered',
  },
  'schedule.countdown.days': {
    params: { d: 'number', h: 'number' },
    surface: 'label',
    context: 'Schedule card countdown for a next run more than 24 hours away',
  },
  'schedule.countdown.hours': {
    params: { h: 'number' },
    surface: 'label',
    context: 'Schedule card countdown for a next run a whole number of hours away',
  },
  'schedule.countdown.hoursRemainder': {
    params: { h: 'number', rm: 'number' },
    surface: 'label',
    context: 'Schedule card countdown for a next run hours and minutes away',
  },
  'schedule.countdown.minutes': {
    params: { m: 'number' },
    surface: 'label',
    context: 'Schedule card countdown for a next run a whole number of minutes away',
  },
  'schedule.countdown.seconds': {
    params: { s: 'number' },
    surface: 'label',
    context: 'Schedule card countdown for a next run less than a minute away',
  },
  'schedule.cadence.day': {
    params: {},
    surface: 'label',
    context: 'Cadence dropdown option for daily recurrence',
  },
  'schedule.cadence.hour': {
    params: {},
    surface: 'label',
    context: 'Cadence dropdown option for hourly recurrence',
  },
  'schedule.cadence.minute': {
    params: {},
    surface: 'label',
    context: 'Cadence dropdown option for every-N-minutes recurrence',
  },
  'schedule.cadence.month': {
    params: {},
    surface: 'label',
    context: 'Cadence dropdown option for monthly recurrence',
  },
  'schedule.cadence.week': {
    params: {},
    surface: 'label',
    context: 'Cadence dropdown option for weekly recurrence',
  },
  'schedule.duration.hms': {
    params: { h: 'number', m: 'number', s: 'number' },
    surface: 'label',
    context: 'Schedule runs table duration cell at or above one hour',
  },
  'schedule.duration.ms': {
    params: { m: 'number', s: 'number' },
    surface: 'label',
    context: 'Schedule runs table duration cell at or above one minute',
  },
  'schedule.duration.s': {
    params: { s: 'number' },
    surface: 'label',
    context: 'Schedule runs table duration cell below one minute',
  },
  'schedule.error.channelRequired': {
    params: {},
    surface: 'error',
    context: 'Save validation error when the channel target has no chat picked',
  },
  'schedule.error.deadlineAfterStart': {
    params: {},
    surface: 'error',
    context: 'Save validation error when the deadline is not after the schedule start',
  },
  'schedule.error.instructionRequired': {
    params: {},
    surface: 'error',
    context: 'Save validation error when the instruction body is empty',
  },
  'schedule.error.pickWorkspaceFirst': {
    params: {},
    surface: 'notice',
    context: 'Target-session picker empty state when no concrete workspace is selected',
  },
  'schedule.error.sunxRequired': {
    params: {},
    surface: 'error',
    context: 'Save validation error when the Sunx target has no session picked',
  },
  'schedule.error.titleRequired': {
    params: {},
    surface: 'error',
    context: 'Save validation error when the task title is empty',
  },
  'schedule.error.weekdayRequired': {
    params: {},
    surface: 'error',
    context: 'Save validation error when weekly cadence has no weekday selected',
  },
  'schedule.field.channelChat': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the channel-chat target pill in the schedule editor',
  },
  'schedule.field.dayOfMonth': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the month day-of-month multi-select trigger and its listbox',
  },
  'schedule.field.deadline': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the deadline picker pill and its dialog',
  },
  'schedule.field.defaultGroup': {
    params: {},
    surface: 'label',
    context: 'Fallback group label for Sunx sessions that belong to the default group',
  },
  'schedule.field.hour': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the hour dropdown in the schedule time selects',
  },
  'schedule.field.instruction': {
    params: {},
    surface: 'label',
    context: 'Field label and composer label for the schedule task instruction body',
  },
  'schedule.field.minute': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the minute dropdown in the schedule time selects',
  },
  'schedule.field.next': {
    params: {},
    surface: 'label',
    context: 'Schedule card label in front of the next-run countdown',
  },
  'schedule.field.schedule': {
    params: {},
    surface: 'label',
    context: 'Field label and group accessible name of the schedule row in the editor',
  },
  'schedule.field.sunxSession': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the Sunx-target pill; also the fallback card label for Sunx tasks without a snapshot label',
  },
  'schedule.field.targetSession': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the pinned-session pill for project-target schedule tasks',
  },
  'schedule.field.time': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the hour:minute time selects group and the deadline time column label',
  },
  'schedule.field.title': {
    params: {},
    surface: 'label',
    context: 'Field label of the schedule task title input',
  },
  'schedule.field.totalRuns': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the schedule card run-count chip',
  },
  'schedule.field.unnamedChat': {
    params: {},
    surface: 'label',
    context: 'Fallback chat title for channel bindings without any recorded title',
  },
  'schedule.field.until': {
    params: {},
    surface: 'label',
    context: 'Prefix before the deadline timestamp in the schedule hint and the deadline pill label',
  },
  'schedule.field.weekdays': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the weekday multi-select trigger and its listbox',
  },
  'schedule.filter.completed': {
    params: {},
    surface: 'button',
    context: 'Schedule page filter tab for tasks whose last run succeeded',
  },
  'schedule.filter.running': {
    params: {},
    surface: 'button',
    context: 'Schedule page filter tab for tasks whose last run is still running',
  },
  'schedule.hint.next': {
    params: {},
    surface: 'label',
    context: 'Prefix before the next-run preview timestamp in the schedule editor hint line',
  },
  'schedule.monthDay.list': {
    params: { days: 'string' },
    surface: 'label',
    context: 'Day-of-month list frame; {days} is the locale-joined day numbers',
  },
  'schedule.notice.triggered': {
    params: {},
    surface: 'notice',
    context: 'Toast shown after manually triggering one schedule run',
  },
  'schedule.placeholder.filterChannel': {
    params: {},
    surface: 'label',
    context: 'Search input placeholder in the channel-chat target picker',
  },
  'schedule.placeholder.filterSessions': {
    params: {},
    surface: 'label',
    context: 'Search input placeholder in the pinned-session picker',
  },
  'schedule.placeholder.filterSunx': {
    params: {},
    surface: 'label',
    context: 'Search input placeholder in the Sunx session target picker',
  },
  'schedule.placeholder.instruction': {
    params: {},
    surface: 'label',
    context: 'Instruction composer placeholder example in the schedule editor',
  },
  'schedule.state.customKept': {
    params: {},
    surface: 'label',
    context: 'Inline note in the schedule row while editing a task with a custom cadence',
  },
  'schedule.state.dueNow': {
    params: {},
    surface: 'label',
    context: 'Schedule card countdown text when the next run time has arrived',
  },
  'schedule.state.ended': {
    params: {},
    surface: 'label',
    context: 'Schedule card countdown text for tasks that reached their deadline',
  },
  'schedule.state.followSession': {
    params: {},
    surface: 'label',
    context: 'Model pill text for the follow-current-session mode in the schedule editor',
  },
  'schedule.state.newSessionEachRun': {
    params: {},
    surface: 'label',
    context: 'Pinned-session pill text and picker row for the default create-a-new-session-per-run mode',
  },
  'schedule.state.noDeadline': {
    params: {},
    surface: 'label',
    context: 'Deadline pill text and clear button label when no deadline is set',
  },
  'schedule.state.open': {
    params: {},
    surface: 'label',
    context: 'Sub-label marking a session row as currently open in place',
  },
  'schedule.state.paused': {
    params: {},
    surface: 'label',
    context: 'Schedule card countdown text for disabled tasks',
  },
  'schedule.state.pinnedSession': {
    params: {},
    surface: 'label',
    context: 'Pinned-session pill text when a session is pinned but its title is unknown',
  },
  'schedule.state.untitled': {
    params: {},
    surface: 'label',
    context: 'Initial title value of a new schedule task',
  },
  'schedule.status.failed': {
    params: {},
    surface: 'label',
    context: 'Run status label for failed runs; also the schedule page filter tab for last-run-failed tasks',
  },
  'schedule.status.interrupted': {
    params: {},
    surface: 'label',
    context: 'Run status label for interrupted runs',
  },
  'schedule.status.late': {
    params: {},
    surface: 'label',
    context: 'Prefix of the runs table note shown when a run started more than a minute after its schedule',
  },
  'schedule.status.noChannels': {
    params: {},
    surface: 'notice',
    context: 'Channel-chat target picker empty state when no bindings exist',
  },
  'schedule.status.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Target picker empty state when the filter matches no rows',
  },
  'schedule.status.noRuns': {
    params: {},
    surface: 'notice',
    context: 'Run records empty state for a task that never ran',
  },
  'schedule.status.noSunx': {
    params: {},
    surface: 'notice',
    context: 'Sunx target picker empty state when no sessions exist',
  },
  'schedule.status.noTasks': {
    params: {},
    surface: 'notice',
    context: 'Schedule page list empty state for the all filter',
  },
  'schedule.status.noCompletedTasks': {
    params: {},
    surface: 'notice',
    context: 'Schedule page list empty state for the completed filter',
  },
  'schedule.status.noFailedTasks': {
    params: {},
    surface: 'notice',
    context: 'Schedule page list empty state for the failed filter',
  },
  'schedule.status.noRunningTasks': {
    params: {},
    surface: 'notice',
    context: 'Schedule page list empty state for the running filter',
  },
  'schedule.status.noWorkspaceSessions': {
    params: {},
    surface: 'notice',
    context: 'Pinned-session picker empty state when the selected workspace has no sessions',
  },
  'schedule.status.skipped': {
    params: {},
    surface: 'label',
    context: 'Run status label for skipped runs',
  },
  'schedule.status.stopped': {
    params: {},
    surface: 'label',
    context: 'Run status label for stopped runs',
  },
  'schedule.status.succeeded': {
    params: {},
    surface: 'label',
    context: 'Run status label for successful runs',
  },
  'schedule.summary.custom': {
    params: {},
    surface: 'label',
    context: 'Human summary line for a task kept on its original custom recurrence',
  },
  'schedule.summary.day1': {
    params: { time: 'string' },
    surface: 'label',
    context: 'Human summary for a daily task with interval 1; selected only when every === 1',
  },
  'schedule.summary.dayN': {
    params: { every: 'number', time: 'string' },
    surface: 'label',
    context: 'Human summary for a daily task with interval greater than 1',
  },
  'schedule.summary.minute': {
    params: { every: 'number' },
    surface: 'label',
    context: 'Human summary for an every-N-minutes task',
  },
  'schedule.summary.month1': {
    params: { days: 'string', time: 'string' },
    surface: 'label',
    context: 'Human summary for a monthly task with interval 1; selected only when every === 1',
  },
  'schedule.summary.monthN': {
    params: { every: 'number', days: 'string', time: 'string' },
    surface: 'label',
    context: 'Human summary for a monthly task with interval greater than 1',
  },
  'schedule.summary.week1': {
    params: { days: 'string', time: 'string' },
    surface: 'label',
    context: 'Human summary for a weekly task with interval 1; selected only when every === 1',
  },
  'schedule.summary.weekN': {
    params: { every: 'number', days: 'string', time: 'string' },
    surface: 'label',
    context: 'Human summary for a weekly task with interval greater than 1',
  },
  'schedule.target.sunx': {
    params: {},
    surface: 'label',
    context: 'Target kind label for Sunx sessions (brand name, identical in both locales)',
  },
  'schedule.title.edit': {
    params: {},
    surface: 'label',
    context: 'Heading of the schedule editor when editing an existing task',
  },
  'schedule.title.new': {
    params: {},
    surface: 'label',
    context: 'Heading of the schedule editor when creating a task',
  },
  'schedule.title.page': {
    params: {},
    surface: 'label',
    context: 'Heading of the schedule task list page',
  },
  'schedule.trigger.catchUp': {
    params: {},
    surface: 'label',
    context: 'Run trigger label for catch-up runs',
  },
  'schedule.trigger.manual': {
    params: {},
    surface: 'label',
    context: 'Run trigger label for manual runs',
  },
  'schedule.trigger.schedule': {
    params: {},
    surface: 'label',
    context: 'Run trigger label for runs fired by the schedule itself',
  },
  'schedule.unit.atMinute': {
    params: {},
    surface: 'label',
    context: 'Inline connective before the minute dropdown in the hourly cadence row',
  },
  'schedule.unit.days': {
    params: {},
    surface: 'label',
    context: 'Inline unit word after the every-N input in the daily cadence row',
  },
  'schedule.unit.every': {
    params: {},
    surface: 'label',
    context: 'Inline word before the every-N input in the schedule row',
  },
  'schedule.unit.hours': {
    params: {},
    surface: 'label',
    context: 'Inline unit word after the every-N input in the hourly cadence row',
  },
  'schedule.unit.min': {
    params: {},
    surface: 'label',
    context: 'Unit word after the late-run delay minutes in the runs table note',
  },
  'schedule.unit.minutes': {
    params: {},
    surface: 'label',
    context: 'Inline unit word after the every-N input in the minutes cadence row',
  },
  'schedule.unit.months': {
    params: {},
    surface: 'label',
    context: 'Inline unit word after the every-N input in the monthly cadence row',
  },
  'schedule.unit.pastHour': {
    params: {},
    surface: 'label',
    context: 'Inline connective after the minute dropdown in the hourly cadence row',
  },
  'schedule.unit.weeks': {
    params: {},
    surface: 'label',
    context: 'Inline unit word after the every-N input in the weekly cadence row',
  },
  'schedule.weekday.fri': {
    params: {},
    surface: 'label',
    context: 'Friday short name used in weekday pickers, calendar headers and summaries',
  },
  'schedule.weekday.mon': {
    params: {},
    surface: 'label',
    context: 'Monday short name used in weekday pickers, calendar headers and summaries',
  },
  'schedule.weekday.sat': {
    params: {},
    surface: 'label',
    context: 'Saturday short name used in weekday pickers, calendar headers and summaries',
  },
  'schedule.weekday.sun': {
    params: {},
    surface: 'label',
    context: 'Sunday short name used in weekday pickers, calendar headers and summaries',
  },
  'schedule.weekday.thu': {
    params: {},
    surface: 'label',
    context: 'Thursday short name used in weekday pickers, calendar headers and summaries',
  },
  'schedule.weekday.tue': {
    params: {},
    surface: 'label',
    context: 'Tuesday short name used in weekday pickers, calendar headers and summaries',
  },
  'schedule.weekday.wed': {
    params: {},
    surface: 'label',
    context: 'Wednesday short name used in weekday pickers, calendar headers and summaries',
  },
});
