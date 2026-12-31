import { EFFORT_ORDER } from '../model/adapter';
import { t } from '../i18n';
import { flagList } from '../entry-shared';
import type { CliArgs } from '../entry-shared';
import { isPathForm } from './dir-arg';

/** 可重复 flag 清单：出现多次不覆盖、依次收集为数组（--add-dir；mcp/external-agents 族的 --arg/--env/--header/--disabled-tool/--probe-arg；channels 族的 --allow-user-id/--allow-chat-id 同为多值旗） */
const REPEATABLE_FLAGS = new Set(['add-dir', 'arg', 'env', 'header', 'disabled-tool', 'probe-arg', 'allow-user-id', 'allow-chat-id']);

export function parseArgs(argv: string[]): CliArgs {
  const flags: Record<string, string | boolean | string[]> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq === -1 ? a.slice(2) : a.slice(2, eq);
      let value: string | boolean;
      if (eq !== -1) {
        value = a.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        value = argv[i + 1];
        i++;
      } else {
        value = true;
      }
      if (REPEATABLE_FLAGS.has(key) && typeof value === 'string') {
        // 归一追加（flagList 单点）：boolean（裸 flag 误用形态）回退空集后收集，避免对 boolean 直接迭代
        const list = flagList(flags, key);
        flags[key] = [...list, value];
      } else {
        flags[key] = value;
      }
    } else if (/^-[a-zA-Z]$/.test(a)) {
      // 单字符短旗（-h / -v）：等价长旗布尔形态；多字符/取值短旗不在此列，落 positional 走既有报错
      flags[a.slice(1)] = true;
    } else {
      positional.push(a);
    }
  }
  // 裸命令兜底：`sunshinex`（无任何参数）落到空命令，由 resolveInvocation 归一为 tui（当前工作区启动）
  return { command: positional.shift() ?? '', positional, flags };
}

/** 已知子命令清单：首个 positional 命中其一按子命令分发（tui 为内部派发键、非用户子命令） */
const COMMANDS = ['selfcheck', 'run', 'pipeline', 'serve', 'skills', 'kb-index', 'plugins', 'mcp', 'agents', 'providers', 'settings', 'prompts', 'rules', 'permissions', 'teams', 'voice-models', 'external-agents', 'channels', 'sunx', 'projects', 'remote-hosts', 'paths', 'expose', 'i18n', 'help'];

/**
 * 调用形态归一（规格 §6.2）：裸命令（无位置参数）= 当前工作区 TUI；已知子命令原样透传；
 * 路径形态首个 positional = 指定目录 TUI；其余裸词报 unrecognized（main 据此 stderr 透出并退出非零）。
 */
export function resolveInvocation(args: CliArgs): CliArgs {
  if (args.command === '') return { ...args, command: 'tui' };
  if (COMMANDS.includes(args.command)) return args;
  if (isPathForm(args.command)) return { command: 'tui', positional: [args.command, ...args.positional], flags: args.flags };
  return { ...args, command: 'unrecognized' };
}

/** CLI 帮助（运行期求值：语言随 --language 设定，禁止模块级 t() 冻结）——导出供 USAGE 断言用例消费 */
export function usageText(): string {
  return t(
    `SunshineX CLI
  sunshinex                               enter the interactive session terminal in the current workspace (default)
  sunshinex [dir]                         start in the given directory (path-form arg: /abs, ./x, ../x, a/b; or --workdir=<dir>)
  sunshinex help                          show this usage (--help / -h)
  sunshinex selfcheck                     skeleton self-check (perception/tools/security/context/Loop/Graph)
  sunshinex run <dir> --goal="..."        run the standard verify-fix loop (exit code 1 unless done)
  sunshinex pipeline <dir> --goal="..." [--yes]
                                          five-node pipeline with gate approvals (--yes auto-approves)
  sunshinex serve [dir] [--port=N] [--token=T]
                                          GUI daemon (HTTP control + WS events)
  sunshinex skills list [--scope=all|project|global] [--json]
                                          list skills along the source chain (project/user/learned/plugin, shadow marks)
  sunshinex skills install <git-url | owner/repo | local-dir> [--as <plugin-id>] [--force] [--json]
                                          install skills into the global skills root (~/.sunshinex/skills); --as <plugin-id> installs the whole directory as a plugin
  sunshinex skills remove <plugin-id> [--json]
                                          remove an installed skill plugin (readback-guarded)
  sunshinex kb-index [dir]                build the knowledge-base index for md/txt files (billed embedding; kb_search source)
  sunshinex plugins list [--root <abs>] [--json] | validate <dir> [--json] | install <dir> [--as <id>] [--force] [--json] | enable|disable <id> [--scope=global|project] [--json]
                                          list installed plugins / validate or install a plugin directory / toggle plugin enabled state
  sunshinex agents list|add|remove|enable|disable [--scope=global|project] [--root <dir>] [--json]
                                          manage the agent catalog (add <id> --name=<n> [--description=<d>] [--memory] [--isolation=worktree] [--executor=external:<agent-id>] [--model=<m>] [--effort=<e>] [--enabled|--disabled] [--body-file=<path>] | --spec-file=<abs>)
  sunshinex settings get <key> | set <key> <value> [--scope=global|project]
                                          read or write a semantic settings key (unknown keys fail with exit 1)
  sunshinex permissions list|add|remove [--scope=global|project] [--root <dir>] [--json]
                                          manage permission rules (add|remove <deny|allow|additionalDirs|additionalHosts> <value>)
  sunshinex prompts list [--scope=all|global|project] [--root <dir>] [--json]
  sunshinex prompts get <slot> | set <slot> (--content-file=<path> | --spec-file=<abs>) [--mode=append|replace] | delete <slot> [--scope=global|project] [--root <dir>] [--json]
                                          manage prompt policy slot overrides (seven fixed slots; delete restores the builtin default)
  sunshinex rules get [--json] | set (--file=<path> | --spec-file=<abs>) [--json]
                                          read or write the global AGENTS.md rules file
  sunshinex teams list|add|remove|enable|disable [--scope=global|project] [--root <dir>] [--json]
                                          manage the agent team catalog (default scope global; add <id> --name=<n> [--description=<d>] [--version=<v>] [--members=a,b] [--lead=<id>] [--body-file=<path>] | --spec-file=<abs>)
  sunshinex voice-models list|add|update|remove|enable|disable|test [--scope=global|project] [--root <dir>] [--json]
                                          manage voice models (default scope global; add|update <name> --base-url=<u> --model=<m> [--mode=stream|batch] [--api-key=<k>] [--params-file=<json>] [--enabled] | --spec-file=<abs>; test probes compatibility)
  sunshinex external-agents list|add|update|remove|enable|disable|test [--json]
                                          manage external coding agents (global only; add|update <id> --preset=<p> | --command=<cmd> [--arg=<a>] [--env=K=V] [--dialect=<d>] [--approval=ask|deny|allow] [--probe-arg=<a>] | --spec-file=<abs>; test probes installation)
  sunshinex paths [--json]                print config/spec/skills/plugins dirs and daemon discovery status
  sunshinex i18n [--labels=<en,en,...>] [--json]
                                          look up current-language UI labels from the generated t(en, zh) catalog (offline)
  sunshinex expose status [--json] | config (--host=<domain> --token=<token|install command> | --clear) [--json] | enable [--start] [--json] | disable [--json] | start [--json] | stop [--json] | refresh [--json]
                                          manage the remote-access tunnel via the running daemon (tokens are never printed)
  sunshinex mcp list|add|remove|enable|disable|test|approve|deny [--scope=global|project] [--root <dir>] [--json]
                                          manage the MCP server catalog (add <name> --command=<cmd> [--arg=a] [--env=K=V] [--disabled-tool=<t>] | --url=<u> [--header=K:V] [--disabled-tool=<t>] | --spec-file=<abs>; project .sunshinex/mcp.json or global ~/.sunshinex/mcp.json)
  sunshinex providers list|add|set|remove|key|test|model ... [--scope=global|project] [--root <dir>] [--json]
                                          manage model providers (add <name> --base-url=<u> --models=m1,m2,... [--api-key=<k>] [--context-window=<n>] [--reasoning-effort=<e>] [--supports-images] | --spec-file=<abs> [--consume-spec]; set <name> incremental; model add <provider> <model> [--display-name=<n>] [--context-window=<n>] [--max-output-tokens=<n>] [--supports-images] [--supports-video] [--reasoning-effort=<e>] [--tier=small|medium|large] [--params-file=<json>]; model remove|move <provider> <model> [--direction=up|down]; model test <provider> <model> [--json]; key <name> prompts hidden input; test <name> probes <baseUrl>/models; list --json prints {providers, choices})
  sunshinex channels list [--json] | add --platform=feishu|telegram [--name=<n>] [--secret=<s>] [--app-id=<id>] [--root=auto|<root>] [--mode=read-only|acceptEdits|full-access] [--model=<m>] [--effort=<e>] [--allow=first-user|list|all] [--allow-user-id=<u>]... [--allow-chat-id=<c>]... [--session-kind=sunx] [--charter-file=<path>] [--commands=<csv>] | --spec-file=<abs> [--consume-spec] [--json]
  sunshinex channels update <id> (channel flags | --spec-file=<abs>) [--json] | remove <id> [--json] | test <id> [--json] | permissions <id> [--json]
  sunshinex channels quick-create begin [--spec-file=<abs>] [--json] | finish <deviceCode> [--spec-file=<abs> | channel flags] [--timeout=<sec>] [--interval=<sec>] [--json]
                                          manage channels via the running daemon (identity dedupe; quick-create runs the Feishu device flow)
  sunshinex sunx list [--json] | create --name=<n> [--root=default|<abs>|ssh://...] [--group=<id|name>] [--charter-file=<path>] [--model=<id>] [--effort=<e>] [--mode=read-only|acceptEdits|full-access] [--json] | show <id|title> [--json] | update <id|title> [--name=<n>] [--group=<id|name>] [--charter-file=<path>] [--model=<id|default>] [--effort=<e|default>] [--mode=read-only|acceptEdits|full-access] [--json] | groups list|create <name>|rename <id> <name> [--json] | templates list [--json]
                                          manage Sunx sessions, groups and charter templates via the running daemon (show/update read and edit an existing Sunx; root is fixed after creation)
  sunshinex projects list [--json] | add (--path=<abs> | --remote-host=<host-id> --path=<abs>) [--name=<display>] [--json] | rename <slug> --name=<display> [--json] | refs <slug> [--json] | delete <slug> [--json]
                                          manage project workspaces via the running daemon (add registers a local or remote directory; rename changes the display name; refs lists blocking sessions/channels; delete removes app data for the project without touching its source folder)
  sunshinex remote-hosts list [--json] | add --host=<host> [--username=<u>] [--name=<n>] [--port=<n>] --auth=agent|key|password [--key-path=<path>] [--key-passphrase=<p>] [--password=<p>] [--test] [--json] | update <id> [host flags] [--test] [--json] | remove <id> [--json] | test <id> [--json]
                                          manage remote SSH hosts via the running daemon (credentials are never printed)
  flags:
  --mode=read-only|acceptEdits|full-access
                                          permission mode (default acceptEdits)
  --manual / --mode=acceptEdits           serve, preselected session uses acceptEdits permission mode (approvals/asks via GUI)
  --language=en|zh                        UI language (default en)
  --version                               print CLI version and exit
  --model=openai|scripted|stub            model backend (default openai)
  --tier=small|medium|large               model tier (user-level, session-constant)
  --effort=none|minimal|low|medium|high|xhigh|max
                                          reasoning effort (request-level)
  --continue                              TUI, resume latest session
  --resume                                TUI, open the session picker to resume
  --worktree[=<name>]                     TUI or run, launch in an isolated git worktree
  --workdir=<dir>                         workspace directory
  --add-dir=<dir>                         extend trusted dirs (repeatable)
  unrecognized bare words exit with an error; run sunshinex help for usage`,
    `SunshineX CLI
  sunshinex                               当前工作区启动交互式会话终端（缺省形态）
  sunshinex [dir]                         指定目录启动（路径形态参数：/abs、./x、../x、a/b；或 --workdir=<目录>）
  sunshinex help                          显示用法（--help / -h 同义）
  sunshinex selfcheck                     骨架自检（感知/工具/安全/上下文/Loop/Graph 就绪）
  sunshinex run <dir> --goal="..."        在目录上运行标准验收修正环（非 done 退出码 1）
  sunshinex pipeline <dir> --goal="..." [--yes]
                                          五节点流水线 gate 审批（--yes 跳过交互直接批准）
  sunshinex serve [目录] [--port=N] [--token=T]
                                          GUI daemon（HTTP 控制面 + WS 事件流）
  sunshinex skills list [--scope=all|project|global] [--json]
                                          沿来源链列出技能（project/user/learned/plugin 分组，含遮蔽标注）
  sunshinex skills install <git-url | owner/repo | 本地目录> [--as <插件 id>] [--force] [--json]
                                          把技能安装到全局技能根（~/.sunshinex/skills）；--as 整目录作为插件安装（落 ~/.sunshinex/plugins/<插件 id>/）
  sunshinex skills remove <插件 id> [--json]
                                          卸载已安装的技能插件
  sunshinex kb-index [目录]               构建知识库索引（对目录内 md/txt 走计费 embedding；kb_search 检索源）
  sunshinex plugins list [--root <绝对路径>] [--json] | validate <目录> [--json] | install <目录> [--as <id>] [--force] [--json] | enable|disable <id> [--scope=global|project] [--json]
                                          列出已装载插件 / 校验或安装插件目录 / 切换插件启用态（schema 错误退出码 1）
  sunshinex agents list|add|remove|enable|disable [--scope=global|project] [--root <目录>] [--json]
                                          管理子智能体目录（add <id> --name=<名称> [--description=<描述>] [--memory] [--isolation=worktree] [--executor=external:<agent-id>] [--model=<模型>] [--effort=<强度>] [--enabled|--disabled] [--body-file=<路径>] | --spec-file=<绝对路径>）
  sunshinex settings get <键> | set <键> <值> [--scope=global|project]
                                          读写语义设置键（未知键报错并退出码 1）
  sunshinex permissions list|add|remove [--scope=global|project] [--root <目录>] [--json]
                                          管理权限规则（add|remove <deny|allow|additionalDirs|additionalHosts> <值>）
  sunshinex prompts list [--scope=all|global|project] [--root <目录>] [--json]
  sunshinex prompts get <槽位> | set <槽位> (--content-file=<路径> | --spec-file=<绝对路径>) [--mode=append|replace] | delete <槽位> [--scope=global|project] [--root <目录>] [--json]
                                          管理提示词策略槽位覆盖档（七槽固定；delete 恢复内置默认）
  sunshinex rules get [--json] | set (--file=<路径> | --spec-file=<绝对路径>) [--json]
                                          读写全局 AGENTS.md 规范文件
  sunshinex teams list|add|remove|enable|disable [--scope=global|project] [--root <目录>] [--json]
                                          管理智能体团队目录（缺省 scope 为 global；add <id> --name=<名称> [--description=<描述>] [--version=<版本>] [--members=a,b] [--lead=<id>] [--body-file=<路径>] | --spec-file=<绝对路径>）
  sunshinex voice-models list|add|update|remove|enable|disable|test [--scope=global|project] [--root <目录>] [--json]
                                          管理语音模型（缺省 scope 为 global；add|update <名称> --base-url=<地址> --model=<模型> [--mode=stream|batch] [--api-key=<密钥>] [--params-file=<JSON 路径>] [--enabled] | --spec-file=<绝对路径>；test 探测兼容性）
  sunshinex external-agents list|add|update|remove|enable|disable|test [--json]
                                          管理外置编程智能体（仅全局；add|update <id> --preset=<预置> | --command=<命令> [--arg=<参数>] [--env=K=V] [--dialect=<方言>] [--approval=ask|deny|allow] [--probe-arg=<参数>] | --spec-file=<绝对路径>；test 探测安装态）
  sunshinex paths [--json]                输出配置/暂存/技能/插件目录与 daemon 发现状态
  sunshinex i18n [--labels=<en,en,...>] [--json]
                                          按当前界面语言查询自动生成的界面词表（离线）
  sunshinex expose status [--json] | config（--host=<域名> --token=<token|整条安装命令> | --clear）[--json] | enable [--start] [--json] | disable [--json] | start [--json] | stop [--json] | refresh [--json]
                                          经运行中 daemon 管理远程访问隧道（输出永不回显 token）
  sunshinex mcp list|add|remove|enable|disable|test|approve|deny [--scope=global|project] [--root <目录>] [--json]
                                          管理 MCP server 目录（add <名称> --command=<命令> [--arg=a] [--env=K=V] [--disabled-tool=<工具>] | --url=<地址> [--header=K:V] [--disabled-tool=<工具>] | --spec-file=<绝对路径>；项目 .sunshinex/mcp.json 或全局 ~/.sunshinex/mcp.json）
  sunshinex providers list|add|set|remove|key|test|model ... [--scope=global|project] [--root <目录>] [--json]
                                          管理模型提供方（add <名称> --base-url=<地址> --models=m1,m2,... [--api-key=<密钥>] [--context-window=<n>] [--reasoning-effort=<强度>] [--supports-images] | --spec-file=<绝对路径> [--consume-spec]；set <名称> 增量更新；model add <源> <模型> [--display-name=<名称>] [--context-window=<n>] [--max-output-tokens=<n>] [--supports-images] [--supports-video] [--reasoning-effort=<强度>] [--tier=small|medium|large] [--params-file=<JSON 路径>]；model remove|move <源> <模型> [--direction=up|down]；model test <源> <模型> [--json]；key <名称> 隐藏输入；test <名称> 探测 <baseUrl>/models 连通；list --json 输出 {providers, choices}）
  sunshinex channels list [--json] | add --platform=feishu|telegram [--name=<名称>] [--secret=<密钥>] [--app-id=<应用 ID>] [--root=auto|<目录>] [--mode=read-only|acceptEdits|full-access] [--model=<模型>] [--effort=<强度>] [--allow=first-user|list|all] [--allow-user-id=<用户>]... [--allow-chat-id=<会话>]... [--session-kind=sunx] [--charter-file=<路径>] [--commands=<逗号清单>] | --spec-file=<绝对路径> [--consume-spec] [--json]
  sunshinex channels update <id>（通道旗标 | --spec-file=<绝对路径>）[--json] | remove <id> [--json] | test <id> [--json] | permissions <id> [--json]
  sunshinex channels quick-create begin [--spec-file=<绝对路径>] [--json] | finish <deviceCode> [--spec-file=<绝对路径> | 通道旗标] [--timeout=<秒>] [--interval=<秒>] [--json]
                                          经运行中 daemon 管理通道（身份查重；quick-create 走飞书 Device Flow 扫码创建）
  sunshinex sunx list [--json] | create --name=<名称> [--root=default|<绝对路径>|ssh://...] [--group=<id|名称>] [--charter-file=<路径>] [--model=<模型>] [--effort=<强度>] [--mode=read-only|acceptEdits|full-access] [--json] | show <id|标题> [--json] | update <id|标题> [--name=<名称>] [--group=<id|名称>] [--charter-file=<路径>] [--model=<模型|default>] [--effort=<强度|default>] [--mode=read-only|acceptEdits|full-access] [--json] | groups list|create <名称>|rename <id> <名称> [--json] | templates list [--json]
                                          经运行中 daemon 管理 Sunx 会话、群组与品性模板（show/update 读取与修改既有 Sunx；工作目录创建后不可改）
  sunshinex projects list [--json] | add（--path=<绝对路径> | --remote-host=<主机 id> --path=<绝对路径>）[--name=<显示名>] [--json] | rename <slug> --name=<显示名> [--json] | refs <slug> [--json] | delete <slug> [--json]
                                          经运行中 daemon 管理项目工作区（add 注册本地或远程目录；rename 改显示名；refs 查阻断引用；delete 注销并清应用数据，源文件夹不触碰）
  sunshinex remote-hosts list [--json] | add --host=<主机> [--username=<用户>] [--name=<名称>] [--port=<端口>] --auth=agent|key|password [--key-path=<路径>] [--key-passphrase=<口令>] [--password=<密码>] [--test] [--json] | update <id>（主机旗标）[--test] [--json] | remove <id> [--json] | test <id> [--json]
                                          经运行中 daemon 管理远程 SSH 主机（凭据永不上屏）
  flags：
  --mode=read-only|acceptEdits|full-access
                                          权限模式（缺省 acceptEdits）
  --manual / --mode=acceptEdits           serve，预选会话走 acceptEdits 权限模式（审批/问询经 GUI 挂起回执）
  --language=en|zh                        界面语言（缺省 en）
  --version                               打印 CLI 版本并退出
  --model=openai|scripted|stub            模型后端（缺省 openai）
  --tier=small|medium|large               模型档位（用户级，会话内恒定）
  --effort=none|minimal|low|medium|high|xhigh|max
                                          思考强度（请求级参数）
  --continue                              TUI 直接续接最近会话
  --resume                                TUI 弹会话选择卡恢复
  --worktree[=<name>]                     TUI 或 run，在隔离 git worktree 中启动
  --workdir=<dir>                         工作区目录
  --add-dir=<dir>                         扩展信任目录（可重复）
  无法识别的裸词报错不启动；使用 sunshinex help 查看使用方法`,
  );
}

/** 会话参数旗的消费命令面（空串=resolveInvocation 前直调形态，tui 为裸命令归一态）：
 *  仅这些命令按会话白名单校验 --mode/--model/--tier/--effort；catalog 命令族的同名旗标是资源旗标
 *  （prompts set 的 --mode=append|replace、voice-models 的 --model=<id> 与 --mode=stream|batch、
 *  agents add 的 --model/--effort 等），归各自子命令解析面 */
const SESSION_FLAG_COMMANDS = new Set(['', 'tui', 'run', 'pipeline', 'serve']);

/** 用户显式传入的 flag 值合法性单点校验（环境变量兜底形态不在此列，保持既有回退语义）：非法值 fail-fast 报错退出，
 *  杜绝静默回落缺省（如 --mode=dontask 回落 manual 后审批行为与预期不符且无任何提示）；报错随附 help 指引 */
export function assertValidFlagValues(args: CliArgs): void {
  const invalid: string[] = [];
  const single = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
  const sessionCommand = SESSION_FLAG_COMMANDS.has(args.command);
  const mode = single(args.flags.mode);
  if (mode !== undefined && sessionCommand && mode !== 'read-only' && mode !== 'acceptEdits' && mode !== 'full-access')
    invalid.push(`--mode=${mode}(旧值 manual/dontAsk/plan 已退役:manual→acceptEdits、dontAsk→full-access、plan 已退为流程标记)`);
  const language = single(args.flags.language);
  if (language !== undefined && language !== 'en' && language !== 'zh') invalid.push(`--language=${language}`);
  // --model 白名单对齐 buildModel 消费面（runtime.ts：openai|scripted|stub，缺省 openai）——
  // 非法值（如 --model=typo）此前静默按 openai 装配，违背本函数自立的 fail-fast 纪律（J9a）
  const model = single(args.flags.model);
  if (model !== undefined && sessionCommand && model !== 'openai' && model !== 'scripted' && model !== 'stub') invalid.push(`--model=${model}`);
  const tier = single(args.flags.tier);
  if (tier !== undefined && sessionCommand && tier !== 'small' && tier !== 'medium' && tier !== 'large') invalid.push(`--tier=${tier}`);
  const effort = single(args.flags.effort);
  if (effort !== undefined && sessionCommand && !(EFFORT_ORDER as readonly string[]).includes(effort.trim().toLowerCase())) invalid.push(`--effort=${effort}`);
  if (invalid.length > 0) {
    throw new Error(t(
      `Invalid flag value: ${invalid.join(', ')}. Run sunshinex help for usage.`,
      `非法的 flag 取值：${invalid.join(', ')}。使用 sunshinex help 查看使用方法`,
    ));
  }
}
