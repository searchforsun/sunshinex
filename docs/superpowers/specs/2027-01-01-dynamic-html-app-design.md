# 动态 HTML 交互页面（html-app）设计

- 日期：2027-01-01
- 状态：待实现
- 关联：`docs/superpowers/specs/2026-12-31-a2ui-surfaces-v2-design.md` §5.4（模型生成 HTML 可选后续）
- 范围：GUI 渲染面 + 内置技能；不新增 daemon 接口、工具、journal/wire/snapshot 字段

## 1. 目标

模型在助手回复中输出专用 `html-app` 围栏，GUI 在同一正文流内以 GPT/Artifact 风格卡片流式渲染一个沙箱
HTML 页面；页面可本地交互，并可通过固定桥把文本消息发回当前会话（发送前必须经宿主确认）。生成过程中
支持辅助闭合与渐进预览。

非目标：

- 不允许页面调用工具、读写业务状态、读取 MCP 资源或联网；
- 不支持命名 HTML 页面跨轮更新/删除（每次围栏都是独立块）；
- 不把 HTML 作为会话资产落盘；不做普通 `html` 围栏执行；TUI 仍按代码块展示；
- 不允许模型自定义 CSP/网络域名白名单；不改动 A2UI 与 MCP Apps 现有路径。

## 2. 用户可见行为

### 2.1 围栏与块外观

专用语言标识：`html-app`（大小写不敏感匹配，仅此一种进入动态渲染；普通 `html`/`js` 等仍走现有
`CodeBlock`）。

````markdown
```html-app
<!doctype html>
<html>…</html>
```
````

块外观参考 GPT 代码块/Artifact 卡片：

- 顶部头栏左侧显示 `HTML` 标签；右侧提供「预览 / 源码」切换与复制；流式态带头栏进度提示；
- 默认“预览”显示沙箱页面；切到“源码”复用现有转义代码渲染展示原文，可复制；
- 源码/预览切换会卸载并重新挂载 iframe，页面本地状态随之重置（首版明确限制）；
- 历史重放、虚拟列表重挂、窗口会话恢复时重新挂载页面；页面本地状态不持久化。

### 2.2 流式渲染与辅助闭合

- 围栏未闭合或模型输出意外结束时仍按 `html-app` 块处理（围栏级辅助闭合）；模型正常补齐闭合围栏后，
  组件身份保持不变，从草稿态平滑过渡到最终态。
- 流式期间实时渐进更新预览，重建节流约 150–250ms；不是等闭合后才出现。
- HTML 级辅助闭合（只在预览/最终渲染副本上生效，不改写 transcript 原文）：
  - tokenizer + 标签栈扫描：自动闭合未闭合的普通元素、`script`/`style`/`textarea`/`title` 原始文本区、
    HTML 注释与缺失的 `body`/`html` 结构；
  - 处理末尾未完成的 `<tag attr="…` 片段：丢弃不完整尾部标记，保证可渲染文档；
  - 正确处理 void 元素、自闭合标签、属性引号内的 `>`、DOCTYPE、`<` 非标签文本；
  - 无 head/body 的片段自动包裹为最小文档结构供预览。
- 草稿态：允许本地 DOM/CSS/JS 预览，但宿主忽略 `send-message`；草稿脚本错误静默，不弹错误条。
- 最终态：使用完整 HTML（仍过辅助闭合兜底）渲染；开放发送桥与运行错误提示。
- 失败降级：HTML 超过 256 KB、沙箱代理不可用、加载超时或渲染崩溃时，显示错误条 + 源码代码块，不阻塞对话。

## 3. 沙箱与安全边界

### 3.1 双层 iframe 与 CSP

- 复用现有 daemon 独立 loopback 沙箱代理页（`GET /mcp-ui/sandbox` / `startMcpSandboxProxy`），不新增
  daemon 端点。GUI 经现有 `conn.mcpSandboxConfig()` 取得代理 origin。
- 外层代理 iframe：与 GUI 不同源，`sandbox="allow-scripts allow-same-origin"`（保留真实代理 origin，
  使 origin 锁定的 `postMessage` 生效），`referrerPolicy="no-referrer"`。
- 内层动态 HTML iframe：由代理创建 `srcdoc`，`sandbox="allow-scripts"`，不含 `allow-same-origin`、
  `allow-popups`、`allow-top-navigation`、`allow-forms`、`allow-modals`、`allow-downloads`，运行于 opaque
  origin。无法访问 localStorage/cookie/宿主、Node/Electron/preload。
- 宿主在最终文档中注入严格 CSP（模型不能覆盖或放宽）：

```text
default-src 'none';
script-src 'unsafe-inline';
style-src 'unsafe-inline';
img-src data: blob:;
font-src data:;
media-src data: blob:;
connect-src 'none';
frame-src 'none';
child-src 'none';
worker-src 'none';
base-uri 'none';
form-action 'none'
```

CSP meta 注入在最前（早于任何模型脚本）；模型文档中自带的 CSP meta 只能进一步收紧（多策略取交集）。
禁止全部网络请求（fetch/XHR/WebSocket/EventSource）、外部资源、子 iframe、表单提交、弹窗、顶层跳转。

### 3.2 桥接协议

宿主在 `<head>` 起始处注入固定 prelude（无 head 时合成），提供唯一 API：

```js
window.sunshinexHtmlApp = Object.freeze({
  version: '1.0',
  sendMessage(text) { /* post 到父代理 */ },
});
```

宿主只接收来自当前外层代理 iframe 的消息，并校验：

1. `event.source === outerIframe.contentWindow`；
2. 代理封装 `__sx === 'mcp-proxy'` 且 `nonce === 当前块 nonce`；
3. 内层信封 `{ type: 'sx-html-app', method, params }` 形状与 method 白名单。

允许 method：

- `send-message`：`{ text: string }`，trim 后非空，≤ 4000 字符；流式草稿态忽略；
- `size-changed`：`{ height: number }`，页面全高原样上报（非法值忽略）；解析层不设高度钳制，显示端自理（行内钳 120–600，灯箱不参与布局）；
- `zoom-wheel`：`{ deltaY: number, fx: number, fy: number }`（Ctrl/⌘+滚轮缩放意图；fx/fy=指针在页面视口内的归一化坐标，夹到 [0,1]）；
- `scroll-state`：`{ top, left, scrollHeight, scrollWidth, clientHeight, clientWidth, dark }`（滚动/尺寸/主题变化时上报，
  `dark`=按页面有效背景色亮度判定的宿主 overlay 滚动条配色档）；
- `report-error`：`{ message: string }`（prelude 捕获 window error / unhandledrejection；截断 ≤ 200 字符；
  仅最终态显示轻量错误提示）。

其余 method/字段一律忽略，不回执。宿主另可经代理向页面下发内部指令 `zoom-anchor`（`{ factor, fx, fy }`，
prelude 缩放后按视口尺寸变化补偿页面滚动）与 `scroll-to`（`{ left, top }`，宿主 overlay 滚动条拖拽/滚轮驱动
页面滚动）——仅 prelude 消费，不属页面可调用能力。不存在 `tools/call`、`resources/read`、`ui/message`、
`open-link`、下载、剪贴板等能力。

### 3.3 发送回对话的确认

- 页面调用 `sendMessage` 后，宿主在 iframe 外侧渲染受信任确认弹窗（React + 现有 `ModalShell` 或同款
  模态壳，portal 到 body）：
  - 标题说明“来自交互页面的消息”；
  - 纯文本展示完整消息（保留换行，长文滚动），不使用 `dangerouslySetInnerHTML`；
  - 按钮：取消 / 发送；Esc/关闭/遮罩取消不产生副作用。
- 只有用户点击“发送”后，才调用 `onSubmitPlain`（现有 `Chat.submitPlainText` 同源普通用户轮次）；提交
  在途禁用按钮；失败时保留弹窗并显示错误；成功后关闭弹窗。
- 同一时间仅允许一个待确认请求；确认弹窗打开或在途时忽略新的 `send-message`。
- `onSubmitPlain` 沿 `MessageList → ChatEntryView → MdBlockScopeContext` 下传；缺失回调时拒绝发送并提示
  当前视图不可发送。

## 4. 组件与数据流

```text
assistant markdown
  └─ ```html-app fence
       └─ registerBlockRenderer('html-app', streaming: 'incremental')  (lazy)
            └─ HtmlAppBlock
                 ├─ header: HTML tag / source-preview toggle / copy
                 ├─ draft: throttle(150-250ms) → autoCloseHtml + injectHtmlAppRuntime → preview iframe
                 └─ final: injectHtmlAppRuntime → HtmlAppHost
                      ├─ outer iframe → existing sandbox proxy → inner srcdoc (allow-scripts)
                      ├─ nonce/source/envelope validation
                      ├─ size-changed → 原始全高上报
                      ├─ report-error → lightweight strip (final only)
                      └─ send-message → host confirm modal → onSubmitPlain → submitPlainText
```

### 4.1 模块

- `gui/src/surfaces/html-app/html-runtime.ts`（纯函数，无 React/浏览器依赖可直接单测）：
  - 常量：`HTML_APP_LANG='html-app'`、`HTML_APP_MAX_BYTES=256*1024`、`HTML_APP_MAX_MESSAGE=4000`、
    `HTML_APP_HEIGHT_MIN=160`、`HTML_APP_HEIGHT_MAX=600`、`HTML_APP_HEIGHT_DEFAULT=360`；
  - `HTML_APP_CSP` / `buildHtmlAppCsp()`；
  - `autoCloseHtml(html)`：辅助闭合；
  - `buildHtmlAppDocument(html)`：辅助闭合 + 文档结构补齐 + CSP meta + prelude 注入；
  - prelude 源码字符串（ES5 兼容、冻结 API、ResizeObserver 高度上报节流、错误捕获）；
  - 消息校验纯函数（信封形状、method、长度）。
- `gui/src/surfaces/html-app/HtmlAppHost.tsx`：
  - 复用 `McpAppHost` 的代理 origin 获取与双 iframe 模式，但使用独立消息协议（不复用 MCP JSON-RPC
    能力集）；
  - 维护 nonce、phase（loading/ready/error）、height、pending confirm、error strip；
  - 草稿模式支持 HTML 更新（inner iframe 重建/代理 init 重发）；最终模式固定完整 HTML；
  - 确认弹窗与 `onSubmitPlain` 调用。
- `gui/src/surfaces/html-app/HtmlAppBlock.tsx`：
  - `MdBlockRenderProps` + `MdBlockDraftContext` + `MdBlockScopeContext` 消费；
  - GPT 风格头栏、预览/源码切换、复制、草稿节流调度、错误回退 `CodeBlock`；
  - 懒加载入口（`register.ts` 注册，`main.tsx` 调 `registerHtmlAppBlock()`）。
- `gui/src/pages/chat/md-blocks.tsx`：`MdBlockScope` 增加可选 `onSubmitPlain`。
- `gui/src/pages/chat/EntryViews.tsx` / `MessageList.tsx`：把 `onSubmitPlain` 传入 `MdBlockScopeContext`。
- `gui/src/surfaces/surfaces.css` / `gui/src/app-background.css`：块卡片、头栏、iframe、draft、错误条、
  透明背景兼容（`html[data-app-bg]` 下背景透明）。
- GUI i18n 文案新增（`msg`/`t` 双语，跑 `pnpm gen:i18n`）。
- `plugins/sunshinex/skills/html-app/SKILL.md`：新内置技能（英文单语）；`plugins/sunshinex/plugin.json`
  版本递增；`plugins/sunshinex/skills/a2ui/SKILL.md` 补路由约束。

### 4.2 关键常量与限制

- 单块 HTML 上限：256 KB（原始围栏内容字节数）；超限不执行，回退错误条 + 源码。
- 发送消息上限：4000 字符（trim 后非空）；超限拒绝并显示宿主错误。
- **1:1 浏览器视口**：页面在固定视口内排版并自行滚动——行内 iframe 宽=列宽，高度=显示端钳制值（下限 120 防病态矮页，上限 `HTML_APP_HEIGHT_MAX=600`），内容超出由页面内部纵/横滚动；放大灯箱=Block 自管缩放态（全屏对话框+工具条：重载/缩放 ±/百分比/重置/关闭），iframe 恒铺满视口（宿主 100%×100%），宿主 CSS zoom 缩放（视口 CSS 尺寸随 zoom 反比变化=浏览器缩放语义，滚动范围/滚动条真实映射），Ctrl/⌘+滚轮经 prelude 上报归一化指针坐标（`zoom-wheel`），缩放提交后宿主下发 `zoom-anchor` 由 prelude 按视口变化补偿页面滚动以保持指针/中心锚点；**滚动条=宿主 overlay 项目同款**：沙箱内根滚动条隐藏（消除分数 DPR 下 iframe 边缘像素裁切与默认白底槽），prelude 以 `scroll-state` 上报滚动指标/页面亮暗，宿主绘制 5px 圆角 thumb、透明轨、两端 10px 内收、无箭头、可拖拽的纵/横 overlay 条（配色按页面亮暗自适应：暗底浅 thumb / 亮底深 thumb），拖拽与 thumb 上滚轮经 `scroll-to` 驱动页面滚动；页面内嵌套滚动元素保留项目同款 `::-webkit-scrollbar` 注入（文档末尾注入，先重置 `scrollbar-width/color` 回 `auto`，防 Chromium 弃用 `::-webkit-scrollbar` 回退原生条）。
- 草稿预览节流：150–250ms；不可并发重建。
- 不持久化本地状态；不缓存 iframe。

## 5. 技能（模型侧）

`html-app` skill 英文单语，包含：

- 适用场景：Canvas/WebGL 可视化、交互动画、小游戏、A2UI 无法表达的复杂自包含交互页面；
- 不适用场景：常规图表/表格/表单/仪表盘用 A2UI；外部服务复杂页面用 MCP Apps；HTML 代码示例用普通
  `html` 围栏；
- 输出要求：完整自包含 HTML，内联 CSS/JS；允许 data/blob 资源；禁止外部网络/CDN/字体/图片；
  `color-scheme: light dark`，建议透明背景；目标宽度约 700px、高度 ≤ 900px，避免 `100vh`；基本
  aria/键盘可用性；
- 交互协议：只调用 `window.sunshinexHtmlApp.sendMessage(text)`；说明会弹出宿主确认，确认后成为普通
  用户轮次；不要尝试 fetch、打开链接、读写宿主；
- 流式可辅助闭合，但最终应正常闭合所有 HTML 标签与围栏。

## 6. 测试与验收

### 6.1 自动化测试

- `html-runtime` 单测：
  - 围栏匹配：仅 `html-app`（大小写不敏感）命中，普通 `html` 不命中；
  - `autoCloseHtml`：未闭合普通标签、嵌套标签、`script`/`style`/`textarea`/`title`、注释、尾部半截标签、
    属性引号内 `>`、void/自闭合，无 head/body 片段包裹；
  - `buildHtmlAppDocument`：CSP meta 位于任何模型脚本之前，prelude 在 head 起始处且提供冻结 API；
    模型自带 CSP 不能放宽（策略取交集）；超限判定；
  - 消息校验：空/非字符串/超长文本拒绝；未知 method 忽略；高度钳制；draft 拒绝 send-message。
- `HtmlAppBlock` / `HtmlAppHost` 组件测试：
  - `html-app` 块渲染 GPT 风格头栏，默认预览，切源码显示转义代码，复制原文；
  - draft 流式渐进更新（fake timers 验证节流与辅助闭合预览），闭合后组件身份稳定进入最终态；
  - 外层/内层沙箱属性与代理 origin/postMessage 校验；CSP 含 `connect-src 'none'` 等；
  - 桥白名单：source/nonce 校验、未知 method 忽略、draft 忽略 send-message、空/超长拒绝；
  - 确认弹窗：未确认不调用提交，取消无副作用，确认调用 `onSubmitPlain` 一次，失败保留弹窗并显示错误，
    在途/打开期间忽略新请求；
  - 页面高度上报显示端钳制（行内 120–600）；report-error 最终态提示、draft 静默；沙箱不可用/加载失败回退错误条 + 源码；
  - 普通 `html` 围栏仍为 `CodeBlock`；已有 A2UI/MCP Apps 渲染不受影响。
- 门禁：`gui tsc --noEmit`、相关 vitest 全绿、`pnpm gui:build`。

### 6.2 手工验证（gui-verify / 桌面实机）

- 提示词触发 `html-app` 生成动画/计算器/Canvas 页面，确认流式渐进渲染、辅助闭合、最终态交互；
- 页面内 fetch/XHR/window.open/外链/表单被阻断；页面无法读取宿主/daemon 数据；
- 点击页面按钮 → 宿主确认弹窗 → 确认后用户消息出现在会话并触发普通轮次；取消无副作用；
- 草稿态点击发送不弹确认；虚拟列表滚动重挂与历史重放可重新渲染；源码/预览切换与复制正常；
- 透明背景、亮/暗主题、最大宽高与高度钳制显示正常；超限/沙箱不可用回退源码。

## 7. 已知限制与后续

- 动态 HTML 全文保留在 assistant 消息中，占用上下文 token；后续如出现大页面/频繁生成，可升级为 HTML
  资产落盘 + transcript 引用（方案 B）。
- 页面本地状态不跨轮、不跨源码/预览切换、不跨虚拟列表重挂；每次生成独立块，不支持更新同一页面。
- 首版仅开放 `sendMessage` 单通道；工具调用/资源读取/外链/下载等能力需后续独立评审与权限矩阵设计。
- TUI 与无 GUI 环境仍显示 `html-app` 围栏源码；普通 `html` 围栏永不执行。
