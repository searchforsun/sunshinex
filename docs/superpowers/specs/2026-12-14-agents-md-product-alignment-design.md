# 产品侧 AGENTS.md 化与 Agent Skills 业界协议对齐设计（SUNSHINE.md 退役 / 技能命名空间 / 集合安装 / 内置 sunshinex:* 技能）

- 日期：2026-12-14
- 状态：设计已确认（brainstorming 产出，待实施；姊妹 spec `2026-12-14-vendor-neutral-agent-rules-design.md` 裁定 6 剥离的产品侧工作，按 B-P0 → B-P1 → B-P2 分期）
- 范围：`src/harness/context/loader.ts`（指令装载）、`src/config.ts`（解析）、`src/harness/sunshine-init.ts`（/init）、`src/harness/skills.ts` + `src/cli/commands/skills-install.ts`（技能装载与安装）、`plugins/`（新增内置 sunshinex 技能插件）、语义键表、全量文档与测试
- 背景：业界指令文件已统一 `AGENTS.md`（跨工具事实标准），技能面已定型 Agent Skills 开放标准（`SKILL.md` + YAML frontmatter，Anthropic 发起、OpenAI Codex 官方采用并维护 skills 目录、Cursor/Gemini CLI 通用；集合安装走 plugin/marketplace 形态，插件技能以 `plugin-name:skill-name` 命名空间防冲突）。sunshinex 自定义的 `SUNSHINE.md` 文件名与扁平技能命名空间属「固步自封」面，本次全面对齐。
- 关键裁定（2026-12-14 用户确认）：
  1. **SUNSHINE.md 纯硬切零提示**：loader/解析/init/漂移基线全量移除 SUNSHINE.md 识别，改认 `AGENTS.md`（项目 `<root>/AGENTS.md`、全局 `~/.sunshinex/AGENTS.md`、/init 生成 AGENTS.md）；不做双读过渡、不做迁移检测提示行——存量档静默退役，破坏性更新按 §4 统一标识先例登记。
  2. **集合=插件，复用 plugins 链**：技能集合安装落 `~/.sunshinex/plugins/<集合名>/`（复用既有 plugin.json manifest、enabled 门禁与装载链尾），技能以 `<集合>:<技能>` 命名空间注册；裸 id 仍全局就近遮蔽，带前缀精确钉定。内置系统技能 = 仓内一个名为 `sunshinex` 的内置插件 → 天然 `sunshinex:bro` 形态，与社区 `plugin:skill` 规范完全同形，零新机制。
  3. **与本仓仓内基建（姊妹 spec）的时序**：姊妹 spec P0 先落仓库根 `AGENTS.md`（SUNSHINE.md 垫片期一行 `@AGENTS.md`）；本 spec B-P0 落产品 loader 后**同波删除**仓库根 `SUNSHINE.md`（migrate-callers-then-delete，一波清）。

---

## 1. 现状与改造面清单（逐点实证）

| 面 | 现状 | 改造后 |
|---|---|---|
| 项目指令 | `<root>/SUNSHINE.md`（loader.ts `projectSunshinePath`） | `<root>/AGENTS.md` |
| 全局指令 | `~/.sunshinex/SUNSHINE.md`（语义键 `globalSunshine` / 槽 `SUNSHINEX_GLOBAL_SUNSHINE` 覆盖） | `~/.sunshinex/AGENTS.md`（语义键与槽同步更名，见 §2.2） |
| /init 生成 | `sunshine-init.ts` 生成 `SUNSHINE.md` | 生成 `AGENTS.md`（goal 文本路径与 L2 表述同步） |
| 解析器 | `config.ts` `parseSunshinex`/`loadSunshinex`（库导出面） | 更名中性 API（§2.3），零兼容 |
| 漂移基线 | drift-detector 全局/项目 SUNSHINE 两基线 | 改 AGENTS.md 两基线；「消失=合法态」语义不变 |
| 远程工作区 | 远端 `<root>/SUNSHINE.md` 通道预热（POSIX 路径段） | 远端 `<root>/AGENTS.md`，通道机制零变化 |
| 压缩指令区 | `## Compact Instructions` / `## 压缩指令` 机器消费标记 | 标记与语义不变，载体文件随 AGENTS.md |
| 技能 id | 全扁平命名空间（五根 + user + learned + 插件链尾，同 id 就近遮蔽） | 插件/集合技能以 `<插件>:<技能>` 命名空间注册；其余保持扁平 |
| 集合安装 | `skills install` 只会摊平拷贝进全局 skills 根 | 集合模式：整仓落 `~/.sunshinex/plugins/<集合名>/`（§3.2） |
| 内置技能 | 无系统技能面 | 新增内置插件 `plugins/sunshinex/`（§3.3） |

## 2. B-P0 · AGENTS.md 化（指令面硬切）

### 2.1 装载语义（不变量保持）

- 分层顺序不变：全局在前、项目更近（`~/.sunshinex/AGENTS.md` → `<root>/AGENTS.md`）；`@import` 递归 4 层不变；远程通道化与预热机制零变化（只换文件名）；「文件缺失=合法态」语义不变；漂移检测「缺文件不抛、消失尾追告知」语义不变。
- `## Compact Instructions` 机器消费标记原样保留（§14 机器消费区口径；业界未定义同义区，自留标记不算固步）。
- 全局指令兼容根（`~/.agents/AGENTS.md` 等）**不做**——业界对全局指令文件无统一标准（各家工具各管各的），仅项目级是事实标准；登记 Non-goals。

### 2.2 语义键与环境槽更名（破坏性更新登记）

- `globalSunshine` → `globalAgents`；`SUNSHINEX_GLOBAL_SUNSHINE` → `SUNSHINEX_GLOBAL_AGENTS`；`SEMANTIC_KEYS` 权威表、settings 文档、装载链写槽、GUI 设置面同步。旧键旧槽**零识别零迁移**（裁定 1 硬切口径一致）。
- 破坏性更新在提交信息与 MANUAL 显式登记（对齐 §4 统一标识 2026-12-08 先例形态）。

### 2.3 解析器与库导出面更名

- `config.ts`：`parseSunshinex` → `parseAgentsDoc`、`loadSunshinex` → `loadAgentsDoc`（中性命名，零兼容旧名；`src/index.ts` 导出面同步）。
- `sunshine-init.ts`：目标路径 `<root>/AGENTS.md`；L1/L2 goal 文本同步（「Every turn reads this file into the agent context」表述保留，只换文件名）；七层结构与其余措辞不动。
- 仓内自宿主同波收口：仓库根 `SUNSHINE.md` 垫片删除（姊妹 spec P0 已落 `AGENTS.md` 权威源）；活文档全量 `SUNSHINE.md` 字面量清洗（`docs/superpowers/` 存档除外）；`TECH-DEBT.md` 账本一 A 类检查点同步。

### 2.4 B-P0 验收

1. `pnpm build` + 全量 `pnpm test` + selfcheck 绿；loader/config/init/skills/catalog 各面测试改锚后全绿。
2. 活文档正文 `SUNSHINE.md` 字面量 grep 归零（历史存档除外）；`SEMANTIC_KEYS` 旧键零残留。
3. 自宿主实测：sunshinex 会话在本仓正确装载 `AGENTS.md`（快照内容与垫片期语义等价）；`/init` 在测试夹具生成 `AGENTS.md`。
4. 远程工作区通道预热对远端 `AGENTS.md` 生效（测试夹具级验证）。

## 3. B-P1 · 技能命名空间与内置 sunshinex:* 技能

### 3.1 命名空间注册与解析

- **注册规则**：插件与集合贡献的技能 id = `<插件id>:<目录id>`；五根/user/learned 保持扁平 `<id>`（社区互认根装的就是扁平技能，不该被本仓前缀污染）。
- **解析规则**：`skill` 工具、`/skill-id` 软引用、`disabledSkills` 语义键三面同构——带前缀=精确钉定；裸 id=全链唯一时直接命中，撞名时按既有就近遮蔽序裁决（project > user > learned > plugin 链序），清单展示一律带完整命名空间 id 防歧义。
- 遮蔽语义微调：插件技能从「扁平参与链尾遮蔽」改为「命名空间隔离」——扁平 id 不再与插件 id 冲突（`bro` 与 `sunshinex:bro` 可并存，裸 `bro` 只命中扁平面），消除集合安装对用户手写技能的静默覆盖。

### 3.2 目录形态总览

```text
内置:    <repo>/plugins/sunshinex/skills/<id>/SKILL.md          → sunshinex:<id>（随 npm 包分发）
集合:    ~/.sunshinex/plugins/<集合名>/skills/<id>/SKILL.md      → <集合名>:<id>（enabled 门禁+装载链尾，既有机制）
用户原生: ~/.sunshinex/skills/<id>/SKILL.md                      → <id>（扁平；SUNSHINEX_USER_SKILLS_DIR 覆盖不变）
兼容根:  ~/.agents|.claude|.codex|.cursor/skills/<id>/           → <id>（扁平，社区互认，2026-11-13 裁定不动）
项目:    <root>/.sunshinex|.agents|.claude|.codex|.cursor/skills/<id>/SKILL.md → <id>（扁平）
学习级:  <dataDir>/skills/<id>/SKILL.md                          → <id>（扁平，机器沉淀不进命名空间）
```

### 3.3 内置插件 `plugins/sunshinex/`

- 形态：manifestVersion 1 的标准内置插件（`id: "sunshinex"`，仅 `skills` 贡献、无 mcpServers、`defaultEnabled: true`）；进 `package.json files` 随包分发；GUI 插件面板自然出卡、可停用（停用即 `sunshinex:*` 全组不进清单，既有插件停用机制零新增）。
- 种子技能五件（正文自写、恒英文，思想对标 pstack MIT 谱系并注明出处，适配 sunshinex 工具面）：
  - `sunshinex:bro`——最后一条消息去黑话大白话复述
  - `sunshinex:sharpen`——任务加深不扩围（专家会做什么/原料/方法/外部验收），重写 prompt 不执行
  - `sunshinex:reframe`——从项目文件反推 8–12 个专家术语+邻域类比，重写描述
  - `sunshinex:ketchup`——增量执行摘要+全部待决项独立可拍板（含证据/推荐/风险）
  - `sunshinex:interrogate`——对抗评审：隔离 worktree 破坏性审查，只留跑出复现命令的发现
- 插件技能在 GUI 技能面板的展示/停用面随命名空间 id 同步（catalog 三断言换回即红锚随批更新）。

### 3.4 B-P1 验收

1. `sunshinex:bro` 等 id 在清单可见、`skill` 工具可加载、`/sunshinex-bro` 软引用可触发（软引用词法对 `<插件>:<技能>` 形态的映射规则实现时定版并登记 §6 技能规范）。
2. 停用 `sunshinex` 插件 → 全组退场、其余技能零影响（判别力锚：换回扁平注册即红）。
3. 裸 id/带前缀/撞名三态解析用例全绿；`disabledSkills` 两形态停用均生效。

## 4. B-P2 · 集合安装 CLI（业界协议对齐）

### 4.1 安装协议

- `sunshinex skills install <git-url | owner/repo | local-dir> [--as <集合名>] [--force]`：
  - **集合模式**（默认，对齐社区「装一个仓库=装一组技能」习惯）：源内扫描到多个技能目录（任意深度，标准 SKILL.md 形态）或源带 `plugin.json` → 整体落 `~/.sunshinex/plugins/<集合名>/`（名字 = `--as` > 源 manifest id > 仓库名）；源无 manifest 时**自动合成**最小 plugin.json（id/name/version/description + `skills:["skills"]` + `defaultEnabled: true`——用户显式安装的集合默认启用）。
  - **单体模式**（保留既有语义）：源只有一个技能目录 → 摊平拷进全局 skills 根（现行为逐字节不变，零漂移）。
- 兼容谱系：任何按 Agent Skills 开放标准布局的仓库即装（`anthropics/skills`、`openai/skills` 官方目录、任意个人技能仓）；**不做** marketplace.json 注册表格式解析（Claude 插件市场私有格式，登记 Non-goals，后续按需另批）。
- 重复安装：同集合名缺省跳过、`--force` 覆盖（既有 installSkillsFromDir 语义同形）；manifest 合成遵守「示例中立」（不绑定单一来源仓库）。

### 4.2 配套命令

- `sunshinex skills remove <集合名>`：删除该集合目录（readback 确认归属后才删，防误删内置插件——`sunshinex` 内置 id 拒删）。
- `sunshinex skills list`：清单增列命名空间 id、来源段（built-in/collection/user/learned/project）、插件启用态。

### 4.3 B-P2 验收

1. 真装一轮：任一社区技能仓集合安装 → 清单出 `<集合>:<技能>` 全组 → 停用插件 → 全组退场 → remove 清目录，全链证据在档。
2. 单体模式回归零漂移（既有 skills-install 测试全绿）；`sunshinex` 内置 id remove 拒删（判别力锚）。

## 5. 分期交付与依赖

| 期 | 内容 | 依赖 |
|---|---|---|
| B-P0 | §2 全部（指令面硬切 + 语义键更名 + 仓库根垫片删除同波） | 姊妹 spec P0 已落仓库根 `AGENTS.md` |
| B-P1 | §3 全部（命名空间 + 内置插件五件种子） | B-P0 无硬依赖，可并行；建议随 B-P0 后落 |
| B-P2 | §4 全部（集合安装 + remove + list） | B-P1 命名空间解析面 |

- 每期独立 PR、全量门禁过链；与并行 WIP 在途面零触碰。
- 风险与对策：①硬切静默失联（用户自担，裁定 1 明示）——MANUAL 迁移说明一节承载（文档指引不算运行时提示，不违零提示）；②命名空间词法与既有 `/skill-id` 软引用、entity 引用的冲突——实现时以词法测试钉死并登记 §6；③集合名撞内置插件 id——安装期拒绝（`sunshinex` 保留 id）。

## 6. 明确不做（Non-goals）

- 全局指令兼容根（`~/.agents/AGENTS.md` 等）——业界无全局统一标准，仅项目级是事实标准。
- marketplace.json 注册表格式——Claude 插件市场私有格式，后续按需另批。
- 学习级技能命名空间化——机器沉淀保持扁平。
- 双读过渡与迁移提示——裁定 1 纯硬切。
- 技能项目级安装——安装目标维持全局根。
