import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { monacoHighlightColors } from './monaco-highlight';

describe('Monaco 当前行/选区亮色高亮', () => {
  it('取 accent 半透明亮色底，亮/暗档 alpha 不同，不定义边框色', () => {
    const light = monacoHighlightColors('#339cff', false);
    const dark = monacoHighlightColors('#339cff', true);
    expect(light['editor.lineHighlightBackground']).toBe('#339cff2e');
    expect(dark['editor.lineHighlightBackground']).toBe('#339cff3d');
    expect(light['editor.selectionBackground']).toBe('#339cff4d');
    expect(dark['editor.selectionBackground']).toBe('#339cff66');
    expect(light['editor.inactiveSelectionBackground']).toBe('#339cff26');
    expect(dark['editor.inactiveSelectionBackground']).toBe('#339cff33');
    expect(Object.keys(light)).not.toContain('editor.lineHighlightBorder');
  });

  it('EditContext 焦点蓝框/原生光标摘除；JSON 当前行亮色高亮，只读文件预览无当前行高亮与光标；两套 Monaco 主题共用亮色色板', () => {
    const read = (rel: string): string => fs.readFileSync(path.join(__dirname, rel), 'utf8');
    expect(read('app.css')).toMatch(/\.monaco-editor \.native-edit-context\s*\{[^}]*outline:\s*none !important;[^}]*caret-color:\s*transparent !important;/);
    expect(read('app.css')).toMatch(/\.files-editor \.monaco-editor \.cursors-layer\s*\{\s*display:\s*none;\s*\}/);
    expect(read('monaco-setup.ts')).toContain("...monacoHighlightColors(t.accent, dark)");
    expect(read('json-editor.tsx')).toContain("renderLineHighlight: 'line'");
    expect(read('json-editor.tsx')).toContain('editContext: false');
    expect(read('pages/Files.tsx')).toContain("renderLineHighlight: 'none'");
    expect(read('pages/Files.tsx')).toContain('editContext: false');
    expect(read('diff-panel.tsx')).toContain('editContext: false');
  });
});
