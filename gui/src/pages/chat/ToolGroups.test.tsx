/**
 * ToolSegBlock 聚合头展开的滚动接管面测试(2026-12-16 用户报障「多个折叠时展开闪一下后被
 * 输入框盖住」根修钉):
 * ①贴底态(距底≤4)→ 派 sx-row-toggle 交 use-chat-scroll 逐帧钉底(成员向上生长入视口),
 *   不挂头锚定旗(groupAnchor 旗会压制贴底跟随=成员向下长到折叠线以下被 composer 截住);
 * ②阅读位(非贴底)→ 既有头锚定契约(groupAnchor 旗挂起贴底+头钮视口位逐帧回钉)。
 * jsdom 无布局:scrollHeight/clientHeight/scrollTop 实例级 defineProperty 桩几何。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useRef } from 'react';
import { ToolSegBlock } from './ToolGroups';
import type { ChatEntry } from '../../chat-reducer';
import type { ReactNode } from 'react';

function toolEntry(key: string): ChatEntry {
  return { key, kind: 'tool', name: 'read', status: 'done' } as unknown as ChatEntry;
}

const renderers = {
  renderTool: (e: ChatEntry): ReactNode => <div key={e.key} className="stub-tool">{e.key}</div>,
  renderThinking: (e: ChatEntry): ReactNode => <div key={e.key} className="stub-think">{e.key}</div>,
  renderAssistant: (e: ChatEntry): ReactNode => <div key={e.key} className="stub-assistant">{e.key}</div>,
};

/** 渲染两连 read(成组),.chat 滚动容器随树渲染(React 持有,免重挂载破坏),几何实例桩;
 *  返回容器与 sx-row-toggle 监听 */
function mountInChat(scrollTop: number): { chat: HTMLElement; toggleSpy: ReturnType<typeof vi.fn> } {
  let chatEl: HTMLElement | null = null;
  function Host(): JSX.Element {
    return (
      <div className="chat" ref={(el) => { chatEl = el; }}>
        <ToolSegBlock seg={[toolEntry('e1'), toolEntry('e2')]} closed={false} {...renderers} />
      </div>
    );
  }
  render(<Host />);
  if (chatEl === null) throw new Error('chat container missing');
  const chat: HTMLElement = chatEl;
  Object.defineProperty(chat, 'scrollHeight', { value: 2000, configurable: true });
  Object.defineProperty(chat, 'clientHeight', { value: 800, configurable: true });
  let top = scrollTop;
  Object.defineProperty(chat, 'scrollTop', { get: () => top, set: (v: number) => { top = v; }, configurable: true });
  const toggleSpy = vi.fn();
  window.addEventListener('sx-row-toggle', toggleSpy);
  return { chat, toggleSpy };
}

beforeEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('ToolSegBlock 聚合头展开滚动接管(贴底分流/阅读位头锚定)', () => {
  it('贴底态(dist=0):派 sx-row-toggle 钉底,不挂 groupAnchor 旗(旗会压制贴底跟随=成员被 composer 截住)', () => {
    const { chat, toggleSpy } = mountInChat(1200); // 2000-1200-800=0 贴底
    fireEvent.click(screen.getByRole('button', { name: /Read files/ }));
    expect(toggleSpy).toHaveBeenCalledTimes(1);
    expect(chat.dataset.groupAnchor).toBeUndefined();
  });

  it('阅读位(dist=500):既有头锚定契约不动——groupAnchor 旗挂起贴底,窗口后自摘', async () => {
    const { chat, toggleSpy } = mountInChat(700); // 2000-700-800=500 阅读位
    fireEvent.click(screen.getByRole('button', { name: /Read files/ }));
    expect(chat.dataset.groupAnchor).toBe('1'); // 头锚定窗开启(420ms)
    expect(toggleSpy).not.toHaveBeenCalled(); // 阅读位不钉底(上侧不动契约)
    await new Promise((r) => setTimeout(r, 480));
    expect(chat.dataset.groupAnchor).toBeUndefined(); // 窗口后旗自摘
  });
});

describe('ToolSegBlock run 收束自动收合瞬时(data-instant)', () => {
  /** runFolded/closed 直控宿主:考「无近期点击的 closed 翻转瞬时、近期点击走过渡」 */
  function FoldHost({ closed, foldAt }: { closed: boolean; foldAt: number }): JSX.Element {
    const ref = useRef(foldAt);
    ref.current = foldAt;
    return (
      <div className="chat">
        <ToolSegBlock seg={[toolEntry('e1')]} closed={closed} userFoldAtRef={ref} {...renderers} />
      </div>
    );
  }

  it('无近期点击的 closed false→true(收束自动收合)挂 data-instant;近期点击(用户手动收合)不挂', () => {
    const view = render(<FoldHost closed={false} foldAt={0} />);
    const seg = (): HTMLElement => view.container.querySelector('.seg-collapse') as HTMLElement;
    view.rerender(<FoldHost closed foldAt={0} />); // 无点击:自动收合→瞬时
    expect(seg().dataset.instant).toBe('true');
    view.rerender(<FoldHost closed={false} foldAt={0} />);
    expect(seg().dataset.instant).toBeUndefined(); // 下一拍摘掉
    view.rerender(<FoldHost closed foldAt={performance.now()} />); // 近期点击:用户手动收合→过渡
    expect(seg().dataset.instant).toBeUndefined();
  });
});
