import { defineMessages } from '../define';

/**
 * 项目选择弹层域（P4b 批8）：ProjectSelect 公共项目组件（欢迎页/新建 Sunx 弹窗/定时任务/
 * 通道表单四消费方）下拉弹层的用户可见文案。行标签/设备段（projectRowLabel/pillDeviceLabel
 * 单点）复用 common.field.defaultWorkspace / common.field.thisPc；删除项复用
 * project.ops.delete.title，本域不重复登记。
 */
export const projectSelectMessages = defineMessages({
  'project.select.action.addProject': {
    params: {},
    surface: 'button',
    context: 'Bottom entry of the project pop-over that opens the create-project dialog',
  },
  'project.select.action.editProject': {
    params: {},
    surface: 'button',
    context: 'Row menu item that opens the edit-workspace-project dialog',
  },
  'project.select.action.remoteHostSettings': {
    params: {},
    surface: 'button',
    context: 'Remote row menu item that jumps to the remote-host settings pane',
  },
  'project.select.deviceFallback': {
    params: {},
    surface: 'label',
    context: 'Device segment fallback label for a remote row whose host has no display name',
  },
  'project.select.empty': {
    params: {},
    surface: 'notice',
    context: 'Project pop-over notice when no project matches the filter',
  },
  'project.select.filterLabel': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the project pop-over filter input',
  },
  'project.select.filterPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the project pop-over filter input',
  },
  'project.select.menuLabel': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the project pop-over menu',
  },
  'project.select.rowActions': {
    params: {},
    surface: 'description',
    context: 'Accessible name and tooltip of the row hover menu button for project actions',
  },
});
