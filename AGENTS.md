# AGENTS.md

本文件是 Sunshinex 项目的 AI 协作规范，供智能体与开发者共同遵守。
它是项目的「工作说明书」，优先于模型默认行为；冲突时以本文件为准。

## 1. 项目概览

- 名称：Sunshinex —— 个人开发者的本机通用 AI Agent
- 范式：Harness / Loop / Graph 三层嵌套
- 技术栈：TypeScript（strict）+ Node.js（≥22.12），CommonJS 模块
- 分工：云端推理，本地负责编排、执行、安全与记忆
- 交互面：TUI（对标 Claude Code）与 GUI（对标 Codex 工作台，Electron 壳 + 浏览器双形态）均已交付——构建规范与风格铁律见 docs/agents/GUI-STYLE.md

## 2. 常用命令

```bash
pnpm install    # 安装依赖（pnpm 版本由 packageManager 钉定；store 固定仓内 .pnpm-store）
pnpm build      # 清空并编译 TS 到 dist/（clean-dist → tsc -p tsconfig.json → bundle-remote-server 出远程 server 束 dist-remote/）
pnpm start      # 运行入口（node dist/cli/index.js）
pnpm cli        # CLI 执行面（内置自动构建，自动装载 settings.json）
pnpm selfcheck  # 编译并运行全链路自检（dist 可启动性；shell/isolation 决议上屏）
pnpm gui:build  # 构建 GUI 前端产物 dist-gui/
pnpm test       # 主仓全量单测（清空编译 dist/ → node --test；测试数据钉仓内 .data-test）
pnpm arch-check # 机械纪律门禁 R1–R6（判别力锚挂 pnpm test 链）
```

测试分层 / GUI 全量与 e2e / 桌面壳 / 真实模型 e2e / 长任务基准集 / 联调（serve 端口与 HTTP posture）/ 桌面端部署与重装 / 发版链：唯一登记 `docs/agents/RELEASE-DEPLOY.md`。GUI 验证手动门（gui-verify：up/doctor/drive/shot/down）唯一登记 `docs/VERIFY-GUI.md`。

## 3. 目录结构

```text
src/                 # 主仓 TS 源：cli/ 入口面 · tui/ 呈现面 · harness/ 底座（prompts/context/tools/memory/security/skills/mcp/subagent/external-agents） · loop·graph/ 编排 · session/ 内核 · serve/ GUI daemon（channels/remote/schedules/expose） · model·storage·taskboard·delegation·eval
gui/                 # 浏览器 GUI 前端（React 18 + Vite 工作区包；直接 import 主仓 TS 源保类型同源）
shell/               # Electron 桌面壳工作区包（托盘/全局快捷键/无边框窗控/NSIS 打包；与主仓零编译期耦合）
plugins/             # 插件工作区根（内置插件 plugin.json + schema 校验；用户级根 ~/.sunshinex/plugins/；指南 docs/PLUGIN-DEV.md）
.sunshinex/          # 项目级目录：skills/（技能，五根兼容见 §6）· teams/ · agents/ · prompts/（提示词槽位覆盖，两级遮蔽）
AGENTS.md            # 项目指令文件（/init 生成与维护）
CLAUDE.md            # 一行垫片（@AGENTS.md——兼容仅认 CLAUDE.md 的环境）
```

完整目录树（逐目录职责注记）唯一登记 `docs/agents/REPO-MAP.md`。

## 4. 架构约定

- 分层依赖方向：graph → loop → harness → model / storage
- Graph 节点可嵌入 Loop 子流程，二者都运行在 Harness 底座之上
- 技能与子智能体经「目录约定」加载，第三方工具经 MCP 接入（登记于项目/全局 mcp.json，项目遮蔽全局）；插件 = MCP server 与技能的可开关治理单元（docs/PLUGIN-DEV.md）
- 错误通道分域：工具与安全域返回 `Result`；引擎在节点边界 `catch` 转节点状态与 `reply`——两通道不得跨域混用
- 运行时装配收敛于 `src/runtime.ts`，交互面只做参数解析与呈现
- **统一随机标识（2026-12-08 用户裁定）**：一切随机生成的 id 一律走 `src/ids.ts` 单点——`newId(prefix)` 产出 `前缀_UUIDv4`，`randomUuid()` 取裸 v4；**禁止**新代码散写 `Math.random()`/`randomBytes`/`Date.now` 拼接式 id（凭据类与 slug 名字类例外；排序走时间戳列、归属走 meta）。实体前缀方言全表唯一登记于 `src/ids.ts`（`newId` 文档注）；散写由 `scripts/arch-check.mjs` R2 拦截

## 5. 编码规范

- TypeScript strict，禁止无理由 any；一文件一职责；IO 集中在 adapter/store；测试与被测模块同目录（`*.test.ts`，统一 `pnpm test`）；新增共享类型登记 `src/types.ts`；改动后跑 `pnpm selfcheck`
- **主链工具面**：全量清单唯一登记处 = 装配期一次性登记 + `pnpm selfcheck` 的 `tools :` 行同源上屏（builtin / 另册 / Sunx face / Sunx 对等 / 团队八件套 / 插件 `mcp__<server>__<tool>` 前缀各面的注册条件与降级语义以装配代码为准，正文不复述）。新增工具即一次全量前缀断点（§10）——须论证并经用户裁决；原始操作能靠既有原子工具+既有参数完成的一律不新增专属工具
- **工具参数声明化**：每工具必须 JSON Schema 声明 `parameters`（function calling strict 口径——`additionalProperties` 显式闭合、可选项 null 联合进 `required`；自由入参属例外须显式登记宽松点），无 schema 不得入清单
- **依赖引入**：优先 node: 内置；引入第三方须解决真实问题、维护活跃、类型完善、许可证与依赖面可控；登记 `package.json` + docs/agents/DEPS-LEDGER.md 标注，跑全量 build/test。已引入依赖的收敛边界与回退预案唯一登记 `docs/agents/DEPS-LEDGER.md`

- **核心契约零兼容**：模型核心契约不支持即换模型/端点，禁止提示词层兼容适配。允许的容错仅两类：①wire 层差异（闭集形态+确定归一+未知可判定回退）；②运行时自愈与增强降级（反应式压缩、effort 探测降级）。判据：需要预测「模型下一步输出什么」的补丁一律不做

## 6. 技能规范

- 标准形态 `{根}/skills/{id}/SKILL.md`（SKILL.md 优先、skill.md 兜底），frontmatter name/description/version+正文。**装载面仅限标准形态**——`rules/*.mdc`、裸 `AGENTS.md`、`commands/*.md` 均不装载
- 装载优先级（右遮左，id 撞名就近遮蔽；resolve 仅 SKILL_NOT_FOUND 逐级回退、SKILL_PARAM_MISSING 就近不回退）：项目五根 `.sunshinex > .agents > .claude > .codex > .cursor` > 全局 `~/.sunshinex/skills/`（`SUNSHINEX_USER_SKILLS_DIR` 覆盖）> 学习级 > 插件链尾——根清单常量单点见 `src/harness/skills.ts`（`PROJECT_SKILL_ROOTS_ASC` / `USER_SKILL_ROOTS_ASC`），不在正文重复
- 插件技能：插件技能注册为 `<插件id>:<技能id>` 全名（插件 id 前缀）；裸名沿链解析，唯一别名自动命中、跨插件撞名报 INVALID_ARG 列全名——解析单点 `parseSkillRef`（`src/harness/skills.ts`）。内置插件 `plugins/sunshinex/`（缺省启用，二十四种子技能）、`plugins/browser-use/` 与 `plugins/computer-use/`（缺省关闭）；安装包/npm 首启把三插件播种到 `~/.sunshinex/plugins/<插件id>/`；`sunshinex skills install <源> [--as <插件id>]` 插件安装落 `~/.sunshinex/plugins/<插件id>/`，`sunshinex skills remove <插件id>` 卸载

- 发现与加载（渐进披露）：name+description 清单由 `formatSkillsIndex` 注入会话冻结段，模型经 `skill` 工具按 id 加载正文。用户入口 = `/skill-id` 软引用与 `/skill` 选择卡；命令面仅内置命令
- 技能启停：settings 语义键 `disabledSkills`（槽 `SUNSHINEX_DISABLED_SKILLS`）按 id 停用装载，停用条目不进清单注入（GUI 技能面板开关落点）
- 智能体团队：`.sunshinex/teams/{id}/team.md`（frontmatter name/description/members/lead/enabled，正文=章程），成员按 id 引用 agents 注册表；两级落位=项目级遮蔽全局 `~/.sunshinex/teams/`；清单进冻结快照，`#team-id` 软引用经 `load_agent_teams` 加载章程，实例化走八件套（受 `agentTeams` 门禁）；`$agent-id` 软引用经 `load_subagent` 出卡、spawn 委派

## 7. 提交与验证

- 提交前必须过 `pnpm build`（tsc strict 零报错）；涉加载/解析逻辑补示例物料并 selfcheck
- 运行时数据统一落盘 `~/.sunshinex/projects/<工作区>/data`（`SUNSHINEX_PROJECTS_DIR` 重定向；工作区保持干净）。sunx 编排会话独立持久化域 `~/.sunshinex/sunx/<journalId>/data`（出生即铸档，域容器随语义键 `sunxDir`）。`SUNSHINEX_DATA_DIR`（整目录直指）为开发与测试专用重定向口，留在 env 面不进 settings 语义键表
- **SUNSHINEX_* 环境槽是语义键的运行时载体**（`SEMANTIC_KEYS` 为全仓唯一权威；装载链按「显式 env > 语义键落槽」写槽）：运行面读槽属契约消费，槽是装载链输出端而非第二配置面

## 8. 信息对齐与执行准则

- 信息充分：直接执行，不重复追问
- 缺失关键信息：最多提 3 个关键问题；不影响推进时明确假设、先做探索版再收敛
- 主动指出更优替代与取舍，不盲从原方案；共同未知转最小实验验证（控制单一变量、明确成功/失败信号）

## 9. 代码与文档修改纪律

- 禁止补丁式修改：追溯根因重构，禁临时 if/开关变量/复制粘贴兜底；同一 bug 反复 2–3 轮即质疑架构与提示词
- 代码自解释；注释只写业务规则与决策背景，不复述逻辑
- 无残渣：清死代码、未用 import/字段、注释掉的代码；上新删旧不留悬空引用
- **删除即无痕**：删一个概念即清出全部引用面（文档/代码/注释/配置/分支），正文零存在史——完整证据只留提交历史与规格存档
- **正向表述**：规则以「现行是什么、做什么」承载，反向限定仅作边界短标注
- **命令是底层实现，GUI 只是渲染层**：命令执行与状态变更全在 daemon/命令通道层，GUI 不发旁路、不拦截、不替代语义，仅在命令成功后同步渲染态。回执 i18n 归属见 §14

### 实证验收纪律（判断性规则，无法机检面）

1. 动手前用大白话复述目标与最小改动面；复述有误即纠——一消息成本换一轮错误实现。
2. 验收 = 运行真产物的证据（命令输出 / 截图 / 前后数值）；「编译过」「测试绿」不构成行为证据。
3. 同一问题 2–3 轮未解：写出共同前提并直接实验检验前提，再写下一个修复。
4. 对抗评审发现必须附可复现命令与实际输出；跑不出证据的担忧与风格挑刺一律丢弃。
5. 纠错优先级：改架构/数据结构 > 类型/Lint（报错指明替代写法）> 行为测试 > 文字规则；能机检的不写 prose。
6. 新增规则先查 §15 指向的 `docs/agents/RULE-ANCHORS.md` 锚点表：有锚点改锚点，无锚点同步评估能否立锚。

## 10. 前缀缓存：产品第一要义（Prompt Caching）

推理成本与时延核心指标：相邻请求 token 前缀命中率最大化——系统提示与工具清单整场冻结、对话只尾部追加、历史仅在压缩点重写。上下文模型=**单一基座 + fork**：主任务、plan 步骤、loop 修正轮走主链追加，graph 节点与子智能体走主链 fork，任何相邻帧差异只允许出现在尾部。

- **核心不变量**：模型上下文只由 `buildMessages` 派生（稳定段单点 `stableSegmentOf`，各层禁自行拼提示词）；前置段字节冻结（禁时间戳/随机/时变字段，工具清单按名排序）；系统提示三段分流（不变→稳定段、会变→链尾 `env` 行、只说一次→普通行）；会话链只增不改（压缩是唯一合法重写点）；动态改动一律尾追（AGENTS.md/技能清单/记忆索引变更与过期冲突），快照只在既有刷新点重建；用户级会话参数不进提示词、模型无自调通道、系统不自动换档；渲染期剪枝只随轮边界前移。
- **改动强制**：提示词组装面改附「相邻帧前缀稳定」用例，跨层附「主链↔fork 首帧严格前缀连续」，动态面会中变更附「相邻帧逐字节不变、新内容只以尾追行出现」；新增进上下文的装配面/提示词产出面全仓审计动态源零泄漏；跑 `pnpm build` + 全量 + selfcheck。
- 完整上下文模型、三段注入面、剪枝与验证细则唯一登记 `docs/agents/PREFIX-CACHE.md`；任何新能力先回答「落在提示词哪个位置、击穿多长前缀」。

## 11. 长任务设计取向

任务由完成判定驱动，非保守步数/超时中断驱动。**缺省放宽原则**：超时/轮次/步数/预算缺省按「真实长任务」量级取值——模型调用 600s、命令 1800s、输出缓冲 32MB、Reactor 400 步（`SUNSHINEX_MAX_STEPS`）、修正环 200 轮/12h（`SUNSHINEX_MAX_LOOP_ITERATIONS`）、全链 1000 节点步/2M tokens/24h（`SUNSHINEX_MAX_GRAPH_NODES`）；主链与子智能体 token 硬顶缺省**不设**（`SUNSHINEX_MAX_TOKENS`/`SUNSHINEX_SUBAGENT_TOKEN_CAP` 显式注入才生效；子智能体硬顶不继承父级）；墙钟为失控保底不进 settings 常规面。宁可放宽缺省，不靠保守中断制造假失败。

**放宽不等于无界**：预算记账、错误局部化、fail-bounded 全保留——上限是安全网非期望路径。

**新增参数**：缺省按长任务场景论证；测试可用显式小值构造边界，不得因测试便利反推缩水产品缺省；**各层缺省同量级一致——单层缩水即整链瓶颈**（入口/模板层显式覆盖值视同产品缺省同等论证）。调整任一处须同步评估其余层级（task_wait 阻塞到终态缺省 1800s 占工具执行槽等敏感点）。

## 12. 交互面构建规范（TUI / GUI）

构建规范、组件选型登记与 GUI 风格铁律十条唯一登记 `docs/agents/GUI-STYLE.md`；交互面只做参数解析与呈现，共用 `src/runtime.ts` 装配根，只消费 SessionEvents 与 asker 契约。

## 13. 平台兼容性目标

「一份代码、三平台可部署」：Windows / macOS / Linux（Node ≥ 22.12）；命令执行以 POSIX sh 为基线，Windows 经 Git Bash 原生支持。机制细节、平台差异与例外清单唯一登记 `docs/agents/PLATFORM.md`，新增平台相关行为在 `docs/agents/PLATFORM.md` 登记差异与结论。

- 路径一律 `path.join/resolve/relative`，子树包含走 `isWithin`（`src/paths.ts`）；命令执行收敛 `ProcessSandbox` 单点（平台分支仅该文件，例外见 `docs/agents/PLATFORM.md`）；pnpm scripts 零 shell 语法依赖（仅 `&&`）；glob 与产物统一 `/`
- 子进程统一 `spawn(ComSpec, ['/c', cmd, ...])`，禁 `shell: true` 与 `args` 并用；测试命令对 shell 中立（shell 语义用例集中 `security/sandbox.test.ts`）；CI 矩阵 ubuntu+windows × Node 22/24（fail-fast: false）、`.gitattributes`+`.editorconfig` 管 LF 契约
- 隔离四态 `landlock | seatbelt | container | host`（auto 探测、selfcheck 上屏、`SUNSHINEX_SANDBOX=off` 一键关）；Windows 执行面恒 host + ask 兜底，WSL2/Docker 探测仅作引导提示；macOS Seatbelt 与 Linux Landlock 按平台落地
- 网络出口策略 opt-in 缺省关（`networkPolicy` 语义键，off 时零代理变量注入）；本地过滤代理恒听回环 `127.0.0.1:0`；强制力如实分级（macOS enforced，Linux/Windows advisory），selfcheck `net-policy :` 上屏

## 14. 语言规范：外观双语、提示词恒英文

两条线各自独立、不得混用。

- **外观（双语，可配置）**：用户直接看到的界面呈现——TUI chrome、审批卡、系统消息、命令帮助、CLI 用法与自检输出。`--language=en|zh`（缺省 en）经 `setLanguage()` 装配前一次性设定、会话内恒定；一律词库 `msg(key, params)` 调用时求值（单一入口在 `src/i18n/`），禁模块级常量冻结
- **提示词（恒英文单语，不可配置）**：凡进模型上下文的一切文案（系统提示词、工具名与描述、观察与错误、压缩摘要提示词、角色框定、生成类 goal、判据与链行）一律英文单语。理由：提示词是行为契约而非外观，单语可机械校验
- **归属判据**：只看串有无写链（`appendChain`/`observation`/`steps`）——写链→英文单语；只上屏→词库 `msg()` 双语。同文件两形态可并存，不按目录一刀切
- **模型产出不译**：链行承载的模型产出正文照原样保留；我们自写的前缀与兜底文案用英文
- **机械校验**：提示词与链产出面「非词库 `msg()` 包裹的中文字面量零出现」（写链调用点字面量恒英文单语，与包不包裹无关）；`gui/src` 裸双语字面量 `{ en, zh }` 零出现。豁免：项目专名与功能性非 ASCII（分句标点、框线字形）
- **产出语言（模型自判）**：生成文档/答复正文/代码注释/提交说明由模型按当前项目既有文档风格自判，产品侧不设配置项
- **daemon 回执产出**：serve 层命令回执与 notice/pump 提示恒英文单语字面量；例外=不可控动态照原样透传。daemon 用户可见提示经 `userNotice` 铸 sidecar（key+params）单源（词库 en 通道即唯一英文来源）；渲染权在前端：GUI/TUI/CLI 展示层经 `renderNoticeText` 按解析序渲染（sidecar 命中词库 → `msg(key, params)`；缺 sidecar/未知 key → 英文原文兜底）

## 15. 规则 ↔ 守卫锚点对照表

完整对照表（含机械门禁 R1–R6、锚点与现行豁免登记）唯一登记 `docs/agents/RULE-ANCHORS.md`：改规则先查锚点、加守卫先登记该表；规则被脚本或测试锁死后，正文删除重复表述只留指针（/no-prose 纪律）。本文件上限 150 行（`scripts/arch-check.mjs` R6）；超出上限须把细节外迁对应 `docs/` 文档。
