import { Check, CircleAlert, RotateCw } from 'lucide-react';
import { t } from '../../i18n';

/**
 * ExposeConnectGate——手机档连接过程页（反馈轮 2026-12-01 参考稿，纯呈现件）：
 * `?tk=` 进入序列与手机档断线重连共用的全屏门面，四步进度可视（连接中转服务 → 设备鉴权 →
 * 等待桌面端配对 → 同步工作区），步态由宿主单 prop 驱动：
 *   step=0..3 当前步（之前的步已过），status='active' 进行中（当前步 spinner，头部橙点呼吸）/
 *   'ready' 就绪（全步对勾，头部绿点，宿主短暂停留后收门）/ 'failed' 失败（当前步标红，头部
 *   红点+错误文案+重试钮——canRetry=false（链接已失效类，重试无意义）时不给钮，只留说明）。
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

export interface ExposeConnectGateProps {
  /** 当前步序号（0..3）；failed 时=失败步 */
  readonly step: 0 | 1 | 2 | 3;
  /** 'active' 进行中 / 'ready' 就绪（短暂停留后宿主收门）/ 'failed' 失败 */
  readonly status: 'active' | 'ready' | 'failed';
  /** failed 态 C 端错误文案（宿主铸好，直显） */
  readonly errorText?: string;
  /** failed 态是否给重试钮（链接已失效类不给——重试无意义，须桌面端重新生成后重扫） */
  readonly canRetry: boolean;
  readonly onRetry: () => void;
}

export function ExposeConnectGate(props: ExposeConnectGateProps): JSX.Element {
  const { step, status, errorText, canRetry, onRetry } = props;
  const labels = stepLabels();
  /** 头部标题/描述：ready 定稿；active 随步进；failed 主文案 */
  const title =
    status === 'ready'
      ? t('Connected.', '已连接，正在进入…')
      : status === 'failed'
        ? t('Connection failed', '连接失败')
        : step === 0
          ? t('Connecting…', '正在连接…')
          : step === 1
            ? t('Verifying device…', '正在验证设备…')
            : step === 2
              ? t('Paired. Loading workspace…', '已配对，正在加载工作区…')
              : t('Syncing workspace…', '正在同步工作区…');
  const desc =
    status === 'failed'
      ? ''
      : step >= 2 || status === 'ready'
        ? t('Link established. Syncing desktop workspace and tasks.', '连接已建立，正在同步桌面端工作区和任务。')
        : t('Establishing a one-off private link to this workspace.', '正在建立与本工作区的一次性专属连接。');
  return (
    <div className="sx-expose-gate" role={status === 'failed' ? 'alert' : 'status'}>
      <div className="sx-expose-gate-card">
        <div className="sx-expose-gate-head">
          <span className={`sx-expose-gate-dot ${status}`} aria-hidden="true" />
          <p className="sx-expose-gate-title">{title}</p>
        </div>
        {desc !== '' && <p className="sx-expose-gate-desc">{desc}</p>}
        <div className="sx-expose-gate-steps">
          {labels.map((label, i) => {
            const st: 'done' | 'active' | 'pending' | 'error' =
              status === 'failed' && i === step
                ? 'error'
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
                  {st === 'active' && <span className="run-spinner" />}
                  {st === 'error' && <CircleAlert size={14} strokeWidth={2} />}
                </span>
              </div>
            );
          })}
        </div>
        {status === 'failed' && errorText !== undefined && errorText !== '' && (
          <p className="sx-expose-gate-err">{errorText}</p>
        )}
        {status === 'failed' && canRetry && (
          <div className="sx-expose-gate-actions">
            <button type="button" className="primary" onClick={onRetry}>
              <RotateCw size={14} strokeWidth={2} aria-hidden="true" />
              {t('Reconnect', '重新连接')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
