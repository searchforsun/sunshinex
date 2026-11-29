import { useEffect, useState } from 'react';
import { toDataURL } from 'qrcode';
import { t } from '../../i18n';
import { ErrorBanner, ModalShell } from '../../settings/components';
import { useCopyFeedback } from '../../use-copy-feedback';

/**
 * MobileExposeDialog——手机远程访问弹窗（远程暴露 Task 5，纯呈现件）：
 * 状态机/fetch/WS 订阅全留宿主（Task 6 App 装配，GET /expose/status + POST enable/disable/
 * token/refresh + ExposeFrame WS 快照），本组件只按 `state.status` 分支渲染六态：
 *   off（说明+开启远程访问）/ downloading（下载进度行——进度文本由宿主放 `error` 字段直显）/
 *   starting（启动中 spinner 文案）/ running（链接 `{url}/c?tk={token}` 文本+复制+二维码+
 *   刷新链接+关闭隧道）/ failed（error 告警条+重试=onEnable）；`urlChanged` 为真时 running 态
 *   顶部加「链接已变更，请重新扫码」警示条（二维码随新 link 在 useEffect 重绘，天然新码）。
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

/** 二维码边长（px，宽高属性钉死——零新 CSS 下自然尺寸可控） */
const QR_SIZE = 180;

export function MobileExposeDialog(props: {
  readonly open: boolean;
  readonly state: ExposeViewState;
  /** running 时由宿主从 status 快照外窥或 refresh 响应带出；缺席时 running 显等待行 */
  readonly token: string | undefined;
  /** 链接已变更（隧道 URL 换发）——running 态顶部提示重新扫码 */
  readonly urlChanged?: boolean;
  readonly onClose: () => void;
  readonly onEnable: () => void;
  readonly onDisable: () => void;
  readonly onRefresh: () => void;
}): JSX.Element | null {
  const { open, state, token, urlChanged, onClose, onEnable, onDisable, onRefresh } = props;
  const [qr, setQr] = useState('');
  const { status: copied, copy } = useCopyFeedback();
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
    <ModalShell title={t('Remote access', '远程访问')} onClose={onClose} backdropClose={false} modifier="sx-mobile-expose">
      <div className="sx-editor-modal-body">
        <div className="sx-editor-modal-fields">
          {urlChanged === true && link !== undefined && (
            <ErrorBanner text={t('Link changed — scan the new QR code.', '链接已变更，请重新扫码。')} />
          )}
          {state.status === 'off' && (
            <p className="sx-agent-desc">
              {t(
                'Expose this workspace over a one-off public tunnel, then chat from your phone browser.',
                '通过一次性公共隧道把本工作区暴露到外网，即可在手机浏览器远程对话。',
              )}
            </p>
          )}
          {state.status === 'downloading' && (
            <p className="sx-agent-desc" role="status">
              {state.error ?? t('Downloading runtime…', '正在下载运行时…')}
            </p>
          )}
          {state.status === 'starting' && (
            <p className="sx-agent-desc" role="status">
              <span className="run-spinner" aria-hidden="true" />
              {t('Starting tunnel…', '正在启动隧道…')}
            </p>
          )}
          {state.status === 'failed' && (
            <ErrorBanner text={state.error ?? t('Tunnel failed to start.', '隧道启动失败。')} />
          )}
          {state.status === 'running' && link === undefined && (
            <p className="sx-agent-desc" role="status">
              {t('Waiting for the tunnel address…', '等待隧道地址…')}
            </p>
          )}
          {state.status === 'running' && link !== undefined && (
            <>
              <p className="sx-agent-desc">
                {t('Scan with your phone, or open the link there:', '用手机扫码，或在手机上打开此链接：')}
              </p>
              <p>
                <code>{link}</code>{' '}
                <button type="button" onClick={() => copy(link)}>
                  {copied === 'ok' ? t('Copied', '已复制') : t('Copy link', '复制链接')}
                </button>
              </p>
              {qr === '' ? (
                <p className="sx-agent-desc" role="status">
                  {t('Generating QR code…', '二维码生成中…')}
                </p>
              ) : (
                <img src={qr} alt={t('Remote access QR code', '远程访问二维码')} width={QR_SIZE} height={QR_SIZE} />
              )}
            </>
          )}
        </div>
        {(state.status === 'off' || state.status === 'failed' || state.status === 'running') && (
          <div className="sx-card-actions sx-editor-modal-actions">
            {state.status === 'off' && (
              <button type="button" className="primary" onClick={onEnable}>
                {t('Enable remote access', '开启远程访问')}
              </button>
            )}
            {state.status === 'failed' && (
              <button type="button" className="primary" onClick={onEnable}>
                {t('Retry', '重试')}
              </button>
            )}
            {state.status === 'running' && (
              <>
                <button type="button" onClick={onRefresh}>
                  {t('Refresh link', '刷新链接')}
                </button>
                <button type="button" onClick={onDisable}>
                  {t('Close tunnel', '关闭隧道')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
