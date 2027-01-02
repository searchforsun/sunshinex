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
      // 自定义请求参数先铺：协议字段在其后列装配，同名者以协议为准
      ...(input.params ?? {}),
      model: input.model,
      ...(systemTexts.length > 0 ? { system: [{ type: 'text', text: systemTexts.join('\n\n'), cache_control: { type: 'ephemeral' } }] } : {}),
      max_tokens: Math.max(input.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, budget !== undefined ? budget + 1024 : 0),
      // thinking 随档发（encodeEffort 参数块同表同档——底座覆盖层幂等）；none 档零键
      ...(budget !== undefined ? { thinking: { type: 'enabled', budget_tokens: budget } } : {}),
      ...(input.stream ? { stream: true } : {}),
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
