import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 开机画面星环锯齿回归锚：倾斜椭圆细弧直接走 SVG 在 1x 屏会出阶梯毛刺——
 * 弧线改 4× 超采样离屏 canvas 高质量降采样（核心/卫星仍走 SVG 动画），不再用 CSS 缩放+blur 预滤。
 */
const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');

describe('开机画面星环渲染(4x 超采样 canvas)', () => {
  it('星环弧线由离屏 canvas 绘制并高质量降采样到 84*dpr 画布', () => {
    expect(html).toContain('class="boot-arcs"');
    expect(html).toContain('new Path2D(ringPaths[i])');
    expect(html).toContain("oc.imageSmoothingQuality = 'high'");
    expect(html).toContain('arcs.width = outSize; arcs.height = outSize;');
    expect(html).toContain('Math.round(css * dpr)');
    // 弧路径只保留在 canvas 绘制脚本里(不再由 SVG 细线直接栅格化)
    expect(html.match(/M52\.11 30\.17/g)?.length).toBe(1);
    expect(html).not.toContain('filter: blur(0.4px)');
    expect(html).not.toContain('transform: scale(0.5)');
  });

  it('核心呼吸与卫星公转仍走 SVG 矢量动画', () => {
    expect(html).toContain('class="boot-orbit"');
    expect(html).toContain('class="boot-core"');
    expect(html).toContain('<animateMotion');
  });
});
