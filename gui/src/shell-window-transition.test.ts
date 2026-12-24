import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 桌面壳窗控过渡性能锚（用户报障「GUI 最小化/显示/关闭比较卡」）：
 *  ① 主窗保持缺省 backgroundThrottling——最小化/隐藏后 Chromium 停出帧、document.hidden 轮询暂停生效
 *     （显式 false 时实测最小化后 rAF 仍 ~440fps 空转、GUI 全部 visibilityState==='hidden' 暂停逻辑失效）；
 *  ② acrylic 玻璃材质仅开机期在场——开机画面收口后经桥回报撤材质回常态底色，避免 DWM 模糊整场
 *     参与合成拖慢最小化/还原/隐藏过渡；
 *  ③ webview guest 仍独立 backgroundThrottling=false（内置浏览器遮挡/后台照常绘制不受 ① 影响）。 */
describe('桌面壳窗控过渡（最小化/隐藏/还原不卡）', () => {
  const repo = join(__dirname, '..', '..');
  const main = readFileSync(join(repo, 'shell', 'src', 'main.ts'), 'utf8');
  const preload = readFileSync(join(repo, 'shell', 'src', 'preload.ts'), 'utf8');
  const indexHtml = readFileSync(join(repo, 'gui', 'index.html'), 'utf8');

  it('主窗不显式关闭 backgroundThrottling（缺省节流：最小化/隐藏停帧）', () => {
    expect(main).not.toMatch(/backgroundThrottling:\s*false\s*,/);
    expect(main).toContain('webPreferences.backgroundThrottling = false'); // guest 级保留
    expect(main).toContain("'CalculateNativeWinOcclusion'"); // 遮挡计算仍关：被盖住时主窗照常绘制
  });

  it('开机玻璃材质收口：index.html 收尾 → preload 桥 → 主进程撤 acrylic 回常态底色', () => {
    expect(indexHtml).toContain('window.sunshinexWindow.bootGlassDone');
    expect(preload).toContain("ipcRenderer.send('win:boot-glass-done')");
    expect(main).toContain("ipcMain.on('win:boot-glass-done'");
    expect(main).toContain("setBackgroundMaterial('none')");
    expect(main).toContain('setBackgroundColor(');
  });

  it('窗口背景色跟随应用主题（暗色不露系统亮色白底）：palette 同步底层色 → preload → 主进程 win:theme-bg', () => {
    expect(preload).toContain("ipcRenderer.send('win:theme-bg'");
    expect(main).toContain("ipcMain.on('win:theme-bg'");
    expect(main).toContain('appBackgroundColor');
    const palette = readFileSync(join(repo, 'gui', 'src', 'palette.ts'), 'utf8');
    expect(palette).toContain('setWindowBackground');
    expect(palette).toContain('surfaceUnder');
  });

  it('开机画面半透只透 acrylic/桌面：booting 全程隐藏应用内容 #root（含 boot 淡出期），收口直接交接', () => {
    expect(indexHtml).toContain('html[data-booting] #root { visibility: hidden; }');
    expect(indexHtml).not.toContain('#boot.boot-out ~ #root');
  });

  it('启动不清 HTTP cache：index.html no-cache + /assets/* 哈希 immutable 已防陈旧；清缓存会强制重下 ~3.5MB', () => {
    expect(main).not.toMatch(/await win\.webContents\.session\.clearCache\(\)/);
    const daemon = readFileSync(join(repo, 'src', 'serve', 'daemon.ts'), 'utf8');
    expect(daemon).toContain("'cache-control': 'no-cache'");
    expect(daemon).toContain('max-age=31536000, immutable');
  });
});
