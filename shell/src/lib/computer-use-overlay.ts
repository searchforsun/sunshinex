/**
 * computer-use 桌面悬浮指示器（Windows 桌面最上层）：daemon 帧状态跟踪 + 悬浮窗 HTML。
 *
 * 面板来源 = daemon 进程内全量下行帧（onFrame，不经 WS/渲染层）——即使用户切走会话、最小化/收起
 * 主窗口，computer-use 工具调用仍被实时跟踪；工具调用本身携带宿主注入的 purpose 操作说明
 * （与 GUI 工具行标题同源），直接作为气泡文案。
 *
 * 判定范围 = 控制类动作（manifest safety.act：click/type/key/scroll/drag/app），与原本 GUI 顶栏
 * 控制徽标同口径；观察/等待类不点亮，避免长 wait_for/截图造成悬浮窗闪烁。
 */
export const COMPUTER_USE_PREFIX = 'mcp__computer-use__';

/** 控制类动作集（镜像 plugins/computer-use/plugin.json safety.act；测试与真 manifest 对拍） */
export const COMPUTER_USE_CONTROL_TOOLS: ReadonlySet<string> = new Set(['click', 'type', 'key', 'scroll', 'drag', 'app']);

/** 工具名 → 是否为 computer-use 控制类动作 */
export function isComputerUseControlTool(name: unknown): boolean {
  return (
    typeof name === 'string' &&
    name.startsWith(COMPUTER_USE_PREFIX) &&
    COMPUTER_USE_CONTROL_TOOLS.has(name.slice(COMPUTER_USE_PREFIX.length))
  );
}

/** 悬浮指示器状态（active=false 时主进程隐藏窗口） */
export interface ComputerUseOverlayState {
  readonly active: boolean;
  readonly action: string;
  readonly tool?: string;
}

interface ActiveToolCall {
  readonly sessionId: string;
  readonly callId: string;
  readonly tool: string;
  readonly action: string;
  readonly order: number;
}

interface FrameLike {
  readonly kind?: unknown;
  readonly sessionId?: unknown;
  readonly e?: {
    readonly type?: unknown;
    readonly text?: unknown;
    readonly payload?: Record<string, unknown>;
  };
}

function cleanPurpose(input: Record<string, unknown> | undefined): string {
  const v = input?.purpose;
  if (typeof v !== 'string') return '';
  return v.replace(/\s+/g, ' ').trim();
}

/** 无 purpose 时的兜底动作说明（模型/旧桩缺省 purpose 时仍给可读文案） */
function fallbackAction(tool: string, input: Record<string, unknown> | undefined): string {
  switch (tool) {
    case 'click':
      return input !== undefined && typeof input.x === 'number' && typeof input.y === 'number'
        ? `Click (${Math.round(input.x)}, ${Math.round(input.y)})`
        : 'Click';
    case 'type':
      return 'Type text';
    case 'key':
      return Array.isArray(input?.keys) && input.keys.length > 0 ? `Press ${input.keys.join('+')}` : 'Press key';
    case 'scroll':
      return typeof input?.direction === 'string' ? `Scroll ${input.direction}` : 'Scroll';
    case 'drag':
      return 'Drag';
    case 'app':
      return typeof input?.target === 'string' && input.target !== '' ? `Open ${input.target}` : 'Switch app';
    default:
      return tool;
  }
}

/** 工具调用 → 气泡操作说明：优先 purpose（已有模型自拟动作说明），缺失回退工具+主参数摘要 */
export function actionTextOf(toolName: string, input: unknown): string {
  const tool = toolName.startsWith(COMPUTER_USE_PREFIX) ? toolName.slice(COMPUTER_USE_PREFIX.length) : toolName;
  const record = typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : undefined;
  const purpose = cleanPurpose(record);
  return purpose !== '' ? purpose : fallbackAction(tool, record);
}

/** 悬浮窗延迟收起（毫秒）：动作完成后保持可见一段时间，避免操作太快看不清；
 *  期间新动作到达即续场并更新气泡，空闲满窗后才隐藏。 */
export const HIDE_DELAY_MS = 3000;

export interface ComputerUseTrackerOptions {
  /** 延迟收起毫秒数；0=立即收起（测试/特殊场景）；缺省 HIDE_DELAY_MS */
  readonly hideDelayMs?: number;
}

/** computer-use 动作帧跟踪器（纯状态机，不触 Electron；daemon onFrame 单点喂入） */
export class ComputerUseTracker {
  private readonly active = new Map<string, ActiveToolCall>();
  private readonly onState: ((state: ComputerUseOverlayState) => void) | undefined;
  private readonly hideDelayMs: number;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;
  private last: ComputerUseOverlayState = { active: false, action: '' };

  constructor(onState?: (state: ComputerUseOverlayState) => void, opts: ComputerUseTrackerOptions = {}) {
    this.onState = onState;
    this.hideDelayMs = opts.hideDelayMs ?? HIDE_DELAY_MS;
  }

  /** 当前状态（测试/诊断用；延迟收起期间仍为 active，气泡保留最后动作） */
  state(): ComputerUseOverlayState {
    return this.last;
  }

  /** 退出清理：取消未触发的延迟收起定时器 */
  dispose(): void {
    this.cancelHide();
  }

  /** 吃一帧 daemon 下行帧（非 computer-use 帧静默忽略） */
  handleFrame(raw: unknown): void {
    if (typeof raw !== 'object' || raw === null) return;
    const frame = raw as FrameLike;
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : '';
    if (frame.kind === 'reset') {
      this.clearSession(sessionId);
      this.publish();
      return;
    }
    if (frame.kind !== 'event' || frame.e === undefined || frame.e === null) return;
    const { type, text, payload } = frame.e;
    if (type === 'done' || type === 'error') {
      this.clearSession(sessionId);
      this.publish();
      return;
    }
    const callId = typeof payload?.callId === 'string' ? payload.callId : '';
    if (callId === '') return;
    if (type === 'tool-call') {
      if (!isComputerUseControlTool(text)) return;
      const toolName = text as string;
      const tool = toolName.slice(COMPUTER_USE_PREFIX.length);
      const key = `${sessionId}\u0000${callId}`;
      const prev = this.active.get(key);
      this.active.set(key, {
        sessionId,
        callId,
        tool,
        action: actionTextOf(toolName, payload?.input),
        order: prev !== undefined ? prev.order : ++this.seq,
      });
      this.publish();
      return;
    }
    if (type === 'tool-result') {
      let changed = false;
      for (const [key, call] of this.active) {
        if (call.sessionId === sessionId && call.callId === callId) {
          this.active.delete(key);
          changed = true;
        }
      }
      if (changed) this.publish();
    }
  }

  private clearSession(sessionId: string): void {
    for (const [key, call] of this.active) {
      if (call.sessionId === sessionId) this.active.delete(key);
    }
  }

  private cancelHide(): void {
    if (this.hideTimer === null) return;
    clearTimeout(this.hideTimer);
    this.hideTimer = null;
  }

  private emitInactive(): void {
    this.last = { active: false, action: '' };
    this.onState?.(this.last);
  }

  /** 无活动调用时延迟收起：窗口与气泡保持最后动作，新动作到达 cancelHide 续场 */
  private scheduleHide(): void {
    if (!this.last.active) return;
    if (this.hideDelayMs <= 0) {
      this.emitInactive();
      return;
    }
    if (this.hideTimer !== null) return;
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (this.active.size > 0) return;
      this.emitInactive();
    }, this.hideDelayMs);
    const h = this.hideTimer as unknown as { unref?: () => void };
    if (typeof h.unref === 'function') h.unref();
  }

  private publish(): void {
    let latest: ActiveToolCall | undefined;
    for (const call of this.active.values()) {
      if (latest === undefined || call.order > latest.order) latest = call;
    }
    if (latest === undefined) {
      this.scheduleHide();
      return;
    }
    this.cancelHide();
    const next: ComputerUseOverlayState = { active: true, action: latest.action, tool: latest.tool };
    if (next.active === this.last.active && next.action === this.last.action && next.tool === this.last.tool) return;
    this.last = next;
    this.onState?.(next);
  }
}

/** 悬浮窗主题（随应用明暗主题切换）：dark=深色玻璃气泡，light=浅色玻璃气泡 */
export type OverlayTheme = 'light' | 'dark';

/** 由应用窗口背景色（palette.surfaceUnder）判定明暗主题：按相对亮度阈值分类，未知/非法回落 dark */
export function overlayThemeOfColor(hex: string): OverlayTheme {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (m === null) return 'dark';
  const n = parseInt(m[1]!, 16);
  const channel = (v: number): number => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  return lum > 0.5 ? 'light' : 'dark';
}

/**
 * 桌面悬浮窗 HTML：产品动态图标（内部轨道环星盘呼吸 + 中心圆滑鼠标指针三角；
 * 光由内向外散发：外溢光层在底盘之后、内壁受光层在底盘中（轨道/指针之下）由边缘向内渐隐、
 * 边缘亮芯同角同步；光旋转带缓入缓出 + 明暗呼吸，非机械匀速转层。
 * 下方气泡平面纯色 + 纯阴影（无边框无毛刺，不做拟物）。
 * 主题随应用明暗切换（html[data-theme=light/dark] 切换 CSS 变量：气泡/文字/描边/光晕/阴影）。
 * 文案由 overlay-preload 经 IPC 文本节点写入。
 */
export function overlayHtml(): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  :root {
    --bubble-bg: rgba(26, 29, 37, 0.96);
    --bubble-text: #f4f6fb;
    --bubble-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
    --bubble-tail: rgba(26, 29, 37, 0.96);
    --halo-core: rgba(136, 182, 255, 0.5);
    --halo-mid: rgba(130, 176, 255, 0.16);
    --badge-shadow: 0 10px 26px rgba(0, 0, 0, 0.42), 0 2px 6px rgba(0, 0, 0, 0.3);
  }
  html[data-theme='light'] {
    --bubble-bg: rgba(252, 253, 255, 0.98);
    --bubble-text: #171c26;
    --bubble-shadow: 0 4px 14px rgba(15, 23, 42, 0.14);
    --bubble-tail: rgba(252, 253, 255, 0.98);
    --halo-core: rgba(84, 133, 226, 0.38);
    --halo-mid: rgba(84, 133, 226, 0.12);
    --badge-shadow: 0 8px 20px rgba(18, 28, 48, 0.22), 0 2px 5px rgba(18, 28, 48, 0.14);
  }
  html, body { margin: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }
  body {
    font-family: "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif;
    -webkit-font-smoothing: antialiased;
    user-select: none;
  }
  .hud {
    width: 100%; height: 100%;
    display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
    padding: 12px 20px 18px; gap: 10px;
    opacity: 0; transform: translateY(-7px) scale(0.95); transform-origin: 50% 0;
    transition: opacity 220ms ease, transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1);
    will-change: opacity, transform;
  }
  .hud.shown { opacity: 1; transform: translateY(0) scale(1); }
  .mark { position: relative; width: 68px; height: 68px; flex: none; display: flex; align-items: center; justify-content: center; }
  .halo {
    position: absolute; inset: -5px; border-radius: 50%;
    background: radial-gradient(circle, var(--halo-core) 0%, var(--halo-mid) 48%, transparent 74%);
    animation: sx-breathe 4.2s ease-in-out infinite;
  }
  /* 外发光层在徽标底盘之后（z 低于实心盘）：光从内部经边缘向外散出，不是盖在表面的光圈 */
  .light-spill {
    position: absolute; inset: 2px; border-radius: 50%; pointer-events: none; z-index: 0;
    background: conic-gradient(from 0deg, rgba(255,255,255,0) 0deg, rgba(140,190,255,0) 50deg, rgba(160,205,255,0.48) 74deg, rgba(245,250,255,1) 100deg, rgba(160,205,255,0.42) 126deg, rgba(140,190,255,0) 158deg, rgba(255,255,255,0) 360deg);
    filter: blur(5px);
    opacity: 0.6; will-change: transform, opacity;
    animation: sx-light-spin 4.2s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite, sx-light-breathe 4.2s ease-in-out infinite;
  }
  .badge {
    position: relative; z-index: 1; width: 58px; height: 58px; border-radius: 50%;
    box-shadow: var(--badge-shadow);
  }
  .badge::before {
    content: ""; position: absolute; inset: 2.2px; border-radius: 50%; z-index: 0;
    background: radial-gradient(circle at 34% 26%, #3b4558 0%, #161b25 55%, #080a10 100%);
    box-shadow: inset 0 0 14px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.06);
  }
  .emblem { position: relative; z-index: 2; display: block; width: 58px; height: 58px; }
  .orbit { transform-box: view-box; transform-origin: 36px 36px; animation: sx-orbit-breathe 4.2s ease-in-out infinite; }
  /* 内壁受光层：位于徽标底色之上、轨道/指针之下；径向遮罩由边缘向内渐隐（光从内壁映入内部） */
  .light-inner {
    position: absolute; inset: 2.2px; border-radius: 50%; pointer-events: none; z-index: 1;
    mix-blend-mode: screen; opacity: 0.6; will-change: transform, opacity;
    background: conic-gradient(from 0deg, rgba(255,255,255,0) 0deg, rgba(140,190,255,0) 54deg, rgba(165,205,255,0.34) 78deg, rgba(255,255,255,0.95) 100deg, rgba(165,205,255,0.3) 122deg, rgba(140,190,255,0) 150deg, rgba(255,255,255,0) 360deg);
    -webkit-mask: radial-gradient(circle, transparent 0 10%, rgba(0,0,0,0.08) 42%, rgba(0,0,0,0.38) 70%, rgba(0,0,0,0.82) 90%, #000 97%, transparent 100%);
    mask: radial-gradient(circle, transparent 0 10%, rgba(0,0,0,0.08) 42%, rgba(0,0,0,0.38) 70%, rgba(0,0,0,0.82) 90%, #000 97%, transparent 100%);
    filter: blur(0.5px);
    animation: sx-light-spin 4.2s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite, sx-light-breathe 4.2s ease-in-out infinite;
  }
  .rim-light {
    position: absolute; inset: 1.5px; border-radius: 50%; pointer-events: none; z-index: 3;
    opacity: 0.6; will-change: transform, opacity;
    background: conic-gradient(from 0deg, rgba(255,255,255,0) 0deg, rgba(160,205,255,0) 62deg, rgba(190,225,255,0.62) 82deg, rgba(255,255,255,1) 100deg, rgba(170,210,255,0.4) 118deg, rgba(150,198,255,0) 142deg, rgba(255,255,255,0) 360deg);
    -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 2.4px), rgba(0,0,0,0.55) calc(100% - 1.6px), #000 calc(100% - 0.9px), rgba(0,0,0,0.45) calc(100% - 0.2px), transparent 100%);
    mask: radial-gradient(farthest-side, transparent calc(100% - 2.4px), rgba(0,0,0,0.55) calc(100% - 1.6px), #000 calc(100% - 0.9px), rgba(0,0,0,0.45) calc(100% - 0.2px), transparent 100%);
    filter: blur(0.3px);
    animation: sx-light-spin 4.2s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite, sx-light-breathe 4.2s ease-in-out infinite;
  }
  .bubble {
    position: relative; width: max-content; max-width: min(440px, calc(100vw - 32px)); min-width: 88px;
    padding: 8px 16px 9px; border-radius: 12px;
    background: var(--bubble-bg);
    box-shadow: var(--bubble-shadow);
    color: var(--bubble-text); font-size: 15px; line-height: 1.5; text-align: center;
  }
  .bubble::before {
    content: ""; position: absolute; top: -4px; left: 50%; width: 9px; height: 9px; margin-left: -4.5px;
    background: var(--bubble-tail);
    transform: rotate(45deg); border-radius: 2px 0 0 0;
  }
  .bubble-text {
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
    word-break: break-word; white-space: pre-wrap;
  }
  .bubble.swap { animation: sx-bubble 0.2s ease-out; }
  @keyframes sx-breathe {
    0%, 100% { opacity: 0.38; transform: scale(0.92); }
    50% { opacity: 0.96; transform: scale(1.075); }
  }
  @keyframes sx-orbit-breathe {
    0%, 100% { opacity: 0.52; transform: scale(0.95); }
    50% { opacity: 1; transform: scale(1.055); }
  }
  @keyframes sx-light-spin { to { transform: rotate(360deg); } }
  @keyframes sx-light-breathe {
    0%, 100% { opacity: 0.46; }
    50% { opacity: 1; }
  }
  @keyframes sx-bubble { from { opacity: 0.35; transform: translateY(-3px) scale(0.98); } to { opacity: 1; transform: none; } }
</style>
</head>
<body>
  <div class="hud" role="status" aria-live="polite">
    <div class="mark" aria-hidden="true">
      <span class="halo"></span>
      <span class="light-spill"></span>
      <span class="badge">
        <span class="light-inner"></span>
        <svg class="emblem" viewBox="0 0 72 72" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="sx-rim" x1="9" y1="7" x2="63" y2="65" gradientUnits="userSpaceOnUse">
              <stop stop-color="#ffffff" stop-opacity="0.28" />
              <stop offset="0.48" stop-color="#a9c8ff" stop-opacity="0.12" />
              <stop offset="1" stop-color="#ffffff" stop-opacity="0.04" />
            </linearGradient>
            <linearGradient id="sx-orbit" x1="16" y1="24" x2="56" y2="49" gradientUnits="userSpaceOnUse">
              <stop stop-color="#ffffff" stop-opacity="0.92" />
              <stop offset="0.52" stop-color="#a9c8ff" stop-opacity="0.78" />
              <stop offset="1" stop-color="#ffffff" stop-opacity="0.26" />
            </linearGradient>
            <linearGradient id="sx-pointer" x1="28" y1="22" x2="46" y2="48" gradientUnits="userSpaceOnUse">
              <stop stop-color="#ffffff" />
              <stop offset="0.62" stop-color="#eef4ff" />
              <stop offset="1" stop-color="#b8ccff" />
            </linearGradient>
          </defs>
          <circle cx="36" cy="36" r="33.25" fill="none" stroke="url(#sx-rim)" stroke-width="1.5" />
          <circle cx="36" cy="36" r="29.75" fill="none" stroke="rgba(255,255,255,0.065)" stroke-width="0.85" />
          <g class="orbit">
            <g transform="rotate(-15 36 36)" stroke="url(#sx-orbit)" stroke-width="2.6" stroke-linecap="round">
              <path d="M52.11 30.17A19 11 0 0 1 52.11 41.83" />
              <path d="M46.07 45.33A19 11 0 0 1 25.93 45.33" />
              <path d="M19.89 41.83A19 11 0 0 1 19.89 30.17" />
              <path d="M25.93 26.67A19 11 0 0 1 46.07 26.67" />
            </g>
          </g>
          <g transform="translate(22.2 21) scale(1.18)" stroke="rgba(255,255,255,0.32)" stroke-width="0.35" stroke-linejoin="round">
            <path d="M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.438l-1.58 6.124a.5.5 0 0 1-.947.063z" fill="url(#sx-pointer)" />
          </g>
        </svg>
        <span class="rim-light"></span>
      </span>
    </div>
    <div class="bubble" id="bubble"><span class="bubble-text" id="action"></span></div>
  </div>
</body>
</html>`;
}
