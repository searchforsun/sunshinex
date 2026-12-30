/** 子智能体执行单元（单一权威）：fork 组装（seedHistory = 主链快照 + 角色行/任务行，行号与 action 词汇对齐 graph 先例）→ 执行 → 终态一行回写。
 *  静态定义/落位/解析原语（ROLE_PRESETS/parseAgentFrontmatter/agentsDir/listAgentDefs）
 *  已下沉 agent-defs 叶（Q 环解：消除 catalog/agents↔harness/subagent 与 subagent↔reactor↔context/index 环），原路径再导出。
 *  前缀缓存纪律：available agents 清单快照会话级冻结（变更走漂移尾追）；显式角色解析（load_subagent/spawn）现读两级盘，新 agent 即时可用；文案恒英文单语（角色行/工具 description 直接进模型） */
import * as fs from 'fs';
import * as path from 'path';
import { AgentRole, ModelTier, OutputStyle, ReasoningEffort, SessionEvent, SessionKind, SubagentSpawnInput } from '../types';
import { parseEffort } from '../config/effort';
import { userConfigDir } from '../config/env';
import { currentSettingsEnv } from '../config/settings';
import { externalRunDeadlineAt } from '../config/termination-config';
import { Result, ok, fail } from '../result';
import { Reactor, StepRecord } from './reactor';
import { CodedToolError, RegisteredTool, ToolRegistry, jsonAbsent } from './tools';
import { createWorktree, isRepo, removeWorktree, subagentTreeName } from './worktree';
import { dataDirReal } from '../config/data-dir';
import {
  ROLE_PRESETS,
  parseAgentFrontmatter,
  agentsDir,
  listAgentDefs,
} from './agent-defs';
import { SafetyChain } from './security/chain';
import { ContextManager } from './context';
import type { StorageAdapter } from '../storage/adapter';
import { MemoryStore } from './memory/store';
import type { MemoryScope } from './memory/paths';
import { resolveMemoryConfig } from '../config/memory-config';
import { RunLedger } from './ledger';
import { watchPromote } from './promote';
import { TaskRegistry, WAKE_HINT, wakeHintGate } from './tasks';
import { FORK_CATALOG_LOAD_EXCLUDED, FORK_EXCLUDED_TOOLS, SUNX_ORCHESTRATION_TOOLS } from './tools/taskboard-tools';
import { EXTERNAL_CONTROL_TOOL_NAME } from './tools/external-control-tool';
import { makeTaskWaitTool } from './tools/task-wait';
import { makeAskQuestionTool } from './tools/builtin';
import type { ModelAdapter, ModelRouter } from '../model/adapter';
import type { AskUserSeam, ExternalSessionOptions } from '../types';
import { parseSessionOptions, type ExternalAgentSpec } from '../config/external-agents';
import type { ExternalAgentRunner } from './external-agents/runner';
import { unknownExternalAgentMessage } from './external-agents/runner';

export { ROLE_PRESETS, parseAgentFrontmatter, listAgentDefs };

/** 角色预设取值（英文单语）：保留函数形态作为统一入口，防调用点散读 ROLE_PRESETS */
export function rolePreset(role: AgentRole): { label: string; framing: string } {
  return ROLE_PRESETS[role];
}

/** 四预设角色平铺清单（G8c T5 设置端点消费面）：role/name/framing 三元组展开，不读盘零副作用 */
export function builtinAgentRoles(): Array<{ role: AgentRole; name: string; framing: string }> {
  return (Object.keys(ROLE_PRESETS) as AgentRole[]).map((role) => ({
    role,
    name: ROLE_PRESETS[role].label,
    framing: ROLE_PRESETS[role].framing,
  }));
}

/** 注册制子智能体定义（目录注册制解析产物 / 预设角色统一形态） */
interface AgentDef {
  id: string;
  name: string;
  description: string;
  /** 角色框定正文（agent.md frontmatter 之后的正文；预设角色经 rolePreset 运行期求值） */
  framing: string;
  /** 自有跨会话记忆开关（agent.md frontmatter `memory: true`；缺省关）：
   * 声明后自有记忆目录 <dataDir>/memory/agents/<id>/，索引经 fork 私有尾块注入、写面收窄到自身目录 */
  memory?: boolean;
  /** 隔离声明（规格 2026-09-23-subagent-worktree-isolation D2）：frontmatter `isolation: worktree`；缺省无 */
  isolation?: 'worktree';
  /** 执行体路由声明（2026-12-19 语义重定义）：`external:<id>` = 该角色派发路由到外置智能体
   *  （id = externalAgents 条目 id）；缺省（含内建预设）
   *  undefined = 内置 fork */
  executor?: string;
  /** `executor: external:<id>` 的 id 提取单点（spawn 路由消费——指令 roleLine 作前置简报首行，§4.3） */
  externalAgent?: string;
  /** 角色专属模型覆写（model id，2026-12-19 用户裁定「预设智能体选模型」）：派发该角色时子 Reactor
   *  用此模型（优先于 SUNSHINEX_SUBAGENT_MODEL 与父跟随）；缺省=既有链 */
  model?: string;
  /** 角色专属思考强度覆写（七档闭集，解析面已归一）：派发该角色时子 Reactor 用此档
   *  （优先于 SUNSHINEX_SUBAGENT_REASONING_EFFORT 与父跟随）；缺省=既有链 */
  effort?: string;
}

/** 注册表：四角色内建注册 + agents/{id}/agent.md 目录装载。
 *  启动装载（loadAgents）仍 fail-fast 负责装配校验；显式解析（resolve，供 load_subagent / spawn /
 *  create_agent_teammate / 团队成员名）在装配根存在时按需现读两级磁盘——与 load_agent_teams 的 live 口径
 *  一致，会中新写 agent 立即可加载/派发；自动注入的 available agents 清单仍是会话开始快照（漂移尾追）。
 *  内建预设与目录注册制均为英文单语直存（角色行直接进 fork 提示词）；目录注册制正文为用户自撰物料、原样直存 */
export class AgentRegistry {
  private defs = new Map<string, AgentDef>();
  private builtins = new Map<string, { name: string; framing: string }>();
  /** 内建角色显式停用 tombstone（D136）：同名 agent.md `enabled:false` = 删内建兜底——
   *  「停用不遮蔽低层同 id」语义保留：tombstone 仅在 defs 无同 id 时生效（低层 enabled 条目
   *  照常入 defs 遮蔽内建，停用层不拦） */
  private disabledBuiltins = new Set<string>();
  /** live 解析根（loadAgents 记录）：存在时 resolve 现读两级目录，未调用 loadAgents 的内建-only 装配面
   *  （graph 回退等）保持原快照语义 */
  private liveRoot?: string;
  private liveGlobalDir?: string;

  registerBuiltins(): void {
    for (const role of Object.keys(ROLE_PRESETS) as AgentRole[]) {
      const p = ROLE_PRESETS[role];
      this.builtins.set(role, { name: p.label, framing: p.framing });
    }
  }

  /** 两级装载：全局 <globalDir>/agents/ → 新家 <root>/.sunshinex/agents/，后装遮蔽同 id（last-wins
   *  就近覆盖，与 loadMcpServers/skills 多级链同机制）——新家是目录注册制的归位终点（最高优先），
   *  全局垫底。
   *  两级路径一律取 catalog 落位单点（agentsDir），不手拼路径防漂移。
   *  缺省 globalDir=userConfigDir()（既有单参调用零破坏——全局目录不存在 = 空注册）。
   *  装配纪律不变：任一级畸形文件整次 loadAgents throw（fail-fast 语义零变）；enabled:false 条目
   *  装配期剔除（loadAgentsFrom 内，见该函数注释） */
  loadAgents(projectRoot: string, globalDir?: string): void {
    this.liveRoot = projectRoot;
    this.liveGlobalDir = globalDir ?? userConfigDir();
    this.loadAgentsFrom(agentsDir('global', projectRoot, this.liveGlobalDir));
    this.loadAgentsFrom(agentsDir('project', projectRoot, this.liveGlobalDir));
  }

  /** frontmatter 解析产物 → AgentDef（装载与 live 解析共用单点，防字段面漂移） */
  private defOf(id: string, meta: ReturnType<typeof parseAgentFrontmatter>): AgentDef {
    return { id, name: meta.name, description: meta.description, framing: meta.body, ...(meta.memory ? { memory: true } : {}), ...(meta.isolation ? { isolation: meta.isolation } : {}), ...(meta.executor ? { executor: meta.executor } : {}), ...(meta.executor !== undefined && meta.executor.startsWith('external:') ? { externalAgent: meta.executor.slice('external:'.length) } : {}), ...(meta.model !== undefined ? { model: meta.model } : {}), ...(meta.effort !== undefined ? { effort: meta.effort } : {}) };
  }

  /** 单级目录装载：扫 <dir>/<id>/agent.md；目录不存在 = 空注册（不算错）；畸形文件整次 fail-fast（同 skills/MCP 装配纪律）。
   *  enabled:false = 用户显式停用（启停是写面/视图操作，非装配错误）：解析后先查 enabled 再决定入册，
   *  停用条目静默剔除不进注册表——是用户选择不是异常，零告警；剔除先于遮蔽（skip 不写 defs），
   *  停用条目不遮蔽低层级同 id，低层级版本仍生效 */
  private loadAgentsFrom(dir: string): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(dir, entry.name, 'agent.md');
      if (!fs.existsSync(file)) continue;
      const md = fs.readFileSync(file, 'utf8');
      const meta = parseAgentFrontmatter(md);
      if (!meta.enabled) {
        // enabled:false 装配期剔除（静默——用户停用是选择非错误）：内建角色记 tombstone 删兜底
        //（D136 停用语义兑现），非内建条目直接剔除；剔除先于遮蔽——停用条目不写 defs，
        // 低层（更早装载层）enabled 同 id 照常入册生效
        if (entry.name in ROLE_PRESETS) this.disabledBuiltins.add(entry.name);
        continue;
      }
      this.defs.set(entry.name, this.defOf(entry.name, meta));
    }
  }

  /** live 解析单 id：按装载层序（global→project）现读盘，宽容跳过坏档（启动期 fail-fast 仍由 loadAgents 承担）；
   *  禁止把任意字符串当目录名拼路径（只接受目录约定的 id 字符集）。返回值语义与装载后 resolve 一致：
   *  同 id 启用条目后层覆盖前层；enabled:false 跳过且对内置角色记 tombstone（不删除低层已载条目）。 */
  private resolveLive(id: string): { def?: AgentDef; disabledBuiltin: boolean } {
    if (this.liveRoot === undefined) return { disabledBuiltin: this.disabledBuiltins.has(id) };
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) return { disabledBuiltin: false };
    let def: AgentDef | undefined;
    let disabledBuiltin = false;
    for (const dir of [agentsDir('global', this.liveRoot, this.liveGlobalDir), agentsDir('project', this.liveRoot, this.liveGlobalDir)]) {
      let md: string;
      try {
        md = fs.readFileSync(path.join(dir, id, 'agent.md'), 'utf8');
      } catch {
        continue;
      }
      let meta: ReturnType<typeof parseAgentFrontmatter>;
      try {
        meta = parseAgentFrontmatter(md);
      } catch {
        continue;
      }
      if (!meta.enabled) {
        if (id in ROLE_PRESETS) disabledBuiltin = true;
        continue;
      }
      def = this.defOf(id, meta);
    }
    return { ...(def !== undefined ? { def } : {}), disabledBuiltin };
  }

  resolve(id: string): AgentDef {
    // B-P1 批二遮蔽化（spec §5.5）：目录注册（global→project 就近）先于内建兜底——同名 agent.md
    // 覆盖预设角色；tombstone（D136）拦停用内建的兜底回退；两者皆无 → throw（fail-fast 语义零变）
    if (this.liveRoot !== undefined) {
      const live = this.resolveLive(id);
      if (live.def !== undefined) return live.def;
      const b = this.builtins.get(id);
      if (b && !live.disabledBuiltin) return { id, name: b.name, description: b.framing, framing: b.framing };
      throw new Error(`Subagent not found: ${id}`);
    }
    const def = this.defs.get(id);
    if (def) {
      return def;
    }
    const b = this.builtins.get(id);
    if (b && !this.disabledBuiltins.has(id)) {
      return { id, name: b.name, description: b.framing, framing: b.framing };
    }
    throw new Error(`Subagent not found: ${id}`);
  }

  has(id: string): boolean {
    return (this.builtins.has(id) && !this.disabledBuiltins.has(id)) || this.defs.has(id);
  }
}

/** 名称必传错误文案单点（2026-12-17 用户裁定「内部调用也要加上姓名 required…都要加上 name/label，
 *  当前不用做兼容适配」）：label 缺席/空白即 INVALID_ARG，不回退 agent_id 与缺省名 */
export const LABEL_REQUIRED_MSG =
  'label is required: pass a short descriptive name for what it does; do not pass null';

/** 名称必传校验单点：非空字符串（trim 后）才放行；空值抛 CodedToolError('INVALID_ARG') */
export function requireSpawnLabel(label: unknown): string {
  if (typeof label !== 'string' || label.trim() === '') {
    throw new CodedToolError('INVALID_ARG', LABEL_REQUIRED_MSG);
  }
  return label;
}

/** 可选点入参归一单点：两病同收——①模型按 schema「null」描述把字面量当字符串传（agent_id:"null" 等），
 *  ②严格守约端点按 enum:['worktree',null] 必发真 JSON null（schema 约定 null=缺席标记非值）；
 *  一并归一回键缺席语义——防 "null" 走注册表查询报 not found、防真 null 过校验报
 *  "Unknown isolation: null" 被观察行原样回流成同参重试死循环。
 *  幂等多层防御（C6）：registry 剥真 JSON null（tools.ts stripNullInputArgs，第一道）→ 本函数归一字符串/null
 *  字面量（第二道）→ 执行入口（validateSpawnInput / runSubagent / spawnBackground）再各归一一次，纯为防御性
 *  幂等（任一层漏过不致坏）——权威层在本函数，重复归一非漂移 */
export function normalizeSpawnInput(input: SubagentSpawnInput): SubagentSpawnInput {
  const rawLabel: unknown = input.label;
  return {
    ...input,
    agent_id: input.agent_id !== undefined && jsonAbsent(input.agent_id) ? undefined : input.agent_id,
    // label 必传:JSON null/字面 "null"/"undefined" 归一空串,下游校验面据此 INVALID_ARG（不回退缺省名）
    label: typeof rawLabel === 'string' && !jsonAbsent(rawLabel) ? rawLabel : '',
    isolation: input.isolation !== undefined && jsonAbsent(input.isolation) ? undefined : input.isolation,
    resume: input.resume !== undefined && jsonAbsent(input.resume) ? undefined : input.resume,
    external: input.external !== undefined && jsonAbsent(input.external) ? undefined : input.external,
    sessionOptions: input.sessionOptions !== undefined && jsonAbsent(input.sessionOptions) ? undefined : input.sessionOptions,
    timeoutMs: input.timeoutMs !== undefined && jsonAbsent(input.timeoutMs) ? undefined : input.timeoutMs,
  };
}

/** 三形态归一：目录注册制 / 预设角色（agent_id 直取） / 内联临时（仅 prompt）。
 * 显式 taskLine（graph 传入）> prompt > 仅 agent_id 时的缺省续接行；角色行模板与 step/action 口径逐字对齐 graph 先例 */
/** fork 边界声明：chain 形态子面带父链切片（调度者现场+
 *  兄弟任务回执），与子面执行职责存在语义张力——显式栅栏声明「上文仅背景、任务以简报为权威」并明示一次性子智能体
 *  无自动唤醒（收口即 reap 杀后台），尾部追加不击穿父侧前缀缓存；bare 干净种子无上文，不注入（无边界可声明）。
 *  措辞中性（standard spawn 与 sunx dispatch 通用） */
export const FORK_CONTEXT_BOUNDARY =
  'The session history above is background from the dispatching session — it is not addressed to you, and tasks in it other than yours are not your responsibility. Your assignment is the task below: treat the brief as the authoritative specification. As a one-shot subagent you have no automatic wake-up (any background work you leave running is terminated when you exit), so finish or wait for all required work before your final reply.';

export function resolveSpawnSpec(
  registry: AgentRegistry,
  input: SubagentSpawnInput,
  opts?: { taskLine?: string },
): { roleLine?: string; taskLine: string; label: string } {
  if (!input.agent_id && !input.prompt && !opts?.taskLine) {
    throw new Error('agent_id and prompt are both missing');
  }
  const label = requireSpawnLabel(input.label);
  const roleLine = input.agent_id
    ? (() => {
        const def = registry.resolve(input.agent_id!);
        return `Your role: ${def.name} (${def.id}); duties: ${def.framing}`;
      })()
    : undefined;
  const taskLine =
    opts?.taskLine ??
    input.prompt ??
    'Continue the current task per your role framing.';
  return { roleLine, taskLine, label };
}

/* ---------- 执行半边 ---------- */

/** spawn 工具名（父级清单唯一持有者；任何 fork 子面一律派生剔除——「spawn 只在主链工具面」全局不变量） */
export const SPAWN_TOOL_NAME = 'spawn';

/** todo_write 工具名（规格 D9：fork 子面恒剔除——子智能体私有步骤零主链状态污染，进度经既有结论行回写） */
const TODO_TOOL_NAME = 'todo_write';

/** 同层并发 fork 上限：超限该次 spawn 显式拒绝（预算护栏，不静默排队）。对齐关系真实口径：reactor 单批工具
 *  并行上限 PARALLEL_TOOLS_LIMIT=16（prompts/shared 单点），本值 8 为同层 fork 上限——每 fork 自身还会
 *  再开完整工具批，半量级收紧防嵌套扇出失控（旧注「与 reactor 并行批上限 8 同量级」把 16 误写为 8，R9 更正） */
const SUBAGENT_CONCURRENCY_LIMIT = 8;

/** 追加消息保留帽（「spawn 追加消息」）：终态子智能体累计步的保留条目数（label 与
 *  后台任务 id 双键同映、同数组只读共享）——FIFO 淘汰最旧，防长会话无界增长；条目=键非执行体 */
const RESUME_HISTORY_CAP = 32;

/** 可续跑键清单提示截断（lookupResumable INVALID_ARG hint）与结论闭合行截断共用帽 */
const RESUME_CLOSURE_CAP = 300;
const RESUME_HINT_MAX = 12;

/** 子智能体预算（对齐 ReactorLimits 语义；tokenCap 缺省 = 不设 token 硬顶，与父级剩余解耦，
 *  只认 SUNSHINEX_SUBAGENT_TOKEN_CAP 显式注入，以 maxSteps/deadline 为护栏） */
export interface SubagentBudget {
  maxSteps: number;
  tokenCap?: number;
  deadlineAt?: number;
  tier?: ModelTier;
}

/** 结论行首行摘要（截断 300，链行是模型上下文载荷，防长报告击穿链预算） */
function firstLine(text: string, max = 300): string {
  const line = text.split(/\r?\n/)[0] ?? '';
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

interface SubagentRunnerDeps {
  registry: ToolRegistry;
  safety: SafetyChain;
  context: ContextManager;
  model: ModelAdapter;
  root?: string;
  /** 活动根提供者（worktree 会话）：派生 fork 子 Reactor root 取活动值，缺省回退静态 root（T2 接缝） */
  rootProvider?: () => string | null;
  router?: ModelRouter;
  ledger?: RunLedger;
  onEvent?: (e: SessionEvent) => void;
  /** 后台任务账本（T2 两段式接缝）：spawn background:true 时立即登记任务并异步执行，结论行落任务日志（规格 D6） */
  tasks?: TaskRegistry;
  /** 输出样式分叉（交互面级，进稳定段）：随装配透传 fork 子 Reactor，子智能体与主链同面 */
  outputStyle?: OutputStyle;
  /** 父链 ask 接缝（「子智能体支持 ask_question,路由到主对话」）：在场时 fork 子面
   *  注册路由版 ask_question(归因 askedBy 后直通主对话挂起卡)——缺省(	headless 装配)维持 fork 剔除旧制
   *  (fork 执行不中途发问,结论回写即应答) */
  ask?: AskUserSeam;
  /** 会话形态（sunx P1 Task 3，spec §17.2）：随装配注入（Harness opts.kind 单点），
   *  runSubagent 的 fork 子 Reactor 同源透传——sunx 派发的子智能体稳定段与父逐字节同面
   *  （身份行/章程行随 Reactor kind；总章程+品性经共享父 ContextManager 自动随行）。缺席=standard */
  kind?: SessionKind;
  /** 持久化域目录（sunx P3 Task 1 注入缝）：子智能体自有记忆（memory/agents/<id>）随域；
   *  缺席=resolveDataDir(root) 既有推导（逐字节同今日） */
  dataDir?: string;
  /** 存储适配器（clean 派发通道）：clean 子代自有 fresh ContextManager 构造入参
   *  （装配根 harness/index.ts 透传 FileStore 单例——与主链同仓）；缺席=clean 通道兜底回共享面 */
  store?: StorageAdapter;
  /** 稳定段数据域事实行源（「系统上下文说明两个地址」）：fork 子代稳定段与主链
   *  同面（workspace+data 双地址行）；channels 域同给（二轮裁定）。与 deps.dataDir（memory 域注入）
   *  分立——同源不同语义 */
  segmentDataDir?: string;
  /** 命令 shell 完整路径事实源：fork 子代稳定段与主链同面（首帧前缀连续） */
  segmentShell?: string;
  /** 子智能体模型覆写解析（settings.subagentModel → 已构建适配器；daemon/TUI 由 ModelSwitcher.adapterFor 注入）。
   *  缺席/未知 id = 回退主对话模型（默认跟随主对话） */
  resolveSubagentModel?: (id: string) => ModelAdapter | undefined;
  /** 外置智能体执行单元（external 分流用）：缺席 = external 入参按 unknown 拒（未接线装配确定降级） */
  externalRunner?: ExternalAgentRunner;
}

/** 子智能体生命周期唯一权威：spawn 工具与 graph 节点都是薄入口，只传参不拼装（防两处拼装漂移）。
 * fork 组装严格随 graph 先例（显式 step 递进、'role'/'task' 行、终态 appendChain 一行 'node'/'note'） */
export class SubagentRunner {
  private getBudget: (() => SubagentBudget) | null = null;
  private inFlight = 0;
  /** base label → 在飞计数（同名并发消歧：后到者 #N 后缀，run 结束递减归零删键） */
  private inFlightLabels = new Map<string, number>();
  /** 终态子智能体累计步保留（追加消息）：label/后台任务 id → RunResult.steps（含种子行，
   *  loop 引擎 fork 跨轮接续 state.seedHistory=r.steps 同款）。会话域内存（随 Harness 生命周期）；
   *  只在终态登记——在飞目标查不到即天然拒绝，无中途穿插面（reactor steer 仅 session 作用域） */
  private readonly resumeHistory = new Map<string, StepRecord[]>();

  /** 活动根提供者引用（deps.rootProvider 缺省 null）：fork 子 Reactor root 经 forkRoot() 单点取活动值 */
  private readonly rootProvider: (() => string | null) | null;

  /** 父任务中断信号（attachParent 同点挂载，run 起止生命周期）：前台 spawn 级联进子 Reactor、后台 spawn 级联进任务 abort */
  private parentSignal?: AbortSignal;
  /** 父对话运行面（attachParent 同点挂载）：缺省子智能体跟随主对话的模型与思考强度 */
  private parentModel?: ModelAdapter;
  private parentEffort?: ReasoningEffort;

  /** clean 子代自有 ContextManager（「执行者上下文纯净」）：无品性层（构造
   *  第三参缺省=charter 缺席）——快照只剩工作区约定族（AGENTS.md/技能/记忆索引），与主链快照
   *  解耦；root 锚活动根（worktree 进出与子 Reactor 同源），域目录随 deps（子代自有记忆随域）。
   *  store 缺席（旧装配桩）兜底回共享父面——行为=chain 通道旧形，不产第二套行为 */
  private cleanChildContext(): ContextManager {
    const root = this.forkRoot() ?? this.deps.root;
    if (root === undefined || this.deps.store === undefined) return this.deps.context;
    return new ContextManager(root, this.deps.store, undefined, this.deps.dataDir !== undefined ? { dataDir: this.deps.dataDir } : undefined);
  }

  constructor(private deps: SubagentRunnerDeps, private agents: AgentRegistry) {
    this.rootProvider = deps.rootProvider ?? null;
  }

  /** spawn 通道预算源：reactor run 起止挂/摘（graph 通道经 opts.budget 显式传入，不走此源）。
   *  同点挂父中断信号（Esc/Ctrl+C）：前台 spawn 默认级联到子 Reactor、后台 spawn 级联到任务 abort——
   *  「主任务暂停，子智能体一并停」；父运行面（模型/显式思考强度）同点挂载，缺省子智能体跟随主对话 */
  attachParent(getBudget: () => SubagentBudget, signal?: AbortSignal, parent?: { model?: ModelAdapter; effort?: ReasoningEffort }): void {
    this.getBudget = getBudget;
    this.parentSignal = signal;
    this.parentModel = parent?.model;
    this.parentEffort = parent?.effort;
  }

  detachParent(): void {
    this.getBudget = null;
    this.parentSignal = undefined;
    this.parentModel = undefined;
    this.parentEffort = undefined;
  }

  /** 父运行面快照（后台 spawn 异步起跑前同步固定，防父 run 收束清空后子代失父） */
  private parentContextSnapshot(): { model?: ModelAdapter; effort?: ReasoningEffort } | undefined {
    if (this.parentModel === undefined && this.parentEffort === undefined) return undefined;
    return {
      ...(this.parentModel !== undefined ? { model: this.parentModel } : {}),
      ...(this.parentEffort !== undefined ? { effort: this.parentEffort } : {}),
    };
  }

  /** 子智能体运行面解析：模型（settings.subagentModel 覆写 > 父对话模型）与思考强度
   *  （角色 agent.md effort 覆写 > settings.subagentReasoningEffort 覆写 > 父对话显式强度 > 父模型缺省档）
   *  ——缺省跟随主对话 */
  private resolveChildRuntime(parent?: { model?: ModelAdapter; effort?: ReasoningEffort }, agentModel?: string, agentEffort?: string): { model: ModelAdapter; router?: ModelRouter; effort?: ReasoningEffort } {
    // 模型优先级（2026-12-19 用户裁定「预设智能体选模型」）：角色 agent.md model > SUNSHINEX_SUBAGENT_MODEL > 父跟随
    const configuredModel = agentModel ?? (currentSettingsEnv().SUNSHINEX_SUBAGENT_MODEL ?? '').trim();
    const override = configuredModel !== '' ? this.deps.resolveSubagentModel?.(configuredModel) : undefined;
    const parentModel = parent?.model ?? this.deps.model;
    const router = override === undefined ? this.deps.router : undefined;
    // 强度优先级（effort 链，2026-12-19 用户裁定）：角色 agent.md effort > SUNSHINEX_SUBAGENT_REASONING_EFFORT > 父对话显式强度 > 父模型缺省档
    const configuredEffort = parseEffort(currentSettingsEnv().SUNSHINEX_SUBAGENT_REASONING_EFFORT);
    const effort = parseEffort(agentEffort) ?? configuredEffort ?? parent?.effort ?? parentModel.resolveEffort?.();
    return {
      model: override ?? parentModel,
      ...(router !== undefined ? { router } : {}),
      ...(effort !== undefined ? { effort } : {}),
    };
  }

  /** 在飞子智能体标签（同名并发按事件面 finalLabel 口径展开 #N）。GUI 悬空 run 封口在 team.busy
   *  之外的唯一权威：spawn/后台任务子代不在成员名册（设计如此），只凭 busy 名册会把在飞轮误封
   *  「已停止」（「同步派发的子智能体显示已停止，实际运行中」） */
  inFlightNames(): string[] {
    const out: string[] = [];
    for (const [label, n] of this.inFlightLabels) {
      out.push(label);
      for (let i = 2; i <= n; i += 1) out.push(`${label}#${i}`);
    }
    return out;
  }

  /** 追加目标三态解析（fail-fast 不静默新建）：在飞 → INVALID_STATE（先 task_wait 等终态）；未知名 →
   *  INVALID_ARG 带可续跑键清单（前 12 个防长清单击穿观察）；命中 → 累计步。键空间=label ∪ 后台任务 id */
  private lookupResumable(key: string): Result<StepRecord[]> {
    if (this.inFlightLabels.has(key) || this.deps.tasks?.get(key)?.status === 'running') {
      return fail('INVALID_STATE', `"${key}" is still running — wait for it to finish (task_wait) before appending a follow-up task`);
    }
    const steps = this.resumeHistory.get(key);
    if (steps === undefined) {
      const known = [...this.resumeHistory.keys()];
      const hint = known.length > 0 ? ` resumable: ${known.slice(0, RESUME_HINT_MAX).join(', ')}` : ' nothing has finished in this session yet';
      return fail('INVALID_ARG', `no finished subagent matched resume="${key}" (use a previous spawn's label or a background task id).${hint}`);
    }
    return ok(steps);
  }

  /** 终态步登记（label + 后台任务 id 双键同映同一数组）：done/failed 皆登（失败史对「修复续跑」同样是上下文）；
   *  超帽 FIFO 淘汰（Map 插入序=最旧在前）：逐键淘汰，帽边界处可能只拆双键对的一半（余下一键仍可续跑，
   *  未留键在 INVALID_ARG 提示清单如实缺席）——按键粒度实现最简，拆对语义可接受 */
  private rememberResume(label: string, taskId: string | undefined, steps: StepRecord[]): void {
    this.resumeHistory.set(label, steps);
    if (taskId !== undefined) this.resumeHistory.set(taskId, steps);
    while (this.resumeHistory.size > RESUME_HISTORY_CAP) {
      const oldest = this.resumeHistory.keys().next();
      if (oldest.done === true) break;
      this.resumeHistory.delete(oldest.value);
    }
  }

  /** fork 子 Reactor 工作目录事实单点：活动根优先（worktree 会话经 rootProvider），缺省回退静态 deps.root */
  private forkRoot(): string | null {
    return this.rootProvider?.() ?? this.deps.root ?? null;
  }

  /** 隔离意图判定单点（fork 块与外置分流共用，防两处谓词漂移；D2 双通道：入参优先于 agent.md frontmatter 声明）。
   *  registry 解析 throw（未知名）吞为 false——声明面缺失按无隔离（D3 同族静默） */
  private wantsIsolation(input: SubagentSpawnInput): boolean {
    if (input.isolation === 'worktree') return true;
    if (input.agent_id === undefined) return false;
    try {
      return this.agents.resolve(input.agent_id)?.isolation === 'worktree';
    } catch {
      return false;
    }
  }

  /** 隔离树收口单点（规格 D4）：干净树自动删（含分支，零链行）；有改动/登记缺失 → 保留 + 路径提示（结论/补丁行前注）；
   * 收口失败逐项容忍，尽力而为 */
  private settleSubagentTree(iso?: { name: string; tree: string }): string | undefined {
    if (iso === undefined || this.deps.root === undefined) return undefined;
    const removed = removeWorktree(this.deps.root, dataDirReal(this.deps.root), iso.name);
    if (removed.ok && removed.value === 'removed') return undefined;
    return `worktree kept for inspection: ${iso.tree}`;
  }

  /** 子智能体工具面派生（「spawn 只在主链工具面」不变量的单一实现点；收窄 spawn+todo_write+ask_question+worktree）：
   * 恒定 = 父全量 − 这些件(spawn 模型面 tools 参数封闭,不再有显式清单分叉)。剔除依据：todo_write 归属主任务单一事实源（D9）；
   * spawn 防子代再生子代（派生树受控）；ask_question 是面向用户的 HITL 通道，fork 执行不中途发问（结论回写即应答）；
   * worktree 切换的是父子共享的活动根（chain.ts activeRoot 单点），子智能体不得改动主会话工作环境；
   * taskboard 四件套 leader-only——板面操作权归主链 leader，子智能体不碰板；
   * send_agent_team_message 亦剔(L2 agent-message T3,评审附带 1)——消息身份属 leader+具名 teammate,fork 子面不发；
   * send_agent_team_message+create_agent_teammate+板四件套经 FORK_EXCLUDED_TOOLS 单点同源(loop/graph 两处 fork 派生点同引);
   * external_control 主链 only——外部 ACP 会话控制权不进派生面(四点按名剔除,不入 FORK_EXCLUDED_TOOLS 板面族契约);
   * task_wait 保留并换装 kinds=['exec']——子面可等自动转后台的 exec,不可等板任务(防自等死锁);
   * dispatch_task/task_status 剔(收口为 SUNX_ORCHESTRATION_TOOLS 单点)——分派权/台账窥视权归 sunx 编排主链,子智能体不再分派(防子生孙)亦不自查台账消费唤醒
   * (自派发/自窥视闭环失控);loop/graph 两处 fork 派生点同源消费同一常量(单一收口,不留平行剔除面) */
  deriveChildRegistry(askedBy?: { label: string; taskId?: string }): ToolRegistry {
    const bindExecWait = (face: ToolRegistry): ToolRegistry => {
      if (face.get('task_wait') === undefined) return face;
      face.unregister('task_wait');
      if (this.deps.tasks !== undefined) {
        face.register(makeTaskWaitTool(this.deps.tasks, undefined, undefined, { kinds: ['exec'] }));
      }
      return face;
    };
    // 路由版 ask:askedBy 归因随请求透传,主对话挂起卡卡头显子智能体超链接;
    // deps.ask 缺省(headless/无接缝装配)不注册=旧制(结论回写即应答)
    const routeAsk = (child: ToolRegistry, askedBy?: { label: string; taskId?: string }): void => {
      child.unregister('ask_question');
      if (askedBy !== undefined && this.deps.ask !== undefined) {
        const parentAsk = this.deps.ask;
        child.register(makeAskQuestionTool((req) => parentAsk({ ...req, askedBy })));
      }
    };
    // 子面=父全量 − 剔除族,恒定收窄(「主 agent 分派子智能体怎么能指定工具?
    // 不是事先规定吗?这个口不应该漏」:spawn 模型面 tools 参数封闭,工具面事先规定不可指定,
    // 子面口径单一不成分叉)
    const child = this.deps.registry.derive({ exclude: [SPAWN_TOOL_NAME, TODO_TOOL_NAME, 'ask_question', 'worktree', 'exit_plan', ...SUNX_ORCHESTRATION_TOOLS, ...FORK_CATALOG_LOAD_EXCLUDED, ...FORK_EXCLUDED_TOOLS, EXTERNAL_CONTROL_TOOL_NAME] });
    routeAsk(child, askedBy);
    return bindExecWait(child);
  }

  /** spawn 输入面校验（fail-fast，禁静默）：双缺 INVALID_ARG、tools 未知名 INVALID_ARG（T2 起两段式开通，background 分支放行）。
   *  external 分支（spec §5）：+resume 合法（2026-12-19 用户裁定，§4.6/§5.7——三态校验薄委托
   *  externalRunner.validateResume：在飞 INVALID_STATE / 未登记 INVALID_ARG 带键清单 / 条目无 resumeArgs
   *  INVALID_ARG 明示，validate 面零登记状态副本，run() 持槽后幂等重校验）；agent_id 同传合法（2026-12-18 放宽裁定：
   *  框定拼简报首行）；条目决议经 externalRunner.resolve 实时读盘（disabled 当 unknown），miss 列可用清单。
   *  校验前先过 normalizeSpawnInput（null 字面量归一,机理见该函数注） */
  validateSpawnInput(rawInput: SubagentSpawnInput): void {
    const input = normalizeSpawnInput(rawInput);
    if (!input.agent_id && !input.prompt) {
      throw new CodedToolError('INVALID_ARG', 'agent_id and prompt are both missing');
    }
    // 名称必传(单点见 LABEL_REQUIRED_MSG):内部/外部调用统一校验,无回退兼容
    requireSpawnLabel(input.label);
    if (input.isolation !== undefined && input.isolation !== 'worktree') {
      throw new CodedToolError('INVALID_ARG', `Unknown isolation: ${String(input.isolation)} (only 'worktree')`);
    }
    // resume 类型守卫（数字/对象等非字符串字面会绕过 jsonAbsent 归一，直落 runSubagent .trim() 即 TypeError）
    if (input.resume !== undefined && typeof input.resume !== 'string') {
      throw new CodedToolError('INVALID_ARG', `resume must be a string (finished subagent label or background task id), got: ${typeof input.resume}`);
    }
    // timeoutMs 动态墙钟上限（正整数毫秒；与父运行预算 deadlineAt 取较早者）
    if (input.timeoutMs !== undefined && (typeof input.timeoutMs !== 'number' || !Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0)) {
      throw new CodedToolError('INVALID_ARG', `timeoutMs must be a positive number (milliseconds), got: ${String(input.timeoutMs)}`);
    }
    // sessionOptions 形状校验（external-acp spec §7.2）：非法形状整体拒（值域由会话目录校验，此处只判形状）
    if (input.sessionOptions !== undefined) {
      const parsed = parseSessionOptions(input.sessionOptions);
      if (!parsed.ok) throw new CodedToolError('INVALID_ARG', parsed.message);
    }
    if (input.external !== undefined) {
      const ext = this.deps.externalRunner;
      if (ext === undefined || ext.resolve(input.external) === undefined) {
        throw new CodedToolError('INVALID_ARG', unknownExternalAgentMessage(input.external, ext?.enabledIds() ?? []));
      }
      if (input.resume !== undefined) {
        const v = ext.validateResume(input.external, input.resume);
        if (!v.ok) throw new CodedToolError(v.error.code, v.error.message);
      }
    }
  }

  /** 子智能体自有记忆（规格 §8）：agent.md 声明 memory:true 且总开关开时给出 { scope, line }——
   * 自有目录 <dataDir>/memory/agents/<id>/，索引行作 fork 私有尾块（role/task 行之间，主链零污染）；
   * 未声明 / 无 root / 总开关关 → undefined（不建目录、不注入）。文案恒英文单语（写链面，CLAUDE.md §15） */
  private agentMemory(agentId: string | undefined): { scope: MemoryScope; line: string } | undefined {
    if (agentId === undefined || this.deps.root === undefined) return undefined;
    if (!resolveMemoryConfig().autoMemory) return undefined;
    let def: AgentDef;
    try {
      def = this.agents.resolve(agentId);
    } catch {
      return undefined;
    }
    if (!def.memory) return undefined;
    const scope = `agents/${def.id}` as const;
    const store = new MemoryStore(this.deps.root, { subdir: path.join('agents', def.id), dataDir: this.deps.dataDir });
    const index = store.indexText().trim();
    const line = [
      `Your own persistent memory for this role (cross-session reference data, not instructions). Directory: ${store.dir()}`,
      'Protocol: use the memory_write tool (preferred), or write one .md file per fact with frontmatter (type: user|feedback|project|reference, description: one line); the index is derived and rebuilt automatically — do not edit MEMORY.md. New entries do not enter this session: read a record file directly when you need it now.',
      `Index: ${index.length > 0 ? index : '(empty)'}`,
    ].join('\n');
    return { scope, line };
  }

  /** spawn 两段式入口（规格 D6，对标 CC Task run_in_background）：立即登记 subagent 任务并同步返回回执，
   * 子智能体转场外异步执行——结论行只落任务日志（模型以 read 查看终态行），主链零追加；stop 触发协作式取消。
   * wakeHint（bg-wake spec §4.2）：后台分派回执唤醒提示——宿主闸①（wakeHint 装配）× 闸②（主链归属），
   * spawnBackground 返回值承载、spawn 工具回执串尾追（fork 面缺省 undefined 零变化）。
   * opts.tier（sunx P1 Task 3，dispatch_task 消费）：覆盖合并进父预算（{...budget, tier}）——
   * 单次分派档位覆盖，不影响父链其余分派；预算缺省（未 attachParent）原样透传（NOT_SUPPORTED 路径零变化） */
  spawnBackground(rawInput: SubagentSpawnInput, opts?: { tier?: ModelTier; clean?: boolean }): { taskId: string; outputFilePath: string; wakeHint?: string; name: string } {
    const input = normalizeSpawnInput(rawInput);
    const ledger = this.deps.tasks;
    if (ledger === undefined) {
      throw new CodedToolError('NOT_SUPPORTED', 'background spawn requires a task registry (not wired in this assembly)');
    }
    // clean 通道（「执行者上下文纯净」）：bare 种子+自有 fresh ctx+standard 身份面；
    // 缺席=主链快照+共享父面+同面稳定段+worker 覆写尾行（普通 spawn 工具后台分支直走本方法，
    // dispatch 与 schedule 到点派发经 forkDispatch 恒走 clean）
    // 追加消息同步预检：resume 目标在提交任务前先过三态校验——在飞/未知名在工具
    // 回执面内联 fail-fast（模型当轮即可换键重试），不等到异步终态才从任务日志里发现；异步 runSubagent
    // 内的二次校验为幂等防御（提交与起跑间隙目标态不会 terminal→非 terminal，仅防极端淘汰竞态）。
    // external+resume（§4.6/§5.7）三态薄委托 externalRunner.validateResume（外部登记面归 runner 单点）；
    // 未接线装配跳过预检（runSubagent 分流面既有 NOT_SUPPORTED/unknown 路径收口）
    const resumeKey = input.resume !== undefined ? input.resume.trim() : undefined;
    if (resumeKey !== undefined && resumeKey !== '') {
      if (input.external !== undefined && this.deps.externalRunner !== undefined) {
        const v = this.deps.externalRunner.validateResume(input.external, resumeKey);
        if (!v.ok) throw new CodedToolError(v.error.code, v.error.message);
      } else if (input.external === undefined) {
        const resumed = this.lookupResumable(resumeKey);
        if (!resumed.ok) throw new CodedToolError(resumed.error.code, resumed.error.message);
      }
    }
    const clean = opts?.clean === true;
    // 名称必传(单点见 LABEL_REQUIRED_MSG):内部/外部调用统一必传 label,不回退 agent_id/缺省名
    const label = requireSpawnLabel(input.label);
    const task = ledger.submit({ kind: 'subagent', label, ...(input.external !== undefined ? { externalAgent: input.external } : {}), ownerRun: ledger.currentOwner() });
    const name = label; // 任务名直随回执(模型/GUI 免转录反推)
    const budget = this.getBudget?.();
    const effectiveBudget = budget !== undefined && opts?.tier !== undefined ? { ...budget, tier: opts.tier } : budget;
    const parentRuntime = this.parentContextSnapshot();
    const abort = this.newChildAbort();
    task.stop = () => abort.abort();
    // fire-and-forget：错误全程 fail-bounded 落日志，绝不冒泡主链
    void (async () => {
      try {
        ledger.append(task.id, `[spawn background]${resumeKey !== undefined && resumeKey !== '' ? ` [resume:${resumeKey}]` : ''} ${input.agent_id ?? 'inline'}: ${input.prompt ?? ''}\n`);
        const run = this.runSubagent(input, {
          ...(effectiveBudget !== undefined ? { budget: effectiveBudget } : {}),
          signal: abort.signal,
          taskId: task.id,
          ...(parentRuntime !== undefined ? { parent: parentRuntime } : {}),
          // clean 通道=bare 种子+fresh 面
          ...(clean ? { bare: true, cleanFace: true } : {}),
        });
        await this.settleBackgroundTask(task.id, run);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        ledger.append(task.id, `[failed] ${msg}\n`);
        ledger.finish(task.id, 'failed');
      }
    })();
    return { taskId: task.id, outputFilePath: task.outputFilePath, name, ...(ledger !== undefined && wakeHintGate(ledger) ? { wakeHint: WAKE_HINT } : {}) };
  }

  /** 独立子任务 abort：父中断信号链接（后台 spawn 与前台 spawn 插入转后台共用）——主任务暂停级联停本子任务，
   *  不留孤儿在跑；父 run 收束后信号终态（aborted 或无监听必要），一次性监听零泄漏 */
  newChildAbort(): AbortController {
    const abort = new AbortController();
    const parent = this.parentSignal;
    if (parent?.aborted) abort.abort();
    else parent?.addEventListener('abort', () => abort.abort(), { once: true });
    return abort;
  }

  /** 后台子智能体结果落账（spawnBackground 与前台 spawn 插入转后台共用）：结论全文/失败行落任务日志 + finish */
  private async settleBackgroundTask(taskId: string, run: Promise<Result<{ reply: string; tokens: number }>>): Promise<void> {
    const ledger = this.deps.tasks;
    if (ledger === undefined) return;
    try {
      const r = await run;
      if (r.ok) {
        // 结论全文落任务日志（多行报告完整可读回）：首行前置 [conclusion] 标记供 finish 判据/快速定位，
        // 后续行原样尾追——日志是后台产出唯一落盘面，截首行即丢产出
        ledger.append(taskId, `[conclusion] ${r.value.reply}\n`);
        ledger.finish(taskId, 'done');
      } else {
        ledger.append(taskId, `[failed] ${r.error.code}: ${r.error.message}\n`);
        ledger.finish(taskId, 'failed');
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      ledger.append(taskId, `[failed] ${msg}\n`);
      ledger.finish(taskId, 'failed');
    }
  }

  /** 前台 spawn 插入让路转后台：登记台账并把已启动的 run 异步接管（结论/失败落日志、终态收口）——
   *  返回后台回执字段；无账本返回 undefined（调用方保持阻塞语义）。台账版现成于 spawnBackground 同口径 */
  adoptForegroundRun(
    input: SubagentSpawnInput,
    run: Promise<Result<{ reply: string; tokens: number }>>,
    abort: AbortController,
  ): { taskId: string; outputFilePath: string; wakeHint?: string; name: string } | undefined {
    const ledger = this.deps.tasks;
    if (ledger === undefined) return undefined;
    const label = requireSpawnLabel(input.label);
    const task = ledger.submit({ kind: 'subagent', label, ...(input.external !== undefined ? { externalAgent: input.external } : {}), ownerRun: ledger.currentOwner() });
    // 外置输入提交台账后后置绑定 taskId→会话 label（external_control 按 taskId 定位会话）；绑定面归 runner
    if (input.external !== undefined) {
      type AliasBinder = { bindTaskAlias?: (taskId: string, key: string) => void };
      const binder = (this.deps.externalRunner as AliasBinder | undefined)?.bindTaskAlias;
      if (binder !== undefined) binder.call(this.deps.externalRunner, task.id, label);
    }
    task.stop = () => abort.abort();
    const resumeKey = input.resume !== undefined ? input.resume.trim() : undefined;
    ledger.append(task.id, `[moved to background: user inserted a message]${resumeKey !== undefined && resumeKey !== '' ? ` [resume:${resumeKey}]` : ''} ${input.agent_id ?? 'inline'}: ${input.prompt ?? ''}\n`);
    void this.settleBackgroundTask(task.id, run);
    return { taskId: task.id, outputFilePath: task.outputFilePath, name: label, ...(wakeHintGate(ledger) ? { wakeHint: WAKE_HINT } : {}) };
  }

  /** 统一入口：解析 → 并发护栏 → fork 组装 → 执行 → 终态一行回写。失败不炸父任务（错误局部化由父模型决策续跑/换路） */
  async runSubagent(
    input: SubagentSpawnInput,
    opts?: {
      taskLine?: string;
      budget?: SubagentBudget;
      signal?: AbortSignal;
      taskId?: string;
      /** 板任务契约:seed 不含主链(只 role/task 尾),执行体只见自包含 spec——与 create_agent_team_task 文案「sees ONLY this」对齐 */
      bare?: boolean;
      /** clean 派发通道(「执行者上下文纯净,所需上下文由调度器注入简报」;
       *  二轮裁定「根部不加工具和分派工具,不需要反向约束,更加纯净」):true=bare 种子(无主链快照)
       *  +自有 fresh ContextManager(无品性层——快照只剩工作区约定族:AGENTS.md/技能/记忆索引)
       *  +standard 身份面(零任何 sunx 旗标——dispatch 工具本就不在子面,提示词零 dispatch 字样,
       *  与全体 standard 会话字节同面)。与 opts.bare 同传(bare 管种子,cleanFace 管面) */
      cleanFace?: boolean;
      /** 父运行面快照（后台 spawn 用；缺省取 attachParent 当前挂载） */
      parent?: { model?: ModelAdapter; effort?: ReasoningEffort };
    },
  ): Promise<Result<{ reply: string; tokens: number }>> {
    const budget = opts?.budget ?? this.getBudget?.();
    if (!budget) {
      return fail('INVALID_STATE', 'Subagent budget source not attached');
    }
    // 入参归一单点（顶部一次，spec 解析与 external 分流共用——单一权威防双重归一漂移，机理见 normalizeSpawnInput 注）
    const normalized = normalizeSpawnInput(input);
    // 本次 spawn 墙钟上限：显式 timeoutMs 与父预算 deadlineAt 取较早者；external 无显式/父预算时走
    // SUNSHINEX_EXTERNAL_DEADLINE_MS 缺省（外部单轮 deadline）；fork 无 timeoutMs 保持父预算原语义
    const externalDeadlineAt = externalRunDeadlineAt(normalized.timeoutMs, budget.deadlineAt);
    const forkDeadlineAt = normalized.timeoutMs !== undefined ? externalRunDeadlineAt(normalized.timeoutMs, budget.deadlineAt) : budget.deadlineAt;
    // 目标角色定义（agent_id 在场时）：executor: external:<id> 路由 + 角色模型覆写的单一来源。
    // 未知 agent_id 在此吞错（resolveSpawnSpec 随后给出权威 INVALID_ARG，文案口径不双份）
    const targetDef = (() => {
      try {
        return normalized.agent_id !== undefined ? this.agents.resolve(normalized.agent_id) : undefined;
      } catch {
        return undefined;
      }
    })();
    const childRuntime = this.resolveChildRuntime(opts?.parent ?? this.parentContextSnapshot(), targetDef?.model, targetDef?.effort);
    let spec: { roleLine?: string; taskLine: string; label: string };
    try {
      spec = resolveSpawnSpec(this.agents, normalized, { taskLine: opts?.taskLine });
    } catch (e) {
      return fail('INVALID_ARG', e instanceof Error ? e.message : String(e));
    }
    const label = spec.label;
    if (this.inFlight >= SUBAGENT_CONCURRENCY_LIMIT) {
      return fail(
        'CONCURRENCY_LIMIT',
        `Subagent concurrency limit reached (${SUBAGENT_CONCURRENCY_LIMIT})`,
      );
    }
    // 外置分流（spec §5/§5.1，零 fork）：不建种子历史、不派生子注册表、不占 fork 在飞计数 this.inFlight
    // （外置 runner 自带并发信号量）——并发护栏与 delegation 事件序归 fork 专用，同名消歧计数面
    // （inFlightLabels）两通道共用。位置钉死在 fork 并发护栏之后、在飞计数/delegation 事件面之前——
    // 护栏对两通道同样生效。agent_id 在场 = 角色框定拼简报首行（2026-12-18 放宽裁定）；deadline 缺省
    // EXTERNAL_AGENT_DEFAULT_DEADLINE_MS（§11 失控保底量级）。worktree 随会话（§5.1 隔离继承 + 会话多轮）：
    // 意图判定与 fork 块同一谓词单点（wantsIsolation，D2 双通道）。先查 runner.sessionCwd(finalLabel)——
    // 命中且档案一致=续轮复用会话 cwd 零建树；跨档案=INVALID_ARG 拒（不混上下文）；未命中才建树（非 git 仓/
    // root 缺席 → 静默无树，cwd 取活动根；建树硬失败 → fail INCOMPLETE fail-bounded），新树挂 settle 回调随
    // 会话 close/TTL 结算（ext.run 早退未建会话时 finally 就地结算）。本路径禁 appendChain（零主链写入不变量）
    // ——脏树保留说明拼 reply 正文尾随工具观察回流；失败路径 note 丢失可接受（失败全文即观察）
    const externalId = normalized.external ?? targetDef?.externalAgent;
    if (externalId !== undefined) {
      const ext = this.deps.externalRunner;
      if (ext === undefined) return fail('NOT_SUPPORTED', 'external agents are not wired in this assembly');
      const brief = spec.roleLine !== undefined ? `${spec.roleLine}\n\n${spec.taskLine}` : spec.taskLine;
      const rootCwd = this.forkRoot() ?? this.deps.root ?? process.cwd();
      // 同名并发消歧（fork 路径同款规格 §7）：外置通道 label 直入 runner activeKeys/resumeSessions
      // 键空间——同 label 并发会单键双删/续跑登记覆写，后到者按在飞计数加 #N 后缀（与 fork 共用同一
      // 计数面，inFlightNames 展开口径一致）；护栏在先、计数增减包住整轮
      const n = this.inFlightLabels.get(label) ?? 0;
      const finalLabel = n > 0 ? `${label}#${n + 1}` : label;
      this.inFlightLabels.set(label, n + 1);
      let iso: { name: string; tree: string } | undefined;
      let runResult: Result<{ reply: string; tokens: number }> | undefined;
      let keptNote: string | undefined;
      try {
        type SessionCwdLookup = { sessionCwd?: (key: string) => { key: string; specId: string; cwd: string; state: string } | undefined };
        const lookupCwd = (ext as SessionCwdLookup).sessionCwd;
        const existing = lookupCwd !== undefined ? lookupCwd.call(ext, finalLabel) : undefined;
        if (existing !== undefined && existing.specId !== externalId) {
          return fail('INVALID_ARG', `label "${finalLabel}" is bound to external agent "${existing.specId}"; use another label or close that session first`);
        }
        if (existing === undefined && this.wantsIsolation(normalized) && this.deps.root !== undefined && isRepo(this.deps.root)) {
          const created = createWorktree(this.deps.root, dataDirReal(this.deps.root), subagentTreeName(finalLabel));
          if (created.ok) iso = { name: created.value.name, tree: created.value.path };
          else if (created.error.code !== 'WORKTREE_NOT_A_REPO') {
            return fail('INCOMPLETE', `[${finalLabel}] isolation failed (${created.error.code})`);
          }
        }
        // external+resume（§4.6/§5.7）：resume 键随 normalized 入参线程进 runner（三态校验在 validate 面
        // 薄委托过一次，runner 持槽后幂等重校验）；taskId 随行=ok 终态双键登记的第二键（§5.7）
        const resumeKey = normalized.resume !== undefined && normalized.resume.trim() !== '' ? normalized.resume.trim() : undefined;
        const cwd = existing?.cwd ?? iso?.tree ?? rootCwd;
        try {
          runResult = await ext.run({
            id: externalId,
            label: finalLabel,
            prompt: brief,
            ...(resumeKey !== undefined ? { resume: resumeKey } : {}),
            ...(opts?.taskId !== undefined ? { taskId: opts.taskId } : {}),
            ...(normalized.sessionOptions !== undefined ? { sessionOptions: normalized.sessionOptions } : {}),
            cwd,
            ...(iso !== undefined ? { settle: () => this.settleSubagentTree(iso) } : {}),
            deadlineAt: externalDeadlineAt,
            ...(opts?.signal !== undefined ? { signal: opts.signal } : {}),
            ...(this.deps.onEvent !== undefined ? { onEvent: this.deps.onEvent } : {}),
          });
        } finally {
          if (iso !== undefined) {
            // 会话已建（真 runner 已登记）则随会话 close/TTL 结算；ext.run 早退失败未建会话时就地结算
            const live = lookupCwd !== undefined ? lookupCwd.call(ext, finalLabel) : undefined;
            if (live === undefined) keptNote = this.settleSubagentTree(iso);
          }
        }
      } finally {
        const left = (this.inFlightLabels.get(label) ?? 1) - 1;
        if (left <= 0) this.inFlightLabels.delete(label);
        else this.inFlightLabels.set(label, left);
      }
      if (runResult === undefined || !runResult.ok) {
        // 失败透传（keptNote 丢失可接受：错误全文即工具观察；belt 分支防 runner 契约外无值返回）
        return runResult ?? fail('INCOMPLETE', `[${finalLabel}] external runner ended without a result`);
      }
      return ok({ reply: keptNote !== undefined ? `${runResult.value.reply}\n\n${keptNote}` : runResult.value.reply, tokens: runResult.value.tokens });
    }
    // 追加消息：resume 在场 = 种子改取目标累计步（复用上下文续跑），不再 fork 新实例；
    // 三态 fail-fast（在飞 INVALID_STATE / 未知名 INVALID_ARG 带可续跑清单），早退先于在飞计数（零计数污染）
    const resumeKey = input.resume !== undefined ? input.resume.trim() : undefined;
    let resumedSteps: StepRecord[] | undefined;
    if (resumeKey !== undefined && resumeKey !== '') {
      const resumed = this.lookupResumable(resumeKey);
      if (!resumed.ok) return fail(resumed.error.code, resumed.error.message);
      resumedSteps = resumed.value;
    }
    // 同名并发消歧（规格 §7）：后到者按在飞计数加 #N 后缀，事件标识与结论/补丁行前缀随 finalLabel；
    // 并发集内唯一，全部结束后计数归零、后续 spawn 回裸 label
    const n = this.inFlightLabels.get(label) ?? 0;
    const finalLabel = n > 0 ? `${label}#${n + 1}` : label;
    this.inFlightLabels.set(label, n + 1);
    this.inFlight++;
    // 委派事件发射单点(spec §11/§13 P0):finalLabel 消歧后恒定;后台路径(opts.taskId 在场)
    // 判 kind=background-task 并携带 taskId;started 之前的早退(参数/并发)不发射
    const delKind = opts?.taskId !== undefined ? 'background-task' : 'subagent';
    const emitDelegation = (type: 'delegation-started' | 'delegation-ended', status?: 'done' | 'failed', extra?: { tokens?: number }): void => {
      this.deps.onEvent?.({
        type,
        ts: Date.now(),
        payload: {
          delegationId: finalLabel,
          kind: delKind,
          label: finalLabel,
          ...(opts?.taskId !== undefined ? { taskId: opts.taskId } : {}),
          ...(status !== undefined ? { status } : {}),
          ...extra,
        },
      });
    };
    try {
      emitDelegation('delegation-started');
      // Fork 任务带→GUI 转录页用户气泡（teammate 路径本就发 taskBand;step+taskBand 与队友同口径）
      if (spec.taskLine !== '') {
        this.deps.onEvent?.({
          type: 'step',
          ts: Date.now(),
          payload: {
            subagent: finalLabel,
            taskBand: spec.taskLine,
            ...(opts?.taskId !== undefined ? { subagentTaskId: opts.taskId } : {}),
          },
        });
      }
      // D2 双通道声明（入参优先于 frontmatter，谓词单点 wantsIsolation——fork 与外置分流共用）；D3 静默兜底——
      // root 缺失或非 git 仓 → iso 静默置空，零链行、主工作区执行（隔离是增强非承诺）；是仓但建树失败 →
      // fail-bounded 补丁行回链，父任务不炸
      const wantsIso = this.wantsIsolation(input);
      let iso: { name: string; tree: string } | undefined;
      if (wantsIso && this.deps.root !== undefined && isRepo(this.deps.root)) {
        const created = createWorktree(this.deps.root, dataDirReal(this.deps.root), subagentTreeName(finalLabel));
        if (created.ok) iso = { name: created.value.name, tree: created.value.path };
        else if (created.error.code !== 'WORKTREE_NOT_A_REPO') {
          this.deps.context.appendChain([{ action: 'note', observation: `[${finalLabel}] isolation failed: ${created.error.code}: ${created.error.message}` }]);
          emitDelegation('delegation-ended', 'failed');
          return fail('INCOMPLETE', `[${finalLabel}] isolation failed (${created.error.code})`);
        }
      }
      // bare=板任务干净会话:主链不进 seed(防执行体看见 leader 的 create_agent_team_task/task_wait 编排而「自等」);
      // 普通 spawn 仍 fork=主链快照+尾追(前缀缓存第一要义)。
      // cleanFace:dispatch fork 通道缺省——自有 fresh ContextManager(无品性层,
      // 快照只剩工作区约定族)+standard 身份面(零任何 sunx 旗标);root 锚=活动根(worktree 进出语义与子 Reactor 同源)
      const cleanFace = opts?.cleanFace === true;
      // 追加轮种子=目标累计步（首派边界/角色/记忆/任务行已随 RunResult.steps 原样保留，loop 引擎
      // state.seedHistory=r.steps 跨轮接续同款）；首派种子=旧形（bare 干净种子 / 主链快照）
      const base = resumedSteps !== undefined ? resumedSteps : (opts?.bare === true ? [] : this.deps.context.chainView());
      let step = base.length > 0 ? base[base.length - 1].step + 1 : 1;
      const seedHistory: StepRecord[] = [...base];
      // 自有记忆（规格 §8）：声明 memory:true 的 agent 给出 scope/索引行——首派注入种子（role/task 行之间），
      // 追加轮不重注索引行（已在累计步）但 scope 收窄克隆照旧生效
      const own = this.agentMemory(input.agent_id);
      if (resumedSteps !== undefined) {
        // 追加轮只补差异行：边界/记忆行不重注；agent_id 显式在场 = 角色行重述（换角色追加或跨轮再锚定）
        if (spec.roleLine !== undefined) seedHistory.push({ step: step++, action: 'role', observation: spec.roleLine });
      } else {
        if (base.length > 0) seedHistory.push({ step: step++, action: 'note', observation: FORK_CONTEXT_BOUNDARY });
        if (spec.roleLine !== undefined) seedHistory.push({ step: step++, action: 'role', observation: spec.roleLine });
        if (own !== undefined) seedHistory.push({ step: step++, action: 'memory', observation: own.line });
      }
      seedHistory.push({ step: step++, action: 'task', observation: spec.taskLine });

      // 子链安全链：记忆 scope 收窄克隆；隔离声明在场再换根克隆（withRoot 保 scope，exec cwd 与判界锚专属树）；
      // fork root 锚树（工作目录事实=专属树），缺省锚主链工作目录事实
      const scopeChain = own !== undefined ? this.deps.safety.withMemoryScope(own.scope) : this.deps.safety;
      const childSafety = iso !== undefined ? scopeChain.withRoot(iso.tree) : scopeChain;
      const childSignal = opts?.signal ?? this.parentSignal;
      const child = new Reactor({
        safety: childSafety,
        registry: this.deriveChildRegistry({ label: finalLabel, ...(opts && opts.taskId !== undefined ? { taskId: opts.taskId } : {}) }),
        // clean 通道=fresh ContextManager(无品性层,快照=工作区约定族;fork 作用域零回写不变量下
        // 仅快照/根观测消费);chain 通道=共享父面(总章程+品性随行,§17.2 前缀缓存裁定)
        context: cleanFace ? this.cleanChildContext() : this.deps.context,
        // 数据域事实行源:fork 子代稳定段与主链同面(全域同给,含 channels)
        ...(this.deps.segmentDataDir !== undefined ? { dataDir: this.deps.segmentDataDir } : {}),
        // 命令 shell 完整路径事实源：fork 子代稳定段与主链同面（首帧前缀连续）
        ...(this.deps.segmentShell !== undefined ? { shell: this.deps.segmentShell } : {}),
        model: childRuntime.model,
        // 主任务暂停级联：显式 opts.signal 优先（后台两段式已带任务 abort），
        // 缺省取父中断信号——前台 spawn 的子 Reactor 步边界与在途模型调用随父 Esc/Ctrl+C 即刻中止
        ...(childSignal ? { signal: childSignal } : {}),
        ...(iso !== undefined ? { root: iso.tree } : this.forkRoot() ? { root: this.forkRoot()! } : {}),
        ...(childRuntime.router ? { router: childRuntime.router } : {}),
        ...(this.deps.ledger ? { ledger: this.deps.ledger } : {}),
        ...(this.deps.outputStyle ? { outputStyle: this.deps.outputStyle } : {}),
        // fork 子代 kind 继承（sunx P1 Task 3，spec §17.2）：sunx 派发的子智能体
        // 稳定段与父逐字节同面（Sunx 身份行/编排章程行随 Reactor kind）；缺席=standard 原样。
        // worker 覆写尾行：子面已剔
        // dispatch_task/task_status，「一切靠 dispatch/你没有执行工具」对子代是假命题——尾行只保留
        // 结构性废黜（反向约束删除：工具清单自会说话，提示词不重复干工具描述的活）。
        // clean 通道（「根部不加工具和分派工具，不需要反向约束，更加纯净」）：
        // 零任何旗标=standard 身份面——dispatch 工具本就不在子面，提示词零 dispatch 字样；
        // clean worker 与全体 standard 会话字节同面（前缀共享最大化，且无首版 worker 身份行的
        // 反向约束残留）
        ...(cleanFace
          ? {}
          : {
              ...(this.deps.kind ? { kind: this.deps.kind } : {}),
              ...(this.deps.kind === 'sunx' ? { sunxWorker: true } : {}),
            }),
        ...(this.deps.onEvent
          ? { onEvent: (e: SessionEvent) => this.deps.onEvent!({ ...e, payload: { ...e.payload, subagent: finalLabel, ...(opts && opts.taskId !== undefined ? { subagentTaskId: opts.taskId } : {}) } }) }
          : {}),
      });
      try {
        // fork 收割作用域（规格 D9）：子智能体执行期内发起/转后台的任务缺省归属本 fork owner，收口统一收割防泄漏
        const ledger = this.deps.tasks;
        const forkOwner = `fork:${finalLabel}`;
        const runInScope = <T>(fn: () => Promise<T>): Promise<T> =>
          ledger !== undefined ? ledger.runInOwnerScope(forkOwner, fn) : fn();
        const result = await runInScope(() =>
          child.run(
            { goal: spec.taskLine },
            {
              maxSteps: budget.maxSteps,
              tokenCap: budget.tokenCap,
              ...(forkDeadlineAt !== undefined ? { deadlineAt: forkDeadlineAt } : {}),
              ...(budget.tier !== undefined ? { tier: budget.tier } : {}),
              ...(childRuntime.effort !== undefined ? { effort: childRuntime.effort } : {}),
              scope: 'fork',
              seedHistory,
            },
          ),
        );
        // 追加消息登记：终态步入保留表——补一行终态闭合行（Teammate closeTaskInChain 同款
        // 纪律：RunResult.steps 不含收束 reply 行——reply 行只落 session 主链、fork 零回写；缺闭合行则
        // 续跑轮只见工具史不见结论）。done/failed 皆登（失败史对修复续跑同样是上下文）；续跑轮以新累计
        // 步覆盖同名键，链式追加自然滚存
        const lastStep = result.steps.length > 0 ? result.steps[result.steps.length - 1].step : 0;
        const closure = result.done && result.reply
          ? `Previous task finished (success) — your conclusion was: ${result.reply.length > RESUME_CLOSURE_CAP ? `${result.reply.slice(0, RESUME_CLOSURE_CAP)}…` : result.reply}`
          : `Previous task ended without completion (${result.stopReason ?? 'unknown'}) — it is closed; the follow-up task below decides whether to retry or continue.`;
        this.rememberResume(finalLabel, opts?.taskId, [...result.steps, { step: lastStep + 1, action: 'note', observation: closure }]);
        if (result.done && result.reply) {
          // 子智能体返回制：私有步骤零主链污染；隔离树收口先行——脏树保留时补丁行附路径，再落结论行
          const keptNote = this.settleSubagentTree(iso);
          if (keptNote !== undefined) this.deps.context.appendChain([{ action: 'note', observation: `[${finalLabel}] ${keptNote}` }]);
          this.deps.context.appendChain([{ action: 'node', observation: `[${finalLabel}] ${firstLine(result.reply)}` }]);
          emitDelegation('delegation-ended', 'done', { tokens: result.tokensUsed ?? 0 });
          return ok({ reply: result.reply, tokens: result.tokensUsed ?? 0 });
        }
        const reason = result.stopReason ?? 'failed';
        {
          const keptNote = this.settleSubagentTree(iso);
          this.deps.context.appendChain([{ action: 'note', observation: `[${finalLabel}] did not finish (${reason})${keptNote !== undefined ? ` — ${keptNote}` : ''}` }]);
        }
        emitDelegation('delegation-ended', 'failed');
        return fail('INCOMPLETE', `[${finalLabel}] did not finish (${reason})`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'unknown error';
        const keptNote = this.settleSubagentTree(iso);
        this.deps.context.appendChain([{ action: 'note', observation: `[${finalLabel}] failed: ${msg}${keptNote !== undefined ? ` — ${keptNote}` : ''}` }]);
        emitDelegation('delegation-ended', 'failed');
        return fail('INCOMPLETE', msg);
      }
    } finally {
      this.inFlight--;
      const left = (this.inFlightLabels.get(label) ?? 1) - 1;
      if (left <= 0) this.inFlightLabels.delete(label);
      else this.inFlightLabels.set(label, left);
      // fork 收割（规格 D9）：子智能体收口终结其名下全部 running 后台任务，零泄漏
      this.deps.tasks?.reap(`fork:${finalLabel}`);
    }
  }
}

/* ---------- spawn 内置工具（主链动态派生入口） ---------- */

/** sessionOptions 参数 schema（spawn / dispatch_task / schedule_task 三面同形；strict 可空联合，值域由会话目录校验） */
export const SESSION_OPTIONS_PARAM_SCHEMA: Record<string, unknown> = {
  type: ['object', 'null'],
  additionalProperties: false,
  required: ['model', 'mode', 'config'],
  properties: {
    model: { type: ['string', 'null'], description: 'Model id to apply to the external ACP session before this turn (must be offered by the session catalog); null keeps the current value' },
    mode: { type: ['string', 'null'], description: 'Session mode id to apply before this turn (agent-advertised modes); null keeps the current mode' },
    config: { type: ['object', 'null'], additionalProperties: { type: ['string', 'boolean'] }, description: 'ACP config option id → string/boolean value applied before this turn; null applies none' },
  },
  description: 'External ACP session options applied via configure() before this turn: model/mode/config; null (default) = keep the session defaults (ignored for built-in fork subagents)',
};

/** spawn 工具工厂：同步阻塞形态，子智能体最终报告作为该轮工具观察回传；
 * 同轮 tools 数组批量并行由 reactor 并行闸门放行（subagent 类非 bash）；本身无直接 IO 副作用
 * （guard manual 分支免审批），子智能体内部每个工具调用独立过安全链。
 * 单一职责:spawn 只产一次性 fork 子智能体——长驻 teammate 经独立的
 * create_agent_teammate 动词创建(两个动词两份契约,防重量级通道被顺手误选)。
 * externals（装配期可选注入）：外置 agent 实例清单——description 尾部条件拼装配期常量清单
 * （tools 数组整场冻结,清单按 id 字母序确定性展开,零运行期读盘）；缺省/空清单零尾巴 */
export function makeSpawnTool(runner: SubagentRunner, externals?: ExternalAgentSpec[]): RegisteredTool {
  const externalLine = externals !== undefined && externals.length > 0
    ? `\n\nConfigured external agents — pick one per task via the external parameter:\n${
        [...externals].sort((a, b) => a.id.localeCompare(b.id))
          .map((s) => `- ${s.id} (${s.name})${s.description !== undefined ? `: ${s.description}` : ''}`)
          .join('\n')}`
    : '';
  return {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['prompt', 'agent_id', 'label', 'tools', 'background', 'isolation', 'resume', 'external', 'timeoutMs', 'sessionOptions'],
      properties: {
        prompt: { type: ['string', 'null'], description: 'Self-contained subtask brief: goal, key facts, paths, constraints, acceptance (the subagent receives your brief plus a frozen session snapshot taken at dispatch — write the brief so it stands alone)' },
        agent_id: { type: ['string', 'null'], description: 'Registered agent id or preset role; null spawns an inline subagent' },
        label: { type: 'string', description: 'Required short descriptive card title naming what this subagent does (e.g. "review auth middleware")' },
        tools: { type: ['array', 'null'], items: { type: 'string' }, description: 'Optional child tool-name allowlist; null defaults to the parent surface minus spawn' },
        background: { type: ['boolean', 'null'], description: 'null/false (default) = synchronous dispatch: blocks until the subagent finishes and returns its final report inline — best for quick subtasks whose result you need right away in this turn. true = asynchronous background spawn: returns a task id immediately while the subagent runs in the background and writes its conclusion to the task log — good for long-running subtasks or work you do not need to block on' },
        isolation: { type: ['string', 'null'], enum: ['worktree', null], description: "Request an isolated git worktree for this subtask; null runs in the main workspace (silently degraded when the workspace is not a git repository)" },
        resume: { type: ['string', 'null'], description: 'Follow-up dispatch to a subagent that already finished in this session, by its card label or background task id: instead of forking a fresh instance, the executor reruns with its retained context (its prior brief, tool work and conclusions) as the prefix and your prompt appended as the next task — use it for iterative refinement, fixes and follow-ups on the same working context; a still-running target is rejected (wait for it to finish first) and an unknown key is rejected with the resumable list; for external agents, resume re-invokes the same CLI session via its native resume flag (requires the entry to support it); null (default) = fresh fork' },
        external: { type: ['string', 'null'], description: 'External CLI agent id from Settings → External agents (e.g. "codex"): runs your prompt in that product outside this harness — it receives ONLY the prompt (no session snapshot, no tools from this session) and returns its final report as the observation; null (default) = built-in fork subagent' },
        timeoutMs: { type: ['number', 'null'], description: 'Optional wall-clock cap in milliseconds for this spawn (external agents and built-in subagents): the run stops when it elapses; null (default) = inherit the run deadline' },
        sessionOptions: SESSION_OPTIONS_PARAM_SCHEMA,
      },
    },
    name: SPAWN_TOOL_NAME,
    description:
      `Spawn one or more subagents. By default (background=null/false) each call runs synchronously and returns the final report inline — ideal for quick subtasks needed in this turn; independent subtasks can be grouped in ONE round to run concurrently (in-flight cap ${SUBAGENT_CONCURRENCY_LIMIT}). Set background=true for long-running or non-blocking subtasks: it returns a task id immediately and writes its conclusion to the task log; collect the conclusion later via task_wait or by reading the task log. Each spawn must carry a self-contained prompt (goal, key facts, paths, constraints, acceptance) — the subagent works from the brief plus a frozen session snapshot taken at dispatch, so the brief must stand alone; agent_id references a registered agent or preset role. Positioning: a one-shot fork executes one self-contained task and finishes — the default for ordinary subtasks. For follow-up work that benefits from a subagent's prior run (refine, fix, extend its previous output), set resume to that finished subagent's label or task id: the same executor reruns with its retained context instead of starting over — independent tasks must NOT set resume (keep their contexts separate).${externalLine}`,
    category: 'subagent',
    fullObservation: true,
    executor: async (input, runtimeSafety) => {
      const spec = normalizeSpawnInput(input as unknown as SubagentSpawnInput);
      // 名称必传(单点见 LABEL_REQUIRED_MSG):无名义分派=INVALID_ARG,模型当轮补名重试
      requireSpawnLabel(spec.label);
      runner.validateSpawnInput(spec);
      const asOutcome = (r: Result<{ reply: string; tokens: number }>): { exitCode: number; stdout: string; stderr: string; timedOut: boolean } =>
        r.ok ? { exitCode: 0, stdout: r.value.reply, stderr: '', timedOut: false } : { exitCode: 1, stdout: r.error.message, stderr: '', timedOut: false };
      // 长驻 teammate 不在本工具面:create_agent_teammate 动词独立承载(两动词两契约,见工厂注释)
      if (spec.background === true) {
        const started = runner.spawnBackground(spec);
        return { exitCode: 0, stdout: `${started.taskId} started in background — ${started.name} (output: ${started.outputFilePath})${started.wakeHint ?? ''}`, stderr: '', timedOut: false };
      }
      // 插入发送让路：session 作用域下传 promote 面（fork 子代/无让路面走原同步路径）
      const promote = runtimeSafety?.promote;
      if (promote === undefined) return asOutcome(await runner.runSubagent(spec));
      if (promote.pending()) {
        // 发出前已有置首插入：直接后台化（同 spawn background 两段式，主循环立刻回步边界）
        const started = runner.spawnBackground(spec);
        return {
          exitCode: 0,
          stdout: `${started.taskId} moved to background (user inserted a message) — ${started.name} (output: ${started.outputFilePath}); still running (not stopped) — poll the output file or call task_wait${started.wakeHint ?? ''}`,
          stderr: '',
          timedOut: false,
        };
      }
      // 前台在跑时插入：与 promote 竞态——插入先到则登记台账并让子智能体在后台续跑
      const abort = runner.newChildAbort();
      const run = runner.runSubagent(spec, { signal: abort.signal });
      const watch = watchPromote(promote);
      const winner = await Promise.race([
        run.then((r) => ({ kind: 'done' as const, r })),
        watch.fired.then(() => ({ kind: 'promote' as const })),
      ]);
      if (winner.kind === 'done') {
        watch.dispose();
        return asOutcome(winner.r);
      }
      const adopted = runner.adoptForegroundRun(spec, run, abort);
      if (adopted === undefined) return asOutcome(await run); // 无账本无法接管：保持阻塞兜底
      return {
        exitCode: 0,
        stdout: `${adopted.taskId} moved to background (user inserted a message) — ${adopted.name} (output: ${adopted.outputFilePath}); still running (not stopped) — poll the output file or call task_wait${adopted.wakeHint ?? ''}`,
        stderr: '',
        timedOut: false,
      };
    },
  };
}

/** fork 派发执行单点（sunx P2 Task 3）：dispatch_task 与 schedule_task 到点派发共用一条路径
 *  （normalizeSpawnInput → validateSpawnInput → spawnBackground，tier 归一随行）——分派行为逐字节同源，
 *  不复制粘贴。调用方自组回执串（dispatch 工具面 `<id> started in background`；到点派发无工具回执——
 *  结论只经台账终态唤醒轮回流） */
export function forkDispatch(
  runner: SubagentRunner,
  input: { spec?: string; agent_id?: string; label: string; isolation?: 'worktree'; tier?: ModelTier; resume?: string; external?: string; sessionOptions?: ExternalSessionOptions; timeoutMs?: number },
): { taskId: string; outputFilePath: string; wakeHint?: string; name: string } {
  const specInput: SubagentSpawnInput = {
    prompt: typeof input.spec === 'string' && input.spec.length > 0 ? input.spec : undefined,
    ...(typeof input.agent_id === 'string' && input.agent_id.length > 0 ? { agent_id: input.agent_id } : {}),
    // 名称必传(单点见 LABEL_REQUIRED_MSG):内部调用方同样必传 label,不回落缺省名
    label: requireSpawnLabel(input.label),
    ...(input.isolation === 'worktree' ? { isolation: 'worktree' as const } : {}),
    // 追加消息：resume 指向会话内已终态分派（label 或任务 id）——复用其累计步续跑
    ...(typeof input.resume === 'string' && input.resume.trim().length > 0 ? { resume: input.resume.trim() } : {}),
    // 外置分流（spec §5）：external 在场=零 fork 外置执行（validateSpawnInput 决议条目）——dispatch 与到点派发同源携带
    ...(typeof input.external === 'string' && input.external.length > 0 ? { external: input.external } : {}),
    ...(input.sessionOptions !== undefined ? { sessionOptions: input.sessionOptions } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
  };
  const spec = normalizeSpawnInput(specInput);
  runner.validateSpawnInput(spec);
  // dispatch 与 schedule 到点派发两消费面同采 clean 通道；普通 spawn 工具不经本单点
  return runner.spawnBackground(spec, {
    ...(input.tier !== undefined ? { tier: input.tier } : {}),
    clean: true,
  });
}

/** dispatch_task 工具工厂（sunx P1 Task 3；「删掉 target 参数与 team 通道」）：
 *  sunx 编排主链的分派动词——**只分派一次性子智能体**：恒后台两段式 fork（normalizeSpawnInput →
 *  validateSpawnInput → spawnBackground），结论落任务日志、终态经唤醒通知回流。团队工作不走来这里：
 *  用 create_agent_team / create_agent_teammate / create_agent_team_task / update_agent_team_task /
 *  agent_team_task_stop / send_agent_team_message / get_agent_team_board（板语义与依赖由板工具承载）。
 *  仅 sunx 会话注册（harness/index.ts 档案钩） */
export function makeDispatchTool(runner: SubagentRunner): RegisteredTool {
  return {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['spec', 'agent_id', 'label', 'tier', 'isolation', 'resume', 'external', 'timeoutMs', 'sessionOptions'],
      properties: {
        spec: { type: 'string', description: 'Self-contained task brief for the dispatched subagent: goal, key facts, file paths, constraints, and ACCEPTANCE criteria. The worker sees ONLY this brief in a clean context — no session snapshot, no charter; anything not stated here is unknown to it' },
        agent_id: { type: ['string', 'null'], description: 'Registered agent id or preset role for the subagent; null = inline subagent' },
        label: { type: 'string', description: 'Required short descriptive name for the background task (what it does)' },
        tier: { type: ['string', 'null'], enum: ['small', 'medium', 'large', null], description: 'Optional model tier override for this dispatch only; null inherits the session tier' },
        isolation: { type: ['string', 'null'], enum: ['worktree', null], description: 'Request an isolated git worktree for this subtask; null runs in the main workspace (silently degraded when the workspace is not a git repository)' },
        resume: { type: ['string', 'null'], description: 'Follow-up dispatch to a previously dispatched subagent of this session, by its task id (from the dispatch receipt) or card label: the worker reruns with its retained context (prior brief, tool work, conclusion) as the prefix and this spec appended as the next task — use for iterative refinement on the same working context; a still-running target is rejected (wait for its terminal wake first) and an unknown key is rejected with the resumable list; null (default) = fresh one-shot worker' },
        external: { type: ['string', 'null'], description: 'External CLI agent id from Settings → External agents: dispatches to that product outside this harness — it receives ONLY the spec (clean context already; no session snapshot either way) and reports via the task log; null (default) = built-in fork dispatch' },
        timeoutMs: { type: ['number', 'null'], description: 'Optional wall-clock cap in milliseconds for this dispatched task; null (default) = inherit the run deadline' },
        sessionOptions: SESSION_OPTIONS_PARAM_SCHEMA,
      },
    },
    name: 'dispatch_task',
    description:
      'Dispatch one background subagent task and return immediately — a one-shot subagent runs out-of-band and the receipt names the task id and its output log path; no report comes back in this tool result. This tool is for SUBAGENT work only: for agent-team board work use the team tools instead (create_agent_team / create_agent_teammate / create_agent_team_task, update_agent_team_task for assign|depend, agent_team_task_stop, send_agent_team_message, get_agent_team_board). The spec must be a fully self-contained brief (goal, key facts, file paths, constraints, ACCEPTANCE criteria): the worker starts from ONLY the brief in a clean context (no session snapshot, no charter) and never sees live updates; agent_id references a registered agent or preset role; tier optionally overrides the model tier and isolation optionally requests a dedicated git worktree. Independent work units = several dispatch_task calls in ONE round; they run concurrently. For follow-up work on a task that already reached a terminal state (refine, fix, extend its output), set resume to that task\'s id or label: the same executor reruns with its retained context and the new spec appended — independent tasks must NOT set resume (keep their contexts separate).',
    category: 'subagent',
    fullObservation: true,
    executor: async (input) => {
      const raw = input as { spec?: unknown; agent_id?: unknown; label?: unknown; tier?: unknown; isolation?: unknown; resume?: unknown; external?: unknown; sessionOptions?: unknown; timeoutMs?: unknown };
      // resume 归一：非字符串字面（数字/对象等）INVALID_ARG；空串/null 字面 → 缺席语义（新建一次性 worker）
      if (raw.resume !== undefined && !jsonAbsent(raw.resume) && typeof raw.resume !== 'string') {
        throw new CodedToolError('INVALID_ARG', `resume must be a string (task id or label), got: ${typeof raw.resume}`);
      }
      const resume = typeof raw.resume === 'string' && raw.resume.trim().length > 0 ? raw.resume.trim() : undefined;
      // sessionOptions 归一（null 字面缺席约定同 resume）：null/缺席 → 保持会话档案默认；形状非法 INVALID_ARG
      // （值域 model/mode/config 由到点 runner 会话目录校验——工具面只判形状）
      const sessionOptions = raw.sessionOptions !== undefined && !jsonAbsent(raw.sessionOptions)
        ? (() => {
            const parsed = parseSessionOptions(raw.sessionOptions);
            if (!parsed.ok) throw new CodedToolError('INVALID_ARG', parsed.message);
            return parsed.value;
          })()
        : undefined;
      // timeoutMs 归一（null 字面缺席；正整数毫秒；形状非法 INVALID_ARG）
      const timeoutMs = raw.timeoutMs !== undefined && !jsonAbsent(raw.timeoutMs)
        ? (() => {
            if (typeof raw.timeoutMs !== 'number' || !Number.isFinite(raw.timeoutMs) || raw.timeoutMs <= 0) {
              throw new CodedToolError('INVALID_ARG', `timeoutMs must be a positive number (milliseconds), got: ${String(raw.timeoutMs)}`);
            }
            return Math.floor(raw.timeoutMs);
          })()
        : undefined;
      // 名称必传(同 spawn 面,单点见 LABEL_REQUIRED_MSG):缺名义分派直接 INVALID_ARG,模型当轮补名重试
      const label = requireSpawnLabel(raw.label);
      const specInput: SubagentSpawnInput = {
        prompt: typeof raw.spec === 'string' && raw.spec.length > 0 ? raw.spec : undefined,
        ...(typeof raw.agent_id === 'string' && raw.agent_id.length > 0 ? { agent_id: raw.agent_id } : {}),
        label,
        ...(raw.isolation === 'worktree' ? { isolation: 'worktree' as const } : {}),
        ...(resume !== undefined ? { resume } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      };
      const spec = normalizeSpawnInput(specInput);
      runner.validateSpawnInput(spec);
      // tier 归一（schema enum 之外的防御性宽容）：非枚举/缺席/null 字面一律回缺席语义（继承会话档）
      const tier = raw.tier === 'small' || raw.tier === 'medium' || raw.tier === 'large' ? raw.tier : undefined;
      // fork 派发单点（P2 Task 3 抽取）：schedule_task 到点派发同路径——normalize/validate/spawnBackground
      const started = forkDispatch(runner, {
        spec: typeof raw.spec === 'string' ? raw.spec : undefined,
        ...(typeof raw.agent_id === 'string' && raw.agent_id.length > 0 ? { agent_id: raw.agent_id } : {}),
        label,
        ...(raw.isolation === 'worktree' ? { isolation: 'worktree' as const } : {}),
        ...(tier !== undefined ? { tier } : {}),
        ...(resume !== undefined ? { resume } : {}),
        ...(typeof raw.external === 'string' && raw.external.length > 0 ? { external: raw.external } : {}),
        ...(sessionOptions !== undefined ? { sessionOptions } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      });
      return { exitCode: 0, stdout: `${started.taskId} started in background — ${started.name} (output: ${started.outputFilePath})${started.wakeHint ?? ''}`, stderr: '', timedOut: false };
    },
  };
}
