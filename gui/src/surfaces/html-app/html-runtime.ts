export const HTML_APP_LANG = 'html-app';
export const HTML_APP_MAX_BYTES = 256 * 1024;
export const HTML_APP_MAX_MESSAGE = 4000;
export const HTML_APP_HEIGHT_MIN = 160;
export const HTML_APP_HEIGHT_MAX = 900;
export const HTML_APP_HEIGHT_DEFAULT = 360;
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

/* 沙箱页滚动条=项目同款（5px 细条、圆角 thumb；色彩随沙箱页自身 color-scheme 亮暗二态，
   与 app 主题令牌同值域——沙箱内无 CSS 变量，按 prefers-color-scheme 硬编码） */
export const HTML_APP_SCROLLBAR_CSS = `::-webkit-scrollbar { width: 5px !important; height: 5px !important; }
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent !important; }
::-webkit-scrollbar-track:vertical { margin-block: 10px !important; }
::-webkit-scrollbar-track:horizontal { margin-inline: 10px !important; }
::-webkit-scrollbar-thumb { border-radius: 4px !important; border: 1px solid transparent !important; background-clip: padding-box !important; background-color: rgba(255, 255, 255, 0.3) !important; }
::-webkit-scrollbar-thumb:hover { background-color: rgba(255, 255, 255, 0.45) !important; }
@media (prefers-color-scheme: light) {
  ::-webkit-scrollbar-thumb { background-color: rgba(0, 0, 0, 0.28) !important; }
  ::-webkit-scrollbar-thumb:hover { background-color: rgba(0, 0, 0, 0.45) !important; }
}`;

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
  var scheduled = false;
  function scheduleHeight() {
    if (scheduled) return;
    scheduled = true;
    var raf = window.requestAnimationFrame ? window.requestAnimationFrame : function (fn) { setTimeout(fn, 16); };
    raf(function () { scheduled = false; reportHeight(); });
  }
  if (typeof ResizeObserver === 'function') {
    try { new ResizeObserver(scheduleHeight).observe(document.documentElement); } catch (e) {}
  }
  window.addEventListener('load', scheduleHeight);
  window.addEventListener('resize', scheduleHeight);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scheduleHeight);
  else scheduleHeight();
  window.addEventListener('wheel', function (ev) {
    if (!(ev.ctrlKey || ev.metaKey)) return;
    ev.preventDefault();
    post('zoom-wheel', { deltaY: ev.deltaY, x: ev.clientX, y: ev.clientY });
  }, { passive: false });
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

function injectHtmlAppRuntime(html: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(HTML_APP_CSP)}">`;
  const prelude = `<script>${HTML_APP_PRELUDE_JS}</script>`;
  const scrollStyle = `<style>${HTML_APP_SCROLLBAR_CSS}</style>`;
  let doc = html;
  if (!/<html[\s>]/i.test(doc)) {
    doc = `<html><head></head><body>${doc}</body></html>`;
  }
  const headOpen = /<head(\s[^>]*)?>/i.exec(doc);
  if (headOpen !== null) {
    const at = headOpen.index + headOpen[0].length;
    return cspMeta + doc.slice(0, at) + scrollStyle + prelude + doc.slice(at);
  }
  const htmlOpen = /<html(\s[^>]*)?>/i.exec(doc);
  if (htmlOpen !== null) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return cspMeta + doc.slice(0, at) + `<head>${scrollStyle}${prelude}</head>` + doc.slice(at);
  }
  return cspMeta + `<head>${scrollStyle}${prelude}</head>` + doc;
}

export function buildHtmlAppDocument(html: string): string {
  return injectHtmlAppRuntime(autoCloseHtml(html));
}

export function isHtmlAppTooLarge(html: string): boolean {
  return new TextEncoder().encode(html).byteLength > HTML_APP_MAX_BYTES;
}

export function clampHtmlAppHeight(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return HTML_APP_HEIGHT_DEFAULT;
  return Math.max(HTML_APP_HEIGHT_MIN, Math.min(HTML_APP_HEIGHT_MAX, Math.round(value)));
}

type HtmlAppViewMessage =
  | { kind: 'send-message'; text: string }
  | { kind: 'size-changed'; height: number }
  | { kind: 'report-error'; message: string }
  | { kind: 'zoom-wheel'; deltaY: number; x: number; y: number }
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
    if (typeof params.height !== 'number' || !Number.isFinite(params.height) || params.height <= 0) return undefined;
    return { kind: 'size-changed', height: clampHtmlAppHeight(params.height) };
  }
  if (env.method === 'zoom-wheel') {
    if (typeof params.deltaY !== 'number' || !Number.isFinite(params.deltaY) || typeof params.x !== 'number' || typeof params.y !== 'number' || !Number.isFinite(params.x) || !Number.isFinite(params.y)) return undefined;
    return { kind: 'zoom-wheel', deltaY: params.deltaY, x: params.x, y: params.y };
  }
  if (env.method === 'report-error') {
    if (typeof params.message !== 'string') return undefined;
    const message = params.message.trim().slice(0, 200);
    return message === '' ? undefined : { kind: 'report-error', message };
  }
  return undefined;
}
