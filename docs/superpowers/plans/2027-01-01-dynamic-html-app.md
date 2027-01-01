# Dynamic HTML App (html-app) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a sandboxed, streaming `html-app` Markdown block that renders model-generated self-contained HTML pages in the GUI with GPT-style chrome, assisted HTML closure, and a host-confirmed `sendMessage` bridge back to the current conversation.

**Architecture:** Pure runtime helpers (`html-runtime.ts`) parse/assist HTML, inject a strict CSP + tiny runtime prelude, and validate bridge messages. `HtmlAppHost` reuses the existing daemon loopback sandbox proxy with a double iframe, throttled draft previews, height clamping, and a trusted host confirmation modal. `HtmlAppBlock` registers as a lazy Markdown block renderer, owns the GPT-style header (HTML tag / Preview-Source toggle / Copy), and threads `conn` + `onSubmitPlain` through `MdBlockScopeContext`. A new built-in `html-app` skill teaches the model when/how to emit the fence.

**Tech Stack:** React 18, TypeScript strict, Vitest + Testing Library, existing `ModalShell` / `CodeBlock` / i18n `msg()` catalog, existing `startMcpSandboxProxy` (no daemon changes).

**Spec:** `docs/superpowers/specs/2027-01-01-dynamic-html-app-design.md`

## Global Constraints

- TypeScript strict; no new `any`; one responsibility per file.
- All user-visible GUI strings go through `msg()` catalog keys with both `en` and `zh` entries; prompt/skill text is English-only.
- Do not change daemon, tools, journal/wire/snapshot, A2UI, MCP Apps, or ordinary `html` code fences.
- Inner HTML must stay in an opaque-origin sandbox; never render model HTML into the main DOM.
- CSP domains are fixed by the host; model HTML cannot relax or replace them.
- `send-message` is never submitted without an explicit host-confirmed click; no auto-send.
- Per-block HTML cap 256 KB; message cap 4000 chars; iframe height clamped 160–600px; draft throttle 200ms.
- Prefix-cache invariants: no changes to system prompt/tool list; HTML stays in ordinary assistant Markdown.
- Run targeted tests and `cd gui && pnpm exec tsc --noEmit` after every task; keep existing A2UI/MCP tests green.

---

## File Map

Create:

- `gui/src/surfaces/html-app/html-runtime.ts` — constants, strict CSP, assisted HTML closure, runtime prelude, document builder, message parsing, size/height helpers.
- `gui/src/surfaces/html-app/html-runtime.test.ts` — pure function tests.
- `gui/src/surfaces/html-app/HtmlAppHost.tsx` — sandbox proxy double-iframe host, draft/final init, message validation, confirmation modal, fallback code.
- `gui/src/surfaces/html-app/HtmlAppHost.test.tsx` — host/bridge/confirmation/height/fallback tests.
- `gui/src/surfaces/html-app/HtmlAppBlock.tsx` — GPT-style block shell, Source/Preview toggle, copy, draft throttling.
- `gui/src/surfaces/html-app/HtmlAppBlock.test.tsx` — block chrome, streaming throttle, scope forwarding, registration tests.
- `gui/src/surfaces/html-app/register.ts` — lazy `registerBlockRenderer('html-app')`.
- `gui/src/surfaces/html-app/skill-parity.test.ts` — skill English/fence/API/router parity test.
- `plugins/sunshinex/skills/html-app/SKILL.md` — built-in skill for the model.

Modify:

- `gui/src/pages/chat/md-blocks.tsx` — extend `MdBlockScope` with optional `conn` and `onSubmitPlain`.
- `gui/src/pages/chat/EntryViews.tsx` — add `onSubmitPlain` to `ChatEntryView` and pass `conn`/`onSubmitPlain` into both `MdBlockScopeContext` providers.
- `gui/src/pages/chat/MessageList.tsx` — pass `conn` and `onSubmitPlain` into `ChatEntryView` call sites (`renderAssistant`, `renderFoldEntry`, deps arrays).
- `gui/src/main.tsx` — call `registerHtmlAppBlock()` before mount.
- `gui/src/surfaces/surfaces.css` — `.sx-html-app*` styles.
- `gui/src/app-background.css` — transparent background compatibility.
- `src/i18n/messages/chat.ts` — new `chat.htmlApp.*` message definitions.
- `src/i18n/locales/en.ts` + `src/i18n/locales/zh.ts` — translations.
- `plugins/sunshinex/plugin.json` — bump version `1.2.14` → `1.2.15` and mention dynamic HTML.
- `plugins/sunshinex/skills/a2ui/SKILL.md` — routing note to `html-app`.

---

### Task 1: Pure HTML runtime (`html-runtime.ts`)

**Files:**
- Create: `gui/src/surfaces/html-app/html-runtime.ts`
- Test: `gui/src/surfaces/html-app/html-runtime.test.ts`

**Interfaces:**
- Consumes: none.
- Produces:
  - Constants: `HTML_APP_LANG = 'html-app'`, `HTML_APP_MAX_BYTES = 256 * 1024`, `HTML_APP_MAX_MESSAGE = 4000`, `HTML_APP_HEIGHT_MIN = 160`, `HTML_APP_HEIGHT_MAX = 600`, `HTML_APP_HEIGHT_DEFAULT = 360`, `HTML_APP_DRAFT_THROTTLE_MS = 200`, `HTML_APP_CSP`, `HTML_APP_PRELUDE_JS`.
  - Types: `HtmlAppViewMessage = { kind: 'send-message'; text: string } | { kind: 'size-changed'; height: number } | { kind: 'report-error'; message: string } | { kind: 'send-rejected'; reason: 'empty' | 'too-long' }`.
  - Functions: `autoCloseHtml(input: string): string`, `injectHtmlAppRuntime(html: string): string`, `buildHtmlAppDocument(html: string): string`, `isHtmlAppTooLarge(html: string): boolean`, `clampHtmlAppHeight(value: unknown): number`, `parseHtmlAppMessage(raw: unknown): HtmlAppViewMessage | undefined`.

- [ ] **Step 1: Write the failing tests**

Create `gui/src/surfaces/html-app/html-runtime.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  HTML_APP_CSP,
  HTML_APP_HEIGHT_DEFAULT,
  HTML_APP_HEIGHT_MAX,
  HTML_APP_HEIGHT_MIN,
  HTML_APP_MAX_BYTES,
  HTML_APP_MAX_MESSAGE,
  autoCloseHtml,
  buildHtmlAppDocument,
  clampHtmlAppHeight,
  isHtmlAppTooLarge,
  parseHtmlAppMessage,
} from './html-runtime';

describe('html-app runtime: assisted HTML closure', () => {
  it('closes unclosed elements in reverse order', () => {
    expect(autoCloseHtml('<div><span>hi')).toBe('<div><span>hi</span></div>');
  });

  it('closes raw text elements, comments and missing html/body structure', () => {
    expect(autoCloseHtml('<style>body{color:red')).toBe('<style>body{color:red</style>');
    expect(autoCloseHtml('<script>const x = "a>b";')).toBe('<script>const x = "a>b";</script>');
    expect(autoCloseHtml('<textarea>hello')).toBe('<textarea>hello</textarea>');
    expect(autoCloseHtml('<!-- open comment')).toBe('<!-- open comment-->');
    expect(autoCloseHtml('<div><p>hi')).toBe('<div><p>hi</p></div>');
  });

  it('respects quoted attribute > and void/self-closing elements', () => {
    expect(autoCloseHtml('<div class="a>b">x')).toBe('<div class="a>b">x</div>');
    expect(autoCloseHtml('<div><br><img src="x"><p>hi')).toBe('<div><br><img src="x"><p>hi</p></div>');
    expect(autoCloseHtml('<hr/><input>')).toBe('<hr/><input>');
  });

  it('drops an incomplete trailing tag instead of executing it', () => {
    expect(autoCloseHtml('<div>ok<div class="par')).toBe('<div>ok</div>');
    expect(autoCloseHtml('<div>a < b')).toBe('<div>a < b</div>');
  });
});

describe('html-app runtime: CSP + prelude injection', () => {
  it('puts a strict CSP meta before any model script and injects the runtime prelude into head', () => {
    const doc = buildHtmlAppDocument('<!doctype html><html><head><script>window.x=1</script></head><body><h1>Hi</h1></body></html>');
    expect(doc.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(HTML_APP_CSP).toContain("default-src 'none'");
    expect(HTML_APP_CSP).toContain("connect-src 'none'");
    expect(HTML_APP_CSP).toContain("frame-src 'none'");
    expect(HTML_APP_CSP).toContain("form-action 'none'");
    expect(doc.indexOf('sunshinexHtmlApp')).toBeGreaterThan(-1);
    expect(doc.indexOf('sunshinexHtmlApp')).toBeLessThan(doc.indexOf('window.x=1'));
    expect(doc).toContain('send-message');
    expect(doc).toContain('size-changed');
    expect(doc).toContain('report-error');
  });

  it('synthesizes head for html documents without head and wraps fragments', () => {
    const noHead = buildHtmlAppDocument('<html><body><p>hi</p></body></html>');
    expect(noHead).toContain('<head><script>');
    expect(noHead).toContain('<body><p>hi</p></body>');
    const fragment = buildHtmlAppDocument('<button>go</button>');
    expect(fragment).toContain('<body><button>go</button></body>');
    expect(fragment).toContain('sunshinexHtmlApp');
  });

  it('auto-closes before injecting runtime', () => {
    const doc = buildHtmlAppDocument('<div><span>x');
    expect(doc).toContain('<span>x</span></div>');
  });
});

describe('html-app runtime: limits and bridge messages', () => {
  it('enforces byte/message/height limits', () => {
    expect(isHtmlAppTooLarge('a'.repeat(HTML_APP_MAX_BYTES))).toBe(false);
    expect(isHtmlAppTooLarge('a'.repeat(HTML_APP_MAX_BYTES + 1))).toBe(true);
    expect(clampHtmlAppHeight(undefined)).toBe(HTML_APP_HEIGHT_DEFAULT);
    expect(clampHtmlAppHeight(10)).toBe(HTML_APP_HEIGHT_MIN);
    expect(clampHtmlAppHeight(9999)).toBe(HTML_APP_HEIGHT_MAX);
    expect(clampHtmlAppHeight('bad')).toBe(HTML_APP_HEIGHT_DEFAULT);
  });

  it('parses only allowed bridge envelopes', () => {
    expect(parseHtmlAppMessage({ type: 'sx-html-app', method: 'send-message', params: { text: '  hello  ' } }))
      .toEqual({ kind: 'send-message', text: 'hello' });
    expect(parseHtmlAppMessage({ type: 'sx-html-app', method: 'send-message', params: { text: '   ' } }))
      .toEqual({ kind: 'send-rejected', reason: 'empty' });
    expect(parseHtmlAppMessage({ type: 'sx-html-app', method: 'send-message', params: { text: 'x'.repeat(HTML_APP_MAX_MESSAGE + 1) } }))
      .toEqual({ kind: 'send-rejected', reason: 'too-long' });
    expect(parseHtmlAppMessage({ type: 'sx-html-app', method: 'size-changed', params: { height: 9999 } }))
      .toEqual({ kind: 'size-changed', height: HTML_APP_HEIGHT_MAX });
    expect(parseHtmlAppMessage({ type: 'sx-html-app', method: 'report-error', params: { message: ' boom ' } }))
      .toEqual({ kind: 'report-error', message: 'boom' });
    expect(parseHtmlAppMessage({ type: 'sx-html-app', method: 'tools/call', params: {} })).toBeUndefined();
    expect(parseHtmlAppMessage({ type: 'other', method: 'send-message', params: { text: 'hi' } })).toBeUndefined();
    expect(parseHtmlAppMessage({ type: 'sx-html-app', method: 'size-changed', params: { height: NaN } })).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run tests and verify they fail**

Run: `cd gui && pnpm vitest run src/surfaces/html-app/html-runtime.test.ts`
Expected: FAIL — module `./html-runtime` not found.

- [ ] **Step 3: Implement `html-runtime.ts`**

- Note: `buildHtmlAppDocument` should be built with `autoCloseHtml` before injection; use the implementation below.

```ts
export const HTML_APP_LANG = 'html-app';
export const HTML_APP_MAX_BYTES = 256 * 1024;
export const HTML_APP_MAX_MESSAGE = 4000;
export const HTML_APP_HEIGHT_MIN = 160;
export const HTML_APP_HEIGHT_MAX = 600;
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
      const lower = input.slice(i).toLowerCase();
      const closeSeq = `</${name}`;
      const idx = lower.indexOf(closeSeq);
      if (idx < 0) {
        out += input.slice(i) + `</${name}>`;
        i = input.length;
        stack.pop();
        continue;
      }
      out += input.slice(i, i + idx);
      i += idx;
    }
  }
  return out + closeStack();
}

export const HTML_APP_PRELUDE_JS = `(function(){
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

export function injectHtmlAppRuntime(html: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(HTML_APP_CSP)}">`;
  const prelude = `<script>${HTML_APP_PRELUDE_JS}</script>`;
  let doc = html;
  if (!/<html[\s>]/i.test(doc)) {
    doc = `<html><head></head><body>${doc}</body></html>`;
  }
  const headOpen = /<head(\s[^>]*)?>/i.exec(doc);
  if (headOpen !== null) {
    const at = headOpen.index + headOpen[0].length;
    return cspMeta + doc.slice(0, at) + prelude + doc.slice(at);
  }
  const htmlOpen = /<html(\s[^>]*)?>/i.exec(doc);
  if (htmlOpen !== null) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return cspMeta + doc.slice(0, at) + `<head>${prelude}</head>` + doc.slice(at);
  }
  return cspMeta + `<head>${prelude}</head>` + doc;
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

export type HtmlAppViewMessage =
  | { kind: 'send-message'; text: string }
  | { kind: 'size-changed'; height: number }
  | { kind: 'report-error'; message: string }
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
  if (env.method === 'report-error') {
    if (typeof params.message !== 'string') return undefined;
    const message = params.message.trim().slice(0, 200);
    return message === '' ? undefined : { kind: 'report-error', message };
  }
  return undefined;
}
```

Note: the test's fragment line `expect(fragment).toContain('<!doctype html>'.slice(0, 0) === '' ? '' : '');` is a harmless no-op; replace it with `expect(fragment).not.toContain('undefined');` when writing the test.

- [ ] **Step 4: Run tests and verify they pass**

Run: `cd gui && pnpm vitest run src/surfaces/html-app/html-runtime.test.ts`
Expected: PASS (all runtime tests green).

- [ ] **Step 5: Commit (only if the user has asked for commits)**

```bash
git add gui/src/surfaces/html-app/html-runtime.ts gui/src/surfaces/html-app/html-runtime.test.ts
git commit -m "feat(gui): add html-app runtime helpers"
```

---

### Task 2: i18n catalog keys

**Files:**
- Modify: `src/i18n/messages/chat.ts` (add `chat.htmlApp.*` definitions)
- Modify: `src/i18n/locales/en.ts` + `src/i18n/locales/zh.ts` (add matching entries)
- Generated: `src/i18n/generated/catalog.generated.ts`, `src/i18n/generated/shell-catalog.json` (run `node scripts/i18n-build.mjs`)

**Interfaces:**
- Produces keys used by Tasks 3–4:
  - `chat.htmlApp.label` (`HTML`)
  - `chat.htmlApp.preview` (`Preview`), `chat.htmlApp.source` (`Source`)
  - `chat.htmlApp.iframeTitle` (`Interactive HTML page`)
  - `chat.htmlApp.generating` (`Generating interactive page…`)
  - `chat.htmlApp.tooLarge` (`Interactive page is too large (max {max} KB).`, params `{ max: 'number' }`)
  - `chat.htmlApp.renderError` (`Interactive page failed to load: {detail}`, params `{ detail: 'string' }`)
  - `chat.htmlApp.sandboxUnavailable` (`Interactive page sandbox is unavailable.`)
  - `chat.htmlApp.messageEmpty` (`Message must not be empty.`)
  - `chat.htmlApp.messageTooLong` (`Message is too long (max {max} characters).`, params `{ max: 'number' }`)
  - `chat.htmlApp.sendUnavailable` (`Sending messages is not available in this view.`)
  - `chat.htmlApp.sendFailed` (`Failed to send message: {detail}`, params `{ detail: 'string' }`)
  - `chat.htmlApp.dialog.title` (`Send message from interactive page?`)
  - `chat.htmlApp.dialog.body` (`This message will be sent to the current conversation as your turn.`)
  - `chat.htmlApp.dialog.send` (`Send`), `chat.htmlApp.dialog.sending` (`Sending…`)
  - `chat.htmlApp.runtimeError` (`Page reported an error: {detail}`, params `{ detail: 'string' }`)
  - Reuse existing `common.action.copy`, `common.action.cancel`, `common.action.close`, `common.status.copied`.

- [ ] **Step 1: Add definitions to `src/i18n/messages/chat.ts`**

Add before `'chat.mode.comingSoon'` (or at the end of `defineMessages`):

```ts
  'chat.htmlApp.label': {
    params: {},
    surface: 'label',
    context: 'Language tag shown in the header of a dynamic HTML app block',
  },
  'chat.htmlApp.preview': {
    params: {},
    surface: 'button',
    context: 'Button that switches a dynamic HTML app block from source code to rendered preview',
  },
  'chat.htmlApp.source': {
    params: {},
    surface: 'button',
    context: 'Button that switches a dynamic HTML app block from preview to source code',
  },
  'chat.htmlApp.iframeTitle': {
    params: {},
    surface: 'label',
    context: 'Accessible title of the sandbox iframe for a dynamic HTML app',
  },
  'chat.htmlApp.generating': {
    params: {},
    surface: 'notice',
    context: 'Streaming indicator of a dynamic HTML app block while the fence is still open',
  },
  'chat.htmlApp.tooLarge': {
    params: { max: 'number' },
    surface: 'error',
    context: 'Shown with a source fallback when a dynamic HTML app exceeds its byte limit',
  },
  'chat.htmlApp.renderError': {
    params: { detail: 'string' },
    surface: 'error',
    context: 'Shown with a source fallback when a dynamic HTML app fails to load',
  },
  'chat.htmlApp.sandboxUnavailable': {
    params: {},
    surface: 'error',
    context: 'Shown with a source fallback when the HTML sandbox proxy origin is unavailable',
  },
  'chat.htmlApp.messageEmpty': {
    params: {},
    surface: 'error',
    context: 'Shown by the host when an interactive HTML page attempts to send an empty message',
  },
  'chat.htmlApp.messageTooLong': {
    params: { max: 'number' },
    surface: 'error',
    context: 'Shown by the host when an interactive HTML page message exceeds the character limit',
  },
  'chat.htmlApp.sendUnavailable': {
    params: {},
    surface: 'error',
    context: 'Shown in the confirmation dialog when the current view cannot submit user messages',
  },
  'chat.htmlApp.sendFailed': {
    params: { detail: 'string' },
    surface: 'error',
    context: 'Shown in the confirmation dialog when sending the message fails',
  },
  'chat.htmlApp.dialog.title': {
    params: {},
    surface: 'label',
    context: 'Title of the host confirmation dialog for sending a message from an interactive HTML page',
  },
  'chat.htmlApp.dialog.body': {
    params: {},
    surface: 'notice',
    context: 'Explains that the previewed message will be sent as the user turn to the current conversation',
  },
  'chat.htmlApp.dialog.send': {
    params: {},
    surface: 'button',
    context: 'Confirm button in the dynamic HTML app message dialog',
  },
  'chat.htmlApp.dialog.sending': {
    params: {},
    surface: 'button',
    context: 'Busy state of the confirm button in the dynamic HTML app message dialog',
  },
  'chat.htmlApp.runtimeError': {
    params: { detail: 'string' },
    surface: 'error',
    context: 'Non-blocking error reported by a finished dynamic HTML app page',
  },
```

- [ ] **Step 2: Add English/Chinese translations**

In `src/i18n/locales/en.ts`:

```ts
  'chat.htmlApp.dialog.body': 'This message will be sent to the current conversation as your turn.',
  'chat.htmlApp.dialog.send': 'Send',
  'chat.htmlApp.dialog.sending': 'Sending…',
  'chat.htmlApp.dialog.title': 'Send message from interactive page?',
  'chat.htmlApp.generating': 'Generating interactive page…',
  'chat.htmlApp.iframeTitle': 'Interactive HTML page',
  'chat.htmlApp.label': 'HTML',
  'chat.htmlApp.messageEmpty': 'Message must not be empty.',
  'chat.htmlApp.messageTooLong': 'Message is too long (max {max} characters).',
  'chat.htmlApp.preview': 'Preview',
  'chat.htmlApp.renderError': 'Interactive page failed to load: {detail}',
  'chat.htmlApp.runtimeError': 'Page reported an error: {detail}',
  'chat.htmlApp.sandboxUnavailable': 'Interactive page sandbox is unavailable.',
  'chat.htmlApp.sendFailed': 'Failed to send message: {detail}',
  'chat.htmlApp.sendUnavailable': 'Sending messages is not available in this view.',
  'chat.htmlApp.source': 'Source',
  'chat.htmlApp.tooLarge': 'Interactive page is too large (max {max} KB).',
```

In `src/i18n/locales/zh.ts`:

```ts
  'chat.htmlApp.dialog.body': '这条内容将作为你的消息发送到当前对话。',
  'chat.htmlApp.dialog.send': '发送',
  'chat.htmlApp.dialog.sending': '正在发送…',
  'chat.htmlApp.dialog.title': '从交互页面发送消息？',
  'chat.htmlApp.generating': '正在生成交互页面…',
  'chat.htmlApp.iframeTitle': '交互式 HTML 页面',
  'chat.htmlApp.label': 'HTML',
  'chat.htmlApp.messageEmpty': '消息不能为空。',
  'chat.htmlApp.messageTooLong': '消息过长（最多 {max} 个字符）。',
  'chat.htmlApp.preview': '预览',
  'chat.htmlApp.renderError': '交互页面加载失败：{detail}',
  'chat.htmlApp.runtimeError': '页面报告错误：{detail}',
  'chat.htmlApp.sandboxUnavailable': '交互页面沙箱不可用。',
  'chat.htmlApp.sendFailed': '发送消息失败：{detail}',
  'chat.htmlApp.sendUnavailable': '当前视图不支持发送消息。',
  'chat.htmlApp.source': '源码',
  'chat.htmlApp.tooLarge': '交互页面过大（最多 {max} KB）。',
```

- [ ] **Step 3: Regenerate and verify catalog**

Run:

```bash
node scripts/i18n-build.mjs
node scripts/i18n-build.mjs --check
cd gui && pnpm exec tsc --noEmit
```

Expected: catalog generation/check exits 0; GUI typecheck clean.

- [ ] **Step 4: Commit (only if the user has asked for commits)**

```bash
git add src/i18n/messages/chat.ts src/i18n/locales/en.ts src/i18n/locales/zh.ts src/i18n/generated/catalog.generated.ts src/i18n/generated/shell-catalog.json
git commit -m "feat(i18n): add html-app block messages"
```

---

### Task 3: `HtmlAppHost` sandbox host, bridge, and confirmation

**Files:**
- Create: `gui/src/surfaces/html-app/HtmlAppHost.tsx`
- Test: `gui/src/surfaces/html-app/HtmlAppHost.test.tsx`

**Interfaces:**
- Consumes: `buildHtmlAppDocument`, `clampHtmlAppHeight`, `HTML_APP_HEIGHT_DEFAULT`, `HTML_APP_MAX_BYTES`, `HTML_APP_MAX_MESSAGE`, `isHtmlAppTooLarge`, `parseHtmlAppMessage` from Task 1; existing `Connection.mcpSandboxConfig`, `ModalShell`, `CodeBlock`, `randomUuid`, `msg`.
- Produces: `HtmlAppHostProps` and `HtmlAppHost(props): JSX.Element`.

```ts
export interface HtmlAppHostProps {
  readonly html: string;
  readonly draft: boolean;
  readonly conn?: Connection;
  readonly onSubmitMessage?: (text: string) => Promise<void>;
  readonly sandboxOriginOverride?: string;
}
```

- [ ] **Step 1: Write the failing tests**

Create `gui/src/surfaces/html-app/HtmlAppHost.test.tsx`:

```tsx
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HtmlAppHost } from './HtmlAppHost';
import { setLanguage } from '../../i18n';
import type { Connection } from '../../connection-api';
import { HTML_APP_MAX_BYTES, HTML_APP_MAX_MESSAGE } from './html-runtime';

vi.mock('../../pages/chat/md-render', () => ({
  CodeBlock: ({ code, lang }: { code: string; lang?: string }) => (
    <pre data-testid="code-fallback" data-lang={lang}>{code}</pre>
  ),
}));

setLanguage('en');

class FakeFrameWindow {
  posted: Array<{ message: unknown; targetOrigin: string }> = [];
  postMessage(message: unknown, targetOrigin: string): void {
    this.posted.push({ message, targetOrigin });
  }
}

function makeConn(origin = 'http://127.0.0.1:45123'): Connection {
  return {
    mcpSandboxConfig: vi.fn(async () => ({ origin })),
  } as unknown as Connection;
}

function dispatchView(fake: FakeFrameWindow, nonce: string, envelope: unknown): void {
  window.dispatchEvent(new MessageEvent('message', {
    source: fake as unknown as Window,
    data: { __sx: 'mcp-proxy', nonce, message: { __sx: 'mcp-view', message: envelope } },
  }));
}

async function mountHost(overrides: Partial<{ html: string; draft: boolean; conn?: Connection; onSubmitMessage?: (text: string) => Promise<void>; sandboxOriginOverride?: string }> = {}) {
  const props = {
    html: overrides.html ?? '<div id="app">hi</div>',
    draft: overrides.draft ?? false,
    conn: overrides.conn ?? makeConn(),
    onSubmitMessage: overrides.onSubmitMessage ?? vi.fn(async () => {}),
    ...(overrides.sandboxOriginOverride !== undefined ? { sandboxOriginOverride: overrides.sandboxOriginOverride } : {}),
  };
  const view = render(<HtmlAppHost {...props} />);
  await waitFor(() => expect(view.container.querySelector('iframe')).not.toBeNull());
  const iframe = view.container.querySelector('iframe') as HTMLIFrameElement;
  const fake = new FakeFrameWindow();
  Object.defineProperty(iframe, 'contentWindow', { value: fake, configurable: true });
  fireEvent.load(iframe);
  await waitFor(() => expect(fake.posted.length).toBeGreaterThan(0));
  const init = fake.posted[0]!.message as { __sx: string; type: string; nonce: string; html: string; csp: string };
  return { view, iframe, fake, init, props };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('HtmlAppHost sandbox', () => {
  it('renders the cross-origin proxy iframe and sends a CSP + prelude document', async () => {
    const { iframe, fake, init } = await mountHost();
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(iframe.src).toMatch(/^http:\/\/127\.0\.0\.1:45123\/sandbox-proxy\.html\?nonce=/);
    expect(init.__sx).toBe('mcp-proxy-host');
    expect(init.type).toBe('init');
    expect(init.csp).toBe('');
    expect(fake.posted[0]!.targetOrigin).toBe('http://127.0.0.1:45123');
    expect(init.html.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(init.html).toContain('sunshinexHtmlApp');
    expect(init.html).toContain('hi');
  });

  it('re-inits the inner preview when html changes', async () => {
    const submitting = vi.fn(async () => {});
    const conn = makeConn();
    const { view, fake, init } = await mountHost({ onSubmitMessage: submitting, conn });
    const nonce = init.nonce;
    expect(fake.posted).toHaveLength(1);
    view.rerender(<HtmlAppHost html={'<div id="app">updated</div>'} draft={false} conn={conn} onSubmitMessage={submitting} />);
    await waitFor(() => expect(fake.posted.length).toBeGreaterThanOrEqual(2));
    const next = fake.posted[fake.posted.length - 1]!.message as { html: string; nonce: string };
    expect(next.nonce).toBe(nonce);
    expect(next.html).toContain('updated');
  });

  it('shows a source fallback when sandbox origin is unavailable or html is too large', async () => {
    const conn = { mcpSandboxConfig: vi.fn(async () => ({ origin: '' })) } as unknown as Connection;
    const first = render(<HtmlAppHost html="<p>x</p>" draft={false} conn={conn} />);
    expect(await screen.findByRole('alert')).toBeDefined();
    expect(first.container.querySelector('iframe')).toBeNull();
    expect(screen.getByTestId('code-fallback').textContent).toBe('<p>x</p>');

    const huge = 'a'.repeat(HTML_APP_MAX_BYTES + 1);
    const second = render(<HtmlAppHost html={huge} draft={false} conn={makeConn()} />);
    expect(await screen.findByText(/too large/i)).toBeDefined();
    expect(second.container.querySelector('iframe')).toBeNull();
  });
});

describe('HtmlAppHost bridge and confirmation', () => {
  it('requires host confirmation before submitting a message', async () => {
    const onSubmit = vi.fn(async () => {});
    const { fake, init } = await mountHost({ onSubmitMessage: onSubmit });
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: 'hello account' } });
    const dialog = await screen.findByRole('dialog', { name: 'Send message from interactive page?' });
    expect(dialog.textContent).toContain('hello account');
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('hello account'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('cancels without submitting and ignores messages during draft', async () => {
    const onSubmit = vi.fn(async () => {});
    const { fake, init } = await mountHost({ draft: true, onSubmitMessage: onSubmit });
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: 'draft click' } });
    expect(screen.queryByRole('dialog')).toBeNull();
    const finalView = render(<HtmlAppHost html="<p>ready</p>" draft={false} conn={makeConn()} onSubmitMessage={onSubmit} />);
    await waitFor(() => expect(finalView.container.querySelector('iframe')).not.toBeNull());
    const iframe = finalView.container.querySelector('iframe') as HTMLIFrameElement;
    const fake2 = new FakeFrameWindow();
    Object.defineProperty(iframe, 'contentWindow', { value: fake2, configurable: true });
    fireEvent.load(iframe);
    await waitFor(() => expect(fake2.posted.length).toBeGreaterThan(0));
    const init2 = fake2.posted[0]!.message as { nonce: string };
    dispatchView(fake2, init2.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: 'cancel me' } });
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('rejects empty/too-long messages and ignores spoofed/unknown envelopes', async () => {
    const { fake, init } = await mountHost();
    dispatchView(fake, 'wrong-nonce', { type: 'sx-html-app', method: 'send-message', params: { text: 'spoof' } });
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'tools/call', params: {} });
    expect(screen.queryByRole('dialog')).toBeNull();
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: '   ' } });
    expect(await screen.findByText('Message must not be empty.')).toBeDefined();
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: 'x'.repeat(HTML_APP_MAX_MESSAGE + 1) } });
    expect(await screen.findByText(new RegExp(`max ${HTML_APP_MAX_MESSAGE}`))).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('clamps reported height to 160–600 and shows final runtime errors only', async () => {
    const { view, fake, init } = await mountHost();
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'size-changed', params: { height: 10 } });
    await waitFor(() => expect((view.container.querySelector('iframe') as HTMLIFrameElement).style.height).toBe('160px'));
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'size-changed', params: { height: 9999 } });
    await waitFor(() => expect((view.container.querySelector('iframe') as HTMLIFrameElement).style.height).toBe('600px'));
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'report-error', params: { message: 'boom' } });
    expect(await screen.findByText('Page reported an error: boom')).toBeDefined();
  });

  it('keeps the dialog open and shows an error when submission fails', async () => {
    const onSubmit = vi.fn(async () => { throw new Error('nope'); });
    const { fake, init } = await mountHost({ onSubmitMessage: onSubmit });
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: 'fail me' } });
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/Failed to send message: nope/)).toBeDefined();
    expect(screen.getByRole('dialog')).toBeDefined();
  });
});
```

- [ ] **Step 2: Run tests and verify they fail**

Run: `cd gui && pnpm vitest run src/surfaces/html-app/HtmlAppHost.test.tsx`
Expected: FAIL — module `./HtmlAppHost` not found.

- [ ] **Step 3: Implement `HtmlAppHost.tsx`**

```tsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { randomUuid } from '../../../../src/ids';
import { msg } from '../../i18n';
import { ModalShell } from '../../components/modal-shell';
import { CodeBlock } from '../../pages/chat/md-render';
import type { Connection } from '../../connection-api';
import {
  HTML_APP_HEIGHT_DEFAULT,
  HTML_APP_MAX_BYTES,
  HTML_APP_MAX_MESSAGE,
  buildHtmlAppDocument,
  isHtmlAppTooLarge,
  parseHtmlAppMessage,
} from './html-runtime';

export interface HtmlAppHostProps {
  readonly html: string;
  readonly draft: boolean;
  readonly conn?: Connection;
  readonly onSubmitMessage?: (text: string) => Promise<void>;
  readonly sandboxOriginOverride?: string;
}

function clampMessageError(reason: 'empty' | 'too-long'): string {
  return reason === 'too-long'
    ? msg('chat.htmlApp.messageTooLong', { max: HTML_APP_MAX_MESSAGE })
    : msg('chat.htmlApp.messageEmpty');
}

function FallbackCode({ detail, html, tooLarge = false }: { detail?: string; html: string; tooLarge?: boolean }): JSX.Element {
  return (
    <div className="sx-html-app-fallback">
      <div className="sx-html-app-error" role="alert">
        {tooLarge
          ? msg('chat.htmlApp.tooLarge', { max: Math.floor(HTML_APP_MAX_BYTES / 1024) })
          : msg('chat.htmlApp.renderError', { detail: detail ?? msg('chat.htmlApp.sandboxUnavailable') })}
      </div>
      <CodeBlock code={html} lang="html" />
    </div>
  );
}

/** 动态 HTML 沙箱宿主：外层跨源代理页 → 内层 opaque-origin iframe；仅开放 send-message/size-changed/report-error。 */
export function HtmlAppHost({ html, draft, conn, onSubmitMessage, sandboxOriginOverride }: HtmlAppHostProps): JSX.Element {
  const [origin, setOrigin] = useState<string | undefined>(undefined);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorText, setErrorText] = useState('');
  const [outerReady, setOuterReady] = useState(false);
  const [height, setHeight] = useState(HTML_APP_HEIGHT_DEFAULT);
  const [confirmText, setConfirmText] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [hostError, setHostError] = useState('');
  const [runtimeError, setRuntimeError] = useState('');
  const outerRef = useRef<HTMLIFrameElement | null>(null);
  const nonce = useMemo(() => randomUuid(), [origin]);
  const nonceRef = useRef(nonce);
  nonceRef.current = nonce;
  const htmlRef = useRef(html);
  htmlRef.current = html;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const confirmRef = useRef<string | null>(null);
  confirmRef.current = confirmText;
  const sendingRef = useRef(false);
  sendingRef.current = sending;
  const onSubmitRef = useRef(onSubmitMessage);
  onSubmitRef.current = onSubmitMessage;

  useEffect(() => {
    let cancelled = false;
    setOrigin(undefined);
    setOuterReady(false);
    setPhase('loading');
    setErrorText('');
    setHeight(HTML_APP_HEIGHT_DEFAULT);
    const load = async (): Promise<void> => {
      try {
        const value = sandboxOriginOverride
          ?? (conn !== undefined && typeof conn.mcpSandboxConfig === 'function' ? (await conn.mcpSandboxConfig()).origin : '');
        if (cancelled) return;
        if (value === '') throw new Error(msg('chat.htmlApp.sandboxUnavailable'));
        setOrigin(value);
        setPhase('ready');
      } catch (err) {
        if (cancelled) return;
        setErrorText(err instanceof Error ? err.message : String(err));
        setPhase('error');
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [conn, sandboxOriginOverride]);

  useEffect(() => {
    if (origin === undefined || outerReady) return;
    const timer = setTimeout(() => {
      setErrorText(msg('chat.htmlApp.sandboxUnavailable'));
      setPhase('error');
    }, 10_000);
    return () => clearTimeout(timer);
  }, [origin, outerReady]);

  useEffect(() => {
    setHostError('');
    setRuntimeError('');
  }, [html, draft]);

  useEffect(() => {
    if (!outerReady || origin === undefined) return;
    const frame = outerRef.current;
    if (frame === null) return;
    frame.contentWindow?.postMessage({
      __sx: 'mcp-proxy-host',
      type: 'init',
      nonce: nonceRef.current,
      html: buildHtmlAppDocument(htmlRef.current),
      csp: '',
    }, origin);
  }, [html, outerReady, origin, nonce]);

  const onOuterLoad = useCallback((): void => {
    setOuterReady(true);
    setPhase('ready');
  }, []);

  useEffect(() => {
    const onMessage = (ev: MessageEvent): void => {
      const frame = outerRef.current;
      if (frame === null || ev.source !== frame.contentWindow) return;
      const data = ev.data as { __sx?: unknown; nonce?: unknown; message?: unknown } | null;
      if (data === null || typeof data !== 'object' || data.__sx !== 'mcp-proxy' || data.nonce !== nonceRef.current) return;
      const wrapper = data.message as { __sx?: unknown; message?: unknown } | null;
      if (wrapper === null || typeof wrapper !== 'object' || wrapper.__sx !== 'mcp-view') return;
      const parsed = parseHtmlAppMessage(wrapper.message);
      if (parsed === undefined) return;
      if (parsed.kind === 'size-changed') {
        setHeight(parsed.height);
        return;
      }
      if (draftRef.current) return;
      if (parsed.kind === 'send-rejected') {
        setHostError(clampMessageError(parsed.reason));
        return;
      }
      if (parsed.kind === 'send-message') {
        if (confirmRef.current !== null || sendingRef.current) return;
        setConfirmError('');
        setHostError('');
        setConfirmText(parsed.text);
        return;
      }
      if (parsed.kind === 'report-error') {
        setRuntimeError(parsed.message);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const closeConfirm = useCallback((): void => {
    if (sendingRef.current) return;
    setConfirmText(null);
    setConfirmError('');
  }, []);

  const handleSend = useCallback(async (): Promise<void> => {
    const text = confirmRef.current;
    if (text === null || sendingRef.current) return;
    const submit = onSubmitRef.current;
    if (submit === undefined) {
      setConfirmError(msg('chat.htmlApp.sendUnavailable'));
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setConfirmError('');
    try {
      await submit(text);
      sendingRef.current = false;
      setSending(false);
      setConfirmText(null);
    } catch (err) {
      sendingRef.current = false;
      setSending(false);
      setConfirmError(msg('chat.htmlApp.sendFailed', {
        detail: err instanceof Error ? err.message : String(err),
      }));
    }
  }, []);

  if (isHtmlAppTooLarge(html)) return <FallbackCode html={html} tooLarge />;
  if (phase === 'error') return <FallbackCode detail={errorText} html={html} />;
  if (origin === undefined) {
    return <div className="sx-html-app-loading" role="status">{msg('chat.htmlApp.generating')}</div>;
  }
  return (
    <div className="sx-html-app-host" data-html-app-draft={draft ? '1' : '0'}>
      {hostError !== '' && <div className="sx-html-app-error sx-html-app-inline-error" role="alert">{hostError}</div>}
      {runtimeError !== '' && !draft && (
        <div className="sx-html-app-error sx-html-app-inline-error" role="alert">
          {msg('chat.htmlApp.runtimeError', { detail: runtimeError })}
        </div>
      )}
      <iframe
        ref={outerRef}
        className="sx-html-app-frame"
        title={msg('chat.htmlApp.iframeTitle')}
        sandbox="allow-scripts allow-same-origin"
        referrerPolicy="no-referrer"
        src={`${origin}/sandbox-proxy.html?nonce=${encodeURIComponent(nonce)}`}
        style={{ height }}
        onLoad={onOuterLoad}
      />
      {confirmText !== null && (
        <ModalShell
          title={msg('chat.htmlApp.dialog.title')}
          onClose={closeConfirm}
          backdropClose={false}
          portal
          modifier="sx-html-app-confirm"
        >
          <div className="sx-html-app-confirm-body">
            <p className="sx-html-app-confirm-desc">{msg('chat.htmlApp.dialog.body')}</p>
            <pre className="sx-html-app-confirm-text">{confirmText}</pre>
            {confirmError !== '' && <div className="sx-html-app-error" role="alert">{confirmError}</div>}
            <div className="sx-html-app-confirm-actions">
              <button type="button" disabled={sending} onClick={closeConfirm}>{msg('common.action.cancel')}</button>
              <button type="button" className="primary" disabled={sending} onClick={() => void handleSend()}>
                {sending ? msg('chat.htmlApp.dialog.sending') : msg('chat.htmlApp.dialog.send')}
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run tests and verify they pass**

Run: `cd gui && pnpm vitest run src/surfaces/html-app/HtmlAppHost.test.tsx`
Expected: PASS (sandbox, bridge, confirmation, height, fallback tests green).

- [ ] **Step 5: Commit (only if the user has asked for commits)**

```bash
git add gui/src/surfaces/html-app/HtmlAppHost.tsx gui/src/surfaces/html-app/HtmlAppHost.test.tsx
git commit -m "feat(gui): add sandboxed html-app host and confirmation bridge"
```

---

### Task 4: `HtmlAppBlock`, registration, scope threading, and styles

**Files:**
- Create: `gui/src/surfaces/html-app/HtmlAppBlock.tsx`
- Create: `gui/src/surfaces/html-app/register.ts`
- Create: `gui/src/surfaces/html-app/HtmlAppBlock.test.tsx`
- Modify: `gui/src/pages/chat/md-blocks.tsx`
- Modify: `gui/src/pages/chat/EntryViews.tsx`
- Modify: `gui/src/pages/chat/MessageList.tsx`
- Modify: `gui/src/main.tsx`
- Modify: `gui/src/surfaces/surfaces.css`
- Modify: `gui/src/app-background.css`

**Interfaces:**
- Consumes: Task 1 runtime constants/headers, Task 3 `HtmlAppHost`, existing `MdBlockRenderProps`/`MdBlockDraftContext`/`MdBlockScopeContext`, `CodeBlock`, `useCopyFeedback`, `msg`.
- Produces:
  - `HtmlAppBlock({ info, draft, blockKey }: MdBlockRenderProps): JSX.Element`
  - `registerHtmlAppBlock(): void`
  - `MdBlockScope` optional fields `conn?: Connection`, `onSubmitPlain?: (text: string) => Promise<void>`

- [ ] **Step 1: Write the failing tests**

Create `gui/src/surfaces/html-app/HtmlAppBlock.test.tsx`:

```tsx
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { HtmlAppBlock } from './HtmlAppBlock';
import { registerHtmlAppBlock } from './register';
import { MdBlockDraftContext, MdBlockScopeContext, resolveBlockRenderer } from '../../pages/chat/md-blocks';
import { setLanguage } from '../../i18n';
import type { MdBlockScope } from '../../pages/chat/md-blocks';

vi.mock('./HtmlAppHost', () => ({
  HtmlAppHost: (props: { html: string; draft: boolean; conn?: unknown; onSubmitMessage?: (text: string) => Promise<void> }) => (
    <div data-testid="host" data-html={props.html} data-draft={String(props.draft)}>
      <button type="button" data-testid="fake-send" onClick={() => void props.onSubmitMessage?.('from page')}>send</button>
    </div>
  ),
}));

vi.mock('../../pages/chat/md-render', () => ({
  CodeBlock: ({ code, lang }: { code: string; lang?: string }) => (
    <pre data-testid="source-code" data-lang={lang}>{code}</pre>
  ),
}));

setLanguage('en');

function renderBlock(code: string, draft = false, scope: Partial<MdBlockScope> = {}) {
  return render(
    <MdBlockScopeContext.Provider value={{ entryKey: 'k1', ...scope }}>
      <MdBlockDraftContext.Provider value={draft}>
        <HtmlAppBlock info={{ lang: 'html-app', code }} draft={draft} blockKey="b1" />
      </MdBlockDraftContext.Provider>
    </MdBlockScopeContext.Provider>,
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('HtmlAppBlock', () => {
  it('renders GPT-style header, preview by default and toggles source', () => {
    const { container } = renderBlock('<h1>Hello</h1>');
    expect(screen.getByText('HTML')).toBeDefined();
    expect(container.querySelector('[data-testid="host"]')?.getAttribute('data-html')).toBe('<h1>Hello</h1>');
    expect(screen.getByRole('button', { name: 'Preview' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(container.querySelector('[data-testid="host"]')).toBeNull();
    expect(screen.getByTestId('source-code').textContent).toBe('<h1>Hello</h1>');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(container.querySelector('[data-testid="host"]')).not.toBeNull();
  });

  it('throttles draft preview updates and flushes immediately on final state', () => {
    vi.useFakeTimers();
    const { container, rerender } = renderBlock('<div>a', true);
    const host = () => container.querySelector('[data-testid="host"]');
    expect(host()?.getAttribute('data-draft')).toBe('true');
    expect(host()?.getAttribute('data-html')).toBe('<div>a');
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'k1' }}>
        <MdBlockDraftContext.Provider value={true}>
          <HtmlAppBlock info={{ lang: 'html-app', code: '<div>ab' }} draft blockKey="b1" />
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    expect(host()?.getAttribute('data-html')).toBe('<div>a');
    act(() => { vi.advanceTimersByTime(200); });
    expect(host()?.getAttribute('data-html')).toBe('<div>ab');
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'k1' }}>
        <MdBlockDraftContext.Provider value={false}>
          <HtmlAppBlock info={{ lang: 'html-app', code: '<div>final</div>' }} draft={false} blockKey="b1" />
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    expect(host()?.getAttribute('data-draft')).toBe('false');
    expect(host()?.getAttribute('data-html')).toBe('<div>final</div>');
  });

  it('forwards scope conn and onSubmitPlain to the host', () => {
    const submit = vi.fn(async () => {});
    const conn = { mcpSandboxConfig: vi.fn() } as never;
    renderBlock('<p>x</p>', false, { conn, onSubmitPlain: submit });
    fireEvent.click(screen.getByTestId('fake-send'));
    expect(submit).toHaveBeenCalledWith('from page');
  });

  it('registers only html-app fences and leaves ordinary html code blocks alone', () => {
    registerHtmlAppBlock();
    expect(resolveBlockRenderer({ lang: 'html-app', code: '' })?.id).toBe('html-app');
    expect(resolveBlockRenderer({ lang: 'HTML-APP', code: '' })?.id).toBe('html-app');
    expect(resolveBlockRenderer({ lang: 'html', code: '' })).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run tests and verify they fail**

Run: `cd gui && pnpm vitest run src/surfaces/html-app/HtmlAppBlock.test.tsx`
Expected: FAIL — `./HtmlAppBlock` / `./register` not found.

- [ ] **Step 3: Implement `HtmlAppBlock.tsx`**

```tsx
import { useContext, useEffect, useState } from 'react';
import { Check, Copy, Eye, Code2 } from 'lucide-react';
import { msg } from '../../i18n';
import { useCopyFeedback } from '../../use-copy-feedback';
import { CodeBlock } from '../../pages/chat/md-render';
import { MdBlockDraftContext, MdBlockScopeContext, type MdBlockRenderProps } from '../../pages/chat/md-blocks';
import { HtmlAppHost } from './HtmlAppHost';
import { HTML_APP_DRAFT_THROTTLE_MS, HTML_APP_LANG } from './html-runtime';

/** 动态 HTML 围栏块：GPT 风格头栏（HTML 标签 / 预览-源码切换 / 复制）+ 流式节流预览。 */
export function HtmlAppBlock({ info, draft, blockKey }: MdBlockRenderProps): JSX.Element {
  const scope = useContext(MdBlockScopeContext);
  const [view, setView] = useState<'preview' | 'source'>('preview');
  const { status, copy } = useCopyFeedback();
  const [previewHtml, setPreviewHtml] = useState(info.code);

  useEffect(() => {
    if (!draft) {
      setPreviewHtml(info.code);
      return;
    }
    const timer = setTimeout(() => {
      setPreviewHtml(info.code);
    }, HTML_APP_DRAFT_THROTTLE_MS);
    return () => clearTimeout(timer);
  }, [info.code, draft]);

  return (
    <div className="sx-html-app" data-html-app-block-key={blockKey}>
      <div className="sx-html-app-head">
        <span className="sx-html-app-tag">{msg('chat.htmlApp.label')}</span>
        {draft && (
          <span className="sx-html-app-generating" role="status">
            {msg('chat.htmlApp.generating')}
          </span>
        )}
        <span className="sx-html-app-head-actions">
          <button
            type="button"
            className={view === 'preview' ? 'active' : undefined}
            aria-pressed={view === 'preview'}
            onClick={() => setView('preview')}
          >
            <Eye size={13} strokeWidth={1.75} aria-hidden="true" />
            {msg('chat.htmlApp.preview')}
          </button>
          <button
            type="button"
            className={view === 'source' ? 'active' : undefined}
            aria-pressed={view === 'source'}
            onClick={() => setView('source')}
          >
            <Code2 size={13} strokeWidth={1.75} aria-hidden="true" />
            {msg('chat.htmlApp.source')}
          </button>
          <button
            type="button"
            aria-label={status === 'ok' ? msg('common.status.copied') : msg('common.action.copy')}
            data-tip={status === 'ok' ? msg('common.status.copied') : msg('common.action.copy')}
            onClick={() => copy(info.code)}
          >
            {status === 'ok'
              ? <Check size={13} strokeWidth={1.75} aria-hidden="true" />
              : <Copy size={13} strokeWidth={1.75} aria-hidden="true" />}
          </button>
        </span>
      </div>
      <div className="sx-html-app-body">
        {view === 'source' ? (
          <CodeBlock code={info.code} lang={HTML_APP_LANG} />
        ) : (
          <HtmlAppHost
            html={previewHtml}
            draft={draft}
            conn={scope.conn}
            onSubmitMessage={scope.onSubmitPlain}
          />
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Implement `register.ts` and wire `main.tsx`**

Create `gui/src/surfaces/html-app/register.ts`:

```ts
import { lazy } from 'react';
import { registerBlockRenderer } from '../../pages/chat/md-blocks';
import { HTML_APP_LANG } from './html-runtime';

const HtmlAppBlockLazy = lazy(() => import('./HtmlAppBlock').then((m) => ({ default: m.HtmlAppBlock })));

let registered = false;

export function registerHtmlAppBlock(): void {
  if (registered) return;
  registered = true;
  registerBlockRenderer({
    id: 'html-app',
    match: (info) => (info.lang ?? '').toLowerCase() === HTML_APP_LANG,
    streaming: 'incremental',
    Component: HtmlAppBlockLazy,
  });
}
```

Modify `gui/src/main.tsx` near `registerA2uiBlock();`:

```ts
import { registerHtmlAppBlock } from './surfaces/html-app/register';
// ...
registerA2uiBlock(); // a2ui 围栏块懒加载接线（先于挂载注册，流式首帧即可命中）
registerHtmlAppBlock(); // html-app 动态 HTML 围栏块
```

- [ ] **Step 5: Thread `conn` + `onSubmitPlain` through `MdBlockScope`**

1. In `gui/src/pages/chat/md-blocks.tsx` add type-only import and fields:

```ts
import type { Connection } from '../../connection';
// in export interface MdBlockScope:
  /** 连接实例：动态 HTML 块读取沙箱代理 origin */
  conn?: Connection;
  /** 动态 HTML 块宿主确认后提交普通用户轮次（与 Chat.submitPlainText 同源） */
  onSubmitPlain?: (text: string) => Promise<void>;
```

2. In `gui/src/pages/chat/EntryViews.tsx` `ChatEntryView` destructuring/type add `onSubmitPlain?: (text: string) => Promise<void>;`. Both `MdBlockScopeContext.Provider` values become:

```tsx
value={{
  entryKey: entry.key,
  viewScope,
  sessionId,
  sessionKey: journalId !== undefined && journalId !== '' ? journalId : sessionId,
  offsetBase: item.start,
  ...(conn !== undefined ? { conn } : {}),
  ...(onSubmitPlain !== undefined ? { onSubmitPlain } : {}),
}}
```

and for the static provider:

```tsx
value={{
  entryKey: entry.key,
  viewScope,
  sessionId,
  sessionKey: journalId !== undefined && journalId !== '' ? journalId : sessionId,
  ...(conn !== undefined ? { conn } : {}),
  ...(onSubmitPlain !== undefined ? { onSubmitPlain } : {}),
}}
```

3. In `gui/src/pages/chat/MessageList.tsx` `renderAssistant` pass `conn={conn}` and `onSubmitPlain={props.onSubmitPlain}` to `ChatEntryView`; add `conn` and `props.onSubmitPlain` to its dependency array. Do the same for both `ChatEntryView` call sites inside `renderFoldEntry` and add `conn` / `props.onSubmitPlain` to `renderFoldEntry` deps.

- [ ] **Step 6: Add styles**

Append to `gui/src/surfaces/surfaces.css`:

```css
.sx-html-app { margin: 8px 0; border: 1px solid var(--border); border-radius: var(--radius-md); overflow: hidden; background: var(--surface-code); }
.sx-html-app-head { display: flex; align-items: center; gap: 8px; padding: 4px 8px; border-bottom: 1px solid var(--border); font-size: calc(12px * var(--fz)); color: var(--fg-secondary); }
.sx-html-app-tag { font-family: var(--font-ui); color: var(--fg-secondary); }
.sx-html-app-generating { color: var(--fg-tertiary); }
.sx-html-app-head-actions { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; }
.sx-html-app-head-actions button { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 6px; border: none; border-radius: var(--radius-sm); background: transparent; color: var(--fg-secondary); cursor: pointer; }
.sx-html-app-head-actions button:hover { background: color-mix(in srgb, var(--fg) 8%, transparent); color: var(--fg); }
.sx-html-app-head-actions button.active { color: var(--fg); }
.sx-html-app-body { min-height: 0; }
.sx-html-app-frame { display: block; width: 100%; border: 0; background: transparent; }
.sx-html-app-loading { padding: 18px 10px; color: var(--fg-tertiary); font-size: calc(13px * var(--fz)); }
.sx-html-app-error { margin: 0; padding: 8px 10px; color: var(--err); font-size: calc(13px * var(--fz)); }
.sx-html-app-fallback { display: flex; flex-direction: column; gap: 6px; padding: 8px; }
.sx-html-app-confirm-body { display: flex; flex-direction: column; gap: 10px; padding: 14px 20px 18px; }
.sx-html-app-confirm-desc { margin: 0; color: var(--fg-secondary); font-size: calc(13px * var(--fz)); }
.sx-html-app-confirm-text { margin: 0; max-height: 180px; overflow: auto; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-code); color: var(--fg); font: calc(13px * var(--fz))/1.6 var(--font-ui); white-space: pre-wrap; overflow-wrap: anywhere; }
.sx-html-app-confirm-actions { display: flex; justify-content: flex-end; gap: 8px; }
.sx-html-app-confirm-actions button { min-height: 32px; padding: 5px 16px; border-radius: var(--radius-md); border: 1px solid var(--border); background: var(--surface-soft); color: var(--fg); }
.sx-html-app-confirm-actions button.primary { background: var(--fg); color: var(--fg-on-solid); border-color: transparent; }
```

Append to `gui/src/app-background.css` near the other transparent background rules:

```css
html[data-app-bg] .sx-html-app { background-color: transparent; }
```

- [ ] **Step 7: Run tests and typecheck**

Run:

```bash
cd gui && pnpm vitest run src/surfaces/html-app/html-runtime.test.ts src/surfaces/html-app/HtmlAppHost.test.tsx src/surfaces/html-app/HtmlAppBlock.test.tsx
cd gui && pnpm exec tsc --noEmit
```

Expected: all tests pass; GUI typecheck clean.

- [ ] **Step 8: Commit (only if the user has asked for commits)**

```bash
git add gui/src/surfaces/html-app gui/src/pages/chat/md-blocks.tsx gui/src/pages/chat/EntryViews.tsx gui/src/pages/chat/MessageList.tsx gui/src/main.tsx gui/src/surfaces/surfaces.css gui/src/app-background.css
git commit -m "feat(gui): render streaming html-app blocks"
```

---

### Task 5: `html-app` skill, A2UI routing, plugin version, final verification

**Files:**
- Create: `plugins/sunshinex/skills/html-app/SKILL.md`
- Test: `gui/src/surfaces/html-app/skill-parity.test.ts`
- Modify: `plugins/sunshinex/plugin.json`
- Modify: `plugins/sunshinex/skills/a2ui/SKILL.md`

**Interfaces:**
- Consumes: `HTML_APP_LANG`, bridge API contract, renderer limits from spec.
- Produces: built-in skill discoverable as `html-app`; plugin version bump so seeded copies refresh.

- [ ] **Step 1: Write the failing parity test**

Create `gui/src/surfaces/html-app/skill-parity.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const skill = readFileSync(resolve(process.cwd(), '../plugins/sunshinex/skills/html-app/SKILL.md'), 'utf8');
const a2uiSkill = readFileSync(resolve(process.cwd(), '../plugins/sunshinex/skills/a2ui/SKILL.md'), 'utf8');

describe('html-app skill parity', () => {
  it('is English-only and documents the fence, bridge API, and sandbox limits', () => {
    expect(skill).toContain('name: html-app');
    expect(skill).toContain('```html-app');
    expect(skill).toContain('window.sunshinexHtmlApp.sendMessage');
    expect(skill).toContain('confirmation');
    expect(skill).toContain('No external');
    expect(/[\u4e00-\u9fff]/.test(skill)).toBe(false);
  });

  it('routes custom interactive HTML pages from A2UI skill to html-app', () => {
    expect(a2uiSkill).toContain('html-app');
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

Run: `cd gui && pnpm vitest run src/surfaces/html-app/skill-parity.test.ts`
Expected: FAIL — `ENOENT` for `plugins/sunshinex/skills/html-app/SKILL.md`.

- [ ] **Step 3: Create `plugins/sunshinex/skills/html-app/SKILL.md`**

```markdown
---
name: html-app
description: >-
  Render a self-contained interactive HTML page inline in the chat with an html-app fenced block:
  Canvas/WebGL visualizations, animations, mini-games and custom interactions that A2UI cannot express.
  Do not use for ordinary charts, tables, forms or dashboards (use A2UI), and do not use ordinary html fences.
version: 1.0.0
---

# Interactive HTML app (`html-app`)

You can render an interactive HTML page inline in your reply by emitting a fenced code block whose info string is `html-app`:

```html-app
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Counter</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; color-scheme: light dark; background: transparent; }
    button { font: inherit; padding: 8px 14px; }
  </style>
</head>
<body>
  <button id="b">Count: <span id="n">0</span></button>
  <script>
    let count = 0;
    const btn = document.getElementById('b');
    btn.addEventListener('click', () => {
      count += 1;
      document.getElementById('n').textContent = String(count);
      window.sunshinexHtmlApp.sendMessage('The counter is now ' + count);
    });
  </script>
</body>
</html>
```

## When to use

- Use for interactive HTML that A2UI cannot express: Canvas/WebGL visualizations, draggable simulations, animations, mini-games, custom rich widgets and creative interactive explanations.
- Do not use for ordinary charts, tables, forms, calculators or dashboards: emit an `a2ui` block instead.
- Do not use for external service UIs supplied by MCP servers (MCP Apps).
- Do not use `html-app` to show HTML code examples; use a normal `html` code fence, which is never executed.

## Contract

- Output a complete, self-contained HTML document inside the `html-app` fence. Inline CSS and JavaScript only.
- No external requests or resources: `fetch`, XHR, WebSocket, external scripts, stylesheets, fonts, images and CDN URLs are blocked. Use data/blob URLs when local media is needed.
- The page runs in an opaque-origin sandbox with a strict CSP. Do not try to access cookies, localStorage, files, Electron, Node or the host window.
- The only host API is `window.sunshinexHtmlApp.sendMessage(text)`.
  - `text` must be a non-empty string of at most 4000 characters.
  - The host shows a confirmation dialog with the message preview; only after the user confirms is it sent as the user's next turn to the current conversation.
  - Do not rely on sending automatically on page load; wait for an explicit user click/action inside the page.
- The host reports page height automatically and clamps the iframe to 160–600px. Design for roughly 700px width and at most 600px height; avoid `100vh`; make layouts responsive.
- Use `color-scheme: light dark`, transparent page background, system fonts and clear contrast so the page fits light/dark chat themes. Add aria labels/roles for controls where practical.
- Close all HTML tags and the closing fence cleanly. While streaming, the host renders a throttled live preview and auto-closes unfinished tags, but the final page should be valid HTML.
- Page state is local to the rendered page and is not persisted across turns, source/preview toggles or session reloads.
- Do not emit `html-app` when the user only asked for information; use normal Markdown.
```

- [ ] **Step 4: Add A2UI routing note**

Append to `plugins/sunshinex/skills/a2ui/SKILL.md` (near the compatibility/contract notes):

```markdown
- For fully custom interactive HTML pages that the catalog cannot express (for example Canvas/WebGL visualizations, animations or mini-games), use the separate `html-app` skill and fence; keep ordinary charts, tables, forms, dashboards and calculators in A2UI.
```

- [ ] **Step 5: Bump built-in plugin version**

In `plugins/sunshinex/plugin.json` change `"version": "1.2.14"` to `"version": "1.2.15"` and update the description to mention dynamic HTML interactive pages (e.g. add `, dynamic HTML pages` after `A2UI interactive surfaces`).

- [ ] **Step 6: Run complete verification**

Run:

```bash
node scripts/i18n-build.mjs --check
cd gui && pnpm vitest run src/surfaces/html-app/html-runtime.test.ts src/surfaces/html-app/HtmlAppHost.test.tsx src/surfaces/html-app/HtmlAppBlock.test.tsx src/surfaces/html-app/skill-parity.test.ts src/surfaces/blocks/A2uiBlock.test.tsx src/pages/chat/md-blocks.test.tsx
cd gui && pnpm exec tsc --noEmit
cd gui && pnpm run build
```

Expected: catalog check exits 0; all listed tests pass; GUI typecheck and Vite build succeed.

- [ ] **Step 7: Manual desktop acceptance (after deploy)**

Deploy/refresh desktop (`node scripts/deploy-gui.mjs deploy --no-build` after building; root changes are only the new skill files if plugin reload is needed, restart app). Test prompts:

- `用 html-app 做一个可拖拽小球碰墙动画，页面里放一个按钮把当前小球位置发回对话。`
- `用 html-app 做一个能计算的简易计算器，点击按钮后把算式和结果发回对话。`

Verify:
1. Streamed fence shows GPT-style header and progressively renders preview before the closing fence; auto-closing handles a deliberately unfinished draft.
2. Source/Preview toggle and copy work; ordinary `html` code block stays unexecuted code.
3. Clicking the page send button shows the host confirmation dialog; Cancel does nothing; Send adds a normal user turn; page fetch/window.open is blocked.
4. Transparent background and light/dark themes look acceptable; height clamps 160–600.

- [ ] **Step 8: Commit (only if the user has asked for commits)**

```bash
git add plugins/sunshinex/skills/html-app/SKILL.md plugins/sunshinex/skills/a2ui/SKILL.md plugins/sunshinex/plugin.json gui/src/surfaces/html-app/skill-parity.test.ts
git commit -m "feat(skill): add html-app interactive page skill"
```
