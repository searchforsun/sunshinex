<div align="center">

# Sunshinex

**个人开发者的本机通用 AI Agent**

云端大模型负责推理 · 本地负责编排、执行、安全与记忆

以复杂编码长任务为核心场景，TUI / GUI / CLI 三面入口 + 手机远程可达，对标 Claude Code / OpenAI Codex

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.9-339933?logo=nodedotjs&logoColor=white)](docs/PLATFORM.md)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D6?logo=windows95&logoColor=white)](docs/PLATFORM.md)
[![Release](https://img.shields.io/badge/release-v1.0.0-blue)](https://github.com/searchforsun/sunshinex/releases/tag/v1.0.0)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](CLAUDE.md)
[![Tests](https://img.shields.io/badge/tests-4800%2B%20passing-4c1)](CLAUDE.md)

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
| **三面入口，同一引擎** | TUI 第一入口，对标 Claude Code（35 个斜杠命令；命令回执入档，rewind / resume 回放保真）<br>GUI 桌面端 / 浏览器双形态，对标 Codex 工作台<br>CLI 基础执行面——三面共用同一会话内核，会话互通 |
| **Sunx 编排会话与群组** | 路由型编排智能体：只拆解分派，不亲自执行<br>后台子任务完成自动唤醒接续；重启后全舰自动回活跃——中断恢复与自声明定时唤醒免点击自动执行<br>一 Sunx 一独立持久化域<br>侧栏 SUNX 分组（群组二级树）+ 看板总览<br>群聊页向多个 Sunx 群发任务（@成员 / @全体、引用芯片、命令透传）<br>成员间跨 Sunx 对等消息，带护栏：发送限流 · 循环检测 · 内容不向第三方泄露 |
| **GUI 工作台** | 16 类页签：对话 / Git 审查 / 任务 DAG / 子智能体列表与转录 / PTY 终端 / 内置浏览器 / 产物库 / 记忆 / 学习技能等<br>实体芯片：会话 / 群 / Sunx / 通道 / 子智能体 / 团队 / 任务 / 技能 / 命令等 12 类实体，输入框 / 气泡 / 队列一致插入、点击直达<br>内置浏览器支持元素拾取；输入框语音听写：浏览器实时听写 / 桌面录音转写（Win+H 系统听写优先，转写供应商与模型可配，缺省关）<br>左栏 VSCode 式目录树 + 全层级搜索，本地与远程目录可切换；每轮用量行含 token 速度与首字延迟 |
| **项目与工作区管理** | 统一「创建项目」弹窗：设备（此电脑 / 远程主机）、源文件夹选择、可留空取目录名、显示名别名<br>侧栏组头与项目下拉行菜单可重命名（只改显示名）<br>「移除工作区」二选：仅移除保留数据 / 移除并删除会话<br>删除项目有引用守卫：会话或通道绑定未清即拒并逐项列明 |
| **定时任务** | daemon 级调度，到点自动派发任务；落点三种：新建项目会话 / 指定已有会话或 Sunx / 发通道绑定聊天<br>周期「单位 + 每隔 N」：分钟级（含秒位）到月度（几号多选）；天 / 周 / 月带时分，周可多选星期<br>截止时间、停启开关、逐次执行记录；运行中到点任务排队不丢，停运 / 休眠唤醒后到期只补跑一次<br>会话内自然语言创建（`create_scheduled_task`，缺省发当前会话）；Sunx 与通道会话可自建 |
| **IM 通道接入** | 飞书 / Telegram 机器人，消息绑定会话双向收发<br>远程聊天命令 17 条（/new /stop /status /model 等），单聊群聊皆可<br>通道会话可选 Sunx 编排模式（带品性模板）；飞书侧自动权限自检 |
| **手机远程访问** | 一键开启临时安全隧道，长期令牌链接手机扫码直入 GUI<br>自定义域名绑定命名隧道=永久链接（见 docs/REMOTE-ACCESS-CUSTOM-DOMAIN.md）<br>单消费槽：新设备接管旧设备自动下线；链接可随时刷新/关闭<br>飞书扫码快速创建通道；弹窗实时显示手机连接态 |
| **远程工作区（SSH）** | 设置·远程主机登记 SSH 主机，项目目录可落远程（ssh://），远程项目与本地混排<br>连接池常驻 + 心跳自愈；首次连接 TOFU 指纹钉扎；Linux 目标缺 node 自动免 sudo 安装<br>命令与文件操作在远程机执行，远程机零网络监听；远程会话可显式切回本机读写（`exec` / `read` 的 `host:local`），审批按机器隔离<br>文件链接按机器打开；侧栏目录树本地 / 远程双档切换；详见 [MANUAL-GUI](MANUAL-GUI.md) |
| **多 Agent 编排** | 任务板：五态流转 + 依赖 + 审批门 + 裁决<br>长驻 teammate + 外部 CLI 执行体（如 claude code）+ 定向消息<br>kill -9 崩溃可恢复 |
| **长任务稳定可靠** | 验收修正环 + 消息排队（可编辑 / 重排 / 插队）<br>跨天 resume · rewind 回退 · fork 分叉<br>计划模式先规划后执行；Worktree 隔离并行任务 |
| **流畅与稳定** | 长会话流式合批 + 增量渲染，不随历史增长变慢<br>侧栏 / 设置 SWR 缓存秒开；静态资源异步 gzip<br>丢帧尾窗自愈与性能探针；WS 按焦点过滤、会话档头读缓存 |
| **生产级安全** | 权限三档：read-only / acceptEdits / full-access<br>审批三态（allow / deny / always）+ 破坏性命令底线拦截<br>Linux 下 Landlock 内核围栏<br>隧道强制鉴权 + 单消费槽；SSH 指纹钉扎；远程写 fail-closed；`cmd:` 链接仅整条锚定时执行 |
| **记忆与知识库** | 全局 / 项目 / 会话三级记忆注入；学习技能自动沉淀<br>知识库向量检索（kb_search）<br>webfetch / websearch 联网开箱即用 |
| **模型面** | 任意 OpenAI 协议兼容供应商；三档算力路由；思考强度七档自动降级<br>图片输入三面通用<br>checksum 门禁上下文压缩，超长会话不失真 |
| **开放扩展** | MCP 协议兼容（热载）<br>技能多根就近遮蔽，兼容 `.claude` / `.codex` / `.cursor` / `.agents` 既有资产<br>技能 / 命令实体链接：正文与输入框内 `skill:` / `cmd:` 可点击直达或执行<br>插件治理（内置 browser-use / computer-use 样例；browser-use 支持常驻登录档案与系统浏览器档） |
| **一份代码，三平台** | Windows / macOS / Linux 全平台支持<br>4800+ 自动化测试（主仓 3232 + GUI 1568，含真 daemon e2e）+ `selfcheck` 全链路自检守护 |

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

分层依赖：`graph → loop → harness → model / storage`；CLI / TUI / GUI 三面共用同一装配根，新能力三面同步获得。文件级结构详见 [CLAUDE.md](CLAUDE.md)。

## 安装

**GUI 桌面端**：到 [GitHub Releases](https://github.com/searchforsun/sunshinex/releases) 下载安装包（如 Windows x64 选 `sunshinex-<版本>-win-x64-setup.exe`），双击安装即可。

**TUI / CLI**（npm 全局安装，三选一）：

```bash
# ① GitHub Release 直装（推荐）
npm install -g https://github.com/searchforsun/sunshinex/releases/download/v1.0.0/sunshinex-agent-1.0.0.tgz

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
| `MANUAL.md` | 使用手册（CLI + TUI：命令、快捷键、权限模式、配置全表） |
| `MANUAL-GUI.md` | GUI 使用手册（桌面壳/浏览器） |
| `CLAUDE.md` | AI 协作规范（完整目录结构 / 编码规范 / 架构约定） |
