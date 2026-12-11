/**
 * 手机远程访问宿主簇（D117 批1 自 App.tsx 逐字平迁,行为零变化）：expose 状态面/REST 三回调/
 * 连接门四步状态机/exchange 序列/重试分派/异常折入一条域一个文件。App 壳留呈现装配（横幅/门面/
 * 弹窗 JSX 与菜单抽屉互斥包装）——宿主差异面经 opts 注入（connRef/connState）。
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { t } from './i18n';
import type { Connection, ConnectionState } from './connection';
import type { ExposeSnapshotMsg } from './connection-types';
import type { ExposeViewState } from './components/mobile-expose/MobileExposeDialog';
import type { ExposeGateFailure } from './components/mobile-expose/ExposeConnectGate';
import { AUTH_RESTORED_EVENT } from './sidebar/ProjectMenu';

/** expose REST 面 base(远程暴露 Task 6;与连接装配同源:VITE_SERVE_URL 缺省 location.origin——
 *  dev 直连/打包同源两档一致,尾部斜杠归一防 `//expose` 双斜) */
function exposeBase(): string {
  return (import.meta.env.VITE_SERVE_URL ?? location.origin).replace(/\/+$/, '');
}

/** 隧道进入标记(?tk= exchange 成功落 sessionStorage 键 sx-expose;「链接已变更」提示只对本浏览器
 *  带标记的档有意义——桌面本机档无标记不提示) */
function exposeMarkerPresent(): boolean {
  try {
    return sessionStorage.getItem('sx-expose') === '1';
  } catch {
    return false; // 隐私档等存不进:标记缺席仅弱化变更提示
  }
}

/** 留存票（?tk= 首次换票成功后落 sessionStorage，供被其他设备接管后点击「重新连接」再次 exchange 夺回槽位） */
function exposeStoredTk(): string | undefined {
  try {
    const v = sessionStorage.getItem('sx-expose-tk');
    return v !== null && v !== '' ? v : undefined;
  } catch {
    return undefined;
  }
}

/** 带超时的远程探活/换票 fetch（防移动弱网切换时 fetch 永久悬挂导致重连卡死） */
async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = 12_000): Promise<Response> {
  if (typeof AbortController !== 'function') return fetch(url, init);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** 被接管重换票后的 reload 接续标记（消费即清）：重载后直接从步 2「等待桌面端配对」起展示进度 */
function consumeExposeReconnecting(): boolean {
  try {
    if (sessionStorage.getItem('sx-expose-reconnecting') !== '1') return false;
    sessionStorage.removeItem('sx-expose-reconnecting');
    return true;
  } catch {
    return false;
  }
}

/** 连接门各步定时（具名族；D33 RENDER_TIMEOUT_MS 先例）：单位毫秒 */
/** 步 2 配对兜底：WS 久候不至（桌面端睡死/断网）转停驻失败可重试 */
const EXPOSE_PAIRING_TIMEOUT_MS = 20_000;
/** 步 3 同步兜底：工作区数据实拉超时转失败可重试 */
const EXPOSE_SYNC_TIMEOUT_MS = 15_000;
/** reopenEvents 重开事件流后回 open 的等待上限：超时转网络失败态可重试（不让门面无限空转） */
const EXPOSE_REOPEN_WAIT_MS = 8_000;
/** 步 3 ready 后「已连接」短停留，随后收门进控制台 */
const EXPOSE_GATE_LINGER_MS = 600;

/** daemon 快照 error → 弹窗展示文案（§14 渲染权在前端：daemon 恒英文字面量，gui 按固定签名
 *  模式表译双语，未命中签名=不可控动态照原样透传） */
function exposeErrorText(error: string): string {
  if (/Too many create requests/.test(error)) {
    return t('Too many create requests — will retry automatically in about 10 minutes', '创建请求过于频繁——约 10 分钟后自动重试');
  }
  if (/registration timed out/.test(error)) {
    return t('Tunnel registration timed out — the cloud did not respond; try again later', '连接建立超时——云端未响应，请稍后重试');
  }
  return error;
}

/** 门内同步步端点清单（换票 200 预发与同步步实拉两路共用单点）：allSettled 不拒——端点失败不锁死入口；
 *  conn 缺席=null（调用方各自兜底：预发侧留给同步步重发，同步步 await null 即放行） */
function exposePreSyncOf(conn: Connection | null): Promise<unknown> | null {
  if (conn === null) return null;
  return Promise.allSettled([
    conn.settings(),
    conn.workspaces(),
    conn.recentSessions(),
    conn.appSeen(),
    conn.appPins(),
  ]);
}

/** 远程访问门面态（呈现件 ExposeConnectGate 的宿主状态机形） */
export interface ExposeGateState {
  step: 0 | 1 | 2 | 3;
  status: 'active' | 'ready' | 'failed';
  hint?: string;
  fail?: ExposeGateFailure;
}

/** 手机远程访问宿主（App 壳装配;呈现件横幅/门面/弹窗 JSX 留 App）。
 *  状态面:exposeState 五态初值经 GET /expose/status,kind:'expose' 帧到达覆盖(daemon ExposeManager
 *  状态迁移广播);token 只从 status 应答带出(WS 帧/enable/refresh 应答均不带——serve 字段面实测,
 *  refresh/enable 后补 GET)。enable 是长动作(秒级到分钟级):点击乐观置 starting,期间帧覆盖;防重入。
 *  urlChanged 置位/复位归宿主(评审交接 2):running 帧且 url ≠ 已展示基线且 sessionStorage 有
 *  sx-expose 标记 → 置真;一致帧(手动 enable 重开成功的帧回执)→ 复位。 */
export function useAppExpose(opts: {
  /** 连接实例 ref（wiring 装配面共享;reopenEvents/同步步端点消费） */
  connRef: RefObject<Connection | null>;
  /** 连接态（门推进双臂 effect 驱动:open=步 2→3;曾连接后掉线=重连模式门面） */
  connState: ConnectionState;
}): {
  /** 原始快照态（弹窗外的横幅/ProjectMenu 连接态消费） */
  exposeState: ExposeViewState;
  /** 弹窗视图态（error 已按 §14 模式表译双语） */
  exposeDialogState: ExposeViewState;
  exposeToken: string | undefined;
  exposeOpen: boolean;
  exposeHidden: boolean;
  exposeUrlChanged: boolean;
  exposeKicked: boolean;
  exposeGate: ExposeGateState | null;
  /** 设置/外观重拉计数（手机端设置不生效根修）：exchange 成功与门内同步步各 +1 */
  exposeAuthTick: number;
  /** 弹窗开（先 GET /expose/status 刷基线/令牌——评审交接 4）;稳定身份 */
  openExpose(): void;
  /** 弹窗关;稳定身份 */
  closeExpose(): void;
  /** kind:'expose' 帧宿主（wiring onExpose 直转） */
  onExposeFrame(snapshot: ExposeSnapshotMsg, phoneConnected?: boolean): void;
  /** 消费端被踢回调（wiring onSuperseded;装配期恒定身份——deps 闭包只吃挂载帧） */
  onExposeSuperseded(): void;
  onExposeGateRetry(): void;
  onExposeGateDismiss(): void;
  onExposeEnable(): void;
  onExposeDisable(): void;
  /** 自定义域名隧道主机名（2026-12-02；undefined=快速隧道模式） */
  exposeCustomHost: string | undefined;
  /** 已保存的命名隧道 token 回显（眼睛切换显示） */
  exposeCustomToken: string | undefined;
  /** 命名隧道启用开关（customHost 在场时有值） */
  exposeCustomEnabled: boolean | undefined;
  /** 配置保存（host+token）：null=成功；字符串=服务端错误文案（弹窗行内展示） */
  onExposeConfigure(host: string, token: string): Promise<string | null>;
  /** 启用开关切换（宿主二次确认后调）：落状态位，刷新连接由调用方 onEnable 接棒 */
  onExposeCustomEnabled(on: boolean): Promise<string | null>;
} {
  const { connRef, connState } = opts;
  const [exposeState, setExposeState] = useState<ExposeViewState>({ status: 'off' });
  const [exposeToken, setExposeToken] = useState<string | undefined>(undefined);
  /** 自定义域名隧道主机名（2026-12-02；undefined=快速隧道模式）——status 应答/状态帧双源同步，
   *  弹窗配置面回显与保存回调消费 */
  const [exposeCustomHost, setExposeCustomHost] = useState<string | undefined>(undefined);
  /** 已保存的命名隧道 token 回显（2026-12-02 用户裁定「token 支持回显+眼睛显示」）——仅 status
   *  应答/config 应答携带（auth 端点专属；WS 帧不传敏感值不入此态） */
  const [exposeCustomToken, setExposeCustomToken] = useState<string | undefined>(undefined);
  /** 命名隧道启用开关（customHost 在场时有值；false=配置保留但停用走临时链接） */
  const [exposeCustomEnabled, setExposeCustomEnabled] = useState<boolean | undefined>(undefined);
  const [exposeOpen, setExposeOpen] = useState(false);
  const [exposeUrlChanged, setExposeUrlChanged] = useState(false);
  /** 本会话即隧道进入（反馈轮④）：挂载读一次 sx-expose 标记存 state（手机刷新/重开链接进入档）；
   *  ?tk= exchange 成功即时补置真（首次带票进入档，早于标记落盘的读点）——真则 ProjectMenu 手机
   *  图标钮不渲染（手机端不再暴露「再开一条隧道」的入口，入口自隐） */
  const [exposeHidden, setExposeHidden] = useState(() => exposeMarkerPresent());
  /** 手机档连接过程门（反馈轮 2026-12-01 参考稿，自 exposeEntering 一行 overlay 演进为四步进度面）：
   *  null=门不在座；step 0..3（连接中转服务/设备鉴权/等待桌面端配对/同步工作区）+ status
   *  active/ready/failed。三条进入路径——①?tk= 首次进入（exchange 序列驱动步 0→1→2）；
   *  ②配对推进（WS open 驱动步 2→3）；③手机档掉线重连（曾连接后 connState≠open，重连模式门
   *  面步 0/1 记已过、从配对步起走）。failed 带 C 端文案与 canRetry（链接已失效类不给钮） */
  const [exposeGate, setExposeGate] = useState<ExposeGateState | null>(() =>
    consumeExposeReconnecting() ? { step: 2, status: 'active', hint: t('Restoring live connection…', '正在恢复实时连接…') } : null,
  );
  /** 门面模式（ref 免 dep 抖动）：'tk'=?tk= 首次进入序列；'reconnect'=手机档掉线重连——重试钮
   *  语义分叉（前者重走序列/探活后整页重入，后者探活后整页重入） */
  const exposeGateModeRef = useRef<'tk' | 'reconnect'>('tk');
  /** 曾连接旗（手机档重连门的触发前提：只在「连接过又掉」时进门，冷启 connecting 不打扰） */
  const exposeEverOpenRef = useRef(false);
  /** 换票 200 时启动的同步单飞 Promise：步 3 直接复用避免 500ms 内重复打出三波工作区/设置请求风暴 */
  const exposePreSyncRef = useRef<Promise<unknown> | null>(null);
  /** 设置/外观重拉计数（手机端设置不生效根修）：exchange 成功（cookie 落定）与门内同步步各
   *  +1——useAppearanceSync 两 effect 以此入 deps，重拉 settings/gui-state（首次进入时它们的
   *  挂载首拉抢在 cookie 落定前 401，无人重试=语言/主题钉死缺省） */
  const [exposeAuthTick, setExposeAuthTick] = useState(0);
  /** 隧道消费端被踢（反馈轮「一个链接同时只允许一个消费端」）：服务端 4001 superseded 关闭本连接
   *  （新设备扫码接管）→ 终态横幅「链接已在其他设备打开，本机已下线」，不再自动消失 */
  const [exposeKicked, setExposeKicked] = useState(false);
  /** 被踢回调（装配期恒定身份——wiring deps 闭包只吃挂载帧） */
  const onExposeSuperseded = useCallback((): void => {
    setExposeKicked(true);
  }, []);
  /** 已展示 url 基线(''=未展示过——首帧/首拉只立基线不提示变更) */
  const exposeShownUrlRef = useRef('');
  /** token 镜像 ref:帧回调闭包装配期固定,经此读最新(免 dep 抖动) */
  const exposeTokenRef = useRef<string | undefined>(undefined);
  /** enable 防重入旗(长动作在途再点忽略——乐观态与帧自反馈进度) */
  const exposeEnablingRef = useRef(false);
  /** status 拉取单飞旗(帧后补 token 与打开前刷新共用,防请求风暴) */
  const exposeStatusInFlightRef = useRef(false);
  const applyExposeToken = useCallback((tk: string | undefined): void => {
    exposeTokenRef.current = tk;
    setExposeToken(tk);
  }, []);
  /** 快照落态单点(帧/REST 应答共用):形不合法忽略(残包/降级面);非 running 即清 token(档面规则:
   *  status 端点仅 running 且在档时带 token) */
  const applyExposeSnapshot = useCallback((snapshot: ExposeSnapshotMsg | undefined): void => {
    if (snapshot === undefined || typeof snapshot.status !== 'string') return;
    setExposeState(snapshot);
    if (snapshot.status !== 'running') applyExposeToken(undefined);
  }, [applyExposeToken]);
  /** 手机连接态落态单点（反馈轮 2026-11-30「显示手机是否连接」）：帧面/status 应答双源共用——
   *  undefined（旧 daemon 无此字段/降级）不改现值 */
  const applyExposeConnected = useCallback((phoneConnected: boolean | undefined): void => {
    if (typeof phoneConnected !== 'boolean') return;
    setExposeState((prev) => ({ ...prev, connected: phoneConnected }));
  }, []);
  /** GET /expose/status 拉取(挂载初值/打开弹窗前刷新/帧后补 token 三路共用,单飞):running 且带
   *  不同 url 且有隧道标记 → urlChanged 置真(基线空=首拉只立基线);等值不在此复位(复位语义归帧) */
  const fetchExposeStatus = useCallback(async (): Promise<void> => {
    if (exposeStatusInFlightRef.current) return;
    exposeStatusInFlightRef.current = true;
    try {
      const res = await fetch(`${exposeBase()}/expose/status`);
      if (!res.ok) return;
      const body = (await res.json()) as { snapshot?: ExposeSnapshotMsg; token?: string; phoneConnected?: boolean; customHost?: string; customToken?: string };
      const snap = body?.snapshot;
      if (snap === undefined || typeof snap.status !== 'string') return;
      setExposeState(snap);
      applyExposeConnected(typeof body.phoneConnected === 'boolean' ? body.phoneConnected : undefined);
      setExposeCustomHost(typeof body.customHost === 'string' && body.customHost !== '' ? body.customHost : undefined);
      setExposeCustomToken(typeof body.customToken === 'string' && body.customToken !== '' ? body.customToken : undefined);
      setExposeCustomEnabled(typeof snap.customEnabled === 'boolean' ? snap.customEnabled : undefined);
      applyExposeToken(snap.status === 'running' && typeof body.token === 'string' && body.token !== '' ? body.token : undefined);
      if (snap.status === 'running' && typeof snap.url === 'string' && snap.url !== '') {
        if (exposeShownUrlRef.current === '') {
          exposeShownUrlRef.current = snap.url;
        } else if (exposeShownUrlRef.current !== snap.url && exposeMarkerPresent()) {
          setExposeUrlChanged(true);
          exposeShownUrlRef.current = snap.url;
        }
      }
    } catch {
      // 本地无 serve/离线:静默——帧广播与下次打开自愈
    } finally {
      exposeStatusInFlightRef.current = false;
    }
  }, [applyExposeToken]);
  /** kind:'expose' 帧宿主(wiring onExpose 直转,回调身份恒定):帧面状态机 + urlChanged 置位/复位
   *  + token 缺席补取 */
  const onExposeFrame = useCallback((snapshot: ExposeSnapshotMsg, phoneConnected?: boolean): void => {
    if (snapshot === null || typeof snapshot.status !== 'string') return;
    setExposeState(snapshot);
    applyExposeConnected(phoneConnected);
    // 自定义域名主机名随帧同步（2026-12-02 config 端点后 setCustomDomain 重广播——弹窗配置面即时回显）；
    // 帧快照含启用开关位；token 不随帧（敏感值仅 auth 端点 status/config 应答携带）
    setExposeCustomHost(typeof snapshot.customHost === 'string' && snapshot.customHost !== '' ? snapshot.customHost : undefined);
    setExposeCustomEnabled(typeof snapshot.customEnabled === 'boolean' ? snapshot.customEnabled : undefined);
    if (snapshot.status === 'running' && typeof snapshot.url === 'string' && snapshot.url !== '') {
      if (exposeShownUrlRef.current !== snapshot.url) {
        // 换发帧:此前展示过不同 url 且本浏览器带隧道标记 → 弹窗提示重扫码
        if (exposeShownUrlRef.current !== '' && exposeMarkerPresent()) setExposeUrlChanged(true);
        exposeShownUrlRef.current = snapshot.url;
      } else {
        // 与弹窗内展示一致:手动 onEnable 重开成功的帧回执 → 复位提示(评审交接 2)
        setExposeUrlChanged(false);
      }
      // WS 帧不带 token:缺席即经 status 补取(单飞防抖)
      if (exposeTokenRef.current === undefined) void fetchExposeStatus();
    } else if (snapshot.status !== 'running') {
      applyExposeToken(undefined);
    }
  }, [applyExposeConnected, applyExposeToken, fetchExposeStatus]);
  /** ?tk= 进入序列（挂载一次，不阻塞主渲染）：连接过程门步 0→2 驱动——exchange 在途=步 0
   *  （连接中转服务）；任何 HTTP 应答=中转可达步 0 过；200 落 sessionStorage 隧道标记 +
   *  replaceState 清参（地址栏不再带票，刷新/分享不泄）+设置重拉计数 +1 → 步 2（等待配对，
   *  WS open 后由 connState effect 推进）；401=步 1 失败「链接已失效」（不给重试——旧链接已死，
   *  须桌面端刷新链接后重扫）；网络败=步 0 失败可重试。失败不清参不标记（本机模式照常进入，
   *  失败可见于留存的 ?tk=）。
   *  —— 门面分态失败形态（2026-12-01 用户反馈「不要统一显示成连接失败，也不一定是红色」）：
   *  被其他设备接管=info 色调+「重新连接」（重换票即夺回单消费槽）；链接换发=info+无钮（须
   *  桌面端重扫）；网络/超时=error+探活重入；票据失效=error+无钮。tk 另留 sessionStorage
   *  （会话内专用——地址栏清参防分享泄露，留存票供被接管后重新 exchange） */
  const gateFail = useCallback((step: 0 | 1 | 2 | 3, fail: ExposeGateFailure): void => {
    setExposeGate({ step, status: 'failed', fail });
  }, []);
  const gateReachErrMsg = t('Network connection failed or the relay is unreachable. Check your network and retry.', '网络连接失败或中转服务暂不可达，请检查网络后重试。');
  const gateExpiredErrMsg = t('This link may have expired or been turned off. Retry if remote access is back on, or scan a new QR code on your desktop.', '该链接可能已过期或暂停。如桌面端已重新开启可点击重试，否则请在桌面端重新扫码。');
  const gateNetworkFail = useCallback((): ExposeGateFailure => {
    return {
      title: t('Cannot reach server', '无法连接服务器'),
      message: gateReachErrMsg,
      tone: 'error',
      action: 'probe',
      actionLabel: t('Reconnect', '重新连接'),
    };
  }, [gateReachErrMsg]);
  const gateExpiredFail = useCallback((): ExposeGateFailure => {
    const hasUrlTk = new URLSearchParams(location.search).get('tk');
    return {
      title: t('Link expired', '链接已失效'),
      message: gateExpiredErrMsg,
      tone: 'warn',
      action: hasUrlTk !== null && hasUrlTk !== '' ? 'retry-tk' : 'none',
      actionLabel: t('Retry', '重试'),
    };
  }, [gateExpiredErrMsg]);
  const gateKickedFail = useCallback((): ExposeGateFailure => {
    const hasTk = exposeStoredTk() !== undefined;
    return {
      title: t('Taken over by another device', '其他设备已接管'),
      message: hasTk
        ? t('This link was opened on another device, so this one went offline. Click below to reconnect and take over.', '当前链接已在其他设备打开，本机已自动下线。点击下方按钮可重新连接并接管控制。')
        : t('This link was opened on another device, so this one went offline. Scan the QR code on your desktop to reconnect.', '当前链接已在其他设备打开，本机已自动下线。请扫描桌面端二维码重新连接。'),
      tone: 'warn',
      action: hasTk ? 'exchange' : 'none',
      actionLabel: t('Reconnect', '重新连接'),
    };
  }, []);
  const gateChangedFail = useCallback((): ExposeGateFailure => {
    return {
      title: t('Access link updated', '访问链接已更新'),
      message: t('The desktop generated a new link. Scan the latest QR code on the desktop to continue.', '桌面端已生成新的访问链接，旧链接无法继续使用，请扫描桌面端最新二维码重新进入。'),
      tone: 'info',
      action: 'none',
    };
  }, []);
  /** exchange 序列本体（?tk= 挂载进入与被接管后的「重新连接」共用单点）：
   *  reloadAfter=true（4001 被踢接管重连）：旧 WS 已进 closed 终态，换票 200 拿回新 cookie 后
   *  就地 reopenEvents 重建 WS（2026-12-02 平滑过渡——不再整页 reload）；false（首次 ?tk= 进入）：
   *  落标记+留存票+清参 → 步 2 等待 WS open */
  const runExposeGateExchange = useCallback((tk: string, reloadAfter = false): void => {
    exposeGateModeRef.current = 'tk';
    setExposeGate({
      step: 0,
      status: 'active',
      hint: reloadAfter ? t('Reconnecting and taking over…', '正在重新连接并接管控制…') : undefined,
    });
    void (async (): Promise<void> => {
      let res: Response;
      try {
        res = await fetchWithTimeout(`${exposeBase()}/auth/exchange`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ tk }),
        });
      } catch {
        gateFail(0, gateNetworkFail());
        return;
      }
      if (!res.ok) {
        gateFail(1, gateExpiredFail()); // 401=票据失效（token 已轮换）
        return;
      }
      try {
        sessionStorage.setItem('sx-expose', '1');
        sessionStorage.setItem('sx-expose-tk', tk); // 留存票:被接管后「重新连接」重新 exchange 夺回槽位
      } catch {
        // 隐私档:标记/留存票缺席仅弱化对应提示与重连面
      }
      if (reloadAfter) {
        // 2026-12-02 重连平滑过渡：换票 200 新 cookie 已落，就地重开事件流（reopenEvents）即可回到
        // open——不再整页 reload（隧道下重拉整个 SPA=数秒白屏，用户实测「重新连接卡一下」）。
        // 门面滑回步 2（等待配对）→ WS open 由 connState effect 推进步 3，全程无白屏无闪断。
        setExposeKicked(false);
        setExposeUrlChanged(false);
        setExposeHidden(true);
        setExposeGate({ step: 1, status: 'active', hint: t('Verified, restoring live connection…', '验证通过，正在恢复连接…') });
        const c = connRef.current;
        if (c !== null) {
          c.reopenEvents();
          setExposeGate({ step: 2, status: 'active', hint: t('Restoring live connection…', '正在恢复实时连接…') });
          // 未回 open 超时转网络失败态可重试（随后 open 也由关闭/fail 面自愈）
          window.setTimeout(() => {
            if (connRef.current?.state() !== 'open') gateFail(0, gateNetworkFail());
          }, EXPOSE_REOPEN_WAIT_MS);
        }
        // conn 缺席（装配未落定）：守步 1 面，connState 门推进 effect 接管——无事件流可重开
        return;
      }
      setExposeKicked(false); // 重换票即接管:被踢态复位
      setExposeUrlChanged(false);
      setExposeHidden(true); // 手机档:侧栏手机图标钮同步隐去(反馈轮④)
      setExposeAuthTick((v) => v + 1); // cookie 已落定:设置/外观/置顶重拉
      window.dispatchEvent(new Event(AUTH_RESTORED_EVENT)); // 立即触发左栏/已读档水合，抢在 WS 恢复会话前就位
      const c = connRef.current;
      exposePreSyncRef.current = exposePreSyncOf(c);
      history.replaceState(null, '', location.pathname + location.hash);
      setExposeGate({ step: 2, status: 'active' }); // 鉴权已过 → 等待桌面端配对（connState effect 推进）
    })();
  }, [gateFail, gateNetworkFail, gateExpiredFail]);
  useEffect(() => {
    const tk = new URLSearchParams(location.search).get('tk');
    if (tk === null || tk === '') return;
    runExposeGateExchange(tk, false);
  }, [runExposeGateExchange]);
  /** 门推进双臂（connState 驱动）：open=步 2 → 步 3（同步，sync effect 接手）+ 曾连接立旗；
   *  手机档曾连接后掉线（≠open）且门不在座 → 重连模式门面（步 2 起走——中转/鉴权本会话已成立，
   *  WS 自动重连在建即步面实时回绿；4001 终态由 kicked fold 臂接管） */
  useEffect(() => {
    if (connState === 'open') {
      exposeEverOpenRef.current = true;
      setExposeGate((g) => (g !== null && g.status === 'active' && g.step === 2 ? { step: 3, status: 'active' } : g));
      return;
    }
    if (exposeMarkerPresent() && exposeEverOpenRef.current) {
      exposeGateModeRef.current = 'reconnect';
      setExposeGate((g) => (g === null ? { step: 2, status: 'active' } : g));
    }
  }, [connState]);
  /** 门内同步步（步 3）：真等待（2026-12-01 用户反馈「伪加载」根修）——先派发 AUTH_RESTORED_EVENT
   *  （ProjectMenu 整组重拉左栏：分组/最近会话/SUNX/通道的首拉 401 自愈）+设置/外观重拉计数 +1，
   *  再实拉 settings/workspaces/recentSessions 三端点（与左栏重拉同源并发，应答落定=数据真的到
   *  手才放行——门收时左栏内容已在座）；best-effort（allSettled 不拒，端点失败不锁死入口）；
   *  15s 兜底超时=步 3 失败可重试；ready 后短暂停留收门 */
  useEffect(() => {
    const g = exposeGate;
    if (g === null || g.status !== 'active' || g.step !== 3) return;
    let alive = true;
    const preSync = exposePreSyncRef.current;
    exposePreSyncRef.current = null;
    // 若换票 200 刚发过同步（正常 ?tk= 进入），直接复用该在途单飞 Promise，不再重复发第二波请求风暴；
    // 断线重连/重载/手动重新同步时 preSync 为空，照常发起一轮完整同步
    if (preSync === null) {
      setExposeAuthTick((v) => v + 1);
      window.dispatchEvent(new Event(AUTH_RESTORED_EVENT));
    }
    const timeout = setTimeout(() => {
      if (alive) gateFail(3, {
        title: t('Workspace sync timed out', '工作区同步超时'),
        message: t('Connected to desktop, but loading workspace data took too long. You can retry sync or enter directly.', '已连上桌面端，但加载工作区数据耗时过长，可重新同步或直接进入。'),
        tone: 'warn',
        action: 'resync',
        actionLabel: t('Retry sync', '重新同步'),
        dismissLabel: t('Enter anyway', '直接进入'),
      });
    }, EXPOSE_SYNC_TIMEOUT_MS);
    void (async (): Promise<void> => {
      await (preSync ?? exposePreSyncOf(connRef.current));
      if (!alive) return;
      clearTimeout(timeout);
      setExposeGate({ step: 3, status: 'ready' });
      // 收门定时不挂 alive 旗（effect 随 gate→ready 重渲染即 cleanup——挂了就永不再收）；
      // 卸载后 setState React 18 为静默 no-op
      setTimeout(() => setExposeGate(null), EXPOSE_GATE_LINGER_MS); // 「已连接」短停留后收门进控制台
    })();
    return () => {
      alive = false;
      clearTimeout(timeout);
    };
  }, [exposeGate, gateFail]);
  /** 门内配对步（步 2）兜底超时：WS 久候不至（桌面端睡死/断网）→ 步 2 停驻可重试 */
  useEffect(() => {
    const g = exposeGate;
    if (g === null || g.status !== 'active' || g.step !== 2) return;
    const timeout = setTimeout(() => {
      gateFail(2, {
        title: t('Desktop not responding', '桌面端暂未响应'),
        message: t('Could not connect to the desktop. Make sure the desktop app is running and online, then retry.', '未能与桌面端建立实时连接，请确认桌面端应用已启动且网络正常后重试。'),
        tone: 'warn',
        action: 'probe',
        actionLabel: t('Reconnect', '重新连接'),
      });
    }, EXPOSE_PAIRING_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [exposeGate, gateFail]);
  /** 门在座期异常折入（kicked/urlChanged）：被接管=warn 态+重连钮；换发=info 态+无钮。
   *  已在失败面不再折（保留首个异常形态，多异常并发时不闪变） */
  useEffect(() => {
    if (exposeGate === null || exposeGate.status === 'failed') return;
    if (exposeKicked) gateFail(2, gateKickedFail());
    else if (exposeUrlChanged) gateFail(2, gateChangedFail());
  }, [exposeKicked, exposeUrlChanged, exposeGate, gateFail, gateKickedFail, gateChangedFail]);
  /** 被踢且门不在座（手机档）：直接进门呈现「其他设备已接管」面（桌面档无标记保持横幅语义） */
  useEffect(() => {
    if (exposeKicked && exposeGate === null && exposeMarkerPresent()) gateFail(2, gateKickedFail());
  }, [exposeKicked, exposeGate, gateFail, gateKickedFail]);
  /** 门重试钮（failed 态动作钮，语义随 fail.action 分叉）：
   *  'exchange'=用留存票重换接管并 reload 建新 WS；'retry-tk'=用 URL ?tk= 重试验证；
   *  'resync'=原地重跑同步步 3；'probe'=探活 /expose/status 后整页重入 */
  const onExposeGateRetry = useCallback((): void => {
    const act = exposeGate?.fail?.action;
    if (act === 'resync') {
      setExposeGate({ step: 3, status: 'active' });
      return;
    }
    if (act === 'exchange') {
      const tk = exposeStoredTk();
      if (tk !== undefined) {
        runExposeGateExchange(tk, true); // 重换票接管 + reopenEvents 就地重建 WS（4001 后旧 WS 为 closed 终态）
        return;
      }
    }
    if (act === 'retry-tk') {
      const tk = new URLSearchParams(location.search).get('tk');
      if (tk !== null && tk !== '') {
        runExposeGateExchange(tk, false);
        return;
      }
    }
    setExposeGate({ step: 0, status: 'active', hint: t('Checking server connection…', '正在检测服务器连接…') });
    void (async (): Promise<void> => {
      try {
        await fetchWithTimeout(`${exposeBase()}/expose/status`);
        setExposeGate({ step: 1, status: 'active', hint: t('Server reachable, reloading…', '已连上服务器，正在重新进入…') });
        setTimeout(() => location.reload(), 60); // 先画出过渡态再整页重入
      } catch {
        gateFail(0, gateNetworkFail());
      }
    })();
  }, [exposeGate, runExposeGateExchange, gateFail, gateNetworkFail]);
  const onExposeGateDismiss = useCallback((): void => {
    setExposeGate(null);
  }, []);
  /** expose 初值拉取(挂载一次;幂等——StrictMode 双跑无害) */
  useEffect(() => {
    void fetchExposeStatus();
  }, [fetchExposeStatus]);
  /** 弹窗动作三回调(REST 直调;凭证走 cookie 浏览器自动携带,本机免鉴权档同径) */
  const onExposeEnable = useCallback((): void => {
    if (exposeEnablingRef.current) return;
    exposeEnablingRef.current = true;
    setExposeState({ status: 'starting' }); // 乐观态:建立期帧(starting/…)随迁覆盖
    void (async (): Promise<void> => {
      try {
        const res = await fetch(`${exposeBase()}/expose/enable`, { method: 'POST' });
        if (res.ok) {
          // 失败也回 200:snapshot.status==='failed' 分支照落(弹窗重试钮),勿依赖 HTTP 码
          const body = (await res.json()) as { snapshot?: ExposeSnapshotMsg };
          applyExposeSnapshot(body?.snapshot);
          if (body?.snapshot?.status === 'running') await fetchExposeStatus(); // 应答不带 token——status 补取
        }
      } catch {
        // 网络败:帧广播/重试自愈
      } finally {
        exposeEnablingRef.current = false;
      }
    })();
  }, [applyExposeSnapshot, fetchExposeStatus]);
  const onExposeDisable = useCallback((): void => {
    void (async (): Promise<void> => {
      try {
        const res = await fetch(`${exposeBase()}/expose/disable`, { method: 'POST' });
        if (res.ok) {
          const body = (await res.json()) as { snapshot?: ExposeSnapshotMsg };
          applyExposeSnapshot(body?.snapshot);
        }
      } catch {
        // 网络败:帧广播自愈
      }
    })();
  }, [applyExposeSnapshot]);
  /** 自定义域名隧道配置保存（2026-12-02）：POST /expose/config {host, token}——host 空串=清除
   *  回快速隧道。返回 null=成功；字符串=服务端 400 文案（弹窗配置面行内展示）。配置不 kill 在跑
   *  进程——生效走下一次 enable（刷新链接/开启），应答快照即重广播面 */
  const onExposeConfigure = useCallback(async (host: string, token: string): Promise<string | null> => {
    try {
      const res = await fetch(`${exposeBase()}/expose/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ host, token }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        return body?.error ?? `HTTP ${res.status}`;
      }
      const body = (await res.json()) as { snapshot?: ExposeSnapshotMsg; customHost?: string; customToken?: string };
      applyExposeSnapshot(body?.snapshot);
      setExposeCustomHost(typeof body?.customHost === 'string' && body.customHost !== '' ? body.customHost : undefined);
      setExposeCustomToken(typeof body?.customToken === 'string' && body.customToken !== '' ? body.customToken : undefined);
      setExposeCustomEnabled(typeof body?.snapshot?.customEnabled === 'boolean' ? body.snapshot.customEnabled : undefined);
      return null;
    } catch {
      return 'Network error';
    }
  }, [applyExposeSnapshot]);
  /** 命名隧道启用开关（2026-12-02 用户裁定「开关二次确认,切完刷新连接」）：POST /expose/config
   *  {enabled}——宿主确认后调用，本回调只落状态位；刷新连接（enable 重生）由调用方接棒 */
  const onExposeCustomEnabled = useCallback(async (on: boolean): Promise<string | null> => {
    try {
      const res = await fetch(`${exposeBase()}/expose/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: on }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        return body?.error ?? `HTTP ${res.status}`;
      }
      const body = (await res.json()) as { snapshot?: ExposeSnapshotMsg };
      applyExposeSnapshot(body?.snapshot);
      setExposeCustomEnabled(typeof body?.snapshot?.customEnabled === 'boolean' ? body.snapshot.customEnabled : undefined);
      return null;
    } catch {
      return 'Network error';
    }
  }, [applyExposeSnapshot]);
  /** 弹窗开（打开前先 GET /expose/status 刷一次基线/令牌——评审交接 4）;useCallback 全稳依赖=恒定身份 */
  const openExpose = useCallback((): void => {
    void fetchExposeStatus();
    setExposeOpen(true);
  }, [fetchExposeStatus]);
  const closeExpose = useCallback((): void => setExposeOpen(false), []);
  return {
    exposeState,
    exposeDialogState: exposeState.error !== undefined ? { ...exposeState, error: exposeErrorText(exposeState.error) } : exposeState,
    exposeToken,
    exposeOpen,
    exposeHidden,
    exposeUrlChanged,
    exposeKicked,
    exposeGate,
    exposeAuthTick,
    openExpose,
    closeExpose,
    onExposeFrame,
    onExposeSuperseded,
    onExposeGateRetry,
    onExposeGateDismiss,
    onExposeEnable,
    onExposeDisable,
    exposeCustomHost,
    exposeCustomToken,
    exposeCustomEnabled,
    onExposeConfigure,
    onExposeCustomEnabled,
  };
}
