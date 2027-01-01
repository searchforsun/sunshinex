/**
 * 长任务终止参数解析单点（规格 §3.3）：env 槽 > 内置缺省（消费点 `??` 兜底）。
 * 口径沿 memory-config positiveInt：未设/空串回 undefined；非正整数 fail-fast 抛错带槽名——
 * 配置错误显式暴露，不静默吞。环境变量运行期不变，消费点 run/assemble 内解析一次
 * （对齐 CONTEXT_WINDOW / STRUCTURED_OUTPUT 先例）。
 */
import { currentSettingsEnv } from './settings';

function positiveIntOrUndefined(env: NodeJS.ProcessEnv, key: string): number | undefined {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid ${key}: ${raw} (expect positive integer)`);
  }
  return n;
}

/** Reactor 单 run 步数上限（缺省 400，见 src/harness/reactor.ts） */
export function reactorMaxStepsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number | undefined {
  return positiveIntOrUndefined(env, 'SUNSHINEX_MAX_STEPS');
}

/** Loop 修正环节点执行步上限（缺省 200，见 src/loop/templates.ts） */
export function loopIterationsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number | undefined {
  return positiveIntOrUndefined(env, 'SUNSHINEX_MAX_LOOP_ITERATIONS');
}

/** Graph 全链路节点步累计上限（缺省 1000，见 src/graph/templates.ts） */
export function graphNodesEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number | undefined {
  return positiveIntOrUndefined(env, 'SUNSHINEX_MAX_GRAPH_NODES');
}

/** 上下文压缩阈值（%）：占用达到该百分比即触发自动压缩。缺省 80（历史硬编码 window/5=reserve 20% 的
 *  同义变量化——用户口径「一个数，超过就压」，不做占比倒算负担）。settings 语义键 compactionThreshold /
 *  env 槽 SUNSHINEX_COMPACTION_THRESHOLD。硬限 [10, 95]：下限防压缩过早（有效窗口不足，任务几乎无法
 *  推进）；上限防 reserve 过小→压缩摘要+重读本身放不下（摘要/重读预算各为 reserve 之半）。
 *  非法值 fail-fast（对齐 contextWindowEnv 口径——配置错误显式暴露，不静默回默认值的排查泥潭）。 */
export const COMPACTION_THRESHOLD_MIN = 10;
export const COMPACTION_THRESHOLD_MAX = 95;
export const COMPACTION_THRESHOLD_DEFAULT = 80;

/** 阈值（%）→ 预留占比（0-1 开区间）：消费点 reserve = floor(window × (1 − threshold/100))。
 *  先做整数差再除（(100−th)/100），不用 1−th/100——浮点下 1−0.8=0.1999…，floor 后 200k 窗口少 1 token */
export function compactionReserveFromThreshold(threshold: number): number {
  return (100 - threshold) / 100;
}

export function compactionThreshold(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  const raw = env.SUNSHINEX_COMPACTION_THRESHOLD;
  if (raw === undefined || raw.trim() === '') return COMPACTION_THRESHOLD_DEFAULT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < COMPACTION_THRESHOLD_MIN || n > COMPACTION_THRESHOLD_MAX) {
    throw new Error(
      `Invalid SUNSHINEX_COMPACTION_THRESHOLD: ${raw} (expect integer percent in [${COMPACTION_THRESHOLD_MIN}, ${COMPACTION_THRESHOLD_MAX}])`,
    );
  }
  return n;
}

/** 上下文窗口缺省 tokens（200k，对标长上下文安全水位）；预算基线与观测面（状态栏分母、/context）共用单点 */
export const CONTEXT_WINDOW_DEFAULT = 200_000;

/** 上下文窗口 tokens（缺省 200k，见 src/harness/reactor.ts：状态栏「上下文占用」分母与压缩占比共用基准） */
export function contextWindowEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number | undefined {
  return positiveIntOrUndefined(env, 'SUNSHINEX_CONTEXT_WINDOW');
}

/** 上下文窗口解析定值（env 覆盖 > 缺省 200k）：Reactor 预算与 /context 观测面同源取值，防两处 `?? 200_000` 漂移 */
export function contextWindowTokens(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return contextWindowEnv(env) ?? CONTEXT_WINDOW_DEFAULT;
}

/** run 级窗口解析（当前模型窗口 > env > 缺省 200k）：适配器自带 contextWindow（/model 多源每模型配置，
 *  ModelAdapter 可选成员）优先——预算与观测分母随当前生效模型走；结构化参数避免 config→model 反向依赖。
 *  非法值（≤0/非有限数）视同未配置回退链（providers 解析面已告警拦截，此处只做防御） */
export function resolveRunWindow(adapter?: { contextWindow?: number }, env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  const w = adapter?.contextWindow;
  return typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : contextWindowTokens(env);
}

/** 预算帽解析：0 = 不限制（返回 undefined）；正整数生效；负数/小数/非法文本 fail-fast 带槽名 */
function tokenCapOrUndefined(env: NodeJS.ProcessEnv, key: string): number | undefined {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`Invalid ${key}: ${raw} (expect non-negative integer; 0 = no limit)`);
  }
  return n === 0 ? undefined : n;
}

/** 主链单 run token 硬上限（缺省不设=0；0 表示不限制——护栏靠步数与墙钟，预算是兜底不是限制） */
export function mainTokenCapEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number | undefined {
  return tokenCapOrUndefined(env, 'SUNSHINEX_MAX_TOKENS');
}

/** 子智能体 token 硬上限（缺省不设=0；0 表示不限制，与父级剩余解耦——spawn/graph 两通道同口径） */
export function subagentTokenCapEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number | undefined {
  return tokenCapOrUndefined(env, 'SUNSHINEX_SUBAGENT_TOKEN_CAP');
}

/** team 预算帽（缺省不设=0；0 表示不限制）：任务板整队 tokens 累计上限，超帽后 drain/claim 双前置拦截——
 *  任务留 pending 不失败；消费点为 harness 装配处的 TaskBoard 注入（src/harness/index.ts） */
export function teamTokenCapEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number | undefined {
  return tokenCapOrUndefined(env, 'SUNSHINEX_TEAM_TOKEN_CAP');
}

/** teammate 数量帽（「4 太少」提额）：SUNSHINEX_MAX_TEAMMATES 正整数生效，
 *  未设/空 = 缺省 8（DEFAULT_MAX_TEAMMATES），非正整数 fail-fast 带槽名；消费点 TeamRegistry 构造缺省 */
export function maxTeammatesEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntOrUndefined(env, 'SUNSHINEX_MAX_TEAMMATES') ?? 8;
}

/** 模型调用超时 env 解析（J9b 迁入归口本模块——超时旋钮单点，先例 contextWindowEnv；
 *  对齐 CLAUDE §12「模型调用超时 600s」的可调口径）：SUNSHINEX_MODEL_TIMEOUT_MS 正整数生效，
 * 未设/空串/非正整数静默忽略回适配器内建 600s。**刻意不并入本文件 positiveIntOrUndefined 的
 * fail-fast 口径**（批F 裁决：装配根不打断启动，与 runtime.ts resolveEffortConfig 对非法 env 同宽；
 * 消费点为 runtime.buildModel/buildTierRouterFromChoices 与 model/catalog（/model 切换路径），装配期解析一次） */
export function modelTimeoutMsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number | undefined {
  const raw = env.SUNSHINEX_MODEL_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** O4 recitation 旋钮：SUNSHINEX_RECITE_EVERY 正整数 N = 每 N 新步在链尾追一条目标重申行；
 * 未设/空/非法 = 0（**缺省关**——形态待长任务 A/B 小实验验证后再定缺省,HARNESS-BACKLOG O4）。
 * 刻意软旋钮口径（同 modelTimeoutMsEnv,不 fail-fast）：纯观测/提示增强,误配不应炸装配。
 * 消费点 reactor 步边界（每步解析一次,env 运行期不变先例同款） */
export function reciteEveryEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  const raw = env.SUNSHINEX_RECITE_EVERY;
  if (raw === undefined || raw.trim() === '') return 0;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** 连续自动唤醒上限 env 解析（SUNSHINEX_MAX_WAKE_CHAIN 正整数生效，未设/空=undefined——宿主构造
 *  透传 maxChain，控制器回落 WAKE_MAX_CHAIN_DEFAULT；口径同 maxSteps 族 fail-fast）。消费点：
 *  两宿主 WakeController 构造（serve/session.ts、tui/session.ts）+ 提示词告知行
 *  （harness/prompts/shared.ts sunxLoopLine——数值随配置，装配期求值=会话级常量） */
export function wakeMaxChainEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number | undefined {
  return positiveIntOrUndefined(env, 'SUNSHINEX_MAX_WAKE_CHAIN');
}

/** 连续自动唤醒上限缺省值（B-P1 批二 WAKE 单点化，spec §5.2）：session/wake.ts WakeController
 *  maxChain 缺省与 prompts/shared.ts 提示词告知行同源引用——消「提示词 ~10 × 控制器 10」
 *  双源漂移（harness 不反向 import session 层，常量归本单点；wake.ts 浏览器包叶值导入恒零，
 *  该文件自带同值常量+测试锚同值钉）。数值语义见 wake.ts（合批窗口另置） */
export const WAKE_MAX_CHAIN_DEFAULT = 10;

/** 外部进程并发帽（外部 agent spec §5.1，缺省 10——外部进程是本机资源，帽防失控非限能力）：
 *  SUNSHINEX_EXTERNAL_CONCURRENT 正整数生效，未设/空串/非数字/≤0 归缺省（软旋钮口径同
 *  modelTimeoutMsEnv——误配不炸装配，并发帽有保守缺省可兜）；消费点 ExternalAgentRunner
 *  构造缺省（src/harness/external-agents/runner.ts） */
export const EXTERNAL_CONCURRENT_DEFAULT = 10;

export function externalConcurrentEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  const raw = env.SUNSHINEX_EXTERNAL_CONCURRENT;
  if (raw === undefined || raw.trim() === '') return EXTERNAL_CONCURRENT_DEFAULT;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : EXTERNAL_CONCURRENT_DEFAULT;
}

/** 外置 agent 单轮 deadline 缺省（30min，§11 失控保底量级——命令缺省 1800s 同量级；显式 budget.deadlineAt
 *  优先）：消费点 spawn external 分流（src/harness/subagent.ts） */
export const EXTERNAL_AGENT_DEFAULT_DEADLINE_MS = 30 * 60_000;

/** 外部会话帽/空闲 TTL/取消宽限（external-acp spec §6.5）：正整数生效，非法归缺省（同 externalConcurrentEnv 软旋钮口径） */
export const EXTERNAL_SESSION_CAP_DEFAULT = 12;
export const EXTERNAL_SESSION_TTL_MS_DEFAULT = 30 * 60_000;
export const EXTERNAL_CANCEL_GRACE_MS_DEFAULT = 5000;

function positiveIntFromEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function externalSessionCapEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntFromEnv(env, 'SUNSHINEX_EXTERNAL_SESSION_CAP', EXTERNAL_SESSION_CAP_DEFAULT);
}

export function externalSessionTtlMsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntFromEnv(env, 'SUNSHINEX_EXTERNAL_SESSION_TTL_MS', EXTERNAL_SESSION_TTL_MS_DEFAULT);
}

export function externalCancelGraceMsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntFromEnv(env, 'SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS', EXTERNAL_CANCEL_GRACE_MS_DEFAULT);
}

/** 外置智能体安装态探测超时（external-agent-probe；cli 版本行与 acp initialize 握手竞速共用）：
 *  SUNSHINEX_EXTERNAL_PROBE_TIMEOUT_MS 正整数生效，未设/空/非法归缺省 15s（软旋钮口径同
 *  externalConcurrentEnv——CLI/npx 冷启动实测 >5s，5s 会误报超时） */
export const EXTERNAL_PROBE_TIMEOUT_MS_DEFAULT = 15_000;

export function externalProbeTimeoutMsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntFromEnv(env, 'SUNSHINEX_EXTERNAL_PROBE_TIMEOUT_MS', EXTERNAL_PROBE_TIMEOUT_MS_DEFAULT);
}

/** 外置 agent 单轮 deadline 解析（缺省 EXTERNAL_AGENT_DEFAULT_DEADLINE_MS=30min；SUNSHINEX_EXTERNAL_DEADLINE_MS
 *  正整数覆盖（软旋钮））；显式 timeoutMs 与父预算 deadlineAt 取较早者（父预算恒为硬边界） */
export function externalDeadlineMsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntFromEnv(env, 'SUNSHINEX_EXTERNAL_DEADLINE_MS', EXTERNAL_AGENT_DEFAULT_DEADLINE_MS);
}

export function externalRunDeadlineAt(
  explicitTimeoutMs: number | undefined,
  parentDeadlineAt: number | undefined,
  now: number = Date.now(),
): number {
  const byTimeout = explicitTimeoutMs !== undefined ? now + explicitTimeoutMs : undefined;
  if (byTimeout !== undefined && parentDeadlineAt !== undefined) return Math.min(byTimeout, parentDeadlineAt);
  if (byTimeout !== undefined) return byTimeout;
  if (parentDeadlineAt !== undefined) return parentDeadlineAt;
  return now + externalDeadlineMsEnv();
}

/** HTTP 面动态 timeoutMs 入参拒绝文案（serve external 两域共引） */
export const TIMEOUT_MS_INVALID_MSG = 'timeoutMs must be a positive number (milliseconds)';

/** 可选 timeoutMs 入参解析（probe/initialize/open/prompt 动态墙钟上限）：正数毫秒 → floor；缺席=undefined；非法形状失败 */
export function optionalTimeoutMs(raw: unknown): { ok: true; value?: number } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true };
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return { ok: false };
  return { ok: true, value: Math.floor(raw) };
}

/** teammate 单任务墙钟缺省（30min；SUNSHINEX_TEAMMATE_TASK_TIMEOUT_MS 正整数覆盖（软旋钮）） */
export const TEAMMATE_TASK_TIMEOUT_MS_DEFAULT = 30 * 60_000;

export function teammateTaskTimeoutMsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntFromEnv(env, 'SUNSHINEX_TEAMMATE_TASK_TIMEOUT_MS', TEAMMATE_TASK_TIMEOUT_MS_DEFAULT);
}

/** ACP Registry 清单取数超时缺省（5s；SUNSHINEX_EXTERNAL_REGISTRY_FETCH_TIMEOUT_MS 正整数覆盖（软旋钮）） */
export const EXTERNAL_REGISTRY_FETCH_TIMEOUT_MS_DEFAULT = 5_000;

export function externalRegistryFetchTimeoutMsEnv(env: NodeJS.ProcessEnv = currentSettingsEnv()): number {
  return positiveIntFromEnv(env, 'SUNSHINEX_EXTERNAL_REGISTRY_FETCH_TIMEOUT_MS', EXTERNAL_REGISTRY_FETCH_TIMEOUT_MS_DEFAULT);
}
