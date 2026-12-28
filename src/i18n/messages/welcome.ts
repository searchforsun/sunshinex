import { defineMessages } from '../define';

/**
 * 欢迎页域（P4b 批8）：新建/编辑 Sunx 弹窗（NewSunxDialog）、发送前切换/隔离分支/隔离说明
 * 三全局弹窗（welcome-send-dialogs）、欢迎页 composer（WelcomeComposer）、分支弹层
 * （welcome-branch-menu）、$/# 面板空态（welcome-overlays）、发送/图片/分支三 hook
 * （use-welcome-send/images/branch）的用户可见文案。
 * 值逐字搬运自 gui/src 迁移源（值保真守卫对账）；Cancel/Save/Create/Loading…/Default
 * workspace/Group/Workspace project 等跨面串复用 common.*、channel.*、schedule.* 既有键，
 * 本域不重复登记。
 */
export const welcomeMessages = defineMessages({
  'welcome.action.chooseWorkspaceProject': {
    params: {},
    surface: 'button',
    context: 'Accessible name of the workspace-project chooser bar in the new-Sunx dialog and the welcome composer',
  },
  'welcome.branch.create': {
    params: {},
    surface: 'button',
    context: 'Branch pop-over plus-button label for creating a branch from the filter input',
  },
  'welcome.branch.createFailed': {
    params: {},
    surface: 'error',
    context: 'Hint prefix shown when creating a branch from the welcome page fails',
  },
  'welcome.branch.current': {
    params: {},
    surface: 'label',
    context: 'Badge on the branch row currently checked out',
  },
  'welcome.branch.empty': {
    params: {},
    surface: 'notice',
    context: 'Branch pop-over notice when no branch matches the filter',
  },
  'welcome.branch.fetch': {
    params: {},
    surface: 'button',
    context: 'Branch pop-over button that fetches remote branches',
  },
  'welcome.branch.fetchFailed': {
    params: {},
    surface: 'notice',
    context: 'Branch pop-over note when a fetch produced no new remote branches',
  },
  'welcome.branch.fetched': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Branch pop-over note after fetching {count} remote branches',
  },
  'welcome.branch.fetchedCached': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Branch pop-over note when {count} branches were created from cached remote refs after a failed fetch',
  },
  'welcome.branch.filterLabel': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the branch pop-over filter input that also creates new branches',
  },
  'welcome.branch.filterPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the branch pop-over filter input',
  },
  'welcome.branch.held': {
    params: {},
    surface: 'label',
    context: 'Badge on a branch checked out by another workspace',
  },
  'welcome.branch.heldTip': {
    params: {},
    surface: 'description',
    context: 'Tooltip explaining a branch is checked out by another workspace',
  },
  'welcome.branch.menuLabel': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the welcome branch pop-over menu',
  },
  'welcome.branch.upToDate': {
    params: {},
    surface: 'notice',
    context: 'Branch pop-over note when remote branches are already up to date',
  },
  'welcome.composer.addContext': {
    params: {},
    surface: 'description',
    context: 'Tooltip of the welcome composer plus button that opens the context panel',
  },
  'welcome.composer.chooseProject': {
    params: {},
    surface: 'label',
    context: 'Welcome composer project bar label when no project is picked yet',
  },
  'welcome.composer.currentBranch': {
    params: {},
    surface: 'label',
    context: 'Tooltip prefix naming the current git branch on the branch pill',
  },
  'welcome.composer.isolate': {
    params: {},
    surface: 'button',
    context: 'Label of the workspace isolation pill',
  },
  'welcome.composer.isolateOnTip': {
    params: {},
    surface: 'description',
    context: 'Tooltip on the isolation pill while isolation is armed, offering click-to-turn-off',
  },
  'welcome.composer.placeholder.default': {
    params: {},
    surface: 'label',
    context: 'Welcome composer placeholder inviting a goal with @ and / hints',
  },
  'welcome.composer.placeholder.office': {
    params: {},
    surface: 'label',
    context: 'Welcome composer placeholder in office mode without syntax hints',
  },
  'welcome.composer.switchAtSend': {
    params: {},
    surface: 'label',
    context: 'Tooltip prefix naming the branch that will be switched to at send',
  },
  'welcome.composer.tagline': {
    params: {},
    surface: 'label',
    context: 'Welcome page hero headline',
  },
  'welcome.heading.newSession': {
    params: {},
    surface: 'label',
    context: 'Headline of the empty-chat welcome hero before the first user message (pairs with welcome.composer.tagline)',
  },
  'welcome.composer.voiceStop': {
    params: {},
    surface: 'description',
    context: 'Tooltip of the voice button while listening',
  },
  'welcome.error.dirMissing': {
    params: {},
    surface: 'error',
    context: 'Friendly error when the picked working directory no longer exists at submit time',
  },
  'welcome.error.notSupported': {
    params: {},
    surface: 'error',
    context: 'Rejection message when the connection lacks the git commit-checkout face needed for switch-and-send',
  },
  'welcome.images.limitHint': {
    params: { max: 'number' },
    surface: 'notice',
    context: 'Hint shown when attached images exceed the per-message limit of {max}',
  },
  'welcome.newSunx.action.chooseGroup': {
    params: {},
    surface: 'button',
    context: 'Accessible name of the group chooser bar and its pop-over in the new-Sunx dialog',
  },
  'welcome.newSunx.action.newGroup': {
    params: {},
    surface: 'button',
    context: 'Group pop-over bottom entry that opens the new-group dialog',
  },
  'welcome.newSunx.empty.groups': {
    params: {},
    surface: 'notice',
    context: 'Group pop-over notice when no group matches the filter',
  },
  'welcome.newSunx.error.charterLoad': {
    params: {},
    surface: 'error',
    context: 'New-Sunx dialog error when the current charter cannot be loaded for editing',
  },
  'welcome.newSunx.field.charter': {
    params: {},
    surface: 'label',
    context: 'Charter field label in the new-Sunx dialog',
  },
  'welcome.newSunx.field.name': {
    params: {},
    surface: 'label',
    context: 'Name field label in the new-Sunx dialog',
  },
  'welcome.newSunx.filter.groups': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the group pop-over filter input',
  },
  'welcome.newSunx.placeholder.charter': {
    params: {},
    surface: 'label',
    context: 'Charter textarea placeholder in the new-Sunx dialog',
  },
  'welcome.newSunx.placeholder.filterGroups': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the group pop-over filter input',
  },
  'welcome.newSunx.placeholder.name': {
    params: {},
    surface: 'label',
    context: 'Name input placeholder in the new-Sunx dialog',
  },
  'welcome.newSunx.title.edit': {
    params: {},
    surface: 'label',
    context: 'New-Sunx dialog title in edit mode',
  },
  'welcome.newSunx.title.new': {
    params: {},
    surface: 'label',
    context: 'New-Sunx dialog title in create mode',
  },
  'welcome.overlay.empty': {
    params: {},
    surface: 'notice',
    context: 'Reference palette empty hint when no entry matches the query',
  },
  'welcome.overlay.emptyNoAgents': {
    params: {},
    surface: 'notice',
    context: 'Reference palette empty hint when no sub-agent or team is registered at all',
  },
  'welcome.send.branch.createIsolate': {
    params: {},
    surface: 'button',
    context: 'Primary button in the isolation branch dialogs that creates the branch and isolates',
  },
  'welcome.send.branch.nameLabel': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the new-branch-name input in the isolation branch dialogs',
  },
  'welcome.send.branch.namePlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the new-branch-name input; empty means auto-generated',
  },
  'welcome.send.branch.pickAnother': {
    params: {},
    surface: 'button',
    context: 'Button in the isolation branch dialogs that reopens the branch menu',
  },
  'welcome.send.field.commitMessage': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the commit message input in the switch-and-send dialog',
  },
  'welcome.send.field.commitMessageOptional': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the commit message input; empty uses the default message',
  },
  'welcome.send.heldBranch.body': {
    params: {},
    surface: 'notice',
    context: 'Held-branch dialog body telling the user to pick another branch or create a new one',
  },
  'welcome.send.heldBranch.title': {
    params: {},
    surface: 'label',
    context: 'Held-branch dialog title; the held branch name follows',
  },
  'welcome.send.iso.body': {
    params: {},
    surface: 'notice',
    context: 'Isolation confirm dialog body explaining the dedicated branch copy',
  },
  'welcome.send.iso.confirm': {
    params: {},
    surface: 'button',
    context: 'Isolation confirm dialog primary button',
  },
  'welcome.send.iso.headline': {
    params: {},
    surface: 'notice',
    context: 'Isolation confirm dialog headline naming the git worktree isolation',
  },
  'welcome.send.iso.title': {
    params: {},
    surface: 'label',
    context: 'Isolation confirm dialog title',
  },
  'welcome.send.isoBranch.body': {
    params: { current: 'string' },
    surface: 'notice',
    context: 'Isolation branch dialog body explaining branch {current} is held by the main workspace',
  },
  'welcome.send.isoBranch.headline': {
    params: {},
    surface: 'notice',
    context: 'Isolation branch dialog headline sentence',
  },
  'welcome.send.isoBranch.title': {
    params: {},
    surface: 'label',
    context: 'Isolation branch dialog title',
  },
  'welcome.send.switch.busy': {
    params: {},
    surface: 'button',
    context: 'Confirm button label while branch differences are being counted',
  },
  'welcome.send.switch.counting': {
    params: {},
    surface: 'notice',
    context: 'Switch-and-send dialog body while branch differences are being counted',
  },
  'welcome.send.switch.dirtyDetail': {
    params: { dirtyAdded: 'number', dirtyDeleted: 'number' },
    surface: 'notice',
    context: 'Switch-and-send dialog body quantifying uncommitted changes (+{dirtyAdded} −{dirtyDeleted}) that will be committed first',
  },
  'welcome.send.switch.dirtyNote': {
    params: {},
    surface: 'notice',
    context: 'Switch-and-send dialog body when the diff stat is unavailable',
  },
  'welcome.send.switch.noDiff': {
    params: {},
    surface: 'notice',
    context: 'Switch-and-send dialog body when the branches have no file differences',
  },
  'welcome.send.switch.target': {
    params: {},
    surface: 'notice',
    context: 'Switch-and-send dialog lead-in; the target branch name follows',
  },
  'welcome.send.switch.title': {
    params: {},
    surface: 'label',
    context: 'Switch-and-send dialog title and confirm button label',
  },
  'welcome.send.switch.updateDetail': {
    params: { added: 'number', deleted: 'number', files: 'number' },
    surface: 'notice',
    context: 'Switch-and-send dialog body quantifying the update of {files} files (+{added} −{deleted})',
  },
});
