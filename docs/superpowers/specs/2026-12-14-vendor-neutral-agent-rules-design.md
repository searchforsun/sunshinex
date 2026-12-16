# 厂商中立 Agent 规则层与实证验证基建改造设计（AGENTS.md 统一 / arch-check 门禁 / GUI 验证杠杆 / 对抗评审与消融评测）

- 日期：2026-12-14
- 状态：设计已确认（brainstorming 产出，待实施；用户裁定 A1+A2+A3 写入单份总 spec，按 P0 → P1 → P2 分期独立实施与验收）。**2026-12-16 复核基线**：§2.1 拓扑迁移与产品侧 loader AGENTS.md 化已由并行线 `2026-12-14-dynamic-prompt-slots`（批一/批二）先行落地——P0 剩余面=§2.2 瘦身外迁 + §2.3 arch-check + §2.4 锚点表
- 范围：根级指令文件拓扑（`CLAUDE.md` → `AGENTS.md` 统一）、`docs/` 参考文档外迁三件、`scripts/arch-check.mjs` 机械门禁、`scripts/gui-verify.mjs` 验证 CLI + 功能地图、`docs/REVIEW-PROTOCOL.md` + `scripts/eval-run.mjs` 消融增补
- 背景：土豆姐（Lauren Tan / @poteto）pstack 方法论对标分析（纠错倒金字塔、no-prose 规则瘦身、create-verification-skill、interrogate 实证对抗评审、盲测消融 eval、Build the Lever）结合本仓实盘审计得出的三线改造；产品能力线（技能包 / Sunx AI 员工体验 / judge 实证化）不在本 spec，另行立项
- 关键裁定（2026-12-14 用户确认）：
  1. **总览单份 spec**：A1+A2+A3 全收，按 P0/P1/P2 分期交付，每期独立 PR 独立验收。
  2. **A1 外迁落点 = `docs/` 参考文档**：低频长段落外迁，`AGENTS.md` 留单行指针；不做 skills、不保留单文件全量。
  3. **A2 零新增依赖**：统一 CLI 走原生 CDP（复用既有 `ws`），端到端跑通后按「删除即无痕」清退 9 个一次性 `cdp-*.mjs`。
  4. **A3 厂商中立分发**：本仓开发纪律不落 `.sunshinex/skills/`（那是 sunshinex 产品用户的能力面）——机械纪律进脚本门禁、判断性纪律进规则层最小行、流程细节进 `docs/` 按需文档。
  5. **指令拓扑单一源**：`AGENTS.md` 是唯一权威「工作说明书」；`CLAUDE.md` 退化为一行垫片 `@AGENTS.md`；`SUNSHINE.md` 首行直指 `AGENTS.md`。禁止任何双实体规则文件。

---

## 1. 背景与实盘审计

### 1.1 现状痛点（逐条实证）

> **2026-12-16 复核注**：痛点 1（指令覆盖断裂）已随并行线 AGENTS.md 硬切解决；痛点 2 数值反弹——AGENTS.md 现 45,660B（并行线新增槽位/目录条目后较审计时 +1,139B），§2.2 瘦身外迁仍待实施且紧迫性上升；痛点 3–5 原样成立。

1. **指令层覆盖断裂**：仓库根不存在 `AGENTS.md`、`.claude/`、`.cursor/`、`.codex/`、`.agents/`（实测 2026-12-14）。规则注入只覆盖两类会话——Claude Code（读 `CLAUDE.md`）与 sunshinex 自身（`SUNSHINE.md` 首行 `@CLAUDE.md`）；ZCode / Codex / Cursor 等其余 agent 在本仓为**零规则注入**（ZCode 会话不会自动加载 `CLAUDE.md`，实测）。
2. **常驻上下文成本**：`CLAUDE.md` 现 322 行 / 44,521 字节，经 `SUNSHINE.md` 全量进每个会话冻结段；其中 §2 桌面部署与发版、§5 依赖台账大表、§12 九条 GUI 风格铁律均属低频参考信息，对非 GUI / 非发版会话是纯 token 税。
3. **机械纪律靠人工**：`docs/TECH-DEBT.md` Q 类分层反向边全靠增量自审轮人工扫描（批七实录自曝漏检 tui 方向随行补登）；§4 ID 单点、§10 动态源、§13 spawn 约束、§12 GUI 铁律均无统一静态守卫（现有 `prompt-language.test.ts` 等单点护卫之外存在空缺面）。
4. **验证杠杆缺失**：`scripts/` 现存 9 个一次性 CDP 探测脚本（`cdp-collapse-geom / cdp-divider / cdp-flap / cdp-gear / cdp-probe / cdp-scan / cdp-trace / cdp-trace2 / cdp-trace3`），探测原语（起 daemon、探活、几何采样、截图）各自复制，无任何 agent 可冷启动复用的验证面与功能地图。
5. **评测闭环缺口**：`src/eval/tasks.ts` 六任务偏短小确定性操作（O4 实验已证短任务面对提示词策略差异中性）；提示词/规则改动无消融验证手段；对抗评审（发现须附复现命令、跑不出证据即丢弃）无流程规范。

### 1.2 方法论对标（pstack）与本仓已同频面

**采纳的对标物**：纠错倒金字塔（架构 > 类型/Lint > 测试 > 文档，人工 review 垫底）、`/correct` 的「规则↔执行体」对照表、`/no-prose` 的「可机检即转代码、剩余 prose 盲测消融」、`/create-verification-skill` 的 Launch/Doctor/Drive/Evidence/Cleanup 五段 + 用户视角 features 地图、`/interrogate` 的「只留跑出证据的发现」、`Build the Lever`（一次性脚本收编为可复用 CLI）、盲测消融 eval 协议。

**已同频、不重做**：最小改动纪律（`.sunshinex/skills/ponytail` + §9 禁补丁）、clean worker 纯上下文（`SUNX_BRIEF_LINE`）、前缀缓存三段式（实测 41.1%→97.9%，超越对标物）、learned 价值门控、`eval/tasks.ts` 脚本权威验盘。

**明确不照搬**：①多厂商模型按角色混排进主链（违反 §10 前缀缓存第一要义与用户级模型恒定裁定；多模型只允许出现在隔离子调用）；②废除 Plan 模式（本机直触文件系统 + SSH 远程主机，`plan-flow.ts` 是审批安全阀）；③24 条 principle 常驻注入稳定段（保持 `shared.ts` 克制）。

---

## 2. P0 · 指令层重构（A1）

### 2.1 文件拓扑（一次迁移 + 全仓引用清洗）

> **2026-12-16 复核注：本节已由并行线落地**（AGENTS.md 45,660B 权威源、CLAUDE.md 11B 垫片 `@AGENTS.md`、SUNSHINE.md 整文件退役、`sunshine-init.ts`→`agents-init.ts`、语义键 `globalAgents`/`SUNSHINEX_GLOBAL_AGENTS`、活文档引用清洗；§2.5 验收第 4 项随之由并行线覆盖）——P0 不再包含本节工作，下文保留为设计记录与对照。

```text
AGENTS.md     ← 唯一权威工作说明书（git mv 自 CLAUDE.md，内容随之完成 §2.2 瘦身）
CLAUDE.md     ← 一行垫片：@AGENTS.md（零实体内容；兼容仅认 CLAUDE.md 的环境）
SUNSHINE.md   ← 首行 @CLAUDE.md 改为 @AGENTS.md（产品装载链少一跳）
```

- 引用清洗：活文档（README / MANUAL / docs 顶层）与代码注释中 `CLAUDE.md §N` 引用全量改指 `AGENTS.md §N`，grep 驱动清单化收口；`docs/superpowers/` 历史存档与带日期过程文档不改（TECH-DEBT 通用原则）。
- 产品 loader 核证：`src/harness/context/loader.ts` 的 `@import` 递归深度 4，`SUNSHINE.md → AGENTS.md` 一跳合规；§6 技能五根（`.sunshinex > .agents > .claude > .codex > .cursor`）是技能装载语义，与指令文件拓扑无关，本次不动。
- `CLAUDE.md` 垫片必须存在：删除会破坏旧版 Claude Code 与用户既有习惯；垫片零实体内容，无双源漂移风险。

### 2.2 瘦身与外迁（绑定门：≤210 行 / ≤33,000B；2026-12-16 两次修正）

> 目标修正一：原 ~110–130 行 / ~18–20KB 低估了保留段的结构性下限——§10 前缀缓存全文保留（~3KB / ~28 行）与新增 §15 锚点表（~1.8KB / ~18 行）不可压缩；再往下只能外迁 §10，超出本 P0 保留段裁定。
> 目标修正二（实施期实测）：Tasks 1–4 落地后实测 179 行（§12 编号 stub 与段间空行 46 行属结构性存在，计划期 149 行估算未计）；行数是代理指标，真实成本=字节——**字节门 ≤33,000B 为绑定门，行数门重校准 ≤210**（预期终态 ~200 行 / ~22KB，较初始 45.7KB / 322 行净砍过半）。

| 段落 | 去向 |
|---|---|
| §2 完整命令表 / 桌面部署与重装 / 发版 | `docs/RELEASE-DEPLOY.md` |
| §5 依赖台账大表（依赖/用途/回退三列） | `docs/DEPS-LEDGER.md`（依赖准入规则本体留主文件） |
| §12 交互面构建规范全部（含九条 GUI 风格铁律） | `docs/GUI-STYLE.md` |
| §3 目录树 | 主文件压缩为主干分层 + 指针（外迁文档内保留全树） |

**「复述代码」型 prose 指针化**（/no-prose 第 2 步——机械可派生面不留双份，2026-12-16 增补）：

| 段落 | 真值所在 | 处置 |
|---|---|---|
| §5 主链工具面清单（~2,000B 逐工具枚举） | `selfcheck tools:` 行 + `tools/builtin.ts` 装配（主文件自称「全量清单唯一登记处」） | 压缩为单行指针；正文只留判断性规则（新增工具=前缀断点须论证、参数声明化、原始工具面复用）；内嵌限流三闸等裁定叙事按 M/O 类剪至提交信息 |
| §6 技能装载优先级链 | `skills.ts` `PROJECT_SKILL_ROOTS_ASC`/`USER_SKILL_ROOTS_ASC` 常量单点 | 压缩为单行指针 + 回退语义一句 |
| §4 统一随机标识方言枚举 | `src/ids.ts` 代码即真值 | 压缩为「一切 id 走 `newId(prefix)`，禁散写」一句 + 前缀全表归 arch-check R2 报错信息自带 |

- 外迁是**搬家不是删减**：内容逐字迁出，原位置留单行指针（如「GUI 构建规范与风格铁律详见 docs/GUI-STYLE.md」）。
- 主文件保留段：§1 概览（压缩）、§4 架构约定、§5 编码规范核心（工具面纪律 / 参数声明化 / 依赖准入 / 核心契约零兼容）、§9 修改纪律、§10 前缀缓存（全文）、§11 长任务取向、§13 平台兼容（压缩）、§14 语言规范、新增纪律行（§4.1，可随 P0 先落）与「规则↔守卫锚点表」（§2.4）。

### 2.3 `scripts/arch-check.mjs` 机械门禁

定位：零依赖（node 内置面）；可独立执行（`node scripts/arch-check.mjs`，退出码判过，对齐 `shell:smoke` 先例）；经一个薄测试文件挂进 `pnpm test` 链。

规则清单（**只补空缺，不与既有单测建双份守卫**——已被 `prompt-language.test.ts` / `icon-min.test.ts` 等锁定的规则不复制）：

| # | 规则 | 判定方式 | 报错形态 |
|---|---|---|---|
| R1 | 分层反向边（TECH-DEBT Q 类机械化） | import 图静态扫描：`serve/harness/session/loop/graph/model` → `tui` 禁；`tui↔cli` 互引禁；目录级双向引用禁 | 报反向边文件对 + 允许方向 |
| R2 | ID 方言（§4 统一随机标识） | 字面量扫描 `Math.random().toString(36)` / `randomBytes` 拼 id / `Date.now` 拼 id | 指明 `newId(prefix)`（src/ids.ts） |
| R3 | 提示词面动态源（§10） | `src/harness/prompts/`、`src/harness/context/` 目录扫描 `new Date` / `Math.random` / `toISOString` | 指明「动态值由消费点调用时注入」 |
| R4 | spawn 约束（§13） | `spawn(` 调用点 `shell: true` 与 args 数组并用 | 指明 `spawn(ComSpec, ['/c', ...])` 单点 |
| R5 | GUI 铁律可静态子集（§12） | 原生 `title=` 非无障碍滥用、style 硬编码色值绕过语义变量 | 指明 `data-tip` / `--err/--warn/--fg/--ok` |

- 判别力锚：每条规则配「换回旧写法即红」的夹具演示（L 类测试判别力纪律同形），进测试断言。
- 例外机制：行内短标注 `arch-check-allow(<规则>): <理由>`；脚本校验标注必须带理由（无理由标注视为违规），防无豁免纪律腐化。
- 只扫高置信字面量级模式，不做 AST 全量分析（控制误报面；误报即修扫描器，不修规则）。
- 在途 WIP 协同：落地当轮若 R5 撞并行在途面（如 `app.css` / `ProvidersPane.tsx`），按 shortcut 先例登记带升级条件的例外，WIP 落库后清例外；扫描器本身全仓运行。

### 2.4 「规则 ↔ 守卫锚点」对照表

`AGENTS.md` 新增一节：一行一规则，三列（规则 / 锚点=脚本或测试名 / 无法机检原因）。此表是 §2.3 与既有单测的统一索引：改规则先看锚点、加守卫先登记本表；某条规则一旦被脚本或测试锁死，正文删除重复 prose 只留表行。

### 2.5 P0 验收

1. `pnpm build` + 全量 `pnpm test` + `pnpm selfcheck` 绿（arch-check 及判别力锚在链内）。
2. 活文档正文 `CLAUDE.md` 字面量 grep 归零（`docs/superpowers/` 存档除外）。
3. 外迁三件内容与原段落逐字对账（搬家零删减）。
4. ~~`SUNSHINE.md → AGENTS.md` 装载链实测~~（2026-12-16 复核退役：随并行线 AGENTS.md 硬切一并完成，由并行线验收覆盖）。

---

## 3. P1 · GUI 验证杠杆化（A2）

### 3.1 `scripts/gui-verify.mjs` 验证 CLI

零新依赖：复用既有 `ws` 依赖走原生 CDP（daemon HTTP 面已暴露端口，GUI 页面经 CDP 驱动）。五段结构对齐 create-verification-skill 范式：

| 子命令 | 职责 |
|---|---|
| `up` | 构建/复用 dist-gui 产物 + 起 serve daemon + 等待 ready（日志行/端口探活判可用，非仅进程应答）；单实例自我归属登记 |
| `doctor` | 只读探活：进程 / 端口归属 / 构建产物新鲜度；「是否值得驱动」一问一答 |
| `drive <feature>` | 按 `docs/verify-gui/features/<feature>.md` 的脚本化步骤驱动真实用户路径（稳定 selector：`data-tip` / 语义 class，禁坐标定位） |
| `shot <name>` | CDP 截图 + 可选几何/状态采样，证据落 `.audit/gui-verify/<时间戳>/` |
| `down` | 只清理本次 `up` 自起的实例（按登记归属，禁按进程名误杀）；**证据永不清理** |

- 约束：纯 HTTP+CDP，不碰 PTY（win32 conpty 已知约束）；Git Bash 下注意 MSYS 路径转换；一切输出退出码判过。
- 门禁定位：**手动门**（起真 daemon 属重量级，对齐 `eval-run.mjs` / `e2e-real.mjs` 先例），不强制进 `pnpm test`；`AGENTS.md` 留单行指针使任何 agent 可发现。

### 3.2 功能地图：`docs/VERIFY-GUI.md` + `docs/verify-gui/features/`

种子七个 feature，每文件四节（用户视角）：是什么 / 如何到达（用户 POV）/ 用 gui-verify 怎么驱动 / 陷阱（Gotchas）。

```text
docs/VERIFY-GUI.md                    # 总纲：启动方式、证据规范、地图索引
docs/verify-gui/features/
  welcome-composer.md                 # 发送编排域（use-welcome-send 八态）
  chat-entity-chips.md                # 会话流实体芯片引用
  sunx-fleet-groups.md                # Sunx 舰队与群聊
  task-dag.md                         # 团队编排图
  settings-providers.md               # 设置/Providers 面板
  remote-ssh.md                       # 远程工作区
  browser-tabs.md                     # 内嵌浏览器标签
```

- 地图是**常维护的验证真值源**：只驱动单一入口的证明在地图列出其他路径时视为不完整；永不为了通过而弱化驱动路径（失败如实入 Gotchas）。

### 3.3 旧脚本收编与清退

- 9 个 `cdp-*.mjs` 的有价值探测逻辑逐条迁入 CLI 原语或对应 feature 文档（逐字对照清单随 PR）。
- 至少一个 feature 全链跑通（up→doctor→drive→shot→down，截图在档）后才执行删除；删除后全仓 grep 零引用（删除即无痕，git 历史留证）。

### 3.4 P1 验收

1. 任一 feature 端到端证据在档（命令序列 + 截图 + 退出码）。
2. 9 个旧脚本删除，引用归零；`pnpm build` + 全量 + selfcheck 绿。
3. `AGENTS.md` 指针 + `docs/VERIFY-GUI.md` 可让冷启动 agent（未见过本仓）按文档独立完成一次验证。

---

## 4. P2 · 对抗评审与消融评测（A3）

### 4.1 判断性纪律最小行（进 `AGENTS.md`，可随 P0 先落）

约 6 行，只收**判断性、无法机检**的纪律（机检面已归 §2.3）：

1. 动手前用大白话复述目标与最小改动面，复述错即纠（一消息成本换一轮错误实现）。
2. 验收 = 运行真产物证据（命令输出 / 截图 / 前后数值）；「编译过」「测试绿」不构成行为证据。
3. 同一问题 2–3 轮未解：停下写出共同前提，直接实验检验前提（Attack the Premise，§9 同形升格）。
4. 对抗评审发现必须附可复现命令与输出；跑不出证据的担忧、风格挑刺一律丢弃。
5. 纠错优先级：改架构/数据结构 > 类型/Lint（报错指明替代写法）> 行为测试 > 文字规则；能机检的不写 prose。
6. 新增规则先查「规则↔守卫锚点表」：有锚点的规则改锚点，无锚点的规则同步考虑能否立锚。

### 4.2 `docs/REVIEW-PROTOCOL.md`

两份协议，供任何 agent 按需读取：

- **对抗评审协议**：范围=分支 diff（merge-base 起）；对抗者在隔离 worktree 各自尝试破坏；发现四要件（标题/精确命令/实际输出/意图要求输出），缺运行证据即弃；「无发现」合法；同一根因合并。
- **盲测消融协议**：变体目录命名脱敏（项目形命名，禁 eval/test 字样入候选可见面）；同任务同模型 cell 对照；每 cell k≥2 replicate（报离散度）；transcript **实读**审计（确认真读了变体文件，防自报）；预注册淘汰门槛后再跑；判定输出= promote / trim / reject。

### 4.3 `scripts/eval-run.mjs` 消融增补

- 新参数：`--variant <dir>`（指向携带替换版 `AGENTS.md`/提示词产物的沙箱工作区）与 `--replicate <n>`（同 cell 重复跑）；缺省行为零漂移（不带参数=现行为逐字节不变）。
- 输出：双臂/多臂对照汇总表（任务×变体×replicate 完成率、干预数、tokens）。
- `bench.test.ts` wiring 断言扩展至新参数解析面；零新依赖。

### 4.4 P2 验收

1. 首次实跑在档：任一提示词/规则变体 vs 基线，双臂 replicate 报告 + 预注册门槛 + 判定结论。
2. `eval-run.mjs` 缺省路径回归零漂移（既有 wiring 用例全绿）。

---

## 5. 分期交付与依赖关系

| 期 | 内容 | 依赖 |
|---|---|---|
| P0 | §2 剩余面（瘦身外迁 + 指针化 + arch-check + 锚点表；§4.1 纪律行提前落）——拓扑迁移已由并行线落地 | 无 |
| P1 | §3 全部（gui-verify + 功能地图 + 旧脚本清退） | P0 的 `AGENTS.md` 指针位 |
| P2 | §4 全部（REVIEW-PROTOCOL + eval-run 增补） | P0 的纪律行与锚点表 |
| P3 | 注释裁定史瘦身批次（§5.1，独立清偿轮或随 TECH-DEBT 债务批次） | 锚点表（判定口径引用） |

### 5.1 注释裁定史瘦身批次（P3，2026-12-16 立项）

src 非测试代码注释 13,919 行 / 占比 21.3%，其中**含日期裁定叙事 902 行、分布 151 文件**（Top：`serve/daemon.ts` 87、`harness/index.ts` 42、`serve/session.ts` 41、`session-lifecycle.ts` 37、`subagent.ts` 27、`session-handlers.ts` 23、`tools/builtin.ts` 20）。性质=TECH-DEBT 账本一 O 类存量（「Task N / 终审 finding N」式任务史、「2026-MM-DD 用户裁定」式决策史、同一 why 多调用点重复），从未集中清偿，且每会话被 agent 读取模仿。

批次口径：逐条判定——留一行机制性 why（自解释检验：删掉后有人会误改才留）；任务史与决策史剪除，完整证据归提交历史与台账登记；多行块收敛为「一句话 why + 边界清单」。判别力锚=全量 `pnpm test` + selfcheck 绿 + 功能零变化 + 日期裁定注释行数归零（豁免清单逐条带理由）。不混入 P0，独立批次执行。

- 每期独立 PR、独立验收、全量门禁（build + test + selfcheck）过链；与并行 WIP 在途面零触碰。
- 风险与对策：①引用清洗面大——grep 驱动清单化收口；②瘦身信息丢失——外迁零删减 + 锚点表保可发现性；③arch-check 误报——判别力锚 + 例外表 + 高置信字面量级模式；④消融沙箱隔离——变体经临时目录注入，产品缺省零改动。

## 6. 明确不做（Non-goals）

- 开发纪律不落 `.sunshinex/skills/`（产品用户技能包属线 B，另行立项）。
- 不做多厂商模型混排主链、不设模型自调通道（§10 既有裁定不动）。
- 不做 24-principles 常驻注入；`shared.ts` 稳定段保持克制。
- 不废除 Plan 模式与安全链审批。
- 全程零新增 npm 依赖。
