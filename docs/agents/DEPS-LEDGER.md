# 依赖台账（DEPS-LEDGER）

> 2026-12-16 自 AGENTS.md §5 外迁（搬家零删减）；依赖准入规则在 AGENTS.md §5。
> 引入/升级任一依赖：先过 §5 准入四条，再登记本表，跑全量 build/test。

## 已引入依赖的收敛边界与回退预案

| 依赖 | 用途与收敛边界 | 回退预案 |
|------|----------------|----------|
| @modelcontextprotocol/sdk | MCP 客户端三传输，收敛于 `harness/mcp/client.ts` 接缝 | 自研最小 stdio JSON-RPC 客户端同接口 |
| yaml | SKILL.md/agent/team frontmatter 标准 YAML 解析（块标量/嵌套元数据/锚点全量保留），收敛于 `src/frontmatter.ts` 单点；解析失败旧档回退行级宽容解析 | 回退现有行级解析器（非标准语法保真） |
| ink + react | TUI 组件化渲染层（仅组件/入口），收敛于 `src/tui/` | 退原生 ANSI 最小面 |
| sqlite-vec | KB 向量后端（`SUNSHINEX_KB_BACKEND=sqlite-vec`），收敛于 store 接缝 | local-json 缺省回退，禁静默切换 |
| markdown-it | Markdown→IR，唯一消费=markdansi 表格网格回路 | IR 稳定，换解析实现不动渲染层 |
| markdansi | Markdown→ANSI 渲染，收敛于 `tui/md-ansi.ts` 单点出口 | renderMd 接缝稳定，替换不动渲染分流 |
| cli-table3 | 表格框线渲染，收敛于 `tui/markdown.ts` 与 `cli/commands/` 列表命令（agents/mcp/plugins/providers/skills） | 降级原文行 |
| highlight.js | 围栏代码块高亮，收敛于 `tui/highlight.ts` | `HiSpan` 接口稳定，替换不动渲染层 |
| katex + remark-math + rehype-katex（GUI） | 数学公式渲染管线，收敛于 `gui/src/pages/chat/md-render.tsx` 插件单点 | 公式回落原文（不阻断正文渲染） |
| unified 管线件（GUI）：remark-parse / remark-rehype / rehype-raw / rehype-sanitize / hast-util-to-jsx-runtime | markdown→hast→JSX 直拼管线（流式渲染面），收敛于 `md-render.tsx` 单点 | 回退 react-markdown 封装面 |
| vscode-icons-js + @iconify-json/vscode-icons（GUI） | 文件树/工具行文件图标（离线 SVG 内联），收敛于 `gui/src/file-icon.tsx`（含 `ChatTopbar` 图标集消费） | 回落缺省文件图标 |
| mermaid（GUI） | 会话流围栏图渲染，收敛于 `gui/src/Mermaid.tsx` | 回落原文 |
| 内置字族资产（GUI）：字体预设全量拉丁字族（Geist Mono / Inter / JetBrains Mono / Geist / Roboto / Source Sans 3 / IBM Plex Sans / Mona Sans / Atkinson Hyperlegible / Lora / Fira Code / Source Code Pro / IBM Plex Mono / Roboto Mono / Cascadia Code / Ubuntu Mono / Inconsolata / Victor Mono / Intel One Mono / Google Sans Code / Maple Mono / Monaspace Neon / Commit Mono / Hack） | 预设下拉所有拉丁字族随包内置 latin 子集 woff2（fontsource / hack-font 分发，约 1.1MB；SIL OFL 1.1，Ubuntu Mono 为 UFL-1.0，Hack 为 MIT），收敛于 `gui/src/assets/fonts/` + `app.css` @font-face 按所选预设懒加载；默认 Codex 对标用 Geist Mono 代码字；纯 CJK/平台专属族（苹方/雅黑/思源/MiSans/霞鹜文楷/SF Mono/Menlo/Consolas）不打包，经 `font-availability.ts` 探测本机安装后过滤下拉，避免「选了没效果」 | 删各 @font-face 与预设首项，回落系统字栈（观感随装机）；预设拉丁族全覆盖守卫见 `gui/src/font-bundled.test.ts` |
| @deepseek-ai/node-addon-landlock-run | exec 内核级写围栏（Linux-only），收敛于 `security/landlock.ts`；缺失/不支持静默降级不阻断 | `SUNSHINEX_SANDBOX=off` 回 JS 检查 |
| ws | WS 服务/客户端面，收敛于 `serve/daemon-ws.ts`、`serve/cdp-facade.ts`、`serve/voice-stream.ts`、`serve/voice-models-probe.ts` 与 `scripts/gui-verify/lib.mjs`（CDP 驱动） | 退 HTTP 快照轮询（路径已在） |
| node-pty | 终端标签 PTY 宿主，收敛于 `serve/pty.ts`（原生模块） | 终端降级不可用提示 |
| @xyflow/react + @dagrejs/dagre | 团队编排图，收敛于 `gui/src/tabs/TaskDag.tsx` | 降级任务列表；布局接缝 `layoutTaskDag` 纯函数 |
| @playwright/mcp | browser-use 插件的浏览器 MCP server（钉版，插件目录开发依赖非主仓依赖；esbuild 内联单宿主束 host.js=manifest 启动入口） | 插件不启用即零依赖面 |
| @larksuiteoapi/node-sdk | 飞书 IM 通道官方 SDK（WS 长连接事件 + HTTP 回复），收敛于 `serve/channels/adapters/feishu.ts` 动态 import | 飞书通道未启用零加载；回退自定义 HTTP 轮询/回调适配器 |
| ssh2 | SSH 远程执行通道（远程工作区唯一新增运行时依赖，2026-12-05 候选池转正：维护活跃 / 类型完善 @types/ssh2 / 许可证 BSD-2），收敛于 `serve/remote/`（连接池/sunx-remote 帧协议/部署器/HTTP 运维面）+ `security/ssh-sandbox.ts`（SshBackend 兑现 ToolBackend ssh 预留位）；仅远程工作区面消费——回环绑定与 token 体系零变化、远程零网络监听 | 原生 ssh 命令包装 |
| @agentclientprotocol/sdk + zod（peer） | 外置智能体 ACP 会话连接层（JSON-RPC 校验/流/客户端 handler），收敛于 `harness/external-agents/acp/connection.ts` 动态 import 单点；zod 仅作 SDK peer 依赖，不直接 import | 手写最小 JSON-RPC 泵（v1 `transports/acp.ts` 形态，回退至单轮 prompt） |
| @a2ui/web_core + @a2ui/react（GUI） | A2UI v1.0 声明式 UI 协议处理/React binder/校验，收敛于 `gui/src/surfaces/runtime.ts` + `catalog-registry.ts` 适配边界；catalog 视觉实现由 Sunshinex 自写 | 依 spec §8 回退阶梯：仅保留 `@a2ui/web_core` + 自写 React 绑定；或按 A2UI v1.0 公开 schema 在 `SurfaceRuntime` 接口内自实现最小合规 runtime |

远程 server bundle 打包件 esbuild 与 ssh2 类型件 @types/ssh2 仅 devDependencies（esbuild 收敛于 `scripts/bundle-remote-server.mjs` 单文件打包；壳束同款已登记 §12）。
