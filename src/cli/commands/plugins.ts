/**
 * sunshinex plugins list/validate/install/enable/disable：插件作者 lint 面 + 本地安装 + 启用态写面
 * - list [--root <abs>] [--json]：loadEffectivePlugins 两级装载（内置 → 用户，settings 启用态合并，--root = 项目
 *   settings 锚，缺省 process.cwd()）→ cli-table3 表格：id/version/来源/启用(on/off)/平台(ok/n-a)/server 名
 *   (逗号 joined)/告警数；装载告警表后 `[warn] …` 逐行点名（含 [builtin:id]/[user:id] 前缀）；--json 输出
 *   `{ok:true,plugins,warnings}`。
 * - validate <dir> [--json]：parsePluginManifest 单目录校验（schema 同源——与装载面/随包
 *   plugin-manifest.schema.json 同一规则单点），errors/warnings 逐行 `error:` / `warn:` 前缀上屏，合法时附
 *   一句 ok 级摘要（id/version）；--json 输出 `{ok:errors.length===0,errors,warnings}`（errors 非空仍 exit 1）。
 * - install <dir> [--as <id>] [--force] [--json]：本地插件目录整包安装（catalog installPluginFromDir 单点：
 *   manifest 校验 → ~/.sunshinex/plugins/<id>，临时目录 + rename 换位）；--json 输出
 *   `{ok:true,id,version,targetDir}`。
 * - enable|disable <id> [--scope=global|project]：catalog setPluginEnabled 写目标 scope 的 settings
 *   plugins.<id>.enabled（Task 18；记录级手术——保留该记录既有 config 与其余键）；id 须有装载态
 *   （两级根真扫描定位，未知 id CatalogWriteError('INVALID') → error + exit 1）；--json 输出
 *   `{ok:true,id,scope,enabled}`。
 * exit code 可进 CI：validate = errors 非空 ? 1 : 0；通道即语义——结果面（表格/摘要/ok 行/JSON）走 stdout、
 * 诊断面（error/warn）走 stderr（管道 2>/dev/null 只剩数据）。未知子命令/缺参 → usage 行 + exit 1
 * （--json 时走 INVALID_ARG 错误信封；沿仓内非法参数口径：全仓零 exit 2 先例，skills install 缺参/顶层
 * 未识别命令同为 1）。
 */
import CliTable3 from 'cli-table3';
import * as path from 'node:path';
import { loadEffectivePlugins, parsePluginManifest } from '../../config/plugins';
import { CatalogWriteError } from '../../catalog/io';
import { installPluginFromDir, setPluginEnabled } from '../../catalog/plugins';
import { t } from '../../i18n';
import { emitRemoteRootError, rejectRemoteRoot, resolveTarget, runCatalogWrite } from './catalog-common';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';

/** 装载注入面（loadEffectivePlugins opts 原型透传）：list 测试经此免真写 HOME 与平台断言跳变，生产缺省全真 */
type LoadOpts = Parameters<typeof loadEffectivePlugins>[1];

/** plugins 族旗标词汇表（headless dispatch 回填）：install 的 --as/--force、全族 --json + 公共 target 旗标 */
export const PLUGINS_FLAG_KEYS: readonly string[] = ['scope', 'root', 'json', 'as', 'force'];

const USAGE_SHORT = 'usage: sunshinex plugins list|validate|install|enable|disable ...';

function printUsage(): void {
  console.error(t(
    'Usage: sunshinex plugins list [--root <abs>] [--json] | validate <dir> [--json] | install <dir> [--as <id>] [--force] [--json] | enable|disable <id> [--scope=global|project] [--root <dir>] [--json]',
    '用法：sunshinex plugins list [--root <绝对路径>] [--json] | validate <目录> [--json] | install <目录> [--as <id>] [--force] [--json] | enable|disable <id> [--scope=global|project] [--root <目录>] [--json]',
  ));
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function usageError(json: boolean): number {
  if (json) return emitError('INVALID_ARG', USAGE_SHORT, true);
  printUsage();
  return 1;
}

function listCmd(args: string[], opts: LoadOpts): number {
  const p = parseSubArgs(args, { value: ['root'], bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return usageError(json);
  const rootRaw = typeof p.flags.root === 'string' ? p.flags.root : undefined;
  if (rootRaw === '') return usageError(json);
  const remote = rejectRemoteRoot(rootRaw);
  if (remote !== undefined) return emitError(remote.code, remote.error, json);
  const { plugins, warnings } = loadEffectivePlugins(rootRaw !== undefined ? path.resolve(rootRaw) : process.cwd(), opts);
  if (json) {
    emitJson({ ok: true, plugins, warnings });
    return 0;
  }
  // 表格（cli-table3 依赖已有；style 清空色码沿 markdown.ts alignTable 先例，输出保持纯文本可管道）
  const table = new CliTable3({
    head: ['id', 'version', t('source', '来源'), t('enabled', '启用'), t('platform', '平台'), 'server', t('warnings', '告警')],
    style: { head: [], border: [] },
  });
  for (const p of plugins) {
    table.push([
      p.manifest.id,
      p.manifest.version,
      p.source,
      p.enabled ? 'on' : 'off',
      p.platformSupported ? 'ok' : 'n-a',
      Object.keys(p.manifest.mcpServers ?? {}).join(','),
      String(p.warnings.length),
    ]);
  }
  console.log(table.toString());
  for (const w of warnings) console.warn(`[warn] ${w}`);
  return 0;
}

function validateCmd(args: string[]): number {
  const p = parseSubArgs(args, { bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const abs = path.resolve(p.positional[0]!);
  const { manifest, warnings, errors } = parsePluginManifest(abs);
  if (json) {
    emitJson({ ok: errors.length === 0, errors, warnings });
    return errors.length > 0 ? 1 : 0;
  }
  for (const e of errors) console.error(`error: ${e}`);
  for (const w of warnings) console.warn(`warn: ${w}`);
  if (manifest !== null) {
    console.log(t(
      `ok: plugin ${manifest.id}@${manifest.version} (${abs})`,
      `ok：插件 ${manifest.id}@${manifest.version}（${abs}）`,
    ));
  }
  return errors.length > 0 ? 1 : 0;
}

function installCmd(args: string[]): number {
  const p = parseSubArgs(args, { value: ['as'], bool: ['force', 'json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return usageError(json);
  const asRaw = p.flags.as;
  if (typeof asRaw === 'string' && asRaw.trim() === '') return usageError(json);
  const opts: { asId?: string; force?: boolean } = {};
  if (typeof asRaw === 'string') opts.asId = asRaw;
  if (p.flags.force === true) opts.force = true;
  try {
    const r = installPluginFromDir(p.positional[0]!, opts);
    if (json) emitJson({ ok: true, id: r.id, version: r.version, targetDir: r.targetDir });
    else console.log(t(
      `ok: plugin ${r.id}@${r.version} installed at ${r.targetDir}`,
      `ok：插件 ${r.id}@${r.version} 已安装到 ${r.targetDir}`,
    ));
    return 0;
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
}

function toggleCmd(args: string[], enabled: boolean): number {
  // enable/disable <id>（Task 18）：catalog setPluginEnabled 单点写 settings plugins.<id>.enabled；
  // id 定位在 catalog 写面（先收口目标文件现状再定位——未知 id INVALID → error + exit 1），
  // --scope/--root/--json 归公共 target 解析（缺省 project @ cwd）
  const jsonHint = args.includes('--json');
  const id = args[1];
  if (id === undefined || id.startsWith('--')) return usageError(jsonHint);
  const target = resolveTarget(args.slice(2));
  if (target.remoteRoot) return emitRemoteRootError(target.json);
  if (target.bad) return usageError(target.json);
  const code = runCatalogWrite(() => setPluginEnabled(target.root, target.scope, id, enabled), target.json);
  if (code !== 0) return code;
  if (target.json) emitJson({ ok: true, id, scope: target.scope, enabled });
  else console.log(t(
    `ok: plugin ${id} ${enabled ? 'enabled' : 'disabled'} (${target.scope})`,
    `ok：插件 ${id} 已${enabled ? '启用' : '停用'}（${target.scope}）`,
  ));
  return 0;
}

/** 命令入口：plugins list/validate/install/enable/disable；返回 exit code（0 成功 / 1 校验失败或用法错误） */
export async function runPlugins(args: string[], opts: LoadOpts = {}): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === 'list') return listCmd(rest, opts);
  if (sub === 'validate') return validateCmd(rest);
  if (sub === 'install') return installCmd(rest);
  if (sub === 'enable' || sub === 'disable') return toggleCmd(args, sub === 'enable');
  return usageError(args.includes('--json'));
}
