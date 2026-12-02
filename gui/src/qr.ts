/**
 * 二维码渲染单点（D121 批5：qrcode/uqr 双依赖收敛 uqr——零依赖纯 JS，零 canvas 面）：
 * encode() 模块阵 → 白底静区 2 模块的 SVG path 形（dark module M..h1v1h-1z，crispEdges）。
 * 两消费形态：ChannelQuickCreate 直用 qrSvgOf 出内联 <svg>；MobileExposeDialog 走
 * qrSvgDataUrl 出 <img src=data:image/svg+xml>（img 白底内衬走既有 css）。
 */
import { encode } from 'uqr';

/** SVG path 形（viewBox 边长 + dark 模块 path；白底=rect 由消费面自出，静区 2 模块含在 size 内） */
export interface QrSvg {
  readonly size: number;
  readonly path: string;
}

export function qrSvgOf(text: string): QrSvg {
  const qr = encode(text);
  const margin = 2;
  const size = qr.size + margin * 2;
  let path = '';
  for (let y = 0; y < qr.data.length; y++) {
    for (let x = 0; x < qr.data[y]!.length; x++) {
      if (qr.data[y]![x] === true) path += `M${x + margin},${y + margin}h1v1h-1z`;
    }
  }
  return { size, path };
}

/** svg → data URL（img src 形；encodeURIComponent 防 data URL 解析歧义） */
export function qrSvgDataUrl(text: string): string {
  const { size, path } = qrSvgOf(text);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shapeRendering="crispEdges"><rect x="0" y="0" width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#111"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
