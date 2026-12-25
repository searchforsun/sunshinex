/** vite 专属资源形态声明（tsconfig 无 vite/client——就地声明用到的） */
declare module '*?worker' {
  const workerConstructor: new () => Worker;
  export default workerConstructor;
}

/** vite ?raw 资源（外置智能体原厂 logo SVG 原文——?raw 内联渲染,文件内 fill=currentColor 随主题换色） */
declare module '*.svg?raw' {
  const content: string;
  export default content;
}

/** 桌面壳桥（D33 单点声明：shell main 经 contextBridge 注入；浏览器态缺席） */
/** 托盘动作(形状与 shell/src/lib/lifecycle.ts TrayAction 逐字对齐) */
type SxTrayAction =
  | { kind: 'open-session'; root: string; journalId: string }
  | { kind: 'new-chat' }
  | { kind: 'settings' }
  | { kind: 'shortcuts' }
  | { kind: 'clear-cache' };

interface Window {
  sunshinex?: {
    pickFolder?: (defaultPath?: string) => Promise<string | null>;
    /** 原生文件选择(设置页可执行文件路径行) */
    pickFile?: (defaultPath?: string) => Promise<string | null>;
    /** 外部拖拽落盘路径(资源管理器拖文件/文件夹进输入框):webUtils.getPathForFile
     *  preload 侧单点(渲染层 Electron ≥32 拿不到 File.path);浏览器态/旧壳缺席 */
    dropPath?: (file: File) => string;
    /** 语音听写(桌面实时听写):唤起 Windows 语音键入(Win+H)——系统面板往焦点
     *  输入框逐字打字,零配置;旧壳缺席(消费面 ?. 容忍,回退厂商批量转写) */
    voiceDictate?: () => void;
  };
  /** 本地另存为系统保存对话框(File System Access API;桌面壳/Chromium 浏览器态可用) */
  showSaveFilePicker?: (options?: { suggestedName?: string }) => Promise<FileSystemFileHandle>;
}

/** 桌面窗控/宿主桥单点（shell/src/preload.ts exposeInMainWorld('sunshinexWindow') 为权威形态；
 *  浏览器态与旧壳缺席——消费面一律 ?. 容忍：focusMain/openExternal/dragStart/dragEnd=旧壳可缺，
 *  openDevtools/onOpenUrl=后期新面） */
interface Window {
  sunshinexWindow?: {
    minimize: () => void;
    toggleMaximize: () => void;
    close: () => void;
    /** 开机画面收口完成（index.html 收尾后调）：主进程撤 Win11 acrylic 玻璃材质回常态底色；旧壳缺席 ?. 跳过 */
    bootGlassDone?: () => void;
    /** 应用主题底层色同步（palette.ts syncPalette 每次主题/配色落地调用）：桌面壳窗口背景随主题，最小化/还原不闪白；旧壳缺席 ?. 跳过 */
    setWindowBackground?: (color: string) => void;
    /** 通知点击唤起主窗（win:focus-main → show+restore+focus；旧壳缺省=window.focus 兜底） */
    focusMain?: () => void;
    /** 抽屉程序化拖窗：旧壳无此方法 ?. 静默跳过 */
    dragStart?: () => void;
    dragEnd?: () => void;
    /** Web 标签「在系统浏览器打开」——shell.openExternal，OS 默认浏览器承接 */
    openExternal?: (url: string) => Promise<{ ok: boolean }>;
    /** 内置浏览器调试（⋯菜单→打开调试工具，主窗 detach 独立 DevTools 窗，toggle 语义） */
    openDevtools?: (webContentsId?: number) => void;
    /** 元素拾取（CDP Overlay inspect=DevTools 同源——浏览器层高亮/信息条/点击拦截,
     *  任意页面可选;旧壳缺席 → WebTab 注入脚本兜底）。onPickNode:info=null=Esc 取消 */
    pickElementStart?: (webContentsId: number) => Promise<{ ok: boolean; error?: string }>;
    pickElementStop?: (webContentsId: number) => Promise<void>;
    onPickNode?: (cb: (webContentsId: number, info: { path: string; html: string; url: string; title: string } | null) => void) => () => void;
    /** M2 融合：guest 弹窗 URL 由主进程转发（main setWindowOpenHandler → builtin:open-url），
     *  GUI 开新侧栏 web 页签；退订返回卸载用 */
    /** target:会话连接开页(seat/key)或页内弹窗(openerWebContentsId)——决定开在哪个会话座位 */
    onOpenUrl?: (cb: (url: string, target?: { seat?: string; key?: string; openerWebContentsId?: number }) => void) => () => void;
    /** 模型关 Web 页签：主进程下发 guest webContents id，页签自判非即忽略；退订返回卸载用 */
    onCloseWebContents?: (cb: (id: number) => void) => () => void;
    onCloseWebContents?: (cb: (webContentsId: number) => void) => () => void;
    onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
    /** 托盘菜单动作(三组菜单;主进程已唤窗,GUI 负责导航);旧壳缺席 ?. 跳过 */
    onTrayAction?: (cb: (action: SxTrayAction) => void) => () => void;
    /** 缓存清理:主窗+webview 持久分区 HTTP cache;登录态 cookie 不动。旧壳缺席 ?. 跳过。
     *  failed=失败分区数(I·轻 正名,轻留观清偿轮) */
    clearHttpCache?: () => Promise<{ ok: boolean; partitions?: number; failed?: number }>;
    /** 主进程已启用 CPU Skia 解析光栅化(disable-gpu-rasterization);旧壳与浏览器态缺席 */
    readonly cpuRaster?: boolean;
  };
  /** 开机画面收尾（index.html 内联控制脚本定义；reload 跳过演时已 remove——可选调用静默无副作用） */
  __sxBootDone?: () => void;
}
