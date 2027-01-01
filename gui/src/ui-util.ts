/**
 * G8e-T2 共享 UI 小工具:relTime/errText 原三处本地复制(SettingsForm/SettingsShell/
 * ProjectMenu)抽一单源——行为逐字保持,既有测试面零破。
 */

import { msg } from './i18n';
import type { Connection } from './connection';

/** 编辑器原生图标模块级缓存(「应用启动时就加载」避免会话展开抖动):
 *  此前缓存是 ChatTopbar 组件态——每会话重挂即清,首帧回落小字形、图标到达跳 18px。
 *  模块级单例跨会话/跨重挂存续,App 启动即 prefetch,会话首帧直读命中零跳变 */
const editorIconCache = new Map<string, string>();
export const editorIconCached = (id: string): string | undefined => editorIconCache.get(id);
export const editorIconPut = (id: string, url: string): void => {
  editorIconCache.set(id, url);
};
/** 当前是否处于远程访问（手机/隧道）模式：
 *  ① sessionStorage 已落 `sx-expose='1'`（?tk= exchange 成功后持久到整个标签页会话）；
 *  ② 或 URL 携带 `?tk=`（首帧 exchange 落定前即生效，避免首帧闪现桌面本地打开钮）。
 *  远程模式下所有调用本机桌面应用的「打开」入口（顶栏编辑器/资源管理器、侧栏文件外部打开、
 *  产物卡本地编辑器下拉、目录外开回退）一律隐藏。 */
export function isRemoteExpose(): boolean {
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('sx-expose') === '1') return true;
  } catch {
    // 隐私档不可读 sessionStorage，退查 URL
  }
  try {
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('tk')) return true;
  } catch {
    // 非浏览器环境忽略
  }
  return false;
}

/** App 启动预取:编辑器清单+逐个原生图标(缺法/失败静默——回落集内字形兜底；远程模式无本地打开入口跳过) */
export const prefetchEditorIcons = (conn: Connection): void => {
  if (isRemoteExpose() || typeof conn.editorsList !== 'function') return;
  void conn.editorsList().then(
    (r) => {
      for (const e of r.editors) {
        if (editorIconCache.has(e.id)) continue;
        if (typeof conn.editorIcon !== 'function') continue;
        void conn.editorIcon(e.id).then(
          (ic) => editorIconPut(e.id, `data:${ic.mime};base64,${ic.data}`),
          () => undefined,
        );
      }
    },
    () => undefined,
  );
};

/** 相对时间(简易,纯刻度不带后缀):<60s 刚刚;<60m N分钟;<24h N小时;否则 N天(G14.118 中文单位) */
export function relTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return msg('app.util.now');
  if (diff < 3_600_000) { const m = Math.floor(diff / 60_000); return msg('app.util.minutes', { n: m }); }
  if (diff < 86_400_000) { const h = Math.floor(diff / 3_600_000); return msg('app.util.hours', { n: h }); }
  const d = Math.floor(diff / 86_400_000);
  return msg('app.util.days', { n: d });
}

/** 错误文案归一:Error.message 优先,否则 String(err)(Promise 拒因透出行内错误条) */
export function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** 系统默认浏览器外开单点(正文 URL/WebTab 外开都走 OS 默认浏览器):
 *  桌面壳经 preload 桥 shell.openExternal(OS 按默认浏览器关联承接,用户配置的 Chrome);
 *  window.open 在 Electron 里只开自家子窗,不是系统浏览器。浏览器态(无桥)回落 window.open。
 *  消费面:md 链接组件(正文/气泡 a 点击)、WebTab ↗ 钮 */
export function openExternalUrl(url: string): void {
  const bridge = window.sunshinexWindow;
  if (bridge?.openExternal !== undefined) void bridge.openExternal(url).catch(() => {});
  else window.open(url, '_blank', 'noopener,noreferrer');
}

/** tokens 格式(G14.17 自 Chat.tsx 导出共享):8400 → 8.4k tokens;840 → 840 tokens */
export function fmtTokens(n: number): string {
  // 「64802.0k tokens」:加 m 档(≥1e6),k/m 一位小数
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}m tokens`;
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k tokens` : `${n} tokens`;
}

/** token 速度格式(「显示 token 的速度...精确到小数点一位」;二轮裁定「TTFT 单独
 *  拆开」):纯解码速度=输出 tokens/解码秒(解码窗=genMs−ttftMs,首字等待不占窗)→「42.3 tok/s」
 *  恒一位小数。任一元缺场、输出为 0(端点不回 completion_tokens)或解码窗不足 500ms(分母过小示数
 *  抖动)回 undefined=消费面整项隐藏;旧档无 ttftMs 字段=整窗按解码计(行为同前) */
export function fmtSpeed(completionTokens: number | undefined, genMs: number | undefined, ttftMs?: number): string | undefined {
  if (completionTokens === undefined || genMs === undefined || completionTokens <= 0) return undefined;
  const decodeMs = genMs - (ttftMs ?? 0);
  if (decodeMs < 500) return undefined;
  return `${(completionTokens / (decodeMs / 1000)).toFixed(1)} tok/s`;
}

/** 平均首字延迟(TTFT)秒值(「TTFT 单独拆开显示」):ttftMs/ttftRounds →
 *  「1.2s」恒一位小数。轮数缺场/为 0(纯非流式端点无 TTFT 语义)回 undefined */
export function fmtTtftValue(ttftMs: number | undefined, ttftRounds: number | undefined): string | undefined {
  if (ttftMs === undefined || ttftRounds === undefined || ttftRounds <= 0 || ttftMs <= 0) return undefined;
  return `${(ttftMs / ttftRounds / 1000).toFixed(1)}s`;
}

/** 带标签形态(轮尾统计行用,弹层行有 .k 标签走 fmtTtftValue):「TTFT 1.2s」/「首字 1.2s」 */
export function fmtTtft(ttftMs: number | undefined, ttftRounds: number | undefined): string | undefined {
  const v = fmtTtftValue(ttftMs, ttftRounds);
  return v === undefined ? undefined : `${msg('app.util.ttft')} ${v}`;
}

/** 字节量格式(存储页体积/toast):B 直显,KB 起一位小数(≥100 取整) */
export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n < 1024) return `${Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = -1;
  do {
    v /= 1024;
    i += 1;
  } while (v >= 1024 && i < units.length - 1);
  return `${v >= 100 ? String(Math.round(v)) : v.toFixed(1)} ${units[i]!}`;
}

/** 路径段切分单点：双分隔符归一、空段滤除（disambiguateTabTitles 逐级上溯段构成消费；
 *  daemon 下发 POSIX 相对路径与 Windows 绝对路径两面同源）。 */
export function pathSegments(p: string): string[] {
  return p.split(/[\\/]+/).filter(Boolean);
}

/** 「打开」分体钮默认应用偏好键(技术债 D57③:字面量三处散布——ChatTopbar×2/
 *  Files×1——默认应用口径靠字符串耦合,收单点) */
export const OPEN_DEFAULT_KEY = 'sunshinex.open-default';

/** 文件系统绝对路径判定(浏览器无 node:path):Win 盘符/UNC;Posix 前导 /;远程工作区 URI 形态
 *  `ssh://<hostId>/<远端绝对路径>`(「从目录树还是无法打开文件,是不是有 ssh
 *  前缀」根修之一——joinWsPath 链上 DirectoryTab.absOf 已产出该形态,openFileFromTree 二次 join
 *  因不识形态双写前缀成垃圾路径)。开签/拖拽经 joinWsPath 的产物走此门;会话相对 md 图仍用
 *  normRel(剥前导 /)。 */
export function isAbsPath(p: string): boolean {
  const t = p.trim();
  if (t === '') return false;
  if (t.startsWith('ssh://')) return true;
  if (/^[a-zA-Z]:[\\/]/.test(t)) return true;
  if (t.startsWith('\\\\') || t.startsWith('//')) return true;
  return t.startsWith('/');
}

/** 远程工作区 URI 形态剥出远端绝对路径:`ssh://<hostId>/root/gitproj/a.py` → `/root/gitproj/a.py`
 *  (hostId 至首个 / 止,形态语义见主仓 src/config/root-scheme.ts 头注);非该形态原样,畸形无路径
 *  段返回空串。daemon /file 远端分支 remoteJoin 对 / 开头 q 即按远端绝对走——树开签/文件链接的
 *  joinWsPath 产物经此归一后可直读(同上实测根修之二)。 */
export function remoteAbsOf(p: string): string {
  const t = p.trim();
  if (!t.startsWith('ssh://')) return t;
  const i = t.indexOf('/', 6);
  return i === -1 ? '' : t.slice(i);
}

/** 剥 md/拖放畸形前缀(./ 叠层、file://)后判绝对;相对保留。目录点击/开签入参归一。 */
/** 文件行段锚解析(#L123 / #L123-L235,「文件预览支持 #L40-L57 查询同款」):
 *  md 链接/引用里的行段锚拆出为 {path,line,lineEnd}——打开预览后定位到起始行(行段则高亮整段);
 *  无锚原样返回。大小写不敏感(#l40 同认),行号须为正整数 */
export function splitLineAnchor(p: string): { path: string; line?: number; lineEnd?: number } {
  const m = /#L(\d+)(?:-L?(\d+))?$/i.exec(p);
  if (m === null) return { path: p };
  const line = Number(m[1]);
  const end = m[2] !== undefined ? Number(m[2]) : undefined;
  if (!(line > 0)) return { path: p }; // 非法行号(#L0)不拆,整串按原路径(不当锚误吞)
  const path = p.slice(0, m.index);
  return {
    path,
    line,
    ...(end !== undefined && end > line ? { lineEnd: end } : {}),
  };
}

export function cleanPathInput(p: string): string {
  let t = p.trim().replace(/^file:\/\//i, '');
  while (t.startsWith('./')) t = t.slice(2);
  return t;
}

/** 绝对路径落在哪个注册工作区(最长前缀命中);返回 root + 相对路径(posix /)。未命中 null。
 *  比较走大小写/分隔符无关;rel 从归一后前缀切,避免 root 与 abs 斜杠形态不一致时 slice 错位。 */
export function workspaceOfAbs(absPath: string, roots: readonly string[]): { root: string; rel: string } | null {
  const target = cleanPathInput(absPath).replace(/[\\/]+$/, '');
  if (target === '' || roots.length === 0) return null;
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const t = norm(target);
  const targetPosix = target.replace(/\\/g, '/').replace(/\/+$/, '');
  let best: { root: string; rel: string; len: number } | null = null;
  for (const root of roots) {
    const bare = root.replace(/[\\/]+$/, '');
    if (bare === '') continue;
    const r = norm(bare);
    if (t === r || t.startsWith(r + '/')) {
      const rel = t === r ? '' : targetPosix.slice(r.length).replace(/^\/+/, '');
      if (best === null || r.length > best.len) best = { root: bare, rel, len: r.length };
    }
  }
  return best === null ? null : { root: best.root, rel: best.rel };
}

/** 工作区根 + 相对 → 绝对;入参已绝对则原样(尾目录斜杠保留)。分隔随 root 形态。 */
export function joinWsPath(root: string, relOrAbs: string): string {
  const raw = relOrAbs.trim();
  if (raw === '' || root === '') return raw;
  if (isAbsPath(raw)) return raw;
  const sep = root.includes('\\') ? '\\' : '/';
  const base = root.replace(/[\\/]+$/, '');
  const rel = raw.replace(/^[\\/]+/, '');
  const dirMark = /[\\/]$/.test(raw);
  const joined = `${base}${sep}${rel.replace(/\\/g, sep)}`;
  return dirMark && !/[\\/]$/.test(joined) ? `${joined}${sep}` : joined;
}

/** 相对路径归一单点(技术债 G10 自 Files.tsx 上收——md 正文图片此前仅剥 file:// 头,
 *  `/docs/a.png`·`./docs/a.png` 形态在 Files 面可解析、MdImage 面 404 落 chip 的口径分叉根除):
 *  ./a/b 与 /a/b 都按会话根相对(前导斜杠剥掉)。Win 盘符/UNC 原样。
 *  跨项目绝对路径开签请先 isAbsPath 分流,勿经本函数(posix /... 会被当相对剥头)。
 *  消费面:md 图片 MdImage;Files 仅对非 abs 入参调用 */
export function normRel(p: string): string {
  const trimmed = p.trim();
  if (/^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return trimmed;
  let t = trimmed.replace(/\\/g, '/');
  while (t.startsWith('./')) t = t.slice(2);
  if (t.startsWith('/')) t = t.replace(/^\/+/, '');
  return t;
}


/** 路径 basename 单点（D34 口径收敛）：双分隔符归一（Windows 反斜杠/POSIX 斜杠）、
 *  空段滤除、无分隔符原样返回——daemon 下发 POSIX 相对路径与 Windows 绝对路径两面同源。 */
export function pathBasename(p: string): string {
  return pathSegments(p).pop() ?? p;
}

/** 外部拖拽落盘路径归一(「资源管理器拖文件/文件夹到输入框,自动解析成超链接」):
 *  绝对路径→@短写账本三元组;根在场且路径在根下→相对化(发送期 @ 展开口径),根外保绝对(展开成
 *  绝对路径 md 链接仍可打开);目录判定=末段无扩展名的启发(Explorer 拖拽不带类型标记,带扩展名
 *  的无尾斜杠目录罕见,误判仅影响芯片斜杠标记不影响链接)。win 反斜杠统一正斜杠,尾斜杠剥除 */
export function dropRefsOf(paths: string[], root?: string): Array<{ base: string; ledger: string }> {
  const r = root !== undefined && root !== '' ? root.replaceAll('\\', '/').replace(/\/+$/, '') : undefined;
  return paths.map((p) => {
    const norm = p.replaceAll('\\', '/').replace(/([^/])\/+$/, '$1');
    let ledger = norm;
    if (r !== undefined && norm.toLowerCase().startsWith(r.toLowerCase() + '/')) ledger = norm.slice(r.length + 1);
    const base = norm.split('/').filter(Boolean).pop() ?? norm;
    const isDir = !/\.[^./]+$/.test(base);
    return { base, ledger: isDir ? `${ledger}/` : ledger };
  });
}

/** 封顶 JSON map localStorage 持久化单点（D46 收敛：Chat scrollMem/侧栏 seenMap 同构两份）：
 *  读=缺档/坏档/隐私模式回空对象；写=按 recencyOf 降序截 cap 条落盘，存储满/禁用静默 */
export function loadStoredMap<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key);
    const obj = raw === null ? null : (JSON.parse(raw) as Record<string, T>);
    return obj !== null && typeof obj === 'object' ? obj : {};
  } catch {
    return {};
  }
}

export function persistCappedMap<T>(key: string, map: Record<string, T>, cap: number, recencyOf: (v: T) => number): void {
  try {
    const entries = Object.entries(map)
      .sort((a, b) => recencyOf(b[1]) - recencyOf(a[1]))
      .slice(0, cap);
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* 存储满/禁用:静默 */
  }
}

/** ISO 时刻 → 本地短时刻(创建时间回溯面):'2026-10-11T05:24:29.123Z' → '10-11 13:24' */
export function shortLocalTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

const p2 = (n: number): string => String(n).padStart(2, '0');

/** 毫秒时刻 → 本地短时戳(MM-DD HH:mm;待办/任务板卡头创建时间、Insight 行同源):
 *  旧档无时刻(≤0)或非法日期回退 '--:--' */
export function shortStampMs(ms: number): string {
  if (!(ms > 0)) return '--:--';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '--:--';
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** 毫秒时刻 → 本地时分秒（列表按日期分组后右侧时间列：`HH:mm:ss`；缺/非法回退 `--:--:--`） */
export function timeStampMs(ms: number): string {
  if (!(ms > 0)) return '--:--:--';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

/** 日期戳(团队页时间与记忆行同格式同字体):`2026-11-09` */
export function dateStampMs(ms: number): string {
  if (!(ms > 0)) return '----';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '----';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/** 时长(m→m:ss,h 进位 h:mm:ss;秒位定宽——tabular-nums 在 CSS 面)。Insight/智能体团队共用。 */
export function fmtDurMs(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** 毫秒时刻 → 消息时间(用户气泡/正文尾部):当天「HH:mm」、昨天「昨天 HH:mm」、
 *  更早「M月D日 HH:mm」(en: Yesterday HH:mm / M/D HH:mm)。now 注入供测试钉日界;非法日期回退 '--:--' */
export function messageTimeMs(ms: number, now: number = Date.now()): string {
  const d = new Date(ms);
  if (!(ms > 0) || Number.isNaN(d.getTime())) return '--:--';
  const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const dayStart = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((dayStart(new Date(now)) - dayStart(d)) / 86_400_000);
  if (days <= 0) return hm;
  if (days === 1) return msg('app.util.yesterdayAt', { time: hm });
  return msg('app.util.dateTime', { month: d.getMonth() + 1, day: d.getDate(), time: hm });
}

/** G14.69 原生工作区选择面(pickWorkspaceFolder,showDirectoryPicker+标记定位)已随「选择工作
 *  目录...」入口公共化退役(公共项目组件 Task C2:三消费点底部入口改开 ProjectCreateDialog,
 *  目录选择收编弹窗内三臂)——本单点连同胞类型一并摘除;daemon /workspace/locate 端点未动。 */

/** rAF 迭代收敛器单点(技术债 D54②:贴底追平×刻度跳转校正两份手写同口径循环收敛):
 *  每帧 measure() 取偏差——|delta|≤eps 记一帧稳定(连续 2 帧即收口),否则 apply(delta) 并清稳定计数;
 *  150 帧封顶(content-visibility 水合级联 24 帧封顶实测残差 87px 的口径,两处原值同源);el 离开
 *  DOM 提前终止。消费面:chaseScrollBottom(贴底,eps=1)/ChatRail jump(跳转,eps=2) */
/** 刷新转圈最短窗口(「全局刷新按钮都要转圈」):localhost 快照毫秒级即回,
 *  refreshing true→false 同帧翻转 React 不重绘转圈帧=「刷新不转圈」体感;统一 ≥500ms 展示窗 */
export function withMinSpin<T>(p: Promise<T>, ms = 500): Promise<T> {
  return Promise.all([p, new Promise<void>((resolve) => setTimeout(resolve, ms))]).then(([v]) => v);
}

export function rAFConverge(el: HTMLElement, measure: () => number, apply: (delta: number) => void, eps: number): void {
  let tries = 0;
  let stable = 0;
  const step = (): void => {
    if (!el.isConnected || tries > 150) return;
    tries += 1;
    const delta = measure();
    if (Math.abs(delta) <= eps) {
      stable += 1;
      if (stable >= 2) return;
    } else {
      stable = 0;
      apply(delta);
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** 跳底迭代校正:正文条目挂 content-visibility:auto,离屏只有估算高——一次
 *  scrollTo(scrollHeight) 落点偏短,且滚动中条目陆续水合、高度继续增长,要连点多次才真贴底
 *  (用户实测「回到底部要点几次」)。按贴底差逐帧追平(迭代骨架=rAFConverge 单点);主对话与
 *  子智能体转录页两处回到底部钮共用 */
export function chaseScrollBottom(el: HTMLElement): void {
  rAFConverge(
    el,
    () => el.scrollHeight - el.clientHeight - el.scrollTop,
    (delta) => {
      el.scrollTop += delta;
    },
    1,
  );
}

/** @短写插入核心（D72-③ 收敛）：composer caret 处插 `@base `+账本记账,内部拖入
 *  （onDropFile）与外部拖拽（onDropPaths）共用。base=短写文件名,value=账本值（绝对/相对路径,
 *  目录带尾斜杠内部标记）。pinCaret=rAF 钉光标到 token 后（内部拖入单插用,外部多路径不钉） */
export function insertRefBase(
  base: string,
  value: string,
  io: { get: () => string; set: (u: (prev: string) => string) => void; ta: () => HTMLTextAreaElement | null; ledger: Map<string, string>; pinCaret?: boolean },
): void {
  const ta = io.ta();
  const pos = ta?.selectionStart ?? io.get().length;
  io.ledger.set(base, value);
  io.set((prev) => prev.slice(0, pos) + `@${base} ` + prev.slice(pos));
  ta?.focus();
  if (io.pinCaret !== true) return;
  requestAnimationFrame(() => {
    const g = io.ta();
    if (g === null) return;
    const to = Math.min(pos + base.length + 2, g.value.length);
    g.setSelectionRange(to, to);
  });
}

/** 内部拖入载荷解析+插入单点：rel 尾斜杠=目录内部标记（插入文本不带斜杠——用户裁定,记账保
 *  标记值供芯片/展开判目录）,基名取最后一段 */
export function insertRefToken(
  rel: string,
  io: { get: () => string; set: (u: (prev: string) => string) => void; ta: () => HTMLTextAreaElement | null; ledger: Map<string, string> },
): void {
  const bare = rel.replace(/[\/]+$/, '');
  const isDir = bare !== rel;
  const base = bare.split(/[\/]/).filter(Boolean).pop() ?? bare;
  insertRefBase(base, isDir ? `${bare}/` : bare, { ...io, pinCaret: true });
}

/** $/# 引用面板 pick 插入共用件（D85 收敛：键面 Enter/五处点击「sym+名 token 区间 splice+收
 *  面板」六份逐字核——insertRefPick 单点后六面同式：分隔符守卫（锚位前贴芯片尾沿
 *  无空白时补半角空格,否则 tokenizer (^|\s) 不识别=引用渲染成白文）、尾随空格即终态、名称
 *  显形（发送期 expandRefNames 还原 id）。pinTo 缺席=键盘路（textarea 已
 *  焦点,不钉不focus）;在座=点击路 G14.211 光标钉插入 token 右沿） */
export function insertRefPick(
  setText: (updater: (prev: string) => string) => void,
  opts: { sym: '$' | '#'; label: string; atFrom: number; queryLen: number; close: () => void; pinTo?: () => HTMLTextAreaElement | null },
): void {
  const atEnd = opts.atFrom + 1 + opts.queryLen;
  setText((prev) => {
    const head = prev.slice(0, opts.atFrom);
    const sep = head !== '' && /\S$/.test(head) ? ' ' : '';
    return head + sep + `${opts.sym}${opts.label} ` + prev.slice(Math.max(atEnd, opts.atFrom));
  });
  opts.close();
  const pin = opts.pinTo;
  if (pin === undefined) return;
  pin()?.focus();
  requestAnimationFrame(() => {
    const ta = pin();
    if (ta === null) return;
    const to = Math.min(opts.atFrom + opts.label.length + 2, ta.value.length);
    ta.setSelectionRange(to, to);
  });
}

/** @文件面板 pick 插入共用件（D86 收敛：键盘/点击两路六份「pathBasename+pickRelRef 记账+@token
 *  区间 splice+收面板」逐字核；G14.211 光标钉 ×4 同式随 pinTo 收编——钉在插入 token 右沿
 *  @+名+空格,旧光标位恢复=token 中间）。返回短写 base（入账键=显形名）。 */
export function applyFilePick(
  pickRelRef: { current: Map<string, string> },
  setText: (updater: (prev: string) => string) => void,
  opts: { rel: string; atFrom: number; queryLen: number; close: () => void; pinTo?: () => HTMLTextAreaElement | null },
): string {
  const base = pathBasename(opts.rel);
  pickRelRef.current.set(base, opts.rel);
  const atEnd = opts.atFrom + 1 + opts.queryLen;
  setText((prev) => prev.slice(0, opts.atFrom) + `@${base} ` + prev.slice(Math.max(atEnd, opts.atFrom)));
  opts.close();
  const pin = opts.pinTo;
  if (pin !== undefined) {
    pin()?.focus();
    requestAnimationFrame(() => {
      const ta = pin();
      if (ta === null) return;
      const to = Math.min(opts.atFrom + base.length + 2, ta.value.length);
      ta.setSelectionRange(to, to);
    });
  }
  return base;
}

/** daemon 提交面 busy 冲突判别（connection 裸抛格式单点 `<path> -> 409`）：上一 run 刚结束的
 *  收束尾窗里 GUI 已视 idle 而 daemon 仍 busy,submit 撞 409——临界窗不倒错误条,转队列语义
 *  (steer)承接的判据单点,submitText 与队列「立即发送」两路共用 */
export function isSubmitBusy(err: unknown): boolean {
  return err instanceof Error && err.message.endsWith('-> 409');
}

/** 跳转定位行级蓝亮(推翻「跳转定位不加闪光」旧裁定):
 *  跨页签跳转落点打 `.jump-hl` **整体蓝底**(非描边)3 秒——确认点击已生效+对应关系;
 *  ①点击被亮的行立即熄灭 ②重复点击触发点重新计时 ③**同一面板内同时只亮一行**
 *  (scope=落点最近的 .insight-tab 面板根;跨面板互不影响)。纯 DOM 类+登记表,不经 React
 *  状态(与既有 imperative scrollIntoView 定位同型);重渲染换节点=自然消失 */
const jumpLit = new WeakMap<Element | Document, { el: Element; timer: number }>();
/** 面板首行点亮(「点击顶部的后台任务/待办/计划书/团队任务等触发点也要高亮」):
 *  顶栏计数钮开的是「无特定落点」的页签——点亮面板**第一行**作落点确认。页签体懒加载+数据
 *  异步到位,轮询可见 .sx-tabbody 至 2.5s 上限;无行面页签(diff/文件)轮询自然过期零副作用。
 *  后台任务特例(「后台任务绑定错误,显示到了第一个」):顶栏计数语义=
 *  **运行中**任务数,落点应绑运行中的那一行(多运行中取列表靠前=最近启动),无运行中才回落首行 */
const PANEL_ROW_SELECTORS = '.tb-card, .tb-task-main, .todo-card, .mem-row, li[data-skill-id]';
export function lightFirstPanelRow(type: string, deadline: number = performance.now() + 2500): void {
  // 先等目标页签成为活动页签(开签 state 提交是异步的,立即查会点亮旧活动面板首行——实测记忆/待办错位根因)
  const activeSel = String.raw`.sx-tab.active[data-type="${type}"]`;
  if (document.querySelector(activeSel) === null) {
    if (performance.now() > deadline) return;
    requestAnimationFrame(() => lightFirstPanelRow(type, deadline));
    return;
  }
  const body = document.querySelector<HTMLElement>('.sx-tabbody:not([style*="none"])');
  const rows = [...(body?.querySelectorAll<HTMLElement>(PANEL_ROW_SELECTORS) ?? [])];
  const el = (type === 'bgtasks' ? rows.find((r) => r.querySelector('.bg-running') !== null) : undefined)
    ?? rows[0]
    ?? null;
  if (el !== null) {
    markJumpHighlight(el);
    return;
  }
  if (performance.now() > deadline) return;
  requestAnimationFrame(() => lightFirstPanelRow(type, deadline));
}

/** 跳转落点高亮时长（ms）：行级/面板行同节拍，3 秒自熄 + 点击即熄 */
export const JUMP_HIGHLIGHT_MS = 3000;

export function markJumpHighlight(el: Element, ms = JUMP_HIGHLIGHT_MS): void {
  const scope = el.closest('.insight-tab') ?? el.ownerDocument;
  const prev = jumpLit.get(scope);
  if (prev !== undefined) {
    window.clearTimeout(prev.timer);
    prev.el.classList.remove('jump-hl');
    jumpLit.delete(scope);
  }
  el.classList.add('jump-hl');
  const clear = (): void => {
    window.clearTimeout(timer);
    el.classList.remove('jump-hl');
    el.removeEventListener('click', clear, true);
    if (jumpLit.get(scope)?.el === el) jumpLit.delete(scope);
  };
  const timer = window.setTimeout(clear, ms);
  el.addEventListener('click', clear, true); // 点被亮的行立即熄灭(捕获=先于行内 toggle)
  jumpLit.set(scope, { el, timer });
}

/** 工作区行显名单点（原落 sidebar/project-menu-util,Q 类 tabs→sidebar 反向腿收敛——
 *  SunxBoardTab/sidebar 双域消费中性直连）：显示名别名优先,回 basename,再回 slug */
export function wsName(row: { root?: string; slug: string; name?: string }): string {
  const alias = (row.name ?? '').trim();
  if (alias !== '') return alias; // 显示名别名优先(rename 面;无别名回 basename)
  if (row.root !== undefined && row.root !== '') {
    const base = pathBasename(row.root);
    if (base !== '') return base;
  }
  return row.slug;
}

/** 默认锚行判定单点（2026-12-18 统一收敛，不兼容旧数据）：只读 daemon `/workspaces` 行
 *  `isDefault` 字段（daemon 按 root 末段 isDefaultWorkspaceSlug 单点实时算出，普通行显式 false）。
 *  行场景一律走本单点，不回落路径、不复用用户可改的 name 别名。 */
export function isDefaultWorkspaceRow(r: { isDefault?: boolean }): boolean {
  return r.isDefault === true;
}

/** 默认锚路径判定（仅路径字符串场景：调度任务 root、编辑态出生根、欢迎页 picked 等无行对象处）：
 *  末段 `default` 字面哨兵 / 标准锚点目录 `sunshinex-default`。有行对象处用 isDefaultWorkspaceRow。 */
export function isDefaultWorkspacePath(root: string | undefined): boolean {
  const nm = pathBasename(root ?? '');
  return nm === 'default' || nm === 'sunshinex-default';
}


/** 设置窗格跳转事件（「项目下拉框远程项目三个点加远程主机配置,点击跳转设置页」）：
 *  ProjectSelect 行菜单「远程主机配置」等「任意层级直达设置窗格」场景——窗口事件解耦
 *  （AUTH_RESTORED_EVENT 先例），弹窗族/深层页面零 prop 钻透；App 壳监听后
 *  openSettingsPaneStable(detail)（'remote'=远程主机窗格,SettingsShell pane id 单点） */
export const OPEN_SETTINGS_PANE_EVENT = 'sx-open-settings-pane';

export function openSettingsPane(pane: string): void {
  window.dispatchEvent(new CustomEvent<string>(OPEN_SETTINGS_PANE_EVENT, { detail: pane }));
}


/** Windows 宿主机绝对路径判据（文件读面形状判机）：盘符（C:/ C:\）或 UNC（\...）——
 *  远程会话里该形态=宿主机（daemon 机器）绝对路径，直走本机读；POSIX /... 形态不算（远端/本机
 *  双可能，读面先会话设备 404 再回退本机） */
export function isWinAbs(p: string): boolean {
  return /^[A-Za-z]:[\/]/.test(p) || p.startsWith('\\');
}

/** 模型显示名(G12 二轮,自 EntryViews 中性外提——模型命名语汇归 util 叶):剥 provider 前缀
 *  ——'openai/gpt-5.2' → 'gpt-5.2'(id 全文留 title);空值回落「选择模型」
 *  （「去掉默认模型占位」:清单未加载/无选择即引导选择,不再显示「默认模型」） */
export function baseModelName(id: string | undefined): string {
  if (id === undefined || id === '') return msg('app.model.selectPlaceholder');
  return pathBasename(id);
}

/** 固定定位弹层菜单 z（session-row-menu/TabStrip 新签弹层两站点单点）：CSS 层级梯（抽屉 95/窗控 90/
 *  模态 120）之上的 fixed 菜单层——高于模态不取（弹层菜单不遮模态），取 200 兜住浮窗抽屉与
 *  fixed 簇全部组合。D75 命名常量先例同径 */
export const FIXED_MENU_POP_Z = 200;

/** palette 游标环绕夹紧单点（D142③，上/下键循环导航共用）：先夹进 [0,len-1] 再按向环绕——
 *  len 收缩后旧游标越界不丢命中；len≤0 不适用（调用面先行判空）。 */
export function clampWrapActive(active: number, len: number, forward: boolean): number {
  const cur = Math.min(active, len - 1);
  return forward ? (cur + 1) % len : (cur - 1 + len) % len;
}
