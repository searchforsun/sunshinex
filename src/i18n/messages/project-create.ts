import { defineMessages } from '../define';

/**
 * 创建项目弹窗域（P4b 批8）：ProjectCreateDialog（公共项目组件·组件一）的用户可见文案。
 * 值逐字搬运自 gui/src 迁移源（值保真守卫对账）；This PC/Device/Project name/Loading…/
 * Cancel/Creating…/Edit/Add remote host/Choose folder 等跨面串复用 common.*、
 * remote-host.*、settings.* 既有键，本域不重复登记。
 */
export const projectCreateMessages = defineMessages({
  'project.create.action.addRemoteDevice': {
    params: {},
    surface: 'button',
    context: 'Device pop-over bottom entry that opens the add-remote-host dialog',
  },
  'project.create.action.changeFolder': {
    params: {},
    surface: 'button',
    context: 'Picked-folder row button that reopens the folder chooser',
  },
  'project.create.action.chooseFolder': {
    params: {},
    surface: 'button',
    context: 'Source-folder zone main label that opens the folder chooser',
  },
  'project.create.error.loadHosts': {
    params: {},
    surface: 'error',
    context: 'Error shown in the device pop-over when the remote host list fails to load',
  },
  'project.create.placeholder.name': {
    params: {},
    surface: 'label',
    context: 'Project name input placeholder',
  },
  'project.create.title': {
    params: {},
    surface: 'label',
    context: 'Create-project dialog title and its confirm button label',
  },
  'project.create.title.editHost': {
    params: { name: 'string' },
    surface: 'label',
    context: 'Edit-host dialog title for host {name}',
  },
});
