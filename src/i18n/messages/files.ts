import { defineMessages } from '../define';

/**
 * 文件域（P4b 批10）：文件预览页签（gui/src/pages/Files.tsx）的用户可见文案——面包屑、
 * ⋯ 动作菜单、保存/下载回执、选区工具条与加载/错误/空态。加载中/复制/已复制/源码等
 * 同文键复用 common 与 mcp 各域，本域不重复登记。
 */
export const filesMessages = defineMessages({
  'files.action.copyAbsPath': {
    params: {},
    surface: 'button',
    context: 'Path menu item copying the absolute path of the previewed file',
  },
  'files.action.copyRelPath': {
    params: {},
    surface: 'button',
    context: 'Path menu item copying the workspace-relative path of the previewed file',
  },
  'files.action.openExternally': {
    params: {},
    surface: 'button',
    context: 'Toolbar button opening the previewed file in the OS-associated desktop application',
  },
  'files.action.overflowScroll': {
    params: {},
    surface: 'button',
    context: 'Wrap toggle menu label shown while long lines are wrapped; picking restores horizontal scroll',
  },
  'files.action.preview': {
    params: {},
    surface: 'button',
    context: 'Markdown menu item switching the file body from source to formatted preview',
  },
  'files.action.saveAs': {
    params: {},
    surface: 'button',
    context: 'Path menu item saving the previewed file via the OS save dialog or browser download',
  },
  'files.action.wrapLines': {
    params: {},
    surface: 'button',
    context: 'Wrap toggle menu label shown while long lines overflow; picking enables soft wrap',
  },
  'files.breadcrumb.openFolder': {
    params: { name: 'string' },
    surface: 'button',
    context: 'Accessible name of a breadcrumb directory segment that relocates the tab to that folder',
  },
  'files.empty.hint': {
    params: {},
    surface: 'notice',
    context: 'Empty state hint of the file tab with no path loaded',
  },
  'files.empty.title': {
    params: {},
    surface: 'notice',
    context: 'Empty state title of the file tab with no path loaded',
  },
  'files.error.notFound': {
    params: {},
    surface: 'notice',
    context: 'HTTP 404 empty-state explanation: the file is gone or was moved',
  },
  'files.error.pathNotPreviewable': {
    params: {},
    surface: 'notice',
    context: 'HTTP 403 empty-state explanation: the path is outside the preview allowlist',
  },
  'files.error.remoteDisconnected': {
    params: {},
    surface: 'notice',
    context: 'HTTP 503 empty-state explanation: the remote host serving the file is not connected',
  },
  'files.error.tooLarge': {
    params: {},
    surface: 'notice',
    context: 'HTTP 415 empty-state explanation: the file exceeds the preview size limit',
  },
  'files.error.typeNotPreviewable': {
    params: {},
    surface: 'notice',
    context: 'Empty-state explanation for statuses without a friendlier phrasing: this file type has no preview',
  },
  'files.notice.truncated512': {
    params: {},
    surface: 'notice',
    context: 'Inline banner above the body when the preview only holds the first 512KB of the file',
  },
  'files.save.downloadStarted': {
    params: {},
    surface: 'notice',
    context: 'Toast after the browser download of the previewed file started',
  },
  'files.save.savedTruncated': {
    params: {},
    surface: 'notice',
    context: 'Toast after saving when only the truncated 512KB preview content was written',
  },
  'files.selbar.askInSide': {
    params: {},
    surface: 'button',
    context: 'Selection toolbar action quoting the selected lines as a side chat question',
  },
});
