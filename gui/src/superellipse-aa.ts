/**
 * 低 DPR 桌面浏览器超椭圆 9-slice 预抗锯齿引擎（2026-12-01 方案 2）：
 *
 * 根因：Chromium Skia GPU 后端（Graphite 4x MSAA / Ganesh 8x MSAA）对非正圆
 * `corner-shape: superellipse(1.5)` 路径无解析抗锯齿着色器，1x/1.5x 桌面屏会出现 25% 档位
 * 阶梯毛刺与 1px 细边框串珠。
 *
 * 分工：
 * - 新版 Electron 桌面壳（window.sunshinexWindow.cpuRaster === true）已通过主进程
 *   `disable-gpu-rasterization` 全站走 CPU Skia 256 级解析抗锯齿，本模块只打标
 *   `html[data-cpu-raster='1']`（用于撤除发送钮旧 0.45px blur 羽化），不生成贴图。
 * - 高分屏（手机 2x/3x、Retina 屏，等效缩放 `dpr * zoom >= 2`）物理采样已足够，零开销退出。
 * - 低 DPR 外部桌面浏览器（Chrome / Edge 等）与未重装旧壳：利用 `superellipse(1.5)` 八向对称
 *   解析几何，在 CPU 侧用 8×8 边界超采样生成 2× 分辨率九宫格 PNG（92×92，单次计算 < 3ms），
 *   通过 CSS 变量 `--se-*` 驱动 `border-image` / `-webkit-mask-box-image`，零布局偏移且保留
 *   ClearType 亚像素文字与 box-shadow。
 */

import { watchThemeChange } from './theme';
import { zoomScale } from './ui-zoom';

/** 与 app.css `corner-shape: superellipse(1.5)` 精确同源（指数 n = 2^1.5 ≈ 2.8284） */
export const SUPERELLIPSE_K = 1.5;
/** 与 app.css `--radius-sm/md/lg/xl/2xl/composer` 同源 */
export const CORNER_RADIUS_PX = 22;
/** 2× 位图倍率（corner slice = 44px，覆盖 1x / 1.25x / 1.5x 与矮按钮等比夹紧，永不放大发虚） */
export const SPRITE_SCALE = 2;
/** 边界像素每轴子采样数（8×8 = 64 子样本 / 2× 像素，等效每 CSS 像素 256 样本） */
const SUPERSAMPLE = 8;

export type Rgba = readonly [number, number, number, number];

export interface CoverageGrid {
  readonly size: number;
  readonly slice: number;
  /** 每像素落入外轮廓的覆盖率（0..255） */
  readonly outer: Uint8Array;
  /** 每像素落入 borderWidth 描边带的覆盖率（0..255，恒 <= outer） */
  readonly stroke: Uint8Array;
}

const SE_CSS_VARS = [
  '--se-mask-22',
  '--se-card-surface',
  '--se-card-elev',
  '--se-border',
  '--se-border-strong',
  '--se-border-accent',
  '--se-border-accent-soft',
  '--se-border-warn-soft',
  '--se-border-err-soft',
] as const;

let cachedGrid: CoverageGrid | null = null;
const spriteUrlCache = new Map<string, string>();
let colorCanvas: HTMLCanvasElement | null = null;

/** 预计算 PNG CRC32 查表（256 项，懒初始化） */
let crcTable: Uint32Array | null = null;
function getCrcTable(): Uint32Array {
  if (crcTable !== null) return crcTable;
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tbl[n] = c >>> 0;
  }
  crcTable = tbl;
  return tbl;
}

function crc32(buf: Uint8Array, start: number, len: number): number {
  const tbl = getCrcTable();
  let c = 0xffffffff;
  const end = start + len;
  for (let i = start; i < end; i++) c = tbl[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * 纯 JS 单块无压缩 PNG 编码器（RFC 1950/1951）：
 * 92×92 RGBA 原始扫描线仅 33,948 字节（< 65,535 单 DEFLATE 块上限），完全绕开
 * HTMLCanvasElement.getContext('2d') 在首帧冷启 Chromium GPU Canvas 管线的 ~390ms 同步卡顿。
 */
export function encodeRgbaPngDataUrl(width: number, height: number, rgba: Uint8ClampedArray): string {
  const rowBytes = width * 4;
  const rawLen = height * (rowBytes + 1);
  // 极简约束：单 stored DEFLATE 块上限 65535 字节（92×92 = 33948 远低于上限）
  if (rawLen > 65535) throw new Error(`superellipse-aa: rawLen ${rawLen} exceeds single DEFLATE block`);

  // zlib 流：2 字节头(0x78 0x01) + 5 字节 stored 块头 + rawLen 扫描线 + 4 字节 Adler-32
  const zlibLen = 2 + 5 + rawLen + 4;
  // 总 PNG 字节：8 签名 + (12+13) IHDR + (12+zlibLen) IDAT + 12 IEND
  const totalLen = 8 + 25 + 12 + zlibLen + 12;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  let p = 0;

  // PNG 魔数
  out.set([137, 80, 78, 71, 13, 10, 26, 10], p);
  p += 8;

  const writeChunk = (type: string, dataLen: number, writeBody: (offset: number) => void): void => {
    view.setUint32(p, dataLen, false);
    p += 4;
    const typeStart = p;
    out[p++] = type.charCodeAt(0);
    out[p++] = type.charCodeAt(1);
    out[p++] = type.charCodeAt(2);
    out[p++] = type.charCodeAt(3);
    writeBody(p);
    p += dataLen;
    view.setUint32(p, crc32(out, typeStart, 4 + dataLen), false);
    p += 4;
  };

  // IHDR: 8-bit RGBA (colorType = 6)
  writeChunk('IHDR', 13, (o) => {
    view.setUint32(o, width, false);
    view.setUint32(o + 4, height, false);
    out[o + 8] = 8;
    out[o + 9] = 6;
    out[o + 10] = 0;
    out[o + 11] = 0;
    out[o + 12] = 0;
  });

  // IDAT: zlib stored block + 同步计算 Adler-32
  writeChunk('IDAT', zlibLen, (o) => {
    let q = o;
    out[q++] = 0x78;
    out[q++] = 0x01;
    out[q++] = 0x01; // BFINAL=1, BTYPE=00 (stored)
    out[q++] = rawLen & 0xff;
    out[q++] = (rawLen >>> 8) & 0xff;
    const nlen = (~rawLen) & 0xffff;
    out[q++] = nlen & 0xff;
    out[q++] = (nlen >>> 8) & 0xff;

    let s1 = 1;
    let s2 = 0;
    for (let y = 0; y < height; y++) {
      out[q++] = 0; // filter type = None
      s1 += 0;
      s2 = (s2 + s1) % 65521;
      const srcOff = y * rowBytes;
      for (let x = 0; x < rowBytes; x++) {
        const b = rgba[srcOff + x]!;
        out[q++] = b;
        s1 += b;
        if (s1 >= 65521) s1 -= 65521;
        s2 += s1;
        if (s2 >= 65521) s2 -= 65521;
      }
    }
    view.setUint32(q, ((s2 << 16) | s1) >>> 0, false);
  });

  // IEND
  writeChunk('IEND', 0, () => {});

  // 分块转 binary string 再 btoa（避免超长参数触发 apply 栈溢）
  let bin = '';
  const CHUNK = 8192;
  for (let i = 0; i < out.length; i += CHUNK) {
    bin += String.fromCharCode(...out.subarray(i, Math.min(i + CHUNK, out.length)));
  }
  return `data:image/png;base64,${btoa(bin)}`;
}

/** 判定点 (x, y) 是否在左上角象限 [0, r]×[0, r] 内缩 inset 后的超椭圆轮廓内 */
function insideTopLeft(x: number, y: number, r: number, inset: number, n: number): boolean {
  if (x < inset || y < inset) return false;
  if (x >= r || y >= r) return true;
  const rr = r - inset;
  if (rr <= 0) return false;
  const dx = (r - x) / rr;
  const dy = (r - y) / rr;
  return dx ** n + dy ** n <= 1;
}

/**
 * 计算九宫格（中心 2 CSS px 拉伸带 + 四角 r CSS px）的几何覆盖网格。
 * 利用八向对称 + 仅对跨界像素超采样，单次计算约 ~70 个像素（< 0.5ms）。
 */
export function computeCoverageGrid(
  r: number = CORNER_RADIUS_PX,
  k: number = SUPERELLIPSE_K,
  borderWidth: number = 1,
  scale: number = SPRITE_SCALE,
): CoverageGrid {
  const n = 2 ** k;
  const slice = Math.round(r * scale);
  const center = Math.max(2, Math.round(2 * scale));
  const size = slice * 2 + center;
  const outer = new Uint8Array(size * size);
  const stroke = new Uint8Array(size * size);
  const tot = SUPERSAMPLE * SUPERSAMPLE;

  const setSym4 = (px: number, py: number, o: number, s: number): void => {
    const mx = size - 1 - px;
    const my = size - 1 - py;
    outer[py * size + px] = o;
    stroke[py * size + px] = s;
    outer[py * size + mx] = o;
    stroke[py * size + mx] = s;
    outer[my * size + px] = o;
    stroke[my * size + px] = s;
    outer[my * size + mx] = o;
    stroke[my * size + mx] = s;
  };

  // 1. 左上象限上三角 (py <= px < slice)，再对角镜像 + 四角镜像
  for (let py = 0; py < slice; py++) {
    const y0 = py / scale;
    const y1 = (py + 1) / scale;
    for (let px = py; px < slice; px++) {
      const x0 = px / scale;
      const x1 = (px + 1) / scale;
      let oVal: number;
      let sVal: number;
      if (!insideTopLeft(x1, y1, r, 0, n)) {
        oVal = 0;
        sVal = 0;
      } else if (insideTopLeft(x0, y0, r, borderWidth, n)) {
        oVal = 255;
        sVal = 0;
      } else {
        let oHits = 0;
        let sHits = 0;
        for (let sy = 0; sy < SUPERSAMPLE; sy++) {
          const y = (py + (sy + 0.5) / SUPERSAMPLE) / scale;
          for (let sx = 0; sx < SUPERSAMPLE; sx++) {
            const x = (px + (sx + 0.5) / SUPERSAMPLE) / scale;
            if (!insideTopLeft(x, y, r, 0, n)) continue;
            oHits++;
            if (borderWidth > 0 && !insideTopLeft(x, y, r, borderWidth, n)) sHits++;
          }
        }
        oVal = Math.round((oHits / tot) * 255);
        sVal = Math.round((sHits / tot) * 255);
      }
      setSym4(px, py, oVal, sVal);
      if (px !== py) setSym4(py, px, oVal, sVal);
    }
  }

  // 2. 上/下直边拉伸带（x ∈ [slice, slice + center)）与左/右直边拉伸带（y ∈ [slice, slice + center)）
  const bwPx = borderWidth * scale;
  for (let d = 0; d < slice; d++) {
    const sCov = Math.round(Math.max(0, Math.min(1, bwPx - d)) * 255);
    const md = size - 1 - d;
    for (let c = slice; c < slice + center; c++) {
      outer[d * size + c] = 255;
      stroke[d * size + c] = sCov;
      outer[md * size + c] = 255;
      stroke[md * size + c] = sCov;
      outer[c * size + d] = 255;
      stroke[c * size + d] = sCov;
      outer[c * size + md] = 255;
      stroke[c * size + md] = sCov;
    }
  }

  // 3. 中心纯填充区
  for (let py = slice; py < slice + center; py++) {
    for (let px = slice; px < slice + center; px++) {
      outer[py * size + px] = 255;
      stroke[py * size + px] = 0;
    }
  }

  return { size, slice, outer, stroke };
}

/** 将缓存覆盖网格着色写入 RGBA 字节缓冲（支持纯填充/纯描边/描边叠填充 Porter-Duff source-over） */
export function shadeCoverageGrid(
  grid: CoverageGrid,
  fill: Rgba | null,
  stroke: Rgba | null,
  out?: Uint8ClampedArray,
): Uint8ClampedArray {
  const len = grid.size * grid.size;
  const rgba = out ?? new Uint8ClampedArray(len * 4);
  if (out !== undefined) rgba.fill(0);

  const hasFill = fill !== null && fill[3] > 0;
  const hasStroke = stroke !== null && stroke[3] > 0;
  if (!hasFill && !hasStroke) return rgba;

  if (hasFill && !hasStroke) {
    const [fr, fg, fb, fa] = fill;
    for (let i = 0; i < len; i++) {
      const o = grid.outer[i]!;
      if (o === 0) continue;
      const idx = i * 4;
      rgba[idx] = fr;
      rgba[idx + 1] = fg;
      rgba[idx + 2] = fb;
      rgba[idx + 3] = Math.round(o * fa);
    }
    return rgba;
  }

  if (!hasFill && hasStroke) {
    const [sr, sg, sb, sa] = stroke;
    for (let i = 0; i < len; i++) {
      const s = grid.stroke[i]!;
      if (s === 0) continue;
      const idx = i * 4;
      rgba[idx] = sr;
      rgba[idx + 1] = sg;
      rgba[idx + 2] = sb;
      rgba[idx + 3] = Math.round(s * sa);
    }
    return rgba;
  }

  const [fr, fg, fb, fa] = fill!;
  const [sr, sg, sb, sa] = stroke!;
  const invSa = 1 - sa;
  const sOverA = sa + fa * invSa;
  const sOverR = sr * sa + fr * fa * invSa;
  const sOverG = sg * sa + fg * fa * invSa;
  const sOverB = sb * sa + fb * fa * invSa;
  const fPreR = fr * fa;
  const fPreG = fg * fa;
  const fPreB = fb * fa;

  for (let i = 0; i < len; i++) {
    const o = grid.outer[i]!;
    if (o === 0) continue;
    const s = grid.stroke[i]!;
    const f = o - s;
    const sf = s / 255;
    const ff = f / 255;
    const pa = sf * sOverA + ff * fa;
    if (pa <= 0) continue;
    const idx = i * 4;
    rgba[idx] = Math.round((sf * sOverR + ff * fPreR) / pa);
    rgba[idx + 1] = Math.round((sf * sOverG + ff * fPreG) / pa);
    rgba[idx + 2] = Math.round((sf * sOverB + ff * fPreB) / pa);
    rgba[idx + 3] = Math.round(pa * 255);
  }
  return rgba;
}

/** 判定当前环境是否已由 Electron 主进程接管 CPU 解析光栅化 */
export function hasShellCpuRaster(): boolean {
  return typeof window !== 'undefined' && window.sunshinexWindow?.cpuRaster === true;
}

/** 判定当前是否需要启用低 DPR 9-slice 预抗锯齿补偿 */
export function shouldEnableSuperellipseAA(dpr?: number, zoom?: number): boolean {
  if (hasShellCpuRaster()) return false;
  const d = dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const z = zoom ?? zoomScale();
  return d * z < 2;
}

/** 纯 JS 解析浏览器计算色串（rgb/rgba/color(srgb ...)），避免首帧触碰 Canvas 2D GPU 管线 */
export function parseComputedColor(computedColor: string): Rgba | null {
  const s = computedColor.trim();
  if (s === '' || s === 'transparent') return null;

  // rgb(r, g, b) / rgba(r, g, b, a) / rgb(r g b / a)
  const rgbM = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(s);
  if (rgbM !== null) {
    const r = Math.max(0, Math.min(255, Math.round(Number(rgbM[1]))));
    const g = Math.max(0, Math.min(255, Math.round(Number(rgbM[2]))));
    const b = Math.max(0, Math.min(255, Math.round(Number(rgbM[3]))));
    const rawA = rgbM[4] === undefined ? 1 : Number(rgbM[4]) / (rgbM[5] === '%' ? 100 : 1);
    const a = Math.max(0, Math.min(1, rawA));
    return a === 0 ? null : [r, g, b, a];
  }

  // color(srgb r g b) / color(srgb r g b / a)（Chromium 对 color-mix(in srgb, ...) 的标准计算输出）
  const srgbM = /^color\(\s*srgb\s+([-.\d]+)\s+([-.\d]+)\s+([-.\d]+)(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/i.exec(s);
  if (srgbM !== null) {
    const r = Math.max(0, Math.min(255, Math.round(Number(srgbM[1]) * 255)));
    const g = Math.max(0, Math.min(255, Math.round(Number(srgbM[2]) * 255)));
    const b = Math.max(0, Math.min(255, Math.round(Number(srgbM[3]) * 255)));
    const rawA = srgbM[4] === undefined ? 1 : Number(srgbM[4]) / (srgbM[5] === '%' ? 100 : 1);
    const a = Math.max(0, Math.min(1, rawA));
    return a === 0 ? null : [r, g, b, a];
  }

  // 兜底：非常规色域回退 1×1 Canvas 解析
  try {
    if (colorCanvas === null) {
      colorCanvas = document.createElement('canvas');
      colorCanvas.width = 1;
      colorCanvas.height = 1;
    }
    const ctx = colorCanvas.getContext('2d', { willReadFrequently: true });
    if (ctx === null) return null;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000000';
    ctx.fillStyle = s;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    if (d[3] === 0) return null;
    return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
  } catch {
    return null;
  }
}

function rgbaKey(c: Rgba | null): string {
  if (c === null) return 'none';
  return `${c[0]},${c[1]},${c[2]},${Math.round(c[3] * 255)}`;
}

/**
 * 为高对比实心按钮（--se-mask-22）生成感知 Gamma + 仅角部极轻高斯预滤的 Alpha 遮罩：
 * - 1x 屏下深黑钮叠纯白页经 sRGB Gamma 2.2 合成会把 50%–90% 覆盖像素压成近似纯黑，
 *   造成超椭圆浅斜坡视觉坍缩成硬断层；
 * - 仅在四角区域施加极轻可分离高斯预滤（亮色 σ=0.25px / 暗色 σ=0.22px，中心直边拉伸带严格不糊），
 *   并按主题极性做感知线性光 Gamma 校正（亮色 1-(1-c)^(1/1.8)，暗色 c^(1/1.35)），
 *   消除 1x 屏实心钮角部阶梯感同时保持上下左右直边 100% 锐利。
 */
export function buildSolidMaskRgba(grid: CoverageGrid, darkTheme: boolean): Uint8ClampedArray {
  const { size, slice, outer } = grid;
  const centerEnd = size - slice;
  const sigmaCss = darkTheme ? 0.22 : 0.25;
  const gamma = darkTheme ? 1.35 : 1.8;
  const sig = sigmaCss * SPRITE_SCALE;
  const rad = Math.ceil(sig * 2.5);
  const wts = new Float32Array(rad * 2 + 1);
  let wsum = 0;
  for (let i = -rad; i <= rad; i++) {
    const w = Math.exp(-(i * i) / (2 * sig * sig));
    wts[i + rad] = w;
    wsum += w;
  }
  for (let i = 0; i < wts.length; i++) wts[i] = wts[i]! / wsum;

  // 水平一维卷积（仅需在 0..size 范围计算）
  const tmp = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      let v = 0;
      for (let i = -rad; i <= rad; i++) {
        const xx = x + i < 0 ? 0 : x + i >= size ? size - 1 : x + i;
        v += (outer[row + xx]! / 255) * wts[i + rad]!;
      }
      tmp[row + x] = v;
    }
  }

  // 垂直一维卷积（中心直边带严格保持原始覆盖，零模糊）+ 主题极性 Gamma 校正
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const inStraightY = y >= slice && y < centerEnd;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const inStraight = inStraightY || (x >= slice && x < centerEnd);
      let c: number;
      if (inStraight) {
        c = outer[row + x]! / 255;
      } else {
        let v = 0;
        for (let i = -rad; i <= rad; i++) {
          const yy = y + i < 0 ? 0 : y + i >= size ? size - 1 : y + i;
          v += tmp[yy * size + x]! * wts[i + rad]!;
        }
        c = v < 0 ? 0 : v > 1 ? 1 : v;
      }
      if (c <= 0) continue;
      if (c < 1) {
        c = darkTheme ? c ** (1 / gamma) : 1 - (1 - c) ** (1 / gamma);
      }
      rgba[(row + x) * 4 + 3] = Math.round(c * 255);
    }
  }
  return rgba;
}

function encodeSolidMaskCssUrl(grid: CoverageGrid, darkTheme: boolean): string | null {
  const key = darkTheme ? 'mask|dark' : 'mask|light';
  const hit = spriteUrlCache.get(key);
  if (hit !== undefined) return hit;
  try {
    const rgba = buildSolidMaskRgba(grid, darkTheme);
    const dataUrl = encodeRgbaPngDataUrl(grid.size, grid.size, rgba);
    const cssUrl = `url("${dataUrl}")`;
    spriteUrlCache.set(key, cssUrl);
    return cssUrl;
  } catch {
    return null;
  }
}

function encodeSpriteCssUrl(grid: CoverageGrid, fill: Rgba | null, stroke: Rgba | null): string | null {
  const key = `${rgbaKey(fill)}|${rgbaKey(stroke)}`;
  const hit = spriteUrlCache.get(key);
  if (hit !== undefined) return hit;
  try {
    const rgba = shadeCoverageGrid(grid, fill, stroke);
    const dataUrl = encodeRgbaPngDataUrl(grid.size, grid.size, rgba);
    const cssUrl = `url("${dataUrl}")`;
    spriteUrlCache.set(key, cssUrl);
    return cssUrl;
  } catch {
    return null;
  }
}

function clearSuperellipseVars(root: HTMLElement): void {
  delete root.dataset.seAa;
  for (const v of SE_CSS_VARS) root.style.removeProperty(v);
}

/**
 * 同步当前主题/配色/DPR 下的超椭圆抗锯齿状态：
 * - Electron 启用 CPU 解析光栅化 → 写 `data-cpu-raster="1"` 并清 `data-se-aa`
 * - 高分屏（等效缩放 >= 2）→ 清 `data-se-aa`
 * - 低分屏浏览器/旧壳 → 生成并缓存 9-slice PNG 变量后写 `data-se-aa="1"`
 */
export function syncSuperellipseAA(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;

  if (hasShellCpuRaster()) {
    root.dataset.cpuRaster = '1';
    clearSuperellipseVars(root);
    return false;
  }
  delete root.dataset.cpuRaster;

  if (!shouldEnableSuperellipseAA()) {
    clearSuperellipseVars(root);
    return false;
  }

  // 样式表尚未落定时直接退出，防止探针回落到浏览器默认黑字色生成错误贴图
  const rootStyle = getComputedStyle(root);
  if (rootStyle.getPropertyValue('--surface').trim() === '' || rootStyle.getPropertyValue('--border').trim() === '') {
    clearSuperellipseVars(root);
    return false;
  }

  // 借助挂在 :root 的极小不可见探针一次性解析所有 var()/color-mix() 到计算色值
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;width:0;height:0;visibility:hidden;pointer-events:none;';
  root.appendChild(probe);
  const resolveExpr = (expr: string): Rgba | null => {
    probe.style.color = '';
    probe.style.color = expr;
    const computed = getComputedStyle(probe).color;
    return parseComputedColor(computed);
  };

  let surface: Rgba | null;
  let surfaceElevated: Rgba | null;
  let border: Rgba | null;
  let borderStrong: Rgba | null;
  let accent: Rgba | null;
  let accentSoft: Rgba | null;
  let warnSoft: Rgba | null;
  let errSoft: Rgba | null;
  try {
    surface = resolveExpr('var(--surface)');
    surfaceElevated = resolveExpr('var(--surface-elevated)');
    border = resolveExpr('var(--border)');
    borderStrong = resolveExpr('var(--border-strong)');
    accent = resolveExpr('var(--accent)');
    accentSoft = resolveExpr('color-mix(in srgb, var(--accent) 45%, var(--border))');
    warnSoft = resolveExpr('color-mix(in srgb, var(--warn) 45%, var(--border))');
    errSoft = resolveExpr('color-mix(in srgb, var(--err) 45%, var(--border))');
  } finally {
    probe.remove();
  }

  // Canvas 不可用（如 jsdom 无 canvas 实现）或样式表未就绪时安全退出，绝不把原生边框置透明
  if (surface === null || border === null) {
    clearSuperellipseVars(root);
    return false;
  }

  if (cachedGrid === null) cachedGrid = computeCoverageGrid();
  const grid = cachedGrid;
  const darkTheme = root.dataset.theme !== 'light';

  const entries: ReadonlyArray<readonly [(typeof SE_CSS_VARS)[number], string | null]> = [
    ['--se-mask-22', encodeSolidMaskCssUrl(grid, darkTheme)],
    ['--se-card-surface', encodeSpriteCssUrl(grid, surface, border)],
    ['--se-card-elev', encodeSpriteCssUrl(grid, surfaceElevated ?? surface, border)],
    ['--se-border', encodeSpriteCssUrl(grid, null, border)],
    ['--se-border-strong', encodeSpriteCssUrl(grid, null, borderStrong ?? border)],
    ['--se-border-accent', encodeSpriteCssUrl(grid, null, accent ?? border)],
    ['--se-border-accent-soft', encodeSpriteCssUrl(grid, null, accentSoft ?? accent ?? border)],
    ['--se-border-warn-soft', encodeSpriteCssUrl(grid, null, warnSoft ?? border)],
    ['--se-border-err-soft', encodeSpriteCssUrl(grid, null, errSoft ?? border)],
  ];

  if (entries.some(([, url]) => url === null)) {
    clearSuperellipseVars(root);
    return false;
  }

  for (const [name, url] of entries) {
    root.style.setProperty(name, url!);
  }
  root.dataset.seAa = '1';
  return true;
}

/** 安装全局监听器（主题/配色/界面缩放/跨屏 DPR 变更时自动重同步）；返回卸载函数 */
export function installSuperellipseAA(): () => void {
  syncSuperellipseAA();
  const unwatchTheme = watchThemeChange(() => {
    syncSuperellipseAA();
  });

  // 界面缩放（applyZoom 派发 resize）与跨屏拖动切换 DPR
  const onResize = (): void => {
    syncSuperellipseAA();
  };
  window.addEventListener('resize', onResize);

  // 首帧样式表加载兜底（生产分包 link CSS 可能晚于同步模块执行落定）
  const onLoad = (): void => {
    syncSuperellipseAA();
  };
  window.addEventListener('load', onLoad, { once: true });

  // 监听系统 DPR 跨屏切换（如笔记本拖到 1x 外接显示器不触发 resize 时也能立即重同步）
  let dprMq: MediaQueryList | null = null;
  let onDprChange: (() => void) | null = null;
  const watchDpr = (): void => {
    if (dprMq !== null && onDprChange !== null) dprMq.removeEventListener('change', onDprChange);
    if (typeof window.matchMedia !== 'function') return;
    const dpr = window.devicePixelRatio || 1;
    dprMq = window.matchMedia(`(resolution: ${dpr}dppx)`);
    onDprChange = (): void => {
      syncSuperellipseAA();
      watchDpr();
    };
    dprMq.addEventListener('change', onDprChange);
  };
  watchDpr();

  return () => {
    unwatchTheme();
    window.removeEventListener('resize', onResize);
    window.removeEventListener('load', onLoad);
    if (dprMq !== null && onDprChange !== null) dprMq.removeEventListener('change', onDprChange);
  };
}

/** 仅供测试重置模块级缓存 */
export function _resetSuperellipseAACacheForTest(): void {
  cachedGrid = null;
  spriteUrlCache.clear();
  colorCanvas = null;
}
