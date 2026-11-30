import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toDataURL } from 'qrcode';
import { MobileExposeDialog } from './MobileExposeDialog';
import type { ExposeViewState } from './MobileExposeDialog';

/**
 * MobileExposeDialog 桩测（远程暴露 Task 5：gui 侧纯呈现件）：状态机/fetch 全留宿主（Task 6
 * 装配），本组件只按 state.status 分支渲染——测试直接喂 props，回调全 vi.fn 断言上抛。
 * 二维码经 vi.mock('qrcode') 固定 data URL（异步 toDataURL 走 findBy 等待）。测试基准语言钉 en
 * （test-setup G14.104），断言走 bi() 双语容忍正则（D37 家族，沿 ChannelsPane.test.tsx）。
 *
 * 用例：①open=false 恒 null；②off 态开启钮 → onEnable；③downloading 态进度文案（error 字段
 * 承载）；④starting 态启动中文案；⑤running 态 URL 文本+二维码 img（toDataURL 收
 * `{url}/c?tk={token}`）；⑥running 复制钮写剪贴板；⑦重新生成链接/关闭/关闭隧道三回调（反馈轮③：
 * 「刷新」退役改「重新生成链接」走 onEnable——token 轮换并入 enable 重生语义，gui 不再调
 * token/refresh 端点）；⑧failed 态 error 文本+重试=onEnable；⑨urlChanged 面退役（归 App phone
 * banner——手机档入口自隐后弹窗在手机不可达）。
 */

/** 双语容忍正则（D37 家族）：产品面 t() 化，测试环境钉 en，单语钉必脆 */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

vi.mock('qrcode', () => ({ toDataURL: vi.fn(async () => 'data:image/png;base64,mockqr') }));

/** navigator.clipboard 桩（jsdom 无剪贴板；useCopyFeedback 直写 writeText） */
const writeText = vi.fn(async (_text: string): Promise<void> => {});

/** props 构造器（合法缺省，逐例覆写差面）：回调全 vi.fn 记录上抛 */
function makeProps(state: ExposeViewState, over: { open?: boolean; token?: string } = {}) {
  return {
    open: over.open ?? true,
    state,
    token: over.token ?? 'tk-1',
    onClose: vi.fn(),
    onEnable: vi.fn(),
    onDisable: vi.fn(),
  };
}

describe('MobileExposeDialog（远程暴露 Task 5：六态纯呈现件）', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    writeText.mockClear();
    vi.mocked(toDataURL).mockClear();
  });

  /** ① open=false 恒 null（EditorModal 同纪律：不开不挂壳） */
  it('renders nothing when open is false', () => {
    const { container } = render(<MobileExposeDialog {...makeProps({ status: 'running', url: 'https://hub.example' }, { open: false })} />);
    expect(container.querySelector('.sx-editor-modal-backdrop')).toBeNull();
    expect(container.textContent).toBe('');
  });

  /** ② off 态：说明文案+「开启远程访问」钮，点击回调 onEnable */
  it('shows the enable button in off state and calls onEnable on click', () => {
    const p = makeProps({ status: 'off' });
    render(<MobileExposeDialog {...p} />);
    expect(screen.getByRole('dialog')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Enable remote access', '开启远程访问') }));
    expect(p.onEnable).toHaveBeenCalledTimes(1);
    expect(p.onClose).not.toHaveBeenCalled();
  });

  /** ③ downloading 态：error 字段承载下载进度文案（宿主喂进度即直显） */
  it('shows the download progress text carried by the error field', () => {
    render(<MobileExposeDialog {...makeProps({ status: 'downloading', error: 'downloading cloudflared 42%' })} />);
    expect(screen.getByText(/downloading cloudflared 42%/)).toBeDefined();
    expect(screen.queryByRole('button', { name: bi('Enable remote access', '开启远程访问') })).toBeNull();
  });

  /** ④ starting 态：启动中文案（spinner 语义位，role=status） */
  it('shows the starting text in starting state', () => {
    render(<MobileExposeDialog {...makeProps({ status: 'starting' })} />);
    expect(screen.getByText(bi('Starting tunnel…', '正在启动隧道…'))).toBeDefined();
  });

  /** ⑤ running 态：URL（含 token）文本直显 + 二维码 img（toDataURL 收 `{url}/c?tk={token}`，
   *  img src=mock data URL） */
  it('shows the link text and the QR image in running state', async () => {
    render(<MobileExposeDialog {...makeProps({ status: 'running', url: 'https://hub.example' })} />);
    expect(toDataURL).toHaveBeenCalledWith('https://hub.example/c?tk=tk-1');
    expect(screen.getByText('https://hub.example/c?tk=tk-1')).toBeDefined();
    const img = (await screen.findByRole('img', { name: bi('Remote access QR code', '远程访问二维码') })) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('data:image/png;base64,mockqr');
  });

  /** ⑥ running 态复制钮：链接原文写入剪贴板 + 「已复制」回显 */
  it('copies the link to the clipboard from the copy button', async () => {
    render(<MobileExposeDialog {...makeProps({ status: 'running', url: 'https://hub.example' })} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('Copy link', '复制链接') }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://hub.example/c?tk=tk-1'));
    expect(await screen.findByText(bi('Copied', '已复制'))).toBeDefined();
  });

  /** ⑦ running 态三回调（反馈轮③）：重新生成链接=onEnable（serve enable 重生语义——新 URL+新 token，
   *  旧链接旧 cookie 全下线；token/refresh 端点退役出 gui 面）；右上 ×=onClose；关闭隧道=onDisable */
  it('wires regenerate, close and close-tunnel buttons to their callbacks', async () => {
    const p = makeProps({ status: 'running', url: 'https://hub.example' });
    render(<MobileExposeDialog {...p} />);
    await screen.findByRole('img', { name: bi('Remote access QR code', '远程访问二维码') }); // 等 QR 链收束
    fireEvent.click(screen.getByRole('button', { name: bi('Regenerate link', '重新生成链接') }));
    fireEvent.click(screen.getByRole('button', { name: bi('Close tunnel', '关闭隧道') }));
    fireEvent.click(screen.getByRole('button', { name: bi('Close', '关闭') })); // 壳右上 ×
    expect(p.onEnable).toHaveBeenCalledTimes(1); // 重新生成=onEnable（非独立 refresh 面）
    expect(p.onDisable).toHaveBeenCalledTimes(1);
    expect(p.onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: bi('Refresh link', '刷新链接') })).toBeNull(); // 「刷新」钮退役
  });

  /** ⑧ failed 态：error 文本（role=alert 告警语义）+「重试」=onEnable */
  it('shows the error text and wires retry to onEnable in failed state', () => {
    const p = makeProps({ status: 'failed', error: 'tunnel crashed five times' });
    render(<MobileExposeDialog {...p} />);
    expect(screen.getByText(/tunnel crashed five times/)).toBeDefined();
    expect(screen.getByRole('alert')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Retry', '重试') }));
    expect(p.onEnable).toHaveBeenCalledTimes(1);
  });

  /** ⑨ 「链接已变更」提示退役出弹窗（反馈轮②④）：urlChanged 面归 App 宿主 phone banner（手机档
   *  入口自隐后弹窗在手机不可达）——弹窗不再有该 prop/警示条 */
  it('no longer has the link-changed banner (moved to App phone banner)', async () => {
    render(<MobileExposeDialog {...makeProps({ status: 'running', url: 'https://new.example' })} />);
    expect(await screen.findByRole('img', { name: bi('Remote access QR code', '远程访问二维码') })).toBeDefined();
    expect(screen.queryByText(bi('Link changed — scan the new QR code.', '链接已变更，请重新扫码。'))).toBeNull();
  });
});
