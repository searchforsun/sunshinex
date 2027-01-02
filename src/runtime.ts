import type { AskUserRequest, AskUserSeam } from './types';
import * as readline from 'node:readline/promises';
import { Harness, HarnessOptions } from './harness';
import { assembleKnowledgeBase, KnowledgeBase } from './harness/knowledge';
import { resolveKbEnv } from './config/env';
import { modelTimeoutMsEnv } from './config/termination-config';
import { LoopDeps } from './loop/engine';
import type { TaskBoard } from './taskboard/board';
import type { AgentTeamRegistry } from './taskboard/team-registry';
import { ModelAdapter, ModelRouter, OpenAIAdapter, parseEffort, ScriptedAdapter, StubAdapter, createModelAdapter } from './model/adapter';
import { choiceAdapterConfig } from './model/catalog';
import type { ModelChoice } from './config/providers';
import { listProviders } from './catalog/providers';
import { ModelTier, ReasoningEffort } from './types';

/** 模型调用超时旋钮已归口 config/termination-config（超时旋钮单点）；对外 re-export 保持
 *  本模块既有 API 面（runtime.test 等消费方零改动） */
export { modelTimeoutMsEnv };

/** 模型装配唯一决策点（CLI run/pipeline 与 TUI 共用，避免各入口各写一套）：--model 可选 openai|scripted|stub，缺省 openai；
 *  调用超时接 SUNSHINEX_MODEL_TIMEOUT_MS（J9b 接线，正值生效、缺省 600s 内建于适配器）；配置由进程入口装载 settings.json 两级链（已导出环境变量优先） */
export function buildModel(flags: Record<string, string | boolean | string[]>): ModelAdapter {
  if (flags.model === 'scripted') return new ScriptedAdapter([]);
  if (flags.model === 'stub') return new StubAdapter();
  const timeoutMs = modelTimeoutMsEnv();
  return new OpenAIAdapter({ provider: 'openai', ...(timeoutMs !== undefined ? { timeoutMs } : {}), ...resolveEffortConfig(flags) });
}

/** 缺省思考强度配置（--effort > SUNSHINEX_REASONING_EFFORT）：非法值忽略回缺省态（适配器内零穿参） */
export function resolveEffortConfig(flags: Record<string, string | boolean | string[]>): { reasoningEffort: ReasoningEffort } | Record<string, never> {
  const effort = parseEffort(typeof flags.effort === 'string' ? flags.effort : undefined) ?? parseEffort(process.env.SUNSHINEX_REASONING_EFFORT);
  return effort ? { reasoningEffort: effort } : {};
}

/** 校验档位值：--tier / /model-tier 用户级参数只认 small|medium|large，其余一律 undefined（调用方按缺省处理） */
export function parseTier(value: unknown): ModelTier | undefined {
  return value === 'small' || value === 'medium' || value === 'large' ? value : undefined;
}

/**
 * 按档模型绑定（spec §15 散键退役改造）：tier 路由唯一事实源 = providers choices 的
 * tier 标注——档 T 绑第一个 `choice.tier === T` 的 choice（适配器经 choiceAdapterConfig 单点构造，
 * effort/timeout 继承沿旧 buildTierRouter 注释口径：--effort/env 全局缺省 + SUNSHINEX_MODEL_TIMEOUT_MS
 * 装配期解析一次，防换档丢旋钮）；未标注/无匹配档不绑、resolve 回缺省绑定 choices[0] 的适配器
 * （默认模型 = 第一个 provider 的第一个 model）；choices 空 → undefined（调用方退单模型装配沿现状）。
 * 旧 SUNSHINEX_MODEL_SMALL/MEDIUM/LARGE env 三键路径（buildTierRouter）随散键退役删除；
 * 档位是用户级会话参数：换档即换模型，属用户显式触发的跨模型重算事件（CLAUDE.md §11），系统侧不做任何自动换档。
 */
export function buildTierRouterFromChoices(choices: readonly ModelChoice[], flags: Record<string, string | boolean | string[]>): ModelRouter | undefined {
  if (choices.length === 0) return undefined;
  const router = new ModelRouter();
  // 超时旋钮装配期解析一次（与主模型同源继承，防换档丢旋钮）
  const timeoutMs = modelTimeoutMsEnv();
  const defs = { ...(timeoutMs !== undefined ? { timeoutMs } : {}), ...resolveEffortConfig(flags) };
  for (const tier of ['small', 'medium', 'large'] as const) {
    const hit = choices.find((c) => c.tier === tier);
    if (hit) router.bind(tier, createModelAdapter(choiceAdapterConfig(hit, defs)));
  }
  const first = choices[0]!;
  return router.bindDefault(createModelAdapter(choiceAdapterConfig(first, defs)));
}

/** 统一装配根（composition root）：CLI/TUI/GUI 三面共用的唯一运行时装配点；root 为项目目录 */

/** CLI/headless 问询接缝：TTY 上编号输入（多选空格分隔编号、Other 行追问自由文本），非 TTY 直接 dismissed（任务不因问询挂死）。
 *  io 可注入（测试桩）；缺省读真实 stdin/stdout。 */
export function createCliAskSeam(io?: { isTTY: boolean; question: (q: string) => Promise<string> }): AskUserSeam {
  const env = io ?? {
    isTTY: Boolean(process.stdin.isTTY),
    question: (q: string) => {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      return rl.question(q).finally(() => rl.close());
    },
  };
  return async (req: AskUserRequest) => {
    if (!env.isTTY) return { type: 'dismissed' };
    console.log(req.question);
    req.options.forEach((o, i) => console.log(`  ${i + 1}) ${o.label}${o.description ? ` — ${o.description}` : ''}`));
    const raw = (await env.question(req.multiple ? 'Select (space-separated numbers, empty=skip): ' : 'Select (number, empty=skip): ')).trim();
    if (raw === '') return { type: 'dismissed' };
    if (req.customIndex !== undefined && Number.parseInt(raw, 10) === req.customIndex + 1) {
      const text = (await env.question('Your answer: ')).trim();
      return text !== '' ? { type: 'custom', text } : { type: 'dismissed' };
    }
    const idxs = [...new Set(raw.split(/[\s,]+/).map((t) => Number.parseInt(t, 10)).filter((n) => Number.isInteger(n) && n >= 1 && n <= req.options.length))].sort((a, b) => a - b);
    if (idxs.length === 0) return { type: 'dismissed' };
    return { type: 'selected', labels: idxs.map((n) => req.options[n - 1].label) };
  };
}

/** KB 装配单点（composition root 供 TUI/CLI 共用；D18 接线）：embedding 未配置 → undefined（kb_search 合法确定降级）；
 *  显式误配（未注册后端名）在此 fail-fast，不静默回退 local-json */
export function resolveKnowledgeBase(root: string): KnowledgeBase | undefined {
  return assembleKnowledgeBase(resolveKbEnv(process.env as Record<string, string | undefined>), root);
}

/** buildHarness 入参形态：HarnessOptions 的可全缺省视图，唯 kb 除外——kb 恒由本单点经 resolveKnowledgeBase
 *  解析（类型面上即杜绝调用方再自行拼一份 kb 接线；需要注入 kb 的测试直接用 new Harness） */
type HarnessAssemblyOpts = Omit<Partial<HarnessOptions>, 'kb'>;

/**
 * 共享 Harness 装配单点（D27 收敛，技术债台账验收判据）：CLI `buildDeps` 与内核 `createKernelRuntime` 的
 * Harness 构造收编于此——**新增一个 Harness 接缝只改本函数一处**（kb 即前车之鉴：D18 接线前两轨各拼
 * 一份构造，TUI 侧漏接 kb 为首个可见症状）。
 * 共用面：root、kb（resolveKnowledgeBase 调用点随本函数归一为全仓唯一生产调用点）。
 * 差异面由两侧 opts 注入（接缝语义逐一保留）：
 * - CLI（buildDeps）：mode:'full-access' 恒定（非交互面自动放行档）+ createCliAskSeam 问询；模型不进 Harness（h.model 恒 Stub，
 *   真实模型只进 LoopDeps.model——既有 CLI 形态，零行为变化）；
 * - 内核运行时（createKernelRuntime）：ask/model/mode/onEvent/todos 按需注入。
 * selfcheck 为诊断入口非交互面，保持直接 new Harness（自带 kbError 分支语义，不属 D27 双轨）。
 */
export function buildHarness(root: string, opts: HarnessAssemblyOpts = {}): Harness {
  return new Harness({
    root,
    // KB 装配单点收编（D18 接线/D27 去重）：此前 buildDeps 与 createKernelRuntime 各调一次 resolveKnowledgeBase
    kb: resolveKnowledgeBase(root),
    ...opts,
  });
}

/** CLI run 依赖面（D24）：在 LoopDeps 之上补后台任务收口成员——不直接加进 engine 的 LoopDeps，
 *  因为 loop 引擎不消费它（收口是 CLI 命令生命周期语义，非环执行语义），由装配根透传给命令收尾即可 */
interface CliRunDeps extends LoopDeps {
  /** 停全部 running 后台任务并落 [stopped: process exit] 终态行（规格 D9 任务属进程；teardownCliRun 消费） */
  stopAllTasks: () => void;
  /** 任务板协调器透传：pipeline 命令板路径消费——模板任务集落板并 settle 到终态；
   *  与 Harness 内建板同实例（事件/持久化同源），不另起装配 */
  taskboard: TaskBoard;
  /** AgentTeam 注册表：pipeline 每次运行 create 一个队，任务绑该 teamId */
  agentTeams: AgentTeamRegistry;
  /** O3 观测面：干预双计数快照（approvals=guard ask 决策数 / asks=问询接缝调用数）——run-loop 结果 JSON 承载 */
  askStats: () => { approvals: number; asks: number };
}

export function buildDeps(root: string, flags: Record<string, string | boolean | string[]>, addDirs?: string[]): CliRunDeps {
  // 共享装配单点（D27）：Harness 构造经 buildHarness（root/kb 共用面收编其内）；CLI 差异面 =
  // 恒 full-access（非交互面自动放行,deny 规则与破坏性底线保留）
  // + CLI 问询接缝（TTY 编号输入/非 TTY dismissed）；模型不进 Harness（只进下方 deps.model）
  // O3 观测面：问询接缝计数包装——ask_question 被调即 +1（dismissed 也计,「模型主动想问人」的干预需求口径）
  let seamAsks = 0;
  const baseAsk = createCliAskSeam();
  const countedAsk: AskUserSeam = async (req) => {
    seamAsks += 1;
    return baseAsk(req);
  };
  const h = buildHarness(root, { mode: 'full-access', ask: countedAsk, addDirs });
  // 档位路由（spec §15）：choices 来源 = catalog listProviders（providers 列表唯一事实源，
  // daemon/TUI/CLI 三面同源）；choices 空 → undefined → 退单模型装配（deps.model = buildModel，env 直导出用户沿现状）
  const router = buildTierRouterFromChoices(listProviders(root).choices, flags);
  const tier = parseTier(flags.tier) ?? parseTier(process.env.SUNSHINEX_TIER);
  return {
    safety: h.safety,
    registry: h.tools,
    context: h.context,
    model: buildModel(flags),
    root,
    runner: h.runner,
    // O3 观测面：干预双计数（权限面=guard ask 决策数 / 问询面=seam 调用数）——run-loop 结果 JSON 承载
    askStats: () => ({ approvals: h.security.askCount(), asks: seamAsks }),
    // 后台沉淀管线透传（规格 §3.5）：CLI 命令收尾 await drain，退出前清空队列
    pipeline: h.pipeline,
    // 命令 shell 完整路径事实行（稳定段会话级冻结）：CLI/TUI loop 内 Reactor 与主链同面
    ...(h.segmentShell !== undefined ? { shell: h.segmentShell } : {}),
    // 后台任务收口透传（D24 接线）：命令终态停全部 running（stop 句柄 kill + 终态行），任务日志不留半截
    stopAllTasks: () => h.tasks.stopAll(),
    // 任务板透传（P2/T6）：pipeline 板路径经 deps.taskboard 消费（与 Harness 内建板同实例）
    taskboard: h.taskboard,
    agentTeams: h.agentTeams,
    // MCP 装配生命周期透传：run 入口 await ready（工具注册完成才进首节点），命令收尾 close 防 stdio 子进程悬挂
    mcpReady: h.mcpReady,
    mcpClose: h.mcpClose,
    mcpWarnings: h.mcpWarningsOnce, // 链面一次化（D59）：同文案只进链一次；TUI/selfcheck 展示面走全量
    // 沉淀双钩子透传（规格 §3.1）：loop 内构造的 Reactor 收口同样零等待入队（此前 loop 路径未接＝真缺口）
    ...h.settleHooks,
    // 渲染期图片历史半径透传（spec §3.2 settings 键）：loop 内构造的 Reactor 与单发 Reactor 同源消费
    imageHistoryLimit: h.imageHistoryLimit,
    // 显式按档绑定才注入 router（reactor 按用户级档位取对应适配器）；--tier 注入 run 级档位常量
    ...(router ? { router } : {}),
    ...(tier ? { tier } : {}),
  };
}
