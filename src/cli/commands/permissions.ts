/**
 * sunshinex permissions 子命令族（安全配置 CLI）：权限规则的离线读写。
 * - list：读两级 permissions（deny/allow/additionalDirs/additionalHosts）视图（listPermissions 单点）。
 * - add <list> <value> / remove <list> <value>：经 catalog/permissions 手术写（与 GUI /settings/permissions/op
 *   同源）；add 幂等去重，remove 缺失报 INVALID；含注释 settings 文件走 COMMENTS 错误引流手工编辑。
 * --scope=global|project（缺省 project）+ --root=<dir> 定位目标档；--json 输 {ok:true,...} / {ok:false,code,error}。
 */
import { addPermission, listPermissions, removePermission } from '../../catalog/permissions';
import { t } from '../../i18n';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';
import { emitRemoteRootError, rejectRemoteRoot, runCatalogWrite } from './catalog-common';
import * as path from 'node:path';

const LISTS = ['deny', 'allow', 'additionalDirs', 'additionalHosts'] as const;
type PermList = (typeof LISTS)[number];

function usage(): string {
  return t(
    'usage: sunshinex permissions list [--scope=global|project] [--root=<dir>] [--json] | add|remove <deny|allow|additionalDirs|additionalHosts> <value> [--scope=global|project] [--root=<dir>] [--json]',
    '用法：sunshinex permissions list [--scope=global|project] [--root=<目录>] [--json] | add|remove <deny|allow|additionalDirs|additionalHosts> <值> [--scope=global|project] [--root=<目录>] [--json]',
  );
}

interface TargetFlags {
  readonly scope: 'global' | 'project';
  readonly root: string | null;
  readonly json: boolean;
}

function targetOf(flags: Record<string, string | boolean | string[]>): TargetFlags | number {
  const json = flags.json === true;
  const scopeRaw = flags.scope;
  const rootRaw = flags.root;
  if (Array.isArray(scopeRaw) || Array.isArray(rootRaw)) return emitError('INVALID_ARG', usage(), json);
  if (scopeRaw !== undefined && scopeRaw !== 'global' && scopeRaw !== 'project') return emitError('INVALID_ARG', usage(), json);
  const scope = scopeRaw === 'global' ? 'global' : 'project';
  const rootFlag = typeof rootRaw === 'string' ? rootRaw : undefined;
  if (rootFlag !== undefined && rejectRemoteRoot(rootFlag) !== undefined) return emitRemoteRootError(json);
  return { scope, root: scope === 'project' ? path.resolve(rootFlag ?? process.cwd()) : null, json };
}

function listCmd(args: string[]): number {
  const p = parseSubArgs(args, { value: ['scope', 'root'], bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return emitError('INVALID_ARG', usage(), json);
  const target = targetOf(p.flags);
  if (typeof target === 'number') return target;
  const view = listPermissions(target.root);
  if (target.json) {
    emitJson({ ok: true, ...view });
    return 0;
  }
  for (const scope of ['global', 'project'] as const) {
    const blocks = view[scope];
    for (const list of LISTS) {
      for (const value of blocks[list]) console.log(`${scope}\t${list}\t${value}`);
    }
  }
  return 0;
}

function mutateCmd(mode: 'add' | 'remove', args: string[]): number {
  const p = parseSubArgs(args, { value: ['scope', 'root'], bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 2) return emitError('INVALID_ARG', usage(), json);
  const [list, value] = p.positional as [string, string];
  if (!(LISTS as readonly string[]).includes(list)) return emitError('INVALID_ARG', usage(), json);
  if (value.trim() === '') return emitError('INVALID_ARG', usage(), json);
  const target = targetOf(p.flags);
  if (typeof target === 'number') return target;
  const code = runCatalogWrite(() => {
    if (mode === 'add') addPermission(target.root, target.scope, list as PermList, value);
    else removePermission(target.root, target.scope, list as PermList, value);
  }, target.json);
  if (code === 0 && target.json) emitJson({ ok: true });
  if (code === 0 && !target.json) console.log(t(`ok: permissions.${list} ${mode} (${target.scope})`, `ok：permissions.${list} 已${mode === 'add' ? '添加' : '移除'}（${target.scope}）`));
  return code;
}

export async function runPermissions(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === 'list') return listCmd(rest);
  if (sub === 'add') return mutateCmd('add', rest);
  if (sub === 'remove') return mutateCmd('remove', rest);
  return emitError('INVALID_ARG', usage(), args.includes('--json'));
}
