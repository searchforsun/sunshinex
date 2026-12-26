import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ExposeConnectGate } from './ExposeConnectGate';

/**
 * ExposeConnectGate 桩测（手机档连接过程门，纯呈现件）：步态/分态/动作全由 props 驱动，零网络
 * 零副作用——测试直接喂 props 断言四步呈现、三色调（error/warn/info）与主次回调上抛。
 * 测试基准语言钉 en（test-setup G14.104），断言走 bi() 双语容忍正则（D37 家族）。
 */

const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

describe('ExposeConnectGate（手机档连接过程门，纯呈现件）', () => {
  it('renders four steps with done/active/pending states while active at step 2', () => {
    render(<ExposeConnectGate step={2} status="active" onRetry={vi.fn()} />);
    expect(screen.getByText(bi('Paired. Loading workspace...', '已配对，正在加载工作区...'))).toBeDefined();
    expect(screen.getByText(bi('Connect to relay', '连接中转服务'))).toBeDefined();
    expect(screen.getByText(bi('Verify device', '设备鉴权'))).toBeDefined();
    expect(screen.getByText(bi('Wait for desktop pairing', '等待桌面端配对'))).toBeDefined();
    expect(screen.getByText(bi('Sync workspace', '同步工作区'))).toBeDefined();
    const steps = document.querySelectorAll('.sx-expose-gate-step');
    expect(steps.length).toBe(4);
    expect(steps[0]?.className).toContain('done');
    expect(steps[1]?.className).toContain('done');
    expect(steps[2]?.className).toContain('active');
    expect(steps[3]?.className).toContain('pending');
  });

  it('marks all steps done and shows the connected title when ready', () => {
    render(<ExposeConnectGate step={3} status="ready" onRetry={vi.fn()} />);
    expect(screen.getByText(bi('Connected.', '已连接，正在进入...'))).toBeDefined();
    const steps = document.querySelectorAll('.sx-expose-gate-step');
    for (const s of steps) expect(s.className).toContain('done');
  });

  it('renders error tone with retry button on genuine network failure', () => {
    const onRetry = vi.fn();
    render(
      <ExposeConnectGate
        step={0}
        status="failed"
        fail={{ title: 'Cannot reach server', message: 'check network', tone: 'error', action: 'probe', actionLabel: 'Reconnect' }}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('Cannot reach server')).toBeDefined();
    expect(screen.getByText('check network')).toBeDefined();
    expect(document.querySelector('.sx-expose-gate-dot')?.className).toContain('error');
    expect(document.querySelectorAll('.sx-expose-gate-step')[0]?.className).toContain('error');
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders warn tone with takeover reconnect button (not red error) when superseded', () => {
    const onRetry = vi.fn();
    render(
      <ExposeConnectGate
        step={2}
        status="failed"
        fail={{ title: 'Taken over by another device', message: 'offline now', tone: 'warn', action: 'exchange', actionLabel: 'Reconnect' }}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('Taken over by another device')).toBeDefined();
    expect(document.querySelector('.sx-expose-gate-dot')?.className).toContain('warn');
    expect(document.querySelectorAll('.sx-expose-gate-step')[2]?.className).toContain('warn');
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders info tone without action button when action is none', () => {
    render(
      <ExposeConnectGate
        step={2}
        status="failed"
        fail={{ title: 'Access link updated', message: 'scan new qr', tone: 'info', action: 'none' }}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText('Access link updated')).toBeDefined();
    expect(document.querySelector('.sx-expose-gate-dot')?.className).toContain('info');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders secondary dismiss button and invokes onDismiss when provided', () => {
    const onDismiss = vi.fn();
    render(
      <ExposeConnectGate
        step={3}
        status="failed"
        fail={{ title: 'Workspace sync timed out', message: 'slow', tone: 'warn', action: 'resync', actionLabel: 'Retry sync', dismissLabel: 'Enter anyway' }}
        onRetry={vi.fn()}
        onDismiss={onDismiss}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Enter anyway' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders transition loading hint while active during reconnect', () => {
    render(<ExposeConnectGate step={0} status="active" hint="Reconnecting and taking over..." onRetry={vi.fn()} />);
    expect(screen.getByText('Reconnecting and taking over...')).toBeDefined();
    expect(document.querySelector('.sx-expose-gate-busy .run-spinner')).not.toBeNull();
  });
});
