import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, screen, session, shell, Tray, webContents } from 'electron';
import { resolveDaemonPaths, catalogPath } from './lib/paths';
import { loadCatalog } from './lib/catalog';
import { clampSize, lockedDragBounds } from './lib/window-drag';
import { sendWinH } from './lib/voice-dictate';
import { appUrl, LOOPBACK } from './lib/app-url';
import { parseSmokeArgv } from './lib/smoke';
import { readDebugPort, verifyDebugPort } from './lib/debug-port';
import { daemonStartFailedText, pickTrayRecents, resolveUiLang, resolveUiLangFromSetting, SHOW_ACCELERATOR, shouldHideOnClose, trayMenu, untitledSession } from './lib/lifecycle';
import { canOpenExternal } from './lib/open-external';
import type { ShellCatalog } from './lib/catalog';
import type { TrayAction, TrayRecent, UiLang } from './lib/lifecycle';
import { TRAY_ICON_DATA_URL } from './lib/tray-icon';
import { PRODUCT_LOGO_DATA_URL } from './lib/product-logo';
import { ComputerUseTracker, overlayThemeOfColor } from './lib/computer-use-overlay';
import { createComputerUseOverlay, type ComputerUseOverlay } from './overlay-window';
import { startDaemon } from './daemon';
import type { ShellDaemon } from './daemon';
import { installShellLog } from './lib/shell-log';
import { clearHeartbeat, HEARTBEAT_INTERVAL_MS, isHeartbeatStale, readHeartbeat, writeHeartbeat } from './lib/instance-heartbeat';

// M2 内置浏览器融合:真实 CDP 调试口(Chromium 写 userData/DevToolsActivePort,daemon 内 facade
// 过滤代理只向插件暴露侧栏 <webview> target——应用自身 UI 永不可见)。ready 前装配。
// 不能用 port 0(实测写了 DevToolsActivePort 却不监听);固定口被占时调试服务器静默绑定失败,
// 残留 DevToolsActivePort 指向死端口会让插件每轮等满超时——故先删残留档,口取偏好档(lib/debug-port,
// ready 前只读小文件不阻塞主线程),绑定成败 ready 后异步核验并自愈到下次启动
try { fs.rmSync(path.join(app.getPath('userData'), 'DevToolsActivePort'), { force: true }); } catch { /* 尽力 */ }
const debugPort = readDebugPort(app.getPath('userData'));
app.commandLine.appendSwitch('remote-debugging-port', String(debugPort));
// 侧栏 webview 被遮挡后停画(DOM 存活、画面冻结/残留脏区):Windows 原生遮挡计算会把被盖住的窗口
// 判为不可见并停合成——关掉,被遮挡时主窗仍按可见态照常绘制。主窗保持缺省节流(最小化/隐藏走
// 系统可见性:停出帧、GUI 的 document.hidden 轮询暂停才生效——否则最小化后 rAF 仍全速空转拖垮
// 窗控过渡);webview guest 单独 backgroundThrottling:false 保被遮挡/后台时照常绘制
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// 光栅化走 Electron/Chromium 默认 GPU 瓦片路径（与 ZCode 同基线）：曾用 disable-gpu-rasterization 换
// 超椭圆低 DPR 抗锯齿，但 Windows 最小化还原黑屏排查中它属非标光栅路径；超椭圆 AA 由渲染层 9-slice 贴图承接

/** smoke 收口总超时（ms）：ready-to-show 未至 / 收口悬挂的整体守卫，超时按失败退 1（T4 门禁判据） */
const SMOKE_TOTAL_TIMEOUT_MS = 45_000; // 满载机器(发版验证链后)冷启余量:15s 曾在发布环境瞬态超时,45s 仍远小于外层门
/** daemon close 的有界等待（ms）：close 悬挂不阻塞退出——有界等待完仍按正常收口走 quit。
 *  H2-T2 抽公共：smoke 收口与 runQuit 退出序共用同一有界口径（原 SMOKE_CLOSE_TIMEOUT_MS）。 */
const DAEMON_CLOSE_TIMEOUT_MS = 5_000;
/** 外观语言（D33 纪律⑤;2026-10-23 用户裁定改向):托盘是壳唯一用户可见文案面,跟随应用语言
 *  设置——SUNSHINEX_LANGUAGE 槽(GUI 设置页写入,reloadSettingsChain 运行时刷新)优先,
 *  OS locale 仅缺省兜底。取函数不取装配期常量:右键即取当前值,改语言无需重启。 */
const trayLang = (): UiLang => resolveUiLangFromSetting(process.env.SUNSHINEX_LANGUAGE) ?? resolveUiLang(app.getLocale());

/** 壳文案 catalog 现取现读（两态路径与 resolveDaemonPaths 同源取值：打包态 resourcesPath 平拷贝位，
 *  开发态主仓生成物）。零抛出——读失败/缺档返回 undefined，查询点回落 lifecycle 现役表。 */
const shellCatalog = (): ShellCatalog | undefined =>
  loadCatalog(catalogPath(app.isPackaged, process.resourcesPath, path.resolve(app.getAppPath(), '..')));

let daemon: ShellDaemon | undefined;
/** computer-use 桌面悬浮指示器（Windows 最上层顶部）：daemon 帧驱动，惰性建窗 */
let computerUseOverlay: ComputerUseOverlay | undefined;
/** daemon 收口幂等守卫：已发起则后续调用直接跳过（smoke 与 runQuit 共用同一路收口） */
let daemonCloseInitiated = false;
/** 驻留判定面：true=退出流程中，关窗放行真关闭。runQuit 与 before-quit（系统关机等）两处置位——双置幂等。 */
let quitting = false;
/** runQuit 单点幂等守卫（与驻留面分旗）：退出序「daemon 有界 close → app.quit」是否已发起。
 *  分旗原因：before-quit 先于 will-quit 置位 quitting，若 runQuit 守卫同旗，非 runQuit 路径
 *  （系统关机）落 will-quit 兜底时 runQuit 会误短路——收口漏做/挂起。 */
let quitInitiated = false;
/** 主窗引用：focusMainWindow 破窗守卫（null/isDestroyed）用；T3 快捷键复用同守卫版 */
let mainWindow: BrowserWindow | undefined;
/** 托盘引用必须模块级持有——局部变量无引用会被 GC 回收，托盘图标随之消失（Electron 文档坑） */
let tray: Tray | undefined;

/** 发起 daemon close（若未发起过且 daemon 在场），返回收口 Promise；已闭/无 daemon 返回 undefined */
function closeDaemon(): Promise<void> | undefined {
  if (daemon === undefined || daemonCloseInitiated) return undefined;
  daemonCloseInitiated = true;
  return daemon.close();
}

/** 有界收口（H2-T2 公共化）：daemon.close() 最多等 DAEMON_CLOSE_TIMEOUT_MS，悬挂到点放行；
 *  close 报错记日志不外抛（收口语义=尽力而为，不阻塞退出裁定）。 */
async function closeDaemonBounded(): Promise<void> {
  const closing = closeDaemon();
  if (closing === undefined) return;
  try {
    await Promise.race([
      closing,
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), DAEMON_CLOSE_TIMEOUT_MS)),
    ]);
  } catch (err) {
    console.error('[shell] daemon close failed:', err);
  }
}

/** 退出序单点（H2-T2，顺序=QUIT_STEPS：先 daemon 有界 close，后 app 退出）：
 *  托盘「退出」/ smoke 收口 / will-quit 兜底共用；幂等（quitInitiated 守卫）；
 *  app.quit() 正常收口退出码 0。 */
const runQuit = (): void => {
  if (quitInitiated) return;
  quitInitiated = true;
  quitting = true; // 退出流程中：后续关窗事件放行真关闭（before-quit 再置为双置幂等）
  console.log('[shell] quit sequence start');
  try {
    computerUseOverlay?.dispose();
    computerUseOverlay = undefined;
  } catch {
    /* 退出竞态忽略 */
  }
  void closeDaemonBounded().finally(() => {
    clearHeartbeat(userDataDir, process.pid);
    app.quit();
  });
};

/** 托盘最近会话:/workspaces 枚举工作区 → 各 /sessions?root= 并发拉取,跨工作区按活跃度取前 5
 *  (/sessions/recent 只含默认工作区,托盘要全部项目)。回环直连 daemon,1.5s 有界——拉取失败/超时
 *  整组省略,菜单其余两组照常弹出 */
async function fetchTrayRecents(lang: UiLang, catalog: ShellCatalog | undefined): Promise<TrayRecent[]> {
  if (daemon === undefined) return [];
  const base = `http://${LOOPBACK}:${daemon.port}`;
  const headers: Record<string, string> = daemon.token === undefined ? {} : { authorization: `Bearer ${daemon.token}` };
  const signal = AbortSignal.timeout(1500);
  const get = async <T>(p: string): Promise<T> => {
    const r = await fetch(base + p, { headers, signal });
    if (!r.ok) throw new Error(`${p} ${r.status}`);
    return (await r.json()) as T;
  };
  try {
    const workspaces = await get<Array<{ root?: string }>>('/workspaces');
    const roots = workspaces.flatMap((w) => (typeof w.root === 'string' && w.root !== '' ? [w.root] : []));
    const lists = await Promise.allSettled(
      roots.map(async (root) => {
        const rows = await get<Array<{ id: string; updatedAt: number; title?: string; firstUser?: string }>>(`/sessions?root=${encodeURIComponent(root)}`);
        return rows.map((r): TrayRecent => ({ journalId: r.id, root, updatedAt: r.updatedAt, label: r.title ?? r.firstUser ?? untitledSession(lang, catalog) }));
      }),
    );
    return pickTrayRecents(lists.flatMap((x) => (x.status === 'fulfilled' ? x.value : [])));
  } catch (err) {
    console.error('[shell] tray recents fetch failed:', err);
    return [];
  }
}

/** 托盘动作下发渲染层(先唤主窗,再由 GUI 导航:开会话/新对话/设置/快捷键) */
function sendTrayAction(action: TrayAction): void {
  focusMainWindow();
  if (mainWindow !== undefined && !mainWindow.isDestroyed()) mainWindow.webContents.send('tray:action', action);
}

/** 破窗守卫版唤起（H1 已知跟进清偿；T3 快捷键复用同函数）：窗不在/已毁 → 日志一行返回；否则 show+focus */
function focusMainWindow(): void {
  if (mainWindow === undefined || mainWindow.isDestroyed()) {
    console.error('[shell] main window unavailable — cannot focus');
    return;
  }
  // 最小化先还原:Windows 下 show() 对最小化窗只点亮任务栏不还原窗体(2026-10-31 通知点击唤起实证口径)
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

const bootAt = Date.now();
const userDataDir = app.getPath('userData');
try {
  installShellLog(userDataDir);
} catch {
  /* 日志不可用不阻启动 */
}
console.log(`[shell] boot start pid=${process.pid} version=${app.getVersion()} electron=${process.versions.electron ?? ''} platform=${process.platform} arch=${process.arch}`);
// 单实例锁（spec H §3）：二实例拿锁失败即退；首实例经 'second-instance' 收编呈现。
// 旧主进程主线程卡死时无法处理 second-instance（表现为重启无窗口/结束不掉），据心跳陈旧判死后
// 强制接管并重新拉起；健康主进程（含驻留托盘隐藏）心跳新鲜走正常收编呈现。
if (!app.requestSingleInstanceLock()) {
  const hb = readHeartbeat(userDataDir);
  if (isHeartbeatStale(hb, Date.now()) && process.env.SUNSHINEX_TAKEOVER_ATTEMPT !== '1') {
    const stalePid = hb!.pid;
    console.log(`[shell] stale primary pid=${stalePid} heartbeat age=${Date.now() - hb!.at}ms — taking over`);
    let isSunshinex = true;
    if (process.platform === 'win32') {
      try {
        const r = spawnSync('tasklist', ['/FI', `PID eq ${stalePid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
        isSunshinex = (r.stdout ?? '').toLowerCase().includes('sunshinex.exe');
      } catch {
        isSunshinex = false;
      }
    }
    if (isSunshinex) {
      let killed = false;
      try {
        process.kill(stalePid, 'SIGKILL');
        killed = true;
      } catch (err) {
        console.error(`[shell] terminate stale primary pid=${stalePid} failed:`, err);
      }
      if (killed) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
        try {
          const child = spawn(process.execPath, process.argv.slice(1), {
            detached: true,
            stdio: 'ignore',
            cwd: process.cwd(),
            env: { ...process.env, SUNSHINEX_TAKEOVER_ATTEMPT: '1' },
          });
          child.unref();
        } catch (err) {
          console.error('[shell] relaunch after takeover failed:', err);
        }
      }
    }
  } else {
    console.log(`[shell] single-instance lock held — exiting${hb !== undefined ? ` (primary pid=${hb.pid})` : ''}`);
  }
  app.quit();
} else {
  writeHeartbeat(userDataDir, process.pid);
  const heartbeatTimer = setInterval(() => writeHeartbeat(userDataDir, process.pid), HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref?.();
  process.on('uncaughtException', (err) => {
    console.error('[shell] uncaughtException:', err);
    app.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('[shell] unhandledRejection:', reason);
  });
  app.on('child-process-gone', (_event, details) => {
    console.error(`[shell] child-process-gone type=${details.type} reason=${details.reason} exitCode=${details.exitCode} name=${details.name ?? ''} serviceName=${details.serviceName ?? ''}`);
  });
  app.on('render-process-gone', (_event, wc, details) => {
    console.error(`[shell] render-process-gone type=${wc.getType()} reason=${details.reason} exitCode=${details.exitCode}`);
  });
  // 主线程事件循环卡顿探针：interval 延迟超 3s 即记录实际卡死时长（回调推迟恢复后补记）
  let lastTick = Date.now();
  const stallTimer = setInterval(() => {
    const now = Date.now();
    const gap = now - lastTick;
    if (gap > 3_000) console.error(`[shell] main thread stall ${gap}ms`);
    lastTick = now;
  }, 1_000);
  stallTimer.unref?.();
  void app.whenReady().then(async () => {
    console.log(`[shell] app ready in ${Date.now() - bootAt}ms`);
    void verifyDebugPort(app.getPath('userData'), debugPort).then((r) => {
      if (!r.ok) console.error(`[shell] remote-debugging-port ${debugPort} 未绑定,下次启动改用 ${r.next}`);
    });
    // 窗口最小宽按系统 DPI 缩放折算 DIP(minWidth 是 DIP,150% 显示缩放下数值×1.5 才是物理px)。
    // 手调入口(2026-10-24 用户裁定):改 PHYSICAL_MIN_W 一个数即改物理px 下限,当前 500
    const PHYSICAL_MIN_W = 500;
    const dpiScale = Math.max(1, screen.getPrimaryDisplay()?.scaleFactor ?? 1);
    const minWinWidth = Math.round(PHYSICAL_MIN_W / dpiScale);
    try {
      // 两态路径：打包态以 resourcesPath 为根；开发态 getAppPath()=shell 目录（仓根直接子包），
      // 上溯一级即仓库根（T4 冒烟红首因：原上溯两级落到仓父目录，dist 解析必 404）
      const paths = resolveDaemonPaths(
        app.isPackaged,
        process.resourcesPath,
        path.resolve(app.getAppPath(), '..'),
      );
      // 端口偏好落盘(2026-10-23):上次实际端口存 userData,本次优先复用——GUI origin 稳定,
      // localStorage(语言/主题等)跨 launch 存续;被占自动回落临时端口并覆写偏好
      const portFile = path.join(app.getPath('userData'), 'daemon-port.json');
      let preferredPort: number | undefined;
      try {
        const saved = JSON.parse(fs.readFileSync(portFile, 'utf8')) as { port?: unknown };
        // 1024=特权端口下限:低位端口非用户态可绑,档里出现异常值时当无偏好处理
        if (typeof saved.port === 'number' && Number.isInteger(saved.port) && saved.port >= 1024) preferredPort = saved.port;
      } catch {
        // 首启无档:回落临时端口
      }
      // 2026-11-19 安装器「完成」未响应回归:daemon 重活前后各让消息循环一口(细节见 daemon.ts yieldLoop)
      await new Promise((resolve) => setTimeout(resolve, 0));
      const daemonStartAt = Date.now();
      daemon = await startDaemon(paths, preferredPort);
      console.log(`[shell] daemon started in ${Date.now() - daemonStartAt}ms (total ${Date.now() - bootAt}ms)`);
      try {
        fs.writeFileSync(portFile, JSON.stringify({ port: daemon.port }));
      } catch {
        // 落盘失败不阻启动(下次再回落临时端口)
      }
    } catch (err) {
      // 同步记日志再弹原生错误框（Windows 上 showErrorBox 阻塞至确认）；exit 1 携码强退
      // （app.quit 无携码形参，退出码语义由 app.exit 承担）。错误框文案走 catalog 双语查询，
      // artifact 缺失回落 daemonStartFailedText 内置兜底表。
      console.error('[shell] daemon 启动失败:', err);
      dialog.showErrorBox('Sunshinex', daemonStartFailedText(trayLang(), err instanceof Error ? err.message : String(err), shellCatalog()));
      app.exit(1);
      return;
    }
    // 入口提示一行（沿 serve 惯例：port + token；回环字面量就地维护，见 lib/app-url.ts 头注）
    console.log(`[shell] daemon listening at http://${LOOPBACK}:${daemon.port}${daemon.token === undefined ? ' (no token)' : ' (token set)'}`);
    // 窗口背景跟随应用主题（renderer palette.ts 经 win:theme-bg 同步）：缺省按系统亮暗。
    // Win11 常驻 DWM acrylic 系统材质（同 ZCode 基线）：窗口底透明、桌面在背后磨砂——开机玻璃蒙版
    // 透出磨砂桌面，应用面就位后 body 回实底盖住材质；最小化还原/丢帧间隙露出的是磨砂玻璃而非
    // 纯黑/纯白底色。其余平台保持实底色（无系统模糊的透明窗口会露出未处理桌面）
    let appBackgroundColor = nativeTheme.shouldUseDarkColors ? '#131313' : '#f9f9f9';
    const acrylicWindow = process.platform === 'win32';
    // computer-use 桌面悬浮指示器：订阅 daemon 进程内全量帧（跨会话/主窗最小化仍实时），
    // 控制类动作在跑时于桌面最上层顶部显示产品动态图标 + 动作气泡；无动作隐藏；明暗主题随应用
    computerUseOverlay = createComputerUseOverlay(overlayThemeOfColor(appBackgroundColor));
    const overlayTracker = new ComputerUseTracker((state) => computerUseOverlay?.update(state));
    daemon.onFrame((frame) => overlayTracker.handleFrame(frame));

    // 2026-10-23 用户裁定三连:①窗口/任务栏图标=产品 logo;②原生菜单(File/Edit/View/Window)退役;
    // ③无边框化——原生标题栏隐身,−□× 由 GUI 自绘(应用按钮样式,preload 桥 IPC;WCO 方块样式退役)
    const win = new BrowserWindow({
      width: 1200,
      height: 800,
      // 首帧就绪（ready-to-show）再 show：避免慢启动/GPU 初始化间隙露出空白灰白窗口；
      // 4s 兜底 show 保证异常时窗口仍可被用户看见/关闭
      show: false,
      // 首绘前底色：Win11 透明底由 acrylic 系统材质承接（开机画面即磨砂玻璃）；其余平台用开机画面
      // 同值实底（index.html #boot 暗 #131313/亮 #f9f9f9）——窗口现形到 HTML 首绘之间不闪。
      // 按系统亮暗取色:外观缺省恒「跟随系统」
      ...(acrylicWindow
        ? { backgroundColor: '#00000000', backgroundMaterial: 'acrylic' as const }
        : { backgroundColor: appBackgroundColor }),
      minWidth: minWinWidth, // 物理px 下限=PHYSICAL_MIN_W(手调入口见上);极窄时主面 min-width 有视口守卫钳制不越界
      minHeight: 600,
      icon: nativeImage.createFromDataURL(PRODUCT_LOGO_DATA_URL),
      titleBarStyle: 'hidden',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        webviewTag: true, // M1 内置浏览器融合:GUI WebTab builtin 档以 <webview> 承载真实页面
        sandbox: false, // webview 标签不支持沙箱渲染器(实测:guest 创建瞬间渲染进程崩溃=全窗黑)
      },
    });
    mainWindow = win;
    console.log(`[shell] main window created in ${Date.now() - bootAt}ms`);
    win.setMenu(null);
    Menu.setApplicationMenu(null); // 托盘右键菜单独立建template,不受应用菜单清空影响
    let shown = false;
    const showMainWindow = (reason: string): void => {
      if (shown || win.isDestroyed()) return;
      shown = true;
      console.log(`[shell] show main window (${reason}, ${Date.now() - bootAt}ms)`);
      win.show();
    };
    win.once('ready-to-show', () => showMainWindow('ready-to-show'));
    const showFallback = setTimeout(() => showMainWindow('fallback-timeout'), 4_000);
    showFallback.unref?.();
    let rendererGone = false;
    let reloadWindowAt = 0;
    let reloadWindowCount = 0;
    const reloadMainWindow = (reason: string): void => {
      if (quitting || win.isDestroyed() || win.webContents.isDestroyed()) return;
      const now = Date.now();
      if (now - reloadWindowAt > 60_000) {
        reloadWindowAt = now;
        reloadWindowCount = 0;
      }
      reloadWindowCount += 1;
      if (reloadWindowCount > 3) {
        console.error(`[shell] skip window reload (${reason}): attempt cap reached`);
        return;
      }
      console.error(`[shell] reload window (${reason}, attempt ${reloadWindowCount}/3)`);
      try {
        win.webContents.reload();
      } catch (err) {
        console.error('[shell] reload window failed:', err);
      }
    };
    win.webContents.on('render-process-gone', (_event, details) => {
      rendererGone = true;
      console.error(`[shell] renderer gone reason=${details.reason} exitCode=${details.exitCode}`);
      if (!quitting) setTimeout(() => reloadMainWindow(`renderer-gone:${details.reason}`), 200);
    });
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      console.error(`[shell] did-fail-load code=${errorCode} desc=${errorDescription} url=${validatedURL} main=${isMainFrame}`);
      if (isMainFrame && !quitting) setTimeout(() => reloadMainWindow(`did-fail-load:${errorCode}`), 500);
    });
    win.webContents.on('did-finish-load', () => {
      rendererGone = false;
      console.log(`[shell] window loaded in ${Date.now() - bootAt}ms`);
    });
    let unresponsiveTimer: ReturnType<typeof setTimeout> | undefined;
    win.on('unresponsive', () => {
      console.error('[shell] window unresponsive');
      if (unresponsiveTimer !== undefined) clearTimeout(unresponsiveTimer);
      unresponsiveTimer = setTimeout(() => {
        unresponsiveTimer = undefined;
        reloadMainWindow('unresponsive');
      }, 5_000);
      unresponsiveTimer.unref?.();
    });
    win.on('responsive', () => {
      if (unresponsiveTimer !== undefined) clearTimeout(unresponsiveTimer);
      unresponsiveTimer = undefined;
      console.log('[shell] window responsive');
    });
    // 麦克风放行(2026-12-05 桌面语音输入):GUI 录音经 getUserMedia 采集 PCM→daemon 转写。
    // 显式 handler 钉住「全允许」默认面(Electron 缺 handler 时本就自动批准,显式化防上游默认
    // 收紧;不在壳层做权限收窄——单用户本机工具,安全第一道=回环绑定,GUI/daemon 侧自有权限面)
    win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(true));
    win.webContents.session.setPermissionCheckHandler(() => true);
    // webview guest 安全纪律(2026-11-01 M1 融合):禁 node/preload(guest 只是无痕页面容器)+
    // http(s)/about 之外的 src 拒挂;弹窗(window.open/_blank)不开原生子窗,转发 GUI 开新侧栏页签
    app.on('web-contents-created', (_event, wc) => {
      // will-attach-webview 由**宿主**(主窗 webContents)发出——挂在 guest 上永不触发(曾如此,
      // preload 剥离/非 http(s) src 拦截形同虚设)
      if (wc.getType() === 'window') {
        wc.on('will-attach-webview', (att, webPreferences, params) => {
          delete webPreferences.preload;
          webPreferences.nodeIntegration = false;
          webPreferences.backgroundThrottling = false;
          const src = typeof params.src === 'string' ? params.src : '';
          if (!/^https?:\/\//i.test(src) && src !== 'about:blank') att.preventDefault();
        });
        return;
      }
      if (wc.getType() !== 'webview') return;
      wc.setWindowOpenHandler(({ url }) => {
        // M2 融合(2026-11-02 用户裁定「页内超链接开新页签,和浏览器一样」):guest 弹窗不外开,
        // 转发 GUI 开新侧栏 web 页签(App onOpenWeb 消费,判重由 openTab 承担);非 http(s) 纯拒
        try {
          const u = new URL(url);
          const gui = mainWindow;
          const guiReady = gui !== undefined && !gui.isDestroyed();
          if ((u.protocol === 'http:' || u.protocol === 'https:') && guiReady) gui.webContents.send('builtin:open-url', url, { openerWebContentsId: wc.id });
        } catch { /* 非法 url 静默拒 */ }
        return { action: 'deny' };
      });
    });
    // 窗控 IPC(渲染层 −□× 按钮):最小化/最大化切换/关闭(关闭走 close 事件=驻留 hide 语义);
    // maximize/unmaximize 回推渲染层换 □/restore 字形
    ipcMain.on('win:minimize', () => mainWindow?.minimize());
    ipcMain.on('win:toggle-maximize', () => {
      if (mainWindow === undefined) return;
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    });
    ipcMain.on('win:close', () => mainWindow?.close());
    // 渲染层主题/配色切换：更新主题记录（电脑操作悬浮指示器随主题）；Win11 acrylic 窗保持透明底，
    // 不重设 backgroundColor（重设实色会压掉系统磨砂材质，还原瞬间露纯黑/白）；其余平台同步实底色
    ipcMain.on('win:theme-bg', (_event, raw: unknown) => {
      if (typeof raw !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(raw)) return;
      appBackgroundColor = raw;
      computerUseOverlay?.setTheme(overlayThemeOfColor(raw));
      if (acrylicWindow) return;
      const w = mainWindow;
      if (w === undefined || w.isDestroyed()) return;
      try {
        w.setBackgroundColor(raw);
      } catch (err) {
        console.error('[shell] update background color failed:', err);
      }
    });
    // 通知点击唤起(2026-10-31 用户裁定「点击后要打开应用界面」):渲染层 Notification onclick 经桥
    // 唤起——hide-on-close/最小化窗 window.focus() 无效,须主进程 show+focus(focusMainWindow 破窗守卫)
    ipcMain.on('win:focus-main', () => focusMainWindow());
    // 语音听写(2026-12-05 桌面实时听写):渲染层聚焦输入框后发 voice:dictate,主进程合成
    // Win+H 唤起 Windows 语音键入(系统面板往焦点输入框逐字打字;零配置实时)
    ipcMain.on('voice:dictate', () => sendWinH());
    // 程序化拖窗:渲染层在拖拽面上越过 4px 才发 drag-start,主进程再跟光标。
    // Windows 无边框窗的 setPosition 会把 thick frame 逐拍加进宽高,贴顶时还会被 Aero Snap
    // 拉成工作区大小——拖拽期锁死宽高,并用 setResizable(false) 挡住系统改尺寸。
    let dragTimer: ReturnType<typeof setInterval> | null = null;
    let dragSession = false;
    let dragLockSize: { width: number; height: number } | null = null;
    let normalBounds: { x: number; y: number; width: number; height: number } | null = null;
    const rememberNormal = (): void => {
      if (dragSession || mainWindow === undefined || mainWindow.isDestroyed() || mainWindow.isMaximized()) return;
      normalBounds = mainWindow.getBounds();
    };
    const stopWindowDrag = (): void => {
      if (dragTimer !== null) {
        clearInterval(dragTimer);
        dragTimer = null;
      }
      const lock = dragLockSize;
      dragLockSize = null;
      if (lock !== null && mainWindow !== undefined && !mainWindow.isDestroyed()) {
        const [x, y] = mainWindow.getPosition();
        mainWindow.setResizable(true);
        mainWindow.setBounds({ x, y, width: lock.width, height: lock.height }, false);
        if (!mainWindow.isMaximized()) normalBounds = mainWindow.getBounds();
      }
      dragSession = false;
    };
    ipcMain.on('win:drag-start', () => {
      if (!mainWindow || mainWindow.isDestroyed() || dragTimer !== null) return;
      dragSession = true;
      const start = screen.getCursorScreenPoint();
      let [wx, wy] = mainWindow.getPosition();
      let offX = start.x - wx;
      let offY = start.y - wy;
      let moved = false;
      const startedAt = Date.now();
      dragTimer = setInterval(() => {
        if (!mainWindow || mainWindow.isDestroyed() || Date.now() - startedAt > 60_000) {
          stopWindowDrag();
          return;
        }
        const c = screen.getCursorScreenPoint();
        // 渲染层已做 4px 门槛;这里再守一道,纯点击(光标抖动未过线)不改窗口
        if (!moved && Math.hypot(c.x - start.x, c.y - start.y) < 4) return;
        if (!moved) {
          moved = true;
          if (mainWindow.isMaximized()) {
            mainWindow.unmaximize();
            if (normalBounds !== null) {
              mainWindow.setBounds(normalBounds, false);
            } else {
              const wa = screen.getPrimaryDisplay().workArea;
              const [rw, rh] = mainWindow.getSize();
              const next = clampSize({ width: rw, height: rh }, wa);
              if (next.width !== rw || next.height !== rh) mainWindow.setSize(next.width, next.height);
            }
            [wx, wy] = mainWindow.getPosition();
            offX = start.x - wx;
            offY = start.y - wy;
          }
          const [lockW, lockH] = mainWindow.getSize();
          dragLockSize = { width: lockW, height: lockH };
          mainWindow.setResizable(false);
          const [lx, ly] = mainWindow.getPosition();
          mainWindow.setBounds({ x: lx, y: ly, width: lockW, height: lockH }, false);
        }
        if (dragLockSize === null) return;
        const next = lockedDragBounds({ x: c.x, y: c.y }, { x: offX, y: offY }, dragLockSize);
        mainWindow.setBounds(next, false);
        if (mainWindow.isMaximized()) {
          mainWindow.unmaximize();
          mainWindow.setBounds(next, false);
        }
        const [aw, ah] = mainWindow.getSize();
        if (aw !== dragLockSize.width || ah !== dragLockSize.height) mainWindow.setBounds(next, false);
      }, 10);
    });
    ipcMain.on('win:drag-end', stopWindowDrag);
    win.on('resize', rememberNormal);
    win.on('move', rememberNormal);
    win.once('ready-to-show', rememberNormal);
    const notifyMaximized = (): void => {
      try {
        mainWindow?.webContents.send('win:maximized', mainWindow.isMaximized());
      } catch {
        // 窗毁后回推即弃(驻留 hide 面不改注册表)
      }
    };
    win.on('maximize', notifyMaximized);
    win.on('unmaximize', notifyMaximized);
    // 显示/还原/最大化切换/获焦后调度整窗重绘（只 invalidate，不重设底色/不动节流：还原瞬间系统先
    // 露窗口底——Win11=acrylic 磨砂、其余=主题实底——随后渲染层帧尽快就位；同 ZCode Windows 窗面重绘）
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const refreshWindowSurface = (): void => {
      const w = mainWindow;
      if (w === undefined || w.isDestroyed()) return;
      const repaint = (): void => {
        if (w.isDestroyed()) return;
        try {
          w.webContents.invalidate();
        } catch {
          /* 窗销毁竞态忽略 */
        }
      };
      repaint();
      if (refreshTimer !== undefined) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        if (!w.isDestroyed() && w.isVisible() && !w.isMinimized()) repaint();
      }, 32);
    };
    win.on('show', refreshWindowSurface);
    win.on('restore', refreshWindowSurface);
    win.on('maximize', refreshWindowSurface);
    win.on('unmaximize', refreshWindowSurface);
    win.on('focus', refreshWindowSurface);
    win.on('resized', refreshWindowSurface); // 同 ZCode Windows 重绘：acrylic 窗缩放后补一拍整窗重绘
    // Web 标签持久分区登记（will-attach-webview 收集 persist:sx-*）——shell:clear-cache 逐分区清。
    // 启动不清 HTTP cache：daemon 静态面已给 index.html `cache-control: no-cache`、/assets/*（内容哈希）
    // immutable，旧 index 不会命中；每次启动 clearCache 只会强制重下 ~3.5MB 资源并触发 daemon 重新 gzip，
    // 把开机画面收口拖慢近 1s。需要手动清走设置页 shell:clear-cache。
    const webviewPartitions = new Set<string>();
    win.webContents.on('will-attach-webview', (_event, webPreferences, params) => {
      const p = typeof webPreferences.partition === 'string' && webPreferences.partition !== '' ? webPreferences.partition : params.partition;
      if (typeof p === 'string' && p.startsWith('persist:')) webviewPartitions.add(p);
    });
    console.log(`[shell] loadURL ${appUrl(daemon.port, daemon.token)}`);
    win.loadURL(appUrl(daemon.port, daemon.token)).catch((err) => console.error('[shell] loadURL failed:', err));

    // Web 标签「外开」（H2-T3）：window.open / target=_blank 一律放行为原生新窗（同 session——
    // 同 daemon 域 cookie/localStorage，token 持久面沿 G3）；v1 不做 deny 分流，
    // 非 http(s) 面（file:// 等）由 Electron 默认策略拒。url 参数留作后续分流钩子。
    win.webContents.setWindowOpenHandler(({ url }) => {
      void url;
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { width: 1100, height: 800 },
      };
    });

    // 「在系统浏览器打开」（2026-10-25 用户报障:该钮走 window.open 落进 Electron 子窗,不是系统
    // 默认浏览器）:renderer 经 preload 桥调 shell.openExternal——由 OS 默认浏览器承接(用户配置
    // 的 Chrome)。放行面白名单单点 lib/open-external(http(s) + file: 文档类),其余协议不外抛。
    ipcMain.handle('shell:open-external', async (_event, url: unknown): Promise<{ ok: boolean }> => {
      if (typeof url !== 'string' || !canOpenExternal(url)) return { ok: false };
      try {
        await shell.openExternal(url);
        return { ok: true };
      } catch {
        return { ok: false };
      }
    });

    // 内置浏览器调试(2026-10-31 用户裁定「⋯菜单→打开调试工具」;2026-11-04 用户裁定改宗:
    // DevTools 只挂内置浏览器页签的 guest webContents——WebTab 迁 webview 后主窗 DevTools 只见
    // top 文档,检不到页签);renderer 传 webview webContentsId 直挂其 detach DevTools;
    // id 缺席(iframe 态/旧渲染)回退主窗。已开再点=关闭(toggle 语义)
    ipcMain.on('web:open-devtools', (_event, wcId: unknown) => {
      const guest = typeof wcId === 'number' ? webContents.fromId(wcId) : undefined;
      const wc = guest !== undefined && !guest.isDestroyed() ? guest : mainWindow !== undefined && !mainWindow.isDestroyed() ? mainWindow.webContents : undefined;
      if (wc === undefined) return;
      if (wc.isDevToolsOpened()) wc.closeDevTools();
      else wc.openDevTools({ mode: 'detach' });
    });

    // 元素拾取(2026-11-04 用户裁定「理论上任何页面都能选取元素,参考开源实现」):CDP Overlay
    // inspect 模式=DevTools 元素检视同源——高亮蓝框/showInfo 信息条(标签+尺寸+颜色+字体)/点击
    // 拦截全在浏览器层,不往页面注入脚本,任意 CSP/框架页面可用(注入版被页面环境卡死即此弃因)。
    // 流程:pick-start → setInspectMode(searchForNode) → 用户悬停原生高亮 → 点击
    // Overlay.inspectNodeRequested → 主进程 CDP 取节点数据(标签路径/outerHTML/页题址)发
    // renderer(builtin:pick-node) → 渲染层选择卡收口 → pick-stop 清检视态并脱挂 debugger
    // (webContents.debugger 单客户端,用完即还);Esc=inspectModeCanceled → 发 null=取消。
    // 高亮颜色对齐截图样式:content 淡蓝填充+蓝边框,showInfo 画 DevTools 同款信息条。
    type PickSession = {
      onMessage: (ev: { preventDefault: () => void; readonly defaultPrevented: boolean }, method: string, params: Record<string, unknown>, sessionId: string) => void;
      onDetached: (ev: { preventDefault: () => void; readonly defaultPrevented: boolean }, reason: string) => void;
    };
    const picks = new Map<number, PickSession>();
    const gatherPickNode = async (guest: Electron.WebContents, backendNodeId: number): Promise<{ path: string; html: string; url: string; title: string }> => {
      const send = <T>(method: string, params?: Record<string, unknown>): Promise<T> => guest.debugger.sendCommand(method, params) as Promise<T>;
      const node = await send<{ node: { nodeName: string; attributes?: string[]; localName?: string } }>('DOM.describeNode', { backendNodeId, depth: 0 });
      const tag = (node.node.localName ?? node.node.nodeName ?? 'div').toLowerCase();
      const attrs = node.node.attributes ?? [];
      let path = tag;
      const idV = attrs[attrs.indexOf('id') + 1];
      if (attrs.includes('id') && typeof idV === 'string' && idV !== '') path += `#${idV}`;
      const clsV = attrs[attrs.indexOf('class') + 1];
      if (attrs.includes('class') && typeof clsV === 'string' && clsV.trim() !== '') path += clsV.trim().split(/\s+/).slice(0, 2).map((c) => `.${c}`).join('');
      let html = '';
      try {
        html = (await send<{ outerHTML: string }>('DOM.getOuterHTML', { backendNodeId })).outerHTML.slice(0, 4000);
      } catch { /* 尽力 */ }
      return { path, html, url: guest.getURL(), title: guest.getTitle() };
    };
    ipcMain.handle('web:pick-start', async (_event, wcId: unknown): Promise<{ ok: boolean; error?: string }> => {
      const guest = typeof wcId === 'number' ? webContents.fromId(wcId) : undefined;
      if (guest === undefined || guest.isDestroyed()) return { ok: false, error: 'webview gone' };
      const dbg = guest.debugger;
      try {
        await dbg.attach('1.3');
        await dbg.sendCommand('DOM.enable');
        await dbg.sendCommand('CSS.enable');
        await dbg.sendCommand('Overlay.enable');
        await dbg.sendCommand('Overlay.setInspectMode', {
          mode: 'searchForNode',
          // showInfo=true(2026-11-04 用户裁定回归原生):信息条(标签/尺寸/颜色/字体)由 Chromium
          // 画在覆盖层——宿主自绘版悬停回投管线在检视态下有高亮框不显的 bug,整族拆除
          highlightConfig: {
            showInfo: true,
            contentColor: { r: 111, g: 168, b: 220, a: 0.55 },
            paddingColor: { r: 147, g: 196, b: 125, a: 0.44 },
            borderColor: { r: 111, g: 168, b: 220, a: 1 },
            marginColor: { r: 246, g: 178, b: 107, a: 0.55 },
          },
        });
      } catch (err) {
        try { dbg.detach(); } catch { /* 尽力 */ }
        return { ok: false, error: String(err) };
      }
      const id = guest.id;
      const sess: PickSession = { onMessage: () => {}, onDetached: () => {} };
      const onMessage = (_ev: { preventDefault: () => void; readonly defaultPrevented: boolean }, method: string, params: Record<string, unknown>, _sessionId: string): void => {
        if (mainWindow === undefined || mainWindow.isDestroyed()) return;
        if (method === 'Overlay.inspectNodeRequested') {
          const backendNodeId = typeof params.backendNodeId === 'number' ? params.backendNodeId : -1;
          if (backendNodeId < 0) return;
          void gatherPickNode(guest, backendNodeId).then(
            (info) => mainWindow?.webContents.send('builtin:pick-node', id, info),
            () => mainWindow?.webContents.send('builtin:pick-node', id, null),
          );
        } else if (method === 'Overlay.inspectModeCanceled') {
          mainWindow.webContents.send('builtin:pick-node', id, null);
        }
      };
      sess.onMessage = onMessage;
      const onDetached = (): void => {
        picks.delete(id);
      };
      dbg.on('message', onMessage);
      dbg.on('detach', onDetached);
      picks.set(id, sess);
      return { ok: true };
    });
    ipcMain.handle('web:pick-stop', (_event, wcId: unknown): void => {
      const guest = typeof wcId === 'number' ? webContents.fromId(wcId) : undefined;
      if (guest === undefined || guest.isDestroyed()) return;
      const sess = picks.get(guest.id);
      if (sess !== undefined) {
        guest.debugger.removeListener('message', sess.onMessage);
        guest.debugger.removeListener('detach', sess.onDetached);
        picks.delete(guest.id);
      }
      const dbg = guest.debugger;
      void Promise.allSettled([
        dbg.sendCommand('Overlay.setInspectMode', { mode: 'none' }),
        dbg.sendCommand('Overlay.disable'),
        dbg.sendCommand('DOM.disable'),
        dbg.sendCommand('CSS.disable'),
      ]).then(() => {
        try { dbg.detach(); } catch { /* 尽力 */ }
      });
    });

    // 「浏览文件夹」原生目录选择（2026-10-27 创建新项目慢修复）：preload 桥 window.sunshinex.pickFolder
    // →系统对话框选完即回绝对路径——GUI 两处创建入口（欢迎页/侧栏 pickAndAdd）探测到此桥即不再走
    // 浏览器态标记定位兜底（全盘 BFS 同步 readdir 阻塞 daemon 主线程，实测 3.7s+/深目录更劣）。
    // 破窗守卫：主窗缺席时退无窗形态（对话框仍可用，模态性放弃）。
    // defaultPath(2026-11-07 设置页路径行选择钮):现值所在位置起选,缺省系统默认位置
    const pickPath = async (kind: 'openDirectory' | 'openFile', defaultPath: unknown): Promise<string | null> => {
      const opts: Electron.OpenDialogOptions = {
        properties: [kind],
        ...(typeof defaultPath === 'string' && defaultPath !== '' ? { defaultPath } : {}),
      };
      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const r = win !== undefined ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    };
    ipcMain.handle('shell:pick-folder', (_e, defaultPath?: unknown) => pickPath('openDirectory', defaultPath));
    // 文件选择(设置页 Shell 可执行文件行)
    ipcMain.handle('shell:pick-file', (_e, defaultPath?: unknown) => pickPath('openFile', defaultPath));

    // 缓存清理(2026-11-21):主窗 session + 已登记 webview 持久分区逐个 clearCache——
    // cookie/localStorage(登录态)不动,只清 HTTP cache;单分区失败不阻断(逐项记账)。
    // I·轻 正名（轻留观清偿轮）:记账失败数如实回执——此前恒 ok:true 把部分/全败掩成成功,
    // GUI toast failed 计数道（cache-clear 单点）消费 failed 字段呈现
    ipcMain.handle('shell:clear-cache', async (): Promise<{ ok: boolean; partitions: number; failed: number }> => {
      let partitions = 0;
      let failed = 0;
      for (const name of webviewPartitions) {
        try {
          await session.fromPartition(name).clearCache();
          partitions += 1;
        } catch (err) {
          failed += 1;
          console.error(`[shell] clearCache(${name}) failed:`, err);
        }
      }
      try {
        if (mainWindow !== undefined && !mainWindow.isDestroyed()) await mainWindow.webContents.session.clearCache();
      } catch (err) {
        failed += 1;
        console.error('[shell] main session clearCache failed:', err);
      }
      return { ok: failed === 0, partitions, failed };
    });

    // 驻留序（H-D2）：非退出流程中关窗=preventDefault+hide（会话/PTY 不中断），退出流程放行真关闭
    win.on('close', (event) => {
      if (shouldHideOnClose(quitting)) {
        event.preventDefault();
        console.log('[shell] close intercepted — hidden to tray');
        win.hide();
      }
    });

    // 二实例收编呈现：改走破窗守卫版（原裸 win.show/focus 在窗毁后即抛——H1 已知跟进清偿）
    app.on('second-instance', () => {
      console.log('[shell] second-instance event');
      // 旧主窗若曾 renderer 崩溃/空白，借二实例唤起先重载，避免 show 出一张死白窗
      if (rendererGone) reloadMainWindow('second-instance');
      focusMainWindow();
    });

    // 全局快捷键（H2-T3）：Alt+Shift+S 唤主窗——与 second-instance/托盘共用破窗守卫版
    // focusMainWindow；注册失败（快捷键被占/权限拒）仅记一行日志不炸，缺席不阻启动主流程。
    if (!globalShortcut.register(SHOW_ACCELERATOR, focusMainWindow)) {
      console.error('[shell] global shortcut Alt+Shift+S registration failed');
    }

    // 托盘（spec §1 生命周期）：图标=内嵌 PNG data URL；tooltip + 右键菜单。
    // 2026-10-23 用户裁定:左键单击即弹主窗——setContextMenu 会让左键被菜单占用(点图标只出菜单
    // 不出窗),故菜单改挂 right-click popUpContextMenu,left-click 单点 focusMainWindow。
    tray = new Tray(nativeImage.createFromDataURL(TRAY_ICON_DATA_URL));
    const appTray = tray; // 闭包内用局部快照:模块级 let 的收窄不过回调(tsc TS18048)
    appTray.setToolTip('Sunshinex');
    appTray.on('click', () => focusMainWindow());
    // 右键即取当前语言重建菜单(设置页改语言 reloadSettingsChain 刷 SUNSHINEX_LANGUAGE 槽,无需重启)
    // 最近会话每次右键现拉(活跃度随时在变);在途时再右键不叠拉
    let trayPending = false;
    appTray.on('right-click', () => {
      if (trayPending) return;
      trayPending = true;
      const lang = trayLang();
      const catalog = shellCatalog();
      void fetchTrayRecents(lang, catalog).then((recents) => {
        trayPending = false;
        const popup = Menu.buildFromTemplate(
          trayMenu(lang, recents, catalog).map((item): Electron.MenuItemConstructorOptions => {
            if (item.type === 'separator') return { type: 'separator' };
            if (item.type === 'show') return { label: item.label, accelerator: item.accelerator, registerAccelerator: false, click: focusMainWindow };
            if (item.type === 'quit') return { label: item.label, click: runQuit };
            return { label: item.label, click: () => sendTrayAction(item.action) };
          }),
        );
        appTray.popUpContextMenu(popup);
      });
    });

    // smoke 分支（T4 冒烟门禁）：就绪信号 = did-finish-load（页面加载完成——渲染器起+静态资源服务通，
    // 语义等价且确定；ready-to-show 系首绘事件，发布链 spawn 环境曾不触发（仪表实证 url 已载/visible/loading:false
    // 而事件不至，守卫误杀）。收口走 runQuit 单点（ready→daemon 有界 close→app.quit，退出码 0）；
    // 总超时守卫兜任何一步悬挂退 1。
    if (parseSmokeArgv(process.argv).smoke) {
      const guard = setTimeout(() => {
        console.error('[shell] smoke total timeout — exit 1', { url: (()=>{try{return mainWindow?.webContents.getURL()}catch{return 'n/a'}})(), visible: (()=>{try{return mainWindow?.isVisible()}catch{return 'n/a'}})(), loading: (()=>{try{return mainWindow?.webContents.isLoading()}catch{return 'n/a'}})() });
        app.exit(1);
      }, SMOKE_TOTAL_TIMEOUT_MS);
      const loaded = (): void => {
        clearTimeout(guard);
        runQuit();
      };
      win.webContents.once('did-finish-load', loaded);
      // 兜底：监听挂上前加载已毕（同 tick attach 后 loadURL 才发起，理论不可达；一行保险）
      if (!win.webContents.isLoading()) loaded();
    }
  });

  // 驻留翻面（系统关机等非 runQuit 路径）：before-quit 先于关窗事件——置位 quitting 放行真关闭，
  // 不阻关机；runQuit 路径已先行置位，此处重置幂等。
  app.on('before-quit', () => {
    quitting = true;
    clearHeartbeat(userDataDir, process.pid);
    console.log('[shell] before-quit');
  });

  // 退出兜底（runQuit 语义）：非 runQuit 路径直落至此（如系统关机/他处 app.quit）时挂起 quit，
  // 转单点完成「daemon 收口→app.quit」；runQuit 路径已在途（quitInitiated）则直接放行——
  // 重入时守卫短路，幂等防环。
  app.on('will-quit', (event) => {
    // 快捷键随进程退场统一注销（H2-T3；unregisterAll 幂等——非 runQuit 路径 will-quit 可两度触发）
    globalShortcut.unregisterAll();
    if (quitInitiated) return;
    event.preventDefault();
    runQuit();
  });
}
