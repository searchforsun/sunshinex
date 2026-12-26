# goal-mode · /goal 目标模式（命令气泡/顶栏芯片/目标页签/调整弹窗/重进持久化）

驱动器：`scripts/gui-verify/features/goal-mode.mjs`（本文与其同源镜像）。

## 是什么

/goal 目标模式的一批 GUI 实机验证（2026-12-27 用户反馈批）：新会话 /goal 命令用户气泡在场（复报
「新的会话无法显示目标的用户气泡」）、顶栏目标芯片（只图标+名称）、目标页签卡面（透明卡族/卡题恒
Goal 图标/卡头右侧 bg-dur+todo-card-time/迭代行环形数字徽标/结束钮方块图标/判据边框）、调整目标
弹窗版式（goal-adjust-dialog）、刷新后经侧栏重进会话的回灌（目标持久化）。

无 provider 场景：/goal 命令通道派发 → runLoop 首次 think 适配器即抛错 → finishGoal 收口 goal 帧——
命令气泡、命令三态行、目标卡（paused/failed 终态）全在错误路径上，不等也不依赖模型回复。

## 如何到达（用户 POV）

1. 启动 GUI 落欢迎页；输入框敲 `/goal ...`（daemon supported 清单内 → 命令通道派发）→ 点发送。
2. 命令用户气泡（.entry-user 含 /goal 原文）即显（daemon runCommand 起点即 pump user 行；实时帧/
   命令回显对账/快照播种三面任一落屏）。
3. 目标帧落账后顶栏出目标芯片（`.goal-top-chip`：运行中转圈/终态 Goal 旗靶+目标名恒隐现）→ 点击开
   目标页签（卡头=Goal 图标+状态+右侧 bg-dur/todo-card-time；迭代行=环形数字徽标+状态+耗时）。
4. 运行态目标卡头有暂停/结束/调整目标控制钮；调整目标开 `.modal-body.goal-adjust-dialog` 弹窗。
5. 刷新页面 → 落欢迎页（新会话无 journal 记空,boot 回放回落工作区）→ 侧栏展开 home 工作区区段 →
   点目标会话行重进 → 命令气泡与目标卡回灌（目标记录落会话 meta，快照 goals 权威面播种）。

## 怎么驱动

```bash
node scripts/gui-verify.mjs drive goal-mode
```

驱动步骤（镜像驱动器代码）：

1. 视口钉 1440×900；落欢迎页（不在则点 `new chat` 回去，可重入）。
2. `textarea[aria-label="welcome goal"]` 输入 `/goal gui-verify smoke goal: …`（原型 setter+input 事件）
   → 等发送钮可用 → 点击。
3. **等 `.entry-user` 含目标文本（30s）——新会话命令用户气泡（本特性核心断言一）**→ 截图
   `goal-bubble-new-session`。
4. 等顶栏 `.goal-top-chip` 在场（45s，goal 帧落账）→ 点击开目标页签 → 卡头断言（Goal 旗靶图标无转圈
   +`.bg-dur`+`.todo-card-time`）→ 迭代行徽标断言 → 截图 `goal-tab-cards`。
5. 控制钮在场（运行/暂停态）则点「调整目标」→ 弹窗断言（`.modal-body.goal-adjust-dialog`+textarea+
   primary 应用钮）→ 截图 `goal-adjust-dialog` → 取消点击走容错通道 → 收口轮询；终态卡无控制钮则记
   日志跳过。
6. **持久化阶段换新 CDP 会话**（Gotchas 见下）→ reload → 等重载就绪 → 侧栏展开 home 工作区（
   `.workspace-toggle`）→ 点 `li[data-session-row="1"]` 中含目标文本的会话行重进 → 等气泡回灌（快照
   播种）→ 等芯片回灌 → 点芯片开目标页签 → 等目标卡回灌（目标持久化，核心断言二）→ 截图
   `goal-persisted-reload`。

证据产物（`.audit/gui-verify/`）：`*-goal-mode-goal-bubble-new-session.png` / `-goal-tab-cards.png` /
`-goal-adjust-dialog.png`（运行/暂停态） / `-goal-persisted-reload.png`；PASS 声明=`drive goal-mode: PASS`。

## 陷阱（Gotchas）

- **长等待必须走驱动器自带 `pollFor`（Node 侧轮询），不能用 `_shared.waitNode` 等待超 30s 的面**：
  waitNode 是单条 `awaitPromise` 页内 IIFE，等待超 30s 撞上 lib.mjs send 硬编码 30s 超时（弹窗收口/
  重进回灌两处实测翻车）；pollFor 每轮独立短求值毫秒级返回。页签打开/卡在场等短等待（≤10s）仍可用
  waitNode。
- **持久化阶段换新 CDP 会话**（`connectCdp(inst.browserDebugPort)`）：弹窗 backdrop-filter 大面截图后
  旧会话队列反复 30s 级 stalls（并行新会话探针毫秒回=页面健康，卡的是旧会话队列态）；reload 与回灌
  断言全部走新会话，用完 `fresh.close()`。
- **刷新落回欢迎页是设计内形态**：欢迎页接力建的会话，openSession 时 journal 未铸（goal 首行才落）→
  `lastJournalId` 记空 → boot 回放回落工作区。重进走侧栏：展开 home 工作区区段（`.workspace-toggle`）
  → 点 `li[data-session-row="1"]` 会话行。直接 `location.reload` 断言气泡在场会 45s 超时假红。
- **goal 卡终态随 provider 面分叉**：隔离实例无 provider → run 秒败 → 目标卡=paused/failed 终态（无
  结束钮,弹窗断言走 Continue/Adjust 面）。挂真 provider 时卡转 running（含结束钮）——两态皆合法。
- **取消点击容错通道**：弹窗截图后的取消点击偶发求值超时（点击实际已派发）——`.catch` 吞掉后走收口
  轮询，不判失败。
- 顶栏芯片点击=开目标页签（openGoalTab 既有链）；目标数据面=会话 meta 的 goals（daemon
  ensureGoalsLoaded+syncGoalsMeta）+快照 goals 字段；页签顶部刷新钮（sessionSnapshot 权威面）同源。
