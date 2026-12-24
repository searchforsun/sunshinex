import { loader } from '@monaco-editor/react';
import { useEffect, useState } from 'react';
import * as monaco from 'monaco-editor';
import { watchThemeChange } from './theme';
import { currentPalette, mixHex, PALETTES } from './palette';
import type { Palette } from './palette';
import { CODE_THEMES, currentCodeTheme } from './code-theme';
import type { CodeTheme } from './code-theme';
import { monacoHighlightColors } from './monaco-highlight';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker';

/**
 * Monaco 共享装配（G14.5）：loader 本地化（离线，不走 CDN）+ worker 环境 + sx 双主题定义 +
 * 主题跟随 hook + 路径→语言映射。DiffPanel（diff 视图）与 Files（只读源码视图）共用——
 * 主题取值单源 palette.ts（monaco 读不了 CSS 变量），每套配色一个 sx-<id> 主题。
 */

loader.config({ monaco });

let themesDefined = false;

/** 配色 → monaco 主题(画布读不了 CSS 变量,取值单源 palette.ts;diff 增删色沿状态色亮/暗两档) */
function defineSxTheme(p: Palette): void {
  const t = p.tokens;
  const hex = (c: string): string => c.slice(1);
  const dark = p.mode === 'dark';
  const ok = dark ? '#40c977' : '#00a240';
  const err = dark ? '#ff6764' : '#e02e2a';
  monaco.editor.defineTheme(`sx-${p.id}`, {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [{ token: '', foreground: hex(t.fg), background: hex(t.editor) }],
    colors: {
      'editor.background': t.editor,
      'editor.foreground': t.fg,
      'editorLineNumber.foreground': mixHex(t.fg, t.editor, 0.44),
      'editorGutter.background': t.editor,
      'diffEditor.insertedTextBackground': `${ok}22`,
      'diffEditor.removedTextBackground': `${err}22`,
      'diffEditor.insertedLineBackground': `${ok}${dark ? '15' : '12'}`,
      'diffEditor.removedLineBackground': `${err}${dark ? '15' : '12'}`,
      'diffEditorBorder': '#00000000',
      'scrollbarSlider.background': `${t.fg}22`,
      ...monacoHighlightColors(t.accent, dark),
    },
  });
}

/** 代码主题 → monaco 主题（代码块/文件预览/diff 视图跟随代码主题） */
function defineCodeTheme(p: CodeTheme): void {
  const t = p.tokens;
  const dark = p.mode === 'dark';
  const ok = dark ? '#40c977' : '#00a240';
  const err = dark ? '#ff6764' : '#e02e2a';
  monaco.editor.defineTheme(`sx-code-${p.id}`, {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [
      { token: '', foreground: t.fg.slice(1), background: t.bg.slice(1) },
      { token: 'comment', foreground: t.comment.slice(1), fontStyle: 'italic' },
      { token: 'keyword', foreground: t.keyword.slice(1) },
      { token: 'string', foreground: t.string.slice(1) },
      { token: 'number', foreground: t.literal.slice(1) },
      { token: 'variable', foreground: t.variable.slice(1) },
      { token: 'type', foreground: t.name.slice(1) },
      { token: 'attribute.name', foreground: t.attr.slice(1) },
    ],
    colors: {
      'editor.background': t.bg,
      'editor.foreground': t.fg,
      'editorLineNumber.foreground': t.muted,
      'editorGutter.background': t.bg,
      'diffEditor.insertedTextBackground': `${ok}22`,
      'diffEditor.removedTextBackground': `${err}22`,
      'diffEditor.insertedLineBackground': `${ok}${dark ? '15' : '12'}`,
      'diffEditor.removedLineBackground': `${err}${dark ? '15' : '12'}`,
      'diffEditorBorder': '#00000000',
      'scrollbarSlider.background': `${t.fg}22`,
      ...monacoHighlightColors(t.accent, dark),
    },
  });
}

/** sx-<配色 id> 主题定义（幂等）+ worker 环境（非浏览器环境跳过） */
let appliedMonacoTheme = ''; // 全局重主题去重单点(「切主题回正文卡」):setTheme 是
// monaco 全局操作且不因同名短路——hook、@monaco-editor/react 的 theme prop 每编辑器实例各调一次
// =N 次全编辑器重主题。ensureMonaco 在此包一层同值短路,全部调用方(含编辑器 prop 路径)一并收敛
function ensureMonaco(): void {
  if (typeof Worker !== 'undefined' && (self as { MonacoEnvironment?: unknown }).MonacoEnvironment === undefined) {
    (self as { MonacoEnvironment?: unknown }).MonacoEnvironment = { getWorker: () => new editorWorker() };
  }
  if (themesDefined) return;
  for (const p of PALETTES) defineSxTheme(p);
  for (const p of CODE_THEMES) defineCodeTheme(p);
  const rawSetTheme = monaco.editor.setTheme.bind(monaco.editor);
  monaco.editor.setTheme = (name: string): void => {
    if (appliedMonacoTheme === name) return;
    appliedMonacoTheme = name;
    rawSetTheme(name);
  };
  themesDefined = true;
}

/** 主题跟随 hook：mount 即定义主题并对齐生效代码主题；亮暗/配色/代码主题切换经 watchThemeChange 单点实时重渲。
 *  setTheme 走 ensureMonaco 的同值短路补丁(见上),多编辑器实例不再重复全局重主题 */
export function useSxTheme(): string {
  const [theme, setTheme] = useState<string>(() => `sx-code-${currentCodeTheme().id}`);
  useEffect(() => {
    ensureMonaco();
    const apply = (): void => {
      const next = `sx-code-${currentCodeTheme().id}`;
      setTheme(next);
      monaco.editor.setTheme(next);
    };
    apply();
    return watchThemeChange(apply);
  }, []);
  return theme;
}

/** UI 面编辑器主题 hook（「设置页的摘除去吧」）：设置页 JSON 编辑器随
 *  当前界面配色（currentPalette），不折「暗色代码」偏好——亮色主题下恒浅底,与设置面同灰；
 *  代码类视图（Files/DiffPanel）仍走 useSxTheme 暗色代码面。主题定义全集 PALETTES 恒注册。 */
export function useSxSurfaceTheme(): string {
  const [theme, setTheme] = useState<string>(() => `sx-${currentPalette().id}`);
  useEffect(() => {
    ensureMonaco();
    const apply = (): void => {
      const next = `sx-${currentPalette().id}`;
      setTheme(next);
      monaco.editor.setTheme(next);
    };
    apply();
    return watchThemeChange(apply);
  }, []);
  return theme;
}

/** 路径 → monaco 语言 id（常用扩展映射，未知回落 plaintext） */
export function monacoLangOf(path: string | undefined): string {
  if (path === undefined || path === '') return 'plaintext';
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript',
    json: 'json', md: 'markdown', css: 'css', scss: 'scss', html: 'html', py: 'python',
    java: 'java', rs: 'rust', go: 'go', sh: 'shell', bat: 'bat', yml: 'yaml', yaml: 'yaml',
    toml: 'ini', ini: 'ini', sql: 'sql', php: 'php', rb: 'ruby', vue: 'xml', xml: 'xml', svg: 'xml',
  };
  return map[ext] ?? 'plaintext';
}
