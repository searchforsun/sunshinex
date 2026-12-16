# chat-entity-chips · 会话流实体芯片引用

驱动器：无（可驱弱门控，驱动器延后落位——本页承载判定与人工准备路径）。

## 是什么

composer 的实体引用面板与插入芯片：`/` 技能面板、`$` agents、`#` teams、`@` 文件四类引用——面板插入
`⟦` 芯片 token 到输入框，实体账本落 `localStorage['sx-draft:welcome:entities']`（`:refs` 同族键），随
发送接力进会话流渲染成实体芯片。

## 如何到达（用户 POV）

1. 欢迎页 composer（或会话页 composer）内敲 `/` → 技能选择面板（name+description 清单）→ 选条目 →
   芯片 token 插入输入框；`$` / `#` 同法引 agents / teams 注册表。
2. 敲 `@` → 文件面板列当前工作区文件索引 → 选文件 → 文件芯片插入。
3. 发送后会话流中实体芯片渲染、点击可跳转对应实体面。

## 怎么驱动（门控说明与人工准备路径）

**状态：可驱（弱门控），延后**——判定已在隔离实例上实证，驱动器按 backlog 排期后续落位。

- **为何可驱**：芯片插入面的数据源是 live 目录（技能/命令/agents/teams catalog 经 daemon 连接拉取），
  不是既有会话数据；隔离实例可无模型建会话（welcome-composer 的 send 路径已实证）——skill-chip 路径
  全链（建会话 → composer 敲 `/` 选技能 → 断言 `⟦` 芯片 token 与 `sx-draft:welcome:entities` 账本）
  **无需真模型即可驱动**。
- **弱门控在哪**：唯一数据准备项在 `@file` 芯片——需要非空工作区文件索引，而隔离数据域默认锚是空
  scratch 目录。人工准备路径：预先把含文件的目录登记进隔离数据域（`.audit/gui-verify/data`）的 workspace
  注册表再 `up`（或临时以 `GUI_VERIFY_AUDIT_DIR` 指向预置域）。
- 驱动器落位时按总纲「新增驱动器流程」走：读源取锚（`gui/src/components/entity-ref.tsx` +
  WelcomeComposer 引用面板族）→ 写驱动 → 镜像本页 → 实跑三证。

## 陷阱（Gotchas）

- 延后 ≠ 不可驱：接缝已备好（锚面与 welcome-composer 同族——`textarea[aria-label="welcome goal"]` +
  `sx-draft:welcome:*` localStorage 键），后续落驱动器零额外门禁。
- `@file` 面在隔离域默认空 scratch 下为空列表——空列表本身是合法态，勿当成故障；验芯片插入须先做
  workspace 注册准备。
- 芯片账本键随 composer 草稿同槽族：清残留时三键一起清（`:entities` 漏清会污染下跑断言）。
