import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 桌面壳窗控过渡/还原锚（用户报障「GUI 最小化/显示/关闭比较卡」「最小化打开黑屏/白屏」「启动玻璃模糊没了」）：
 *  ① 主窗保持缺省 backgroundThrottling（最小化/隐藏停帧、document.hidden 轮询暂停生效；恢复/显示/获焦
 *     只调度 invalidate 重绘，不重写窗口底色/不改节流）；
 *  ② Win11 主窗常驻 DWM acrylic 系统材质（同 ZCode 基线）：窗口底透明、桌面在背后磨砂；开机玻璃蒙版
 *     （#boot 半透明罩+backdrop blur）透出磨砂桌面，boot-handoff 让已挂载应用面在幕布下层就位后交叉淡出；
 *     还原瞬间/丢帧间隙露出的也是磨砂玻璃而非纯黑/纯白底色；非 Win32 保持实底；
 *  ③ webview guest 仍独立 backgroundThrottling=false（内置浏览器遮挡/后台照常绘制不受 ① 影响）。 */
describe('桌面壳窗控过渡（最小化/隐藏/还原不卡不黑屏）', () => {
  const repo = join(__dirname, '..', '..');
  const main = readFileSync(join(repo, 'shell', 'src', 'main.ts'), 'utf8');
  const preload = readFileSync(join(repo, 'shell', 'src', 'preload.ts'), 'utf8');
  const indexHtml = readFileSync(join(repo, 'gui', 'index.html'), 'utf8');

  it('主窗不显式关闭 backgroundThrottling（缺省节流：最小化/隐藏停帧、rAF 不空转）', () => {
    expect(main).not.toMatch(/backgroundThrottling:\s*false\s*,/);
    expect(main).toContain('webPreferences.backgroundThrottling = false'); // guest 级保留
    expect(main).toContain("'CalculateNativeWinOcclusion'"); // 遮挡计算仍关：被盖住时主窗照常绘制
  });

  it('Win11 主窗常驻 acrylic 系统材质（还原间隙露磨砂玻璃非纯黑/白），开机玻璃蒙版半透明+磨砂后交接应用面', () => {
    expect(main).toContain("backgroundMaterial: 'acrylic'");
    expect(main).toContain("backgroundColor: '#00000000'");
    expect(main).not.toContain('setBackgroundMaterial');
    expect(main).not.toContain('win:boot-glass-done');
    expect(preload).not.toContain('bootGlassDone');
    expect(main).toContain('if (acrylicWindow) return;'); // 主题切换不重设实底压掉材质
    expect(indexHtml).toContain("setAttribute('data-booting', '1')");
    expect(indexHtml).toContain('backdrop-filter: blur(30px) saturate(1.35)');
    expect(indexHtml).toContain('html[data-booting] #root { visibility: hidden; }');
    expect(indexHtml).toContain('html[data-booting].boot-handoff #root { visibility: visible; }');
    expect(indexHtml).toContain('html[data-booting].boot-handoff body { background: var(--surface-under, #131313) !important; }');
    expect(indexHtml).toContain('#boot.boot-out { opacity: 0; pointer-events: none; }');
  });

  it('最小化/隐藏/最大化切换/获焦后只调度整窗重绘（不重写底色/不动节流=同 ZCode 基线，防还原清面黑/白）', () => {
    expect(main).toContain("win.on('show', refreshWindowSurface)");
    expect(main).toContain("win.on('restore', refreshWindowSurface)");
    expect(main).toContain("win.on('maximize', refreshWindowSurface)");
    expect(main).toContain("win.on('unmaximize', refreshWindowSurface)");
    expect(main).toContain("win.on('focus', refreshWindowSurface)");
    expect(main).toContain("win.on('resized', refreshWindowSurface)");
    expect(main).toContain('w.webContents.invalidate()');
    expect(main).not.toMatch(/refreshWindowSurface[\s\S]*?setBackgroundColor/);
    expect(main).not.toMatch(/refreshWindowSurface[\s\S]*?setBackgroundThrottling/);
    expect(main).not.toContain("appendSwitch('disable-gpu-rasterization')");
  });

  it('窗口背景色跟随应用主题（非 Win32 实底不露系统亮色白底）：palette 同步底层色 → preload → 主进程 win:theme-bg', () => {
    expect(preload).toContain("ipcRenderer.send('win:theme-bg'");
    expect(main).toContain("ipcMain.on('win:theme-bg'");
    expect(main).toContain('appBackgroundColor');
    const palette = readFileSync(join(repo, 'gui', 'src', 'palette.ts'), 'utf8');
    expect(palette).toContain('setWindowBackground');
    expect(palette).toContain('surfaceUnder');
  });

  it('开机玻璃幕布半透明磨砂盖住已挂载应用，boot-handoff 交接后 boot-out 淡出到产品页（无空窗一闪）', () => {
    expect(indexHtml).toContain('background: #131313; color: #dfdfdf;');
    expect(indexHtml).toContain("document.documentElement.classList.add('boot-handoff')");
    expect(indexHtml).toContain("boot.classList.add('boot-out')");
    expect(indexHtml).toContain("document.documentElement.classList.remove('boot-handoff')");
    expect(indexHtml).toContain("document.documentElement.removeAttribute('data-booting')");
    expect(indexHtml).toContain('#boot.boot-out { opacity: 0; pointer-events: none; }');
  });

  it('启动不清 HTTP cache：index.html no-cache + /assets/* 哈希 immutable 已防陈旧；清缓存会强制重下 ~3.5MB', () => {
    expect(main).not.toMatch(/await win\.webContents\.session\.clearCache\(\)/);
    const daemon = readFileSync(join(repo, 'src', 'serve', 'daemon.ts'), 'utf8');
    expect(daemon).toContain("'cache-control': 'no-cache'");
    expect(daemon).toContain('max-age=31536000, immutable');
  });
});
