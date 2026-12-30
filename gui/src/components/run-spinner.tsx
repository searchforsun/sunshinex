import { useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { readSpinnerPreset, subscribeSpinnerPreset } from '../spinner-preset';
import type { SpinnerPreset } from '../spinner-preset';

/** 全局运行中/加载中指示器单点：根 data-spinner 或自身 preset 指定外形，缺省转圈环由 .run-spinner 自身渲染。
 *  其余档位共用同一份 SVG 字形并由 CSS 按自身 data-spinner 显隐；切换预设全站同拍换形、零重挂。 */

const ORBIT_PATH_A = 'M21.6 12 A9.6 4.4 0 1 1 2.4 12 A9.6 4.4 0 1 1 21.6 12';
const ORBIT_PATH_B = 'M20 12 A8 3 0 1 0 4 12 A8 3 0 1 0 20 12';
const BINARY_PATH = 'M21 12 A9 4.6 0 1 1 3 12 A9 4.6 0 1 1 21 12';

const SUN_OUTER = Array.from({ length: 12 }, (_, i) => ({ angle: i * 30, short: i % 2 === 1 }));
const SUN_INNER = Array.from({ length: 8 }, (_, i) => i * 45 + 22.5);

/** 星系旋臂：两条 4 点对数式旋臂（外缘分点大、内缘点小），整组旋转 + 错相呼吸 */
const GALAXY_DOTS: ReadonlyArray<{ x: number; y: number; r: number; delay: number }> = [
  { x: 18.65, y: 5.35, r: 2.0, delay: 0 },
  { x: 19.47, y: 11.35, r: 1.75, delay: -0.25 },
  { x: 16.59, y: 15.21, r: 1.5, delay: -0.5 },
  { x: 12.96, y: 15.57, r: 1.25, delay: -0.75 },
  { x: 5.35, y: 18.65, r: 2.0, delay: -0.15 },
  { x: 4.53, y: 12.65, r: 1.75, delay: -0.4 },
  { x: 7.41, y: 8.79, r: 1.5, delay: -0.65 },
  { x: 11.04, y: 8.43, r: 1.25, delay: -0.9 },
];

/** 双星：两颗主星 + 拖尾光点沿同一椭圆反向半周相位差公转 */
const BINARY_PARTS: ReadonlyArray<{ cls: string; r: number; begin: string }> = [
  { cls: 'sp-binary-star', r: 2.3, begin: '0s' },
  { cls: 'sp-binary-tail', r: 1.15, begin: '-0.22s' },
  { cls: 'sp-binary-tail dim', r: 0.75, begin: '-0.4s' },
  { cls: 'sp-binary-star dim', r: 1.9, begin: '-1.2s' },
  { cls: 'sp-binary-tail', r: 1.05, begin: '-1.42s' },
  { cls: 'sp-binary-tail dim', r: 0.7, begin: '-1.6s' },
];

const MORPH_CIRCLE = 'M12 3.4C16.75 3.4 20.6 7.25 20.6 12C20.6 16.75 16.75 20.6 12 20.6C7.25 20.6 3.4 16.75 3.4 12C3.4 7.25 7.25 3.4 12 3.4Z';
const MORPH_SQUARE = 'M12 3.4C18.2 3.4 20.6 5.8 20.6 12C20.6 18.2 18.2 20.6 12 20.6C5.8 20.6 3.4 18.2 3.4 12C3.4 5.8 5.8 3.4 12 3.4Z';
const MORPH_STAR = 'M12 2.4C12.9 8.2 15.8 11.1 21.6 12C15.8 12.9 12.9 15.8 12 21.6C11.1 15.8 8.2 12.9 2.4 12C8.2 11.1 11.1 8.2 12 2.4Z';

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
        {/* 星环：双椭圆轨道 + 核心呼吸 + 两颗卫星公转 */}
        <g className="sp-orbit">
          <g transform="rotate(-28 12 12)">
            <ellipse className="sp-orbit-ring" cx="12" cy="12" rx="9.6" ry="4.4" />
            <circle className="sp-orbit-sat" r="2.2">
              <animateMotion dur="2.8s" repeatCount="indefinite" path={ORBIT_PATH_A} />
            </circle>
          </g>
          <g transform="rotate(34 12 12)">
            <ellipse className="sp-orbit-ring dashed" cx="12" cy="12" rx="8" ry="3" />
            <circle className="sp-orbit-sat small" r="1.65">
              <animateMotion dur="2s" begin="-0.8s" repeatCount="indefinite" path={ORBIT_PATH_B} />
            </circle>
          </g>
          <circle className="sp-orbit-glow" cx="12" cy="12" r="5.2" />
          <circle className="sp-orbit-core" cx="12" cy="12" r="2.3" />
        </g>
        {/* 日芒：内外双层长短芒反向旋转 + 核心脉动 */}
        <g className="sp-sunburst">
          <g className="sp-sun-outer">
            {SUN_OUTER.map((ray) => (
              <line key={ray.angle} x1="12" y1={ray.short ? 2.1 : 1.5} x2="12" y2="4.7" transform={`rotate(${ray.angle} 12 12)`} />
            ))}
          </g>
          <g className="sp-sun-inner">
            {SUN_INNER.map((angle) => (
              <line key={angle} x1="12" y1="5.6" x2="12" y2="7.4" transform={`rotate(${angle} 12 12)`} />
            ))}
          </g>
          <circle className="sp-sun-core" cx="12" cy="12" r="2.3" />
        </g>
        {/* 涟漪：三重声呐环错相扩散 + 核心呼吸 */}
        <g className="sp-pulse">
          <circle className="sp-pulse-ring" cx="12" cy="12" r="9.3" />
          <circle className="sp-pulse-ring d2" cx="12" cy="12" r="9.3" />
          <circle className="sp-pulse-ring d3" cx="12" cy="12" r="9.3" />
          <circle className="sp-pulse-core" cx="12" cy="12" r="2.5" />
        </g>
        {/* 流光：双彗星（长/中尾分级）反向错速绕行 */}
        <g className="sp-comet">
          <circle className="sp-comet-orbit" cx="12" cy="12" r="8.8" />
          <g className="sp-comet-arm a">
            <path className="sp-comet-tail" d="M12 3.2 A8.8 8.8 0 0 0 3.73 15.01" />
            <path className="sp-comet-tail mid" d="M12 3.2 A8.8 8.8 0 0 0 4.79 6.95" />
            <circle className="sp-comet-head" cx="12" cy="3.2" r="2.25" />
          </g>
          <g className="sp-comet-arm b">
            <path className="sp-comet-tail" d="M12 6 A6 6 0 0 0 6.09 13.04" />
            <path className="sp-comet-tail mid" d="M12 6 A6 6 0 0 0 7.25 8.3" />
            <circle className="sp-comet-head small" cx="12" cy="6" r="1.65" />
          </g>
        </g>
        {/* 极光：三条流动光带（底纹细线 + 游走亮段） */}
        <g className="sp-aurora">
          <path className="sp-aurora-base" d="M2 8.2C5 4.2 8 12 12 8.2S19 4.2 22 8.2" />
          <path className="sp-aurora-base" d="M2 12C5 8 8 16 12 12S19 8 22 12" />
          <path className="sp-aurora-base" d="M2 15.8C5 11.8 8 19.8 12 15.8S19 11.8 22 15.8" />
          <path className="sp-aurora-flow l1" d="M2 8.2C5 4.2 8 12 12 8.2S19 4.2 22 8.2" />
          <path className="sp-aurora-flow l2" d="M2 12C5 8 8 16 12 12S19 8 22 12" />
          <path className="sp-aurora-flow l3" d="M2 15.8C5 11.8 8 19.8 12 15.8S19 11.8 22 15.8" />
        </g>
        {/* 星系：双旋臂光点公转 + 错相呼吸 + 核心脉动 */}
        <g className="sp-galaxy">
          <g className="sp-galaxy-arms">
            {GALAXY_DOTS.map((dot) => (
              <circle key={`${dot.x}:${dot.y}`} className="sp-galaxy-dot" cx={dot.x} cy={dot.y} r={dot.r} style={{ animationDelay: `${dot.delay}s` }} />
            ))}
          </g>
          <circle className="sp-galaxy-core" cx="12" cy="12" r="2.5" />
        </g>
        {/* 星变：圆/圆角方/四芒星路径连续形变 */}
        <g className="sp-morph">
          <path className="sp-morph-shape" d={MORPH_CIRCLE}>
            <animate
              attributeName="d"
              dur="3.2s"
              repeatCount="indefinite"
              calcMode="spline"
              values={`${MORPH_CIRCLE};${MORPH_SQUARE};${MORPH_STAR};${MORPH_SQUARE};${MORPH_CIRCLE}`}
              keyTimes="0;0.24;0.5;0.76;1"
              keySplines="0.42 0 0.58 1;0.42 0 0.58 1;0.42 0 0.58 1;0.42 0 0.58 1"
            />
          </path>
        </g>
        {/* 双星：椭圆对向双星 + 拖尾光点 */}
        <g className="sp-binary">
          <g transform="rotate(-24 12 12)">
            <ellipse className="sp-binary-orbit" cx="12" cy="12" rx="9" ry="4.6" />
            {BINARY_PARTS.map((part) => (
              <circle key={`${part.cls}:${part.begin}`} className={part.cls} r={part.r}>
                <animateMotion dur="2.4s" begin={part.begin} repeatCount="indefinite" path={BINARY_PATH} />
              </circle>
            ))}
          </g>
        </g>
        {/* 三点：弹性起伏 + 缩放呼吸 */}
        <g className="sp-dots">
          <circle cx="4.4" cy="12" r="2.5" />
          <circle cx="12" cy="12" r="2.5" />
          <circle cx="19.6" cy="12" r="2.5" />
        </g>
        {/* 声波：五根圆角竖条错相起伏 */}
        <g className="sp-wave">
          <rect x="1" y="5" width="2.8" height="14" rx="1.4" />
          <rect x="5.8" y="5" width="2.8" height="14" rx="1.4" />
          <rect x="10.6" y="5" width="2.8" height="14" rx="1.4" />
          <rect x="15.4" y="5" width="2.8" height="14" rx="1.4" />
          <rect x="20.2" y="5" width="2.8" height="14" rx="1.4" />
        </g>
        {/* 雷达：同心环 + 旋转扇扫臂 + 目标回波点 */}
        <g className="sp-radar">
          <circle className="sp-radar-ring" cx="12" cy="12" r="9.2" />
          <circle className="sp-radar-ring inner" cx="12" cy="12" r="4.8" />
          <g className="sp-radar-arm">
            <path className="sp-radar-wedge" d="M12 12 L12 2.8 A9.2 9.2 0 0 0 4.03 7.4 Z" />
            <line className="sp-radar-beam" x1="12" y1="12" x2="12" y2="2.8" />
          </g>
          <circle className="sp-radar-blip" cx="17" cy="8.6" r="1.5" />
          <circle className="sp-radar-core" cx="12" cy="12" r="2" />
        </g>
      </svg>
    </span>
  );
}
