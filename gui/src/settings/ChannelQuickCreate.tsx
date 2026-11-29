import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { encode as qrEncode } from 'uqr';
import { t } from '../i18n';
import type { QuickCreateBeginMsg, QuickCreatePollMsg } from '../connection-api';

/**
 * 飞书智能体应用「快速创建」扫码件（2026-11-29 用户裁定「可以选择快速创建/自主创建,默认快速
 * 创建;通过后直接使用」）:应用注册 Device Flow 的 GUI 面——
 *   begin(取 device_code/user_code/验证页链接) → 二维码渲染(白底卡,C 端观感) → 每 interval 秒
 *   经 daemon 无状态中继 poll → success 即把协议回传的 App ID/Secret 上抛宿主(自动落库+试连,
 *   零手输);denied/expired/error 显状态行+重试钮(attempt 自增重走 begin)。
 * 纯状态机件:轮询循环本组件自持(卸载/重试即废),宿主只接凭证回调。
 */
export interface ChannelQuickCreateConn {
  quickCreateBegin?(): Promise<QuickCreateBeginMsg>;
  quickCreatePoll?(deviceCode: string): Promise<QuickCreatePollMsg>;
}

type QcStatus = 'loading' | 'ready' | 'success' | 'denied' | 'expired' | 'error' | 'unsupported';

export function ChannelQuickCreate({ conn, onCredentials }: {
  readonly conn: ChannelQuickCreateConn;
  /** 扫码成功:协议回传凭证上抛(宿主 setForm + 自动保存——「通过后直接使用」) */
  readonly onCredentials: (appId: string, appSecret: string) => void;
}): JSX.Element {
  /** 重试代次(attempt 自增重走 begin;卸载/换代后旧轮询循环不再上抛) */
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<QcStatus>('loading');
  const [verifyUrl, setVerifyUrl] = useState('');
  const [beginError, setBeginError] = useState('');
  /** 上抛一次门:success 状态下重渲染不重复回调 */
  const deliveredRef = useRef(false);
  /** 已有二维码旗:刷新时不回落 loading(2026-11-29 用户裁定「刷新时会闪动,应该原地刷新」)——
   *  旧码原地保留,新 begin 返回即原地换 d,零卸载零闪动 */
  const hasQrRef = useRef(false);
  useEffect(() => {
    if (typeof conn.quickCreateBegin !== 'function' || typeof conn.quickCreatePoll !== 'function') {
      setStatus('unsupported');
      return;
    }
    let alive = true;
    if (!hasQrRef.current) setStatus('loading'); // 首开才显载入;刷新保留旧码原地替换
    setBeginError('');
    deliveredRef.current = false;
    (async (): Promise<void> => {
      try {
        const b = await conn.quickCreateBegin!();
        if (!alive) return;
        setVerifyUrl(b.verifyUrl);
        hasQrRef.current = true;
        setStatus('ready');
        // 轮询循环:先 poll 后 sleep(用户可能在 begin 前已扫完——首发即中;下限 1s 防抖);
        // expires 窗口内五态按协议归一收口
        const deadline = Date.now() + Math.max(60, b.expiresInSeconds) * 1000;
        for (;;) {
          if (Date.now() > deadline) {
            setStatus('expired');
            return;
          }
          const r = await conn.quickCreatePoll!(b.deviceCode);
          if (!alive) return;
          if (r.state === 'pending') {
            await new Promise((resolve) => setTimeout(resolve, Math.max(1, b.intervalSeconds) * 1000));
            if (!alive) return;
            continue;
          }
          if (r.state === 'success') {
            setStatus('success');
            if (!deliveredRef.current) {
              deliveredRef.current = true;
              onCredentials(r.appId, r.appSecret);
            }
            return;
          }
          setStatus(r.state === 'error' ? 'error' : r.state);
          if (r.state === 'error') setBeginError(r.message);
          return;
        }
      } catch (e) {
        if (!alive) return;
        setStatus('error');
        setBeginError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- attempt=重试代次单触发面;onCredentials 经 ref 稳定语义由宿主保证
  }, [attempt, conn]);

  /** uqr encode → SVG path(白底静区 2 模块;C 端观感,零 dangerouslySetInnerHTML) */
  const qr = verifyUrl !== '' ? qrEncode(verifyUrl) : null;
  const margin = 2;
  const size = (qr?.size ?? 0) + margin * 2;
  let path = '';
  if (qr !== null) {
    for (let y = 0; y < qr.data.length; y++) {
      for (let x = 0; x < qr.data[y]!.length; x++) {
        if (qr.data[y]![x] === true) path += `M${x + margin},${y + margin}h1v1h-1z`;
      }
    }
  }
  return (
    <div className="sx-qc" data-status={status}>
      {status === 'unsupported' && (
        <p className="sx-provider-hint">{t('Quick create is unavailable on this connection — use manual setup.', '当前连接不支持扫码创建，请使用「自主创建」。')}</p>
      )}
      {status === 'loading' && (
        // 2026-11-29 用户裁定「二维码不要闪动,前期 loading 显示 loading 图标就可以」:载入态只渲染
        // 转圈环(与正文 run-spinner 同语言),白卡随二维码首次就绪一次成形——不再卡→码两段重挂闪动
        <div className="sx-qc-loading" role="status" aria-label={t('Generating QR code…', '正在生成二维码…')}>
          <span className="run-spinner sx-qc-spinner" aria-hidden="true" />
        </div>
      )}
      {status === 'ready' && (
        <>
          <div className="sx-qc-card">
            <svg className="sx-qc-svg" role="img" aria-label={t('Feishu QR code', '飞书二维码')} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges">
              <rect x="0" y="0" width={size} height={size} fill="#fff" />
              <path d={path} fill="#111" />
            </svg>
          </div>
          {/* 主提示单行(2026-11-29 用户裁定「上面的说明去掉冗余描述」:副行与平台行注 retired);
              刷新钮常驻 ready 态(2026-11-29 用户裁定「二维码不支持刷新吗」)——重走 begin 换新码 */}
          <p className="sx-qc-step main">{t('Open Feishu and scan this code', '打开飞书，扫一扫')}</p>
          <button type="button" className="sx-qc-retry-btn" onClick={() => setAttempt((v) => v + 1)}>
            <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
            {t('Refresh QR code', '刷新二维码')}
          </button>
        </>
      )}
      {status === 'success' && (
        <div className="sx-qc-done" role="status">
          <CheckCircle2 size={20} strokeWidth={2} aria-hidden="true" />
          <span>{t('App created — connecting…', '应用已创建，正在连接…')}</span>
        </div>
      )}
      {(status === 'denied' || status === 'expired' || status === 'error') && (
        <div className="sx-qc-retry" role="alert">
          <span>
            {status === 'denied'
              ? t('Creation was cancelled', '已取消创建')
              : status === 'expired'
                ? t('QR code expired', '二维码已过期')
                : beginError !== '' ? beginError : t('Something went wrong', '出错了')}
          </span>
          <button
            type="button"
            className="sx-qc-retry-btn"
            onClick={() => setAttempt((v) => v + 1)}
          >
            <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
            {t('Try again', '重试')}
          </button>
        </div>
      )}
    </div>
  );
}
