/** google 协议 wire profile（Generative Language API / AI Studio API Key 形态——spec §0 裁定 4；
 *  Vertex OAuth 不在 v1）：contents[].parts 形态、systemInstruction、functionCall/functionResponse
 *  （functionResponse 需工具名——自紧邻前条 assistant.toolCalls 按 toolCallId 确定性反查）、
 *  functionDeclarations OpenAPI 子集（allowlist 确定性剥除拒收键）、thinkingBudget 映射、
 *  thoughtSignature 回传（Gemini 函数调用连续性要求；与 anthropic 签名同机制复用 canonical
 *  reasoningSignature——spec §5.3 增补）。Google 不回传 call id → 确定性生成 call_N（响应序）。 */
import type { ChatMessage, ChatResult, ReasoningEffort, ToolCallSpec } from '../types';
import type { AugmentFlags, EncodeInput, StreamDelta, UsageValues, WireProfile } from './wire-profile';
import { parseDataURL } from './wire.anthropic';

/** effort 档 → thinking 预算（none 无键=不发 thinkingConfig、零探测；encodeBody 与 encodeEffort 同表单源） */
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

/** usageMetadata → usage 四值（google 量纲：prompt+completion，cache 单列不计入总量） */
function toUsage(data: unknown): UsageValues {
  const u = (data as { usageMetadata?: Record<string, unknown> } | null)?.usageMetadata ?? {};
  const prompt = num(u['promptTokenCount']);
  const completion = num(u['candidatesTokenCount']);
  return { usage: prompt + completion, prompt, cache: num(u['cachedContentTokenCount']), completion };
}

/** 响应 parts 聚合面共用：thought part → reasoning/签名，functionCall part → 调用（args 序列化原文），
 *  其余 text part → content。thought 置于 functionCall 前判（thinking part 同样携带 text 字段） */
function readParts(parts: Array<{ text?: string; thought?: boolean; thoughtSignature?: string; functionCall?: { name?: string; args?: unknown } }>): { content: string; reasoning: string; signature: string; calls: ToolCallSpec[] } {
  let content = '';
  let reasoning = '';
  let signature = '';
  const calls: ToolCallSpec[] = [];
  for (const part of parts) {
    if (part.functionCall !== undefined && typeof part.functionCall.name === 'string') {
      calls.push({ id: `call_${calls.length}`, name: part.functionCall.name, argsJson: JSON.stringify(part.functionCall.args ?? {}) });
    } else if (part.thought === true) {
      reasoning += part.text ?? '';
      if (typeof part.thoughtSignature === 'string') signature = part.thoughtSignature;
    } else if (typeof part.text === 'string') {
      content += part.text;
    }
  }
  return { content, reasoning, signature, calls };
}

/** 消息流 → contents 轮（相邻同角色 parts 确定性归并——并连 functionResponse 合一 user 等；
 *  role 映射 assistant→model、tool→user functionResponse；user images 前置于 text） */
function toContents(messages: ChatMessage[]): Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> {
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
  const push = (role: 'user' | 'model', part: Record<string, unknown>): void => {
    const last = contents[contents.length - 1];
    if (last !== undefined && last.role === role) last.parts.push(part);
    else contents.push({ role, parts: [part] });
  };
  for (const m of messages) {
    if (m.role === 'system') continue; // system 提取 systemInstruction 顶层参数（encodeBody 内合并）
    if (m.role === 'assistant') {
      // thoughtSignature 回传置首：仅 reasoning+签名双在场（Gemini 函数调用连续性的端点校验面——缺签名思考确定性不回传）
      if (m.reasoning !== undefined && m.reasoning !== '' && m.reasoningSignature !== undefined && m.reasoningSignature !== '') {
        push('model', { text: m.reasoning, thought: true, thoughtSignature: m.reasoningSignature });
      }
      if (m.content !== null && m.content !== '') push('model', { text: m.content });
      for (const t of m.toolCalls ?? []) {
        let args: unknown = {};
        try { args = JSON.parse(t.argsJson === '' ? '{}' : t.argsJson); } catch { args = {}; } // 坏 JSON 结构兜底空对象
        push('model', { functionCall: { name: t.name, args } });
      }
    } else if (m.role === 'tool') {
      push('user', { functionResponse: { name: findFunctionName(messages, m.toolCallId), response: { result: m.content } } });
    } else {
      for (const url of m.images ?? []) {
        const img = parseDataURL(url);
        if (img !== undefined) push('user', { inline_data: { mime_type: img.mediaType, data: img.data } });
      }
      if (m.content !== '') push('user', { text: m.content });
    }
  }
  return contents;
}

export const googleProfile: WireProfile = {
  id: 'google',
  defaultBaseUrl: 'https://generativelanguage.googleapis.com',
  errorPrefix: 'Google',

  /** 模型名走 URL 路径、API Key 走专有头（x-goog-api-key）；流式=action 换 :streamGenerateContent?alt=sse */
  requestTarget(baseURL: string, apiKey: string, model: string, stream: boolean): { url: string; headers: Record<string, string> } {
    const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    return { url: `${baseURL.replace(/\/+$/, '')}/v1beta/models/${model}:${action}`, headers: { 'x-goog-api-key': apiKey } };
  },

  encodeBody(input: EncodeInput): Record<string, unknown> {
    const systemTexts = input.messages.filter((m): m is Extract<ChatMessage, { role: 'system' }> => m.role === 'system').map((m) => m.content);
    const budget = input.effort !== undefined ? GEMINI_BUDGET[input.effort] : undefined;
    // thinkingConfig 必须嵌在 generationConfig 内部（与 maxOutputTokens 同容器）——encodeBody 是唯一合法发射点
    const generationConfig: Record<string, unknown> = {
      ...(input.maxOutputTokens !== undefined ? { maxOutputTokens: input.maxOutputTokens } : {}),
      ...(budget !== undefined ? { thinkingConfig: { thinkingBudget: budget } } : {}),
    };
    return {
      // 自定义请求参数先铺：协议字段在其后列装配，同名者以协议为准
      ...(input.params ?? {}),
      ...(systemTexts.length > 0 ? { systemInstruction: { parts: [{ text: systemTexts.join('\n\n') }] } } : {}),
      contents: toContents(input.messages),
      ...(input.tools !== undefined && input.tools.length > 0
        ? { tools: [{ functionDeclarations: input.tools.map((t) => ({ name: t.function.name, description: t.function.description, parameters: toGeminiSchema(t.function.parameters ?? {}) })) }] }
        : {}),
      ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
    };
  },

  augmentBody(body: Record<string, unknown>, _flags: AugmentFlags): Record<string, unknown> { return body; }, // 恒等：google 无探测缝

  parseResponse(data: unknown): ChatResult {
    const parts = (data as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean; thoughtSignature?: string; functionCall?: { name?: string; args?: unknown } }> } } | null> } | null)?.candidates?.[0]?.content?.parts ?? [];
    const { content, reasoning, signature, calls } = readParts(parts);
    // finish 判定=调用在场（finishReason 任意值归 stop 保守收束——google 语义里 MAX_TOKENS/SAFETY 等终态与工具出牌正交）
    const finish = calls.length > 0 ? 'tool_calls' : 'stop';
    return { finish, content, toolCalls: finish === 'tool_calls' ? calls : [], ...(reasoning !== '' ? { reasoning } : {}), ...(signature !== '' ? { reasoningSignature: signature } : {}) };
  },

  openStreamParser(): { parse(frame: string): StreamDelta[] } {
    // 跨帧状态：流内确定性调用序号 call_N（google 不回传 id，跨帧续计）+ 累计调用在场位（finish.toolCalls 判据）
    let callIndex = 0;
    let sawCall = false;
    return {
      parse: (frame: string): StreamDelta[] => {
        const deltas: StreamDelta[] = [];
        for (const line of frame.split('\n')) {
          const data = line.replace(/^data:\s*/, '');
          if (!data || data === '[DONE]') continue;
          let ev: {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean; thoughtSignature?: string; functionCall?: { name?: string; args?: unknown } }> }; finishReason?: string }>;
            usageMetadata?: Record<string, unknown>;
          };
          try { ev = JSON.parse(data) as typeof ev; } catch { continue; }
          for (const part of ev.candidates?.[0]?.content?.parts ?? []) {
            if (part.functionCall !== undefined && typeof part.functionCall.name === 'string') {
              sawCall = true;
              deltas.push({ kind: 'tool', index: callIndex, id: `call_${callIndex}`, name: part.functionCall.name, argsDelta: JSON.stringify(part.functionCall.args ?? {}) });
              callIndex++;
            } else if (part.thought === true) {
              deltas.push({ kind: 'reasoning', text: part.text ?? '', ...(typeof part.thoughtSignature === 'string' && part.thoughtSignature !== '' ? { signatureDelta: part.thoughtSignature } : {}) });
            } else if (typeof part.text === 'string' && part.text !== '') {
              deltas.push({ kind: 'text', text: part.text });
            }
          }
          if (ev.candidates?.[0]?.finishReason !== undefined) deltas.push({ kind: 'finish', toolCalls: sawCall });
          if (ev.usageMetadata !== undefined) deltas.push({ kind: 'usage', usage: toUsage(ev) });
        }
        return deltas;
      },
    };
  },

  extractUsage(data: unknown): UsageValues {
    return toUsage(data);
  },

  /** none → null（零探测省略）；可发档 → 空对象（thinkingConfig 须嵌 generationConfig 内部、与
   *  maxOutputTokens 同容器，encodeBody 读 input.effort 派生是唯一合法发射点——顶层展开注入空键集零副作用，
   *  若注顶层 thinkingConfig 成非法顶键、若注整个 generationConfig 会覆盖 maxOutputTokens） */
  encodeEffort(effort: ReasoningEffort): Record<string, unknown> | null {
    return effort === 'none' ? null : {};
  },

  isUnsupportedEffortError(e: unknown): boolean {
    const msg = e instanceof Error ? e.message : '';
    const m = /request failed: (\d{3})/.exec(msg);
    return m !== null && (Number(m[1]) === 400 || Number(m[1]) === 422) && /thinkingConfig|thinkingBudget/i.test(msg);
  },
};
