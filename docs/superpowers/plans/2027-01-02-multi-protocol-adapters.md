# 多协议适配层（openai / anthropic / google）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** providers 配置新增 `protocol` 闭集维度（openai/anthropic/google），底层适配器拆为「传输底座 + 三协议 wire profile」，上层（装配/daemon/CLI/TUI/GUI）贯穿支持，存量 openai 配置行为零漂移。

**Architecture:** 方案 A（组合式）——协议无关面（重试/超时/中断合并、effort 探测环、cache-key 探测缝、SSE 分帧、流式聚合态机、usage 四钩子管线）收编进 `transport.ts` 的 `HttpChatAdapter`；每协议一个纯函数 profile 模块实现同一 `WireProfile` 闭集接口；`OpenAIAdapter` 变薄壳（底座+openai profile）行为零漂移。规范形（`ChatMessage` 等）不变，仅加性扩展 `reasoningSignature`。

**Tech Stack:** TypeScript strict + Node ≥22.12（原生 fetch + 手写 SSE 解析，**零新依赖**）；node:test 单测（`*.test.ts` 与被测同目录，统一 `pnpm test`）。

**Spec:** `docs/superpowers/specs/2027-01-02-multi-protocol-adapters-design.md`（本计划从 spec 论证，执行者两件同读。接口与 spec §4.2 的四处精化见 Task 1「接口精化注记」——语义不变，形签名以本计划为准）。

## Global Constraints

- TS strict 零报错才可提交；`pnpm build`（gate-run build）+ `pnpm test`（gate-run test）+ `pnpm selfcheck` + `pnpm arch-check` 四门全绿为收口门。
- 零新依赖：三协议全部原生 `node:fetch` + 手写 SSE 解析，无 SDK。
- 前缀缓存（§10）：协议编码是确定性纯函数——每协议必有「同输入两次编码逐字节同」断言；新进上下文装配面零时间戳/随机/时变源。
- Task 1 红线：重组后**既有 model 层测试文件不改一字**全绿（零行为漂移证明）。
- 外观双语：界面文案一律词库 `msg()`（i18n 键 = messages 定义 + locales en/zh 三件同批）；写链面恒英文单语。模型产出不译。
- 随机 id 纪律：本设计无随机 id（google `call_N` 为确定性序号生成，不涉 `src/ids.ts`）。
- REPO-MAP 登记随批：新叶文件随引入提交登记 `docs/agents/REPO-MAP.md:60` 的 `model/` 行；删除的文件（`wire.ts`/`usage.ts`）从该行摘除，零悬空。
- 定向测试命令：`pnpm build && node --test dist/model/<file>.test.js`（tsconfig outDir=dist/rootDir=src；全量门恒走 `pnpm test`）。
- 提交信息：conventional 中文风格（`feat(model)/feat(config)/feat(daemon)/feat(gui)/test(model)` 前缀），一事一提交。
- 并行会话纪律：开工前 `git status` 盘点树面，在飞批文件（非本计划改动面）原样避开；提交只 `git add` 本任务清单文件。

---

### Task 1: 契约扩展 + wire-profile 闭集件 + openai profile 平移 + transport 底座（零漂移重组）

**Files:**
- Modify: `src/types.ts`（Protocol 类型 + ChatMessage/ChatResult 加 `reasoningSignature?`）
- Create: `src/model/wire-profile.ts`
- Create: `src/model/wire.openai.ts`（自 `wire.ts`/`usage.ts` 平移 + profile 包装）
- Create: `src/model/transport.ts`
- Create: `src/model/wire-profile.test.ts`、`src/model/wire.openai.test.ts`
- Delete: `src/model/wire.ts`、`src/model/usage.ts`
- Modify: `src/model/adapter.ts`（LLMConfig 扩展 + OpenAIAdapter 薄壳 + 再导出面刷新）
- Modify: `src/model/effort.ts`（删 `isUnsupportedEffortError`，留 `buildFallbackSequence`）
- Modify: `docs/agents/REPO-MAP.md:60`

**Interfaces（后续任务依赖的精确签名）:**

```ts
// src/types.ts 新增/扩展
export type Protocol = 'openai' | 'anthropic' | 'google';
// ChatMessage assistant 分支与 ChatResult 各加：reasoningSignature?: string

// src/model/wire-profile.ts
export interface UsageValues { usage: number; prompt: number; cache: number; completion: number }
export type StreamDelta =
  | { kind: 'text'; text: string }
  | { kind: 'reasoning'; text: string; signatureDelta?: string }
  | { kind: 'tool'; index: number; id?: string; name?: string; argsDelta?: string }
  | { kind: 'finish'; toolCalls: boolean }
  | { kind: 'usage'; usage: UsageValues };
export interface EncodeInput {
  messages: ChatMessage[]; tools?: ChatTool[]; model: string;
  effort?: ReasoningEffort; maxOutputTokens?: number; stream: boolean; params?: RequestParams;
}
export interface AugmentFlags { cacheKeyRejected: boolean; model: string }
export interface WireProfile {
  readonly id: Protocol;
  readonly defaultBaseUrl: string;
  readonly errorPrefix: string;   // 'OpenAI' | 'Anthropic' | 'Google'——错误统一形 `<errorPrefix> request failed: <status> <detail>`
  requestTarget(baseURL: string, apiKey: string, model: string, stream: boolean): { url: string; headers: Record<string, string> };
  encodeBody(input: EncodeInput): Record<string, unknown>;
  augmentBody(body: Record<string, unknown>, flags: AugmentFlags): Record<string, unknown>;
  parseResponse(data: unknown): ChatResult;
  openStreamParser(): { parse(frame: string): StreamDelta[] };
  extractUsage(data: unknown): UsageValues;
  encodeEffort(effort: ReasoningEffort): Record<string, unknown> | null;  // null=该档不发（省略且零探测）
  isUnsupportedEffortError(e: unknown): boolean;
  isUnsupportedCacheKeyError?(status: number, detail: string): boolean;
}
export function resolveProfile(protocol: Protocol): WireProfile;
export function makeFrameSplitter(): { push(chunk: Uint8Array): string[]; flush(): string[] };

// src/model/transport.ts
export class HttpChatAdapter implements ModelAdapter {
  constructor(cfg: LLMConfig, profile: WireProfile);
  // ModelAdapter 全实现：provider=label=contextWindow=capabilities=chat/chatStream=resolvedEffort=resolveEffort
}

// src/model/adapter.ts 新增工厂
export function createModelAdapter(cfg: LLMConfig): ModelAdapter;  // protocol 缺省 'openai'
```

**接口精化注记（vs spec §4.2，语义不变）：** ①`requestTarget` 增 `apiKey` 形参（鉴权头属端点面，profile 无状态不可持钥）；②`augmentBody` 经 `AugmentFlags.model` 供给模型名（openai cache key = `${model}:${hash}` 派生）；③`parseStreamFrame` → `openStreamParser()` 有状态解析器（anthropic usage 跨 message_start/message_delta 帧装配、google functionCall 流内序号计数）；④增 `errorPrefix`（错误统一形前缀）。本计划内后续任务全部按本注记签名实现。

- [ ] **Step 1: types.ts 契约扩展**

`src/types.ts`：`Protocol` 类型登记在 `ReasoningEffort` 附近；`ChatMessage` assistant 分支与 `ChatResult` 各加可选字段（注释写业务规则：anthropic thinking 签名载体，带工具轮 Anthropic 硬约束缺签名 400；旧协议 undefined 零穿参）：

```ts
/** wire 协议闭集（model/wire-profile resolveProfile 单点消费；providers protocol 键值域同此） */
export type Protocol = 'openai' | 'anthropic' | 'google';
```

assistant 分支加：

```ts
  | { role: 'assistant'; content: string | null; toolCalls?: ToolCallSpec[]; reasoning?: string; reasoningSignature?: string }
```

`ChatResult` 加（注释同口径）：

```ts
  reasoningSignature?: string;
```

- [ ] **Step 2: 新建 wire-profile.ts（接口 + 注册表 + 分帧器）**

```ts
/** wire profile 闭集接口与共用件：三协议各自实现同一 profile，传输底座（transport.ts）只认本接口。
 *  规范形 → 协议 JSON 的编码/解码全收此层纯函数——协议差异不渗入提示词装配面（§10：编码确定性
 *  纯函数，相邻帧前缀稳定零影响）。Protocol 类型本体登记 src/types.ts（config 层 type-only 引用，
 *  维持 config↔model 零反向依赖——config/effort 叶先例）。 */
import type { ChatMessage, ChatResult, ChatTool, Protocol, ReasoningEffort } from '../types';
import type { RequestParams } from './request-params';

/** usage 四钩子同源值包（协议各形 → 统一量纲） */
export interface UsageValues { usage: number; prompt: number; cache: number; completion: number }

/** 流式归一增量事件：三协议流帧差异全吸收在各自 openStreamParser，底座聚合态机只认本形 */
export type StreamDelta =
  | { kind: 'text'; text: string }
  | { kind: 'reasoning'; text: string; signatureDelta?: string }
  | { kind: 'tool'; index: number; id?: string; name?: string; argsDelta?: string }
  | { kind: 'finish'; toolCalls: boolean }
  | { kind: 'usage'; usage: UsageValues };

/** 编码入参：messages 已过 resolveImageRefs（images-cache 地址回水 dataURL 在 wire 边界） */
export interface EncodeInput {
  messages: ChatMessage[];
  tools?: ChatTool[];
  model: string;
  effort?: ReasoningEffort;
  maxOutputTokens?: number;
  stream: boolean;
  /** 自定义请求参数（providers models[].params）：请求体顶层先铺，协议字段后列同名覆盖（三协议同语义） */
  params?: RequestParams;
}

/** 传输探测态：cache-key 拒收记忆位（openai 消费，他协议忽略）+ 模型名（cache key 派生） */
export interface AugmentFlags { cacheKeyRejected: boolean; model: string }

export interface WireProfile {
  readonly id: Protocol;
  /** 协议缺省 API 根（cfg.baseURL/env 均缺席时兜底；providers 条目 baseUrl 必填，本值仅 LLMConfig 直构兜底） */
  readonly defaultBaseUrl: string;
  /** 错误统一形前缀：`<errorPrefix> request failed: <status> <detail>`（effort 不支持识别按此形判据） */
  readonly errorPrefix: string;
  /** 端点地址与鉴权头（baseURL 尾斜杠归一在实现内做；stream 决定 google 流式 action） */
  requestTarget(baseURL: string, apiKey: string, model: string, stream: boolean): { url: string; headers: Record<string, string> };
  /** 规范形 → 协议请求体（含协议私有装饰；params 在实现内先铺、协议字段后列同名覆盖） */
  encodeBody(input: EncodeInput): Record<string, unknown>;
  /** 请求体协议私有修饰（探测缝）：openai=自动缓存路由键（flags.cacheKeyRejected 置真即省略）；他协议恒等 */
  augmentBody(body: Record<string, unknown>, flags: AugmentFlags): Record<string, unknown>;
  /** 非流式响应 JSON → 轮聚合结果 */
  parseResponse(data: unknown): ChatResult;
  /** 流式解析器（每请求一个实例）：跨帧状态归实现（anthropic usage 两帧装配/google 调用序号）；
   *  未知事件类型/非 JSON 数据行忽略（未知可判定回退） */
  openStreamParser(): { parse(frame: string): StreamDelta[] };
  /** 响应 JSON → usage 四值 */
  extractUsage(data: unknown): UsageValues;
  /** effort 档位 → 协议参数块；null = 该档不发（省略且零探测——anthropic/google 的 none 语义） */
  encodeEffort(effort: ReasoningEffort): Record<string, unknown> | null;
  /** 端点不支持 effort 参数的识别（统一错误形上判据；网络/鉴权/限流/服务端错误不降级照常抛出） */
  isUnsupportedEffortError(e: unknown): boolean;
  /** 端点不支持自动缓存路由键的识别（仅 openai 实现；他协议不实现=底座零探测） */
  isUnsupportedCacheKeyError?(status: number, detail: string): boolean;
}

/** 闭集注册表：协议 → profile 单点（resolveProfile 唯一消费；新协议=本表新增一行）。
 *  anthropic/google 随后续任务落件注册——未注册协议在工厂层即抛错（闭集守卫） */
const PROFILES: Partial<Record<Protocol, WireProfile>> = {
  openai: openaiProfile,
};

/** 闭集工厂单点（装配面唯一入口消费） */
export function resolveProfile(protocol: Protocol): WireProfile {
  const p = PROFILES[protocol];
  if (p === undefined) throw new Error(`no wire profile registered for protocol: ${protocol}`);
  return p;
}

/** SSE 分帧共用件：\n\n 切帧、跨 chunk 余量缓冲（TextDecoder 流式解码）。三协议切帧规则同形，
 *  差异只在帧内解析（profile.openStreamParser） */
export function makeFrameSplitter(): { push(chunk: Uint8Array): string[]; flush(): string[] } {
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    push(chunk: Uint8Array): string[] {
      buffer += decoder.decode(chunk, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      return frames;
    },
    flush(): string[] {
      const rest = buffer;
      buffer = '';
      return rest.trim() !== '' ? [rest] : [];
    },
  };
}
```

`openaiProfile` 的 import 指向 Step 3 的 `./wire.openai`（`import { openaiProfile } from './wire.openai'`）。

- [ ] **Step 3: 新建 wire.openai.ts（平移 + profile 包装）**

`toWireMessages`/`toWireTools`/`parseChatResult` 三函数**从 `src/model/wire.ts` 逐字搬移**（含全部注释）；`extractUsage`/`extractPromptTokens`/`extractCacheTokens`/`extractCompletionTokens` 四函数**从 `src/model/usage.ts` 逐字搬移**。然后加 profile 包装（文件头注写明：openai 协议=Chat Completions 形态，闭集语义钉死；第三方兼容端点事实标准面）：

```ts
import { createHash } from 'node:crypto';
import type { ChatResult, ReasoningEffort } from '../types';
import type { AugmentFlags, EncodeInput, StreamDelta, UsageValues, WireProfile } from './wire-profile';

/** openai 协议 wire profile：Chat Completions 形态（闭集语义钉死——第三方端点事实标准面；
 *  Responses API 留加性扩位第四件，本件语义不变）。toWireMessages/toWireTools/parseChatResult
 *  与 usage 四提取器自 wire.ts/usage.ts 平移，行为逐字节零漂移 */
export const openaiProfile: WireProfile = {
  id: 'openai',
  defaultBaseUrl: 'https://api.openai.com/v1',
  errorPrefix: 'OpenAI',

  requestTarget(baseURL: string, apiKey: string): { url: string; headers: Record<string, string> } {
    return { url: `${baseURL.replace(/\/+$/, '')}/chat/completions`, headers: { Authorization: `Bearer ${apiKey}` } };
  },

  encodeBody(input: EncodeInput): Record<string, unknown> {
    return {
      // 自定义请求参数先铺：协议字段在其后列装配，同名者以协议为准
      ...(input.params ?? {}),
      model: input.model,
      messages: toWireMessages(input.messages),
      ...(input.stream ? { stream: true, stream_options: { include_usage: true } } : {}),
      tool_choice: 'auto',
      ...(input.tools !== undefined && input.tools.length > 0 ? { tools: toWireTools(input.tools) } : {}),
    };
  },

  /** 自动缓存路由键（OpenAI 标准 prompt_cache_key）：按请求静态前缀（首条 system 消息）摘要派生；
   *  用户经 params 显式声明时不覆盖；端点拒收记忆位置真后省略（形态回旧版） */
  augmentBody(body: Record<string, unknown>, flags: AugmentFlags): Record<string, unknown> {
    if (flags.cacheKeyRejected || body['prompt_cache_key'] !== undefined) return body;
    const msgs = Array.isArray(body['messages']) ? (body['messages'] as Array<{ role?: unknown; content?: unknown }>) : [];
    const first = msgs[0];
    const prefix = first !== undefined && first.role === 'system' && typeof first.content === 'string' ? first.content : '';
    return { ...body, prompt_cache_key: `${flags.model}:${createHash('sha256').update(prefix).digest('hex').slice(0, 32)}` };
  },

  parseResponse(data: unknown): ChatResult {
    return parseChatResult(data);
  },

  openStreamParser(): { parse(frame: string): StreamDelta[] } {
    return { parse: (frame: string) => parseOpenAiFrame(frame) };
  },

  extractUsage(data: unknown): UsageValues {
    return {
      usage: extractUsage(data),
      prompt: extractPromptTokens(data),
      cache: extractCacheTokens(data),
      completion: extractCompletionTokens(data),
    };
  },

  /** effort 直传（七档闭集值原样；不支持由探测环逐档降级——现款语义零漂移） */
  encodeEffort(effort: ReasoningEffort): Record<string, unknown> | null {
    return { reasoning_effort: effort };
  },

  isUnsupportedEffortError(e: unknown): boolean {
    const msg = e instanceof Error ? e.message : '';
    const m = /request failed: (\d{3})/.exec(msg);
    return m !== null && (Number(m[1]) === 400 || Number(m[1]) === 422) && /reasoning[_ ]effort/i.test(msg);
  },

  /** 400/422 且错误消息点名该参数（网络/鉴权/限流/服务端错误不降级） */
  isUnsupportedCacheKeyError(status: number, detail: string): boolean {
    return (status === 400 || status === 422) && /prompt[_ ]cache[_ ]key/i.test(detail);
  },
};

/** 单 SSE 帧 → 归一增量事件（自原 chatStream 帧内解析逐字抽出；处理序 reasoning→content→tool→finish→usage 与现款一致） */
function parseOpenAiFrame(frame: string): StreamDelta[] {
  const deltas: StreamDelta[] = [];
  for (const line of frame.split('\n')) {
    const data = line.replace(/^data:\s*/, '');
    if (!data || data === '[DONE]') continue;
    try {
      const ev = JSON.parse(data) as {
        choices?: Array<{
          delta?: {
            content?: string;
            reasoning_content?: string;
            reasoning?: string;
            tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }>;
          };
          finish_reason?: string;
        }>;
      };
      const choice = ev.choices?.[0];
      const d = choice?.delta;
      const reason = d?.reasoning_content ?? d?.reasoning;
      if (reason) deltas.push({ kind: 'reasoning', text: reason });
      if (d?.content) deltas.push({ kind: 'text', text: d.content });
      for (const tc of d?.tool_calls ?? []) {
        deltas.push({
          kind: 'tool',
          index: tc.index,
          ...(tc.id !== undefined ? { id: tc.id } : {}),
          ...(tc.function?.name !== undefined ? { name: tc.function.name } : {}),
          ...(tc.function?.arguments !== undefined ? { argsDelta: tc.function.arguments } : {}),
        });
      }
      if (choice?.finish_reason === 'tool_calls') deltas.push({ kind: 'finish', toolCalls: true });
      const usage: UsageValues = {
        usage: extractUsage(ev),
        prompt: extractPromptTokens(ev),
        cache: extractCacheTokens(ev),
        completion: extractCompletionTokens(ev),
      };
      if (usage.usage > 0 || usage.prompt > 0 || usage.cache > 0 || usage.completion > 0) deltas.push({ kind: 'usage', usage });
    } catch {
      // 非 JSON 的 data 行（服务端注释/心跳）忽略，不中断流
    }
  }
  return deltas;
}
```

- [ ] **Step 4: 新建 transport.ts（HttpChatAdapter 底座）**

自 `adapter.ts` 的 `OpenAIAdapter` 收编协议无关面，逐字平移 `waitRetry`/`doFetch`（重试判据/退避/Retry-After/AbortSignal.any 合并/超时全段注释一并搬移）并参数化：

```ts
/** HTTP 传输底座：协议无关面收编（自 OpenAIAdapter 拆件）——doFetch 重试/超时/中断合并、effort
 *  泛化探测环、cache-key 探测缝、SSE 分帧+流式聚合态机、usage 四钩子管线、图片守卫。
 *  协议面全部经 WireProfile 注入（wire-profile.ts 闭集接口）；OpenAIAdapter = 本底座 + openai
 *  profile 薄壳。零行为漂移：既有 model 层测试不改一字全绿为证。 */
import type { ChatRequest, ChatResult, ReasoningEffort, ToolCallSpec } from '../types';
import type { LLMConfig, ModelAdapter, UsageHooks } from './adapter';
import { contextWindowEnv } from '../config/termination-config';
import { parseEffort } from '../config/effort';
import { buildFallbackSequence } from './effort';
import { resolveImageRefs } from './image-ref';
import { RETRY_BASE_DELAY_MS, MAX_REQUEST_RETRIES, isRetryableHttpStatus, isRetryableNetworkError, networkErrorReason, parseRetryAfter, retryBackoffMs, type ModelRetryInfo } from './retry';
import { makeFrameSplitter, resolveProfile, type EncodeInput, type UsageValues, type WireProfile } from './wire-profile';

export class HttpChatAdapter implements ModelAdapter {
  readonly provider: string;
  readonly label: string;
  readonly contextWindow: number | undefined;
  readonly capabilities: { chat?: boolean } = { chat: true };
  protected readonly profile: WireProfile;
  private baseURL: string;
  private apiKey: string;
  private model: string;
  private timeoutMs: number;
  private retryDelayMs: number;
  private effort: ReasoningEffort | undefined;
  private readonly supportsImages: boolean | undefined;
  private readonly params: EncodeInput['params'];
  private readonly maxOutputTokens: number | undefined;
  private effortResolved?: { requested: ReasoningEffort; resolved: ReasoningEffort };
  private effortUnsupported = new Set<ReasoningEffort>();
  private cacheKeyRejected = false;

  constructor(cfg: LLMConfig, profile: WireProfile) {
    this.profile = profile;
    this.provider = profile.id;
    this.baseURL = cfg.baseURL ?? process.env.SUNSHINEX_BASE_URL ?? profile.defaultBaseUrl;
    this.apiKey = cfg.apiKey ?? process.env.SUNSHINEX_API_KEY ?? '';
    this.model = cfg.model ?? process.env.SUNSHINEX_MODEL ?? 'gpt-4o-mini';
    this.label = this.model;
    this.contextWindow = cfg.contextWindow ?? contextWindowEnv();
    this.timeoutMs = cfg.timeoutMs ?? 600_000;
    this.retryDelayMs = cfg.retryDelayMs ?? RETRY_BASE_DELAY_MS;
    this.effort = cfg.reasoningEffort ?? parseEffort(process.env.SUNSHINEX_REASONING_EFFORT);
    this.supportsImages = cfg.supportsImages;
    this.params = cfg.params;
    this.maxOutputTokens = cfg.maxOutputTokens;
  }

  resolveEffort(): ReasoningEffort | undefined { return this.effort; }
  resolvedEffort(requested: ReasoningEffort): ReasoningEffort | undefined {
    return this.effortResolved?.requested === requested ? this.effortResolved.resolved : undefined;
  }

  // waitRetry：自 adapter.ts 逐字平移（可中断退避，Esc/Ctrl+C 即刻退出）
  private async waitRetry(delayMs: number, signal?: AbortSignal): Promise<void> { /* 原样 */ }

  // doFetch：原样平移，仅两处参数化——fetch(target.url, { headers: { 'Content-Type': 'application/json', ...target.headers }, ... })；
  // 错误消息形 this.profile.errorPrefix（requestError 移本类：`new Error(\`${this.profile.errorPrefix} request failed: ${resp.status}${detail ? ` ${detail}` : ''}\`)`）
  private async doFetch(target: { url: string; headers: Record<string, string> }, body: Record<string, unknown>, signal?: AbortSignal, hooks?: UsageHooks): Promise<Response> { /* 原样平移 */ }

  private async requestError(resp: Response): Promise<Error> { /* 原样平移，前缀换 errorPrefix */ }

  /** effort 感知编码：effective 档同源进 encodeBody（协议 max_tokens↔budget 约束一致）与 encodeEffort（参数块） */
  private encodeWithEffort(input: EncodeInput, effortOverride: ReasoningEffort | undefined): Record<string, unknown> {
    const effective = effortOverride ?? input.effort ?? this.effort;
    const body = this.profile.encodeBody(effective !== undefined ? { ...input, effort: effective } : input);
    if (effective !== undefined) {
      const block = this.profile.encodeEffort(effective);
      if (block !== null) return { ...body, ...block };
    }
    return body;
  }

  /** 发送单点（augment 探测缝）：cache-key 拒收探测仅当自动键在场（params 显式声明不探测——现款语义） */
  private async sendAugmented(target: { url: string; headers: Record<string, string> }, input: EncodeInput, effortOverride: ReasoningEffort | undefined, signal?: AbortSignal, hooks?: UsageHooks): Promise<Response> {
    const plain = this.encodeWithEffort(input, effortOverride);
    const hadAutoKeyable = plain['prompt_cache_key'] === undefined;
    const body = this.profile.augmentBody(plain, { cacheKeyRejected: this.cacheKeyRejected, model: this.model });
    const resp = await this.doFetch(target, body, signal, hooks);
    if (resp.ok || !hadAutoKeyable || this.profile.isUnsupportedCacheKeyError === undefined) return resp;
    const detail = (await resp.clone().text().catch(() => '')).slice(0, 300);
    if (!this.profile.isUnsupportedCacheKeyError(resp.status, detail)) return resp;
    this.cacheKeyRejected = true;
    return this.doFetch(target, this.profile.augmentBody(plain, { cacheKeyRejected: true, model: this.model }), signal, hooks);
  }

  /** effort 泛化探测环：请求档按降级序列逐档试探（仅参数不支持类错误降级），探测结果缓存后直发生效档；
   *  encodeEffort=null 档（anthropic/google none）零探测直接省略 */
  private async sendWithEffort(input: EncodeInput, signal?: AbortSignal, hooks?: UsageHooks): Promise<Response> {
    const target = this.profile.requestTarget(this.baseURL, this.apiKey, this.model, input.stream);
    const effort = input.effort ?? this.effort;
    if (effort === undefined) return this.sendAugmented(target, input, undefined, signal, hooks);
    const cached = this.effortResolved?.requested === effort ? this.effortResolved.resolved : undefined;
    if (cached !== undefined) return this.sendAugmented(target, input, cached, signal, hooks);
    const seq = buildFallbackSequence(effort).filter((e) => !this.effortUnsupported.has(e));
    for (const e of seq) {
      const resp = await this.sendAugmented(target, input, e, signal, hooks);
      if (resp.ok) {
        this.effortResolved = { requested: effort, resolved: e };
        return resp;
      }
      const err = await this.requestError(resp);
      if (!this.profile.isUnsupportedEffortError(err)) throw err;
      this.effortUnsupported.add(e);
    }
    return this.sendAugmented(target, input, undefined, signal, hooks); // 全序列不支持：省略参数，用模型默认
  }

  private emitUsage(data: unknown, hooks?: UsageHooks): void {
    const u = this.profile.extractUsage(data);
    hooks?.onCache?.(u.cache);
    hooks?.onPrompt?.(u.prompt);
    hooks?.onCompletion?.(u.completion);
    hooks?.onUsage?.(u.usage);
  }

  /** 图片输入守卫：原样平移（错误文案英文单语——daemon 侧进 model-error 通道） */
  private guardImages(req: ChatRequest): void { /* 原样 */ }

  private toEncodeInput(req: ChatRequest, stream: boolean): EncodeInput {
    return {
      messages: resolveImageRefs(req.messages),
      ...(req.tools !== undefined && req.tools.length > 0 ? { tools: req.tools } : {}),
      model: this.model,
      ...(req.effort !== undefined ? { effort: req.effort } : {}),
      ...(this.maxOutputTokens !== undefined ? { maxOutputTokens: this.maxOutputTokens } : {}),
      stream,
      ...(this.params !== undefined ? { params: this.params } : {}),
    };
  }

  async chat(req: ChatRequest, hooks?: UsageHooks): Promise<ChatResult> {
    if (!this.apiKey) throw new Error('SUNSHINEX_API_KEY is not configured');
    this.guardImages(req);
    try {
      const resp = await this.sendWithEffort(this.toEncodeInput(req, false), req.signal, hooks);
      if (!resp.ok) throw await this.requestError(resp);
      const data = (await resp.json()) as unknown;
      const r = this.profile.parseResponse(data);
      this.emitUsage(data, hooks);
      return r;
    } catch (e) {
      if (req.signal?.aborted) throw new Error('Task interrupted');
      if (e instanceof Error && e.name === 'AbortError') throw new Error('Model call timed out');
      throw e;
    }
  }

  /** 流式轮面：SSE 分帧共用件 + 归一事件进聚合态机（text/reasoning/signature/tool 分片按 index 拼装/
   *  finish/usage——原 chatStream 聚合逻辑收编；tool 生成期快照 onToolArgs 节流在消费侧） */
  async chatStream(req: ChatRequest, onDelta: (t: string) => void, hooks?: UsageHooks): Promise<ChatResult> {
    if (!this.apiKey) throw new Error('SUNSHINEX_API_KEY is not configured');
    this.guardImages(req);
    try {
      const resp = await this.sendWithEffort(this.toEncodeInput(req, true), req.signal, hooks);
      if (!resp.ok || !resp.body) throw await this.requestError(resp);
      let full = '';
      let reasoningFull = '';
      let signatureFull = '';
      const shards = new Map<number, { id?: string; name?: string; args: string }>();
      let finish: ChatResult['finish'] = 'stop';
      const splitter = makeFrameSplitter();
      const parser = this.profile.openStreamParser();
      let firstDeltaFired = false;
      const fireFirstDelta = (): void => {
        if (firstDeltaFired) return;
        firstDeltaFired = true;
        hooks?.onFirstDelta?.();
      };
      const handle = (d: StreamDelta): void => {
        if (d.kind === 'text') {
          fireFirstDelta();
          full += d.text;
          onDelta(d.text);
        } else if (d.kind === 'reasoning') {
          fireFirstDelta();
          reasoningFull += d.text;
          if (d.signatureDelta !== undefined) signatureFull += d.signatureDelta;
          hooks?.onReasoning?.(d.text);
        } else if (d.kind === 'tool') {
          fireFirstDelta();
          const shard = shards.get(d.index) ?? { args: '' };
          if (d.id !== undefined) shard.id = d.id;
          if (d.name !== undefined) shard.name = d.name;
          if (d.argsDelta !== undefined) shard.args += d.argsDelta;
          shards.set(d.index, shard);
        } else if (d.kind === 'finish') {
          finish = d.toolCalls ? 'tool_calls' : 'stop';
        } else {
          if (d.usage.cache > 0) hooks?.onCache?.(d.usage.cache);
          if (d.usage.prompt > 0) hooks?.onPrompt?.(d.usage.prompt);
          if (d.usage.completion > 0) hooks?.onCompletion?.(d.usage.completion);
          if (d.usage.usage > 0) hooks?.onUsage?.(d.usage.usage);
        }
      };
      const snapshotToolArgs = (): void => {
        if (hooks?.onToolArgs === undefined) return;
        hooks.onToolArgs([...shards.entries()].sort((a, b) => a[0] - b[0]).map(([index, s]) => ({ index, ...(s.name !== undefined ? { name: s.name } : {}), args: s.args })));
      };
      for await (const chunk of resp.body) {
        const frames = splitter.push(chunk);
        for (const frame of frames) {
          let sawTool = false;
          for (const d of parser.parse(frame)) {
            if (d.kind === 'tool') sawTool = true;
            handle(d);
          }
          if (sawTool) snapshotToolArgs();
        }
      }
      for (const frame of splitter.flush()) {
        for (const d of parser.parse(frame)) handle(d);
      }
      const toolCalls: ToolCallSpec[] = [...shards.keys()].sort((a, b) => a - b).map((i) => {
        const s = shards.get(i)!;
        return { id: s.id ?? `call_${i}`, name: s.name ?? '', argsJson: s.args };
      });
      return {
        finish,
        content: full,
        toolCalls: finish === 'tool_calls' ? toolCalls : [],
        ...(reasoningFull !== '' ? { reasoning: reasoningFull } : {}),
        ...(signatureFull !== '' ? { reasoningSignature: signatureFull } : {}),
      };
    } catch (e) {
      if (req.signal?.aborted) throw new Error('Task interrupted');
      if (e instanceof Error && e.name === 'AbortError') throw new Error('Model call timed out');
      throw e;
    }
  }
}
```

执行注记：①`waitRetry`/`doFetch`/`requestError`/`guardImages` 四方法**从 adapter.ts 原样搬移**（含全部注释），仅 doFetch 的 fetch 行与 requestError 前缀按上文参数化；②原 `promptCacheKeyOf`/`doFetchWithCacheKey`/`emitUsage`/`chatStream` 内联逻辑**删除**（职责已分属 profile.augmentBody 与本件聚合态机），零残渣。

- [ ] **Step 5: adapter.ts 改薄壳 + 再导出面刷新 + effort.ts 删死函数**

`src/model/adapter.ts`：
1. `LLMConfig` 加字段（注释：protocol 缺省 openai=既有配置零迁移；maxOutputTokens=anthropic 必填 max_tokens/google generationConfig 消费，openai 不发）：

```ts
import type { Protocol } from '../types';
// LLMConfig 内加：
  /** wire 协议闭集（缺省 openai=既有配置零迁移；providers protocol 键两级解析后贯穿） */
  protocol?: Protocol;
  /** 单轮最大输出 tokens（models 条目贯穿；anthropic 必填 max_tokens 消费之——缺省 16384 在 profile 内，
   *  google generationConfig.maxOutputTokens 消费之；openai 不发现状零漂移，params 逃生口照旧） */
  maxOutputTokens?: number;
```

2. `OpenAIAdapter` 换薄壳（类名/构造签名/导出不变，runtime.ts 既有导入点零改动；原传输/编排/SSE/探测实现删除，注释写明收编去向）：

```ts
import { HttpChatAdapter } from './transport';
import { openaiProfile } from './wire.openai';

/** OpenAI 兼容适配器（Chat Completions 形态）：传输底座 + openai profile 薄壳——原实现收编
 *  transport.ts（协议无关面）与 wire.openai.ts（协议面），类名与构造签名不变，行为零漂移 */
export class OpenAIAdapter extends HttpChatAdapter {
  constructor(cfg: LLMConfig) {
    super(cfg, openaiProfile);
  }
}
```

3. 工厂单点（adapter.ts，ModelSwitcher/runtime 装配面唯一入口）：

```ts
import { resolveProfile } from './wire-profile';

/** 协议 → 适配器工厂单点：openai 走具名薄壳（零漂移），其余协议直构底座+profile（闭集守卫在 resolveProfile） */
export function createModelAdapter(cfg: LLMConfig): ModelAdapter {
  const protocol = cfg.protocol ?? 'openai';
  if (protocol === 'openai') return new OpenAIAdapter(cfg);
  return new HttpChatAdapter(cfg, resolveProfile(protocol));
}
```

4. 再导出面刷新：`toWireMessages/toWireTools/parseChatResult/extractUsage/extractPromptTokens/extractCacheTokens/extractCompletionTokens` 改指向 `./wire.openai`；`isUnsupportedEffortError` 导出删除；新增 `export { resolveProfile, makeFrameSplitter } from './wire-profile'` 与 `export { HttpChatAdapter } from './transport'`。
5. `src/model/effort.ts`：删 `isUnsupportedEffortError`（职责迁各 profile），留 `buildFallbackSequence`+`EFFORT_ORDER`/`parseEffort` 再导出；头注同步。**先 grep 消费面**：`grep -rn "isUnsupportedEffortError" src gui/src --include="*.ts" --include="*.tsx" | grep -v model/effort | grep -v model/adapter`——adapter.test/effort.test 内对应用例改判到 `openaiProfile.isUnsupportedEffortError`（错误串构造同款），其余消费点改 import。
6. 删除 `src/model/wire.ts`、`src/model/usage.ts`；全仓 grep `from './wire'`/`from './usage'`（限 `src/model` 与既有再导出消费点）随迁 `./wire.openai`。

- [ ] **Step 6: 写 wire-profile.test.ts + wire.openai.test.ts**

`src/model/wire-profile.test.ts`：

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProfile, makeFrameSplitter } from './wire-profile';

test('resolveProfile: openai 命中注册表；未注册协议闭集守卫抛错', () => {
  assert.equal(resolveProfile('openai').id, 'openai');
  assert.throws(() => resolveProfile('anthropic'), /no wire profile registered/);
});

test('makeFrameSplitter: 跨 chunk 余量缓冲 + flush 收尾帧', () => {
  const s = makeFrameSplitter();
  const enc = new TextEncoder();
  const f1 = s.push(enc.encode('data: {"a":1}\n\nda'));
  assert.deepEqual(f1, ['data: {"a":1}']);
  const f2 = s.push(enc.encode('ta: {"b":2}\n\n'));
  assert.deepEqual(f2, ['data: {"b":2}']);
  assert.deepEqual(s.flush(), []);
  const s2 = makeFrameSplitter();
  s2.push(enc.encode('data: x'));
  assert.deepEqual(s2.flush(), ['data: x']);
});
```

`src/model/wire.openai.test.ts`（平移保真 + profile 面；既有 wire.test.ts/stream.test.ts 对平移函数的用例随迁本件——`git mv` 不可用时复制用例体，断言零改动）：

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProfile } from './wire-profile';
import { openaiProfile, toWireMessages, toWireTools, parseChatResult } from './wire.openai';
import type { ChatMessage } from '../types';

const profile = resolveProfile('openai');

test('requestTarget: /chat/completions + Bearer，尾斜杠归一', () => {
  const t = profile.requestTarget('https://api.example.com/v1/', 'sk-x', 'm', false);
  assert.equal(t.url, 'https://api.example.com/v1/chat/completions');
  assert.deepEqual(t.headers, { Authorization: 'Bearer sk-x' });
});

test('encodeBody: params 先铺协议字段覆盖；非流式零 stream 键；流式带 include_usage', () => {
  const messages: ChatMessage[] = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }];
  const plain = profile.encodeBody({ messages, model: 'm', stream: false });
  assert.deepEqual(JSON.parse(JSON.stringify(plain)), { model: 'm', messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }], tool_choice: 'auto' });
  const withStream = profile.encodeBody({ messages, model: 'm', stream: true });
  assert.deepEqual((withStream as Record<string, unknown>)['stream_options'], { include_usage: true });
  const withParams = profile.encodeBody({ messages, model: 'm', stream: false, params: { model: 'OVERRIDE', temperature: 0.5 } });
  assert.equal(withParams['model'], 'm'); // 协议字段后列同名覆盖
  assert.equal(withParams['temperature'], 0.5);
});

test('augmentBody: 首条 system 摘要派生 cache key；params 显式声明不覆盖；拒收位省略', () => {
  const body = { model: 'm', messages: [{ role: 'system', content: 'P' }] };
  const withKey = openaiProfile.augmentBody(body, { cacheKeyRejected: false, model: 'm' }) as Record<string, unknown>;
  const key = withKey['prompt_cache_key'] as string;
  assert.match(key, /^m:[0-9a-f]{32}$/);
  assert.equal(key, openaiProfile.augmentBody(body, { cacheKeyRejected: false, model: 'm' })['prompt_cache_key']); // 确定性
  const explicit = { ...body, prompt_cache_key: 'user-set' };
  assert.equal(openaiProfile.augmentBody(explicit, { cacheKeyRejected: false, model: 'm' })['prompt_cache_key'], 'user-set');
  assert.equal(openaiProfile.augmentBody(body, { cacheKeyRejected: true, model: 'm' })['prompt_cache_key'], undefined);
});

test('encodeEffort: 七档直传 reasoning_effort（含 none——openai 现款语义）', () => {
  for (const e of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
    assert.deepEqual(profile.encodeEffort(e), { reasoning_effort: e });
  }
});

test('isUnsupportedEffortError: 400/422 点名参数降级，5xx/网络不降级', () => {
  assert.equal(profile.isUnsupportedEffortError(new Error('OpenAI request failed: 400 {"error":"reasoning_effort unsupported"}')), true);
  assert.equal(profile.isUnsupportedEffortError(new Error('OpenAI request failed: 422 bad reasoning effort')), true);
  assert.equal(profile.isUnsupportedEffortError(new Error('OpenAI request failed: 500 oops')), false);
  assert.equal(profile.isUnsupportedEffortError(new Error('fetch failed')), false);
});

test('isUnsupportedCacheKeyError: 400/422 点名 prompt_cache_key', () => {
  assert.equal(profile.isUnsupportedCacheKeyError?.(400, 'unknown parameter prompt_cache_key'), true);
  assert.equal(profile.isUnsupportedCacheKeyError?.(422, 'prompt cache key not supported'), true);
  assert.equal(profile.isUnsupportedCacheKeyError?.(429, 'rate limited'), false);
});

test('parseOpenAiFrame: reasoning/content/tool/finish/usage 归一事件序；非 JSON data 行忽略', () => {
  const frame = [
    'data: {"choices":[{"delta":{"reasoning_content":"think"}}]}',
    'data: {"choices":[{"delta":{"content":"hello"}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"f","arguments":"{\\"a\\":1}"}}]},"finish_reason":"tool_calls"}]}',
    'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15,"prompt_tokens_details":{"cached_tokens":4}}}',
    ': keep-alive',
    'data: not-json',
  ].join('\n');
  const deltas = openaiProfile.openStreamParser().parse(frame);
  assert.deepEqual(deltas.filter((d) => d.kind === 'reasoning'), [{ kind: 'reasoning', text: 'think' }]);
  assert.deepEqual(deltas.filter((d) => d.kind === 'text'), [{ kind: 'text', text: 'hello' }]);
  assert.deepEqual(deltas.filter((d) => d.kind === 'tool'), [{ kind: 'tool', index: 0, id: 'c1', name: 'f', argsDelta: '{"a":1}' }]);
  assert.deepEqual(deltas.filter((d) => d.kind === 'finish'), [{ kind: 'finish', toolCalls: true }]);
  assert.deepEqual(deltas.filter((d) => d.kind === 'usage'), [{ kind: 'usage', usage: { usage: 15, prompt: 10, cache: 4, completion: 5 } }]);
});
```

- [ ] **Step 7: 零漂移门（红线）**

Run: `pnpm build && pnpm test 2>&1 | tail -15`
Expected: EXIT=0；**既有 `adapter.test.ts`/`adapter.chat.test.ts`/`adapter.effort.test.ts`/`adapter-retry.test.ts`/`stream.test.ts`/`split.test.ts` 等不改一字全绿**（import 随迁除外——`from './wire'`/`from './usage'` 改 `./wire.openai` 后用例体零改动）。任何用例体断言需要改即漂移，回查 Step 3/4 平移保真。

- [ ] **Step 8: REPO-MAP 登记 + 提交**

`docs/agents/REPO-MAP.md:60` model/ 行更新：`adapter.ts`（适配器契约+薄壳+工厂）、`transport.ts`（传输底座）、`wire-profile.ts`（profile 闭集接口+分帧器）、`wire.openai.ts`（openai profile）、`wire.anthropic.ts`/`wire.google.ts` 占位**不写**（随各自任务登记）；`usage/wire` 字样摘除。

```bash
git add src/types.ts src/model/wire-profile.ts src/model/wire.openai.ts src/model/transport.ts src/model/adapter.ts src/model/effort.ts src/model/wire-profile.test.ts src/model/wire.openai.test.ts docs/agents/REPO-MAP.md
git rm src/model/wire.ts src/model/usage.ts
git add -u src/model/
git commit -m "feat(model): 多协议适配层重组——传输底座 HttpChatAdapter + wire profile 闭集接口 + openai profile 平移（零行为漂移）"
```

---

### Task 2: wire.anthropic.ts（Messages API 原生 profile）

**Files:**
- Create: `src/model/wire.anthropic.ts`、`src/model/wire.anthropic.test.ts`
- Modify: `src/model/wire-profile.ts`（注册表加 anthropic 行）

**Interfaces:**
- Consumes: `WireProfile`/`EncodeInput`/`StreamDelta`/`UsageValues`/`AugmentFlags`（Task 1）；`Protocol`/`reasoningSignature`（types）
- Produces: `export const anthropicProfile: WireProfile`；测试可 import `parseDataURL`（导出供 google 复用——或放 wire-profile.ts 共用，二选一在实现时定，两 profile 不得各写一份）

- [ ] **Step 1: 写失败测试（离线字形钉全表）**

`src/model/wire.anthropic.test.ts`，核心钉面（每断言组一个 test）：

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProfile } from './wire-profile';
import type { EncodeInput } from './wire-profile';
import type { ChatMessage } from '../types';

const profile = resolveProfile('anthropic');
const enc = (messages: ChatMessage[], extra: Partial<EncodeInput> = {}): Record<string, unknown> =>
  profile.encodeBody({ messages, model: 'claude-x', stream: false, ...extra } as EncodeInput);

test('requestTarget: /v1/messages + x-api-key + anthropic-version', () => {
  const t = profile.requestTarget('https://api.anthropic.com/', 'sk-ant', 'claude-x', false);
  assert.equal(t.url, 'https://api.anthropic.com/v1/messages');
  assert.deepEqual(t.headers, { 'x-api-key': 'sk-ant', 'anthropic-version': '2023-06-01' });
});

test('encodeBody: system 提取顶层块数组带缓存断点①；严格交替与 tool_result 归并', () => {
  const messages: ChatMessage[] = [
    { role: 'system', content: 'be brief' },
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: null, toolCalls: [{ id: 't1', name: 'get', argsJson: '{"q":1}' }] },
    { role: 'tool', content: 'r1', toolCallId: 't1' },
    { role: 'tool', content: 'r2', toolCallId: 't2' }, // 并连 tool 归并进同一 user 消息
  ];
  const body = enc(messages);
  assert.deepEqual(body['system'], [{ type: 'text', text: 'be brief', cache_control: { type: 'ephemeral' } }]);
  const msgs = body['messages'] as Array<{ role: string; content: Array<Record<string, unknown>> }>;
  assert.deepEqual(msgs.map((m) => m.role), ['user', 'assistant', 'user']); // 两 tool 合一 user
  assert.deepEqual(msgs[1]['content'], [{ type: 'tool_use', id: 't1', name: 'get', input: { q: 1 } }]);
  assert.deepEqual(msgs[2]['content'], [
    { type: 'tool_result', tool_use_id: 't1', content: 'r1' },
    { type: 'tool_result', tool_use_id: 't2', content: 'r2' },
  ]);
});

test('encodeBody: tools 形态 + 末项缓存断点②；无 tools 零键', () => {
  const tools = [{ type: 'function' as const, function: { name: 'f', description: 'd', parameters: { type: 'object' as const, properties: {} } } }];
  const withTools = enc([{ role: 'user', content: 'u' }], { tools }) as { tools: Array<Record<string, unknown>> };
  assert.deepEqual(withTools['tools'][0]['cache_control'], { type: 'ephemeral' });
  assert.deepEqual(withTools['tools'][0]['input_schema'], { type: 'object', properties: {} });
  const noTools = enc([{ role: 'user', content: 'u' }]);
  assert.equal('tools' in noTools, false);
});

test('encodeBody: thinking 置首回传仅当 reasoning+签名双在场；无签名思考确定性不回传', () => {
  const withSig = enc([
    { role: 'user', content: 'q' },
    { role: 'assistant', content: '', reasoning: 'r', reasoningSignature: 'sigX', toolCalls: [{ id: 't', name: 'f', argsJson: '{}' }] },
    { role: 'tool', content: 'ok', toolCallId: 't' },
  ]);
  const msgs = withSig['messages'] as Array<{ content: Array<Record<string, unknown>> }>;
  assert.deepEqual(msgs[1]['content'][0], { type: 'thinking', thinking: 'r', signature: 'sigX' });
  assert.equal((msgs[1]['content'][1] as Record<string, unknown>)['type'], 'tool_use');
  const noSig = enc([{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a', reasoning: 'r' }]);
  const blocks = (noSig['messages'] as Array<{ content: Array<Record<string, unknown>> }>)[1]['content'];
  assert.deepEqual(blocks, [{ type: 'text', text: 'a' }]);
});

test('encodeBody: effort 映射表全档 + max_tokens 约束 max(cfg, budget+1024)；none 不发 thinking', () => {
  const budgets: Record<string, number> = { minimal: 1024, low: 2048, medium: 8192, high: 16384, xhigh: 32768, max: 60000 };
  for (const [e, budget] of Object.entries(budgets)) {
    const body = enc([{ role: 'user', content: 'u' }], { effort: e as never });
    assert.deepEqual(body['thinking'], { type: 'enabled', budget_tokens: budget });
    assert.equal(body['max_tokens'], Math.max(16384, budget + 1024));
  }
  const none = enc([{ role: 'user', content: 'u' }], { effort: 'none' });
  assert.equal('thinking' in none, false);
  assert.equal(none['max_tokens'], 16384);
  const raised = enc([{ role: 'user', content: 'u' }], { effort: 'max', maxOutputTokens: 1000 });
  assert.equal(raised['max_tokens'], 61024);
  const cfgWins = enc([{ role: 'user', content: 'u' }], { maxOutputTokens: 32000 });
  assert.equal(cfgWins['max_tokens'], 32000);
});

test('encodeBody: user images → base64 source 块（dataURL 解析）；字节稳定（两次编码逐字节同）', () => {
  const png = 'data:image/png;base64,aGVsbG8=';
  const messages: ChatMessage[] = [{ role: 'user', content: 'see', images: [png] }];
  const b1 = JSON.stringify(enc(messages));
  assert.equal(b1, JSON.stringify(enc(messages)));
  const msgs = enc(messages)['messages'] as Array<{ content: Array<Record<string, unknown>> }>;
  assert.deepEqual(msgs[0]['content'], [
    { type: 'text', text: 'see' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGVsbG8=' } },
  ]);
});

test('parseResponse: 块聚合 text/thinking/tool_use；stop_reason tool_use → tool_calls；签名随轮聚合', () => {
  const r = profile.parseResponse({
    content: [
      { type: 'thinking', thinking: 'r1', signature: 's1' },
      { type: 'text', text: 'hello' },
      { type: 'tool_use', id: 't9', name: 'f', input: { a: 2 } },
    ],
    stop_reason: 'tool_use',
  });
  assert.deepEqual(r, { finish: 'tool_calls', content: 'hello', toolCalls: [{ id: 't9', name: 'f', argsJson: '{"a":2}' }], reasoning: 'r1', reasoningSignature: 's1' });
  const stop = profile.parseResponse({ content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' });
  assert.deepEqual(stop, { finish: 'stop', content: 'done', toolCalls: [] });
});

test('openStreamParser: 五事件全钉 + usage 跨帧装配（message_start 输入 × message_delta 输出）；未知事件忽略', () => {
  const parser = profile.openStreamParser();
  const d1 = parser.parse('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":100,"cache_read_input_tokens":20}}}');
  const d2 = parser.parse('event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"f"}}');
  const d3 = parser.parse([
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"th"}}',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig"}}',
    'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"a\\":"}}',
    'data: {"type":"ping"}',
  ].join('\n'));
  const d4 = parser.parse('event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":50}}');
  assert.deepEqual(d1, []);
  assert.deepEqual(d2, [{ kind: 'tool', index: 1, id: 't1', name: 'f' }]);
  assert.deepEqual(d3, [
    { kind: 'reasoning', text: 'th' },
    { kind: 'reasoning', text: '', signatureDelta: 'sig' },
    { kind: 'tool', index: 1, argsDelta: '{"a":' },
  ]);
  assert.deepEqual(d4, [
    { kind: 'finish', toolCalls: true },
    { kind: 'usage', usage: { usage: 150, prompt: 100, cache: 20, completion: 50 } },
  ]);
});

test('extractUsage: input/output/cache_read 量纲', () => {
  assert.deepEqual(profile.extractUsage({ usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 6 } }), { usage: 14, prompt: 10, cache: 6, completion: 4 });
});

test('isUnsupportedEffortError: 400 点名 thinking/budget_tokens', () => {
  assert.equal(profile.isUnsupportedEffortError(new Error('Anthropic request failed: 400 thinking is not supported')), true);
  assert.equal(profile.isUnsupportedEffortError(new Error('Anthropic request failed: 400 budget_tokens exceeds maximum')), true);
  assert.equal(profile.isUnsupportedEffortError(new Error('Anthropic request failed: 401 auth')), false);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test dist/model/wire.anthropic.test.js 2>&1 | tail -5`
Expected: FAIL（resolveProfile 闭集守卫 `no wire profile registered: anthropic`）

- [ ] **Step 3: 实现 wire.anthropic.ts + 注册表行**

按测试钉面实现（规格全表见 spec §5.2；关键决策注释放业务规则）。骨架：

```ts
/** anthropic 协议 wire profile（Messages API 原生形态）：system 顶层参数、严格 user/assistant 交替
 *  （编码器确定性归并）、tool_use/tool_result 内容块、扩展思考签名回传（thinking 置首；带工具轮
 *  硬约束缺签名 400——仅 reasoning+签名双在场回传，旧轮/无签名思考确定性不回传）、显式缓存断点
 *  两枚（system 段尾+工具清单末项，均在冻结稳定段；对话尾不打点防缓存抖动——spec §0 裁定 2）。
 *  effort 七档 → thinking budget_tokens 映射；max_tokens 必填且恒 > budget（max(cfg, budget+1024)）。 */
import type { ChatMessage, ChatResult, ReasoningEffort, ToolCallSpec } from '../types';
import type { AugmentFlags, EncodeInput, StreamDelta, UsageValues, WireProfile } from './wire-profile';

const ANTHROPIC_VERSION = '2023-06-01';
/** effort 档 → thinking 预算（none 无键=不发 thinking、零探测；encodeEffort 与 max_tokens 约束同表单源） */
const THINKING_BUDGET: Partial<Record<ReasoningEffort, number>> = { minimal: 1024, low: 2048, medium: 8192, high: 16384, xhigh: 32768, max: 60000 };
/** max_tokens 缺省（模型上限不足的源须显式配小 maxOutputTokens——过大是确定性 400，不探测） */
const DEFAULT_MAX_OUTPUT_TOKENS = 16384;

/** dataURL → base64 源（images-cache 回水形态 data:<mime>;base64,<data>；不可解析返回 undefined） */
export function parseDataURL(url: string): { mediaType: string; data: string } | undefined {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  return m === null ? undefined : { mediaType: m[1], data: m[2] };
}

function num(v: unknown): number { return typeof v === 'number' && Number.isFinite(v) ? v : 0; }

/** 消息流 → user/assistant 交替轮（相邻同角色内容块确定性归并——并连 tool_result 合一 user 等） */
function toTurns(messages: ChatMessage[]): Array<{ role: 'user' | 'assistant'; blocks: Array<Record<string, unknown>> }> {
  const turns: Array<{ role: 'user' | 'assistant'; blocks: Array<Record<string, unknown>> }> = [];
  const push = (role: 'user' | 'assistant', block: Record<string, unknown>): void => {
    const last = turns[turns.length - 1];
    if (last !== undefined && last.role === role) last.blocks.push(block);
    else turns.push({ role, blocks: [block] });
  };
  for (const m of messages) {
    if (m.role === 'system') continue; // system 提取顶层参数（encodeBody 内合并）
    if (m.role === 'assistant') {
      // thinking 置首：仅 reasoning+签名双在场（签名是端点校验面，缺签名块整体不发）
      if (m.reasoning !== undefined && m.reasoning !== '' && m.reasoningSignature !== undefined && m.reasoningSignature !== '') {
        push('assistant', { type: 'thinking', thinking: m.reasoning, signature: m.reasoningSignature });
      }
      if (m.content !== null && m.content !== '') push('assistant', { type: 'text', text: m.content });
      for (const t of m.toolCalls ?? []) {
        let args: unknown = {};
        try { args = JSON.parse(t.argsJson === '' ? '{}' : t.argsJson); } catch { args = {}; } // 坏 JSON 结构兜底空对象
        push('assistant', { type: 'tool_use', id: t.id, name: t.name, input: args });
      }
    } else if (m.role === 'tool') {
      push('user', { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content });
    } else {
      if (m.content !== '') push('user', { type: 'text', text: m.content });
      for (const url of m.images ?? []) {
        const img = parseDataURL(url);
        if (img !== undefined) push('user', { type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
      }
    }
  }
  return turns;
}

export const anthropicProfile: WireProfile = {
  id: 'anthropic',
  defaultBaseUrl: 'https://api.anthropic.com',
  errorPrefix: 'Anthropic',

  requestTarget(baseURL: string, apiKey: string, _model: string, _stream: boolean): { url: string; headers: Record<string, string> } {
    return { url: `${baseURL.replace(/\/+$/, '')}/v1/messages`, headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION } };
  },

  encodeBody(input: EncodeInput): Record<string, unknown> {
    const systemTexts = input.messages.filter((m): m is Extract<ChatMessage, { role: 'system' }> => m.role === 'system').map((m) => m.content);
    const budget = input.effort !== undefined ? THINKING_BUDGET[input.effort] : undefined;
    return {
      ...(input.params ?? {}),
      model: input.model,
      ...(systemTexts.length > 0 ? { system: [{ type: 'text', text: systemTexts.join('\n\n'), cache_control: { type: 'ephemeral' } }] } : {}),
      max_tokens: Math.max(input.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, budget !== undefined ? budget + 1024 : 0),
      ...(input.tools !== undefined && input.tools.length > 0
        ? { tools: input.tools.map((t, i, arr) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters ?? { type: 'object' }, ...(i === arr.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}) })) }
        : {}),
      messages: toTurns(input.messages).map((t) => ({ role: t.role, content: t.blocks })),
    };
  },

  augmentBody(body: Record<string, unknown>, _flags: AugmentFlags): Record<string, unknown> { return body; }, // 恒等：断点在 encodeBody 内确定性置放

  parseResponse(data: unknown): ChatResult {
    const d = data as { content?: Array<{ type?: string; text?: string; thinking?: string; signature?: string; id?: string; name?: string; input?: unknown }>; stop_reason?: string } | null;
    let content = '';
    let reasoning = '';
    let signature = '';
    const calls: ToolCallSpec[] = [];
    for (const b of d?.content ?? []) {
      if (b.type === 'text' && typeof b.text === 'string') content += b.text;
      else if (b.type === 'thinking') { reasoning += b.thinking ?? ''; signature += b.signature ?? ''; }
      else if (b.type === 'tool_use' && typeof b.name === 'string') {
        calls.push({ id: b.id ?? `call_${calls.length}`, name: b.name, argsJson: JSON.stringify(b.input ?? {}) });
      }
    }
    const finish = d?.stop_reason === 'tool_use' ? 'tool_calls' : 'stop';
    return { finish, content, toolCalls: finish === 'tool_calls' ? calls : [], ...(reasoning !== '' ? { reasoning } : {}), ...(signature !== '' ? { reasoningSignature: signature } : {}) };
  },

  openStreamParser(): { parse(frame: string): StreamDelta[] } {
    // 跨帧状态：message_start 的输入侧 usage 待 message_delta 输出侧到齐后一次装配（last-wins 消费口径）
    let promptTokens = 0;
    let cacheTokens = 0;
    return {
      parse: (frame: string): StreamDelta[] => {
        const deltas: StreamDelta[] = [];
        for (const line of frame.split('\n')) {
          const data = line.replace(/^data:\s*/, '');
          if (!data || data === '[DONE]') continue;
          let ev: {
            type?: string;
            index?: number;
            message?: { usage?: { input_tokens?: unknown; cache_read_input_tokens?: unknown } };
            content_block?: { type?: string; id?: string; name?: string };
            delta?: { type?: string; text?: string; thinking?: string; signature?: string; partial_json?: string; stop_reason?: string };
            usage?: { output_tokens?: unknown };
          };
          try { ev = JSON.parse(data) as typeof ev; } catch { continue; }
          if (ev.type === 'message_start') {
            promptTokens = num(ev.message?.usage?.input_tokens);
            cacheTokens = num(ev.message?.usage?.cache_read_input_tokens);
          } else if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
            deltas.push({ kind: 'tool', index: ev.index ?? 0, ...(ev.content_block.id !== undefined ? { id: ev.content_block.id } : {}), ...(ev.content_block.name !== undefined ? { name: ev.content_block.name } : {}) });
          } else if (ev.type === 'content_block_delta') {
            const d = ev.delta;
            if (d?.type === 'text_delta' && typeof d.text === 'string') deltas.push({ kind: 'text', text: d.text });
            else if (d?.type === 'thinking_delta' && typeof d.thinking === 'string') deltas.push({ kind: 'reasoning', text: d.thinking });
            else if (d?.type === 'signature_delta' && typeof d.signature === 'string') deltas.push({ kind: 'reasoning', text: '', signatureDelta: d.signature });
            else if (d?.type === 'input_json_delta' && typeof d.partial_json === 'string') deltas.push({ kind: 'tool', index: ev.index ?? 0, argsDelta: d.partial_json });
          } else if (ev.type === 'message_delta') {
            if (ev.delta?.stop_reason === 'tool_use') deltas.push({ kind: 'finish', toolCalls: true });
            const completion = num(ev.usage?.output_tokens);
            deltas.push({ kind: 'usage', usage: { usage: promptTokens + completion, prompt: promptTokens, cache: cacheTokens, completion } });
          }
          // content_block_stop / message_stop / ping / 未知事件：忽略（未知可判定回退）
        }
        return deltas;
      },
    };
  },

  extractUsage(data: unknown): UsageValues {
    const u = (data as { usage?: Record<string, unknown> } | null)?.usage ?? {};
    const prompt = num(u['input_tokens']);
    const completion = num(u['output_tokens']);
    return { usage: prompt + completion, prompt, cache: num(u['cache_read_input_tokens']), completion };
  },

  encodeEffort(effort: ReasoningEffort): Record<string, unknown> | null {
    const budget = THINKING_BUDGET[effort];
    return budget !== undefined ? { thinking: { type: 'enabled', budget_tokens: budget } } : null;
  },

  isUnsupportedEffortError(e: unknown): boolean {
    const msg = e instanceof Error ? e.message : '';
    const m = /request failed: (\d{3})/.exec(msg);
    return m !== null && (Number(m[1]) === 400 || Number(m[1]) === 422) && /thinking|budget[_ ]tokens/i.test(msg);
  },
};
```

`wire-profile.ts` 注册表加行：`anthropic: anthropicProfile,`（import 随加），并把 `PROFILES` 类型改全 `Record<Protocol, WireProfile>`——google 行此时仍缺，`Partial` 保留到 Task 3；`wire-profile.test.ts` 的 anthropic 闭集守卫断言改判为 google 未注册（本任务内改该断言行）。

- [ ] **Step 4: 跑测试确认通过 + 适配器级往返**

Run: `pnpm build && node --test dist/model/wire.anthropic.test.js 2>&1 | tail -5`
Expected: PASS

追加 `src/model/wire.anthropic.test.ts` 适配器级用例（fetch stub 全链，形态照既有 `adapter.chat.test.ts` 的 stub 手法——`globalThis.fetch` 替换 + 还原）：

```ts
test('HttpChatAdapter+anthropic: chat 全链（fetch stub）——请求体协议形 + 响应解析 + usage 钩子', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 11, output_tokens: 3, cache_read_input_tokens: 7 } }), { status: 200 });
  }) as typeof fetch;
  try {
    const { HttpChatAdapter } = await import('./transport');
    const adapter = new HttpChatAdapter({ protocol: 'anthropic', apiKey: 'k', model: 'claude-x', baseURL: 'https://api.anthropic.com' }, resolveProfile('anthropic'));
    let usage = 0; let prompt = 0; let cache = 0; let completion = 0;
    const r = await adapter.chat(
      { messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'hi' }] },
      { onUsage: (n) => { usage = n; }, onPrompt: (n) => { prompt = n; }, onCache: (n) => { cache = n; }, onCompletion: (n) => { completion = n; } },
    );
    assert.equal(r.content, 'ok');
    assert.deepEqual([usage, prompt, cache, completion], [14, 11, 7, 3]);
    const sent = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>;
    assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
    assert.deepEqual((calls[0].init.headers as Record<string, string>)['anthropic-version'], '2023-06-01');
    assert.deepEqual(sent['system'], [{ type: 'text', text: 's', cache_control: { type: 'ephemeral' } }]);
  } finally {
    globalThis.fetch = original;
  }
});

test('HttpChatAdapter+anthropic: chatStream 全链——thinking 签名聚合进 reasoningSignature；tool 分片拼装', async () => {
  const sse = [
    'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":10}}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"f"}}\n\n',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"th"}}\n\n',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sg"}}\n\n',
    'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"a\\":1}"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":5}}\n\n',
  ].join('');
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(sse)); c.close(); },
  }))) as typeof fetch;
  try {
    const { HttpChatAdapter } = await import('./transport');
    const adapter = new HttpChatAdapter({ protocol: 'anthropic', apiKey: 'k', model: 'claude-x', baseURL: 'https://api.anthropic.com' }, resolveProfile('anthropic'));
    const reasoning: string[] = [];
    const r = await adapter.chatStream({ messages: [{ role: 'user', content: 'hi' }] }, () => {}, { onReasoning: (t) => { reasoning.push(t); } });
    assert.equal(r.finish, 'tool_calls');
    assert.equal(r.reasoning, 'th');
    assert.equal(r.reasoningSignature, 'sg');
    assert.deepEqual(r.toolCalls, [{ id: 't1', name: 'f', argsJson: '{"a":1}' }]);
    assert.equal(reasoning.join(''), 'th');
  } finally {
    globalThis.fetch = original;
  }
});
```

Run: `pnpm build && node --test dist/model/wire.anthropic.test.js 2>&1 | tail -5` → PASS

- [ ] **Step 5: 全量门 + 提交**

Run: `pnpm build && pnpm test 2>&1 | tail -8`（EXIT=0，既有用例零改动）+ REPO-MAP:60 加 `wire.anthropic.ts` 登记

```bash
git add src/model/wire.anthropic.ts src/model/wire.anthropic.test.ts src/model/wire-profile.ts src/model/wire-profile.test.ts docs/agents/REPO-MAP.md
git commit -m "feat(model): anthropic 原生协议 wire profile——Messages API 形态（system 顶层/tool_use/tool_result/thinking 签名回传/自动缓存断点两枚/effort 预算映射）"
```

---

### Task 3: wire.google.ts（Generative Language API profile）

**Files:**
- Create: `src/model/wire.google.ts`、`src/model/wire.google.test.ts`
- Modify: `src/model/wire-profile.ts`（注册表加 google 行，`Partial` 摘除）

**Interfaces:**
- Consumes: 同 Task 2 + `parseDataURL`（Task 2 导出）
- Produces: `export const googleProfile: WireProfile`；`PROFILES` 升格全 `Record<Protocol, WireProfile>`（闭集齐员）

- [ ] **Step 1: 写失败测试**（`src/model/wire.google.test.ts`，核心钉面）

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProfile } from './wire-profile';
import type { EncodeInput } from './wire-profile';
import type { ChatMessage } from '../types';

const profile = resolveProfile('google');
const enc = (messages: ChatMessage[], extra: Partial<EncodeInput> = {}): Record<string, unknown> =>
  profile.encodeBody({ messages, model: 'gemini-x', stream: false, ...extra } as EncodeInput);

test('requestTarget: generateContent / streamGenerateContent?alt=sse + x-goog-api-key', () => {
  const t = profile.requestTarget('https://generativelanguage.googleapis.com/', 'g-key', 'gemini-2.5-flash', false);
  assert.equal(t.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.deepEqual(t.headers, { 'x-goog-api-key': 'g-key' });
  const s = profile.requestTarget('https://x', 'k', 'm', true);
  assert.equal(s.url, 'https://x/v1beta/models/m:streamGenerateContent?alt=sse');
});

test('encodeBody: systemInstruction 提取；role 映射 model；functionCall/functionResponse 形态', () => {
  const messages: ChatMessage[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'q' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'call_0', name: 'get', argsJson: '{"q":1}' }] },
    { role: 'tool', content: 'r', toolCallId: 'call_0' },
  ];
  const body = enc(messages);
  assert.deepEqual(body['systemInstruction'], { parts: [{ text: 'sys' }] });
  const contents = body['contents'] as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
  assert.deepEqual(contents.map((c) => c.role), ['user', 'model', 'user']);
  assert.deepEqual(contents[1]['parts'], [{ functionCall: { name: 'get', args: { q: 1 } } }]);
  assert.deepEqual(contents[2]['parts'], [{ functionResponse: { name: 'get', response: { result: 'r' } } }]); // toolCallId→name 反查
});

test('encodeBody: functionResponse name 反查走紧邻前条 assistant.toolCalls；查无兜底 toolCallId', () => {
  const messages: ChatMessage[] = [
    { role: 'assistant', content: '', toolCalls: [{ id: 'a1', name: 'f1', argsJson: '{}' }, { id: 'a2', name: 'f2', argsJson: '{}' }] },
    { role: 'tool', content: 'x', toolCallId: 'a2' },
    { role: 'tool', content: 'y', toolCallId: 'unknown-id' },
  ];
  const parts = (enc(messages)['contents'] as Array<{ parts: Array<Record<string, unknown>> }>)[1]['parts'];
  assert.equal((parts[0]['functionResponse'] as Record<string, unknown>)['name'], 'f2');
  assert.equal((parts[1]['functionResponse'] as Record<string, unknown>)['name'], 'unknown-id');
});

test('encodeBody: tools functionDeclarations + schema allowlist 剥除（递归 properties/items/anyOf）', () => {
  const tools = [{
    type: 'function' as const,
    function: {
      name: 'f', description: 'd',
      parameters: { type: 'object', properties: { a: { type: 'string', $schema: 'http://x', additionalProperties: false, items: { type: 'string', default: 'z' } } }, required: ['a'], additionalProperties: false },
    },
  }];
  const decl = (enc([{ role: 'user', content: 'u' }], { tools })['tools'] as Array<{ functionDeclarations: Array<{ parameters: Record<string, unknown> }> }>)[0]['functionDeclarations'][0]['parameters'];
  const json = JSON.stringify(decl);
  assert.equal(json.includes('$schema'), false);
  assert.equal(json.includes('additionalProperties'), false);
  assert.equal(json.includes('default'), false);
  assert.deepEqual(decl['required'], ['a']);
});

test('encodeBody: effort 预算表全档（generationConfig.thinkingConfig）+ maxOutputTokens；none 零键', () => {
  const budgets: Record<string, number> = { minimal: 512, low: 1024, medium: 4096, high: 8192, xhigh: 16384, max: 32768 };
  for (const [e, budget] of Object.entries(budgets)) {
    const body = enc([{ role: 'user', content: 'u' }], { effort: e as never });
    assert.deepEqual((body['generationConfig'] as Record<string, unknown>)['thinkingConfig'], { thinkingBudget: budget });
  }
  const withMax = enc([{ role: 'user', content: 'u' }], { maxOutputTokens: 4096 }) as { generationConfig: Record<string, unknown> };
  assert.equal(withMax['generationConfig']['maxOutputTokens'], 4096);
  assert.equal('thinkingConfig' in withMax['generationConfig'], false);
  const plain = enc([{ role: 'user', content: 'u' }]);
  assert.equal('generationConfig' in plain, false);
});

test('encodeBody: images inline_data（dataURL 解析）；thoughtSignature 回传仅双在场；字节稳定', () => {
  const png = 'data:image/jpeg;base64,YWJj';
  const b1 = JSON.stringify(enc([{ role: 'user', content: 'see', images: [png] }]));
  assert.equal(b1, JSON.stringify(enc([{ role: 'user', content: 'see', images: [png] }])));
  const parts = (JSON.parse(b1) as { contents: Array<{ parts: Array<Record<string, unknown>> }> })['contents'][0]['parts'];
  assert.deepEqual(parts, [{ inline_data: { mime_type: 'image/jpeg', data: 'YWJj' } }, { text: 'see' }]);
  const withSig = enc([
    { role: 'user', content: 'q' },
    { role: 'assistant', content: '', reasoning: 'r', reasoningSignature: 'ts', toolCalls: [{ id: 'call_0', name: 'f', argsJson: '{}' }] },
    { role: 'tool', content: 'ok', toolCallId: 'call_0' },
  ]);
  const modelParts = (withSig['contents'] as Array<{ parts: Array<Record<string, unknown>> }>)[1]['parts'];
  assert.deepEqual(modelParts[0], { text: 'r', thought: true, thoughtSignature: 'ts' });
});

test('parseResponse: parts 聚合（thought/functionCall）+ call_N 确定性；finish 由 functionCall 在场判定', () => {
  const r = profile.parseResponse({
    candidates: [{ content: { parts: [{ text: 'th', thought: true, thoughtSignature: 'ts' }, { text: 'ans' }, { functionCall: { name: 'f', args: { a: 1 } } }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, cachedContentTokenCount: 3 },
  });
  assert.deepEqual(r, { finish: 'tool_calls', content: 'ans', toolCalls: [{ id: 'call_0', name: 'f', argsJson: '{"a":1}' }], reasoning: 'th', reasoningSignature: 'ts' });
  assert.deepEqual(profile.parseResponse({ candidates: [{ content: { parts: [{ text: 'hi' }] }, finishReason: 'STOP' }] }), { finish: 'stop', content: 'hi', toolCalls: [] });
});

test('openStreamParser: 流内 call_N 序号跨帧续计；finish.toolCalls 由累计调用判定；usageMetadata 逐帧', () => {
  const parser = profile.openStreamParser();
  const d1 = parser.parse('data: {"candidates":[{"content":{"parts":[{"text":"a"}]}}]}');
  const d2 = parser.parse('data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"f","args":{}}}]}}]}');
  const d3 = parser.parse('data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"g","args":{}}}],"role":"model"},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":9,"candidatesTokenCount":2,"cachedContentTokenCount":1}}');
  assert.deepEqual(d1, [{ kind: 'text', text: 'a' }]);
  assert.deepEqual(d2, [{ kind: 'tool', index: 0, id: 'call_0', name: 'f', argsDelta: '{}' }]);
  assert.deepEqual(d3, [
    { kind: 'tool', index: 1, id: 'call_1', name: 'g', argsDelta: '{}' },
    { kind: 'finish', toolCalls: true },
    { kind: 'usage', usage: { usage: 11, prompt: 9, cache: 1, completion: 2 } },
  ]);
});

test('extractUsage: usageMetadata 量纲', () => {
  assert.deepEqual(profile.extractUsage({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, cachedContentTokenCount: 6 } }), { usage: 14, prompt: 10, cache: 6, completion: 4 });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm build && node --test dist/model/wire.google.test.js 2>&1 | tail -5` → FAIL（闭集守卫）

- [ ] **Step 3: 实现 wire.google.ts + 注册表齐员**

按测试钉面实现（规格全表见 spec §5.3）。骨架与关键点：

```ts
/** google 协议 wire profile（Generative Language API / AI Studio API Key 形态——spec §0 裁定 4；
 *  Vertex OAuth 不在 v1）：contents[].parts 形态、systemInstruction、functionCall/functionResponse
 *  （functionResponse 需工具名——自紧邻前条 assistant.toolCalls 按 toolCallId 确定性反查）、
 *  functionDeclarations OpenAPI 子集（allowlist 确定性剥除拒收键）、thinkingBudget 映射、
 *  thoughtSignature 回传（Gemini 函数调用连续性要求；与 anthropic 签名同机制复用 canonical
 *  reasoningSignature——spec §5.3 增补）。Google 不回传 call id → 确定性生成 call_N（响应序）。 */
import type { ChatMessage, ChatResult, ReasoningEffort, ToolCallSpec } from '../types';
import type { EncodeInput, StreamDelta, UsageValues, WireProfile } from './wire-profile';
import { parseDataURL } from './wire.anthropic';

const GEMINI_BUDGET: Partial<Record<ReasoningEffort, number>> = { minimal: 512, low: 1024, medium: 4096, high: 8192, xhigh: 16384, max: 32768 };

/** functionDeclarations 参数 OpenAPI 子集 allowlist（递归 properties/items/anyOf；其余键确定性剥除）。
 *  拒收 400 如实上抛不探测（spec §8：schema 收敛是确定性 allowlist，探测不可判定哪个键被拒） */
const SCHEMA_KEYS = new Set(['type', 'format', 'description', 'nullable', 'enum', 'items', 'properties', 'required', 'minimum', 'maximum', 'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern', 'anyOf']);
function toGeminiSchema(schema: unknown): Record<string, unknown> {
  if (schema === null || typeof schema !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (!SCHEMA_KEYS.has(k)) continue;
    if (k === 'properties' && v !== null && typeof v === 'object') {
      out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([pk, pv]) => [pk, toGeminiSchema(pv)]));
    } else if ((k === 'items' || k === 'anyOf') && v !== null && typeof v === 'object') {
      out[k] = Array.isArray(v) ? v.map((item) => toGeminiSchema(item)) : toGeminiSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function num(v: unknown): number { return typeof v === 'number' && Number.isFinite(v) ? v : 0; }

/** toolCallId → 工具名（自消息流内紧邻前条 assistant.toolCalls 反查；查无兜底 toolCallId——确定性） */
function findFunctionName(messages: ChatMessage[], toolCallId: string): string {
  let name = toolCallId;
  for (const m of messages) {
    if (m.role === 'assistant') for (const t of m.toolCalls ?? []) { if (t.id === toolCallId) name = t.name; }
    if (m.role === 'tool' && m.toolCallId === toolCallId) break;
  }
  return name;
}
```

`encodeBody`（role 映射/归并函数 `toContents` 同 anthropic `toTurns` 手法：相邻同 role parts 归并）、`parseResponse`/`openStreamParser`/`extractUsage`/`encodeEffort`/`augmentBody`（恒等）/`isUnsupportedEffortError`（`/thinkingConfig|thinkingBudget/i` 判据）按测试钉面实现；`parseResponse` finish 判定=`calls.length > 0 ? 'tool_calls' : 'stop'`（finishReason 任意值归 stop 保守收束——spec §5.3）。实现完成后：`wire-profile.ts` 注册表加 `google: googleProfile,`，`PROFILES` 类型 `Partial<Record<...>>` → `Record<Protocol, WireProfile>`；`wire-profile.test.ts` 的 google 守卫断言改为三协议全命中（`assert.equal(resolveProfile('google').id, 'google')`）。

- [ ] **Step 4: 跑测试确认通过 + 适配器级往返**

Run: `pnpm build && node --test dist/model/wire.google.test.js 2>&1 | tail -5` → PASS

追加适配器级 fetch-stub 用例（chat 全链 1 个 + chatStream 全链 1 个，形态照 Task 2 Step 4——chat 断言 url `:generateContent` 与 `x-goog-api-key` 头、body `systemInstruction`；chatStream 断言 `:streamGenerateContent?alt=sse` 与 functionCall→toolCalls 聚合）。

- [ ] **Step 5: 全量门 + 提交**

Run: `pnpm build && pnpm test 2>&1 | tail -8` → EXIT=0 + REPO-MAP:60 加 `wire.google.ts`

```bash
git add src/model/wire.google.ts src/model/wire.google.test.ts src/model/wire-profile.ts src/model/wire-profile.test.ts docs/agents/REPO-MAP.md
git commit -m "feat(model): google 原生协议 wire profile——Generative Language API 形态（parts 形态/functionResponse name 反查/schema allowlist/thinkingBudget/thoughtSignature 回传）"
```

---

### Task 4: providers 解析面 protocol/maxOutputTokens + 装配工厂

**Files:**
- Modify: `src/config/providers.ts`（ModelChoice/ParsedProviderEntry 加 protocol、optProtocol 校验、两级展开、probeProviderModels 协议感知）
- Modify: `src/model/catalog.ts`（choiceAdapterConfig 透传 + buildAdapter 走 createModelAdapter + G14.92 注释刷新）
- Modify: `src/runtime.ts`（buildTierRouterFromChoices 走 createModelAdapter；buildModel env 恒 openai 不动）
- Test: `src/config/providers.test.ts` 扩展、`src/model/catalog.test.ts` 扩展

**Interfaces:**
- Consumes: `Protocol`（types）、`createModelAdapter`（Task 1）
- Produces: `ModelChoice.protocol?: Protocol`、`ModelChoice.maxOutputTokens?: number`、`ParsedProviderEntry.protocol?: Protocol`（源级）、models 条目 `protocol?: Protocol`；`probeProviderModels(entry: { baseUrl: string; apiKey?: string; protocol?: Protocol }, timeoutMs)`

- [ ] **Step 1: 写失败测试（config/providers.test.ts 扩展）**

```ts
test('providers protocol: 源级缺省 + 模型级覆盖两级展开进 choices；非法值告警忽略', () => {
  const raw = [
    { name: 'ant', baseUrl: 'https://api.anthropic.com', apiKey: 'k', protocol: 'anthropic', models: [{ model: 'claude-x' }, { model: 'claude-y', protocol: 'openai' }] },
    { name: 'bad', baseUrl: 'https://x', protocol: 'vertex', models: [{ model: 'm' }] },
    { name: 'om', baseUrl: 'https://o', models: [{ model: 'm' }] }, // 缺省零字段（零漂移）
  ];
  const { choices, warnings } = parseProvidersSpec(raw, 't');
  const ant = choices.filter((c) => c.provider === 'ant');
  assert.equal(ant[0].protocol, 'anthropic');       // 源级缺省
  assert.equal(ant[1].protocol, 'openai');          // 条目级覆盖
  // 标注值坏不连坐源本体：bad 源保留进 choices，仅 protocol 值告警忽略不落键
  assert.equal(choices.find((c) => c.provider === 'bad')?.protocol, undefined);
  assert.equal(choices.find((c) => c.provider === 'om')?.protocol, undefined);
  assert.ok(warnings.some((w) => w.includes('bad') && w.includes('protocol')));
});

test('providers maxOutputTokens: 条目值贯穿 choices（现款仅 models 面）', () => {
  const raw = [{ name: 'p', baseUrl: 'https://x', models: [{ model: 'm', maxOutputTokens: 8192 }] }];
  const { choices } = parseProvidersSpec(raw, 't');
  assert.equal(choices[0].maxOutputTokens, 8192);
});

test('probeProviderModels: 三协议各自端点与鉴权头（fetch stub）', async () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
    return new Response(JSON.stringify({ data: [{ id: 'a' }, { id: 'b' }] }), { status: 200 });
  }) as typeof fetch;
  try {
    const openai = await probeProviderModels({ baseUrl: 'https://o', apiKey: 'k1' }, 100);
    assert.deepEqual([calls[0].url, calls[0].headers.authorization, openai.count], ['https://o/models', 'Bearer k1', 2]);
    const anthropic = await probeProviderModels({ baseUrl: 'https://a', apiKey: 'k2', protocol: 'anthropic' }, 100);
    assert.equal(calls[1].url, 'https://a/v1/models');
    assert.deepEqual(calls[1].headers, { 'x-api-key': 'k2', 'anthropic-version': '2023-06-01' });
    assert.equal(anthropic.count, 2); // anthropic 响应形 data[] 同构计数
    const google = await probeProviderModels({ baseUrl: 'https://g', apiKey: 'k3', protocol: 'google' }, 100);
    assert.equal(calls[2].url, 'https://g/v1beta/models');
    assert.deepEqual(calls[2].headers, { 'x-goog-api-key': 'k3' });
    assert.equal(google.count, undefined); // {data:[...]} 形无 models 键 → 如实 unknown
  } finally {
    globalThis.fetch = original;
  }
});
```

（`bad` 源断言以实际语义为准：optProtocol 告警忽略后源保留、choices 不带 protocol——测试代码按此修正后落盘，不保留注释。）

- [ ] **Step 2: 跑失败 → 实现**

`src/config/providers.ts`：`import type { Protocol } from '../types'`；opt* 链加：

```ts
/** 可选闭集枚举字段（protocol wire 协议三选一；非法告警忽略——标注值坏不连坐源/模型本体，opt* 链同纪律） */
function optProtocol(v: unknown, warnMsg: string, warnings: string[]): Protocol | undefined {
  if (v === undefined) return undefined;
  if (v === 'openai' || v === 'anthropic' || v === 'google') return v;
  warnings.push(warnMsg);
  return undefined;
}
```

- `ModelChoice` 接口加 `protocol?: Protocol`（注：wire 协议闭集，缺省 openai 零迁移）与 `maxOutputTokens?: number`（注：单轮最大输出，anthropic/google 消费）；`ParsedProviderEntry` 源级加 `protocol?: Protocol`，models 条目类型加 `protocol?: Protocol`；
- `parseProvidersAll`：源级 `const providerProtocol = optProtocol(e.protocol, ...)`（入 entry push 与 choices push）；条目级 `itemProtocol` 同法；choices.push 末尾加 `...(itemProtocol !== undefined ? { protocol: itemProtocol } : providerProtocol !== undefined ? { protocol: providerProtocol } : {})` 与 `...(itemMaxOut !== undefined ? { maxOutputTokens: itemMaxOut } : {})`（**缺省零字段不落键**——既有 deepEqual 锁面零漂移）；
- `probeProviderModels` 按测试钉面实现三协议分支（google 计数读 `models` 键，openai/anthropic 读 `data` 键，非数组如实 unknown）。

`src/model/catalog.ts` `choiceAdapterConfig` 末尾加两行展开（`...(choice.protocol !== undefined ? { protocol: choice.protocol } : {})`、`...(choice.maxOutputTokens !== undefined ? { maxOutputTokens: choice.maxOutputTokens } : {})`）；`buildAdapter` 改 `createModelAdapter(choiceAdapterConfig(...))`（import 自 `./adapter`）；G14.92 注释「内芯均为 OpenAI 协议适配器」改为「内芯均为真实协议适配器（capabilities.chat 底座统一置位）」。

`src/runtime.ts` `buildTierRouterFromChoices` 两处 `new OpenAIAdapter(choiceAdapterConfig(...))` → `createModelAdapter(...)`（import 调整）；`buildModel` 不动（env 直导出恒 openai——spec §1.2）。

- [ ] **Step 3: catalog.test.ts 扩展 + 跑绿**

`src/model/catalog.test.ts` 加：choiceAdapterConfig 透传 protocol/maxOutputTokens 断言；`buildAdapter` 产 anthropic 内芯（`adapterFor` 后 `provider === 'anthropic'`，经 protected 工厂测试子类同现款手法）。

Run: `pnpm build && pnpm test 2>&1 | tail -8` → EXIT=0

- [ ] **Step 4: 提交**

```bash
git add src/config/providers.ts src/config/providers.test.ts src/model/catalog.ts src/model/catalog.test.ts src/runtime.ts
git commit -m "feat(config): providers protocol 两级语义键（闭集三选，缺省 openai 零迁移）+ maxOutputTokens 贯穿 choices + probe 三协议感知 + 装配工厂单点 createModelAdapter"
```

---

### Task 5: catalog 写面 protocol + daemon 接线

**Files:**
- Modify: `src/catalog/providers.ts`（assertProtocol + normalizeModelEntry + 源级 upsert patch + ProviderModelInput/ProviderUpsertPatch 类型加 protocol）
- Modify: `src/serve/config-handlers.providers.ts`（probe 传 entry.protocol——`probeProviderModels(entry, ...)` 签名已带 protocol 字段，确认零改或一行透传）
- Test: `src/catalog/providers.test.ts` 扩展、`src/serve/config-handlers.providers-op.test.ts` 扩展

**Interfaces:**
- Consumes: `Protocol`（types）、`probeProviderModels`（Task 4 新签名）
- Produces: 写面收 `protocol`（源级 upsert patch + models 条目），坏值 `CatalogWriteError('INVALID')` → daemon 409 映射现款

- [ ] **Step 1: 写失败测试（catalog/providers.test.ts）**

```ts
test('写面 protocol: 源级与条目级合法值落盘；坏值 CatalogWriteError INVALID', () => {
  // add 带 protocol: 'anthropic' → 读回 ParsedProviderEntry.protocol === 'anthropic'
  // modelAdd entry { model: 'm', protocol: 'google' } → 条目 protocol === 'google'
  // update patch { protocol: 'vertex' } → 抛 CatalogWriteError，message 含 'protocol 须为 openai|anthropic|google'
});
```

（按文件内既有 upsert/modelAdd 用例的夹具手法展开成完整断言——夹具复用同文件现成 helper。）

`src/serve/config-handlers.providers-op.test.ts` 加：daemon `providers add/modelAdd` 带 protocol 全链落 settings.json + 读面回读；`providers probe` 对 anthropic 源发 `/v1/models` + `x-api-key` 头（fetch stub 断言出站形）。

- [ ] **Step 2: 跑失败 → 实现**

`src/catalog/providers.ts`：`import type { Protocol } from '../types'`；`assertProtocol`（现款 assertTier 同款，message `providers.${label} protocol 须为 openai|anthropic|google，收到 ${JSON.stringify(v)}`）；`normalizeModelEntry` 加 `if (input.protocol !== undefined) assertProtocol(sub, input.protocol)` + 产物 spread `...(input.protocol !== undefined ? { protocol: input.protocol } : {})`；源级 patch 面同法（upsert 校验链在 `assertWindow`/`assertEffort` 调用处平级加）。`ProviderModelInput`/源级 patch 类型加 `protocol?: Protocol`。
`src/serve/config-handlers.providers.ts`：核对 `handleProvidersProbe`——`entry` 自 `listProviders(null)` 产出已带 protocol（Task 4 ParsedProviderEntry 扩展），`probeProviderModels(entry, ...)` 签名兼容即零改；不兼容处一行透传。

- [ ] **Step 3: 跑绿 + 提交**

Run: `pnpm build && pnpm test 2>&1 | tail -8` → EXIT=0

```bash
git add src/catalog/providers.ts src/catalog/providers.test.ts src/serve/config-handlers.providers.ts src/serve/config-handlers.providers-op.test.ts
git commit -m "feat(daemon): providers 写面 protocol 收口（catalog 写单点闭集校验）+ probe 按源协议出站"
```

---

### Task 6: CLI --protocol 透传 + TUI 协议列

**Files:**
- Modify: `src/cli/commands/providers.ts`（SPEC_KEYS:70 加 `protocol`；spec→patch :262 区加透传；`add` 旗标解析 :286 区加 `--protocol`；usage 文本 :5 注释行加 `--protocol=<p>`；probe 调用面 :542 区随 Task 4 新签名核对）
- Modify: `src/tui/commands-providers.ts`（清单卡表头/行加协议列，值 = `entry.protocol ?? 'openai'`）
- Test: CLI providers 命令测试件（同目录 `*.test.ts`，按现文件既有 verb 用例手法）、TUI 面按现测试件（如无独立测试件，走 `/providers` 面既有测试文件 grep 定位后扩展）

**Interfaces:**
- Consumes: Task 4/5 的解析/写面 protocol
- Produces: `sunshinex providers add <name> --base-url=... --models=... --protocol=anthropic` 全链落盘；TUI 卡显示协议

- [ ] **Step 1: 写失败测试**（CLI：`add --protocol=anthropic` → settings.json 读回 protocol；`--protocol=vertex` → SPEC_INVALID 类拒识（CLI 面旗标值校验：闭集外值 usage error，与 `--context-window` 非数字拒识同款）；TUI：providersPanel 行含协议值）

- [ ] **Step 2: 实现**——CLI 旗标解析区闭集守卫（模型级协议经 `--spec-file` 条目对象自动携 `protocol`——SPEC_KEYS 加入后即透传，catalog 写面校验兜底）：

```ts
function parseProtocolFlag(v: string | undefined): 'openai' | 'anthropic' | 'google' | undefined {
  if (v === undefined) return undefined;
  if (v === 'openai' || v === 'anthropic' || v === 'google') return v;
  return undefined; // 闭集外值由调用方拒识（与 context-window 非数字同款 usage error）
}
```

patch 构建区 `...(patchProtocol !== undefined ? { protocol: patchProtocol } : {})`；SPEC_KEYS 数组加 `'protocol'`；TUI 卡 `head` 数组与 `table.push` 行各加一列（msg 键若需新增走 Task 7 i18n 同款三件套，优先复用词库现有 `provider.field.protocol`——先建键的 Task 7 与本任务协调：本任务直接落 i18n 三件套，Task 7 复用）。

- [ ] **Step 3: 跑绿 + 提交**

Run: `pnpm build && pnpm test 2>&1 | tail -8` → EXIT=0

```bash
git add src/cli/commands/providers.ts src/tui/commands-providers.ts <各测试件> src/i18n/messages/provider.ts src/i18n/locales/en.ts src/i18n/locales/zh.ts
git commit -m "feat(cli): providers add --protocol 闭集旗标透传；feat(tui): /providers 清单卡协议列"
```

---

### Task 7: GUI ProvidersPane 协议下拉 + i18n 键

**Files:**
- Modify: `gui/src/settings/ProvidersPane.tsx`（ProviderForm :107-110 加 `protocol: Protocol`；EMPTY_PROVIDER :130 加缺省 `'openai'`；源弹窗 :621 区 baseUrl 字段后加协议 select；模型弹窗 :630 区加覆盖 select（空值=跟随源）；save patch :330-336 加 protocol；modelAdd patch 同法；编辑回填 :317 区读 `e.protocol ?? 'openai'`）
- Modify: `gui/src/connection-types.ts`（providers 条目/模型条目镜像类型加 `protocol?: 'openai' | 'anthropic' | 'google'`——grep 该文件 providers 相关 interface 后平级加）
- Modify: `src/i18n/messages/provider.ts` + `src/i18n/locales/en.ts` + `src/i18n/locales/zh.ts`（键三件套）
- Test: `gui/src/settings/__tests__/`（按 ProvidersPane 既有测试件形态扩展；无独立件则新建 render+交互用例，手法照 `ChannelsPane.test.tsx`）

**Interfaces:**
- Consumes: daemon upsert/probe protocol 面（Task 5）
- Produces: 源弹窗协议三选（缺省 openai）+ 模型弹窗覆盖三选+跟随源；i18n 键 `provider.field.protocol` / `provider.field.protocolFollow`

- [ ] **Step 1: i18n 键三件套**（先行——GUI 用键在词库必须在场，coverage 测试锁面）

`src/i18n/messages/provider.ts`：

```ts
  'provider.field.protocol': {
    params: {},
    surface: 'label',
    context: 'Providers provider dialog label and accessible name for the wire protocol select',
  },
  'provider.field.protocolFollow': {
    params: {},
    surface: 'label',
    context: 'Providers model dialog protocol override option meaning inherit from the provider entry',
  },
```

`src/i18n/locales/en.ts`（:1342 区平级）：`'provider.field.protocol': 'Protocol',`、`'provider.field.protocolFollow': 'Follow source',`
`src/i18n/locales/zh.ts`（:1330 区平级）：`'provider.field.protocol': '协议',`、`'provider.field.protocolFollow': '跟随源',`

Run: `pnpm build && pnpm test 2>&1 | tail -8` → EXIT=0（coverage/sweep 测试锁面过）

- [ ] **Step 2: ProvidersPane 实现**

源弹窗（baseUrl 字段后）：

```tsx
          <ModalField label={msg('provider.field.protocol')}>
            <select className="sx-setting-input" aria-label={msg('provider.field.protocol')} value={providerForm.protocol} onChange={(e) => setProviderForm({ ...providerForm, protocol: e.target.value as Protocol })}>
              <option value="openai">OpenAI（Chat Completions）</option>
              <option value="anthropic">Anthropic（Messages API）</option>
              <option value="google">Google（Generative Language API）</option>
            </select>
          </ModalField>
```

模型弹窗覆盖（值为空串=跟随源）：

```tsx
          <ModalField label={msg('provider.field.protocol')}>
            <select className="sx-setting-input" aria-label={msg('provider.field.protocol')} value={modelForm.protocol ?? ''} onChange={(e) => setModelForm({ ...modelForm, protocol: e.target.value === '' ? undefined : (e.target.value as Protocol) })}>
              <option value="">{msg('provider.field.protocolFollow')}</option>
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
              <option value="google">Google</option>
            </select>
          </ModalField>
```

配套：`ProviderForm` 类型加 `protocol: Protocol`；模型弹窗 draft 状态加 `protocol?: Protocol`；源保存 patch **恒带** `protocol: providerForm.protocol`（显式 openai 也落键——update 语义「未提字段不动」，省略会把 anthropic 残留为旧值，改回 openai 无法生效）；modelAdd/modelEdit patch 加条目 protocol（同款恒带或 undefined 显式清空语义按 catalog 写面输入类型定）；编辑回填 `setProviderForm({ ..., protocol: e.protocol ?? 'openai' })`；`Protocol` 类型 import（gui 直 import 主仓 TS 源类型同源——`import type { Protocol } from '../../src/types'` 路径按 gui/tsconfig 别名现款）。GUI 类型面（`connection-types.ts` 镜像字段）grep 后平级加。

- [ ] **Step 3: 测试 + 提交**

GUI 测试（render 断言协议 select 在场 + 切值进 patch）按该目录现款手法；主仓 `pnpm test` 全绿 + GUI 套件按 `docs/agents/RELEASE-DEPLOY.md` 登记命令跑（执行者按该文档定位）。

```bash
git add gui/src/settings/ProvidersPane.tsx gui/src/settings/__tests__/ gui/src/connection-types.ts src/i18n/messages/provider.ts src/i18n/locales/en.ts src/i18n/locales/zh.ts
git commit -m "feat(gui): ProvidersPane 协议三选下拉（源级缺省+模型级跟随源覆盖）+ i18n 键三件套"
```

---

### Task 8: 收口门链（全量四门 + 终检）

**Files:**
- Verify-only（无新改动；发现问题回对应任务修）

- [ ] **Step 1: 四门全绿**

```bash
pnpm build 2>&1 | tail -3        # EXIT=0（gate-run build 三步标签上屏）
pnpm test 2>&1 | tail -8         # EXIT=0 全量
pnpm selfcheck 2>&1 | tail -5    # EXIT=0（tools : 行/skills/resolve/tui 管线）
pnpm arch-check 2>&1 | tail -3   # 0 违规（R1–R7；R2 散写 id 不涉——本设计无随机 id）
```

- [ ] **Step 2: 无残渣终检**

```bash
grep -rn "from './wire'" src/model/ ; grep -rn "from './usage'" src/model/ ; ls src/model/wire.ts src/model/usage.ts 2>&1
grep -rn "isUnsupportedEffortError" src/ --include="*.ts" | grep -v wire  # effort.ts 死函数确认零引用
grep -rn "OpenAI request failed" src/ --include="*.ts" | grep -v wire    # 错误形只出 transport errorPrefix 单点
```

Expected: 全部零命中/文件不存在；REPO-MAP:60 model/ 行与实际文件集一致（wire/usage 已摘、三 profile+transport+wire-profile 已登记）。

- [ ] **Step 3: spec 对照终检**

spec §9 测试面逐条勾验（字节稳定三协议、缓存断点放点、签名回传、name 反查、schema strip、probe 三形、两级解析缺省零漂移）；§1.2 非目标确认零越界（Vertex/Responses/env 协议化/断点配置化零实现）。

- [ ] **Step 4: 收口提交（如有终检零星修正）**

```bash
git add -A -- docs/agents/REPO-MAP.md docs/superpowers/specs/2027-01-02-multi-protocol-adapters-design.md
git commit -m "chore(model): 多协议适配层收口——REPO-MAP 终检与 spec 状态推进"
```
