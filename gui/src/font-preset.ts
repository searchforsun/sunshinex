/**
 * 字体预设(全局管线版):四预设各持一个可见差异轴(2026-12-22 用户裁定「默认对标 Codex,
 * 其他三个各有特点」;二轮按 Codex Desktop 实际字栈对齐默认并加宽三档区分度)——
 * default 出厂=Codex 对标:界面走系统字栈(-apple-system/Segoe UI/苹方/雅黑),代码 Geist Mono
 *   (Codex 缺省代码栈 "Geist Mono", ui-monospace, "SFMono-Regular";Geist Mono 内置 SIL OFL
 *   latin 子集,跨机确定);
 * serif 衬线阅读:Georgia 拉丁+思源宋体,--fw-body 500 加重(宋体横画极细,14px Regular=
 *   细线廉价感;Georgia 无 Medium 面回落 400 不受累),1.9 正文行距+18px 段距书卷韵律;
 * mono 终端等宽:全界面 JetBrains Mono 等宽(--font-ui=等宽栈,终端脸)+1.55 正文行距+10px 段距紧凑节奏;
 * roomy 宽松:内置 Inter 界面字+2.0 正文行距+26px 疏段距(宽松疏朗)。
 *
 * 全局管线:预设落根内联字族与排版令牌——--font-ui(界面字族,全 GUI 无衬线位消费)/
 * --f-base-lh(body 基础行高)/--fw-body(body 基础字重,仅 serif 落);
 * 字号不归预设(界面字号/代码字号为外观独立两项,font-size.ts 独占 --f-base-size/--fz/--f-code);
 * 聊天正文的段距/工具/代码尺寸等既有 --f-* 细部令牌随预设同落。default 清空全部内联,
 * 样式表缺省值接管=零漂移。
 *
 * 等宽面(--font-mono)不随预设::root 一套(app.css 单源),代码/终端观感全预设一致;
 * mono 预设的「终端脸」走内置 JetBrains Mono 栈(与 root 代码等宽栈 Geist Mono 分立——
 * 预设只换 --font-ui 脸,代码等宽保持单源)。
 *
 * 覆盖面(「除浏览器外网页外全跟随」):聊天正文/思考/工具行、代码块卡、
 * 工具内 md/exec 命令、自绘 diff 行、文件 md 预览、Monaco 源码/DiffEditor、xterm 终端、
 * 设置 raw 编辑器、mermaid 图文——浏览器 Web 标签 iframe 外内容不入管线。
 *
 * 持久与主题/缩放同通路:localStorage 即时层 + /app/gui-state 公共档双写(ui-pref-sync)。
 */

export type FontPreset = 'default' | 'serif' | 'mono' | 'roomy';

import { notifyUiPref } from './ui-pref-sync';

const KEY = 'sunshinex.font-preset';

// 全界面等宽栈(mono 预设的「终端脸」):内置 JetBrains Mono 打头,generic 前插雅黑拦 CJK 宋体逃逸
const MONO = `'JetBrains Mono', 'Cascadia Mono', ui-monospace, 'SF Mono', menlo, consolas, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', monospace`;
/** root 缺省界面字族/字重(app.css :root --font-ui 同值,人工同源):Codex 默认系统字栈;
 *  预设卡字格样本回落用——卡片是「该预设的标本」,样本值不得吃全局继承(激活非 default 预设时
 *  body 已换族/换重,default 卡不显式钉值就会跟着变=标本污染,gui-verify font-preset 驱动器有断言) */
export const DEFAULT_UI_FAMILY = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
export const DEFAULT_BODY_WEIGHT = '400';
// 宽松预设界面字:内置 Inter(拉丁)+系统 CJK 回退
const INTER = `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
// 衬线栈:CJK 衬线(思源系三个注册名,覆盖 Win/macOS/Linux 装机形态)列在 SimSun 前——
// generic serif 在 zh Chromium 的兜底=宋体族,必须显式压住;SimSun 殿后兜底不可删
const SERIF = `Georgia, 'Times New Roman', 'Source Han Serif SC', 'Noto Serif SC', 'Noto Serif CJK SC', 'SimSun', serif`;

/** 预设→CSS 变量表(根内联;未列出的变量在切换时移除,回落样式表缺省)。
 *  --font-ui/--fw-body/--f-base-size/--f-base-lh=全局管线令牌;--f-*=聊天排版细部 */
const PRESETS: Record<FontPreset, Record<string, string>> = {
  default: {},
  serif: {
    '--font-ui': SERIF,
    '--fw-body': '500',
    '--f-base-lh': '1.85',
    '--f-para-gap': '18px',
    '--f-body-lh': '1.9',
    '--f-tool': '14px',
    '--f-tool-lh': '1.7',
    '--f-code-lh': '1.7',
    '--f-code-pad': '10px 14px',
    '--f-think-lh': '1.85',
  },
  mono: {
    '--font-ui': MONO,
    '--f-base-lh': '1.5',
    '--f-para-gap': '10px',
    '--f-body-lh': '1.55',
    '--f-tool': '14px',
    '--f-tool-lh': '1.4',
    '--f-code-lh': '1.45',
    '--f-code-pad': '6px 8px',
    '--f-think-lh': '1.45',
  },
  roomy: {
    '--font-ui': INTER,
    '--f-base-lh': '1.9',
    '--f-para-gap': '26px',
    '--f-body-lh': '2',
    '--f-tool': '14px',
    '--f-tool-lh': '1.75',
    '--f-code-lh': '1.8',
    '--f-code-pad': '12px 16px',
    '--f-think-lh': '1.9',
  },
};

/** 全变量并集(default 清空用) */
const ALL_VARS = [...new Set(Object.values(PRESETS).flatMap((v) => Object.keys(v)))];

/** 设置卡展示名单单源(技术债 D55②:值×双语标签原散 SettingsForm,加预设须两处同步
 *  无锁——收编本件后加预设只改此处;标签 {en,zh} 数据形态,渲染期 t() 求值消费) */
export const FONT_PRESET_CHOICES: ReadonlyArray<{ v: FontPreset; l: { en: string; zh: string } }> = [
  { v: 'default', l: { en: 'Default', zh: '默认' } },
  { v: 'serif', l: { en: 'Serif reading', zh: '衬线阅读' } },
  { v: 'mono', l: { en: 'Terminal mono', zh: '终端等宽' } },
  { v: 'roomy', l: { en: 'Roomy', zh: '宽松' } },
];

export function readFontPreset(): FontPreset {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'serif' || v === 'mono' || v === 'roomy') return v;
    return 'default';
  } catch {
    return 'default';
  }
}

export function applyFontPreset(p: FontPreset): void {
  notifyUiPref('fontPreset', p);
  const rootStyle = document.documentElement.style;
  const vars = PRESETS[p];
  for (const name of ALL_VARS) {
    const v = vars[name];
    if (v === undefined) rootStyle.removeProperty(name);
    else rootStyle.setProperty(name, v);
  }
  // 非 CSS 消费方(xterm canvas 等)变更信号:字族/字号取值面自行重读并热更
  window.dispatchEvent(new CustomEvent('sunshinex:font-preset'));
  try {
    localStorage.setItem(KEY, p);
  } catch {
    /* 隐私模式等持久化失败:仅内存态生效,不阻断 */
  }
}

/** 终端字体规格(「终端可控也跟随预设」):family=--font-mono
 *  (:root 一套,预设不碰;computed 读取统一两源),size=--f-code 数值(px,失败 12)。
 *  xterm canvas 接 CSS 变量字符串不解析,须经此取实值。 */
export function terminalFontSpec(): { family: string; size: number } {
  let family = '';
  let size = 12;
  try {
    const cs = getComputedStyle(document.documentElement);
    family = cs.getPropertyValue('--font-mono').trim();
    size = parseFloat(cs.getPropertyValue('--f-code')) || 12;
  } catch {
    /* 非浏览器环境守卫:回落 xterm 缺省 */
  }
  return { family: family || 'monospace', size };
}

/** 代码字号 px(字体预设一致性面):Monaco 等非 CSS 数字消费方读取
 *  --f-code 当前生效值(代码字号设置,缺省 12)。 */
export function codeFontSize(): number {
  try {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--f-code')) || 12;
  } catch {
    return 12;
  }
}

/** 代码等宽字族(Monaco/热更面):取 --font-mono(:root 一套,预设不碰)。 */
export function codeFontFamily(): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace';
  } catch {
    return 'monospace';
  }
}

/** 代码行高 px(Monaco lineHeight):--f-code × --f-code-lh(缺省 1.55)——与 diff 面/raw 编辑器同口径;
 *  md 代码块不随预设(行距钉 1.5)。 */
function codeLineHeightPx(): number {
  let lh = 1.55;
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--f-code-lh').trim();
    const n = parseFloat(raw);
    if (Number.isFinite(n) && n > 0) lh = n;
  } catch {
    /* 非浏览器守卫 */
  }
  return Math.round(codeFontSize() * lh);
}

/** Monaco 等宽面三项(挂载+sunshinex:font-preset 热更共用)。 */
export function monacoCodeFontOptions(): { fontSize: number; fontFamily: string; lineHeight: number } {
  return { fontSize: codeFontSize(), fontFamily: codeFontFamily(), lineHeight: codeLineHeightPx() };
}

/** 设置页预览卡消费:预设的变量表原样给 UI(卡片内联样式直映) */
export function presetVars(p: FontPreset): Record<string, string> {
  return PRESETS[p];
}
