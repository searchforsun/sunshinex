# A2UI 内联可视化界面子系统设计（A2UI Surfaces）

- 日期：2026-12-30
- 状态：设计已确认（2026-12-30），待落实施计划
- 范围：`gui/src/surfaces/`（新增 surface 子系统）、`gui/src/pages/chat/md-render.tsx`、`gui/src/pages/chat/EntryViews.tsx`、`gui/src/pages/Chat.tsx`、`gui/src/pages/chat/use-chat-submit.ts`（动作桥复用，不改提交语义）、`plugins/sunshinex/skills/a2ui/`（新增内置技能）、`docs/agents/GUI-STYLE.md`（组件选型登记）、`docs/agents/DEPS-LEDGER.md`（依赖台账）、对应测试
- 外部标准：[A2UI v1.0 Specification](https://a2ui.org/specification/v1.0-a2ui/) / [A2UI Full Documentation](https://a2ui.org/llms-full.txt)
- 参考包：`@a2ui/web_core`、`@a2ui/react`（Apache-2.0，React 17/18/19 peer）

## 0. 关键裁定

1. **唯一协议标准 = A2UI v1.0**：模型输出 A2UI v1.0 JSONL 消息，宿主渲染声明式组件树；不自研私有 JSON 协议，不为单一场景扩展协议字段。
2. **声明式、不执行模型代码**：模型不能提交 HTML/CSS/JS/JSX；可用的组件与函数只来自宿主预审 catalog。catalog 即安全护栏与扩展边界。
3. **传输解耦**：A2UI 与传输无关。v1 的传输绑定是助手 Markdown 中的 ```` ```a2ui ```` 围栏（内容为 A2UI v1.0 JSONL）；未来工具结果、MCP 资源、侧栏画布或结构化事件流复用同一 surface runtime 与渲染层，只新增输入适配器。
4. **不做协议外特殊处理**：在说明文本渲染层引入通用 `BlockRendererRegistry`，按围栏语言/媒体类型分发渲染器；现有 Mermaid、代码块改为注册项，A2UI 也只是注册项之一。Chat / EntryViews / md-render 不出现 A2UI 专属分支。
5. **标准 Basic Catalog + Sunshinex 视觉实现**：v1 采用 A2UI Basic Catalog v1.0 的标准契约（18 个组件、14 个函数，schema/校验取自 SDK，不复制不 fork）；React 视觉实现由 Sunshinex 按 GUI-STYLE 编写，经标准 `createComponentImplementation` 注册。扩展组件/领域组件通过新增标准 catalog 完成，不改核心渲染器。
6. **动作复用现有提交链**：`action.event` 以标准 A2UI `action` 对象到达 `SurfaceHostBridge`，由唯一适配器转成现有 `submitText` 用户轮次（idle 提交 / running 入队 / 乐观回显语义不变）；模型 UI 不能绕过模型轮次与安全链直接执行工具或写操作。
7. **官方 SDK 优先，边界隔离**：协议处理/绑定/校验优先采用 `@a2ui/web_core` + `@a2ui/react`；通过 `SurfaceRuntime` 适配边界接入。依赖评审不达标时按 §8 的回退阶梯处理，协议标准不变。
8. **v1 范围克制**：不做 HTML/JS 沙箱面、不做双向函数 RPC、不做新工具、不改 session/journal/wire schema、不做服务端编译；这些均沿标准扩展点留给后续版本。

## 1. 目标与非目标

### 1.1 目标

- 模型可在助手消息中生成可交互的可视化界面：卡片、表单、布局、滑块、按钮、列表、标签页等。
- 流式生成：界面随 JSONL 消息逐行渐进渲染，不等待整段输出结束。
- 本地即时交互：输入绑定直接更新 surface data model，派生值/校验/按钮启用态本地计算，不触发模型调用。
- 视觉与现有 GUI 统一：复用应用 CSS 令牌与既有组件语言（22px 圆角、14px 字号下限、四档语义色、`data-tip`、超椭圆、折叠过渡）。
- 安全可控：声明式有效载荷、catalog 白名单、URL/资源校验、资源上限、错误隔离与源码回退。
- 可扩展：新增组件、catalog、传输、宿主（其他面板/页面）不需要修改 Chat / md-render / EntryViews 核心。
- 可回放：surface 从持久化的助手正文确定性重放；本地交互态不污染转录与提示词。

### 1.2 非目标（v1）

- 不执行模型生成的 JavaScript/JSX/HTML/CSS，不提供 `eval` / `new Function` / `dangerouslySetInnerHTML` 渲入面。
- 不提供自定义 `html` 围栏或通用 WebView 组件渲染；HTML 类第三方 UI 后续按 MCP Apps（SEP-1865）标准单独扩展。
- 不新增模型工具；系统提示词稳定段不新增固定行，仅新增内置技能索引项。
- 不在 daemon 侧增加 A2UI 编译器/校验器；不改变 `SessionEvent`、journal、snapshot、wire 形态。
- 不支持 renderer→agent 的实时双向函数 RPC（`callRendererFunction` / `agentFunctionResponse` / `callAgentFunction` / `rendererFunctionResponse`）；v1 合规 profile 见 §2.4。
- 不做移动端原生渲染器；桌面 Electron 与浏览器 GUI 共用同一 React 实现。
- 不新增自定义 catalog（Basic Catalog 之外的领域组件）——只建立注册机制与命名约定，首版不创建。

## 2. A2UI v1.0 协议基线

### 2.1 信封与消息

- 每条消息为独立 JSON 对象：`{ "version": "1.0", "<messageType>": { ... } }`，同一流内有序处理。
- Agent → renderer：
  - `createSurface`：创建 surface（`surfaceId` 必填；`catalogId` 可选；`sendDataModel` 可选；`components` / `dataModel` 可选；`metadata` 可选）。`surfaceId` 与默认 `catalogId` 创建后不可变；重复创建活动 surface 为 `INTEGRITY_ERROR`。同信封携带 `components` + `dataModel` 时先应用数据模型。
  - `updateComponents`：`{surfaceId, components}`，扁平组件数组，按 `id` 引用；允许引用尚未到达的组件/绑定（渐进渲染）。
  - `updateDataModel`：`{surfaceId, path?, value}`；`path` 为 RFC 6901 JSON Pointer（缺省 `/`）；upsert，`value: null` 删除键；缺省或 `/` 整替根模型。
  - `deleteSurface`：`{surfaceId}`；删除不存在 surface 为 no-op，不报错。
  - `callRendererFunction` / `agentFunctionResponse`：v1 不支持（见 §2.4）。
- Renderer → agent：
  - `action`：`{ "version": "1.0", "action": { name, surfaceId, sourceComponentId, timestamp, context?, userMessage? } }`；`context` 中的 `@path` 绑定在触发时按 surface data model 解析；`userMessage` 可为字面量或 `formatString` 函数调用。
  - v1 仅支持 `action`；其余 renderer→agent 消息（`callAgentFunction` / `rendererFunctionResponse` / `error`）不通过文本传输发送；错误在界面内呈现并记录。

### 2.2 数据模型、绑定、函数与校验

- 绑定：`{"@path": "/x"}`（JSON Pointer）；函数调用：`{"@call": "fn", "args": {...}}`；`@` 前缀键为协议保留指令（`@path`、`@call`、`@index`）。
- 输入组件（TextField / CheckBox / ChoicePicker / Slider / DateTimeInput）两向绑定：本地写入立即更新 data model 并创建缺失路径；不发网络请求，只有动作触发时才回传 agent。
- 列表模板：`ChildList` 的 `{path, componentId}` 形式，按数组项作用域解析相对路径。
- 校验：`@checks` 数组 `{condition, message?}`；条件可为布尔/绑定/函数调用；失败时相关操作禁用并展示校验信息；`ValidationResult` 结构 `{valid, code?, message?, severity?}`。
- 函数元数据：`returnType`（`string|number|boolean|array|object|validationResult|any|void`）、`allowedCallers`（`rendererOnly` 缺省 / `agentOnly` / `rendererOrAgent`）、`requiresUserActivation`（缺省 false）；`rendererOnly` 函数不可被 agent 消息调用；副作用函数（如 `openUrl`）必须 `requiresUserActivation: true`。
- Basic Catalog v1.0 标准函数：`formatString`、`formatNumber`、`formatCurrency`、`formatDate`、`pluralize`、`required`、`regex`、`length`、`numeric`、`email`、`openUrl`、`and`、`or`、`not`（加 `@index` 协议函数）。格式、正则安全限制、类型强制按 A2UI v1.0 与 SDK 实现。

### 2.3 Catalog

- catalog 为 JSON Schema 文档：`catalogId`、`protocolVersion`（v1 必为 `"1.0"`）、`title` / `description` / `instructions`（可选）、`components`、`functions`、`$defs` 等；组件 schema 含 `component: {const: "<Name>"}` 判别属性；可声明 `allowedParents` / `allowedChildren`；标识符遵循 UAX #31；`"Surface"` 为保留组件名。
- 解析顺序：组件上的 `@catalogId` → surface 的 `catalogId` → 否则失败；不回退到宿主 `supportedCatalogIds` 猜测。多 catalog 可混合于同一 surface（v1.0 特性），同协议版本。
- 宿主能力：宿主维护 `supportedCatalogIds`；v1 传输绑定在技能说明中固定声明支持的协议版本与 catalogId（因为 Markdown 围栏没有带外能力交换通道）；渲染器仍严格按注册表校验，未知 catalog/组件一律拒绝并显示内联错误。
- **Basic Catalog v1.0 组件（18）**：
  - Layout：`Row`、`Column`、`List`、`Card`、`Tabs`、`Modal`、`Divider`
  - Content/Media：`Text`、`Image`、`Icon`、`Video`、`AudioPlayer`
  - Input：`Button`、`TextField`、`CheckBox`、`ChoicePicker`、`Slider`、`DateTimeInput`
- 标准 schemas 与函数语义复用 `@a2ui/web_core` 的 Basic Catalog 定义；Sunshinex 只提供 React 组件实现与设计令牌样式（§5）。

### 2.4 v1 宿主合规 profile

| 能力 | v1 状态 | 说明 |
|---|---|---|
| agent→renderer `createSurface` / `updateComponents` / `updateDataModel` / `deleteSurface` | 支持 | 从 `a2ui` 围栏 JSONL 顺序消费 |
| renderer→agent `action` | 支持 | 经 `SurfaceHostBridge.submitAction` 转为用户轮次 |
| 本地 catalog 函数（`action.functionCall`） | 支持 | Basic Catalog 标准函数 |
| `sendDataModel` | 支持（文本元数据） | 动作转写时附 `a2ui-data-model` JSON 块 |
| `@checks` / 两向绑定 / 列表模板 / `@call` | 支持 | 由 SDK processor/binder 执行 |
| `callRendererFunction` / `agentFunctionResponse` / `callAgentFunction` / `rendererFunctionResponse` | 不支持 | 忽略不导致崩溃；可呈现内联提示；后续双向传输扩展 |
| 未知 catalog / 未知组件 / schema 非法 | 拒绝 | 按 A2UI 错误语义隔离该信封/表面，显示内联错误与源码回退 |

## 3. 系统架构与模块边界

### 3.1 目录与职责

```text
gui/src/surfaces/
  protocol.ts            # 协议版本/类型/能力常量；A2UI v1.0 类型与适配类型（不 fork schema）
  runtime.ts             # SurfaceRuntime 接口 + SDK 适配实现（MessageProcessor / binder 封装）
  runtime-store.ts       # 按 surface 块作用域的 runtime LRU 存储（跨虚拟列表重挂续态）
  catalog-registry.ts    # CatalogRegistry：catalogId → Catalog 定义、supportedCatalogIds
  host-bridge.tsx        # SurfaceHostBridge React context 与默认只读 provider
  block-scope.tsx        # SurfaceBlockScope context（session/entry/block 身份与只读能力）
  blocks/A2uiBlock.tsx   # `a2ui` 围栏渲染器：JSONL 增量喂入 runtime + 渲染 SurfaceHost
  blocks/register.ts     # 向通用 BlockRendererRegistry 注册 `a2ui`
  render/SurfaceHost.tsx # 递归渲染 surface 组件树、错误边界、加载骨架
  catalog/basic/        # Basic Catalog 18 个组件的 Sunshinex React 实现（按组件分文件）
  catalog/basic/functions.ts # Basic Catalog 函数接入（SDK 函数 + 宿主副作用函数绑定）
  surfaces.css          # 全部 surface 样式（作用域 .sx-surface / .sx-a2ui，仅用应用令牌）
  limits.ts             # 资源上限常量与检查
  *.test.ts(x)          # 同目录测试

gui/src/pages/chat/md-blocks.tsx # 通用 BlockRendererRegistry（新增；mermaid/code/a2ui 注册）
```

### 3.2 通用嵌入块注册表（核心解耦点）

- `md-blocks.tsx` 定义：
  - `MdFenceInfo`：`{ lang?: string; code: string }`（由现有围栏提取单点提供）。
  - `MdBlockRenderProps`：`{ info: MdFenceInfo; draft: boolean; blockKey: string }`。
  - `MdBlockRenderer`：`{ id: string; match(info: MdFenceInfo): boolean; streaming: 'fade' | 'live' | 'after-close' | 'incremental'; Component: React.ComponentType<MdBlockRenderProps> | React.LazyExoticComponent<React.ComponentType<MdBlockRenderProps>> }`（需要代码分包的渲染器用 `React.lazy` 包动态 import）。
  - 注册表按声明顺序首次命中；未命中回落默认代码块渲染器；注册项在模块初始化时注册（内置 mermaid/code/a2ui），不依赖 React 渲染时序。
- `md-render.tsx` 的 `preComponent` 改为查注册表；`fenceStreamInfo` 继续作为围栏信息提取单点。现有 Mermaid/CodeBlock 行为逐字节保持（已有测试为锚）。
- 流式渐显（`wrapStreamText` / `STREAM_FADE_PRE_TYPES`）按描述符 `streaming`：
  - `fade`：沿用现有代码块渐显；
  - `live`：Mermaid 现有草稿试渲；
  - `after-close`：围栏闭合后渲染，草稿期占位；
  - `incremental`：渲染器自行增量消费（A2UI），不做文本渐显包裹、不重挂。
- `blockKey` 由注册表层基于「`SurfaceBlockScope` + 源位置」生成：优先使用 Markdown 围栏节点的 `position.start.offset`（`hast` 经 `passNode` 提供，流式尾块闭合前后位置稳定），缺省用流式块序号/出现序兜底；保证同一围栏在流式晋升与重渲期间 key 不变，不同围栏（含完全相同内容）互不共享状态。
- 新增嵌入类型只需注册描述符；Chat / EntryViews / md-render 无新增条件分支。

### 3.3 Surface Runtime 边界

- `SurfaceRuntime` 封装协议库，不向 UI 暴露 SDK 内部类型：
  - 创建：按块作用域与 `supportedCatalogIds` 构造，绑定 catalog registry。
  - 输入：`applyLine(line: string)` 处理一条完整 JSONL 行；返回值包含应用结果/可呈现错误；不支持的消息类型按 profile 忽略并记录。
  - 订阅：状态变化通知（surface 树/data model/错误）；React 侧通过 `useSyncExternalStore` 或 SDK binder 订阅。
  - 渲染：暴露 surface 列表与组件树解析所需句柄（或直接由适配后的 `A2uiSurface` 渲染组件消费）；渲染器实现不直接依赖 SDK 内部 store 结构。
  - 生命周期：`dispose()` 释放；状态存储见 §3.4。
- SDK 适配实现优先组合 `@a2ui/web_core` 的 `MessageProcessor` + `@a2ui/react` 的 `createComponentImplementation` / `A2uiSurface` / binder；若 SDK API 与运行时需求有缺口，在 `runtime.ts` 内适配，不修改 SDK 源码，不让核心页面直接 import SDK 入口。
- v1 只绑定协议 `1.0`；多版本并存时由 SDK 版本化入口按需扩展，SurfaceRuntime 对上保持能力声明。

### 3.4 状态与生命周期

- 每个 `a2ui` 围栏块对应一个 runtime 实例 + `blockKey`；runtime 存入 `runtime-store.ts` 的模块级 LRU（容量默认 32 个块，淘汰最久未用；测试可注入容量）。key = `viewScope + '\0' + entryKey + '\0' + blockKey`（`viewScope` 复用 `useViewScope` 的会话视图作用域，沿用 [row-view-memory.ts](../../../gui/src/pages/chat/row-view-memory.ts) 的「虚拟列表重挂续态」先例）。
- 本地输入修改只更新该 runtime 的 data model 与订阅者，不进入 `chat-reducer`、不触发 Chat 重渲、不写 journal、不进入模型上下文。
- 虚拟列表卸载重挂命中 store 续态；切换会话/重新挂载 Chat 生成新 `viewScope` 后状态回到消息初始 data model（符合「UI 状态属视图态」口径，不落盘）；会话删除/归档/回退不额外清理，随作用域失效与 LRU 淘汰自然回收。
- 同一块中多个 surface 按 `createSurface` 顺序堆叠显示；`deleteSurface` 移除对应 DOM 与状态。不同块间 surfaceId 互不干扰（块作用域隔离）。

### 3.5 宿主注入

- `SurfaceBlockScope` 由 `EntryViews.tsx` 在流式块/静态块渲染处提供 `{ sessionId, viewScope, entryKey, blockKey }`；不在块渲染器内读取 Chat 内部状态。
- `SurfaceHostBridge` 由 `Chat.tsx` 在现有 context 层（`DirResolverContext` / `MdImageContext` 同层）注入实现：
  - `capabilities`：`{ protocolVersion: '1.0', supportedCatalogIds, readOnly: boolean }`
  - `submitAction(input: { scope: SurfaceBlockScope; action: A2uiActionMessage }): Promise<void>`
  - `openUrl(url: string): void | Promise<void>`
  - `onError?(err: unknown): void`（复用会话操作错误通道）
- 默认 provider（无 Chat 宿主，如只读转录/测试面）= `readOnly: true`：本地渲染与本地输入仍可运行（纯本地交互），`action.event` 控件禁用并带 `data-tip` 说明；`openUrl` 仍可用但需用户激活。Chat 实现 = `readOnly: false`，`submitAction` 复用 `useChatSubmit` 的 `submitText`（不新建提交路径）。

## 4. 传输绑定与流式

### 4.1 围栏与 JSONL

- 语言标记：```` ```a2ui ````（info string 首个词精确等于 `a2ui`；大小写不敏感匹配，由注册表统一）。
- 内容：每行一个 A2UI v1.0 信封；忽略纯空白行；单行必须是完整 JSON 对象。围栏闭合时最后一行必须完整（允许尾随空白/换行）。
- 一个围栏块可包含多个 surface 的流；同一块内 `surfaceId` 按 A2UI 规则唯一。
- 静态历史条目与流式尾块使用同一解析/注册表路径，行为一致。

### 4.2 增量消费与渐进渲染

- 块渲染器维护"已消费字节偏移 + 未完成尾行缓冲"：每收到新 `code`，只解析新增内容中完整行（以 `\n` 结束）；不完整尾行留待下一次；避免重新解析已消费行导致 `createSurface` 重复/`INTEGRITY_ERROR`。
- 每条完整行按到达顺序调用 `runtime.applyLine`；SDK 按 A2UI 语义更新组件/data model/校验。
- 渐进渲染：
  - `root` 尚未到达或 surface 尚未有可用组件时显示加载骨架（不渲染半棵树）；
  - 组件引用尚未到达的子 ID 时对该子位显示占位/跳过（不抛错），子组件到达后自动填充；
  - 每个更新批次合并到下一次动画帧通知 React（避免逐行同步重渲）；流式尾块沿用现有轻量节流/帧合并机制。
- 块状态 `draft`：来自 EntryViews 的流式块上下文（`isTail` / streaming），与现有 Mermaid 草稿态同源；闭合后 `draft=false` 触发最终校验（尾缓冲为空、无致命错误）。运行时状态不重建，本地输入不丢失。
- 致命错误（SDK 加载失败、首行 JSON 非法、未知 catalog 导致无法创建表面、资源上限触发）：该块停止继续消费并显示「错误提示条 + 现有 CodeBlock 源码」；不阻塞消息其余内容渲染。可恢复的信封级错误（如后续 envelope 校验失败）在执行该信封时内联提示并尽量保留已有 surface。

### 4.3 回放与持久化

- 助手正文（含 `a2ui` 围栏）是唯一持久数据；历史条目重放 = 重新解析 JSONL 得到相同初始 surface；不使用额外存储或快照扩展。
- 本地交互状态不持久化；刷新/重连/重新打开会话回到初始 data model；动作以普通用户消息持久化，模型看到完整对话历史。
- TUI 无专属渲染器：同一围栏按普通代码块显示（不崩溃、不丢失信息）。这是默认降级，不是 GUI 的镜像逻辑；后续如需 TUI 渲染可注册另一个 surface 宿主实现。

## 5. Catalog 与组件实现

### 5.1 Basic Catalog v1.0 视觉实现

- 全部 18 个 Standard Basic Catalog 组件由 `gui/src/surfaces/catalog/basic/` 提供 Sunshinex React 实现，经 SDK `createComponentImplementation` 包装；每个组件对应 schema/允许属性继续由 SDK Basic Catalog 契约校验，不新增/删除 schema 字段。
- 关键映射：
  - 布局类（Row/Column/List/Card/Tabs/Modal/Divider）→ 应用 CSS 令牌布局；Card 走 `--radius-*`；Tabs 切换与 Modal 展开遵守 GUI-STYLE 铁律 3（平滑过渡，复用 `.sx-collapse`/modal 壳）；Modal 走 portal/现有模态层，不引入新层叠体系。
  - `Text` → 应用排版体系 + 现有 `MarkdownCached`（经 `MarkdownComponentContext`），保留已有 Markdown 渲染/清洗链路；不引入第二套 Markdown 解析。
  - `Image` → 复用现有 `MdImage` 语义：http/https/data 直通、工作区路径经 `MdImageContext` 读取、失败回落文件 chip；`Video`/`AudioPlayer` 仅接受 http/https 媒体地址。
  - `Icon` → 白名单映射到 `lucide-react`（未知名称显示中性占位，不动态加载外部资源）。
  - `Button` / 输入类 → 原生语义元素（button/input/select 等）套应用类名；`@checks` 校验失败态走 `--err` 等语义色并带 `aria-invalid`/错误文本；滑动条/复选框等尺寸与命中面积按现有控件规范。
  - 无障碍：A2UI `@accessibility` 映射到 `aria-*`；图标按钮必须有 `data-tip` 或可访问名；禁止原生 `title` 提示。
- 组件样式集中在 `surfaces.css`，作用域 `.sx-surface` / `.sx-a2ui`；只消费应用 CSS 变量（`--surface*`、`--fg*`、`--border*`、`--accent`、`--err`/`--warn`/`--ok`、`--radius-*`、`--fz`、`--font-*`、`--dur-*`），不新增硬编码色值/圆角/字号；界面文字最小 `calc(14px * var(--fz))`；圆角继承全局超椭圆规则。
- 渲染器自身固定文案（加载中、错误、只读提示、动作失败、折叠/展开等）走 `t(en, zh)`；模型生成文案原样透传（不翻译）。模型可见的协议提示词/技能正文为英文单语（AGENTS §14）。
- 错误边界：单个 surface 渲染异常由 `SurfaceHost` 内错误边界捕获，显示内联错误与该 surface 源码；不影响同消息其他块。

### 5.2 Catalog Registry 与扩展

- `catalog-registry.ts` 注册标准 Basic Catalog 与未来自定义 catalog；导出 `supportedCatalogIds` 和解析函数。SDK `MessageProcessor` 使用同一注册集合。
- v1 仅注册 Basic Catalog；自定义 catalog 命名约定：`urn:sunshinex:catalog:<name>:v1`（稳定 URN，不依赖网络解析）。后续新增领域 catalog（例如 Chart/Table/FileCard/ArtifactCard）按标准 catalog 流程：
  1. 定义 A2UI catalog JSON Schema（`catalogId`、`protocolVersion: "1.0"`、组件/函数 schema、允许父子约束）；
  2. 用 `createComponentImplementation` / `createFunctionImplementation` 提供 React 实现与宿主函数；
  3. 注册到 `CatalogRegistry` 并更新宿主能力声明与模型技能中的 catalog 清单；
  4. 增加 schema 校验/组件测试与提示词锚点测试。
- 模型侧单一事实源：内置技能 `plugins/sunshinex/skills/a2ui/SKILL.md` 列出 Basic Catalog 组件/函数与示例；测试锚定技能清单与 `catalog-registry.ts` 实际注册的 Basic Catalog 名称集合一致，防漂移。技能正文英文，随内置插件分发；技能索引在会话冻结段，不逐轮变化。
- 模型技能应包含：何时使用（交互计算器/表单/可配置卡片/步骤演示；普通问答不要用）、`a2ui` 围栏 JSONL 写法（`createSurface` → `updateComponents` → `updateDataModel`）、catalogId 与 Basic Catalog 组件/函数、`action.event` 需写 `userMessage`、本地 `functionCall`、`@checks` 用法、尺寸上限、禁止 HTML/JS、收到 `a2ui-action` 用户消息时的响应方式。

## 6. Host Bridge、动作与函数语义

### 6.1 `action.event` → 用户轮次

- 标准 A2UI `action` 消息由 SDK/binder 生成（`version: "1.0"` + `action` 对象，含 `name`、`surfaceId`、`sourceComponentId`、`timestamp`、解析后的 `context`、可选 `userMessage`）。
- `SurfaceHostBridge.submitAction` 唯一适配器：
  - 复用 `Chat` 的 `submitText` 路径（[use-chat-submit.ts](../../../gui/src/pages/chat/use-chat-submit.ts)），保持 idle 提交 / running 入队（`sessionSteer`）/ busy 转队列 / 乐观回显 / 错误条语义不变；不新增 HTTP 端点、不改 `connection-api.ts` 提交签名。
  - 转写为规范用户消息文本（模型可读、用户可展开查看）：
    ```markdown
    <action.userMessage 或 `UI action: <name>`>

    <details><summary>UI action details</summary>

    ```a2ui-action
    {"version":"1.0","action":{...完整标准 action 消息...}}
    ```

    </details>
    ```
  - 若创建 surface 时 `sendDataModel: true`，在同一 `<details>` 内追加 ```` ```a2ui-data-model ```` 块（按 A2UI `renderer_data_model.json` 语义的 `{ "surfaceId": "...", "dataModel": { ... } }`，确定性序列化）。未开启时不附带。
  - 该文本转写仅存在于宿主适配器；渲染器只发标准 A2UI `action`。未来若接入结构化 session 事件/AG-UI/A2A 绑定，替换适配器即可，surface 子系统不变。
  - 动作在途状态：同一块同时只允许一个 `action.event` pending；pending 期间该块交互按钮禁用（`aria-busy`），成功/失败后恢复；失败走现有错误通道（`onOpError`/chat error 条），不吞错。
- 转写文本进入模型上下文，按 §14 英文单语：固定词 `UI action: <name>` / `UI action details` 为英文面；`action.userMessage` 由模型按用户语言生成并原样保留；`a2ui-action` / `a2ui-data-model` 围栏标识与 JSON 键保持协议稳定。

### 6.2 本地函数与副作用

- `action.functionCall` 与表达式 `@call` 在渲染器侧执行 Basic Catalog 标准函数（SDK 实现）；不触发模型调用。
- `openUrl` 必须 `requiresUserActivation`：只能由直接用户点击触发；URL 仅允许 `http:` / `https:`；经现有 `openExternalUrl` 系统默认浏览器打开（与 Markdown 外链语义一致）。
- 任何宿主函数不得直接执行 shell/工具/写文件；文件/URL 展示只走现有 `MdImageContext`/`openExternalUrl` 能力。需要 Agent 执行的操作一律通过 `action.event` 发起正常用户轮次，由模型调用工具并经过既有安全链与审批。
- `functionCall` 目标未在本地 catalog 注册：v1 不发起 `callAgentFunction`，渲染内联错误提示并忽略该次执行（符合 §2.4 profile）。

## 7. 安全、资源与错误

- **信任边界**：模型输出与历史助手正文视为不可信输入；catalog/组件实现/宿主桥为构建期受信代码。A2UI 处理器按 catalog schema 严格校验每个信封；未知 catalog/组件/函数一律拒绝。
- **无代码执行**：不在主渲染器执行模型生成的 JS/JSX/HTML/CSS；不向 surface 内容使用 `dangerouslySetInnerHTML`；文本渲染经 React 转义，Markdown 走现有 `rehype-raw + rehype-sanitize` 管线。React ErrorBoundary 隔离渲染异常。
- **URL 与媒体**：`openUrl` 仅 http/https；Image 允许 http/https/data/工作区路径（复用现有 MdImage 规则）；Video/AudioPlayer 仅 http/https；拒绝 `javascript:`、`file://` 等协议进入链接/媒体执行面。
- **资源上限**（`limits.ts` 常量，测试构造边界）：单块源码长度 ≤ 128 KB；单块 JSONL 消息数 ≤ 500；单 surface 组件数 ≤ 200；组件嵌套/表达式深度采用 SDK 默认上限并另设渲染深度保护 ≤ 32；超限停止该块后续消费，显示内联错误 + 源码回退。上限调整只改常量与测试，不引入按内容的特殊分支。
- **状态隔离**：块/会话间 runtime、data model、surfaceId 命名空间隔离；`context`/绑定仅解析当前 surface 的 data model；`sendDataModel` 仅该 surface。
- **失败降级**：SDK 加载失败/解析失败/校验失败/资源超限 → 内联错误提示（走 `--err` 语义色）+ 源码代码块；不导致 Chat 崩溃、不影响其他消息、不阻塞输入框。
- 现有 Electron 主窗安全设置不在本 spec 修改范围；后续若接入 MCP Apps/HTML 表面，按 SEP-1865 的 sandbox proxy/CSP 标准单独设计与评审。

## 8. 依赖与回退阶梯

- 首选依赖：`@a2ui/web_core`（协议 processor/校验/catalog 基础定义）+ `@a2ui/react`（React binder/组件包装/A2uiSurface）；许可证 Apache-2.0，peer React ^17/^18/^19（GUI 为 React 18）。实施时锁定精确版本（当前验证版本：`@a2ui/web_core@0.19.1`、`@a2ui/react@0.17.3`），登记 `package.json`（gui 工作区）与 `docs/agents/DEPS-LEDGER.md`，并在 [GUI-STYLE.md](../../agents/GUI-STYLE.md) 组件选型表登记 `A2UI renderer` 行。
- 依赖评审门（实施首步实测）：`pnpm --dir gui typecheck` + `pnpm gui:build` + GUI 单测；检查 SDK 传递依赖（zod 3、markdown-it 14、clsx、@a2ui/markdown-it）与现仓依赖兼容性、bundle 增量（A2UI 必须走懒加载 chunk，不得进主包首屏）、无 Node-only 依赖进入浏览器束。
- 回退阶梯（均在 `SurfaceRuntime` 边界内，协议/组件/测试不变）：
  1. 两 SDK 均可用 → 直接采用；
  2. `@a2ui/react` 不满足体积/类型/样式隔离 → 仅用 `@a2ui/web_core` 做协议 processor/校验，React 绑定与组件包装在 `runtime.ts` / `render/` 内实现；
  3. 两者皆不达标 → 依据 A2UI v1.0 公开 schema 与固定 conformance fixtures 在 `runtime.ts` 内实现最小合规子集（JSONL 处理、Basic Catalog 校验、JSON Pointer 绑定、标准函数、action），保持 `SurfaceRuntime` 接口与 UI 零改动，并在 DEPS-LEDGER 登记否决理由。
- 不引入新的后端依赖；不改根 `package.json` 依赖（除 gui 工作区新增外）。

## 9. 前缀缓存与上下文纪律

- `a2ui` 围栏内容属于模型输出尾部，不改变系统提示词稳定段、工具清单或会话冻结段结构；本地交互状态不写 journal、不进 `buildMessages`。
- 唯一提示词增量 = 内置技能索引项 `a2ui`（name/description）及其按需正文；技能索引随会话快照冻结，相邻步前缀稳定。按 AGENTS §10 补「相邻帧逐字节稳定」用例（`skills-install-line.test` 同族锚）。
- 不改主链 `buildMessages`、不做 A2UI 专属压缩/剥离；A2UI 块作为助手文本随既有压缩策略处理。块大小上限（§7）控制上下文开销。
- 动作轮问保留在普通用户消息中，后续轮次模型可看到完整 `a2ui-action` 上下文；不引入隐式状态注入。

## 10. 测试与验收

- **协议与运行时**（vitest，`gui/src/surfaces/*.test.ts`）：
  - A2UI conformance 样例逐条应用：`createSurface` / `updateComponents` / `updateDataModel`（upsert、null 删键、根替换）/ `deleteSurface`、重复 `surfaceId` 完整性错误、未知 catalog/组件拒绝、顺序与乱序子引用渐进渲染。
  - 数据绑定 `@path` / `@call` / 列表模板 / 类型强制 / `@checks` 禁用与错误信息、`allowedCallers` 与 `requiresUserActivation` 约束。
  - 流式：半行缓冲、逐行应用、草稿→闭合状态保持、块字节上限/消息数/组件数/深度超限回退、非法 JSON 与部分合法混合错误隔离、懒加载失败回退。
- **组件与交互**（jsdom + Testing Library）：
  - Basic Catalog 18 个组件全部可渲染并带预期可访问名/语义；样式仅使用应用令牌类名，无原生 `title`。
  - 输入绑定本地更新派生 `Text` 且不调用 `host.submitAction`；`Button` `action.event` 在点击时解析 `context` 并恰好调用 `bridge.submitAction` 一次；`userMessage` 与 `sendDataModel` 转写格式断言；pending 禁重入、失败恢复。
  - `functionCall` 本地函数（format*、checks 等）与 `openUrl` 仅用户激活 + scheme 校验；`Text` Markdown 经既有清洗链路（`<script>` 不执行）；Image 走 `MdImageContext`。
  - 块作用域：两个相同内容围栏状态隔离；虚拟窗卸载重挂状态续存；切会话/重挂恢复初始态。
- **嵌入块注册表与回归**：
  - 现有 Mermaid/CodeBlock 渲染与流式渐显测试全绿（行为无变化）；`a2ui` 增量路径不进入文本渐显包裹。
  - 静态历史条目、流式尾块、尾块晋升为稳定块三态渲染一致；同消息多围栏独立。
  - TUI 单测：含 `a2ui` 围栏的助手消息按代码块降级显示，不抛错。
- **宿主集成**：
  - `Chat` 注入 bridge 后 `submitAction` 走 `submitText`（idle submit / running steer / 乐观回显断言，复用现有 `use-chat-submit` 测试桩）；只读 provider 下动作钮禁用；`onOpError`/错误条透传。
  - GUI e2e（jsdom 或 `gui-verify` 手动门场景）：真实消息渲染交互卡片、滑块本地更新、提交按钮生成用户 `a2ui-action` 消息并触发下一轮；按 [VERIFY-GUI.md](../../VERIFY-GUI.md) 执行手动门。
- **前缀缓存/提示词**：
  - 新增内置技能后相邻步稳定段逐字节稳定；技能组件/函数清单与 `CatalogRegistry` 对齐测试；无提示词中文面（§14）。
- **构建与门禁**：`pnpm build`、`pnpm test`、`pnpm selfcheck`、`pnpm gui:build`、GUI `typecheck`/单测；依赖台账与 GUI-STYLE 组件选型表同步更新。

## 11. 扩展点与后续演进

| 扩展需求 | 现行机制 | 需要改动的面 |
|---|---|---|
| 新增标准/领域组件 | 新 catalog（`urn:sunshinex:catalog:<name>:v1`）+ React 实现 + schema | 仅新 catalog 目录 + registry 注册 + 模型技能清单 + 测试 |
| 新增传输（工具结果/MCP/侧栏画布） | 复用 `SurfaceRuntime` + `SurfaceHost` + `SurfaceHostBridge` | 仅输入适配器与宿主注入 |
| 新增宿主动作/函数 | 扩展 `SurfaceHostBridge` + catalog function 注册 | 宿主 provider + catalog 函数实现，渲染器无感 |
| 结构化动作回传/双向 RPC | 替换 `submitAction` 适配器或增加双向 transport | 仅 host/transport 层，A2UI 消息形态不变 |
| 新 A2UI 协议版本 | SDK 版本化入口 + `SurfaceRuntime` 能力声明 | `runtime.ts` 版本适配 + catalog 协议版本升级 |
| HTML/3D/第三方 UI | 后续按 MCP Apps（SEP-1865）标准：`ui://` 资源、sandbox iframe 代理 + CSP、JSON-RPC postMessage | 独立子系统，不进入 A2UI 核心 |
| TUI 可视化渲染 | 注册 TUI surface 宿主/简化 catalog | 仅 TUI 侧，协议与消息不变 |

## 12. 实施分期（供实施计划细化）

1. **期一：协议接入与只读展示** — 通用 `BlockRendererRegistry` 重构（Mermaid/CodeBlock 注册化）+ `SurfaceRuntime` SDK 适配 + Basic Catalog 18 组件渲染 + `a2ui` 围栏静态/流式消费 + 状态 store + 错误回退 + 单元测试。
2. **期二：交互与宿主闭环** — `SurfaceHostBridge` 注入 Chat + 本地绑定/校验/动作转写 + `openUrl`/函数 + 只读 provider + 内置 `a2ui` 技能 + TUI 降级测试 + GUI e2e/手动门 + 依赖台账与 GUI-STYLE 登记。
3. **后续（不属本 spec 实施范围）** — `sunshinex` 领域 catalog、MCP Apps HTML 表面、双向函数 RPC、TUI 渲染宿主。
