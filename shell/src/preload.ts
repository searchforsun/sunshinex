import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { TrayAction } from './lib/lifecycle';

/** 窗控桥(2026-10-23 用户裁定:−□× 自绘为应用按钮样式,撤原生 WCO 方块)——
 *  渲染层经 window.sunshinexWindow 调主进程窗控;maximized 态变化推送给渲染层换 □/restore 字形。
 *  openExternal(2026-10-25):Web 标签「在系统浏览器打开」走 shell.openExternal——由 OS 默认
 *  浏览器承接(用户配置的 Chrome);window.open 在 Electron 里只会开自家子窗,不是系统浏览器。 */
contextBridge.exposeInMainWorld('sunshinexWindow', {
  minimize: (): void => void ipcRenderer.send('win:minimize'),
  toggleMaximize: (): void => void ipcRenderer.send('win:toggle-maximize'),
  close: (): void => void ipcRenderer.send('win:close'),
  /** 开机画面收口完成(index.html __sxBootDone 收尾后调):主进程撤 Win11 acrylic 玻璃材质回常态底色 */
  bootGlassDone: (): void => void ipcRenderer.send('win:boot-glass-done'),
  /** 应用主题底层色同步（gui palette.ts syncPalette）：主进程更新窗口 backgroundColor，避免最小化/还原露系统亮色白底 */
  setWindowBackground: (color: string): void => {
    if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)) ipcRenderer.send('win:theme-bg', color);
  },
  // 通知点击唤起主窗(渲染层 window.focus() 拉不回 hide/最小化窗,走主进程 show+focus)
  focusMain: (): void => void ipcRenderer.send('win:focus-main'),
  /** 抽屉程序化拖窗(2026-10-29):抽屉头 mousedown 发 drag-start(主进程跟随光标循环),
   *  渲染层全局 mouseup 发 drag-end 停表——绕开 app-region 位图(fixed 抽屉下吞按钮/拖区) */
  dragStart: (): void => void ipcRenderer.send('win:drag-start'),
  dragEnd: (): void => void ipcRenderer.send('win:drag-end'),
  openExternal: (url: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('shell:open-external', url),
  /** 内置浏览器调试(2026-10-31 用户裁定「⋯菜单→打开调试工具」):主窗 detach 独立 DevTools 窗,
   *  检查器帧选择器可定位 WebTab iframe;已开再点=关闭(toggle) */
  openDevtools: (webContentsId?: number): void => void ipcRenderer.send('web:open-devtools', webContentsId),
  /** 元素拾取(2026-11-04 用户裁定「任何页面都能选取」,CDP Overlay inspect=DevTools 同源):
   *  start=进入浏览器原生检视模式(高亮/信息条/点击拦截全在浏览器层,任意页面可选);
   *  stop=退出检视并还 debugger;onPickNode=节点拾取(null=Esc 取消)回投,退订返回卸载用 */
  pickElementStart: (webContentsId: number): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('web:pick-start', webContentsId),
  pickElementStop: (webContentsId: number): Promise<void> => ipcRenderer.invoke('web:pick-stop', webContentsId),
  onPickNode: (cb: (webContentsId: number, info: { path: string; html: string; url: string; title: string } | null) => void): (() => void) => {
    const handler = (_: unknown, id: number, info: { path: string; html: string; url: string; title: string } | null): void => cb(id, info);
    ipcRenderer.on('builtin:pick-node', handler);
    return () => void ipcRenderer.removeListener('builtin:pick-node', handler);
  },
  /** M2 融合:guest 弹窗 URL 由主进程转发(main setWindowOpenHandler → builtin:open-url),
   *  GUI 开新侧栏 web 页签(和浏览器一样;退订返回卸载用) */
  onOpenUrl: (cb: (url: string, target?: { seat?: string; key?: string; openerWebContentsId?: number }) => void): (() => void) => {
    const handler = (_: unknown, url: string, target?: { seat?: string; key?: string; openerWebContentsId?: number }): void => cb(url, target);
    ipcRenderer.on('builtin:open-url', handler);
    return () => void ipcRenderer.removeListener('builtin:open-url', handler);
  },
  /** 模型关页(facade closeTarget):主进程按 CDP target 解出 guest webContents id 下发,持有该 webview
   *  的侧栏页签自行关闭 */
  onCloseWebContents: (cb: (webContentsId: number) => void): (() => void) => {
    const handler = (_: unknown, id: number): void => cb(id);
    ipcRenderer.on('builtin:close-webcontents', handler);
    return () => void ipcRenderer.removeListener('builtin:close-webcontents', handler);
  },
  /** 模型文本输入前后(facade Input.insertText):聚焦对应 webview,应答后归还焦点 */
  onFocusWebContents: (cb: (webContentsId: number, phase: 'begin' | 'end') => void): (() => void) => {
    const handler = (_: unknown, id: number, phase: 'begin' | 'end'): void => cb(id, phase);
    ipcRenderer.on('builtin:focus-webcontents', handler);
    return () => void ipcRenderer.removeListener('builtin:focus-webcontents', handler);
  },
  /** agent 驱动某侧栏页签(facade 导航/输入/截图):切到该页签,用户所见即 agent 所操作 */
  onActivateWebContents: (cb: (webContentsId: number) => void): (() => void) => {
    const handler = (_: unknown, id: number): void => cb(id);
    ipcRenderer.on('builtin:activate-webcontents', handler);
    return () => void ipcRenderer.removeListener('builtin:activate-webcontents', handler);
  },
  /** 托盘菜单动作(2026-11-07 用户裁定三组菜单):开最近会话/新对话/设置/快捷键,主进程已唤窗 */
  onTrayAction: (cb: (action: TrayAction) => void): (() => void) => {
    const handler = (_: unknown, action: TrayAction): void => cb(action);
    ipcRenderer.on('tray:action', handler);
    return () => void ipcRenderer.removeListener('tray:action', handler);
  },
  /** 缓存清理(2026-11-21):主窗+已登记 webview 持久分区 HTTP cache;登录态 cookie 不动。
   *  旧壳缺席(消费面 ?. 容忍)——浏览器态本就无 Chromium 缓存面。failed=失败分区数(I·轻 正名) */
  clearHttpCache: (): Promise<{ ok: boolean; partitions?: number; failed?: number }> => ipcRenderer.invoke('shell:clear-cache'),
  /** 主进程已启用 disable-gpu-rasterization(CPU Skia 256 级解析抗锯齿):前端据此跳过低 DPR 9-slice 补偿并撤发送钮 blur 羽化 */
  cpuRaster: true,
  onMaximizedChange: (cb: (maximized: boolean) => void): (() => void) => {
    const handler = (_: unknown, v: boolean): void => cb(v);
    ipcRenderer.on('win:maximized', handler);
    return () => void ipcRenderer.removeListener('win:maximized', handler);
  },
});

/** 桌面壳桥二（2026-10-27 创建新项目慢修复）：window.sunshinex.pickFolder——GUI 契约（env.d.ts）
 *  早已声明、两处创建入口（欢迎页/侧栏）本就优先消费，壳侧此前缺席 ⇒ 装机面恒走浏览器态兜底
 *  （showDirectoryPicker 句柄无路径 → 标记文件 + 全盘 BFS 定位，同步 readdir 阻塞 daemon 主线程，
 *  实测深目录 3.7s+，整段创建「卡住」即此）。原生对话框直接回绝对路径，零扫描。 */
contextBridge.exposeInMainWorld('sunshinex', {
  pickFolder: (defaultPath?: string): Promise<string | null> => ipcRenderer.invoke('shell:pick-folder', defaultPath),
  pickFile: (defaultPath?: string): Promise<string | null> => ipcRenderer.invoke('shell:pick-file', defaultPath),
  /** 外部拖拽落盘路径(2026-11-14 用户裁定「资源管理器拖文件/文件夹到输入框,自动解析成链接」):
   *  Electron ≥32 File.path 退役,渲染层拿不到拖入项绝对路径——webUtils.getPathForFile 必须在
   *  preload 侧调(官方推荐 contextBridge 暴露形;浏览器态缺席,消费面 ?. 容忍) */
  dropPath: (file: File): string => webUtils.getPathForFile(file),
  /** 语音听写(2026-12-05 桌面实时听写):渲染层点语音钮/Alt+V 后经此唤起 Windows 语音键入
   *  (主进程 keybd_event 发 Win+H)——系统面板往焦点输入框逐字打字,实时零配置 */
  voiceDictate: (): void => void ipcRenderer.send('voice:dictate'),
});
