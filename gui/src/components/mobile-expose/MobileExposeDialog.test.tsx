import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { MobileExposeDialog } from './MobileExposeDialog';
import type { ExposeViewState } from './MobileExposeDialog';
import { ChannelsPane, type ChannelsPaneConn } from '../../settings/ChannelsPane';
import { openCreateInChat, setCreateInChatHandler } from '../../settings/create-in-chat-bus';

/**
 * MobileExposeDialog 桩测（远程暴露 Task 5：gui 侧纯呈现件）：状态机/fetch 全留宿主（Task 6
 * 装配），本组件只按 state.status 分支渲染——测试直接喂 props，回调全 vi.fn 断言上抛。
 * 二维码经 qr.ts 单点同步绘 svg data URL（D121 批5 起零异步窗,断言=src 解码含扫码链接）。
 * 测试基准语言钉 en（test-setup G14.104），断言走 bi() 双语容忍正则（D37 家族，沿 ChannelsPane.test.tsx）。
 *
 * 用例：①open=false 恒 null；②off 态开启钮 → onEnable；③starting 态启动中文案；④running 态
 * URL 文本+二维码 img（src 收 `{url}/c?tk={token}`）；⑤running 复制钮写剪贴板；⑥刷新
 * 链接/关闭/关闭隧道三回调（反馈轮③：刷新链接走 onEnable——token 轮换并入
 * enable 重生语义，gui 不再调 token/refresh 端点；2026-11-29 再轮按钮名由「重新生成链接」改回
 * 「刷新链接」）；⑦failed 态 error 文本+重试=onEnable；
 * ⑧urlChanged 面退役（归 App phone banner——手机档入口自隐后弹窗在手机不可达）。
 * 下载态已随下载回退退役（vendor 内嵌唯一路径）——downloading 用例一并撤销。
 */

/** 双语容忍正则（D37 家族）：产品面 t() 化，测试环境钉 en，单语钉必脆 */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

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

/** 双列装配镜像（宿主翻转后 App 形态）：槽位=ChannelsPane 整面注入,快建钮 onQuickCreate 上抛、
 *  autoOpen 指令态归宿主（seq 单调递增永不归零,pane 按 seq 去重必放行） */
function TwoColHarness(props: { conn: ChannelsPaneConn }) {
  const [autoOpen, setAutoOpen] = useState<{ kind: 'feishu-quick' | 'telegram-manual'; seq: number } | null>(null);
  const seqRef = useRef(0);
  return (
    <MobileExposeDialog
      {...makeProps({ status: 'running', url: 'https://hub.example' }, { token: 'tk-1' })}
      channelsSlot={
        <ChannelsPane
          conn={props.conn}
          autoOpen={autoOpen}
          onAutoOpenConsumed={() => setAutoOpen(null)} /* 消费即清零——弹窗重开不再自动弹创建页 */
          variant="embedded"
        />
      }
      onQuickCreate={(kind) => setAutoOpen({ kind, seq: (seqRef.current += 1) })}
    />
  );
}

describe('MobileExposeDialog（远程暴露 Task 5：五态纯呈现件）', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    writeText.mockClear();
  });

  afterEach(() => {
    setCreateInChatHandler(null);
  });

  /** ① open=false 恒 null（EditorModal 同纪律：不开不挂壳） */
  it('renders nothing when open is false', () => {
    const { container } = render(<MobileExposeDialog {...makeProps({ status: 'running', url: 'https://hub.example' }, { open: false })} />);
    expect(container.querySelector('.sx-editor-modal-backdrop')).toBeNull();
    expect(container.textContent).toBe('');
  });

  /** ② off 态：说明文案+「开启远程访问」钮居中显示（内容面中心，非底部动作栏），点击回调 onEnable */
  it('shows the enable button in off state, centered in the content area, and calls onEnable on click', () => {
    const p = makeProps({ status: 'off' });
    render(<MobileExposeDialog {...p} />);
    expect(screen.getByRole('dialog')).toBeDefined();
    const enable = screen.getByRole('button', { name: bi('Enable remote access', '开启远程访问') });
    expect(enable.closest('.sx-expose-center')).not.toBeNull();
    expect(enable.closest('.sx-editor-modal-actions')).toBeNull();
    fireEvent.click(enable);
    expect(p.onEnable).toHaveBeenCalledTimes(1);
    expect(p.onClose).not.toHaveBeenCalled();
  });

  /** ③ starting 态：建立中文案（spinner 语义位，role=status） */
  it('shows the starting text in starting state', () => {
    render(<MobileExposeDialog {...makeProps({ status: 'starting' })} />);
    expect(screen.getByText(bi('Establishing link...', '正在建立链接...'))).toBeDefined();
  });

  /** ⑤ running 态（反馈轮参考稿 C 端形态）：原始链接不上屏；状态卡（隧道运行中+停止）+辅助行
   *  （复制/刷新）+二维码 img（svg data URL 同步绘,token 换代随渲染换码） */
  it('shows the status card, alt row and QR (link not exposed) in running state', async () => {
    const { rerender } = render(<MobileExposeDialog {...makeProps({ status: 'running', url: 'https://hub.example' })} />);
    const img = screen.getByRole('img', { name: bi('Remote access QR code', '远程访问二维码') }) as HTMLImageElement;
    const src1 = img.getAttribute('src') ?? '';
    expect(src1.startsWith('data:image/svg+xml,')).toBe(true); // 二维码居中在下(svg data URL 同步绘)
    expect(screen.queryByText('https://hub.example/c?tk=tk-1')).toBeNull(); // 原始链接不上屏
    expect(screen.getByText(bi('Phone not connected', '手机未连接'))).toBeDefined(); // 状态卡在上
    expect(screen.getByRole('button', { name: bi('Stop remote access', '停止远程访问') })).toBeDefined(); // 状态卡停止钮(带断开图标)
    expect(screen.getByText(bi('Open on phone', '手机打开'))).toBeDefined(); // 辅助行
    // 换代重绘:token 轮换(props 换代)→ 二维码随渲染换码(D121 批5 同步绘契约,原异步 toDataURL 窗退役)
    rerender(<MobileExposeDialog {...makeProps({ status: 'running', url: 'https://hub.example' }, { token: 'tk-2' })} />);
    const img2 = screen.getByRole('img', { name: bi('Remote access QR code', '远程访问二维码') }) as HTMLImageElement;
    expect(img2.getAttribute('src')).not.toBe(src1);
  });

  /** ⑥ running 态复制钮：链接原文写入剪贴板 + 「已复制」回显 */
  it('copies the link to the clipboard from the copy button', async () => {
    render(<MobileExposeDialog {...makeProps({ status: 'running', url: 'https://hub.example' })} />);
    const copyBtn = await screen.findByRole('button', { name: bi('Copy link', '复制链接') });
    expect(copyBtn.querySelector('svg')).not.toBeNull();
    const regenBtn = screen.getByRole('button', { name: bi('Refresh link', '刷新链接') });
    expect(regenBtn.querySelector('svg')).not.toBeNull();
    const beforeIcon = copyBtn.querySelector('svg')!.outerHTML;
    fireEvent.click(copyBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://hub.example/c?tk=tk-1'));
    expect(await screen.findByText(bi('Copied', '已复制'))).toBeDefined();
    expect(copyBtn.querySelector('svg')!.outerHTML).not.toBe(beforeIcon); // 复制图标已切换为 √
  });

  /** ⑦ running 态三回调（反馈轮③）：刷新链接=onEnable（serve enable 重生语义——新 URL+新 token，
   *  旧链接旧 cookie 全下线；token/refresh 端点退役出 gui 面）；右上 ×=onClose；关闭隧道=onDisable */
  it('wires refresh, close and close-tunnel buttons to their callbacks', async () => {
    const p = makeProps({ status: 'running', url: 'https://hub.example' });
    render(<MobileExposeDialog {...p} />);
    await screen.findByRole('img', { name: bi('Remote access QR code', '远程访问二维码') }); // 等 QR 链收束
    // 二次确认(反馈轮 2026-11-30):刷新/停止先弹确认框,确认才执行
    fireEvent.click(screen.getByRole('button', { name: bi('Refresh link', '刷新链接') }));
    fireEvent.click(screen.getByRole('button', { name: bi('Refresh', '刷新') }));
    fireEvent.click(screen.getByRole('button', { name: bi('Stop remote access', '停止远程访问') })); // 状态卡停止钮(先弹确认)
    fireEvent.click(screen.getByRole('button', { name: bi('Confirm stop', '确认停止') })); // 确认框停止
    fireEvent.click(screen.getByRole('button', { name: bi('Close', '关闭') })); // 壳右上 ×
    expect(p.onEnable).toHaveBeenCalledTimes(1); // 刷新=onEnable（非独立 refresh 面）
    expect(p.onDisable).toHaveBeenCalledTimes(1);
    expect(p.onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: bi('Regenerate link', '重新生成链接') })).toBeNull(); // 旧命名退役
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

  /** ⑩ 双列（反馈轮 2026-11-30「左手机扫码/右聊天通道」）：channelsSlot 在座 → 手机扫码列标题+
   *  聊天通道列头+两快建钮+通道空态在座；缺席 → 单列退化（无列标题） */
  it('renders two columns with the channels pane when the slot is present', async () => {
    const conn = {
      channelsView: async () => ({ channels: [] }),
      settingsChannels: async () => ({ channels: [], warnings: [] }),
      putChannels: async () => ({ ok: true as const, warnings: [] }),
      testChannel: async () => ({ ok: true as const }),
      deleteChannel: async () => ({ ok: true as const }),
      models: async () => ({ choices: [] }),
    } as unknown as ChannelsPaneConn;
    render(<TwoColHarness conn={conn} />);
    expect(screen.getByText(bi('Phone scan', '手机扫码'))).toBeDefined();
    expect(screen.getByText(bi('Chat channels', '聊天通道'))).toBeDefined();
    expect(screen.getByRole('button', { name: bi('Create Feishu bot channel', '创建飞书机器人通道') })).toBeDefined();
    expect(screen.getByRole('button', { name: bi('Create Telegram bot channel', '创建Telegram机器人通道') })).toBeDefined();
    expect(await screen.findByText(bi('No channels yet.', '暂无通道。'))).toBeDefined();
    // 扫码面功能不被牵连：链接+二维码仍在座
    expect(screen.queryByText('https://hub.example/c?tk=tk-1')).toBeNull(); // 链接不上屏(C 端形态)
  });

  it('falls back to the single scan column when channelsConn is absent', () => {
    render(<MobileExposeDialog {...makeProps({ status: 'running', url: 'https://hub.example' }, { token: 'tk-1' })} />);
    expect(screen.queryByText(bi('Phone scan', '手机扫码'))).toBeNull();
    expect(screen.queryByText(bi('Chat channels', '聊天通道'))).toBeNull();
    expect(screen.queryByText('https://hub.example/c?tk=tk-1')).toBeNull(); // 链接不上屏(C 端形态)
  });

  /** ⑪ 快建入口（反馈轮 2026-11-30）：飞书钮 → 通道新增弹窗 quick 档（扫码件在座）；Telegram 钮 →
   *  manual 表单预选 Telegram（autoOpen 指令态经槽位宿主中转,端到端流同 App 装配） */
  it('opens the channel quick-create flow from the entry buttons', async () => {
    const conn = {
      channelsView: async () => ({ channels: [] }),
      settingsChannels: async () => ({ channels: [], warnings: [] }),
      putChannels: async () => ({ ok: true as const, warnings: [] }),
      testChannel: async () => ({ ok: true as const }),
      deleteChannel: async () => ({ ok: true as const }),
      models: async () => ({ choices: [] }),
      quickCreateBegin: async () => ({ deviceCode: 'dc-1', userCode: 'AB12-CD34', verifyUrl: 'https://open.feishu.cn/x?c=AB12-CD34', expiresInSeconds: 3600, intervalSeconds: 0 }),
      quickCreatePoll: async () => ({ state: 'pending' as const }),
    } as unknown as ChannelsPaneConn;
    render(<TwoColHarness conn={conn} />);
    await screen.findByText(bi('No channels yet.', '暂无通道。')); // 通道面装载完成
    fireEvent.click(screen.getByRole('button', { name: bi('Create Telegram bot channel', '创建Telegram机器人通道') }));
    expect(await screen.findByRole('dialog', { name: bi('Create bot channel', '创建机器人通道') })).toBeDefined();
    // manual 预选 Telegram：平台触发钮即显 Telegram（无飞书扫码件）
    expect(screen.queryByText(bi('Open Feishu and scan this code', '打开飞书，扫一扫'))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: bi('Platform', '平台') }));
    expect(await screen.findByRole('option', { name: /Telegram/ })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Create Feishu bot channel', '创建飞书机器人通道') }));
    expect(await screen.findByText(bi('Open Feishu and scan this code', '打开飞书，扫一扫'))).toBeDefined(); // 快建=扫码件
  });

  /** ⑨ 自定义域名配置弹窗（2026-12-02 重做）：主面板仅一行「配置自定义域名」钮+启用开关（无主机名
   *  徽标——用户裁定退役）；点击开弹窗（三行：本机服务地址/自定义域名/Cloudflare 安装 token，顶部
   *  ? 直达指南）；token 回显+眼睛切换（类似 api_key）；保存上抛裁剪值、成功关弹窗、失败行内 alert；
   *  开关二次确认后落状态+刷新连接；两栏全空保存=清除语义上抛 */
  it('custom-domain config popup: entry button opens modal; token echo with eye toggle; switch confirms then refreshes', async () => {
    const onSaveCustomHost = vi.fn(async (_host: string, _token: string): Promise<string | null> => null);
    const onToggleCustomEnabled = vi.fn(async (_on: boolean): Promise<string | null> => null);
    const onEnable = vi.fn();
    const first = render(
      <MobileExposeDialog
        {...makeProps({ status: 'starting', url: undefined })}
        customHost="agent.sunshinex.top"
        customToken="eyJ-saved-token"
        customEnabled
        onSaveCustomHost={onSaveCustomHost}
        onToggleCustomEnabled={onToggleCustomEnabled}
        onRefreshLink={onEnable}
        onEnable={onEnable}
      />,
    );
    // 主面板：入口钮+启用开关（ON 态），无绿色主机名徽标（用户裁定退役）
    expect(screen.queryByText('agent.sunshinex.top')).toBeNull();
    const sw = screen.getByRole('switch', { name: bi('Enable custom domain', '启用自定义域名') });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    // 开关二次确认：点开关（当前 ON）→ 确认弹窗「停用自定义域名」→ 确认 → 落状态+刷新连接（onEnable 接棒）
    fireEvent.click(sw);
    expect(await screen.findByText(bi('Disable custom domain', '停用自定义域名'))).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Disable', '停用') }));
    await waitFor(() => expect(onToggleCustomEnabled).toHaveBeenCalledWith(false)); // ON→OFF 语义:当前 on 点即停用
    await waitFor(() => expect(onEnable).toHaveBeenCalledTimes(1)); // 切完刷新连接
    // 配置弹窗：token 回显+眼睛切换
    fireEvent.click(screen.getByRole('button', { name: bi('Configure custom domain', '配置自定义域名') }));
    expect(screen.getByText(bi('Custom domain tunnel', '自定义域名隧道'))).toBeDefined();
    const localInput = screen.getByLabelText(bi('Local service URL', '本机服务地址')) as HTMLInputElement;
    expect(localInput.value).toMatch(/^http:\/\/localhost:\d+$/);
    fireEvent.click(screen.getByRole('button', { name: bi('Copy', '复制') }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(localInput.value));
    const tokenInput = screen.getByLabelText(bi('Cloudflare tunnel token', 'Cloudflare 安装 token')) as HTMLInputElement;
    expect(tokenInput.value).toBe('eyJ-saved-token'); // 已存 token 回显
    expect(tokenInput.getAttribute('type')).toBe('password'); // 缺省密码态
    fireEvent.click(screen.getByRole('button', { name: bi('Show token', '显示 token') }));
    expect((screen.getByLabelText(bi('Cloudflare tunnel token', 'Cloudflare 安装 token')) as HTMLInputElement).getAttribute('type')).toBe('text'); // 眼睛切明文
    // 回显+裁剪上抛
    const host = screen.getByLabelText(bi('Custom domain', '自定义域名')) as HTMLInputElement;
    expect(host.value).toBe('agent.sunshinex.top'); // 已存主机名回显
    fireEvent.change(host, { target: { value: '  agent2.sunshinex.top  ' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(onSaveCustomHost).toHaveBeenCalledWith('agent2.sunshinex.top', 'eyJ-saved-token'));
    await waitFor(() => expect(screen.queryByRole('button', { name: bi('Save', '保存') })).toBeNull()); // 成功即关弹窗
    first.unmount();
    // 整条安装命令粘贴（2026-12-02「只给参数」）：自动抠出 eyJ token 段上抛
    const cmd = vi.fn(async (): Promise<string | null> => null);
    const cmdView = render(<MobileExposeDialog {...makeProps({ status: 'off' })} onSaveCustomHost={cmd} />);
    fireEvent.click(screen.getByRole('button', { name: bi('Configure custom domain', '配置自定义域名') }));
    fireEvent.change(screen.getByLabelText(bi('Custom domain', '自定义域名')), { target: { value: 'agent.example.com' } });
    fireEvent.change(screen.getByLabelText(bi('Cloudflare tunnel token', 'Cloudflare 安装 token')), { target: { value: 'C:\\cloudflared.exe service install eyJhbGciOiJIUzI1NiIsImEiOiJhYyJ9.extra-suffix' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(cmd).toHaveBeenCalledWith('agent.example.com', 'eyJhbGciOiJIUzI1NiIsImEiOiJhYyJ9'));
    cmdView.unmount();
    // 失败：服务端错误文案行内展示（role=alert），弹窗留在座可改
    const fail = vi.fn(async (): Promise<string | null> => 'invalid hostname');
    const second = render(<MobileExposeDialog {...makeProps({ status: 'off' })} onSaveCustomHost={fail} />);
    fireEvent.click(screen.getByRole('button', { name: bi('Configure custom domain', '配置自定义域名') }));
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    expect(await screen.findByRole('alert')).toBeDefined();
    second.unmount();
    // 未开启远程访问（off）时切开关：只落开关状态位，不意外拉起隧道（不调 onRefreshLink）
    const offToggle = vi.fn(async (_on: boolean): Promise<string | null> => null);
    const offRefresh = vi.fn();
    const offView = render(
      <MobileExposeDialog
        {...makeProps({ status: 'off', url: undefined })}
        customHost="agent.sunshinex.top"
        customEnabled={false}
        onSaveCustomHost={onSaveCustomHost}
        onToggleCustomEnabled={offToggle}
        onRefreshLink={offRefresh}
      />,
    );
    fireEvent.click(screen.getByRole('switch', { name: bi('Enable custom domain', '启用自定义域名') }));
    expect(await screen.findByText(bi('Enable custom domain', '启用自定义域名'))).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Enable', '启用') }));
    await waitFor(() => expect(offToggle).toHaveBeenCalledWith(true));
    expect(offRefresh).not.toHaveBeenCalled();
    offView.unmount();
    // 清除：两栏全空保存 → 上抛空串（宿主/serve 端 host ''=清除回临时链接）；未配置=开关禁用
    const clear = vi.fn(async (): Promise<string | null> => null);
    const clearView = render(<MobileExposeDialog {...makeProps({ status: 'off' })} onSaveCustomHost={clear} />);
    const swOff = screen.getByRole('switch', { name: bi('Enable custom domain', '启用自定义域名') }) as HTMLButtonElement;
    expect(swOff.disabled).toBe(true); // 未配置=开关禁用
    fireEvent.click(screen.getByRole('button', { name: bi('Configure custom domain', '配置自定义域名') }));
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(clear).toHaveBeenCalledWith('', ''));
    clearView.unmount();
  });

  /** ⑫ 自定义域名弹层「在会话中创建」：传入 onCreateInChatCustomDomain → 配置弹窗出现按钮；
   *  点击=先关闭远程访问弹窗(onClose)再触发 custom-domain 目标；缺省不渲染按钮 */
  it('custom-domain create-in-chat: closes dialog then fires the custom-domain target; absent prop hides button', () => {
    const onSaveCustomHost = vi.fn(async (): Promise<string | null> => null);
    const absent = render(<MobileExposeDialog {...makeProps({ status: 'off' })} onSaveCustomHost={onSaveCustomHost} />);
    fireEvent.click(screen.getByRole('button', { name: bi('Configure custom domain', '配置自定义域名') }));
    expect(screen.queryByRole('button', { name: bi('Create in chat', '在会话中创建') })).toBeNull();
    absent.unmount();
    const onClose = vi.fn();
    const spy = vi.fn();
    setCreateInChatHandler(spy);
    render(
      <MobileExposeDialog
        {...makeProps({ status: 'off' }, { open: true })}
        onClose={onClose}
        onSaveCustomHost={onSaveCustomHost}
        onCreateInChatCustomDomain={() => openCreateInChat('custom-domain')}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: bi('Configure custom domain', '配置自定义域名') }));
    fireEvent.click(screen.getByRole('button', { name: bi('Create in chat', '在会话中创建') }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('custom-domain');
  });

  /** ⑬ 内嵌通道面（真实挂载形态 variant=embedded）的「在会话中创建」入口可见并触发 channel 目标 */
  it('embedded channels pane exposes the channel create-in-chat entry wired to the channel target', async () => {
    const conn = {
      channelsView: async () => ({ channels: [] }),
      settingsChannels: async () => ({ channels: [], warnings: [] }),
      putChannels: async () => ({ ok: true as const, warnings: [] }),
      testChannel: async () => ({ ok: true as const }),
      deleteChannel: async () => ({ ok: true as const }),
      models: async () => ({ choices: [] }),
    } as unknown as ChannelsPaneConn;
    const spy = vi.fn();
    setCreateInChatHandler(spy);
    render(
      <MobileExposeDialog
        {...makeProps({ status: 'running', url: 'https://hub.example' })}
        channelsSlot={
          <ChannelsPane conn={conn} variant="embedded" onCreateInChat={() => openCreateInChat('channel')} />
        }
      />,
    );
    const btn = await screen.findByRole('button', { name: bi('Create in chat', '在会话中创建') });
    expect(btn.closest('.sx-expose-channels-body')).not.toBeNull();
    fireEvent.click(btn);
    expect(spy).toHaveBeenCalledWith('channel');
  });
});
