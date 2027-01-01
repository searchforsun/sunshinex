import { useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { readSpinnerPreset, subscribeSpinnerPreset } from '../spinner-preset';
import type { SpinnerPreset } from '../spinner-preset';

/** 任务运行中指示器单点：根 data-spinner 或自身 preset 指定外形，缺省转圈环由 .run-spinner 自身渲染。
 *  其余档位共用同一份 SVG 字形并由 CSS 按自身 data-spinner 显隐；普通按钮/占位加载传 preset="ring" 或走 Loader2。 */

const TRAIL_PATH = 'M21.6 12 A9.6 6.2 0 1 1 2.4 12 A9.6 6.2 0 1 1 21.6 12';

const TRAIL_TIPS: ReadonlyArray<{ cls: string; r: number; begin: string; opacity: number }> = [
  { cls: 'sp-trail-glow', r: 5.0, begin: '0s', opacity: 0.16 },
  { cls: 'sp-trail-head', r: 2.6, begin: '0s', opacity: 1 },
  { cls: 'sp-trail-tail', r: 2.0, begin: '-1.91s', opacity: 0.65 },
  { cls: 'sp-trail-tail', r: 1.65, begin: '-1.82s', opacity: 0.5 },
  { cls: 'sp-trail-tail', r: 1.35, begin: '-1.73s', opacity: 0.36 },
  { cls: 'sp-trail-tail', r: 1.1, begin: '-1.64s', opacity: 0.25 },
  { cls: 'sp-trail-tail', r: 0.85, begin: '-1.55s', opacity: 0.15 },
  { cls: 'sp-trail-tail', r: 0.55, begin: '-1.46s', opacity: 0.05 },
];

function polarPoint(deg: number, radius: number): { x: number; y: number } {
  const a = (deg * Math.PI) / 180;
  return { x: 12 + Math.cos(a) * radius, y: 12 + Math.sin(a) * radius };
}

const TRI_STARTS = [-90, 90] as const;
const triVertices = (start: number): ReadonlyArray<{ x: number; y: number }> => [0, 120, 240].map((k) => polarPoint(start + k, 9.4));
const triPoints = (start: number): string => [...triVertices(start)].map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
const HEX_UP = triPoints(TRI_STARTS[0]);
const HEX_DOWN = triPoints(TRI_STARTS[1]);
const HEX_UP_VERTICES = triVertices(TRI_STARTS[0]);
const HEX_DOWN_VERTICES = triVertices(TRI_STARTS[1]);
const HEX_SPARKS = [0, 60, 120, 180, 240, 300].map((deg, i) => ({ ...polarPoint(deg, 5.6), delay: `${-(i * 0.2)}s` }));

const MATRIX_DOTS = Array.from({ length: 16 }, (_, i) => {
  const row = Math.floor(i / 4);
  const col = i % 4;
  return {
    x: 4.2 + col * 5.2,
    y: 4.2 + row * 5.2,
    delay: `${-(row * 0.15 + col * 0.025)}s`,
  };
});

const PARTICLE_DOTS: ReadonlyArray<{ x: number; y: number; r: number; delay: string }> = [
  ...[0, 45, 90, 135, 180, 225, 270, 315].map((deg, i) => {
    const p = polarPoint(deg, 9.6);
    const sizes = [2.4, 1.9, 2.2, 1.7, 2.3, 1.95, 2.4, 1.7];
    return { ...p, r: sizes[i]!, delay: `${-(i * 0.17)}s` };
  }),
  ...[22.5, 112.5, 202.5, 292.5].map((deg, i) => {
    const p = polarPoint(deg, 7.1);
    return { ...p, r: 1.9, delay: `${-(0.5 + i * 0.33)}s` };
  }),
];

function spiralPath(): string {
  const pts: string[] = [];
  for (let i = 0; i <= 72; i++) {
    const t = i / 72;
    const angle = -Math.PI / 2 + t * Math.PI * 2 * 2.35;
    const r = 1.2 + 9.4 * t;
    pts.push(`${i === 0 ? 'M' : 'L'}${(12 + Math.cos(angle) * r).toFixed(2)} ${(12 + Math.sin(angle) * r).toFixed(2)}`);
  }
  return pts.join('');
}
const SPIRAL_PATH = spiralPath();

/** 产品标志（72 栅格，与 welcome-logo / gen-shell-icon 同源几何：椭圆 rx19 ry11 + 四段弧 + 核心点）：
 *  三种以上形态以同构三次贝塞尔逐段有机过渡：标志弧环 → 旋涡臂 → 四芒射线 → 近闭轨道环。 */
const LOGO_C = 36;
function logoCubic(p0: { x: number; y: number }, c1: { x: number; y: number }, c2: { x: number; y: number }, p1: { x: number; y: number }): string {
  const f = (n: number): string => n.toFixed(2);
  return `M${f(p0.x)} ${f(p0.y)}C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(p1.x)} ${f(p1.y)}`;
}
function logoEllipseArc(alphaDeg: number, halfDeg: number): string {
  const rx = 19;
  const ry = 11;
  const t1 = ((alphaDeg - halfDeg) * Math.PI) / 180;
  const t2 = ((alphaDeg + halfDeg) * Math.PI) / 180;
  const k = (4 / 3) * Math.tan((t2 - t1) / 4);
  const p1 = { x: LOGO_C + rx * Math.cos(t1), y: LOGO_C + ry * Math.sin(t1) };
  const p2 = { x: LOGO_C + rx * Math.cos(t2), y: LOGO_C + ry * Math.sin(t2) };
  const d1 = { x: -rx * Math.sin(t1), y: ry * Math.cos(t1) };
  const d2 = { x: -rx * Math.sin(t2), y: ry * Math.cos(t2) };
  return logoCubic(p1, { x: p1.x + k * d1.x, y: p1.y + k * d1.y }, { x: p2.x - k * d2.x, y: p2.y - k * d2.y }, p2);
}
function logoSpiral(alphaDeg: number, r0: number, r1: number, a0: number, a1: number): string {
  const t0 = ((alphaDeg + a0) * Math.PI) / 180;
  const t1 = ((alphaDeg + a1) * Math.PI) / 180;
  const dr = r1 - r0;
  const dth = t1 - t0;
  const p0 = { x: LOGO_C + r0 * Math.cos(t0), y: LOGO_C + r0 * Math.sin(t0) };
  const p1 = { x: LOGO_C + r1 * Math.cos(t1), y: LOGO_C + r1 * Math.sin(t1) };
  const d0 = { x: Math.cos(t0) * dr - Math.sin(t0) * r0 * dth, y: Math.sin(t0) * dr + Math.cos(t0) * r0 * dth };
  const d1 = { x: Math.cos(t1) * dr - Math.sin(t1) * r1 * dth, y: Math.sin(t1) * dr + Math.cos(t1) * r1 * dth };
  return logoCubic(p0, { x: p0.x + d0.x / 3, y: p0.y + d0.y / 3 }, { x: p1.x - d1.x / 3, y: p1.y - d1.y / 3 }, p1);
}
const LOGO_ANGLES = [0, 90, 180, 270];
const LOGO_FORMS = {
  mark: LOGO_ANGLES.map((a) => logoEllipseArc(a, 32)),
  vortex: LOGO_ANGLES.map((a) => logoSpiral(a, 5.4, 17.6, 65, -55)),
  rays: LOGO_ANGLES.map((a) => logoSpiral(a, 4.8, 18.4, -18, 18)),
  orbit: LOGO_ANGLES.map((a) => logoEllipseArc(a, 44)),
};
const LOGO_VALUES = (i: number): string =>
  `${LOGO_FORMS.mark[i]};${LOGO_FORMS.mark[i]};${LOGO_FORMS.vortex[i]};${LOGO_FORMS.vortex[i]};${LOGO_FORMS.rays[i]};${LOGO_FORMS.rays[i]};${LOGO_FORMS.orbit[i]};${LOGO_FORMS.orbit[i]};${LOGO_FORMS.mark[i]}`;
const LOGO_KEY_TIMES = '0;0.08;0.28;0.36;0.56;0.64;0.84;0.92;1';
const LOGO_KEY_SPLINES = '0 0 1 1;0.42 0 0.58 1;0 0 1 1;0.42 0 0.58 1;0 0 1 1;0.42 0 0.58 1;0 0 1 1;0.42 0 0.58 1';

export function RunSpinner(props: {
  readonly className?: string;
  readonly size?: number;
  readonly label?: string;
  readonly role?: 'status';
  /** 指定档位（设置页方格样张用）：不传则跟随当前全局预设 */
  readonly preset?: SpinnerPreset;
}): JSX.Element {
  const { className, size, label, role, preset } = props;
  const active = useSyncExternalStore(subscribeSpinnerPreset, readSpinnerPreset, readSpinnerPreset);
  const shown = preset ?? active;
  const style: CSSProperties | undefined = size === undefined ? undefined : { width: size, height: size };
  return (
    <span
      className={className === undefined ? 'run-spinner' : `run-spinner ${className}`}
      style={style}
      data-spinner={shown}
      role={role}
      aria-label={label}
      aria-hidden={label === undefined && role === undefined ? 'true' : undefined}
    >
      <svg className="run-spinner-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        {/* 双环对旋：内外缺口弧反向公转 */}
        <g className="sp-dualring">
          <circle className="sp-dual-glow" cx="12" cy="12" r="10" />
          <circle className="sp-dual-ring outer" cx="12" cy="12" r="10" pathLength={100} />
          <circle className="sp-dual-ring inner" cx="12" cy="12" r="6.2" pathLength={100} />
        </g>
        {/* 环形流光：高光沿环奔跑，三段渐隐拖尾 */}
        <g className="sp-streak">
          <circle className="sp-streak-ring" cx="12" cy="12" r="9.6" />
          <g className="sp-streak-arm">
            <path className="sp-streak-tail" d="M2.55 13.67 A9.6 9.6 0 0 1 4.14 6.49" />
            <path className="sp-streak-mid" d="M4.14 6.49 A9.6 9.6 0 0 1 10.33 2.55" />
            <path className="sp-streak-glow" d="M10.33 2.55 A9.6 9.6 0 0 1 17.51 4.14" />
            <path className="sp-streak-head" d="M10.33 2.55 A9.6 9.6 0 0 1 17.51 4.14" />
          </g>
        </g>
        {/* 线框球：经线 rx 收缩膨胀模拟 3D 旋转，纬线分层 */}
        <g className="sp-globe" transform="rotate(-16 12 12)">
          <circle className="sp-globe-halo" cx="12" cy="12" r="10" />
          <circle className="sp-globe-ring" cx="12" cy="12" r="10" />
          <ellipse className="sp-globe-lat" cx="12" cy="12" rx="10" ry="2.8" />
          <ellipse className="sp-globe-lat soft" cx="12" cy="7.4" rx="8.2" ry="1.9" />
          <ellipse className="sp-globe-lat soft" cx="12" cy="16.6" rx="8.2" ry="1.9" />
          {[0, -0.53, -1.07].map((begin, i) => (
            <ellipse key={begin} className={`sp-globe-mer${i === 0 ? ' bright' : ''}`} cx="12" cy="12" ry="10" rx="10">
              <animate
                attributeName="rx"
                values="10;0;10;0;10"
                dur="3.2s"
                begin={`${begin}s`}
                repeatCount="indefinite"
                calcMode="spline"
                keyTimes="0;0.25;0.5;0.75;1"
                keySplines="0.42 0 0.58 1;0.42 0 0.58 1;0.42 0 0.58 1;0.42 0 0.58 1"
              />
            </ellipse>
          ))}
          <circle className="sp-globe-pole" cx="12" cy="2" r="1.15" />
          <circle className="sp-globe-pole" cx="12" cy="22" r="1.15" />
        </g>
        {/* 能量脉冲环：双臂呼吸 + 双涟漪外扩 + 核心脉动 */}
        <g className="sp-pulse">
          <circle className="sp-pulse-halo" cx="12" cy="12" r="9.8" />
          <circle className="sp-pulse-ring" cx="12" cy="12" r="9.8" />
          <circle className="sp-pulse-ripple" cx="12" cy="12" r="9.8" />
          <circle className="sp-pulse-ripple d2" cx="12" cy="12" r="9.8" />
          <circle className="sp-pulse-inner" cx="12" cy="12" r="6.1" />
          <circle className="sp-pulse-core" cx="12" cy="12" r="2.5" />
        </g>
        {/* 粒子吸附：微粒由外向心聚拢、到心消散重生 */}
        <g className="sp-particles">
          <circle className="sp-particles-orbit" cx="12" cy="12" r="9.9" />
          {PARTICLE_DOTS.map((p, i) => (
            <circle key={i} className="sp-particle" cx={p.x.toFixed(2)} cy={p.y.toFixed(2)} r={p.r} style={{ animationDelay: p.delay }} />
          ))}
          <circle className="sp-particles-core" cx="12" cy="12" r="1.5" />
        </g>
        {/* 晶格点阵：4×4 点阵按行扫描点亮、错相位闪烁 */}
        <g className="sp-matrix">
          {MATRIX_DOTS.map((p, i) => (
            <circle key={i} className="sp-matrix-dot" cx={p.x} cy={p.y} r="1.85" style={{ animationDelay: p.delay }} />
          ))}
        </g>
        {/* 双三角叠加：正反三角反向旋转 + 交点脉冲高光 */}
        <g className="sp-hexagram">
          <g className="sp-hex-up">
            <polygon points={HEX_UP} />
            {HEX_UP_VERTICES.map((p, i) => <circle key={i} className="sp-hex-node" cx={p.x.toFixed(2)} cy={p.y.toFixed(2)} r="1.15" />)}
          </g>
          <g className="sp-hex-down">
            <polygon points={HEX_DOWN} />
            {HEX_DOWN_VERTICES.map((p, i) => <circle key={i} className="sp-hex-node dim" cx={p.x.toFixed(2)} cy={p.y.toFixed(2)} r="1.15" />)}
          </g>
          {HEX_SPARKS.map((p, i) => (
            <circle key={i} className="sp-hex-spark" cx={p.x.toFixed(2)} cy={p.y.toFixed(2)} r="1.25" style={{ animationDelay: p.delay }} />
          ))}
          <circle className="sp-hex-core" cx="12" cy="12" r="1.85" />
        </g>
        {/* 数据流螺旋：短划螺旋从中心向外流动 */}
        <g className="sp-spiral">
          <path className="sp-spiral-base" d={SPIRAL_PATH} pathLength={100} />
          <path className="sp-spiral-flow" d={SPIRAL_PATH} pathLength={100} />
          <path className="sp-spiral-flow s2" d={SPIRAL_PATH} pathLength={100} />
          <circle className="sp-spiral-core" cx="12" cy="12" r="1.8" />
        </g>
        {/* 极光拖尾：光点沿倾斜椭圆公转，多段光粒渐隐成弯曲光带 */}
        <g className="sp-trail" transform="rotate(-24 12 12)">
          <ellipse className="sp-trail-orbit" cx="12" cy="12" rx="9.6" ry="6.2" />
          {TRAIL_TIPS.map((part, i) => (
            <circle key={i} className={part.cls} r={part.r} opacity={part.opacity}>
              <animateMotion dur="2s" begin={part.begin} repeatCount="indefinite" path={TRAIL_PATH} />
            </circle>
          ))}
        </g>
        {/* 陀螺仪三轴环：三组倾斜椭圆异速旋转 + 核心呼吸 */}
        <g className="sp-gyro">
          <circle className="sp-gyro-halo" cx="12" cy="12" r="5.2" />
          <g transform="rotate(0 12 12)">
            <g className="sp-gyro-spin a"><ellipse cx="12" cy="12" rx="10.4" ry="4.8" /></g>
          </g>
          <g transform="rotate(60 12 12)">
            <g className="sp-gyro-spin b"><ellipse cx="12" cy="12" rx="10.4" ry="4.8" /></g>
          </g>
          <g transform="rotate(120 12 12)">
            <g className="sp-gyro-spin c"><ellipse cx="12" cy="12" rx="10.4" ry="4.8" /></g>
          </g>
          <circle className="sp-gyro-core" cx="12" cy="12" r="2.4" />
        </g>
        {/* 产品图标动态：Sunx 轨道弧环标志，四形态有机变换（标志 → 旋涡 → 四芒 → 轨道） */}
        <g className="sp-sunx">
          <g className="sp-sunx-logo">
            <g className="sp-sunx-breathe">
              <g transform="translate(12 12) scale(0.6) translate(-36 -36)">
                <g transform="rotate(-15 36 36)">
                  {LOGO_ANGLES.map((_, i) => (
                    <path key={i} className="sp-sunx-arc" d={LOGO_FORMS.mark[i]}>
                      <animate
                        attributeName="d"
                        dur="7.2s"
                        repeatCount="indefinite"
                        calcMode="spline"
                        values={LOGO_VALUES(i)}
                        keyTimes={LOGO_KEY_TIMES}
                        keySplines={LOGO_KEY_SPLINES}
                      />
                    </path>
                  ))}
                  <circle className="sp-sunx-core" cx="36" cy="36" r="4.9" />
                </g>
              </g>
            </g>
          </g>
        </g>
      </svg>
    </span>
  );
}
