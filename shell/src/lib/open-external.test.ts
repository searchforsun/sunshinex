import { describe, expect, it } from 'vitest';
import { canOpenExternal } from './open-external';

describe('canOpenExternal', () => {
  it('http(s) 恒放行', () => {
    expect(canOpenExternal('http://127.0.0.1:8765/?token=t')).toBe(true);
    expect(canOpenExternal('https://example.com')).toBe(true);
  });

  it('file: 文档类放行——html/htm、大小写不敏感、query/hash 不碍事', () => {
    expect(canOpenExternal('file:///C:/tmp/spider_test/index.html')).toBe(true);
    expect(canOpenExternal('file:///C:/tmp/a.htm')).toBe(true);
    expect(canOpenExternal('file:///C:/tmp/Page.HTML')).toBe(true);
    expect(canOpenExternal('file:///C:/tmp/a.html?x=1#frag')).toBe(true);
    expect(canOpenExternal('file://server/share/page.html')).toBe(true);
  });

  it('file: 非文档类拒绝——可执行/无扩展/目录面', () => {
    expect(canOpenExternal('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(canOpenExternal('file:///C:/tmp/a.bat')).toBe(false);
    expect(canOpenExternal('file:///C:/tmp/readme.md')).toBe(false);
    expect(canOpenExternal('file:///C:/tmp/')).toBe(false);
    expect(canOpenExternal('file:///C:/tmp/a.html5')).toBe(false);
    expect(canOpenExternal('file:///C:/tmp/a.html/x')).toBe(false);
  });

  it('其余协议与坏形一律拒绝——自定义协议/about/空串/非 URL', () => {
    expect(canOpenExternal('ms-settings:display')).toBe(false);
    expect(canOpenExternal('about:blank')).toBe(false);
    expect(canOpenExternal('javascript:alert(1)')).toBe(false);
    expect(canOpenExternal('')).toBe(false);
    expect(canOpenExternal('C:\\tmp\\index.html')).toBe(false);
  });
});
