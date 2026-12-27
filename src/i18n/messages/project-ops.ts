import { defineMessages } from '../define';

/**
 * 工作区项目操作域（P4b 批7）：工作区项目删除弹窗（use-delete-workspace——ProjectSelect
 * 行菜单与侧栏项目组头菜单共用单点）与编辑项目弹窗（use-rename-workspace）的用户可见文案。
 * 值逐字搬运自 gui/src 迁移源（值保真守卫对账）；取消/保存等通用串复用 common.action.*，
 * Device/Project name/This PC 等跨面字段标签复用 common.field.*，本域不重复登记。
 */
export const projectOpsMessages = defineMessages({
  'project.ops.copy.channelName': {
    params: {},
    surface: 'button',
    context: 'Copy button next to each still-bound channel name in the delete-blocked list',
  },
  'project.ops.copy.sessionTitle': {
    params: {},
    surface: 'button',
    context: 'Copy button next to each still-bound session title in the delete-blocked list',
  },
  'project.ops.delete.checkingRefs': {
    params: {},
    surface: 'notice',
    context: 'Delete dialog note while workspace references are being fetched',
  },
  'project.ops.delete.channelsBound': {
    params: {},
    surface: 'notice',
    context: 'Delete dialog warning listing channels still bound to the project',
  },
  'project.ops.delete.confirm': {
    params: { name: 'string' },
    surface: 'notice',
    context: 'Delete dialog body asking to confirm deletion of project {name}',
  },
  'project.ops.delete.noSessions': {
    params: {},
    surface: 'notice',
    context: 'Delete dialog note when the project has no sessions left',
  },
  'project.ops.delete.note': {
    params: {},
    surface: 'notice',
    context: 'Delete dialog note explaining app-data cleanup and that the project source folder is untouched',
  },
  'project.ops.delete.sessionsBound': {
    params: { count: 'number' },
    surface: 'notice',
    context: 'Delete dialog warning that {count} sessions still live in the project and must be deleted first',
  },
  'project.ops.delete.title': {
    params: {},
    surface: 'label',
    context: 'Delete workspace project dialog title and its confirm button label',
  },
  'project.ops.rename.sourceFolder': {
    params: {},
    surface: 'label',
    context: 'Edit-project dialog read-only field label for the project source folder',
  },
  'project.ops.rename.title': {
    params: {},
    surface: 'label',
    context: 'Edit-project dialog title',
  },
});
