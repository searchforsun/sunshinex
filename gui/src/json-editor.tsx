import { Editor } from '@monaco-editor/react';
import { useSxTheme } from './monaco-setup';
import { monacoCodeFontOptions } from './font-preset';

/**
 * JSON 源码编辑器共享件（2026-12-15 用户裁定「JSON 输入高亮显示+保存自动格式化」）：
 * Monaco json 语言（monaco-setup 本地装配,主题随 data-theme 单源;字号随代码字体预设）——
 * MCP 弹窗「源码」Tab、插件弹窗「源码」Tab、提供方「更多参数(JSON)」、高级原始编辑四处共用。
 * aria-label 经 wrapperProps 落包裹 section（读屏名+测试定位;@monaco-editor/react 显式透传面）;
 * placeholder 走 monaco 编辑器灰字(options.placeholder)。保存期格式化用 formatJsonIfValid
 * （各保存点调用,编辑器本件只管呈现）。
 */
export function JsonSourceEditor({ label, value, onChange, height = 320, placeholder }: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (v: string) => void;
  /** 编辑器高度(px;缺省 320=raw 编辑器族同档;高级原始编辑 460) */
  readonly height?: number;
  readonly placeholder?: string;
}): JSX.Element {
  const theme = useSxTheme();
  return (
    <div className="sx-json-editor-host">
      <Editor
        height={height}
        theme={theme}
        defaultLanguage="json"
        value={value}
        onChange={(v) => onChange(v ?? '')}
        wrapperProps={{ 'aria-label': label }}
        options={{
          minimap: { enabled: false },
          lineNumbers: 'on',
          scrollBeyondLastLine: false,
          wordWrap: 'on',
          automaticLayout: true,
          tabSize: 2,
          ...monacoCodeFontOptions(),
          ...(placeholder !== undefined ? { placeholder } : {}),
        }}
      />
    </div>
  );
}

/** 保存期自动格式化（同裁定）：parse 成功即 2 空格重排,失败原文返回——非法 JSON/注释档
 *  （服务端 parseSettingsFile 容注释）不格式化不阻断,原样走既有验证面 */
export function formatJsonIfValid(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
