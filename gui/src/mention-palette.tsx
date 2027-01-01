/**
 * composer 调色板/引用渲染族单点（自 mention.tsx 中性外提,D122 pages↔welcome 消解批）：
 * @ 文件/实体面板（FilePalette/RefPalette）、输入框高亮层（renderMentionSpans/RefTokenChip）、
 * 引用内容注册表簇（refContentRegistry/mint/expand 家族）、/ 词法锚点（slashTokenAt）——
 * pages/tabs/composer/welcome 四域共用件。词法层=mention-lexer,呈现宿主组装面=各域 composer;
 * 用户气泡包装（renderUserMd）与群聊成员令牌留 mention.tsx 域内。
 */
import { Fragment, memo, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { zoomScale } from './ui-zoom';
import { msg } from './i18n';
import { FileIcon } from './file-icon';
import { Check, Command, Copy, FileText, Globe, ListTodo, Sparkles, SquareTerminal } from 'lucide-react';
import { Users } from 'lucide-react';
import { AgentLogo, agentLogoMaskUrl } from './components/agent-logo';
import { extAgentIdOf, extAgentLogoOf, noteSubagentExternals } from './ext-agent-logos';
import { splitMentionTokens } from './mention-lexer';
import { useCopyFeedback } from './use-copy-feedback';
import { TipButton } from './pages/chat/RunFooter';
import { isAbsPath } from './ui-util';
import type { RefItem } from './ref-palette';
import {
  entityComposerIcoClass,
  EntityChipIcon,
  EntityLinkChip,
  isRawEntityTargetLabel,
  entityLabelOfMention,
  getEntityOpenHandler,
  knownSlashKind,
  lookupEntityRef,
  parseEntityHref,
  rawLinkFallbackLabel,
  rebuildEntityTokens,
  type EntityRef,
} from './components/entity-ref';
import { createPersistedRegistry } from './components/persisted-registry';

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

/** @ 面板实体行（「@ 也能显示会话,后台命令,任务」；子智能体运行实例与定义分列两组）。
 *  head=组头显式覆盖(缺省随 ref.kind 走 atEntityHeadOf)——运行实例(子智能体)与目录定义
 *  (子智能体定义)同为 subagent kind,靠显式 head 拆成两组不合并 */
export interface AtEntityRow {
  ref: EntityRef;
  label: string;
  sub?: string;
  head?: string;
}

/** 实体分组头（「不要分太多组：项目 / 远程项目 / SUNX / 通道」——
 *  会话域按落位域分四组,SUNX 群聊并入 SUNX 组(行自有群聊图标区分);后台命令/团队任务独立组） */
export function atEntityHeadOf(kind: EntityRef['kind']): string {
  return kind === 'subagent' || kind === 'member' ? msg('composer.plus.subagents')
    : kind === 'bg' ? msg('tabs.registry.bgtasks')
    : kind === 'board' ? msg('composer.mention.headBoard')
    : kind === 'channel' ? msg('channel.pane.title')
    : kind === 'remote' ? msg('composer.mention.headRemote')
    : kind === 'sunx' || kind === 'group' ? msg('sidebar.section.sunx')
    : msg('project.select.menuLabel');
}

/** @ 实体候选过滤（名称/id 子序列命中，与文件 fileHit 同口径） */
export function filterAtEntities(rows: ReadonlyArray<AtEntityRow>, query: string): AtEntityRow[] {
  return rows.filter((r) => fileHit(r.label, query) || fileHit(r.ref.id, query));
}

/** G14.85 @ 文件面板:工作区文件清单(G14.134 行=文件名+紧跟的相对目录后缀;
 *  G14.121 导出共享——欢迎页 composer 同一面板;G14.135 通栏定位不随 @ 移动);
 *  实体组扩展:entityRows 在场时面板前段按 kind 分组渲染实体行(全局 active 索引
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
    <div className="file-palette" role="listbox" aria-label={msg('composer.mention.filesAria')}>
      {ents.map((row, gi) => {
        // 分组断行按**组头文案**判(「不要分太多组」):SUNX 群聊并入 SUNX 组,
        // 不会因 kind 交错把同头拆成多段
        const headOf = (r: AtEntityRow): string => r.head ?? atEntityHeadOf(r.ref.kind);
        const showHead = gi === 0 || headOf(ents[gi - 1]!) !== headOf(row);
        return (
          <Fragment key={`at-ent:${row.ref.kind}:${row.ref.id}`}>
            {showHead && <div className="sx-plus-sec">{headOf(row)}</div>}
            <button
              ref={gi === active ? activeRef : undefined}
              type="button"
              role="option"
              aria-selected={gi === active}
              className={`file-palette-row${gi === active ? ' active' : ''}`}
              onMouseEnter={() => onHover(gi)}
              onClick={() => onPickEntity?.(row)}
            >
              <EntityChipIcon kind={row.ref.kind} platform={row.ref.platform} agent={row.ref.label !== '' ? row.ref.label : row.ref.id} external={row.ref.externalAgent} />
              <span className="file-palette-name">{row.label}</span>
              {row.sub !== undefined && <span className="file-palette-dir">{row.sub}</span>}
            </button>
          </Fragment>
        );
      })}
      {entCount > 0 && <div className="sx-plus-sec">{msg('tabs.directory.catFiles')}</div>}
      {items.length === 0 && entCount === 0 && <div className="file-palette-empty">{msg('composer.mention.noFiles')}</div>}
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

/** agents-teams P1 Task 4（spec §3.2）：$/# 引用面板（$ 与 # 拆开，各自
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
  /** 空态引导(零目录时面板静默隐藏=弹了等于没弹)——items 空时渲染
   *  非交互提示行(池空=指路设置面;有池无匹配=无匹配),面板不再以空渲染关自己的门 */
  emptyHint?: string;
}): JSX.Element {
  // G14.163 同款：↑↓ 移动时选中项滚入可视区(block:nearest 最小滚动)
  const activeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [active, items]);
  return (
    <div className="ref-palette" role="listbox" aria-label={msg('composer.mention.refsAria')}>
      {/* 组头(实时实体入池):$ 域守恒旧单头;# 域按 item.section 分段(本会话团队/
          本会话任务/目录团队),实时段在场才加段——实时全空=旧形无头零回归 */}
      {items.length > 0 && items[0].section === undefined && (
        <div className="sx-plus-sec">{items[0].sym === '#' ? msg('tabs.registry.agentTeams') : msg('composer.plus.subagents')}</div>
      )}
      {items.length === 0 && emptyHint !== undefined && <div className="ref-palette-empty">{emptyHint}</div>}
      {items.map((item, i) => {
        // 组头文字退役(#$ 面板不显示「智能体」等文字头——行首符号着色已
        // 自明,$/# 又拆开各自单域,头部再标域属冗余)
        const secLabel = item.section !== undefined
          ? item.section === 'Live teams' ? msg('composer.mention.secLiveTeams')
            : item.section === 'Live tasks' ? msg('composer.mention.secLiveTasks')
              : item.section === 'Live members' ? msg('composer.mention.secLiveMembers')
              : item.section === 'Catalog agents' ? msg('composer.mention.secCatalogAgents')
              : msg('composer.mention.secCatalogTeams')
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
              {/* 「优化 # $ 成图标前缀」：$=机器人(子智能体/成员)、#=团队、
                  本会话任务=清单——与实体芯片图标语言统一；插入 token 仍为 `$id `/`#id `(契约不变) */}
              <span className={`ref-palette-sym ref-palette-sym-${item.sym === '$' ? 'agent' : 'team'}`} aria-hidden="true">
                {item.sym === '$' ? (
                  <AgentLogo external={item.externalAgent} label={item.id} size={14} />
                ) : item.section === 'Live tasks' ? (
                  <ListTodo size={14} strokeWidth={1.75} />
                ) : (
                  <Users size={14} strokeWidth={1.75} />
                )}
              </span>
              {/* 「符号面板显示名称不是标识,用户不感知标识」;「id 后缀一并去」
                  ——行只显名称,无名条目回落 id */}
              <span className="ref-palette-name">{item.name !== '' && item.name !== item.id ? item.name : item.id}</span>
              {item.note !== undefined && (
                <span className="ref-palette-note">
                  {item.note === 'running' ? msg('sidebar.subagent.running') : msg('composer.mention.waiting')}
                </span>
              )}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

/** 引用名注册表(「# $ 后面只跟上名称,用户不感知 id」):`sym+id` → 显示名,
 *  反向 `sym+名称` → id。气泡渲染面按名显示(hover 仍可查原文 id),点击按 id 跳转。宿主
 *  (Chat)在目录装载后写入;模块级=refContentRegistry 同款先例,免穿 EntryViews 深层 props。 */
const refLabels = new Map<string, string>();
const refIds = new Map<string, string>();
/** 引用种类(实时任务入池):`#t3` 是板任务(`team:` 前缀路由不适用),`#slug` 是团队 */
const refKinds = new Map<string, 'team' | 'task'>();
export function refKindOf(token: string): 'team' | 'task' | undefined {
  return refKinds.get(token);
}
export function setRefLabels(
  agents: ReadonlyArray<{ id: string; name: string; externalAgent?: string }>,
  teams: ReadonlyArray<{ id: string; name: string }>,
  liveTeams: ReadonlyArray<{ id: string; name: string }> = [],
  liveTasks: ReadonlyArray<{ id: string; title: string }> = [],
  liveMembers: ReadonlyArray<{ id: string; name: string; externalAgent?: string }> = [],
): void {
  // 实时段登记（D142①）：目录段登记单点=useRefCatalog 装载核（本函数 agents 实参即其产出，
  // 重填属冗余第二写）；liveMembers 不经目录装载核，在此补登记
  noteSubagentExternals(liveMembers);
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
/** 点击跳转句柄(「点击能跳转到指定团队/成员,和页面蓝色超链接一致」):
 *  宿主注入;未注入=普通文本(欢迎页等无跳转面)。
 *  「$/# 气泡点不开侧栏」根修:返回**身份守卫**卸载函数——热切换驻留座多实例
 *  并存,旧实现卸载无条件置 null,后台座退场即把前台座注册的句柄抹掉(此后点击全变普通文本)。 */
type RefOpenFn = (sym: '$' | '#', id: string) => void;
let refOpenHandler: RefOpenFn | null = null;
export function setRefOpenHandler(fn: RefOpenFn | null): () => void {
  refOpenHandler = fn;
  return () => {
    if (refOpenHandler === fn) refOpenHandler = null; // 只清自己的注册
  };
}

/** / 命令/技能图标解析单点（「都渲染成命令了,比较混乱」根修：按**内容**判型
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


/** G14.132 输入框高亮层(导出共享——欢迎页 composer 同款):file token 渲染文件图标+显形文本。
 *  G14.211 显形=原始字形(tokenBody 原样,行锚 :L 段弱色)——显示宽度逐字形等于原文,
 *  光标恒贴芯片右沿;此前 basename/`(L..L)` 变换画宽>原文宽,光标后留缝。
 *  lookup=目录解析(Chat/欢迎页注入记账+索引):命中值带尾斜杠=目录引用 → 黄目录图标
 *  (内部标记,插入/显示文本无斜杠;token 自带尾斜杠的直写形态同样识别)。
 *  §3.1:agent/team 走尾分支同款 `hn-${kind}` 类(hn-agent/hn-team,CSS 侧取
 *  --accent/--warn 区分,不新增硬编码色) */
export const renderMentionSpans = (text: string, lookup?: (name: string) => string | undefined, refContents?: ReadonlyMap<string, string>, onOpenFile?: (p: string) => void, composer?: boolean, compRange?: { start: number; end: number } | null, entityRefs?: ReadonlyMap<string, EntityRef>): ReactNode => {
  // IME 组字段压平(「组字期芯片消失」根修):与组字范围交叠的 token 渲染为
  // 普通段——叠层恒可见(既有芯片保留),组字串以普通前景色由叠层绘制(textarea 恒透明,单绘制)
  let pos = 0;
  // 编号一致性(「输入框 ·4 气泡队列却是 ·1·2」):composer/编辑卡按草稿内
  // 出现顺序重编号(同基类第 2 枚起 ·n)——发送期展开保持草稿顺序,气泡/队列的围栏折叠即按同序
  // 编号,两面恒一致;账本/注册表键仍用原始 mint 全文(tk.text),内容查找不受显示编号影响
  const refSeq = new Map<string, number>();
  const tokens = splitMentionTokens(text);
  // 整条消息=单个 cmd token(裸命令用户气泡,2026-12-26 用户裁定「识别成用户气泡」):
  // 渲染为普通用户文本行(无 ⌘ 图标/无 chip 框),行距与常规用户消息一致
  const soleCmd = tokens.length === 1 && tokens[0]!.kind === 'cmd';
  return tokens.map((tk, i) => {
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
      const rawEntityLabel = full !== '' && isRawEntityTargetLabel(full, href);
      const entity = href !== '' ? parseEntityHref(href, rawEntityLabel ? undefined : { label: full }) : null;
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
        // 命令实体 mdlink（面板芯片展开落档/服务端命令行形态）→ EntityLinkChip 图标芯片
        // （2026-12-27 用户复裁定「系统命令 chip 渲染成图标」——纯文本态退役；其余实体照旧）
        return <EntityLinkChip key={i} entity={entity} label={rawEntityLabel ? entity.label : full} />;
      }
      const anchorM = / (L\d+(?:-L\d+)?)$/.exec(full);
      const range = anchorM?.[1] ?? '';
      let name = range !== '' ? full.slice(0, full.length - range.length - 1) : full;
      if (name === '' || isRawEntityTargetLabel(full, href)) {
        // 标签为空或就是原始目标字段（模型/粘贴直写路径）：显末段名而非外露路径/协议
        const bare = rawLinkFallbackLabel(href);
        if (bare !== '') name = bare;
      }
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
      // 人名 @ 提及不渲染成文件/文件夹 chip（「用户气泡的非文件图标不要渲染成
      // 文件夹」）:无解析面且 token 不像路径（无 /、\、.、:）=聊天里 @ 的是人不是文件——保留纯文本
      // 「@ 提前收敛,图标跟随选中内容渲染」:仅 路径形 token(含 / \ . 行锚)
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
      // 头部图标占位区(「把图标当作真正的文本来渲染」思想落地,emoji 定案禁用):
      // token 原文头部铸两个空格=composer 图标预算(⟦ 字形 advance 仅 5.4px 放不下 11px 图标,
      // 全角【】迁移两败:尾宽光标飞/前宽随字体浮——占位走原文空格则层对齐仍由文本驱动,零测量);
      // 显示/判型一律剥除,composer 高亮层原样回显(占位宽度是层对齐硬约束,不能剥)
      const padM = /^ +/.exec(inner);
      const pad = padM !== null ? padM[0] : '';
      inner = inner.slice(pad.length);
      // 实体 chip（会话 / 子智能体 / 团队 / 后台命令）：命中 entityRefs / 全局实体注册表时
      // 复用同一零偏移 mask 图标机制（输入框）或 EntityLinkChip（气泡/队列），点击直达对应会话/侧栏
      const entity = lookupEntityRef(tk.text, entityRefs);
      if (entity !== undefined) {
        if (composer === true) {
          const open = getEntityOpenHandler();
          const icoCls = entityComposerIcoClass(entity.kind, entity.platform);
          const prodSvg = entity.kind === 'subagent' || entity.kind === 'member'
            ? extAgentLogoOf(extAgentIdOf(entity.externalAgent, entity.id, entity.label))
            : undefined;
          const prodMask = prodSvg !== undefined ? agentLogoMaskUrl(prodSvg) : undefined;
          return (
            <span
              key={i}
              className={`hn hn-ref hn-entity-chip${open !== null ? ' hn-ref-link' : ''}`}
              data-entity-kind={entity.kind}
              data-entity-id={entity.id}
              onClick={open !== null ? (e) => { e.preventDefault(); e.stopPropagation(); open(entity); } : undefined}
              onMouseDown={(e) => e.preventDefault()}
            >
              <span
                className={`hn-ref-pad ${icoCls}`}
                style={prodMask !== undefined ? { WebkitMaskImage: prodMask, maskImage: prodMask } : undefined}
                aria-hidden="true"
              >
                <span className="hn-ref-at">⟦</span>
                {pad}
              </span>
              {inner}
              <span className="hn-ref-at" aria-hidden="true">⟧</span>
            </span>
          );
        }
        // 命令实体 token（⟦   名称⟧ 队列/退回形态）→ EntityLinkChip 图标芯片（同 mdlink 臂复裁定）
        return <EntityLinkChip key={i} entity={entity} label={inner} />;
      }
      // composer/编辑卡:按草稿顺序重编号(编号一致性,见 refSeq 注);键(tk.text)不变。
      // 「去掉·」:片段计数后缀直接拼数字(文本片段/文本片段2/文本片段3);
      // 网页# 形态含数字 id,仍以 · 分隔计数,正则分型拆开防回溯误吞(网页#t-12 被拆 base+t+2)
      if (composer === true) {
        const snipM = /^(文本片段|正文片段|终端片段)(\d+)?$/.exec(inner);
        const webM = snipM === null ? /^(网页#[^·]*)(?:·(\d+))?$/.exec(inner) : null;
        const base = snipM !== null ? snipM[1] : webM !== null ? webM[1] : null;
        if (base !== null) {
          const n = (refSeq.get(base) ?? 0) + 1;
          refSeq.set(base, n);
          // 片段恒带数字(文本片段1/2/3);网页# 保留首枚裸名+·N
          inner = snipM !== null ? `${base}${n}` : n === 1 ? base : `${base}·${n}`;
        }
      }
      const isTerm = inner.startsWith('终端');
      // 显示标签 i18n(§15 外观双语):键保持 zh 规范形,显示随界面语言;重组回头部占位区
      inner = pad + (inner.startsWith('文本片段') ? msg('composer.mention.snippetText') + inner.slice(4)
        : inner.startsWith('正文片段') ? msg('composer.mention.snippetBody') + inner.slice(4)
        : inner.startsWith('终端片段') ? msg('composer.mention.snippetTerm') + inner.slice(4)
        : inner.startsWith('网页#') ? `${msg('composer.mention.web')}#${inner.slice(3)}`
        : inner === '网页元素' ? msg('composer.mention.webElement')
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
      // 「$/# 图标前缀(机器人/团队),统一蓝色,图标区分」+「参考会话芯片
      // 的正确实现」:图标 mask 画进透明字形框(字形框即图标位,不侵占名称——绝对定位覆盖曾压字
      // 6px)。「输入框内图标怎么那么小」:字形 border-box 裁掉 mask 外沿,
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
      const name = label !== undefined ? label : body;
      if (composer === true) {
        const prodSvg = sym === '$' ? extAgentLogoOf(extAgentIdOf(undefined, id, label, body)) : undefined;
        const prodMask = prodSvg !== undefined ? agentLogoMaskUrl(prodSvg) : undefined;
        return (
          <span
            key={i}
            className={`hn hn-${tk.kind}${open !== null ? ' hn-ref-link' : ''}`}
            onClick={open !== null ? () => open(sym, id) : undefined}
            onMouseDown={open !== null ? (e) => e.preventDefault() : undefined}
            style={open !== null ? { cursor: 'pointer' } : undefined}
          >
            <span
              className="hn-sym-t hn-ico-mask"
              style={prodMask !== undefined ? { WebkitMaskImage: prodMask, maskImage: prodMask } : undefined}
              aria-hidden="true"
            >{sym}</span>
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
          <span className="hn-sym-ico" aria-hidden="true">
            {sym === '$' ? <AgentLogo label={id} size={14} /> : <Users size={14} strokeWidth={1.75} />}
          </span>
          {name}
        </span>
      );
    }    if (tk.kind === 'cmd' || tk.kind === 'skill') {
      // 命令/技能图标按**内容**判型(查技能/命令清单,与行首行中无关);
      // 气泡无镜像约束,渲染 14px 内联图标+词。
      // 整条=裸命令用户气泡:纯文本行(无 ⌘ 图标,行距同常规用户消息;2026-12-26 用户裁定)
      if (!composer && soleCmd && tk.kind === 'cmd') {
        return <span key={i} className={`hn hn-cmd`}>{tk.text}</span>;
      }
      const word = tk.text.slice(1);
      // 解析器未命中时回落已注册命令/技能表（欢迎页无解析器；插件技能同时注册全名与裸名叶）
      const iconKind = slashIconResolver?.(word, tk.kind) ?? knownSlashKind(word) ?? null;
      if (iconKind === null) return <span key={i} className={`hn hn-${tk.kind}`}>{tk.text}</span>;
      // 气泡/队列(composer 缺席):14px 内联图标+词(2026-12-27 用户复裁定「系统命令 chip
      // 渲染成图标」——纯文本态退役);乐观回显与权威行两态渲染同构
      if (composer !== true) {
        const Ico = iconKind === 'cmd' ? Command : Sparkles;
        return (
          <span key={i} className={`hn hn-${tk.kind}`}>
            <span className="hn-sym-ico" aria-hidden="true"><Ico size={14} strokeWidth={1.75} /></span>
            {word}
          </span>
        );
      }
      // 输入框(镜像宽度硬约束):/ 字形透明保 advance,14px 图标绝对定位右缘贴词首、向左延伸
      // 占 / 字形+前导空档(2026-12-27 用户裁定「去掉 / 渲染成图标」——窄 mask 旧形态退役;
      // 层对齐仍由文本驱动零偏移);用户气泡/队列/正文命令渲染不变
      const Ico = iconKind === 'cmd' ? Command : Sparkles;
      return (
        <span key={i} className={`hn hn-${tk.kind} hn-ico-abs`}>
          <span className="hn-sym-t-abs" aria-hidden="true">/</span>
          <span className="hn-sym-ico-abs" aria-hidden="true"><Ico size={14} strokeWidth={1.75} /></span>
          {word}
        </span>
      );
    }
    return <span key={i} className={`hn hn-${tk.kind}`}>{tk.text}</span>;
  });
};

/** ref 芯片 hover 预览(「输入框/用户气泡/队列/编辑都保持 chip 状态,hover
 *  时显示具体内容」):固定定位面板随 chip 悬停显隐,内容=账本/注册表全文;指针穿透不抢悬停。
 *  恒上侧(面板底缘贴 chip 顶缘),水平钳回主对话区(.sx-main,缺席回退视口),
 *  可用高度钳 max-height 超出纵向滚动。
 *  实测根修两件:①面板 Portal 到 body——.chat-dock 携侧栏开合滑动 transform,
 *  position:fixed 后代的包含块被它劫持,视口坐标被相对 dock 解释=面板落到视口外(hover「无弹窗」
 *  真因,数据与 handlers 一直在);②气泡/队列分支补 hover handlers(此前仅 composer 分支有,
 *  「任意选取有 hover」缺半边)。
 *  composer=true(输入框高亮层):显形宽度=原文宽度硬约束——⟦⟧ 定界符保留占位(透明,同 file
 *  芯片 @ 保字宽手法),图标绝对定位挂芯片尾缘(⟦ 字形advance仅 5.4px,13px
 *  图标压进「正」字 7.6px=「图标挤在一起」根因;尾部是插入即带的尾随空格,无常驻墨迹可栖);
 *  气泡/队列无约束,图标内联+定界符不渲染 */
/** 预览面板几何(「宽度降到 300px」):视觉宽度恒 300,满高 300;水平钳回
 *  主对话区以此宽推算右界。样式写入一律经 zoomScale 归一——ui-zoom 契约:html zoom 子树内
 *  gBCR=视觉 px、样式 px=本地值(视觉/zoom),面板 Portal 落 body 同处 zoom 子树,漏归一即
 *  位移下坠右移(zoom≠1 时 hover「跑远了」的根因) */
const PANEL_W = 300;
const PANEL_H = 300;

/** memo:高亮层每键重建 token 树,chip props(inner/isTerm/content/composer)在打字帧恒定——
 *  不 memo 则每枚芯片每键重跑 hooks/portal 树 */
export const RefTokenChip = memo(function RefTokenChip({ inner, isTerm, content, composer }: { inner: string; isTerm: boolean; content: string; composer?: boolean }): JSX.Element {
  const [tip, setTip] = useState<{ x: number; y: number; h: number; w: number; below: boolean } | null>(null);
  /** 片段复制回显（「文本/终端/网页片段最右侧增加复制按钮,使用项目已有的」）:
   *  复用项目既有 TipButton+useCopyFeedback 单点（图标 Copy→Check,提示「复制/已复制」） */
  const { status: copyStatus, copy: copyContent } = useCopyFeedback();
  // 「hover 提示可悬停」:指针从 chip 移入面板不关(面板 pointer-events:auto
  // 可滚动查看),移出面板/chip 才关——chip mouseleave 延迟 160ms 关,面板 mouseenter 取消
  const hideTimer = useRef<number | undefined>(undefined);
  const closeLater = (): void => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setTip(null), 160);
  };
  const keepOpen = (): void => window.clearTimeout(hideTimer.current);
  // 图标按 token 语义分型:终端片段=终端、正文片段(圈选芯片化)=文本、其余(网页元素)=地球;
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
    // 坐标整数化:除 zoom 后落分数 px,1px 边框跨设备像素=边缘毛刺
    const x = Math.round(Math.min(Math.max(r.left, mL), Math.max(mR - PANEL_W, mL)) / z);
    // 面板恒在芯片上方;上方放不下(满高露不全)且下方空间更大才翻下方,
    // 高度=所在侧可用空间与满高取小,超出纵向滚动(CSS overflow:auto)
    const spaceAbove = r.top - 8;
    const spaceBelow = window.innerHeight - r.bottom - 12;
    const below = spaceAbove < PANEL_H && spaceBelow > spaceAbove;
    const h = Math.round((below ? Math.min(PANEL_H, spaceBelow) : Math.min(PANEL_H, Math.max(spaceAbove, 140))) / z);
    // 贴边(「贴着 chip 的上下边缘」):间隙 2px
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
          {/* 「复制/已复制 提示不用显示,显示成 √ 就可以」:无 tooltip,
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
    // 定案(「不要之前的方案」):图标彻底退出 DOM——以 mask 背景绘制在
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
});

/** ref 全文注册表(会话级,insert-ref 落账同步写):气泡/队列等无账本 prop 的渲染面 hover 取数源。
 *  重载自愈:Chromium reload 以表单恢复把 composer 里的 ⟦token⟧ 文本带回来,而注册表是模块内存
 *  ——JS 上下文重建即空,发送期 expandRefContents 查不到内容=字面 token 直达 agent;持久层
 *  localStorage 跨 launch 存续(GUI origin 稳定)。壳=components/persisted-registry 单点;上限
 *  40 条(选取全文 ≤2000 字/条,防 5MB 配额击穿) */
const { registry: refContentRegistry, register: refContentRegisterImpl, persist: persistRegistry } = createPersistedRegistry<string>(
  'sunshinex:ref-registry',
  40,
  (raw) => (typeof raw === 'string' ? raw : undefined),
);
export { refContentRegistry };
/** 注册表落账单点(set+写穿):insert-ref 面与编辑回填面共用 */
export function refContentRegister(token: string, content: string): void {
  refContentRegisterImpl(token, content);
}

/** 注册表落地消费(「以目的地隔离,落地即删缓存」):token 投递到目的地
 *  私有账本后,全局注册表(跨面共享+localStorage 持久化)里的在途条目即删——内容自此只活在
 *  目的地账本,共享层不再保留=键冲突/重启重编互相覆盖的根源拔掉。全局层只剩投递前在途
 *  (重启恢复窗口),落地即清 */
export function refContentConsume(token: string): void {
  if (refContentRegistry.delete(token)) persistRegistry();
}


/** 正文/终端片段 token 铸造(「正文圈选也要 chip」):按类会话级计数,
 *  同类二铸即 ·N——账本/注册表以 token 全文为键,固定 token 二次圈选会把先选内容互覆。
 */
const snippetSeq: { body: number; term: number } = { body: 0, term: 0 };
export function mintSnippetToken(kind: 'body' | 'term'): string {
  const base = kind === 'body' ? '文本片段' : '终端片段';
  // 「直接用 文本片段1」:恒带数字后缀,消灭无后缀特殊形(裸名键跨会话
  // 全局注册表回退歧义的最后一扇门)
  // 「再次框选显示文本片段1,是老内容」:重载后计数器归零、注册表却从 localStorage
  // 回灌了旧键——跳过注册表已占编号,新框选永不落进旧内容键(配合发送落地即删,编号保持紧凑)
  do {
    snippetSeq[kind] += 1;
  } while (refContentRegistry.has(`⟦   ${base}${snippetSeq[kind]}⟧`));
  return `⟦   ${base}${snippetSeq[kind]}⟧`;
}

/** browser-element 围栏拆分(「用户气泡保持 chip 状态」):发送期展开落档的
 *  全文围栏在显示侧折叠回芯片——段序列=原文段 | 围栏段(fence=围栏体,token=回填重 token 化的
 *  token 全文,label 从页签/定位行提取)。续:扩 text-selection(终端片段围栏化落档);
 *  再续:扩 body-snippet(正文圈选围栏化落档,与终端同构、标签/图标分型) */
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
      out.push({ fence: body, kind, label: msg('composer.mention.snippetTerm') + `${termSeq}`, token: `⟦   终端片段${termSeq}⟧` });
    } else if (kind === 'body-snippet') {
      bodySeq += 1;
      out.push({ fence: body, kind, label: msg('composer.mention.snippetText') + `${bodySeq}`, token: `⟦   文本片段${bodySeq}⟧` });
    } else {
      const pid = /页签 #(t-[0-9a-z]+)/.exec(body)?.[1] ?? /页签 #(\S+)/.exec(body)?.[1] ?? '';
      const loc = /定位: (\S+)/.exec(body)?.[1] ?? '';
      const label = pid !== '' ? `${msg('composer.mention.web')}#${pid}${loc !== '' ? ` · ${loc}` : ''}` : msg('composer.mention.webElement');
      out.push({ fence: body, kind, label, token: `⟦   ${label}⟧` });
    }
    last = idx + m[0].length;
  }
  if (last < md.length) out.push({ text: md.slice(last) });
  return out;
}

/** 编辑回填重 token 化(「编辑页也保持 chip」):载入的展开档文按围栏折回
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
 *  default/缺省工作区(「外部拖拽 topics 发给模型只是裸 @topics」):无会话根,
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
  const before = text.slice(0, caret);
  const m = /\/([\w-]*)$/.exec(before);
  if (m === null) return null;
  const from = m.index;
  const atStart = from === 0;
  // 系统命令带合法性校验,只有整段输入最开头的 `/` 才进入命令池;行中仅空白后(或紧随实体 chip 尾)
  // 触发且只出技能池。URL/路径内的 `/` 不是命令令牌(否则光标落在 https:// 或路径斜杠后会弹全量候选)
  if (!atStart) {
    const prev = before[from - 1] ?? '';
    if (!/\s/.test(prev) && prev !== '⟧' && prev !== '】') return null;
  }
  return { query: m[1] ?? '', from, atStart };
};

/** 「/」查询令牌在场即重置面板游标（残留箭头位防错选）——五面 onChange 共用单点（D142④ 收敛）。
 *  返回是否在场：group 输入面以同条件复位外点收口闸，复用同一次令牌解析免二次扫描。 */
export function resetSlashActive(text: string, caret: number, setActive: (n: number) => void): boolean {
  const present = slashTokenAt(text, caret) !== null;
  if (present) setActive(0);
  return present;
}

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

/** 元素/终端片段引用发送期展开(「实际内容 agent 知道即可,composer 只显简标识」):
 *  ⟦...⟧ token → 账本(refContents)中的全量内容(围栏包裹);无账本命中原样保留 */
export function expandRefContents(text: string, contents: ReadonlyMap<string, string>): string {
  return text.replace(/⟦([^⟧]{1,120})⟧/g, (raw, rawInner: string) => {
    // 注册表兜底:编辑回填重 token 化只写注册表即可全链生效(气泡 hover/重发展开)
    const c = contents.get(raw) ?? refContentRegistry.get(raw);
    if (c === undefined) return raw;
    // 判型用剥除头部占位区的内文(头部图标占位区;旧无占位 token 双形兼容)
    const label = rawInner.replace(/^ +/, '');
    // 落档围栏化:raw 选区→围栏——气泡/编辑回填可折叠回芯片;browser-element 内容自带围栏不套。
    // 尾随换行归一(重展开逐字节回原)。围栏 kind 即显示侧标签判据:终端→text-selection、
    // 正文(「正文也要 chip」)→body-snippet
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
