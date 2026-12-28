/**
 * 快捷键集中注册表(对标 Codex / Claude Code keybindings / ChatGPT 桌面版):
 * 单一数据源——动作 id → 默认键位 + 词库键标签 + 分组。消费端三处同源,不再各写各的:
 * ① 集中分发器(dispatch.ts,window keydown 捕获态按注册表匹配 → 动作 bus);
 * ② 设置·快捷键页(ShortcutsPane 可编辑行,行内录制改键);
 * ③ 侧栏菜单 kbd 角标(ProjectMenu,「新对话」等入口右侧恒显键位)。
 * 键串规范化形如 'Ctrl+Shift+O' / 'Alt+ArrowLeft':修饰序固定 Ctrl,Alt,Shift,Meta;
 * 主键取 e.key(单字符统一大写)。展示经 comboParts 切片(箭头/Esc 渲染惯用字形,
 * 与旧 ShortcutsPane 文档表同形 ['Ctrl','Alt','→'])。
 */
import type { MessageKey } from '../i18n';

export type ShortcutId =
  | 'app.newChat'
  | 'app.newSunx'
  | 'app.schedules'
  | 'app.search'
  | 'app.settings'
  | 'app.shortcuts'
  | 'composer.voice'
  | 'nav.back'
  | 'nav.forward'
  | 'tabs.close'
  | 'tabs.next'
  | 'tabs.prev';

export interface ShortcutDef {
  readonly id: ShortcutId;
  /** 默认键位(规范化键串) */
  readonly keys: string;
  /** 帮助面板分组:'app'=应用动作(侧栏/设置入口,可录制改键) | 'window'=全局与窗口 */
  readonly group: 'app' | 'window';
  /** 动作双语标签=词库键(P4b 批14 词库化;同文复用既有域键) */
  readonly label: MessageKey;
}

/** 默认键位表。默认值避开:OS 级唤起 Alt+Shift+S(shell/lifecycle)、Electron 桌面惯例
 *  Ctrl+W(壳 Menu.setApplicationMenu(null) 后虽不吞键,但与用户肌肉记忆冲突仍避开);
 *  新增对齐业界:Ctrl+Shift+O/Ctrl+Alt+N=ChatGPT 新对话/quick chat,Ctrl+K=搜索
 *  (ChatGPT/Linear 事实标准),Ctrl+,=设置(VS Code 惯例),Ctrl+/=快捷键帮助(ChatGPT 惯例) */
export const SHORTCUT_DEFS: readonly ShortcutDef[] = [
  { id: 'app.newChat', keys: 'Ctrl+Shift+O', group: 'app', label: 'shell.tray.newChat' },
  { id: 'app.newSunx', keys: 'Ctrl+Alt+N', group: 'app', label: 'welcome.newSunx.title.new' },
  { id: 'app.schedules', keys: 'Alt+T', group: 'app', label: 'schedule.title.page' },
  { id: 'app.search', keys: 'Ctrl+K', group: 'app', label: 'common.action.search' },
  { id: 'app.settings', keys: 'Ctrl+,', group: 'app', label: 'shell.tray.settings' },
  { id: 'app.shortcuts', keys: 'Ctrl+/', group: 'app', label: 'shortcuts.action.shortcutHelp' },
  // 语音输入(桌面语音轮):起录/收束切换;Alt+V 与 Alt+T(任务)同族助记,浏览器
  // 形态 Firefox Alt+V 无原生占用,Chrome/壳均无冲突(registry 静态两两冲突测试兜底)
  { id: 'composer.voice', keys: 'Alt+V', group: 'app', label: 'settings.nav.voice' },
  { id: 'nav.back', keys: 'Alt+ArrowLeft', group: 'window', label: 'shortcuts.action.navBack' },
  { id: 'nav.forward', keys: 'Alt+ArrowRight', group: 'window', label: 'shortcuts.action.navForward' },
  { id: 'tabs.close', keys: 'Alt+W', group: 'window', label: 'shortcuts.action.tabClose' },
  { id: 'tabs.next', keys: 'Ctrl+Alt+ArrowRight', group: 'window', label: 'shortcuts.action.tabNext' },
  { id: 'tabs.prev', keys: 'Ctrl+Alt+ArrowLeft', group: 'window', label: 'shortcuts.action.tabPrev' },
];

/** 可编辑分组(帮助面板前两组,行内可录制改键;组序即面板序) */
export const EDITABLE_GROUPS: ReadonlyArray<{ readonly id: 'app' | 'window'; readonly title: MessageKey }> = [
  { id: 'app', title: 'shortcuts.group.app' },
  { id: 'window', title: 'shortcuts.group.window' },
];

export interface StaticShortcutRow {
  readonly keys: readonly string[];
  readonly desc: MessageKey;
}
export interface StaticShortcutGroup {
  readonly id: string;
  readonly title: MessageKey;
  readonly rows: readonly StaticShortcutRow[];
}

/** 静态说明组(组件局部键面,不可改键;经调研精简——↑↓/Tab/←→ 跨 token/
 *  Backspace 整删等输入框微导航不上帮助面板,业界同口径(Codex/ChatGPT 帮助面只列动作级);
 *  Enter 发送/Shift+Enter 换行属聊天通用惯例,收「通用输入」组收尾;桌面端补 OS 级唤起键) */
export const STATIC_SHORTCUT_GROUPS: readonly StaticShortcutGroup[] = [
  {
    id: 'desktop',
    title: 'shortcuts.group.desktop',
    rows: [
      { keys: ['Alt', 'Shift', 'S'], desc: 'shortcuts.hint.summonWindow' },
    ],
  },
  {
    id: 'common-input',
    title: 'shortcuts.group.commonInput',
    rows: [
      { keys: ['Enter'], desc: 'shortcuts.hint.send' },
      { keys: ['Shift', 'Enter'], desc: 'shortcuts.hint.newLine' },
    ],
  },
  {
    id: 'composer',
    title: 'shortcuts.group.composer',
    rows: [
      { keys: ['/'], desc: 'shortcuts.hint.commandPalette' },
      { keys: ['@'], desc: 'shortcuts.hint.fileRef' },
      { keys: ['Esc'], desc: 'shortcuts.hint.dismissPanel' },
      { keys: ['Enter'], desc: 'shortcuts.hint.openFilePick' },
    ],
  },
  {
    id: 'message',
    title: 'shortcuts.group.message',
    rows: [
      { keys: ['Enter'], desc: 'shortcuts.hint.toggleSummary' },
      { keys: ['Esc'], desc: 'shortcuts.hint.cancelEdit' },
      { keys: ['Enter'], desc: 'shortcuts.hint.submitEdit' },
      { keys: ['Enter'], desc: 'shortcuts.hint.replanWithFeedback' },
      { keys: ['Enter'], desc: 'shortcuts.hint.submitQuestionCard' },
    ],
  },
  {
    id: 'lightbox',
    title: 'shortcuts.group.lightbox',
    rows: [
      { keys: ['+'], desc: 'shortcuts.hint.zoomIn' },
      { keys: ['-'], desc: 'shortcuts.hint.zoomOut' },
      { keys: ['0'], desc: 'shortcuts.hint.resetZoom' },
      { keys: ['Esc'], desc: 'shortcuts.hint.closeLightbox' },
    ],
  },
  {
    id: 'overlay',
    title: 'shortcuts.group.overlay',
    rows: [
      { keys: ['Esc'], desc: 'shortcuts.hint.closePanels' },
      { keys: ['Enter'], desc: 'shortcuts.hint.activateItem' },
      { keys: ['↑', '↓'], desc: 'shortcuts.hint.moveInDropdown' },
    ],
  },
];

/** 键盘事件 → 规范化键串;纯修饰键(等待主键中)回 null。单字符统一大写,
 *  故 Shift+字母 与其大写形规范化同串(录制/匹配两侧一致) */
export function eventToCombo(e: KeyboardEvent): string | null {
  const k = e.key;
  if (
    k === 'Control' || k === 'Shift' || k === 'Alt' || k === 'Meta' ||
    k === 'AltGraph' || k === 'CapsLock' || k === 'ContextMenu' || k === 'Process'
  ) {
    return null;
  }
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');
  parts.push(k.length === 1 ? k.toUpperCase() : k);
  return parts.join('+');
}

const KEY_DISPLAY: Readonly<Record<string, string>> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  ' ': 'Space',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
};

/** 规范化键串 → 展示切片(['Ctrl','Alt','→'];主键恰为 '+' 时规范串以前缀空尾解析) */
export function comboParts(combo: string): readonly string[] {
  let s = combo;
  const parts: string[] = [];
  for (const m of ['Ctrl', 'Alt', 'Shift', 'Meta'] as const) {
    if (s.startsWith(`${m}+`)) {
      parts.push(m);
      s = s.slice(m.length + 1);
    }
  }
  parts.push(s === '' ? '+' : (KEY_DISPLAY[s] ?? s));
  return parts;
}

/** 录制准入:全局键面必须有修饰(Ctrl/Alt/Meta)或属功能键 F1-F12——裸字母/数字/方向键/
 *  翻页键一旦全局绑定,输入框打字与光标移动即被吞键,一律不收 */
export function comboAllowed(combo: string): boolean {
  if (combo.startsWith('Ctrl+') || combo.startsWith('Alt+') || combo.startsWith('Meta+')) return true;
  const parts = comboParts(combo);
  const main = parts[parts.length - 1] ?? '';
  return /^F([1-9]|1[0-2])$/.test(main);
}
