# 动态提示词槽位体系与 Agent 动态优化特性设计（含 AGENTS.md 产品对齐裁定并入）

- 日期：2026-12-14
- 状态：**已完结**（批一/批二交付：槽位机制七槽三级 timing/两级遮蔽/daemon 四端点/GUI PromptsPane/AGENTS.md 硬切，2026-12-15 主仓全量+真机实测定谳；批三与 B-P2 挂账迁 ROADMAP §5——2026-12-15 归档）
- 并入：原 `2026-12-14-agents-md-product-alignment-design.md`（AGENTS.md 化 / 技能命名空间 / 集合安装，设计已确认未实施）——本 spec 落盘同波删除原文件，其裁定全量收编于 §9，交集修正点见 §9.4
- 姊妹 spec：`2026-12-14-vendor-neutral-agent-rules-design.md`（仓库根 `AGENTS.md` 垫片，尚未落盘）——本 spec B-P0 的前置依赖，时序见 §1.2
- 范围：`src/harness/prompts/`（新增注册表）、`src/harness/prompts/memory.ts|learned.ts|summarizer 相关协调面`、`src/harness/sunshine-init.ts`、`src/harness/plan-flow.ts`、`src/harness/prompts/shared.ts`、`src/harness/context/`（index/loader/drift-detector）、`src/harness/agent-defs.ts`、`src/loop/nodes.ts` + `src/harness/reactor.ts`（Judge 证据接缝）、`src/catalog/`（prompts/watch）、`src/harness/security/chain.ts`、`src/serve/config-handlers.ts`、`gui/src/settings/`、`plugins/sunshinex/`（新增内置插件）、`src/config.ts`、`src/cli/commands/skills-install.ts`、语义键表、全量文档与测试

**零兼容原则（用户裁定，全设计统一口径）**：不做任何旧格式兼容——无双读、无迁移检测提示行、无过渡垫层；存量旧形态静默退役，破坏性更新按 §4 统一标识先例在提交信息与 MANUAL 登记。与并入裁定（原 spec 裁定 1）同源。

## 0. 关键裁定（2026-12-14 用户确认）

1. **范围 A**：统一总架构 spec，三批交付——①底座解耦、②动态自定义体系、③动态优化产品特性，用 ③ 端到端校验 ①② 的扩展能力。
2. **Harness 只做功能提供，规则约束是自定义项**：策略教条（拆解倾向/提问倾向/沉淀标准/计划结构等）一律不焊死在 TS 源码；Harness 只持协议外壳与物理机制。
3. **动态层落位**：两级目录遮蔽（`~/.sunshinex/prompts/<slot>.md` 全局 + `<root>/.sunshinex/prompts/<slot>.md` 项目遮蔽）；**文件在 = 已覆盖，删文件 = 恢复内置默认**；内置最优随程序内置分发，**绝不安装期预写** `~/.sunshinex/`（升级自动受益 + 目录零脏状态）。
4. **壳肉分离 + `mode: append | replace`**（frontmatter 声明，缺省 `append`）：协议外壳（`{{TOKEN}}` 注入区、反注入边界、`submit_*` 出牌契约）恒由 Harness 拼装，用户不可能改坏协议；`append` 保留原厂最优正文叠用户补充（随原厂升级跟进），`replace` 整段替换。
5. **默认即最优、自定义三通道**：不配置 = 开箱即原厂最优；设置页可视化改（含「基于默认改写」）；或「在会话中定制」让 Agent 反向问需求后代写落盘。
6. **呈现协议四行全局统一**（`FILE_PATH_LINE` / `IMAGE_PLACEMENT_LINE` / `ENTITY_REF_LINE` / `PHASE_SENTENCE_LINE`）：提示词层是唯一规范化输出契约、恒注入不按交互面分叉——会话转录是跨面共享产物（TUI/GUI 换面同开），统一编码是互相展示的前提；呈现差异归各渲染层消化（IM 通道自然降级纯文本）。提示词不感知渲染层。
7. **AGENTS.md 纯化**：指令文件只承载用户与项目偏好，系统行为策略彻底解耦——`## Compact Instructions` 机器消费标记整体退役（修正并入裁定的「标记保留」行，见 §4 / §9.4）。
8. **账本体检克制化**：卡壳/Token 体检 = 按需内置技能（`sunshinex:reflect`），Harness 底层零新增，**不做默认定时任务**（避免偷偷烧额度）。
9. **GUI 全走项目规范**：复用 `useRawEditor` + `sx-raw-card / sx-raw-editor / sx-save-bar / sx-toast` 形态与既有设置壳分组，`t()` 双语、`data-tip`（禁原生 `title`）、`--radius-*` / `--fz` / 四档语义色全走变量，不引入原生控件或平行样式。

## 1. 总览与交付分期

### 1.1 本 spec 三批

| 批 | 内容 | 交付物 |
|---|---|---|
| **批一** | 槽位机制 + 四个独立调用槽 + Compact Instructions 退役 | `prompts/` 注册表与解析单点、`memory-extraction` / `memory-consolidation` / `learned-distill` / `compaction` 四槽接线、§4 退役清单、四端接线（catalog / watch / 安全链 / daemon / GUI PromptsPane） |
| **批二** | 底座解耦 + 会话面槽 | `shared.ts` 策略教条迁出 → `sunx-strategy` 会话冻结槽、`plan-doc` 尾追槽、`init-guide` 槽、五处回声清理、四内建角色遮蔽化、`WAKE_MAX_CHAIN` 常量单点化 |
| **批三** | 动态优化产品特性 | 第六内置种子 `sunshinex:reflect`、内置 Sunx 反向采访建席模板、Judge 客观证据接缝（依赖 B-P1 内置插件在座） |

### 1.2 并入裁定三期（§9，原 spec 分期不变）与本 spec 的时序

```text
姊妹 spec P0（仓库根 AGENTS.md 垫片，vendor-neutral 线，尚未落盘）
  → B-P0（§9.1 产品 loader AGENTS.md 硬切，含语义键更名 + 仓库根垫片删除同波）
    → 批一（本 spec：loader/config 同面改造，B-P0 先行避免双重硬切）
    → 批二（依赖 B-P0 的 init-guide 目标文件名；shared.ts/agent-defs 面无硬依赖可提前并行）
  → B-P1（§9.2 命名空间 + 内置插件五种子；与 B-P0 无硬依赖）
    → 批三（依赖 B-P1 内置插件在座）
    → B-P2（§9.3 集合安装，依赖 B-P1 解析面）
```

**总不变量（回归锚）**：任何槽位无覆盖文件时，全链行为与提示词逐字节等同落盘前基线（golden 测试钉死）；并入各期同守各自已列验收。

## 2. 槽位注册表与解析单点

新叶模块 `src/harness/prompts/registry.ts`（零依赖叶，防环；B-P0 后指令文件名按 §9.1 为 AGENTS.md，本模块只消费 root 不涉指令文件）：

```ts
interface PromptSlotDef {
  id: string;                        // 'memory-extraction' | 'memory-consolidation' | 'learned-distill' | 'compaction' | 'sunx-strategy' | 'plan-doc' | 'init-guide'
  title: { en: string; zh: string }; // GUI 面板展示（t() 双语）
  timing: 'call-time' | 'chain-tail' | 'session-frozen';
  defaultBody: string;               // 内置最优策略正文（英文单语，随版本进化）
}
resolvePromptSlot(id, root): { body: string; source: 'builtin' | 'global-append' | 'global-replace' | 'project-append' | 'project-replace' }
```

- **落位**：`~/.sunshinex/prompts/<slot>.md`（全局）→ `<root>/.sunshinex/prompts/<slot>.md`（项目遮蔽）；文件名即槽位 id。
- **文件形态**：frontmatter 仅 `mode: append | replace`（缺省 `append`，非法值告警回退 append）+ 策略正文；解析复用 `parseFrontmatterKV` 词法单点。
- **合成规则**：协议外壳恒由 Harness 拼装；`append` = 原厂正文 + 用户正文尾随；`replace` = 仅用户正文。既有模板拆壳肉时正文原句序不动（golden 锚前提）。
- **容错**：坏档 / 读失败 / 非法 mode → warning（遥测面）+ 回退内置默认，永不炸运行（槽位消费面在运行链，取比 `listSunxTemplates` 更严口径：弹窗宁可少列，运行面宁可回退）。
- **语言豁免**：槽位正文属用户物料，与 charter 品性层同获「任意语言 verbatim」豁免（§14 机械校验白名单登记）；内置 `defaultBody` 恒英文。
- **确定性**：解析为纯读函数零副作用；call-time 槽每次调用现读（一次 fs read 成本可忽略），不缓存不守期。

## 3. 三类接线时点（零前缀击穿，§10 纪律全守）

| 时点 | 槽位 | 接线位置 | 生效时机 |
|---|---|---|---|
| **call-time** | memory-extraction / memory-consolidation / learned-distill / compaction / init-guide | 各自构造 prompt 的调用点内 `resolvePromptSlot` 实时解析（memory.ts 提取/整理、learned.ts、压缩协调面、sunshine-init goal 构造） | 保存即生效（下一次提取 / 压缩 / /init） |
| **chain-tail** | plan-doc | `plan-flow.ts` `PLAN_MODE_NOTE` 组装时解析，随 note 一次性入链；`exit_plan` 工具描述去模板化只留协议（编号步骤行契约保留） | 武装 plan 的下一 run |
| **session-frozen** | sunx-strategy | `ContextManager.rebuildSnapshot` 新段：位次 = **AGENTS.md 两层之后、实例 charter 之前**；每实例逐字节冻结 | 新会话 / 刷新点；会中改盘由 DriftDetector 尾追 |

session-frozen 细节：

- `CtxSnapshot.items` part 联合扩 `'strategy'`；`sig` 扩可选 `strategy` 字段（旧档缺省 `''` 零迁移，沿 agents/teams 先例——属快照形态演进非旧格式兼容）。
- DriftDetector 增第七基线（全局+项目 sunx-strategy 解析产物全文比对），变更尾追 `[strategy] changed…` 说明行（supersession 语义对齐 `[memory]` 行；`sigDiffNotices` 单点复用）。
- 位次在 charter 之前的理由：实例品性是用户对这一只 Sunx 的最终意志，自然压过通用策略。
- 不进 System#1 `stableSegmentOf`：稳定段保持跨全部 Sunx 实例逐字节同面；策略随实例/项目差异落 System#2 冻结快照（该段本就随 AGENTS.md 逐实例不同，零额外前缀损失）。

## 4. Compact Instructions 退役（修正并入裁定；删除即无痕）

- 删 `loader.ts` `extractCompactInstructions` 及全引用面（`ContextManager.compactInstructions` / `refreshCompactInstructions` / compaction 接线 / `config.ts` 相应解析 / 相关测试锚改写）。
- `compaction` 槽成为压缩偏好**唯一入口**；AGENTS.md 纯化为用户与项目偏好载体。
- 修正登记：并入裁定原表「压缩指令区标记与语义不变」一行按本节退役；`## Compact Instructions` / `## 压缩指令` 从 §14 机器消费区清单摘除。
- 不留兼容：既有用户文件中的该段落落为普通文本（无害零消费），MANUAL 迁移说明一节承载指引（文档指引不算运行时兼容）。

## 5. 底座解耦清单（批二细则）

1. **`shared.ts` 迁出**：`SUNX_DECOMPOSITION_LINE` / `SUNX_ASK_LINE` 移出 `SUNX_CHARTER_LINES`，正文成为 `sunx-strategy` 内置默认（合并重写为连贯策略段，原句语义保留）。
2. **`WAKE_MAX_CHAIN` 单点**：`~10` 上限常量收敛 `config/termination-config.ts`，`session/wake.ts` `WAKE_MAX_CHAIN_DEFAULT` 与 `SUNX_LOOP_LINE` 提示词行同源引用（harness 不反向 import session 层）；`SUNX_LOOP_LINE` 保留在章程（物理上限告知），数值消双源。
3. **保留不动**：`SESSION_RENEWAL_LINE`（一行轻提醒，2026-11-23 用户裁定「提一下即可」，迁出反增 standard 会话槽位复杂度）；呈现协议四行（裁定 6）；`SUNX_IDENTITY_LINE` / `SUNX_BRIEF_LINE` / `SUNX_WAKE_LINE` / `SUNX_WORKER_TAIL`（物理机制）。
4. **回声清理**：异步唤醒策略只留稳定段 `ASYNC_WAKE_POLICY_LINE` + 运行时回执 `wakeHintSuffix` 两处；`exec` / `spawn` / `dispatch_task` / `create_agent_team_task` 描述中回声句删除；「简报五要素」枚举清单从 6 处工具描述删减为「worker sees ONLY this brief」物理陈述（单点常量拼接，防措辞漂移）。
5. **`agent-defs.ts` 遮蔽化**：删内建保护行（现 `hasOwnProperty(ROLE_PRESETS)` 跳过），四预设角色降为链底兜底；层序 = 内建 → 全局目录 → 项目目录（就近遮蔽）；同名 `agent.md` 可覆盖或 `enabled: false` 停用。
6. **`todo_write` / `exit_plan` 描述瘦身**：只留输入输出契约（全量替换、title 跨轮归并、上限 50、编号步骤行协议）；工作法教条（「3 步以上才用」「仅一个 in_progress」等）删除——工作法归用户偏好与技能。

## 6. 内置动态资产（批三；形态按 §9.2 并入裁定）

- **内置技能 = 内置插件 `plugins/sunshinex/`**（`sunshinex:*` 命名空间，随 npm 包分发，GUI 插件面板可整组停用）：并入裁定五种子（`bro` / `sharpen` / `reframe` / `ketchup` / `interrogate`）+ 本 spec 新增第六种子：
  - `sunshinex:reflect`——按需账本体检：读 `runs/` 账本 + `toolUsage` 五桶 + 会话转录（`dataDirLine` 已开放审计路径，Harness 零新增），产出「槽位改写建议 / 技能沉淀候选 / 工具描述修正」清单，经用户确认后落盘（PUT /prompts 或技能目录，均在白名单内）。
- 全组原生享有命名空间解析、`disabledSkills` 两形态停用、GUI 技能面板展示（B-P1 机制零新增）；不进清单强推，按需 `/sunshinex-<id>` 软引用或 `skill` 工具调用。
- **内置 Sunx 模板**：`catalog/sunx.ts` 链底增 builtin 源（模板只喂创建弹窗、不进运行链，宽容口径沿用），首枚「反向采访建席」模板——一次只问一个问题 → 大白话复述目标与流程 → 问清数据源 / 验收 / 禁止事项 → 固化 charter 与首条 schedule 建议。
- **Judge 客观证据接缝**（唯一底座新能力，中性无策略）：`loop/nodes.ts` `judgeOne` 在 `agentReply` 之外增可选 `evidence` 输入（本轮 exec 命令与关键输出摘要，Reactor 步记录确定性派生）；Judge prompt 模板加一节 `Objective execution evidence (system-derived):`；严格度偏好不设槽，归 `sunx-strategy` 或技能承载。

## 7. 四端接线与 GUI

- **catalog**：`src/catalog/prompts.ts`（七槽 × 两级状态列举：`builtin / overridden(scope, mode)`，宽容读盘）；`watch.ts` `mapFilename` 增 `prompts` 资源 + 全局/项目两级 `prompts/` 子目录监听（写回环抑制与防抖沿用）。
- **安全链**：`chain.ts` `userConfigWhitelistAllowed` 白名单按 B-P0 更名后扩容：`skills/** / agents/** / teams/** / prompts/** / sunx/** / AGENTS.md`；`settings.json` 与应用档写保护不动（判界求值序零变化）。
- **daemon**：`config-handlers.ts` 增 `GET /prompts`（清单+状态）、`GET /prompts/<id>?scope=`（含 builtin 原文回显）、`PUT /prompts/<id>`（body：`mode` + `content`，原子写，写后 notify watcher `prompts` 键）、`DELETE /prompts/<id>`（删覆盖文件 = 恢复默认）。
- **GUI**：`settings-groups.ts` 「上下文与记忆」组新增 `PromptsPane`（紧邻全局规范项）：槽位列表带状态徽章（`内置默认 / 全局追加 / 全局替换 / 项目覆盖`）、全局⇄项目切换、「基于默认改写」预填（自动置 replace）、一键恢复默认；复用 `useRawEditor` + `sx-raw-card / sx-raw-editor / sx-save-bar / sx-toast` 形态、`t()` 双语、`data-tip`、圆角/字号/语义色全走变量（裁定 9）；`记忆` / `上下文与限额` 面板各留一行跳转链接。
- **在会话中定制**：`create-in-chat.ts` 增 `prompts` 类目示例提示词（Agent 反向问需求 → 经 PUT 落盘；钉全局作用域，与既有四类目同形）。

## 8. 测试与验收锚点

- **golden 逐字节锚**：无覆盖文件时四个 call-time 模板输出与基线逐字节相等；`sunx-strategy` 缺省注入时 sunx 会话快照 diff = 仅新增 strategy 段。
- **解析面**：append / replace / 坏档回退 / 项目遮蔽全局 / DELETE 恢复 / 非法 mode 告警，各 1–2 例。
- **前缀缓存回归**：call-time 槽改动不影响主链帧（`reactor.prefix.test` 全绿）；session-frozen 变更尾追用例（相邻帧逐字节不变、新内容只尾追，§10 强制项）；DriftDetector 第七基线「同一变更只告知一次」锚。
- **安全链**：`prompts/**` / `sunx/**` 白名单放行 + 越界拒（对齐 `chain.settings-protect.test` 形态）；AGENTS.md 更名后原 `SUNSHINE.md` 白名单字面量零残留（B-P0 验收同链）。
- **退役面**：`extractCompactInstructions` 全仓 grep 归零（历史存档除外）；压缩素材注入改走 compaction 槽的等价性测试。
- **回声面**：异步唤醒策略全仓字面量普查收敛两处（stable 段 + wakeHintSuffix）；五要素枚举 grep 归零。
- **GUI / daemon**：PromptsPane 组件测试 + 四端点测试（对齐 `daemon.test` 全局规范面板先例）；`create-in-chat` prompts 类目快照。
- **批三**：`sunshinex:reflect` 在清单可见可加载可停用（判别力锚：撤种子即红）；Judge 证据接缝——有 evidence 与无 evidence 两态 prompt 快照 + `submit_verdict` 契约不变锚。

## 9. 并入裁定：AGENTS.md 产品对齐与技能集合安装（原 `2026-12-14-agents-md-product-alignment-design.md` 全量收编）

> 原文件随本 spec 落盘删除。背景与逐面改造清单以原 spec 为准，此处收编全部裁定与分期；与本 spec 主线的修正点见 §9.4。

### 9.1 B-P0 · AGENTS.md 化（指令面硬切）

- 装载语义不变量保持：全局在前项目更近（`~/.sunshinex/AGENTS.md` → `<root>/AGENTS.md`）、`@import` 递归 4 层、远程通道化与每 run 重 warm 机制零变化（只换文件名）、缺失 = 合法态、漂移检测「缺文件不抛、消失尾追告知」。
- loader / `config.ts` 解析 / `sunshine-init.ts` / 漂移基线 / GUI 设置面全量改认 `AGENTS.md`；**零双读过渡、零迁移检测提示**（裁定 1；与本 spec 零兼容原则同源）。
- 语义键与槽更名：`globalSunshine` → `globalAgents`；`SUNSHINEX_GLOBAL_SUNSHINE` → `SUNSHINEX_GLOBAL_AGENTS`；`SEMANTIC_KEYS` 权威表同步，旧键旧槽零识别零迁移。
- 解析器与库导出面更名：`parseSunshinex` → `parseAgentsDoc`、`loadSunshinex` → `loadAgentsDoc`（零兼容旧名）。
- 全局指令兼容根（`~/.agents/AGENTS.md` 等）**不做**（业界无全局统一标准，Non-goals）。
- 验收：build / 全量 / selfcheck 绿；活文档 `SUNSHINE.md` 字面量 grep 归零（历史存档除外）；自宿主装载与 `/init` 生成实测；远程通道预热夹具验证。

### 9.2 B-P1 · 技能命名空间与内置 sunshinex:* 技能（2026-12-15 三次裁定：模型面业界主流前缀 + 用户面零前缀）

- **注册规则（改回业界主流，对齐 MCP `mcp__server__tool` 与 Claude Code/ZCode `plugin:skill`）**：插件与集合贡献技能以 `<集合名>:<目录id>` 全名注册（内置 → `sunshinex:<id>`）；扁平根技能保持扁平 id。模型面（skills 索引、`skill` 工具入参、模型调用与输出）恒用全名——**模型会输出带前缀的 id**（工具行随之自然呈「加载技能 sunshinex:bro」）。
- **用户面零前缀（裸名别名，ZCode 同款「also loadable as」）**：`skill` 工具与 `/软引用` 接受**两形**——全名精确命中；裸名 = 全链唯一时作别名命中（用户扁平技能精确名恒优先于别名解释）；多空间裸名撞名 → INVALID_ARG 报错**列出可选全名**（逃生指引，模型/用户补全名重试）。**用户在正文、输入框、弹层等一切交互面无需感知或书写前缀。**
- **同名共载全渲染（业界 picker 同款）**：跨空间同名不去重——弹层与设置页**全渲染**（不同全名 id 天然无冲突），用户按「空间名·描述」自选；选中即落全名。
- 目录形态：内置 `<repo>/plugins/sunshinex/skills/<id>/SKILL.md` → `sunshinex:<id>`（随 npm 包分发）；集合 `~/.sunshinex/plugins/<集合名>/skills/<id>/` → `<集合名>:<id>`（enabled 门禁 + 装载链尾既有机制）；其余根扁平不变。
- 内置插件 `plugins/sunshinex/`：manifestVersion 1 标准内置件（`id: "sunshinex"`，仅 skills 贡献、无 mcpServers、`defaultEnabled: true`；`package.json files` 收录随包分发）；种子五件（`bro` / `sharpen` / `reframe` / `ketchup` / `interrogate`，正文恒英文、思想对标 pstack MIT 谱系并注明出处、适配本仓工具面）。
- **GUI 命名空间呈现面（B-P1 验收单，2026-12-14 用户裁定 + 2026-12-15 三次修订）**：
  1. **工具行直显前缀**：`skill` 工具行 = 动词 + id 入参逐字直显——namespaced 技能加载行自动呈「加载技能 sunshinex:bro」，零 GUI 改动；验收锚 = 冒号不截断。
  2. **技能设置页按空间分组**：SkillsPane 对命名空间技能按空间分组头展示（如 `sunshinex N 个技能` / `superpowers N 个技能`，组头形态复用现行「项目 · xxx N 个技能」样式）；扁平技能保持既有来源分组不变。
  3. **输入框弹层（/ 与 +）**：一级条目显示裸名不加前缀；**同名全渲染不去重**（用户按空间自选）；说明行承载「空间名·描述」（空间名自 namespaced id 派生）；点击条目跳转 `<sourceRoot>/SKILL.md` 文件（`SkillManifest.sourceRoot` 已在座，接文件跳转机制）。
  4. **双冒号词法锚（渲染错误预防）**：正文芯片 mdlink 目标 `skill:sunshinex:bro`（首个冒号切 kind、其余整体作 id）与 `/sunshinex:bro` 行内软引用 word 正则放行冒号——两处各钉词法测试（换回旧解析即红）。
- 验收：全名清单可见 / `skill` 全名可加载 / `/sunshinex:bro` 软引用可触发；**裸名别名唯一命中 + 多空间撞名报错带全名清单（ZCode 同款锚）**；**弹层同名全渲染不去重（锚）**；停用插件全组退场零误伤（判别力锚）；双冒号词法两测试（锚）。

### 9.3 B-P2 · 集合安装 CLI

- `sunshinex skills install <git-url | owner/repo | local-dir> [--as <集合名>] [--force]`：集合模式（默认）= 多技能目录或带 `plugin.json` 的源整体落 `~/.sunshinex/plugins/<集合名>/`（名 = `--as` > 源 manifest id > 仓名；无 manifest 自动合成最小 plugin.json、`defaultEnabled: true`）；单体模式（源仅一技能）= 摊平拷全局 skills 根（现行为逐字节不变）。
- `skills remove <集合名>`（readback 确认归属防误删；`sunshinex` 内置 id 拒删）；`skills list` 增命名空间 id / 来源段 / 插件启用态。
- 兼容谱系：任何 Agent Skills 开放标准布局仓库即装；marketplace.json 注册表格式**不做**（Non-goals）。
- 验收：真装一轮全链证据在档（装 → 停 → 删）；单体模式回归零漂移；内置 id 拒删锚。

### 9.4 与本 spec 主线的交集与修正点

| 交集面 | 并入裁定 | 本 spec 修正 / 消费 |
|---|---|---|
| 压缩指令区 | 原裁定「`## Compact Instructions` 标记保留、载体随 AGENTS.md」 | **修正**：按本 spec §4 整体退役——AGENTS.md 纯化裁定优先，B-P0 落地时直接不含该标记 |
| 内置技能形态 | B-P1 内置插件 `sunshinex:*` | 本 spec 批三直接消费：第六种子 `sunshinex:reflect`、Sunx 采访模板随 B-P1 形态（本 spec 初稿「skills 链底 builtin 源」方案废弃） |
| 安全链白名单 | B-P0 将 `SUNSHINE.md` 白名单面更名 `AGENTS.md` | 本 spec 批一扩容 `prompts/**` + `sunx/**`（一次落位，不两次动 chain.ts） |
| `/init` | B-P0 改生成 AGENTS.md | 本 spec 批二 `init-guide` 槽只覆写 goal 策略层（L4/L5 写规范），任务落点与探索协议外壳归 Harness |
| 语义键 | `globalAgents` / `SUNSHINEX_GLOBAL_AGENTS` | 本 spec 全文按更名后口径书写 |

## 10. Non-goals

- 任何旧格式兼容：双读、迁移检测提示行、过渡垫层（MANUAL 文档指引除外——指引不算运行时兼容）。
- 交互面呈现协议分叉（裁定 6）——`outputStyle` 现有 'terminal' 增量分叉保留，不再扩面。
- Judge 严格度槽位——证据输入是中性接缝，严格度归 `sunx-strategy` / 技能。
- 默认定时账本体检——`sunshinex:reflect` 只按需触发。
- 标准会话（standard）策略槽——`sunx-strategy` 只进 sunx 会话；standard 面策略调教经 AGENTS.md 用户偏好与技能承载。
- 全局指令兼容根、marketplace.json、学习级技能命名空间化、技能项目级安装（沿 §9 原裁定）。
