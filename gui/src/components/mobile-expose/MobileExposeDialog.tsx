import { useEffect, useState } from 'react';
import { CircleAlert, Feather, MessagesSquare, QrCode, RotateCw, Send, Smartphone } from 'lucide-react';
import { toDataURL } from 'qrcode';
import { t } from '../../i18n';
import { ModalShell } from '../../settings/components';
import { ChannelsPane } from '../../settings/ChannelsPane';
import type { ChannelsPaneConn } from '../../settings/ChannelsPane';
import { useCopyFeedback } from '../../use-copy-feedback';

/**
 * MobileExposeDialog——手机远程访问弹窗（远程暴露 Task 5，纯呈现件）：
 * 状态机/fetch/WS 订阅全留宿主（Task 6 App 装配，GET /expose/status + POST enable/disable +
 * ExposeFrame WS 快照），本组件只按 `state.status` 分支渲染六态：
 *   off（说明+开启远程访问）/ downloading（下载进度行——进度文本由宿主放 `error` 字段直显）/
 *   starting（启动中 spinner 文案）/ running（链接 `{url}/c?tk={token}` 文本+复制+二维码+
 *   重新生成链接+关闭隧道）/ failed（error 告警条+重试=onEnable）。
 * 「重新生成链接」（2026-11-29 反馈轮③）=onEnable：serve enable 重生语义（kill 旧隧道+轮换
 * token+重 spawn——新 URL 上线旧链接旧 cookie 全下线）；旧「刷新」（token/refresh 端点）退役出
 * gui 面（serve API 保留不动）。旧 `urlChanged` prop 一并退役（反馈轮②④：手机档入口自隐后弹窗
 * 在手机不可达，「链接已变更」提示改走 App 宿主 phone banner——弹窗只剩桌面档，URL 变更在桌面
 * 无此提示语义）。
 * 壳面走 ModalShell 组合（D96 单点；EditorModal=ModalShell+form Save/Cancel 尾栏，本弹窗
 * 无表单提交语义且各态动作不同，故取同壳免 form——backdropClose=false 同 EditorModal 全族
 * 「编辑性弹窗不点外关」纪律；关闭统一右上 ×，避免与「关闭隧道」 accessible name 相撞）。
 * 样式零新依赖：sx-editor-modal-body/-fields/-actions 既有令牌直用（actions 按钮组靠右、
 * primary 实心同语言）；二维码 qrcode.toDataURL(dataURL) 异步绘（promise 落定 setQr，卸载/
 * link 换代即废），img 尺寸钉 180×180。字符串一律渲染期 t(en,zh)（G14.213 设置面 i18n 纪律）。
 */
export interface ExposeViewState {
  readonly status: 'off' | 'downloading' | 'starting' | 'running' | 'failed';
  /** running 态隧道公网地址（trycloudflare URL，宿主从 status 快照/WS 帧带出） */
  readonly url?: string;
  /** failed 态失败原因；downloading 态复用为下载进度文本（宿主喂什么显什么） */
  readonly error?: string;
}

/** 二维码边长（px，宽高属性钉死；白底面板内居中——参考稿 C 端形态） */
const QR_SIZE = 240;

export function MobileExposeDialog(props: {
  readonly open: boolean;
  readonly state: ExposeViewState;
  /** running 时由宿主从 status 快照外窥或 refresh 响应带出；缺席时 running 显等待行 */
  readonly token: string | undefined;
  /** 聊天通道列连接面（反馈轮 2026-11-30「通道移到远程控制处」）：在座=双列（右列嵌 ChannelsPane
   *  完整通道面）；缺席=旧单列扫码面（旧测试装配/降级） */
  readonly channelsConn?: ChannelsPaneConn;
  readonly onClose: () => void;
  readonly onEnable: () => void;
  readonly onDisable: () => void;
}): JSX.Element | null {
  const { open, state, token, channelsConn, onClose, onEnable, onDisable } = props;
  const [qr, setQr] = useState('');
  const { status: copied, copy } = useCopyFeedback();
  /** 快捷创建入口（反馈轮 2026-11-30）：飞书=扫码 quick；Telegram=预选 manual——seq 单调递增
   *  不归零（消费后保持末值：重击同钮/换钮 seq 都严格递增，pane 按 seq 去重必放行新指令）。
   *  置 null 仅用于测试装配缺省 */
  const [autoCreate, setAutoCreate] = useState<{ kind: 'feishu-quick' | 'telegram-manual'; seq: number } | null>(null);
  /** 扫码链接：仅 open 且 running 且 url/token 齐备时成形——关着不空转 toDataURL */
  const link =
    open && state.status === 'running' && state.url !== undefined && token !== undefined
      ? `${state.url}/c?tk=${token}`
      : undefined;
  /** 二维码重绘单点：link 变化（URL 或 token 换发）即重跑 toDataURL；失败静默回空占位 */
  useEffect(() => {
    if (link === undefined) {
      setQr('');
      return;
    }
    let alive = true;
    toDataURL(link).then(
      (dataUrl) => {
        if (alive) setQr(dataUrl);
      },
      () => {
        if (alive) setQr('');
      },
    );
    return () => {
      alive = false;
    };
  }, [link]);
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
        {/* 双列（反馈轮 2026-11-30「左手机扫码/右聊天通道」）：channelsConn 缺席（旧测试装配/连接面
            不支持）时退化为单列扫码面，布局类不挂 */}
        <div className={`sx-expose-cols${channelsConn !== undefined ? ' two' : ''}`}>
          <div className="sx-expose-scan">
              {channelsConn !== undefined && (
                <h4 className="sx-expose-col-title">
                  <QrCode size={15} strokeWidth={1.75} aria-hidden="true" />
                  {t('Phone scan', '手机扫码')}
                </h4>
              )}
              {/* 恒显一行描述(反馈轮 2026-11-30「左右两侧可以对齐」):挂在卡面直属,与右列简介同款式同节奏 */}
              <p className="sx-provider-hint">
                {t('Open a one-off public tunnel, then scan to chat from your phone.', '开启一次性公网隧道，手机扫码即可远程对话。')}
              </p>
              <div className="sx-editor-modal-fields">
              {/* C 端状态面(反馈轮 2026-11-30「中间居中显示报错/大 loading」):失败=大警示图标+主文案
                  「加载失败，请重试。」+小字技术细节+圆形重试图标钮,全部居中一体(无底部按钮分区域);
                  downloading/starting=大 loading 居中+状态一行 */}
              {(state.status === 'downloading' || state.status === 'starting') && (
                <div className="sx-expose-center" role="status">
                  <span className="run-spinner sx-expose-big-spinner" aria-hidden="true" />
                  <p className="sx-expose-center-title">
                    {state.status === 'downloading'
                      ? t('Preparing the tunnel…', '正在准备隧道…')
                      : t('Starting tunnel…', '正在启动隧道…')}
                  </p>
                  {state.status === 'downloading' && state.error !== undefined && state.error !== '' && (
                    <p className="sx-expose-center-detail">{state.error}</p>
                  )}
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
              {state.status === 'running' && link === undefined && (
                <p className="sx-agent-desc" role="status">
                  {t('Waiting for the tunnel address…', '等待隧道地址…')}
                </p>
              )}
              {/* C 端运行态(反馈轮 2026-11-30 参考稿):状态卡在上(运行中+停止),辅助行(复制/重新生成,
                  原始链接不再露出),二维码大图居中在下 */}
              {state.status === 'running' && (
                <div className="sx-expose-status-card">
                  <div className="sx-expose-status-row">
                    <span className="sx-expose-status-name">{t('Tunnel running', '隧道运行中')}</span>
                    <span className="sx-api-dot present" aria-hidden="true" />
                    <button type="button" className="sx-expose-stop" onClick={onDisable}>
                      {t('Stop', '停止')}
                    </button>
                  </div>
                  <p className="sx-expose-status-desc">
                    {t('Your phone can scan to control this workspace.', '手机扫码即可远程控制当前工作区。')}
                  </p>
                </div>
              )}
              {state.status === 'running' && link !== undefined && (
                <div className="sx-expose-alt-row">
                  <span className="sx-expose-alt-text">{t("Can't scan? Open the link on your phone.", '无法扫码？可在手机上打开链接。')}</span>
                  <button type="button" onClick={() => copy(link)}>
                    {copied === 'ok' ? t('Copied', '已复制') : t('Copy link', '复制链接')}
                  </button>
                  <button type="button" onClick={onEnable}>
                    {t('Regenerate link', '重新生成链接')}
                  </button>
                </div>
              )}
              {state.status === 'running' && (
                <div className="sx-expose-qr-wrap">
                  {qr === '' ? (
                    <p className="sx-agent-desc" role="status">
                      {t('Generating QR code…', '二维码生成中…')}
                    </p>
                  ) : (
                    <img src={qr} alt={t('Remote access QR code', '远程访问二维码')} width={QR_SIZE} height={QR_SIZE} />
                  )}
                </div>
              )}
            </div>
            {state.status === 'off' && (
              <div className="sx-card-actions sx-editor-modal-actions">
                <button type="button" className="primary" onClick={onEnable}>
                  {t('Enable remote access', '开启远程访问')}
                </button>
              </div>
            )}
          </div>
          {/* 右列=聊天通道（反馈轮 2026-11-30「通道移到远程控制处」）：ChannelsPane 原件整嵌入
              （列表/增改/健康轮询/toast 全在件内，零逻辑复制）；快建入口两钮经 autoOpen 触发
              （飞书=扫码快速创建；Telegram=预选好的自主创建表单） */}
          {channelsConn !== undefined && (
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
                  <button type="button" className="feishu" onClick={() => setAutoCreate((v) => ({ kind: 'feishu-quick', seq: (v?.seq ?? 0) + 1 }))}>
                    <Feather size={15} strokeWidth={1.75} aria-hidden="true" />
                    {t('Create Feishu bot channel', '创建飞书机器人通道')}
                  </button>
                  <button type="button" className="telegram" onClick={() => setAutoCreate((v) => ({ kind: 'telegram-manual', seq: (v?.seq ?? 0) + 1 }))}>
                    <Send size={15} strokeWidth={1.75} aria-hidden="true" />
                    {t('Create Telegram bot channel', '创建Telegram机器人通道')}
                  </button>
                </div>
              </div>
              <div className="sx-expose-channels-body">
                <ChannelsPane conn={channelsConn} autoOpen={autoCreate} variant="embedded" />
              </div>
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
