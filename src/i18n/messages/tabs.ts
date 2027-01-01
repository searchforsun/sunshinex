import { defineMessages } from '../define';

/**
 * 页签域（P4b 批10）：gui/src/tabs 全家族的用户可见文案——标签条/标签搜索（strip/tabsearch）、
 * 各页签体（web/diff/turndiff/directory/terminal/agenttranscript/board/sunxboard/insight 五面板/
 * registry 标题表/骨架）、终端下栏（terminaldock）与小件（tab-bits 经 common 复用）。页签间共用
 * 词汇登记在 tabs.common / tabs.subagent / tabs.title 族；与 settings.raw.field.file、
 * settings.nav.memory、common.status.* 等同文键直接复用，本域不重复登记。
 */
export const tabsMessages = defineMessages({
  'tabs.agenttranscript.collapseRows': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the external-agent round brand row that collapses the tool and thinking rows of that round',
  },
  'tabs.agenttranscript.emptyHint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the subagent transcript tab when the agent logged nothing in this session',
  },
  'tabs.agenttranscript.emptyTitle': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the subagent transcript tab with zero activity entries',
  },
  'tabs.agenttranscript.expandRows': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the external-agent round brand row that expands the tool and thinking rows of that round',
  },
  'tabs.agenttranscript.running': {
    params: { dur: 'string' },
    surface: 'label',
    context: 'External-agent round brand status while the round is streaming, with elapsed time appended',
  },
  'tabs.agenttranscript.scrollToBottom': {
    params: {},
    surface: 'label',
    context: 'Tip of the jump-down button pinned to the bottom-right of the subagent transcript tab',
  },
  'tabs.agenttranscript.worked': {
    params: {},
    surface: 'label',
    context: 'External-agent round brand status after the round finished, without elapsed time',
  },
  'tabs.agenttranscript.workedFor': {
    params: { dur: 'string' },
    surface: 'label',
    context: 'External-agent round brand status after the round finished, with elapsed time appended',
  },
  'tabs.bgtasks.emptyHint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the background commands tab',
  },
  'tabs.bgtasks.emptyTitle': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the background commands tab with zero rows',
  },
  'tabs.bgtasks.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the background commands tab when the search filter matches nothing',
  },
  'tabs.bgtasks.outputTruncated': {
    params: {},
    surface: 'notice',
    context: 'Inline suffix marking that only the last 4KB of an exec output tail is shown',
  },
  'tabs.bgtasks.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder and accessible name of the search input in the background commands tab',
  },
  'tabs.bgtasks.stopFailed': {
    params: {},
    surface: 'error',
    context: 'Error banner prefix when stopping a background task or subagent run failed',
  },
  'tabs.board.agentTeamsEmpty': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the agent teams tab before any team exists',
  },
  'tabs.board.agentTeamsHint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the agent teams tab',
  },
  'tabs.board.busy': {
    params: {},
    surface: 'label',
    context: 'Member row state tag while that member is executing a task',
  },
  'tabs.board.idle': {
    params: {},
    surface: 'label',
    context: 'Member row state tag while that member has no running task',
  },
  'tabs.board.loadingGraph': {
    params: {},
    surface: 'notice',
    context: 'Suspense fallback of the orchestration view while the DAG view chunk loads',
  },
  'tabs.board.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the agent teams tab when the search filter matches nothing',
  },
  'tabs.board.noMembers': {
    params: {},
    surface: 'notice',
    context: 'Members view empty state when the team has no living members',
  },
  'tabs.board.orchestration': {
    params: {},
    surface: 'button',
    context: 'Team card view toggle switching to the orchestration DAG view',
  },
  'tabs.board.refreshFailed': {
    params: {},
    surface: 'error',
    context: 'Error banner prefix when the agent teams snapshot refresh failed',
  },
  'tabs.board.refreshing': {
    params: {},
    surface: 'button',
    context: 'Busy tip of the agent teams tab refresh button while the snapshot fetch is in flight',
  },
  'tabs.board.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder and aria label of the agent teams tab search input',
  },
  'tabs.board.tasks': {
    params: {},
    surface: 'button',
    context: 'Team card view toggle switching to the task list view',
  },
  'tabs.board.teamFallback': {
    params: {},
    surface: 'label',
    context: 'Fallback team card name when neither snapshot name nor team id is available',
  },
  'tabs.board.viewSubagent': {
    params: {},
    surface: 'label',
    context: 'Tip of a task row that opens the executing subagent transcript',
  },
  'tabs.common.clearSearch': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the clear button in the shared list search input',
  },
  'tabs.common.confirmAgain': {
    params: {},
    surface: 'label',
    context: 'Armed tip of two-step confirm buttons across tab panels: first click arms, second click executes',
  },
  'tabs.common.copyCommand': {
    params: {},
    surface: 'button',
    context: 'Tip of the copy button on an expanded exec command detail',
  },
  'tabs.common.created': {
    params: {},
    surface: 'label',
    context: 'Tip prefix of row creation-time stamps across tab panels',
  },
  'tabs.common.deleteFailed': {
    params: {},
    surface: 'error',
    context: 'Error banner prefix when a memory or learned-skill row delete failed',
  },
  'tabs.common.elapsed': {
    params: {},
    surface: 'label',
    context: 'Tip prefix of row duration stamps across tab panels',
  },
  'tabs.directory.browseDevice': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the device switch group (remote host / this PC) in the directory tab head',
  },
  'tabs.directory.browseRemote': {
    params: {},
    surface: 'button',
    context: 'Tip of the device switch button returning to the session remote device tree',
  },
  'tabs.directory.browseThisPc': {
    params: {},
    surface: 'button',
    context: 'Tip of the device switch button browsing the local host file tree',
  },
  'tabs.directory.catFiles': {
    params: {},
    surface: 'label',
    context: 'Search hit category chip restricting results to files',
  },
  'tabs.directory.catFolders': {
    params: {},
    surface: 'label',
    context: 'Search hit category chip restricting results to folders',
  },
  'tabs.directory.collapseAll': {
    params: {},
    surface: 'button',
    context: 'Head action button that collapses every expanded directory of the tree',
  },
  'tabs.directory.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Search hit area empty state when the server index returned zero hits',
  },
  'tabs.directory.remoteHost': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the device switch button for the session remote device',
  },
  'tabs.directory.searching': {
    params: {},
    surface: 'notice',
    context: 'Search hit area placeholder while the server-side tree search is in flight',
  },
  'tabs.directory.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the directory tab file filter input (server-backed full-depth search)',
  },
  'tabs.directory.truncated': {
    params: {},
    surface: 'notice',
    context: 'Inline marker after a truncated tree layer or truncated search hit list',
  },
  'tabs.diff.branchSwitchFailed': {
    params: {},
    surface: 'error',
    context: 'Error banner prefix when a branch switch from the review tab failed',
  },
  'tabs.diff.changesArea': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the staged/unstaged area dropdown in the review tab bar',
  },
  'tabs.diff.commit': {
    params: {},
    surface: 'button',
    context: 'Confirm button of the review tab commit composer',
  },
  'tabs.diff.commitPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the review tab commit message textarea',
  },
  'tabs.diff.commitStaged': {
    params: {},
    surface: 'button',
    context: 'Review tab action that opens the commit composer for staged changes',
  },
  'tabs.diff.confirmArm': {
    params: {},
    surface: 'label',
    context: 'Armed tip prefix of review tab icon buttons; the action label is appended by the caller',
  },
  'tabs.diff.discard': {
    params: {},
    surface: 'button',
    context: 'Row-level action discarding that file unstaged changes',
  },
  'tabs.diff.discardAll': {
    params: {},
    surface: 'button',
    context: 'Review tab action discarding every unstaged change (two-step confirm)',
  },
  'tabs.diff.emptyHint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the review tab with a clean working tree',
  },
  'tabs.diff.emptyTitle': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the review tab with zero staged and unstaged files',
  },
  'tabs.diff.openFile': {
    params: {},
    surface: 'label',
    context: 'Tip of a review tab file name button that opens the file preview tab',
  },
  'tabs.diff.push': {
    params: {},
    surface: 'button',
    context: 'Review tab action pushing committed changes to the remote',
  },
  'tabs.diff.stageAll': {
    params: {},
    surface: 'button',
    context: 'Review tab action staging every unstaged change',
  },
  'tabs.diff.staged': {
    params: {},
    surface: 'label',
    context: 'Area dropdown option and current-area label for staged changes',
  },
  'tabs.diff.unstage': {
    params: {},
    surface: 'button',
    context: 'Row-level action unstaging that file',
  },
  'tabs.diff.unstageAll': {
    params: {},
    surface: 'button',
    context: 'Review tab action unstaging every staged change (two-step confirm)',
  },
  'tabs.diff.unstaged': {
    params: {},
    surface: 'label',
    context: 'Area dropdown option and current-area label for unstaged changes',
  },
  'tabs.externalSession.firstMessage': {
    params: {},
    surface: 'label',
    context: 'First message textarea field label in the new external session dialog',
  },
  'tabs.externalSession.firstMessageHint': {
    params: {},
    surface: 'description',
    context: 'Hint under the first message field in the new external session dialog',
  },
  'tabs.externalSession.newTitle': {
    params: {},
    surface: 'label',
    context: 'Title of the modal dialog for opening a new external agent session',
  },
  'tabs.externalSession.openFailed': {
    params: {},
    surface: 'error',
    context: 'Error banner prefix in the new external session dialog when opening the session failed',
  },
  'tabs.externalSession.options': {
    params: {},
    surface: 'button',
    context: 'Toggle button label and tip of the collapsible session options group in the new external session dialog',
  },
  'tabs.externalSession.profile': {
    params: {},
    surface: 'label',
    context: 'Profile select field label in the new external session dialog',
  },
  'tabs.externalStrip.promptPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the inline follow-up prompt input in the external agent control strip',
  },
  'tabs.goal.adjust': {
    params: {},
    surface: 'button',
    context: 'Action button on a goal card that opens the goal adjustment dialog',
  },
  'tabs.goal.adjustPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the goal adjustment dialog textarea',
  },
  'tabs.goal.adjustTitle': {
    params: {},
    surface: 'label',
    context: 'Title and accessible name of the goal adjustment dialog in the goal tab',
  },
  'tabs.goal.apply': {
    params: {},
    surface: 'button',
    context: 'Confirm button of the goal adjustment dialog applying the adjusted goal',
  },
  'tabs.goal.continue': {
    params: {},
    surface: 'button',
    context: 'Action button on a paused goal card that resumes the goal run',
  },
  'tabs.goal.durationMinSec': {
    params: { m: 'number', s: 'number' },
    surface: 'label',
    context: 'Goal run duration formatted as minutes and seconds',
  },
  'tabs.goal.durationSeconds': {
    params: { total: 'number' },
    surface: 'label',
    context: 'Goal run duration under one minute formatted in seconds, with the whole-second count',
  },
  'tabs.goal.emptyHint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the goal tab pointing at the /goal command',
  },
  'tabs.goal.emptyTitle': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the goal tab when the session has zero goals',
  },
  'tabs.goal.end': {
    params: {},
    surface: 'button',
    context: 'Action button on a running goal card that ends the goal run',
  },
  'tabs.goal.iterCannotSatisfy': {
    params: {},
    surface: 'label',
    context: 'Status label on a goal iteration row judged impossible to satisfy',
  },
  'tabs.goal.iterFixVerify': {
    params: {},
    surface: 'label',
    context: 'Goal iteration name shown on goal round rows after the first in the goal tab and in the chat turn head',
  },
  'tabs.goal.iterNotPassed': {
    params: {},
    surface: 'label',
    context: 'Status label on a goal iteration row whose verification did not pass',
  },
  'tabs.goal.iterPassed': {
    params: {},
    surface: 'label',
    context: 'Status label on a goal iteration row whose acceptance criteria all passed',
  },
  'tabs.goal.iterVerifying': {
    params: {},
    surface: 'label',
    context: 'Status label on a goal iteration row while its acceptance criteria are being verified',
  },
  'tabs.goal.iterWork': {
    params: {},
    surface: 'label',
    context: 'Goal iteration name shown on the first goal round row in the goal tab and in the chat turn head',
  },
  'tabs.goal.iterWorking': {
    params: {},
    surface: 'label',
    context: 'Status label on a goal iteration row while that round is executing',
  },
  'tabs.goal.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the goal tab when the search filter matches nothing',
  },
  'tabs.goal.noVerdictDetails': {
    params: {},
    surface: 'notice',
    context: 'Expanded goal iteration body placeholder when no verdict criteria were recorded',
  },
  'tabs.goal.pause': {
    params: {},
    surface: 'button',
    context: 'Action button on a running goal card that pauses the goal run',
  },
  'tabs.goal.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder and accessible name of the search input in the goal tab',
  },
  'tabs.goal.statusCompleted': {
    params: {},
    surface: 'label',
    context: 'Status label on a goal card after the goal was completed',
  },
  'tabs.goal.statusEnded': {
    params: {},
    surface: 'label',
    context: 'Status label on a goal card after the user ended the goal',
  },
  'tabs.goal.statusNotCompleted': {
    params: {},
    surface: 'label',
    context: 'Status label on a goal card when the goal ended without being satisfied',
  },
  'tabs.goal.statusPaused': {
    params: {},
    surface: 'label',
    context: 'Status label on a goal card or goal iteration row while paused',
  },
  'tabs.goal.statusRunning': {
    params: {},
    surface: 'label',
    context: 'Status label on a goal card while the goal run is running',
  },
  'tabs.insight.noProject': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the memory and learned skills tabs when no project workspace is selected',
  },
  'tabs.learned.emptyHint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the learned skills tab',
  },
  'tabs.learned.emptyHintProject': {
    params: {},
    surface: 'notice',
    context: 'Learned skills tab placeholder hint when no project workspace is selected',
  },
  'tabs.learned.emptyTitle': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the learned skills tab with zero learned entries',
  },
  'tabs.learned.noDescription': {
    params: {},
    surface: 'label',
    context: 'Fallback body of a learned skill row whose description is missing',
  },
  'tabs.learned.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the learned skills tab when the search filter matches nothing',
  },
  'tabs.learned.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder and accessible name of the search input in the learned skills tab',
  },
  'tabs.memory.emptyHint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the persistent memory tab',
  },
  'tabs.memory.emptyHintProject': {
    params: {},
    surface: 'notice',
    context: 'Memory tab placeholder hint when no project workspace is selected',
  },
  'tabs.memory.emptyTitle': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the persistent memory tab with zero rows',
  },
  'tabs.memory.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the persistent memory tab when the search filter matches nothing',
  },
  'tabs.memory.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder and accessible name of the search input in the persistent memory tab',
  },
  'tabs.newtab.desc.agents': {
    params: {},
    surface: 'description',
    context: 'Short description of the agent teams tab type card on the new tab page',
  },
  'tabs.newtab.desc.artifacts': {
    params: {},
    surface: 'description',
    context: 'Short description of the artifacts tab type card on the new tab page',
  },
  'tabs.newtab.desc.bgtasks': {
    params: {},
    surface: 'description',
    context: 'Short description of the background commands tab type card on the new tab page',
  },
  'tabs.newtab.desc.diff': {
    params: {},
    surface: 'description',
    context: 'Short description of the review tab type card on the new tab page',
  },
  'tabs.newtab.desc.goal': {
    params: {},
    surface: 'description',
    context: 'Short description of the goal tab type card on the new tab page',
  },
  'tabs.newtab.desc.learned': {
    params: {},
    surface: 'description',
    context: 'Short description of the learned skills tab type card on the new tab page',
  },
  'tabs.newtab.desc.memory': {
    params: {},
    surface: 'description',
    context: 'Short description of the memory tab type card on the new tab page',
  },
  'tabs.newtab.desc.plans': {
    params: {},
    surface: 'description',
    context: 'Short description of the plans tab type card on the new tab page',
  },
  'tabs.newtab.desc.sidechat': {
    params: {},
    surface: 'description',
    context: 'Short description of the side chat tab type card on the new tab page',
  },
  'tabs.newtab.desc.subagents': {
    params: {},
    surface: 'description',
    context: 'Short description of the subagents tab type card on the new tab page',
  },
  'tabs.newtab.desc.tasks': {
    params: {},
    surface: 'description',
    context: 'Short description of the todos tab type card on the new tab page',
  },
  'tabs.newtab.desc.terminal': {
    params: {},
    surface: 'description',
    context: 'Short description of the terminal tab type card on the new tab page',
  },
  'tabs.newtab.desc.web': {
    params: {},
    surface: 'description',
    context: 'Short description of the web tab type card on the new tab page',
  },
  'tabs.newtab.group.agents': {
    params: {},
    surface: 'label',
    context: 'Group heading of tab types on the new tab page (agents and background tasks)',
  },
  'tabs.newtab.group.common': {
    params: {},
    surface: 'label',
    context: 'Group heading of tab types on the new tab page (commonly used tabs)',
  },
  'tabs.newtab.group.memory': {
    params: {},
    surface: 'label',
    context: 'Group heading of tab types on the new tab page (memory and learning)',
  },
  'tabs.newtab.group.review': {
    params: {},
    surface: 'label',
    context: 'Group heading of tab types on the new tab page (review and planning)',
  },
  'tabs.newtab.group.tools': {
    params: {},
    surface: 'label',
    context: 'Group heading of tab types on the new tab page (tools)',
  },
  'tabs.newtab.recent': {
    params: {},
    surface: 'label',
    context: 'Section heading and aria label of the recent items section on the new tab page',
  },
  'tabs.newtab.recentArtifacts': {
    params: {},
    surface: 'label',
    context: 'Group heading of recent artifacts on the new tab page',
  },
  'tabs.newtab.recentFiles': {
    params: {},
    surface: 'label',
    context: 'Group heading of recently opened files on the new tab page',
  },
  'tabs.newtab.recentWeb': {
    params: {},
    surface: 'label',
    context: 'Group heading of recently opened web pages on the new tab page',
  },
  'tabs.registry.goal': {
    params: {},
    surface: 'label',
    context: 'Title of the goal tab and its plus-menu entry',
  },
  'tabs.registry.newTab': {
    params: {},
    surface: 'label',
    context: 'Title of the new tab page tab',
  },
  'tabs.skeleton.loading': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the lazy tab-body loading skeleton',
  },
  'tabs.subagents.newExternal': {
    params: {},
    surface: 'button',
    context: 'Tip of the plus button on the subagents tab that opens the new external session dialog',
  },
  'tabs.subagents.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the subagents tab when the search filter matches nothing',
  },
  'tabs.subagents.operationFailed': {
    params: {},
    surface: 'error',
    context: 'Error banner prefix when an external session operation on the subagents tab failed',
  },
  'tabs.subagents.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder and accessible name of the search input in the subagents tab',
  },
  'tabs.sunxboard.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the Sunx board tab when the search filter matches nothing',
  },
  'tabs.sunxboard.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder and aria label of the Sunx board tab search input',
  },
  'tabs.time.today': {
    params: {},
    surface: 'label',
    context: 'Date group heading for list rows created today',
  },
  'tabs.time.undated': {
    params: {},
    surface: 'label',
    context: 'Date group heading for list rows without a timestamp',
  },
  'tabs.time.yesterday': {
    params: {},
    surface: 'label',
    context: 'Date group heading for list rows created yesterday',
  },
  'tabs.todo.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the todos tab when the search filter matches nothing',
  },
  'tabs.todo.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder and aria label of the todos tab search input',
  },
  'tabs.turndiff.backToSource': {
    params: {},
    surface: 'button',
    context: 'Turn-diff head button reopening the source file preview tab',
  },
  'tabs.turndiff.revertFailed': {
    params: {},
    surface: 'error',
    context: 'Inline error when the turn-restore call returned neither ok nor stale',
  },
  'tabs.turndiff.revertFile': {
    params: {},
    surface: 'button',
    context: 'Turn-diff head revert button accessible name (two-step confirm)',
  },
  'tabs.turndiff.revertHint': {
    params: {},
    surface: 'label',
    context: 'Tip of the turn-diff revert button explaining it restores the pre-turn state',
  },
  'tabs.turndiff.reverted': {
    params: {},
    surface: 'notice',
    context: 'Tip of the turn-diff revert button after the file was restored',
  },
  'tabs.turndiff.revertedDone': {
    params: {},
    surface: 'notice',
    context: 'Inline status banner after the file was restored to its pre-turn state',
  },
  'tabs.turndiff.stale': {
    params: {},
    surface: 'notice',
    context: 'Disabled revert button tip when a later turn changed the file again',
  },
  'tabs.turndiff.nothingToShow': {
    params: {},
    surface: 'error',
    context: 'Inline error when the turn-diff tab was opened without a file path',
  },
  'tabs.registry.review': {
    params: {},
    surface: 'label',
    context: 'Fallback title of the review (git changes) tab when no file or call id is known',
  },
  'tabs.registry.thisTurn': {
    params: {},
    surface: 'label',
    context: 'Fallback title of the turn-diff tab when no file path is known',
  },
  'tabs.registry.todos': {
    params: {},
    surface: 'label',
    context: 'Title of the session todos tab and its plus-menu entry',
  },
  'tabs.registry.plans': {
    params: {},
    surface: 'label',
    context: 'Title of the plans tab and its plus-menu entry',
  },
  'tabs.registry.agentTeams': {
    params: {},
    surface: 'label',
    context: 'Title of the agent teams tab and its plus-menu entry',
  },
  'tabs.registry.bgtasks': {
    params: {},
    surface: 'label',
    context: 'Title of the background commands tab and its plus-menu entry',
  },
  'tabs.registry.learned': {
    params: {},
    surface: 'label',
    context: 'Title of the learned skills tab and its plus-menu entry',
  },
  'tabs.registry.browser': {
    params: {},
    surface: 'label',
    context: 'Fallback title of the browser tab when no page title or url is known',
  },
  'tabs.registry.sideChat': {
    params: {},
    surface: 'label',
    context: 'Title of the side chat tab and the defensive empty-state title of its unupgraded shell',
  },
  'tabs.registry.sideChatDraft': {
    params: {},
    surface: 'label',
    context: 'Heading of the side chat draft page shown before the first send forks the session',
  },
  'tabs.registry.restoringSideChat': {
    params: {},
    surface: 'notice',
    context: 'Empty state title while a restored side chat session id is still being verified',
  },
  'tabs.registry.sideChatHint': {
    params: {},
    surface: 'notice',
    context: 'Explainer line under the side chat draft heading and defensive empty state',
  },
  'tabs.registry.artifacts': {
    params: {},
    surface: 'label',
    context: 'Title of the artifacts tab and its plus-menu entry',
  },
  'tabs.registry.sunxBoard': {
    params: {},
    surface: 'label',
    context: 'Title of the SUNX overview board tab',
  },
  'tabs.strip.coverMainChat': {
    params: {},
    surface: 'label',
    context: 'Tip of the tab-strip main-area toggle button while the main chat area is visible',
  },
  'tabs.strip.noSession': {
    params: {},
    surface: 'label',
    context: 'Tip of the disabled tab strip when no session is selected',
  },
  'tabs.strip.searchTabs': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the tab search trigger button, the search dialog, and its input',
  },
  'tabs.strip.showLess': {
    params: {},
    surface: 'button',
    context: 'Plus-menu tail item collapsing the menu back to the resident entries',
  },
  'tabs.strip.showMainChat': {
    params: {},
    surface: 'label',
    context: 'Tip of the tab-strip main-area toggle button while the main chat area is hidden',
  },
  'tabs.subagent.open': {
    params: {},
    surface: 'label',
    context: 'Tip of a background-task or team-member row that opens that subagent transcript',
  },
  'tabs.subagents.emptyHint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the subagents list tab',
  },
  'tabs.subagents.emptyTitle': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the subagents list tab with zero rows',
  },
  'tabs.subagents.stopInterrupts': {
    params: {},
    surface: 'button',
    context: 'Tip of the stop button on a sync subagent row, warning it interrupts the running turn',
  },
  'tabs.subagents.title': {
    params: {},
    surface: 'label',
    context: 'Title of the subagents list tab, its plus-menu entry, and the panel aria label',
  },
  'tabs.sunxboard.active': {
    params: {},
    surface: 'label',
    context: 'Per-card chip counting running tasks of that Sunx instance',
  },
  'tabs.sunxboard.activeTasks': {
    params: {},
    surface: 'label',
    context: 'Aggregate bar segment counting running tasks across all instances',
  },
  'tabs.sunxboard.awaiting': {
    params: {},
    surface: 'label',
    context: 'Aggregate bar segment and card badge counting instances awaiting user input',
  },
  'tabs.sunxboard.cancelled': {
    params: {},
    surface: 'label',
    context: 'Aggregate bar segment and per-card chip counting cancelled tasks',
  },
  'tabs.sunxboard.emptyHint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the SUNX overview board',
  },
  'tabs.sunxboard.emptyTitle': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the SUNX overview board with zero instances',
  },
  'tabs.sunxboard.noTasks': {
    params: {},
    surface: 'notice',
    context: 'Card progress line when that instance has zero task activity',
  },
  'tabs.sunxboard.untitled': {
    params: {},
    surface: 'label',
    context: 'Card name fallback for a Sunx instance without a display name',
  },
  'tabs.sunxboard.waiting': {
    params: {},
    surface: 'label',
    context: 'Aggregate bar segment and per-card chip counting pending tasks',
  },
  'tabs.tabsearch.ageDays': {
    params: { d: 'number' },
    surface: 'label',
    context: 'Relative age of a tab entry in whole days',
  },
  'tabs.tabsearch.ageHours': {
    params: { h: 'number' },
    surface: 'label',
    context: 'Relative age of a tab entry in whole hours',
  },
  'tabs.tabsearch.ageMinutes': {
    params: { m: 'number' },
    surface: 'label',
    context: 'Relative age of a tab entry in whole minutes',
  },
  'tabs.tabsearch.catClosed': {
    params: {},
    surface: 'label',
    context: 'Category chip restricting tab search results to recently closed tabs',
  },
  'tabs.tabsearch.catOpen': {
    params: {},
    surface: 'label',
    context: 'Category chip and section head for currently open tabs in the search popup',
  },
  'tabs.tabsearch.closeTab': {
    params: {},
    surface: 'button',
    context: 'Tip of the per-row close button in the tab search popup and the terminal dock tab close button',
  },
  'tabs.tabsearch.closedHead': {
    params: {},
    surface: 'label',
    context: 'Section head of the recently closed tab rows in the search popup',
  },
  'tabs.tabsearch.justNow': {
    params: {},
    surface: 'label',
    context: 'Relative age of a tab entry younger than one minute',
  },
  'tabs.tabsearch.noMatches': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the tab search popup when the filter matches nothing',
  },
  'tabs.tabsearch.searchPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the tab search popup input',
  },
  'tabs.terminal.askInSide': {
    params: {},
    surface: 'button',
    context: 'Terminal selection bar action sending the selected text as a side chat question',
  },
  'tabs.terminal.disconnected': {
    params: {},
    surface: 'notice',
    context: 'One-time grey line written into the terminal when the pty websocket closed unexpectedly',
  },
  'tabs.terminal.exitCode': {
    params: { code: 'number' },
    surface: 'notice',
    context: 'Status banner under the terminal after the shell process exited',
  },
  'tabs.terminal.exitWithCode': {
    params: { code: 'number' },
    surface: 'notice',
    context: 'Line written into the terminal scrollback when the shell process exited',
  },
  'tabs.terminal.fallback': {
    params: {},
    surface: 'notice',
    context: 'Degraded body of the terminal tab when rendering without a real browser layout (test guard)',
  },
  'tabs.terminal.title': {
    params: {},
    surface: 'label',
    context: 'Title of the terminal tab plus-menu entry and the terminal dock default tab name',
  },
  'tabs.terminaldock.hide': {
    params: {},
    surface: 'button',
    context: 'Tip of the terminal dock panel close button that only hides the panel',
  },
  'tabs.terminaldock.new': {
    params: {},
    surface: 'button',
    context: 'Tip of the terminal dock plus button appending a new terminal tab',
  },
  'tabs.terminaldock.rename': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the terminal dock tab rename input',
  },
  'tabs.terminaldock.resize': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the terminal dock drag handle adjusting the dock height',
  },
  'tabs.web.back': {
    params: {},
    surface: 'button',
    context: 'Web tab toolbar back button (history navigation)',
  },
  'tabs.web.customSize': {
    params: {},
    surface: 'button',
    context: 'Web tab toolbar toggle for the device-emulation fixed viewport mode',
  },
  'tabs.web.emptyHint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the web tab telling the user to paste or type a URL',
  },
  'tabs.web.emptyTitle': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the web tab with no page open',
  },
  'tabs.web.fitWindow': {
    params: {},
    surface: 'label',
    context: 'Device-emulation scale option fitting the viewport into the panel',
  },
  'tabs.web.forward': {
    params: {},
    surface: 'button',
    context: 'Web tab toolbar forward button (history navigation)',
  },
  'tabs.web.openDevtools': {
    params: {},
    surface: 'button',
    context: 'Web tab more-menu item opening DevTools attached to the embedded page',
  },
  'tabs.web.openInBrowser': {
    params: {},
    surface: 'button',
    context: 'Web tab more-menu item opening the current page in the system browser',
  },
  'tabs.web.pickElement': {
    params: {},
    surface: 'button',
    context: 'Web tab toolbar button toggling element-pick mode on the embedded page',
  },
  'tabs.web.pickUnavailable': {
    params: {},
    surface: 'error',
    context: 'Inline alert when element picking failed on the current page',
  },
  'tabs.web.reload': {
    params: {},
    surface: 'button',
    context: 'Web tab toolbar reload button reloading the current page',
  },
  'tabs.web.scale': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the device-emulation scale dropdown button and its menu',
  },
  'tabs.web.urlPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the web tab URL input',
  },
  'tabs.web.viewportHeight': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the device-emulation viewport height input',
  },
  'tabs.web.viewportWidth': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the device-emulation viewport width input',
  },
  'tabs.taskdag.end': {
    params: {},
    surface: 'label',
    context: 'Task DAG terminal node marking where the task chain ends',
  },
  'tabs.taskdag.start': {
    params: {},
    surface: 'label',
    context: 'Task DAG terminal node marking where the task chain starts',
  },
  'tabs.todo.empty': {
    params: {},
    surface: 'notice',
    context: 'Todo cards tab empty-state title',
  },
  'tabs.todo.emptyHint': {
    params: {},
    surface: 'notice',
    context: 'Todo cards tab empty-state hint pointing at the agent todo list',
  },
  'tabs.todo.untitled': {
    params: {},
    surface: 'label',
    context: 'Fallback goal line of a todo batch card with no goal title',
  },
});
