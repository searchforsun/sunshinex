/**
 * Monaco 当前行/选区亮色高亮：取当前配色 accent 提亮半透明作底，替代边框描线；
 * 亮/暗档分别取不同 alpha，令透明背景图与代码底下都清晰可辨。
 */
export function monacoHighlightColors(accent: string, dark: boolean): Record<string, string> {
  const hex = accent.replace('#', '').slice(0, 6);
  const a = (alpha: number): string => `#${hex}${alpha.toString(16).padStart(2, '0')}`;
  return {
    'editor.lineHighlightBackground': a(dark ? 0x3d : 0x2e),
    'editor.selectionBackground': a(dark ? 0x66 : 0x4d),
    'editor.inactiveSelectionBackground': a(dark ? 0x33 : 0x26),
    'editor.selectionHighlightBackground': a(dark ? 0x3d : 0x26),
  };
}
