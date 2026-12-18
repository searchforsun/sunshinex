import { Fragment, useEffect, useRef } from 'react';
import { t } from './i18n';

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

/** 内置命令描述双语表(「+ / 也要 i18n」):en/zh 双面都由 **GUI** 语言求值,
 *  daemon 语言与描述面彻底解耦(单 zh 面会在英文 GUI 下回落 daemon 原文,出现英文命令×中文描述混排);
 *  unknown 命令回落 daemon 原文。键=去斜杠命令词,与 src/tui/slash-commands.ts 同源口径 */
const CMD_DESC: Record<string, [en: string, zh: string]> = {
  help: ['Show available commands', '查看可用命令'],
  init: ['Analyze and generate/refine AGENTS.md', '分析生成/完善 AGENTS.md'],
  status: ['Session and ledger summary', '会话与账本摘要'],
  'terminal-setup': ['Configure terminal keybindings (Shift+Enter newline, Windows Terminal)', '配置终端键位（Shift+Enter 换行，Windows Terminal）'],
  tasks: ['List background tasks', '列出后台任务'],
  skill: ['Load a skill into context', '加载技能进上下文'],
  new: ['New session (soft reset)', '新会话（软重置）'],
  resume: ['Resume a saved session', '恢复已保存会话'],
  rewind: ['Rewind to an earlier turn', '回退到更早的任务轮'],
  fork: ['Fork into a parallel session', '分叉出平行会话'],
  btw: ['Side Q&A (fork bypass, not in main chain): /btw <question>', '辅助问答（fork 旁路，不进主链）：/btw <问题>'],
  side: ['Side Q&A (alias of /btw)', '辅助问答（/btw 别名）'],
  archive: ['Archive the current session (move out of the main list)', '归档当前会话（移出主列表）'],
  unarchive: ['Unarchive (pick a card)', '撤销归档（选择卡）'],
  delete: ['Delete the current session (archive first)', '删除当前会话（须先归档）'],
  compact: ['Compact the context', '压缩上下文'],
  context: ['Context segment usage and sizes', '上下文各段占比与大小'],
  plan: ['Plan first, then execute', '计划模式：裸 /plan 武装 · /plan <目标> 规划 · /plan off 退出'],
  goal: ['Run the full acceptance-fix loop', '运行完整验收修正环'],
  model: ['Switch model (multi-source list)', '切换模型（多源清单）'],
  'model-tier': ['Switch model tier', '切换模型档位'],
  'model-effort': ['Switch reasoning effort', '切换思考强度'],
  mcp: ['MCP server panel (list/start-stop/approve/deny)', 'MCP 服务器面板（清单/启停/批准/拒绝）'],
  agents: ['Sub-agent panel (list/enable-disable)', '子智能体面板（清单/启停）'],
  plugins: ['Plugin panel (list/start-stop)', '插件面板（清单/启停）'],
  providers: ['Model provider panel (read-only list)', '模型提供方面板（只读清单）'],
  'add-dir': ['Extend trusted directories', '扩展信任目录'],
  'kb-index': ['Build the knowledge-base index', '构建知识库索引'],
  memory: ['List persistent memories', '列出持久记忆'],
  stop: ['Pause the mentioned Sunx (interrupt + pause queue)', '暂停对应 Sunx 执行（中断并暂停队列）'],
  clear: ['Clear queued messages of the mentioned Sunx', '清理对应 Sunx 的排队消息'],
  continue: ['Resume the mentioned Sunx queue', '继续对应 Sunx 的排队'],
  'memory-add': ['Add a memory', '添加记忆'],
  'memory-rm': ['Remove memories (multi-select cards)', '删除记忆（多选卡）'],
  'memory-gc': ['Consolidate memories now', '立即整理记忆'],
  'memory-on': ['Enable persistent memory for this session', '本会话开启持久记忆'],
  'memory-off': ['Disable persistent memory for this session', '本会话关闭持久记忆'],
};

/** 命令描述本地化单点(渲染期求值):/name 与裸名双容错;双语表未登记=回落 daemon 原文。
 *  「/」聊天面板与 composer「+」面板共用(同数据源同口径) */
export function cmdDescOf(name: string, daemonDesc: string): string {
  const bare = name.startsWith('/') ? name.slice(1) : name;
  const pair = CMD_DESC[bare];
  return pair === undefined ? daemonDesc : t(pair[0], pair[1]);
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
    <div className="cmd-palette" role="listbox" aria-label={t('command palette', '命令面板')}>
      {items.length === 0 && <div className="cmd-empty">{t('No matching command', '没有匹配的命令')}</div>}
      {items.map((item, i) => {
        const desc = cmdDescOf(item.name, item.desc); // 渲染期本地化(内置命令双语表;技能项回落原文)
        return (
          <Fragment key={item.cmd}>
            {i === firstCmd && <div className="sx-plus-sec">{t('Commands', '命令')}</div>}
            {i === firstSkill && <div className="sx-plus-sec">{t('Skills', '技能')}</div>}
            <button
              ref={i === active ? activeRef : undefined}
              type="button"
              role="option"
              aria-selected={i === active}
              className={`cmd-item${i === active ? ' active' : ''}${item.ok ? '' : ' disabled'}`}
              data-tip={item.ok ? desc : t('Not available in this GUI', '此处不可用(GUI 原生面/TUI 专属/未移植)')}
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
