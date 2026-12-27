/**
 * 全局底层背景（主题·外观）：JetBrains 风格底层图片 + 透明度，支持预置图片与自定义上传。
 * 底层图层挂 `html[data-app-bg]` + CSS 变量，界面主要面半透明显出背景；预置为内联 SVG
 * （离线可用、随主题色可读）；自定义图经 canvas 压缩后存 localStorage（不随公共档同步）。
 */
import { notifyUiPref } from './ui-pref-sync';
import type { MessageKey } from './i18n';

function svgUri(svg: string): string {
  const raw = svg.replace(/\s+/g, ' ').trim();
  try {
    const bytes = new TextEncoder().encode(raw);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return `data:image/svg+xml;base64,${btoa(bin)}`;
  } catch {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(raw)}`;
  }
}

export interface AppBgPreset {
  readonly id: string;
  /** 预置图名=词库 key（渲染期 msg 求值） */
  readonly label: MessageKey;
  /** 亮色主题专用：偏亮底色 */
  readonly light: string;
  /** 暗色主题专用：偏暗底色 */
  readonly dark: string;
}

export type AppBgThemeMode = 'light' | 'dark';

const SVG_AURORA_DARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#071a33"/><stop offset="1" stop-color="#0c3345"/></linearGradient><linearGradient id="a" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#38f9d7" stop-opacity=".8"/><stop offset=".55" stop-color="#5b8cff" stop-opacity=".55"/><stop offset="1" stop-color="#b06ab3" stop-opacity=".5"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#g)"/><path d="M0 250 C260 40 520 360 820 140 S1280 40 1600 240 L1600 0 L0 0Z" fill="url(#a)" opacity=".55"/><path d="M0 430 C300 260 580 500 900 300 S1340 180 1600 380 L1600 560 C1280 360 1040 560 760 520 S260 440 0 620Z" fill="url(#a)" opacity=".28"/><g fill="#ffffff" opacity=".55"><circle cx="180" cy="140" r="2"/><circle cx="420" cy="90" r="1.6"/><circle cx="660" cy="170" r="2.2"/><circle cx="980" cy="80" r="1.8"/><circle cx="1280" cy="150" r="2"/><circle cx="1480" cy="70" r="1.5"/></g></svg>`;

const SVG_AURORA_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eef8ff"/><stop offset="1" stop-color="#f4eeff"/></linearGradient><linearGradient id="a" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7fe3d4" stop-opacity=".55"/><stop offset=".55" stop-color="#8db6ff" stop-opacity=".42"/><stop offset="1" stop-color="#c9a5ff" stop-opacity=".38"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#g)"/><path d="M0 250 C260 40 520 360 820 140 S1280 40 1600 240 L1600 0 L0 0Z" fill="url(#a)" opacity=".6"/><path d="M0 430 C300 260 580 500 900 300 S1340 180 1600 380 L1600 560 C1280 360 1040 560 760 520 S260 440 0 620Z" fill="url(#a)" opacity=".32"/><g fill="#7b9fd9" opacity=".35"><circle cx="180" cy="140" r="2"/><circle cx="420" cy="90" r="1.6"/><circle cx="660" cy="170" r="2.2"/><circle cx="980" cy="80" r="1.8"/><circle cx="1280" cy="150" r="2"/><circle cx="1480" cy="70" r="1.5"/></g></svg>`;

const SVG_DUSK_DARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b1b4d"/><stop offset=".55" stop-color="#c2547a"/><stop offset="1" stop-color="#f7b267"/></linearGradient><linearGradient id="m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e1638"/><stop offset="1" stop-color="#0d0b1a"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#s)"/><circle cx="1140" cy="540" r="130" fill="#ffe0a3" opacity=".85"/><path d="M0 720 L240 560 L420 680 L650 470 L900 700 L1110 590 L1370 720 L1600 600 L1600 1000 L0 1000Z" fill="url(#m)"/><path d="M0 840 L310 730 L560 840 L840 740 L1120 850 L1380 770 L1600 840 L1600 1000 L0 1000Z" fill="#100d22" opacity=".9"/></svg>`;

const SVG_DUSK_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff4e8"/><stop offset=".55" stop-color="#ffd9d1"/><stop offset="1" stop-color="#ead8ff"/></linearGradient><linearGradient id="m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8b8c9"/><stop offset="1" stop-color="#cda9d8"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#s)"/><circle cx="1140" cy="380" r="130" fill="#fff2d9" opacity=".85"/><path d="M0 720 L240 560 L420 680 L650 470 L900 700 L1110 590 L1370 720 L1600 600 L1600 1000 L0 1000Z" fill="url(#m)" opacity=".72"/><path d="M0 840 L310 730 L560 840 L840 740 L1120 850 L1380 770 L1600 840 L1600 1000 L0 1000Z" fill="#b18fc0" opacity=".55"/></svg>`;

const SVG_OCEAN_DARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="o" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0f3457"/><stop offset=".5" stop-color="#1f7a9c"/><stop offset="1" stop-color="#8ed6d8"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#o)"/><circle cx="1240" cy="220" r="110" fill="#fff6d8" opacity=".85"/><path d="M0 620 C220 560 360 700 620 620 S1040 540 1280 650 S1520 620 1600 600 L1600 1000 L0 1000Z" fill="#0d4f76" opacity=".65"/><path d="M0 730 C260 660 480 790 760 710 S1220 660 1600 760 L1600 1000 L0 1000Z" fill="#0a3f63" opacity=".75"/><path d="M0 860 C300 800 560 900 900 840 S1380 820 1600 880 L1600 1000 L0 1000Z" fill="#072f4d"/></svg>`;

const SVG_OCEAN_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="o" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eaf8ff"/><stop offset=".5" stop-color="#ceeff5"/><stop offset="1" stop-color="#a9dfe4"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#o)"/><circle cx="1240" cy="220" r="110" fill="#fff8e6" opacity=".9"/><path d="M0 620 C220 560 360 700 620 620 S1040 540 1280 650 S1520 620 1600 600 L1600 1000 L0 1000Z" fill="#8fd0d6" opacity=".65"/><path d="M0 730 C260 660 480 790 760 710 S1220 660 1600 760 L1600 1000 L0 1000Z" fill="#6bbcc6" opacity=".6"/><path d="M0 860 C300 800 560 900 900 840 S1380 820 1600 880 L1600 1000 L0 1000Z" fill="#4ea7b4" opacity=".6"/></svg>`;

const SVG_FOREST_DARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0e2b2b"/><stop offset=".6" stop-color="#1f5143"/><stop offset="1" stop-color="#88b38c"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#f)"/><circle cx="300" cy="220" r="90" fill="#e9f5d0" opacity=".35"/><g fill="#0b2624" opacity=".85"><path d="M70 1000 L170 600 L270 1000Z"/><path d="M220 1000 L310 680 L400 1000Z"/><path d="M360 1000 L480 520 L600 1000Z"/><path d="M570 1000 L680 640 L790 1000Z"/><path d="M760 1000 L890 500 L1020 1000Z"/><path d="M990 1000 L1100 660 L1210 1000Z"/><path d="M1180 1000 L1320 540 L1460 1000Z"/><path d="M1430 1000 L1520 700 L1600 1000Z"/></g><g opacity=".22" stroke="#d9f0c9" stroke-width="2"><path d="M0 760 C300 700 520 820 820 760 S1300 720 1600 790" fill="none"/><path d="M0 840 C340 790 600 880 940 830 S1360 800 1600 850" fill="none"/></g></svg>`;

const SVG_FOREST_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2fbf1"/><stop offset=".6" stop-color="#dcf0de"/><stop offset="1" stop-color="#c3e2c9"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#f)"/><circle cx="300" cy="220" r="90" fill="#fff4c9" opacity=".5"/><g fill="#8fbf9d" opacity=".55"><path d="M70 1000 L170 600 L270 1000Z"/><path d="M220 1000 L310 680 L400 1000Z"/><path d="M360 1000 L480 520 L600 1000Z"/><path d="M570 1000 L680 640 L790 1000Z"/><path d="M760 1000 L890 500 L1020 1000Z"/><path d="M990 1000 L1100 660 L1210 1000Z"/><path d="M1180 1000 L1320 540 L1460 1000Z"/><path d="M1430 1000 L1520 700 L1600 1000Z"/></g><g opacity=".3" stroke="#6f9c7f" stroke-width="2"><path d="M0 760 C300 700 520 820 820 760 S1300 720 1600 790" fill="none"/><path d="M0 840 C340 790 600 880 940 830 S1360 800 1600 850" fill="none"/></g></svg>`;

const SVG_SAKURA_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe8ef"/><stop offset=".55" stop-color="#ffc2d4"/><stop offset="1" stop-color="#c77cff"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#p)"/><g fill="#ffffff" opacity=".55"><ellipse cx="210" cy="180" rx="42" ry="26" transform="rotate(-25 210 180)"/><ellipse cx="520" cy="120" rx="52" ry="30" transform="rotate(18 520 120)"/><ellipse cx="860" cy="210" rx="46" ry="28" transform="rotate(-12 860 210)"/><ellipse cx="1180" cy="130" rx="50" ry="30" transform="rotate(30 1180 130)"/><ellipse cx="1450" cy="240" rx="44" ry="26" transform="rotate(-20 1450 240)"/></g><path d="M0 820 C260 700 520 900 820 780 S1300 700 1600 820 L1600 1000 L0 1000Z" fill="#fff7fb" opacity=".65"/><path d="M-80 760 C180 560 310 640 520 470 C390 710 230 800 40 900Z" fill="#6b3a5a" opacity=".55"/></svg>`;

const SVG_SAKURA_DARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a1226"/><stop offset=".55" stop-color="#4a2140"/><stop offset="1" stop-color="#6d365d"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#p)"/><g fill="#e8a7c7" opacity=".32"><ellipse cx="210" cy="180" rx="42" ry="26" transform="rotate(-25 210 180)"/><ellipse cx="520" cy="120" rx="52" ry="30" transform="rotate(18 520 120)"/><ellipse cx="860" cy="210" rx="46" ry="28" transform="rotate(-12 860 210)"/><ellipse cx="1180" cy="130" rx="50" ry="30" transform="rotate(30 1180 130)"/><ellipse cx="1450" cy="240" rx="44" ry="26" transform="rotate(-20 1450 240)"/></g><path d="M0 820 C260 700 520 900 820 780 S1300 700 1600 820 L1600 1000 L0 1000Z" fill="#1a0c18" opacity=".75"/><path d="M-80 760 C180 560 310 640 520 470 C390 710 230 800 40 900Z" fill="#a86a8f" opacity=".4"/></svg>`;

const SVG_STARRY_DARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050816"/><stop offset=".6" stop-color="#111c44"/><stop offset="1" stop-color="#2b3f7a"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#n)"/><g fill="#ffffff"><circle cx="140" cy="120" r="2"/><circle cx="320" cy="260" r="1.5"/><circle cx="480" cy="90" r="2.2"/><circle cx="700" cy="200" r="1.8"/><circle cx="930" cy="100" r="2.4"/><circle cx="1120" cy="280" r="1.6"/><circle cx="1340" cy="160" r="2"/><circle cx="1520" cy="90" r="1.5"/><circle cx="240" cy="440" r="1.4"/><circle cx="610" cy="400" r="1.7"/><circle cx="1020" cy="460" r="1.5"/><circle cx="1420" cy="420" r="2"/><circle cx="820" cy="540" r="1.3"/></g><circle cx="1260" cy="260" r="72" fill="#f6f1d5" opacity=".92"/><circle cx="1234" cy="244" r="72" fill="#0b1330" opacity=".55"/><path d="M0 820 C240 760 460 860 760 800 S1260 760 1600 840 L1600 1000 L0 1000Z" fill="#060a1a"/></svg>`;

const SVG_STARRY_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f5f8ff"/><stop offset=".6" stop-color="#e6eeff"/><stop offset="1" stop-color="#d4e0ff"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#n)"/><g fill="#7f96cf" opacity=".6"><circle cx="140" cy="120" r="2"/><circle cx="320" cy="260" r="1.5"/><circle cx="480" cy="90" r="2.2"/><circle cx="700" cy="200" r="1.8"/><circle cx="930" cy="100" r="2.4"/><circle cx="1120" cy="280" r="1.6"/><circle cx="1340" cy="160" r="2"/><circle cx="1520" cy="90" r="1.5"/><circle cx="240" cy="440" r="1.4"/><circle cx="610" cy="400" r="1.7"/><circle cx="1020" cy="460" r="1.5"/><circle cx="1420" cy="420" r="2"/><circle cx="820" cy="540" r="1.3"/></g><circle cx="1260" cy="260" r="72" fill="#ffffff" opacity=".9"/><circle cx="1234" cy="244" r="72" fill="#dbe6ff" opacity=".75"/><path d="M0 820 C240 760 460 860 760 800 S1260 760 1600 840 L1600 1000 L0 1000Z" fill="#c3d2f2" opacity=".75"/></svg>`;

const SVG_MINIMAL_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4f7ff"/><stop offset=".5" stop-color="#dce6ff"/><stop offset="1" stop-color="#b8c9ff"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#b)"/><circle cx="1260" cy="260" r="220" fill="#ffffff" opacity=".5"/><circle cx="1260" cy="260" r="120" fill="#7c9dff" opacity=".25"/><path d="M0 700 C320 520 620 820 960 620 S1400 500 1600 660 L1600 1000 L0 1000Z" fill="#6f8cff" opacity=".18"/><path d="M0 810 C360 660 660 900 1020 720 S1420 640 1600 760 L1600 1000 L0 1000Z" fill="#4666d9" opacity=".16"/></svg>`;

const SVG_MINIMAL_DARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#151a26"/><stop offset=".5" stop-color="#1d2436"/><stop offset="1" stop-color="#28324f"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#b)"/><circle cx="1260" cy="260" r="220" fill="#5f7dff" opacity=".14"/><circle cx="1260" cy="260" r="120" fill="#7c9dff" opacity=".18"/><path d="M0 700 C320 520 620 820 960 620 S1400 500 1600 660 L1600 1000 L0 1000Z" fill="#6f8cff" opacity=".16"/><path d="M0 810 C360 660 660 900 1020 720 S1420 640 1600 760 L1600 1000 L0 1000Z" fill="#4666d9" opacity=".2"/></svg>`;

const SVG_PAPER_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="w" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fffaf0"/><stop offset=".5" stop-color="#f4e7d2"/><stop offset="1" stop-color="#e7d2b7"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#w)"/><g opacity=".35" stroke="#b79269" stroke-width="2" fill="none"><path d="M0 160 C300 130 560 210 860 160 S1360 120 1600 180"/><path d="M0 300 C340 270 620 350 960 290 S1400 260 1600 320"/><path d="M0 440 C340 410 620 490 960 430 S1400 400 1600 460"/><path d="M0 580 C340 550 620 630 960 570 S1400 540 1600 600"/></g><circle cx="1330" cy="760" r="230" fill="#d59b61" opacity=".18"/><circle cx="180" cy="820" r="180" fill="#8ea6c8" opacity=".18"/></svg>`;

const SVG_PAPER_DARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="w" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#24201b"/><stop offset=".5" stop-color="#2f2922"/><stop offset="1" stop-color="#3b3329"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#w)"/><g opacity=".35" stroke="#9c8768" stroke-width="2" fill="none"><path d="M0 160 C300 130 560 210 860 160 S1360 120 1600 180"/><path d="M0 300 C340 270 620 350 960 290 S1400 260 1600 320"/><path d="M0 440 C340 410 620 490 960 430 S1400 400 1600 460"/><path d="M0 580 C340 550 620 630 960 570 S1400 540 1600 600"/></g><circle cx="1330" cy="760" r="230" fill="#d59b61" opacity=".12"/><circle cx="180" cy="820" r="180" fill="#8ea6c8" opacity=".12"/></svg>`;

export const APP_BG_PRESETS: readonly AppBgPreset[] = [
  { id: 'aurora', label: 'settings.appBg.aurora', light: svgUri(SVG_AURORA_LIGHT), dark: svgUri(SVG_AURORA_DARK) },
  { id: 'dusk', label: 'settings.appBg.dusk', light: svgUri(SVG_DUSK_LIGHT), dark: svgUri(SVG_DUSK_DARK) },
  { id: 'ocean', label: 'settings.appBg.ocean', light: svgUri(SVG_OCEAN_LIGHT), dark: svgUri(SVG_OCEAN_DARK) },
  { id: 'forest', label: 'settings.appBg.forest', light: svgUri(SVG_FOREST_LIGHT), dark: svgUri(SVG_FOREST_DARK) },
  { id: 'sakura', label: 'settings.appBg.sakura', light: svgUri(SVG_SAKURA_LIGHT), dark: svgUri(SVG_SAKURA_DARK) },
  { id: 'starry', label: 'settings.appBg.starry', light: svgUri(SVG_STARRY_LIGHT), dark: svgUri(SVG_STARRY_DARK) },
  { id: 'minimal', label: 'settings.appBg.minimal', light: svgUri(SVG_MINIMAL_LIGHT), dark: svgUri(SVG_MINIMAL_DARK) },
  { id: 'paper', label: 'settings.appBg.paper', light: svgUri(SVG_PAPER_LIGHT), dark: svgUri(SVG_PAPER_DARK) },
];

const PRESET_KEY = 'sunshinex.app-bg-preset';
const OPACITY_KEY = 'sunshinex.app-bg-opacity';
const CUSTOM_KEY = 'sunshinex.app-bg-custom';
export const APP_BG_OPACITY_DEFAULT = 28;
export const APP_BG_EVENT = 'sunshinex:app-bg';

let memoryCustom = '';

export function readAppBgPreset(): string {
  try {
    const v = localStorage.getItem(PRESET_KEY);
    if (v === 'custom') return readAppBgCustom() !== '' ? 'custom' : 'none';
    return APP_BG_PRESETS.some((p) => p.id === v) || v === 'none' ? v! : 'none';
  } catch {
    return 'none';
  }
}

export function readAppBgOpacity(): number {
  try {
    const raw = parseInt(localStorage.getItem(OPACITY_KEY) ?? '', 10);
    return Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : APP_BG_OPACITY_DEFAULT;
  } catch {
    return APP_BG_OPACITY_DEFAULT;
  }
}

export function readAppBgCustom(): string {
  try {
    return localStorage.getItem(CUSTOM_KEY) ?? memoryCustom;
  } catch {
    return memoryCustom;
  }
}

export function appBgPresetOf(id: string): AppBgPreset | undefined {
  return APP_BG_PRESETS.find((p) => p.id === id);
}

/** 当前生效主题模式（预置图按亮/暗取对应偏亮/偏暗版本；自定义图不分模式） */
export function appBgThemeMode(): AppBgThemeMode {
  try {
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function presetImageUrl(preset: string, mode: AppBgThemeMode): string {
  const p = appBgPresetOf(preset);
  if (p === undefined) return '';
  return mode === 'light' ? p.light : p.dark;
}

/** 当前生效背景图 URL；无/关闭返回空串 */
export function currentAppBgImage(): string {
  const preset = readAppBgPreset();
  if (preset === 'none') return '';
  if (preset === 'custom') return readAppBgCustom();
  return presetImageUrl(preset, appBgThemeMode());
}

export function appBgImageFor(preset: string, custom: string, mode: AppBgThemeMode = appBgThemeMode()): string {
  if (preset === 'none') return '';
  if (preset === 'custom') return custom;
  return presetImageUrl(preset, mode);
}

/** 读取/应用（远端同步落 localStorage 后调用；不产生 notify 回环） */
export function applyAppBackground(): void {
  const root = document.documentElement;
  const image = currentAppBgImage();
  if (image === '') {
    delete root.dataset.appBg;
    root.style.removeProperty('--sx-app-bg-image');
    root.style.removeProperty('--sx-app-bg-opacity');
  } else {
    root.dataset.appBg = '1';
    root.style.setProperty('--sx-app-bg-image', `url("${image}")`);
    root.style.setProperty('--sx-app-bg-opacity', String(readAppBgOpacity() / 100));
  }
  try {
    window.dispatchEvent(new CustomEvent(APP_BG_EVENT));
  } catch {
    /* 非浏览器环境守卫 */
  }
}

export function setAppBgPreset(id: string): void {
  const next = id === 'custom' && readAppBgCustom() === '' ? 'none' : id;
  const valid = next === 'none' || next === 'custom' || appBgPresetOf(next) !== undefined ? next : 'none';
  notifyUiPref('appBgPreset', valid);
  try {
    localStorage.setItem(PRESET_KEY, valid);
  } catch {
    /* 隐私模式写失败静默 */
  }
  applyAppBackground();
}

export function setAppBgOpacity(percent: number): void {
  const v = Math.min(100, Math.max(0, Math.round(Number.isFinite(percent) ? percent : APP_BG_OPACITY_DEFAULT)));
  notifyUiPref('appBgOpacity', String(v));
  try {
    localStorage.setItem(OPACITY_KEY, String(v));
  } catch {
    /* 隐私模式写失败静默 */
  }
  applyAppBackground();
}

/** 保存自定义背景图并切到 custom；localStorage 失败返回 false（仍以内存态生效一次） */
export function setAppBgCustom(dataUrl: string): boolean {
  memoryCustom = dataUrl;
  let stored = true;
  try {
    localStorage.setItem(CUSTOM_KEY, dataUrl);
  } catch {
    stored = false;
  }
  notifyUiPref('appBgPreset', 'custom');
  try {
    localStorage.setItem(PRESET_KEY, 'custom');
  } catch {
    /* 已切内存态 */
  }
  applyAppBackground();
  return stored;
}

/** 自定义图片：读取 → 等比缩到 ≤1920px → 压缩为 JPEG dataURL（SVG/GIF 原样；失败回落原始 dataURL） */
export function fileToBackgroundDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      if (raw === '') {
        reject(new Error('empty file'));
        return;
      }
      if (!file.type.startsWith('image/')) {
        reject(new Error('not an image'));
        return;
      }
      if (file.type === 'image/svg+xml' || file.type === 'image/gif') {
        resolve(raw);
        return;
      }
      try {
        const img = new Image();
        img.onload = () => {
          try {
            const max = 1920;
            const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx === null) {
              resolve(raw);
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            const out = canvas.toDataURL('image/jpeg', 0.84);
            resolve(out.startsWith('data:image/jpeg') ? out : raw);
          } catch {
            resolve(raw);
          }
        };
        img.onerror = () => resolve(raw);
        img.src = raw;
      } catch {
        resolve(raw);
      }
    };
    reader.readAsDataURL(file);
  });
}
