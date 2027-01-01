import { defineMessages } from '../define';

/**
 * 应用壳域（P4b 批14）：App 壳面（搜索动作/横幅/命令面板 chrome/三栏壳/窗口壳/导航钮）、
 * 图片灯箱、展开编辑器、剪贴板回执、共享 util 时间与统计标签、缓存清理 toast、打开方式选择。
 */
export const appMessages = defineMessages({
  'app.actionError.copy': {
    params: {},
    surface: 'button',
    context: 'Button label in the action-error modal that copies the raw error text to the clipboard',
  },
  'app.actionError.resolveInChat': {
    params: {},
    surface: 'button',
    context: 'Primary button label in the action-error modal that closes settings and opens the chat prefilled with the error for troubleshooting',
  },
  'app.actionError.title': {
    params: {},
    surface: 'error',
    context: 'Title of the shared action-error modal shown when a user-initiated settings action fails',
  },
  'app.block.collapse': {
    params: {},
    surface: 'button',
    context: 'Toggle that collapses an overlong content block in place',
  },
  'app.block.expand': {
    params: {},
    surface: 'button',
    context: 'Toggle that re-expands a collapsed content block',
  },
  'app.cache.cleans': {
    params: { n: 'number' },
    surface: 'notice',
    context: 'Cache-clear toast when some categories failed: how many items failed to clear',
  },
  'app.cache.clean': {
    params: {},
    surface: 'notice',
    context: 'Cache-clear toast when there was nothing to free',
  },
  'app.cache.freed': {
    params: { bytes: 'string' },
    surface: 'notice',
    context: 'Cache-clear toast reporting the freed byte amount (preformatted, e.g. 12.3 MB)',
  },
  'app.cdp.devtoolsPortUnavailable': {
    params: {},
    surface: 'error',
    context: 'Daemon error when the shell DevToolsActivePort file is unreadable because the Electron shell was not started with --remote-debugging-port (required by milestone M2)',
  },
  'app.clipboard.notCopied': {
    params: {},
    surface: 'label',
    context: 'Copy-button feedback state when the clipboard write failed (shared by image lightbox, transcript entries and the expandable editor)',
  },
  'app.cmdPalette.label': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the slash-command palette listbox',
  },
  'app.cmdPalette.noMatch': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the command palette when no command matches the query',
  },
  'app.cmdPalette.unavailableGui': {
    params: {},
    surface: 'label',
    context: 'Tooltip of a command palette entry that is not available in this GUI (TUI-only, GUI-native or not ported)',
  },
  'app.conn.connecting': {
    params: {},
    surface: 'notice',
    context: 'App-shell banner while the first daemon connection is being established',
  },
  'app.conn.fetchFailed': {
    params: {},
    surface: 'error',
    context: 'Error message thrown by the GUI REST helper when a fetch returns a non-OK response without a server-provided error text',
  },
  'app.conn.reconnecting': {
    params: {},
    surface: 'notice',
    context: 'App-shell banner while the daemon connection is lost and reconnecting',
  },
  'app.editor.expandAria': {
    params: { title: 'string' },
    surface: 'button',
    context: 'Accessible name of the textarea toolbar button that opens the content in a larger modal editor, naming the editor title',
  },
  'app.editor.mdPreview': {
    params: {},
    surface: 'label',
    context: 'Toggle that switches the expandable editor between markdown source and preview',
  },
  'app.editor.modalAria': {
    params: { title: 'string' },
    surface: 'label',
    context: 'Accessible name of the expanded modal editor dialog, prefixed by the editor title',
  },
  'app.editor.nothingToPreview': {
    params: {},
    surface: 'notice',
    context: 'Empty state of the markdown preview when there is no content to render',
  },
  'app.editor.openLarger': {
    params: {},
    surface: 'button',
    context: 'Tooltip of the textarea toolbar button that opens the content in a larger modal editor',
  },
  'app.editor.previewAria': {
    params: { title: 'string' },
    surface: 'label',
    context: 'Accessible name of the markdown preview area inside the expanded editor, prefixed by the editor title',
  },
  'app.editor.remoteUnsupported': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 reply when an editor-open request targets a remote (ssh://) workspace; remote paths cannot be resolved by desktop applications',
  },
  'app.expose.kicked': {
    params: {},
    surface: 'notice',
    context: 'Mobile-expose banner shown when the link was opened on another device and this session went offline',
  },
  'app.expose.linkChanged': {
    params: {},
    surface: 'notice',
    context: 'Mobile-expose banner asking the user to re-scan the new QR code after the link was regenerated',
  },
  'app.lightbox.copyImage': {
    params: {},
    surface: 'button',
    context: 'Image lightbox button that copies the image to the clipboard',
  },
  'app.lightbox.download': {
    params: {},
    surface: 'button',
    context: 'Image lightbox button that downloads the image file',
  },
  'app.lightbox.title': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the image lightbox overlay',
  },
  'app.lightbox.zoomReset': {
    params: {},
    surface: 'button',
    context: 'Image lightbox button that resets the zoom level to 100 percent',
  },
  'app.model.selectPlaceholder': {
    params: {},
    surface: 'label',
    context: 'Fallback label of the model display name when no model is selected or the list is not loaded',
  },
  'app.nav.back': {
    params: {},
    surface: 'button',
    context: 'Window-chrome button navigating back through the app session history (Alt+Left)',
  },
  'app.nav.forward': {
    params: {},
    surface: 'button',
    context: 'Window-chrome button navigating forward through the app session history (Alt+Right)',
  },
  'app.open.moreWays': {
    params: {},
    surface: 'button',
    context: 'Caret button next to an artifact Open button listing more ways to open the item (external editors, system default)',
  },
  'app.open.systemDefault': {
    params: {},
    surface: 'label',
    context: 'Open-with menu item handing the file to the OS default application',
  },
  'app.pty.remoteUnsupported': {
    params: {},
    surface: 'error',
    context: 'Daemon 400 reply when an app-level (welcome page) terminal allocation targets a remote workspace; terminals open inside a session of the remote workspace instead',
  },
  'app.search.addBrowserTab': {
    params: {},
    surface: 'label',
    context: 'Global search action opening a new browser tab in the side panel',
  },
  'app.search.addTerminalTab': {
    params: {},
    surface: 'label',
    context: 'Global search action opening a new terminal tab in the side panel',
  },
  'app.search.catBar': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the category bar shown under unified search boxes',
  },
  'app.search.openArtifacts': {
    params: {},
    surface: 'label',
    context: 'Global search action opening the artifacts tab',
  },
  'app.search.openLearnedSkills': {
    params: {},
    surface: 'label',
    context: 'Global search action opening the learned-skills tab',
  },
  'app.search.openMemory': {
    params: {},
    surface: 'label',
    context: 'Global search action opening the memory tab',
  },
  'app.search.openProviders': {
    params: {},
    surface: 'label',
    context: 'Global search action opening the models & providers settings pane',
  },
  'app.search.openSkillsSettings': {
    params: {},
    surface: 'label',
    context: 'Global search action opening the skills settings pane',
  },
  'app.search.openTaskBoard': {
    params: {},
    surface: 'label',
    context: 'Global search action opening the task board tab',
  },
  'app.search.shortcuts': {
    params: {},
    surface: 'label',
    context: 'Global search action opening the keyboard shortcuts settings pane',
  },
  'app.search.toggleSidePanel': {
    params: {},
    surface: 'label',
    context: 'Global search action toggling the side panel visibility',
  },
  'app.search.toggleTheme': {
    params: {},
    surface: 'label',
    context: 'Global search action switching between the light and dark interface theme',
  },
  'app.shell.connecting': {
    params: {},
    surface: 'notice',
    context: 'Home-area status line while the app shell is still wiring its daemon connection',
  },
  'app.shell.openSidePanel': {
    params: {},
    surface: 'button',
    context: 'Window-chrome button that reveals the collapsed side panel',
  },
  'app.shell.pickerBoundHint': {
    params: {},
    surface: 'notice',
    context: 'Subtitle of the tab-picker empty state explaining the panel is bound to a session after the first message',
  },
  'app.shell.pickerBoundTitle': {
    params: {},
    surface: 'notice',
    context: 'Title of the tab-picker empty state while no session is bound yet',
  },
  'app.shell.resizeSidebar': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the sidebar width resizer handle',
  },
  'app.shell.skillDisabled': {
    params: { id: 'string' },
    surface: 'error',
    context: 'Toast when a requested skill is disabled because a higher-priority entry with the same id shadows it',
  },
  'app.shell.skillNoRoot': {
    params: {},
    surface: 'error',
    context: 'Toast when a skill file cannot be resolved because the workspace has no project root',
  },
  'app.shell.skillNotInstalled': {
    params: { id: 'string' },
    surface: 'error',
    context: 'Toast when a requested skill is not installed in the current project',
  },
  'app.util.days': {
    params: { n: 'number' },
    surface: 'label',
    context: 'Relative time in whole days (sidebar/session lists)',
  },
  'app.util.hours': {
    params: { n: 'number' },
    surface: 'label',
    context: 'Relative time in whole hours (sidebar/session lists)',
  },
  'app.util.minutes': {
    params: { n: 'number' },
    surface: 'label',
    context: 'Relative time in whole minutes (sidebar/session lists)',
  },
  'app.util.now': {
    params: {},
    surface: 'label',
    context: 'Relative time for anything under a minute old',
  },
  'app.util.ttft': {
    params: {},
    surface: 'label',
    context: 'Label prefixed to the formatted time-to-first-token value in per-round statistics',
  },
  'app.util.yesterdayAt': {
    params: { time: 'string' },
    surface: 'label',
    context: 'Message timestamp for yesterday, e.g. Yesterday 09:30',
  },
  'app.util.dateTime': {
    params: { month: 'number', day: 'number', time: 'string' },
    surface: 'label',
    context: 'Message timestamp older than yesterday, e.g. 12/28 09:30',
  },
  'surfaces.block.show': {
    params: {},
    surface: 'button',
    context: 'Button in the interface-updated notice that scrolls to the owner block of the updated A2UI surface',
  },
  'surfaces.block.updated': {
    params: {},
    surface: 'notice',
    context: 'Notice shown in place of an A2UI block after its surface was updated elsewhere in the conversation',
  },
  'surfaces.chart.label': {
    params: {},
    surface: 'label',
    context: 'Accessible fallback name of the A2UI chart SVG when the chart title is empty',
  },
  'surfaces.chart.noData': {
    params: {},
    surface: 'notice',
    context: 'Empty state text of the Sunshinex A2UI chart component when categories or series are missing',
  },
  'surfaces.chart.series': {
    params: {},
    surface: 'label',
    context: 'Legend fallback name of an A2UI chart series whose name is empty',
  },
  'surfaces.host.actionsUnavailable': {
    params: {},
    surface: 'error',
    context: 'Error thrown when an A2UI surface submits an action through the default read-only surface host bridge',
  },
  'surfaces.input.filterOptions': {
    params: {},
    surface: 'label',
    context: 'Accessible label of the filter input in an A2UI choice picker',
  },
  'surfaces.input.readOnlyActions': {
    params: {},
    surface: 'label',
    context: 'Tooltip on an A2UI button disabled because the surface host is in read-only mode',
  },
  'surfaces.layout.details': {
    params: {},
    surface: 'label',
    context: 'Title of the modal dialog opened by the A2UI modal layout component',
  },
  'surfaces.mcpApp.confirmDownload': {
    params: {},
    surface: 'description',
    context: 'MCP App host browser confirm prompt shown before letting the embedded interactive app download a file',
  },
  'surfaces.mcpApp.loadFailed': {
    params: {},
    surface: 'error',
    context: 'MCP App host inline error fallback when the interactive app resource fails to load and the plain text tool result is shown instead',
  },
  'surfaces.mcpApp.loading': {
    params: {},
    surface: 'notice',
    context: 'Loading placeholder text while an MCP App host is fetching its resource or its lazy chunk (McpAppHost and McpAppBlock Suspense fallback)',
  },
  'surfaces.mcpApp.timeout': {
    params: {},
    surface: 'error',
    context: 'MCP App host error text when the embedded interactive app does not finish initialization within the timeout',
  },
  'surfaces.mcpApp.title': {
    params: {},
    surface: 'label',
    context: 'Title / accessible name of the iframe that hosts an embedded MCP App',
  },
  'surfaces.media.icon': {
    params: {},
    surface: 'label',
    context: 'Accessible fallback label of an A2UI icon component when no icon name is provided',
  },
  'surfaces.media.unsupportedUrl': {
    params: {},
    surface: 'error',
    context: 'Error shown by the A2UI video and audio components when the provided media URL is not http(s)',
  },
  'surfaces.render.failed': {
    params: {},
    surface: 'error',
    context: 'Error fallback shown when an A2UI interface cannot be parsed or rendered (A2uiBlock fallback and SurfaceHost error boundary)',
  },
  'surfaces.render.loading': {
    params: {},
    surface: 'label',
    context: 'Accessible name of the A2UI surface loading spinner while streamed interface content is pending',
  },
  'surfaces.table.noRows': {
    params: {},
    surface: 'notice',
    context: 'Empty state text in the A2UI read-only table body when no rows are bound',
  },
});
