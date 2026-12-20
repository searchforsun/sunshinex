<div align="center">

# Sunshinex

**个人开发者的本机通用 AI Agent**

云端大模型负责推理 · 本地负责编排、执行、安全与记忆

以复杂编码长任务为核心场景，TUI / GUI / CLI 三面入口 + 手机远程可达，对标 Claude Code / OpenAI Codex

简体中文 · [English](README.en.md)

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.9-339933?logo=nodedotjs&logoColor=white)](docs/PLATFORM.md)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D6?logo=windows95&logoColor=white)](docs/PLATFORM.md)
[![Release](https://img.shields.io/badge/release-v1.1.0-blue)](https://github.com/searchforsun/sunshinex/releases/tag/v1.1.0)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](AGENTS.md)
[![Tests](https://img.shields.io/badge/tests-4800%2B%20passing-4c1)](AGENTS.md)

</div>

---

## 产品预览

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/gui-workspace.png" alt="Sunshinex 工作台" width="100%" />
      <p align="center"><b>工作台</b> — 远程项目（SSH）与本地混排；Markdown 表格 / 代码块完整渲染</p>
    </td>
    <td width="50%">
      <img src="docs/images/gui-sunx.png" alt="Sunx 编排会话" width="100%" />
      <p align="center"><b>Sunx 编排</b> — 任务分派给子智能体，完成后自动唤醒回报；产物库归档交付物</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/images/gui-remote-access.png" alt="手机远程访问" width="100%" />
      <p align="center"><b>手机远程访问</b> — 扫码直入手机版 GUI；飞书 / Telegram 通道同窗管理</p>
    </td>
    <td width="50%">
      <img src="docs/images/gui-settings-models.png" alt="设置 · 模型与供应商" width="100%" />
      <p align="center"><b>设置 · 模型与供应商</b> — 任意 OpenAI 协议兼容供应商、算力档位与思考强度</p>
    </td>
  </tr>
</table>

## 功能亮点

| 功能域 | 亮点 |
|:---|:---|
| **三面入口** | TUI / GUI / CLI 共用同一会话内核，会话互通 |
| **Sunx 编排** | 路由型编排：分派子智能体，完成自动唤醒；重启全舰自动回活跃 |
| **GUI 工作台** | 16 类页签 + VSCode 式目录树：对话、审查、终端、浏览器、产物库一体 |
| **手机远程访问** | 扫码直入手机版 GUI；自定义域名永久链接 |
| **远程工作区** | SSH 远程目录当本地用，远程机零网络监听 |
| **定时任务** | 到点自动派发；「每隔 N」周期；自然语言创建 |
| **IM 通道** | 飞书 / Telegram 机器人双向收发与远程命令 |
| **多 Agent 编排** | 任务板 + 审批门 + 长驻 teammate；崩溃可恢复 |
| **外置智能体** | 任务整派外部 coding CLI/ACP agent（Codex、Claude Code、OpenCode 等七家预置）；续跑与安装探测 |
| **长任务可靠** | 验收修正环 + 消息排队 + resume / rewind / fork；Worktree 隔离 |
| **生产级安全** | 权限三档 + 审批三态 + Landlock；隧道鉴权；SSH 指纹钉扎 |
| **记忆与知识库** | 三级记忆 + 学习技能沉淀 + 向量检索 + 联网工具 |
| **模型面** | 任意 OpenAI 协议兼容供应商；三档算力路由与七档思考强度；图片输入 |
| **开放扩展** | MCP + 技能多根遮蔽 + 插件治理 |
| **三平台** | Windows / macOS / Linux；4800+ 自动化测试守护 |

## 外置智能体

把本机已安装、已登录的外部 coding CLI / ACP agent 当作子智能体用：模型在 `spawn` 时通过 `external` 参数指定条目，整项任务即交给外部产品执行，Sunshinex 负责编排、生命周期与结果回写。

- **七家预置**：Codex、Claude Code、OpenCode、DeepSeek Harness、Antigravity、Grok Build、GLM Agent；内置 CLI / ACP 双传输与各家的命令、方言、登录提示，条目只需一行 `{ "id": "codex", "preset": "codex" }` 即可启用
- **全子智能体面可用**：`spawn` / `dispatch_task` / `schedule_task` / graph 节点 / 团队外置成员（agent 定义 `executor: external:<条目id>`）统一经 `ExternalAgentRunner` 派发
- **结论进上下文、流式进 UI**：外部进程只收自包含简报（零会话快照、零本仓工具面）；输出按方言实时翻译成子智能体卡片的 token 流，最终报告作为观察回写主链
- **生命周期复用**：并发限流、超时、父中断级联、后台两段式与插入让路与内置子智能体一致；`codex` / `claude-code` 支持 `spawn` 传 `resume` 续跑同一外部会话
- **配置与探测**：条目写在全局 `settings.json` 的 `externalAgents` 键（只读全局档，项目档声明本机命令不生效）；GUI 设置·外置智能体页支持七家一键添加、安装态探测（Test，失败态展示登录指引）与条目编辑

```json
{
  "externalAgents": [
    { "id": "codex", "preset": "codex" },
    { "id": "claude-work", "preset": "claude-code", "env": { "CLAUDE_CONFIG_DIR": "~/.claude-work" } }
  ]
}
```

同 preset 可配多个条目（多账号 / 多端点，靠 `id` 与 `description` 区分）；`env` 值支持 `~` 与 `$ENV:NAME` 引用（密钥不落盘，运行期派发时展开）。完整预置表与配置项见 [MANUAL](MANUAL.md)「外置智能体」专节。

## 架构

核心是**统一运行时主链**——五个环节按数据流串联成闭环，单一数据流、无旁路，每条设计验收可证伪：

```mermaid
graph LR
  C[1. Context<br/>统一上下文管线] --> L[2. Loop<br/>决策循环]
  L --> T[3. Tool<br/>统一动作面]
  T --> S[4. Safety<br/>统一安全链]
  S --> T
  T --> L
  L --> M[5. Memory<br/>统一记忆生命周期]
  M --> C
```

分层依赖：`graph → loop → harness → model / storage`；CLI / TUI / GUI 三面共用同一装配根，新能力三面同步获得。文件级结构详见 [AGENTS.md](AGENTS.md)。

## 安装

**GUI 桌面端**：到 [GitHub Releases](https://github.com/searchforsun/sunshinex/releases) 下载安装包（如 Windows x64 选 `sunshinex-<版本>-win-x64-setup.exe`），双击安装即可。

**TUI / CLI**（npm 全局安装，三选一）：

```bash
# ① GitHub Release 直装（推荐）
npm install -g https://github.com/searchforsun/sunshinex/releases/download/v1.1.0/sunshinex-agent-1.1.0.tgz

# ② npm registry
npm install -g sunshinex-agent

# ③ 本地打包安装（版本号随 package.json 走，以 pack 实际产物为准）
npm pack && npm install -g ./sunshinex-agent-<版本>.tgz
```

**源码运行**（开发者）：

```bash
git clone https://github.com/searchforsun/sunshinex.git && cd sunshinex
corepack enable && pnpm install
pnpm cli                       # 构建并启动交互式终端
```

## 快速开始

模型配置写进 `~/.sunshinex/settings.json`（任意 OpenAI 协议兼容供应商均可）：

```json
{
  "version": 1,
  "providers": [
    {
      "name": "<供应商名>",
      "baseUrl": "https://<端点>/v1",
      "models": [{ "model": "<模型名>" }],
      "apiKey": "sk-…"
    }
  ]
}
```

```bash
sunshinex                # 当前工作区进终端
sunshinex ../my-project  # 指定项目目录启动
sunshinex --mode=acceptEdits   # 权限模式（read-only / acceptEdits / full-access）
```

更多配置项、命令与快捷键见 [MANUAL](MANUAL.md)（CLI + TUI）与 [MANUAL-GUI](MANUAL-GUI.md)（桌面端/浏览器）。

## 文档导航

| 文档 | 内容 |
|------|------|
| `docs/GOAL.md` | 目标形态定稿（定位 / 北极星 / 非目标） |
| `docs/Arch-Plan.md` | 架构设计方案与分阶段规划 |
| `docs/PLATFORM.md` | 平台兼容性与部署条件（三平台矩阵） |
| `docs/ROADMAP.md` | 开发路线图 |
| `docs/PLUGIN-DEV.md` | 插件开发指南 |
| `docs/REMOTE-ACCESS-CUSTOM-DOMAIN.md` | 手机远程访问·自定义域名（Cloudflare 命名隧道）永久链接配置 |
| `docs/RELEASE-DEPLOY.md` | 测试分层 · 联调 · 桌面端部署与重装 · 发版链 |
| `docs/DEPS-LEDGER.md` | 依赖台账（收敛边界与回退预案） |
| `docs/GUI-STYLE.md` | 交互面构建规范 · 组件选型登记 · GUI 风格铁律十条 |
| `docs/REPO-MAP.md` | 仓库目录地图（全树逐目录职责） |
| `docs/VERIFY-GUI.md` | GUI 验证手册（gui-verify CLI + 功能地图） |
| `docs/REVIEW-PROTOCOL.md` | 对抗评审与盲测消融双协议（对抗评审四要件 · 盲测预注册与 promote/trim/reject） |
| `MANUAL.md` | 使用手册（CLI + TUI：命令、快捷键、权限模式、配置全表） |
| `MANUAL-GUI.md` | GUI 使用手册（桌面壳/浏览器） |
| `AGENTS.md` | AI 协作规范（目录主干树+全树指针 docs/REPO-MAP.md / 编码规范 / 架构约定） |
| `CLAUDE.md` | 一行垫片（@AGENTS.md；兼容仅认 CLAUDE.md 的环境） |
