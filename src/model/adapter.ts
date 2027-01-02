/** 模型适配层：统一推理接口，多后端可插拔。本件收编契约类型（ModelAdapter/UsageHooks）、LLMConfig、
 *  StubAdapter、OpenAIAdapter（传输底座 + openai profile 薄壳）、createModelAdapter 协议工厂、
 *  ScriptedAdapter 脚本 DSL；传输底座/协议面下沉 transport.ts/wire-profile.ts/wire.openai.ts，
 *  effort 档位原语/三档路由已下沉 effort.ts/router.ts，此处按原路径再导出（对齐 session/runtime.ts
 *  RunOutcome 注释先例），既有 './adapter' 导入点零改动 */
import { ReasoningEffort, ChatRequest, ChatResult } from '../types';
import type { Protocol } from '../types';
import { msg } from '../i18n';
import type { RequestParams } from './request-params';
import type { ModelRetryInfo } from './retry';
import { HttpChatAdapter } from './transport';
import { openaiProfile } from './wire.openai';
import { resolveProfile } from './wire-profile';

// 四件原路径再导出（防既有导入点漂移）：值符号与类型符号各自走 export / export type
export { EFFORT_ORDER, parseEffort, buildFallbackSequence } from './effort';
export { extractUsage, extractPromptTokens, extractCacheTokens, extractCompletionTokens, toWireMessages, toWireTools, parseChatResult } from './wire.openai';
export { ModelRouter } from './router';
export type { RouteHint } from './router';
export { resolveProfile, makeFrameSplitter } from './wire-profile';
export { HttpChatAdapter } from './transport';

/** 用量回调钩子：模型调用完成后回传本次真实 token 用量（无用量回传 0） */
export interface UsageHooks {
  onUsage?: (tokens: number) => void;
  /** prompt tokens（缓存命中率分母，与 cached_tokens 同量纲；端点不回传则永不触发） */
  onPrompt?: (tokens: number) => void;
  /** prompt 缓存命中 tokens（OpenAI 标准 usage.prompt_tokens_details.cached_tokens；端点不回传则永不触发） */
  onCache?: (tokens: number) => void;
  /** 输出 tokens（OpenAI 标准 usage.completion_tokens；token 速度分子。端点不回传则永不触发） */
  onCompletion?: (tokens: number) => void;
  /** 本请求首个增量到达（content/reasoning/tool_call 任一，每请求至多一次；仅流式路触发——
   *  TTFT=请求发出→本钩子，由调用方持请求起点计时。非流式轮整响应一次到达，无 TTFT 语义） */
  onFirstDelta?: () => void;
  /** 思考增量（SSE reasoning_content / reasoning 键）；端点不回传则永不触发 */
  onReasoning?: (delta: string) => void;
  /** 工具入参增量（生成期流式，write/edit 在途进度呈现用）：每批 tool_calls delta 拼装后回传
   *  当前累积快照（index 升序；args=该分片已拼得的原始 JSON 串——未闭合属合法态，语义面仍以
   *  轮终 ChatResult.toolCalls 为唯一权威）。仅流式路触发；节流在消费侧 */
  onToolArgs?: (calls: Array<{ index: number; name?: string; args: string }>) => void;
  /** 请求自动重连旁路（瞬态呈现，不进链/提示词）：即将第 attempt 次重连时回调；
   *  重连成功恢复后回调 null 以移除界面指示 */
  onRetry?: (info: ModelRetryInfo | null) => void;
}

export interface ModelAdapter {
  readonly provider: string;
  /** 展示标签（banner/日志）：缺省回退 provider；openai 侧为「模型名」 */
  readonly label?: string;
  /** 该模型最大上下文 tokens（可选）：run 级窗口解析优先取此（resolveRunWindow）——多源每模型配置窗口的
   *  贯穿通道；未声明回退 SUNSHINEX_CONTEXT_WINDOW / 内置缺省 200k（单模型既有口径） */
  readonly contextWindow?: number;
  /** 能力位声明（J2）：本适配器具备哪些**真实模型**面的显式自述——「真实模型」判定不再以 provider 字符串
   *  近似。OpenAIAdapter 置 { chat: true }；Stub/Scripted 测试桩不置（桩也有 chat 方法，但不算真实模型）。
   *  消费单点：harness/context/summarizer.isModelSummarizer（模型摘要/记忆提取/整理三管线共门禁）——
   *  新增真实 provider 只要声明能力位即自动获得这些能力，静默退化消除 */
  readonly capabilities?: { chat?: boolean };
  /** function calling 轮面：消息视图进、聚合轮结果出（tool_choice auto）；effort 走 req.effort 请求级字段 */
  chat(req: ChatRequest, hooks?: UsageHooks): Promise<ChatResult>;
  /** 流式轮面（可选）：content 增量照旧回调，轮终聚合 ChatResult；未实现者消费方回落非流式 chat */
  chatStream?(req: ChatRequest, onDelta: (t: string) => void, hooks?: UsageHooks): Promise<ChatResult>;
  /** effort 探测缓存读取（§5.2 生效档回执）：请求档经降级探测后的实际生效档；未探测回 undefined（调用方回退请求档） */
  resolvedEffort?(requested: ReasoningEffort): ReasoningEffort | undefined;
  /** 适配器缺省思考强度（配置缺省档，undefined=未配置）；子智能体跟随主对话时继承主模型的缺省档 */
  resolveEffort?(): ReasoningEffort | undefined;
}

/** 占位适配器：不实际调用云端。轮面以 stop 收束回未接线提示，绝不回显 prompt——回显会把系统提示词经渲染层泄露到界面 */
export class StubAdapter implements ModelAdapter {
  readonly provider = 'stub';
  /** 展示标签属界面外观（banner/状态栏）→ msg() 词库双语；错误与答复经 model-error 通道进链 → 英文单语 */
  readonly label = msg('model.stub.label');
  async chat(_req: ChatRequest, hooks?: UsageHooks): Promise<ChatResult> {
    hooks?.onUsage?.(0); // 占位适配器无真实用量
    return {
      finish: 'stop',
      content: '[stub] no real model wired: set SUNSHINEX_API_KEY / SUNSHINEX_BASE_URL / SUNSHINEX_MODEL in ~/.sunshinex/settings.json, then retry',
      toolCalls: [],
    };
  }

  async chatStream(req: ChatRequest, onDelta: (t: string) => void, hooks?: UsageHooks): Promise<ChatResult> {
    const r = await this.chat(req, hooks);
    onDelta(r.content);
    return r;
  }
}

export interface LLMConfig {
  provider: 'openai' | 'stub' | 'scripted';
  baseURL?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  /** 该模型最大上下文 tokens（cfg > SUNSHINEX_CONTEXT_WINDOW > 未声明）：/model 多源每模型窗口的 cfg 通道 */
  contextWindow?: number;
  /** 缺省思考强度（SUNSHINEX_REASONING_EFFORT）：非法值忽略回缺省态（零穿参） */
  reasoningEffort?: ReasoningEffort;
  /** wire 协议闭集（缺省 openai=既有配置零迁移；providers protocol 键两级解析后贯穿） */
  protocol?: Protocol;
  /** 单轮最大输出 tokens（models 条目贯穿；anthropic 必填 max_tokens 消费之——缺省 16384 在 profile 内，
   *  google generationConfig.maxOutputTokens 消费之；openai 不发现状零漂移，params 逃生口照旧） */
  maxOutputTokens?: number;
  /** 该模型是否支持图片输入（providers supportsImages 声明；undefined = 未声明按支持放行——
   *  声明 false 且请求携带 images 时此处 fail-fast 报清晰错误，不再打无效请求） */
  supportsImages?: boolean;
  /** 重试退避基值（毫秒，缺省 1000；指数 ×2 封顶 30s）：测试/低延迟环境旋钮，生产恒缺省 */
  retryDelayMs?: number;
  /** 自定义请求参数（providers models[].params 声明）：装配请求体时原样并入顶层——
   *  协议字段在参数之后装配，同名者以协议为准（写面已拒保留键，此处是结构兜底） */
  params?: RequestParams;
}

/** OpenAI 兼容适配器（Chat Completions 形态）：传输底座 + openai profile 薄壳——原实现收编
 *  transport.ts（协议无关面）与 wire.openai.ts（协议面），类名与构造签名不变，行为零漂移 */
export class OpenAIAdapter extends HttpChatAdapter {
  constructor(cfg: LLMConfig) {
    super(cfg, openaiProfile);
  }
}

/** 协议 → 适配器工厂单点：openai 走具名薄壳（零漂移），其余协议直构底座+profile（闭集守卫在 resolveProfile） */
export function createModelAdapter(cfg: LLMConfig): ModelAdapter {
  const protocol = cfg.protocol ?? 'openai';
  if (protocol === 'openai') return new OpenAIAdapter(cfg);
  return new HttpChatAdapter(cfg, resolveProfile(protocol));
}

/** 脚本步骤（function calling 出牌）：toolCalls 空 = stop 收束（content 即 reply）；多调用即并行批 */
interface ScriptStep {
  /** 本轮旁白（phase 载体，可空） */
  content?: string;
  toolCalls?: Array<{ name: string; args: Record<string, unknown>; id?: string }>;
}

const EXHAUSTED_FALLBACK = '{"done":true}';

/** 脚本字符串步（JSON 文本 DSL）→ 轮结果转译：单工具/并行/done 三形态；坏 JSON → 空批纠偏（原文随 content 供回喂可见） */
export function parseScriptStep(s: string): ChatResult {
  try {
    let parsed = JSON.parse(s) as unknown;
    // 数组畸形归一：数组包装取首元素；裸调用清单整体视为并行动作
    if (Array.isArray(parsed)) {
      const allCalls =
        parsed.length > 0 &&
        parsed.every((c) => !!c && typeof c === 'object' && typeof (c as { tool?: unknown }).tool === 'string');
      parsed = allCalls ? { tools: parsed } : parsed[0];
    }
    const j = parsed as {
      tool?: string;
      input?: unknown;
      tools?: Array<{ tool?: string; input?: Record<string, unknown> }>;
      done?: boolean;
      reply?: string;
    };
    if (parsed === null || typeof parsed !== 'object') throw new Error('not an envelope');
    // tools 误装单工具形态（{"tool":"tools","input":[...]}）归一为并行动作
    let calls: Array<{ tool?: string; input?: Record<string, unknown> }> | undefined = Array.isArray(j.tools) ? j.tools : undefined;
    if (!calls && j.tool === 'tools' && Array.isArray(j.input)) calls = j.input as Array<{ tool?: string; input?: Record<string, unknown> }>;
    if (calls) {
      const converted = calls
        .filter((t): t is { tool: string; input?: Record<string, unknown> } => typeof t?.tool === 'string')
        .map((t, i) => ({ id: `call_${i}`, name: t.tool, argsJson: JSON.stringify(t.input ?? {}) }));
      if (converted.length > 0) return { finish: 'tool_calls', content: '', toolCalls: converted };
    }
    if (typeof j.tool === 'string' && j.tool !== 'tools') {
      return {
        finish: 'tool_calls',
        content: '',
        toolCalls: [{ id: 'call_0', name: j.tool, argsJson: JSON.stringify(j.input && typeof j.input === 'object' ? j.input : {}) }],
      };
    }
    if (j.done === true) return { finish: 'stop', content: j.reply ?? 'Done', toolCalls: [] };
  } catch {
    // 非 JSON 文本：空批纠偏
  }
  return { finish: 'tool_calls', content: s, toolCalls: [] };
}

/** 脚本化适配器：预置决策序列逐步回放（测试/离线兜底）。步骤两态：字符串（JSON 文本 DSL，经 parseScriptStep 转译）与结构化 ScriptStep */
export class ScriptedAdapter implements ModelAdapter {
  readonly provider = 'scripted';
  private i = 0;
  constructor(private steps: Array<string | ScriptStep>) {}

  private next(): string | ScriptStep {
    const s = this.steps[this.i];
    this.i = Math.min(this.i + 1, this.steps.length - 1);
    return s ?? EXHAUSTED_FALLBACK;
  }

  /** 轮面：字符串步骤经 DSL 转译（parseScriptStep 单点）；结构化步骤直接出牌；usage 记 0（脚本化回放无真实用量） */
  async chat(_req: ChatRequest, hooks?: UsageHooks): Promise<ChatResult> {
    hooks?.onUsage?.(0);
    const s = this.next();
    if (typeof s === 'string') return parseScriptStep(s);
    if (s.toolCalls && s.toolCalls.length > 0) {
      return {
        finish: 'tool_calls',
        content: s.content ?? '',
        toolCalls: s.toolCalls.map((t, i) => ({ id: t.id ?? `call_${i}`, name: t.name, argsJson: JSON.stringify(t.args) })),
      };
    }
    return { finish: 'stop', content: s.content ?? '', toolCalls: [] };
  }

  async chatStream(_req: ChatRequest, onDelta: (t: string) => void, hooks?: UsageHooks): Promise<ChatResult> {
    const r = await this.chat(_req, hooks);
    for (const ch of r.content) onDelta(ch);
    return r;
  }
}
