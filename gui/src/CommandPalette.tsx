import { Fragment, useEffect, useRef } from 'react';
import { msg, t } from './i18n';
import type { MessageKey } from './i18n';

/**
 * 「/」命令面板(G10-C4,spec §3):Codex 式——命令+双语描述、过滤、↑↓ 导航、Tab 补全、Enter 执行。
 * 数据源 = GET /commands(TUI SLASH_COMMANDS 单点下发);supported 集 == daemon command 通道支持集,
 * 集外项置灰(title 注明缘由,禁假入口)。过滤/键盘归 Chat 的 textarea 处理(焦点恒在输入面),
 * 本组件纯渲染 + hover 选区。
 */
export interface CmdItem {
  cmd: string;
  name: string;
  desc: string;
  /** 前缀匹配 0 分;包含匹配按位置——前缀优先 */
  idx: number;
  ok: boolean;
  /** G14.213 命令=走命令通道;skill=纯文本语义(有参数已敲时 Enter 落普通发送,不 runCommand) */
  kind: 'cmd' | 'skill';
  /** 插件技能行所属插件 id（面板描述行已拼入；插入面据此落全名实体 id） */
  pluginId?: string;
}

/** 内置命令描述词库键表(「+ / 也要 i18n」):en/zh 双面都在词库(cmd.desc.* 域),
 *  渲染期 msg() 按 **GUI** 语言求值,daemon 语言与描述面彻底解耦(单 zh 面会在英文 GUI 下
 *  回落 daemon 原文,出现英文命令×中文描述混排);unknown 命令回落 daemon 原文。
 *  键=去斜杠命令词,与 src/tui/slash-commands.ts 同源口径。
 *  dev1 新增命令（scheduler/agent-team/swarm/teams/add-host）尚无词库键，保留 t(en,zh) 原文待补迁。 */
const CMD_DESC: Record<string, MessageKey | [en: string, zh: string]> = {
  // 功能面（做事）在前，系统面（查看/配置/面板）在后（2026-12-26 用户裁定）：
  // 一句话用户向描述，零特殊符号（参数用法随命令名与输入即得，不在描述里复述）
  init: 'cmd.desc.init',
  goal: 'cmd.desc.goal',
  plan: 'cmd.desc.plan',
  scheduler: ['Create a scheduled task', '创建定时任务'],
  'agent-team': ['Create an agent team', '创建智能体团队'],
  swarm: ['Assemble a team and complete the task together', '组建团队协作完成任务'],
  new: 'cmd.desc.new',
  resume: 'cmd.desc.resume',
  rewind: 'cmd.desc.rewind',
  fork: 'cmd.desc.fork',
  btw: 'cmd.desc.btw',
  side: 'cmd.desc.side',
  skill: 'cmd.desc.skill',
  compact: 'cmd.desc.compact',
  'kb-index': 'cmd.desc.kb-index',
  help: 'cmd.desc.help',
  status: 'cmd.desc.status',
  context: 'cmd.desc.context',
  tasks: 'cmd.desc.tasks',
  model: 'cmd.desc.model',
  'model-tier': 'cmd.desc.model-tier',
  'model-effort': 'cmd.desc.model-effort',
  mcp: 'cmd.desc.mcp',
  agents: 'cmd.desc.agents',
  teams: ['Agent teams panel', '智能体团队面板'],
  plugins: 'cmd.desc.plugins',
  providers: 'cmd.desc.providers',
  'add-dir': 'cmd.desc.add-dir',
  'add-host': ['Allow a network host', '放行网络域名'],
  'terminal-setup': 'cmd.desc.terminal-setup',
  archive: 'cmd.desc.archive',
  unarchive: 'cmd.desc.unarchive',
  delete: 'cmd.desc.delete',
  memory: 'cmd.desc.memory',
  'memory-add': 'cmd.desc.memory-add',
  'memory-rm': 'cmd.desc.memory-rm',
  'memory-gc': 'cmd.desc.memory-gc',
  'memory-on': 'cmd.desc.memory-on',
  'memory-off': 'cmd.desc.memory-off',
  stop: 'cmd.desc.stop',
  clear: 'cmd.desc.clear',
  continue: 'cmd.desc.continue',
};

/** 命令描述本地化单点(渲染期求值):/name 与裸名双容错;词库未登记=回落 daemon 原文。
 *  「/」聊天面板与 composer「+」面板共用(同数据源同口径) */
export function cmdDescOf(name: string, daemonDesc: string): string {
  const bare = name.startsWith('/') ? name.slice(1) : name;
  const entry = CMD_DESC[bare];
  if (entry === undefined) return daemonDesc;
  return typeof entry === 'string' ? msg(entry) : t(entry[0], entry[1]);
}

/** 模糊匹配评分：前缀 0 < 子串位置 1..n < 子序列 1000；无命中 -1。空查询全命中 0。
 *  与 @ 的 fileHit 同为子序列口径，上下键遍历的即全部命中项。 */
export function fuzzyRank(name: string, query: string): number {
  if (query === '') return 0;
  const n = name.toLowerCase();
  const q = query.toLowerCase();
  if (n.startsWith(q)) return 0;
  const at = n.indexOf(q);
  if (at >= 0) return 1 + at;
  let i = 0;
  for (const ch of q) {
    i = n.indexOf(ch, i);
    if (i < 0) return -1;
    i += 1;
  }
  return 1000;
}

export function filterCommands(
  commands: readonly string[],
  descriptions: Record<string, string>,
  seed: string,
  supported: readonly string[],
): CmdItem[] {
  const q = seed.trim();
  return commands
    .map((c) => {
      const name = c.slice(1);
      const idx = fuzzyRank(name, q);
      return { cmd: c, name, desc: descriptions[name] ?? '', idx, ok: supported.includes(c), kind: 'cmd' as const };
    })
    // G14.160 不可用命令不展示(supported 过滤,用户裁定直接不列)
    .filter((x) => x.idx >= 0 && x.ok)
    .sort((a, b) => a.idx - b.idx);
}

interface CommandPaletteProps {
  readonly items: CmdItem[];
  readonly active: number;
  readonly onHover: (index: number) => void;
  readonly onPick: (item: CmdItem) => void;
}

export function CommandPalette(props: CommandPaletteProps): JSX.Element {
  const { items, active, onHover, onPick } = props;
  // G14.163 ↑↓ 移动时选中项滚入可视区(block:nearest 最小滚动;items 变化即过滤后 active 行也换)
  const activeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [active, items]);
  //  与 + 弹窗对齐——命令/技能上下分组各自带分组头(无符号首行);组内行序
  // = items 原序(cmds 在前 skills 在后),键盘 active 仍指 items 下标
  const firstCmd = items.findIndex((i) => i.kind === 'cmd');
  const firstSkill = items.findIndex((i) => i.kind === 'skill');
  return (
    <div className="cmd-palette" role="listbox" aria-label={msg('app.cmdPalette.label')}>
      {items.length === 0 && <div className="cmd-empty">{msg('app.cmdPalette.noMatch')}</div>}
      {items.map((item, i) => {
        const desc = cmdDescOf(item.name, item.desc); // 渲染期本地化(内置命令双语表;技能项回落原文)
        return (
          <Fragment key={item.cmd}>
            {i === firstCmd && <div className="sx-plus-sec">{msg('composer.plus.commands')}</div>}
            {i === firstSkill && <div className="sx-plus-sec">{msg('settings.nav.skills')}</div>}
            <button
              ref={i === active ? activeRef : undefined}
              type="button"
              role="option"
              aria-selected={i === active}
              className={`cmd-item${i === active ? ' active' : ''}${item.ok ? '' : ' disabled'}`}
              data-tip={item.ok ? desc : msg('app.cmdPalette.unavailableGui')}
              onMouseEnter={() => onHover(i)}
              onClick={() => {
                if (!item.ok) return; // 置灰项不可跑(TUI 专属/GUI 原生/未移植)——禁假入口
                onPick(item);
              }}
            >
              <span className="cmd-name">{item.cmd}</span>
              <span className="cmd-desc">{desc}</span>
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}
