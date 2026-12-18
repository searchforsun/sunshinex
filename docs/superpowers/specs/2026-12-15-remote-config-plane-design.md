# 远程工作区配置面设计（remote config plane）

- 日期：2026-12-15
- 状态：已裁定（用户 2026-12-15：「应该加上，不然各种远程的 skills AGENTS.md 项目下 .sunshinex/ 配置都应该读取吧」）
- 关联：2026-12-14-dynamic-prompt-slots-design.md（提示词槽位族）、2026-11-24 远程工作区 SSH spec（remote-route/通道）、AGENTS.md §3 serve/remote、§6 技能规范

## 1. 背景与问题

远程工作区（`ssh://` root）的会话由本地 harness 装配（backend-factory：工具经 SshBackend 落远端），
但**配置族读取全是本地 fs**：

- harness 装配读（`harness/config.ts` AGENTS.md / `skills.ts` / `teams.ts` / `agent-defs.ts` /
  `context/index.ts` / prompts registry `resolvePromptSlot`）——对 `ssh://` root 拼 `path.join` 读本地盘：
  远端档「存在但读不到」，远程会话的项目 AGENTS.md / 项目技能 / 团队 / 子智能体 / 提示词策略**静默缺席**；
- dashboard 端点（serve settings 族：prompts 四端点 / skills / agents-doc / teams / agents / settings-raw）——
  同样本地 fs，`ssh://` root 校验拒绝或误读本地路径：GUI 无法查看与编辑。

用户裁定：远程工作区的这族配置是一等公民——**可读、可编、会话生效**。

## 2. 方案裁定：configRoot 接缝 + 远端镜像（write-through）

### 2.1 configRoot 接缝（harness 层）

新增语义令牌 **configRoot**：配置族读取根，缺省 `= root`（本地路径行为逐字节不变）。

- `Harness` opts 增 `configRoot?: string`；装配单点透传 ContextManager / perception / skills /
  teams / agent-defs / prompts registry——全部装配读从「直接用 root」改为「用 `configRoot ?? root`」。
- 本地会话：configRoot 缺席 → 零变化（golden 回归锚）。
- 远程会话：daemon 装配前把远端配置族镜像到本地，`configRoot = 镜像目录`——装配读保持**同步本地 fs**
  （装配链全同步是既定架构约束，backend-factory 头注；不为远端读做异步化改造）。
- 工具执行面 / env 行 / 数据域行等**非配置面继续用 root**（远端路径）——读写两根分离。

### 2.2 远端镜像管理器（serve 层单点）

`serve/remote-config.ts`（新）：

- **镜像目录**：`projectsRoot()/<slug>/data/remote-mirror/`（随工作区数据域，归档域同命运；
  目录结构 = 远端根的投影：`AGENTS.md` + `.sunshinex/**`）。
- **pull**（全量拉）：`createSessionIn` / workspace 登记 / resume 装配前——远端
  `{AGENTS.md, .sunshinex/**}` 经 RemoteChannel（`sftpStat/sftpReaddir/sftpRead`）整树拉入镜像
  （判界一律 `remoteJoin/remoteWithin`，§3 远端禁本地 path API 契约延续）；远端缺席=镜像清空该档
  （缺席合法态）。断链：报错上屏不静默（镜像标 stale）。
- **write-through**：dashboard 族端点对 `ssh://` root 的写 = 先写远端（`sftpWrite`，含父目录逐级
  mkdir 语义）+ 成功后写镜像 + 既有 notify（config-changed 广播）不变；**远端写失败=整体失败**
  （镜像不先行，绝不出现「镜像新远端旧」）；DELETE = `sftpUnlink` 远端 + 镜像删除。
- **新鲜度（阶段二）**：session-changes 轮询已在量远端 mtime——`.sunshinex/**`/AGENTS.md 变更
  触发增量重拉 + config-changed 广播；阶段一新鲜度 = create/resume 拉取 + write-through。

### 2.3 daemon 端点（零远端逻辑）

settings 族端点不感知远端：新增 `resolveConfigRoot(root)` 单点——`isRemoteRoot(root)` → 镜像目录，
否则原样。prompts/skills/agents-doc/teams/agents/settings-raw 的 project 分支路径解析统一走该单点
（pull 在端点写前不强制——镜像由装配链/登记链维护；端点读镜像现值）。

### 2.4 GUI

- 提示词策略（及后续各资源页）作用域下拉恢复远程项目；远程 targetRoot 不再回落全局
  （撤 2026-12-15 滤除与回落——由 2.3 端点面兜住）。

## 3. 不变量

- 本地路径行为零变化（configRoot 缺席 golden 锚；端点本地分支逐字节不变）。
- 远端权威：镜像仅是读缓存，一切写以远端落定为准；写穿失败不落镜像。
- 判界/路径拼接走 remoteJoin/remoteWithin/posixDirname；远端禁本地 path API。
- 镜像目录归 daemon 管，不进用户手编面（AGENTS.md §7 运行时数据域口径）。

## 4. 分期

- **R1**（用户可见闭环）：configRoot 接缝（装配读五件切换）+ 镜像管理器（pull/write-through/
  unlink-through）+ prompts 四端点远端面 + GUI 撤滤除。验收：真 ssh 工作区——提示词策略可编、
  远程会话提示词策略生效、本地 golden 全绿。
- **R2**：settings-raw/mcp/plugins/skills/agents-doc/teams/agents 端点远端面 + 镜像新鲜度
  （session-changes mtime 轮询驱动增量重拉 + config-changed 广播）。
- **R3**：真机冒烟进 deploy-gui/远程 testkit 常规门。

## 5. 待实现登记

- AGENTS.md §3/§6 登记（远程配置面与 configRoot 口径）随 R1 落码同步。
- `create_scheduled_task`/定时任务落点（schedules）与记忆域（projects data 已本地）不在本面。
