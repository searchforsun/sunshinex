#!/usr/bin/env node
// 警告过滤必须首个 import（node:sqlite 实验横幅在 import 链内即发射）
import '../warning-filter';
import { runSelfcheck } from './commands/selfcheck';
import { runLoop } from './commands/run-loop';
import { runPipeline } from './commands/run-pipeline';
import { runServe } from './commands/serve';
import { runSkillsInstall } from './commands/skills-install';
import { runSkillsCommand } from './commands/skills';
import { runKbIndex } from './commands/kb-index';
import { runPlugins, PLUGINS_FLAG_KEYS } from './commands/plugins';
import { runAgents } from './commands/agents';
import { runSettings } from './commands/settings-cli';
import { runProviders } from './commands/providers';
import { runMcpCommand } from './commands/mcp';
import { runPrompts, PROMPTS_FLAG_KEYS } from './commands/prompts';
import { runRules, RULES_FLAG_KEYS } from './commands/rules';
import { runPermissions } from './commands/permissions';
import { runPaths } from './commands/paths';
import { runTeams, TEAMS_FLAG_KEYS } from './commands/teams';
import { runVoiceModels, VOICE_FLAG_KEYS } from './commands/voice-models';
import { runExternalAgents, EXTERNAL_AGENTS_FLAG_KEYS } from './commands/external-agents';
import { runChannels, CHANNELS_FLAG_KEYS } from './commands/channels';
import { runSunx, SUNX_FLAG_KEYS } from './commands/sunx';
import { runExpose, EXPOSE_FLAG_KEYS } from './commands/expose';
import { runProjects, PROJECTS_FLAG_KEYS } from './commands/projects';
import { runRemoteHosts, REMOTE_HOSTS_FLAG_KEYS } from './commands/remote-hosts';
import { runI18n, I18N_FLAG_KEYS } from './commands/i18n';
import { AGENTS_FLAG_KEYS, MCP_FLAG_KEYS, PERMISSIONS_FLAG_KEYS, PROVIDERS_FLAG_KEYS, SETTINGS_FLAG_KEYS, SKILLS_FLAG_KEYS, backfillFlags } from './commands/catalog-common';
import { loadSettingsChain } from '../config/settings';
import { ensureGlobalBuiltinPlugins } from '../config/builtin-plugin-install';
import { ensureCliShim, prependShimPath } from '../config/cli-shim';
import { sweepSpecDir } from '../config/spec-dir';
import { parseLanguage, setLanguage, t } from '../i18n';
import path from 'node:path';
import type { CliArgs } from '../entry-shared';
import { resolveCommandDir } from './dir-arg';
import { assertValidFlagValues, parseArgs, resolveInvocation, usageText } from './invoke';
import { cliVersion } from './version';

export interface RunCliOptions {
  runTui?: (args: CliArgs) => Promise<void>;
}

/**
 * catalog 族 dispatch 单点（Task 18 自 mcp/plugins case 内联回填上收）：positional 透传 + 词汇表旗标
 * 按 parseArgs 拆装结果还原为原始 token（backfillFlags 单点——词汇表外旗标静默丢弃，语言类全局旗标
 * main 已先行消费），命令函数返回 exit code 非 0 落 process.exitCode。
 */
async function dispatchCatalogCommand(args: CliArgs, keys: readonly string[], run: (rest: string[]) => Promise<number>): Promise<void> {
  const code = await run([...args.positional, ...backfillFlags(args.flags, keys)]);
  if (code !== 0) process.exitCode = code;
}

export async function runCli(argv: string[], opts: RunCliOptions = {}): Promise<void> {
  const args = resolveInvocation(parseArgs(argv));
  // 版本号先于 settings 链装载与语言设定：--version 是纯产物事实查询，输出固定 en 单语
  // 仅顶层（无子命令/裸 tui 形态）认 --version；子命令自有 --version（如 teams add --version=<v>）不得被吞
  if ((args.flags.version === true || args.flags.v === true) && args.command === 'tui') {
    console.log(cliVersion());
    return;
  }
  // 三级配置链（对标 Claude Code 用户级 + 项目级惯例）：已导出环境变量 > 项目 settings > 全局 settings
  // 项目级先装、全局后装兜底——装载器只填缺省键，后装者仅补缺不覆盖，顺序即优先级
  const projectRoot = process.cwd();
  loadSettingsChain(projectRoot);
  // 内置 sunshinex 技能包首启播种/升级到用户全局插件根（与 npm postinstall/安装包同源单点）
  ensureGlobalBuiltinPlugins();
  // flag 值校验先于语言设定与一切装配：非法值报错退出（错误文案固定 en——setLanguage 尚未执行的时序事实）
  assertValidFlagValues(args);
  // 界面语言：--language=en|zh > settings language 槽 > 缺省 en（zh 为全中文界面 + 中文模型侧提示词；
  // 先于任何输出与装配设定，--help 亦随语言；parseLanguage 仅判 zh/en，回退链由调用点 ?? 承载）
  // 可重复 flag 归一余量：数组形态按非法值处理（同 parseLanguage 缺省 en）
  const langFlag = args.flags.language;
  setLanguage(parseLanguage((Array.isArray(langFlag) ? undefined : langFlag) ?? process.env.SUNSHINEX_LANGUAGE));
  // v 已在前置版本短路消费（提前 return，此处仅 help/h）
  if (args.flags.help === true || args.flags.h === true) {
    console.log(usageText());
    return;
  }
  // specDir 24h 残留清理（spec §2.2）：CLI 启动尽力清一次，失败不阻塞任何命令（version/help 已提前返回）
  try { sweepSpecDir(); } catch { /* best effort */ }
  if (args.command === 'unrecognized') {
    console.error(t('Unrecognized command. Run sunshinex help for usage.', '无法识别命令，使用 sunshinex help 查看使用方法'));
    process.exit(1);
  }
  switch (args.command) {
    case 'selfcheck':
      return runSelfcheck(args);
    case 'run':
      return runLoop(args);
    case 'pipeline':
      return runPipeline(args);
    case 'serve':
      return runServe(args);
    case 'skills': {
      // 同族分流：`skills list` / `skills remove` 走 catalog 命令族入口（raw token 形态 + exit code 惯例），
      // `skills install` 沿既有 CliArgs 形态入口不动
      const sub = args.positional[0];
      if (sub === 'list' || sub === 'remove') {
        return dispatchCatalogCommand(args, SKILLS_FLAG_KEYS, runSkillsCommand);
      }
      return runSkillsInstall(args);
    }
    case 'kb-index':
      return runKbIndex(args);
    case 'plugins':
      // runPlugins 吃原始 token 形态（string[]，返回 exit code）：positional 透传，插件族词汇表旗标
      // 按 parseArgs 拆装结果回填（--scope/--root/--json/--as/--force；backfillFlags 单点——词汇表
      // 外旗标静默丢弃，语言类全局旗标 main 已先行消费）
      return dispatchCatalogCommand(args, PLUGINS_FLAG_KEYS, runPlugins);
    case 'mcp':
      // runMcpCommand 吃原始 token 形态（string[]，返回 exit code）：positional 透传，mcp 词汇表旗标
      // 按 parseArgs 拆装结果回填（--arg/--env/--header/--disabled-tool 可重复旗标经 REPEATABLE_FLAGS
      // 收集为数组，展开还原多值）
      return dispatchCatalogCommand(args, MCP_FLAG_KEYS, runMcpCommand);
    case 'agents':
      // runAgents 吃原始 token 形态（string[]，返回 exit code）：positional 透传，agents 词汇表旗标
      // 按 parseArgs 拆装结果回填（Task 18；--memory/--enabled/--disabled/--consume-spec 布尔旗 bare 形态原样透传）
      return dispatchCatalogCommand(args, AGENTS_FLAG_KEYS, runAgents);
    case 'providers':
      // runProviders 吃原始 token 形态（string[]，返回 exit code）：positional 透传，providers 词汇表
      // 旗标按 parseArgs 拆装结果回填（Task 19；--models 单值逗号清单非可重复旗，--supports-images
      // 布尔旗 bare 形态原样透传）
      return dispatchCatalogCommand(args, PROVIDERS_FLAG_KEYS, runProviders);
    case 'settings':
      // runSettings 吃原始 token 形态（string[]，返回 exit code）：positional 透传，settings 词汇表旗标
      // 按 parseArgs 拆装结果回填（Task 18；get/set 的 --scope 两级定位）
      return dispatchCatalogCommand(args, SETTINGS_FLAG_KEYS, runSettings);
    case 'prompts':
      // runPrompts 吃原始 token 形态（string[]，返回 exit code）：positional 透传，prompts 词汇表旗标
      // 按 parseArgs 拆装结果回填（--mode/--content-file/--spec-file/--consume-spec）
      return dispatchCatalogCommand(args, PROMPTS_FLAG_KEYS, runPrompts);
    case 'rules':
      // runRules 吃原始 token 形态（string[]，返回 exit code）：positional 透传，rules 词汇表旗标回填
      return dispatchCatalogCommand(args, RULES_FLAG_KEYS, runRules);
    case 'permissions':
      // 权限规则离线读写（deny/allow/additionalDirs/additionalHosts；security-creator 消费）
      return dispatchCatalogCommand(args, PERMISSIONS_FLAG_KEYS, runPermissions);
    case 'teams':
      // runTeams 吃原始 token 形态（string[]，返回 exit code）：positional 透传，teams 词汇表旗标回填
      return dispatchCatalogCommand(args, TEAMS_FLAG_KEYS, runTeams);
    case 'voice-models':
      // runVoiceModels 吃原始 token 形态（string[]，返回 exit code）：positional 透传，voice-models
      // 词汇表旗标回填（--mode 为资源旗标 stream|batch，不走权限档白名单）
      return dispatchCatalogCommand(args, VOICE_FLAG_KEYS, runVoiceModels);
    case 'external-agents':
      // runExternalAgents 吃原始 token 形态（string[]，返回 exit code）：positional 透传，
      // external-agents 词汇表旗标回填（--arg/--env/--probe-arg 可重复旗标收集为数组后展开还原）
      return dispatchCatalogCommand(args, EXTERNAL_AGENTS_FLAG_KEYS, runExternalAgents);
    case 'channels':
      // runChannels 吃原始 token 形态（string[]，返回 exit code）：positional 透传，channels
      // 词汇表旗标回填（--allow-user-id/--allow-chat-id 可重复旗标收集为数组后展开还原）
      return dispatchCatalogCommand(args, CHANNELS_FLAG_KEYS, runChannels);
    case 'sunx':
      // runSunx 吃原始 token 形态（string[]，返回 exit code）：positional 透传，sunx 词汇表旗标回填
      return dispatchCatalogCommand(args, SUNX_FLAG_KEYS, runSunx);
    case 'paths': {
      const code = await runPaths([...args.positional, ...backfillFlags(args.flags, ['json'])]);
      if (code !== 0) process.exitCode = code;
      return;
    }
    case 'expose':
      // runExpose 吃原始 token 形态（string[]，返回 exit code）：positional 透传，expose 词汇表旗标回填
      return dispatchCatalogCommand(args, EXPOSE_FLAG_KEYS, runExpose);
    case 'projects':
      // runProjects 吃原始 token 形态（string[]，返回 exit code）：positional 透传，projects 词汇表旗标回填
      return dispatchCatalogCommand(args, PROJECTS_FLAG_KEYS, runProjects);
    case 'remote-hosts':
      // runRemoteHosts 吃原始 token 形态（string[]，返回 exit code）：positional 透传，remote-hosts 词汇表旗标回填
      return dispatchCatalogCommand(args, REMOTE_HOSTS_FLAG_KEYS, runRemoteHosts);
    case 'i18n':
      // runI18n 吃原始 token 形态：离线查当前语言界面词表（--labels/--json）
      return dispatchCatalogCommand(args, I18N_FLAG_KEYS, async (rest) => runI18n(rest));
    case 'tui': {
      if (opts.runTui === undefined) {
        console.error(t('interactive TUI is not available in this CLI bundle', '此 CLI 束不提供交互式 TUI'));
        console.error(usageText());
        process.exitCode = 1;
        return;
      }
      const d = resolveCommandDir(args);
      if (d === undefined) return;
      // 会话内 CLI 启动器（~/.sunshinex/bin）：TUI 启动前写 sh/cmd 并注入本进程 PATH（会话/子进程继承）。
      // 失败不阻断 TUI；SUNSHINEX_CLI_SHIM=off 可整体关闭（测试环境/排障）。
      if (process.env.SUNSHINEX_CLI_SHIM !== 'off') {
        try {
          ensureCliShim({ execPath: process.execPath, cliScript: path.resolve(process.argv[1] ?? __filename), electron: Boolean(process.versions.electron) });
          prependShimPath(process.env);
        } catch { /* best effort */ }
      }
      return opts.runTui({ ...args, positional: d.dir ? [d.dir] : [] });
    }
    default:
      console.log(usageText());
  }
}

// 仅直接执行时启动（测试 import 本模块只取纯函数，不得触发 TUI/CLI 副作用）
if (require.main === module) {
  runCli(process.argv.slice(2)).catch((e) => {
    console.error('CLI-ERROR', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
