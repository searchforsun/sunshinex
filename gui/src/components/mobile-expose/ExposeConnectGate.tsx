import { RunSpinner } from '../run-spinner';
import { AlertTriangle, Check, CircleAlert, Info, RotateCw } from 'lucide-react';
import { t } from '../../i18n';

/**
 * ExposeConnectGate——手机档连接过程页（参考稿，纯呈现件）：
 * `?tk=` 进入序列与手机档断线重连共用的全屏门面，四步进度可视（连接中转服务 → 设备鉴权 →
 * 等待桌面端配对 → 同步工作区），步态由宿主单 prop 驱动：
 *   step=0..3 当前步（之前的步已过），status='active' 进行中（当前步 spinner，头部橙点呼吸）/
 *   'ready' 就绪（全步对勾，头部绿点，宿主短暂停留后收门）/ 'failed' 停驻——**分态呈现**
 *   （「不要统一显示成连接失败，也不一定是红色，显示可以操作的提示和按钮」）：
 *   fail.tone 分三档——'error'（红：网络不可达等真失败）/ 'warn'（琥珀：其他设备已接管、链接已失效、
 *   桌面端超时、同步超时等可处置状态）/ 'info'（蓝：访问链接已更新等提示态）；fail.title/message
 *   为各态专属文案与操作建议；fail.action 驱动主按钮（exchange=重换票接管 / retry-tk=重试验证 /
 *   probe=探活重连 / resync=重新同步 / none=无主按钮）；可选 dismissLabel 供次操作（如同步超时「直接进入」）。
 * 状态机/fetch/WS 订阅全留宿主（App 门状态机），本组件零副作用零网络。
 * z-index 与 index.html #boot splash 同级（后入 DOM 恒在上）——手机进入期门面盖过通用 splash，
 * 「全部加载到位才显内容」语义由门面承接。样式族 sx-expose-gate-*（app.css），令牌全走既有
 * CSS 变量。字符串一律渲染期 t(en,zh)。
 */

/** 四步键面（步序号约定：0=连接中转服务 1=设备鉴权 2=等待桌面端配对 3=同步工作区）；标签渲染期
 *  t() 求值（§14 禁模块级冻结）——en/zh 对照表在此，组件内 stepLabels() 单点取 */
const STEP_KEYS = ['relay', 'auth', 'pair', 'sync'] as const;
const STEP_LABEL_EN = ['Connect to relay', 'Verify device', 'Wait for desktop pairing', 'Sync workspace'];
const STEP_LABEL_ZH = ['连接中转服务', '设备鉴权', '等待桌面端配对', '同步工作区'];
const stepLabels = (): string[] => STEP_KEYS.map((_, i) => t(STEP_LABEL_EN[i]!, STEP_LABEL_ZH[i]!));

/** 停驻/异常面形态（宿主铸好直显）：tone 决定色调（error=红 / warn=琥珀 / info=蓝），action 决定主按钮语义 */
export interface ExposeGateFailure {
  readonly title: string;
  readonly message: string;
  readonly tone: 'error' | 'warn' | 'info';
  readonly action: 'none' | 'probe' | 'exchange' | 'retry-tk' | 'resync';
  /** 主动作按钮文案（缺省「重新连接」） */
  readonly actionLabel?: string;
  /** 可选次动作文案（如同步超时「直接进入」；提供且宿主传 onDismiss 时渲染） */
  readonly dismissLabel?: string;
}

export interface ExposeConnectGateProps {
  /** 当前步序号（0..3）；failed 时=停驻步 */
  readonly step: 0 | 1 | 2 | 3;
  /** 'active' 进行中 / 'ready' 就绪（短暂停留后宿主收门）/ 'failed' 停驻（分态=fail） */
  readonly status: 'active' | 'ready' | 'failed';
  /** 进行中过渡提示（如点击「重新连接」到重载前的中间 loading 文案） */
  readonly hint?: string;
  /** failed 态形态（标题/文案/色调/动作钮语义） */
  readonly fail?: ExposeGateFailure;
  readonly onRetry: () => void;
  /** 可选次动作回调（收起门面直接进入） */
  readonly onDismiss?: () => void;
}

export function ExposeConnectGate(props: ExposeConnectGateProps): JSX.Element {
  const { step, status, hint, fail, onRetry, onDismiss } = props;
  const labels = stepLabels();
  const failed = status === 'failed';
  const tone = failed ? (fail?.tone ?? 'error') : 'error';
  const hasAction = failed && fail !== undefined && fail.action !== 'none';
  const hasDismiss = failed && fail?.dismissLabel !== undefined && fail.dismissLabel !== '' && onDismiss !== undefined;
  /** 头部标题/描述：ready 定稿；active 随步进；failed 用 fail.title（各态专属文案，非笼统「连接失败」） */
  const title =
    status === 'ready'
      ? t('Connected.', '已连接，正在进入...')
      : failed
        ? (fail?.title ?? t('Connection failed', '连接失败'))
        : step === 0
          ? t('Connecting...', '正在连接...')
          : step === 1
            ? t('Verifying device...', '正在验证设备...')
            : step === 2
              ? t('Paired. Loading workspace...', '已配对，正在加载工作区...')
              : t('Syncing workspace...', '正在同步工作区...');
  const desc =
    failed || status === 'ready'
      ? ''
      : step >= 2
        ? t('Link established. Syncing desktop workspace and tasks.', '连接已建立，正在同步桌面端工作区和任务。')
        : t('Establishing a one-off private link to this workspace.', '正在建立与本工作区的一次性专属连接。');
  return (
    <div className="sx-expose-gate" role={failed ? 'alert' : 'status'}>
      <div className="sx-expose-gate-card">
        <div className="sx-expose-gate-head">
          <span className={`sx-expose-gate-dot ${failed ? tone : status}`} aria-hidden="true" />
          <p className="sx-expose-gate-title">{title}</p>
        </div>
        {desc !== '' && <p className="sx-expose-gate-desc">{desc}</p>}
        <div className="sx-expose-gate-steps">
          {labels.map((label, i) => {
            const st: 'done' | 'active' | 'pending' | 'error' | 'warn' | 'info' =
              failed && i === step
                ? tone
                : i < step || status === 'ready'
                  ? 'done'
                  : i === step
                    ? 'active'
                    : 'pending';
            return (
              <div key={label} className={`sx-expose-gate-step ${st}`}>
                <span className="sx-expose-gate-step-index">{i + 1}.</span>
                <span className="sx-expose-gate-step-label">{label}</span>
                <span className="sx-expose-gate-step-state" aria-hidden="true">
                  {st === 'done' && <Check size={14} strokeWidth={2.25} />}
                  {st === 'active' && <RunSpinner preset="ring" />}
                  {st === 'warn' && <AlertTriangle size={14} strokeWidth={2} />}
                  {st === 'info' && <Info size={14} strokeWidth={2} />}
                  {st === 'error' && <CircleAlert size={14} strokeWidth={2} />}
                </span>
              </div>
            );
          })}
        </div>
        {status === 'active' && hint !== undefined && hint !== '' && (
          <p className="sx-expose-gate-busy">
            <RunSpinner preset="ring" />
            <span>{hint}</span>
          </p>
        )}
        {failed && fail !== undefined && fail.message !== '' && (
          <p className={`sx-expose-gate-err ${tone}`}>{fail.message}</p>
        )}
        {(hasAction || hasDismiss) && (
          <div className="sx-expose-gate-actions">
            {hasDismiss && (
              <button type="button" className="ghost" onClick={onDismiss}>
                {fail!.dismissLabel}
              </button>
            )}
            {hasAction && (
              <button type="button" className="primary" onClick={onRetry}>
                <RotateCw size={14} strokeWidth={2} aria-hidden="true" />
                {fail!.actionLabel ?? t('Reconnect', '重新连接')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
