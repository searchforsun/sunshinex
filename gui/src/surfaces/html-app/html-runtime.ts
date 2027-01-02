export const HTML_APP_LANG = 'html-app';
export const HTML_APP_MAX_BYTES = 256 * 1024;
export const HTML_APP_MAX_MESSAGE = 4000;
export const HTML_APP_HEIGHT_MAX = 600;
export const HTML_APP_HEIGHT_DEFAULT = 360;
/** 页面高度 sanity 上限（防病态页面撑爆转录；正常页面全高显示，无内部滚动条） */
export const HTML_APP_HEIGHT_SANITY_MAX = 20000;
export const HTML_APP_DRAFT_THROTTLE_MS = 200;

export const HTML_APP_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function autoCloseHtml(input: string): string {
  const stack: string[] = [];
  let out = '';
  let i = 0;
  const closeStack = (): string => {
    let tail = '';
    for (let k = stack.length - 1; k >= 0; k -= 1) tail += `</${stack[k]}>`;
    stack.length = 0;
    return tail;
  };
  while (i < input.length) {
    if (input.startsWith('<!--', i)) {
      const end = input.indexOf('-->', i + 4);
      if (end < 0) return `${out}${input.slice(i)}-->${closeStack()}`;
      out += input.slice(i, end + 3);
      i = end + 3;
      continue;
    }
    if (input.startsWith('<![CDATA[', i)) {
      const end = input.indexOf(']]>', i + 9);
      if (end < 0) return `${out}${input.slice(i)}]]>${closeStack()}`;
      out += input.slice(i, end + 3);
      i = end + 3;
      continue;
    }
    const ch = input[i]!;
    if (ch !== '<') {
      out += ch;
      i += 1;
      continue;
    }
    if (input.startsWith('<!', i) || input.startsWith('<?', i)) {
      const end = input.indexOf('>', i + 2);
      if (end < 0) return `${out}${closeStack()}`;
      out += input.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    const closeMatch = /^<\/([a-zA-Z][\w:-]*)/.exec(input.slice(i));
    if (closeMatch !== null) {
      const end = input.indexOf('>', i + closeMatch[0].length);
      if (end < 0) return `${out}${closeStack()}`;
      const name = closeMatch[1]!.toLowerCase();
      out += input.slice(i, end + 1);
      i = end + 1;
      if (RAW_TEXT_ELEMENTS.has(name) && stack[stack.length - 1] === undefined) continue;
      const idx = stack.lastIndexOf(name);
      if (idx >= 0) stack.length = idx;
      continue;
    }
    const openMatch = /^<([a-zA-Z][\w:-]*)/.exec(input.slice(i));
    if (openMatch === null) {
      out += '<';
      i += 1;
      continue;
    }
    let j = i + openMatch[0].length;
    let quote = '';
    for (; j < input.length; j += 1) {
      const c = input[j]!;
      if (quote !== '') {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '>') {
        break;
      }
    }
    if (j >= input.length) return `${out}${closeStack()}`;
    const tagText = input.slice(i, j + 1);
    const name = openMatch[1]!.toLowerCase();
    const selfClosing = /\/\s*>$/.test(tagText);
    out += tagText;
    i = j + 1;
    if (VOID_ELEMENTS.has(name) || selfClosing) continue;
    stack.push(name);
    if (RAW_TEXT_ELEMENTS.has(name)) {
      const closeSeq = `</${name}`;
      // 在原串切片上做大小写不敏感查找：toLowerCase 对少数 Unicode（如 'İ'）会改变长度，索引会错位
      const closeRe = new RegExp(closeSeq.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const closeMatch = closeRe.exec(input.slice(i));
      if (closeMatch === null) {
        out += input.slice(i) + `</${name}>`;
        i = input.length;
        stack.pop();
        continue;
      }
      const idx = closeMatch.index;
      out += input.slice(i, i + idx);
      i += idx;
    }
  }
  return out + closeStack();
}

/* 沙箱页滚动条：根视口滚动条隐藏（改由宿主 overlay 绘制项目同款滚动条——5px 圆角 thumb、
   随页面亮暗换色、可拖拽；同时消除沙箱 iframe 边缘分数像素裁切与默认白底槽）；页面内部嵌套滚动
   元素保留项目同款 ::-webkit-scrollbar 配方。两条硬约束：
   ① 页面自身声明 scrollbar-color / scrollbar-width 会让 Chromium 弃用 ::-webkit-scrollbar
      回退系统原生条（白条/粗箭头），嵌套元素须先以 !important 重置回 auto；
   ② 注入点放文档末尾（injectHtmlAppRuntime），同权后置胜出压住页面自带滚动条样式 */
export const HTML_APP_SCROLLBAR_CSS = `html { scrollbar-width: none !important; scrollbar-color: auto !important; }
html::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }
html * { scrollbar-width: auto !important; scrollbar-color: auto !important; }
::-webkit-scrollbar { width: 5px !important; height: 5px !important; }
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent !important; }
::-webkit-scrollbar-track:vertical { margin-block: 10px !important; }
::-webkit-scrollbar-track:horizontal { margin-inline: 10px !important; }
::-webkit-scrollbar-button { display: none !important; width: 0 !important; height: 0 !important; background: transparent !important; }
::-webkit-scrollbar-thumb { border: none !important; border-radius: 4px !important; min-height: 40px !important; background-color: rgba(127, 127, 127, 0.55) !important; }
::-webkit-scrollbar-thumb:hover { background-color: rgba(127, 127, 127, 0.8) !important; }`;

const HTML_APP_PRELUDE_JS = `(function(){
  'use strict';
  var sentHeight = -1;
  function post(method, params) {
    try { window.parent.postMessage({ type: 'sx-html-app', method: method, params: params }, '*'); } catch (e) {}
  }
  function sendMessage(text) {
    if (typeof text !== 'string') return false;
    var v = text.trim();
    if (v === '') return false;
    post('send-message', { text: v });
    return true;
  }
  try {
    Object.defineProperty(window, 'sunshinexHtmlApp', {
      value: Object.freeze({ version: '1.0', sendMessage: sendMessage }),
      writable: false,
      configurable: false
    });
  } catch (e) {
    window.sunshinexHtmlApp = Object.freeze({ version: '1.0', sendMessage: sendMessage });
  }
  function reportHeight() {
    try {
      var h = Math.max(
        document.documentElement ? document.documentElement.scrollHeight : 0,
        document.body ? document.body.scrollHeight : 0
      );
      if (h > 0 && Math.abs(h - sentHeight) >= 1) {
        sentHeight = h;
        post('size-changed', { height: h });
      }
    } catch (e) {}
  }
  function effectiveBackground() {
    try {
      var candidates = [document.body, document.documentElement];
      for (var i = 0; i < candidates.length; i += 1) {
        if (!candidates[i]) continue;
        var c = getComputedStyle(candidates[i]).backgroundColor;
        if (!c || c === 'transparent') continue;
        if (c.indexOf('rgba(') === 0 && (parseFloat(c.slice(c.lastIndexOf(',') + 1)) || 0) <= 0) continue;
        return c;
      }
    } catch (e) {}
    return '';
  }
  function pageDark() {
    try {
      var bg = effectiveBackground();
      var lp = bg.indexOf('(');
      if (lp >= 0) {
        var parts = bg.slice(lp + 1).split(',');
        var r = parseInt(parts[0], 10) || 0;
        var g = parseInt(parts[1], 10) || 0;
        var b = parseInt(parts[2], 10) || 0;
        return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
      }
      var cs = document.documentElement ? getComputedStyle(document.documentElement).colorScheme : '';
      return /dark/.test(cs) && !/light/.test(cs);
    } catch (e) { return false; }
  }
  function reportScroll() {
    try {
      var de = document.documentElement;
      var se = document.scrollingElement || de;
      if (!de || !se) return;
      post('scroll-state', {
        top: se.scrollTop || 0,
        left: se.scrollLeft || 0,
        scrollHeight: se.scrollHeight || 0,
        scrollWidth: se.scrollWidth || 0,
        clientHeight: de.clientHeight || 0,
        clientWidth: de.clientWidth || 0,
        dark: pageDark()
      });
    } catch (e) {}
  }
  // 用 setTimeout 而非 rAF 节流：视口外/后台的跨源沙箱 iframe 会被 Chromium 暂停 rAF，
  // 高度与滚动上报不能依赖帧回调（离屏块也要先把高度量准）
  var scheduled = false;
  function scheduleHeight() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(function () { scheduled = false; reportHeight(); reportScroll(); }, 16);
  }
  if (typeof ResizeObserver === 'function') {
    try {
      var ro = new ResizeObserver(scheduleHeight);
      ro.observe(document.documentElement);
      if (document.body) ro.observe(document.body);
    } catch (e) {}
  }
  window.addEventListener('load', scheduleHeight);
  window.addEventListener('resize', scheduleHeight);
  window.addEventListener('scroll', scheduleHeight, { passive: true });
  window.addEventListener('transitionend', scheduleHeight, true);
  function watchTheme() {
    if (typeof MutationObserver !== 'function') return;
    try {
      var obs = new MutationObserver(function () {
        scheduleHeight();
        setTimeout(scheduleHeight, 420);
      });
      obs.observe(document.documentElement, { attributes: true });
      if (document.body) obs.observe(document.body, { attributes: true });
    } catch (e) {}
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { watchTheme(); scheduleHeight(); });
  } else {
    watchTheme();
    scheduleHeight();
  }
  window.addEventListener('wheel', function (ev) {
    if (!(ev.ctrlKey || ev.metaKey)) return;
    ev.preventDefault();
    var de = document.documentElement;
    var vw = (de && de.clientWidth) || window.innerWidth || 1;
    var vh = (de && de.clientHeight) || window.innerHeight || 1;
    post('zoom-wheel', { deltaY: ev.deltaY, fx: ev.clientX / vw, fy: ev.clientY / vh });
  }, { passive: false });
  window.addEventListener('message', function (ev) {
    var d = ev && ev.data;
    if (!d || d.__sx !== 'sx-html-app-host') return;
    if (d.method === 'scroll-to') {
      var l = typeof d.left === 'number' && isFinite(d.left) ? d.left : 0;
      var t = typeof d.top === 'number' && isFinite(d.top) ? d.top : 0;
      try { window.scrollTo(Math.max(0, l), Math.max(0, t)); } catch (e) {}
      return;
    }
    if (d.method !== 'zoom-anchor') return;
    var de = document.documentElement;
    var cw = (de && de.clientWidth) || window.innerWidth || 1;
    var ch = (de && de.clientHeight) || window.innerHeight || 1;
    var factor = typeof d.factor === 'number' && isFinite(d.factor) ? d.factor : 1;
    var fx = typeof d.fx === 'number' && isFinite(d.fx) ? d.fx : 0.5;
    var fy = typeof d.fy === 'number' && isFinite(d.fy) ? d.fy : 0.5;
    var sx = window.pageXOffset || (de ? de.scrollLeft : 0) || 0;
    var sy = window.pageYOffset || (de ? de.scrollTop : 0) || 0;
    try {
      window.scrollTo(Math.max(0, sx + fx * cw * (factor - 1)), Math.max(0, sy + fy * ch * (factor - 1)));
    } catch (e) {}
  });
  window.addEventListener('error', function (ev) {
    var text = ev && ev.message ? String(ev.message) : 'Script error';
    post('report-error', { message: text.slice(0, 200) });
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev && ev.reason;
    var text = reason && reason.message ? String(reason.message) : String(reason || 'Unhandled rejection');
    post('report-error', { message: text.slice(0, 200) });
  });
})();`;

function appendScrollStyle(doc: string, styleTag: string): string {
  const insertBeforeLastClose = (re: RegExp): string | null => {
    let last: RegExpExecArray | null = null;
    for (let m = re.exec(doc); m !== null; m = re.exec(doc)) last = m;
    return last === null ? null : doc.slice(0, last.index) + styleTag + doc.slice(last.index);
  };
  return insertBeforeLastClose(/<\/body\s*>/gi)
    ?? insertBeforeLastClose(/<\/html\s*>/gi)
    ?? `${doc}${styleTag}`;
}

function injectHtmlAppRuntime(html: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(HTML_APP_CSP)}">`;
  const prelude = `<script>${HTML_APP_PRELUDE_JS}</script>`;
  let doc = html;
  if (!/<html[\s>]/i.test(doc)) {
    doc = `<html><head></head><body>${doc}</body></html>`;
  }
  const headOpen = /<head(\s[^>]*)?>/i.exec(doc);
  if (headOpen !== null) {
    const at = headOpen.index + headOpen[0].length;
    doc = cspMeta + doc.slice(0, at) + prelude + doc.slice(at);
  } else {
    const htmlOpen = /<html(\s[^>]*)?>/i.exec(doc);
    if (htmlOpen !== null) {
      const at = htmlOpen.index + htmlOpen[0].length;
      doc = cspMeta + doc.slice(0, at) + `<head>${prelude}</head>` + doc.slice(at);
    } else {
      doc = cspMeta + `<head>${prelude}</head>` + doc;
    }
  }
  // 滚动条样式后置到文档末尾：同权后置胜出，压住模型自带 ::-webkit-scrollbar 规则
  return appendScrollStyle(doc, `<style>${HTML_APP_SCROLLBAR_CSS}</style>`);
}

export function buildHtmlAppDocument(html: string): string {
  return injectHtmlAppRuntime(autoCloseHtml(html));
}

export function isHtmlAppTooLarge(html: string): boolean {
  return new TextEncoder().encode(html).byteLength > HTML_APP_MAX_BYTES;
}

export interface HtmlAppScrollState {
  top: number;
  left: number;
  scrollHeight: number;
  scrollWidth: number;
  clientHeight: number;
  clientWidth: number;
  dark: boolean;
}

type HtmlAppViewMessage =
  | { kind: 'send-message'; text: string }
  | { kind: 'size-changed'; height: number }
  | { kind: 'report-error'; message: string }
  | { kind: 'zoom-wheel'; deltaY: number; fx: number; fy: number }
  | ({ kind: 'scroll-state' } & HtmlAppScrollState)
  | { kind: 'send-rejected'; reason: 'empty' | 'too-long' };

export function parseHtmlAppMessage(raw: unknown): HtmlAppViewMessage | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const env = raw as { type?: unknown; method?: unknown; params?: unknown };
  if (env.type !== 'sx-html-app' || typeof env.method !== 'string') return undefined;
  const params = env.params !== null && typeof env.params === 'object' && !Array.isArray(env.params)
    ? (env.params as Record<string, unknown>)
    : {};
  if (env.method === 'send-message') {
    if (typeof params.text !== 'string') return { kind: 'send-rejected', reason: 'empty' };
    const text = params.text.trim();
    if (text === '') return { kind: 'send-rejected', reason: 'empty' };
    if (text.length > HTML_APP_MAX_MESSAGE) return { kind: 'send-rejected', reason: 'too-long' };
    return { kind: 'send-message', text };
  }
  if (env.method === 'size-changed') {
    if (typeof params.height !== 'number' || !Number.isFinite(params.height) || params.height <= 0 || params.height > HTML_APP_HEIGHT_SANITY_MAX) return undefined;
    return { kind: 'size-changed', height: params.height };
  }
  if (env.method === 'scroll-state') {
    const dims = ['top', 'left', 'scrollHeight', 'scrollWidth', 'clientHeight', 'clientWidth'] as const;
    const values: Record<string, number> = {};
    for (const key of dims) {
      const value = params[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e7) return undefined;
      values[key] = value;
    }
    if (typeof params.dark !== 'boolean') return undefined;
    return {
      kind: 'scroll-state',
      top: values.top!,
      left: values.left!,
      scrollHeight: values.scrollHeight!,
      scrollWidth: values.scrollWidth!,
      clientHeight: values.clientHeight!,
      clientWidth: values.clientWidth!,
      dark: params.dark,
    };
  }
  if (env.method === 'zoom-wheel') {
    if (typeof params.deltaY !== 'number' || !Number.isFinite(params.deltaY) || typeof params.fx !== 'number' || !Number.isFinite(params.fx) || typeof params.fy !== 'number' || !Number.isFinite(params.fy)) return undefined;
    const unit = (v: number): number => Math.max(0, Math.min(1, v));
    return { kind: 'zoom-wheel', deltaY: params.deltaY, fx: unit(params.fx), fy: unit(params.fy) };
  }
  if (env.method === 'report-error') {
    if (typeof params.message !== 'string') return undefined;
    const message = params.message.trim().slice(0, 200);
    return message === '' ? undefined : { kind: 'report-error', message };
  }
  return undefined;
}
