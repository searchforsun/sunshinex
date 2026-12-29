import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { applyScrollFade, scrollFadeOf } from './scroll-fade';
import { useScrollFadeRef } from './use-scroll-fade';
import { ToolEntryBody } from './pages/chat/tool-entry-body';
import { ThinkingEntryView } from './pages/chat/EntryViews';

/** 工具/思考展开内滚 + 对话区输入卡上侧共用滚动边缘渐隐：
 *  纯判据/属性挂点 + CSS mask 锚（透明背景图模式同样成立，不铺实色底）。 */
const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function FadeBox(): JSX.Element {
  const ref = useScrollFadeRef<HTMLDivElement>();
  return <div data-testid="box" ref={ref} />;
}

describe('滚动边缘渐隐（工具/思考内滚 + 对话底缘）', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('scrollFadeOf/applyScrollFade：不可滚恒不显；到顶仅底缘；中段上下缘；到底仅顶缘', () => {
    expect(scrollFadeOf({ scrollTop: 0, clientHeight: 300, scrollHeight: 300 })).toEqual({ top: false, bottom: false });
    expect(scrollFadeOf({ scrollTop: 0, clientHeight: 300, scrollHeight: 600 })).toEqual({ top: false, bottom: true });
    expect(scrollFadeOf({ scrollTop: 120, clientHeight: 300, scrollHeight: 600 })).toEqual({ top: true, bottom: true });
    expect(scrollFadeOf({ scrollTop: 300, clientHeight: 300, scrollHeight: 600 })).toEqual({ top: true, bottom: false });

    const el = document.createElement('div');
    for (const [scrollTop, clientHeight, scrollHeight, top, bottom] of [
      [0, 300, 600, false, true],
      [120, 300, 600, true, true],
      [300, 300, 600, true, false],
      [0, 300, 300, false, false],
    ] as const) {
      Object.defineProperty(el, 'scrollTop', { value: scrollTop, configurable: true });
      Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true });
      Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true });
      applyScrollFade(el);
      expect(el.hasAttribute('data-fade-top')).toBe(top);
      expect(el.hasAttribute('data-fade-bottom')).toBe(bottom);
    }
  });

  it('useScrollFadeRef：挂载后随滚动实时刷 data-fade-top/bottom', () => {
    const view = render(<FadeBox />);
    const box = view.getByTestId('box');
    Object.defineProperty(box, 'clientHeight', { value: 300, configurable: true });
    Object.defineProperty(box, 'scrollHeight', { value: 600, configurable: true });
    box.scrollTop = 0;
    fireEvent.scroll(box);
    expect(box.hasAttribute('data-fade-top')).toBe(false);
    expect(box.hasAttribute('data-fade-bottom')).toBe(true);

    box.scrollTop = 120;
    fireEvent.scroll(box);
    expect(box.hasAttribute('data-fade-top')).toBe(true);
    expect(box.hasAttribute('data-fade-bottom')).toBe(true);

    box.scrollTop = 300;
    fireEvent.scroll(box);
    expect(box.hasAttribute('data-fade-top')).toBe(true);
    expect(box.hasAttribute('data-fade-bottom')).toBe(false);
  });

  it('工具展开输出卡与思考内滚挂上同一 scroll-fade ref（滚动即刷 data-fade-top/bottom）', () => {
    const entry = {
      key: 'k1', kind: 'tool' as const, md: '', name: 'exec', input: { command: 'ls' }, result: { text: 'out', ok: true },
    };
    const toolView = render(
      <ToolEntryBody
        entry={entry}
        toolName="exec"
        input={{ command: 'ls' }}
        executing={false}
        resultText={'line\n'.repeat(100)}
        isWrite={false}
        diff={undefined}
        path={undefined}
        callId={undefined}
        planName=""
        planFilePath={undefined}
        command="ls"
        messageText=""
        onOpenImage={() => undefined}
      />,
    );
    const pre = toolView.container.querySelector('.tool-io-pre') as HTMLElement;
    expect(pre).not.toBeNull();
    Object.defineProperty(pre, 'clientHeight', { value: 280, configurable: true });
    Object.defineProperty(pre, 'scrollHeight', { value: 900, configurable: true });
    pre.scrollTop = 0;
    fireEvent.scroll(pre);
    expect(pre.hasAttribute('data-fade-top')).toBe(false);
    expect(pre.hasAttribute('data-fade-bottom')).toBe(true);
    pre.scrollTop = 300;
    fireEvent.scroll(pre);
    expect(pre.hasAttribute('data-fade-top')).toBe(true);
    expect(pre.hasAttribute('data-fade-bottom')).toBe(true);
    toolView.unmount();

    const thinkView = render(<ThinkingEntryView entry={{ key: 't1', kind: 'thinking', md: 'thinking '.repeat(200) }} />);
    const scroll = thinkView.container.querySelector('.thinking-scroll') as HTMLElement;
    expect(scroll).not.toBeNull();
    Object.defineProperty(scroll, 'clientHeight', { value: 320, configurable: true });
    Object.defineProperty(scroll, 'scrollHeight', { value: 800, configurable: true });
    scroll.scrollTop = 800 - 320;
    fireEvent.scroll(scroll);
    expect(scroll.hasAttribute('data-fade-top')).toBe(true);
    expect(scroll.hasAttribute('data-fade-bottom')).toBe(false);
  });

  it('CSS 锚：工具/思考内滚上下缘 18px 渐隐；对话流未贴底时输入卡上侧 32px 渐隐', () => {
    expect(css).toContain(':is(.tool-io-pre, .tool-md, .thinking-scroll, .diff-lines)[data-fade-top] {');
    expect(css).toContain('linear-gradient(to bottom, transparent, #000 18px)');
    expect(css).toContain(':is(.tool-io-pre, .tool-md, .thinking-scroll, .diff-lines)[data-fade-bottom] {');
    expect(css).toContain('linear-gradient(to top, transparent, #000 18px)');
    expect(css).toContain('linear-gradient(to bottom, transparent, #000 18px, #000 calc(100% - 18px), transparent)');
    expect(css).toContain('.chat[data-fade-bottom] {');
    expect(css).toContain('linear-gradient(to bottom, #000 calc(100% - 32px), transparent)');
  });
});
