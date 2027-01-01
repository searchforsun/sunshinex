# Sunshinex 使用手册（CLI + TUI）

终端里的 AI Agent：用自然语言下任务，模型流式作答、工具实时执行，写操作需你审批，复杂目标先规划后执行。

本手册覆盖 CLI 启动与 TUI 交互全量用法；图形界面见 [MANUAL-GUI.md](MANUAL-GUI.md)；架构、开发与部署见 [README.md](README.md)。

要求：Node.js ≥ 22.12。

## 一、安装与启动

**源码运行**

```bash
pnpm install           # 首次安装
pnpm cli               # 启动（内置构建，无需单独 build）
pnpm cli <目录>        # 在指定项目目录打开会话（路径形态参数：/abs、./x、../x）
pnpm cli selfcheck     # 骨架自检
pnpm test              # 全量单测
```

**正式安装（npm 全局）**

```bash
npm install -g https://github.com/searchforsun/sunshinex/releases/download/v1.0.0/sunshinex-agent-1.0.0.tgz
# npm ≥ 12 报 EALLOWREMOTE（allow-remote 缺省 none）时二选一：
#   加开关：npm install -g --allow-remote=all <上面的链接>
#   或先下载再本地装（allow-file 缺省 all，不受此限）：curl -LO <链接> && npm install -g ./sunshinex-agent-1.0.0.tgz
```

**命令总表**

| 命令 | 作用 |
| --- | --- |
| `sunshinex` | 当前工作区启动 TUI（缺省形态） |
| `sunshinex /path/to` | 指定目录启动 TUI（位置参数=路径形态：`/abs`、`./x`、`../x`、`a/b`） |
| `sunshinex --workdir=/path/to` | 同上，flag 形态 |
| `sunshinex help` | 显示用法（`--help` / `-h` 同义） |
| `sunshinex selfcheck` | 骨架自检 |
| `sunshinex run <dir> --goal="..."` | 标准验收修正环（非 done 退出码 1） |
| `sunshinex pipeline <dir> --goal="..." [--yes]` | 五节点流水线 gate 审批（`--yes` 跳过交互直接批准） |
| `sunshinex serve [目录] [--port=N] [--token=T] [--manual]` | 启动 GUI daemon（HTTP+WebSocket，浏览器访问 GUI；缺省绑定回环且免鉴权，显式 `--token` 才启用鉴权、`--port` 缺省 7788、`--manual` 预选会话以 acceptEdits 权限档装配；详见 [MANUAL-GUI](MANUAL-GUI.md)）。安全口径：回环绑定为第一道（不对外监听）；免鉴权档下浏览器侧其他页面可发跨站简单 POST 触及 daemon 全部端点（含打开编辑器等本机操作）——单用户本机工具的登记接受面；不可信同机环境请启用 `--token` |
| `sunshinex skills install <git-url \| owner/repo \| 本地目录> [--as <插件id>] [--force] [--json]` / `sunshinex skills remove <插件id> [--json]` | 插件安装/卸载：不带 `--as` 时技能逐个装入全局技能根 `~/.sunshinex/skills`（同名已存在缺省跳过，`--force` 覆盖）；带 `--as` 时整目录作为插件落 `~/.sunshinex/plugins/<插件id>/`（技能以 `<插件id>:<技能id>` 全名注册，`remove` 卸载整插件）；`--json` 输出统一信封（成功 `{ok:true,...}`，失败 `{ok:false,code,error}` 英文） |
| `sunshinex kb-index [目录]` | 构建知识库索引（对目录内 md/txt 走计费 embedding；缺省当前工作区，`node_modules` 与隐藏目录跳过；`kb_search` 检索源，见第二节 KB 配置） |
| `sunshinex plugins list [--root <目录>] \| enable\|disable <id> [--scope=global\|project]` | 插件清单与启停：两级装载结果（id / 版本 / 来源 / 启用态 / 贡献面 / 告警），见 6.4 |
| `sunshinex plugins validate <目录>` | 校验插件目录 manifest（错误 / 告警逐行上屏，exit code 判过；开发面，详见 `docs/PLUGIN-DEV.md`） |
| `sunshinex agents` / `teams` / `mcp` / `plugins` / `providers` / `voice-models` / `external-agents` / `prompts` / `rules` / `skills` / `settings` / `paths` | 配置类/离线命令族（本机落盘；增删改查 / 启停 / 探测 / 校验 / 路径与 daemon 发现），见下方「命令族总览」 |
| `sunshinex sunx` / `projects` / `remote-hosts` / `channels` / `expose` | 应用类命令族（经运行中 daemon：Sunx 会话/群组/模板、项目工作区、SSH 主机、IM 通道（含飞书快速创建）、远程访问隧道），见下方「命令族总览」 |

**命令族总览**

配置类/离线族（不依赖运行中 daemon）：`agents`（子智能体）、`teams`（预定义团队）、`mcp`（MCP server）、`plugins`（插件）、`providers`（模型提供方）、`voice-models`（语音模型）、`external-agents`（外置智能体）、`prompts`（提示词槽位）、`rules`（全局 AGENTS.md）、`skills`（技能清单/安装/卸载）、`settings`（语义键）、`paths`（目录与 daemon 发现）。应用类/daemon 族（经运行中 daemon 的 HTTP 面执行；缺少运行中 daemon 报 `NO_DAEMON`）：`sunx`、`projects`、`remote-hosts`、`channels`、`expose`。

配置类族的作用域定位：`--scope=global|project`（缺省因族而异：`mcp` / `agents` / `providers` / `settings` / `plugins enable|disable` 缺省 `project`，锚定当前工作目录；`teams` / `voice-models` / `prompts get|set|delete` 缺省 `global`），`--root <目录>` 覆盖工作目录；写项目级时 `.sunshinex/` 不存在会自动建。`skills list --scope=all|project|global` 与 `prompts list --scope=all|global|project` 的 `--scope` 是视图过滤；`external-agents` 与 `rules` 恒全局档。`--json` 供脚本消费。表格输出 / exit code（0 成功 / 1 用法错、写失败或 daemon 调用失败）。

注意：`list` 的 `--scope` 不是行过滤——`sunshinex mcp list --scope=project`（含缺省）返回全合并视图（项目 + 全局，含 `scope`/`遮蔽` 标注列，与 GUI/REST 同源同口径），仅 `--scope=global` 时过滤只看全局条目；`agents list` 同此语义，`providers list` 恒为合并视图（`--scope` 不参与行过滤）；`teams list --scope=global` 只看全局、缺省/`project` 返回两级合并视图。

| 命令族 | 子命令 | 说明 |
| --- | --- | --- |
| `sunshinex mcp` | `list [--redact]` / `add <名> --command=<命令> [--arg=a]… [--env=K=V]… [--disabled-tool=<工具>]…` 或 `--url=<地址> [--transport=stdio\|http\|sse] [--header=K:V]…`（或 `--spec-file=<绝对路径>`） / `remove` / `enable` / `disable` / `test <名>` / `approve` / `deny <名>` | MCP 服务器登记表增删改查；`test` 探活（握手 + tools/list）；`approve`/`deny` 写项目批准阀（见第二节 mcp.json）；项目级 `add` 会提示首次装载需批准 |
| `sunshinex agents` | `list` / `add <id> --name=<名称> [--description=<描述>] [--memory] [--isolation=worktree] [--executor=external:<条目id>] [--model=<choices-id>] [--effort=<强度>] [--enabled\|--disabled] [--body-file=<路径>]`（或 `--spec-file=<绝对路径>`） / `remove` / `enable` / `disable <id>` | 子智能体目录管理；启停写 agent.md 的 `enabled` 行（见 5.3） |
| `sunshinex plugins` | `list [--root <目录>]` / `validate <目录>` / `install <目录> [--as <id>] [--force]` / `enable` / `disable <id> [--scope=global\|project]` | 插件清单 / manifest 校验 / 本地包安装 / 启停（写 settings `plugins` 键，见 6.4） |
| `sunshinex providers` | `list` / `add <名> --base-url=<地址> --models=m1,m2,… [--api-key=<密钥>] [--context-window=<n>] [--reasoning-effort=<强度>] [--supports-images]`（或 `--spec-file=<绝对路径>`） / `set <名>`（增量更新，同 add 字段）/ `remove` / `key <名>`（隐藏输入写条目 apiKey）/ `test <名>`（探测 `<baseUrl>/models`）；`providers list --json [--redact]`（`--redact` 省略内联密钥） / `providers model add <源> <模型> [--display-name=<n>] [--context-window=<n>] [--max-output-tokens=<n>] [--supports-images] [--supports-video] [--reasoning-effort=<强度>] [--tier=small\|medium\|large] [--params-file=<JSON 路径>]` / `model remove` / `model move <源> <模型> --direction=up\|down` / `model test <源> <模型>` | 模型提供方管理；模型清单序即缺省序（首位=默认模型），`--tier` 标注档位路由；`providers test` 只探活模型清单，`model test` 发真实 completion 可能计费并测视觉（调用前应征得用户同意） |
| `sunshinex skills` | `list [--scope=all\|project\|global] [--json]`（另有 `install` 见上表）；`remove <插件id> [--json]` | 沿来源链列技能（project/user/learned/plugin 分组 + 遮蔽标注） |
| `sunshinex settings` | `get <键>` / `set <键> <值> [--scope=global\|project]` | 读语义设置键（打印生效值与来源）/ 写键；未知键报未知设置键错误并退出码 1 |
| `sunshinex permissions` | `list [--scope=global\|project] [--root <目录>] [--json]` / `add\|remove <deny\|allow\|additionalDirs\|additionalHosts> <值> [--scope=global\|project] [--root <目录>] [--json]` | 权限规则离线读写（与 GUI 权限页 op 同源；security-creator 消费） |
| `sunshinex teams` | `list` / `add <id> --name=<名称> [--description=<描述>] [--version=<版本>] [--members=a,b] [--lead=<id>] [--body-file=<路径>]`（或 `--spec-file=<绝对路径>`） / `remove` / `enable` / `disable <id>` | 预定义团队目录管理（缺省全局档；`lead` 须是成员；`missing` 反馈成员是否解析到启用智能体/内建角色，见 5.6） |
| `sunshinex voice-models` | `list` / `add`/`update <名称> [--base-url=<地址>] [--model=<模型>] [--mode=stream\|batch] [--api-key=<密钥>] [--params-file=<JSON 路径>] [--enabled]`（或 `--spec-file`） / `remove` / `enable` / `disable` / `test <名称>` | 语音模型目录管理（缺省全局档；`test` 兼容性探测，见第二节 `voiceModels`；`list` 不回显 `apiKey` 明文） |
| `sunshinex external-agents` | `list` / `add`/`update <id> (--preset=<预置> \| --command=<命令> [--arg=<a>]… [--env=K=V]… [--dialect=text\|claude-stream-json\|codex-jsonl\|acp] [--approval=ask\|deny\|allow] [--probe-arg=<a>]…)`（或 `--spec-file`） / `remove` / `enable` / `disable` / `test <id> [--timeout-ms=<ms>]` | 外置智能体目录管理（恒全局档；预置/自定义条目与安装态探测，见第二节外置智能体专节） |
| `sunshinex prompts` | `list [--scope=all\|global\|project]` / `get <槽位>` / `set <槽位> (--content-file=<路径> \| --spec-file=<绝对路径>) [--mode=append\|replace]` / `delete <槽位>` | 七类提示词槽位覆盖档管理（缺省全局；`delete` 恢复内置默认，见第二节「提示词策略」） |
| `sunshinex rules` | `get [--json]` / `set (--file=<路径> \| --spec-file=<绝对路径>) [--json]` | 读写全局 `~/.sunshinex/AGENTS.md`（`--file` 读 CLI 本机文件；恒全局） |
| `sunshinex paths` | `[--json]` | 打印 `configDir` / `specDir` / `skillsDir` / `pluginsDir` 与 daemon 发现状态（`daemon: null` 或 `{port, pid, source, alive}`） |

应用类族（经运行中 daemon；需桌面应用或 `sunshinex serve` 在运行）：

| 命令族 | 子命令 | 说明 |
| --- | --- | --- |
| `sunshinex sunx` | `list` / `create --name=<名称> [--root=default\|<绝对路径>\|ssh://...] [--group=<id\|名称\|default>] [--charter-file=<路径>] [--model=<choices-id>] [--effort=<强度>] [--mode=read-only\|acceptEdits\|full-access]`（或 `--spec-file`） / `groups list\|create <名称>\|rename <id> <名称>` / `templates list` | 管理 Sunx 会话、群组与品性模板；创建后按显式传参依次覆盖 model → effort → mode（不传则继承会话缺省；`plan` 不支持；`full-access` 的二次风险确认由创作者技能流程把守，CLI 本身不弹确认）；CLI 不自动打开会话 |
| `sunshinex projects` | `list` / `add (--path=<绝对路径> \| --remote-host=<主机 id> --path=<远程绝对路径>) [--name=<显示名>]` | 注册本地/远程工作区；`--name` 与缺省 basename 不同时创建后补改名（注册后改名失败会带回 `root`/`slug`） |
| `sunshinex remote-hosts` | `list` / `add --host=<主机> [--username=<用户>] [--name=<名称>] [--port=<端口>] --auth=agent\|key\|password [--key-path=<路径>] [--key-passphrase=<口令>] [--password=<密码>] [--test]` / `update <id> [主机旗标] [--test]` / `remove <id>` / `test <id>` | 管理 SSH 远程主机档案；输出剥离明文口令/口令短语（仅保留 `hasPassword`/`hasPassphrase` 布尔），见 MANUAL-GUI「远程工作区」 |
| `sunshinex channels` | `list` / `add --platform=feishu\|telegram [--name=<名称>] [--secret=<密钥>] [--app-id=<应用 ID>] [--root=auto\|<目录>] [--mode=<权限档>] [--model=<choices-id>] [--effort=<强度>] [--allow=first-user\|list\|all] [--allow-user-id=<u>]… [--allow-chat-id=<c>]… [--session-kind=sunx] [--charter-file=<路径>] [--commands=<csv>]`（或 `--spec-file`） / `update <id>` / `remove <id>` / `test <id>` / `permissions <id>` / `quick-create begin [--spec-file]` / `quick-create finish <deviceCode> [--spec-file \| 通道旗标] [--timeout=<秒>] [--interval=<秒>]` | 经 daemon 管理 IM 通道（身份查重、写后热生效；`list` 不显示/不输出存量凭据，`--json` 仅给 `hasSecret` 布尔）；`quick-create` 走飞书 Device Flow 扫码创建（`begin` 返回 `deviceCode`/`userCode`/`verifyUrl`/`expiresInSeconds`/`intervalSeconds`，`finish <deviceCode>` 轮询至终态并落表；任何输出不含 appSecret）；`test`/`permissions` 在 `--json` 下是诊断结果（失败退出 0） |
| `sunshinex expose` | `status` / `config (--host=<域名> --token=<token\|整条安装命令> \| --clear)` / `enable [--start]` / `disable` / `start` / `stop` / `refresh` | 经 daemon 管理手机远程访问隧道；所有输出只摘白名单摘要字段，token/customToken 永不上屏；`config` 只保存配置不自动启用；已有自定义域名配置时 `enable` 总是置 `customEnabled=true`（未配置报错），`--start` 仅控制启动/重启已停的隧道（隧道运行中时 `enable` 会重拉切换） |

**输出约定**：本期新增/扩展的 creator CLI 命令（新增命令族与新增写子命令）在 `--json` 下成功输出 `{ok:true,...}` 信封，失败输出 `{ok:false,code,error}`（可选 `warnings`）；`code` 为英文错误码，`error` 以英文为主（少数命令如 `prompts` / `rules` 的用法错误在非英文界面下可随 `--language` 带本地化 usage 文本）。历史既有 `--json` 形态原样保留、不套统一信封——如 `agents list --json` / `mcp list --json` / `skills list --json` 输出条目数组，`providers list --json` 输出 `{providers,choices}`，`plugins validate --json` 输出 `{ok,errors,warnings}`（有错误仍退出码 1）；各命令输出以其 `--help` 与本节表为准。不带 `--json` 的人类可读文案与 usage 走词库 `msg()` 双语（随 `--language`）。退出码 0 成功、1 用法错/写失败/daemon 调用失败；诊断型 `test` / `permissions` 在 `--json` 下探测失败仍输出 `{ok:false}` 并退出 0（结果即诊断）。密钥字段不明面回显；`providers list --json` 默认保留存量密钥回显（既有形态），创建类场景用 `providers list --json --redact` 剔除 `providers`/`choices` 的 `apiKey` 并保留 `apiKeyPresent`；`mcp list --json --redact` 将 env/headers 值掩为 `***`（键名保留）；两者默认 `--json` 均保留原始配置，贴给用户或喂给模型前须脱敏；`channels list --json` 始终脱敏（省略 `secret`，仅给出 `hasSecret` 布尔，表格同样不显示密钥）。

**规格文件（`--spec-file` / `--consume-spec`）**：`agents` / `teams` / `mcp` / `providers` / `voice-models` / `external-agents` / `prompts` / `rules` / `sunx` / `channels` 的写子命令支持 `--spec-file=<绝对路径>` 传整份 JSON 规格（复杂内容与密钥的跨 shell 安全通道）。规格文件必须是 `sunshinex paths --json` 返回的 `specDir`（`<userConfigDir>/tmp`）下的直接 `.json` 子文件（正则 `^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.json$`、普通文件、≤1 MB；符号链接、子目录与窗外路径报 `SPEC_FILE_FORBIDDEN`），顶层为 JSON 对象，未知键报 `SPEC_INVALID`。`--spec-file` 与资源旗标互斥（仅可伴 `--scope` / `--root`（族适用时）、`--json`、`--consume-spec`，`channels quick-create finish` 另许 `--timeout` / `--interval`）；`--consume-spec` 读后即删（`channels quick-create begin` 不消费，留给 `finish`）。`sunshinex paths --json` 输出 `configDir`、`specDir`、`skillsDir`、`pluginsDir` 与 `daemon` 发现状态。

**会话内 CLI（启动器与 daemon 发现）**：桌面应用、`sunshinex serve` 与 TUI 启动时在 `~/.sunshinex/bin/` 写入 `sunshinex`（POSIX sh）与 `sunshinex.cmd`（cmd）启动器并把该目录前置进本进程 `PATH`（会话内 `exec` 及子进程继承）；桌面/安装包形态经 Electron 以 `ELECTRON_RUN_AS_NODE=1` 运行 `app-dist/cli.cjs`（`daemon.cjs` / `runtime.cjs` / `cli.cjs` 三束同包），源码/开发形态以 `dist/cli/headless.js` 为无 TUI 入口（`dist/cli/index.js` 注入 TUI 运行器，同源分发）；同一 `headless` 入口承载全部子命令。`SUNSHINEX_CLI_SHIM=off` 可整体关闭启动器。运行中的 daemon（桌面应用或 `sunshinex serve`）启动时写 `~/.sunshinex/daemon.json`：`{version:1, port, token?, pid, source:'desktop'|'serve', startedAt}`（0600，关闭按 pid 清理）；应用类命令读该档并核验 pid 存活——缺失或陈旧（pid 已死）报 `NO_DAEMON`（提示打开桌面应用或运行 `sunshinex serve`），端口不可达报 `DAEMON_UNREACHABLE`；带 `token` 时以 `Authorization: Bearer` 发送。

**启动参数**（全部命令通用）

| 参数 | 说明 |
| --- | --- |
| `--mode=read-only\|acceptEdits\|full-access` | 权限档，缺省 `acceptEdits`（见第六节） |
| `--language=en\|zh` | 界面语言，缺省 `en`；只影响界面，模型侧文本恒英文 |
| `--tier=small\|medium\|large` | 模型档位，缺省 `medium`；会话内可用 `/model-tier` 切换 |
| `--effort=none\|minimal\|low\|medium\|high\|xhigh\|max` | 缺省思考强度（reasoning_effort）；端点不支持时按阶梯自动降级，会话内可用 `/model-effort` 切换 |
| `--continue` | 直接续接最近一次会话（按会话档时间自动判定，TUI 专属，与 `--worktree` 互斥） |
| `--resume` | 启动时弹会话选择卡恢复既有会话（TUI 专属，与 `--continue`/`--worktree` 互斥） |
| `--worktree[=<name>]` | 在隔离 git worktree 内启动（裸旗标自动命名；干净树随会话自动清理，脏树保留待处置，见 5.5） |
| `--workdir=<dir>` | 目录来源 flag 形态；与位置路径同传时本 flag 优先 |

无法识别的裸词报错不启动（`无法识别命令，使用 sunshinex help 查看使用方法`）。

升级：重装新版 Release 链接即覆盖。

## 二、配置（settings.json）

两个位置任选，同时存在时项目级覆盖全局级：

| 级别 | 文件 | 生效范围 |
| --- | --- | --- |
| 全局 | `~/.sunshinex/settings.json` | 本机所有项目（配一次） |
| 项目 | `<项目>/.sunshinex/settings.json` | 仅该项目（已在 .gitignore） |

生效优先级（高 → 低）：**已导出环境变量 > 项目 settings.json > 全局 settings.json > 内置缺省**。

**作用域统一规则**：MCP、子智能体、插件、技能四类资源一律**项目遮蔽全局**（同名/同 id 时项目生效，视图标注遮蔽关系，见第三节目录树）；settings 语义键维持上面的填充链，两个结构化键的两级遮蔽口径不同：`providers` 按**整键**（项目写了该键——含空数组——则整键以项目为准，不做逐项深合并）；`plugins` 按**插件 id 逐条**（`{...全局记录, ...项目记录}` 键级浅并——项目只覆写它点名的插件，未点名的沿用全局记录；同 id 记录整面替换、config 不深并）。

最小可用配置（可直接复制使用；任意 OpenAI 协议兼容端点均可，如 BigModel、DeepSeek、OpenRouter、vLLM 本地部署等）：

```json
{
  "version": 1,
  "providers": [
    { "name": "bigmodel", "baseUrl": "https://open.bigmodel.cn/api/paas/v4", "apiKey": "sk-…", "models": [{ "model": "glm-4.7" }] }
  ]
}
```

模型配置唯一事实源 = `providers` 列表：缺省模型恒为**第一个 provider 的第一个 model**（清单序即优先级）。语义键表以本节模板为准——拼写错误或表外键（含 `model` / `dataDir` 等形近历史键）一律按未知键同判（启动打一条通用未知键告警、不生效），模型配置一律写 `providers` 列表；没配 `providers` 时直接 `export SUNSHINEX_MODEL=…` / `SUNSHINEX_BASE_URL=…` 的单模型环境变量形态仍可用。

CLI 与 TUI 为一次性进程：修改配置后新开会话生效。serve/GUI 下 daemon 监听 settings.json 变更即时**热重载模型层**（providers 清单原地换芯——密钥/模型/思考强度在新任务装配时刻解析，进行中的任务不受影响，新任务即按新配置装配；修复「欢迎页读得到提供方、发送才报密钥未配置」一类时差）；其余配置仍对新会话生效。GUI 设置页的实时刷新另见第三节「配置实时同步」。

下面是**全部可配置项**（供查改；`//` 与 `/* */` 注释可原样保留——settings.json 容忍 JSONC 注释；尾随逗号不在此列、仍按严格 JSON 报错；不需要的项整行删除即用缺省）：

```jsonc
{
  "version": 1,

  // ── 模型 ──────────────────────────────────────────────
  "providers": [                                     // 模型配置唯一事实源（多源多模型清单；/model 选择卡数据源；项目级整键覆盖全局级）
    {                                                // 每项 = 一个源：name + baseUrl + models（contextWindow / reasoningEffort 为该源各模型缺省，可省）
      "name": "deepseek",
      "baseUrl": "https://api.deepseek.com",
      "contextWindow": 64000,                        // 源级缺省窗口
      "reasoningEffort": "high",                     // 源级缺省思考强度 none|minimal|low|medium|high|xhigh|max
      "models": [
        { "model": "deepseek-chat" },                             // 最简对象形态（窗口/强度/图片能力回退源级）；清单序即缺省序——第一源第一模型 = 默认模型
        { "model": "deepseek-flash", "displayName": "DeepSeek Flash", "enabled": true, "contextWindow": 128000, "maxOutputTokens": 8192, "reasoningEffort": "low", "supportsImages": false, "supportsVideo": false, "tier": "large" }  // 逐项覆盖源级，全键可省：displayName 列表显示名（缺省显 model 标识）/ enabled:false 停用该模型 / maxOutputTokens 最大输出 tokens / supportsImages·supportsVideo 输入能力（false=不含该输入）/ tier 供 /model-tier 档位路由选中（small|medium|large）
      ]
    },
    {
      "name": "bigmodel",
      "baseUrl": "https://open.bigmodel.cn/api/paas/v4",
      "models": [
        { "model": "glm-4.7" },
        { "model": "glm-5.3", "params": { "prompt_cache_key": "sess-a", "enable_thinking": false, "temperature": 0.6 } }  // 自定义请求参数：键值原样并入请求体顶层（厂商私有扩展由此声明；协议字段 model/messages/tools/tool_choice/stream/stream_options 不可占用）
      ]
    }
  ],
  "tier": "medium",                                  // 缺省档位 small|medium|large（/model-tier 按上面 tier 标注选中对应模型，无标注回默认）
  "contextWindow": 200000,                           // 全局窗口 tokens（未按模型配置时的回退；1M 模型填 1000000）
  "reasoningEffort": "high",                         // 缺省思考强度 none|minimal|low|medium|high|xhigh|max；留空 = 不下发（用端点默认）；端点不支持时按阶梯自动降级
  // "subagentModel": "deepseek/deepseek-flash",     // 子智能体模型（providers 条目 id=源名/模型名）；留空 = 跟随主对话当前模型
  // "subagentReasoningEffort": "high",              // 子智能体思考强度 none|minimal|low|medium|high|xhigh|max；留空 = 跟随主对话思考强度
  "imageHistoryLimit": 3,                            // 图片历史半径（0-50 整数，0=全部剥图留文本标记）：跨轮历史仅最近 N 个带图行保图；当前轮内图片全保（工作集，超 N×4 才剪）——水位只在轮边界前移

  // ── 长任务 ────────────────────────────────────────────
  "maxSteps": 400,                                  // Reactor 单 run 步数上限
  "maxLoopIterations": 200,                         // Loop 修正环节点执行步上限
  "maxGraphNodes": 1000,                            // Graph 全链路节点步累计上限
  // "maxWakeChain": 10,                            // 连续自动唤醒上限（两次用户消息之间后台任务自动续跑的轮数；触顶停链并提示，用户消息即归零）
  // "maxTokens": 2000000,                          // 主链单次提交 token 硬顶（累计用量量纲）；0 = 不限制，留空/缺省不设——预算是兜底不是限制，护栏交给步数与墙钟
  // "subagentTokenCap": 1000000,                   // 子智能体 token 硬顶（独享值，不继承主链剩余）；0 = 不限制，留空/缺省不设
  // "teamTokenCap": 1000000,                       // 团队 token 硬顶（主代理团队侧限额，用满后新任务排队，见 5.6）；0 = 不限制，留空/缺省不设
  // "compactionThreshold": 80,                    // 上下文压缩阈值（10–95 整数百分比，缺省 80 = 占用达 80% 即自动压缩）
  // "toolOutputLimit": 30000,                     // 单次工具输出字符上限（缺省 30000；超出截断为预览并落盘全文）
  // "toolOutputPreview": 6000,                    // 截断时保留在上下文中的预览字符数（缺省 6000，不超过上限）
  "agentTeams": "on",                                // 智能体团队能力 on|off（关=不注入 agent_team_* 工具；GUI 隐藏「智能体团队」页签）；缺省 on

  // ── 界面 ──────────────────────────────────────────────
  "language": "en",                                  // 界面语言 en|zh（--language 参数优先）

  // ── 记忆与技能沉淀 ────────────────────────────────────
  "autoMemory": "on",                                // 持久记忆总开关 on|off
  "learnedSkills": "on",                             // 技能沉淀开关 on|off
  "learnedSkillLimit": 50,                           // 沉淀技能条数上限（1..1000）
  "disabledSkills": "",                              // 停用技能：逗号分隔的技能目录绝对路径（设置·技能页卡片开关读写；缺省全部加载）
  "memoryIdleKickMs": 300000,                        // 后台沉淀的空闲兜底节拍（毫秒）
  "stepDigestMaxSteps": 20,                          // 后台提取的材料预算，一般无需修改
  "stepDigestItemChars": 120,
  "stepDigestTotalChars": 1500,

  // ── 知识库 / 嵌入 / 搜索 ──────────────────────────────
  // 索引经 kb-index 命令显式构建（CLI `sunshinex kb-index <目录>` 或 TUI `/kb-index [目录]`）：索引走计费 embedding，不自动重建
  "kbBackend": "local-json",                         // local-json | sqlite-vec
  "kbDataDir": "",                                   // 知识库目录；留空 = 数据目录/kb
  "embeddingBaseUrl": "",                            // 嵌入服务；留空 = 回退主模型同名字段
  "embeddingModel": "",
  "embeddingApiKey": "",                             // 嵌入密钥；留空 = 回退 SUNSHINEX_API_KEY
  "websearchProvider": "bing-html",                  // bing-html（缺省）| duckduckgo | bing；bing 需下方 websearchApiKey
  "websearchEndpoint": "",                           // 搜索端点覆盖；留空 = 提供方缺省
  "websearchApiKey": "",                             // Bing 搜索密钥（websearchProvider=bing 时用）

  // ── 目录覆盖（留空即用缺省，见第三节）────────────────
  "projectsDir": "",                                 // 项目数据根（各工作区分目录的父级）；留空 = ~/.sunshinex/projects，可指向任意盘
  "sunxDir": "",                                     // Sunx 持久化域容器（一 Sunx 一子目录）；留空 = ~/.sunshinex/sunx，切换对新建 Sunx 生效
  "channelsDir": "",                                 // 通道持久化域容器（一聊天一子目录）；留空 = ~/.sunshinex/channels，切换对新建聊天生效
  "terminalDock": "",                                // 终端下栏 on/off——主对话输入框下方内嵌终端面板显能开关；留空 = on（GUI 设置·通用页可改）
  // "archiveRetentionDays": 30,                      // 归档会话保留天数：daemon 每日后台清理归档超 N 天的会话（真删，含辅助会话）；0 = 永不清理；留空 = 30（设置·存储页可改）
  "userSkillsDir": "",                               // 全局技能目录
  "globalAgents": "",                                // 全局约定 AGENTS.md 所在目录
  "shell": "",                                       // 命令执行 shell（POSIX 兼容）；Windows 留空自动探测 Git Bash，无则 PowerShell，末位 cmd 兜底
  // "voiceInput": "on",                              // 语音输入总闸：on 且下方 voiceModels 有 enabled 生效条目时输入框显语音钮（GUI 设置·语音输入页可改）；留空 = off；无任何语音模型配置时开关强制关
  // "voiceModels": [                                 // 语音模型清单（STT 端点；项目级键在场即整键遮蔽全局，providers 同律；GUI 设置·语音输入页卡片+弹窗编辑；stream/batch 双模式各自取首个 enabled 条目生效，零默认回退）
  //   { "name": "asr-a", "baseUrl": "https://<stt-端点-a>/v1", "model": "<asr-模型-a>", "apiKey": "", "mode": "batch", "params": { "language": "zh" } },
  //   { "name": "asr-b", "baseUrl": "https://<stt-端点-b>/v1", "model": "<asr-模型-b>", "apiKey": "", "mode": "stream" }
  // ]
  // ↑ mode: stream（缺省）=边说边出字，需 OpenAI Realtime 兼容端点（不兼容即提示不支持并降级备用引擎，不做厂商适配；GUI 配置后自动兼容性测试，不兼容则 toast 提示并禁用该条目）；batch=整段上传 OpenAI 兼容 /audio/transcriptions；params 为额外请求参数（batch 并入 multipart，stream 映射 language/prompt/vadThreshold/vadSilenceMs）；apiKey 三态=缺席保留/空串清空/值设置；密钥恒 daemon 侧出站零回显

  // "externalAgents": [                                // 外置智能体清单（外部 coding CLI/ACP agent，机器级全局档，无项目作用域；GUI 设置·外置智能体页可改，详见下方专节）
  //   { "id": "codex", "preset": "codex" },            // 预置条目最小形态（command/args/dialect/loginHint 等随预置表缺省展开，盘上只落最小形态）
  //   { "id": "codex-work", "preset": "codex", "env": { "OPENAI_API_KEY": "$ENV:CODEX_WORK_KEY" }, "approval": "ask" },  // 同 preset 多实例（id 即条目身份，自由命名）；env 值支持 ~ 与 $ENV:NAME 展开
  //   { "id": "myagent", "command": "myagent", "args": ["run", "{prompt}"], "dialect": "text", "probeArgs": ["--version"] }  // 自定义条目：无 preset 时 command 必备；占位 {prompt}=argv 直传、{promptFile}=临时简报文件、皆无=stdin 投递；dialect 闭集 text|claude-stream-json|codex-jsonl|acp
  // ]

  // ── 权限规则与信任目录（deny/allow 语法见「六、权限模式与审批」）──
  "permissions": {
    "deny": ["Write(*.pem)", "Bash(rm -rf*)", "Read(**/.env)"],  // 命中即拒；两级合并取并集，项目级不可解除全局级
    "allow": ["Write(src/**)"],                                  // 命中免审批
    "additionalDirs": ["../lib-shared"],                         // 信任目录：读写同项目根；运行期经 /add-dir、--add-dir 追加
    "additionalHosts": ["**.corp.example.com", "registry.internal"]  // 追加放行主机名：networkPolicy=on 时 exec 出站白名单扩面（**.suffix 含 apex+子域 / *.suffix 仅子域 / 其余精确）；两级合并去重
  },

  // ── 安全语义键 ────────────────────────────────────────
  "readFence": "off",                                // 开启后信任域外读取也需审批（acceptEdits 档）/ 拒绝（其余档）
  "sandbox": "on",                                   // Linux 下 exec 经 Landlock 内核围栏；off 一键关
  "isolation": "",                                   // 隔离口径声明 landlock|seatbelt|container|host；留空自动探测（selfcheck 上屏）
  // "networkPolicy": "on",                           // exec 网络出站策略总闸。on 启用：子进程出站经本地过滤代理，按回环地址、缺省注册表和上方 permissions.additionalHosts 白名单放行，未列目的地一律拒绝并提示扩充名单。留空或其余值即为 off，opt-in 缺省关，行为零变化

  // ── 插件 ──────────────────────────────────────────────
  "plugins": {                                       // 插件启用态与配置（见 6.4）；两级 per-id 项目遮蔽全局（同 id 记录整面替换，config 不深并）
    "browser-use": { "enabled": true }                 // 内置插件只有开关（enabled 缺省 = manifest defaultEnabled）；config 仅对用户级插件生效
  },

  // ── 项目 MCP 批准阀（approve/deny 动作自动维护，一般无需手改）──
  // "mcpApprovals": { "<项目slug>": ["github"] },    // 已批准的项目 MCP 服务器（按项目记，见下节）
  // "mcpDenied": { "<项目slug>": ["不可信源"] },     // 已拒绝的：不再询问、装载器直接跳过

  // ── 通道（IM 接入，GUI 通道页编辑，一般无需手改；详见 MANUAL-GUI「通道」节）──
  // "channels": [
  //   {
  //     "id": "feishu_9f2c7ab4-1d3e-4a5b-8c9d-0e1f2a3b4c5d", "platform": "feishu", "enabled": true,
  //     "name": "我的飞书机器人", "secret": "",          // 应用名称；密钥内联条目（secret），缺席 = 未配置
  //     "root": "auto", "mode": "read-only",            // root "auto" = 聊天专属工作区；也可为项目路径
  //     "allow": { "kind": "first-user" },              // first-user | list（+userIds） | all
  //     "sessionKind": "sunx", "charter": "…"           // 会话模式（缺席=普通会话；"sunx"=编排会话）+ 品性模板（sunx 档生效）
  //   }
  // ]
}
```

- 语义键与同名 `SUNSHINEX_*` 环境变量一一对应（`tier` ≡ `SUNSHINEX_TIER`），环境变量仍最高优先。`SUNSHINEX_MODEL` / `SUNSHINEX_BASE_URL` 两个环境槽保持有效——无 `providers` 时直接导出仍按单模型形态装配。
- `providers` 多源清单：TUI 内 `/model` 弹选择卡按 `源/模型` 即选即切（对后续任务生效，状态栏模型段随之更新）；**缺省模型恒 = 清单第一源 × 第一模型**（清单序即优先级，`/model` 卡与 GUI 提供方页首位标「默认」，`/model` 卡无 `default` 选项）。各源密钥内联写在条目 `"apiKey"` 字段（`sunshinex providers key <源>` 交互写入条目；进程环境变量 `SUNSHINEX_API_KEY` 仍作最后兜底）。`supportsImages`（源级/条目级两级，条目覆盖源级）声明模型是否接受图片附件：未声明按支持处理，显式 `false` 时 GUI/TUI 拒收图片并提示「当前模型不支持图片输入」，适配器层同口径拒发（不打必败请求）。
- 每模型窗口与思考强度：`models` 条目可写对象形态 `{ "model": "…", "contextWindow": 128000, "reasoningEffort": "high" }`（源级同名字段为该源缺省，条目级优先，逐项可省）。窗口是压缩预算与状态栏/`/context` 分母——未配置的模型回退全局 `contextWindow` 键 / 内置 200k，切换模型后下一任务按新窗口判定；思考强度是该模型的缺省档（`/model-effort` 会话内覆盖仍最高），未配置回退全局 `reasoningEffort` 键 / 端点缺省。
- 档位路由：models 条目可选 `"tier": "small|medium|large"` 标注，`/model-tier` 与 GUI 档位切换按标注选中对应模型（同档多模型取第一个；无标注/无匹配回缺省模型）（档位标注是 tier 路由的唯一数据源。）
- 自定义请求参数：models 条目可选 `"params": { "<键>": <JSON 值> }`，键值原样并入每次模型的请求体顶层（值可为 string/number/boolean/null/数组/对象，嵌套上限 8 层）。厂商私有扩展（缓存路由键、思考模板开关、采样扩展等）由此声明，适配器不含任何厂商分支。协议字段 `model` / `messages` / `tools` / `tool_choice` / `stream` / `stream_options` 由适配器装配，`params` 不得占用（写面拒收，手改文件则装载告警忽略该键）；非法值同口径告警忽略、好键保留。
- 缓存路由键自动派生：请求体默认带 `prompt_cache_key`（模型名 + 稳定段摘要，非明文；同配置会话归同一自动缓存分组）。端点 400/422 点名该参数即自动省略并记忆（后续请求形态回旧版，用户无感）。`params` 里显式声明 `prompt_cache_key` 时以其为准，自动派生让位。
- 空串等价未配置；密钥内联进各自配置项（providers 条目 `apiKey`、通道条目 `secret`、语义键 `embeddingApiKey` / `websearchApiKey`）。
- JSON 写错或 `version` 非 1：启动即报错并指出文件路径；未知键告警后忽略。

### 外置智能体（externalAgents）

外置智能体 = 会话内把一项任务整体派给外部 coding CLI / ACP agent 执行：模型经 `spawn` 工具 `external` 参数选中条目（`schedule_task` / `dispatch_task` 的 `external` 参数同理），简报原文即外部进程的全部上下文（零会话快照、零本仓工具面），产物按方言实时翻译成卡片 token 流、终报作为观察回写主链。清单恒全局档（settings.json `externalAgents` 键，无项目作用域——项目档声明本机命令属供应链攻击面，整键忽略）。GUI 设置·外置智能体页 = **20 家预置卡片常驻**（一预置一卡，无快速添加/自定义/删除/Registry 弹窗）：卡 = 产品图标 + 名称 + 描述（条目 `description`）+ 探测状态点与核心命令 + **初始化** + **测试连接** + **编辑** + 启用开关；预置条目按 `preset` 键（或旧 Registry 直装条目的 `registry.id`）绑定回预置卡片，非预置存量条目仅 CLI/JSON 面可管、不进设置页。**初始化** = 安装/预热/验活一键（13 家 npx ACP 预置按 Registry 取当前版本安装决议回写 `command`/`args` 与 `registry` 元信息；其余预置补建 `{preset}` 条目），随后真实 probe 验活并在卡内回执（ok=绿「已初始化，可派发」/其余=警示行携 `status`+`detail`+`loginHint`；信息性，不判失败不回滚）；**测试连接** = probe（有条目按 id、未建档按预置缺省不写盘），结果走 toast + 持久化状态点；**开关** = 条目 enabled（无条目则补建 `{id: 预置键, preset}`，关=setEnabled false）；**编辑**弹窗锁定预置类型（无 id/添加变体），未建档保存只落与预置缺省不同的覆盖字段，已建档 update 增量。

20 家预置（条目写 `{ "id": "<自定id>", "preset": "<表键>" }` 即展开缺省再逐键覆盖；配置面同 preset 可多条目、id 自由命名，设置页按一预置一卡归并绑定同预置首个条目）。前七家直装 CLI（本机已装命令即起），后十三家经 `npx -y <包@钉定版本>` 直起（零本机安装、版本随预置钉定，全 ACP 传输）：

| preset | 名称 | 命令 | 登录提示（探测失败时卡片展示） |
|---|---|---|---|
| `codex` | Codex | `codex exec --json -` | `codex login` |
| `claude-code` | Claude Code | `claude -p --output-format stream-json --verbose` | `claude auth login` |
| `opencode` | OpenCode | `opencode run {prompt}` | `opencode auth login` |
| `dsh` | DeepSeek Harness | `dsh --profile acp`（ACP） | `dsh-acp login`（或设 `DEEPSEEK_API_KEY`） |
| `antigravity` | Antigravity | `antigravity acp --process-per-session`（ACP） | 首个会话内 Google 登录 |
| `grok` | Grok Build | `grok acp`（ACP） | Grok 设置内登录（或 env key） |
| `glm` | GLM Agent | `glm-acp-agent`（ACP） | 设 GLM API key |

npx 直起的十三家 ACP 预置（命令统一 `npx -y` 前缀，此处列包名与用途；确切版本随预置钉定，装载后以条目展开为准。登录提示除 `claude-acp` / `codex-acp` 沿用各自 CLI 指引外恒 `sign in on first run (follow the CLI prompt)`）：

| preset | 名称 | 用途 | 包（`npx -y` 之后的参数） |
|---|---|---|---|
| `claude-acp` | Claude ACP | Claude Code 的 ACP 适配桥（免本机 CLI 接线即起 ACP 会话） | `@agentclientprotocol/claude-agent-acp` |
| `codex-acp` | Codex ACP | Codex 的 ACP 适配桥 | `@agentclientprotocol/codex-acp` |
| `gemini` | Gemini CLI | Google Gemini CLI 的 ACP 模式 | `@google/gemini-cli --acp` |
| `copilot` | GitHub Copilot | GitHub Copilot CLI 的 ACP 模式 | `@github/copilot --acp` |
| `qwen-code` | Qwen Code | 阿里通义 Qwen Code（ACP） | `@qwen-code/qwen-code --acp` |
| `kimi-code` | Kimi Code | 月之暗面 Kimi Code（ACP） | `@moonshotai/kimi-code acp` |
| `cline` | Cline | Cline 编码智能体（ACP） | `cline --acp` |
| `auggie` | Auggie | Augment 编码智能体（ACP） | `@augmentcode/auggie --acp` |
| `droid` | Droid | Factory Droid（ACP） | `droid exec --output-format acp-daemon` |
| `kilo` | Kilo Code | Kilo Code 编码智能体（ACP） | `@kilocode/cli acp` |
| `qoder` | Qoder | Qoder 编码智能体（ACP） | `@qoder-ai/qodercli --acp` |
| `pi-acp` | Pi ACP | Pi 的 ACP 适配桥 | `pi-acp` |
| `minimax-code` | MiniMax Code | MiniMax 编码智能体（ACP） | `@minimax-ai/code-acp acp` |

配置示例（`codex` 预置 + 同 preset 第二实例 + 自定义条目）：

```jsonc
"externalAgents": [
  { "id": "codex", "preset": "codex" },
  { "id": "codex-work", "preset": "codex", "env": { "OPENAI_API_KEY": "$ENV:CODEX_WORK_KEY" } },
  { "id": "myagent", "command": "myagent", "args": ["run", "{prompt}"], "dialect": "text", "probeArgs": ["--version"] }
]
```

- prompt 投递：args 占位 `{prompt}` = argv 直传、`{promptFile}` = 临时简报文件路径（用后即删）、皆无 = stdin 投递；acp 传输无占位概念（JSON-RPC 会话投递）。env 值支持 `~` 与 `$ENV:NAME` 间接引用（多账号/多端点隔离）——盘上恒保存引用原文，运行期派发时才展开注入（设置页编辑回写不实化密钥；`$ENV:` 引用缺席环境变量时装载告警、运行期按空串展开）。
- 预置 env：部分预置自带 env 缺省（`claude-acp` 钉 V2 实验开关、`auggie` / `droid` 关自动更新），条目 `env` **逐键覆盖**——生效 env = preset 缺省 + 条目覆盖（`~`/`$ENV:` 展开仍延迟到派发面）；设置页 **测试连接** 探测按展开后 env 注入 acp 握手，验到真实启动环境。
- 探测：设置页卡片 **测试连接** 钮（`POST /settings/external-agents/probe` `{id}` 或 `{preset}`），状态闭集 `ok`（cli 版本行 / acp initialize 握手成功，版本号随状态点提示）/ `not_installed`（命令缺席）/ `handshake_failed`（acp 握手不成）/ `error`；失败态状态点提示 `loginHint` 登录指引——登录态不预判。探测超时缺省 15s（`SUNSHINEX_EXTERNAL_PROBE_TIMEOUT_MS` 可调——CLI 冷启动 / npx 首跑实测常超 5s）；`probe` body `timeoutMs` 或 CLI `test --timeout-ms=<ms>` 逐次动态覆盖；acp 握手超时 detail 携 `initialize timed out (<ms>ms)`。
- 初始化（设置页卡片 **初始化** 钮，`PUT /settings/external-agents/op {op:'initialize', preset}`）：13 家 npx ACP 预置带 `registryId` 映射，按官方 registry 清单（取数超时缺省 5s，`SUNSHINEX_EXTERNAL_REGISTRY_FETCH_TIMEOUT_MS` 可调）取条目 → `installRegistryAgent` 安装决议（npx/uvx 直返命令行；binary 形下载→sha256 校验→解压到 `<dataDir>/external-agents/<id>/<version>/`→声明 cmd 解析为绝对路径）→ 回写条目 `command`/`args`（Registry 当前版本，升级由初始化接管）与 `registry` 元信息（`{id, version}`）；无 `registryId` 的本地预置仅补建 `{id: 预置键, preset}` 条目；随后自动跑一次真实探活（npx 首跑预热即按钉定版本拉包），200 回执 `{ok:true, id, preset, probe:{status, detail?, loginHint?}}`（op body 可选 `timeoutMs` 覆盖随后探活的探测超时）——probe 信息性（登录缺失是首跑常态，不判失败不回滚）。幂等（重复初始化=原地更新/升级）；错误语义 400（缺/未知 preset）/409（预置键 id 被无关条目占用）/502（registry 取数/安装/解包失败）。条目录也能手工登记 `registry` 字段（`{ "id", "version" }` 双非空串）标注来源。
- `approval` 键：`ask`（缺省）/ `deny` / `allow`，acp 传输审批路由（`ask` 经问询卡放行，headless 无问询接缝时按 deny 兜底）；cli 传输不受影响。
- 并发帽与缺省 deadline：`SUNSHINEX_EXTERNAL_CONCURRENT`（正整数，缺省 10）——全部外置条目共享同一执行槽，排队等待计入各自 deadline；单轮缺省 deadline 30 分钟，`SUNSHINEX_EXTERNAL_DEADLINE_MS` 可调（显式 `timeoutMs` / 父预算优先并取较早者）。
- 续跑：`codex` / `claude-code` 预置携带 `resumeArgs` 续跑模板，ok 终态自动登记外部 session id（双键 = 卡片 label / 后台任务 id，帽 32 FIFO）；`spawn` 带 `resume` 参数即续跑同一外部会话（下一轮指令作增量投递），在飞目标拒绝（先收束）、未登记键报可续跑清单；cli 条目无 `resumeArgs` = 不可续跑；acp 条目走常驻会话（见下），跨档案归属错配报 `INVALID_ARG`（`session "X" belongs to <specId>, not <id>`）。
- ACP 常驻会话（acp 传输）：同 label 多次 `spawn` 自动续轮同一 ACP 会话（外部 agent 进程常驻，上下文由其自己保持）；会话键 = spawn label / 后台任务 id（别名同映）/ teammate 名。会话帽 `SUNSHINEX_EXTERNAL_SESSION_CAP`（缺省 12，满帽 LRU 淘汰最旧空闲，teammate 长驻会话 pinned 豁免）、空闲 TTL `SUNSHINEX_EXTERNAL_SESSION_TTL_MS`（缺省 30 分钟，惰性清扫）、取消宽限 `SUNSHINEX_EXTERNAL_CANCEL_GRACE_MS`（缺省 5000ms）。
- 会话默认值：externalAgents 条目可选 `model` / `mode` / `config` 三键（仅 acp 传输生效，建会话时应用为该条目会话的模型/模式/配置项缺省）。
- 动态参数：`spawn` / `dispatch_task` / `schedule_task` 的 `external` 参数支持 `sessionOptions`（model/mode/config，逐键覆盖条目默认值）与 `timeoutMs`（本轮墙钟上限毫秒正整数，与父运行 deadline 取较早者；`schedule_task` 的 `timeoutMs` 随调度记录落档、重启重放保留；缺席走 `SUNSHINEX_EXTERNAL_DEADLINE_MS` / 30 分钟缺省）。
- `external_control` 工具（主链 only；配置了启用外置条目时注册，fork 子智能体工具面不含）：对常驻 ACP 会话做 `status` / `set`（经 ACP `configure()` 改 model/mode/config）/ `cancel`（停当前轮、会话保活）/ `close`（结束进程释放键）/ `reopen`（dead 会话经 `session/load` 重开）；`approval` 字段可逐会话覆写审批档。
- serve 会话端点（GUI 控制面的数据通道）：`GET /session/:id/external-sessions`（常驻会话视图：state / sessionId / approval / modes·configOptions 目录 / 能力快照）+ `POST /session/:id/external-sessions/op`，七 action——`open`（只建会话不投递；label 自动命名 `ext-<档案id>-<n>`，同 label 存活会话幂等返回、跨档案归属错配报错；body 带 `prompt` 即建会话后首投一轮）、`prompt`（对既有会话续轮投递，fire-and-forget、单轮 deadline 缺省 `SUNSHINEX_EXTERNAL_DEADLINE_MS` / 30 分钟；`open` / `prompt` body 可选 `timeoutMs` 动态指定本轮墙钟上限）、`status` / `set` / `cancel` / `close` / `reopen`（语义同 `external_control`）；会话不存在 404、参数/action 非法 400、帽满等 EXTERNAL 冲突 409。
- GUI 外置会话控制面（子智能体卡）：外置行控制条 = 状态点 / mode 下拉 / model 下拉 / Stop，行内输入直接续轮（Enter 发送，IME 组合输入中不误发）；「子智能体」页头「新建外部会话」弹窗 = 档案下拉 + 首条消息（可选，随 open 首投）+ 会话选项折叠（model/mode）——走 `open` 动作；会话视图按需懒拉并缓存。
- `resume` 语义（acp 条目）：ready 态直接续轮投递，dead 态走 `session/load`（load-resume）。

### MCP 服务器（mcp.json）

MCP 服务器登记在项目级 `.sunshinex/mcp.json` 与全局级 `~/.sunshinex/mcp.json`（`mcpServers` 键，与主流 MCP 客户端格式兼容；项目级同名条目遮蔽全局，与技能装载链同构；登记表为空 = MCP 工具全禁）。可靠性口径：每轮任务入口对各 server 做连通性探活（协议级 ping，1s 封顶），失败 server 同轮重建；运行中调用遇连接断链（server 进程死亡/管道断）自动重连并重试，最多 2 次，穷尽如实回报 `MCP_CONNECT_FAILED`（超时与业务错误不重试）：

```json
{
  "mcpServers": {
    "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": { "GITHUB_TOKEN": "ghp_…" } },
    "remote": { "url": "https://mcp.example.com/v1", "transport": "http" }
  }
}
```

- stdio 形态：`command` + 可选 `args` / `env`（transport 可省略）；远程形态：`url` + 可选 `transport`（缺省 `http`，支持 `sse`）与 `headers`（请求头，string → string）。两形态通用的可选键：`enabled`（布尔整机开关，`false` 装配期跳过不连接）、`disabledTools`（停用工具短名数组，装配期不注册即模型不可见）；无 scheme 的 `url` 自动补 `http://`。
- 非法条目跳过不抛（缺 command/url、transport 值未知、形态矛盾），装配面宁可少配不错配。

**项目 MCP 批准阀**（安全阀，防克隆仓库自带 mcp.json 自动拉起进程）：项目级条目**首次装载需你批准一次**——批准前不拉起进程、不装载也不遮蔽全局同名条目。批准 / 拒绝记录写在全局 settings 的 `mcpApprovals` / `mcpDenied` 键（按项目 slug 分账）；拒绝过的不再次询问、装载器直接跳过；全局条目是你亲手配的机器级文件，不过阀。批准渠道三选一：

| 渠道 | 操作 |
| --- | --- |
| GUI | 设置页「MCP」项目作用域下待确认卡（「待确认」徽标 + 确认 / 拒绝按钮） |
| TUI | 启动加载后非阻塞提示未批准项；`/mcp` 面板看「待确认」徽标，`/mcp approve <名>` / `/mcp deny <名>` |
| CLI | `sunshinex mcp list` 标注 pending；`sunshinex mcp approve <名>` / `deny <名>`（写全局 settings） |

`mcp.json` 的增删改查走 `sunshinex mcp` 子命令（见第一节「命令族总览」）或 GUI 设置页；手编文件同样有效。

### 提示词策略（提示词槽位）

七类内部动作各有一份内置最优提示词，不配置即开箱最优。想按自己的习惯调整时放一个覆盖文件即可——配置在文件、不在设置键（语义键表零新增），两级位置任选：

| 槽位文件 | 策略面 |
| --- | --- |
| `memory-extraction.md` | 记忆提取：对话结束后提取什么记忆、准入标准 |
| `memory-consolidation.md` | 记忆整理：条目互联、按主题归组、取代标记的整理策略 |
| `learned-distill.md` | 技能沉淀：什么样的经验值得沉淀与沉淀的章节结构 |
| `compaction.md` | 上下文压缩：摘要时优先保留什么 |
| `init-guide.md` | `/init` 写法策略：AGENTS.md 的大纲口径与写法质量（任务锚/探索协议为协议外壳不可覆写） |
| `plan-doc.md` | 计划书结构策略：`exit_plan` 交稿文档的结构括注（编号步骤行 `1. ...` 为播种 todos 的解析契约，覆写须保留） |
| `sunx-strategy.md` | Sunx 编排策略：sunx 会话冻结段随装配注入的策略两行（仅 sunx 会话消费） |

| 级别 | 位置 |
| --- | --- |
| 全局（本机所有项目生效） | `~/.sunshinex/prompts/<槽位文件>.md` |
| 项目（仅该项目生效，遮蔽全局） | `<项目>/.sunshinex/prompts/<槽位文件>.md` |

覆盖文件 = frontmatter（只写 `mode` 一行）+ 策略正文：

```markdown
---
mode: append
---

（策略正文，语言随你的习惯）
```

- `mode: append`（缺省）：内置默认正文在前、你的正文尾随叠加——内置默认随程序升级自动跟进，补充长期有效；`mode: replace`：整段替换为你的正文。
- 文件在 = 已覆盖；删除文件 = 恢复内置默认。内置默认随程序内置分发，安装时绝不预写文件——目录零脏状态。
- 正文语言不限（属你的物料，原样进提示词）；正文内 `{{大写_TOKEN}}` 形式的占位符会被对应运行值替换，请避用此类写法。frontmatter 缺失、正文为空、`mode` 拼错等坏档按内置默认执行并在服务端日志告警，会话不中断。
- 保存即生效：每次策略调用现读覆盖文件，改完无需重启（下一次提取/整理/沉淀/压缩即按新档执行）。

定制入口三选一：

| 入口 | 操作 |
| --- | --- |
| GUI 设置页 | 「提示词策略」面板：作用域下拉（全局/各项目）+ 筛选 + 「在会话中定制」；行卡=标题+槽位 id+一行说明，编辑/恢复默认右置（恢复默认仅覆盖在座渲染）；「编辑」开居中弹窗直接改正文（重新读取弃改回磁盘现值，保存即生效——编辑器保存裸正文恒按追加组装；replace 语义在正文头手写 frontmatter 承载）（见 [MANUAL-GUI](MANUAL-GUI.md)） |
| 手编文件 | 按上表位置自建覆盖档（GUI 面板透出文件路径） |
| 让 Agent 代写 | 会话里说「帮我定制记忆提取策略」——Agent 反向问清需求后直接落盘覆盖档；GUI 面板「在会话中定制」按钮预填 `⟦   prompt-strategy-creator⟧` 技能实体 chip（由该技能按四步协议经 `sunshinex prompts` CLI 落盘） |

安全白名单：`~/.sunshinex/` 整体写保护，白名单七面放行 Agent 按你的请求直接代为维护——`skills/**`、`agents/**`、`teams/**`、`prompts/**`（提示词槽位覆盖档）、`sunx/<模板id>/sunx.md`（Sunx 模板）、`tmp/**`（创造暂存区：规格文件与插件草稿，不被自动加载/执行）与 `AGENTS.md`；应用档（`settings.json`、`mcp.json` 等）与运行数据目录恒只读（见第六节）。

### 升级与迁移（v1.1 AGENTS.md 硬切）

v1.1 对指令面做了一次破坏性更名，从 v1.0 升级按需跟进三处（文件/键名更替，配置数据零损失）：

- 项目指令文件名为 `AGENTS.md`（全局级 `~/.sunshinex/AGENTS.md`、项目级 `<项目>/AGENTS.md`，见第三节目录树）：文件名即装载判据，`SUNSHINE.md` 等其他名字按普通文件处理——更名为 `AGENTS.md` 即装载。
- 压缩偏好的入口是提示词槽位 `compaction.md`（两级位置与 `mode: append | replace` 语义见上文「提示词策略」节）：`AGENTS.md` 内 `## Compact Instructions` 段落按普通正文处理，压缩偏好请移入 `compaction.md` 覆盖档。
- 全局约定目录的语义键为 `globalAgents`、环境变量为 `SUNSHINEX_GLOBAL_AGENTS`（二者均指 `AGENTS.md` 所在目录，缺省 `~/.sunshinex`）：`globalSunshine` / `SUNSHINEX_GLOBAL_SUNSHINE` 按未知键同判（告警不生效），改写新名即生效。

## 三、目录与文件

**全局级 `~/.sunshinex/`**

```
~/.sunshinex/
├── settings.json               # 全局配置（第二节；含 providers / plugins / mcpApprovals / mcpDenied）
├── mcp.json                    # 全局 MCP 服务器登记（被项目级 .sunshinex/mcp.json 同名遮蔽；不过批准阀）
├── schedules.json              # 定时任务定义与执行记录（GUI「定时任务」页；daemon 级，跨工作区）
├── remote-hosts.json           # SSH 远程主机档案（名称/host/端口/凭据；GUI「设置·远程主机」，见 MANUAL-GUI「远程工作区（SSH）」节）
├── expose-state.json           # 手机远程访问隧道状态（长期令牌/自定义域名绑定；daemon 级，缺省落 userConfigDir）
├── plugins/<id>/               # 用户级插件（plugin.json + 资源；同 id 遮蔽内置，见 6.4）
├── agents/<id>/agent.md        # 全局子智能体（frontmatter 可选 enabled，缺省开；见 5.3）
├── teams/<id>/team.md          # 全局预定义团队（frontmatter name/description/members/lead/enabled，正文=章程；项目级同名遮蔽，见 5.6）
├── prompts/<槽位>.md           # 提示词槽位覆盖档（见第二节「提示词策略」）
├── AGENTS.md                   # 个人全局约定，跨所有项目生效（对标 ~/.claude/CLAUDE.md）
├── skills/<id>/SKILL.md        # 全局技能，跨项目共享
└── projects/<工作区>/data/     # 各项目的运行时数据（按启动目录自动隔离）
    ├── sessions/               # 会话日志（/resume、--resume、--continue 据此恢复）
    ├── teams/<journalId>/      # 会话级智能体团队/板/inbox（与 journal 同键；新会话空板）
    ├── memory/                 # 持久记忆：MEMORY.md 索引 + <slug>.md 记录 + topics/<主题>.md 综述页（整理派生物，删目录即回退）
    ├── skills/                 # 自动沉淀的学习技能
    ├── worktrees/              # worktree 隔离工作树（见 5.5）与登记表 registry.json
    ├── runs/                   # 任务账本（/status 与状态栏统计）
    ├── tasks/                  # 后台任务：任务日志 <id>.log + 会话账本 ledger-<journalId>.jsonl（重开/重启可回溯）
    ├── kb/                     # 知识库数据
    ├── tool-outputs/           # 超长工具输出的完整原文（正文只留预览 + 路径）
    └── archives/               # 压缩时折叠的链行归档
```

`projects/` 这一层不限家目录所在盘：`projectsDir` 指到哪，各工作区的数据就落哪（如 `"projectsDir": "D:\\sunshinex-projects"`），逐工作区分目录的隔离与防撞名语义不变——家目录分区吃紧或想把运行数据放独立盘时用。留空即缺省形态（`~/.sunshinex/projects`）。

> `SUNSHINEX_DATA_DIR` 是**开发与测试专用**的环境变量重定向口，用户配置面以 `projectsDir` 为准（换盘、分区都走它）。定时任务档 `schedules.json` 同源：缺省落 `userConfigDir()`，该变量在场时落其下（隔离开发/测试，绝不读写真实调度档）。

> 定时任务（daemon 级调度器）只在 GUI / `sunshinex serve` 里运行与管理：落点三种——新建项目会话 / 发已有 Sunx / 发通道绑定聊天（后两种不建席，忙时排队不丢），CLI / TUI 进程本身既不触发也不提供管理面；详细用法见 [MANUAL-GUI.md](MANUAL-GUI.md) 的「定时任务」一节。

**项目级 `<项目>/`**

```
<项目>/
├── AGENTS.md                   # 项目约定（/init 生成或手写）
├── .sunshinex/
│   ├── settings.json           # 项目级配置（覆盖全局；已在 .gitignore）
│   ├── mcp.json                # 项目级 MCP 服务器登记（同名遮蔽全局；首次装载过批准阀；可提交入库共享）
│   ├── skills/<id>/SKILL.md    # 项目技能（原生项目技能根；.agents/.claude/.codex/.cursor 同形兼容根也装载）
│   ├── agents/<id>/agent.md    # 项目子智能体（唯一项目落位；见 5.3）
│   ├── prompts/<槽位>.md       # 项目级提示词槽位覆盖档（遮蔽全局；见第二节「提示词策略」）
│   └── teams/<id>/team.md      # 项目预定义团队（frontmatter name/description/members/lead/enabled，正文=章程；同名遮蔽全局，见 5.6）
```

- 技能标准形态统一为 `{根}/skills/{id}/SKILL.md`，正文前 frontmatter 写 `name` 与 `description`。
- 技能生效顺序：项目级 > 全局级 > 学习级（沉淀产物垫底）> 插件（链尾；插件技能以 `<插件id>:<技能id>` 全名注册，裸名沿链解析）。
- 文件读取缺省全盘开放；写入信任项目根与已登记信任目录，越界写走审批或拒绝（详见第六节）。

**配置实时同步（serve/GUI）**：`sunshinex serve` 运行期间监听全局 `~/.sunshinex/`（settings.json / mcp.json / agents / plugins / teams / prompts）与各活跃项目的 `.sunshinex/`（settings / mcp / skills / agents / teams / prompts）及 `.agents/.claude/.codex` 兼容技能根的 skills/；文件改动（手编、CLI 写、另一窗口 GUI 写）经 300ms 防抖合并后以 WS `config-changed` 帧广播，打开中的设置页自动刷新（≤1s）；daemon 自身的结构化写做回环抑制，不产生多余刷新。CLI 与 TUI 是一次性进程不做监听——它们写盘后由 GUI 跟上，GUI 写后 CLI / TUI 下次读盘即见。settings.json 变更额外触发模型层热重载（providers 清单原地换芯，新任务即刻按新配置装配）。监听不可用（网络盘 / 权限）时降级为打开页面即读，功能不阻塞。

### 内置技能与「在会话中创建」

- 内置插件 `plugins/sunshinex/` 随包分发 **25 个种子技能**（缺省启用）：十一个既有技能（`bro` / `interrogate` / `ketchup` / `reflect` / `reframe` / `sharpen` / `skill-installer` / `skill-creator` / `plugin-creator` / `a2ui` / `html-app`），加 14 个创作者技能——`agent-creator`、`team-creator`、`mcp-creator`、`external-agent-creator`、`provider-creator`、`voice-creator`、`prompt-strategy-creator`、`global-rules-creator`、`sunx-creator`、`project-creator`、`remote-host-creator`、`channel-creator`、`custom-domain-creator`、`security-creator`（`plugin-creator` 同步升级为 `plugins validate` → `install` → `enable` 四步流程）。
- 每个创作者技能统一遵循**四步协议**：① **收集**——先只读发现真实选项（`* list --json` / `providers list` / `paths --json` 等）；用户已给想法则校验取值域与冲突，不可行解释并给替代，未给则列选项与推荐默认；② **确认**——展示含来源标注（用户指定 / 已校验想法 / 推荐默认 / 继承）的完整摘要表，等明确确认后才写盘；③ **执行**——经 `sunshinex ... --json` CLI 创建（密钥优先走 spec 文件，输出不回显密钥；不手编 `settings.json`/团队/智能体等文件）；④ **验证与交接**——用 `list` / `test` 复核并报告结果、生效范围（如「新会话才加载」）与后续修改方式。
- GUI 全部 17 个「在会话中创建/定制」目标映射到对应创作者技能实体 chip（显示 `⟦   <skill>⟧`，发送时展开为 `sunshinex:<skill>` 引用）：skills / agents / teams / mcp / plugins / external-agents / providers / voice-models / prompts / global-rules / remote-hosts / sunx / sunx-group / project / channel / custom-domain / permissions（安全与权限页按钮文案「在会话中定制」→ `security-creator`；`sunx` 与 `sunx-group` 共用 `sunx-creator`）。**不新增内建创建工具**——创建动作统一由创作者技能经 CLI 完成。
- 飞书通道快速创建（`channels quick-create`）：`begin` 返回 `deviceCode` / `userCode` / `verifyUrl` / 过期与轮询间隔；agent 必须把 `verifyUrl` 原样作为可点击 Markdown 链接交给用户并请在飞书侧授权，随后 `finish <deviceCode>` 轮询至终态自动落表（连接测试 best-effort，失败不回滚）；成功输出只含 `id`/`name`/`platform`/`appId`/`test`，**任何输出与报告不含 appSecret**；授权链接过期/被拒需重新 `begin`。

## 四、基本用法

| 界面元素 | 含义 |
| --- | --- |
| `░` | 你的输入 |
| `✻ Thought for Ns` | 思考摘要（`Tab` 展开） |
| `● [VERB]` / `⎿ ✓` `⎿ ✗` | 工具调用行 / 结果行 |
| 系统提示行 | 状态回执（暗色）；`!` 黄色为警示、`✗` 红色为失败（帮助/回执等普通信息不加警示色） |
| 正文 | 模型答复（Markdown 渲染） |
| 状态栏 | tokens · ctx 占用 · turns·steps · 模型名 · effort · cache 命中 · todo 进度 · 状态（耗时只在上方活动行以可读时长显示，如 1h 21m 30s） |

- 提交：回车；行尾单个 `\` 回车为多行续行；`Shift+Enter` / `Alt+Enter` 插入换行不提交（Shift+Enter 需终端键位绑定——Windows Terminal 首次用 `/terminal-setup` 自动配置，kitty 协议终端原生支持）；运行中继续输入自动排队。
- 图片附件：`Ctrl+V` 直读剪贴板图片（Windows 经 PowerShell/macOS 经 osascript/Linux 经 wl-paste→xclip 回退），或整行粘贴图片文件路径（复制文件后终端粘贴的路径文本自动转附件）；附件以 `[Image 1] [Image 2]` chips 显于输入行上侧，空缓冲 `Backspace` 逐个弹出，上限 8 张（溢出提示）；纯图无文本也可发送。发出后消息区按 Claude Code 形态显示 `[Image 1]` 占位标记（图上文下），图片本体经 dataURL 随消息进模型上下文（终端不渲染图片内容）；运行中带图输入自动排队，轮收束补跑不丢图。
- 历史回看：`Tab` 折叠/展开过程行（按正文与阶段分段折叠），`Ctrl+O` 展开当前一个轮次（自最近一次输入起）的全部工具与思考行详情全文。

**会话命令**（输入 `/` 后按 `Tab` 补全；命令只认裸形式，带参枚举形态与不在清单的命令统一回执「无法识别命令，使用 /help 查看使用方法」）

| 命令 | 作用 |
| --- | --- |
| `/init` | 分析项目，生成或补全 `AGENTS.md`（已存在时只补缺失项，不改动既有内容） |
| `/goal <目标>` | 设定目标，自动验收修正直到全部判据通过（内嵌 `（验收标准：…）` 多判据一并生效），见 5.2 |
| `/scheduler <需求>` | 按自然语言需求创建定时任务（提示词注入命令：作业指引注入会话链，模型经 `create_scheduled_task` 完成创建；仅桌面会话可用） |
| `/agent-team <需求>` | 为需求创建智能体团队（提示词注入命令：模型经团队工具面建队/写章程/铺看板任务，lead 不亲做成员工作） |
| `/swarm <任务>` | 组建团队协作完成任务（提示词注入命令：复用或组建团队，分解并发执行，lead 整合成员产出交付最终结果） |
| `/plan <目标>` | 先规划后执行，见 5.1 |
| `/new` | 新会话（清消息、待办与上下文；记忆与账本保留） |
| `/resume` | 恢复已保存会话：选择卡（`↑`/`↓` 选择、`Enter` 恢复、`Esc` 取消），>8 条支持输入筛选（`Esc` 先清词再取消）；消息、待办、档位、上下文与未投递排队行全还原 |
| `/rewind` | 回退当前会话到任意历史任务轮，见 5.4 |
| `/fork` | 从任意历史轮复制出平行会话，见 5.4 |
| `/btw <问题>` / `/side` | 辅助问答：fork 整档旁路一次性回答提问（答案以 `⪽` 旁白行落屏，主链上下文零污染）；`/side` 为 `/btw` 别名 |
| `/skill` | 插入技能引用（浏览兜底）：选择卡列出可用技能（`↑`/`↓` 选择、输入即筛选、`Esc` 取消），选定把 `/技能id ` 插入输入框（可补意图后一并提交），不直接载入上下文 |
| `/<技能id>` | 技能软引用（消息内文本）：在消息中书写 `/技能id`（可后接任务意图），模型按 skills 清单匹配后经 `skill` 工具软加载；技能软引用无 Tab 补全（命令面仅纯内置命令） |
| `/compact [关注点]` | 立即压缩上下文，可指定优先保留的内容；接近窗口上限时也会自动压缩 |
| `/kb-index [目录]` | 构建知识库索引（缺省当前工作区；对目录内 md/txt 走计费 embedding，完成后 `kb_search` 本会话即时可用；同 `sunshinex kb-index`） |
| `/help` | 命令清单 |
| `/status` | 会话与账本摘要 |
| `/context` | 上下文构成报表：各段（系统提示词稳定段 / AGENTS.md 指令 / 技能清单 / 记忆索引 / 压缩摘要 / 会话链 / 待注入技能块）的估算 token 大小与占窗口比例，会话链再按动作细分（task / reply / tool-call / tool-result…）；只读观测，不改变上下文 |
| `/tasks` | 列出后台任务（id/类型/状态/标签与输出文件路径，输出用 `read` 查看——GUI 任务面板附末 4KB 尾读；账本随会话持久化，重开/重启可回溯；后台 exec 与后台子智能体产生，模型以 `task_wait` / `task_stop` 等待或停止——仅台账 exec/spawn；板任务走 `agent_team_task_wait` / `agent_team_task_stop`，见 5.6） |
| `/model` | 切换模型：选择卡列出 `providers` 多源清单（`源/模型` 即选即切，首项标注「默认」（缺省模型=首源首模型）、当前项标注，对后续任务生效）；未配置 `providers` 时给配置指引 |
| `/model-tier` | 切换模型档位：选择卡三档即选即切（当前档标注，对后续任务生效）；各档实际选中的模型 = providers models 条目的 `tier` 标注（同档取第一，无标注回缺省模型） |
| `/model-effort` | 切换思考强度：选择卡七档 + default，回执实际生效档 |
| `/mcp` | MCP 服务器面板：两级清单卡（名称/作用域/启用状态点/遮蔽标注/审批态，项目待确认服务器带「待确认」徽标与批准指引）；`/mcp enable|disable|approve|deny <名称>` 就地启停（写所在作用域 mcp.json）与项目批准阀审批（写全局 settings），执行后回显并重绘；新增/编辑经 `sunshinex mcp` 子命令 |
| `/agents` | 子智能体面板：两级位置清单卡（id/作用域/遮蔽标注/启用状态/描述）；`/agents enable|disable <id>` 就地启停（写所在作用域 agent.md enabled 行）；新增/编辑经 `sunshinex agents` 子命令 |
| `/teams` | 智能体团队面板：两级清单卡（id/作用域/遮蔽标注/启用状态/成员与缺失成员警示），只读——编辑经 GUI 设置（Agent Teams）或 CLI catalog API（面板不做表单）；消息中以 `$<agent-id>` 点名智能体、`#<team-id>` 引用团队（引用未匹配在册条目时发送侧给一条提示，原文照发） |
| `/plugins` | 插件面板：内置+用户两级清单卡（id/启用状态/来源段/平台可用性）；`/plugins enable|disable <id>` 写项目 settings 插件启用键；配置与安装经 `sunshinex plugins` 子命令 |
| `/providers` | 模型提供方面板：只读清单卡（源名/模型数/密钥槽在场状态/默认源标注）+ 编辑引导（`sunshinex providers` 子命令或 `$EDITOR settings.json`；面板不做表单） |
| `/add-dir <目录>` | 向会话追加信任目录（读写同项目根，本会话内生效；另见 6.1 的 `--add-dir` 与配置面） |
| `/add-host <主机>` | 网络出口策略运行期授权口：追加放行主机名进白名单（`networkPolicy=on` 时 exec 出站按名单放行；代理 hosts 回调现场求值，即时生效无需重启代理） |
| `/terminal-setup` | 一键配置终端键位：Windows Terminal 写入 Shift+Enter 换行绑定并解绑 Alt+Enter（写前备份、幂等）；未找到 WT 时给 VSCode 指引 |
| `/archive` | 归档当前会话：移出主列表与最近会话（档保留不删；TUI `/unarchive`、GUI 顶栏已归档徽标或左栏归档会话页可撤销）；运行中不可用 |
| `/unarchive` | 撤销归档：选择卡列出已归档会话（归档时间降序，输入即筛选），选中即撤销——会话回到主列表与 `/resume`；GUI 命令通道作用于当前会话（跨会话撤销走归档会话页） |
| `/delete` | 删除当前会话：须先 `/archive`（未归档时提示先归档）；清会话档全家（含面板私有档）并开新会话，不可恢复；运行中不可用 |
| `/memory` | 列出持久记忆 |
| `/memory-add <内容>` | 添加记忆（与自动提取同一写时闸门） |
| `/memory-rm` | 删除记忆：多选卡 Space 勾选、Enter 批删、Esc 取消；>8 条支持输入筛选（`Esc` 先清词再取消） |
| `/memory-gc` | 立即整理记忆：为条目建 `links` 互联、按主题归组生成 `topics/` 综述页、被取代条目标 `superseded_by` 隐于索引（Wiki 化组织，索引分「主题/散条」两段） |
| `/memory-on` / `/memory-off` | 本会话开启/关闭持久记忆（`/new` 后恢复缺省） |

**任务形态与专项能力**各自成节：plan（5.1）、goal 验收修正环（5.2）、子智能体（5.3）、会话回退与分叉（5.4）、Worktree 隔离（5.5）；权限模式与审批（六）、中断与运行控制（七）、快捷键（八）。

## 五、任务形态与专项能力

### 5.1 plan 模式

计划模式是流程标记（非权限档）：武装后每次提交=调研 run（只读强制），模型调研完经 `exit_plan` 出牌，确认卡批准后**同一 run 无感继续实施**（无需重发任务）。`exit_plan` 是**通用提案工具**（2026-11-04）——任何权限档可调，审批面就是计划卡本体。

- `​/plan`（裸）= 切换到计划模式（武装，幂等可重复发送，任何状态可用——运行中武装对下一次提交生效）；输入框提示随之切换。`/plan off` 退出。
- **出牌协议（挂起工具）**：模型调研完经 `exit_plan` 工具显式提交计划（工具行显示计划名，点击可打开计划文件原文）；计划书同时落盘会话数据目录（`sessions/<会话id>.plan.md`，每轮修订覆盖写，删除会话随之清除）。出牌期间 run 不收口（界面保持运行中），裁决结果作为工具结果回喂。
- **确认卡按钮随当前档自适应**：只读域（计划模式 / 只读模式）三键——`y` 实施（工作区编辑，缺省档）/ `f` 实施（完全访问）/ `n` 重新计划附反馈；可写域（工作区编辑 / 完全访问）两键——`实施`（当前档，无落档切换）/ `重新计划`。批准即按所选档实施（可写域=维持本档），实施进度由模型经 `todo_write` 自主维护（批准时按计划书 Steps 播种）。`Esc` 放弃本轮；空反馈=放弃本轮。
- **重新计划环**：`n` 附反馈 → 模型原地修订 → 再次出牌 → 新卡替换旧卡（单槽不叠卡），自然迭代无轮次上限。
- `/plan <目标>` = 武装并立即按该目标规划。按会话状态三分：空闲立即规划；规划/确认卡在途 → 按新目标重新规划（旧流程中止、旧卡撤）；任务运行中 → 目标入队，当前任务收口后自动转规划（不中断在途工作）。
- 执行中待办卡默认只显示当前进行项，`Tab` 展开完整清单（✓ 已完成 / ▸ 进行中 / ○ 未开始）；待办卡实时跟随；某项失败即暂停剩余步骤并说明原因。

### 5.2 goal 自动验收修正环（/goal）

`/goal <目标>`：目标即验收条件，系统自动循环「执行 → 逐条验收 → 未过回修」。判据来自目标内嵌的 `（验收标准：…）`（无内嵌时整个目标作为单一条件），每轮以结构化裁决（满足 / 未满足 / 不可满足）并附系统执行证据逐条判定；未通过项作为修正要求回注下一轮，直至全部通过或触发护栏（不可满足立即终止；判据服务不可用自动重试后暂停；轮次与时长上限兜底）。暂停或失败后重发 `/goal <同一目标>` 可续走（会话链保留上下文）。相同引擎也用于 CLI：`sunshinex run <dir> --goal="..."`（见「一、CLI 命令总表」）。

GUI 呈现（2026-12-26 用户裁定）：顶部极简目标条（运行中=转圈+目标名；其他状态=目标图标+目标名+灰色状态字，点击开目标页签）；目标页签每个目标一张卡，卡内每行=一轮迭代（序号、迭代名、状态、耗时），点击迭代展开逐条裁决明细；对话正文每轮以一行迭代名衔接（点击定位到页签对应迭代）；运行中可在页签内暂停 / 结束 / 调整目标，暂停后可继续，也可在对话输入框中途插入说明。

### 5.3 子智能体（spawn）

模型可派发子智能体并行处理独立子任务，过程不占用主链，只回写一行结论。

- 运行中：每个子智能体在输入框上方显示一行实时面板（`名 · 当前工具/任务`，多个子智能体多行并存）。
- 结束后：整段记录折叠进 `● [SPAWN]` 调用行（单行摘要含步数/耗时尾注）；`Ctrl+B` 浏览模式下 `Enter` 进全屏查看回看完整转录（运行中子智能体为实时流式；`Tab` 切换完整时间线/正文形态，`Esc` 退出）；`Ctrl+O` 展开当前轮次全文。
- 展开状态跨窗口缩放保留；`/resume` 恢复后回落折叠。
- 预算护栏：子智能体不设 token 硬顶（护栏交给步数与墙钟），需要限时配 `subagentTokenCap`（独享值，不继承主链剩余，0 = 不限制）；步数上限与主链同源（`maxSteps`）；墙钟上限可用 `spawn` / `dispatch_task` / `schedule_task` 的 `timeoutMs`（毫秒正整数，与父预算取较早者；外置缺省走 `SUNSHINEX_EXTERNAL_DEADLINE_MS` / 30 分钟）。
- 模型与思考强度：设置页「上下文与限额 → 子智能体与团队」的「子智能体模型」选择器（语义键 `subagentModel` / `subagentReasoningEffort`）可单独指定子智能体所用模型与思考强度；两项留空时默认跟随主对话（主对话当前模型与主会话思考强度）。
- 自定义角色：项目级放 `<项目>/.sunshinex/agents/{id}/agent.md`，全局级放 `~/.sunshinex/agents/{id}/agent.md`（frontmatter `name`、正文写职责）；可声明 `isolation: worktree` 获得独立工作树（见 5.5）。frontmatter 可选 `enabled`（缺省 `true`；`false` = 从注册表剔除，等同不存在，`/agents` 面板仍可见可再启用）、`model` / `effort`（角色专属模型/思考强度覆写，缺省跟随主对话——设置页预设行与编辑器均可改）。两级装载序 后装遮蔽：全局 → 项目新家（同名就近遮蔽）。启停与增删改：`/agents` 面板或 `sunshinex agents` 子命令。
- 追加消息（续跑）：`spawn` / `dispatch_task` 传 `resume: <卡片名或后台任务 id>`，指向本会话已终态的子智能体——新任务追加到该执行体的累计上下文（上轮简报、工具轨迹、结论）之后续跑，不新开实例；适合对同一份工作上下文做迭代打磨/修复/追加。还在跑的目标会被拒绝（先等终态，如 `task_wait`），未知名会带回可续跑清单。相互独立的任务不要带 `resume`（保持上下文隔离）；每轮结论照常回写主链一行。
- 外置执行体：`spawn` 传 `external: <条目id>` 把任务整体派给外部 coding CLI/ACP agent 执行（简报即全部上下文，零本仓工具面；终报回写主链）——条目配置与预置表见「二、配置」外置智能体专节。
- 团队形态：`create_agent_teammate` 工具创建智能体团队成员（长驻，自主认领团队任务，见 5.6）；agent.md frontmatter `executor: external:<条目id>` = 外置成员（统一走 ExternalAgentRunner：cli 条目每任务起独立外部进程，acp 条目成员持 pinned 常驻会话跨任务复用，见「二、配置」外置智能体专节）。

### 5.4 会话回退与分叉（/rewind · /fork）

**`/rewind` 回退**：回退当前会话到任意历史任务轮，恢复粒度=任务轮起点；锚点轮的输入自动回填输入框、可编辑重发；被回掉的后续轮次**保留在原会话**，`/resume` 随时找回。
恢复内容三选：

| 选项 | 范围 |
| --- | --- |
| `code and conversation` | 对话 + 代码 |
| `conversation only` | 仅对话 |
| `code only` | 仅代码 |

代码回退只跟踪 write / edit 工具改写的文件（pre-image 影子快照，存于数据目录 `sessions/_blobs/`）；exec 命令副作用与外部编辑不跟踪——**不是 git 替代**。

**`/fork` 分叉**：从任意历史轮复制出平行会话并切换过去，源会话原样保留；`/resume` 列表中分叉会话带 `↳ fork from …` 血缘标注。在 `/resume` 列表选中历史会话后还可选 `Fork from…`，从该会话的任意任务轮二次分叉（目标无需是当前会话）。

### 5.5 Worktree 隔离

把改动限制在独立 git 工作树内，主工作区零改动。三个入口：

| 入口 | 用法 |
| --- | --- |
| 启动旗标 | `--worktree[=<name>]`：启动即进入隔离树（裸旗标自动命名） |
| 会话内对话 | 说「在隔离 worktree 里做……」模型即调 worktree 工具 `create` 切换；`exit` 返回主工作区；`list` 查看登记（plan 模式下仅 `list` 可用） |
| 子智能体声明 | agent.md frontmatter `isolation: worktree` 或 spawn 入参声明，子智能体获得独立树；工作区非 git 仓时静默降级为主工作区执行 |

生命周期：树落数据目录 `worktrees/<name>/`、分支 `worktree-<name>` 从当前 HEAD 分叉。干净树随会话自动清理（含分支），脏树保留并标记待处置；CLI 非交互路径一律保留。

### 5.6 智能体团队与任务协作

任务清单：可设依赖（失败/取消自动拦住下游）与 `retryOf` 重试链；按会话 `journalId` 落盘（`data/teams/<journalId>/`），同会话重启恢复，`/new` 新会话空板。总开关 `agentTeams`（settings / `SUNSHINEX_AGENT_TEAMS`，缺省开）：关则不注册下列团队工具。

**预定义团队**：项目级 `.sunshinex/teams/<id>/team.md` 或全局级 `~/.sunshinex/teams/<id>/team.md`（frontmatter `name`/`description`/`members`/`lead`/`enabled`，正文写章程；成员按 id 引用子智能体注册表，含内建四角色）。`/teams` 面板两级清单只读；增删改与启停走 GUI 设置·智能体团队。清单进会话冻结快照，`#<team-id>` 软引用经 `load_agent_teams` 加载章程实例化。

**模型工具**（`agentTeams` 开时注入）：`create_agent_team` → `create_agent_teammate` → `create_agent_team_task` / `update_agent_team_task` / `get_agent_team_board` / `send_agent_team_message`；等待与停止板任务用 `agent_team_task_wait` / `agent_team_task_stop`（与通用 `task_wait` / `task_stop` 分域——后者只服务 exec/spawn 台账）。

**对话操作**：

| 你说 | 效果 |
| --- | --- |
| 「拆成任务按依赖跑」 | 建任务，前置完成后自动开始 |
| 「t2 依赖 t1」 | 设置依赖：t1 终态前 t2 保持 pending（失败/取消拦住下游） |
| 「重跑 task-<id>」 | 取消旧任务后以 `retryOf` 重试（新任务接续依赖链） |
| 「取消 t4」 | 取消未开始的任务 |
| 「等跑完」 | 等待并汇报各任务结果 |

**Ctrl+T 团队看板**（与 `Ctrl+B` 互斥）：

| 键 | 作用 |
| --- | --- |
| `↑` / `↓` | 移动 |
| `Enter` | 无动作（任务行选择态；面板无审批卡——审批走会话对话流） |
| `Esc` | 退出 |

行示例：`○ 标题 ← task-run-tests-a8c1 @w1`（行首任务号不上屏，仅作内部锚点）——状态用全 TUI 统一符号：○ 待派 · ▸ 执行中 · ✓ 完成 · ✗ 失败 · ⊘ 取消；`@名字` 为执行者（已执行显实际执行者，未执行显指派）。

**智能体团队成员**（成员=上下文承载体：独立子会话+自有记忆，本身无生命周期、无停止概念；生命周期属于板任务——任务完成成员回归待命。智能体团队 = 多成员共享看板协作的形态，长驻分工用；小探查用 5.3 spawn 一次性子智能体即可；缺省上限 8，环境变量 `SUNSHINEX_MAX_TEAMMATES=<n>` 可调）：

| 操作 | 方法 |
| --- | --- |
| 开 | 「创建智能体团队成员 reviewer」（模型走 `create_agent_teammate`）；或指定 `.sunshinex/agents/{id}/agent.md` 注册角色作框定（项目级/全局级见 5.3） |
| 看 | `Ctrl+B` → `Enter` 转录（行 = `名字 · 当前任务`；转录内每轮任务为灰底内容带，`✉` 行为成员间交流） |
| 打断当前任务 | 转录页两次 `Ctrl+C`（只打断这一个任务，成员保留续认领）；或 `agent_team_task_stop <板任务 id>` / `agent_team_task_stop <成员名>` |
| 消息 | 成员间可互发（`send_agent_team_message`），转录可见；外置成员（`executor: external:<条目id>`）不收消息（无收件箱，发往它的消息直接报错） |
| 看板对照 | `Ctrl+B` 行 = `名字 · 当前任务`；`Ctrl+T` 行 = 任务 + 状态符号 + 执行者 |

**预算帽**：环境变量 `SUNSHINEX_TEAM_TOKEN_CAP=<tokens>`；用满后新任务排队，提示 `team budget exhausted`。

**单任务墙钟**：成员单任务超时缺省 30 分钟，环境变量 `SUNSHINEX_TEAMMATE_TASK_TIMEOUT_MS=<ms>` 可调。

**外部执行体**：`executor: external:<条目id>` 的成员（见 5.3 与「二、配置」外置智能体专节）——任务派给外部 coding CLI/ACP agent 执行（acp 条目成员会话 pinned 常驻、跨任务复用），只显示起止与结论；停法同上；命令缺席/握手失败等任务失败并注明（失败态带该条目 `loginHint` 登录指引）。

**流水线**：`sunshinex pipeline <目录> --goal="目标"`（计划→开发→测试→评审→交付，交付前 `y/n`；`--yes` 跳过交互直接批准）。

## 六、权限档与审批

| 档 | 语义 |
| --- | --- |
| `read-only` | 仅非变异操作放行（读 / 搜索 / 问询 / 待办 / worktree 列表）；写与变异命令直接拒绝并附切档提示 |
| `acceptEdits`（缺省） | 信任域内写文件直放；域外写 / 联网 / 执行命令弹审批卡 |
| `full-access` | 未命中 deny 规则一律自动批准（受信场景；deny 规则与破坏性命令底线仍生效） |

**计划流程**：计划模式（`/plan`，见 5.1）——规划期权限临时覆盖为只读，产出计划书（Markdown）经确认卡批准（按钮随当前档自适应，只读域三选=实施·工作区编辑 / 实施·完全访问 / 重新计划）后同一 run 无感执行；`plan` 是流程标记而非权限档，批准即落所选档。

审批卡与确认卡均为选择器形态（对标 Claude Code）：`↑` / `↓` 移动高亮，`Space` / `Enter` 选定，数字 `1`–`3` 直达；单键快捷 `y` 放行一次 · `a` 本会话放行 · `n` 拒绝 仍然可用，`Esc` = 拒绝。

**AskQuestion 问询卡**：模型可经内置 `ask_question` 工具主动向你提问（单选 / 多选 / 「Other…」自由输入），键位同上（多选 `Space` 勾选、`Enter` 提交全部勾选）；`Esc` 放弃作答，模型收到「已跳过」并自行调整。无交互终端的 CLI 场景回落为编号输入，完全 headless 时自动按跳过处理。
任何模式下硬性拦截：破坏性命令（`dd` / `fdisk` / `shutdown` 等）与「下载即执行」管道。

### 6.1 读写范围

| 面 | 行为 |
| --- | --- |
| 读取 | 缺省全盘开放；`readFence` 开启后信任域外读取同样走审批（acceptEdits 档）/ 拒绝（其余档） |
| 写入 | 信任项目根与信任目录；越界写按权限档：acceptEdits 审批 / read-only 拒 / full-access 放行 |
| 会话放行 | 写审批选 `a`（本会话放行）按**目录**登记，同目录后续写免批 |

写保护硬边界：`settings.json` 与 `.git/**` 恒拒（git 状态变更走 `exec git`）；`~/.sunshinex/` 整树只读，仅白名单七面可写（`skills/**`、`agents/**`、`teams/**`、`prompts/**`、`sunx/<模板id>/sunx.md`、`tmp/**` 创造暂存区、`AGENTS.md`）；会话数据目录只读（仅 `<dataDir>/memory/**` 与 `<dataDir>/skills/**` 两窄口对主链开放）；不借权限档放宽、用户 `allow` 规则不可放宽。

信任目录运行期追加：TUI 内 `/add-dir <目录>`，或启动参数 `--add-dir=<目录>`（可重复）；也可配置进 `settings.json` 的 `permissions.additionalDirs`。

### 6.2 规则面（permissions）

`settings.json` 的 `permissions` 键（见第二节字段表）在审批之上叠加规则：

| 键 | 行为 |
| --- | --- |
| `deny` | 命中即拒；两级合并取并集，项目级不可解除全局级 |
| `allow` | 命中免审批 |

规则语法 `Tool(specifier)`：

| 工具面 | specifier 形态 |
| --- | --- |
| 文件工具（Write/Read/Edit） | 路径 glob：`**` 跨段、`*` 不跨段、无 `/` 对文件名匹配（相对项目根） |
| `Bash(...)` | 命令匹配，尾 `*` 为前缀通配 |
| `mcp__<server>__<tool>` | 直名，尾 `*` 通配 |

### 6.3 命令执行沙箱

| 键 | 语义 |
| --- | --- |
| `sandbox` | Linux 下命令执行经 Landlock 内核围栏；`off` 一键关 |
| `isolation` | 隔离口径 `landlock` / `seatbelt` / `container` / `host`，留空自动探测（selfcheck 上屏） |

known-issue（older Landlock ABI）：较旧内核下如遇 git 或写设备类命令在沙箱内失败，先设置 `SUNSHINEX_SANDBOX=off` 重试即可恢复，并向上游回报该环境信息。

### 6.4 插件（plugins）

插件把进程外 MCP server（浏览器操作、桌面操作等能力）包成可开关的治理单元：manifest 声明贡献什么、默认开不开、工具分几级审批。安装 = 把插件目录放进插件根，卸载 = 删除；`sunshinex plugins list` 看装载结果，`sunshinex plugins validate <目录>` 校验（开发细节见 `docs/PLUGIN-DEV.md`）。

| 根 | 位置 | 说明 |
| --- | --- | --- |
| 内置 | `<安装目录>/plugins/<id>/` | 随包分发 |
| 用户级 | `~/.sunshinex/plugins/<id>/` | 自装插件；同 id 遮蔽内置 |

**目标机安装步骤（内置插件带依赖时）**：包分发不含深层 `node_modules`（npm 打包恒剔除各级 `node_modules`，插件目录到手只剩 manifest/README/package.json）。**两内置插件均已单文件束化**（依赖图内联进各自单文件束，browser-use 为 `server/host.js` 宿主束=manifest 启动入口，目标机零补装——computer-use 用系统 powershell；browser-use 用系统 Chrome，均系统 node 即可）；自装插件依赖在目标机**首次启用前**补装（`pnpm --dir <插件目录> install` 或 npm 同义）。启用失败的表现：会话装配时该 server 连接失败，警告单出现 `assembly failed (browser-use): …`——降级语义，只损失此单 server 的工具，会话照常不中断；补装后**新开会话**即恢复。浏览器形态按运行环境自动定：桌面端（Electron）用内置侧栏页签（builtin）、网页端（serve）用系统默认浏览器（default）、命令行/TUI 用无头浏览器（headless，系统已装 Chrome 通道）——无须配置，也无须另下内核。

**仓库工作区形态（当前版）**：两束产物 gitignore 不入库——checkout 后在插件目录跑一次 `node build.mjs`（`plugins/browser-use` 出宿主束 `server/host.js`=manifest 启动入口、`plugins/computer-use` 出 `server/index.js`），否则启用即 `assembly failed`；发版链 `scripts/release.mjs` 已前置该构建，开发机手动跑即可。

**启用/禁用**（改完对新会话生效，运行中会话不热切换）：

| 方式 | 操作 |
| --- | --- |
| GUI | 设置页「插件」卡片开关（平台不支持置灰；manifest 非法的插件在 pane 尾以告警徽标列出） |
| 手编 settings.json | `plugins` 语义键（见第二节字段表）：`"plugins": { "<id>": { "enabled": true, "config": {} } }`；两级文件项目遮蔽全局，未配置的插件用 manifest `defaultEnabled`（缺省关） |

用户级插件 `config` 原样透传（装配期与 manifest 缺省合并后展开为启动参数/环境变量），`configSchema` 各键含义见设置页展示；内置插件只有开关（配置面仅用户级插件承载，设置页内置卡无配置入口）。

**安全与信任模型**：插件作者在 manifest 里对工具自声明三类风险，审批按声明驱动（`permissions.deny` 规则可随时覆盖，规则写法 `mcp__<server>__*`）：

| 声明类别 | 语义 | 审批行为 |
| --- | --- | --- |
| `act` | 有副作用的动作 | 任何权限档都弹审批（`full-access` 也不例外）；`read-only` 档直接拒 |
| `confirm` | 读但隐私敏感 / 高频 | 走常规审批，选 `a` 本会话一次放行 |
| `observe` | 纯只读 | 各档位直放 |

未声明安全类别的插件工具走常规 MCP 审批——fail-closed 兜底，如 computer-use 的 `wait`/`wait_for` 即未声明（纯延时/轮询无直接 IO 副作用，仍照走审批）；总开关 = 插件开关——禁用即工具不存在。**安装第三方插件 = 信任其进程**（以你的用户身份运行），只装可信来源；内置插件缺省状态随各自 manifest `defaultEnabled`（`sunshinex` 缺省启用、`browser-use`/`computer-use` 缺省关闭），未缺省启用的显式开启才生效。

### 6.5 首方 CLI 放行与宿主机本机访问

**首方 CLI 安全放行（acceptEdits）**：`acceptEdits` 档下，单条简单且首方可执行的 `sunshinex` 命令（可执行名 `sunshinex` / `sunshinex.cmd` / `sunshinex.exe`，或位于 `~/.sunshinex/bin/` 的同名启动器）配白名单子命令——`agents` / `teams` / `mcp` / `plugins` / `providers` / `voice-models` / `external-agents` / `prompts` / `rules` / `skills` / `settings` / `sunx` / `projects` / `remote-hosts` / `channels` / `expose` / `paths`，或单独的 `--help` / `-h` / `--version`——免审批直放（`full-access` 本就放行；`read-only` 仍先被只读闸门拒绝）。任一 shell 元字符（`;`、`&`、`|`、`<`、`>`、`$`、`(`、`)`、`%`、`^`、`!` 等，含引号内）出现、命令非单条、子命令不在白名单（`serve` / `run` / `pipeline` / `selfcheck` / `kb-index` / 裸 TUI）仍落审批；`deny` 规则、破坏性命令底线与自进程/浏览器击杀底线更先求值，不可被本放行越过。

**远程会话访问 daemon 主机（`host:'local'`）**：`ssh://` 远程工作区会话的工具 `read` / `exec` / `write` / `edit` 可显式传 `host:'local'`（缺省/null/`'session'` = 会话工作区设备；仅远程形态有本机分叉，本地会话等价缺省），用于读写运行 Sunshinex 的宿主机（如 `~/.sunshinex` 配置与技能、CLI 规格暂存区）：

- `read`：`path` 必须是宿主机绝对路径（相对路径报 `INVALID_ARG`）；从宿主机本机读取，不触达远程通道。
- `exec`：无 `path` 字段；命令在宿主机本机执行，默认 cwd 为 daemon 用户主目录（命令面用绝对路径，不做绝对路径校验）；不触达远程通道，绝不静默回退。
- `write` / `edit`：路径必须是宿主机绝对路径；按宿主机真实文件系统判界，不继承远程信任根。硬边界恒拒——`settings.json`（全局与任意本机项目级）、`.git/**`、会话数据目录（不开放 `memory`/`skills` 窄口）、`~/.sunshinex` 白名单之外的一切文件；`~/.sunshinex` 仅白名单七面可写（`skills/**`、`agents/**`、`teams/**`、`prompts/**`、`sunx/<id>/sunx.md`、`tmp/**` 创造暂存区、`AGENTS.md`）。域外写按档位：acceptEdits 弹审批、full-access 放行、read-only 恒拒；`permissions.deny` 先于放行、`allow` 不可放宽硬边界。
- 审批与安全状态按机器隔离：`host:'local'` 的审批请求带 `host` 维度（审批卡/标题后缀 `· 本机`），「总是放行」与会话目录放行按 host 分离，不跨机器复用；`ReadGuard` 以 `local:` 命名空间隔离远端与本机同字面路径的读快照（错误文案不泄露前缀）；`write` / `edit host:'local'` 不写会话写快照、不走记忆接缝、不触发 `AGENTS.md` 过期回执（非会话工作区文件）。
- 远程会话中调用 `sunshinex` CLI 一律 `exec host:'local'`，写规格文件用 `write host:'local'` 落 `specDir` 绝对路径。仅应用类族（`sunx` / `projects` / `remote-hosts` / `channels` / `expose`）需运行中 daemon（缺失/陈旧报 `NO_DAEMON`，提示开桌面应用或 `serve`）；配置类/离线族离线执行、不要求 daemon 在跑（仅 `paths` 可只读显示 `daemon.json` 发现状态）。

## 七、中断与运行控制

- 运行状态实时显示：任务运行中，输入框上方状态行分三态——思考中（帧动画 + 耗时）、工具执行前/审批挂起（`● [工具名]` 逐调用一行，审批挂起标注 awaiting approval）、正文输出中（静默，流式正文即状态）；调用完成即转为消息流中的结果行。

| 动作 | 效果 |
| --- | --- |
| 运行中 `Ctrl+C` | 第一次挂暂停提示（任务不停）；提示在场再按 `Ctrl+C` 中断当前任务回输入态——主链连带子智能体一并中断（已完成步骤保留在会话链上，续输新任务即可继续） |
| 运行中 `Esc` | 暂停提示在场=撤提示继续跑；否则中断当前任务回输入态 |
| 待审批 / 待确认计划时 `Esc` | 按拒绝 / 放弃处理 |
| 运行中输入自然语言 | 自动排队，任务收口后按序执行（穿插提示词） |
| 运行中且输入为空按 `↑` | 撤回全部未投递的排队行回输入框，可编辑重排或清空丢弃；已插入上下文的行不可撤回 |
| 中断（`Ctrl+C` 再按 / `Esc`） | 当前任务停止；已排队未投递的行保留并转「已暂停」（不自动发送，`Ctrl+Q` 面板标 PAUSED、`R` 恢复） |

**`Ctrl+Q` 排队管理面板**（查看与编辑等待队列，运行中/空闲均可开，`Esc` 关闭）：

| 键 | 作用 |
| --- | --- |
| `↑` / `↓` | 选择条目（`序号. 文本`；带「插入发送」标记的为置首条，下一步立即注入当前轮） |
| `E` | 内联编辑该条（`Enter` 提交、`Esc` 撤改） |
| `D` | 删除该条 |
| `I` | 插入新条目（输入行回车入队） |
| `N` | 直接发送：撤出该条并中断当前轮，立即作为新任务提交 |
| `F` | 置首为「插入发送」 |
| `P` | 暂停自动发送：暂停态收口补跑跳过，队列条目待发不自跑（面板标已暂停） |
| `R` | 恢复自动发送：解除暂停，idle 即刻按序补跑 / running 轮收束接力 |
| `Ctrl+↑` / `Ctrl+↓` | 上移 / 下移重排 |

**插入发送让路**：置首条注入成功即广播让路信号——执行期阻塞工具（`task_wait`、spawn 竞态等待等）收到即刻让路转后台（回执注明 `moved to background (user inserted a message)`），在途任务不丢，插入消息不等收口直接进当前轮。

队列随会话存档：`/resume` 恢复未投递排队行；serve 模式下 daemon 重启队列保留。

任务由完成判定驱动，护栏只兜底：步数（`maxSteps`）触界终止、墙钟触界失败、token 硬顶（`maxTokens` / `subagentTokenCap`）缺省**不设**（`0` 表示不限制）、显式配置为正数后触界暂停（可续跑，回执含用量明细）。

## 八、快捷键

| 按键 | 作用 |
| --- | --- |
| `Enter` | 提交（行尾 `\` 续行） |
| `Shift+Enter` / `Alt+Enter` | 插入换行不提交（Shift+Enter 需终端键位绑定，Windows Terminal 首次用 `/terminal-setup` 自动配置；kitty 协议终端原生支持） |
| `Ctrl+V` | 粘贴图片：直读系统剪贴板图片转为附件 chip（`[Image 1]`…，≤8 张）；剪贴板无图给提示。粘贴图片**文件路径**文本同样自动转附件 |
| `Backspace`（空输入时） | 弹出最后一个图片附件 chip |
| `Tab` | `/` 开头时补全命令；否则切换历史折叠 / 展开（含待办卡） |
| `Ctrl+O` | 展开当前一个轮次（自最近一次输入起）的全部工具与思考行全文 |
| `Ctrl+B` | 子智能体浏览模式：`↑/↓` 在 SPAWN 调用行间移动高亮，`Enter` 进全屏查看（运行中=实时流式转录，已结束=完整时间线回看；`Tab` 切换时间线/正文形态，`Esc` 退出）；运行中不可进入 |
| `Ctrl+T` | 智能体团队看板：`↑/↓` 在任务行间移动，`Enter` 无动作（任务行选择态，审批走会话对话流），`Esc` 退出；与 `Ctrl+B` 互斥（见 5.6） |
| `Ctrl+Q` | 排队管理面板：查看 / 编辑 / 删除 / 插入 / 直接发送 / 置首 / 重排等待队列（见第七节） |
| `↑` / `↓` | 输入历史（最近 100 条）；运行中且输入为空：`↑` 撤回排队（见第七节） |
| `←` / `→`、`Home` / `End` | 光标移动（`Ctrl+A` / `Ctrl+E` 跳首尾） |
| `Backspace` / `Delete` | 删除字符 |
| `Ctrl+C` | 退出（运行中第一次挂暂停提示、再按中断，见第七节） |

## 九、故障排查

| 现象 | 处理 |
| --- | --- |
| 启动报模型错误 / 答复均为错误 | 检查 `settings.json` 的 `providers`（首源 `baseUrl` 与条目 `apiKey`，全局或项目级）；`/model` 切换后报错则检查该源的 `baseUrl` 与条目 `apiKey`（`providers test <源>` 可探活） |
| 启动告警「未知语义键 "model" / "dataDir" …」 | 形近历史键与拼错键同判（告警不致命）——模型配置改写 `providers` 列表（见第二节）；未配 providers 时 env 直导出形态仍可用 |
| 输入没反应 | 正在等待审批或计划确认：按 `y` / `a` / `n` |
| 写操作总被拒 | 当前是 `read-only` 档：重启以 `--mode=acceptEdits`（或缺省档）启动 |
| 看不到思考过程 | 端点未回传 reasoning 字段，属正常降级，不影响答复 |
| 窗口缩放后花屏 / 残影 | 微调窗口大小再触发一次整屏重绘 |
| 想回看很久之前的内容 | 终端滚动缓冲保留全部输出；`Tab` / `Ctrl+O` 展开查看 |
| 恢复旧会话报「journal 版本不受支持」 | 会话档为 v3 段级格式且仅认 v:3；删除数据目录 `sessions/` 下旧档即可（`node scripts/purge-legacy-sessions.mjs` 可列出/`--delete` 清理） |
| 手机打开远程链接报「链接已失效」 | 链接在桌面端被刷新/关闭过（刷新=旧链接旧凭证全失效）：桌面端 GUI 重新生成链接后手机重扫；新设备接管后旧设备提示「其他设备已接管」，点「重新连接」可夺回 |
