import { describe, expect, it } from 'vitest';
import {
  HTML_APP_CSP,
  HTML_APP_SCROLLBAR_CSS,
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

  it('finds raw-text close tags on the original slice when Unicode shifts toLowerCase length', () => {
    // 'İ'.toLowerCase() 展开成两个码元，旧实现基于降级串的 indexOf 会让闭合边界错位
    const out = autoCloseHtml('<script>var x = "İ";</script><p>after</p>');
    expect(out).toContain('</script><p>after</p>');
    expect(out).not.toContain('</script></script>');
    expect(out).toBe('<script>var x = "İ";</script><p>after</p>');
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
    expect(doc).toContain('zoom-wheel');
    // 项目同款滚动条样式注入（iframe 原生条=Win 箭头粗条,观感不合项目）
    expect(HTML_APP_SCROLLBAR_CSS).toContain('::-webkit-scrollbar-thumb');
    expect(doc).toContain('::-webkit-scrollbar-thumb');
  });

  it('synthesizes head for html documents without head and wraps fragments', () => {
    const noHead = buildHtmlAppDocument('<html><body><p>hi</p></body></html>');
    expect(noHead).toContain('<style>');
    expect(noHead).toContain('<body><p>hi</p></body>');
    const fragment = buildHtmlAppDocument('<button>go</button>');
    expect(fragment).toContain('<body><button>go</button></body>');
    expect(fragment).toContain('sunshinexHtmlApp');
    expect(fragment).not.toContain('undefined');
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
    expect(parseHtmlAppMessage({ type: 'sx-html-app', method: 'zoom-wheel', params: { deltaY: -120, x: 30, y: 40 } }))
      .toEqual({ kind: 'zoom-wheel', deltaY: -120, x: 30, y: 40 });
    expect(parseHtmlAppMessage({ type: 'sx-html-app', method: 'zoom-wheel', params: { deltaY: 'x' } })).toBeUndefined();
    expect(parseHtmlAppMessage({ type: 'sx-html-app', method: 'size-changed', params: { height: NaN } })).toBeUndefined();
  });
});
