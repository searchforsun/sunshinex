# 工具执行环境与隔离安全分析

- 日期：2026-12-21
- 状态：分析文档（四轮收敛：现状盘点 → 行业对标 → 能力影响评估 → 强制力分级与能力保全修订）；路线 1/4/5 一期已落地 `docs/superpowers/plans/2026-12-21-exec-isolation-phase1.md`，路线 2/3 二期已落地 `docs/superpowers/plans/2026-12-21-exec-isolation-phase2.md`；残留 roadmap：Windows AppContainer、Linux 内核段、env passthrough settings 键（一期半候选）
- 关联：AGENTS.md §11（长任务取向）/ §13（平台兼容性目标）/ §9（实证验收纪律）；`docs/PLATFORM.md`（子进程执行收敛面）；`src/harness/security/`（chain / guard / policy / landlock / modes / sandbox / ssh-sandbox）

## 1. 背景与问题

三个递进问题：①当前工具执行环境是怎么执行的——沙箱还是本地终端？②主流产品怎么做执行与权限，现状是否够？③若做严，是否影响能力？

结论先行：**命令直接在本机终端执行（spawn 宿主 shell 子进程），不是容器沙箱**；防护在执行前的应用层安全链。默认档（acceptEdits）人工值守用法与 Claude Code 默认模式同档、个别面更严；**自动化用法（full-access / 后台任务 / 子智能体批量跑）不够**——Windows/macOS 无内核围栏、全平台无网络出口管控。做严不必然伤能力，行业已把能力损失设计掉，且换回更高的自动化上限；前提是两条纪律：**收紧只打不可逆通道、每次收紧带可读 reason 与升级口**，以及**强制力分平台如实标注**（Linux 内核可强制、macOS 随 Seatbelt 可强制、Windows host 口径仅 advisory）——凡不可强制的面不冒充围栏，假围栏比无围栏更糟（制造虚假安全边界，违 §9 实证精神）。

## 2. 现状盘点

### 2.1 执行链路

```text
模型发工具调用
  → ToolRegistry.execute (src/harness/tools.ts:147)
      ① safety.evaluateAsync —— 安全链判定，不放过即 COMMAND_DENIED
      ② 构造 RuntimeSafetyGate（execCwd / execCommandAllowed / execWrap / run）
      ③ tool.executor 实际执行
      ④ safety.maskResult —— stdout/stderr 凭据脱敏出链
  → SafetyChain.run (src/harness/security/chain.ts:620)
      ⑤ execCommandAllowed 隔离子链 git 指针判界（仅隔离子链生效）
      ⑥ landlockWrap 尝试内核围栏包装（Linux 探测命中才非空）
  → ProcessSandbox.exec (src/harness/security/sandbox.ts:55)
      ⑦ execFile/spawn 直接拉起本机 shell 子进程
```

### 2.2 执行底座：`ProcessSandbox` 是 host 直跑，三条 spawn 面形态各异

`src/harness/security/sandbox.ts:12` 类头注：「process 执行后端：命令与文件 IO 的统一执行面；Docker/SSH 后端同接口预留」。要点：

- **命令**：`resolveShell()`（sandbox.ts:341）决议 shell，序：`SUNSHINEX_SHELL` 覆盖 → Windows 探测 Git Bash（`bash -c`）→ PowerShell（`-NoProfile -Command`）→ ComSpec 兜底 → POSIX `/bin/sh`。Windows 实机命中 Git Bash 分支，命令以 `bash.exe -c "<命令>"` 在宿主直接执行
- **文件 IO**：`readFile/writeFile/listFiles` 裸 `fs` 直读直写——Node 进程权限即工具权限，路径边界靠链上判界前置拦截
- **环境**：完整继承宿主 `process.env`（execBackground/execInteractive 在此之上合并注入条目 env，sandbox.ts:192/224）
- **超时**：前台窗口 120s，到点不杀进程转后台任务续跑（长任务取向）；中止走进程树收割（win32 `taskkill /T /F`）
- **三条 spawn 面与 wrap 缝**：前台 `exec`（wrap 缝 sandbox.ts:63）与后台 `execBackground`（wrap 缝 sandbox.ts:185）都有平台中立 launcher 前缀注入点；**`execInteractive`（sandbox.ts:220，外置 agent acp 传输）无 wrap 缝**——外置 agent CLI 自带沙箱且天然需模型端点出网，本分析按「产品自沙箱」假定将其显式划出范围；该假定若不成立（承载无自沙箱的外置面），围栏方案须回头补缝
- **远程形态**：`SshBackend`（ssh-sandbox.ts）与 ProcessSandbox 逐字段对齐（EXEC 三码/120s 窗/转后台/listFiles 形状），`wrap` 显式 NOT_SUPPORTED

### 2.3 防护模型：执行前拦截，不是执行中隔离

`SafetyChain`（chain.ts:84）承担全部应用层防护：

| 面 | 机制 | 锚点 |
|---|---|---|
| 权限档 | `read-only / acceptEdits / full-access` 三档（modes.ts:9） | guard 只读闸门/写分支 |
| 规则引擎 | PolicyEngine 三态 deny → ask → allow，不匹配缺省 ask（policy.ts:24）；Bash 以命令文本为 specifier（guard.ts:270），支持 `Bash(glob)` 规则与会话级 always 登记（guard.ts:262） | settings permissions |
| 命令硬底线 | 破坏性命令黑名单 `dd/fdisk/shutdown/reboot/poweroff/halt` + `curl|sh` 下载执行管道（modes.ts:27-30）；自进程/浏览器击杀底线（2026-12-21 用户报障追加：按 PID 杀自身/父进程、按映像名杀自身运行时或浏览器整族即拒——桌面端应用=浏览器=daemon 宿主同进程，命令面杀宿主=应用重启连坐；`BROWSER_PROCESS_IMAGES`，guard.test.ts 锚）；规则不可豁免、full-access 不豁免（guard.ts:55） | safety floor |
| 路径判界 | realpath 归一防符号链接逃逸（字面∪real 双查）；settings.json/.git/记忆窄口/技能窄口/`~/.sunshinex` 写白名单/worktree 主根拒写/数据目录只读（chain.ts:246 `resolveSafe`） | spec 5.1 判定序 |
| 审批升级 | ask 经 `guard.resolveAsk`（guard.ts:214）；asker 缺失宁停不误；`always` 登记会话放行 | spec 5.1 |
| 出口脱敏 | 凭据模式集替换 `***`（chain.ts:67, maskText） | spec 2.3 |
| 隔离子链 | worktree 专属树 + git 指针越树拒 + 运行期替换 git 命令拒（chain.ts:643） | 子智能体隔离 spec |

### 2.4 OS 级隔离：仅 Linux Landlock（可选降级）

- `landlockWrap`（landlock.ts:83）：`@deepseek-ai/node-addon-landlock-run` self-restrict-then-exec launcher，子进程限「全盘只读 `--ro /` + 白名单可写根」（可写根 = 活动根 ∪ 信任目录 ∪ 会话放行目录 ∪ `~/.sunshinex` ∪ 数据目录 ∪ tmp，chain.ts:494）。包缺失/非 Linux/内核不支持返回 null 原样 spawn；`SUNSHINEX_SANDBOX=off` 一键关
- **grant 接口现仅路径段**（landlock.ts:13 `grantArgs({readOnly, readWrite})`）：网络维度（Landlock ABI 4 起 TCP bind/connect，内核 ≥6.7）待 addon 暴露方可接入；且 `readOnly:['/']` 全盘只读意味着 `~/.ssh`、`~/.aws` 等凭据**文件**照读——凭据防护只封 env 一条通道，叠加网络管控才闭环
- `resolveIsolation()`（landlock.ts:96）：显式声明 → auto = landlock 探测 → `/.dockerenv` 容器标记 → **host**；selfcheck 上屏
- **Windows/macOS 恒落 host 口径**（AGENTS.md §13）：ask 兜底是唯一防线

### 2.5 现状强项（持平或领先项）

审批策略面与 CC/Codex policy 形态同构；路径判界比多数对手细（字面∪real 双查防符号链接逃逸）；出口凭据脱敏对手普遍未做；Linux Landlock 与 Codex Linux 同机制；隔离子智能体 worktree + 插件 act/confirm/observe 声明式安全是差异化亮点。

## 3. 行业对标

| 产品 | 执行隔离（OS 级） | 网络管控 | 审批策略 |
|---|---|---|---|
| Claude Code | sandboxed Bash（开源 sandbox-runtime）：macOS Seatbelt `sandbox-exec`，Linux bubblewrap；Windows 无原生沙箱（WSL2/Docker 引导） | 本地 allowlist 代理（Linux socat），缺省拒绝出网，绕代理直连内核层拦；官方称审批弹卡减少 84% | 权限档 + 沙箱内免批（auto-allow） |
| Codex CLI | 三平台全原生：macOS Seatbelt / Linux Landlock+seccomp / Windows 专用沙箱（`CreateRestrictedToken` 受限令牌 + AppContainer + 专用沙箱用户 + NTFS ACL + runner 二进制桥接） | `workspace-write` 缺省断网，意外目的地触发审批 | approval policy 四档（untrusted/on-request/on-failure/never）× 沙箱三档（read-only/workspace-write/danger-full-access） |
| Gemini CLI | `--sandbox`：Docker/Podman 或 macOS Seatbelt | 容器网络隔离 | 缺省逐条审批；`--yolo` 全自动（建议与沙箱同开，管理面可锁死） |
| Docker Sandboxes | 通用容器沙箱，开箱承载 CC/Codex/Gemini/Copilot 的 YOLO 模式 | 容器网络策略 | 全自动跑在容器里 |
| Devin 类云端智能体 | 每任务一个完整云 VM | 云网络策略 | 无本机审批（VM 即围栏） |

**行业共识架构**：审批策略 + OS 沙箱 + 缺省拒绝的网络出口，三层纵深。核心命题：**沙箱不是防模型的墙，是让「免审批自动化」变得安全的前提**——沙箱内命令免批 → 弹卡率降 → 用户不被逼进 full-access 裸奔档。转向沙箱的原始动因是提示注入 → 数据外渗链。注意代理 allowlist 的强制力来自与内核拦绕过的**成对设计**（CC：绕代理直连内核层拦）——单有代理、没有内核拦绕过的平台上，网络策略只是引导而非围栏。

参考来源（2026-12 调研）：Anthropic sandbox-runtime 开源公告；Claude Code「Securely deploying AI agents」官方文档；OpenAI「Building a safe, effective sandbox to enable Codex on Windows」工程博；Codex 平台沙箱实现解析（zread）；Gemini CLI sandboxing 官方文档；Google Cloud「Secure Gemini CLI」加固指南；nesbitt.io 包管理器沙箱对比；openai/codex#33356（Windows 沙箱 LSASS 句柄泄漏长会话坑）。

**2026-12-21 live 复核**（一期计划执行时点实证，对本表增量；CC sandboxing 文档 lastModified 2026-12-14，Codex permissions 为现行 beta 页）：

- **Claude Code**：四模式（default/acceptEdits/plan/bypassPermissions）之外新增 **auto mode**（分类器自动批准，含「沙箱外重跑不再问」的自动升级面）；Bash sandboxing 已产品化（`/sandbox`）并带 **auto-allow** 沙箱模式（沙箱内命令多数免批）；网络面 = 未放行目的地执行前先问；沙箱覆盖 macOS/Linux/WSL2，**Windows 原生仍无**（引导 WSL2）——本表相关行全部仍成立。官方口径显式降级：**「Bash sandboxing isn't a security boundary」——能选命令者（恶意仓库）可让命令在沙箱外重跑**；沙箱是防误伤面，注入级边界 = 容器/VM。
- **Codex CLI**：老设置（approval_policy × sandbox_mode）之上已推 **permission profiles**（beta，Codex 0.138.0+，`default_permissions` + `[permissions.<name>]`）：文件系统规则（read/write/deny + `:minimal`/`:workspace_roots`/`:tmpdir` 路径宏 + `**/*.env` deny-read glob）∪ 网络规则（域名 allow/deny + 本地代理 127.0.0.1:3128 / SOCKS5 监听 + HTTP(S)_PROXY env 注入 + **本地/私网缺省拒、loopback 须显式 allowlist**——防 DNS rebinding）；`extends` 可组合，不可 extends `:danger-full-access`。平台面：macOS Seatbelt；Linux/WSL bubblewrap+seccomp（Landlock 兼容回退）；**原生 Windows 沙箱已落**（elevated = 专用低权沙箱用户 + 文件边界 + 防火墙规则为最强档；unelevated 弱网络隔离回退），不可强制的策略**拒绝运行**（fail-closed，非静默降级）。
- 对本设计的修正与确认：①路线 3 的「本地代理 + 域名 allowlist + 代理 env 注入」已获两家现行实现**同构背书**（非 CC 一家路线），phase-2 立项依据更硬；②「loopback 恒放行」复核降级为 phase-2 待裁定——Codex 对本地/私网是缺省拒 + 显式 allowlist，phase-2 设计改为「loopback 显式 allowlist（缺省含 localhost/127.0.0.1）」，兼顾开发联调与 DNS rebinding 面；③§5.3③「爆炸半径封顶」按 Anthropic 自家口径收敛为「收窄」（见 §5.3 修订）；④`**/*.env` deny-read glob 列为 phase-2 候选（Landlock `readOnly:['/']` 凭据文件面的收窄杠杆，Codex 已验证该形态）；⑤**一期（env 剥离 / full-access 切档确认 / Windows 探测引导）与两家现行实践同构，零改动**——env 剥离对应 Codex `.env` deny-read 同方向的最小特权收窄，切档确认对应 bypassPermissions 的 safe-environment 确认与 `:danger-full-access` 的「intentional」口径，诚实降级对应 CC Windows 现状（WSL2 引导）；⑥**个性化权限配置面现状核实**：GUI PermissionsPane 已承载 deny/allow 命令规则（项目+全局两级、合并视图、Tool(specifier) 语法校验）+ additionalDirs（DirPicker）——命令族与目录维度可配。缺口两处——**网络维度规则**（域名 allowlist/禁网/loopback）随路线 3 与强制力同期落（§5.5：不先落无强制力的开关），**env 剥离 passthrough 白名单**升 settings 语义键列一期半候选（现有强制力即可兑现，用户裁定是否拉入）。四档权限模型保持粗姿态层，细粒度规则是引擎的输入层，两者正交（Codex profiles 同构：profiles 载细规则、档位独立存在）；⑦**phase-2 立项裁定（2026-12-21，用户）**：缺省姿态 = **opt-in 缺省关**——`networkPolicy` 语义键缺省 off，设置页/会话授权开启后 allowlist 生效（§6.3「auto 档缺省拒绝」原文由此修订：开启后才是缺省拒绝姿态；CC /sandbox 同款采用路径）；loopback = 显式 allowlist（缺省含 localhost/127.0.0.1，复核②落定）；ssh 流用户面**单一开关**——底层 helper 探测命中即注入 ProxyCommand、不命中回退 https 引导登记（细节归 docs/PLATFORM.md，不进用户面）；Linux 强制面评估后**一期不落码**（addon 网络段现路径-only 且属外部包、namespace 属重依赖）——Linux 与 Windows 同落 advisory 并如实标注，macOS 随路线 2 Seatbelt `deny network*` 即内核强制档（§5.5 分级落地形态）。

## 4. 差距评估（按严重度排序）

1. **网络出口管控完全缺失（最大缺口，全平台）**。exec 命令全量继承 `process.env`（含模型 API key 等凭据），任意命令可外发数据；`DESTRUCTIVE_PIPE` 只拦 `curl|sh` 形态不拦数据外发；`maskText` 只管工具出口文本，管不了命令主动外发；Linux 开 Landlock 时 wrap 只授文件根、网络未收（grant 接口亦无网络段）。对手把网络当主攻面（Codex 缺省断网、CC 代理 allowlist），现状把它当不存在。**强制力分平台**：网络「缺省拒绝」只有在与内核拦绕过成对落地时才是围栏——Windows host 口径下 env 代理引导可绕（`--noproxy '*'` / `unset` / 原生 socket 直连），单落代理 = advisory-only，须如实标注（分级见 §5.5）。
2. **Windows 无任何围栏**。Codex 有原生沙箱工程（受限令牌+AppContainer+沙箱用户）；CC 亦无原生方案、引导 WSL2/Docker。现状 Windows = 纯 ask 兜底，与 CC 同档、落后 Codex 一代；而 Windows 是本仓主开发平台。
3. **macOS 无 Seatbelt**。三家头部产品在 macOS 全有内核围栏。架构接缝已就位：`ExecOpts.wrap`（sandbox.ts:63）是平台中立的 launcher 前缀注入点，`seatbeltWrap` 与 `landlockWrap` 并列、`resolveIsolation` 增态即可，成本低。Seatbelt `deny network*` 规则族同时是 macOS 网络强制力的前置——路线 2 承载的不只是文件围栏。
4. **full-access 档无兜底**。对手的 danger 档名下仍有沙箱（全自动但出不了网、写不出白名单）；现状 full-access 在 Windows/macOS 上只有六条命令黑名单。

外置智能体执行面按 §2.2 口径显式划出（产品自沙箱假定），不列缺口。

**判定**：默认档（acceptEdits）人工值守用法够用；自动化用法不够——对一个以长任务无人值守为第一性目标（AGENTS.md §11）的产品，缺口打在要害上：现状「敢真无人跑」的安全边界不存在，`timeoutToBackground`、task 账本、subagent fork 都已造好，缺的是让它们放心跑的围栏。

## 5. 能力影响分析

### 5.1 原则：拦「不可逆通道」不拦「能力」，失败必须「可升级」且「可见」

伤能力的做法有三种：拦了能力本身（断 loopback、剥 PATH）；撞墙制造假失败；以及**静默剥离**——env 不在场不触发任何 ask，工具链以「莫名异常」的方式坏掉，模型拿不到可读 reason 也无从升级，是假失败的隐身形态。设计约束不是「拦得多严」，而是撞墙必须产出**可读英文 reason 入链（模型能换路重试）+ 自动升级通道（转 ask / 转未沙箱重跑带审批）**，凡剥离/拦截清单装配期一次性可观测（日志/自检面呈现，不进提示词链）。这与 AGENTS.md §11「宁可放宽缺省，不靠保守中断制造假失败」直接咬合：放宽的是步数/超时/预算这类假失败源，收紧的是不可逆后果通道，两者合成「敢无人值守」的完整命题。升级 plumbing 现成：`guard.resolveAsk` + 会话 always 登记 + `additionalDirs` 先例（网络可收编为 `additionalHosts` 同款会话授权）。

### 5.2 逐措施能力成本

| 措施 | 会打断什么 | 成熟缓解 | 残余损失 |
|---|---|---|---|
| env 凭据剥离（denylist） | 依赖非标凭据名的合法流（`SSH_AUTH_SOCK` agent 转发、`GOOGLE_APPLICATION_CREDENTIALS` 文件路径——形态匹配漏网，接受不追值扫描）；用户显式 env 覆盖经命令链二次消费（`SUNSHINEX_*` 结构槽，如测试/自检二次拉起） | 只剥凭据形态（`*_API_KEY`/`*_TOKEN`/`*_SECRET`）+ `SUNSHINEX_*`（留 passthrough 白名单口，首版可零条起步按实测补），其余全保（PATH/HOME/JAVA_HOME 等工具链依赖不动）；剥离清单可观测（§5.1）；需凭据命令撞墙升级 ask | 低：发布/部署类低频流多一次审批 |
| 网络缺省拒绝（最大敏感点） | `pnpm install`、git push/pull、下载、API 调试——长任务日常主食；**ssh 类流量不经 HTTP 代理**（`git@github.com:` 形态、scp、rsync-over-ssh） | ①CC 路线：内核拦绕过 + 本地代理 + 注册表白名单（npm/pypi/github 缺省放行）+ loopback 恒放行（本地 web 开发/本地服务联调必需），强制力随平台分档（§5.5）；②ssh：ProxyCommand 注入或引导 https remote 并显式登记限制；③意外目的地触发审批（Codex 路线） | 中低：私有 registry/内网镜像/冷门域名走 `additionalHosts` 会话授权，一次授权会话内不再问 |
| 文件写围栏（Seatbelt/Landlock） | 合法写到工作区外：包管理器全局缓存、ssh known_hosts、工具链自更新 | 内置常见缓存路径 grant（CC/Codex 均有） | 低：冷门落盘位置多一次审批 |
| Windows 容器路线 | 跨边界 IO 延迟、路径映射、容器内工具链重装 | WSL2 生态成熟；CC 同路引导 | 中，但为可选路径（探测到才用），host+ask 兜底不变 |
| full-access 正名 | 无——新增防御面（env 剥离/网络策略）随档豁免，现行行为逐字节保留 | 切档弹窗二次确认（无沙箱兜底/env 全量含凭据/破坏性底线仍生效，三件如实列明）；恢复会话静默回放 + notice 告知档位 | 零 |

### 5.3 反向账：收紧换回的能力

围栏不是能力税，是自动化上限的解锁器：①审批率大幅下降（CC 沙箱开启后弹卡减少 84%，auto-allow/auto mode 是现行产品化形态）；②无人值守成为主场景——现状 full-access 无人值守=裸奔、acceptEdits 无人值守=卡审批等人，围栏让「后台任务+子智能体批量跑」有边界可依赖；③提示注入爆炸半径**收窄**——env 剥离断凭据出屋、网络围栏断外发通道，外渗链被拉长变窄；按 Anthropic 现行口径（§3 复核）沙箱本身是防误伤面非注入边界，注入级边界=容器级。

### 5.4 真损失域（设计不掉，显式框住）

需要广域网络的自主长流（自调研→下载→部署任意云一气呵成）会被域名授权中途停——缓解为授权走会话级缓存；日常就在系统敏感区工作的流（系统配置/跨项目全局改造）本就该人值守，框在 full-access 显式档是正名而非阉割。Windows advisory 档下「广域网络自主长流」实际不设防——与 full-access 正名共同构成诚实口径：该场景本就该人值守。

### 5.5 强制力分级：无人值守自动放行的决策锚

网络与围栏按「强制力」分三级，**自动化免批决策锚等级而非策略存在**——策略存在但不可强制时，后台任务/子智能体不得据此自动免批出网类命令：

| 级别 | 条件 | 网络策略地位 |
|---|---|---|
| 内核强制 | Linux：代理与内核拦绕过（Landlock 网络段/namespace）成对落地；macOS：路线 2 Seatbelt `deny network*` 落地后 | 缺省拒绝可作无人值守免批依据 |
| 引导级 | Windows host（恒）；macOS/Linux 对应强制面落地前 | advisory-only：可绕过，作引导与观测用，不作免批依据，selfcheck/文档如实标注 |
| 无 | 未落任何网络面 | 同上，不冒充 |

隔离口径（landlock/container/host）已有 selfcheck 上屏（landlock.ts:96）；网络强制力等级并列上屏。

## 6. 建议路线（按性价比排序）

1. **子进程 env 凭据剥离（denylist 形态，形态已钉死）**（零能力损失、立即收敛差距①的一半）：`ProcessSandbox` 的 env 合并缝（sandbox.ts:192/224）已存在，子进程 env 改传「原 env − 凭据形态变量 − `SUNSHINEX_*`（passthrough 白名单口）」。allowlist 形态（PATH/HOME 白名单）弃用：Java/Gradle/pnpm 工具链与 Git Bash 运行面依赖大量非白名单变量（JAVA_HOME/MSYSTEM/APPDATA/…），静默断链即假失败。安全价值表述：收窄 env 一条外渗通道——Landlock `readOnly:['/']` 下凭据文件照读，叠加路线 3 才闭环；**full-access 档豁免**——该档无 ask 通道，剥离在场=凭据类命令以裸报错失败的静默假失败（口径见路线 5）
2. **macOS Seatbelt wrap**：`landlockWrap` 同构兄弟 + `resolveIsolation` 增态，复用 `wrap` 注入缝；profile 同时授 `deny network*` + 本地代理端口例外，为路线 3 的 macOS 强制面前置（sandbox-exec 已被 Apple 标记 deprecated，CC/Codex 同款在用，接受并登记）
3. **网络出口策略（平台分档落地）**：代理 allowlist + 注册表白名单 + loopback 恒放行走 CC 路线；强制力分档——Linux 评估 addon 网络段（grant 接口现路径-only，landlock.ts:13）或 namespace 方案成对拦绕过，macOS 依赖路线 2，**Windows host = advisory-only，不作无人值守免批依据（§5.5）**；ssh ProxyCommand 注入或 https 引导；`additionalHosts` 会话授权通道（`additionalDirs` 先例）；新语义键落 `SEMANTIC_KEYS`（§7）
4. **Windows 诚实降级**：对标 CC——探测 WSL2/Docker 可用时 `resolveIsolation` 报 container 并引导；AppContainer 原生沙箱列 roadmap（Codex 已验证可行，工程量大且有 LSASS 句柄泄漏类长会话坑）；「专用沙箱用户 + NTFS ACL」列 roadmap 中间态候选（Codex 组件之一，仍需 runner 服务承载登录，成本不低，列候选不承诺）
5. **full-access 正名**：对标 `--dangerously-bypass` 语义，语义钉死「**豁免本分析新增的防御面、保留既有硬底线、现行行为零削弱**」——env 剥离（路线 1）与网络策略（路线 3）随档关闭（防御面随沙箱姿态走、与审批档解耦；该档无 ask 通道，防御面在场即静默假失败），既有面不动（六条破坏性命令黑名单保留，guard.ts:55 既有口径；Linux Landlock 写围栏保持现行行为）。切档弹窗二次确认即可（确认卡内容说全=三件事如实列明；只在切档动作弹一次，恢复会话静默回放既有口径 modes.ts:32-34 + notice 告知档位不重复弹——重复弹训练 alert fatigue 反稀释提醒价值，且卡无人值守；确认语义落命令通道层，TUI/GUI 同源渲染——AGENTS.md §9）。确认卡文案（两句话封顶——GUI-STYLE 铁律 10；业务影响口径、零底层词汇；外观双语 t(en, zh) 调用时求值——AGENTS.md §14）：

```text
标题：开启完全访问？
  AI 将以你的账户权限执行任意命令，不再逐条确认。
  本机文件与凭据可被读取并外发，部分操作无法撤销。
  [开启完全访问] [取消]

Title: Enable full access?
  The agent will run any command with your account's permissions, without
  asking. Local files and credentials can be read and sent out; some
  actions cannot be undone.
  [Enable full access] [Cancel]
```

**验收口径**（对齐 AGENTS.md §9 实证纪律）：收紧前后跑同一长任务基准集，盯三个数——审批弹卡率（应降）、围栏导致的假失败率（应≈0，全部转化为可读 reason + 升级）、任务完成率（应持平或升）；第三个数掉即设计错误，回滚重设计。**另加对抗回归集**：注入式夹具断言「被拦或升级为 ask」——env 绕代理外渗（`--noproxy '*'`/`unset`/原生 socket）、凭据命名变体（漏网与误剥两侧）、符号链接逃逸、`curl|sh` 管道变体（`bash <(curl …)`/`eval "$(curl …)"`）；落 `src/harness/security/*.test.ts` 并登记 AGENTS.md §15 锚点。selfcheck 增网络强制力等级上屏行（隔离口径已有、网络等级没有）。

**簿记义务**：路线 1/3 新增语义键/环境槽落 `SEMANTIC_KEYS`（AGENTS.md §7）；路线 2/3/4 属新增平台行为，差异与结论登记 AGENTS.md §13 并复核 `docs/PLATFORM.md`。

**宪法对齐**：与 §11「放宽缺省」不冲突——放宽假失败源（步数/超时/预算），收紧不可逆后果通道；凡不可强制面如实标注 advisory，不制造假围栏——虚假安全边界比诚实缺口更难纠（§9）。
