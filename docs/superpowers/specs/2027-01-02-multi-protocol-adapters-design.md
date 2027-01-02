# 多协议适配层设计（openai / anthropic / google 三协议闭集）

- 日期：2027-01-02
- 状态：设计定稿（brainstorming 评审通过，待转实施计划）
- 范围：`src/model/`（wire/adapter/transport 拆件）、`src/types.ts`（Protocol/reasoningSignature 契约扩展）、`src/config/providers.ts`（protocol 两级语义键）、`src/runtime.ts` + `src/model/catalog.ts`（装配工厂）、`src/serve/config-handlers.providers.ts`（upsert/probe）、`gui/src/settings/ProvidersPane.tsx`（协议下拉）、`src/tui/commands-providers.ts`（只读卡）、`src/cli` providers 命令族（字段透传）、各层测试件
- 架构依据：AGENTS §4（分层依赖方向）、§5（wire 层差异=闭集形态+确定归一，属许可容错第一类；核心契约零兼容不涉——本设计不改提示词装配面）、§10（前缀缓存第一要义——协议编码是 buildMessages 下游确定性纯函数，链上字节零变化）、§13（平台兼容：全 node: 内置 fetch+SSE，零新依赖）

## 0. 关键裁定（brainstorming 三问 + 方案选择）

1. **方案 A：传输底座 + 三协议 wire profile（组合式）**——协议无关面（重试/超时/中断合并/effort 探测环/流式聚合态机/usage 管线）收编进共享底座；每协议一个纯函数 profile 模块实现同一闭集接口。否决继承式三独立适配器（编排骨架三处重复）与单适配器 if 分支（违反一文件一职责）。
2. **Anthropic 提示词缓存断点 v1 内置**——`cache_control` 自动置两枚：system 段尾 + 工具清单末项（均在冻结稳定段），对话尾部不打点（防缓存抖动）。不设配置开关（纯收益确定性行为，§10 第一要义；Anthropic 原生不打破点即零缓存命中）。
3. **Anthropic 扩展思考全量支持（含签名回传）**——规范形 `ChatMessage` assistant 分支与 `ChatResult` 增可选字段 `reasoningSignature`（加性变更，旧协议/旧模型 undefined 零影响）；wire 层把 `assistant.reasoning(+signature)` 确定性回传为 `thinking` 置首内容块（带工具轮 Anthropic 硬约束：缺签名 400）。
4. **Google 协议钉 AI Studio（Generative Language API）API Key 形态**——`x-goog-api-key` 头直连 `generativelanguage.googleapis.com`；Vertex（OAuth/区域端点/项目头）不在 v1。
5. **`protocol: 'openai'` 语义钉死 = Chat Completions 形态**——第三方端点（DeepSeek/Qwen/GLM/vLLM/网关族）只在 Chat Completions 层兼容（事实标准）；OpenAI 自家模型两 API 面均可用，Chat Completions 零功能损失。Responses API 留**加性扩位**（将来第四件 `wire.openai-responses.ts` + 枚举值 `'openai-responses'`，存量零迁移）；Azure OpenAI 原生形态（deployment URL + `api-key` 头）不在闭集（经网关可用）。Responses 独有面（服务端状态链/内置工具）与 §10 自持链模型、工具面架构相悖，不消费。

## 1. 目标与非目标

### 1.1 目标

- providers 配置新增 `protocol` 维度（源级缺省 + 模型级覆盖，两级优先级同 `contextWindow` 现款），闭集三选，缺省 `'openai'`——**既有 settings.json 逐字节零迁移**。
- 底层适配器按协议编码/解码：三协议 chat/chatStream 全功能对等（function calling、流式增量、思考链、图片输入、usage 四钩子、effort 档位）。
- 上层贯穿：GUI provider 弹窗协议下拉、TUI 只读卡协议列、daemon upsert/probe 协议感知、CLI 写面字段透传。
- `maxOutputTokens`（models 条目已在档、运行时未消费）随本批贯穿到运行面：anthropic 必填 `max_tokens` 消费之，google `generationConfig.maxOutputTokens` 消费之。

### 1.2 非目标（v1 不做）

- Vertex AI / AWS Bedrock 鉴权链（OAuth/SigV4）。
- OpenAI Responses API（留加性扩位，见裁定 5）。
- env 单模型装配（`buildModel` env 直导出形态）协议化——恒 openai，不扩 SEMANTIC_KEYS 面（多源场景由 providers 面覆盖）。
- Anthropic 缓存断点配置化（自动两枚不可配）。
- Google 显式 context caching API（隐式缓存自然受益，零请求面动作）。
- openai 协议发 `max_tokens`（现状零漂移，`params` 逃生口照旧）。

## 2. 现有基线（扩展点）

| 面 | 现状 | 本设计用法 |
|---|---|---|
| 规范形 | `src/types.ts` `ChatMessage`/`ChatRequest`/`ChatResult`/`ChatTool`——协议中立 | 不变（加 `reasoningSignature` 可选字段） |
| wire 面 | `src/model/wire.ts` 52 行三纯函数（OpenAI 形态） | 平移 `wire.openai.ts`，同接口扩两新件 |
| 适配器 | `OpenAIAdapter`（adapter.ts:125-442：传输+编排+effort 探测+cache-key 探测+SSE 重组） | 拆底座 + 薄壳 |
| 装配 | `choiceAdapterConfig` 硬编码 `provider:'openai'`；`ModelSwitcher.buildAdapter` / `runtime.buildModel`/`buildTierRouterFromChoices` 硬编码 `new OpenAIAdapter` | 工厂单点按 protocol 选 profile |
| providers 配置 | `ParsedProviderEntry`/`ModelChoice`：baseUrl/apiKey/contextWindow/reasoningEffort/supportsImages/tier/params，两级优先级 | 加 `protocol`（两级）+ `maxOutputTokens` 贯穿 |
| daemon | `config-handlers.providers.ts` upsert patch + `probeProviderModels`（GET /models Bearer） | protocol 校验 + 三协议 probe |
| 能力位 | `capabilities:{chat:true}`（J2）——真实模型显式自述，摘要/记忆管线门禁 | 底座统一置位，三协议自动同权 |

## 3. 架构总览

```
buildMessages（不变）→ resolveImageRefs（不变）
  → HttpChatAdapter（transport.ts 传输底座，协议无关）
      → profile.encodeBody          规范形 → 协议 JSON（含协议私有装饰）
      → profile.augmentBody         探测缝（openai=prompt_cache_key；他协议恒等）
      → doFetch（重试/超时/中断合并；url+headers 来自 profile.requestTarget）
      → profile.parseResponse / parseStreamFrame → 归一 StreamDelta 事件
      → 共用聚合态机 → ChatResult(+reasoningSignature) → usage 四钩子回传
```

- 规范形是唯一中心：loop/graph/session/prompt 装配面零改动。§10 零击穿：协议编码是 buildMessages 下游确定性纯函数（零时间戳/随机/时变源），相邻帧前缀稳定不受协议影响。
- 错误通道分域不破：适配器仍走异常/Error 通道（模型域），消息统一形 `<Protocol> request failed: <status> <detail>`。

## 4. wire-profile 接口与传输底座

### 4.1 文件布局

```text
src/model/
  wire-profile.ts    # WireProfile/StreamDelta/UsageValues/EncodeInput 接口 + resolveProfile 闭集工厂 + SSE 分帧器
  wire.openai.ts     # openai profile（自 wire.ts 平移；wire.ts 删除无痕，导入点随迁）
  wire.anthropic.ts  # 新件
  wire.google.ts     # 新件
  transport.ts       # HttpChatAdapter 底座
  adapter.ts         # 契约类型（ModelAdapter/UsageHooks/LLMConfig）+ OpenAIAdapter 薄壳 + Stub/Scripted 不动 + 原路径再导出
```

`Protocol` 类型本体登记 `src/types.ts`（§5 新增共享类型单点；config 层 type-only 引用，维持 config↔model 零反向依赖——`config/effort` 叶先例）。`usage.ts` 四提取器随平移归 openai profile 消费（原路径再导出保持既有导入点零改动，或随导入面直接更新，实施计划裁定）。

### 4.2 WireProfile 接口（闭集）

```ts
interface UsageValues { usage: number; prompt: number; cache: number; completion: number }
type StreamDelta =
  | { kind: 'text'; text: string }
  | { kind: 'reasoning'; text: string; signatureDelta?: string }
  | { kind: 'tool'; index: number; id?: string; name?: string; argsDelta?: string }
  | { kind: 'finish'; toolCalls: boolean }
  | { kind: 'usage'; usage: UsageValues };
interface EncodeInput {
  messages: ChatMessage[]; tools?: ChatTool[]; model: string;
  effort?: ReasoningEffort; maxOutputTokens?: number; stream: boolean; params?: RequestParams;
}
interface WireProfile {
  readonly id: Protocol;
  readonly defaultBaseUrl: string;
  requestTarget(baseURL: string, model: string, stream: boolean): { url: string; headers: Record<string, string> };
  encodeBody(input: EncodeInput): Record<string, unknown>;
  augmentBody(body: Record<string, unknown>, flags: { cacheKeyRejected: boolean }): Record<string, unknown>;
  parseResponse(data: unknown): ChatResult;
  parseStreamFrame(frame: string): StreamDelta[];
  extractUsage(data: unknown): UsageValues;
  encodeEffort(effort: ReasoningEffort): Record<string, unknown> | null;  // null=该档不发（零探测直接省略）
  isUnsupportedEffortError(e: unknown): boolean;
  isUnsupportedCacheKeyError?(status: number, detail: string): boolean;   // 仅 openai 装填
}
function resolveProfile(p: Protocol): WireProfile;  // 闭集工厂单点
```

### 4.3 HttpChatAdapter 底座职责（transport.ts，自 OpenAIAdapter 收编）

- `doFetch`：重试面（网络连接错/408/409/425/429 限流/全 5xx）、指数退避封顶 30s、Retry-After、超时+外部中断 `AbortSignal.any` 合并、fatal 4xx 直抛——全部协议无关；仅 url+headers 参数化自 `requestTarget`。
- `sendWithEffort` 泛化探测环：请求档 → `encodeEffort` 装参逐档试探 → `isUnsupportedEffortError` 判降级 → 探测缓存（`effortResolved`/`effortUnsupported` 现款语义）；`encodeEffort` 返 null 直接省略不探测。
- cache-key 探测缝：`augmentBody`+`isUnsupportedCacheKeyError` 双钩子，拒收记忆位 `cacheKeyRejected` 置真后省略重发一次（openai 装填，语义与现款逐字节同；他协议默认恒等+永不触发）。
- 流式骨架：TextDecoder + `\n\n` 分帧（现款）→ 逐帧 `profile.parseStreamFrame` → 归一事件进**共用聚合态机**（content/reasoning/signature/tool 分片按 index 拼装/finish/usage——现款 chatStream 聚合逻辑收编）→ `onDelta`/`onReasoning`/`onToolArgs`/`onFirstDelta` 钩子管线照旧。
- 通用面：`guardImages`（supportsImages 声明链三协议同语义）、`emitUsage` 四钩子（值源改走 `profile.extractUsage`）、`resolvedEffort`/`resolveEffort`、`capabilities:{chat:true}`。
- `OpenAIAdapter` 变薄壳：`class OpenAIAdapter extends HttpChatAdapter { constructor(cfg) { super(cfg, openaiProfile) } }`——导出名/构造签名/行为零漂移（runtime.ts 既有导入点不动）。

## 5. 三协议件规格

### 5.1 wire.openai.ts（现件平移）

`${baseURL}/chat/completions` + `Authorization: Bearer`；`toWireMessages`（reasoning_content 回传/images vision 块）/`toWireTools`/`parseChatResult`/流式 delta 解析/usage 四提取器原样搬移；`prompt_cache_key` 自动路由与拒收降级经 `augmentBody`/`isUnsupportedCacheKeyError` 装填。**行为逐字节零漂移**（`encodeEffort` 沿用现款 reasoning_effort 闭集直传；'none' 档现款行为不变——新协议见 5.2/5.3 更干净的 none 语义，openai 平移不改）。

### 5.2 wire.anthropic.ts

| 面 | 形态 |
|---|---|
| 端点 | `${baseURL}/v1/messages`（defaultBaseUrl `https://api.anthropic.com`）；headers `x-api-key` + `anthropic-version: 2023-06-01` |
| system | 规范形 system 消息合并（`\n\n` 连接）→ 顶层 `system: [{type:'text', text, cache_control:{type:'ephemeral'}}]`（**断点①**）；无 system 消息则省略 |
| tools | `{name, description, input_schema}`；tools 在场时末个工具置 `cache_control`（**断点②**）；对话尾部永不打点 |
| 消息编码 | assistant → 内容块序列 `[thinking?（reasoning+signature，**置首**）, text?（content 非空时）, tool_use…]`（tool_use：`{type:'tool_use', id, name, input: argsJson 解析失败归 {} }`）；tool → 并连归并为一条 user 消息 `{type:'tool_result', tool_use_id, content}` 块（多条并连工具结果合一 user）；user → text + `image` 块（dataURL 解析 `{type:'base64', media_type, data}`）；**严格交替约束由编码器确定性归并**（相邻同角色内容块拼接） |
| effort 映射 | none→不发 thinking（零探测）；minimal 1024 / low 2048 / medium 8192 / high 16384 / xhigh 32768 / max 60000 → `thinking: {type:'enabled', budget_tokens}`；**max_tokens 约束**：`max_tokens = max(maxOutputTokens ?? 16384, budget + 1024)` |
| effort 探测 | 模型不支持 thinking（老模型 400 点名 thinking/budget_tokens）→ 现款降级序列逐档试探后省略（底座泛化环同享） |
| 响应解析 | content 块：text→content、thinking→reasoning+reasoningSignature、tool_use→toolCalls；`stop_reason:'tool_use'`→`'tool_calls'`，其余归 `'stop'` 保守收束 |
| 流式事件 | `message_start`（usage.prompt/cache）→ `content_block_start`（tool_use 带 id/name）→ `content_block_delta`（`text_delta`/`thinking_delta`/`signature_delta`/`input_json_delta.partial_json`）→ `content_block_stop` → `message_delta`（stop_reason+usage.completion）→ `message_stop`；未知事件类型忽略（未知可判定回退） |
| usage | `usage = input_tokens + output_tokens`；`prompt = input_tokens`；`cache = cache_read_input_tokens`；`completion = output_tokens` |
| maxOutputTokens | 必填参数：`maxOutputTokens ?? 16384`（模型上限不足的源——如 claude-3.5-haiku 8192——须显式配小；过大是确定性 400，不探测） |

### 5.3 wire.google.ts

| 面 | 形态 |
|---|---|
| 端点 | 非流式 `${baseURL}/v1beta/models/{model}:generateContent`；流式 `:streamGenerateContent?alt=sse`（defaultBaseUrl `https://generativelanguage.googleapis.com`）；headers `x-goog-api-key`（免 URL 泄键） |
| system | → `systemInstruction: {parts:[{text}]}` |
| 消息编码 | role 只 `user`/`model`（assistant→model）；tool 结果 → user 轮 `functionResponse: {name, response:{result}}` part——**需要工具名**：从紧邻前条 assistant.toolCalls 按 toolCallId 反查 name（确定性；查无则用 toolCallId 兜底）；toolCalls → model 轮 `functionCall: {name, args}` parts（argsJson 解析失败归 {}）；图片 → `inline_data: {mime_type, data}`（dataURL 解析） |
| 工具 id | Google 不回传 call id → 确定性生成 `call_N`（响应序 N；OpenAI `call_${i}` 兜底同形），续轮 functionResponse 反查走自产 id |
| tools | `tools: [{functionDeclarations: [...]}]`；JSON Schema → Google OpenAPI 子集：**allowlist 收敛**（保留 type/format/description/enum/items/properties/required/nullable/minimum/maximum/minItems/maxItems/minLength/maxLength/pattern/anyOf，递归 properties/items/anyOf；其余键确定性剥除） |
| effort 映射 | `generationConfig.thinkingConfig.thinkingBudget`：none→不发（零探测；flash 动态缺省自决）；minimal 512 / low 1024 / medium 4096 / high 8192 / xhigh 16384 / max 32768；模型拒收（非思考模型 400 点名 thinkingConfig/thinkingBudget）走底座泛化探测降级至省略 |
| 响应解析 | `candidates[0].content.parts`：`!thought && text`→content、`thought && text`→reasoning、`functionCall`→toolCalls；`finishReason` 任意值归 `'stop'` 保守收束；有 functionCall 则 `finish='tool_calls'` |
| 流式 | alt=sse 逐帧 `data:{chunk}`（chunk 形同响应增量）；末帧 finishReason+usageMetadata；thought part 增量 → onReasoning |
| usage | `usageMetadata`：`usage = promptTokenCount + candidatesTokenCount`；`prompt = promptTokenCount`；`cache = cachedContentTokenCount`；`completion = candidatesTokenCount` |
| maxOutputTokens | `generationConfig.maxOutputTokens = maxOutputTokens`（可省参数，配置在场才发） |

### 5.4 协议私有参数

`params`（RequestParams 自定义请求参数）三协议同语义：顶层先铺、协议字段后列同名覆盖、保留键写面拒绝（现款）。协议缺省 baseUrl 缺省链：`cfg.baseURL ?? env SUNSHINEX_BASE_URL ?? profile.defaultBaseUrl`（env 槽仅 openai 单模型装配消费现款不变；providers 条目一律显式 baseUrl 必填，defaultBaseUrl 仅兜底）。

## 6. 配置面与装配链

- **providers.ts**：`ParsedProviderEntry.protocol?`（源级）+ models 条目 `protocol?`（条目级）+ `ModelChoice.protocol?`；校验走 `optEnum`（`optBool`/`optPositive` 同链新增单点：闭集三值，非法告警忽略——标注值坏不连坐源/模型本体）；两级优先级 = 条目级 > 源级 > 缺省 `'openai'`（缺省不落字段，既有配置解析产物逐字节不变）。
- **maxOutputTokens 贯穿**：models 条目（已在档解析面）→ `ModelChoice.maxOutputTokens?`（choices 展开新增，现款 choices 不带）→ `LLMConfig.maxOutputTokens?`；anthropic/google 消费、openai 不发（§1.2）。
- **LLMConfig**：`protocol?: Protocol`（缺省 openai）+ `maxOutputTokens?: number`。
- **装配工厂单点**：`choiceAdapterConfig` 透传 protocol/maxOutputTokens；`ModelSwitcher.buildAdapter` 与 `runtime.buildTierRouterFromChoices`/`buildModel` 经工厂按 protocol 构造（openai 路径仍 `new OpenAIAdapter(cfg)` 薄壳零漂移；anthropic/google → `new HttpChatAdapter(cfg, resolveProfile(p))`）。catalog.ts G14.92 注释（「内芯均为 OpenAI 协议适配器」）随批刷新。
- **daemon**：`config-handlers.providers.ts` ProviderUpsertPatch 收 `protocol`（闭集校验，坏值 400 形判现款）；`probeProviderModels` 协议感知：openai `GET /models`+Bearer（现款）/ anthropic `GET /v1/models`+`x-api-key`+version 头 / google `GET /v1beta/models`+`x-goog-api-key`，各按本协议响应形计数、他形如实 unknown（2xx 即连通现款语义）。
- **GUI**：`ProvidersPane.tsx` 源弹窗协议三选下拉（缺省 openai）+ 模型弹窗协议覆盖（含「跟随源」空态），同 contextWindow 两级 UI 形态。
- **TUI**：`commands-providers.ts` 清单卡加协议列（只读面，写面引导 CLI/GUI 现状不变）。
- **CLI**：`sunshinex providers` 命令族（add/model 子命令）收 `--protocol` 透传，值域校验同闭集。

## 7. 核心契约扩展（加性，§5「新增共享类型登记 src/types.ts」）

- `ChatMessage` assistant 分支：`reasoningSignature?: string`。
- `ChatResult`：`reasoningSignature?: string`（轮终聚合随续轮回传；wire 回传面 anthropic 消费、openai/google 忽略不穿参）。
- 传输底座流式聚合新增 signature 通道（`signature_delta` 聚合）；`onReasoning` 钩子契约不变（思考增量文本）。
- §10 强制审计：新进上下文面（thinking 块回传、functionResponse name 反查、cache_control 放点）全为确定性静态映射，零时间戳/随机/时变源泄漏；提示词装配面（buildMessages/stableSegmentOf）零改动。

## 8. 错误处理

- 错误消息统一形 `<Protocol> request failed: <status> <detail 截断 300>`（现款 OpenAI 前缀泛化；effort 不支持识别随 profile 判据走）。
- 未知可判定回退：非 JSON SSE 帧/心跳行忽略（现款）；未知流事件类型忽略；未识 finish reason 归 `'stop'` 保守收束（现款）；工具入参 JSON 解析失败归 `{}`（结构兜底现款）。
- Google schema 拒收 400 **如实上抛不探测**（schema 收敛是确定性 allowlist，探测不可判定哪个键被拒）。
- 图片守卫：supportsImages 声明链三协议同语义（fail-fast 现款）。

## 9. 测试面

- **wire 纯函数离线字形钉**（每协议一件 `*.test.ts` 与被测同目录）：encodeBody/parseResponse/parseStreamFrame/extractUsage/encodeEffort 全表钉；重点钉：anthropic 签名回传（thinking 置首+签名必带）与缓存断点放点（system 尾+末工具，对话尾无打点）、交替归并（并连 tool_result 合一 user）、google functionResponse name 反查（含查无兜底）、call_N 确定性、schema allowlist 剥除、dataURL 解析两形、effort 映射全档表、none 档零穿参。
- **transport 底座**：重试/超时/中断/退避（fetch stub 现款扩展）、effort 泛化探测环、cache-key 缝（openai 装填形态回归）、流式聚合态机（text/reasoning/signature/tool 分片乱序/finish/usage）。
- **往返**：`adapter.chat.test.ts` 形态扩展三协议 chat/chatStream 往返（fetch stub 全链）。
- **配置面**：providers 两级优先级/非法值告警忽略/缺省零漂移钉（既有 deepEqual 锁面随 protocol/maxOutputTokens 字段更新）；daemon upsert protocol 校验 + probe 三形（`config-handlers.providers-op.test.ts` 扩展）。
- **前缀稳定用例**（§10 改动强制）：三协议各附「同输入两次编码逐字节同」断言。
- **GUI**：ProvidersPane 协议下拉交互测试件；**门链**：`pnpm build` + 全量 `pnpm test` + `selfcheck` + `arch-check`（R1–R7）。
- **真连 e2e**：需 anthropic/google 真实密钥，后置独立验证不挡合入（离线字形钉 + 底座回归为合入门）。

## 10. 依赖影响

零新增依赖：三协议均原生 `node:fetch` + 手写 SSE 解析（现款形态），无 SDK；DEPS-LEDGER 无登记项。

## 11. 工作量形态

wire 两新件各约 200–250 行 + transport 收编（净新增约百行级，主体为平移重组）+ providers/装配/daemon/GUI/CLI 各小改；**测试为最大头**。真连验证依赖外部密钥，列为独立验收批次。
