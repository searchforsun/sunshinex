import { defineMessages } from '../define';

/** Electron 壳用户可见文案（托盘菜单/未命名会话回落名/daemon 启动失败错误框）。壳侧不 import
 *  主仓源码：构建期经 scripts/i18n-build.mjs 生成 shell-catalog.json artifact，壳运行时经
 *  shell/src/lib/catalog.ts 零抛出读取，查询点以 lifecycle.ts 现役表兜底。 */
export const shellMessages = defineMessages({
  'shell.dialog.daemonStartFailed': {
    params: { message: 'string' },
    surface: 'shell',
    context: 'Native error box body shown by the desktop shell when the daemon fails to start; message is the underlying error message',
  },
  'shell.session.untitled': {
    params: {},
    surface: 'shell',
    context: 'Fallback name for a session with no title and no first user line; tray recents and the sidebar share the same wording',
  },
  'shell.tray.clearCache': {
    params: {},
    surface: 'shell',
    context: 'Tray menu item that clears the HTTP cache of the main window session and registered webview partitions',
  },
  'shell.tray.newChat': {
    params: {},
    surface: 'shell',
    context: 'Tray menu item that opens the main window and starts a new chat',
  },
  'shell.tray.quit': {
    params: {},
    surface: 'shell',
    context: 'Tray menu item that runs the quit sequence (bounded daemon close then app exit)',
  },
  'shell.tray.settings': {
    params: {},
    surface: 'shell',
    context: 'Tray menu item that opens the settings pane',
  },
  'shell.tray.shortcuts': {
    params: {},
    surface: 'shell',
    context: 'Tray menu item that opens the keyboard shortcuts pane',
  },
  'shell.tray.show': {
    params: {},
    surface: 'shell',
    context: 'Tray menu item that shows and focuses the main window',
  },
});
