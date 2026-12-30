import { RunSpinner } from '../run-spinner';
import { useState, type ReactNode } from 'react';
import { Check, CircleAlert, Copy, Eye, EyeOff, Feather, Globe, HelpCircle, MessagesSquare, QrCode, RotateCw, Send, Smartphone, SquarePen, Unlink } from 'lucide-react';
import { qrSvgDataUrl } from '../../qr';
import { t } from '../../i18n';
import { openExternalUrl } from '../../ui-util';
import { ModalShell } from '../../components/modal-shell';
import { BusyContent } from '../../components/busy';
import { useCopyFeedback } from '../../use-copy-feedback';
import { extractTunnelToken } from '../../../../src/config/expose-input';

/**
 * MobileExposeDialog——手机远程访问弹窗（远程暴露 Task 5，纯呈现件）：
 * 状态机/fetch/WS 订阅全留宿主（Task 6 App 装配，GET /expose/status + POST enable/disable +
 * ExposeFrame WS 快照），本组件只按 `state.status` 分支渲染五态：
 *   off（说明+开启远程访问）/ starting（建立中 spinner 文案）/ running（链接 `{url}/c?tk={token}`
 *   文本+复制+二维码+刷新链接+关闭隧道）/ failed（error 告警条+重试=onEnable）。
 * 下载态已随下载回退退役（vendor 内嵌唯一路径——starting 前无网络阶段）。
 * 「刷新链接」=onEnable：serve enable 重生语义（kill 旧隧道+轮换 token+重 spawn——新 URL 上线
 * 旧链接旧 cookie 全下线）；「链接已变更」提示归 App 宿主 phone banner（弹窗只服务桌面档）。
 * 壳面走 ModalShell 组合（D96 单点；EditorModal=ModalShell+form Save/Cancel 尾栏，本弹窗
 * 无表单提交语义且各态动作不同，故取同壳免 form——backdropClose=false 同 EditorModal 全族
 * 「编辑性弹窗不点外关」纪律；关闭统一右上 ×，避免与「关闭隧道」 accessible name 相撞）。
 * 样式零新依赖：sx-editor-modal-body/-fields/-actions 既有令牌直用（actions 按钮组靠右、
 * primary 实心同语言）；二维码 qr.ts 单点 svg data URL 同步绘（link 换代随渲染换码,零异步窗），
 * img 尺寸钉 180×180。字符串一律渲染期 t(en,zh)（G14.213 设置面 i18n 纪律）。
 */
export interface ExposeViewState {
  readonly status: 'off' | 'starting' | 'running' | 'failed';
  /** running 态公网地址（宿主从 status 快照/WS 帧带出；不上屏，仅进二维码与复制面） */
  readonly url?: string;
  /** failed 态失败原因（C 端可读文案，宿主喂什么显什么） */
  readonly error?: string;
  /** 手机端连接态（「显示手机是否连接，不显示隧道是否运行」）：状态卡据此
   *  显示已连接/未连接——serve 消费端槽位+存活隧道 WS 双条件，status 轮询/帧面带出 */
  readonly connected?: boolean;
}

/** 二维码边长（px，宽高属性钉死；白底面板内居中——参考稿 C 端形态） */
const QR_SIZE = 240;

/** 固定域名配置指南（docs/REMOTE-ACCESS-CUSTOM-DOMAIN.md 的 GitHub 页）：配置面「?」钮直达——
 *  用户自带域名模型下唯一要给的东西就是流程说明（「点 ? 直接打开 github 地址」） */
const CUSTOM_DOMAIN_GUIDE_URL = 'https://github.com/searchforsun/sunshinex/blob/main/docs/REMOTE-ACCESS-CUSTOM-DOMAIN.md';

export function MobileExposeDialog(props: {
  readonly open: boolean;
  readonly state: ExposeViewState;
  /** running 时由宿主从 status 快照外窥或 refresh 响应带出；缺席时 running 显等待行 */
  readonly token: string | undefined;
  /** 聊天通道列槽位（宿主翻转,消 components→settings 边）：宿主组装 ChannelsPane 整面注入
   *  （列表/增改/健康轮询/toast 全在件内,零逻辑复制）；缺席=单列扫码面（旧测试装配/降级）。
   *  快建钮语义回调上抛（autoOpen 态随槽位归宿主） */
  readonly channelsSlot?: ReactNode;
  /** 快建入口钮回调（飞书=扫码 quick；Telegram=manual 预选）——指令序号/去重由宿主 autoOpen 态承载 */
  readonly onQuickCreate?: (kind: 'feishu-quick' | 'telegram-manual') => void;
  readonly onClose: () => void;
  readonly onEnable: () => void | Promise<unknown>;
  readonly onDisable: () => void | Promise<unknown>;
  /** 自定义域名隧道主机名（undefined=快速隧道模式）——入口行开关位消费 */
  readonly customHost?: string;
  /** 已保存的命名隧道 token 回显（「token 支持回显+眼睛显示，类似 api_key」）——
   *  弹窗打开时灌入输入框，密码态显示 + 行内眼睛切换明文 */
  readonly customToken?: string;
  /** 命名隧道启用开关（customHost 在场时有值；false=配置保留但停用走临时链接） */
  readonly customEnabled?: boolean;
  /** 配置保存回调（宿主 POST /expose/config）：null=成功；字符串=服务端错误文案行内展示。
   *  缺席=旧测试装配/降级（配置面不渲染） */
  readonly onSaveCustomHost?: (host: string, token: string) => Promise<string | null>;
  /** 启用开关切换回调（宿主 POST /expose/config {enabled}）：本回调只落状态位，成功后宿主侧
   *  onRefreshLink 接棒刷新连接 */
  readonly onToggleCustomEnabled?: (on: boolean) => Promise<string | null>;
  /** 刷新连接（=onEnable 重生语义）：开关二次确认切换成功后自动调用（用户裁定「开启和关闭后
   *  刷新连接」）；缺席=旧测试装配（开关只落状态不刷新） */
  readonly onRefreshLink?: () => void;
  /** 自定义域名弹层「在会话中创建」入口(可选):传入即渲染按钮,点击先关本弹窗再上抛 */
  readonly onCreateInChatCustomDomain?: () => void;
}): JSX.Element | null {
  const { open, state, token, channelsSlot, onQuickCreate, onClose, onEnable, onDisable, customHost, customToken, customEnabled, onSaveCustomHost, onToggleCustomEnabled, onRefreshLink, onCreateInChatCustomDomain } = props;
  const { status: copied, copy } = useCopyFeedback();
  /** 二次确认：刷新=旧链接与二维码立即失效需重扫；停止=手机端断开；
   *  custom-on/off=命名隧道启用开关切换（「开关二次确认,切完刷新连接」）——
   *  四操作都弹确认框，确认才执行 */
  const [confirmAsk, setConfirmAsk] = useState<null | 'regen' | 'stop' | 'custom-on' | 'custom-off'>(null);
  /** 确认动作在途：确认钮原地 loading 并禁连点/禁关弹窗 */
  const [confirmBusy, setConfirmBusy] = useState(false);
  /** 自定义域名配置面草稿：开弹窗时回显已存主机名；token 不回显（服务端不出），
   *  每次保存都需粘贴——token 属敏感凭据。保存结果行内展示（null=成功文案/err=服务端 400 原文） */
  const [hostDraft, setHostDraft] = useState('');
  const [tokenDraft, setTokenDraft] = useState('');
  const [configNote, setConfigNote] = useState<null | { kind: 'ok' | 'err'; text: string }>(null);
  /** 配置弹窗开合（重做版）：主面板入口钮打开，保存成功即关（开关位回显在入口行） */
  const [customOpen, setCustomOpen] = useState(false);
  /** token 明文显示（「回显+眼睛显示，类似 api_key」）：弹窗打开时回灌已存
   *  token，缺省密码态遮蔽，行内眼睛钮切换明文 */
  const [tokenVisible, setTokenVisible] = useState(false);
  const [savingCustom, setSavingCustom] = useState(false);
  const saveCustom = (): void => {
    if (onSaveCustomHost === undefined || savingCustom) return;
    // token 兼容整条安装命令（「只给参数」形态：CF 后台给的是
    // `cloudflared-...exe service install eyJ...` 整条——共享提取器与 CLI 同源，用户不用手抠）
    const token = extractTunnelToken(tokenDraft);
    setSavingCustom(true);
    void onSaveCustomHost(hostDraft.trim(), token).then((err) => {
      if (err === null) {
        setConfigNote(null);
        setCustomOpen(false); // 成功即关：入口行开关位回显结果
        return;
      }
      setConfigNote({ kind: 'err', text: err });
    }).finally(() => setSavingCustom(false));
  };
  /** 开关二次确认的执行臂（confirmAsk 收口单点）：落状态位成功即在已开启态联动刷新连接（enable
   *  重生——命名/快速双模式切换靠 respawn 落地）；远程访问未开启（off）时只落开关位，不意外拉起隧道 */
  const confirmCustomToggle = (on: boolean): void | Promise<unknown> => {
    if (onToggleCustomEnabled === undefined) return undefined;
    return onToggleCustomEnabled(on).then((err) => {
      if (err === null && state.status !== 'off') onRefreshLink?.();
    });
  };
  /** 确认动作统一执行：返回 Promise 时弹窗留座、确认钮原地 loading，落定后再关 */
  const runConfirm = (ask: 'regen' | 'stop' | 'custom-on' | 'custom-off'): void => {
    if (confirmBusy) return;
    const result = ask === 'regen' ? onEnable() : ask === 'stop' ? onDisable() : confirmCustomToggle(ask === 'custom-on');
    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
      setConfirmBusy(true);
      void Promise.resolve(result).catch(() => undefined).finally(() => {
        setConfirmBusy(false);
        setConfirmAsk(null);
      });
      return;
    }
    setConfirmAsk(null);
  };
  /** 扫码链接：仅 open 且 running 且 url/token 齐备时成形——关着不算 */
  const link =
    open && state.status === 'running' && state.url !== undefined && token !== undefined
      ? `${state.url}/c?tk=${token}`
      : undefined;
  // 二维码（qr.ts 单点,svg data URL 同步绘:link 变化（URL/token 换发）即随渲染换代,零 effect 零异步窗） */
  const qr = link !== undefined ? qrSvgDataUrl(link) : '';
  if (!open) return null;
  return (
    <ModalShell
      title={t('Remote access', '远程访问')}
      titleIcon={<Smartphone size={16} strokeWidth={1.75} aria-hidden="true" />}
      onClose={onClose}
      backdropClose={false}
      modifier="sx-mobile-expose"
    >
      <div className="sx-editor-modal-body">
        {/* 双列（「左手机扫码/右聊天通道」）：channelsConn 缺席（旧测试装配/连接面
            不支持）时退化为单列扫码面，布局类不挂 */}
        <div className={`sx-expose-cols${channelsSlot !== undefined ? ' two' : ''}`}>
          <div className="sx-expose-scan">
              {channelsSlot !== undefined && (
                <h4 className="sx-expose-col-title">
                  <QrCode size={15} strokeWidth={1.75} aria-hidden="true" />
                  {t('Phone scan', '手机扫码')}
                </h4>
              )}
              {/* 恒显一行描述(「左右两侧可以对齐」):挂在卡面直属,与右列简介同款式同节奏 */}
              <p className="sx-provider-hint">
                  {t('Turn on to create a one-off link, then scan to chat from your phone.', '开启后生成一次性专属链接，手机扫码即可远程对话。')}
              </p>
              <div className="sx-editor-modal-fields">
              {/* C 端状态面(「中间居中显示报错/大 loading」):失败=大警示图标+主文案
                  「加载失败，请重试。」+小字技术细节+圆形重试图标钮,全部居中一体(无底部按钮分区域);
                  starting=大 loading 居中+状态一行 */}
              {state.status === 'starting' && (
                <div className="sx-expose-center" role="status">
                  <RunSpinner className="sx-expose-big-spinner" preset="ring" />
                  <p className="sx-expose-center-title">
                    {t('Establishing link...', '正在建立链接...')}
                  </p>
                </div>
              )}
              {state.status === 'failed' && (
                <div className="sx-expose-center" role="alert">
                  <CircleAlert size={40} strokeWidth={1.5} aria-hidden="true" />
                  <p className="sx-expose-center-title">{t('Load failed. Please retry.', '加载失败，请重试。')}</p>
                  {state.error !== undefined && state.error !== '' && (
                    <p className="sx-expose-center-detail">{state.error}</p>
                  )}
                  <button type="button" className="sx-expose-retry-icon" aria-label={t('Retry', '重试')} onClick={onEnable}>
                    <RotateCw size={17} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
              )}
              {state.status === 'off' && (
                <div className="sx-expose-center">
                  <button type="button" className="sx-expose-enable-btn" onClick={onEnable}>
                    {t('Enable remote access', '开启远程访问')}
                  </button>
                </div>
              )}
              {state.status === 'running' && link === undefined && (
                <p className="sx-agent-desc" role="status">
                  {t('Waiting for the tunnel address...', '等待隧道地址...')}
                </p>
              )}
              {/* C 端运行态(参考稿+「显示手机是否连接」):状态卡在上(手机连接态+
                  停止带断开图标,二次确认),辅助行(复制/刷新,原始链接不再露出),二维码居中在下 */}
              {state.status === 'running' && (
                <div className="sx-expose-status-card">
                  <div className="sx-expose-status-row">
                    <span className="sx-expose-status-name">
                      {state.connected === true ? t('Phone connected', '手机已连接') : t('Phone not connected', '手机未连接')}
                    </span>
                    <span className={`sx-api-dot ${state.connected === true ? 'present' : 'missing'}`} aria-hidden="true" />
                    <button
                      type="button"
                      className="sx-expose-stop"
                      aria-label={t('Stop remote access', '停止远程访问')}
                      onClick={() => setConfirmAsk('stop')}
                    >
                      <Unlink size={14} strokeWidth={1.75} aria-hidden="true" />
                      {t('Stop', '停止')}
                    </button>
                  </div>
                  <p className="sx-expose-status-desc">
                    {state.connected === true
                      ? t('Your phone is controlling this workspace.', '手机正在控制当前工作区。')
                      : t('Scan with your phone to control this workspace.', '手机扫码连接后即可控制当前工作区。')}
                  </p>
                </div>
              )}
              {state.status === 'running' && link !== undefined && (
                <div className="sx-expose-alt-row">
                  <span className="sx-expose-alt-text">{t('Open on phone', '手机打开')}</span>
                  <button type="button" onClick={() => copy(link)}>
                    {copied === 'ok'
                      ? <Check size={14} strokeWidth={2.25} aria-hidden="true" />
                      : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
                    {copied === 'ok' ? t('Copied', '已复制') : t('Copy link', '复制链接')}
                  </button>
                  <button type="button" onClick={() => setConfirmAsk('regen')}>
                    <RotateCw size={14} strokeWidth={1.75} aria-hidden="true" />
                    {t('Refresh link', '刷新链接')}
                  </button>
                </div>
              )}
              {state.status === 'running' && (
                <div className="sx-expose-qr-wrap">
                  {qr === '' ? (
                    <p className="sx-agent-desc" role="status">
                      {t('Generating QR code...', '二维码生成中...')}
                    </p>
                  ) : (
                    <img src={qr} alt={t('Remote access QR code', '远程访问二维码')} width={QR_SIZE} height={QR_SIZE} />
                  )}
                </div>
              )}
            </div>
            {/* 自定义域名入口：按钮右侧外侧启用/禁用开关（二次确认,
                切完刷新连接）；绿色主机名徽标退役（开关位即状态） */}
            {onSaveCustomHost !== undefined && (
              <div className="sx-expose-custom-entry">
                <button
                  type="button"
                  onClick={() => {
                    setHostDraft(customHost ?? '');
                    setTokenDraft(customToken ?? '');
                    setTokenVisible(false);
                    setConfigNote(null);
                    setCustomOpen(true);
                  }}
                >
                  <Globe size={14} strokeWidth={1.75} aria-hidden="true" />
                  {t('Configure custom domain', '配置自定义域名')}
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={customEnabled === true}
                  aria-label={t('Enable custom domain', '启用自定义域名')}
                  className={`sx-expose-custom-switch${customEnabled === true ? ' on' : ''}`}
                  disabled={customHost === undefined || customHost === ''}
                  title={customHost === undefined || customHost === '' ? t('Configure a custom domain first', '请先配置自定义域名') : undefined}
                  onClick={() => setConfirmAsk(customEnabled === true ? 'custom-off' : 'custom-on')}
                >
                  <span className="sx-expose-custom-switch-knob" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
          {/* 右列=聊天通道（「通道移到远程控制处」）：宿主注入 ChannelsPane 整面
              （列表/增改/健康轮询/toast 全在件内，零逻辑复制）；快建入口两钮经 onQuickCreate 上抛,
              autoOpen 指令序号随槽位归宿主 */}
          {channelsSlot !== undefined && (
            <div className="sx-expose-channels">
              <div className="sx-expose-channels-head">
                <h4>
                  <MessagesSquare size={15} strokeWidth={1.75} aria-hidden="true" />
                  {t('Chat channels', '聊天通道')}
                </h4>
                <p className="sx-provider-hint">
                  {t('Feishu / Telegram bots that chat with this workspace.', '接入飞书 / Telegram 机器人，与本工作区对话。')}
                </p>
                <div className="sx-expose-quick-row">
                  <button type="button" className="feishu" onClick={() => onQuickCreate?.('feishu-quick')}>
                    <Feather size={15} strokeWidth={1.75} aria-hidden="true" />
                    {t('Create Feishu bot channel', '创建飞书机器人通道')}
                  </button>
                  <button type="button" className="telegram" onClick={() => onQuickCreate?.('telegram-manual')}>
                    <Send size={15} strokeWidth={1.75} aria-hidden="true" />
                    {t('Create Telegram bot channel', '创建Telegram机器人通道')}
                  </button>
                </div>
              </div>
              <div className="sx-expose-channels-body">{channelsSlot}</div>
            </div>
          )}
          {/* 自定义域名配置弹窗（重做版）：三行（本机服务地址=只读展示 http://localhost:端口 /
              自定义域名 / Cloudflare 安装 token）+顶部 ? 直达指南；两栏全空+保存=清除回临时链接；
              保存成功即关弹窗，失败行内 alert 留在弹窗内改 */}
          {customOpen && onSaveCustomHost !== undefined && (
            <ModalShell
              title={t('Custom domain tunnel', '自定义域名隧道')}
              onClose={() => setCustomOpen(false)}
              modifier="sx-expose-custom-pop"
              backdropClose={false}
              headerActions={
                <button
                  type="button"
                  className="sx-expose-custom-help"
                  aria-label={t('Setup guide', '配置指南')}
                  data-tip={t('Setup guide', '配置指南')}
                  onClick={() => openExternalUrl(CUSTOM_DOMAIN_GUIDE_URL)}
                >
                  <HelpCircle size={15} strokeWidth={1.75} aria-hidden="true" />
                </button>
              }
            >
              <div className="sx-expose-custom-body">
                {window.location.port !== '' && (
                  <div className="sx-expose-custom-row">
                    <label htmlFor="sx-expose-custom-local">{t('Local service URL', '本机服务地址')}</label>
                    <div className="sx-expose-custom-field">
                      <input
                        id="sx-expose-custom-local"
                        readOnly
                        value={`http://localhost:${window.location.port}`}
                        onFocus={(e) => e.target.select()}
                      />
                      <button
                        type="button"
                        className="sx-expose-custom-copy"
                        aria-label={copied === 'ok' ? t('Copied', '已复制') : t('Copy', '复制')}
                        onClick={() => copy(`http://localhost:${window.location.port}`)}
                      >
                        {copied === 'ok'
                          ? <Check size={14} strokeWidth={2.25} aria-hidden="true" />
                          : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
                      </button>
                    </div>
                  </div>
                )}
                <div className="sx-expose-custom-row">
                  <label htmlFor="sx-expose-custom-host">{t('Custom domain', '自定义域名')}</label>
                  <input
                    id="sx-expose-custom-host"
                    value={hostDraft}
                    placeholder="agent.sunshinex.cn"
                    spellCheck={false}
                    onChange={(e) => setHostDraft(e.target.value)}
                  />
                </div>
                <div className="sx-expose-custom-row">
                  <label htmlFor="sx-expose-custom-token">{t('Cloudflare tunnel token', 'Cloudflare 安装 token')}</label>
                  <div className="sx-expose-custom-field">
                    <input
                      id="sx-expose-custom-token"
                      type={tokenVisible ? 'text' : 'password'}
                      value={tokenDraft}
                      placeholder={t('eyJ... (or paste the full install command)', 'eyJ...（整条安装命令也行）')}
                      spellCheck={false}
                      onChange={(e) => setTokenDraft(e.target.value)}
                    />
                    <button
                      type="button"
                      className="sx-expose-custom-copy"
                      aria-label={tokenVisible ? t('Hide token', '隐藏 token') : t('Show token', '显示 token')}
                      onClick={() => setTokenVisible((v) => !v)}
                    >
                      {tokenVisible
                        ? <EyeOff size={14} strokeWidth={1.75} aria-hidden="true" />
                        : <Eye size={14} strokeWidth={1.75} aria-hidden="true" />}
                    </button>
                  </div>
                </div>
                {configNote !== null && (
                  <p className={`sx-expose-custom-note ${configNote.kind}`} role={configNote.kind === 'err' ? 'alert' : 'status'}>
                    {configNote.text}
                  </p>
                )}
              </div>
              <div className="sx-card-actions sx-editor-modal-actions">
                {onCreateInChatCustomDomain !== undefined && (
                  <button
                    type="button"
                    className="sx-add-button sx-create-in-chat"
                    aria-label={t('Create in chat', '在会话中创建')}
                    disabled={savingCustom}
                    onClick={() => {
                      onClose();
                      onCreateInChatCustomDomain();
                    }}
                  >
                    <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
                    {t('Create in chat', '在会话中创建')}
                  </button>
                )}
                <button type="button" disabled={savingCustom} onClick={() => setCustomOpen(false)}>{t('Cancel', '取消')}</button>
                <button type="button" className="primary" disabled={savingCustom} aria-busy={savingCustom} onClick={saveCustom}>
                  <BusyContent busy={savingCustom}>{t('Save', '保存')}</BusyContent>
                </button>
              </div>
            </ModalShell>
          )}
          {/* 二次确认（刷新链接/停止/开关）：刷新=链接/二维码立即失效需重扫；
              停止=手机端断开离线；custom-on/off=命名隧道启用开关切换（切完自动刷新连接） */}
          {confirmAsk !== null && (
            <ModalShell
              title={
                confirmAsk === 'regen'
                  ? t('Refresh link', '刷新链接')
                  : confirmAsk === 'stop'
                    ? t('Stop remote access', '停止远程访问')
                    : confirmAsk === 'custom-on'
                      ? t('Enable custom domain', '启用自定义域名')
                      : t('Disable custom domain', '停用自定义域名')
              }
              onClose={() => { if (!confirmBusy) setConfirmAsk(null); }}
              modifier="sx-turn-confirm"
            >
              <div className="sx-turn-confirm-body">
              <p className="sx-provider-warn" role="alert">
                {confirmAsk === 'regen'
                  ? t('Refreshing invalidates the current link and QR code immediately — the phone must scan again. Continue?', '刷新后，当前链接与二维码将立即失效，手机需要重新扫码。确定继续？')
                  : confirmAsk === 'stop'
                    ? t('Stopping disconnects the phone and remote control goes offline until you turn it on again. Continue?', '停止后手机将断开连接，远程控制离线，直到重新开启。确定停止？')
                    : confirmAsk === 'custom-on'
                      ? (state.status === 'off'
                        ? t('Your custom domain will be used the next time you enable remote access. Continue?', '启用后，下次开启远程访问将使用你的固定域名。确定启用？')
                        : t('The link will switch to your custom domain (the QR code changes and the phone must scan again). Continue?', '启用后链接将切换为你的固定域名（二维码变更，手机需重新扫码）。确定启用？'))
                      : (state.status === 'off'
                        ? t('Disabling falls back to the temporary link the next time you enable remote access. The saved config is kept. Continue?', '停用后，下次开启远程访问将回到临时链接。已保存的配置保留。确定停用？')
                        : t('Disabling falls back to the temporary link (the QR code changes and the phone must scan again). The saved config is kept. Continue?', '停用后回到临时链接（二维码变更，手机需重新扫码）。已保存的配置保留。确定停用？'))}
              </p>
              </div>
              <div className="sx-turn-confirm-actions">
                <button type="button" disabled={confirmBusy} onClick={() => setConfirmAsk(null)}>{t('Cancel', '取消')}</button>
                <button
                  type="button"
                  className={confirmAsk === 'stop' ? 'sx-danger-solid' : 'primary'}
                  disabled={confirmBusy}
                  aria-busy={confirmBusy}
                  onClick={() => runConfirm(confirmAsk)}
                >
                  <BusyContent busy={confirmBusy}>
                    {confirmAsk === 'regen'
                      ? t('Refresh', '刷新')
                      : confirmAsk === 'stop'
                        ? t('Confirm stop', '确认停止')
                        : confirmAsk === 'custom-on'
                          ? t('Enable', '启用')
                          : t('Disable', '停用')}
                  </BusyContent>
                </button>
              </div>
            </ModalShell>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
