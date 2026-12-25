/**
 * sunshinex projects 子命令族（creator CLI）：经运行中 daemon 的 /workspaces 面管理项目工作区。
 * list 读注册表；add 注册本地目录或远程主机目录（POST /workspace/create），并在 --name 与项目
 * 缺省 basename 不同时补一步 POST /workspaces/rename 落显示别名（两段式：create 返回 slug 才能 rename）；
 * rename 只改显示名；refs 查引用（删除前阻断提示）；delete 经 /workspace/delete 注销项目并清应用数据
 * （源文件夹绝不触碰；仍有会话/通道引用时 daemon 409 阻断）。
 * 结果面（表格/JSON/ok 行）stdout、错误面 stderr；--json 输出 {ok:true,...} 或 emitError 错误信封。
 */
import * as path from 'node:path';
import CliTable3 from 'cli-table3';
import { isRemoteRoot, parseRemoteRoot } from '../../config/root-scheme';
import { t } from '../../i18n';
import { DaemonClientError, daemonRequest, expectOk } from '../daemon-client';
import { parseSubArgs } from './parse-sub-args';
import type { ParsedSubArgs } from './parse-sub-args';
import { emitError, emitJson } from './json-out';

const SCHEMA = { value: ['path', 'remote-host', 'name'], bool: ['json'] } as const;

/** projects 族旗标词汇表（headless dispatch 回填单点） */
export const PROJECTS_FLAG_KEYS: readonly string[] = [...SCHEMA.value, ...SCHEMA.bool];

const USAGE_EN = 'usage: sunshinex projects list [--json] | add (--path=<abs> | --remote-host=<host-id> --path=<abs>) [--name=<display>] [--json] | rename <slug> --name=<display> [--json] | refs <slug> [--json] | delete <slug> [--json]';

function usage(): string {
  return t(
    USAGE_EN,
    '用法：sunshinex projects list [--json] | add（--path=<绝对路径> | --remote-host=<主机 id> --path=<绝对路径>）[--name=<显示名>] [--json] | rename <slug> --name=<显示名> [--json] | refs <slug> [--json] | delete <slug> [--json]',
  );
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function invalidArg(json: boolean): number {
  return emitError('INVALID_ARG', json ? USAGE_EN : usage(), json);
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/** 本地项目缺省显示名：注册根（优先 daemon 回传的规范化 root）的 basename */
function localBaseName(root: string, pathArg: string): string {
  const p = root !== '' ? root : pathArg;
  return path.basename(path.resolve(p));
}

/** 远程项目缺省显示名：root URI 的远端 path 段末段（parseRemoteRoot 已解码一次，不再二次解码）；URI 不可解析时退回 --path 末段 */
function remoteBaseName(root: string, pathArg: string): string {
  let remotePath = pathArg;
  if (root !== '' && isRemoteRoot(root)) {
    try { remotePath = parseRemoteRoot(root).path; } catch { /* 畸形 URI：按 --path 末段兜底 */ }
  }
  const trimmed = remotePath.replace(/\/+$/, '');
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

async function listCmd(json: boolean): Promise<number> {
  const body = expectOk(await daemonRequest('GET', '/workspaces'));
  const rec = asRecord(body);
  const entries = Array.isArray(body)
    ? body
    : Array.isArray(rec?.['workspaces'])
      ? rec['workspaces']
      : Array.isArray(rec?.['entries'])
        ? rec['entries']
        : [];
  if (json) {
    emitJson({ ok: true, entries });
    return 0;
  }
  if (entries.length === 0) {
    console.log(t('no projects', '暂无项目'));
    return 0;
  }
  const table = new CliTable3({
    head: ['slug', t('name', '名称'), 'root', 'kind', t('sessions', '会话')],
    style: { head: [], border: [] },
  });
  for (const row of entries) {
    const r = asRecord(row) ?? {};
    table.push([
      String(r['slug'] ?? ''),
      String(r['name'] ?? ''),
      String(r['root'] ?? ''),
      String(r['kind'] ?? ''),
      String(r['sessionCount'] ?? ''),
    ]);
  }
  console.log(table.toString());
  return 0;
}

async function addCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 1) return invalidArg(json);
  const pathArg = typeof p.flags.path === 'string' ? p.flags.path : undefined;
  if (pathArg === undefined || pathArg === '') return emitError('INVALID_ARG', '--path=<abs> is required', json);
  const rawHost = typeof p.flags['remote-host'] === 'string' ? p.flags['remote-host'] : undefined;
  const remoteHost = rawHost !== undefined ? rawHost.trim() : undefined;
  if (rawHost !== undefined && (remoteHost === undefined || remoteHost === '')) {
    return emitError('INVALID_ARG', '--remote-host must not be empty', json);
  }
  const createBody = remoteHost !== undefined
    ? { remote: { hostId: remoteHost, path: pathArg } }
    : { path: pathArg };
  const created = asRecord(expectOk(await daemonRequest('POST', '/workspace/create', createBody))) ?? {};
  const slug = typeof created['slug'] === 'string' && created['slug'] !== '' ? created['slug'] : undefined;
  if (slug === undefined || created['ok'] === false) {
    return emitError('HTTP_ERROR', String(created['error'] ?? 'workspace create failed'), json);
  }
  const root = typeof created['root'] === 'string' ? created['root'] : '';
  const base = remoteHost !== undefined ? remoteBaseName(root, pathArg) : localBaseName(root, pathArg);
  const wanted = typeof p.flags.name === 'string' ? p.flags.name.trim() : '';
  const name = wanted === '' ? base : wanted;
  if (wanted !== '' && wanted !== base) {
    try {
      expectOk(await daemonRequest('POST', '/workspaces/rename', { slug, name: wanted }));
    } catch (e) {
      if (e instanceof DaemonClientError) {
        if (json) {
          emitJson({ ok: false, code: e.code, root, slug, error: e.message });
          return 1;
        }
        console.error(`error: ${e.message}`);
        return 1;
      }
      throw e;
    }
  }
  if (json) emitJson({ ok: true, root, slug, name });
  else console.log(t(`ok: project ${name} (${root})`, `ok：项目 ${name}（${root}）`));
  return 0;
}

/** 项目的写操作 slug：去空白 + 基本路径安全（daemon 再做同名校验） */
function slugOf(p: ParsedSubArgs): string | undefined {
  if (p.positional.length !== 2) return undefined;
  const slug = p.positional[1]!.trim();
  return slug === '' ? undefined : slug;
}

async function renameCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  const slug = slugOf(p);
  if (slug === undefined) return invalidArg(json);
  if (typeof p.flags.name !== 'string') return emitError('INVALID_ARG', '--name=<display> is required', json);
  const name = p.flags.name.trim();
  expectOk(await daemonRequest('POST', '/workspaces/rename', { slug, name }));
  if (json) emitJson({ ok: true, slug, name });
  else console.log(t(`ok: project ${slug} display name set to "${name}"`, `ok：项目 ${slug} 显示名已设为「${name}」`));
  return 0;
}

async function refsCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  const slug = slugOf(p);
  if (slug === undefined) return invalidArg(json);
  const body = expectOk(await daemonRequest('GET', `/workspace/refs?slug=${encodeURIComponent(slug)}`));
  const rec = asRecord(body) ?? {};
  if (json) {
    emitJson({ ok: true, ...rec });
    return 0;
  }
  const sessions = asRecord(rec['sessions']);
  const count = typeof sessions?.['count'] === 'number' ? sessions['count'] : 0;
  const channels = Array.isArray(rec['channels']) ? rec['channels'] : [];
  console.log(t(`project ${slug}: ${count} session(s), ${channels.length} channel(s)`, `项目 ${slug}：${count} 个会话，${channels.length} 个通道引用`));
  return 0;
}

async function deleteCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  const slug = slugOf(p);
  if (slug === undefined) return invalidArg(json);
  expectOk(await daemonRequest('POST', '/workspace/delete', { slug }));
  if (json) emitJson({ ok: true, slug });
  else console.log(t(`ok: project ${slug} deleted`, `ok：项目 ${slug} 已删除`));
  return 0;
}

/** 命令入口：projects 子命令族；返回 exit code（0 成功 / 1 用法错或 daemon 调用失败） */
export async function runProjects(args: string[]): Promise<number> {
  const p = parseSubArgs(args, SCHEMA);
  const json = p.flags.json === true;
  if (p.bad) return invalidArg(json);
  const sub = p.positional[0];
  if (sub === undefined) return invalidArg(json);
  try {
    if (sub === 'list') {
      if (p.positional.length !== 1) return invalidArg(json);
      return await listCmd(json);
    }
    if (sub === 'add') return await addCmd(p, json);
    if (sub === 'rename') return await renameCmd(p, json);
    if (sub === 'refs') return await refsCmd(p, json);
    if (sub === 'delete') return await deleteCmd(p, json);
    return invalidArg(json);
  } catch (e) {
    if (e instanceof DaemonClientError) return emitError(e.code, e.message, json);
    throw e;
  }
}
