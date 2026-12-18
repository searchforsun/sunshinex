import * as path from 'path';
import { disabledSkillIds, loadSkills } from '../skills';
import { loadTeams } from '../teams';
import { listAgentDefs } from '../agent-defs';
import { AGENTS_EXCERPT_MAX_CHARS } from '../memory/extractor';
import { INDEX_NAME, memoryDir } from '../memory/store';
import { projectAgentsPath } from './loader';

/** 漂移探测注入面（D25/H3 拆分自 ContextManager 职责②）：磁盘读全部经门面回调注入，探测器对 ContextManager 零反向依赖——
 *  AGENTS 两层走 loader 无副作用形态（缺失为 null，检测永不因文件缺失而抛）；记忆索引走快照装载同源单点
 *  （防快照/比对两处读盘口径漂移）；技能清单读盘是漂移域私有逻辑（只比 id 集，正文永不进上下文）。 */
export interface DriftDetectorDeps {
  /** 项目根（说明行 read 指针路径与技能清单读盘基准） */
  root: string;
  /** 配置族读取根（configRoot 接缝）：AGENTS/技能/团队基线与比对读此根;缺席=root */
  configRoot?: string;
  /** 持久化域目录（sunx P3 注入缝）：记忆漂移说明的 MEMORY.md 指针路径随域；缺席=既有推导 */
  dataDir?: string;
  /** 全局层 ~/.sunshinex/AGENTS.md 原文读盘（不存在或不可读为 null） */
  readGlobalAgents(): string | null;
  /** 项目层 AGENTS.md 原文读盘（语义同上） */
  readProjectAgents(): string | null;
  /** 全局层绝对路径（漂移说明 read 指针文案用） */
  globalPath: string;
  /** 记忆索引 MEMORY.md 全文读盘（无文件为空串；与快照装载共用单点口径） */
  readMemoryIndex(): string;
  /** B-P1 sunx-strategy 现读解析（spec §3 第七基线）：ContextManager 注入 registry 现读回调——
   *  standard 会话/无层回调恒 null → 基线 null → detect 零比对零通知 */
  readSunxStrategy(): string | null;
  /** 外置 agent 清单 sig（spec §5 第八基线）：config 叶 externalAgentsSig 单点闭包注入——
   *  零读盘直连防口径漂移（记忆索引 readMemoryIndex 同律） */
  readExternalAgents(): string;
}

/** 会话常量漂移探测器（规范 N1 / 规格 §9.2）：刷新点捕获六类基线（全局/项目 AGENTS.md、技能/智能体/团队清单、记忆索引全文），
 *  轮询比对读盘现值，产出应尾追链尾的英文说明行。确定性、零模型调用；基线随比对前进（同一变更只告知一次），
 *  刷新点由门面在 rebuildSnapshot 后调 captureBaselines 重置。 */
export class DriftDetector {
  /** 动态改动尾追基线（规范 N1 / 规格 §9.2）：刷新点捕获，会话中途与磁盘比对不一致即尾追变更说明；
   *  null 表示「磁盘无 AGENTS.md」这一确定态，与「未捕获」不混 */
  private agentsDocBaseline: string | null = null;
  /** 全局约定基线（~/.sunshinex/AGENTS.md 全文；语义同 agentsDocBaseline，独立基线独立告知） */
  private globalAgentsBaseline: string | null = null;
  /** 技能清单基线（id 集排序 join；新增才告知，正文永不进上下文） */
  private skillsBaseline = '';
  /** 智能体清单基线（内置四角色 + 目录条目三元组排序 join；spec §2.1） */
  private agentsBaseline = '';
  /** 团队清单基线（两级目录三元组排序 join；spec §2.1） */
  private teamsBaseline = '';
  /** 记忆索引基线（MEMORY.md 全文；跨轮整理/写入时增量告知，快照仍冻结） */
  private memoryBaseline = '';
  /** B-P1 sunx-strategy 基线（spec §3 第七基线）：解析产物全文比对；null=无层（standard）不跟踪 */
  private sunxStrategyBaseline: string | null = null;
  /** 外置 agent 清单基线（spec §5 第八基线）：externalAgentsSig 三元 JSON 行比对——spawn 工具描述里的
   *  装配期实例清单已冻结，「下个轮次生效」的模型侧半边（变更说明尾追链尾，读者后到者优先） */
  private externalAgentsBaseline = '';

  constructor(private readonly deps: DriftDetectorDeps) {
    this.captureBaselines();
  }

  /** 刷新点基线捕获（构造与 reloadContext 经门面调用，防两处装配漂移）：漂移比对的基准，随刷新点与磁盘对齐 */
  captureBaselines(): void {
    this.globalAgentsBaseline = this.deps.readGlobalAgents();
    this.agentsDocBaseline = this.deps.readProjectAgents();
    const croot = this.deps.configRoot ?? this.deps.root;
    this.skillsBaseline = skillSig(croot);
    this.agentsBaseline = agentSig(croot);
    this.teamsBaseline = teamSig(croot);
    this.memoryBaseline = this.deps.readMemoryIndex();
    this.sunxStrategyBaseline = this.deps.readSunxStrategy();
    this.externalAgentsBaseline = this.deps.readExternalAgents();
  }

  /** 漂移检测（原 ContextManager.checkConstantsDrift，语义逐字保持）：读盘比对刷新点基线，返回应尾追的说明行文本。
   *  基线随比对前进（同一变更只告知一次）；说明文案恒英文单语——经 appendChain 写链即提示词面（CLAUDE.md §15）。 */
  detect(): string[] {
    const out: string[] = [];
    const globalText = this.deps.readGlobalAgents();
    if (globalText !== this.globalAgentsBaseline) {
      out.push(this.agentsDriftText('Global AGENTS.md', globalText, this.deps.globalPath));
      this.globalAgentsBaseline = globalText;
    }
    const current = this.deps.readProjectAgents();
    if (current !== this.agentsDocBaseline) {
      // Task 8 远程降级面:read 指针经 projectAgentsPath 单点(loader.ts;本地 path.join 逐字节
      // 不变,远程=远端 POSIX 拼接——原 path.join 对 `ssh://` root 出杂交串指针,模型按它重读必落空)
      out.push(this.agentsDriftText('AGENTS.md', current, projectAgentsPath(this.deps.configRoot ?? this.deps.root)));
      this.agentsDocBaseline = current;
    }
    const ids = skillSig(this.deps.configRoot ?? this.deps.root);
    if (ids !== this.skillsBaseline) {
      out.push(...sigDiffNotices('[skills]', this.skillsBaseline, ids, 'load with the skill tool', disabledSkillIds(this.deps.configRoot ?? this.deps.root)));
      this.skillsBaseline = ids;
    }
    const agents = agentSig(this.deps.configRoot ?? this.deps.root);
    if (agents !== this.agentsBaseline) {
      out.push(...sigDiffNotices('[agents]', this.agentsBaseline, agents, 'load the agent card with the load_subagent tool (usable in a new session)'));
      this.agentsBaseline = agents;
    }
    const teams = teamSig(this.deps.configRoot ?? this.deps.root);
    if (teams !== this.teamsBaseline) {
      out.push(...sigDiffNotices('[teams]', this.teamsBaseline, teams, 'load the charter card with the load_agent_teams tool'));
      this.teamsBaseline = teams;
    }
    const mem = this.deps.readMemoryIndex();
    if (mem !== this.memoryBaseline) {
      out.push(this.memoryDriftText(mem, path.join(memoryDir(this.deps.root, this.deps.dataDir), INDEX_NAME)));
      this.memoryBaseline = mem;
    }
    // B-P1 第七基线（spec §3）：sunx-strategy 现读 vs 基线全文比对——变更尾追全文（上下文绝对正确口径，
    // 对齐 [memory] 行），基线随比对前进（同一变更只告知一次）；无层（null）两侧恒等零通知
    const strategy = this.deps.readSunxStrategy();
    if (strategy !== this.sunxStrategyBaseline) {
      out.push(this.sunxStrategyDriftText(strategy));
      this.sunxStrategyBaseline = strategy;
    }
    // 第八基线（spec §5）：外置 agent 清单 sig 比对——skills/agents/teams 同族三态 notice（added/removed/
    // updated 走 sigDiffNotices 既有单点）；load hint 声明「spawn 工具描述中的清单可能过期，本行为当前」
    // （描述是装配期常量，尾追行即模型知道的新真相）；基线随比对前进（同一变更只告知一次）
    const ext = this.deps.readExternalAgents();
    if (ext !== this.externalAgentsBaseline) {
      out.push(...sigDiffNotices('[external agents]', this.externalAgentsBaseline, ext, 'spawn with the external parameter (the list in the spawn tool description above may be stale; this line is current)'));
      this.externalAgentsBaseline = ext;
    }
    return out;
  }

  /** sunx-strategy 漂移说明构建（对齐 memoryDriftText 形态：变更头 + 全文；消失态如实告知） */
  private sunxStrategyDriftText(current: string | null): string {
    const text = current === null || current.trim().length === 0 ? '(no strategy layer)' : current;
    return [
      '[strategy] changed (the snapshot strategy entry above is stale; the text below is authoritative until the next refresh point):',
      text,
    ].join('\n');
  }

  /** 基线导出（ctx-snap 落档面）：六基线现值随快照同出生/同更新。sig 两字段名随 B-P0 AGENTS.md 硬切更名
   *  （sunshinex→agentsDoc、globalSunshine→globalAgents——快照形态演进，旧档字段名零识别零迁移） */
  exportSig(): { skills: string; memory: string; agentsDoc: string | null; globalAgents: string | null; agents: string; teams: string; strategy: string | null } {
    return { skills: this.skillsBaseline, memory: this.memoryBaseline, agentsDoc: this.agentsDocBaseline, globalAgents: this.globalAgentsBaseline, agents: this.agentsBaseline, teams: this.teamsBaseline, strategy: this.sunxStrategyBaseline };
  }

  /** 基线回种（恢复面，spec §3）：落档签名直置——基线随快照走而非随磁盘（attach/resume 换铸时
   *  磁盘可能已变，重取即把变更烘进快照基线、绕过追尾）。回种后首次 detect 检出磁盘 diff 即追尾；
   *  落档无 agents/teams 字段 → 缺省 ''（零迁移容忍），首检把清单现值当新增告知 */
  restoreBaselines(sig: { skills: string; memory: string; agentsDoc: string | null; globalAgents: string | null; agents?: string; teams?: string; strategy?: string | null }): void {
    this.skillsBaseline = sig.skills;
    this.memoryBaseline = sig.memory;
    this.agentsDocBaseline = sig.agentsDoc;
    this.globalAgentsBaseline = sig.globalAgents;
    this.agentsBaseline = sig.agents ?? '';
    this.teamsBaseline = sig.teams ?? '';
    this.sunxStrategyBaseline = sig.strategy ?? null;
  }

  /** 单层 AGENTS 漂移说明构建（全局/项目两层共用单点，防两处拼装漂移）：变更头+最新全文（超限截断附 read 指针）/ 消失态；文案恒英文单语（写链即提示词面） */
  private agentsDriftText(label: string, current: string | null, filePath: string): string {
    const text =
      current === null
        ? `(${label} is gone)`
        : current.length > DRIFT_MAX_CHARS
          ? `${current.slice(0, DRIFT_MAX_CHARS)}\n…(truncated) — read ${filePath} for the rest`
          : current;
    return [
      `${label} changed (the session snapshot is stale; the text below is authoritative until the next refresh point):`,
      text,
    ].join('\n');
  }

  /** 记忆索引漂移说明构建（对齐 agentsDriftText 形态，「上下文绝对正确」——
   *  指针式「去读 MEMORY.md」升级为正文级尾追：变更头带 supersession 声明与 slug 失联警告，正文承载
   *  新索引全文（超限截断附 read 指针），使「链尾即真相」成立——模型不花工具调用也能拿到当前态） */
  private memoryDriftText(current: string, indexPath: string): string {
    const trimmed = current.trim();
    const text =
      trimmed.length === 0
        ? '(the memory index is now empty)'
        : current.length > DRIFT_MAX_CHARS
          ? `${current.slice(0, DRIFT_MAX_CHARS)}\n…(truncated) — read ${indexPath} for the rest`
          : trimmed;
    return [
      '[memory] index changed (the snapshot entry above is stale; records listed there may have been merged or removed and their slugs may no longer resolve; the index below is authoritative until the next refresh point):',
      text,
    ].join('\n');
  }
}

/** 签名 diff → 三态 notice 行（skills/agents/teams 共用单点，防三处口径漂移）：
 *  added/updated 带描述截 128，removed 仅 id；文案形态与既有 [skills] 行逐字节同构。
 *  disabledNow=现被设置开关停用的 id（文件仍在）：从 removed 分出单列 disabled 行——模型须知是用户
 *  关闭而非文件消失，此前清单/快照里的该项作废、不得再加载 */
function sigDiffNotices(tag: string, beforeSig: string, afterSig: string, loadHint: string, disabledNow?: ReadonlySet<string>): string[] {
  const parse = (block: string): Map<string, [string, string]> =>
    new Map(block.split('\n').filter((l) => l.length > 0).map((l) => { const [id, name, desc] = JSON.parse(l) as [string, string, string]; return [id, [name, desc]] as [string, [string, string]]; }));
  const before = parse(beforeSig);
  const after = parse(afterSig);
  const added: string[] = [];
  const removed: string[] = [];
  const updated: string[] = [];
  for (const [id, meta] of after) {
    const prev = before.get(id);
    if (prev === undefined) added.push(meta[0].length > 0 || meta[1].length > 0 ? `${id} (${(meta[1] || meta[0]).slice(0, 128)})` : id);
    else if (prev[0] !== meta[0] || prev[1] !== meta[1]) updated.push(meta[1].length > 0 ? `${id} — ${meta[1].slice(0, 128)}` : id);
  }
  const disabled: string[] = [];
  for (const id of before.keys()) if (!after.has(id)) (disabledNow?.has(id) === true ? disabled : removed).push(id);
  const out: string[] = [];
  if (added.length > 0) out.push(`${tag} added: ${added.join(', ')} — ${loadHint}`);
  if (removed.length > 0) out.push(`${tag} removed: ${removed.join(', ')} (no longer available)`);
  if (disabled.length > 0) out.push(`${tag} disabled: ${disabled.join(', ')} (turned off by the user in settings; the earlier listing is stale — do not load or use it)`);
  if (updated.length > 0) out.push(`${tag} updated: ${updated.join(', ')}`);
  return out;
}

/** 技能指纹（排序后逐条 JSON 行，跨环境逐字节稳定）：漂移比对用——id+name+description 三元，
 *  描述/名称变更与新增/移除同等可检（「技能描述变化后肯定要追尾」）；
 *  正文永不进上下文。装载走 loadSkills 全优先级链（项目 .sunshinex → 全局用户根 → 学习根 → 插件根，
 *  两级+装载口径与快照技能清单同源） */
function skillSig(root: string): string {
  return loadSkills(root)
    .map((m) => JSON.stringify([m.id, m.name, m.description]))
    .sort()
    .join('\n');
}

/** agents 指纹（skillSig 同款形态）：内置四角色 + 目录条目三元组排序 join（装载走 listAgentDefs 宽容链，
 *  与快照 agents 清单同源同拍）；description 即预设/目录 frontmatter 描述 */
function agentSig(root: string): string {
  return listAgentDefs(root).map((a) => JSON.stringify([a.id, a.name, a.description])).sort().join('\n');
}

/** teams 指纹（skillSig 同款形态）：两级目录（就近遮蔽后生效集）三元组排序 join，与快照 teams 清单同源同拍 */
function teamSig(root: string): string {
  return loadTeams(root).map((m) => JSON.stringify([m.id, m.name, m.description])).sort().join('\n');
}

/** 漂移全文块字符上限：超过即截断并附 read <绝对路径> 指针（防单次尾追挤爆上下文）——
 *  与提取材料节同水位，单一来源在 extractor.AGENTS_EXCERPT_MAX_CHARS（本地别名保留 DRIFT 域语义：
 *  本处覆盖 AGENTS 与记忆索引两类漂移全文，水位须与材料面同进退） */
const DRIFT_MAX_CHARS = AGENTS_EXCERPT_MAX_CHARS;
