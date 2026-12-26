import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import {
  CORNER_RADIUS_PX,
  SPRITE_SCALE,
  SUPERELLIPSE_K,
  _resetSuperellipseAACacheForTest,
  buildSolidMaskRgba,
  computeCoverageGrid,
  encodeRgbaPngDataUrl,
  parseComputedColor,
  shadeCoverageGrid,
  shouldEnableSuperellipseAA,
  syncSuperellipseAA,
} from './superellipse-aa';

describe('superellipse-aa 超椭圆抗锯齿方案 1+2', () => {
  const origDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  const origSunxWin = window.sunshinexWindow;

  beforeEach(() => {
    _resetSuperellipseAACacheForTest();
    document.documentElement.removeAttribute('style');
    delete document.documentElement.dataset.seAa;
    delete document.documentElement.dataset.cpuRaster;
    delete window.sunshinexWindow;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (origDpr !== undefined) Object.defineProperty(window, 'devicePixelRatio', origDpr);
    if (origSunxWin !== undefined) window.sunshinexWindow = origSunxWin;
    else delete window.sunshinexWindow;
  });

  it('computeCoverageGrid 输出精确 92×92 八向对称超椭圆且具备连续平滑覆盖档位', () => {
    const grid = computeCoverageGrid(CORNER_RADIUS_PX, SUPERELLIPSE_K, 1, SPRITE_SCALE);
    expect(grid.slice).toBe(44);
    expect(grid.size).toBe(92);

    // 外角全透明，中心纯填充无描边
    expect(grid.outer[0]).toBe(0);
    expect(grid.stroke[0]).toBe(0);
    const mid = 46 * grid.size + 46;
    expect(grid.outer[mid]).toBe(255);
    expect(grid.stroke[mid]).toBe(0);

    // 直边拉伸带精确为 1 CSS px = 2 物理 px（scale=2）
    expect(grid.stroke[0 * grid.size + 46]).toBe(255);
    expect(grid.stroke[1 * grid.size + 46]).toBe(255);
    expect(grid.stroke[2 * grid.size + 46]).toBe(0);

    // 八向对称 + stroke <= outer 不变量
    const outerLevels = new Set<number>();
    const strokeLevels = new Set<number>();
    for (let y = 0; y < grid.size; y++) {
      for (let x = 0; x < grid.size; x++) {
        const i = y * grid.size + x;
        const o = grid.outer[i]!;
        const s = grid.stroke[i]!;
        expect(s).toBeLessThanOrEqual(o);
        if (o > 0 && o < 255) outerLevels.add(o);
        if (s > 0 && s < 255) strokeLevels.add(s);
        // 水平/垂直/对角镜像全等
        expect(grid.outer[y * grid.size + (grid.size - 1 - x)]).toBe(o);
        expect(grid.outer[(grid.size - 1 - y) * grid.size + x]).toBe(o);
        expect(grid.outer[x * grid.size + y]).toBe(o);
        expect(grid.stroke[x * grid.size + y]).toBe(s);
      }
    }
    // 远超 4x MSAA（3 个中间档位），具备连续平滑抗锯齿
    expect(outerLevels.size).toBeGreaterThan(20);
    expect(strokeLevels.size).toBeGreaterThan(20);
  });

  it('shadeCoverageGrid 支持纯遮罩、纯描边与半透描边叠实底合成', () => {
    const grid = computeCoverageGrid(22, 1.5, 1, 2);
    const mid = 46 * grid.size + 46;
    const edgeTop = 0 * grid.size + 46;

    // 1. 纯遮罩（实心按钮）
    const mask = shadeCoverageGrid(grid, [0, 0, 0, 1], null);
    expect(mask[0 * 4 + 3]).toBe(0);
    expect(mask[mid * 4 + 3]).toBe(255);
    expect(mask[edgeTop * 4 + 3]).toBe(255);

    // 2. 纯描边（透明底 1px 框）
    const borderOnly = shadeCoverageGrid(grid, null, [231, 168, 132, 1]);
    expect(borderOnly[mid * 4 + 3]).toBe(0);
    expect(borderOnly[edgeTop * 4]).toBe(231);
    expect(borderOnly[edgeTop * 4 + 1]).toBe(168);
    expect(borderOnly[edgeTop * 4 + 2]).toBe(132);
    expect(borderOnly[edgeTop * 4 + 3]).toBe(255);

    // 3. 半透描边叠实色卡片底（8% 黑叠白底 ≈ 235）
    const card = shadeCoverageGrid(grid, [255, 255, 255, 1], [0, 0, 0, 0.08]);
    expect(card[mid * 4]).toBe(255);
    expect(card[mid * 4 + 3]).toBe(255);
    expect(card[edgeTop * 4]).toBe(Math.round(255 * 0.92));
    expect(card[edgeTop * 4 + 3]).toBe(255);
  });

  it('buildSolidMaskRgba 仅对四角做极轻预滤+主题感知 Gamma 校正，直边拉伸带严格不模糊', () => {
    const grid = computeCoverageGrid(22, 1.5, 1, 2);
    const lightMask = buildSolidMaskRgba(grid, false);
    const darkMask = buildSolidMaskRgba(grid, true);
    const mid = 46 * grid.size + 46;
    const straightTop = 0 * grid.size + 46;

    // 中心与直边拉伸带严格全不透明、外角严格全透明（零模糊外溢）
    expect(lightMask[0 * 4 + 3]).toBe(0);
    expect(darkMask[0 * 4 + 3]).toBe(0);
    expect(lightMask[mid * 4 + 3]).toBe(255);
    expect(darkMask[mid * 4 + 3]).toBe(255);
    expect(lightMask[straightTop * 4 + 3]).toBe(255);
    expect(darkMask[straightTop * 4 + 3]).toBe(255);

    // 亮色（黑钮叠白）的角部过渡像素感知校正后 alpha 低于暗色（白钮叠黑），补偿 sRGB 2.2 暗坍缩
    let sumLight = 0;
    let sumDark = 0;
    for (let y = 0; y < grid.slice; y++) {
      for (let x = 0; x < grid.slice; x++) {
        const i = y * grid.size + x;
        const o = grid.outer[i]!;
        if (o > 20 && o < 235) {
          sumLight += lightMask[i * 4 + 3]!;
          sumDark += darkMask[i * 4 + 3]!;
        }
      }
    }
    expect(sumLight).toBeLessThan(sumDark);
  });

  it('Electron 新壳启用 cpuRaster 时打 data-cpu-raster="1" 并跳过 9-slice 贴图', () => {
    window.sunshinexWindow = {
      minimize: () => {},
      toggleMaximize: () => {},
      close: () => {},
      onMaximizedChange: () => () => {},
      cpuRaster: true,
    };
    expect(shouldEnableSuperellipseAA(1, 1)).toBe(false);
    expect(syncSuperellipseAA()).toBe(false);
    expect(document.documentElement.dataset.cpuRaster).toBe('1');
    expect(document.documentElement.dataset.seAa).toBeUndefined();
  });

  it('高分屏（dpr * zoom >= 2）跳过 9-slice 贴图，低分屏才启用', () => {
    expect(shouldEnableSuperellipseAA(1, 1)).toBe(true);
    expect(shouldEnableSuperellipseAA(1.25, 1)).toBe(true);
    expect(shouldEnableSuperellipseAA(1.5, 1)).toBe(true);
    expect(shouldEnableSuperellipseAA(1, 1.5)).toBe(true);
    expect(shouldEnableSuperellipseAA(2, 1)).toBe(false);
    expect(shouldEnableSuperellipseAA(3, 1)).toBe(false);
    expect(shouldEnableSuperellipseAA(1.5, 1.5)).toBe(false);

    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    expect(syncSuperellipseAA()).toBe(false);
    expect(document.documentElement.dataset.seAa).toBeUndefined();
  });

  it('样式表未就绪（--surface/--border 为空）时安全退出且不挂 data-se-aa', () => {
    expect(syncSuperellipseAA()).toBe(false);
    expect(document.documentElement.dataset.seAa).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--se-mask-22')).toBe('');
  });

  it('parseComputedColor 支持 rgb/rgba 与 color(srgb ...)，encodeRgbaPngDataUrl 输出合法可解压 PNG', () => {
    expect(parseComputedColor('rgb(26, 28, 31)')).toEqual([26, 28, 31, 1]);
    expect(parseComputedColor('rgba(26, 28, 31, 0.5)')).toEqual([26, 28, 31, 0.5]);
    expect(parseComputedColor('color(srgb 1 0.5 0 / 0.45)')).toEqual([255, 128, 0, 0.45]);
    expect(parseComputedColor('rgba(0, 0, 0, 0)')).toBeNull();
    expect(parseComputedColor('transparent')).toBeNull();

    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 64, 10, 20, 30, 0]);
    const url = encodeRgbaPngDataUrl(2, 2, rgba);
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
    const png = Buffer.from(url.slice('data:image/png;base64,'.length), 'base64');
    // 验证 PNG 签名与 IHDR 尺寸
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(2);
    expect(png.readUInt32BE(20)).toBe(2);
    // 抽取 IDAT 并用标准 zlib 解压核对扫描线像素逐字节一致
    let off = 8;
    const idat: Buffer[] = [];
    while (off < png.length) {
      const len = png.readUInt32BE(off);
      const type = png.subarray(off + 4, off + 8).toString('ascii');
      if (type === 'IDAT') idat.push(png.subarray(off + 8, off + 8 + len));
      off += 12 + len;
    }
    const raw = inflateSync(Buffer.concat(idat));
    expect(raw.length).toBe(2 * (2 * 4 + 1));
    expect([...raw.subarray(1, 9)]).toEqual([255, 0, 0, 255, 0, 255, 0, 128]);
    expect([...raw.subarray(10, 18)]).toEqual([0, 0, 255, 64, 10, 20, 30, 0]);
  });

  it('低分屏浏览器在样式令牌就绪时零 Canvas 依赖写入全量 --se-* 变量并挂 data-se-aa="1"', () => {
    const root = document.documentElement;
    root.style.setProperty('--surface', 'rgb(253, 253, 253)');
    root.style.setProperty('--surface-elevated', 'rgb(255, 255, 255)');
    root.style.setProperty('--border', 'rgba(26, 28, 31, 0.08)');
    root.style.setProperty('--border-strong', 'rgba(26, 28, 31, 0.16)');
    root.style.setProperty('--accent', 'rgb(51, 156, 255)');
    root.style.setProperty('--warn', 'rgb(226, 85, 7)');
    root.style.setProperty('--err', 'rgb(224, 46, 42)');

    // jsdom 的 getComputedStyle 会保留原始 var(...) 声明；通过 spy 模拟浏览器将 probe.color 解析为计算色
    const origGCS = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
      if (el !== root) {
        const c = (el as HTMLElement).style.color;
        const resolved = c.includes('--surface-elevated')
          ? 'rgb(255, 255, 255)'
          : c.includes('--surface')
            ? 'rgb(253, 253, 253)'
            : c.includes('--warn')
              ? 'color(srgb 0.89 0.33 0.03 / 0.45)'
              : c.includes('--err')
                ? 'color(srgb 0.88 0.18 0.16 / 0.45)'
                : c.includes('--accent')
                  ? 'rgb(51, 156, 255)'
                  : c.includes('--border-strong')
                    ? 'rgba(26, 28, 31, 0.16)'
                    : 'rgba(26, 28, 31, 0.08)';
        return { color: resolved } as CSSStyleDeclaration;
      }
      return origGCS(el);
    });

    expect(syncSuperellipseAA()).toBe(true);
    expect(root.dataset.seAa).toBe('1');
    expect(root.dataset.cpuRaster).toBeUndefined();
    for (const v of [
      '--se-mask-22',
      '--se-card-surface',
      '--se-card-elev',
      '--se-border',
      '--se-border-strong',
      '--se-border-accent',
      '--se-border-accent-soft',
      '--se-border-warn-soft',
      '--se-border-err-soft',
    ]) {
      expect(root.style.getPropertyValue(v)).toContain('url("data:image/png;base64,');
    }
  });

  it('源码契约锚：shell 走默认 GPU 光栅化（无 disable-gpu-rasterization / cpuRaster 能力位）+ app.css 保留全局 superellipse(1.5)', () => {
    const shellMain = readFileSync(join(__dirname, '..', '..', 'shell', 'src', 'main.ts'), 'utf8');
    const shellPreload = readFileSync(join(__dirname, '..', '..', 'shell', 'src', 'preload.ts'), 'utf8');
    const css = readFileSync(join(__dirname, 'app.css'), 'utf8');
    expect(shellMain).not.toContain("appendSwitch('disable-gpu-rasterization')");
    expect(shellPreload).not.toContain('cpuRaster: true');
    expect(css).toContain('*, ::before, ::after { corner-shape: superellipse(1.5); }');
    // GUI-STYLE 铁律 5：超椭圆圆角禁止 1px 实线边框串珠毛刺（移除项目二选整卡走无边框面底分层）
    expect(css).toMatch(/\.sx-remove-option \{[^}]*border: none;/);
    expect(css).toContain("html[data-cpu-raster='1']");
    expect(css).toContain("html[data-se-aa='1']");
    // 亮色白撞白高价值面补 1px 极淡边线（含非 .sx-settings-main 内的 .sx-rc/.sx-sunxboard-card，不波及暗色、diff 卡与产物卡）
    expect(css).toContain("[data-theme='light'] .sx-composer { border: 1px solid var(--border); }");
    expect(css).toContain("[data-theme='light'] #global-tip");
    expect(css).toContain('.sx-expose-channels-body .sx-rc');
    expect(css).toContain('.sx-sunxboard-card');
    expect(css).toContain('.sx-artifacts-open');
    // 全局表单输入框、搜索框与下拉框统一 1px 边线（常态与 hover/focus 均不得被旧规则清为 border:none）
    expect(css).not.toMatch(/\.sx-setting-input,\s*\.sx-dd-trigger\s*\{\s*border:\s*none;/);
    expect(css).not.toMatch(/\.sx-sunx-field\s*>\s*input:focus-visible[^{]*\{[^}]*border:\s*none/);
    expect(css).not.toMatch(/\.sx-schedule-name-input:(?:hover|focus)[^{]*\{[^}]*border:\s*none/);
    expect(css).not.toMatch(/\.sx-raw-controls\s+button:hover[^{]*\{[^}]*border:\s*none/);
    expect(css).not.toMatch(/\.sx-raw-card\s+\.sx-raw-controls\s+button\s*\{\s*border:\s*none;/);
    // 亮色下带线框的输入/下拉/线框钮 hover 不再压暗底色（旧 8%~9% 前景混色已撤，改为统一浅底+线框加深）
    expect(css).not.toMatch(/\[data-theme='light'\]\s*:is\(\.sx-setting-input,\s*\.sx-dd-trigger\):hover/);
    // 远程访问次级钮（停止/复制链接/刷新链接/快建通道）同样有线框且 hover 只变线框
    for (const sel of ['.sx-expose-stop', '.sx-expose-alt-row button', '.sx-expose-quick-row button']) {
      const hoverRule = new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:hover\\s*\\{([^}]*)\\}`);
      const m = hoverRule.exec(css);
      expect(m).not.toBeNull();
      expect(m![1]).toContain('border-color: var(--border-strong)');
      expect(m![1]).not.toContain('background: color-mix');
    }
    expect(css).toContain('.sx-schedule-name-input');
    expect(css).toContain('.sx-sunx-ws-bar');
    // 亮色灰阶提亮：surface-soft 令牌提至 #f2f2f2，选中态/静态小块 8–9% 前景混色收敛到 6%
    expect(css).toContain('--surface-soft: #f2f2f2');
    expect(css).toMatch(/\[data-theme='light'\] :is\(\s*\.sx-tab\.active/);
    expect(css).toContain('color-mix(in srgb, var(--fg) 6%, transparent)');
    // 蓝色只留在特殊图标：ask 选中卡/自由输入聚焦态为无边框中性浅底深浅分层
    // （2026-12-26 用户裁定「ask_question 内部还有一圈边框」——选项/自由输入卡 1px 边框退役），
    // 重试图标 hover 不变蓝
    // 基线面已上收通用 .card-option/.card-custom-card(群弹窗无 .ask-dock 作用域同享)——锚改通用面
    expect(css).toMatch(/\.card-option \{[^}]*border: none; border-image: none;/);
    expect(css).toMatch(/\.ask-dock \.card-option\.checked \{ background: color-mix\(in srgb, var\(--fg\) 6%, transparent\)/);
    expect(css).toMatch(/\.card-custom-card \{[^}]*border: none; border-image: none;/);
    expect(css).toMatch(/\.card-custom-card\.active \{ background: color-mix\(in srgb, var\(--fg\) 6%, transparent\)/);
    expect(css).not.toMatch(/\.ask-dock \.(?:card-option\.checked|card-custom-card\.active) \{[^}]*border-color/);
    // border-image 22px 宽度在 border:none 下仍画 1px 九宫格描边环——ask 卡三件套须退出全部 AA 描边/填充组
    expect(css).not.toContain(':is(.ask-dock .card-option, .ask-dock .card-custom-card)');
    expect(css).not.toMatch(/\.sx-qc-platform,\s+\.ask-dock \.pending-card/);
    expect(css).toContain('.sx-group-ask-dock .pending-card { border: none; border-image: none;');
    expect(/\.ask-dock \.card-option\.checked \{([^}]*)\}/.exec(css)![1]).not.toContain('var(--accent)');
    expect(css).toContain('.sx-expose-retry-icon:hover { border-color: var(--border-strong); color: var(--fg)');
    expect(css).not.toMatch(/\.sx-raw-editor:focus \{[^}]*var\(--accent\)/);
    // 多态连接门步条独立低特异性基类，确保 .warn/.error 不被大 :is(...) 压掉；启动页弧线走 4× 超采样 canvas
    expect(css).toContain("html[data-se-aa='1'] .sx-expose-gate-step {");
    expect(css).toContain('.welcome-logo > svg {');
    const indexHtml = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
    expect(indexHtml).toContain('class="boot-arcs"');
    expect(indexHtml).toContain('imageSmoothingQuality');
  });
});
