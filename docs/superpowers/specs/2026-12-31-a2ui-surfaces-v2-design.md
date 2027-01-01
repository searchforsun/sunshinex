# A2UI Surfaces v2 扩展设计（结构化 Action / 持久 Surface + 双向 RPC / MCP Apps HTML 沙箱）

- 日期：2026-12-31
- 状态：设计稿（待评审）
- 基线：v1 spec `2026-12-30-a2ui-surfaces-design.md` 已实施；v2a-1 `a48aa3af` 已交付（Sunshinex 超集 Catalog：`Chart`/`Table`，`urn:sunshinex:catalog:sunshinex:v1`）
- 范围：`src/types.ts`、`src/session/`、`src/serve/`（含 `daemon-ws.ts`/`session.ts`/`session-handlers.ts`/`mcp` 接缝）、`src/harness/tools/`、`gui/src/surfaces/`、`gui/src/pages/chat/`、`gui/src/connection*.ts`、`gui/src/tabs/ToolEntryView*`、`shell/src/main.ts`（沙箱/权限面）、模型技能与测试
- 标准依据：A2UI v1.0（动作、函数 RPC、Catalog、`sendDataModel`）；MCP Apps 扩展（SEP-1865 / `io.modelcontextprotocol/ui`，`ui://` 资源、`text/html;profile=mcp-app`、双 iframe 沙箱代理、JSON-RPC 2.0 postMessage）
- 参考：[A2UI v1.0 Specification](https://a2ui.org/specification/v1.0-a2ui/)

## 0. 关键裁定

1. **三条线独立交付**：v2 分 v2a-2（结构化 action 元数据）、v2b（会话级持久 Surface + 双向函数 RPC）、v2c（MCP Apps HTML 沙箱）。每条线单独写实施计划、独立验收；不合并成一次大迁移。
2. **协议标准不修改**：A2UI 渲染面继续遵守 v1.0 JSONL、Catalog、JSON Pointer 绑定、函数权限（`allowedCallers`/`requiresUserActivation`）语义；不向模型提示词注入 UI 状态，不把本地交互状态写入会话链。
3. **模型可见文本保持稳定**：v2a-2 的 `surfaceAction` 是结构化元数据；用户消息正文仍是现有 `actionToUserMessage` 规范文本（模型/回放/TUI 兼容，不击穿前缀缓存）。
4. **v2b 以 tool call 为同步边界**：Sunshinex 模型轮次是「文本 + tool call 等待 result」，因此 `callRendererFunction` 经新工具 `surface_call` 同步进入 GUI 并返回 tool result；不允许在主渲染器执行模型任意 JS。模型主导的 renderer→agent 实时函数调用不在 v2b 范围（需要同步模型子调用，成本/状态复杂，见 §8 非目标）。
5. **v2c 隔离渲染**：HTML/JS 只存在于 MCP Apps 规范资源中，走独立沙箱 iframe；不进入 A2UI 声明式 catalog，不做 `dangerouslySetInnerHTML`，不开放 Electron preload/Node/daemon 直连。
6. **wire/journal 变更最小化且可选**：v2a-2 只加可选 `surfaceAction` 字段；v2b 不改 journal 行型（工具调用/结果走既有 tool-call/tool-result）；v2c 只加可选 tool-result `ui` 元数据与新 HTTP 资源端点。旧档/旧客户端缺字段按缺省处理，不做迁移脚本。
7. **新工具须经前缀缓存与安全评审**：`surface_call` 是一次工具清单前缀断点（AGENTS §5/§10），只在 GUI surface host 可用时注册（两态注册沿 `ask_question`/`create_scheduled_task` 先例），工具描述/参数 schema 英文单语，进 DEPS-LEDGER 不需新增依赖。

## 1. 目标与非目标

### 1.1 v2 目标

- 动作回传带结构化载荷，GUI/TUI/回放可读取标准 A2UI `action` 与 `dataModel`，不再依赖解析 Markdown。
- Surface 成为会话级持久实体：跨块、跨轮更新同一 `surfaceId`，虚拟列表重挂不丢状态，回放可重建。
- 支持 A2UI 函数 RPC 的 Sunshinex 绑定：agent→renderer 同步执行并回传；renderer→agent 走宿主注册函数（daemon 侧可信函数表）。
- 支持 MCP 工具声明的 HTML 交互资源（MCP Apps），安全沙箱渲染、受限宿主能力桥。

### 1.2 非目标（v2 不做）

- 模型生成的任意 HTML/JS 直接在主 GUI 渲染；模型内联 `html` 围栏如需支持，后续复用 v2c 沙箱宿主另立 spec（不混入 A2UI）。
- 模型参与的 renderer→agent 同步函数（会在一次 UI 交互里触发受限模型子调用）；v2b 只支持 daemon 侧已注册 agent functions，模型参与走普通 `action.event` 用户轮次。
- 移动端原生渲染器。
- 远程/多用户权限模型重构；仍遵守本机回环/现有审批与安全链。
- 模型上下文中的 UI 状态持久化/同步（本地状态始终本地，`sendDataModel` 仅在 action/显式 RPC 时附带）。

## 2. 现有扩展点基线

| 层 | 文件 | 现有能力 | v2 用法 |
|---|---|---|---|
| 协议类型/常量 | `gui/src/surfaces/protocol.ts` | `A2UI_*_CATALOG_ID`、`A2uiActionEnvelope`、`SurfaceOrigin`、`SurfaceDataModelPayload` | v2a-2 引入共享 `SurfaceActionPayload`；v2b 扩展 RPC 类型 |
| 运行时 | `gui/src/surfaces/runtime.ts` | `SurfaceRuntime` 包装 `MessageProcessor`；目前白名单 `createSurface/updateComponents/updateDataModel/deleteSurface` | v2b 打开函数 RPC 消息与 `RpcHandler`/`outboundListener` 适配 |
| 块控制器/缓存 | `gui/src/surfaces/block-controller.ts`、`runtime-store.ts` | 每围栏块独立 runtime + 32 条 LRU；JSONL 增量消费 | v2b 上提为会话级 `SurfaceManager`，块控制器只做 JSONL 解码/错误包装 |
| Catalog | `gui/src/surfaces/catalog-registry.ts`、`catalog/basic/`、`catalog/sunshinex/` | Basic Catalog + Sunshinex 超集（20 组件/14 函数） | v2b RPC 使用同一 catalog 函数表与权限元数据 |
| 宿主桥 | `gui/src/surfaces/host-bridge.tsx`、`action-text.ts` | `submitAction`/`openUrl`/`onError`、`readOnly`、`submitPlainText` 普通轮次 | v2a-2 携带结构化 action；v2b 增加 RPC sink；v2c 新增沙箱桥 |
| 提交链 | `gui/src/pages/chat/use-chat-submit.ts`、`gui/src/connection-api.ts` | `submitPlainText` 跳过 slash/mention 展开；`sessionSubmit/sessionSteer` 只收文本+图片 | v2a-2 增加可选 `surfaceAction` 参数 |
| daemon 事件/传输 | `src/serve/session.ts`、`daemon-ws.ts`、`daemon.ts`、`session-handlers.ts` | `EventFrame`、`WsFrame`、挂起表（ask/approval）与 HTTP 回执 | v2b 新 WS 帧 `surface-rpc` + HTTP 请求/回执；v2c 新资源读取端点 |
| MCP | `src/harness/mcp/client.ts` | tools/list、tools/call；`execResultFromMcp` 只提文本/图片 | v2c 增 `resources/read`、`_meta.ui` 解析、资源缓存 |
| 模型侧 | `plugins/sunshinex/skills/a2ui/SKILL.md` | 按需加载的协议/组件/函数参考 | v2b 增 `surface_call` 用法；v2c 增加 MCP Apps 使用说明（如有模型触发点） |

## 3. v2a-2：结构化 Surface Action 元数据

### 3.1 共享类型（唯一登记 `src/types.ts`）

```ts
/** A2UI v1.0 action 载荷（GUI 结构化提交与回放元数据；正文仍由规范文本承载） */
export interface SurfaceActionPayload {
  version: '1.0';
  action: {
    name: string;
    surfaceId: string;
    sourceComponentId: string;
    timestamp: string;
    context?: Record<string, unknown>;
    userMessage?: string;
    catalogId?: string;
    metadata?: Record<string, unknown>;
  };
  /** createSurface sendDataModel=true 时随动作附带 */
  dataModel?: { surfaceId: string; dataModel: unknown };
}
```

- GUI `A2uiActionEnvelope` 与 `SurfaceActionPayload` 保持结构兼容；必要时由 `protocol.ts` re-export/别名，不复制字段。
- 大小上限：序列化后 ≤ 64 KB（超过在提交面返回 400 `INVALID_ARG`）；`context`/`dataModel` 必须是 JSON 可序列化值。

### 3.2 提交路径

- `useChatSubmit.submitPlainText(text, images?, surfaceAction?)` → `conn.sessionSubmit(id, text, images?, surfaceAction?)` / `sessionSteer(...)`；`submitText` 普通 composer 路径不带 `surfaceAction`。
- `createChatSurfaceHost.submitAction`：
  1. 仍构造 `text = actionToUserMessage(envelope, dataModel)`（模型可见文本不变）；
  2. 构造 `surfaceAction: SurfaceActionPayload`；
  3. 调用 `submitPlainText(text, undefined, surfaceAction)`。
- HTTP：`POST /session/:id/submit` 与 `/steer` body 增可选 `surfaceAction`；daemon 校验闭集结构与大小（只接受 `version:'1.0'` 与标准 action 字段），非法 400。
- 用户气泡：正文渲染保持现状；`ChatEntry` 增加可选 `surfaceAction`，`UserEntryView` 可据此加 action 标记（v2a-2 首版只保留数据与既有渲染，不改变外观）。

### 3.3 会话/日志/快照

- `SessionEvent`（`type:'user'`）增可选顶层 `surfaceAction?: SurfaceActionPayload`；user 回显/入队泵帧携带。
- `KernelEntry`（`src/session/entry.ts`）user 条目增可选 `surfaceAction?`；`journal` v3 user `msg` 行透传该字段（旧档缺省 undefined，UTF-8 JSONL 可选键，无需迁移/版本升级）。
- `SnapshotMessage` / GUI `ChatEntry` / snapshot 种子与重放透传；TUI 只消费正文，忽略该字段（降级为现有文本）。
- 子智能体/团队消息、side chat fork：随用户条目原样复制；重放确定性不变。
- `buildMessages`/链行：不读取 `surfaceAction`，模型上下文与 v1 逐字节一致；前缀缓存测试需断言相邻帧不变。

### 3.4 验收

- 提交 `/submit` 与 `/steer` 的 `surfaceAction` 往返：journal 重读、snapshot 重播、GUI reducer 携带。
- 旧档（无字段）读入等于 undefined，行为无变化。
- 模型上下文前缀测试：加入 `surfaceAction` 不改变任何链行/系统段字节。
- `actionToUserMessage` 文本与 TUI 降级不变。

## 4. v2b：会话级持久 Surface 与双向函数 RPC

### 4.1 会话级 SurfaceManager

当前 `SurfaceBlockController` + `runtime-store` 以「视图作用域 + 条目 + 块」为键、一块一个 runtime。v2b 引入 GUI 进程内 `SurfaceManager`：

- **身份域**：`sessionKey = journalId ?? sessionId`（与 GUI `archiveKey` 同源）+ `viewScope`。一个会话共用一个 A2UI `MessageProcessor`/runtime；`surfaceId` 只在会话内唯一。
- **创建/挂载**：
  - `createSurface` 消息进入时，若 `surfaceId` 未激活：在 session runtime 创建 surface，并把当前 `a2ui` 块登记为该 surface 的**宿主块（owner mount）**，块内渲染 `<A2uiSurface>`。
  - 后续任何块/轮向同一 `surfaceId` 发 `updateComponents`/`updateDataModel`/`deleteSurface`，更新 owner mount；**不重复挂载**。仅包含「已有 surface 更新」的块不渲染第二份界面，显示紧凑状态行（`t('Interface updated', '界面已更新')`，点击滚动到 owner 块）。
  - 一个块同时创建多个 surface 时按创建顺序挂载；对已存在 surface 的重复 `createSurface` 按 A2UI `INTEGRITY_ERROR` 内联警告处理（不破坏既有 surface）。
  - `deleteSurface` 移除 owner mount 及状态；之后对未知 surface 的更新按 A2UI 错误语义内联提示。
- **重放**：会话 attach/刷新按转录顺序重放所有 `a2ui` 块消息重建 surface 初始态；`surface_call` 工具调用/结果所在转录只用于 model 历史，不重执行 renderer 函数；后续 assistant 块中的 `update*` 消息重放即得到最终 UI。本地输入状态不落盘/不进回放。
- **状态生命周期**：会话内本地输入态保存在 session runtime（跨块、跨轮、跨虚拟列表重挂）；切换会话不清（缓存于会话内存，LRU 上限如 8 会话）；会话删除/归档/重置/页面重载后随会话内存释放，重新打开按转录重建。每个会话 surface 上限 32、单 surface 组件/深度沿用 `SURFACE_LIMITS`。
- **兼容**：无会话/匿名 `a2ui` 块（测试、独立 Markdown 预览）保留现有块级 `SurfaceBlockController` 作为 fallback；有 `sessionId/journalId` 的 Chat 走 SurfaceManager。

### 4.2 运行时协议扩展

`SurfaceRuntime` 从「仅描述性消息」扩为完整 v1.0 宿主 profile：

- 允许 A2UI v1.0 agent→renderer 消息 `callRendererFunction`、`agentFunctionResponse`（与现有四类一起进入 `MessageProcessor`，由 SDK `RpcHandler` 校验/关联 `functionCallId`）。
- 暴露 `executeRendererFunction(surfaceId, callFunction)`：解析 surface/catalog；检查函数存在、`allowedCallers` 包含 `'agentOnly'` 或 `'rendererOrAgent'`（`rendererOnly` 拒绝）；按 surface data model 解析 `@path` 参数；执行并返回 `FunctionResponse`（成功 `{value}` / 失败标准错误 `{code,message}`）。`requiresUserActivation: true` 的函数（如 `openUrl`）拒绝由 agent 发起的被动调用。
- 允许 renderer→agent 输出经 `outboundListener` 适配到宿主桥：`action`（沿用 v2a-2）、`callAgentFunction`、`rendererFunctionResponse`。
- 多 catalog：同一 surface 的 `@catalogId`/默认 catalog 解析复用现有 CatalogRegistry；SurfaceManager 注入 `SURFACE_CATALOGS`。

### 4.3 新工具 `surface_call`（agent → renderer）

- **注册条件**：仅当 daemon 会话接入了 GUI surface host（存在可寻址的 GUI 连接/会话能力）时注册；无 GUI（TUI/headless）不注册；注册顺序沿既有声明序、工具清单按名排序（一次前缀断点，登记前缀稳定测试）。
- **参数（strict JSON Schema，`additionalProperties:false`）**：

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["surfaceId", "callFunction", "catalogId", "argsJson"],
  "properties": {
    "surfaceId": { "type": "string", "description": "Target A2UI surfaceId in the current conversation." },
    "callFunction": { "type": "string", "description": "Catalog function name to execute in the renderer (e.g. formatString)." },
    "catalogId": { "type": ["string", "null"], "description": "Catalog id owning the function; null = surface default catalog." },
    "argsJson": { "type": ["string", "null"], "description": "JSON object string of function arguments; null = {}. Must be valid JSON object." }
  }
}
```

  - `argsJson` 用字符串承载自由参数对象，保持工具 schema 严格闭集（自由入参例外不扩散）；daemon/GUI 解析后按 catalog 函数 schema 校验。
- **执行链路**：
  1. 模型调用 `surface_call` → harness 工具执行器调用注入 seam `surfaceRpc.callRendererFunction(session, surfaceId, callFunction, catalogId, args)`；
  2. daemon 为本次调用分配 `requestId`，向聚焦该会话的 GUI WS 连接下发新帧：
     ```ts
     { kind: 'surface-rpc', requestId, sessionId, surfaceId,
       callFunction: { '@call': string, catalogId?: string, args: Record<string, unknown> },
       timeoutMs: number }
     ```
  3. GUI `connection` 分发 `onSurfaceRpc(frame)` → 目标会话 SurfaceManager `executeRendererFunction`；
  4. GUI `POST /session/:id/surface-rpc/:requestId` 回执 `{ok:true,value}` 或 `{ok:false,error:{code,message}}`（复用现有 HTTP token 鉴权；未知/重复/过期 `requestId` 返回 404/409）；
  5. daemon 校验后解析 pending promise，工具执行器将结果序列化为 tool result 文本：成功 `{"value": ...}`，失败 `SURFACE_RPC_ERROR: <code>: <message>`；工具错误走既有 `ExecResult` 错误/观察行。
  - 超时缺省 30s（函数应为轻量纯计算；可配 `SURFACE_RPC_TIMEOUT_MS` 受环境槽管理，不进 settings 常规面）；WS 断开/会话 reset 即 reject `SURFACE_RPC_DISCONNECTED`；RPC 帧不回放、不持久化（重试由模型下一轮决定）。
  - 多 GUI 连接：帧只投递给 `focusSet` 含目标会话的连接；多连接先答者胜，重复回执忽略；无聚焦连接立即返回 `SURFACE_UNAVAILABLE`。
- **模型指引**：`a2ui` 技能补充：先输出创建 surface 的 `a2ui` 块，再调用 `surface_call`；工具结果返回后可在下一段文本输出同一 `surfaceId` 的 `updateComponents`/`updateDataModel` 块更新 owner 界面。

### 4.4 Renderer → Agent：`callAgentFunction` 与宿主函数表

- **v2b 范围**：支持 daemon 侧注册的 **agent functions**（可信宿主代码），不支持模型实时代理函数。
- daemon 持有 `SurfaceAgentFunctionRegistry`：按 `(catalogId, functionName)` 注册可信处理函数（`args` 先按函数 schema 校验，复用 catalog 的 `agentFunctions` 声明）；内置 Basic Catalog 目前无 agent functions，注册表供后续 catalog/插件扩展。
- 宿主桥新增 renderer→agent RPC 通道：
  - GUI runtime 遇到未实现为本地函数、且 catalog 声明为 agent function（`agentOnly`/`rendererOrAgent`）的调用：向 daemon `POST /session/:id/surface-agent-call` 发送 `{requestId, surfaceId, callFunction}`；daemon 校验会话/目录/函数名/参数/权限后执行注册函数并返回 `{ok,value|error}`；GUI 将结果喂给 runtime 的 `agentFunctionResponse` 关联，pending 状态由标准 `FunctionCall` 状态展示。
  - 未注册函数：返回标准 `INVALID_FUNCTION_CALL` 错误，不静默降级、不发起模型轮次；若产品希望模型参与，使用 `action.event` 按钮（普通用户轮次，already supported）。
- `rendererFunctionResponse`（renderer→agent）用于应答 agent 的 `callRendererFunction` 内嵌流；与 `surface_call` HTTP 回执走同一响应构造单点，避免双份响应逻辑。

### 4.5 持久化 / 安全 / 前缀缓存

- 工具调用与结果经既有 kernel/journal/tool-call/tool-result 落档，不新增 journal 行型；RPC 帧/响应是瞬时传输，不写档。
- `surface_call` 不改系统提示稳定段/技能正文以外的内容；工具清单新增一次断点，配合前缀稳定用例（相邻帧逐字节稳定、工具名排序）。
- RPC 执行函数仅来自注册 catalog；`rendererOnly` 不可被 agent 调用；`requiresUserActivation` 仅直点可用；参数 JSON 解析失败/超限按 `INVALID_ARG` 回给模型；不执行任意代码字符串。
- TUI/无 GUI 环境不注册 `surface_call`；既有 a2ui 围栏降级不变。
- 验收：session 级 surface 跨块/跨轮更新与重放；虚拟列表重挂状态保持；`surface_call` 成功/失败/超时/无连接/重复回执；权限矩阵（rendererOnly/agentOnly/rendererOrAgent/requiresUserActivation）；工具前缀与回放测试。

## 5. v2c：MCP Apps HTML 沙箱面（SEP-1865）

### 5.1 范围与协议

- 遵循 MCP Apps 扩展（`io.modelcontextprotocol/ui`）：MCP 工具可通过 `_meta.ui.resourceUri = "ui://..."` 关联 HTML 资源（`text/html;profile=mcp-app`）；资源元数据携带 `csp`（`connectDomains`/`resourceDomains`/`frameDomains`/`baseUriDomains`）、`permissions`、`preferredSize`/边框等。
- HTML/JS 只作为独立 `McpAppHost` 渲染在工具结果区域，不参与 A2UI 声明式表面；模型不得通过 A2UI 控制 HTML 资源。

### 5.2 Daemon / MCP 接缝

- `src/harness/mcp/client.ts` 增加：
  - `resources/read` 读取（按 URI 缓存 LRU，单资源 ≤ 2 MB，超限拒绝）；
  - 解析工具 `_meta.ui` 元数据并保存在工具注册表条目（不进入模型提示词/工具描述）；
  - 工具调用结果事件 `tool-result.payload.ui` 增加可选 `{ server, resourceUri }`（仅当结果来源工具声明了 UI 资源）。
- daemon 新端点（会话作用域、现有 token 鉴权）：
  - `GET /session/:id/mcp-ui?server=<name>&uri=<ui://...>` → `{ uri, mimeType, html, csp?, permissions?, preferredSize? }`；仅允许已配置/已连接 MCP server 的资源，拒绝任意 URL/本地文件路径；资源不可读时 404/502 并保留文本降级。
  - `POST /session/:id/mcp-ui/tool-call`：沙箱视图 `tools/call` 的代理入口；参数 `{server, tool, args}`；经现有 MCP 工具安全链（策略/审批/超时）执行并返回结果；视图不能直连 MCP。
- `tool-result` 仍是文本+图片主承载；UI 为渐进增强，资源加载失败回退纯 tool 结果，不阻塞消息。

### 5.3 GUI 沙箱宿主

- 新懒加载模块 `gui/src/surfaces/mcp-app/McpAppHost.tsx`（不进主包），挂载于 `ToolEntryView` 的工具结果区（当 `payload.ui` 在场）。
- **双 iframe 沙箱代理（SEP-1865）**：
  - daemon 额外起一个仅服务沙箱代理页面的 loopback 监听/端口（`sandboxOrigin`，与 GUI 主 origin 不同；Electron 与浏览器共用同一机制，无需依赖 Electron 特权），只提供静态 `sandbox-proxy.html` 与严格安全响应头；不接受业务 API。
  - GUI 外层 iframe 加载 `${sandboxOrigin}/sandbox-proxy.html?nonce=...`；外层代理通过 postMessage 接收 `{ html, csp }`，在内部创建 `srcdoc` iframe（`sandbox="allow-scripts"`，不含 `allow-same-origin`/`allow-popups`/`allow-top-navigation`/`allow-forms`，除非后续显式能力评审）；内层 HTML 在 opaque origin 执行。
  - 内层初始 CSP 由宿主根据资源元数据生成并作为 `<meta http-equiv="Content-Security-Policy">` 注入（位于模型 HTML 之前，页面其余内容不可放宽已有策略）：`default-src 'none'; script-src 'unsafe-inline' <resourceDomains>; style-src 'unsafe-inline' <resourceDomains>; img-src data: blob: <resourceDomains>; font-src data: <resourceDomains>; connect-src <connectDomains>; frame-src <frameDomains>; base-uri <baseUriDomains>; form-action 'none'`；未声明域默认拒绝；无元数据时仅 data:/blob:。
  - 宿主不向 iframe 暴露 `window.sunshinexWindow`、Node、daemon token、localStorage/cookie；所有能力走 postMessage JSON-RPC 白名单。
- **JSON-RPC 2.0 postMessage 桥**：
  - 握手：view → host `ui/initialize {appInfo, protocolVersion:'2026-01-26'}` → host 返回能力/宿主信息 → view → host `ui/notifications/initialized`；未初始化前不投递 tool 数据。
  - host → view 通知：`ui/notifications/tool-input`、`tool-input-partial`（工具输入流式可用时）、`tool-result`、`host-context-changed`、`size-changed`、`tool-cancelled`、`ui/resource-teardown`。
  - view → host 请求与映射：
    - `tools/call` → daemon `POST /session/:id/mcp-ui/tool-call`（现有安全链/审批）；返回 MCP 结果或标准错误；
    - `resources/read` → daemon 代理读取已配置 MCP server 资源（不读本地 FS）；
    - `ui/message` → 现有 `submitPlainText` 普通用户轮次（与 A2UI action 同源；不绕过模型/安全链）；
    - `ui/open-link` → 仅 http/https，走现有 `openExternalUrl`（用户激活）；
    - `ui/download-file` → 原生保存对话框/受控下载，显式用户同意；
    - `ui/request-display-mode` → 宿主决定内联/全屏展示，越权请求拒绝；
    - `ping`、`ui/update-model-context`（后者默认返回 `-32601/UNSUPPORTED`，模型上下文更新需独立评审）；
    - 未知方法一律 JSON-RPC `-32601`；错误对象遵循 JSON-RPC 2.0 `{code,message,data?}`。
  - `size-changed` 通知由宿主钳制高度（最小/最大/节流），不得突破消息列表布局。
- **权限**：`permissions`（麦克风/摄像头/剪贴板等）与现有主窗权限默认放行分离；沙箱会话单独 `setPermissionRequestHandler` 仅按资源声明 + 用户逐次确认放行，默认拒绝；Electron webview 的既有 `will-attach-webview` 规则不用于该沙箱代理（代理页无 Node/preload）。
- **失败降级**：未启用/加载失败/握手超时/CSP 拒绝 → 显示错误条 + 原工具文本结果，不影响会话继续。
- **TUI**：MCP UI 资源不渲染；工具行保持文本/摘要，必要时显示一行资源已存在提示（不请求 HTML）。

### 5.4 模型生成 HTML（可选后续，不属 v2c）

- 如后续确实需要模型输出 3D/小游戏，新增独立 `html` 围栏 renderer，复用 `McpAppHost` 的沙箱代理/CSP/postMessage 宿主，**不**复用 A2UI 的 catalog/JSONL 协议，也不默认开启；需单独 spec 评审。v2c 首版仅支持 MCP Apps 资源。

### 5.5 验收

- 资源读取与缓存/大小上限/拒绝任意 URI；工具 UI 元数据进入 tool-result 但不进入模型提示词。
- 沙箱代理不同源、双 iframe、CSP 未声明域名阻断、无顶层导航/弹窗、无 `window.sunshinexWindow`/Node。
- JSON-RPC 握手、tool-input/result 投递、`tools/call` 走安全链、`ui/message` 走普通用户轮次、`open-link` 仅 http/https、未知方法错误。
- 沙箱加载失败/超时回退文本；TUI 无 HTML 渲染；Electron 与浏览器 GUI 均手工门验证（gui-verify 手工门 + 截图证据）。

## 6. 横切约束

### 6.1 前缀缓存（AGENTS §10）

- 不把任何 surface UI 状态、data model（除 action/显式 RPC 载荷文本）、MCP UI 资源写入系统提示词/稳定段/链行。
- v2a-2 `surfaceAction` 是用户消息旁路元数据，`buildMessages` 不读取；验收加相邻帧前缀逐字节不变用例。
- v2b 新工具加入改变工具清单一次，需按工具排序/相邻帧稳定用例验证；工具结果作为 tool-result 尾部追加，不重写历史。
- v2c 资源/工具元数据不改工具描述文本（`_meta` 不进模型），`ui/message` 是普通用户尾部追加。

### 6.2 兼容与版本

- 可选字段缺省即旧行为；旧 journal v3 行、旧 snapshot、旧客户端帧解析均不失败（未知 WS `kind` 现有行为为忽略，新增帧同理）。
- 新工具 `surface_call` 仅在具备 surface host 能力的会话注册；旧 daemon/无 GUI 会话不会看到/调用。
- 新 HTTP 端点（surface-rpc、surface-agent-call、mcp-ui）使用现有 token 鉴权与会话寻址，不新增监听面（除 v2c 沙箱代理独立 loopback 端口，仅静态页面、无业务 API）。
- MCP Apps 资源协议版本按 SEP-1865 固定 `2026-01-26`（握手声明；不兼容版本按错误回退文本）。

### 6.3 安全边界

- 模型/第三方 HTML/JS 永不进主渲染器；唯一执行面是 v2c opaque-origin sandbox iframe。
- 工具/函数执行权限：`allowedCallers`、`requiresUserActivation`、现有 Policy/Guard 链、MCP 审批；RPC 参数 schema 校验；资源/URL 白名单；大小/速率/超时上限。
- 失败局部化：RPC 超时/断连、资源加载/握手失败、超限都回退文本/错误行，不阻塞会话。

## 7. 实施顺序与验收门

| 阶段 | 交付 | 前置 | 关键验收 |
|---|---|---|---|
| **v2a-2** | `SurfaceActionPayload` 全链（types/session/journal/snapshot/GUI reducer/HTTP submit+steer/useChatSubmit/host bridge） | 无 | 结构与旧档兼容；前缀稳定；TUI 不变；全量测试 |
| **v2b-1** | GUI 会话级 `SurfaceManager`（持久 surface、owner mount、重放、状态生命周期） | v2a-2 可选同时 | 跨块/跨轮更新与重放；虚拟列表重挂；既有 a2ui 回归 |
| **v2b-2** | `surface_call` 工具 + RPC 通道 + catalog function 执行 + `callAgentFunction` 宿主注册表 + 技能更新 | v2b-1 | 工具前缀稳定；权限矩阵；超时/断连/重复回执；安全链 |
| **v2c** | MCP 资源读取/元数据 + 沙箱代理端口/双 iframe/CSP + JSON-RPC 桥 + GUI `McpAppHost` + 权限 + 降级 | 无强依赖（建议 v2b 后） | 沙箱隔离/CSP/权限/协议握手/回退/手工门证据 |

每阶段独立 spec 实施计划与提交；任一阶段不通过全量 build/test/selfcheck 不进入下一阶段。

## 8. 未来预留（v2 之外）

- 模型参与的同步 agent functions（需要受限模型子调用/计费/取消语义，单独立项）。
- 模型生成内联 HTML 围栏（复用 v2c 沙箱宿主，独立协议与安全评审）。
- MCP Apps `ui/update-model-context` 与跨面板 surface 挂载（需会话上下文更新规则）。
- 远程暴露模式下的沙箱 origin 与权限策略（远程 GUI 连接时资源端点/沙箱端口可达性需按远程访问设计扩展）。
