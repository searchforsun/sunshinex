/** 思考强度档位(G14.14 共享):滑动块七档与 daemon effort 白名单(EFFORT_ORDER)一一对应。
 *  2026-12-14 用户裁定:全序七档上滑杆(minimal/xhigh 本就是兼容端点的适配档)——底部=none
 *  (reasoning_effort:"none",端点真关思考,不支持时适配器逐档回退) */
export const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
import type { CSSProperties } from 'react';
import { t } from './i18n';

/** 档位显示名（协议值恒发英文——daemon effort 白名单;此处只管显示面）。
 *  2026-12-14 用户裁定「关闭/最低/低/中/高/超高/最高,不要极简这类量词」 */
export const EFFORT_LABELS: Record<(typeof EFFORTS)[number], { en: string; zh: string }> = {
  none: { en: 'Off', zh: '关闭' },
  minimal: { en: 'Minimal', zh: '最低' },
  low: { en: 'Low', zh: '低' },
  medium: { en: 'Medium', zh: '中' },
  high: { en: 'High', zh: '高' },
  xhigh: { en: 'XHigh', zh: '超高' },
  max: { en: 'Max', zh: '最高' },
};

/** 档位显示名单点（滑杆刻度与强度徽标共用）：调用期求值 t()——语言热切换即生效;未知值回显原串 */
export function effortLabel(v: string): string {
  const pair = (EFFORT_LABELS as Partial<Record<string, { en: string; zh: string }>>)[v];
  return pair === undefined ? v : t(pair.en, pair.zh);
}

/** 思考强度滑动块(G14.14 共享):欢迎页/会话菜单同一渲染——原生 range + 当值/两端刻度。
 *  2026-10-23:--fill 内联填充比例,轨道/滑钮改显式主题变量绘制(原生 accent-color 的
 *  未填充段不受主题变量控制,亮色下发黑——用户实测病) */
export function EffortSlider({ value, onChange }: { value: string; onChange: (v: string) => void }): JSX.Element {
  const idx = Math.max(0, EFFORTS.indexOf(value as (typeof EFFORTS)[number]));
  const pct = Math.round((idx / (EFFORTS.length - 1)) * 100);
  return (
    <div className="effort-slider">
      <input
        type="range"
        min={0}
        max={EFFORTS.length - 1}
        step={1}
        aria-label="reasoning effort"
        value={idx}
        style={{ '--fill': `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(EFFORTS[Number(e.target.value)])}
      />
      <div className="effort-scale" aria-hidden="true">
        <span>{effortLabel(EFFORTS[0])}</span>
        <span className="effort-now">{effortLabel(EFFORTS[idx])}</span>
        <span>{effortLabel(EFFORTS[EFFORTS.length - 1])}</span>
      </div>
    </div>
  );
}

/** 强度徽标(pill 内的档位标识,G14.14:替代 · 分割——特殊样式标识思考强度) */
export function EffortChip({ effort }: { effort: string }): JSX.Element {
  return <span className="model-effort-chip">{effortLabel(effort)}</span>;
}
