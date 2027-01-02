/** wire profile 闭集接口与共用件：三协议各自实现同一 profile，传输底座（transport.ts）只认本接口。
 *  规范形 → 协议 JSON 的编码/解码全收此层纯函数——协议差异不渗入提示词装配面（§10：编码确定性
 *  纯函数，相邻帧前缀稳定零影响）。Protocol 类型本体登记 src/types.ts（config 层 type-only 引用，
 *  维持 config↔model 零反向依赖——config/effort 叶先例）。 */
import type { ChatMessage, ChatResult, ChatTool, Protocol, ReasoningEffort } from '../types';
import type { RequestParams } from './request-params';
import { anthropicProfile } from './wire.anthropic';
import { googleProfile } from './wire.google';
import { openaiProfile } from './wire.openai';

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

/** 闭集注册表：协议 → profile 单点（resolveProfile 唯一消费；新协议=本表新增一行，齐员完整性由类型面强制） */
const PROFILES: Record<Protocol, WireProfile> = {
  openai: openaiProfile,
  anthropic: anthropicProfile,
  google: googleProfile,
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
