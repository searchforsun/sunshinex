# 交互面构建规范与 GUI 风格铁律（GUI-STYLE）

> 2026-12-16 自 AGENTS.md §12 外迁（搬家零删减）；AGENTS.md §12 保留编号指针。
> TUI 对标 Claude Code、GUI 对标 Codex 工作台；组件选型唯一登记处在本表，引入时同步 AGENTS.md §5 依赖准入与 docs/agents/DEPS-LEDGER.md。

## 12. 交互面构建规范（TUI / GUI）

质量基线对标明星产品：TUI 对标 Claude Code、GUI 对标 Codex 工作台。好用易用优先于实现优雅；**开源优先**：新增交互能力先调研活跃开源组件，有则直接采用、无合格件才自研且在接缝处隔离（可替换），选型标准沿用 §5。

**组件选型登记**（唯一登记处；引入时同步 §5 依赖台账）：

| 层位 | 开源件 | 状态 | 收敛边界 |
|------|--------|------|----------|
| TUI 渲染 | ink + React | 已引入 | `src/tui/`（仅渲染层，运行时零接触） |
| TUI Markdown | markdown-it | 已引入 | `tui/markdown.ts` |
| TUI Markdown 流式 | markdansi | 已引入 | `tui/md-ansi.ts` 单点出口 |
| TUI 高亮 | highlight.js | 已引入 | `tui/highlight.ts` |
| TUI 宽度 | string-width | 已引入 | 中英混排宽度测量 |
| GUI 框架 | React 18 + Vite | 已引入 | `gui/` 工作区包 |
| GUI 状态管理 | React hooks/useReducer | 已引入 | Chat reducer + App 级 hook，无外部状态库 |
| GUI Markdown | react-markdown + remark-gfm + remark-math/rehype-katex + unified 直拼管线 | 已引入 | 会话流正文渲染，收敛 `md-render.tsx` |
| GUI 编辑器 | Monaco（@monaco-editor/react） | 已引入 | `gui/src/monaco-setup.ts` + `diff-panel.tsx` |
| GUI 图渲染 | mermaid | 已引入 | `gui/src/Mermaid.tsx`（懒加载/失败回落） |
| GUI 图标 | lucide-react + @iconify/react + vscode-icons-js/@iconify-json/vscode-icons（文件图标） | 已引入 | 界面图标与文件树图标（后者收敛 `file-icon.tsx`） |
| GUI 终端 | @xterm/xterm + addon-fit + node-pty | 已引入 | gui 渲染、daemon 分配 PTY |
| GUI 团队编排 | @xyflow/react + @dagrejs/dagre | 已引入 | `gui/src/tabs/TaskDag.tsx` |
| GUI 桌面壳 | Electron | 已引入 | `shell/` 工作区包 |
| GUI 壳工程化 | esbuild + electron-builder | 已引入 | 壳束构建与 NSIS 打包 |
| GUI 文件监听 | HTTP 轮询（自适应退避） | 定版·chokidar 不引入 | 变动面=GET /changes 轮询 10s→30s 封顶（`use-live-changes` 4B-2 退避）+会话切换/run 收尾/回焦/事件刷新；渲染进程无工作区 FS 面（远端 SSH 工作区无本地路径），改动源恒在 daemon 侧（D127 裁定） |
| GUI 内嵌浏览器 | Electron `<webview>` | 已引入 | Web 标签真实页面；页签常驻池按座位+会话复合键常挂（poolKey 单点）、登录态按会话持久分区 `persist:sx-<浏览器键>`；收敛于 `gui/src/tabs/WebTab.tsx`+`WebTabPool.tsx` |
| GUI 可选增强 | dockerode + tree-kill | 可选增强 | 容器化执行按需引入 |
| GUI 内联交互界面 | @a2ui/web_core + @a2ui/react | 已引入 | A2UI v1.0 声明式 surface；收敛 `gui/src/surfaces/runtime.ts` / `catalog/`，懒加载 chunk（不进主包首屏） |

- **架构边界**：交互面只做参数解析与呈现，共用 `src/runtime.ts` 装配根，只消费 SessionEvents 与 asker 契约；IR 与契约稳定时允许整体替换开源件
- **持久化分层（TUI/GUI 双面口径）**：两会面共有的数据一律同一底层实现、同一落盘位置、共享模块单点读写；禁止各面自建私有副本或平行写面。三档落位：
  - 会话级共享：`data/sessions/<会话id>.jsonl(+.meta.json)` 一会话一档（转录/段档/影子行/等待队列全在档内）；同目录 `<id>.transcript.md` 镜像与派生 `INDEX.md`；团队板/inbox 落 `data/teams/<journalId>/`
  - 工作区级共享：`data/` 其余子目录（记忆/学习技能/KB/workspace.json），跨会话共用
  - 面私有 UI 态：与 `data/` 平级的 `gui/`、`tui/` 子目录——按会话键的档键=journal id，工作区级偏好落 `gui/ui-state.json`，应用级指针档落 `userConfigDir()/gui/ui-state.json`。判断口径：换面打开同一会话，数据仍在=共享面，消失=面私有面
- **体验基线**：快捷键符合终端惯例、输出有渲染降级、状态与错误用户可读；拿不准以「明星产品怎么做」为参照
- **引入流程**：按 §5 登记与验证；规划选型转正同步更新本表

### GUI 风格铁律

1. **圆角一致**：`--radius-sm/md/lg/xl/2xl` 全量 22px（=`--radius-composer`），面状容器与控件面一律同弧度；`--radius-xs`（5px）仅行内 code/chip/徽标；新增面状组件一律走 `--radius-*`；带边框容器以 `overflow:hidden` 裁齐内表格
2. **悬浮提示统一自定义**：hover 提示一律 `data-tip`（CSS 属性驱动），贴右缘加 `tip-right`；**禁原生 `title` 提示**（`title` 仅允许无障碍名）；测试/e2e 定位走 `[data-tip=…]`
3. **展开/收合一律平滑过渡**：可折叠区域必须高度过渡动画（grid `0fr→1fr`，`--dur-relaxed`），禁瞬切；贴底场景动画期逐帧钉底；复用 `.sx-collapse`/`.seg-collapse` 模式
4. **悬浮提示克制但图标钮强制**：可见文字已说明的元素不加提示；**裸图标按钮必须带 `data-tip`**（两段式确认钮两段各带）；图标+文字按钮不加；有截断/省略/溢出风险的文本必须带
5. **全局超椭圆圆角禁止回归正圆（全局与单件同禁）**：`corner-shape: superellipse(1.5)` 全局级联是既定视觉语言，任何理由不得撤全局规则或单件换正圆；唯一豁免=圆形语义件（状态点/转圈环/滑块拇指，app.css G14.207 豁免组）。毛刺修复手段：阴影收敛（浮层统一 `--elev-prominent`）、撤高亮描边环与 1px 实线边框、小尺寸件羽化边（底色移 `::before` + `blur(0.45px)`）、局部豁免仅限用户明示单一目标、浮层定位一律 `Math.round` 整数化
6. **跳转定位行级蓝亮**：跨页签/行级定位保持瞬跳（`scrollIntoView({block:'center'})`，禁平滑滑动），**页签不亮、只亮行**——落点行打 `.jump-hl` 整体蓝底半透明遮罩（浅，accent 10%，ui-util `markJumpHighlight`）：3s 自动解除、点击即灭、重复点击重新计时、同一面板同时只亮一行。触发点=各类跳转（open*Tab/openTaskFocus/openBgTaskFocus/todoLocateStable）与**顶栏计数钮**（无特定落点时点亮面板第一行，`lightFirstPanelRow`，轮询 2.5s 上限）；+ 菜单/搜索等手动开签不涉高亮
7. **图标钮尺寸、亮度与命中盒**：图标一律 ≥14px（`--icon-min`），只随界面放缩不随字号（唯一豁免=状态点内装饰符号）；亮度 ≥`--fg-icon`，禁 `--fg-secondary/tertiary` 直作图标钮色（hover 提亮到 `--fg`）；自检走 `gui/src/icon-min.test.ts`；一切图标钮 hover 背景盒 24px×24px（`.sx-iconbtn` 基准形），盒内图标仍 14px
8. **界面字号下限 14px**：一切界面文字最小 `calc(14px * var(--fz))`；唯一例外=代码内容面走 `--f-code`（缺省 12px）；字号上调后容器随之放大，已有省略的容器尺寸不动
9. **系统提示色四档**：异常=红 `--err`、警告=系统警示橘黄 `--warn`（禁改黄——警示效果是既有语言）、普通信息=默认黑白 `--fg`、成功=绿 `--ok`；行内提示与 toast 一律走这四个语义变量，禁自造色值（toast 用 `.sx-toast-ok/err/warn`）。文案配套：人性化一句话，不透露底层实现细节（steer/env/槽位等内部术语不出现在用户面）
10. **界面文案克制**：界面只保留操作与状态所必需的文字——控件名、当前值/状态、错误与风险、不可从界面推导的约束；与标题/控件名/当前状态重复的次要标签、说明行、辅助 hint 与描述性副标题不进入界面。判定以「删掉后用户是否失去可操作信息或误判后果」为准；空态引导、不可逆后果提示、可访问名与悬停提示按铁律 2/4 保留
