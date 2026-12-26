import { createContext, useContext } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { Cloud, Command, ListTodo, MessageSquare, MessagesSquare, Sparkles, SquareTerminal, Users } from 'lucide-react';
import { AgentLogo } from './agent-logo';
import { SunxIcon } from '../sunx-icon';
import { platformMeta } from '../channel-platforms';
import { createPersistedRegistry } from './persisted-registry';
import type { RefItem } from '../ref-palette';

/**
 * 实体芯片引用单点：会话（本地项目 / 远程 SSH / SUNX / 通道 / SUNX 群聊）、
 * 子智能体（同步 / 异步 / 智能体团队成员）、智能体团队 / 板任务、后台命令、技能/命令引用的统一
 * 解析、输入框草稿 token 账本、发送期展开、编辑回填折回与双面芯片渲染。
 *
 * 持久化 / 模型协议口径（「统一使用 mdlink 协议」）：
 * - 全部实体（含 $/# 面板的子智能体/团队/成员/板任务）统一为语义 Markdown 链接：
 *   `[名称](kind:id)`——输入框用 ⟦  名称⟧ 短 token（14px 图标位内建在原文里，镜像零漂移），
 *   发送期展开成同一 mdlink；正文/气泡/队列同一渲染件（EntityLinkChip）。
 * - kind 词表：session:/remote:/sunx:/channel:/group:/subagent:/member:/team:/board:/bg:/
 *   skill:/cmd:。磁盘路径一律不判实体（路径=文件芯片）。
 */

export type EntityRefKind =
  | 'session'
  | 'remote'
  | 'sunx'
  | 'channel'
  | 'group'
  | 'subagent'
  | 'member'
  | 'team'
  | 'board'
  | 'bg'
  | 'skill'
  | 'cmd';

export interface EntityRef {
  readonly kind: EntityRefKind;
  readonly id: string;
  readonly label: string;
  /** 会话 .jsonl / 群聊 room.jsonl / 可选任务 .log 磁盘绝对路径 */
  readonly file?: string;
  /** 通道平台标识（feishu / telegram 等，渲染对应平台图标） */
  readonly platform?: string;
  /** 所属工作区根（可选，用于辅助展示） */
  readonly root?: string;
  /** 外置智能体条目 id（产品图标路由键；目录/live 成员带入） */
  readonly externalAgent?: string;
}

/** 自定义拖拽 MIME（与 text/sunshinex-file 并列，互不干扰） */
export const ENTITY_DRAG_MIME = 'text/sunshinex-entity';

/** 头部图标占位空格（与 RefTokenChip 逐字节同口径：⟦ + 3 空格 ≈ 17.7px 容 14px mask 图标） */
export const ENTITY_TOKEN_PAD = '   ';

/** 会话元数据轻缓存：侧栏 / + 面板装载时回填，用于在自定义容器目录或裸协议下补齐精确类型与平台图标 */
interface SessionMetaHint {
  readonly kind?: EntityRefKind;
  readonly platform?: string;
  readonly title?: string;
  readonly file?: string;
}
const sessionMetaRegistry = new Map<string, SessionMetaHint>();

export function registerSessionMetaHint(id: string, hint: SessionMetaHint): void {
  if (id === '') return;
  const prev = sessionMetaRegistry.get(id);
  sessionMetaRegistry.set(id, { ...prev, ...hint });
}

export function lookupSessionMetaHint(id: string): SessionMetaHint | undefined {
  return sessionMetaRegistry.get(id);
}

/** 实体跳转句柄（App 壳层单点注册，身份守卫卸载——与 mention.tsx setRefOpenHandler 同款先例） */
type EntityOpenFn = (ref: EntityRef) => void;
let entityOpenHandler: EntityOpenFn | null = null;
export function setEntityOpenHandler(fn: EntityOpenFn | null): () => void {
  entityOpenHandler = fn;
  return () => {
    if (entityOpenHandler === fn) entityOpenHandler = null;
  };
}
export function getEntityOpenHandler(): EntityOpenFn | null {
  return entityOpenHandler;
}

/** 正文 Markdown 消费的跳转上下文（AppShellPanes 注入） */
export const EntityOpenerContext = createContext<EntityOpenFn | null>(null);

function decodeHrefSafe(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Markdown 链接目标编码：统一正斜杠，仅转义会截断链接的空白与括号，保留盘符/路径/中文可读性 */
export function encodeEntityHrefPath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/[\s()<>]/g, (ch) => encodeURIComponent(ch));
}

/** 构造发给模型/落盘的链接目标（「路径解析匹配不稳定,统一专业协议格式」：
 *  全实体一律语义协议 `kind:id`——磁盘路径不再作链接目标,路径=文件芯片,两不打架） */
export function formatEntityHref(ref: EntityRef): string {
  if (ref.kind === 'channel' && ref.platform !== undefined && ref.platform !== '') {
    return `channel:${ref.platform}:${encodeEntityHrefPath(ref.id)}`;
  }
  return `${ref.kind}:${encodeEntityHrefPath(ref.id)}`;
}

/** 构造发给模型/落盘的标准 Markdown 超链接 `[名称](目标)` */
export function formatEntityMdLink(ref: EntityRef): string {
  const label = (ref.label || ref.id)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .trim();
  return `[${label || ref.id}](${formatEntityHref(ref)})`;
}

/**
 * 解析 Markdown 链接 href → 实体引用（「统一专业协议格式,路径解析匹配
 * 不稳定」）：**仅显式语义协议**（session:/sunx:/channel:/group:/subagent:/bgsub:/member:/
 * team:/board:/bg:）判实体；磁盘路径一律回落普通文件芯片（日志/转录 .jsonl 都是文件），两类
 * 意图不打架。非实体链接返回 null。
 */
/** 链接文本就是目标本身（自动链接 `<session:id>` / 模型直写 `[session:id](session:id)`）：
 *  不能拿它当显示名（会透出 session:/team: 等原始协议字段），交 parse 回退到元信息标题/短名。 */
export function isRawEntityTargetLabel(label: string, href: string): boolean {
  const norm = (s: string): string => decodeHrefSafe(s.trim()).replace(/^<(.+)>$/, '$1').replace(/\\/g, '/');
  const l = norm(label);
  const h = norm(href);
  return l !== '' && h !== '' && l === h;
}

/** 原始目标字段的兜底显形名：剥协议前缀与锚/查询串后取末段（不外露 scheme: 全串） */
export function rawLinkFallbackLabel(href: string): string {
  const dec = decodeHrefSafe(href.trim()).replace(/^<(.+)>$/, '$1');
  const rest = dec.replace(/^[a-z][a-z0-9+.-]{1,}:/i, '').split(/[?#]/)[0] ?? '';
  const cleaned = rest.replace(/^\/+|\/+$/g, '');
  return cleaned.split(/[\\/]/).filter((x) => x !== '').pop() ?? '';
}

export function parseEntityHref(
  rawHref: string,
  opts?: {
    label?: string;
  },
): EntityRef | null {
  const trimmed = rawHref.trim().replace(/^<(.+)>$/, '$1');
  if (trimmed === '' || /^(https?:|\/\/|mailto:|#)/i.test(trimmed)) return null;
  const decoded = decodeHrefSafe(trimmed);
  const labelOf = (fallback: string): string => {
    const l = opts?.label?.trim();
    return l !== undefined && l !== '' ? l : fallback;
  };

  // 1) 显式语义协议（多字母前缀，绝不与 Windows 盘符 C:/ 冲突）
  const schemeM = /^(session|remote|sunx|channel|group|subagent|bgsub|member|team|board|bg|skill|cmd):(.+)$/i.exec(decoded);
  if (schemeM !== null) {
    const rawScheme = schemeM[1]!.toLowerCase();
    const rest = schemeM[2]!.trim();
    if (rest === '') return null;
    if (rawScheme === 'channel') {
      const colonIdx = rest.indexOf(':');
      if (colonIdx > 0 && colonIdx < rest.length - 1) {
        const plat = rest.slice(0, colonIdx);
        const id = rest.slice(colonIdx + 1);
        const hint = lookupSessionMetaHint(id);
        return { kind: 'channel', id, platform: plat || hint?.platform, label: labelOf(hint?.title ?? id), ...(hint?.file !== undefined ? { file: hint.file } : {}) };
      }
      const hint = lookupSessionMetaHint(rest);
      return { kind: 'channel', id: rest, ...(hint?.platform !== undefined ? { platform: hint.platform } : {}), label: labelOf(hint?.title ?? rest), ...(hint?.file !== undefined ? { file: hint.file } : {}) };
    }
    const kind: EntityRefKind = rawScheme === 'bgsub' ? 'subagent' : (rawScheme as EntityRefKind);
    const hint = (kind === 'session' || kind === 'remote' || kind === 'sunx' || kind === 'group')
      ? lookupSessionMetaHint(rest)
      : undefined;
    const effectiveKind = kind === 'session' && hint?.kind !== undefined ? hint.kind : kind;
    const fallbackLabel = (kind === 'skill' || kind === 'cmd') ? (rest.split(':').pop() || rest) : rest;
    return {
      kind: effectiveKind,
      id: rest,
      label: labelOf(hint?.title ?? fallbackLabel),
      ...(hint?.platform !== undefined ? { platform: hint.platform } : {}),
      ...(hint?.file !== undefined ? { file: hint.file } : {}),
    };
  }

  // 2) 磁盘路径一律**不**判实体（「路径就是文件,协议才是实体」——路径解析
  //  匹配不稳定:agent 想展示 .jsonl 日志文件被误判成会话芯片,意图无法从路径区分）。会话/群聊/
  //  任务等引用只走上方显式语义协议(session:/sunx:/channel:/group:/subagent:/member:/team:/
  //  board:/bg:),任务日志 <dataDir>/tasks/<id>.log 与会话 .jsonl 均回落普通文件芯片(点击=文件
  //  预览,模型照旧按路径 read)。

  return null;
}

// ─── 输入框草稿 token 账本 + 全局在途持久化注册表（与 refContentRegistry 同构） ───

const ENTITY_REG_KEY = 'sunshinex:entity-ref-registry';
/** `$id`/`#id` → 显示名（旧文本 token 的补名回退；实体 chip 铸造/持久档装载时写入） */
const entityMentionLabels = new Map<string, string>();
function indexMentionLabel(ref: EntityRef): void {
  if (ref.label === '') return;
  if (ref.kind === 'team' || ref.kind === 'board') entityMentionLabels.set(`#${ref.id}`, ref.label);
  else if (ref.kind === 'subagent' || ref.kind === 'member') entityMentionLabels.set(`$${ref.id}`, ref.label);
}
export function entityLabelOfMention(sym: '$' | '#', id: string): string | undefined {
  return entityMentionLabels.get(`${sym}${id}`);
}

const { registry: entityRefRegistryTyped, persist: persistEntityRegistry } = createPersistedRegistry<EntityRef>(
  ENTITY_REG_KEY,
  60,
  (raw) => {
    if (raw === null || typeof raw !== 'object') return undefined;
    const v = raw as Partial<EntityRef>;
    if (typeof v.kind !== 'string' || typeof v.id !== 'string' || typeof v.label !== 'string') return undefined;
    const ref = v as EntityRef;
    indexMentionLabel(ref); // 装载面同入 $/# 补名索引(与铸造面同口径)
    return ref;
  },
);
export const entityRefRegistry = entityRefRegistryTyped;

export function entityRefRegister(token: string, ref: EntityRef): void {
  entityRefRegistry.set(token, ref);
  indexMentionLabel(ref);
  persistEntityRegistry();
}

export function entityRefConsume(token: string): void {
  if (entityRefRegistry.delete(token)) persistEntityRegistry();
}

export function lookupEntityRef(token: string, ledger?: ReadonlyMap<string, EntityRef>): EntityRef | undefined {
  return ledger?.get(token) ?? entityRefRegistry.get(token);
}

function cleanEntityDisplayLabel(raw: string, fallback: string): string {
  const s = raw
    .replace(/[⟦⟧\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = s !== '' ? s : fallback;
  return base.length > 48 ? `${base.slice(0, 47)}...` : base;
}

/** 铸造输入框内短原子 token `⟦   显示名⟧` 并落账（同名异实体自动补 ·2 消歧；同实体复插复用同键） */
export function mintEntityToken(
  ref: EntityRef,
  draftText: string,
  ledger: Map<string, EntityRef>,
): string {
  const base = cleanEntityDisplayLabel(ref.label, ref.id);
  const sameEntity = (existing: EntityRef | undefined): boolean =>
    existing !== undefined && existing.kind === ref.kind && existing.id === ref.id;

  // 若草稿账本已有同一实体的键且仍存在于草稿/账本，优先复用稳定显示名
  for (const [tok, ex] of ledger) {
    if (sameEntity(ex)) {
      ledger.set(tok, ref);
      entityRefRegister(tok, ref);
      return tok;
    }
  }

  for (let n = 1; n <= 99; n += 1) {
    const name = n === 1 ? base : `${base}·${n}`;
    const tok = `⟦${ENTITY_TOKEN_PAD}${name}⟧`;
    const exLedger = ledger.get(tok);
    const exGlobal = entityRefRegistry.get(tok);
    const occupiedInDraft = draftText.includes(tok) && !sameEntity(exLedger ?? exGlobal);
    const conflictLedger = exLedger !== undefined && !sameEntity(exLedger);
    if (!occupiedInDraft && !conflictLedger) {
      ledger.set(tok, ref);
      entityRefRegister(tok, ref);
      return tok;
    }
  }
  const fallback = `⟦${ENTITY_TOKEN_PAD}${base}·${ref.id.slice(-4)}⟧`;
  ledger.set(fallback, ref);
  entityRefRegister(fallback, ref);
  return fallback;
}

/** 实体 chip 插入单点（拖拽放置 / + 面板选择共用）：在光标处落 `⟦   显示名⟧ ` 并记账、自动补前导空格、焦点回输入框并钉光标到芯片右沿 */
export function insertEntityChip(
  ref: EntityRef,
  io: {
    get: () => string;
    set: (u: (prev: string) => string) => void;
    ta: () => HTMLTextAreaElement | null;
    ledger: Map<string, EntityRef>;
  },
): void {
  const ta = io.ta();
  const prev = io.get();
  const pos = ta?.selectionStart ?? prev.length;
  const tok = mintEntityToken(ref, prev, io.ledger);
  const before = prev.slice(0, Math.min(pos, prev.length));
  const sep = before !== '' && !/\s$/.test(before) ? ' ' : '';
  io.set((cur) => {
    const p = Math.min(pos, cur.length);
    const head = cur.slice(0, p);
    const s = head !== '' && !/\s$/.test(head) ? ' ' : '';
    return head + s + `${tok} ` + cur.slice(p);
  });
  ta?.focus();
  requestAnimationFrame(() => {
    const g = io.ta();
    if (g === null) return;
    const to = Math.min(pos + sep.length + tok.length + 1, g.value.length);
    g.setSelectionRange(to, to);
  });
}

/** @ 面板实体行选中插入（「@ 也能显示会话,后台命令,任务」；镜像 insertRefPick 单点：
 *  替换 @query 区间为 `⟦   显示名⟧ ` 短原子 token，分隔符守卫+尾随空格即终态，落账并关面板 */
export function insertEntityPick(
  ref: EntityRef,
  opts: { atFrom: number; queryLen: number; get: () => string; setText: (u: (prev: string) => string) => void; ledger: Map<string, EntityRef>; close: () => void; pinTo?: () => HTMLTextAreaElement | null },
): void {
  const tok = mintEntityToken(ref, opts.get(), opts.ledger);
  const head = opts.get().slice(0, opts.atFrom);
  const sep = head !== '' && /\S$/.test(head) ? ' ' : '';
  opts.setText((prev) => {
    const h = prev.slice(0, opts.atFrom);
    const s = h !== '' && /\S$/.test(h) ? ' ' : '';
    return h + s + tok + ' ' + prev.slice(Math.max(opts.atFrom + 1 + opts.queryLen, opts.atFrom));
  });
  opts.close();
  // 光标钉插入 token 后沿（$/# 面板替换触发词后必须落位在 chip 之后，否则光标卡在 token 中间）
  const ta = opts.pinTo?.();
  if (ta !== undefined && ta !== null) {
    ta.focus();
    requestAnimationFrame(() => {
      const to = Math.min(opts.atFrom + sep.length + tok.length + 1, ta.value.length);
      ta.setSelectionRange(to, to);
    });
  }
}

/** 发送期展开：把输入框里的实体 `⟦   名称⟧` token 展开为 `[名称](绝对路径或协议)`；片段 token 原样留给 expandRefContents */
export function expandEntityRefs(text: string, ledger?: ReadonlyMap<string, EntityRef>): string {
  if (!text.includes('⟦')) return text;
  return text.replace(/⟦[^⟧]{1,120}⟧/g, (raw) => {
    const ref = lookupEntityRef(raw, ledger);
    if (ref === undefined) return raw;
    return formatEntityMdLink(ref);
  });
}

/** 文件链接反折叠锚(href → @文件 token;实体 href 已由 parseEntityHref 先行消费):与
 *  expandFileRefs 展开形互逆——`./rel#L30-L35`→`rel:L30-L35`(剥 ./ 前缀,#L 行锚转 :L),
 *  绝对路径(win 盘符/posix 根)原样,目录尾斜杠保留;非路径形(web url/bare 相对名)不折叠 */
function fileRefTokenOfHref(href: string): string | null {
  let core: string;
  if (href.startsWith('./')) core = href.slice(2);
  else if (/^[A-Za-z]:[\\/]/.test(href) || href.startsWith('/')) core = href;
  else return null;
  const hashM = /#(L\d+(?:-L\d+)?)$/.exec(core);
  const lines = hashM !== null ? hashM[1] : '';
  if (hashM !== null) core = core.slice(0, hashM.index);
  if (core === '' || core.includes('#')) return null;
  return `@${core}${lines !== '' ? `:${lines}` : ''}`;
}

/** 编辑回填 / 队列退回 / 粘贴反折叠：把 `[名称](.../sessions/<id>.jsonl)` 或实体协议链接折回输入框 `⟦   名称⟧` chip 并落账 */
export function rebuildEntityTokens(
  text: string,
  ledger: Map<string, EntityRef> = entityRefRegistry,
): string {
  if (!text.includes('](')) return text;
  let running = text;
  running = running.replace(/\[([^\]\n]+)\]\(([^()\s]+)\)/g, (raw, label: string, href: string) => {
    const rawLabel = isRawEntityTargetLabel(label, href);
    const parsed = parseEntityHref(href, rawLabel ? undefined : { label });
    if (parsed !== null) return mintEntityToken(parsed, running, ledger);
    // 文件链接反折叠(「有超链接的回到编辑光标跑到最后」):@文件引用发送期
    // 展开([名](./相对#L..)/[名](绝对))原样滞留输入框=textarea 按原文排版而高亮层按 chip 紧凑
    // 排版,宽度错位使光标/点击落点飞出可视文本末尾;折回 @token(锚 #L→:L,剥 ./ 前缀)与
    // expandFileRefs 展开互逆,重发展开零漂移
    return fileRefTokenOfHref(href) ?? raw;
  });
  return running;
}

/** 拖拽载荷编解码（text/sunshinex-entity） */
export function serializeEntityDrag(ref: EntityRef): string {
  return JSON.stringify(ref);
}

export function parseEntityDrag(raw: string): EntityRef | null {
  if (raw === '') return null;
  try {
    const obj = JSON.parse(raw) as Partial<EntityRef> | null;
    if (obj === null || typeof obj !== 'object') return null;
    if (typeof obj.kind !== 'string' || typeof obj.id !== 'string' || obj.id === '') return null;
    const validKinds: ReadonlySet<string> = new Set([
      'session', 'remote', 'sunx', 'channel', 'group', 'subagent', 'member', 'team', 'board', 'bg', 'skill', 'cmd',
    ]);
    if (!validKinds.has(obj.kind)) return null;
    return {
      kind: obj.kind as EntityRefKind,
      id: obj.id,
      label: typeof obj.label === 'string' && obj.label !== '' ? obj.label : obj.id,
      ...(typeof obj.file === 'string' && obj.file !== '' ? { file: obj.file } : {}),
      ...(typeof obj.platform === 'string' && obj.platform !== '' ? { platform: obj.platform } : {}),
      ...(typeof obj.root === 'string' && obj.root !== '' ? { root: obj.root } : {}),
    };
  } catch {
    return null;
  }
}

// ─── 视觉图标、CSS mask 类与悬浮提示 ───

/** 输入框高亮层 CSS mask 类名（零 DOM 宽度偏移，与 .hn-ref-pad.ico-* 同族） */
export function entityComposerIcoClass(kind: EntityRefKind, platform?: string): string {
  switch (kind) {
    case 'remote': return 'ico-remote';
    case 'sunx': return 'ico-sunx';
    case 'channel':
      if (platform === 'feishu') return 'ico-feishu';
      if (platform === 'telegram') return 'ico-telegram';
      return 'ico-session';
    case 'group': return 'ico-group';
    case 'subagent':
    case 'member': return 'ico-subagent';
    case 'team': return 'ico-team';
    case 'board': return 'ico-board';
    case 'bg': return 'ico-term';
    case 'skill': return 'ico-skill';
    case 'cmd': return 'ico-cmd';
    case 'session':
    default: return 'ico-session';
  }
}

/** 统一 14px 类型图标前缀（正文 / 用户气泡 / + 面板共用，满足 icon-min ≥ 14px） */
export function EntityChipIcon({ kind, platform, agent, external, id }: { kind: EntityRefKind; platform?: string; agent?: string; external?: string; id?: string }): JSX.Element {
  // /btw /side（随开随发的客户端拦截命令）=纯名称芯片,不渲染 ⌘ 小图标(2026-12-26 用户裁定)
  if (kind === 'cmd' && (id === 'btw' || id === 'side')) {
    return <span className="entity-chip-ico" aria-hidden="true" />;
  }
  switch (kind) {
    case 'sunx':
      return <SunxIcon size={14} strokeWidth={1.75} className="entity-chip-ico" />;
    case 'remote':
      return <Cloud size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'channel': {
      const Icon = platformMeta(platform).Icon;
      return <Icon size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    }
    case 'group':
      return <MessagesSquare size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'subagent':
    case 'member':
      return <AgentLogo external={external} label={agent} size={14} className="entity-chip-ico" />;
    case 'team':
      return <Users size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'board':
      return <ListTodo size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'bg':
      return <SquareTerminal size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'skill':
      return <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'cmd':
      return <Command size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'session':
    default:
      return <MessageSquare size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
  }
}

/** $/# 面板行 → 统一实体引用（「子智能体/团队协议与正文一致，统一 mdlink」）：
 *  $=子智能体（目录）/本会话成员，#=团队（本会话/目录）/板任务。面板选择走 chips 插入单点，
 *  发送期展开 `[名称](kind:id)`，气泡/正文同一 EntityLinkChip 渲染。 */
export function entityRefOfRefItem(item: RefItem): EntityRef {
  const label = item.name !== '' ? item.name : item.id;
  if (item.sym === '$') {
    const base = item.section === 'Live members'
      ? { kind: 'member' as const, id: item.id, label }
      : { kind: 'subagent' as const, id: item.id, label };
    return item.externalAgent !== undefined ? { ...base, externalAgent: item.externalAgent } : base;
  }
  return item.section === 'Live tasks'
    ? { kind: 'board', id: item.id, label }
    : { kind: 'team', id: item.id, label };
}

/** 已知 / 命令与技能名注册表（命令面板/技能清单装载后写入）：粘贴 `/cmd` 文本时反解析成
 *  实体 chip 的判据——只认真正在册的命令/技能，避免把 `/tmp` 之类路径误折成命令芯片。 */
let knownSlashKinds = new Map<string, 'cmd' | 'skill'>();
export function setKnownSlashCommands(commands: readonly string[], skills: readonly string[] = []): void {
  const next = new Map<string, 'cmd' | 'skill'>();
  for (const c of commands) {
    const bare = c.replace(/^\//, '').trim().toLowerCase();
    if (bare !== '') next.set(bare, 'cmd');
  }
  for (const s of skills) {
    const bare = s.trim().toLowerCase();
    if (bare !== '' && !next.has(bare)) next.set(bare, 'skill');
  }
  knownSlashKinds = next;
}
export function knownSlashKind(name: string): 'cmd' | 'skill' | null {
  return knownSlashKinds.get(name.toLowerCase()) ?? null;
}

/** 正文 / 用户气泡 / 队列通用可点击实体 chip（与 .file-link 同视觉语言） */
export function EntityLinkChip({
  entity,
  label,
  onOpen,
}: {
  entity: EntityRef;
  label?: string;
  onOpen?: (ref: EntityRef) => void;
}): JSX.Element {
  const ctxOpen = useContext(EntityOpenerContext);
  const opener = onOpen ?? ctxOpen ?? entityOpenHandler ?? undefined;
  const text = label !== undefined && label !== '' ? label : entity.label;
  const handleOpen = (e: ReactMouseEvent<HTMLSpanElement>): void => {
    if (opener === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    opener(entity);
  };
  return (
    <span
      role="button"
      tabIndex={0}
      className="file-link entity-link"
      data-entity-kind={entity.kind}
      data-entity-id={entity.id}
      onClick={handleOpen}
      onMouseDown={(e) => { if (opener !== undefined) e.preventDefault(); }}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && opener !== undefined) {
          e.preventDefault();
          e.stopPropagation();
          opener(entity);
        }
      }}
    >
      <EntityChipIcon kind={entity.kind} platform={entity.platform} agent={entity.label !== '' ? entity.label : entity.id} external={entity.externalAgent} id={entity.id} />
      <span className="file-link-name">{text}</span>
    </span>
  );
}
