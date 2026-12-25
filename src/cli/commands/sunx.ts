/**
 * sunshinex sunx 子命令族（spec §2.4.4 / creator CLI Task 18）：经运行中 daemon 管理 Sunx
 * 会话、群组与品性模板，并在创建后按显式传参覆盖 model / effort / mode（既有会话端点依次应用）。
 * 全部走 daemon HTTP 面（daemon-client 单点），CLI 不直接读写 sunx 容器或群组档。
 *
 * 结果面（表格/JSON/ok 行）stdout、诊断面 stderr、参数用法错 JSON 错误信封（--json）或
 * usage + exit 1；daemon 不可达 / HTTP 非 2xx → DaemonClientError 码 exit 1。创建后覆盖任一步
 * 失败固定回 `{ok:false,code:'RUNTIME_OVERRIDE_FAILED',sessionId,step,error}` exit 1（会话已创建，
 * 调用方据此提示可重试）。
 */
import * as fs from 'node:fs';
import CliTable3 from 'cli-table3';
import { parseEffort } from '../../config/effort';
import { t } from '../../i18n';
import { DaemonClientError, daemonRequest, expectOk } from '../daemon-client';
import { parseSubArgs } from './parse-sub-args';
import type { ParsedSubArgs } from './parse-sub-args';
import { loadSpecFile } from './spec-file';
import { emitError, emitJson } from './json-out';

const SCHEMA = {
  value: ['name', 'root', 'group', 'charter-file', 'model', 'effort', 'mode', 'spec-file'],
  bool: ['json', 'consume-spec'],
} as const;
const SPEC_KEYS = ['name', 'root', 'group', 'charter', 'model', 'effort', 'mode'] as const;
const CREATE_RESOURCE_FLAGS = ['name', 'root', 'group', 'charter-file', 'model', 'effort', 'mode'] as const;
/** sunx 族旗标词汇表（headless dispatch 回填单点） */
export const SUNX_FLAG_KEYS: readonly string[] = [...SCHEMA.value, ...SCHEMA.bool];

const USAGE_EN = 'usage: sunshinex sunx list [--json]'
  + ' | create --name=<n> [--root=default|<abs>|ssh://...] [--group=<id|name>] [--charter-file=<path>] [--model=<id>] [--effort=<e>] [--mode=read-only|acceptEdits|full-access] [--json]'
  + ' | create --spec-file=<abs> [--consume-spec] [--json]'
  + ' | groups list [--json] | groups create <name> [--json] | groups rename <id> <name> [--json]'
  + ' | templates list [--json]';
const USAGE_ZH = '用法：sunshinex sunx list [--json]'
  + ' | create --name=<名称> [--root=default|<绝对路径>|ssh://...] [--group=<id|名称>] [--charter-file=<路径>] [--model=<模型>] [--effort=<强度>] [--mode=read-only|acceptEdits|full-access] [--json]'
  + ' | create --spec-file=<绝对路径> [--consume-spec] [--json]'
  + ' | groups list [--json] | groups create <名称> [--json] | groups rename <id> <名称> [--json]'
  + ' | templates list [--json]';

/** 默认群 id（与 serve/sunx-groups 的 DEFAULT_GROUP_ID 同值；CLI 不引 serve 模块避免装配面拉重） */
const DEFAULT_GROUP_ID = 'grp_default';

type Flags = ParsedSubArgs['flags'];
type JsonRecord = Record<string, unknown>;

function usage(): string {
  return t(USAGE_EN, USAGE_ZH);
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function usageError(json: boolean): number {
  if (json) return emitError('INVALID_ARG', USAGE_EN, true);
  console.error(usage());
  return 1;
}

function asRecord(v: unknown): JsonRecord | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as JsonRecord) : undefined;
}

function flagStr(flags: Flags, key: string): string | undefined {
  const v = flags[key];
  return typeof v === 'string' ? v : undefined;
}

/** 首个不在允许集内的已出现旗标（SUNX_FLAG_KEYS 顺序保证报错稳定） */
function unexpectedFlag(flags: Flags, allowed: readonly string[]): string | undefined {
  for (const key of SUNX_FLAG_KEYS) {
    if (flags[key] !== undefined && !allowed.includes(key)) return key;
  }
  return undefined;
}

function responseError(res: { status: number; body: unknown }): string {
  const rec = asRecord(res.body);
  if (rec !== undefined && typeof rec['error'] === 'string' && rec['error'] !== '') return rec['error'];
  return `HTTP ${res.status}`;
}

/* ---------- list ---------- */

async function listCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 1) return usageError(json);
  const extra = unexpectedFlag(p.flags, ['json']);
  if (extra !== undefined) return emitError('INVALID_ARG', `--${extra} is not valid for sunx list`, json);
  const body = expectOk(await daemonRequest('GET', '/sunx/sessions'));
  const rec = asRecord(body);
  const entries = Array.isArray(body)
    ? body
    : rec !== undefined && Array.isArray(rec['sessions'])
      ? rec['sessions']
      : [];
  if (json) {
    emitJson({ ok: true, entries });
    return 0;
  }
  const table = new CliTable3({
    head: ['id', t('title', '标题'), 'groupId', t('updated', '更新时间')],
    style: { head: [], border: [] },
  });
  for (const item of entries) {
    const row = asRecord(item) ?? {};
    table.push([
      String(row['id'] ?? ''),
      String(row['title'] ?? row['name'] ?? ''),
      String(row['groupId'] ?? ''),
      row['updatedAt'] !== undefined ? String(row['updatedAt']) : '',
    ]);
  }
  console.log(table.toString());
  return 0;
}

/* ---------- groups ---------- */

/** --group 解析：字面 `default` 直映默认群；其余先按 id 精确、再按名称大小写不敏感匹配 */
async function resolveGroupId(group: string): Promise<{ ok: true; groupId: string } | { ok: false; error: string }> {
  const body = expectOk(await daemonRequest('GET', '/sunx/groups'));
  if (group === 'default') return { ok: true, groupId: DEFAULT_GROUP_ID };
  const rec = asRecord(body);
  const groups: unknown[] = rec !== undefined && Array.isArray(rec['groups'])
    ? rec['groups']
    : Array.isArray(body) ? body : [];
  const target = group.toLowerCase();
  let nameMatch: string | undefined;
  for (const item of groups) {
    const g = asRecord(item);
    if (g === undefined) continue;
    const id = typeof g['id'] === 'string' ? g['id'] : undefined;
    if (id === undefined) continue;
    if (id === group) return { ok: true, groupId: id };
    if (nameMatch === undefined && typeof g['name'] === 'string' && g['name'].toLowerCase() === target) {
      nameMatch = id;
    }
  }
  if (nameMatch !== undefined) return { ok: true, groupId: nameMatch };
  return { ok: false, error: `sunx group not found: ${group} (run "sunx groups create ${group}" or "sunx groups list")` };
}

async function groupsList(json: boolean): Promise<number> {
  const body = expectOk(await daemonRequest('GET', '/sunx/groups'));
  const rec = asRecord(body);
  const groups = rec !== undefined && Array.isArray(rec['groups'])
    ? rec['groups']
    : Array.isArray(body) ? body : [];
  if (json) {
    emitJson({ ok: true, groups });
    return 0;
  }
  const table = new CliTable3({
    head: ['id', t('name', '名称'), t('members', '成员'), t('default', '默认')],
    style: { head: [], border: [] },
  });
  for (const item of groups) {
    const g = asRecord(item) ?? {};
    table.push([
      String(g['id'] ?? ''),
      String(g['name'] ?? ''),
      g['memberCount'] !== undefined ? String(g['memberCount']) : '',
      g['isDefault'] === true ? 'yes' : '',
    ]);
  }
  console.log(table.toString());
  return 0;
}

async function groupsCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  const action = p.positional[1];
  if (action === 'list') {
    if (p.positional.length !== 2) return usageError(json);
    const extra = unexpectedFlag(p.flags, ['json']);
    if (extra !== undefined) return emitError('INVALID_ARG', `--${extra} is not valid for sunx groups list`, json);
    return groupsList(json);
  }
  if (action === 'create') {
    if (p.positional.length !== 3) return usageError(json);
    const extra = unexpectedFlag(p.flags, ['json']);
    if (extra !== undefined) return emitError('INVALID_ARG', `--${extra} is not valid for sunx groups create`, json);
    const name = p.positional[2]!.trim();
    if (name === '') return emitError('INVALID_ARG', 'group name required', json);
    const body = expectOk(await daemonRequest('POST', '/sunx/groups', { name }));
    const rec = asRecord(body);
    const group = rec !== undefined && rec['group'] !== undefined ? rec['group'] : body;
    if (json) {
      emitJson({ ok: true, group });
      return 0;
    }
    const g = asRecord(group) ?? {};
    console.log(t(`ok: group ${String(g['id'] ?? '')} created`, `ok：已创建群组 ${String(g['id'] ?? '')}`));
    return 0;
  }
  if (action === 'rename') {
    if (p.positional.length !== 4) return usageError(json);
    const extra = unexpectedFlag(p.flags, ['json']);
    if (extra !== undefined) return emitError('INVALID_ARG', `--${extra} is not valid for sunx groups rename`, json);
    const id = p.positional[2]!.trim();
    const name = p.positional[3]!.trim();
    if (id === '') return emitError('INVALID_ARG', 'group id required', json);
    if (name === '') return emitError('INVALID_ARG', 'group name required', json);
    const body = expectOk(await daemonRequest('PATCH', `/sunx/groups/${encodeURIComponent(id)}`, { name }));
    const rec = asRecord(body);
    const group = rec !== undefined && rec['group'] !== undefined ? rec['group'] : body;
    if (json) {
      emitJson({ ok: true, group });
      return 0;
    }
    const g = asRecord(group) ?? {};
    console.log(t(`ok: group ${String(g['id'] ?? id)} renamed`, `ok：已重命名群组 ${String(g['id'] ?? id)}`));
    return 0;
  }
  return usageError(json);
}

/* ---------- templates ---------- */

async function templatesCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional[1] !== 'list' || p.positional.length !== 2) return usageError(json);
  const extra = unexpectedFlag(p.flags, ['json']);
  if (extra !== undefined) return emitError('INVALID_ARG', `--${extra} is not valid for sunx templates list`, json);
  const body = expectOk(await daemonRequest('GET', '/settings/sunx-templates'));
  const rec = asRecord(body);
  const entries = rec !== undefined && Array.isArray(rec['entries']) ? rec['entries'] : [];
  const warnings = rec !== undefined && Array.isArray(rec['warnings']) ? rec['warnings'] : [];
  if (json) {
    emitJson({ ok: true, entries, ...(warnings.length > 0 ? { warnings } : {}) });
    return 0;
  }
  const table = new CliTable3({
    head: ['id', t('name', '名称'), 'source', t('shadowed', '遮蔽')],
    style: { head: [], border: [] },
  });
  for (const item of entries) {
    const e = asRecord(item) ?? {};
    table.push([String(e['id'] ?? ''), String(e['name'] ?? ''), String(e['source'] ?? ''), e['shadowed'] === true ? 'yes' : '']);
  }
  console.log(table.toString());
  for (const w of warnings) console.error(`[warn] ${String(w)}`);
  return 0;
}

/* ---------- create ---------- */

async function createCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 1) return usageError(json);
  const specPath = flagStr(p.flags, 'spec-file');
  if (specPath !== undefined) {
    const used = CREATE_RESOURCE_FLAGS.find((key) => p.flags[key] !== undefined);
    if (used !== undefined) return emitError('INVALID_ARG', `--spec-file cannot be combined with --${used}`, json);
  }
  let spec: JsonRecord = {};
  if (specPath !== undefined) {
    const loaded = loadSpecFile(specPath, p.flags['consume-spec'] === true, SPEC_KEYS);
    if (!loaded.ok) return emitError(loaded.code, loaded.error, json);
    spec = loaded.spec;
    for (const key of SPEC_KEYS) {
      if (spec[key] !== undefined && typeof spec[key] !== 'string') {
        return emitError('SPEC_INVALID', `spec field "${key}" must be a string`, json);
      }
    }
  }
  const pick = (specKey: string, flagKey: string): string | undefined => {
    const s = spec[specKey];
    if (typeof s === 'string') return s;
    return flagStr(p.flags, flagKey);
  };
  const rawName = pick('name', 'name');
  const name = rawName?.trim();
  if (name === undefined || name === '') return emitError('INVALID_ARG', '--name=<name> is required', json);
  const rawRoot = pick('root', 'root');
  const root = rawRoot === undefined || rawRoot.trim() === '' ? 'default' : rawRoot.trim();
  const rawGroup = pick('group', 'group');
  const group = rawGroup !== undefined && rawGroup.trim() !== '' ? rawGroup.trim() : undefined;
  const rawMode = pick('mode', 'mode');
  let mode: 'read-only' | 'acceptEdits' | 'full-access' | undefined;
  if (rawMode !== undefined) {
    if (rawMode !== 'read-only' && rawMode !== 'acceptEdits' && rawMode !== 'full-access') {
      return emitError('INVALID_ARG', `--mode must be one of read-only, acceptEdits, full-access (plan is not supported for Sunx; got ${rawMode})`, json);
    }
    mode = rawMode;
  }
  const rawEffort = pick('effort', 'effort');
  let effort: string | undefined;
  if (rawEffort !== undefined && rawEffort.trim() !== '') {
    const parsed = parseEffort(rawEffort);
    if (parsed === undefined) {
      return emitError('INVALID_ARG', `--effort must be one of none, minimal, low, medium, high, xhigh, max (got ${rawEffort})`, json);
    }
    effort = parsed;
  }
  const rawModel = pick('model', 'model');
  const model = rawModel !== undefined && rawModel.trim() !== '' ? rawModel.trim() : undefined;
  let charter: string | undefined;
  if (typeof spec['charter'] === 'string' && spec['charter'] !== '') charter = spec['charter'];
  const charterFile = flagStr(p.flags, 'charter-file');
  if (charterFile !== undefined) {
    try {
      charter = fs.readFileSync(charterFile, 'utf8');
    } catch (e) {
      return emitError('INVALID_ARG', `cannot read --charter-file ${charterFile}: ${e instanceof Error ? e.message : String(e)}`, json);
    }
  }

  let groupId: string | undefined;
  if (group !== undefined) {
    const resolved = await resolveGroupId(group);
    if (!resolved.ok) return emitError('NOT_FOUND', resolved.error, json);
    groupId = resolved.groupId;
  }
  const createBody: JsonRecord = {
    root,
    kind: 'sunx',
    name,
    ...(charter !== undefined && charter !== '' ? { charter } : {}),
    ...(groupId !== undefined ? { groupId } : {}),
  };
  const createdRaw = expectOk(await daemonRequest('POST', '/session/new', createBody));
  const created = asRecord(createdRaw);
  const sessionId = created !== undefined && typeof created['sessionId'] === 'string' ? created['sessionId'] : undefined;
  if (sessionId === undefined) return emitError('INVALID_RESPONSE', 'daemon returned no session id', json);

  type OverrideStep = 'model' | 'effort' | 'mode';
  const overrides: Array<{ step: OverrideStep; body: JsonRecord }> = [];
  if (model !== undefined) overrides.push({ step: 'model', body: { model } });
  if (effort !== undefined) overrides.push({ step: 'effort', body: { effort } });
  if (mode !== undefined) overrides.push({ step: 'mode', body: { mode, confirm: true } });
  for (const o of overrides) {
    const path = `/session/${encodeURIComponent(sessionId)}/${o.step}`;
    try {
      const res = await daemonRequest('POST', path, o.body);
      if (res.status < 200 || res.status >= 300) {
        emitJson({ ok: false, code: 'RUNTIME_OVERRIDE_FAILED', sessionId, step: o.step, error: responseError(res) });
        return 1;
      }
    } catch (e) {
      if (e instanceof DaemonClientError) {
        emitJson({ ok: false, code: 'RUNTIME_OVERRIDE_FAILED', sessionId, step: o.step, error: e.message });
        return 1;
      }
      throw e;
    }
  }

  const out: JsonRecord = { ok: true, sessionId };
  if (model !== undefined) out['model'] = model;
  if (effort !== undefined) out['effort'] = effort;
  if (mode !== undefined) out['mode'] = mode;
  if (json) {
    emitJson(out);
  } else {
    const parts = [t(`ok: sunx session ${sessionId} created`, `ok：已创建 Sunx 会话 ${sessionId}`)];
    if (model !== undefined) parts.push(`model=${model}`);
    if (effort !== undefined) parts.push(`effort=${effort}`);
    if (mode !== undefined) parts.push(`mode=${mode}`);
    console.log(parts.join(' '));
  }
  return 0;
}

/** 命令入口：sunx 子命令族；返回 exit code（0 成功 / 1 用法错、本地校验、daemon 错误或覆盖失败） */
export async function runSunx(args: string[]): Promise<number> {
  const p = parseSubArgs(args, SCHEMA);
  const json = p.flags.json === true;
  if (p.bad) return usageError(json);
  const sub = p.positional[0];
  if (sub === undefined) return usageError(json);
  try {
    switch (sub) {
      case 'list': return await listCmd(p, json);
      case 'create': return await createCmd(p, json);
      case 'groups': return await groupsCmd(p, json);
      case 'templates': return await templatesCmd(p, json);
      default: return usageError(json);
    }
  } catch (e) {
    if (e instanceof DaemonClientError) return emitError(e.code, e.message, json);
    throw e;
  }
}
