/** openai 协议 wire profile：Chat Completions 形态（闭集语义钉死——第三方端点事实标准面；
 *  Responses API 留加性扩位第四件，本件语义不变）。toWireMessages/toWireTools/parseChatResult
 *  与 usage 四提取器自 wire.ts/usage.ts 平移，行为逐字节零漂移 */
import { createHash } from 'node:crypto';
import type { ChatMessage, ChatResult, ChatTool, ReasoningEffort, ToolCallSpec } from '../types';
import type { AugmentFlags, EncodeInput, StreamDelta, UsageValues, WireProfile } from './wire-profile';

/** 消息视图 → wire 形态（assistant.toolCalls → tool_calls；tool → role:tool + tool_call_id）。
 *  assistant.reasoning 原样回传为 reasoning_content：交错思考端点（DeepSeek/Qwen 系思考模式）的
 *  硬约束是**字段在场**——实测空串 200、缺字段 400 "must be passed back"（思考模式默认开但模型偶尔
 *  整轮零思考，buildMessages 对当轮批消息兜底空串）；字段未定义（旧任务轮/非思考端点）零穿参。
 *  user.images（用户随行附件，dataURL）→ OpenAI vision 形态 content 块数组（text + image_url×N） */
export function toWireMessages(messages: ChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((m) => {
    if (m.role === 'assistant') {
      return {
        role: 'assistant',
        content: m.content,
        ...(m.reasoning !== undefined ? { reasoning_content: m.reasoning } : {}),
        ...(m.toolCalls && m.toolCalls.length > 0
          ? { tool_calls: m.toolCalls.map((t) => ({ id: t.id, type: 'function', function: { name: t.name, arguments: t.argsJson } })) }
          : {}),
      };
    }
    if (m.role === 'tool') return { role: 'tool', content: m.content, tool_call_id: m.toolCallId };
    if (m.role === 'user' && m.images !== undefined && m.images.length > 0) {
      return {
        role: 'user',
        content: [{ type: 'text', text: m.content }, ...m.images.map((url) => ({ type: 'image_url', image_url: { url } }))],
      };
    }
    return { role: m.role, content: m.content };
  });
}

/** 注册表工具 → API tools 字段 */
export function toWireTools(tools: ChatTool[]): Array<Record<string, unknown>> {
  return tools.map((t) => ({ type: 'function', function: { name: t.function.name, description: t.function.description, parameters: t.function.parameters } }));
}

/** 非 streaming 响应 choices[0] → 轮聚合结果（finish=tool_calls 之外一律归 stop 保守收束）；
 *  reasoning_content（思考模式端点扩展）捕获进结果供续轮回传 */
export function parseChatResult(data: unknown): ChatResult {
  const choice = (data as { choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> }; finish_reason?: string }>} | null)?.choices?.[0];
  const msg = choice?.message;
  const calls: ToolCallSpec[] = (msg?.tool_calls ?? []).map((t, i) => ({
    id: t.id ?? `call_${i}`,
    name: t.function?.name ?? '',
    argsJson: t.function?.arguments ?? '',
  }));
  const finish = choice?.finish_reason === 'tool_calls' ? 'tool_calls' : 'stop';
  const reasoning = msg?.reasoning_content ?? msg?.reasoning;
  return { finish, content: msg?.content ?? '', toolCalls: finish === 'tool_calls' ? calls : [], ...(reasoning ? { reasoning } : {}) };
}

/** 从 OpenAI 兼容响应 JSON 解析 usage.total_tokens；缺失/非数字回 0（无占位计数） */
export function extractUsage(data: unknown): number {
  const tokens = (data as { usage?: { total_tokens?: unknown } } | null)?.usage?.total_tokens;
  return typeof tokens === 'number' && Number.isFinite(tokens) ? tokens : 0;
}

/** 从 OpenAI 兼容响应 JSON 解析 usage.prompt_tokens（缓存命中率分母，与 cached_tokens 同量纲）；缺失/非数字回 0 */
export function extractPromptTokens(data: unknown): number {
  const tokens = (data as { usage?: { prompt_tokens?: unknown } } | null)?.usage?.prompt_tokens;
  return typeof tokens === 'number' && Number.isFinite(tokens) ? tokens : 0;
}

/** 从 OpenAI 标准响应解析 usage.completion_tokens（输出 token 速度分子；端点不回传则永不触发——
 *  速度显示回 0 即隐藏，不做 total−prompt 推算兜底：reasoning 计入口径各异，推算必虚） */
export function extractCompletionTokens(data: unknown): number {
  const tokens = (data as { usage?: { completion_tokens?: unknown } } | null)?.usage?.completion_tokens;
  return typeof tokens === 'number' && Number.isFinite(tokens) ? tokens : 0;
}

/** 从 OpenAI 标准响应解析 prompt 缓存命中 tokens：仅认 usage.prompt_tokens_details.cached_tokens（缺失或三方私有字段一律回 0，不做任何第三方 API 适配） */
export function extractCacheTokens(data: unknown): number {
  const usage = (data as { usage?: Record<string, unknown> } | null)?.usage;
  const cached = (usage?.prompt_tokens_details as { cached_tokens?: unknown } | undefined)?.cached_tokens;
  return typeof cached === 'number' && Number.isFinite(cached) ? cached : 0;
}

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
