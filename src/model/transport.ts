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
import { RETRY_BASE_DELAY_MS, MAX_REQUEST_RETRIES, isRetryableHttpStatus, isRetryableNetworkError, networkErrorReason, parseRetryAfter, retryBackoffMs } from './retry';
import { makeFrameSplitter, type EncodeInput, type StreamDelta, type UsageValues, type WireProfile } from './wire-profile';

export class HttpChatAdapter implements ModelAdapter {
  readonly provider: string;
  /** 展示标签（banner/日志）：缺省回退 provider；openai 侧为「模型名」 */
  readonly label: string;
  /** 该模型最大上下文 tokens（cfg > env；undefined = 未配置，窗口解析回退全局链） */
  readonly contextWindow: number | undefined;
  /** 能力位（J2）：真实 chat 面在场的显式声明——isModelSummarizer 门禁据此判定，provider 字符串退役为纯标识 */
  readonly capabilities: { chat?: boolean } = { chat: true };
  protected readonly profile: WireProfile;
  private baseURL: string;
  private apiKey: string;
  private model: string;
  private timeoutMs: number;
  private retryDelayMs: number;
  private effort: ReasoningEffort | undefined;
  /** 图片输入能力位（providers supportsImages；undefined=未声明按支持放行） */
  private readonly supportsImages: boolean | undefined;
  /** 自定义请求参数（providers models[].params；undefined=零穿参，请求体形态与旧版逐字节一致） */
  private readonly params: EncodeInput['params'];
  /** 单轮最大输出 tokens（anthropic 必填 max_tokens/google generationConfig 消费；openai 不发现状零漂移） */
  private readonly maxOutputTokens: number | undefined;
  /** effort 探测缓存（进程内会话级）：请求档 → 端点实际生效档；换请求档自动失效按新序列重探 */
  private effortResolved?: { requested: ReasoningEffort; resolved: ReasoningEffort };
  /** 已判不支持 reasoning_effort 的档位（逐档记忆，跨请求档共享，防重复打无效请求） */
  private effortUnsupported = new Set<ReasoningEffort>();
  /** 端点拒收自动缓存路由键（prompt_cache_key）后的记忆位：置真即后续请求省略该键（形态回旧版） */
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

  /** 当前生效的缺省思考强度（undefined=未配置，请求零穿参） */
  resolveEffort(): ReasoningEffort | undefined {
    return this.effort;
  }

  /** effort 探测缓存读取（§5.2 生效档回执）：请求档经降级探测后的实际生效档；未探测回 undefined（调用方回退请求档） */
  resolvedEffort(requested: ReasoningEffort): ReasoningEffort | undefined {
    return this.effortResolved?.requested === requested ? this.effortResolved.resolved : undefined;
  }

  /** 可中断退避：外部 Esc/Ctrl+C 能在等待重连窗口内即刻退出，不睡满退避时长 */
  private async waitRetry(delayMs: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new Error('Task interrupted');
    if (delayMs <= 0) return;
    await new Promise<void>((resolve, reject) => {
      const onAbort = (): void => {
        clearTimeout(timer);
        reject(new Error('Task interrupted'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, delayMs);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** 请求体发送单点（超时/中断合并/错误形态统一 + 瞬时错自动重连）。重试面=网络连接类错误、
   *  408/409/425、429（限流，非配额/余额耗尽）、全部 5xx（含 529 过载），最多重连
   *  MAX_REQUEST_RETRIES 次（不含初次），指数退避封顶 30s 并遵守 Retry-After；
   *  **不重试**：fatal 4xx（含 402 余额不足、429 insufficient_quota/billing 族——错误面带端点
   *  detail）、本端整轮硬超时（600s 含生成，重试即数倍最坏延迟，保持直抛）、外部中断。
   *  chat/chatStream/effort 探测三路经此单点同源受益；重连次数经 hooks.onRetry 旁路呈现 */
  private async doFetch(target: { url: string; headers: Record<string, string> }, body: Record<string, unknown>, signal?: AbortSignal, hooks?: UsageHooks): Promise<Response> {
    let retryActive = false;
    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
      // 外部中断 signal 与超时合并（AbortSignal.any，Node ≥20.3）：用户 Esc/Ctrl+C 即刻中止在途请求
      const merged = signal ? AbortSignal.any([ctrl.signal, signal]) : ctrl.signal;
      let resp: Response;
      try {
        resp = await fetch(target.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...target.headers },
          body: JSON.stringify(body),
          signal: merged,
        });
      } catch (e) {
        clearTimeout(timer);
        if (signal?.aborted) throw new Error('Task interrupted');
        if (e instanceof Error && e.name === 'AbortError') throw new Error('Model call timed out');
        if (attempt < MAX_REQUEST_RETRIES && isRetryableNetworkError(e)) {
          const retryAt = attempt + 1;
          const delayMs = retryBackoffMs(this.retryDelayMs, retryAt);
          retryActive = true;
          hooks?.onRetry?.({ attempt: retryAt, max: MAX_REQUEST_RETRIES, delayMs, reason: networkErrorReason(e) });
          await this.waitRetry(delayMs, signal);
          continue;
        }
        throw e;
      }
      clearTimeout(timer);
      // 429 需读响应体区分限流与余额/配额耗尽（clone 探测，原响应体零消费）
      const detail = resp.status === 429 ? (await resp.clone().text().catch(() => '')).slice(0, 300) : '';
      if (attempt < MAX_REQUEST_RETRIES && isRetryableHttpStatus(resp.status, detail)) {
        const retryAt = attempt + 1;
        const retryAfter = parseRetryAfter(resp.headers.get('retry-after'));
        const delayMs = Math.max(retryBackoffMs(this.retryDelayMs, retryAt), retryAfter ?? 0);
        retryActive = true;
        hooks?.onRetry?.({ attempt: retryAt, max: MAX_REQUEST_RETRIES, delayMs, reason: `HTTP ${resp.status}` });
        await resp.body?.cancel().catch(() => {}); // 释放连接，错误面由重试后的最终响应承担
        await this.waitRetry(delayMs, signal);
        continue;
      }
      if (retryActive) hooks?.onRetry?.(null); // 重连已恢复（或落到最终响应，后续由 error 通道呈现）
      return resp;
    }
  }

  /** 非 ok 响应转错误：消息附端点响应体（截断 300 字符），供 effort 不支持识别与问题定位 */
  private async requestError(resp: Response): Promise<Error> {
    let detail = '';
    try {
      detail = (await resp.text()).slice(0, 300);
    } catch {
      // 响应体不可读时仅报状态码
    }
    return new Error(`${this.profile.errorPrefix} request failed: ${resp.status}${detail ? ` ${detail}` : ''}`);
  }

  /** effort 感知编码：effective 档同源进 encodeBody（协议 max_tokens↔budget 约束一致）与 encodeEffort（参数块）。
   *  effortOverride 是唯一档位源（undefined=本轮不发档——探测环「省略参数用模型默认」的回退语义）；
   *  input.effort/this.effort 已在 sendWithEffort 归口，此处不再兜底，防已判不支持的档经兜底链原档重发 */
  private encodeWithEffort(input: EncodeInput, effortOverride: ReasoningEffort | undefined): Record<string, unknown> {
    const effective = effortOverride;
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
    // 全序列不支持：省略参数，用模型默认（显式抹去 effort——encodeBody 不得再见到请求档）
    return this.sendAugmented(target, { ...input, effort: undefined }, undefined, signal, hooks);
  }

  /** 用量四钩子回传（cache → prompt → completion → usage；值包经 profile.extractUsage 统一量纲） */
  private emitUsage(data: unknown, hooks?: UsageHooks): void {
    const u: UsageValues = this.profile.extractUsage(data);
    hooks?.onCache?.(u.cache);
    hooks?.onPrompt?.(u.prompt);
    hooks?.onCompletion?.(u.completion);
    hooks?.onUsage?.(u.usage);
  }

  /** 图片输入守卫：模型声明不支持（providers supportsImages:false）而请求携带 images 即 fail-fast——
   *  打必败请求只会换来端点含混 4xx，此处直接给可行动文案（daemon 侧英文,GUI 拦截面另有双语提示） */
  private guardImages(req: ChatRequest): void {
    if (this.supportsImages === false && req.messages.some((m) => m.role === 'user' && m.images !== undefined && m.images.length > 0)) {
      throw new Error(`model ${this.model} does not support image input`);
    }
  }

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

  /** function calling 轮面：messages + tools 下发（tool_choice 缺省 auto），请求体不带 response_format；usage 三钩子回传与流式路同源 */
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
      let reasoningFull = ''; // 思考增量聚合（续轮回传载荷；非思考端点恒空串零穿参）
      let signatureFull = ''; // 签名增量聚合（anthropic thinking 载体；旧协议恒空串零穿参）
      /** index → 聚合中的调用分片（id/name 首片带、arguments 逐片拼接） */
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
        // 生成期快照（串引用传递零拷贝；节流在消费侧）：index 升序全量分片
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
      // finish 在 parser 回调闭包内改写，TS CFA 不追踪闭包赋值（流内恒窄化为初值 'stop'）——按声明类型读出再比较
      const finishValue = finish as ChatResult['finish'];
      return {
        finish: finishValue,
        content: full,
        toolCalls: finishValue === 'tool_calls' ? toolCalls : [],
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
