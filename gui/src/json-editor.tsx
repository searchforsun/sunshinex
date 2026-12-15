import { Editor } from '@monaco-editor/react';
import { useSxSurfaceTheme } from './monaco-setup';
import { monacoCodeFontOptions } from './font-preset';
import { zoomScale } from './ui-zoom';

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
  // 主题=当前界面配色(useSxSurfaceTheme,2026-12-15 用户裁定「设置页的摘除去吧」——不折暗色代码偏好,亮色主题恒浅底与设置面同灰)
  const theme = useSxSurfaceTheme();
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
          // 2026-12-15 用户裁定「做减法,只是简单的格式化展示 json」:零 chrome——去行号/右键菜单/
          // 粘顶方法头(stickyScroll)/折叠/迷你地图/右缘标线/括号盒与彩色括号/hover 家族,只留语法配色
          lineNumbers: 'off',
          glyphMargin: false,
          folding: false,
          contextmenu: false,
          stickyScroll: { enabled: false },
          codeLens: false,
          links: false,
          occurrencesHighlight: 'off',
          selectionHighlight: false,
          matchBrackets: 'never',
          bracketPairColorization: { enabled: false },
          guides: { indentation: false, bracketPairs: false },
          renderLineHighlight: 'none',
          overviewRulerLanes: 0,
          hideCursorInOverviewRuler: true,
          overviewRulerBorder: false,
          // 横向滚动根治(2026-12-15 用户实测「无缘故横条」):wordWrap 恒折行横向无意义——
          // horizontal hidden + 滚动条高度归零(实测 monaco 内部 scrollWidth 误报 2^24 仍渲染
          // visible 杆,size 0 使其物理不可见)+ scrollBeyondLastColumn 0 不再预留横向余量
          scrollBeyondLastColumn: 0,
          scrollbar: { verticalScrollbarSize: 10, horizontal: 'hidden', horizontalScrollbarSize: 0, useShadows: false },
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          wordWrap: 'on',
          automaticLayout: true,
          tabSize: 2,
          // 字号×UI zoom(2026-12-15 根修):宿主 zoom=ui-zoom-inv 反制(CSS),monaco 住本地 px 世界
          // ——测量不再跨缩放域(此前 html zoom≠1 时 scrollWidth 误报 2^24/横条忽隐忽现/重影全源);
          // 字号补乘 zoom 保视觉与界面同档
          ...(() => { const z = zoomScale(); const f = monacoCodeFontOptions(); return { fontSize: Math.round(f.fontSize * z), lineHeight: Math.round(f.lineHeight * z), fontFamily: f.fontFamily }; })(),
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
