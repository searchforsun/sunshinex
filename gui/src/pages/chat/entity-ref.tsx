import { createContext, useContext } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { Bot, Cloud, ListTodo, MessageSquare, MessagesSquare, SquareTerminal, Users } from 'lucide-react';
import { t } from '../../i18n';
import { SunxIcon } from '../../sunx-icon';
import { platformMeta } from '../../channel-platforms';

/**
 * 实体芯片引用单点（2026-12-09）：会话（本地项目 / 远程 SSH / SUNX / 通道 / SUNX 群聊）、
 * 子智能体（同步 / 异步 / 智能体团队成员）、智能体团队 / 板任务与后台命令的统一解析、
 * 输入框草稿 token 账本、发送期展开、编辑回填折回与双面芯片渲染。
 *
 * 持久化 / 模型协议口径：
 * - 会话：标准 Markdown 链接，目标优先为真实磁盘 .jsonl 绝对路径（群聊为 room.jsonl），
 *   模型收到即可直接 read 原始记录；路径自带分域语义（projects / projects/ssh- / sunx /
 *   channels / sunx-groups）与底层 ID；同时兼容 session:/remote:/sunx:/channel:/group: 协议兜底。
 * - 子智能体 / 团队成员 / 团队 / 板任务 / 后台命令：语义协议 subagent:/member:/team:/board:/bg:
 *   （同时兼容 <dataDir>/tasks/<task_id>.log 路径，由本会话 bgTasks 账本自动补辨命令 vs 子智能体）。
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
  | 'bg';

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

/** 正文 Markdown 消费的跳转与任务分型上下文（AppShellPanes / Chat 注入） */
export const EntityOpenerContext = createContext<EntityOpenFn | null>(null);
export const TaskKindResolverContext = createContext<((taskId: string) => 'exec' | 'subagent' | undefined) | null>(null);

/** 全局任务分型解析兜底（供不挂 React Context 的用户气泡 / SteerQueue 使用；身份守卫卸载） */
type TaskKindResolverFn = (taskId: string) => 'exec' | 'subagent' | undefined;
let taskKindResolver: TaskKindResolverFn | null = null;
export function setTaskKindResolver(fn: TaskKindResolverFn | null): () => void {
  taskKindResolver = fn;
  return () => {
    if (taskKindResolver === fn) taskKindResolver = null;
  };
}
export function resolveTaskKindGlobal(taskId: string): 'exec' | 'subagent' | undefined {
  return taskKindResolver?.(taskId);
}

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

/** 构造发给模型/落盘的链接目标（会话优先绝对路径 .jsonl；其余走语义协议） */
export function formatEntityHref(ref: EntityRef): string {
  const isSessionLike =
    ref.kind === 'session' ||
    ref.kind === 'remote' ||
    ref.kind === 'sunx' ||
    ref.kind === 'channel' ||
    ref.kind === 'group';
  if (isSessionLike && ref.file !== undefined && ref.file !== '') {
    return encodeEntityHrefPath(ref.file);
  }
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

function inferPlatformFromChannelDomain(domain: string): string | undefined {
  const low = domain.toLowerCase();
  if (low.includes('feishu') || low.includes('lark')) return 'feishu';
  if (low.includes('telegram') || low.startsWith('im-tg-')) return 'telegram';
  if (low.includes('dingtalk')) return 'dingtalk';
  if (low.includes('wecom')) return 'wecom';
  return undefined;
}

/**
 * 解析 Markdown 链接 href → 实体引用；非实体链接（普通文件/目录/网页/mailto/锚点）返回 null。
 * 优先级：显式语义协议 → 磁盘会话/群聊 .jsonl(.transcript.md) 绝对路径 → 磁盘 tasks/<id>.log（需命中分型）。
 */
export function parseEntityHref(
  rawHref: string,
  opts?: {
    label?: string;
    resolveTaskKind?: (taskId: string) => 'exec' | 'subagent' | undefined;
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
  const schemeM = /^(session|remote|sunx|channel|group|subagent|bgsub|member|team|board|bg):(.+)$/i.exec(decoded);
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
    return {
      kind: effectiveKind,
      id: rest,
      label: labelOf(hint?.title ?? rest),
      ...(hint?.platform !== undefined ? { platform: hint.platform } : {}),
      ...(hint?.file !== undefined ? { file: hint.file } : {}),
    };
  }

  // 2) 磁盘绝对/规范路径匹配（剥 file:/// 前缀、统一正斜杠）
  const norm = decoded
    .replace(/^file:\/\/\/(?=[A-Za-z]:)/i, '')
    .replace(/^file:\/\//i, '')
    .replace(/\\/g, '/');

  // 2a) SUNX 群聊房间：.../sunx-groups/<grp_id>/room.jsonl（缺省容器）——容器名随 SUNSHINEX_SUNX_DIR
  //  可自定义（sunxGroupsDir=<容器>-groups），故再兜一层 grp_ 前缀通配（群 id 统一 grp_ 前缀，room.jsonl 专名唯一）
  const grpM = /(?:^|\/)sunx-groups\/([^/]+)\/room\.jsonl$/i.exec(norm)
    ?? /(?:^|\/)(grp_[A-Za-z0-9._-]+)\/room\.jsonl$/i.exec(norm);
  if (grpM !== null) {
    const id = grpM[1]!;
    const hint = lookupSessionMetaHint(id);
    return { kind: 'group', id, file: norm, label: labelOf(hint?.title ?? id) };
  }

  // 2b) SUNX 会话：.../sunx/<domain>/data/sessions/<id>.(jsonl|transcript.md)（缺省容器）——
  //  自定义容器（SUNSHINEX_SUNX_DIR）再兜「域自名形态」：域目录即 journalId（出生即铸档单会话独占域），
  //  .../<jid>/data/sessions/<jid>.jsonl 的自反形状是 sunx 域独有的，projects/channels 档不会命中
  const sunxM = /(?:^|\/)sunx\/[^/]+\/data\/sessions\/([^/]+?)\.(?:jsonl|transcript\.md)$/i.exec(norm);
  if (sunxM !== null) {
    const id = sunxM[1]!;
    const hint = lookupSessionMetaHint(id);
    return { kind: 'sunx', id, file: norm, label: labelOf(hint?.title ?? id) };
  }
  const sunxSelfM = /(?:^|\/)(sess_[A-Za-z0-9._-]+)\/data\/sessions\/\1\.(?:jsonl|transcript\.md)$/i.exec(norm);
  if (sunxSelfM !== null) {
    const id = sunxSelfM[1]!;
    const hint = lookupSessionMetaHint(id);
    return { kind: hint?.kind ?? 'sunx', id, file: norm, label: labelOf(hint?.title ?? id) };
  }

  // 2c) 通道会话：.../channels/<domain>/data/sessions/<id>.(jsonl|transcript.md)
  const chanM = /(?:^|\/)channels\/([^/]+)\/data\/sessions\/([^/]+?)\.(?:jsonl|transcript\.md)$/i.exec(norm);
  if (chanM !== null) {
    const domain = chanM[1]!;
    const id = chanM[2]!;
    const hint = lookupSessionMetaHint(id);
    const platform = hint?.platform ?? inferPlatformFromChannelDomain(domain);
    return { kind: 'channel', id, file: norm, label: labelOf(hint?.title ?? id), ...(platform !== undefined ? { platform } : {}) };
  }

  // 2d) 远程/本地项目会话：.../projects/<slug>/data/sessions/<id>.(jsonl|transcript.md)
  const projM = /(?:^|\/)projects\/([^/]+)\/data\/sessions\/([^/]+?)\.(?:jsonl|transcript\.md)$/i.exec(norm);
  if (projM !== null) {
    const slug = projM[1]!;
    const id = projM[2]!;
    const hint = lookupSessionMetaHint(id);
    const isRemote = slug.startsWith('ssh-') || hint?.kind === 'remote';
    const kind: EntityRefKind = isRemote ? 'remote' : (hint?.kind ?? 'session');
    return {
      kind,
      id,
      file: norm,
      label: labelOf(hint?.title ?? id),
      ...(hint?.platform !== undefined ? { platform: hint.platform } : {}),
    };
  }

  // 2e) 自定义容器目录兜底：.../data/sessions/(sess_xxx).(jsonl|transcript.md) 或 .../sessions/(sess_xxx).jsonl
  const genericSessM = /(?:^|\/)(?:data\/)?sessions\/(sess_[A-Za-z0-9._-]+)\.(?:jsonl|transcript\.md)$/i.exec(norm);
  if (genericSessM !== null) {
    const id = genericSessM[1]!;
    const hint = lookupSessionMetaHint(id);
    return {
      kind: hint?.kind ?? 'session',
      id,
      file: norm,
      label: labelOf(hint?.title ?? id),
      ...(hint?.platform !== undefined ? { platform: hint.platform } : {}),
    };
  }

  // 3) 后台命令 / 异步子智能体日志：.../tasks/(task_xxx).log（由当前会话 bgTasks 判定分型；未命中则回落普通文件）
  const taskM = /(?:^|\/)tasks\/(task_[A-Za-z0-9._-]+)\.log$/i.exec(norm);
  if (taskM !== null) {
    const taskId = taskM[1]!;
    const resolved = opts?.resolveTaskKind?.(taskId) ?? resolveTaskKindGlobal(taskId);
    if (resolved === 'subagent') return { kind: 'subagent', id: taskId, file: norm, label: labelOf(taskId) };
    if (resolved === 'exec') return { kind: 'bg', id: taskId, file: norm, label: labelOf(taskId) };
    return null;
  }

  return null;
}

// ─── 输入框草稿 token 账本 + 全局在途持久化注册表（与 refContentRegistry 同构） ───

export const entityRefRegistry = new Map<string, EntityRef>();
const ENTITY_REG_KEY = 'sunshinex:entity-ref-registry';

try {
  const saved = localStorage.getItem(ENTITY_REG_KEY);
  if (saved !== null) {
    const arr = JSON.parse(saved) as unknown;
    if (Array.isArray(arr)) {
      for (const pair of arr) {
        if (Array.isArray(pair) && typeof pair[0] === 'string' && pair[1] !== null && typeof pair[1] === 'object') {
          const v = pair[1] as Partial<EntityRef>;
          if (typeof v.kind === 'string' && typeof v.id === 'string' && typeof v.label === 'string') {
            entityRefRegistry.set(pair[0], v as EntityRef);
          }
        }
      }
    }
  }
} catch {
  // 档损坏即弃，不影响主链
}

let entityRegPersistQueued = false;
function persistEntityRegistry(): void {
  if (entityRegPersistQueued) return;
  entityRegPersistQueued = true;
  setTimeout(() => {
    entityRegPersistQueued = false;
    try {
      const entries = [...entityRefRegistry].slice(-60);
      localStorage.setItem(ENTITY_REG_KEY, JSON.stringify(entries));
    } catch {
      // 配额/隐私模式写失败即弃
    }
  }, 0);
}

export function entityRefRegister(token: string, ref: EntityRef): void {
  entityRefRegistry.set(token, ref);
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
  return base.length > 48 ? `${base.slice(0, 47)}…` : base;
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

/** 发送期展开：把输入框里的实体 `⟦   名称⟧` token 展开为 `[名称](绝对路径或协议)`；片段 token 原样留给 expandRefContents */
export function expandEntityRefs(text: string, ledger?: ReadonlyMap<string, EntityRef>): string {
  if (!text.includes('⟦')) return text;
  return text.replace(/⟦[^⟧]{1,120}⟧/g, (raw) => {
    const ref = lookupEntityRef(raw, ledger);
    if (ref === undefined) return raw;
    return formatEntityMdLink(ref);
  });
}

/** 编辑回填 / 队列退回 / 粘贴反折叠：把 `[名称](.../sessions/<id>.jsonl)` 或实体协议链接折回输入框 `⟦   名称⟧` chip 并落账 */
export function rebuildEntityTokens(
  text: string,
  ledger: Map<string, EntityRef> = entityRefRegistry,
  resolveTaskKind?: (taskId: string) => 'exec' | 'subagent' | undefined,
): string {
  if (!text.includes('](')) return text;
  let running = text;
  running = running.replace(/\[([^\]\n]+)\]\(([^()\s]+)\)/g, (raw, label: string, href: string) => {
    const parsed = parseEntityHref(href, { label, resolveTaskKind });
    if (parsed === null) return raw;
    return mintEntityToken(parsed, running, ledger);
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
      'session', 'remote', 'sunx', 'channel', 'group', 'subagent', 'member', 'team', 'board', 'bg',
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
    case 'session':
    default: return 'ico-session';
  }
}

export function entityKindLabel(kind: EntityRefKind, platform?: string): string {
  switch (kind) {
    case 'session': return t('Session', '会话');
    case 'remote': return t('Remote session', '远程会话');
    case 'sunx': return t('SUNX session', 'SUNX 会话');
    case 'channel': {
      if (platform !== undefined && platform !== '') {
        const meta = platformMeta(platform);
        return t(`${meta.en} session`, `${meta.zh}会话`);
      }
      return t('Channel session', '通道会话');
    }
    case 'group': return t('SUNX group', 'SUNX 群聊');
    case 'subagent': return t('Subagent', '子智能体');
    case 'member': return t('Team agent', '团队成员');
    case 'team': return t('Agent team', '智能体团队');
    case 'board': return t('Team task', '团队任务');
    case 'bg': return t('Background command', '后台命令');
  }
}

export function entityTipOf(ref: EntityRef): string {
  const kindText = entityKindLabel(ref.kind, ref.platform);
  const detail = ref.file !== undefined && ref.file !== '' ? ref.file : ref.id;
  return `${kindText} · ${detail}`;
}

/** 统一 14px 类型图标前缀（正文 / 用户气泡 / + 面板共用，满足 icon-min ≥ 14px） */
export function EntityChipIcon({ kind, platform }: { kind: EntityRefKind; platform?: string }): JSX.Element {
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
      return <Bot size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'team':
      return <Users size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'board':
      return <ListTodo size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'bg':
      return <SquareTerminal size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
    case 'session':
    default:
      return <MessageSquare size={14} strokeWidth={1.75} aria-hidden="true" className="entity-chip-ico" />;
  }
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
      data-tip={entityTipOf(entity)}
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
      <EntityChipIcon kind={entity.kind} platform={entity.platform} />
      <span className="file-link-name">{text}</span>
    </span>
  );
}
