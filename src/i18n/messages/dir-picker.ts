import { defineMessages } from '../define';

/**
 * 目录选择器域（P4b 批8；批10 扩目录浏览内嵌件 DirBrowsePanel）：DirPicker 两段式弹窗
 * （源选择/目录浏览，G3.5 首页会话入口与工作区登记复用）的用户可见文案。值逐字搬运自
 * gui/src 迁移源（值保真守卫对账）；This PC/Loading…/Cancel/Add remote host 等跨面串复用
 * common.*、remote-host.* 既有键，本域不重复登记。
 */
export const dirPickerMessages = defineMessages({
  'dir.picker.action.addHost': {
    params: {},
    surface: 'button',
    context: 'Source screen bottom row that opens the add-remote-host dialog',
  },
  'dir.picker.action.backToComputers': {
    params: {},
    surface: 'description',
    context: 'Accessible name of the browse-screen back button returning to the computer list',
  },
  'dir.picker.action.chooseThis': {
    params: {},
    surface: 'button',
    context: 'Browse screen confirm button for the chosen directory',
  },
  'dir.picker.action.go': {
    params: {},
    surface: 'button',
    context: 'Button that loads the typed absolute path',
  },
  'dir.picker.action.hideHidden': {
    params: {},
    surface: 'button',
    context: 'Embedded browse panel toggle label shown while hidden directories are listed; picking re-filters them',
  },
  'dir.picker.action.jump': {
    params: {},
    surface: 'button',
    context: 'Embedded browse panel button that loads the typed absolute path',
  },
  'dir.picker.action.parent': {
    params: {},
    surface: 'button',
    context: 'Embedded browse panel parent-directory row label rendered as a plain ".." entry',
  },
  'dir.picker.action.showHidden': {
    params: {},
    surface: 'button',
    context: 'Embedded browse panel toggle label shown while dot-prefixed directories are filtered; picking lists them',
  },
  'dir.picker.action.up': {
    params: {},
    surface: 'button',
    context: 'Browse screen button that goes to the parent directory',
  },
  'dir.picker.empty.dirs': {
    params: {},
    surface: 'notice',
    context: 'Browse screen notice when the current directory has no subdirectories',
  },
  'dir.picker.empty.hiddenDirs': {
    params: {},
    surface: 'notice',
    context: 'Embedded browse panel notice when filtering hid every subdirectory and points at the hidden toggle',
  },
  'dir.picker.error.loadHosts': {
    params: {},
    surface: 'error',
    context: 'Error shown on the source screen when the remote host list fails to load',
  },
  'dir.picker.field.path': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the embedded browse panel combined path input',
  },
  'dir.picker.field.workspaceEdits': {
    params: {},
    surface: 'label',
    context: 'Checkbox label for creating a workspace-edit session',
  },
  'dir.picker.hint.workspaceEdits': {
    params: {},
    surface: 'description',
    context: 'Hint under the workspace-edit checkbox explaining approvals wait for a human decision',
  },
  'dir.picker.placeholder.customPath': {
    params: {},
    surface: 'label',
    context: 'Placeholder of the custom absolute-path input',
  },
  'dir.picker.title.browse': {
    params: {},
    surface: 'label',
    context: 'Browse screen header title',
  },
  'dir.picker.title.source': {
    params: {},
    surface: 'label',
    context: 'Source screen header title',
  },
});
