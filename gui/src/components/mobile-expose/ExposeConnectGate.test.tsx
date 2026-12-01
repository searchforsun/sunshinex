import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ExposeConnectGate } from './ExposeConnectGate';

/**
 * ExposeConnectGate 桩测（手机档连接过程门，纯呈现件）：步态/异常/重试全由 props 驱动，零网络
 * 零副作用——测试直接喂 props 断言四步呈现与回调上抛。测试基准语言钉 en（test-setup G14.104），
 * 断言走 bi() 双语容忍正则（D37 家族）。
 *
 * 用例：①active 步面=四行步骤在座，当前步 active、之前步 done、之后步 pending，标题随步进；
 * ②ready 面=全步 done+「已连接」标题；③failed+canRetry=错误文案+重试钮回调 onRetry；
 * ④failed 不带 canRetry=不给重试钮（链接已失效类——重试无意义）。
 */

/** 双语容忍正则（D37 家族）：产品面 t() 化，测试环境钉 en，单语钉必脆 */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

describe('ExposeConnectGate（手机档连接过程门，纯呈现件）', () => {
  /** ① active：四步在座，步态按序推进（done/active/pending），标题随步进 */
  it('renders four steps with done/active/pending states while active at step 2', () => {
    render(<ExposeConnectGate step={2} status="active" canRetry={false} onRetry={vi.fn()} />);
    expect(screen.getByText(bi('Paired. Loading workspace…', '已配对，正在加载工作区…'))).toBeDefined();
    expect(screen.getByText(bi('Connect to relay', '连接中转服务'))).toBeDefined();
    expect(screen.getByText(bi('Verify device', '设备鉴权'))).toBeDefined();
    expect(screen.getByText(bi('Wait for desktop pairing', '等待桌面端配对'))).toBeDefined();
    expect(screen.getByText(bi('Sync workspace', '同步工作区'))).toBeDefined();
    const steps = document.querySelectorAll('.sx-expose-gate-step');
    expect(steps.length).toBe(4);
    expect(steps[0]?.className).toContain('done'); // 步 0 已过
    expect(steps[1]?.className).toContain('done'); // 步 1 已过
    expect(steps[2]?.className).toContain('active'); // 当前步
    expect(steps[3]?.className).toContain('pending'); // 未到步
  });

  /** ② ready：全步 done + 「已连接，正在进入…」标题（宿主短暂停留后收门） */
  it('marks all steps done and shows the connected title when ready', () => {
    render(<ExposeConnectGate step={3} status="ready" canRetry={false} onRetry={vi.fn()} />);
    expect(screen.getByText(bi('Connected.', '已连接，正在进入…'))).toBeDefined();
    const steps = document.querySelectorAll('.sx-expose-gate-step');
    for (const s of steps) expect(s.className).toContain('done');
  });

  /** ③ failed+canRetry：当前步标红+错误文案+重试钮（回调 onRetry 上抛宿主） */
  it('shows the error text and retry button when failed with canRetry', () => {
    const onRetry = vi.fn();
    render(<ExposeConnectGate step={0} status="failed" errorText="cannot reach server" canRetry onRetry={onRetry} />);
    expect(screen.getByText(bi('Connection failed', '连接失败'))).toBeDefined();
    expect(screen.getByText('cannot reach server')).toBeDefined();
    const steps = document.querySelectorAll('.sx-expose-gate-step');
    expect(steps[0]?.className).toContain('error');
    fireEvent.click(screen.getByRole('button', { name: bi('Reconnect', '重新连接') }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  /** ④ failed 不带 canRetry：不给重试钮（链接已失效类——重试无意义，只留说明文案） */
  it('hides the retry button when failed without canRetry', () => {
    render(<ExposeConnectGate step={1} status="failed" errorText="link expired" canRetry={false} onRetry={vi.fn()} />);
    expect(screen.getByText('link expired')).toBeDefined();
    expect(screen.queryByRole('button', { name: bi('Reconnect', '重新连接') })).toBeNull();
  });
});
