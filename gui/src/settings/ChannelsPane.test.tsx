import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChannelsPane } from './ChannelsPane';
import type { ChannelsPaneConn } from './ChannelsPane';
import type { ChannelConfigMsg, ChannelHealthRowMsg, QuickCreateBeginMsg, QuickCreatePollMsg } from '../connection-api';
import { SESSION_DELETED_EVENT } from '../session-events';
import { openCreateInChat, setCreateInChatHandler } from './create-in-chat-bus';

/**
 * ChannelsPane 桩测（channels Task 15 终形态重做 + 2026-11-22 密钥内联改版：推翻 D6 env 分组口径
 * ——密钥存通道条目 secret 字段、可回显；conn 桩照 SchedulePage.test.tsx makeConn 模式）：conn
 * 八面全桩不出网。测试基准语言钉 en（test-setup G14.104），断言走 bi() 双语容忍正则（D37 家族）。
 *
 * 用例：①空态+「+ 新增通道」；②新增弹窗（平台/应用名称/token → putChannels 载含 name 与
 * secret，保存后自动试连）；③编辑弹窗回填（settingsChannels 真值；token 回显已存 secret+
 * 眼睛显隐切换；未改动保存 → putChannels 原值随表）；④卡头 Switch → putChannels enabled 翻转；
 * ⑤删除（两段确认）→ 全表少一条；⑥full-access 红字警示；⑦卡头「测试连接」→ testChannel +
 * 行内结果；⑧改动 token 保存 → putChannels 载新 secret（密钥随条目落盘，2026-11-22 裁定）；
 * ⑨清空 token 保存 → putChannels 行无 secret 键（清除）。
 */

/** 双语容忍正则（D37 家族）：产品面 t() 化，测试环境钉 en，单语钉必脆 */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

afterEach(() => {
  setCreateInChatHandler(null);
});

/** GET /channels 健康行构造器（合法缺省，逐例覆写差面） */
const healthRow = (over: Partial<ChannelHealthRowMsg> = {}): ChannelHealthRowMsg => ({
  id: 'telegram-1',
  platform: 'telegram',
  enabled: true,
  connected: false,
  ...over,
});

/** pane conn 桩：七面调用记录（写面返回具名 mock，断言 putChannels 载荷/testChannel 自动试连；
 *  opts.cfg = GET /settings/channels 配置读面初始应答——已有通道弹窗回填真值的数据源。
 *  写面回显语义：putChannels 成功后配置读面返回刚写的全表（daemon 写盘后 handleChannelsGet
 *  同语义）——保存后的卡片与行内试连结果经重拉存活，真实链路同径） */
function makeConn(chans: ChannelHealthRowMsg[] = [], opts: { cfg?: ChannelConfigMsg[]; templates?: Array<{ id: string; name: string; description?: string; charter: string; shadowed?: boolean }>; quick?: { begin?: Promise<QuickCreateBeginMsg>; polls?: QuickCreatePollMsg[] } } = {}) {
  let current: ChannelConfigMsg[] = opts.cfg ?? [];
  const channelsView = vi.fn(async () => ({ channels: chans }));
  const settingsChannels = vi.fn(async () => ({ channels: current, warnings: [] }));
  const putChannels = vi.fn(async (channels: ChannelConfigMsg[]) => {
    current = channels;
    return { ok: true as const, warnings: [] };
  });
  const testChannel = vi.fn(async (): Promise<{ ok: boolean; botId?: string; error?: string; code?: string }> => ({ ok: true, botId: 'bot-1' }));
  const deleteChannel = vi.fn(async (): Promise<{ ok: true; removedSessionIds?: string[] }> => ({ ok: true }));
  const channelPermissions = vi.fn(async () => ({ ok: true, rows: [{ scope: 'im:chat:readonly', label: '群信息', required: true, granted: false, fallback: '回落显示聊天 id' }, { scope: 'contact:user.base:readonly', label: '通讯录', required: false, granted: true, fallback: '回落成员列表' }] }));
  const models = vi.fn(async (): Promise<{ choices: Array<{ id: string; model: string }> }> => ({ choices: [{ id: 'bigmodel/glm-5.3', model: 'glm-5.3' }] }));
  const workspaces = vi.fn(async () => [{ slug: 'proj-a', root: 'D:/proj/a', mtime: 1, sessionCount: 0 }]);
  const sunxTemplates = vi.fn(async () => ({ entries: opts.templates ?? [], warnings: [] }));
  // 快速创建桩(2026-11-29):begin 即回;polls 按序出队(耗尽后停留末项);interval=0(下限钳 1s)
  const quickCreateBegin = vi.fn(async (): Promise<QuickCreateBeginMsg> => opts.quick?.begin ?? { deviceCode: 'dc-1', userCode: 'AB12-CD34', verifyUrl: 'https://open.feishu.cn/page/launcher?user_code=AB12-CD34', expiresInSeconds: 3600, intervalSeconds: 0 });
  const quickCreatePoll = vi.fn(async (): Promise<QuickCreatePollMsg> => {
    const polls = opts.quick?.polls ?? [{ state: 'pending' as const }];
    return polls[Math.min(quickCreatePoll.mock.calls.length - 1, polls.length - 1)]!;
  });
  const conn = (opts.quick !== undefined
    ? { channelsView, settingsChannels, putChannels, testChannel, deleteChannel, channelPermissions, models, workspaces, sunxTemplates, quickCreateBegin, quickCreatePoll }
    : { channelsView, settingsChannels, putChannels, testChannel, deleteChannel, channelPermissions, models, workspaces, sunxTemplates }) as unknown as ChannelsPaneConn;
  return { conn, channelsView, settingsChannels, putChannels, testChannel, deleteChannel, channelPermissions, models, workspaces, sunxTemplates, quickCreateBegin, quickCreatePoll };
}

/** 打开新增弹窗并切到「自主创建」(2026-11-29 C 端化:默认快速创建,手输路径先切 Tab) */
async function openManualAdd(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: bi('+ New channel', '+ 新增通道') }));
  fireEvent.click(await screen.findByRole('tab', { name: bi('Manual setup', '自主创建') }));
}

/** 打开当前弹窗的「高级设置」折叠(2026-11-29 C 端化:非常设项全部收进折叠) */
async function openAdvanced(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: bi('Advanced', '高级设置') }));
}

describe('ChannelsPane（Task 15 终形态：ProvidersPane 克隆 + 密钥内联回显）', () => {
  /** ① 空态：简介一句 + EmptyState + 「+ 新增通道」钮；读面拉过一次 */
  it('renders intro, empty state and the + New channel button', async () => {
    const { conn, channelsView } = makeConn([]);
    render(<ChannelsPane conn={conn} />);
    expect(screen.getByText(bi('Connect third-party apps (e.g. Feishu, WeCom) to Sunshinex.', '把三方应用（如飞书，企业微信）接入 Sunshinex。'))).toBeDefined();
    expect(await screen.findByText(bi('No channels yet.', '暂无通道。'))).toBeDefined();
    expect(screen.getByRole('button', { name: bi('+ New channel', '+ 新增通道') })).toBeDefined();
    expect(channelsView).toHaveBeenCalled();
  });

  /** ② 新增弹窗：平台选 Telegram + 填应用名称 + token → 保存 putChannels 载含
   *  {id:'telegram-1', platform:'telegram', name:'我的TG', enabled:true, secret:'tok-secret'}
   *  （密钥随条目落盘——2026-11-22 用户裁定推翻 D6），成功后 testChannel 自动试连一次 */
  it('adds a telegram channel via the modal and writes putChannels with the app name', async () => {
    const { conn, putChannels, testChannel } = makeConn([]);
    render(<ChannelsPane conn={conn} />);
    await openManualAdd(); // 默认快速创建(2026-11-29),手输路径先切「自主创建」
    // 平台缺省飞书(2026-11-22 裁定):触发钮初始即显飞书,无需手选
    expect(screen.getByRole('button', { name: bi('Platform', '平台') }).textContent).toMatch(/Feishu|飞书/);
    fireEvent.click(screen.getByRole('button', { name: bi('Platform', '平台') }));
    fireEvent.click(await screen.findByRole('option', { name: /Telegram/ }));
    fireEvent.change(screen.getByLabelText(bi('App name', '应用名称')), { target: { value: '我的TG' } });
    fireEvent.change(screen.getByLabelText(bi('Bot Token', 'Bot Token')), { target: { value: 'tok-secret' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(1));
    const savedRow = (putChannels.mock.calls[0]![0] as ChannelConfigMsg[])[0]!;
    // id 随机生成(2026-12-08 用户裁定「所有随机 id 统一 前缀_UUIDv4」——平台即前缀,2026-11-22 5 位尾方言退役)
    expect(savedRow.id).toMatch(/^telegram_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(savedRow.platform).toBe('telegram');
    expect(savedRow.name).toBe('我的TG');
    expect(savedRow.secret).toBe('tok-secret');
    expect(savedRow.root).toBe('auto');
    expect(savedRow.mode).toBe('read-only');
    await waitFor(() => expect(testChannel).toHaveBeenCalledWith(savedRow.id));
    // 试连结果行内回显机器人身份
    expect(await screen.findByText(/bot-1/)).toBeDefined();
  });

  /** ③ 编辑：卡片铅笔 → 弹窗回填 settingsChannels 真值（name/工作区/权限模式）+ 平台锁定只读 +
   *  token 回显已存 secret（2026-11-22 裁定：密钥可回显）+ 眼睛显隐切换；未改动保存 → putChannels
   *  原值随表（secret 原样保留） */
  it('edits a channel: modal backfills from settingsChannels and echoes the stored secret', async () => {
    const cfg: ChannelConfigMsg = {
      id: 'telegram-9',
      platform: 'telegram',
      name: '我的TG',
      enabled: true,
      root: 'D:/proj/a',
      mode: 'acceptEdits',
      secret: 'tok-old',
      allow: { kind: 'first-user' },
    };
    const { conn, putChannels, testChannel } = makeConn([healthRow({ id: 'telegram-9' })], { cfg: [cfg] });
    const { container } = render(<ChannelsPane conn={conn} />);
    // 卡片标题=应用名称，副标=平台名
    await waitFor(() => expect(container.textContent).toContain('我的TG'));
    fireEvent.click(screen.getByRole('button', { name: bi('Edit telegram-9', '编辑 telegram-9') }));
    expect(((await screen.findByLabelText(bi('App name', '应用名称'))) as HTMLInputElement).value).toBe('我的TG');
    expect((screen.getByRole('button', { name: bi('Platform', '平台') }) as HTMLButtonElement).disabled).toBe(true);
    await openAdvanced(); // 工作区/权限模式在高级折叠(2026-11-29 C 端化)
    // 工作区=sunx 同款 pill 选择条(2026-12-07 用户裁定「用 sunx 样式」):高级折叠内条在场
    expect(screen.getByLabelText(bi('Workspace project', '工作区项目'))).toBeDefined();
    expect(screen.getByRole('button', { name: bi('Access mode', '权限模式') }).textContent).toContain('Accept edits');
    // 回显已存 secret（缺省密文形态）
    const tokenInput = () => screen.getByLabelText(bi('Bot Token', 'Bot Token')) as HTMLInputElement;
    expect(tokenInput().value).toBe('tok-old');
    expect(tokenInput().type).toBe('password');
    // 眼睛显隐切换：显示 → text，再切回 password
    fireEvent.click(screen.getByRole('button', { name: bi('Show Bot Token', '显示 Bot Token') }));
    expect(tokenInput().type).toBe('text');
    expect(screen.getByRole('button', { name: bi('Hide Bot Token', '隐藏 Bot Token') })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bi('Hide Bot Token', '隐藏 Bot Token') }));
    expect(tokenInput().type).toBe('password');
    // 未改动保存：putChannels 原值随表（secret 原样保留）
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(1));
    expect(putChannels.mock.calls[0]![0]).toEqual([cfg]);
    // 等保存链收束（末腿 testChannel 已发）
    await waitFor(() => expect(testChannel).toHaveBeenCalledTimes(1));
  });

  /** ④ 卡头 Switch → putChannels 全表写 enabled 翻转（false） */
  it('toggles the card switch and writes enabled:false via putChannels', async () => {
    const { conn, putChannels } = makeConn([healthRow()]);
    const { container } = render(<ChannelsPane conn={conn} />);
    await waitFor(() => expect(container.querySelectorAll('.sx-rc')).toHaveLength(1));
    fireEvent.click(screen.getByRole('switch', { name: bi('Enable telegram-1', '启用 telegram-1') }));
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(1));
    const row = (putChannels.mock.calls[0]![0] as ChannelConfigMsg[])[0]!;
    expect(row.enabled).toBe(false);
    expect(row.id).toBe('telegram-1');
  });

  /** ⑤ 删除（2026-11-23 用户裁定改弹窗确认,非原地两段）：删除钮 → 确认弹窗（警示文案明示
   *  真删除范围）→ 红钮确认 → DELETE /channels/:id 真删除（conn.deleteChannel 单发）→ 摘卡 */
  it('deletes a channel via the confirm dialog calling deleteChannel', async () => {
    const { conn, deleteChannel } = makeConn([healthRow(), healthRow({ id: 'mock-2', platform: 'mock' })]);
    const { container } = render(<ChannelsPane conn={conn} />);
    await waitFor(() => expect(container.querySelectorAll('.sx-rc')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: bi('Delete telegram-1', '删除 telegram-1') }));
    // 确认弹窗:标题+警示文案(应用+会话记录+数据目录,不可恢复)
    expect(await screen.findByText(bi('Delete channel', '删除通道'))).toBeDefined();
    expect(screen.getByText(/This will permanently delete .telegram-1.|即将删除「telegram-1」/)).toBeDefined();
    // 被清会话 id 回执 → SESSION_DELETED_EVENT 逐 id 派发（2026-11-25 用户报障「删除通道后
    // 停在死对话回不到欢迎页」：GUI 据事件把正开会话 deliberate 回欢迎页。旧实现 conn 层丢应答体,
    // 事件恒不派发）
    deleteChannel.mockResolvedValueOnce({ ok: true, removedSessionIds: ['s-runtime', 'j-journal'] });
    const deleted: string[] = [];
    const onDeleted = (e: Event): void => {
      deleted.push((e as CustomEvent<string>).detail);
    };
    window.addEventListener(SESSION_DELETED_EVENT, onDeleted);
    try {
      fireEvent.click(screen.getByRole('button', { name: bi('Delete', '删除') })); // 弹窗红钮
      await waitFor(() => expect(deleteChannel).toHaveBeenCalledWith('telegram-1'));
      await waitFor(() => expect(deleted).toEqual(['s-runtime', 'j-journal']));
    } finally {
      window.removeEventListener(SESSION_DELETED_EVENT, onDeleted);
    }
    // 摘卡:余 mock-2 一张
    await waitFor(() => expect(container.querySelectorAll('.sx-rc')).toHaveLength(1));
  });

  /** ⑰ 权限自检（2026-11-25 用户裁定「卡片一个按钮,弹窗说明缺哪些权限/必须/可选/兜底」）:
   *  卡片盾形钮 → GET /channels/:id/permissions → 弹窗逐项显状态(已开通/缺失/需自行确认)+
   *  缺失项兜底说明 */
  it('opens the permissions dialog with per-scope status and fallbacks', async () => {
    const { conn, channelPermissions } = makeConn([healthRow({ id: 'feishu-x', platform: 'feishu' })]);
    render(<ChannelsPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('Check permissions feishu-x', '检查权限 feishu-x') }));
    await waitFor(() => expect(channelPermissions).toHaveBeenCalledWith('feishu-x'));
    expect(await screen.findByText(bi('Missing', '缺失'))).toBeDefined();
    expect(screen.getByText('回落显示聊天 id')).toBeDefined(); // 缺失项兜底说明
    expect(screen.getByText(bi('Granted', '已开通'))).toBeDefined();
    expect(screen.getByText(/im:chat:readonly/)).toBeDefined();
    expect(screen.getByText(/· (Required|必须)/)).toBeDefined();
    expect(screen.getByText(/· (Optional|可选)/)).toBeDefined();
  });

  /** ⑥ full-access 红字警示（弹窗内 role=alert） */
  it('warns in red when full-access mode is selected', async () => {
    const { conn } = makeConn([]);
    render(<ChannelsPane conn={conn} />);
    await openManualAdd(); // 默认快速创建(2026-11-29),手输路径先切「自主创建」
    // 平台缺省飞书(2026-11-22 裁定):触发钮初始即显飞书,无需手选
    expect(screen.getByRole('button', { name: bi('Platform', '平台') }).textContent).toMatch(/Feishu|飞书/);
    fireEvent.click(screen.getByRole('button', { name: bi('Platform', '平台') }));
    fireEvent.click(await screen.findByRole('option', { name: /Telegram/ }));
    await openAdvanced(); // 权限模式在高级折叠(2026-11-29 C 端化)
    fireEvent.click(screen.getByRole('button', { name: bi('Access mode', '权限模式') }));
    fireEvent.click(await screen.findByRole('option', { name: bi('Full access', '完全访问') }));
    // 选完全访问先弹确认卡（隔离路线 5）：确认才落档显警示
    fireEvent.click(await screen.findByRole('button', { name: bi('Enable full access', '开启完全访问') }));
    expect(
      await screen.findByText(
        bi(
          'Full access lets chat run commands and write files in this workspace — only for channels you personally use.',
          '完全访问允许聊天在该工作区执行命令与写盘——仅建议用于本人使用的通道。',
        ),
      ),
    ).toBeDefined();
  });

  /** ⑦ 卡头「测试连接」→ testChannel 单发 + 行内结果（成功回显机器人身份） */
  it('runs testChannel from the card button and shows the result inline', async () => {
    const { conn, testChannel } = makeConn([healthRow()]);
    const { container } = render(<ChannelsPane conn={conn} />);
    await waitFor(() => expect(container.querySelectorAll('.sx-rc')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: bi('Test connection telegram-1', '测试连接 telegram-1') }));
    await waitFor(() => expect(testChannel).toHaveBeenCalledWith('telegram-1'));
    expect(await screen.findByText(/bot-1/)).toBeDefined();
  });

  /** ⑧ 改动 token 保存（2026-11-22 密钥内联）：putChannels 载新 secret（密钥随条目落盘）；
   *  重开弹窗回显新值 */
  it('saves the changed token inline via putChannels secret and echoes it on reopen', async () => {
    const cfg: ChannelConfigMsg = { id: 'telegram-9', platform: 'telegram', name: '我的TG', enabled: true, root: 'auto', mode: 'read-only', secret: 'tok-old', allow: { kind: 'first-user' } };
    const { conn, putChannels, testChannel } = makeConn([healthRow({ id: 'telegram-9' })], { cfg: [cfg] });
    const { container } = render(<ChannelsPane conn={conn} />);
    await waitFor(() => expect(container.querySelectorAll('.sx-rc')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: bi('Edit telegram-9', '编辑 telegram-9') }));
    fireEvent.change(await screen.findByLabelText(bi('Bot Token', 'Bot Token')), { target: { value: 'tok-9' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(1));
    const row = (putChannels.mock.calls[0]![0] as ChannelConfigMsg[])[0]!;
    expect(row.id).toBe('telegram-9');
    expect(row.secret).toBe('tok-9');
    await waitFor(() => expect(testChannel).toHaveBeenCalledWith('telegram-9'));
    // 重开弹窗：新值回显（保存后配置读面返回刚写全表——真实链路同径）
    fireEvent.click(await screen.findByRole('button', { name: bi('Edit telegram-9', '编辑 telegram-9') }));
    expect(((await screen.findByLabelText(bi('Bot Token', 'Bot Token'))) as HTMLInputElement).value).toBe('tok-9');
  });

  /** ⑨ 清空 token 保存 → putChannels 行无 secret 键（清除字段） */
  it('clears the secret when the token is emptied and saved', async () => {
    const cfg: ChannelConfigMsg = { id: 'telegram-9', platform: 'telegram', name: '我的TG', enabled: true, root: 'auto', mode: 'read-only', secret: 'tok-old', allow: { kind: 'first-user' } };
    const { conn, putChannels } = makeConn([healthRow({ id: 'telegram-9' })], { cfg: [cfg] });
    const { container } = render(<ChannelsPane conn={conn} />);
    await waitFor(() => expect(container.querySelectorAll('.sx-rc')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: bi('Edit telegram-9', '编辑 telegram-9') }));
    fireEvent.change(await screen.findByLabelText(bi('Bot Token', 'Bot Token')), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(1));
    const row = (putChannels.mock.calls[0]![0] as ChannelConfigMsg[])[0]!;
    expect('secret' in row).toBe(false);
  });

  /** ⑩ 编辑弹窗标题=应用名称（2026-11-22 用户裁定「应用名称是飞书1,编辑 feishu-1 是什么」） */
  it('titles the edit modal with the app name, not the internal id', async () => {
    const cfg: ChannelConfigMsg = { id: 'telegram-9', platform: 'telegram', name: '我的TG', enabled: true, root: 'auto', mode: 'read-only', allow: { kind: 'first-user' } };
    const { conn } = makeConn([healthRow({ id: 'telegram-9' })], { cfg: [cfg] });
    render(<ChannelsPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('Edit telegram-9', '编辑 telegram-9') }));
    // 反馈轮 2026-11-30：编辑弹窗标题=「编辑机器人通道 · 应用名」（内部 id 不上标题）
    expect(await screen.findByText(bi('Edit bot channel · 我的TG', '编辑机器人通道 · 我的TG'))).toBeDefined();
  });

  /** ⑪ 聊天命令多选（2026-11-22 用户裁定「配置可以给聊天执行的命令,一个下拉多选」）:
   *  弹层行=命令+说明；去掉 /stop 保存 → putChannels 行 commands=子集（全选省键;全集 7 项
   *  镜像 model.ts CHANNEL_COMMANDS——2026-11-24 加 /workspace /model /effort） */
  it('writes the chat commands subset via the multi-select', async () => {
    const cfg: ChannelConfigMsg = { id: 'telegram-9', platform: 'telegram', name: '我的TG', enabled: true, root: 'auto', mode: 'read-only', allow: { kind: 'first-user' } };
    const { conn, putChannels } = makeConn([healthRow({ id: 'telegram-9' })], { cfg: [cfg] });
    render(<ChannelsPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('Edit telegram-9', '编辑 telegram-9') }));
    await openAdvanced(); // 聊天命令在高级折叠(2026-11-29 C 端化)
    fireEvent.click(await screen.findByRole('button', { name: bi('Chat commands', '聊天命令') })); // 开弹层
    fireEvent.click(await screen.findByRole('option', { name: bi('/stop — Stop the current task', '/stop — 停止当前任务') }));
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(1));
    const row = (putChannels.mock.calls[0]![0] as ChannelConfigMsg[])[0]!;
    expect(row.commands).toEqual(['/help', '/new', '/status', '/workspace', '/model', '/effort', '/compact', '/context', '/memory', '/memory-rm', '/memory-gc', '/memory-on', '/memory-off', '/skills-list', '/agents-list', '/teams-list']);
  });

  /** ⑫ 自动取名（2026-11-22 用户裁定「保存时自动获取飞书的应用名称做占位」）:应用名称留空
   *  且自动试连拿到平台侧应用名 → 第二次 putChannels 静默回填 name=botId */
  it('auto-fills the app name from the bot identity when left empty on save', async () => {
    const { conn, putChannels, testChannel } = makeConn([]);
    render(<ChannelsPane conn={conn} />);
    await openManualAdd(); // 默认快速创建(2026-11-29):快速未扫码保存被门拦,先切「自主创建」
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(testChannel).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(2));
    const row = (putChannels.mock.calls[1]![0] as ChannelConfigMsg[])[0]!;
    expect(row.name).toBe('bot-1'); // 自动取名=第二次全表写回填平台侧应用名
  });

  /** ⑬ 试连 toast 四档色（2026-11-22 用户裁定「正常是绿色字体」）:成功=sx-toast-ok 档 */
  it('shows the test toast with the success tone class', async () => {
    const { conn, testChannel } = makeConn([healthRow()]);
    const { container } = render(<ChannelsPane conn={conn} />);
    await waitFor(() => expect(container.querySelectorAll('.sx-rc')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: bi('Test connection telegram-1', '测试连接 telegram-1') }));
    await waitFor(() => expect(testChannel).toHaveBeenCalledWith('telegram-1'));
    expect(await screen.findByText(/bot-1/)).toBeDefined();
    expect(container.querySelector('.sx-toast-ok')).not.toBeNull();
  });

  /** ⑭ 试连失败档结构化 code 映射（D111）：code 优先——daemon 自由文本不含旧关键词也按码出
   *  文案（换回子串匹配实现此钉即红） */
  it('maps the structured failure code to the brief toast text', async () => {
    const { conn, testChannel } = makeConn([healthRow()]);
    testChannel.mockImplementation(async () => ({ ok: false, error: 'SDK closed (peer reset)', code: 'connect-failed' }));
    const { container } = render(<ChannelsPane conn={conn} />);
    await waitFor(() => expect(container.querySelectorAll('.sx-rc')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: bi('Test connection telegram-1', '测试连接 telegram-1') }));
    expect(await screen.findByText(/Connection failed|连接失败/)).toBeDefined();
  });

  /** ⑮ 唯一标识去重（2026-11-23 用户裁定「根据 AppID 去重...保存时 warn toast 提示」）：
   *  编辑他通道 App ID 改成与现存通道相同 → warn toast（sx-toast-warn）+putChannels 零发 */
  it('blocks saving a duplicate app identity with a warn toast', async () => {
    const cfgA: ChannelConfigMsg = { id: 'telegram-9', platform: 'telegram', name: '我的TG', enabled: true, root: 'auto', mode: 'read-only', secret: 'tok-old', allow: { kind: 'first-user' } };
    const cfgB: ChannelConfigMsg = { id: 'telegram-8', platform: 'telegram', name: '另一个', enabled: true, root: 'auto', mode: 'read-only', secret: 'tok-old', allow: { kind: 'first-user' } };
    const { conn, putChannels } = makeConn([healthRow({ id: 'telegram-9' }), healthRow({ id: 'telegram-8' })], { cfg: [cfgA, cfgB] });
    const { container } = render(<ChannelsPane conn={conn} />);
    await waitFor(() => expect(container.querySelectorAll('.sx-rc')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: bi('Edit telegram-9', '编辑 telegram-9') }));
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') })); // 原样保存:与 telegram-8 同 Bot Token → 拦下
    expect(await screen.findByText(bi('This app is already connected.', '该通道应用已接入。'))).toBeDefined();
    expect(container.querySelector('.sx-toast-warn')).not.toBeNull();
    expect(putChannels).not.toHaveBeenCalled();
  });

  /** ⑯ 会话模式 Sunx（2026-11-24 用户裁定「普通会话还是 Sunx...品性会话级,/new 仅品性复用」；
   *  2026-12-16 用户裁定模板下拉撤除）：模式切 Sunx → 「写入默认品性」钮+textarea 展开;
   *  钮点击回填首个未遮蔽模板章程全文;保存 → putChannels 行载 sessionKind/charter;改回普通 → 双键全省 */
  it('writes sessionKind/charter when the session mode is Sunx', async () => {
    const cfg: ChannelConfigMsg = { id: 'telegram-9', platform: 'telegram', name: '我的TG', enabled: true, root: 'auto', mode: 'read-only', allow: { kind: 'first-user' } };
    const { conn, putChannels, sunxTemplates } = makeConn([healthRow({ id: 'telegram-9' })], {
      cfg: [cfg],
      templates: [{ id: 't-review', name: '评审助手', description: '严谨评审', charter: '# 评审品性\n结论先行', shadowed: false }],
    });
    render(<ChannelsPane conn={conn} />);
    await waitFor(() => expect(sunxTemplates).not.toHaveBeenCalled()); // 挂载零拉取:弹窗开启才拉
    fireEvent.click(await screen.findByRole('button', { name: bi('Edit telegram-9', '编辑 telegram-9') }));
    await waitFor(() => expect(sunxTemplates).toHaveBeenCalledTimes(1));
    await openAdvanced(); // 会话模式在高级折叠(2026-11-29 C 端化)
    fireEvent.click(screen.getByRole('button', { name: bi('Session mode', '会话模式') }));
    fireEvent.click(await screen.findByRole('option', { name: bi('Sunx orchestration', 'Sunx 编排') }));
    const charter = await screen.findByRole('textbox', { name: bi('Charter', '品性') });
    expect(charter).toBeDefined(); // 品性 textarea 展开
    fireEvent.click(await screen.findByRole('button', { name: bi('Insert default charter', '写入默认品性') }));
    expect((screen.getByRole('textbox', { name: bi('Charter', '品性') }) as HTMLTextAreaElement).value).toBe('# 评审品性\n结论先行'); // 模板全文回填
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(1));
    const row = (putChannels.mock.calls[0]![0] as ChannelConfigMsg[])[0]!;
    expect(row.sessionKind).toBe('sunx');
    expect(row.charter).toBe('# 评审品性\n结论先行');
    // 保存成功弹窗自动关——重开编辑(回填真值:模式=Sunx+品性原文)改回普通会话:双键全省
    // (后端缺席=普通,旧档零迁移)
    fireEvent.click(screen.getByRole('button', { name: bi('Edit telegram-9', '编辑 telegram-9') }));
    await openAdvanced(); // 折叠默认收起,重开后再展开
    expect((await screen.findByRole('button', { name: bi('Session mode', '会话模式') })).textContent).toContain('Sunx orchestration');
    expect((screen.getByRole('textbox', { name: bi('Charter', '品性') }) as HTMLTextAreaElement).value).toBe('# 评审品性\n结论先行');
    fireEvent.click(screen.getByRole('button', { name: bi('Session mode', '会话模式') }));
    fireEvent.click(await screen.findByRole('option', { name: bi('Standard chat', '普通会话') }));
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(2));
    const row2 = (putChannels.mock.calls[1]![0] as ChannelConfigMsg[])[0]!;
    expect(row2.sessionKind).toBeUndefined();
    expect(row2.charter).toBeUndefined();
  });

  /** ⑱ 快速创建缺省形态（2026-11-29 用户裁定「默认快速创建」）:新增弹窗默认在快速创建 Tab——
   *  二维码已渲染(白底 svg)+平台钉飞书(无平台下拉/无 App ID/Secret 输入)+高级折叠在场+begin 单发 */
  it('opens the add modal in quick-create mode with the QR card and no credential inputs', async () => {
    const { conn, quickCreateBegin } = makeConn([], { quick: { polls: [{ state: 'pending' }] } });
    const { container } = render(<ChannelsPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('+ New channel', '+ 新增通道') }));
    expect(await screen.findByRole('tab', { name: bi('Quick create', '快速创建') })).toBeDefined();
    await waitFor(() => expect(quickCreateBegin).toHaveBeenCalledTimes(1));
    expect(container.querySelector('.sx-qc-svg')).not.toBeNull(); // 二维码渲染
    expect(container.querySelector('.sx-qc-platform')?.textContent).toMatch(/Feishu|飞书/); // 平台钉飞书
    expect(screen.queryByLabelText(bi('App ID', 'App ID'))).toBeNull(); // 凭证走协议回传
    expect(screen.queryByLabelText(bi('App secret', 'App Secret'))).toBeNull();
    expect(screen.getByRole('button', { name: bi('Advanced', '高级设置') })).toBeDefined(); // 高级折叠在场
    // 未扫码手动保存:显式门提示,不落死通道
    fireEvent.click(screen.getByRole('button', { name: bi('Save', '保存') }));
    expect(await screen.findByText(/Scan the QR code|请先用飞书扫码/)).toBeDefined();
  });

  /** ⑲ 扫码成功自动落库（2026-11-29 用户裁定「通过后直接使用」）:poll 回 success(cli_xxx/s3cret)
   *  → 自动 putChannels 一条 feishu 通道(appId 进 ident.appId,secret 随条目)→ 弹窗关+自动试连 */
  it('auto-saves the channel with protocol-returned credentials when the scan succeeds', async () => {
    const { conn, putChannels, testChannel } = makeConn([], { quick: { polls: [{ state: 'success', appId: 'cli_qrnew0000ffff', appSecret: 's3cret' }] } });
    render(<ChannelsPane conn={conn} />);
    fireEvent.click(await screen.findByRole('button', { name: bi('+ New channel', '+ 新增通道') }));
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(1), { timeout: 8000 });
    const row = (putChannels.mock.calls[0]![0] as ChannelConfigMsg[])[0]!;
    expect(row.platform).toBe('feishu');
    expect(row.ident?.appId).toBe('cli_qrnew0000ffff');
    expect(row.secret).toBe('s3cret');
    expect(row.enabled).toBe(true);
    await waitFor(() => expect(testChannel).toHaveBeenCalledWith(row.id));
  });

  /** ⒇ 快捷创建入口（反馈轮 2026-11-30「支持飞书和 telegram 快速创建入口」）：autoOpen 触发一次——
   *  feishu-quick=新增弹窗 quick 档钉飞书；telegram-manual=manual 档预选 Telegram；消费后归零
   *  不再重复触发（onAutoOpenConsumed 上抛宿主清 prop） */
  it('autoOpen opens the add modal once with the pinned platform/mode, then consumes', async () => {
    const { conn } = makeConn([], { quick: {} }); // quick 桩在座：扫码件显码面（否则 unsupported）
    const consumed = vi.fn();
    const { rerender } = render(<ChannelsPane conn={conn} autoOpen={{ kind: 'feishu-quick', seq: 1 }} onAutoOpenConsumed={() => consumed()} />);
    // 飞书快建：弹窗开+quick 档（扫码件在座=quick 标志；平台钮显飞书）
    expect(await screen.findByRole('dialog', { name: bi('Create bot channel', '创建机器人通道') })).toBeDefined();
    expect(screen.getByText(bi('Open Feishu and scan this code', '打开飞书，扫一扫'))).toBeDefined();
    expect(consumed).toHaveBeenCalledTimes(1);
    // 宿主清 prop → autoOpen 归 null：弹窗保持（不因 prop 归零关闭），也不再重复消费
    rerender(<ChannelsPane conn={conn} autoOpen={null} onAutoOpenConsumed={() => consumed()} />);
    expect(screen.getByRole('dialog', { name: bi('Create bot channel', '创建机器人通道') })).toBeDefined();
    expect(consumed).toHaveBeenCalledTimes(1);
  });

  it('autoOpen=telegram-manual opens the manual form with Telegram preselected', async () => {
    const { conn } = makeConn([]);
    render(<ChannelsPane conn={conn} autoOpen={{ kind: 'telegram-manual', seq: 1 }} />);
    expect(await screen.findByRole('dialog', { name: bi('Create bot channel', '创建机器人通道') })).toBeDefined();
    // manual 档=无扫码件；平台钮预选 Telegram
    expect(screen.queryByText(bi('Open Feishu and scan this code', '打开飞书，扫一扫'))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: bi('Platform', '平台') }));
    // 平台触发钮文本即当前选中档——Telegram 在座即预选成功（option 列表里高亮/勾选同证）
    expect(await screen.findByRole('option', { name: /Telegram/ })).toBeDefined();
  });

  it('按 conn 实例缓存通道列表：弹窗关闭重挂首帧直显上次数据，不再闪现或卡在「加载通道...」', async () => {
    const { conn, channelsView, settingsChannels } = makeConn(
      [{ id: 'feishu-1', platform: 'feishu', enabled: true, connected: true, detail: 'ok' }],
      { cfg: [{ id: 'feishu-1', platform: 'feishu', enabled: true, name: '飞书助手', root: 'auto', mode: 'read-only', allow: { kind: 'first-user' } }] },
    );
    const { unmount } = render(<ChannelsPane conn={conn} variant="embedded" />);
    expect(await screen.findByText('飞书助手')).toBeDefined();
    unmount();
    // 模拟二次打开时网络挂起（Promise 永不 resolve）：凭借缓存首帧仍直出通道卡，不卡在「加载通道...」
    channelsView.mockImplementation(() => new Promise(() => {}));
    settingsChannels.mockImplementation(() => new Promise(() => {}));
    render(<ChannelsPane conn={conn} variant="embedded" />);
    expect(screen.getByText('飞书助手')).toBeDefined();
    expect(screen.queryByText(bi('Loading channels...', '加载通道...'))).toBeNull();
  });

  it('pane 变体「在会话中创建」入口:缺省不渲染;传入后点击触发 channel 目标', async () => {
    const { conn } = makeConn([]);
    const absent = render(<ChannelsPane conn={conn} />);
    expect(screen.queryByRole('button', { name: bi('Create in chat', '在会话中创建') })).toBeNull();
    absent.unmount();
    const spy = vi.fn();
    setCreateInChatHandler(spy);
    render(<ChannelsPane conn={conn} onCreateInChat={() => openCreateInChat('channel')} />);
    const btn = screen.getByRole('button', { name: bi('Create in chat', '在会话中创建') });
    expect(btn.closest('.sx-res-toolbar')).not.toBeNull();
    fireEvent.click(btn);
    expect(spy).toHaveBeenCalledWith('channel');
  });

  it('embedded 变体（远程访问弹窗内嵌）:「在会话中创建」入口仍可见并触发 channel 目标', async () => {
    const { conn } = makeConn([]);
    const absent = render(<ChannelsPane conn={conn} variant="embedded" />);
    expect(screen.queryByRole('button', { name: bi('Create in chat', '在会话中创建') })).toBeNull();
    absent.unmount();
    const spy = vi.fn();
    setCreateInChatHandler(spy);
    render(<ChannelsPane conn={conn} variant="embedded" onCreateInChat={() => openCreateInChat('channel')} />);
    const btn = await screen.findByRole('button', { name: bi('Create in chat', '在会话中创建') });
    expect(btn.closest('.sx-res-toolbar')).not.toBeNull();
    fireEvent.click(btn);
    expect(spy).toHaveBeenCalledWith('channel');
  });

  it('卡头开关写在途不级联禁用全列表卡钮（不闪动）：二次点击被 savingId 门吞', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((res) => { release = res; });
    const { conn, putChannels } = makeConn([healthRow({ id: 'telegram-1' }), healthRow({ id: 'telegram-2' })]);
    putChannels.mockImplementation(() => gate.then(() => ({ ok: true as const, warnings: [] })));
    render(<ChannelsPane conn={conn} />);
    const switches = await screen.findAllByRole('switch');
    expect(switches.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(switches[0]!);
    await waitFor(() => expect(putChannels).toHaveBeenCalledTimes(1));
    for (const sw of screen.getAllByRole('switch') as HTMLButtonElement[]) expect(sw.disabled).toBe(false);
    expect((screen.getByRole('button', { name: bi('Edit telegram-2', '编辑 telegram-2') }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(switches[1]!); // savingId 门吞二次
    expect(putChannels).toHaveBeenCalledTimes(1);
    await act(async () => {
      release!();
    });
  });
});
