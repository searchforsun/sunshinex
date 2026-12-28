import { defineMessages } from '../define';

/**
 * 群聊域（P4b 批13）：群聊页（GroupChatPage/group-page-parts/group-side-panels/
 * group-message-view 的呈现 chrome）与新建群组弹窗（NewGroupDialog）的用户可见文案——
 * group.menu（顶栏 ⋯ 菜单）、group.toggle（成员交互显隐）、group.panel/group.search
 * （右侧 SUNX 面板与查询侧栏）、group.palette/group.member（@ 面板与成员状态）、
 * group.send（发送守卫错误）、group.pills（权限/模型 pill「跟随成员」档）、
 * group.ask（ask 弹窗）、group.settings（群聊设置弹窗）、group.delete（删除确认）、
 * group.new（新建群组）、group.mention/group.target/group.role（气泡 @/发送给/群主）。
 * 同文已登记键直接复用（common/welcome/schedule/tabs/sidebar/channel 各域），本域不重复登记。
 */
export const groupMessages = defineMessages({
  'group.ask.from': {
    params: {},
    surface: 'label',
    context: 'Source head of the group ask dock card naming the asking member',
  },
  'group.ask.skip': {
    params: {},
    surface: 'button',
    context: 'Dismiss button of the group ask dock card',
  },
  'group.ask.submit': {
    params: {},
    surface: 'button',
    context: 'Submit button of the group ask dock card',
  },
  'group.composer.placeholder': {
    params: {},
    surface: 'description',
    context: 'Label and placeholder of the group composer input explaining @ mentions and @all dispatch',
  },
  'group.delete.body': {
    params: {},
    surface: 'notice',
    context: 'Body of the delete-group confirmation dialog',
  },
  'group.empty.assignTasks': {
    params: { group: 'string' },
    surface: 'notice',
    context: 'Empty-state headline of the group page naming the group',
  },
  'group.member.awaitingInput': {
    params: {},
    surface: 'label',
    context: 'Status tag of a group member with a pending ask card',
  },
  'group.member.notOpen': {
    params: {},
    surface: 'label',
    context: 'Status tag of a group member whose session is not open',
  },
  'group.menu.copyOwnerId': {
    params: {},
    surface: 'button',
    context: 'Group menu item copying the group owner id',
  },
  'group.menu.delete': {
    params: {},
    surface: 'button',
    context: 'Group menu item deleting the group; also the delete dialog title and confirm button',
  },
  'group.menu.newSunx': {
    params: {},
    surface: 'button',
    context: 'Group menu item opening the new-Sunx dialog',
  },
  'group.menu.rename': {
    params: {},
    surface: 'label',
    context: 'Group menu item renaming the group; also the rename dialog title and accessible name',
  },
  'group.menu.settings': {
    params: {},
    surface: 'label',
    context: 'Group menu item opening the group settings dialog; also the dialog title and accessible name',
  },
  'group.mention.allChip': {
    params: {},
    surface: 'label',
    context: 'Display word of the mention-all chip inside a bubble; the underlying token stays verbatim',
  },
  'group.mention.allToken': {
    params: {},
    surface: 'label',
    context: 'Current-language form of the mention-all token inserted into the composer',
  },
  'group.new.nameLabel': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the group name input in the new-group dialog',
  },
  'group.new.namePlaceholder': {
    params: {},
    surface: 'description',
    context: 'Placeholder of the group name input with its length budget',
  },
  'group.page.addToChat': {
    params: {},
    surface: 'button',
    context: 'Selection overlay action inserting the selected snippet into the group composer',
  },
  'group.page.aria': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the group chat page overlay',
  },
  'group.page.loadEarlier': {
    params: {},
    surface: 'button',
    context: 'Pagination button loading earlier group messages',
  },
  'group.page.loading': {
    params: {},
    surface: 'notice',
    context: 'Cold-open status line while the group room first loads',
  },
  'group.palette.allMembers': {
    params: {},
    surface: 'button',
    context: 'Row 0 of the @ palette picking all members',
  },
  'group.palette.membersHead': {
    params: {},
    surface: 'label',
    context: 'Section head of the plus panel listing group members for @ insertion',
  },
  'group.palette.refsEmpty': {
    params: {},
    surface: 'notice',
    context: 'Reference palette empty hint when no sub-agents or teams are registered',
  },
  'group.pills.followMembers': {
    params: {},
    surface: 'label',
    context: 'Group-exclusive pill and menu row meaning each member keeps its own model/permission/effort',
  },
  'group.pills.followMembersDesc': {
    params: {},
    surface: 'description',
    context: 'Description of the follow-members permission row in the group mode menu',
  },
  'group.pills.permission': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the permission pill and its mode menu on the group page',
  },
  'group.panel.resize': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the side panel resizer',
  },
  'group.panel.resizeTip': {
    params: {},
    surface: 'label',
    context: 'Tooltip of the side panel resizer',
  },
  'group.panel.sunx': {
    params: {},
    surface: 'label',
    context: 'Tooltip and accessible name of the right-hand SUNX panel and its topbar toggle',
  },
  'group.panel.sunxTitle': {
    params: {},
    surface: 'label',
    context: 'Head title of the SUNX panel',
  },
  'group.role.owner': {
    params: {},
    surface: 'label',
    context: 'Badge marking the group owner as message target or search hit',
  },
  'group.search.placeholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder and accessible name of the group search input',
  },
  'group.search.resize': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the search panel resizer',
  },
  'group.search.title': {
    params: {},
    surface: 'label',
    context: 'Head title, panel accessible name and topbar toggle tooltip of the group search panel',
  },
  'group.send.cmdNoImages': {
    params: {},
    surface: 'error',
    context: 'Send guard error when a group command is sent with attached images',
  },
  'group.send.destructiveSingle': {
    params: {},
    surface: 'error',
    context: 'Send guard error when a destructive group command targets more than one member or @all',
  },
  'group.send.needMember': {
    params: {},
    surface: 'error',
    context: 'Send guard error when a group command targets no member',
  },
  'group.settings.badNumber': {
    params: {},
    surface: 'error',
    context: 'Validation error when a group settings numeric field is not an integer within 0-1000',
  },
  'group.settings.duplicateGuard': {
    params: {},
    surface: 'label',
    context: 'Group settings switch blocking duplicate member messages',
  },
  'group.settings.loopGuard': {
    params: {},
    surface: 'label',
    context: 'Group settings field capping member-to-member message loop depth',
  },
  'group.settings.loopPlaceholder': {
    params: { count: 'number' },
    surface: 'description',
    context: 'Placeholder of the loop-guard field with its default cap',
  },
  'group.settings.rateLimit': {
    params: {},
    surface: 'label',
    context: 'Group settings field capping member-to-member messages per minute',
  },
  'group.settings.rateLimitPlaceholder': {
    params: { count: 'number' },
    surface: 'description',
    context: 'Placeholder of the rate-limit field with its default cap',
  },
  'group.target.to': {
    params: {},
    surface: 'label',
    context: 'Source-line prefix before the message target on member messages',
  },
  'group.toggle.hide': {
    params: {},
    surface: 'label',
    context: 'Tooltip/switch label hiding member interaction messages',
  },
  'group.toggle.interactions': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the member-interactions visibility toggle button',
  },
  'group.toggle.show': {
    params: {},
    surface: 'label',
    context: 'Tooltip/switch label showing member interaction messages',
  },
});
