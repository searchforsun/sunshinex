import type { CSSProperties } from 'react';

/** 全局运行中/加载中指示器单点：外形由根节点 data-spinner 选择（缺省转圈环由 .run-spinner 自身渲染），
 *  其余档位共用同一份 SVG 字形并由 CSS 按档显隐——切换预设零重挂、全站同步换形。 */
export function RunSpinner(props: {
  readonly className?: string;
  readonly size?: number;
  readonly label?: string;
  readonly role?: 'status';
}): JSX.Element {
  const { className, size, label, role } = props;
  const style: CSSProperties | undefined = size === undefined ? undefined : { width: size, height: size };
  return (
    <span
      className={className === undefined ? 'run-spinner' : `run-spinner ${className}`}
      style={style}
      role={role}
      aria-label={label}
      aria-hidden={label === undefined && role === undefined ? 'true' : undefined}
    >
      <svg className="run-spinner-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        {/* 星环：轨道 + 中心星核 + 公转卫星（开机画面行星意象） */}
        <g className="sp-orbit">
          <circle className="sp-orbit-track" cx="12" cy="12" r="8.4" />
          <circle className="sp-orbit-core" cx="12" cy="12" r="2.1" />
          <g className="sp-orbit-arm">
            <circle className="sp-orbit-sat" cx="12" cy="2.9" r="2.6" />
          </g>
        </g>
        {/* 日芒：中心核 + 长短交替八芒，整轮旋转 */}
        <g className="sp-sunburst">
          <g className="sp-sun-rays">
            <line x1="12" y1="6.4" x2="12" y2="1.8" />
            <line x1="16.1" y1="9.7" x2="19.4" y2="6.4" />
            <line x1="17.6" y1="12" x2="22.2" y2="12" />
            <line x1="16.1" y1="14.3" x2="19.4" y2="17.6" />
            <line x1="12" y1="17.6" x2="12" y2="22.2" />
            <line x1="7.9" y1="14.3" x2="4.6" y2="17.6" />
            <line x1="6.4" y1="12" x2="1.8" y2="12" />
            <line x1="7.9" y1="9.7" x2="4.6" y2="6.4" />
          </g>
          <circle className="sp-sun-core" cx="12" cy="12" r="2.6" />
        </g>
        {/* 脉动：星核呼吸 + 扩散光环 */}
        <g className="sp-pulse">
          <circle className="sp-pulse-halo" cx="12" cy="12" r="8.8" />
          <circle className="sp-pulse-core" cx="12" cy="12" r="3.6" />
        </g>
        {/* 流光：长尾淡弧 + 圆头亮弧，同组旋转 */}
        <g className="sp-comet">
          <circle className="sp-comet-track" cx="12" cy="12" r="8.3" />
          <g className="sp-comet-arm">
            <circle className="sp-comet-tail" cx="12" cy="12" r="8.3" />
            <circle className="sp-comet-head" cx="12" cy="12" r="8.3" />
          </g>
        </g>
        {/* 声波：五根圆角竖条错相起伏 */}
        <g className="sp-wave">
          <rect x="1.3" y="5" width="2.6" height="14" rx="1.3" />
          <rect x="6" y="5" width="2.6" height="14" rx="1.3" />
          <rect x="10.7" y="5" width="2.6" height="14" rx="1.3" />
          <rect x="15.4" y="5" width="2.6" height="14" rx="1.3" />
          <rect x="20.1" y="5" width="2.6" height="14" rx="1.3" />
        </g>
        {/* 三点：错相起伏的呼吸圆点 */}
        <g className="sp-dots">
          <circle cx="4.2" cy="12" r="2.5" />
          <circle cx="12" cy="12" r="2.5" />
          <circle cx="19.8" cy="12" r="2.5" />
        </g>
        {/* 扫描：轨道内往返滑行的亮条（开机进度条意象） */}
        <g className="sp-scan">
          <rect className="sp-scan-track" x="2" y="10.4" width="20" height="3.2" rx="1.6" />
          <rect className="sp-scan-bar" x="2" y="10.4" width="6" height="3.2" rx="1.6" />
        </g>
        {/* 弹跳：单点起落并挤压变形 */}
        <g className="sp-bounce">
          <circle className="sp-bounce-dot" cx="12" cy="12" r="4.2" />
        </g>
        {/* 双星：两颗星点对向公转 */}
        <g className="sp-binary">
          <g className="sp-binary-arm">
            <circle className="sp-binary-a" cx="12" cy="3.8" r="2.9" />
            <circle className="sp-binary-b" cx="12" cy="20.2" r="2.9" />
          </g>
        </g>
      </svg>
    </span>
  );
}
