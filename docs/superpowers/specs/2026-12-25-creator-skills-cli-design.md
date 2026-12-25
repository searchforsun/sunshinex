# Sunshinex 引导创建技能（`sunshinex:*-creator`）与 Creator CLI 设计

- 日期：2026-12-25
- 状态：**用户裁定已确认，待实施**
- 范围：`src/cli/`（命令面 + 会话内可用性）、`src/harness/security/`（guard + SafetyChain + host-local 写入）、`src/harness/tools/builtin.ts`（write/edit host 参数）、`src/serve/`（daemon discovery + 刷新帧）、`src/config/`（catalog / shim / discovery / 共享校验）、`shell/`（桌面 CLI 束与启动器）、`gui/src/`（统一「在会话中创建」入口）、`plugins/sunshinex/`（13 个新内置技能 + `plugin-creator` 升级）、文档与测试
- 关联：`2026-12-21-exec-isolation-analysis.md`（`host:'local'` 既有约定）、`2026-11-20-scheduled-tasks-design.md`（在会话中创建先例）、`2026-12-14-dynamic-prompt-slots-design.md`（文件型配置与提示词槽位）

**用户裁定（2026-12-25）**：

1. **不新增内置工具**。低频创建动作不为 agent 提供专属 tool；统一走 **CLI**（agent 用既有 `exec` 调用）。
2. 桌面/CLI/TUI 三形态 **统一 CLI 可用性**：桌面安装包交付 headless CLI + 会话 PATH 启动器；daemon 写全局发现档供应用类命令访问；配置类命令离线走 `catalog/*` 单点。
3. `acceptEdits`/`full-access` 下对**单条简单、白名单子命令的 `sunshinex ...`** 免审批（`read-only` 保持拒绝）；deny 规则与硬底线仍先行。
4. `write` / `edit` 工具补 `host: 'local' | 'session' | null` 参数，与既有 `read` / `exec` 对齐；远程会话中 `host:'local'` 写 daemon 主机文件。
5. 新增 `sunshinex:<name>-creator` 引导创建技能（四步：收集 → 确认 → 执行 → 验证验收）；GUI 设置页与前端弹窗的「在会话中创建」按钮统一用**技能实体 chip** 预填，覆盖设置页 10 项与前端 5 类创建面。
6. 公共产品原则：CLI 与技能不依赖系统 Node/Python/特定 shell 语法；skill 目录不放可执行脚本，CLI 即「可移植的脚本封装」。
7. **参数交互协议（全 creator 技能统一，2026-12-25 补充）**：先只读预扫描当前可用选项（模型/思考强度/权限/工作区/群组/主机/已有条目等）→ 用户可选已有项或提出自己的想法 → agent 对照真实选项与 schema 校验可行性（不可行给原因与替代）→ 用户未指定时给出推荐默认；模型、思考强度、权限模式等运行参数按各对象实际支持范围暴露，不虚构不支持的字段。

**零兼容说明**：本次不改旧配置格式与旧数据。CLI 既有 `--json` 输出形状保持兼容；新增命令面按本文档约定。write/edit 工具 schema 新增 `host` 属于工具契约升级（一次性 tools 前缀断点，见 §8.4）。

---

## 0. 总览

```text
GUI 按钮（设置页 / 弹窗）
  │  预填技能实体 chip ⟦   agent-creator⟧ → [agent-creator](skill:sunshinex:agent-creator)
  ▼
模型按系统提示装载 skill（插件技能 sunshinex:<id>-creator）
  │  四步：收集参数 → 确认摘要 → 调 CLI → 校验 & 验收
  ▼
exec 工具运行 `sunshinex <family> <verb> ... --json`
  │
  ├─ 配置类命令（agents/teams/mcp/plugins/providers/voice-models/external-agents/prompts/rules/skills/settings）
  │    离线：直接走 src/catalog/* 单点（文件原子写 + 同源校验；watcher 通知 daemon 刷新）
  │    特殊：channels / remote-hosts / projects / sunx / expose 必须经运行中 daemon HTTP
  │
  └─ 应用类命令（sunx / projects / remote-hosts / channels / expose）
       读 ~/.sunshinex/daemon.json（port/token?/pid）→ fetch 127.0.0.1 → 复用既有 daemon HTTP handler
```

三层不变量：

- **不新增内置工具、不改工具清单（除 write/edit 的 `host` 参数）**；`exec` 仍是唯一命令入口。
- **不新增业务 HTTP 接口**（现有 `/settings/*`、`/prompts/*`、`/session/new`、`/workspace/*`、`/remote/hosts*`、`/settings/channels`、`/channels/*`、`/expose/*` 已覆盖）；仅补 daemon 刷新通知与发现档。
- **CLI 不改盘上格式、不复制校验逻辑**：一律调用 `src/catalog/*` 的 upsert/remove/enable/probe 函数或 daemon handler 同源实现。

---

## 1. 目标与非目标

### 1.1 目标

1. 用户在设置页 / 前端弹窗点击「在会话中创建」，直接得到一个引用对应 `sunshinex:*-creator` 技能的新会话输入；用户只需在对话里回答/确认，agent 完成创建与验证。
2. 创建过程 4 步固定：**收集需求（含推荐默认/示例）→ 汇总确认（可调整）→ 执行创建 → 验证并交付验收**。
3. CLI 在 TUI、CLI、`serve` 网页版、桌面版会话内**都可执行**，且 agent 无需知道端口/token/安装路径。
4. 敏感操作（full-access 通道、插件代码、公网隧道）在对话确认中明确风险；摘要与报告中不泄露密钥明文。
5. 所有 creator 技能按 §3.2/§3.2.1 执行「预扫描可用选项 → 用户选择或自由想法校验 → 推荐兜底」的参数交互，覆盖各对象支持的运行参数（模型、思考强度、权限模式、审批、安全分类等）。

### 1.2 非目标

- 不提供 agent 专用的内置创建工具（`create_*` 除外：`create_scheduled_task` 保持现状）。
- 不做「自动发现 GUI 当前打开的项目/主机作为默认值」的上下文注入（v1 由 skill 询问或按全局默认；后续可单独增强）。
- 不做 Telegram 的设备码快捷创建（平台无设备码协议）；Telegram 走凭证手动创建。飞书支持 CLI 两段式设备码快捷创建：`begin` 返回授权链接，skill 把链接以 Markdown `[打开飞书授权](verifyUrl)` 发给用户点击，再由 `finish` 轮询并在成功后自动落通道配置。
- 不做远程项目（`ssh://root`）作用域的配置类 CLI 写穿（v1 明确报 `UNSUPPORTED_REMOTE_ROOT`；引导使用全局作用域或本机项目作用域）。
- skill 不携带可执行脚本。

---

## 2. CLI 通用规范

### 2.1 通道与输出约定

- 命令族沿用既有 `sunshinex <noun> <verb> [args]` 形态（`agents` / `mcp` / `plugins` / `providers` / `settings` / `skills` 既有；新增 `teams` / `voice-models` / `external-agents` / `prompts` / `rules` / `sunx` / `projects` / `remote-hosts` / `channels` / `expose` / `paths`）。
- **人类模式（无 `--json`）**：结果表格/摘要走 stdout；诊断与错误走 stderr；退出码 0 / 1（沿用仓内零 exit 2 惯例）。
- **机器模式（`--json`）**：
  - 既有命令保持既有 `--json` 形状（`agents/mcp/providers/skills` 的 `list --json` 等不改）；既有变更命令新增 `--json` 时成功输出 `{ "ok": true, ... }`。
  - 新增命令族统一：
    - 成功：stdout 输出单个 JSON 对象 `{ "ok": true, ... }`；`list` 类为 `{ "ok": true, "entries": [...], "warnings"?: [...] }`。
    - 失败：stdout 输出 `{ "ok": false, "code": "<CODE>", "error": "<English message>", "warnings"?: [...] }`，stderr 为空，退出码 1。
  - 错误码闭集（新增命令至少覆盖）：`INVALID_ARG` / `INVALID`（catalog 校验）/ `COMMENTS`（settings 含 JSONC 注释，结构化写拒绝）/ `NOT_FOUND` / `CONFLICT` / `NO_DAEMON` / `DAEMON_UNREACHABLE` / `UNSUPPORTED_REMOTE_ROOT` / `SPEC_INVALID` / `SPEC_FILE_FORBIDDEN` / `HTTP_ERROR`。
- 新建/测试/探测类命令**永不交互**（不得等待 stdin/TTY）；缺参数直接报错。
- 新命令人类可读文案沿用 `t(en, zh)`；JSON 字段名、error/code 恒英文。
- 除既有 `--scope`/`--root`/`--json` 外，不新增全局旗标。

### 2.2 `--spec-file` 与 `--consume-spec`（复杂内容跨 shell 安全通道）

跨平台 shell 差异（Git Bash / PowerShell / cmd）下多行文本、嵌套 JSON、中文与引号的 argv 转义不可靠；复杂创建/更新统一走**应用托管的规格暂存目录**：

- 暂存目录单点：`specDir = <userConfigDir>/tmp`（缺省 `~/.sunshinex/tmp`）；`sunshinex paths --json` 输出其绝对路径。
- 清单约定：`--spec-file <abs-path>` 读取 JSON 对象作为完整参数；仅允许**直接位于 `specDir` 下、扩展名 `.json`、文件名匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.json$`** 的文件（规范化后必须落在 `specDir` 内；符号链接逃逸拒绝）。
- 文件大小上限 1 MiB（与 daemon JSON body 帽对齐）；非对象 JSON / 未知字段 → `SPEC_INVALID`（未知字段一律报错防拼写静默丢失）。
- `--consume-spec`：CLI 读取完成（解析后、校验前）即删除该暂存文件；仅删除 `specDir` 内文件，否则报 `SPEC_FILE_FORBIDDEN`（不删除）。所有 skill 使用该旗标避免密钥/正文残留。
- 与逐项旗标互斥：出现 `--spec-file` 时，除 `--json` / `--consume-spec` / `--scope` / `--root`（如该命令支持）外的资源旗标一律用法错（exit 1）。
- `specDir` 目录权限尽力 `0o700`（Windows 忽略 chmod）；每次 `paths` 或写规格前确保存在（`mkdirSync(recursive)`）；daemon/CLI 启动时后台清理 `specDir` 中超过 24h 的残留文件（尽力、不阻塞、失败忽略）。
- 写权限边界：本地会话 `write` 到 `<userConfigDir>/tmp/**` 属 `~/.sunshinex` 白名单新窄口（见 §4.4；含规格文件与插件草稿）；远程会话用 `write host:'local'`（见 §4）。
- **跨会话文本载荷约定**：`--body-file` / `--content-file` / `--charter-file` / `--params-file` 及 `plugins install <dir>` 的路径均由 **CLI 进程所在机器**（daemon 主机）解析；远程 workspace 会话不要传工作区路径，改用 `--spec-file`（把 `body`/`content`/`charter`/`params` 放进 JSON 字段）或把插件草稿写到 `specDir/plugin-draft-<id>/`（`write host:'local'`）再 `exec host:'local'` 执行命令。

### 2.3 `sunshinex paths`

```text
sunshinex paths [--json]
```

输出（`--json`）：

```json
{
  "ok": true,
  "configDir": "<userConfigDir 绝对路径>",
  "specDir": "<configDir>/tmp",
  "skillsDir": "<userSkillsDir 绝对路径>",
  "pluginsDir": "<configDir>/plugins",
  "daemon": { "port": 7788, "pid": 12345, "source": "desktop", "alive": true }
}
```

- `daemon` 缺席（无 `daemon.json` 或 pid 失活）时为 `null`；不输出 token。
- 纯本地读/建目录，不要求 daemon。

### 2.4 命令面清单

#### 2.4.1 既有命令族扩展

| 命令 | 变更 |
|---|---|
| `sunshinex agents` | `add` 增 `--model=<model-id>`、`--effort=<effort>`、`--enabled` / `--disabled`；`add/remove/enable/disable` 增 `--json`（`{ok:true,id,scope}`）；`add` 支持 `--spec-file`（`{id,name,description?,memory?,isolation?,executor?,model?,effort?,body?,enabled?,scope?,root?}`） |
| `sunshinex mcp` | `add` 增 `--header=K:V`（可重复）、`--disabled-tool=<tool>`（可重复）、`--spec-file`（`{name, scope?, root?, server:{transport?,command?,args?,env?,url?,headers?,enabled?,disabledTools?}}`）；`add/remove/enable/disable/test/approve/deny` 增 `--json` |
| `sunshinex plugins` | 新增 `install <local-dir> [--as <id>] [--force] [--json]`：校验目录 `plugin.json`（manifest 合法、`id` 与 `--as`/目录一致、非内置保留 id）→ 递归复制到 `~/.sunshinex/plugins/<id>/`（`--force` 才覆盖）；`validate/list/enable/disable` 增 `--json`（`validate --json` 输出 `{ok,errors,warnings}`） |
| `sunshinex providers` | `add/set` 增 `--api-key=<key>`（非交互；`key` 交互命令保留给人类）与 `--spec-file`；`model add <provider> <model>` 增 `--display-name`、`--context-window`、`--max-output-tokens`、`--supports-images`、`--supports-video`、`--reasoning-effort`、`--tier`、`--params-file=<json>`；新增 `model test <provider> <model> [--json]`（复用 `config-handlers.providers` 的 model-test 逻辑）；变更与 `test` 增 `--json` |
| `sunshinex skills` | **修复分发 bug**：`sunshinex skills remove <plugin-id>` 当前被路由到 `runSkillsInstall`（仅认 `install`），改为统一走 `runSkillsCommand`（`list` / `remove` / `install` 三路分流）；`install` 增 `--json` |
| `sunshinex settings` | 保持现状（`voiceInput` 等语义键写入用 `set`） |

#### 2.4.2 新增配置类命令族（离线可用，走 `catalog/*`）

所有族支持公共目标旗标 `--scope=global|project`、`--root <dir>`（缺省 project 且 `root=process.cwd()`，与既有 `resolveTarget` 一致）、`--json`；`add`/`set` 支持 `--spec-file`/`--consume-spec` 与 `--json`。

| 族 | 用法（关键旗标） | 数据单点 / 说明 |
|---|---|---|
| `teams` | `list [--scope --root --json]`；`add <id> --name=<n> [--description=<d>] [--version=<v>] [--members=a,b] [--lead=<agent-id>] [--body-file=<path>] [--scope --root --json]`；`remove\|enable\|disable <id>` | `catalog/teams`；`id` 严格 kebab；`members` 必填非空、`lead` 必须在 members 内；`add` 为 upsert（同名覆盖） |
| `voice-models` | `list`；`add <name> --base-url=<u> --model=<m> [--mode=stream\|batch] [--api-key=<k>] [--params-file=<json>] [--scope --root --json]`；`update <name> ...`；`remove\|enable\|disable <name>`；`test <name> [--json]` | `catalog/voice-models` + probe 单点（与 `/settings/voice-models/probe` 同源）；`test` 返回 `{ok,error?}`；总开关由 `settings set voiceInput on` 控制 |
| `external-agents` | `list`；`add <id> (--preset=<preset> \| --command=<cmd> [--name --description --arg=<a>... --env=K=V... --dialect --approval --login-hint --probe-arg=<a>...])`；`update <id> ...`；`remove\|enable\|disable <id>`；`test <id> [--json]` | 恒全局（无 scope/root）；`list --json` 同时输出 `entries` 与可选使用的 `presets` 供选项发现；`catalog/external-agents` + probe 单点；`add/update` 支持 `--spec-file`（`{id, preset?, name?, description?, command?, args?, env?, dialect?, approval?, loginHint?, probeArgs?}`） |
| `prompts` | `list [--scope --root --json]`；`get <slot> [--scope=global\|project --root --json]`；`set <slot> --scope=global\|project [--root <dir>] [--mode=append\|replace] (--content-file=<path> \| --spec-file=...) [--json]`；`delete <slot> [--scope --root] [--json]` | `catalog/prompts`（将 `serve/config-handlers.ts` 的 PUT/DELETE 组装与校验逻辑下沉至 `catalog/prompts.ts` 供 CLI/HTTP 共用，HTTP handler 变薄）；slot 仅七值；正文用户语言不限；`delete` 缺档报 `NOT_FOUND`（与 HTTP 404 一致） |
| `rules` | `get [--json]`；`set (--file=<path> \| --spec-file=...) [--json]` | 全局 `AGENTS.md`（路径同 `globalAgents` 目录键，缺省 `~/.sunshinex/AGENTS.md`）；复用 `harness/context/loader.ts` 的 `readGlobalAgents`/`writeGlobalAgents`；`get --json` 返回 `{ok,path,exists,content}`（调用方决定是否打印正文；skill 不向用户回显未脱敏内容） |

#### 2.4.3 新增应用类命令族（需运行中 daemon，经 HTTP）

所有族要求 `daemon.json` 发现；无 daemon → `NO_DAEMON`（stderr 引导「打开桌面应用或运行 `sunshinex serve`」）；连接失败/超时 → `DAEMON_UNREACHABLE`。所有命令支持 `--json`；复杂输入支持 `--spec-file`/`--consume-spec`。

| 族 | 用法 | 对应 daemon 接口 |
|---|---|---|
| `sunx` | `list [--json]`；`create --name=<n> [--root=default\|<abs>\|ssh://...] [--group=<id\|name>] [--charter-file=<path>] [--model=<model-id>] [--effort=<effort>] [--mode=read-only\|acceptEdits\|full-access] [--json]`；`groups list [--json]`；`groups create <name> [--json]`；`groups rename <id> <name> [--json]`；`templates list [--json]` | `GET /sunx/sessions`；`GET /sunx/groups` + `POST /session/new {root:'default' 缺省, kind:'sunx', name, charter?, groupId?}`；`POST /sunx/groups`、`PATCH /sunx/groups/:id`；`GET /settings/sunx-templates`。`--group` 非 id 时按名称（精确匹配，大小写不敏感，同 GUI 冲突口径）解析；未命中报 `NOT_FOUND`（提示先 `groups create` 或 `groups list`）。`create --spec-file`：`{name, root?, group?, charter?, model?, effort?, mode?}`。**运行参数覆盖**：`--model`/`--effort`/`--mode` 在创建成功（得到 sessionId）后经既有会话端点依次应用 `POST /session/:id/model {model}`、`POST /session/:id/effort {effort}`、`POST /session/:id/mode {mode, confirm:true}`（仅显式传参才调用；`mode` 不支持 `plan`，`full-access` 由 skill 确认后 CLI 传 confirm）；任一步失败返回 `{ok:false,code:'RUNTIME_OVERRIDE_FAILED',sessionId,step,error}` exit 1（会话已创建，报告用户可重试）；成功返回 `{ok:true,sessionId,model?,effort?,mode?}` |
| `projects` | `list [--json]`；`add (--path=<abs> \| --remote-host=<host-id> --path=<abs>) [--name=<display>] [--json]` | `GET /workspaces`；`POST /workspace/create {path}` 或 `{remote:{hostId,path}}`；若 `--name` 提供且不等于根目录 basename（远程按远程 path basename）再 `POST /workspaces/rename {slug,name}`（与 GUI 同链）。返回 `{ok,root,slug,name}`；rename 失败输出 `{ok:false,code:'HTTP_ERROR',root,slug,error}` 并 exit 1（可重试 rename）。新项目在首个会话前不出现在侧栏属既有语义，skill 报告需说明 |
| `remote-hosts` | `list [--json]`；`add --host=<hostname\|alias> [--username=<user>] [--name=<n>] [--port=<n>] --auth=agent\|key\|password [--key-path=<p>] [--key-passphrase=<s>] [--password=<s>] [--test] [--json]`；`update <id> ...`；`remove <id>`；`test <id> [--json]` | `GET/POST/PATCH/DELETE /remote/hosts*`、`POST /remote/hosts/:id/test`。`host` 无 `@` 且给 `--username` 时组合 `user@host`；未给 `--name` 时取 host 去 `@` 前缀后段（同 GUI）；`--auth=password` 创建必须提供 `--password`，`key` 可空 `keyPath`；`add --test` 创建后立即调 test。`test` 透传 `{ok,state?,error?}`；统一退出码约定：诊断型测试（类似 `mcp test`/`channels test`）HTTP 200 + `{ok:false}` 时 CLI 退出 0、JSON 原样 `ok:false`；鉴权/网络层失败（非 200 / 连接失败）exit 1。`add`/`update` 返回视图含明文凭据时 JSON 中**脱敏移除** `password`/`keyPassphrase`（只留 `hasPassword`/`hasPassphrase`） |
| `channels` | `list [--json]`；`add --platform=feishu\|telegram [--name=<n>] [--secret=<s>] [--app-id=<id>] [--root=auto\|<root>] [--mode=read-only\|acceptEdits\|full-access] [--model=<m>] [--effort=<e>] [--allow=first-user\|list\|all] [--allow-user-id=<u>...] [--allow-chat-id=<c>...] [--session-kind=sunx] [--charter-file=<path>] [--commands=<csv>] [--json]`；`update <id> ...`（读-改-写）；`remove <id>`；`test <id> [--json]`；`permissions <id> [--json]`；**`quick-create begin [--spec-file=<path>] [--json]`**；**`quick-create finish <deviceCode> [--spec-file=<path> \| 同上通道参数旗标] [--timeout=<sec>] [--json]`** | 手动：`GET /settings/channels` + `PUT /settings/channels {channels:[...]}`（整表提交；缺省值对齐 GUI：`root:'auto'`、`mode:'read-only'`、`enabled:true`、`allow.kind:'first-user'`、`sessionKind` 缺席=standard、`commands` 缺席=全开）；新 id `newId(platform)`（`<platform>_<uuid>`）；写入前按共享 `channelIdentityKey`（feishu=ident.appId，telegram=secret）查重，撞重 `CONFLICT`；`remove` 用 `DELETE /channels/:id`（含绑定/域清理）；`test`/`permissions` 调对应 GET/POST，诊断结果 `{ok:false}` 时 exit 0。`--spec-file` 可为单条对象或 `{channels:[...]}` 整表（支持后续扩展）。**飞书快捷创建两段式**：`begin` → `POST /channels/quick-create/begin`，输出 `{ok,deviceCode,userCode,verifyUrl,expiresInSeconds,intervalSeconds}`（若带 `--spec-file` 先按通道 schema 本地校验除凭证外的字段，避免用户授权后才报参数错；不消费该文件）；`finish` → 先校验通道参数/查重（除 appId 撞重需授权后知），再按 `intervalSeconds` 轮询 `POST /channels/quick-create/poll {deviceCode}` 直到终态（`--timeout` 缺省 ≤ min(expiresInSeconds, 600)，钳制 30–600s）；`success` 后以返回的 `appId/appSecret` 作为 feishu 凭证（`ident.appId`/`secret`）读-改-写整表落盘，复用快速创建后自动测试逻辑（失败仅告警不撤销；`name` 为空且测试返回 `botId` 时静默回填 name，与 GUI 同款）；返回 `{ok:true,id,name,platform,appId,test?}`（**不返回 appSecret**）；`denied`/`expired`/`error`/超时 → `{ok:false,code:'QUICK_CREATE_DENIED'\|'QUICK_CREATE_EXPIRED'\|'QUICK_CREATE_ERROR'\|'QUICK_CREATE_TIMEOUT',error}` exit 1。快捷创建平台恒为 feishu，不接受 `--platform/--secret/--app-id` |
| `expose` | `status [--json]`；`config --host=<domain> --token=<token\|整条安装命令> [--json]`；`config --clear [--json]`；`enable [--start] [--json]`；`disable [--json]`；`start [--json]`；`stop [--json]`；`refresh [--json]` | `GET /expose/status`；`POST /expose/config`（`{host,token}` 或 `{host:''}` 清除）；`POST /expose/config {enabled:true\|false}`、`POST /expose/enable\|disable\|token/refresh`。`config` 复用共享 `extractTunnelToken`（正则 `/eyJ[A-Za-z0-9_-]{20,}/`，与 GUI 同源）并从整条安装命令提取 token；输出不含 token（只显示 `customHost`/`customEnabled`/状态/URL）。`enable`：先 `{enabled:true}`；若当前 `status !== 'off'` 或显式 `--start` 再 `POST /expose/enable` 重生；`disable`：`{enabled:false}` 后若隧道在跑则 `POST /expose/enable` 回落快速隧道（对齐 GUI onRefreshLink）；`start/stop/refresh` 直接对应 POST |

补充约定：

- **应用类创建后的 GUI 立即刷新**（§6.4）：daemon 现有写面已广播 `config-changed`（workspaces/remote-hosts/settings/channels/expose 帧）；补 Sunx/群组/会话创建后的广播（`config-changed {resource:'sessions'}` 与 `{resource:'sunx-groups'}`）并让侧栏订阅刷新。
- **诊断型命令退出码**统一：HTTP 200 且业务结果 `ok:false` → exit 0（结果即诊断）；HTTP 非 2xx / 网络失败 → exit 1 + `HTTP_ERROR`/`DAEMON_UNREACHABLE`。
- **daemon 发现档**：`<userConfigDir>/daemon.json`，`{ "version":1, "port":number, "token"?:string, "pid":number, "source":"desktop"|"serve", "startedAt":number }`，mode 0600；`GuiDaemon.start({ discovery: true, source })` 写入（`serve` 与桌面壳显式传 true；测试直构不传则零写盘副作用）；`close()` 仅当文件内 `pid === process.pid` 时删除。CLI 读取后发请求；HTTP 连接失败时再判 `NO_DAEMON`/`DAEMON_UNREACHABLE`。既有 `serve-token` 行为不变。

### 2.5 共享逻辑单点（禁止在 CLI 复制校验）

| 逻辑 | 单点位置 | 消费面 |
|---|---|---|
| agents/teams/mcp/plugins/providers/voice-models/external-agents 读写 | `src/catalog/*.ts`（已有） | CLI 直接调用；HTTP handler 同源 |
| teams / voice / external-agents 的 CLI 只是薄封装 | `src/cli/commands/{teams,voice-models,external-agents}.ts` | 新增 |
| prompts 覆盖档组装/校验/删除 | 下沉到 `src/catalog/prompts.ts`（现 `serve/config-handlers.ts` 逻辑迁入） | `serve` handler 与 CLI 共用 |
| 全局 AGENTS.md 读/写 | `src/harness/context/loader.ts`（`readGlobalAgents`/`writeGlobalAgents`） | CLI 与 HTTP 共用 |
| providers probe / model-test | `src/config/providers.ts`（probe）+ 抽出 `model-test` 共享函数（现 `serve/config-handlers.providers.ts`） | CLI `providers test` / `model test` 与 HTTP 共用 |
| voice-models probe | 抽出共享函数（现 `serve/voice-models-probe.ts` + handler 校验） | CLI `voice-models test` 与 HTTP 共用 |
| external-agents probe | 抽出共享函数（现 `serve/config-handlers.external-agents.ts`） | CLI `external-agents test` 与 HTTP 共用 |
| channels 单条校验 + 身份查重 | `src/config/channels-schema.ts`（`parseChannelsKey` 已有；新增 `channelIdentityKey` 供 GUI/CLI 共用） | CLI `channels` 与 GUI |
| expose token 提取 + host 归一 | `src/config/expose-input.ts`（新增 `extractTunnelToken`；`normalizeExposeHost` 已在 `serve/expose.ts`） | GUI `MobileExposeDialog` 与 CLI `expose` 共用 |
| 新 id | `src/ids.ts`（`newId`） | channels 建条等（禁止散写 UUID） |
| 插件安装（本地目录校验+复制） | `src/catalog/plugins.ts` 新增 `installPluginFromDir`（manifest 校验 + 原子复制 + 保留 id 检查） | CLI `plugins install` |

### 2.6 会话内可用性（跨三形态）

#### 2.6.1 CLI 可执行文件与会话 PATH

- **npm 安装形态**（TUI/`serve`）：`sunshinex` 已在 PATH；CLI 启动时幂等确保 `~/.sunshinex/bin/` 启动器存在（node 模式：`exec "<node>" "<cli entry>" "$@"`），并把该目录前置进自身 `process.env.PATH`，保证从非安装路径启动也能被会话 `exec` 调用。
- **桌面安装形态**：
  - `shell/esbuild.mjs --app` 新增 headless CLI 束：入口 `src/cli/headless.ts`（不引 TUI/ink/react），输出 `shell/build/app-dist/cli.cjs`；esbuild `external: ['node-pty','cpu-features']`（与 daemon 束一致，打包态由 `resources/node_modules` 解析），`define` 注入版本号。
  - `shell/src/lib/paths.ts` 的 `DaemonPaths` 新增 `cliEntry`（打包臂 `resources/app-dist/cli.cjs`；dev 臂 `dist/cli/headless.js`）。
  - 桌面启动时（`shell/src/daemon.ts` 拿到 daemon 路径后）调用 daemon 束导出的 `ensureCliShim`（或 shell 本地实现同形态）写 `<userConfigDir>/bin/sunshinex` 与 `sunshinex.cmd`：
    - POSIX sh：`#!/bin/sh\nexec env ELECTRON_RUN_AS_NODE=1 "<exe>" "<cli.cjs>" "$@"`（chmod 0755；路径正确转义）；
    - Windows cmd：`@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"<exe>" "<cli.cjs>" %*`；
    - 同时提供 PowerShell 可用的 `.cmd`（PowerShell/cmd 按 PATHEXT 解析）；Git Bash 解析无扩展名 sh 脚本。
  - daemon 启动时把 `<userConfigDir>/bin` 前置到 `process.env.PATH`；会话 `exec` 子进程通过 `childEnvOf(process.env)` 继承 PATH（`env-strip` 不剥 PATH）；`exec host:'local'` 同样经 daemon 进程 env 继承。
  - 启动器生成幂等（内容相同不重写）；路径含空格/引号时正确引用；Windows `.cmd` 不依赖系统 Node。
  - `cliVersion()` 在打包束内无相对 `package.json` 时回退构建期注入的版本号。
- **会话内验证**：`exec` 执行 `sunshinex paths --json` 应成功（所有形态）。

#### 2.6.2 guard 对首方 CLI 的安全放行

新增单点判定 `isSafeCreatorCliCommand(specifier: string): boolean`（建议模块 `src/harness/security/cli-allow.ts`，guard 消费）：

1. **命令形态**：单条简单命令；trim 后非空；禁止换行/回车与 shell 控制/展开符：`;` `|` `&` `<` `>` `` ` `` `$` `(` `)` `%` `^` `!`（引号内同样拒绝，避免跨 shell 解析差异）；允许空格、单/双引号包围的参数、常见路径字符。实现可用小型验证器（拒绝元字符 + 首 token 切分），不依赖完整 shell 解析器；测试锁定边界。
2. **可执行名**：第一个 token 为裸名 `sunshinex` / `sunshinex.cmd` / `sunshinex.exe`（或路径位于 `<userConfigDir>/bin` 内）；不接受其他路径/别名。
3. **子命令白名单**：第二个 token ∈ `{agents, teams, mcp, plugins, providers, voice-models, external-agents, prompts, rules, skills, settings, sunx, projects, remote-hosts, channels, expose, paths}`；`--help/-h/--version` 单独形态允许。`serve` / `run` / `pipeline` / `selfcheck` / `kb-index` / 裸 `sunshinex`（TUI）**不在白名单**。
4. **guard 求值序**（`SecurityGuard.preToolUse`）：
   - 既有 `deny` 规则、破坏性命令底线、自进程/浏览器击杀底线维持最先；
   - `read-only` 档位闸门维持先于放行：`read-only` 下 Bash CLI 仍拒绝（尊重用户只读档；skill 收到拒绝时向用户说明需切到 acceptEdits/full-access，不得绕过）；
   - `full-access` 既有自动放行；
   - `acceptEdits` 在 `isReadonlyCommand` 旁新增：`if (tool === 'Bash' && isSafeCreatorCliCommand(specifier)) return { allowed: true }`；
   - 显式用户 `permissions.allow` 规则不变；`permissions.deny` 仍先行拦截。
5. `exec host:'local'` 的 CLI 命令同样命中本判定（host 维度只影响审批键，不影响放行）。

#### 2.6.3 远程会话与本机 CLI

- 远程 workspace 会话中，全局配置与所有应用级创建都在 **daemon 主机**（本机）：
  - skill 对 remote root（`ssh://`）使用 `exec` 的 `host:'local'` 调 CLI；CLI 读本机 `daemon.json` / 本机 catalog 文件。
  - `sunshinex paths --json` 也经 `exec host:'local'` 获取 `specDir`。
  - 规格文件用 `write host:'local'` 写到 `specDir`（见 §4）。
- 配置类命令 `--scope=project --root ssh://...`：v1 明确拒绝 `UNSUPPORTED_REMOTE_ROOT`（CLI 不写远端项目文件）；skill 默认全局作用域，或仅在本机项目会话中提供项目作用域选项。

---

## 3. Skills 规范

### 3.1 文件与命名

- 位置：`plugins/sunshinex/skills/<id>/SKILL.md`，frontmatter `name`/`description`/`version: 1.0.0`，**英文单语**（§14：技能名/描述/正文进模型上下文）。
- 全名：`sunshinex:<id>`；目录 id 与 `name` 同为 kebab case；不得跨插件撞名（裸名解析自动命中唯一别名）。
- `description` 控制长度（技能索引截断 128 字符，建议 ≤110 字符），写清「做什么 + 何时触发」。
- 不携带可执行脚本；可带非可执行参考文件（如示例 JSON/模板），使用 `read` 按 skill 返回头 `Directory:` 读取。
- 新增内置技能总数：`9 + 13 = 22`。

### 3.2 四步协议（每个 creator 技能必须遵循）

1. **收集需求：先探测可用选项 → 用户选择/自由想法 → agent 校验 → 推荐兜底**
   - **先预扫描（只读命令，不问即可执行）**：对照 §3.2.1 的「预扫描命令」列，收集当前真实可用的选项与已有配置（模型清单、已登记项目/群组/主机、已有智能体/团队/连接、现有覆盖正文、冲突条目等）。**能从环境查到的不要问用户**；扫描命令均可用 `--json`，属于 guard 放行的只读 CLI 调用。
   - **用户已给出想法/参数**（如「用 deepseek 模型、高强度思考、只读权限」「给工程团队加个 reviewer 成员」）：先把自然语言映射到该技能支持的字段，再**对照预扫描结果与校验规则验证**（模型是否在可用列表、effort 是否合法档位、mode 是否支持、路径/主机是否存在、名称是否冲突）；可行则纳入确认表并标注「用户指定·已校验」；不可行则说明原因并给出可选替代（如列出可用模型/档位），不得悄悄改成别的值。
   - **用户未给出或留空**：把可用选项（每项标出推荐默认，如 `deepseek-chat（推荐）`）连同简短示例一次性呈现，让用户选择、补充自己的想法，或直接说「按推荐/默认」；用户委托即采用推荐并在确认表标注「推荐」。
   - **只补问缺失项**；必填与校验约束来自 §2.4 命令面；选择题用 `ask_question`（选项来自预扫描），自由项（路径、密钥、文本、用户自定义想法）用简明文字；不要一次抛出一大段问题表，按主题分组。
   - 支持的运行时参数（模型 / 思考强度 / 权限模式 / 审批 / 安全分类等）按 §3.2.1 逐技能列出并明确询问；该技能 schema 不支持的参数（如给团队/规则指定模型）如实说明「该对象不支持此参数」，不要虚构字段。
2. **汇总确认**
   - 输出参数表（每项含「值 + 来源：用户指定 / 用户想法已校验 / 推荐默认 / 继承」）+ 将产生的文件/条目/生效范围 + 影响（是否需新会话、是否触发探测/计费、安全风险）。
   - 密钥类字段仅显示掩码（前 2-4 位 + `…` 或 `已提供`），不回显明文。
   - 明确等待用户确认或修改；**确认前不得执行任何写入命令**（`--json` 只读扫描/探测除外）。
3. **执行创建**
   - 按需用 `write` 写规格文件（`specDir`，见 §2.2）后运行对应 `sunshinex ... --json`（remote 会话用 `exec host:'local'` + `write host:'local'`）；简单参数可直接用旗标。
   - 以 `--json` 结果与退出码判断成功；失败按 `code`/`error` 修正参数重试，不绕过 CLI 去直接改 `settings.json`/`mcp.json`。
   - 不顺手修改无关配置；`--scope` 缺省全局（与设置页按钮预填语义一致），用户要求项目级且会话根为本机项目时再传 `--scope=project --root <会话根>`。
4. **验证与验收**
   - 运行对应校验/测试命令（见 §3.4）；把结果、id/路径、生效时机（立即 / 新会话 / 重启）与查看入口告诉用户，请用户验收。
   - 若需新会话生效（agents/teams/MCP/plugins），明确提示用户「新开会话后可用」；不声称已生效。

#### 3.2.1 各技能选项发现、可控运行参数与推荐/校验规则

| 技能 | 预扫描命令（只读） | 可直接控制的运行参数/选项 | 推荐默认 | 用户想法的校验规则 |
|---|---|---|---|---|
| `agent-creator` | `agents list --json`（冲突/已有）；`providers list --json`（可用模型 choices）；`external-agents list --json`（executor 候选） | `model`（模型 id）、`effort`（七档）、`executor`（builtin/`external:<id>`）、`memory`、`isolation=worktree`、`enabled`、`scope` | scope=global；model/effort 留空=跟随主对话；memory=false；isolation 无；executor=内置 | 模型须在 providers choices（否则列可用模型或建议先用 provider-creator）；effort 七档闭集；executor 外置 id 须已存在；id 不可与已有冲突除非用户确认覆写 |
| `team-creator` | `agents list --json`（成员候选；内置角色 planner/developer/tester/reviewer 已知）；`teams list --json`（已有团队/冲突） | `members[]`、`lead`、`version`、`enabled`、scope、`body` 章程 | scope=global；version=0.1.0；lead 缺省取首位成员或让用户选 | `id` 严格 kebab 且查重；`members` 非空且每项为已有智能体 id 或内置角色（缺失成员列出并建议先建）；`lead ∈ members`；无运行参数（模型/权限由成员智能体与发起会话决定），不虚构 |
| `mcp-creator` | `mcp list --json`（同名冲突/已有条目） | `transport`（stdio/http/sse）、`command`/`args`/`env` 或 `url`/`headers`、`enabled`、`disabledTools`、scope | scope=global；transport=stdio（本地命令）或 http（URL）；enabled=true | 名称查重（冲突提示）；stdio 须 command、http/sse 须 url；项目级需说明并执行 approve；无模型/权限参数 |
| `plugin-creator` | `plugins list --json`（id 冲突/已有）；`skills list --json` | `id`、manifest 字段、`mcpServers`、`configSchema`、`skills`、`safety`（act/confirm/observe）、`defaultEnabled` | id kebab 唯一；defaultEnabled=false（启用需确认）；safety 保守声明 | manifest 必须通过 schema/validate；保留 id（sunshinex/browser-use/computer-use）拒绝；safety 分类与工具短名匹配；插件是代码执行，必须风险确认；无模型/权限参数 |
| `external-agent-creator` | `external-agents list --json`（含预设清单/现有条目/冲突）；`external-agents test <id>`（验证探测） | `id`、`preset` 或 custom `command`/`args`/`env`/`dialect`/`approval`/`loginHint`/`probeArgs`；**无一等模型/思考强度/权限模式字段** | 常见 CLI 优先 preset；approval=ask；dialect 随 preset（custom 默认 text）；env 用 `$ENV:NAME` 引用密钥 | id 唯一；preset 必须是 7 家之一，custom 必须有 command；用户提出模型/思考强度/权限要求时，只能映射到该外置 CLI 自身的 `args`/`env`（先确认其真实旗标/环境变量，可用 `test`/`--help` 验证；不确定就请用户给准确参数，禁止编造旗标）；`approval` 是外置 CLI 审批路由不是本会话权限档，需向用户解释 |
| `provider-creator` | `providers list --json`（已有源/模型/冲突）；可选 `providers test` | 源级：`name`、`baseUrl`、`apiKey`、`enabled`、`contextWindow`、`reasoningEffort`、`supportsImages`；模型级：`model`、`displayName`、`contextWindow`、`maxOutputTokens`、`supportsImages`、`supportsVideo`、`reasoningEffort`、`tier`（small/medium/large）、`params` | 全局；模型参数按用户给出的模型事实推荐示例，未知项留空（勿编造上下文/输出上限）；`model test` 前询问是否允许计费 | name 非空查重；baseUrl 合法；params 过 sanitize（保留键拒绝）；tier/effort 闭集；模型去重；提示项目级 providers 会整键遮蔽全局；用户自定义模型清单/参数逐项校验后写入 |
| `voice-creator` | `voice-models list --json`（已有/冲突）；`settings get voiceInput` | `name`、`baseUrl`、`model`、`mode=stream\|batch`、`apiKey`、`params`、`enabled` | 全局；mode=stream；enabled=true（先 probe）；总开关写入前确认 | name 查重；baseUrl/model 必填；mode 二值；params 过 sanitize（保留 `file`）；probe 不兼容时拒绝启用并说明 |
| `prompt-strategy-creator` | `prompts list --json`；`prompts get <slot> --json`（现有覆盖） | 七个固定槽位之一、scope（global/project）、`mode=append\|replace`、正文（用户语言不限） | 保留现有覆盖内容为基础；mode=append（内置升级可跟进） | 槽位必须属于七值；替换/追加语义向用户说明；用户想法转成正文修改建议，确认后落盘；无模型/权限参数 |
| `global-rules-creator` | `rules get --json`（现有全文/路径） | 全局 `AGENTS.md` 文本；可建议添加章节/条目 | 增量追加/合并，不动既有内容；作用域仅全局 | 校验 `content` 字符串；展示将要变更的 diff；不得整文件盲覆盖；next snapshot/新会话生效；无模型/权限参数 |
| `sunx-creator` | `sunx groups list --json`；`projects list --json`；`sunx templates list --json`；`providers list --json`（模型 choices） | `name`、`root`（default/本机路径/远程主机项目）、`group`（已有/新建）、`charter`（可参考模板）；**可选运行时覆盖**：`model`、`effort`（七档）、`mode=read-only\|acceptEdits\|full-access`（不支持 plan） | group=默认群组；root=default（或用户选定项目）；charter 留空=仅总章程；model/effort 留空=跟随全局；mode 缺省=acceptEdits（继承） | 群组按名解析/不存在则用 `groups create`（确认后）；root 存在性/远程主机由服务端校验；模型在 choices、effort 七档、mode 合法；full-access 需二次风险确认；charter 可由模板种子但用户修改优先 |
| `project-creator` | `projects list --json`；`remote-hosts list --json`（可用设备） | 设备（本机/远程主机 id）、`path`（源目录）、`name` 显示名 | 设备=本机；name 留空=目录 basename | 本地路径须存在目录；远程主机须存在且启用、路径绝对且远程存在（服务端 stat）；显示名 ≤60；无模型/权限参数 |
| `remote-host-creator` | `remote-hosts list --json`（名称/主机冲突） | `name`、`host`、`username`、`port`、`auth=agent\|key\|password`、`keyPath`、`keyPassphrase`、`password`、`enabled` | name 缺省取 host 后段；port 留空（默认 SSH 端口）；auth 由用户选（不默认猜测） | host 非空；port 1–65535；password 创建须提供；凭据脱敏；连接测试结果如实报告；无模型/权限参数 |
| `channel-creator` | `channels list --json`（已有/冲突）；`projects list --json`（工作区选项）；`providers list --json`（模型 choices） | `platform`、`name`、凭证（飞书快捷授权或 appId+secret；Telegram token）、`root`、`mode`、`model`、`effort`、`allow`（+userIds/chatIds）、`sessionKind`、`charter`、`commands`、`enabled` | platform 按用户选择（飞书优先快捷创建）；root=auto；mode=read-only；model/effort 留空=跟随全局；allow=first-user；sessionKind=standard；commands=全开 | 平台二选；mode 三值（full-access 强警告+二次确认）；model 在 providers choices（否则列可用模型/建议先 provider-creator）；effort 七档；root=auto 或已登记项目 root；allow=list 需非空 userIds；飞书快捷创建走两步授权；凭据不摘要明文、不落报告 |
| `custom-domain-creator` | `paths --json`（daemon port/本机服务地址）；`expose status --json`（现有配置/隧道状态） | `host`、`token`（Cloudflare 隧道 token/整条安装命令）、是否启用；前置 Cloudflare 参数 | 保留既有配置；`enable` 后验证 running | host 归一化校验；token 非空且从整条命令提取；前置 Cloudflare 账号/NS/隧道/route 未完成时先给分步指引并暂停；公网暴露风险确认；无模型/权限参数 |

### 3.3 技能清单（新增 13 个 + 升级 `plugin-creator`）

| 技能 | 入口按钮 / 目标 | 关键参数（默认/推荐） | 执行命令（节选） | 验证命令 | 生效/注意事项 |
|---|---|---|---|---|---|
| `sunshinex:agent-creator` | 设置·智能体 | `id`（`^[A-Za-z0-9][A-Za-z0-9_-]*$`）、`name`（必填）、`description`、`body` 角色说明；运行参数：`model`、`effort`（七档）、`memory`、`isolation=worktree`、`executor=external:<id>`、`enabled`；scope 默认 global。先按 §3.2.1 预扫描 providers/agents/external-agents 选项并按用户想法校验 | `sunshinex agents add <id> --name ... [--model --effort --memory --isolation --executor --body-file] --json` | `agents list --scope=... --json` 回读 | 新会话生效；内置角色 `planner/developer/tester/reviewer` 可全局覆写（提醒）；model/effort 留空=跟随主对话 |
| `sunshinex:team-creator` | 设置·智能体团队 | `id`（严格 kebab）、`name`、`version`、`members[]`（必填，引用已有智能体 id 或内置角色）、`lead`（必须 ∈ members）、`body` 章程；scope 默认 global | 先 `agents list --json` 核对成员；`teams add <id> --name ... --members=a,b [--lead] [--body-file] --json` | `teams list --scope=... --json`（检查 `missing`） | 新会话生效；成员智能体不存在时提示并可选串联 `agent-creator` |
| `sunshinex:mcp-creator` | 设置·MCP | `name`、`transport=stdio\|http\|sse`（默认 stdio）、stdio：`command`+`args`/`env`（可选）、http/sse：`url`（可选 `headers`）、`enabled`、`disabledTools`；scope 默认 global | `mcp add <name> ... --json`；项目级需 `mcp approve <name> --scope=project --root <root>` | `mcp test <name> [--root ...] --json`；项目级确认 `approval` 已 approved | 新会话生效；项目级首次加载需 approve（必须提示） |
| `sunshinex:plugin-creator`（升级） | 设置·插件 | 插件目标/能力、id（kebab，非内置保留名）、工具/启发式、配置项、skills、safety 分类；风险确认（插件=可执行代码） | 见 §3.5 | `plugins validate <dir> --json`、`plugins list --json`、`skills list --json` | 启用后需新会话；保留 `act/confirm/observe` 声明规则 |
| `sunshinex:external-agent-creator` | 设置·外置智能体 | `id`、`preset`（codex/claude-code/opencode/dsh/antigravity/grok/glm）或 custom（`command`、`args`、`env`、`dialect`、`approval`、`loginHint`、`probeArgs`）；全局唯一。按 §3.2.1 预扫描预设/现有条目；**无一等模型/思考强度/权限字段**——用户提出此类想法时映射到该外置 CLI 的 `args`/`env` 并先核实真实旗标（不编造），`approval` 仅解释为外置审批路由 | `external-agents add <id> ... --json`（或 `--spec-file`） | `external-agents test <id> --json` + `list` | 新会话可派发；env 支持 `$ENV:NAME`/`~` 引用，不要把真实密钥写进明文档 |
| `sunshinex:provider-creator` | 设置·模型与提供方 | 提供方 `name`、`baseUrl`、`apiKey`；模型列表 `{model, displayName?, contextWindow?, maxOutputTokens?, supportsImages?, supportsVideo?, reasoningEffort?, tier?, params?}`；默认全局 | `providers add <name> --base-url ... --api-key ... [--model...] --json` 或 `--spec-file`；模型 `providers model add ...` | `providers list --json`；`providers test <name> --json`；可选 `providers model test <name> <model> --json`（先问用户是否允许计费测试） | 写入即热重载；提示项目级 `providers` 会整键遮蔽全局；密钥不回显 |
| `sunshinex:voice-creator` | 设置·语音输入 | `name`、`baseUrl`、`model`（必填）、`mode=stream\|batch`（默认 stream）、`apiKey`、`params`；默认全局 | `voice-models add <name> --base-url ... --model ... [--mode --api-key] --json`；总开关 `settings set voiceInput on --scope=global`（按退出码判定） | `voice-models test <name> --json`；`settings get voiceInput` 回读 | 保存后先 probe 再启用；不兼容/失败提示；总开关写入前确认 |
| `sunshinex:prompt-strategy-creator` | 设置·提示词策略（按钮「在会话中定制」） | 七个槽位之一（memory-extraction / memory-consolidation / learned-distill / compaction / init-guide / plan-doc / sunx-strategy）、作用域、`mode=append\|replace`（默认 append 推荐）、正文；语言不限 | 先 `prompts get <slot> ... --json` 读取现值；确认后 `prompts set <slot> --file ... --json` | `prompts get` 回读 | 保存即生效（下次调用）；保留原有覆盖正文，说明 append 叠加/replace 替换语义 |
| `sunshinex:global-rules-creator` | 设置·全局规范 | 要加入全局 `AGENTS.md` 的约定内容；建议增量合并而非整覆盖 | 先 `rules get --json` 读现有全文；确认 diff 后 `rules set --file ... --json` | `rules get --json` 回读 | 下一快照/新会话生效；若 `globalAgents` 键改了目录，按 `rules get` 返回路径提示 |
| `sunshinex:sunx-creator` | New Sunx 弹窗、New Group 弹窗、群聊 | Sunx：`name`(1..80 必填)、`groupId`（默认组/已有组/新建组）、`root`（default/本机绝对路径/ssh:// 远程项目）、`charter`（可选，可参考模板）；**可选运行参数覆盖**：`model`、`effort`（七档）、`mode=read-only\|acceptEdits\|full-access`（不支持 plan；full-access 强确认）；群组：`name`(1..60)。预扫描 groups/projects/templates/providers 选项并按用户想法校验 | 新建组 `sunx groups create <name> --json`；`sunx create --name ... [--root --group --charter-file --model --effort --mode] --json`（创建后经会话端点应用覆盖） | `sunx list --json`；`sunx groups list --json` | 创建后侧栏通过刷新帧即时可见；CLI 不自动打开会话，报告 sessionId/名称/已应用运行参数让用户点选 |
| `sunshinex:project-creator` | 创建项目弹窗、欢迎页/侧栏添加工作区 | 设备（本机 / 已有远程主机 id）、源目录绝对路径（必须存在；远程须绝对路径）。可选显示名 `--name` | 远程主机不存在时串联 `remote-host-creator`；`projects add --path <abs> [--name ...] --json` 或 `--remote-host <id> --path <abs>` | `projects list --json` 查 root/slug/名称 | 新项目首个会话前不在侧栏分组（既有语义，告知）；远程主机/路径错误由服务端返回并修正 |
| `sunshinex:remote-host-creator` | 设置·远程主机、创建项目弹窗「添加远程设备」、远程主机弹窗 | `name`（可空，默认取主机后段）、`host`、可选 `username`、`port`、`auth=agent\|key\|password`（必填说明）、对应凭据；连接测试 | `remote-hosts add ... [--test] --json` | `remote-hosts test <id> --json` | 创建后立即测试；凭据明文落 `~/.sunshinex/remote-hosts.json`；不回显凭据；提醒聊天输入会进会话记录 |
| `sunshinex:channel-creator` | 通道管理（ChannelsPane/手机远程访问弹窗「聊天通道」） | `platform=feishu\|telegram`（必选；飞书优先快捷创建）、`name`（≤80）、凭证（feishu：快捷创建授权自动获取；手工时 appId+secret。telegram：bot token）、`root`（默认 `auto` 聊天专属，或已登记项目）、运行参数：`mode`（默认 `read-only`；`full-access` 需强确认警告）、`model`、`effort`（七档）、`allow`（默认 first-user；list 需 ≥1 userId；all 警告）、`sessionKind`（默认 standard；sunx 可填 charter）、`commands`。预扫描 channels/projects/providers 选项并按用户想法校验 | 飞书：`channels quick-create begin --spec-file ... --json` → **把返回的 `verifyUrl` 以 Markdown 链接 `[打开飞书授权](verifyUrl)` 和 `userCode`/有效期发到对话里，引导用户点击并授权** → `channels quick-create finish <deviceCode> --spec-file ... --consume-spec --json`（轮询到终态并自动建通道）；用户拒绝/过期 → 说明后重新 begin。Telegram 或飞书快捷创建不可用/用户拒绝授权：`channels add ... --json`（或 `--spec-file`） | `channels test <id> --json`；`channels permissions <id> --json` | 写入即热生效；`full-access` 需二次明确确认；begin 只给链接不落档（链接必须取自 daemon 返回，禁止自造 URL）；finish 不返回 appSecret；model/effort 留空=跟随全局 |
| `sunshinex:custom-domain-creator` | 手机远程访问弹窗·自定义域名 | 自定义域名 `host`、Cloudflare tunnel token（可贴整条安装命令）；前置：Cloudflare 账号/域名托管/隧道/Published application 指向 `http://localhost:<port>`（端口由 `sunshinex paths --json` 的 `daemon.port` 给出） | 前置未完成先输出分步指引并暂停；`expose config --host ... --token ... --json`；`expose enable --start --json` | `expose status --json`（确认自定义域名启用 + 隧道 running/url） | 启用/停用语义同 GUI；token 不回显；公网暴露风险确认；Cloudflare 配置不在应用内完成 |

（`skills` 创建/`skill-creator` 已有，保持现有技能；`skills` 面板按钮继续引用 `skill-creator`。`schedule` 面板维持既有 `create_scheduled_task` 流程，不在本次范围。）

### 3.4 各技能通用验收报告格式

成功时向用户报告（结构化）：

1. 创建/更新的对象：id、名称、作用域/全局、文件路径或配置键（应用类给 root/slug/sessionId/groupId/hostId/channelId）。
2. 验证结果：执行的命令 + 结果摘要（probe ok / models count / permissions rows / list 回读）。
3. 生效时机：立即 / 新会话 / 重启；需要的后续操作（如 approve、开启 `voiceInput`、新开会话）。
4. 风险与回滚提示：如何编辑/删除（对应 settings/GUI 入口），密钥不落报告明文。
5. 请用户验收；若验证失败，明确失败原因与下一步建议，不伪装成功。

### 3.5 `plugin-creator` 升级细节

现有 `plugins/sunshinex/skills/plugin-creator/SKILL.md` 重写为四步 + CLI 工作流：

1. 收集：插件目标、id、工具、是否带 skills/config、安全分类。
2. 确认：manifest 结构、工具列表、safety 分类、风险（插件运行任意代码、`act` 工具始终需审批）。
3. 执行：
   - 在 `specDir/plugin-draft-<id>/` 起草插件包（本地会话直接 `write` 绝对路径；远程会话 `write host:'local'` 相对/绝对写 daemon 主机同路径），用 `write` 创建 `plugin.json`、stdio MCP server、可选 `skills/`、README（该目录为暂存区，不被装载，仅 `plugins install` 显式读取）；
   - `sunshinex plugins validate <specDir>/plugin-draft-<id> --json` 校验；
   - `sunshinex plugins install <specDir>/plugin-draft-<id> --as <id> --json` 安装到 `~/.sunshinex/plugins/<id>/`（目录复制 + manifest 校验；已存在需 `--force` 并确认）；
   - `sunshinex plugins enable <id> --scope=global --json` 启用。
4. 验证：`plugins list --json` 确认无警告/已启用，报告新会话后用 `mcp__<server>__*` 工具；提示禁用/卸载路径。

同步修正 `skill-installer` 中 `sunshinex skills remove` 描述（修复后可用）；不把插件目录作为 write 白名单放开。

### 3.6 种子、版本、测试与语言

- `plugins/sunshinex/plugin.json` 版本 `1.1.3` → `1.2.0`（否则既有用户目录不替换：`builtin-plugin-install.ts` 按 version+marker 替换）。
- 硬编码名单更新：
  - `src/tui/session.skill.test.ts` 的 `BUILTIN_SKILL_NAMES` 与 `/skill` 选项断言（码点序）；
  - `src/harness/skills.disabled.test.ts`、`skills.merge.test.ts`、`reactor.test.ts`、`context/assemble.test.ts` 的九路径 disabled CSV → 22 路径。
- 文档计数：`AGENTS.md` §6「九种子技能」、`docs/PLUGIN-DEV.md`、`docs/REPO-MAP.md`、`MANUAL*.md` 同步。
- 新增守卫锚：`src/harness/prompt-language.plugins.test.ts`（扫 `plugins/*/skills/*/SKILL.md` 与 frontmatter name/description 无 CJK；测试与现有内置技能全英文现状一致），登记 §15。
- 技能索引前缀：新增 13 行进入 session-frozen 技能清单；desc 控长；不改动态面，前缀缓存规则维持。

---

## 4. `write` / `edit` 的 `host:'local'` 与规格暂存

### 4.1 工具契约

- `write` 参数：`required: ['path','content','host']`，新增
  `host: { type: ['string','null'], description: "Which machine to write on: 'session' (default, pass null) = the session's workspace device — an SSH remote host for ssh:// workspaces; 'local' = the Sunshinex daemon host itself — the machine where this app runs (its config files live there); for a remote session, paths for 'local' must be absolute on the daemon host. Only pass 'local' when the task explicitly needs files on that machine." }`
- `edit` 参数：`required: ['path','oldString','newString','replaceAll','host']`，同一 `host` 字段与描述（请读对应现有 `read`/`exec` 文案风格）。
- 允许值：`null`/`undefined`/`'session'`（默认会话设备）或 `'local'`；其它字符串 → `INVALID_ARG`（新校验，仅 write/edit）。
- 本地会话（非 `ssh://` root）：`host:'local'` 与缺省等价（沿用 `hostLocalRequested` 语义），行为零变化。
- 远程会话（`ssh://` root）：
  - 缺省/`session` → 远端 backend（既有行为）；
  - `local` → 本地 daemon 主机文件系统（`safety.localBackend`）。
- 既有 write/edit 单测夹具、工具 schema/描述稳定性用例与提示词 golden 同步补 `host`（`null` 表示默认）；模型侧默认传 `null`。

### 4.2 远程会话 `host:'local'` 写路径判定（SafetyChain）

`SafetyChain.evaluateAsync` 现有分支对远程 + `host:'local'` 的写族直接拒绝（`v1: read/exec only`）；改为调用新判定 `resolveSafeHostLocal(raw, tool)`（本地真实文件系统；与远程 root 无关）：

1. **路径形态**：必须是 daemon 主机绝对路径（`path.isAbsolute`）；非绝对 → 拒绝（工具侧同时以 `localAbsInput` 风格错误 `INVALID_ARG` 兜底）。
2. **真实路径归一首段**：与本地 `resolveSafe` 同法（对存在锚点 `realpathSync`，缺失段拼接）。
3. **硬边界（先于规则/档位）**：
   - 全局 `userConfigDir()/settings.json` 与任意 daemon 主机 `<proj>/.sunshinex/settings.json` → 拒（`settings.json is protected`，沿用文案）；
   - `.git/**` → 拒（复用 `isGitInternalPath`）；
   - `userConfigDir()/**` 仅白名单：既有六面（`skills/**`、`agents/**`、`teams/**`、`prompts/**`、`sunx/<id>/sunx.md`、`AGENTS.md`）**+ 新增 `tmp/**`**（创造暂存区：规格文件、插件草稿；不被自动加载/执行）；其余一律拒（同一 fence 文案更新）；
   - 当前会话数据域（本地 `resolveDataDir(root)` 等存在时）只读：拒写（host-local 写入不开放 memory/skills 窄口，避免跨域歧义；需要记忆写入走本机会话）。
4. **用户规则**：应用 `permissions.deny` / `permissions.allow`（按本地路径 specifiers：绝对路径、basename；deny 优先）——allow 可放宽非硬边界路径。
5. **信任域**：
   - `permissions.additionalDirs` 中本机存在的绝对路径（视为本机信任目录）与**本机会话放行目录**（新增 host 归属，见下）内 → 放行；
   - 白名单路径已在前步放行；
   - 其余按档位：`read-only` 拒 / `full-access` 放 / `acceptEdits` `ask`（返回 `ask:true, askDir:<本地目录>, safePath`，并在审批请求上带 `host:'local'`）。
6. **审批与「总是放行」的 host 维度**：
   - `ApprovalRequest`（写审批）新增可选 `host?: 'local'`；GUI 审批卡显示「本机」徽标（复用 exec host-local 先例），TUI 标题后缀；
   - 审批「本机」的 always 仅记录到**本机放行目录集合**，不与远端目录共用（避免远程会话对远端 `/tmp` 放行后连带本机 `/tmp` 放行）；`allowSessionDir` 增 host 维度（内部 key `local:<dir>` 或双集合）；
   - 既有本地会话（非远程）host 缺省，语义不变。
7. 与 `exec host:'local'` 一致：该路由只在远程会话分叉，本地形态等价缺省。

### 4.3 执行语义（写后落盘与副作用）

- `write`/`edit` executor 接收 `runtimeSafety` 或基于 `hostLocalRequested(input, safety.isRemote)`：
  - `hostLocal` 时读写目标一律走 `safety.localBackend`（`readFile`/`writeFile`），路径使用绝对 daemon 主机路径；
  - **不写会话 writeSnapshot / diff 快照**（本机文件不属于远程会话工作区变更视图）；
  - **不触发 `AGENTS_STALE_NOTICE` / 项目 `AGENTS.md` 检测**（远程会话根）；
  - **不走 memory 写入接缝**（数据域已禁写）；
  - 回执仍返回 `written` / `edited` + `+A -D`（基于本地 pre-image 计算），行尾/内容处理与本地 write/edit 一致（edit 的 oldString 匹配与行尾兼容逻辑共用 helper）。
- **ReadGuard host 命名空间**：
  - 远程会话中 `read host:'local'` 成功记录快照时 key 加前缀 `local:`；`edit host:'local'` 校验/前进同一前缀；
  - 本地会话中读/写默认行为不变（无前缀）；防止远端与本机同名字面路径（如 `/tmp/a`）快照互相覆盖。
- 工具结果/错误英文单语（入链）；新增/修改描述需通过既有 prompt-language/工具描述稳定性测试；`write`/`edit` schema 变更会更新工具描述 golden/稳定性用例（一次性前缀变化）。

### 4.4 规格暂存目录（`specDir`）写白名单

- `userConfigWhitelistAllowed` 增第 7 面：`<userConfigDir>/tmp/**`（创造暂存区：规格文件与插件草稿；`--spec-file` 另有更严的直接子 `.json` 限制，见 §2.2）。
- 写入该目录在本地会话直接放行（`write` 绝对路径），远程会话经 `write host:'local'` 的 §4.2 同规则放行。
- `WRITE_BOUNDARY_LINE`（稳定段）同步为包含 `tmp/**` 的准确表述；相关 golden 测试更新；MANUAL 写边界说明同步。
- CLI `--spec-file` 只认该目录（§2.2）；`--consume-spec` 读取后删除；daemon/CLI 启动清理过期文件。
- 安全评审点：该目录不自动被执行/加载，仅 CLI 显式路径读取（插件草稿经 `plugins install` 显式安装）；不放开 `plugins/**`、`settings.json`、`mcp.json` 等既有硬边界。

### 4.5 测试

- `chain.host-local-write.test.ts`：绝对路径要求；白名单面放行；`tmp/**` 放行（规格/草稿）；`settings.json`/`.git`/数据域/白名单外目录拒绝；additionalDirs 信任；acceptEdits ask 带 `host:'local'` 且 always 不跨 host；read-only/full-access 档位；本地形态等价。
- `tools` 层：`write/edit host:'local'` 用 `localBackend` 落盘、不触 snapshot、不触发 AGENTS 提示；`read host:'local'` + `edit host:'local'` ReadGuard 命名空间隔离；本地会话行为不变。
- guard：审批卡 host 维度（复用 `guard.host.test.ts` 形态扩展至 write）。

---

## 5. GUI「在会话中创建」接入

### 5.1 预填单点（重写 `gui/src/settings/create-in-chat.ts`）

```ts
type CreatorTarget =
  | 'skills' | 'agents' | 'teams' | 'mcp' | 'plugins' | 'external-agents'
  | 'providers' | 'voice-models' | 'prompts' | 'global-rules' | 'remote-hosts'
  | 'sunx' | 'sunx-group' | 'project' | 'channel' | 'custom-domain';

interface CreatorSkillDef { id: string; label: string } // id='sunshinex:<label>', label=<leaf>
const CREATOR_SKILLS: Record<CreatorTarget, CreatorSkillDef>;
function creatorEntity(target): EntityRef;        // {kind:'skill', id:'sunshinex:...', label}
function creatorToken(target): string;             // `⟦${ENTITY_TOKEN_PAD}${label}⟧`
function registerCreatorEntity(target): void;      // entityRefRegister(token, entity)
```

- 发送期展开仍走既有 `expandEntityRefs` → `[<label>](skill:sunshinex:<label>)`；系统提示已有规则让模型先 load 该 skill。
- 移除旧 `SKILL_CREATOR_ENTITY` / `SKILL_CREATOR_TOKEN` / `settingsCreateExample` 的五 pane 分支（无兼容需要；测试同步）。
- 每个按钮只预填 token（与现有 skills 面板一致），不再写自然语言示例；参数由 skill 询问。

### 5.2 按钮接线清单

| UI 位置 | 文件 | 目标 skill | 备注 |
|---|---|---|---|
| 设置·技能 | `SkillsPane.tsx` | `skill-creator`（现有） | 保持 chip，改用单点函数 |
| 设置·智能体 | `AgentsPane.tsx` / `ResourceToolbar` | `agent-creator` | 替换纯文本预填 |
| 设置·智能体团队 | `TeamsPane.tsx` | `team-creator` | 替换 |
| 设置·MCP | `McpPane.tsx` | `mcp-creator` | 替换 |
| 设置·提示词策略 | `PromptsPane.tsx` | `prompt-strategy-creator` | 按钮文案「在会话中定制 / Customize in chat」保留，预填改 chip |
| 设置·插件 | `PluginsPane.tsx` | `plugin-creator` | 新增工具栏按钮（面板本职无添加入口） |
| 设置·外置智能体 | `ExternalAgentsPane.tsx` | `external-agent-creator` | 新增按钮 |
| 设置·模型与提供方 | `ProvidersPane.tsx` | `provider-creator` | 新增按钮 |
| 设置·语音输入 | `VoicePane.tsx` | `voice-creator` | 新增按钮 |
| 设置·全局规范 | `GlobalRulesPane.tsx` | `global-rules-creator` | 新增按钮（现有 Reload 保持） |
| 设置·远程主机 | `RemoteHostsPane.tsx` | `remote-host-creator` | 新增按钮 |
| 新建 Sunx 弹窗 | `welcome/NewSunxDialog.tsx` | `sunx-creator` | 弹窗内入口；点击关闭弹窗并回欢迎页预填 |
| 新建群组弹窗 | `welcome/NewGroupDialog.tsx` | `sunx-creator` | 同上 |
| 创建项目弹窗 | `project-picker/ProjectCreateDialog.tsx` | `project-creator` | 同上 |
| 远程主机表单（设置/项目弹窗内 | `components/remote-host-form.tsx` + `RemoteHostsPane.tsx` | `remote-host-creator` | 弹窗/面板入口 |
| 通道管理 | `settings/ChannelsPane.tsx`（含 `ChannelModalForm` 入口区） | `channel-creator` | 工具栏/弹窗顶部入口；扫码快捷创建按钮保留 |
| 自定义域名 | `components/mobile-expose/MobileExposeDialog.tsx` 自定义域名配置区 | `custom-domain-creator` | 配置弹窗内入口 |

- `SettingsShell`：`onCreateInChat` 类型扩展为新目标枚举；向新增面板传回调；`app-shell-panes.tsx` 传 `createSettingsInChatStable`。
- 前端弹窗：组件新增可选 `onCreateInChat?: () => void`（缺省不渲染入口，保持桩测试零破坏）；App 壳下发统一回调（关闭弹窗/覆盖层、`revealMain`、`closeGroupChat`、关闭设置/定时层、`presetCompose(null, token)`、`setPage('welcome')`、`recordNav({k:'welcome'})`）。
- 保留既有 `SchedulePage` 的「在会话中创建」流程不变（工具 create_scheduled_task）；`sx-create-in-chat` CSS 类仅复用样式，不作为流程判据。

### 5.3 GUI 刷新与可见性

- 配置类 CLI 写入走 catalog 通知 / watcher → 既有 `config-changed` 刷新设置页。
- 应用类：workspace/remote-hosts/channels/expose 既有广播；补：
  - `POST /session/new`（kind=sunx）成功、`POST /sunx/groups`/`PATCH /sunx/groups/:id` 成功后 daemon 广播 `config-changed {resource:'sessions'}` / `{resource:'sunx-groups', scope:'global', root:null}`；
  - GUI 侧栏 `use-menu-data.ts` 的 config-changed 订阅按 `resource` 分别 bump `sunxReload`/`sunxGroupsReload`/`loadWorkspaces`（现有任意帧已重拉 workspaces；补 sunx 组/会话）。
- CLI 创建 Sunx 不自动打开会话（报告 sessionId/名称）；v1 不要求自动切换。

### 5.4 GUI 测试

- `gui/src/settings/__tests__/CreateInChat.test.tsx` 重写：每个 pane 渲染按钮（有 prop 时）、点击上抛、预填 token 正确、`entityRefRegister` 后 `expandEntityRefs` 产出 `[label](skill:sunshinex:<label>)`；映射表逐项断言。
- `App.test.tsx`：更新旧「预填示例提示词」断言为 chip token；新增设置页/弹窗点击后回欢迎页并预填。
- 面板组件测试补 `onCreateInChat` 存在性；弹窗组件测试（NewSunxDialog/NewGroupDialog/ProjectCreateDialog/RemoteHostForm/ChannelsPane/MobileExposeDialog）补按钮回调。
- 侧栏刷新帧测试：config-changed 驱动 sunx 重拉。

---

## 6. 实施顺序与文件面

| 批 | 内容 | 主要文件 |
|---|---|---|
| **P1 基础通道** | 共享模块：`paths`、`specDir`、`ensureCliShim`、`daemon.json` 发现、`sunshinex paths`；桌面 headless CLI 束 + shell 路径/启动器 + PATH 注入；guard CLI 安全放行；`skills remove` 分发修复 | `src/config/{cli-shim,daemon-discovery,paths}.ts`（新）、`src/cli/{headless.ts,index.ts}`、`src/harness/security/cli-allow.ts`、`guard.ts`、`shell/esbuild.mjs`、`shell/src/{daemon.ts,lib/paths.ts}`、`src/serve/daemon.ts`、`src/cli/commands/serve.ts` |
| **P2 配置 CLI** | agents/mcp/plugins/providers 扩展；`teams`/`voice-models`/`external-agents`/`prompts`/`rules` 新命令；共享 probe/prompt 写逻辑抽取；CLI 单测 | `src/cli/commands/*`、`src/catalog/{prompts,plugins}.ts`、`src/config/providers.ts`、`src/serve/config-handlers*.ts` 抽取 |
| **P3 应用 CLI** | daemon HTTP 客户端 + discovery 消费；`sunx`/`projects`/`remote-hosts`/`channels`/`expose` 命令；共享 token 提取与 channel 身份查重；daemon 刷新广播 | `src/cli/commands/{sunx,projects,remote-hosts,channels,expose}.ts`、`src/cli/daemon-client.ts`、`src/config/{expose-input,channels-schema}.ts`、`src/serve/{daemon.ts,session-handlers.ts,sunx-groups.ts}`、`gui/src/use-app-expose.ts` 引用共享 |
| **P4 host-local 写入** | write/edit `host` 参数；SafetyChain host-local 写判定/审批 host 维度；`tmp/*.json` 白名单；ReadGuard 命名空间；schema/描述/提示词更新与测试 | `src/harness/tools/builtin.ts`、`src/harness/security/{chain.ts,guard.ts}`、`src/harness/tools/read-guard.ts`、`src/harness/prompts/shared.ts` |
| **P5 Skills** | 13 个新技能 + `plugin-creator` 重写；版本 bump；种子测试/名单/文档；插件技能语言守卫 | `plugins/sunshinex/**`、测试名单 4 处、`AGENTS.md`/`docs/*` |
| **P6 GUI 入口** | `create-in-chat.ts` 重写；设置面板/前端弹窗按钮；侧栏刷新；GUI 测试 | `gui/src/settings/*`、`gui/src/{use-app-menu.ts,app-shell-panes.tsx}`、`gui/src/welcome/*`、`gui/src/project-picker/*`、`gui/src/components/*`、`gui/src/sidebar/use-menu-data.ts` |

依赖：P4 的 `write host:'local'` 被 P5 远程会话 `--spec-file` 使用；P1 的 CLI shim/guard 被 P2/P3/P5 使用；P5 skills 依赖 P2/P3 命令面落地。

---

## 7. 测试矩阵与验收标准

### 7.1 自动化

1. **主仓**：`pnpm build`（tsc strict 零错）、`pnpm test` 全绿、`pnpm selfcheck` 通过。
2. **CLI 单测/集成**（临时 HOME / `SUNSHINEX_USER_CONFIG_DIR` 隔离）：
   - 配置族：每个新/改命令正常路径 + 校验失败 + `--json` 成功/失败信封 + `--spec-file`/`--consume-spec`（目录限制、非 `.json` 拒绝、1MiB 帽、未知字段拒绝、消费即删）。
   - 应用族：mock daemon HTTP 或真实 `GuiDaemon` harness；成功/HTTP 错误/无发现档 `NO_DAEMON`/失活 `DAEMON_UNREACHABLE`；channels 整表读改写与身份查重；**channels quick-create begin/finish**（链接字段透传、spec 预校验、轮询 pending→success/denied/expired/timeout、成功后凭证注入落表且 JSON 不含 appSecret、botId 回填 name、撞重 CONFLICT）；expose token 提取；projects create+rename 链；sunx group 名称解析。
   - 发现档：启动写入/关闭清理/pid 不匹配不删/模式 0600 尽力；`paths --json` 不含 token。
   - 选项发现输出：`external-agents list --json` 含 `presets`、`sunx templates list --json`、`providers list --json` 的 choices 等可供技能预扫描。
3. **guard**：`isSafeCreatorCliCommand` 允许/拒绝表（含 `; && | > < \` $( ) % ^ !`、换行、非白名单子命令、非首方路径、引号）；模式矩阵（acceptEdits 放行、read-only 拒、full-access 放行、deny 规则优先）；`host:'local'` 同样放行。
4. **host-local**：§4.5 全部用例；工具描述/schema golden 更新；`WRITE_BOUNDARY_LINE` 文案测试同步；打包 CLI 束 `ELECTRON_RUN_AS_NODE` 可行性单测/冒烟（若环境可跑 electron）。
5. **Skills**：22 技能清单解析通过、索引排序/截断、TUI `/skill` 名单断言更新、4 处 disabled 列表更新、插件技能 CJK 零泄漏守卫、内置种子版本替换测试（bump 后新版本替换）。
6. **GUI**：`pnpm --dir gui test` 全量；新增 `CreateInChat` 目标映射矩阵、实体展开断言、弹窗按钮回调、侧栏刷新帧。
7. **打包链**：`pnpm shell:dist` 或至少 `build:app` + 壳测试；安装包 `resources/app-dist/cli.cjs` 存在；桌面实机（或 shell smoke）验证 `exec` `sunshinex paths --json` 成功。

### 7.2 手工/实证验收（判断性）

- **桌面端真实会话**（acceptEdits 档）：在设置页点击「智能体」的在会话中创建 → 输入框出现 `⟦   agent-creator⟧` 实体 chip → 发送后模型装载技能 → 对话收集并确认 → 不弹审批卡执行 `sunshinex agents add ... --json` → 回读验证；设置页 Agents 列表出现新条目（新会话生效）。
- **无 daemon / TUI**：`sunshinex teams add ... --json` 离线成功；`sunshinex sunx create ...` 返回 `NO_DAEMON` 明确提示。
- **远程 workspace 会话**：`exec host:'local'` 运行 `sunshinex paths --json` 成功；`write host:'local'` 写 `specDir` 规格文件后被 CLI `--consume-spec` 消费；远程项目工作区未被污染；`write host:'local'` 越白名单路径按档位 ask/拒。
- **飞书通道快捷创建（真实对话）**：channel-creator 输出可得 `[打开飞书授权](https://...)` Markdown 链接与 userCode；用户点击并授权后 `finish` 轮询成功、通道卡片出现、`channels test` 通过；拒绝/过期分支给出明确重试指引。
- **GUI 前端弹窗**：每个新增入口点击后回到欢迎页并预填对应 skill chip；设置/弹窗关闭、群聊覆盖层收起；无多余自然语言。
- **参数发现与用户想法校验**：用户说「用 deepseek 模型、高强度思考、只读权限」→ agent 先 `providers list --json` 等预扫描并校验（模型是否可用、effort 是否七档、mode 是否支持），可行则确认表标注「用户指定·已校验」并应用；不可行则列出可选替代；用户未给想法时展示可用选项+推荐默认并允许「按推荐」。外部智能体场景明确说明无模型/权限字段，不虚构参数。
- **凭据**：确认摘要、工具行、报告均无明文密钥（远程主机 JSON 已脱敏）。

---

## 8. 文档、守卫与迁移

- 更新文档：`AGENTS.md` §6 技能计数与 §15 锚点表（新增：guard CLI 放行、host-local 写入、creator 按钮/技能语言锚）；`MANUAL.md`（CLI 新命令族、会话内可用性、creator 流程、`write host:'local'` 语义）；`MANUAL-GUI.md`（所有在会话中创建入口）；`docs/PLUGIN-DEV.md`、`docs/REPO-MAP.md`。
- CLI usage 文本（`usageText`）更新全部新命令；`sunshinex help` 展示分组：本地配置命令 vs 需运行应用命令。
- 迁移：无数据迁移；插件版本 bump 由既有播种逻辑替换用户目录副本；旧技能索引会话在下一新会话/刷新点更新。
- 风险登记：
  - tools 清单因 write/edit `host` 参数产生一次性前缀断点（用户已确认）。
  - `tmp/**` 新增写白名单面属受控扩容（仅 CLI 显式读取；需评审确认文案/测试）。
  - guard 放行首方 CLI 属安全边界调整（白名单子命令 + 单命令形态 + deny/read-only 保留；需安全评审与完整反例测试）。
  - 桌面端 `ELECTRON_RUN_AS_NODE` 需实测确认 Electron fuse 未禁用；若不可用，回退方案为桌面壳内置 CLI 入口（需另行裁定）。
  - secrets 进入会话链为产品既有事实（用户聊天输入）；本 spec 通过摘要脱敏、`--consume-spec`、不回显降低泄露面。

---

## 9. 明确不做（v1）

- 不新增内置 `create_*`/`app_action` 工具；不新增 HTTP 业务创建接口（仅发现档与刷新帧）。
- 不做 Telegram 设备码快捷创建（平台无设备码流程）；不做 CLI 弹出系统目录选择器、CLI 打开/切换 GUI 会话。
- 不做远程项目作用域的配置写穿（`--scope=project --root ssh://...` 拒绝）。
- 不做技能脚本执行辅助；不放开 `~/.sunshinex/plugins/**` 的 write/edit 围栏。
- 不改变 `read host:'local'`（仍要求绝对路径）；`write/edit host:'local'` 同样要求绝对路径。
- 不改变既有 `create_scheduled_task` 工具与定时任务「在会话中创建」交互（可选后续统一为技能 chip）。
