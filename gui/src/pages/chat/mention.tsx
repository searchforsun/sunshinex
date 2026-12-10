import { Fragment, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { zoomScale } from '../../ui-zoom';
import { t } from '../../i18n';
import { FileIcon } from '../../file-icon';
import { Check, Copy, FileText, Globe, ListTodo, SquareTerminal } from 'lucide-react';
import { Bot, Command, Sparkles, Users } from 'lucide-react';
import { useCopyFeedback } from '../../use-copy-feedback';
import { TipButton } from './RunFooter';
import { isAbsPath } from '../../ui-util';
import type { RefItem } from './ref-palette';
import {
  entityComposerIcoClass,
  EntityChipIcon,
  EntityLinkChip,
  entityLabelOfMention,
  getEntityOpenHandler,
  lookupEntityRef,
  parseEntityHref,
  rebuildEntityTokens,
  type EntityRef,
} from './entity-ref';

/** @ 引用域（D32 批C-5 拆分自 Chat.tsx）：@ 文件模糊匹配与面板渲染件、mention token 解析/
 *  原子编辑判定（整删/原子区间/beforeinput 判定/caret 定位）/输入框高亮/发送期展开/用户气泡
 *  token 视觉化。纯函数域为主（FilePalette/renderMentionSpans 两渲染面随域）；composer 键
 *  处理管线消费侧留 Chat。行为零变化（Chat.test 与欢迎页复用为锚）。 */

/** G14.85 @ 文件模糊匹配:子序列命中(G14.121 导出共享——欢迎页 composer 同一面板) */
export function fileHit(file: string, query: string): boolean {
  if (query === '') return true;
  let i = 0;
  const fl = file.toLowerCase();
  for (const ch of query.toLowerCase()) {
    i = fl.indexOf(ch, i);
    if (i < 0) return false;
    i += 1;
  }
  return true;
}

/** G14.2xx 命中排序:精确 basename > 前缀 > 包含 > 路径包含 > 子序列,同级保原序(目录清单在前)。
 *  子序列命中无定位语义——@query 精中某文件/目录时它必须置顶(回车即中),否则目标可能沉底,
 *  残留 active 位上 Enter 选中邻项(用户实测:输 @harness 回车选中 src/harness/tools/)。
 *  cap=面板可视上限,排序后再截——避免子序列远缘命中挤掉精确项 */
export function rankFileHits(files: string[], query: string, cap = 12): string[] {
  const hits = files.filter((f) => fileHit(f, query));
  const q = query.trim().toLowerCase();
  if (q === '') return hits.slice(0, cap);
  const baseOf = (f: string): string => {
    const b = f.replace(/[\\/]+$/, '');
    const i = b.lastIndexOf('/');
    return (i < 0 ? b : b.slice(i + 1)).toLowerCase();
  };
  const rank = (f: string): number => {
    const b = baseOf(f);
    if (b === q) return 0;
    if (b.startsWith(q)) return 1;
    if (b.includes(q)) return 2;
    if (f.toLowerCase().includes(q)) return 3;
    return 4;
  };
  return hits
    .map((f, i) => ({ f, i, r: rank(f) }))
    .sort((x, y) => (x.r !== y.r ? x.r - y.r : x.i - y.i))
    .slice(0, cap)
    .map((x) => x.f);
}

/** @ 面板实体行（2026-12-09 用户裁定「@ 也能显示会话,后台命令,任务」；子智能体与团队由 $/# 承载不进 @） */
export interface AtEntityRow {
  ref: EntityRef;
  label: string;
  sub?: string;
}

/** 实体分组头（2026-12-09 用户裁定「不要分太多组：项目 / 远程项目 / SUNX / 通道」——
 *  会话域按落位域分四组,SUNX 群聊并入 SUNX 组(行自有群聊图标区分);后台命令/团队任务独立组） */
export function atEntityHeadOf(kind: EntityRef['kind']): string {
  return kind === 'bg' ? t('Background commands', '后台命令')
    : kind === 'board' ? t('Team tasks', '团队任务')
    : kind === 'channel' ? t('Channels', '通道')
    : kind === 'remote' ? t('Remote projects', '远程项目')
    : kind === 'sunx' || kind === 'group' ? t('SUNX', 'SUNX')
    : t('Projects', '项目');
}

/** @ 实体候选过滤（名称/id 子序列命中，与文件 fileHit 同口径） */
export function filterAtEntities(rows: ReadonlyArray<AtEntityRow>, query: string): AtEntityRow[] {
  return rows.filter((r) => fileHit(r.label, query) || fileHit(r.ref.id, query));
}

/** G14.85 @ 文件面板:工作区文件清单(G14.134 行=文件名+紧跟的相对目录后缀;
 *  G14.121 导出共享——欢迎页 composer 同一面板;G14.135 通栏定位不随 @ 移动);
 *  2026-12-09 实体组扩展:entityRows 在场时面板前段按 kind 分组渲染实体行(全局 active 索引
 *  跨组循环,键盘链在 use-composer-keys),文件组随后——两类行共用同一游标 */
export function FilePalette({
  items,
  active,
  onPick,
  onHover,
  entityRows,
  onPickEntity,
}: {
  items: string[];
  active: number;
  onPick: (p: string) => void;
  onHover: (i: number) => void;
  entityRows?: ReadonlyArray<AtEntityRow>;
  onPickEntity?: (row: AtEntityRow) => void;
}): JSX.Element {
  // G14.163 ↑↓ 移动时选中项滚入可视区(block:nearest 最小滚动;过滤后 items 变也跟随)
  const activeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [active, items, entityRows]);
  const ents = entityRows ?? [];
  const entCount = ents.length;
  return (
    <div className="file-palette" role="listbox" aria-label={t('Workspace files', '工作区文件')}>
      {ents.map((row, gi) => {
        // 分组断行按**组头文案**判(2026-12-09 用户裁定「不要分太多组」):SUNX 群聊并入 SUNX 组,
        // 不会因 kind 交错把同头拆成多段
        const showHead = gi === 0 || atEntityHeadOf(ents[gi - 1]!.ref.kind) !== atEntityHeadOf(row.ref.kind);
        return (
          <Fragment key={`at-ent:${row.ref.kind}:${row.ref.id}`}>
            {showHead && <div className="sx-plus-sec">{atEntityHeadOf(row.ref.kind)}</div>}
            <button
              ref={gi === active ? activeRef : undefined}
              type="button"
              role="option"
              aria-selected={gi === active}
              className={`file-palette-row${gi === active ? ' active' : ''}`}
              onMouseEnter={() => onHover(gi)}
              onClick={() => onPickEntity?.(row)}
            >
              <EntityChipIcon kind={row.ref.kind} platform={row.ref.platform} />
              <span className="file-palette-name">{row.label}</span>
              {row.sub !== undefined && <span className="file-palette-dir">{row.sub}</span>}
            </button>
          </Fragment>
        );
      })}
      {entCount > 0 && <div className="sx-plus-sec">{t('Files', '文件')}</div>}
      {items.length === 0 && entCount === 0 && <div className="file-palette-empty">{t('No matching files', '无匹配文件')}</div>}
      {items.map((f, i) => {
        // 目录项(工作区索引 dirs,尾斜杠内部标记):黄目录图标(FileIcon 尾斜杠判)即区分,
        // 名/父目录后缀按剥斜杠取,显示不再追加斜杠
        const bare = f.replace(/[\\/]+$/, '');
        const si = bare.lastIndexOf('/');
        const base = si < 0 ? bare : bare.slice(si + 1);
        const dir = si < 0 ? '' : bare.slice(0, si + 1);
        const gi = entCount + i; // 全局游标=实体行数+文件序(键盘链跨组循环,use-composer-keys 同源)
        return (
          <button
            key={f}
            ref={gi === active ? activeRef : undefined}
            type="button"
            role="option"
            aria-selected={gi === active}
            className={`file-palette-row${gi === active ? ' active' : ''}`}
            onMouseEnter={() => onHover(gi)}
            onClick={() => onPick(f)}
          >
            <FileIcon path={f} />
            <span className="file-palette-name">{base}</span>
            {dir !== '' && <span className="file-palette-dir">{dir}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** agents-teams P1 Task 4（spec §3.2）：$/# 引用面板（2026-11-05 用户裁定：$ 与 # 拆开，各自
 *  单域单游标，行=符号着色 + id + 展示名后缀，无组头文字）；全池空/过滤无命中=渲染 emptyHint
 *  引导行（静默隐藏=弹了等于没弹）。键盘（↑↓ 循环/Enter 插入/Esc）在 use-composer-keys 与
 *  @ 面板同链；插入文本由调用面拼装（R4：`$id `/`#id ` 尾随空格，插入即终态无记账）。 */
export function RefPalette({
  items,
  active,
  onPick,
  onHover,
  emptyHint,
}: {
  items: RefItem[];
  active: number;
  onPick: (item: RefItem) => void;
  onHover: (i: number) => void;
  /** 空态引导(2026-11-05 用户实测:零目录时面板静默隐藏=弹了等于没弹)——items 空时渲染
   *  非交互提示行(池空=指路设置面;有池无匹配=无匹配),面板不再以空渲染关自己的门 */
  emptyHint?: string;
}): JSX.Element {
  // G14.163 同款：↑↓ 移动时选中项滚入可视区(block:nearest 最小滚动)
  const activeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [active, items]);
  return (
    <div className="ref-palette" role="listbox" aria-label={t('Sub-agents and agent teams', '子智能体与智能体团队')}>
      {/* 组头(2026-11-20 实时实体入池):$ 域守恒旧单头;# 域按 item.section 分段(本会话团队/
          本会话任务/目录团队),实时段在场才加段——实时全空=旧形无头零回归 */}
      {items.length > 0 && items[0].section === undefined && (
        <div className="sx-plus-sec">{items[0].sym === '#' ? t('Agent teams', '智能体团队') : t('Sub-agents', '子智能体')}</div>
      )}
      {items.length === 0 && emptyHint !== undefined && <div className="ref-palette-empty">{emptyHint}</div>}
      {items.map((item, i) => {
        // 组头文字退役(2026-11-05 用户裁定:#$ 面板不显示「智能体」等文字头——行首符号着色已
        // 自明,$/# 又拆开各自单域,头部再标域属冗余)
        const secLabel = item.section !== undefined
          ? item.section === 'Live teams' ? t('In this session: teams', '本会话团队')
            : item.section === 'Live tasks' ? t('In this session: tasks', '本会话任务')
              : item.section === 'Live members' ? t('In this session: members', '本会话成员')
              : item.section === 'Catalog agents' ? t('Catalog agents', '目录成员')
              : t('Catalog teams', '目录团队')
          : undefined;
        const showSec = secLabel !== undefined && (i === 0 || items[i - 1]!.section !== item.section);
        return (
          <Fragment key={`${item.sym}${item.section ?? ''}${item.id}`}>
            {showSec && <div className="ref-palette-head">{secLabel}</div>}
            <button
              ref={i === active ? activeRef : undefined}
              type="button"
              role="option"
              aria-selected={i === active}
              className={`ref-palette-row${i === active ? ' active' : ''}`}
              onMouseEnter={() => onHover(i)}
              onClick={() => onPick(item)}
            >
              {/* 2026-12-09 用户裁定「优化 # $ 成图标前缀」：$=机器人(子智能体/成员)、#=团队、
                  本会话任务=清单——与实体芯片图标语言统一；插入 token 仍为 `$id `/`#id `(契约不变) */}
              <span className={`ref-palette-sym ref-palette-sym-${item.sym === '$' ? 'agent' : 'team'}`} aria-hidden="true">
                {item.sym === '$' ? (
                  <Bot size={14} strokeWidth={1.75} />
                ) : item.section === 'Live tasks' ? (
                  <ListTodo size={14} strokeWidth={1.75} />
                ) : (
                  <Users size={14} strokeWidth={1.75} />
                )}
              </span>
              {/* 2026-11-20 用户裁定「符号面板显示名称不是标识,用户不感知标识」;2026-12-09 续裁
                  「id 后缀一并去」——行只显名称,无名条目回落 id */}
              <span className="ref-palette-name">{item.name !== '' && item.name !== item.id ? item.name : item.id}</span>
              {item.note !== undefined && (
                <span className="ref-palette-note">
                  {item.note === 'running' ? t('running', '运行中') : t('waiting', '等待')}
                </span>
              )}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

/** 引用名注册表(2026-11-20 用户裁定「# $ 后面只跟上名称,用户不感知 id」):`sym+id` → 显示名,
 *  反向 `sym+名称` → id。气泡渲染面按名显示(hover 仍可查原文 id),点击按 id 跳转。宿主
 *  (Chat)在目录装载后写入;模块级=refContentRegistry 同款先例,免穿 EntryViews 深层 props。 */
const refLabels = new Map<string, string>();
const refIds = new Map<string, string>();
/** 引用种类(2026-11-20 实时任务入池):`#t3` 是板任务(`team:` 前缀路由不适用),`#slug` 是团队 */
const refKinds = new Map<string, 'team' | 'task'>();
export function refKindOf(token: string): 'team' | 'task' | undefined {
  return refKinds.get(token);
}
export function setRefLabels(
  agents: ReadonlyArray<{ id: string; name: string }>,
  teams: ReadonlyArray<{ id: string; name: string }>,
  liveTeams: ReadonlyArray<{ id: string; name: string }> = [],
  liveTasks: ReadonlyArray<{ id: string; title: string }> = [],
  liveMembers: ReadonlyArray<{ id: string; name: string }> = [],
): void {
  refLabels.clear();
  refIds.clear();
  refKinds.clear();
  for (const [sym, list] of [['$', agents], ['#', teams], ['#', liveTeams]] as const) {
    for (const e of list) {
      const label = e.name !== '' ? e.name : e.id;
      refLabels.set(`${sym}${e.id}`, label);
      refIds.set(`${sym}${label}`, e.id);
      if (sym === '#') refKinds.set(`#${e.id}`, 'team');
    }
  }
  for (const m of liveMembers) {
    refLabels.set(`$${m.id}`, m.name !== '' ? m.name : m.id);
    refIds.set(`$${m.name}`, m.id);
  }
  for (const t of liveTasks) {
    const label = t.title !== '' ? t.title : t.id;
    refLabels.set(`#${t.id}`, label);
    refIds.set(`#${label}`, t.id);
    refKinds.set(`#${t.id}`, 'task');
  }
}
/** 点击跳转句柄(2026-11-20 用户裁定「点击能跳转到指定团队/成员,和页面蓝色超链接一致」):
 *  宿主注入;未注入=普通文本(欢迎页等无跳转面)。
 *  2026-11-28 八轮「$/# 气泡点不开侧栏」根修:返回**身份守卫**卸载函数——热切换驻留座多实例
 *  并存,旧实现卸载无条件置 null,后台座退场即把前台座注册的句柄抹掉(此后点击全变普通文本)。 */
type RefOpenFn = (sym: '$' | '#', id: string) => void;
let refOpenHandler: RefOpenFn | null = null;
export function setRefOpenHandler(fn: RefOpenFn | null): () => void {
  refOpenHandler = fn;
  return () => {
    if (refOpenHandler === fn) refOpenHandler = null; // 只清自己的注册
  };
}

/** / 命令/技能图标解析单点（2026-12-09 用户裁定「都渲染成命令了,比较混乱」根修：按**内容**判型
 *  而非行首/行中位置——宿主（Chat）查技能/命令清单返回真实图标类型,气泡按类型渲染星火/⌘;
 *  输入框内不挂图标（/ 字形 ~4.5px 放不下任何可辨图标,物理极限——保留 accent 着色）。
 *  身份守卫卸载（setRefOpenHandler 同款先例） */
type SlashIconResolverFn = (word: string, kind: 'cmd' | 'skill') => 'cmd' | 'skill' | null;
let slashIconResolver: SlashIconResolverFn | null = null;
export function setSlashIconResolver(fn: SlashIconResolverFn | null): () => void {
  slashIconResolver = fn;
  return () => {
    if (slashIconResolver === fn) slashIconResolver = null;
  };
}

/** G14.85 工具体用无链接版(输出面不需要文件交互) */
/** G14.95 token 提取:@路径=文件引用;/词(行首/空白后)=命令或技能引用;2026-11-04 §3.1 扩
 *  $智能体/#团队 软引用(词边界起手+小写首字符:#L30/#Title/词中 $var 天然不命中)。
 *  返回分段序列(plain 原样、其余着色)——输入框高亮层与用户气泡共用一套口径 */
export interface MentionToken {
  text: string;
  kind: 'plain' | 'file' | 'cmd' | 'skill' | 'ref' | 'agent' | 'team' | 'mdlink';
}

/** 上一份输入的分词缓存(2026-11-19 输入粘滞轮):一次按键周期里 keydown 原子性判定/高亮层/
 *  面板活性锚都对同一份 text 各扫一遍全文正则——长草稿下=多份 O(n)。按入参字符串缓存最近
 *  一份(同一帧内引用相同),返回值只读(调用方均遍历/map,无原地修改) */
let splitCacheText: string | null = null;
let splitCacheOut: MentionToken[] = [];

export function splitMentionTokens(text: string): MentionToken[] {
  if (text === splitCacheText) return splitCacheOut;
  // 2026-11-20 名称支(用户裁定「# $ 后面只跟上名称」):`#`/`$` + 中文起手名(群 5/6)——名称插入后
  // 在输入框/气泡里同样是整枚 token(高亮/整删/跳转);英文小写名已被既有 id 支覆盖,大写/含空格名
  // 插入侧回退 id(refPickLabel),故此处不放大写臂(#Title 行锚仍不误伤)
  // id 词法含下划线（2026-12-10 用户实测「气泡/队列识别不了智能体团队」根修：团队 id 形如
  // `team_<uuid>`，旧 `[a-zA-Z0-9-]*` 在 `_` 处截断成 `#team` → 查名失败、整枚 id 裸文上屏）
  const re = /\[[^\]\n]+\]\([^()\s]+\)|@[\w./:\\-]+|⟦[^⟧]{1,120}⟧|(^|\s|(?<=[⟧】]))(\/[a-zA-Z][\w-]*)|(^|\s|(?<=[⟧】]))([$][A-Za-z][a-zA-Z0-9_-]*|[#][a-z][a-zA-Z0-9_-]*)|(^|\s|(?<=[⟧】]))([$#][\u4e00-\u9fa5][^\s#@/⟦⟧]{0,40})/g;
  const out: MentionToken[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    const matched = m[0];
    if (idx > last) out.push({ text: text.slice(last, idx), kind: 'plain' });
    if (matched.startsWith('[')) out.push({ text: matched, kind: 'mdlink' });
    else if (matched.startsWith('@')) out.push({ text: matched, kind: 'file' });
    else if (matched.startsWith('⟦')) out.push({ text: matched, kind: 'ref' });
    else if (matched.startsWith('/') || m[2] !== undefined) {
      const lead = m[1] ?? '';
      if (lead !== '') out.push({ text: lead, kind: 'plain' });
      const word = m[2] ?? '';
      const atLineStart = idx === 0;
      // 2026-11-05 用户二次裁定:行中 /word 保 skill 芯片照亮(视觉),「普通文本」仅指派发语义
      //(整条照发、模型软加载,无徽标不碍加载的反面——无芯片才碍用户识别);行首 /词 = cmd
      out.push({ text: word, kind: atLineStart ? 'cmd' : 'skill' });
    } else if (m[6] !== undefined && m[6] !== '') {
      // 名称支($/# + 中文起手名,2026-11-20 名称插入口径):lead 记 plain,名称按 $→agent、#→team
      const lead = m[5] ?? '';
      if (lead !== '') out.push({ text: lead, kind: 'plain' });
      const word = m[6];
      out.push({ text: word, kind: word.startsWith('$') ? 'agent' : 'team' });
    } else {
      // $/# 软引用:lead(行首为空串/空白)记 plain,token 按 $→agent、#→team
      const lead = m[3] ?? '';
      if (lead !== '') out.push({ text: lead, kind: 'plain' });
      const word = m[4] ?? '';
      out.push({ text: word, kind: word.startsWith('$') ? 'agent' : 'team' });
    }
    last = idx + matched.length;
  }
  if (last < text.length) out.push({ text: text.slice(last), kind: 'plain' });
  splitCacheText = text;
  splitCacheOut = out;
  return out;
}

/** 输入框是否需要高亮叠层(2026-11-19 输入粘滞轮):纯文本(无 @文件/命令/skill/⟦引用⟧ token)
 *  不挂叠层——ComposerCard 走原生 textarea 显字(原生字形/光标/IME 候选上下文),免去每键
 *  「透明文字 + React 同步重排叠层」这一层;命中 token 才走高亮层 */
export function hasMentionTokens(text: string): boolean {
  return splitMentionTokens(text).some((tk) => tk.kind !== 'plain');
}

/** 用户气泡 markdown 的 token 视觉化:token 包行内 code(特殊样式),原文不变(复制走 entry.md);
 *  P10:内核 `> ` 前缀已在投影层剥除(chat-reducer mapEntries)——此处收裸文本,仅对行内内容做 token 包装。
 *  G14.116 file token 显形去 @ 前缀(图标+名称由 buildUserMdComponents 接管)。
 *  2026-11-04 §3.1:$/# 软引用(agent/team)与 cmd/skill 同款行内 code 包装(尾分支自然覆盖,
 *  色别不在气泡处硬编码——composer 高亮层以 hn-agent/hn-team 类区分,CSS 侧取 --accent/--warn 变量) */
export function renderUserMd(md: string): string {
  const wrap = (line: string): string =>
    splitMentionTokens(line)
      .map((t) => {
        if (t.kind === 'plain') return t.text;
        if (t.kind === 'file') return '`' + (t.text.startsWith('@') ? t.text.slice(1) : t.text) + '`';
        if (t.kind === 'ref') return '`' + t.text.slice(1, -1) + '`';
        return '`' + t.text + '`';
      })
      .join('');
  return md
    .split('\n')
    .map((line) => {
      const m = /^(> ?)(.*)$/.exec(line);
      return m === null ? wrap(line) : m[1] + wrap(m[2] ?? '');
    })
    .join('\n');
}

/** token 区间投影（2026-11-28 五轮群聊守卫移植的共用底座）：非明文 token → 有序 {s,e} 区间。
 *  导出给群聊守卫并源（与 groupMentionTokenSpans 合并成双源区间）。 */
export function splitMentionTokenSpans(text: string): Array<{ s: number; e: number }> {
  const out: Array<{ s: number; e: number }> = [];
  let pos = 0;
  for (const tk of splitMentionTokens(text)) {
    if (tk.kind === 'plain') { pos += tk.text.length; continue; }
    out.push({ s: pos, e: pos + tk.text.length });
    pos += tk.text.length;
  }
  return out;
}

/** 群聊 @成员/@全体成员 令牌区间（2026-11-28 五轮,群守卫/整删/归位用）：CJK 成员名不在
 *  splitMentionTokens 的 @ 词法（\w 不含中文）内,由群渲染同一份令牌清单在这里补区间。 */
export function groupMentionTokenSpans(text: string, memberNames: readonly string[]): Array<{ s: number; e: number }> {
  const tokens = [...(text.includes('@全体成员') ? ['@全体成员'] : []), ...memberNames.map((n) => `@${n}`)]
    .sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return [];
  const escaped = tokens.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'g');
  const out: Array<{ s: number; e: number }> = [];
  for (const m of text.matchAll(re)) {
    const s = m.index ?? 0;
    out.push({ s, e: s + m[0].length });
  }
  return out;
}

/** G14.156 token 整删判定(区间注入版):Backspace 在 token 内(含末位)、Delete 在 token 内(含首位)即整删 */
export function tokenDeleteRangeOver(caret: number, key: 'Backspace' | 'Delete', spans: Array<{ s: number; e: number }>): [number, number] | null {
  for (const span of spans) {
    if (key === 'Backspace' && caret > span.s && caret <= span.e) return [span.s, span.e];
    if (key === 'Delete' && caret >= span.s && caret < span.e) return [span.s, span.e];
  }
  return null;
}

/** G14.156 token 整删判定:Backspace/Delete 与 caret → 应整删的 token 区间(无则 null)。
 *  非明文 token(文件/命令/技能)作为整体:Backspace 在 token 内(含末位)、Delete 在 token 内(含首位)即整删 */
export function tokenDeleteRange(text: string, caret: number, key: 'Backspace' | 'Delete'): [number, number] | null {
  return tokenDeleteRangeOver(caret, key, splitMentionTokenSpans(text));
}

/** G14.212 token 原子区间(区间注入版):编辑区间与 token 部分相交(未整段覆盖)→ 扩为完整 token;
 *  返回与入参相同=无部分相交,编辑放行。整段覆盖(token 全落在区间内)=有意整替,放行 */
export function atomicRangeOver(start: number, end: number, spans: Array<{ s: number; e: number }>): [number, number] {
  let s = start;
  let e = end;
  for (const ts of spans) {
    const covers = start <= ts.s && end >= ts.e;
    if (start < ts.e && end > ts.s && !covers) { s = Math.min(s, ts.s); e = Math.max(e, ts.e); }
  }
  return [s, e];
}

/** G14.212 token 原子区间:编辑区间与非明文 token 部分相交(未整段覆盖)→ 扩为完整 token;
 *  返回与入参相同=无部分相交,编辑放行。整段覆盖(token 全落在区间内)=有意整替,放行 */
export function atomicRange(text: string, start: number, end: number): [number, number] {
  return atomicRangeOver(start, end, splitMentionTokenSpans(text));
}

export type TokenGuardVerdict =
  | { action: 'allow' }
  | { action: 'redirectEnd'; to: number }
  | { action: 'splice'; s: number; e: number };

const INSERT_INPUT_TYPES = new Set(['insertText', 'insertReplacementText', 'insertCompositionText', 'insertParagraph', 'insertLineBreak', 'insertFromPaste', 'insertFromDrop']);
const DELETE_INPUT_TYPES = new Set(['deleteContentBackward', 'deleteContentForward', 'deleteByCut', 'deleteByDrag', 'deleteCompositionText', 'deleteWordBackward', 'deleteWordForward', 'deleteSoftLineBackward', 'deleteSoftLineForward', 'deleteHardLineBackward', 'deleteHardLineForward']);

/** G14.212 beforeinput 判定(区间注入版,群聊守卫复用):插入面部分命中 token → 阻止+光标钉
 *  token 尾(再击落边界);删除面部分命中 → 扩为整 token 删。整段覆盖/边界编辑放行 */
export function tokenGuardVerdictOver(start: number, end: number, inputType: string, spans: Array<{ s: number; e: number }>): TokenGuardVerdict {
  if (INSERT_INPUT_TYPES.has(inputType)) {
    const [s, e] = atomicRangeOver(start, end, spans);
    if (s !== start || e !== end) return { action: 'redirectEnd', to: e };
    return { action: 'allow' };
  }
  if (DELETE_INPUT_TYPES.has(inputType)) {
    const [s, e] = atomicRangeOver(start, end, spans);
    if (s !== start || e !== end) return { action: 'splice', s, e };
    return { action: 'allow' };
  }
  return { action: 'allow' };
}

/** G14.212 beforeinput 判定(token 原子性):插入面部分命中 token → 阻止+光标钉 token 尾(再击
 *  落边界);删除面部分命中 → 扩为整 token 删。整段覆盖/边界编辑放行(:L 行锚续写、有意整替) */
export function tokenGuardVerdict(text: string, start: number, end: number, inputType: string): TokenGuardVerdict {
  return tokenGuardVerdictOver(start, end, inputType, splitMentionTokenSpans(text));
}

/** G14.213 严格包含 caret 的 token 区间(区间注入版,群聊复用;首尾边界不算内);无则 null。 */
export function tokenSpanAtOver(caret: number, spans: Array<{ s: number; e: number }>): [number, number] | null {
  for (const span of spans) {
    if (caret > span.s && caret < span.e) return [span.s, span.e];
  }
  return null;
}

/** G14.213 严格包含 caret 的 token 区间(s < caret < e;首尾边界不算内);无则 null。
 *  「光标不落 token 中间」的归位判据——点击/方向键/原生移动统一钉到边界 */
export function tokenSpanAt(text: string, caret: number): [number, number] | null {
  return tokenSpanAtOver(caret, splitMentionTokenSpans(text));
}
/** G14.132 输入框高亮层(导出共享——欢迎页 composer 同款):file token 渲染文件图标+显形文本。
 *  G14.211 显形=原始字形(tokenBody 原样,行锚 :L 段弱色)——显示宽度逐字形等于原文,
 *  光标恒贴芯片右沿;此前 basename/`(L..L)` 变换画宽>原文宽,光标后留缝。
 *  lookup=目录解析(Chat/欢迎页注入记账+索引):命中值带尾斜杠=目录引用 → 黄目录图标
 *  (内部标记,插入/显示文本无斜杠;token 自带尾斜杠的直写形态同样识别)。
 *  2026-11-04 §3.1:agent/team 走尾分支同款 `hn-${kind}` 类(hn-agent/hn-team,CSS 侧取
 *  --accent/--warn 区分,不新增硬编码色) */
export const renderMentionSpans = (text: string, lookup?: (name: string) => string | undefined, refContents?: ReadonlyMap<string, string>, onOpenFile?: (p: string) => void, composer?: boolean, compRange?: { start: number; end: number } | null, entityRefs?: ReadonlyMap<string, EntityRef>): ReactNode => {
  // IME 组字段压平(2026-11-05 用户实测「组字期芯片消失」根修):与组字范围交叠的 token 渲染为
  // 普通段——叠层恒可见(既有芯片保留),组字串以普通前景色由叠层绘制(textarea 恒透明,单绘制)
  let pos = 0;
  // 2026-11-05 编号一致性(用户实测「输入框 ·4 气泡队列却是 ·1·2」):composer/编辑卡按草稿内
  // 出现顺序重编号(同基类第 2 枚起 ·n)——发送期展开保持草稿顺序,气泡/队列的围栏折叠即按同序
  // 编号,两面恒一致;账本/注册表键仍用原始 mint 全文(tk.text),内容查找不受显示编号影响
  const refSeq = new Map<string, number>();
  return splitMentionTokens(text).map((tk, i) => {
    const ts = pos;
    const te = pos + tk.text.length;
    pos = te;
    const composingOverlap = compRange !== undefined && compRange !== null && ts < compRange.end && te > compRange.start;
    if (tk.kind === 'plain' || composingOverlap) return <span key={i}>{tk.text}</span>;
    if (tk.kind === 'mdlink') {
      // 发送期展开落档的文件/实体引用链接形态：实体链接（会话 .jsonl / 群聊 / 子智能体 / 团队 /
      // 后台命令）优先交 EntityLinkChip 渲染（输入框手打原文态保持原文等宽高亮不偏光标）；其余回落文件芯片
      const m2 = /^\[([^\]\n]+)\]\(([^()\s]+)\)$/.exec(tk.text);
      const full = m2?.[1] ?? tk.text;
      const href = m2?.[2] ?? '';
      const entity = href !== '' ? parseEntityHref(href, { label: full }) : null;
      if (entity !== null) {
        if (composer === true) {
          const open = getEntityOpenHandler();
          return (
            <span
              key={i}
              className="hn hn-entity-raw"
              data-entity-kind={entity.kind}
              data-entity-id={entity.id}
              onClick={open !== null ? () => open(entity) : undefined}
              onMouseDown={open !== null ? (e) => e.preventDefault() : undefined}
              style={open !== null ? { cursor: 'pointer' } : undefined}
            >
              {tk.text}
            </span>
          );
        }
        return <EntityLinkChip key={i} entity={entity} label={full} />;
      }
      const anchorM = / (L\d+(?:-L\d+)?)$/.exec(full);
      const range = anchorM?.[1] ?? '';
      const name = range !== '' ? full.slice(0, full.length - range.length - 1) : full;
      const open = href !== '' && onOpenFile !== undefined ? () => onOpenFile(href.replace(/#[^#]*$/, '')) : undefined;
      return (
        <span
          key={i}
          className="hn hn-file hn-mdlink"
          onClick={open}
          onMouseDown={(e) => e.preventDefault()}
          title={full}
          style={open !== undefined ? { cursor: 'pointer' } : undefined}
        >
          <span className="hn-file-ico" aria-hidden="true">
            <FileIcon path={name} />
          </span>
          {name}
          {range !== '' && <span className="hn-file-lines">:{range}</span>}
        </span>
      );
    }
    if (tk.kind === 'file') {
      const tokenBody = tk.text.slice(1);
      // 人名 @ 提及不渲染成文件/文件夹 chip（2026-11-25 用户裁定「用户气泡的非文件图标不要渲染成
      // 文件夹」）:无解析面且 token 不像路径（无 /、\、.、:）=聊天里 @ 的是人不是文件——保留纯文本
      // 2026-12-09 用户裁定「@ 提前收敛,图标跟随选中内容渲染」:仅 路径形 token(含 / \ . 行锚)
      // 或 解析命中(选中记账/索引)渲染文件芯片;@query mid-typing 未命中=原样文本(不预挂图标)
      const anchor = /^(.*)(:L\d+(?:-L\d+)?)$/.exec(tokenBody);
      const pathNoAnchor = tokenBody.replace(/:L\d+(?:-L\d+)?$/, '');
      const bare = pathNoAnchor.replace(/[\\/]+$/, '');
      const hit = lookup !== undefined ? lookup(bare) : undefined;
      if (hit === undefined && !/[\\/.:]/.test(pathNoAnchor)) return <span key={i}>{tk.text}</span>;
      const isDir = /[\\/]$/.test(pathNoAnchor) || /[\\/]$/.test(hit ?? '');
      return (
        <span key={i} className="hn hn-file">
          <span className="hn-file-ico" aria-hidden="true">
            <FileIcon path={pathNoAnchor} folder={isDir || undefined} />
          </span>
          <span className="hn-file-at" aria-hidden="true">@</span>
          {anchor === null ? (
            tokenBody
          ) : (
            <>
              {anchor[1]}
              <span className="hn-file-lines">{anchor[2]}</span>
            </>
          )}
        </span>
      );
    }
    if (tk.kind === 'ref') {
      let inner = tk.text.slice(1, -1);
      // 头部图标占位区(2026-11-05 用户裁定「把图标当作真正的文本来渲染」思想落地,emoji 定案禁用):
      // token 原文头部铸两个空格=composer 图标预算(⟦ 字形 advance 仅 5.4px 放不下 11px 图标,
      // 全角【】迁移两败:尾宽光标飞/前宽随字体浮——占位走原文空格则层对齐仍由文本驱动,零测量);
      // 显示/判型一律剥除,composer 高亮层原样回显(占位宽度是层对齐硬约束,不能剥)
      const padM = /^ +/.exec(inner);
      const pad = padM !== null ? padM[0] : '';
      inner = inner.slice(pad.length);
      // 2026-12-09 实体 chip（会话 / 子智能体 / 团队 / 后台命令）：命中 entityRefs / 全局实体注册表时
      // 复用同一零偏移 mask 图标机制（输入框）或 EntityLinkChip（气泡/队列），点击直达对应会话/侧栏
      const entity = lookupEntityRef(tk.text, entityRefs);
      if (entity !== undefined) {
        if (composer === true) {
          const open = getEntityOpenHandler();
          const icoCls = entityComposerIcoClass(entity.kind, entity.platform);
          return (
            <span
              key={i}
              className={`hn hn-ref hn-entity-chip${open !== null ? ' hn-ref-link' : ''}`}
              data-entity-kind={entity.kind}
              data-entity-id={entity.id}
              onClick={open !== null ? (e) => { e.preventDefault(); e.stopPropagation(); open(entity); } : undefined}
              onMouseDown={(e) => e.preventDefault()}
            >
              <span className={`hn-ref-pad ${icoCls}`} aria-hidden="true">
                <span className="hn-ref-at">⟦</span>
                {pad}
              </span>
              {inner}
              <span className="hn-ref-at" aria-hidden="true">⟧</span>
            </span>
          );
        }
        return <EntityLinkChip key={i} entity={entity} label={inner} />;
      }
      // composer/编辑卡:按草稿顺序重编号(编号一致性,见 refSeq 注);键(tk.text)不变。
      // 2026-11-07 用户裁定「去掉·」:片段计数后缀直接拼数字(文本片段/文本片段2/文本片段3);
      // 网页# 形态含数字 id,仍以 · 分隔计数,正则分型拆开防回溯误吞(网页#t-12 被拆 base+t+2)
      if (composer === true) {
        const snipM = /^(文本片段|正文片段|终端片段)(\d+)?$/.exec(inner);
        const webM = snipM === null ? /^(网页#[^·]*)(?:·(\d+))?$/.exec(inner) : null;
        const base = snipM !== null ? snipM[1] : webM !== null ? webM[1] : null;
        if (base !== null) {
          const n = (refSeq.get(base) ?? 0) + 1;
          refSeq.set(base, n);
          // 片段恒带数字(文本片段1/2/3,2026-11-07);网页# 保留首枚裸名+·N
          inner = snipM !== null ? `${base}${n}` : n === 1 ? base : `${base}·${n}`;
        }
      }
      const isTerm = inner.startsWith('终端');
      // 显示标签 i18n(§15 外观双语):键保持 zh 规范形,显示随界面语言;重组回头部占位区
      inner = pad + (inner.startsWith('文本片段') ? t('Text snippet', '文本片段') + inner.slice(4)
        : inner.startsWith('正文片段') ? t('Body snippet', '正文片段') + inner.slice(4)
        : inner.startsWith('终端片段') ? t('Terminal snippet', '终端片段') + inner.slice(4)
        : inner.startsWith('网页#') ? `${t('Web', '网页')}#${inner.slice(3)}`
        : inner === '网页元素' ? t('Web element', '网页元素')
        : inner);
      const content = refContents?.get(tk.text) ?? refContentRegistry.get(tk.text) ?? '';
      return <RefTokenChip key={i} inner={inner} isTerm={isTerm} content={content} composer={composer === true} />;
    }
    if (tk.kind === 'agent' || tk.kind === 'team') {
      const sym = tk.text[0] as '$' | '#';
      const body = tk.text.slice(1);
      // 草稿里是名称、气泡里是 id——两侧都归一成 id 供跳转/查名
      const id = refIds.get(`${sym}${body}`) ?? body;
      const label = refLabels.get(`${sym}${id}`) ?? entityLabelOfMention(sym, id);
      const open = refOpenHandler;
      // 2026-12-09 用户裁定「$/# 图标前缀(机器人/团队),统一蓝色,图标区分」+三轮「参考会话芯片
      // 的正确实现」:图标 mask 画进透明字形框(字形框即图标位,不侵占名称——绝对定位覆盖曾压字
      // 6px)。2026-12-10 用户实测「输入框内图标怎么那么小」:字形 border-box 裁掉 mask 外沿,
      // CSS 侧用水平 padding+等量负 margin 扩绘制盒(advance 不变,镜像零漂移)到 12px。
      // 仅注册目录/本会话实时实体命中(refLabels)渲染;未注册词(mid-typing 半截名/跨会话 id)
      // 原样但保留点击跳转(识别失败不断接线)。
      if (!refLabels.has(`${sym}${id}`)) {
        return (
          <span
            key={i}
            className={`hn hn-${tk.kind}${open !== null ? ' hn-ref-link' : ''}`}
            onClick={open !== null ? () => open(sym, id) : undefined}
            onMouseDown={open !== null ? (e) => e.preventDefault() : undefined}
            style={open !== null ? { cursor: 'pointer' } : undefined}
          >
            {tk.text}
          </span>
        );
      }
      const Icon = sym === '$' ? Bot : Users;
      const name = label !== undefined ? label : body;
      if (composer === true) {
        return (
          <span
            key={i}
            className={`hn hn-${tk.kind}${open !== null ? ' hn-ref-link' : ''}`}
            onClick={open !== null ? () => open(sym, id) : undefined}
            onMouseDown={open !== null ? (e) => e.preventDefault() : undefined}
            style={open !== null ? { cursor: 'pointer' } : undefined}
          >
            <span className="hn-sym-t hn-ico-mask" aria-hidden="true">{sym}</span>
            {name}
          </span>
        );
      }
      return (
        <span
          key={i}
          className={`hn hn-${tk.kind}${open !== null ? ' hn-ref-link' : ''}`}
          onClick={open !== null ? () => open(sym, id) : undefined}
          onMouseDown={open !== null ? (e) => e.preventDefault() : undefined}
          style={open !== null ? { cursor: 'pointer' } : undefined}
        >
          <span className="hn-sym-ico" aria-hidden="true"><Icon size={14} strokeWidth={1.75} /></span>
          {name}
        </span>
      );
    }    if (tk.kind === 'cmd' || tk.kind === 'skill') {
      // 2026-12-09 用户裁定:命令/技能图标按**内容**判型(查技能/命令清单,与行首行中无关——
      // 位置判型曾把行首技能渲成 ⌘ 命令=混乱);气泡无镜像约束,渲染 14px 内联图标+词。
      const word = tk.text.slice(1);
      const iconKind = slashIconResolver?.(word, tk.kind) ?? null;
      if (iconKind === null) return <span key={i} className={`hn hn-${tk.kind}`}>{tk.text}</span>;
      // 输入框(镜像宽度硬约束):图标 mask 画进透明 / 字形框——同 $/# 手法,padding+负 margin
      // 扩绘制盒到 10px(advance 不变);/ 字形仅 ~4.6px,右侧仍会压首字符 bearing ~2px。
      if (composer === true) {
        return (
          <span key={i} className={`hn hn-${tk.kind}`}>
            <span className={`hn-sym-t hn-${iconKind}`} aria-hidden="true">/</span>
            {word}
          </span>
        );
      }
      const Icon = iconKind === 'cmd' ? Command : Sparkles;
      return (
        <span key={i} className={`hn hn-${tk.kind}`}>
          <span className="hn-sym-ico" aria-hidden="true"><Icon size={14} strokeWidth={1.75} /></span>
          {word}
        </span>
      );
    }
    return <span key={i} className={`hn hn-${tk.kind}`}>{tk.text}</span>;
  });
};

/** 2026-11-04 ref 芯片 hover 预览(用户裁定「输入框/用户气泡/队列/编辑都保持 chip 状态,hover
 *  时显示具体内容」):固定定位面板随 chip 悬停显隐,内容=账本/注册表全文;指针穿透不抢悬停。
 *  2026-11-04 裁定续:恒上侧(面板底缘贴 chip 顶缘),水平钳回主对话区(.sx-main,缺席回退视口),
 *  可用高度钳 max-height 超出纵向滚动。
 *  2026-11-05 实测根修两件:①面板 Portal 到 body——.chat-dock 携侧栏开合滑动 transform,
 *  position:fixed 后代的包含块被它劫持,视口坐标被相对 dock 解释=面板落到视口外(hover「无弹窗」
 *  真因,数据与 handlers 一直在);②气泡/队列分支补 hover handlers(此前仅 composer 分支有,
 *  「任意选取有 hover」缺半边)。
 *  composer=true(输入框高亮层):显形宽度=原文宽度硬约束——⟦⟧ 定界符保留占位(透明,同 file
 *  芯片 @ 保字宽手法),图标绝对定位挂芯片尾缘(2026-11-05 实测 ⟦ 字形advance仅 5.4px,13px
 *  图标压进「正」字 7.6px=「图标挤在一起」根因;尾部是插入即带的尾随空格,无常驻墨迹可栖);
 *  气泡/队列无约束,图标内联+定界符不渲染 */
/** 预览面板几何(2026-11-05 用户裁定「宽度降到 300px」):视觉宽度恒 300,满高 300;水平钳回
 *  主对话区以此宽推算右界。样式写入一律经 zoomScale 归一——ui-zoom 契约:html zoom 子树内
 *  gBCR=视觉 px、样式 px=本地值(视觉/zoom),面板 Portal 落 body 同处 zoom 子树,漏归一即
 *  位移下坠右移(zoom≠1 时 hover「跑远了」的根因) */
const PANEL_W = 300;
const PANEL_H = 300;

export function RefTokenChip({ inner, isTerm, content, composer }: { inner: string; isTerm: boolean; content: string; composer?: boolean }): JSX.Element {
  const [tip, setTip] = useState<{ x: number; y: number; h: number; w: number; below: boolean } | null>(null);
  /** 片段复制回显（2026-11-25 用户裁定「文本/终端/网页片段最右侧增加复制按钮,使用项目已有的」）:
   *  复用项目既有 TipButton+useCopyFeedback 单点（图标 Copy→Check,提示「复制/已复制」） */
  const { status: copyStatus, copy: copyContent } = useCopyFeedback();
  // 2026-11-05 用户裁定「hover 提示可悬停」:指针从 chip 移入面板不关(面板 pointer-events:auto
  // 可滚动查看),移出面板/chip 才关——chip mouseleave 延迟 160ms 关,面板 mouseenter 取消
  const hideTimer = useRef<number | undefined>(undefined);
  const closeLater = (): void => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setTip(null), 160);
  };
  const keepOpen = (): void => window.clearTimeout(hideTimer.current);
  // 图标按 token 语义分型:终端片段=终端、正文片段(2026-11-05 圈选芯片化)=文本、其余(网页元素)=地球;
  // 头部图标占位区(原文两空格)判型/气泡显示/面板头剥除,composer 分支原样回显(inner 含 pad=层对齐)
  const bare = inner.replace(/^ +/, '');
  const ico = isTerm ? (
    <SquareTerminal size={14} strokeWidth={1.75} />
  ) : bare.startsWith('文本') || bare.startsWith('正文') || bare.startsWith('Body') || bare.startsWith('Text') ? (
    <FileText size={14} strokeWidth={1.75} />
  ) : (
    <Globe size={14} strokeWidth={1.75} />
  );
  const onEnter = (e: ReactMouseEvent<HTMLSpanElement>): void => {
    keepOpen();
    const r = e.currentTarget.getBoundingClientRect();
    const main = e.currentTarget.closest('.sx-main')?.getBoundingClientRect();
    const z = zoomScale();
    const wLocal = PANEL_W / z;
    const mL = (main?.left ?? 0) + 8;
    const mR = (main?.right ?? window.innerWidth) - 8;
    // 坐标整数化(2026-11-05):除 zoom 后落分数 px,1px 边框跨设备像素=边缘毛刺
    const x = Math.round(Math.min(Math.max(r.left, mL), Math.max(mR - PANEL_W, mL)) / z);
    // 2026-11-05 用户裁定:面板恒在芯片上方;上方放不下(满高露不全)且下方空间更大才翻下方,
    // 高度=所在侧可用空间与满高取小,超出纵向滚动(CSS overflow:auto)
    const spaceAbove = r.top - 8;
    const spaceBelow = window.innerHeight - r.bottom - 12;
    const below = spaceAbove < PANEL_H && spaceBelow > spaceAbove;
    const h = Math.round((below ? Math.min(PANEL_H, spaceBelow) : Math.min(PANEL_H, Math.max(spaceAbove, 140))) / z);
    // 贴边(2026-11-05 用户裁定「贴着 chip 的上下边缘」):间隙 2px
    setTip({ x, y: Math.round((below ? r.bottom + 2 : r.top - 2) / z), h, w: wLocal, below });
  };
  // 面板挂 body 层:避开 .chat-dock 等 transform 祖先的包含块劫持(fixed 才是真视口定位)
  const panel =
    tip !== null &&
    content !== '' &&
    createPortal(
      <span
        className="ref-chip-preview"
        onMouseEnter={keepOpen}
        onMouseLeave={() => setTip(null)}
        style={tip.below ? { left: tip.x, top: tip.y, maxHeight: tip.h, width: tip.w } : { left: tip.x, top: tip.y, transform: 'translateY(-100%)', maxHeight: tip.h, width: tip.w }}
      >
        <span className="ref-chip-preview-head">
          {ico}
          <span className="ref-chip-preview-label">{bare}</span>
          {/* 2026-11-25 用户裁定「复制/已复制 提示不用显示,显示成 √ 就可以」:无 tooltip,
              仅图标 Copy→Check 作回执 */}
          <TipButton
            className="ref-chip-copy"
            label="copy snippet"
            tip=""
            icon={copyStatus === 'ok' ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => copyContent(content)}
          />
        </span>
        <pre>{content}</pre>
      </span>,
      document.body,
    );
  if (composer === true) {
    // 2026-11-07 定案(用户裁定「不要之前的方案」):图标彻底退出 DOM——以 mask 背景绘制在
    // 占位区空格 glyph 上(纯绘制层:随字形渲染,零布局参与,无元素可飞/不参与断行,
    // 镜像对齐零影响)。pad 拆成 hn-ref-pad span,data-ico 分型选 mask
    const padM = /^ +/.exec(inner);
    const pad = padM !== null ? padM[0] : '';
    const icoKind = isTerm ? 'term' : bare.startsWith('文本') || bare.startsWith('正文') || bare.startsWith('Body') || bare.startsWith('Text') ? 'file' : 'web';
    return (
      <>
        <span
          className="hn hn-ref ref-chip"
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={onEnter}
          onMouseLeave={closeLater}
        >
          {/* 绘制区=⟦+占位区(与原图标预算同源:⟦≈6.3px+3 空格≈17.7px 容 14px 图标 [1.5,15.5]);
              只铺占位区则从 ⟦ 后起算、可用仅≈11px=图标压字 */}
          <span className={`hn-ref-pad ico-${icoKind}`} aria-hidden="true">
            <span className="hn-ref-at">⟦</span>
            {pad}
          </span>
          {inner.slice(pad.length)}
          <span className="hn-ref-at" aria-hidden="true">⟧</span>
        </span>
        {panel}
      </>
    );
  }
  return (
    <>
      <span className="hn hn-ref ref-chip" onMouseEnter={onEnter} onMouseLeave={closeLater}>
        <span className="hn-ref-ico" aria-hidden="true">{ico}</span>
        {bare}
      </span>
      {panel}
    </>
  );
}

/** ref 全文注册表(会话级,insert-ref 落账同步写):气泡/队列等无账本 prop 的渲染面 hover 取数源 */
export const refContentRegistry = new Map<string, string>();
const REG_STORE_KEY = 'sunshinex:ref-registry';
// 重载自愈(2026-11-05 用户实测「字面量 token 发出」根因):Chromium reload 以表单恢复把
// composer 里的 ⟦token⟧ 文本带回来,而注册表是模块内存——JS 上下文重建即空,发送期
// expandRefContents 查不到内容=字面 token 直达 agent。持久层 localStorage(2026-11-05 二改:
// sessionStorage 不活进程,重启即空=「重启后无法显示 hover 弹窗」根因;daemon 端口偏好已
// 落盘复用、GUI origin 稳定,localStorage 跨 launch 存续——与语言/主题/zoom 同通路),装载时回灌。
try {
  const saved = localStorage.getItem(REG_STORE_KEY);
  if (saved !== null) {
    for (const [k, v] of JSON.parse(saved) as Array<[string, string]>) refContentRegistry.set(k, v);
  }
} catch {
  // 档损坏即弃:只丢 hover/展开兜底,主链路不受影响
}
let regPersistQueued = false;
function persistRegistry(): void {
  if (regPersistQueued) return;
  regPersistQueued = true;
  setTimeout(() => {
    regPersistQueued = false;
    try {
      // 上限 40 条(选取全文 ≤2000 字/条,防 5MB 配额击穿);Map 插入序=铸造序,弃最老
      const entries = [...refContentRegistry].slice(-40);
      localStorage.setItem(REG_STORE_KEY, JSON.stringify(entries));
    } catch {
      // 配额/隐私模式写失败即弃:内存注册表仍支撑本会话全链
    }
  }, 0);
}
/** 注册表落账单点(set+写穿):insert-ref 面与编辑回填面共用 */
export function refContentRegister(token: string, content: string): void {
  refContentRegistry.set(token, content);
  persistRegistry();
}

/** 注册表落地消费(2026-11-07 用户裁定「以目的地隔离,落地即删缓存」):token 投递到目的地
 *  私有账本后,全局注册表(跨面共享+localStorage 持久化)里的在途条目即删——内容自此只活在
 *  目的地账本,共享层不再保留=键冲突/重启重编互相覆盖的根源拔掉。全局层只剩投递前在途
 *  (重启恢复窗口),落地即清 */
export function refContentConsume(token: string): void {
  if (refContentRegistry.delete(token)) persistRegistry();
}

/**
 * 草稿 ref token 规范形(2026-11-07 用户实测「清理后第二次截取,芯片飞/光标错位/图标压字」根修):
 * composer/编辑卡显示层按草稿序重编号,但原文不随之改——「清理后再圈选」铸造的带计数后缀 token 在
 * 单枚草稿里被显示成 文本片段(短 2 字),镜像高亮层宽≠textarea 原文宽=自此芯片起全层错位。
 * 规范化=把草稿内 ref token **原文**重写为草稿序 1..n(无后缀/·n),注册表键随迁(账本键在
 * expandRefContents 有注册表兜底,迁移注册表即可全链生效)——原文恒等显示,镜像恒对齐,
 * 编号一致性(草稿序)在原文层成立。幂等:已规范即原样返回 null。
 * 返回 { text, at, delta, renames }:at=首个差异位,delta=该位起长度变化(调用方据此平移光标);
 * renames=键迁移清单(会话私有账本由调用方真搬;全局注册表仅目标键空缺时补——键空间跨会话共享,
 * 无条件搬移会把其他会话同键内容覆盖/孤立=「辅助会话/欢迎页 chip 相互串扰」根因,2026-11-07)。
 */
export function canonicalizeRefTokens(value: string): { text: string; at: number; delta: number; renames: Array<{ from: string; to: string }> } | null {
  // 2026-11-25 输入根治轮:无 ⟦…⟧ token 的纯文本直接返回——调用面是 ComposerCard 的每渲染
  // effect(每键都跑),旧实现每键都要走整段 splitMentionTokens 扫描。token 全文恒以 ⟦ 起头,
  // 此判精确无漏
  if (!value.includes('⟦')) return null;
  const seq = new Map<string, number>();
  let pos = 0;
  let at = -1;
  let delta = 0;
  const renames: Array<{ from: string; to: string }> = [];
  const out: string[] = [];
  for (const tk of splitMentionTokens(value)) {
    if (tk.kind !== 'ref') {
      out.push(tk.text);
      pos += tk.text.length;
      continue;
    }
    const inner = tk.text.slice(1, -1);
    const padM = /^ +/.exec(inner);
    const pad = padM !== null ? padM[0] : '';
    const core = inner.slice(pad.length);
    // 分型正则同显示层重编号(2026-11-07「去掉·」):片段=数字直拼(旧 ·N 形不兼容,不识别),网页# 保留 · 分隔
    const snipM = /^(文本片段|正文片段|终端片段)(\d+)?$/.exec(core);
    const webM = snipM === null ? /^(网页#[^·]*)(?:·(\d+))?$/.exec(core) : null;
    const base = snipM !== null ? snipM[1] : webM !== null ? webM[1] : null;
    if (base === null) {
      out.push(tk.text);
      pos += tk.text.length;
      continue;
    }
    const n = (seq.get(base) ?? 0) + 1;
    seq.set(base, n);
    const next = snipM !== null ? `${base}${n}` : n === 1 ? base : `${base}·${n}`;
    const nt = `⟦${pad}${next}⟧`;
    if (nt !== tk.text && at === -1) {
      at = pos;
      delta = nt.length - tk.text.length;
    }
    if (nt !== tk.text) {
      renames.push({ from: tk.text, to: nt });
      // 2026-11-07 用户裁定「每个会话的 chip 分开处理」:全局注册表跨键拷贝撤——改名只在
      // 调用方私有账本迁移;全局注册表仅截取时刻按铸造唯一键写入,不随任何草稿改名流动
    }
    out.push(nt);
    pos += nt.length;
  }
  if (at === -1) return null;
  return { text: out.join(''), at, delta, renames };
}

/** 正文/终端片段 token 铸造(2026-11-05 用户裁定「正文圈选也要 chip」):按类会话级计数,
 *  同类二铸即 ·N——账本/注册表以 token 全文为键,固定 token 二次圈选会把先选内容互覆。
 */
const snippetSeq: { body: number; term: number } = { body: 0, term: 0 };
export function mintSnippetToken(kind: 'body' | 'term'): string {
  const base = kind === 'body' ? '文本片段' : '终端片段';
  // 2026-11-07 用户裁定「直接用 文本片段1」:恒带数字后缀,消灭无后缀特殊形(裸名键跨会话
  // 全局注册表回退歧义的最后一扇门)
  // 2026-11-28 七轮「再次框选显示文本片段1,是老内容」:重载后计数器归零、注册表却从 localStorage
  // 回灌了旧键——跳过注册表已占编号,新框选永不落进旧内容键(配合发送落地即删,编号保持紧凑)
  do {
    snippetSeq[kind] += 1;
  } while (refContentRegistry.has(`⟦   ${base}${snippetSeq[kind]}⟧`));
  return `⟦   ${base}${snippetSeq[kind]}⟧`;
}

/** browser-element 围栏拆分(2026-11-04 用户裁定「用户气泡保持 chip 状态」):发送期展开落档的
 *  全文围栏在显示侧折叠回芯片——段序列=原文段 | 围栏段(fence=围栏体,token=回填重 token 化的
 *  token 全文,label 从页签/定位行提取)。2026-11-04 续:扩 text-selection(终端片段围栏化落档);
 *  2026-11-05 续:扩 body-snippet(正文圈选围栏化落档,与终端同构、标签/图标分型) */
export function splitBrowserFences(md: string): Array<{ text: string } | { fence: string; kind: 'browser-element' | 'text-selection' | 'body-snippet'; label: string; token: string }> {
  const out: Array<{ text: string } | { fence: string; kind: 'browser-element' | 'text-selection' | 'body-snippet'; label: string; token: string }> = [];
  const re = /```(browser-element|text-selection|body-snippet)\n([\s\S]*?)```/g;
  let last = 0;
  let termSeq = 0;
  let bodySeq = 0;
  for (const m of md.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push({ text: md.slice(last, idx) });
    const kind = (m[1] ?? 'browser-element') as 'browser-element' | 'text-selection' | 'body-snippet';
    const body = m[2] ?? '';
    if (kind === 'text-selection') {
      termSeq += 1;
      out.push({ fence: body, kind, label: t('Terminal snippet', '终端片段') + `${termSeq}`, token: `⟦   终端片段${termSeq}⟧` });
    } else if (kind === 'body-snippet') {
      bodySeq += 1;
      out.push({ fence: body, kind, label: t('Text snippet', '文本片段') + `${bodySeq}`, token: `⟦   文本片段${bodySeq}⟧` });
    } else {
      const pid = /页签 #(t-[0-9a-z]+)/.exec(body)?.[1] ?? /页签 #(\S+)/.exec(body)?.[1] ?? '';
      const loc = /定位: (\S+)/.exec(body)?.[1] ?? '';
      const label = pid !== '' ? `${t('Web', '网页')}#${pid}${loc !== '' ? ` · ${loc}` : ''}` : t('Web element', '网页元素');
      out.push({ fence: body, kind, label, token: `⟦   ${label}⟧` });
    }
    last = idx + m[0].length;
  }
  if (last < md.length) out.push({ text: md.slice(last) });
  return out;
}

/** 编辑回填重 token 化(2026-11-04 用户裁定「编辑页也保持 chip」):载入的展开档文按围栏折回
 *  token 并记账(写传入账本+会话注册表),composer 恢复芯片态;重发经 expandRefContents 展开
 *  回原形态(browser 围栏体原样含标记,终端/正文片段重围栏化)。账本缺省=会话注册表(展开面有兜底) */
export function rebuildPickTokens(md: string, ledger: Map<string, string> = refContentRegistry, entityLedger?: Map<string, EntityRef>): string {
  const out: string[] = [];
  for (const seg of splitBrowserFences(md)) {
    if ('text' in seg) {
      out.push(entityLedger !== undefined ? rebuildEntityTokens(seg.text, entityLedger) : rebuildEntityTokens(seg.text));
      continue;
    }
    const content = seg.kind === 'browser-element' ? `\`\`\`browser-element\n${seg.fence}\`\`\`` : seg.fence;
    ledger.set(seg.token, content);
    refContentRegister(seg.token, content);
    out.push(seg.token);
  }
  return out.join('');
}

/** G14.129/139 @ 引用发送期展开:输入框短写 `@文件名`(选中记账)或 `@相对路径` 或
 *  `@相对路径:L30-L35`(文件标签选区加引用) → md 原生超链接——行锚形态
 *  `[文件名 L30-L35](./相对路径#L30-L35)`,其余 `[文件名](./相对路径)`;标准 ./ 相对格式,
 *  daemon 相对会话根解析;纯文件名 token 经 resolve 解析(选中记账/最近索引兜底),解析不到原样保留。
 *  目录引用(token 尾斜杠 `@src/`,或 resolve 命中带尾斜杠的索引目录项):href 保尾斜杠——
 *  气泡链接面(FileIcon 尾斜杠判目录)显黄目录,点击交 Files 目录移交;头名剥尾斜杠。
 *  default/缺省工作区(2026-12-07 用户实测「外部拖拽 topics 发给模型只是裸 @topics」):无会话根,
 *  相对 ./ 链接无处解析保持原样;**账本命中的绝对路径(外部拖拽根外落账)照常展开**——气泡层
 *  renderMentionSpans 本就按账本渲染可点芯片,展开面不分叉模型才拿得到真路径 */
const REF_TOKEN_RE = /@([\w./:\\-]+)/g;
/** 单 token → md 链接构造(解析路径已在手;两分支共用,rel 空串由调用方守卫) */
const refLinkOf = (p: string, rel: string): string => {
  const anchor = /^(.*):(L\d+(?:-L\d+)?)$/.exec(p);
  const pathPart = anchor !== null ? anchor[1] : p;
  const lines = anchor !== null ? anchor[2] : '';
  const bare = pathPart.replace(/[\\/]+$/, '');
  const isDirRef = /[\\/]$/.test(pathPart);
  const name = bare.split(/[\\/]/).pop() ?? bare;
  const dirHref = isDirRef || /[\\/]$/.test(rel);
  const relBody = rel.replace(/^\.\//, '').replace(/[\\/]+$/, '');
  const head = anchor !== null ? `${name} ${lines}` : name;
  // 绝对路径原样作 href(勿加 ./ —— 否则 ./D:\proj\src/ 畸形,Files/目录开签全挂)
  const hrefCore = isAbsPath(relBody) ? relBody : `./${relBody}`;
  return `[${head}](${hrefCore}${dirHref ? '/' : ''}${lines !== '' ? `#${lines}` : ''})`;
};
/** / 令牌解析:caret 前 /词。atStart=开头(内置命令面板)/中间(不弹面板;/skill-id 软引用=纯文本)。原 Chat.tsx 模块层导出
 *  (App 欢迎页 /命令 目标分流复用)下沉本件——与 atomicRange/tokenSpanAt 同族原语单点 */
export const slashTokenAt = (text: string, caret: number): { query: string; from: number; atStart: boolean } | null => {
  const m = /\/([\w-]*)$/.exec(text.slice(0, caret));
  if (m === null) return null;
  return { query: m[1] ?? '', from: m.index, atStart: m.index === 0 };
};

export function expandFileRefs(
  text: string,
  root: string | undefined,
  resolve?: (name: string) => string | undefined,
): string {
  if (root === undefined || root === '' || root === 'default') {
    // 无根只放行绝对路径解析命中(相对解析无根可依,原样保留)
    return text.replace(REF_TOKEN_RE, (raw, p: string) => {
      const anchor = /^(.*):(L\d+(?:-L\d+)?)$/.exec(p);
      const bare = (anchor !== null ? anchor[1] : p).replace(/[\\/]+$/, '');
      const name = bare.split(/[\\/]/).pop() ?? bare;
      const rel = /[\\/]/.test(bare) ? bare : resolve?.(name);
      return rel !== undefined && rel !== '' && isAbsPath(rel.replace(/^\.\//, '').replace(/[\\/]+$/, '')) ? refLinkOf(p, rel) : raw;
    });
  }
  return text.replace(REF_TOKEN_RE, (raw, p: string) => {
    const anchor = /^(.*):(L\d+(?:-L\d+)?)$/.exec(p);
    const pathPart = anchor !== null ? anchor[1] : p;
    const bare = pathPart.replace(/[\\/]+$/, '');
    const name = bare.split(/[\\/]/).pop() ?? bare;
    // 含路径分隔(含 Win \)即整段路径;否则短写走 resolve
    const rel = /[\\/]/.test(bare) ? bare : resolve?.(name);
    if (rel === undefined || rel === '') return raw;
    return refLinkOf(p, rel);
  });
}

/** 2026-11-04 元素/终端片段引用发送期展开(用户裁定「实际内容 agent 知道即可,composer 只显简标识」):
 *  ⟦…⟧ token → 账本(refContents)中的全量内容(围栏包裹);无账本命中原样保留 */
export function expandRefContents(text: string, contents: ReadonlyMap<string, string>): string {
  return text.replace(/⟦([^⟧]{1,120})⟧/g, (raw, rawInner: string) => {
    // 注册表兜底(2026-11-04):编辑回填重 token 化只写注册表即可全链生效(气泡 hover/重发展开)
    const c = contents.get(raw) ?? refContentRegistry.get(raw);
    if (c === undefined) return raw;
    // 判型用剥除头部占位区的内文(2026-11-05 头部图标占位区;旧无占位 token 双形兼容)
    const label = rawInner.replace(/^ +/, '');
    // 落档围栏化:raw 选区→围栏——气泡/编辑回填可折叠回芯片;browser-element 内容自带围栏不套。
    // 尾随换行归一(重展开逐字节回原)。围栏 kind 即显示侧标签判据:终端→text-selection、
    // 正文(2026-11-05 用户裁定「正文也要 chip」)→body-snippet
    if ((label.startsWith('文本') || label.startsWith('正文')) && !c.startsWith('```')) {
      const body = c.endsWith('\n') ? c.slice(0, -1) : c;
      return `\`\`\`body-snippet\n${body}\n\`\`\``;
    }
    if (label.startsWith('终端') && !c.startsWith('```')) {
      const body = c.endsWith('\n') ? c.slice(0, -1) : c;
      return `\`\`\`text-selection\n${body}\n\`\`\``;
    }
    return c;
  });
}
