import { defineMessages } from '../define';

/**
 * 快捷键域（P4b 批14）：shortcuts 注册表标签与分组（原 registry BiText 表收编；SHORTCUT_DEFS
 * 同文键复用词库既有键——shell.tray/common.action/schedule.title/settings.nav/welcome 域）、
 * 设置·快捷键页面 chrome、静态说明组（组件局部键面）。
 */
export const shortcutMessages = defineMessages({
  'shortcuts.action.navBack': {
    params: {},
    surface: 'label',
    context: 'Shortcut registry label for the app session-history back action',
  },
  'shortcuts.action.navForward': {
    params: {},
    surface: 'label',
    context: 'Shortcut registry label for the app session-history forward action',
  },
  'shortcuts.action.shortcutHelp': {
    params: {},
    surface: 'label',
    context: 'Shortcut registry label for opening the keyboard shortcuts help pane',
  },
  'shortcuts.action.tabClose': {
    params: {},
    surface: 'label',
    context: 'Shortcut registry label for closing the active side-panel tab',
  },
  'shortcuts.action.tabNext': {
    params: {},
    surface: 'label',
    context: 'Shortcut registry label for cycling to the next side-panel tab',
  },
  'shortcuts.action.tabPrev': {
    params: {},
    surface: 'label',
    context: 'Shortcut registry label for cycling to the previous side-panel tab',
  },
  'shortcuts.group.app': {
    params: {},
    surface: 'label',
    context: 'Shortcuts pane section title for editable app-action shortcuts',
  },
  'shortcuts.group.commonInput': {
    params: {},
    surface: 'label',
    context: 'Shortcuts pane static-group title for universal text-input keys',
  },
  'shortcuts.group.composer': {
    params: {},
    surface: 'label',
    context: 'Shortcuts pane static-group title for composer panel keys',
  },
  'shortcuts.group.desktop': {
    params: {},
    surface: 'label',
    context: 'Shortcuts pane static-group title for system-wide desktop keys',
  },
  'shortcuts.group.lightbox': {
    params: {},
    surface: 'label',
    context: 'Shortcuts pane static-group title for image lightbox keys',
  },
  'shortcuts.group.message': {
    params: {},
    surface: 'label',
    context: 'Shortcuts pane static-group title for conversation-area keys',
  },
  'shortcuts.group.overlay': {
    params: {},
    surface: 'label',
    context: 'Shortcuts pane static-group title for settings and overlay keys',
  },
  'shortcuts.group.window': {
    params: {},
    surface: 'label',
    context: 'Shortcuts pane section title for global and window shortcuts',
  },
  'shortcuts.hint.activateItem': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Enter committing text input or activating the highlighted item',
  },
  'shortcuts.hint.cancelEdit': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Esc leaving message edit without saving',
  },
  'shortcuts.hint.closeLightbox': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Esc closing the image lightbox',
  },
  'shortcuts.hint.closePanels': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Esc leaving settings or closing menus and popovers',
  },
  'shortcuts.hint.commandPalette': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for slash opening the command & skill palette',
  },
  'shortcuts.hint.dismissPanel': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Esc dismissing the command or file panel',
  },
  'shortcuts.hint.fileRef': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for @ referencing a file (opens the file panel)',
  },
  'shortcuts.hint.moveInDropdown': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for arrow keys moving within dropdown options',
  },
  'shortcuts.hint.newLine': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Shift+Enter inserting a newline',
  },
  'shortcuts.hint.openFilePick': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Enter picking the highlighted @ file or running the typed command',
  },
  'shortcuts.hint.replanWithFeedback': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Enter re-planning with feedback from a non-empty plan-card feedback box',
  },
  'shortcuts.hint.resetZoom': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for 0 resetting the lightbox zoom',
  },
  'shortcuts.hint.send': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Enter sending the message',
  },
  'shortcuts.hint.submitEdit': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Enter submitting the message edit',
  },
  'shortcuts.hint.submitQuestionCard': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Enter submitting question-card answers',
  },
  'shortcuts.hint.summonWindow': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for the system-wide main-window summon key (works over any app; not remappable)',
  },
  'shortcuts.hint.toggleSummary': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for Enter toggling the focused finished-turn summary',
  },
  'shortcuts.hint.zoomIn': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for + zooming the lightbox in',
  },
  'shortcuts.hint.zoomOut': {
    params: {},
    surface: 'description',
    context: 'Static shortcut hint for - zooming the lightbox out',
  },
  'shortcuts.pane.clickToRebind': {
    params: {},
    surface: 'label',
    context: 'Tooltip of a rebindable shortcut row before recording starts',
  },
  'shortcuts.pane.pressNewKeys': {
    params: {},
    surface: 'label',
    context: 'Shortcut row label while waiting for the replacement key combination',
  },
  'shortcuts.pane.resetAll': {
    params: {},
    surface: 'button',
    context: 'Shortcuts pane header button restoring every shortcut to its default binding',
  },
  'shortcuts.pane.resetOne': {
    params: {},
    surface: 'button',
    context: 'Per-row button restoring that shortcut to its default binding',
  },
  'shortcuts.pane.usedBy': {
    params: { name: 'string' },
    surface: 'error',
    context: 'Inline conflict hint naming the shortcut that already uses the recorded combination',
  },
});
