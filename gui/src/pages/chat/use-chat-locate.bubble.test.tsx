import { describe, it, expect, vi } from 'vitest';
import { useRef } from 'react';
import { render } from '@testing-library/react';
import { useChatLocate } from './use-chat-locate';

/** 发送方视角目标气泡定位（2026-11-26 用户裁定「点击可以跳转到指定气泡」）：正文前缀匹配目标会话
 *  里的用户气泡，命中即滚到位（无闪光）并消费清信号；未命中短超时后放弃清信号。 */
function Harness({ focus, done }: {
  focus: { text: string; nonce: number } | null;
  done?: () => void;
}): JSX.Element {
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatStickRef = useRef(true);
  useChatLocate({ leaderFocus: null, sunxBubbleFocus: focus, onSunxBubbleFocusDone: done, chatScrollRef, chatStickRef });
  return (
    <div ref={chatScrollRef}>
      <div className="entry entry-user" data-entry-key="k3">
        <div className="user-md-plain">乙已回执，收到甲的消息=是</div>
      </div>
      <div className="entry entry-user" data-entry-key="k5">
        <div className="user-md-plain">无关消息</div>
      </div>
    </div>
  );
}

describe('useChatLocate 发送方目标气泡定位', () => {
  it('正文命中目标会话用户气泡:消费清信号(滚动无闪光)', () => {
    const done = vi.fn();
    render(<Harness focus={{ text: '乙已回执，收到甲的消息=是', nonce: 1 }} done={done} />);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('正文不匹配(窗口未含该条):超时后放弃并清信号', () => {
    vi.useFakeTimers();
    try {
      const done = vi.fn();
      // rAF 桥到 fake setTimeout(fake timers 下 jsdom rAF 不自走,须先 stub 再挂载)：90 帧×16ms
      // ≈1.44s 内确定性走完轮询窗——「未命中→放弃并清信号恰好一次」由此变可断言(原 ≤1 恒真 Hedge 已废)
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number =>
        window.setTimeout(() => cb(performance.now()), 16));
      render(<Harness focus={{ text: '不存在的内容', nonce: 2 }} done={done} />);
      expect(done).not.toHaveBeenCalled();
      vi.advanceTimersByTime(20_000);
      expect(done).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
