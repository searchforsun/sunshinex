# AGENTS.md

本文件是 Sunshinex 项目的 AI 协作规范，供智能体与开发者共同遵守。
它是项目的「工作说明书」，优先于模型默认行为；冲突时以本文件为准。

## 1. 项目概览

- 名称：Sunshinex —— 个人开发者的本机通用 AI Agent
- 范式：Harness / Loop / Graph 三层嵌套
- 技术栈：TypeScript（strict）+ Node.js（≥22.9），CommonJS 模块
- 分工：云端推理，本地负责编排、执行、安全与记忆
- 交互面：TUI（对标 Claude Code）与 GUI（对标 Codex 工作台，Electron 壳 + 浏览器双形态）均已交付——构建规范与风格铁律见 docs/GUI-STYLE.md

## 2. 常用命令

```bash
pnpm install    # 安装依赖（pnpm 版本由 packageManager 钉定；store 固定仓内 .pnpm-store）
pnpm build      # 清空并编译 TS 到 dist/（clean-dist → tsc -p tsconfig.json → bundle-remote-server 出远程 server 束 dist-remote/）
pnpm start      # 运行入口（node dist/cli/index.js）
pnpm cli        # CLI 执行面（内置自动构建，自动装载 settings.json）
pnpm selfcheck  # 编译并运行全链路自检（dist 可启动性；shell/isolation 决议上屏）
pnpm gui:build  # 构建 GUI 前端产物 dist-gui/
pnpm test       # 主仓全量单测（清空编译 dist/ → node --test；测试数据钉仓内 .data-test）
pnpm arch-check # 机械纪律门禁 R1–R5（判别力锚挂 pnpm test 链）
```

测试分层 / GUI 全量与 e2e / 桌面壳 / 真实模型 e2e / 长任务基准集 / 联调（serve 端口与 HTTP posture）/ 桌面端部署与重装 / 发版链：唯一登记 `docs/RELEASE-DEPLOY.md`。GUI 验证手动门（gui-verify：up/doctor/drive/shot/down）唯一登记 `docs/VERIFY-GUI.md`。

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

完整目录树（逐目录职责注记）唯一登记 `docs/REPO-MAP.md`。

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
- **依赖引入**：优先 node: 内置；引入第三方须解决真实问题、维护活跃、类型完善、许可证与依赖面可控；登记 `package.json` + docs/DEPS-LEDGER.md 标注，跑全量 build/test。已引入依赖的收敛边界与回退预案唯一登记 `docs/DEPS-LEDGER.md`

- **核心契约零兼容**：模型核心契约不支持即换模型/端点，禁止提示词层兼容适配。允许的容错仅两类：①wire 层差异（闭集形态+确定归一+未知可判定回退）；②运行时自愈与增强降级（反应式压缩、effort 探测降级）。判据：需要预测「模型下一步输出什么」的补丁一律不做

## 6. 技能规范

- 标准形态 `{根}/skills/{id}/SKILL.md`（SKILL.md 优先、skill.md 兜底），frontmatter name/description/version+正文。**装载面仅限标准形态**——`rules/*.mdc`、裸 `AGENTS.md`、`commands/*.md` 均不装载
- 装载优先级（右遮左，id 撞名就近遮蔽；resolve 仅 SKILL_NOT_FOUND 逐级回退、SKILL_PARAM_MISSING 就近不回退）：项目五根 `.sunshinex > .agents > .claude > .codex > .cursor` > 全局 `~/.sunshinex/skills/`（`SUNSHINEX_USER_SKILLS_DIR` 覆盖）> 学习级 > 插件链尾——根清单常量单点见 `src/harness/skills.ts`（`PROJECT_SKILL_ROOTS_ASC` / `USER_SKILL_ROOTS_ASC`），不在正文重复
- 插件技能：插件技能注册为 `<插件id>:<技能id>` 全名（插件 id 前缀）；裸名沿链解析，唯一别名自动命中、跨插件撞名报 INVALID_ARG 列全名——解析单点 `parseSkillRef`（`src/harness/skills.ts`）。内置插件 `plugins/sunshinex/`（缺省启用，二十二种子技能）、`plugins/browser-use/` 与 `plugins/computer-use/`（缺省关闭）；安装包/npm 首启把三插件播种到 `~/.sunshinex/plugins/<插件id>/`；`sunshinex skills install <源> [--as <插件id>]` 插件安装落 `~/.sunshinex/plugins/<插件id>/`，`sunshinex skills remove <插件id>` 卸载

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
6. 新增规则先查 §15 锚点表：有锚点改锚点，无锚点同步评估能否立锚。

## 10. 前缀缓存：产品第一要义（Prompt Caching）

推理成本与时延是核心竞争指标，前缀缓存是最有效杠杆——能力建设必须建立在「相邻请求 token 前缀命中率最大化」之上。对标 Claude Code：系统提示词与工具清单整场冻结、对话只尾部追加、历史仅在压缩点重写。

**上下文模型：单一基座 + fork**（设计原文 `docs/superpowers/specs/2026-09-14-context-fork-design.md`）：

```text
[稳定段]     身份/输出约定/工具政策等共享行/工作目录（stableSegmentOf 单点）      ← 全层共享，逐字节冻结
[AGENTS.md]    全局 → 项目两层冻结快照                                        ← 会话级常量
[技能清单]   name+description 索引（同刷新点冻结、按名排序）                   ← 会话级常量，按需加载
[压缩块]     会话链前缀折叠摘要                                              ← 唯一合法重写产物
[会话链]     任务指令行+全量执行轨迹+结论行+环境事实行('env')                  ← append-only，只在尾部变
[fork 尾追]  角色行+节点任务行+私有步骤                                        ← 仅 graph 节点/子智能体
```

主任务、plan 步骤、loop 修正轮是主链追加；graph 节点与子智能体是主链 fork（私有步骤不回主链，只回写结论/补丁行）。任何相邻帧差异只允许出现在尾部。

**核心不变量**（违反即回归；任何新能力先回答「落在提示词哪个位置、击穿多长前缀」）：

- **消息视图单一来源**：模型上下文只由 `buildMessages`（`context/messages.ts`）派生；稳定段单点 `stableSegmentOf`（`prompts/shared.ts`）；loop/graph 角色框定与任务文本复用主链（判据仲裁等独立一次性调用模板收 `prompts/`，内部同样禁时变字段）；提示词槽位（`prompts/registry.ts` 七槽三态两级覆盖解析）：call-time=memory-extraction / memory-consolidation / learned-distill / compaction / init-guide，属各自构造点的独立一次性小调用，不进主链任何帧——主链前缀零影响；chain-tail=plan-doc（随 note 一次入链）；session-frozen=sunx-strategy（进会话冻结段）；各层禁止自行拼提示词
- **前置段字节冻结**：禁时间戳/随机值/时变字段；工具清单按名排序；环境事实行静态报装配根（会话级常量；运行期可变事实走链尾 env 行，见三段分流）；观察与事件一律尾部追加，禁写回前置段——链即记忆
- **系统提示三段分流**：新增模型面信息按「信息会不会变」归段，禁止混装——**不变 → 稳定段；会变 → env 行；只说一次 → 普通行**
  - 会话级常量 → 稳定段槽位（`stableSegmentOf` 单点，字节冻结零缓存失效）：数据域行、长会话提示行、技能/团队安装行、静态工作目录行（恒报装配根）、实体数据容器事实行（四根缺席=不落行）
  - 运行期可变事实 → 链尾 `env` 行：当前工作目录（worktree 翻转）等——落链时机=**run 收束块尾（reply 行之后，链尾纯尾追）**，`ensureEnvWorkdirFact` 幂等对齐（措辞单点 `envWorkdirLine` 自带 supersedes，终态一行胜出；中途翻转不落中间行）；restoreSession 三位点（daemon attach/TUI resume+rewind 共用函数）后强制对齐活动根；仅 session 作用域（fork/clean 子代零主链写入）
  - 一次性提示 → 普通链行/notice 双面：不承载持续事实，说完即逝——模型切换提示（notice=用户面 t() 双语、note 行=模型面英文单语）、工具回执、后台任务回执
- **只增不改**：会话链 append-only，过期以补丁行追加修正；压缩是唯一合法重写点（预算驱动、滞回节流）；任务边界不重置上下文
- **消息形态不变量**：tools 清单为请求级字段不进提示词文本；system 双消息（稳定段+会话冻结段）逐字节冻结
- **用户级会话参数**：tier/模型选择/思考强度整场恒定或显式切换（经 `ModelSwitcher` 外壳换内芯、持有者引用不变）、不进提示词、模型无自调通道、系统不自动换档；effort 按七档阶梯降级、全不支持省略参数——前缀缓存零影响
- **渲染期剪枝只随轮边界前移**：thinking 回传半径与图片半径同以「末条 reply 之后的首条 task」为轮起点——轮中穿插（steer）与目标重申行不改轮起点，轮内尾追任意链行既有帧逐字节不变；图片轮前历史按半径、轮内全保（超半径×4 才剪）。请求级字段（`models[].params` 自定义参数、自动 `prompt_cache_key` 按稳定段摘要派生、端点拒即省略）不进提示词正文
- **动态改动一律尾追**：会话开始装载（AGENTS.md 两层/技能清单/记忆索引进冻结快照）→ 运行中任何变更只尾追说明行 → 轮次边界与跨天 resume 主动探测读盘比对，差异一律尾追。快照重写只发生在既有刷新点（构造/`/init`/`/new`/压缩成功），其余任何时刻不重建
  - 注入面：AGENTS.md 两层独立基线（全局层 `SUNSHINEX_GLOBAL_AGENTS`（语义键 `globalAgents`）覆盖，缺失为合法态、消失同样尾追告知；全局文件在模型可写边界外）；技能清单变更尾追一行增量告知，正文经 `skill` 实时读盘置尾；记忆索引变更尾追全文块+supersession+slug 失联警告（索引快照不动，记录文件经 `read` 恒 live）
  - 过期与冲突：新确认与链中旧条目冲突时不删不改，只尾追「过期/冲突说明行」声明以最新为准；读者按「后到者优先」取尾行，历史行留作审计
  - 反面即回归：新内容插回前置段、就地改写历史行、为生效提前重建快照——任一条击穿其后全部前缀

**验证与回归**（改动强制项）：

- 提示词组装面改动附「相邻步前缀稳定」用例（首个差异点落尾部）；跨层改动附「主链↔fork 首帧严格前缀连续」用例；动态面会中变更附「相邻帧逐字节不变、新内容只以尾追行出现」用例。跑 `pnpm build` + 全量 + selfcheck
- 新增进上下文的装配面/提示词产出面时，全仓审计动态源零泄漏（`new Date`/`Math.random`/`toISOString` 仅限旁路遥测与耗时统计）；确认无第四类动态面时同步更新本节清单
- 端点侧缓存能力以探针口径观测（第二轮 `cached_tokens` > 0 即命中）；端点侧缺口归端点侧

## 11. 长任务设计取向

任务由完成判定驱动，非保守步数/超时中断驱动。**缺省放宽原则**：超时/轮次/步数/预算缺省按「真实长任务」量级取值——模型调用 600s、命令 1800s、输出缓冲 32MB、Reactor 400 步（`SUNSHINEX_MAX_STEPS`）、修正环 200 轮/12h（`SUNSHINEX_MAX_LOOP_ITERATIONS`）、全链 1000 节点步/2M tokens/24h（`SUNSHINEX_MAX_GRAPH_NODES`）；主链与子智能体 token 硬顶缺省**不设**（`SUNSHINEX_MAX_TOKENS`/`SUNSHINEX_SUBAGENT_TOKEN_CAP` 显式注入才生效；子智能体硬顶不继承父级）；墙钟为失控保底不进 settings 常规面。宁可放宽缺省，不靠保守中断制造假失败。

**放宽不等于无界**：预算记账、错误局部化、fail-bounded 全保留——上限是安全网非期望路径。

**新增参数**：缺省按长任务场景论证；测试可用显式小值构造边界，不得因测试便利反推缩水产品缺省；**各层缺省同量级一致——单层缩水即整链瓶颈**（入口/模板层显式覆盖值视同产品缺省同等论证）。调整任一处须同步评估其余层级（task_wait 阻塞到终态缺省 1800s 占工具执行槽等敏感点）。

## 12. 交互面构建规范（TUI / GUI）

构建规范、组件选型登记与 GUI 风格铁律十条唯一登记 `docs/GUI-STYLE.md`；交互面只做参数解析与呈现，共用 `src/runtime.ts` 装配根，只消费 SessionEvents 与 asker 契约。

## 13. 平台兼容性目标

「一份代码、三平台可部署」：Windows / macOS / Linux（Node ≥ 22.9）；命令执行以 POSIX sh 为基线，Windows 经 Git Bash 原生支持。机制细节见 docs/PLATFORM.md，本节只留编码强制的工程约束。

- 版本下限 Node ≥ 22.9（engines 为准），实测基线 22 LTS 与 24.x
- 路径一律 `path.join/resolve/relative` 禁手拼分隔符；子树包含判定一律走 `isWithin`（`src/paths.ts`）；命令执行收敛 `ProcessSandbox` 单点，平台分支只允许在该文件（登记例外见 `docs/PLATFORM.md` 子进程执行收敛面：工具型 git 直调、`serve/pty.ts` PTY 接缝与宿主侧生命周期/外设托管面）；pnpm scripts 零 shell 语法依赖（仅 `&&`）；glob 匹配与产物统一 `/` 分隔
- 机器强制：CI 矩阵 ubuntu+windows × Node 22/24（fail-fast: false）；`.gitattributes`+`.editorconfig` 双管 LF 契约；子进程统一 `spawn(ComSpec, ['/c', cmd, ...])`，不用 `shell: true` 与 `args` 并用（DEP0190）
- Landlock exec 写围栏 Linux-only（内核 ABI 探测），macOS 为 Seatbelt 围栏、Windows 为 host 口径（ask 兜底）；隔离四态 `landlock | seatbelt | container | host`，auto 探测、selfcheck 上屏；`SUNSHINEX_SANDBOX=off` 一键关
- 新增平台相关行为须在本节登记差异与结论，并同步复核 docs/PLATFORM.md
- 测试命令对 shell 中立：断言前提以脚本文件或跨 shell 命令承载；shell 语义用例集中 `security/sandbox.test.ts`
- Windows WSL2/Docker 可用性探测仅作 selfcheck 引导上屏（`isolation hint:` 行，`detectWindowsContainerHint` 单点 sandbox.ts）；执行面恒 host 口径 + ask 兜底（诚实降级，spec 2026-12-21 路线 4），容器后端同接口预留
- 网络出口策略 opt-in 缺省关（`networkPolicy` 语义键）；本地过滤代理恒听回环 `127.0.0.1:0`（端口系统分配、只收回环不外指）；macOS Seatbelt 围栏 darwin 自包含（`security/seatbelt.ts` 单点，`resolveIsolation` 增 seatbelt 态）；ssh 代理 helper 探测（win32=`connect.exe`、POSIX=`nc`，`sshProxyHelper` 单点 sandbox.ts）未命中回退 https 引导；强制力如实分级——macOS enforced（Seatbelt `deny network*` + 代理端口例外成对落地）、Linux/Windows advisory（代理 env 可绕，不作无人值守免批依据），selfcheck `net-policy :` 行上屏（spec 2026-12-21 路线 2/3）

## 14. 语言规范：外观双语、提示词恒英文

两条线各自独立、不得混用。

- **外观（双语，可配置）**：用户直接看到的界面呈现——TUI chrome、审批卡、系统消息、命令帮助、CLI 用法与自检输出。`--language=en|zh`（缺省 en）经 `setLanguage()` 装配前一次性设定、会话内恒定；一律 `t(en, zh)` 调用时求值，禁模块级常量冻结
- **提示词（恒英文单语，不可配置）**：凡进模型上下文的一切文案（系统提示词、工具名与描述、观察与错误、压缩摘要提示词、角色框定、生成类 goal、判据与链行）一律英文单语。理由：提示词是行为契约而非外观，单语可机械校验
- **归属判据**：只看串有无写链（`appendChain`/`observation`/`steps`）——写链→英文单语；写死且零写链、只上屏→`t()` 双语。同文件两形态可并存，不按目录一刀切
- **模型产出不译**：链行承载的模型产出正文照原样保留；我们自写的前缀与兜底文案用英文
- **机械校验**：「非 `t()` 包裹的中文字面量零出现」于提示词与链产出面。豁免：项目专名与功能性非 ASCII（分句标点、框线字形）
- **产出语言（模型自判）**：生成文档/答复正文/代码注释/提交说明由模型按当前项目既有文档风格自判，产品侧不设配置项
- **daemon 回执产出**：serve 层命令回执与 notice/pump 提示恒英文单语字面量，不走 `t()`；例外=不可控动态照原样透传。daemon 用户可见提示经 `userNotice` 铸 sidecar（key+params）单源（词库 en 通道即唯一英文来源）；渲染权在前端：GUI/TUI/CLI 展示层经 `renderNoticeText` 按解析序渲染（sidecar 优先 → legacy 兜底 → 英文原文）。`gui/src/i18n-notice.ts` 仅余 `contextBlock` 整块豁免分支与委托面，整文件 P5 退役（spec 2026-12-25 §5.3/§5.4）

## 15. 规则 ↔ 守卫锚点对照表

改规则先看锚点、加守卫先登记本表；规则被脚本或测试锁死后，正文删除重复表述只留本表行（/no-prose 纪律）。

| 规则 | 锚点 | 备注 |
|---|---|---|
| 提示词恒英文单语（§14 写链面） | `src/harness/prompt-language.test.ts` + `src/harness/prompt-language.plugins.test.ts` | 外观双语 `t()` 面另见 `src/i18n.test.ts`；插件技能 SKILL.md 英文守卫（含新建创作者技能）见 plugins 用例 |
| 前缀缓存相邻帧稳定 / 动态面尾追（§10） | `src/harness/reactor.prefix.test.ts` | 组装面用例随改动强制项（§10 验证与回归） |
| 稳定段 golden / Sunx 章程 / 共享行钉长（§10） | `src/harness/prompts/*.test.ts`（sunx-charter / entity-ref-line 等） | |
| daemon 回执 ↔ GUI 显示面同源（§14：铸造面取代模式表；P5 退役 i18n-notice.ts 时本行随文件退役） | `src/serve/emission-sites.test.ts` + `src/serve/session.sidecar.test.ts`（铸造面守卫） | 模式表同源锚已退役（P4a），归并 RULE-ANCHORS.md 时本行随 P5 收口 |
| GUI 图标 ≥14px（GUI-STYLE 铁律 7） | `gui/src/icon-min.test.ts` | |
| 设置页 UI 字体跟随通用字体预设（`--font-ui`，代码样张/Monaco 保留等宽） | `gui/src/settings/__tests__/settings-font.test.ts` | 2026-12-22 用户裁定全量检查每个设置页/设置项 |
| 设置页样式细节：技能预览代码块统一应用代码底（不随代码主题头白体灰）、所有设置页分组头/卡片头/技能分组头随流滚动不吸顶（避免滚动标题果冻效应）、权限页说明行 tertiary+1.5 行高 | `gui/src/settings/__tests__/settings-page-layout.test.ts` | 2026-12-24 用户报障/裁定 |
| 滚动条轨道在圆角容器内收：纵向上下 10px、横向左右 10px（md 表格等 22px 圆弧容器 thumb 不顶进圆角区） | `gui/src/scrollbar-inset.test.ts` | 2026-12-24 用户裁定横向同纵向口径 |
| 显式「新对话」入口回默认工作区（清写 `sx-welcome:project` 持久档；挂载恢复/切会话返回仍保留上次项目） | `gui/src/welcome/use-welcome-workspaces.test.tsx` + `gui/src/welcome/welcome-switch-send.test.tsx` | 2026-12-24 用户报障「最近会话的新对话，右侧项目选择不切默认工作区」 |
| 目录树 git 忽略目录整棵子树灰显（ignored 折叠映射向子层继承 `sx-tree-ignored`） | `gui/src/tabs/DirectoryTab.test.tsx` | 2026-12-24 用户裁定「git 排除的子目录从上到下都是灰色」 |
| 目录树滑动时项目名头行/搜索头固定不滚（仅 `.sx-tree-scroll` 内树行滚动）；展开态按项目 root 持久化（返回重开自动恢复展开并拉层，其他项目不继承） | `gui/src/tabs/DirectoryTab.test.tsx` + `gui/src/tabs/directory-tree-layout.test.ts` | 2026-12-24 用户裁定「滑动不隐藏项目名称行；返回记录当前展开目录，再次打开不用逐层打开」 |
| 轮尾文件改动行顺序=文件名→目录→±；空间不足时目录先省略、后文件名，± 恒显 | `gui/src/pages/chat/run-changes.test.tsx` + `gui/src/pages/chat/run-changes-layout.test.ts` | 2026-12-24 用户裁定「± 显示到目录后，长度不够时先隐藏目录名后文件名」 |
| 系统提示稳定段收敛：数据目录只读/写窄口、写保护硬边界（settings.json/.git/~/.sunshinex 白名单）、agent 定义政策进稳定段；worktree 写面限制/grep-glob 搜索范围进工具描述；工具错误清单截帽 8 条；工具描述准确性（定时任务英文示例与 day_of_month 字段、webfetch 截断才落盘、read/write/edit 路径口径、memory_write 首选入口） | `src/harness/prompts/data-dir-line.test.ts` + `src/harness/prompts/write-boundary-line.test.ts` + `src/harness/worktree-tool.test.ts` + `src/harness/tools/glob.test.ts` + `src/harness/tools/task-wait.test.ts` + `src/harness/tools/schedule-create-tool.test.ts` + `src/harness/tools/webfetch.test.ts` + `src/harness/context/index.memory.test.ts` + `src/harness/tools/stability.test.ts` | 2026-12-24 用户裁定「系统提示简洁、工具返回不啰嗦、避免 agent 试错」 |
| 侧栏截断会话标题 hover 1s 后按固定速度做环形跑马灯（标题整宽+2em 收尾间距走完一圈回到原位，停 1s 再一圈），移开归位 | `gui/src/sidebar/session-title-marquee.test.tsx` | data-cut/--cut-overflow 由 `ProjectMenu.markSideCut` 实测打点；环形副本走 CSS `::after` 伪元素 |
| 侧栏会话行双击打开编辑弹窗（普通/通道会话→改名弹窗；Sunx→编辑 Sunx）；双击判定窗内单击不打开会话 | `gui/src/sidebar/project-menu.test.tsx` | 会话改名弹窗 `session-rename-dialog.tsx`；Sunx 复用 `NewSunxDialog` 编辑态；改名事件同步顶栏 |
| 项目组折叠态存在运行中会话→项目名后显 accent 蓝点（展开态不显） | `gui/src/sidebar/project-menu-projects.test.tsx` + `src/serve/daemon.workspace.test.ts` | `/workspaces` 行 `running` 域级标记 + 客户端 active/runningIds 兜底 |
| 虚拟窗口阅读位回钉按锚块真实盒位移（单点 `pinReadingAnchor`，不按「实测−模型」算术补差） | `gui/src/pages/chat/MessageList.vlist-pin.test.tsx`（RO 当拍 / 换界）+ `gui/src/pages/chat/use-chat-scroll.anchor.test.ts`（锚与回钉量） | 算术补差与浏览器布局期钳位叠加=视口被推进 spacer（白屏一帧） |
| 虚拟窗口块高落账只认挂载可见块的 RO 交付（卸载 / 隐藏驻留座 `display:none` 的 height=0 收尾丢弃） | `gui/src/pages/chat/MessageList.vlist-pin.test.tsx`（卸载归零 / 隐藏归零两例） | 卸载归零当真实收缩=高度表清零；滚回换界内容高与模型差几千 px=回钉拉回跳变（滚不到顶 + 滚动条上下闪） |
| 段头/聚合头淡入动画只随 `data-enter` 播（虚拟窗重挂不重放）；折叠段收合侧 opacity 延迟一个高度时长；无近期折叠点击的 closed 翻转（run 收束自动收合）瞬时完成（`data-instant`） | `gui/src/fold-anim-gate.test.ts`（CSS 形态）+ `gui/src/pages/chat/ToolGroups.test.tsx`（点击分流） | 无闸时重挂重放 0.18s 淡入=快滚上翻视口顶空白一瞬；收合动画窗口=视口顶露空盒数帧（合成器呈现帧，强制重绘截图不可见） |
| 折叠段隐藏子树懒建：初始即收合（`closed`）的新挂载不建段内工具/思考行；首次整段展开挂载后保持「挂载不回卸」 | `gui/src/pages/chat/concise-fold.test.tsx`（简洁 / 不折叠段两例） | 数百隐藏行随虚拟窗滚回顶部重挂一次性建满 DOM=主线程长帧（CPU 2x 实测 101ms），compositor 滚动期继续呈现旧 DOM=顶部 spacer 空白（滑到顶闪白 + 刻度跳转迟钝）；懒建后 23ms |
| 段块展开态（简洁折叠体 + 聚合组）与行内展开态（工具行详情 / 思考全文 / 气泡展开 / 轮尾变更列表）跨虚拟窗重挂保持（`foldScope` / `row-view-memory` 会话作用域） | `gui/src/pages/chat/concise-fold.test.tsx`（重挂续态）+ `gui/src/pages/chat/row-view-memory.test.tsx` | 虚拟窗卸载滚出块会丢组件本地 state=前面展开某行滑动后自己折叠（与运行完成自动折叠无关） |
| 虚拟窗高度模型计入块间 flex gap（8px；整段折叠 seg 占用 0），估算对齐默认视觉态（简洁折叠段 26 / 长用户气泡限高 279 / 隐藏段显式 0 生效） | `gui/src/pages/chat/transcript-units.test.ts`（估算/间距/折叠）+ `gui/src/pages/chat/collapsible-bubble.test.tsx`（气泡首帧限高） | 估算/DOM 差量在换界回钉时改 scrollTop=滚动条上下抖（实机运行中轮次附近、折叠用户气泡）；模型与真实占位一致后回钉量趋零 |
| 滚动条滚动窗冻结高度基准（非贴底 thumb 按滚动起点 max 映射，静默后重校） | `gui/src/pages/chat/chat-scrollbar.test.tsx`（滚动窗冻结） | 流式/虚拟窗换界改 scrollHeight 时 thumb 位置随内容增减跳=运行中滚动条上下抖 |
| R1 分层反向边（§4） | `scripts/arch-check.mjs` + `src/arch-check.test.ts` | TECH-DEBT Q 类 tui 边族自此脚本化；目录级互引仍归 TECH-DEBT 人工轮 |
| R2 ID 方言（§4） | 同上 | 前缀方言全表唯一登记见 src/ids.ts |
| R3 提示词面动态源（§10） | 同上 | |
| R4 spawn 平台约束（§13） | 同上 | |
| R5 title= / 内联硬编码色值（GUI-STYLE 铁律 2/9） | 同上 | 图标尺寸归 icon-min.test，不双份 |
| GUI 界面文案克制（GUI-STYLE 铁律 10） | 无法机检（判断性规则） | 人工评审；技术债登记见 docs/TECH-DEBT.md R 类 |
| 现行豁免登记 | 6 处——R1×5（`cli/index.ts` 入口分发经 runTui 进 TUI、`cli/commands/selfcheck.ts` 冒烟消费 tui/selfcheck-smoke、`serve/commands.ts` 命令清单数据面居 tui/slash-commands、`serve/session-handlers.ts` restoreSession 三位点共用函数居 tui/session-snapshots（§10 钦定）、`session/journal.ts` type-only 留档残留（D80①））+ R5×1（`gui/src/pages/Files.tsx` 棋盘格 conic-gradient 渐变，2026-10-26 用户裁定视觉形态） | 豁免随收敛清退、登记册见各行 `arch-check-allow` 标注 |
| §2 低频操作段 / §5 依赖台账 / §12 构建规范与铁律 / §3 全树 | `docs/RELEASE-DEPLOY.md` / `docs/DEPS-LEDGER.md` / `docs/GUI-STYLE.md` / `docs/REPO-MAP.md` | 正文只留指针，搬家零删减 |
| 实证验收纪律六条（§9） | 无法机检 | 本节承载 |
| 子进程 env 凭据剥离 / full-access 豁免（spec 2026-12-21 路线 1） | `src/harness/security/env-strip.test.ts` + `chain.test.ts` env 用例 | 观测面 = selfcheck `env-strip :` 行；外置 agent 面不消费 |
| 命令面自进程/浏览器击杀底线（2026-12-21 用户报障「重启浏览器连坐应用重启」） | `src/harness/security/guard.test.ts`（自进程击杀/浏览器映像族用例）+ `modes.ts` `BROWSER_PROCESS_IMAGES` | 与破坏性命令底线同级：任何权限档生效、allow 规则不豁免；按 PID 杀自己拉起的进程不受影响 |
| full-access 切档 confirm 门（spec 2026-12-21 路线 5） | `src/serve/session-handlers.test.ts` | TUI 确认卡随 session.plan 测试锚 |
| 网络出口策略 opt-in / 域名 allowlist / 代理 env 注入（spec 2026-12-21 路线 3） | `src/harness/security/net-rules.test.ts` + `net-proxy.test.ts` + `net-policy.test.ts` + `chain.test.ts` 注入用例 | 观测面 = selfcheck `net-policy :` 行 advisory/enforced 如实分级；opt-in 红线 = off 时零代理变量注入 |
| macOS Seatbelt 围栏（spec 2026-12-21 路线 2） | `src/harness/security/seatbelt.test.ts` + `sandbox.isolation.test.ts` + `chain.test.ts` execWrap 分派锚（闸序：policy off→null / on+full-access→file-only / on→deny 一体）+ `src/harness/net-policy-dispose.test.ts`（disposed 旗锚） | profile 三形态为契约（darwin 真机不可得）：deny（缺省）/ open（full-access file-only 零削弱）；macOS 眼验项登记 = sandbox-exec `--` 相容性 / deny-allow 覆写语义 / ssh helper 注入实测（docs/PLATFORM.md） |
| 桌面壳窗控过渡（最小化/显示/关闭）不卡：主窗保持缺省 backgroundThrottling（最小化/隐藏停帧、document.hidden 暂停生效）+ acrylic 玻璃材质仅开机期在场（收口即撤）+ 启动不清 HTTP cache（index.html no-cache/哈希资源 immutable 已防陈旧） | `gui/src/shell-window-transition.test.ts` | 实测：显式 `backgroundThrottling: false` 时最小化后 rAF ~440fps 空转；材质整场挂载拖慢 DWM 窗控过渡；启动清缓存强制重下 ~3.5MB 资源拖慢开机画面收口；webview guest 仍独立 `backgroundThrottling = false`（内置浏览器遮挡/后台照常绘制） |
| 侧栏分支信息懒加载（启动不按工作区清单批量拉 `/git/branches`，会话行 hover 才按 root 单次拉并缓存；失败/非 git 空串负缓存） | `gui/src/sidebar/use-menu-data.branch-lazy.test.tsx` | 实测：126 个工作区曾启动即发 126 次 `/git/branches`（每 root 2–3 个 git 子进程，总耗时 7s+ 堵死 daemon 主线程=刚打开/发送新会话全卡）；改 hover 懒加载后启动零 `/git/branches` |
| 欢迎页发送单飞幂等（连点/同拍双触发只发一次 `/session/new`，在途 busy 立即置灰，失败才释放重发） | `gui/src/welcome/welcome-send-idempotency.test.tsx` | 用户报障「发送消息卡且可点多次产生两个会话」：普通发送路径曾漏 `setBusy(true)`，连点即多建会话；`busyRef` 同步在途锁兜同拍重入 |
| 快照 wire seq 门只认 `resp.lastSeq`（`messages[].seq` 是内核条目序号≠wire seq；daemon 重启恢复会话后 wire seq 从 1 重计，首轮 model-start/思考等低 seq 帧不得被吞）；辅助快照拉取一律 `bumpSeq:false` 不动 seq 门 | `gui/src/connection.test.ts`（⑤ / ⑤d） | 实机复现：恢复会话（内核序号 1..5）重启后发首条消息，快照把门抬到内核序号致 wire 1..10 帧被丢，工具行先落、第二轮 model-start 才补出运行中行（运行中落工具思考行下）；重进会话=快照整替才正常。修为 wire 水位后条目序回到 user→run→thinking→tool→assistant |
| 工具输出截断阈值可配（`toolOutputLimit`/`toolOutputPreview`，缺省 30000/6000，设置·上下文与限额显示默认值）；观察行预算与工具出口归档同源，工具描述不写死数字；GUI 折叠态不渲染长观测全文、展开才渲染与 agent 同长度的完整观测 | `src/config/tool-output.test.ts` + `src/harness/tools/output-archive.test.ts` + `src/harness/batch-runner.test.ts` + `src/harness/tools/output-budget.test.ts` + `gui/src/settings/__tests__/SettingsForm.tool-output.test.tsx` + `gui/src/pages/chat/tool-output-length.test.tsx` | 2026-12-24 用户裁定「GUI 与 agent 同长度并调整阈值入设置页，默认值显示在设置项」 |
| 设置页展示实际生效值：`effectiveKeyRow` 对 source=default 返回实际默认值（绝对路径/解析 shell/数值/选项/开关），前端控件直接以 value 显示实际值；文字/数字/路径/模型组合输入项配独立双语 placeholder（只作空值示例或语义提示，不承载默认值）；数字字段全部显式 min 且失焦钳制（禁 -1）；token 帽 0=不限制并在描述注明；描述不写默认值说明，不含括号破折号方括号符号 | `src/serve/config-helpers.ts` + `src/serve/daemon.test.ts` + `src/config/termination-config.test.ts` + `src/taskboard/board.test.ts` + `gui/src/settings/__tests__/settings-defaults.test.ts` + `gui/src/settings/__tests__/SettingsForm.actual-values.test.tsx` + `gui/src/settings/__tests__/SettingsForm.tool-output.test.tsx` | 2026-12-24 用户裁定「设置页展示实际值非占位符、有下拉用下拉、无下拉描述注明语义（0=不限制）、数字禁止 -1、文字和数字输入框加合适 placeholder」 |
| 来源举证：最终答复依赖网页来源时末尾列 sources 段，来源为 Markdown 超链接，仅列实际使用并核实的 URL，禁止编造未使用链接 | `src/harness/prompts/source-citation-line.test.ts` + `src/harness/prompts/sunx-charter.test.ts` | 稳定段共享输出约定（webfetch/websearch 等所有 web 来源通用，不进单工具描述） |
| 异步按钮原地 loading：二次确认删除、保存、测试、清理、停止、创建等在途按钮原位显示旋转图标（保留原内容尺寸与可访问名）并禁连点；完成/失败后复位；本身带刷新/重读图标的按钮（重新读取/刷新二维码等）不换 Loader2，只让原图标自转并保留文案（`RefreshCw` + `sx-spin`）；2026-12-25 全局复检补齐记忆/学习删除、后台命令/子智能体/团队停止、聊天停止/队列恢复、分叉、编辑重发、重命名/归档菜单、快速创建刷新、原始文本重新读取等按钮及设置开关在途禁用 | `gui/src/settings/__tests__/loading-feedback.test.tsx` + `gui/src/settings/__tests__/GlobalRulesPane.test.tsx` | 2026-12-24 用户裁定「二次确认删除、图标按钮、文字按钮、耗时操作点击后原地 loading 图标」；2026-12-25 用户要求全局检测补遗漏；同日裁定「本身有 loading 图标的按钮不要再次渲染转圈，按之前样式」 |
| 目录打开回调引用恒稳：menuDir 落定（点 Files 面包屑文件夹/目录芯片）不得换新 `openProjectDirectory`/`openDirectoryPath`/`openFileTab`；Chat 入参 `onPendingGoalDone` 恒稳，防 `DirOpenerContext`/ChatMemo 击穿致正文 markdown 文件 chip 重挂抖动 | `gui/src/use-app-links.test.tsx` | 2026-12-24 用户报障「点击侧栏文件对应文件夹，正文文件 chip 抖动」 |
| 大文本域弹窗编辑/预览：品性/指令正文/章程等大文本域 hover 右上角展开钮 → 加宽弹窗（右上角复制/编辑/Markdown 预览/关闭四图标，复制在编辑前并回显已复制，编辑实时回写父表单、预览复用聊天 md 管线）；嵌套 ModalShell 的 Esc 只关最上层 | `gui/src/components/expandable-textarea.test.tsx` | 2026-12-25 用户裁定「这几个输入框右上角悬浮弹窗编辑按钮，弹窗更宽大，右上角编辑/md 预览/退出图标」；同日追加「品性弹窗编辑前面给一个复制按钮图标」 |
| 搜索弹窗运行环落搜索行内状态槽（非侧栏绝对定位槽）；run 起落（`recentVersion`）同步重拉搜索与 SUNX 行；daemon 列表/快照运行标注按 `liveStatus`（`done` 收束即 idle，收尾落档持锁期不残 `liveSessionId`） | `gui/src/sidebar/project-menu.test.tsx` + `src/serve/session.test.ts` | 2026-12-25 用户报障「打开搜索运行环飘到弹窗左侧；关闭后已完成会话仍转圈」 |
| 归档/会话清理不自动删项目数据夹：删会话档（归档页删除/保留期清扫/命令删除）只清 per-session 档，`projectsRoot/<slug>` 注册档/记忆/任务账本/左侧项目菜单保留（含 0 会话已登记项目；新建未首会话仍由 hidden 隐藏）；仅项目组头 ⋯「删除工作区项目」（与 ProjectSelect 行菜单同件 use-delete-workspace，承载未清阻断）显式整删 `projectsRoot/<slug>`（含 gui/tui 私有态）并清隐藏档/指针/钉，用户项目源目录不触碰 | `src/serve/daemon.archive.test.ts` + `src/serve/retention.test.ts` + `gui/src/sidebar/project-menu.test.tsx` | 2026-12-25 用户报障「清理归档最后会话会顺便清理 projects 文件；只有主动删除工作区才清理 projectRoot 相关文件；项目文件夹菜单增加删除工作区项目按钮」 |
| 透明背景第一层图标按钮 hover 透底：亮暗均半透明前景混色（不铺不透明 `surface-under` 实灰） | `gui/src/app-background.test.ts` | 2026-12-25 用户报障「透明背景下按钮图标 hover 还是原始灰色」 |
| 字体预设清单内拉丁字族全量内置 woff2（缺 @font-face 即回归）；纯 CJK/平台专属族按本机探测过滤、缺失隐藏；界面/代码预览样张含数字与符号 | `gui/src/font-bundled.test.ts` + `gui/src/font-availability.test.ts` + `gui/src/settings/__tests__/FontRow.test.tsx` | 2026-12-25 用户报障「gui 主题有些字体类型没有作用」；同时吸收行业热门预设（Mona Sans / Google Sans Code 等） |
| 首方 CLI 安全放行（guard acceptEdits） | `src/harness/security/cli-allow.test.ts` + `src/harness/security/guard.cli.test.ts` | 仅单条简单命令 + 白名单子命令；read-only 保持拒绝；deny 规则与破坏性/自进程击杀底线先行 |
| host-local 写入（远程会话 `write/edit host:'local'`） | `src/harness/security/chain.host-local.test.ts` + `src/harness/tools/builtin.host-local.test.ts` | 白名单含 `tmp/**`；审批 host 维度（`guard.host.test.ts`）；无会话快照/记忆副作用；ReadGuard `local:` 命名空间 |
| Creator 技能/按钮映射（16 目标 → `sunshinex:*-creator` 实体 chip） | `src/harness/creator-skills.test.ts` + `gui/src/settings/__tests__/CreateInChat.test.tsx` | 四步协议 + 选项发现/用户想法校验；插件技能英文守卫 `prompt-language.plugins.test.ts` |
| 侧栏页签统一空态：大号加黑标题 + 可选小号简短说明（无图标），上下左右居中；全部页签走 `BoardEmptyState` 单点 | `gui/src/tabs/empty-state.test.tsx` | 2026-12-25 用户裁定「侧栏所有页签统一一下无内容时的显示……上下左右居中显示」 |
| 智能体团队页：团队卡同智能体卡样式（图标 + 标题/名称/来源徽标 + 描述行，无详情；编辑/删除图标在开关左侧）；成员改下拉筛选框（输入过滤、已选显 ✓、选中落卡片、卡片可移除）；领导者下拉选项=图标+名称+id 描述（同成员下拉），选中态=图标+名称；智能体执行器下拉同样带筛选框；带筛选下拉高度约 4 个双行选项（224px），翻转按实际渲染高度判定、下方够放时朝下展开；成员筛选占位文案不带省略号 | `gui/src/settings/__tests__/TeamsPane.test.tsx` + `gui/src/settings/__tests__/AgentsPane.test.tsx` | 2026-12-25 用户裁定「智能体团队的样式要和智能体一样……领导者也显示成图标和名称的形式；去掉三个点；下面显示不全就显示到上面；智能体的选择执行器也加上筛选框；下拉高度降到 4 个」 |
| 全局弹窗/特殊弹窗纵向滚动条：贴外缘且出现不横推内容（EditorModal 滚动面内距下移 fields、Search 弹窗内距下放列表，弹窗滚动面统一 `scrollbar-gutter: stable` 且右内距扣 5px 保持内容左右等距）；筛选下拉/标签搜索弹窗等固定搜索区在上，纵向滚动条只属下方选项/结果列表，不越过搜索区上界 | `gui/src/modal-scrollbar.test.ts` + `gui/src/settings/__tests__/TeamsPane.test.tsx` | 2026-12-25 用户裁定「全局所有弹窗纵向滚动条贴着边，不贴里，避免显示滚动条时内部元素位移」；同日追加「特殊弹窗纵向条不要超过固定上界，比如搜索区」 |
| computer-use 桌面操作悬浮指示器（Windows 最上层顶部居中：产品动态图标=内部轨道环星盘呼吸（幅度可见）+中心圆滑鼠标指针三角，外部第一版聚焦高亮束光旋转（窄高亮区）+内壁小范围反射同角同步；下方气泡平面纯色+纯阴影（无边框无毛刺、不拟物）；下方气泡显示当前控制动作 purpose；daemon `onFrame` 全量帧驱动，跨会话/主窗最小化常驻；动作完成后延迟 3s 渐出收起、新动作到达续场；显示/隐藏均渐入渐出；样式随应用明暗主题切换（win:theme-bg 背景色亮度判定，亮色浅玻璃/暗色深玻璃）；不抢焦点、点击穿透、不进任务栏）；应用内顶栏控制徽标已退役 | `shell/src/lib/computer-use-overlay.test.ts` | 2026-12-26 用户裁定「computer-use 执行时在 Windows 桌面最上层顶部显示产品动态图标（内部鼠标指针指标类似圆滑小三角），下方气泡显示当前执行的操作（已有方法动作说明）」；同日裁定「去掉原来的应用顶部提示；优化动态图标（内部星环呼吸、外部恢复第一版高亮光旋转且外侧无毛刺）；操作后延迟几秒关闭；显示和隐藏都有渐入渐出效果；样式随明暗主题变化；气泡边框无毛刺且平面不拟物、上方高亮区聚焦不铺满、保留光映射与呼吸感」 |
| 开机画面星环弧线 4× 超采样离屏 canvas 高质量降采样（核心呼吸/卫星公转仍 SVG 动画；退役 CSS 缩放+blur 预滤） | `gui/src/boot-splash.test.ts` | 2026-12-26 用户报障「产品启动时的星环有毛刺感」 |
| 产品语言词库基座（P0）：语义 key/消息元数据/双语全量覆盖/占位符与复数变体/needsDescription 双语 description/查询索引与壳 JSON 新鲜度 | `src/i18n/index.test.ts` + `src/i18n/validate.test.ts` + `src/i18n/format.test.ts` + `src/i18n/generator.test.ts`；生成器新鲜度 `node scripts/i18n-build.mjs --check` 接入 `pnpm arch-check` | 旧 `t(en, zh)` 桥、旧 `I18N_CATALOG` 扫描器与 `--labels` 在 P0 保留，P4/P5 清除 |
| 产品语言 P1（核心词库+GUI 先行）：common/approval/settings/agent/sunx/team 域 key、controls/AgentsPane/SettingsForm/导航/搜索迁 msg 与 describe、entryTexts 双语访问器、--labels 新目录优先并查 | `src/i18n/messages.coverage.test.ts` + `src/i18n/index.test.ts` + `src/cli/commands/i18n.test.ts` + `gui/src/settings/__tests__/settings-defaults.test.ts` + `gui/src/i18n-adapter.test.ts` | P1 逐字迁移规则（不改写措辞）由 Ruling 记录；文案打磨归 P4 |
| 产品语言 P2（daemon 结构化提示 sidecar）：sidecar 全链线程（SessionEvent/KernelEntry/seg/journal/快照）、共享渲染器 renderNoticeText+userNotice（daemon 英文规范串铸 sidecar）、GUI localizeNotice 委托（模式表冻结为 legacy）、BatchA notice 事件族与 BatchB /memory 族端到端迁移 | 守卫=`src/i18n/render.test.ts` + `gui/src/i18n-notice.guard.test.ts` + `src/serve/emission-sites.test.ts` + `src/serve/session.sidecar.test.ts` | 备注=PATTERNS 只减不增（LEGACY_PATTERN_COUNT 冻结锚）、emission 位点 allowlist 只减不增（事件构造+捕获闭包+reactor emit 族双向相等；src/tui 泵面自产发射即 t() 双语，非 daemon sidecar 契约面不扫描）、tool-row 双路径（事件帧+内核条目+快照三面同携）、P5 清表方向 |
| 产品语言 P3（CLI/TUI/壳接入）：壳 catalog artifact 平拷贝+读取器+托盘/未命名会话/对话框迁键（对话框补英文形态）、CLI usage 块与 flag 错误入词库（{languages} 占位符参数化,注册表驱动保持）、TUI 恢复面 sidecar 收口+/compact 族+运行态标签+/status 账本行入词库、语言选项注册表化（LocaleDefinition.label 驱动 GUI 选择器,值域 zh-CN→zh 兼容存量） | 守卫=`src/i18n/shell-source-sync.test.ts`（壳兜底表↔词库逐字同源漂移）+ `shell/src/lib/catalog.test.ts` + `shell/src/lib/lifecycle.test.ts`（catalog 注入断言）+ `src/tui/commands-session.resume-sidecar.test.ts`（恢复面/sidecar 通道锚）+ `src/i18n/messages.coverage.test.ts`（cli.usage.text/flag 错误/tui.compact.activity/tui.status.ledger 键值锚）+ `gui/src/settings/__tests__/settings-language-registry.test.ts`（选择器注册表派生）；CLI/TUI 行内文本锚=`src/cli/flag-validation.test.ts` + `src/cli/worktree-launch.test.ts` + `src/cli/entry-resume.test.ts` + `src/tui/session.skill-command.test.ts`；生成器新鲜度沿 P0 `node scripts/i18n-build.mjs --check` 接入 `pnpm arch-check` | 备注=P4 积压登记：TUI chrome 面（slashHelp/SLASH_DESCRIPTIONS/KeyHints/App.tsx）与 CLI 命令面余量 t()；live 命令回执臂 `src/tui/chat-projection.ts:87`/`:112` 调 `localizeCommandResultText(...)` 未传 `e.i18n`（仅恢复面 commands-session.ts:145 传了；今日休眠——daemon 未铸命令回执 sidecar，P4 铸 /compact sidecar 时 live 与恢复面将分歧，属 P2 退出条件治理的跨面一致性问题）；`src/tui/command-entry.ts` done/failed 回执内联 `t()` 兜底与已注册 `tui.compact.done/failed` 键值重复、无机械锚钉住同源（P4 收口统一闭包形态）；GUI 聊天迷你表对 `gui/src/pages/chat/tool-entry-data.ts:173`（`'/compact': ['Compacting context','上下文压缩中']`）既存未触；对话框 en 形态为新写规范串（许可值变,修硬编码中文）；emission allowlist 不受本阶段影响（TUI 面不在扫描域）；主仓 `docs/agents/RULE-ANCHORS.md` 归并在合并环节处理 |
| 产品语言 P4a（daemon 铸造收口与 legacy 表清零）：/compact 四件套（tui.compact.*→notice.compact.* 改名复用+状态校验铸造+live 臂接线）、/plan 族七键、exit_plan 裁决回执四键走旁车字段线程（userNotice 铸随 ExecResult.i18n→tool-result 事件→内核条目平行字段三面同携——模型可见链行英文逐字不变）、skills-rm/archive/status/命令中断泛式 15 键、群控制三键沿房间命令行 i18n 增量字段、远程 stages 十键沿 RemoteTestStage.i18n 增量字段（HTTP JSON 纯增量;进行中省略号不入键模板,GUI localizeNoticeProgress 按原始行尾态补回）;GUI legacy 模式表清零退役（LEGACY_PATTERN_COUNT=0 终值锚）;emission allowlist 收缩至双向相等 | 守卫=`gui/src/i18n-notice.guard.test.ts`（表清零终值锚,contextBlock 整块豁免分支非 PATTERNS 行不受锚管辖）+ `src/serve/emission-sites.test.ts`（发射位点 allowlist 双向相等）+ `src/serve/session.sidecar.test.ts`（真链旁车三面同携+链行红线:observation 恒英文且无 i18n 键）+ `src/i18n/render.test.ts`（sidecar 优先/legacy 兜底解析序单点） | 备注=exit_plan 旁车字段线程为链行红线先例（sidecar 永不进 observation/模型视图）;contextBlock 整块=有据豁免（结构化动态块逐行标签+数字参数化收益低,P5 落英文原文）;无旁车旧档回执 zh 界面英文原样=spec §5.4 既定取舍;daemon 文案同源纪律由 sidecar 铸造面取代（词库双语逐字钉 `src/i18n/messages.coverage.test.ts`）;P4c TUI chrome+CLI 命令面/P4d creator skills --keys 切换与扫描器收缩待产出;主仓 `docs/agents/RULE-ANCHORS.md` 归并在合并环节处理 |
| 产品语言 P4b（GUI 全量清扫）：gui/src 内联 `t()` 位点 15 批次（核算+迁移）迁词库——位点 2282→0 清零（occurrence 口径,sweep-manifest.files 终态空、--check 双向相等）;每批值保真逐文件对账准出（--coverage 三桶恒等式 pairs===covered+exempt+uncovered,covered=`I18N_QUERY_INDEX` (en,zh) 值精确命中,批内 `--file` 零 uncovered 才迁）;settings-search.ts 词库 BiText 外表（SPECIAL_ROWS 等 {en,zh} 字面量）10 对登记 P4d 表头拆分辖区 | 守卫=`src/i18n/sweep-coverage.test.ts`（spawn `scripts/i18n-sweep-coverage.mjs`：--check 位点 allowlist 双向相等+--coverage 值保真逐文件对账/exempt 桶归类）+ `gui/src/i18n-notice.guard.test.ts`（LEGACY_PATTERN_COUNT=0 终值锚沿 P4a,contextBlock 整块豁免分支非 PATTERNS 行不受锚管辖）+ `src/i18n/messages.coverage.test.ts`（词库双语逐字锚沿 P4a） | 备注=exempt 面清单缺省空（文件级豁免逐条登记理由;测试夹具经 --manifest 注入临时副本,不触仓内契约文件）;扫描域外=gui/src/i18n.ts（doc 注释提及零调用）与 gui/src/i18n-notice.ts（零匹配）;settings-search 10 对留 uncovered 桶保可见（豁免即隐没,P4d 收口时随表头拆分迁移）;位点清零后 gui 面值保真由旧目录删除对账+settings-search 10 对 P4d 登记承接（Vacuous true 语义收口,`src/i18n/sweep-coverage.test.ts` 头注终态核算）;P4c TUI chrome+CLI 命令面/P4d creator skills --keys 切换与旧扫描器收缩待产出;主仓 `docs/agents/RULE-ANCHORS.md` 归并在合并环节处理 |
| 产品语言 P4c（TUI/CLI/src-root 清扫）：TUI 面三批（commands-* 回执/slashHelp/描述/键位/状态/format/session 余量/组件长尾）+ CLI 命令面三批（providers/channels/sunx/skills-install→中量→长尾,24 文件;usage 块单键先例、错误信封 sidecar 化范式）+ src-root 引擎显示面 30 位点（catalog/loop/graph/harness 域前缀就近映射）——sweep 显式清单域（gui/src+src/tui+src/cli+src-root 11 枚举文件）`\bt\(` 位点 633→23 终态（Task 0 建账基数→终态,--check 双向相等）;残量 23=7 join 连接符（语言相关参数渲染缺口,P4d 输入 §九）+5 注释命中+1 模板串假阳性+1 提示词 goal+2 动态串（settings.ts:618 P4d 输入 §十）,逐位点豁免理由登记 P4c Task 9 报告;`--json` 信封本地化 usage 预存怪癖登记 P4d 输入 §八 | 守卫=`src/i18n/sweep-coverage.test.ts`（--check 位点 allowlist 双向相等+显式清单域「无泛走」锚+--coverage 三桶恒等式,域成员经 --coverage --file 可解析断言不钉单文件计数）+ `scripts/i18n-sweep-coverage.mjs`（--sites/--pairs/--coverage/--check 四模式单点）+ `src/i18n/sweep-manifest.json`（shrink-only 位点 allowlist,exempt 恒空） | 备注=值逐字红线全批保持（批G 27 键×en/zh 54 渲染逐字节全等探针先例）;旧 KV 目录（src/i18n-catalog.generated.ts）终态 39 对=残量 t() 位点对 30+域外双语元数据表 9（harness/prompts/registry.ts 标题 7+catalog/sunx.ts 模板 2）,P4d 扫描器退役前提=对数归零或逐对豁免登记;P4d creator skills --keys 切换+i18n-notice 退役待产出;主仓 `docs/agents/RULE-ANCHORS.md` 归并在合并环节处理 |
| 产品语言 P4d（裁定终态）：值逐字红线解除面=批D 术语收敛九键+上下文构成族口径统一（批D2 清单外残留术语 rider）;CLI `--json` 信封 usage 恒英文（批A,prompts/rules 八位点）;creator 十四技能 `--keys` 切换、zh 歧义有界集终局消除（批B）;settings-search 键化消表（批C,KV -23 对）;同值键终判（批E,合并 43 组/48 键五面删除,保留 39 组逐组登记 p4d-inputs §二,生成器 `same-value key pairs: 39` 非门禁提示行）;locales 源排序归一（批F）;`formatList` 列表渲染+join 七位点收口（批G,位点 -7）;残量显示面清口（批H,QueuePanel/session /init goal/PROMPT_SLOTS title 入词库,KV 终态 2 对）;applySettings 错误结构化、动态串位点收口（批I）;两守卫落地（批J）——真实 `t()` 调用归零,sweep 残余全为注释/模板串伪影,词库 2701 keys | 守卫=`scripts/i18n-sweep-coverage.mjs --check` 单入口（位点 allowlist 双向相等+守卫①禁词上屏扫描 25 hits/25 exempted/0 unexempted+守卫②gui 裸双语字面量扫描 0 literal pairs <= 基线 0）+ `src/i18n/sweep-coverage.test.ts` + `scripts/i18n-guards.mjs`（BANNED_EXEMPTIONS 双向相等）+ `src/i18n/messages.coverage.test.ts`（词库双语逐字）+ `node scripts/i18n-build.mjs --check`（生成物新鲜度,接入 `pnpm arch-check`） | 备注=值逐字红线解除范围仅批D/批D2 裁定词表;KV 终态 2 对=`src/catalog/sunx.ts` `BUILTIN_SUNX_TEMPLATES` name/description 双语元数据豁免（p4d-inputs 附录在案,P5 随旧 KV 目录/扫描器退役）;格式化域单点豁免（连接符/日期/数字格式规则,新增语言需在 `formatList` 单点扩展）;P5 待产出=`t(en,zh)` 桥/旧 KV 目录与扫描器/`--labels`/`gui/src/i18n-notice.ts` 整文件退役;主仓 `docs/agents/RULE-ANCHORS.md` 归并在合并环节处理 |
