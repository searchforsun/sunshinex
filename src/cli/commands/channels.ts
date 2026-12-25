/**
 * sunshinex channels 子命令族（Task 16，spec §2.4.3）：通道配置的 CLI 面，全部经运行中 daemon
 * HTTP 面（GET/PUT /settings/channels、DELETE /channels/:id、test/permissions、飞书 quick-create
 * begin/finish 两段式）。写面本地先按共享 parseChannelsKey 校验、channelIdentityKey 查重，
 * 再整表 PUT（daemon 写面同样从严，零部分写）；`update` 读-改-写只覆盖显式提供的字段。
 *
 * 通道即语义（providers/external-agents 先例）：结果面（表格/JSON/ok 行）stdout、诊断面
 * （error/[warn]）stderr、参数用法错 JSON 错误信封（--json）或 usage + exit 1；诊断型 test/
 * permissions HTTP 200 且 {ok:false} 仍 exit 0（结果即诊断，原样 JSON 输出）；HTTP 非 2xx /
 * 网络失败 → DaemonClientError 码（HTTP_ERROR/DAEMON_UNREACHABLE/NO_DAEMON）exit 1。
 *
 * 飞书快捷创建两段式（协议见 serve/channels/quickcreate.ts）：begin 仅校验 spec 并中继取码
 * （不消费 spec、不落表）；finish 先做无凭证占位校验与 id 查重，再按 interval 轮询直到终态，
 * success 后以 appId/appSecret 作为 feishu 凭证读-改-写整表落盘，best-effort 试连并在 name
 * 留空时用 botId 静默回填（与 GUI 同款）；返回体与任何输出通道均不含 appSecret。`list --json` 同样
 * 脱敏：省略存量 `secret`，仅给出 `hasSecret` 布尔。
 */
import * as fs from 'node:fs';
import CliTable3 from 'cli-table3';
import { channelIdentityKey, parseChannelsKey } from '../../config/channels-schema';
import type { AllowKind, ChannelConfig } from '../../config/channels-schema';
import { newId } from '../../ids';
import { t } from '../../i18n';
import { DaemonClientError, daemonRequest, expectOk } from '../daemon-client';
import { parseSubArgs } from './parse-sub-args';
import type { ParsedSubArgs } from './parse-sub-args';
import { loadSpecFile } from './spec-file';
import { emitError, emitJson } from './json-out';

const SCHEMA = {
  value: ['platform', 'name', 'secret', 'app-id', 'root', 'mode', 'model', 'effort', 'allow', 'session-kind', 'charter-file', 'commands', 'timeout', 'interval', 'spec-file'],
  multi: ['allow-user-id', 'allow-chat-id'],
  bool: ['json', 'consume-spec'],
} as const;
const SPEC_KEYS = ['id', 'name', 'secret', 'appId', 'root', 'mode', 'model', 'effort', 'allow', 'sessionKind', 'charter', 'commands', 'platform'] as const;
export const CHANNELS_FLAG_KEYS: readonly string[] = [...SCHEMA.value, ...SCHEMA.multi, ...SCHEMA.bool];
/** spec-file 独占通道资源旗标（sibling 族同口径）：spec 在场时仅允许列出的公共旗标 */
const BASE_ALLOWED_FLAGS: readonly string[] = ['spec-file', 'json', 'consume-spec'];
const FINISH_ALLOWED_FLAGS: readonly string[] = [...BASE_ALLOWED_FLAGS, 'timeout', 'interval'];

type Flags = ParsedSubArgs['flags'];

function printUsage(): void {
  console.error(t(
    'Usage: sunshinex channels list [--json]'
    + ' | add --platform=feishu|telegram [--name=<n>] [--secret=<s>] [--app-id=<id>] [--root=auto|<root>] [--mode=read-only|acceptEdits|full-access] [--model=<m>] [--effort=<e>] [--allow=first-user|list|all] [--allow-user-id=<u>]... [--allow-chat-id=<c>]... [--session-kind=sunx] [--charter-file=<path>] [--commands=<csv>] | --spec-file=<abs> [--consume-spec] [--json]'
    + ' | update <id> (channel flags | --spec-file=<abs>) [--json]'
    + ' | remove <id> [--json] | test <id> [--json] | permissions <id> [--json]'
    + ' | quick-create begin [--spec-file=<abs>] [--json]'
    + ' | quick-create finish <deviceCode> [--spec-file=<abs> | channel flags] [--timeout=<sec>] [--interval=<sec>] [--json]',
    '用法：sunshinex channels list [--json]'
    + ' | add --platform=feishu|telegram [--name=<名称>] [--secret=<密钥>] [--app-id=<应用 ID>] [--root=auto|<目录>] [--mode=read-only|acceptEdits|full-access] [--model=<模型>] [--effort=<强度>] [--allow=first-user|list|all] [--allow-user-id=<用户>]... [--allow-chat-id=<会话>]... [--session-kind=sunx] [--charter-file=<路径>] [--commands=<逗号清单>] | --spec-file=<绝对路径> [--consume-spec] [--json]'
    + ' | update <id>（通道旗标 | --spec-file=<绝对路径>）[--json]'
    + ' | remove <id> [--json] | test <id> [--json] | permissions <id> [--json]'
    + ' | quick-create begin [--spec-file=<绝对路径>] [--json]'
    + ' | quick-create finish <deviceCode> [--spec-file=<绝对路径> | 通道旗标] [--timeout=<秒>] [--interval=<秒>] [--json]',
  ));
}

/** 用法错：--json 给英文短 usage 信封，否则本地化 usage 走 stderr */
function usageError(json: boolean): number {
  if (json) return emitError('INVALID_ARG', 'usage: sunshinex channels list|add|update|remove|test|permissions|quick-create ...', true);
  printUsage();
  return 1;
}

function flagStr(flags: Flags, key: string): string | undefined {
  const v = flags[key];
  return typeof v === 'string' ? v : undefined;
}

function flagMulti(flags: Flags, key: string): string[] | undefined {
  const v = flags[key];
  return Array.isArray(v) ? v : undefined;
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
}

/** 首个不在允许集内的已出现旗标（CHANNELS_FLAG_KEYS 顺序保证报错稳定） */
function unexpectedFlag(flags: Flags, allowed: readonly string[]): string | undefined {
  for (const key of CHANNELS_FLAG_KEYS) {
    if (flags[key] !== undefined && !allowed.includes(key)) return key;
  }
  return undefined;
}

/** spec-file 与资源旗标互斥（add/update/quick-create finish）：spec 在场时拒一切不在 allowed 的旗标 */
function rejectFlagsWithSpec(flags: Flags, allowed: readonly string[], json: boolean): number | undefined {
  if (flagStr(flags, 'spec-file') === undefined) return undefined;
  const key = unexpectedFlag(flags, allowed);
  if (key === undefined) return undefined;
  return emitError('INVALID_ARG', `--spec-file cannot be combined with --${key}`, json);
}

/* ---------- spec-file 载入与形态校验 ---------- */

type SpecLoad = { ok: true; spec: Record<string, unknown> } | { ok: false; code: string; error: string };

/** 通道 spec 载入：接受单条对象或 `{channels:[<单条>]}` 包装形态（spec §2.4.3 整表形态的当前入口，
 *  多条目批量导入留待后续扩展）；未知键/非对象走 SPEC_INVALID（英文消息）。 */
function loadChannelSpec(rawPath: string, consume: boolean): SpecLoad {
  const loaded = loadSpecFile(rawPath, consume, undefined);
  if (!loaded.ok) return loaded;
  const spec = loaded.spec;
  if (spec['channels'] !== undefined) {
    const extra = Object.keys(spec).find((k) => k !== 'channels');
    if (extra !== undefined) return { ok: false, code: 'SPEC_INVALID', error: `unknown spec field: ${extra}` };
    const arr = spec['channels'];
    if (!Array.isArray(arr) || arr.length !== 1 || arr[0] === null || typeof arr[0] !== 'object' || Array.isArray(arr[0])) {
      return { ok: false, code: 'SPEC_INVALID', error: 'spec.channels must be an array containing exactly one object' };
    }
    return { ok: true, spec: arr[0] as Record<string, unknown> };
  }
  const bad = Object.keys(spec).find((k) => !(SPEC_KEYS as readonly string[]).includes(k));
  if (bad !== undefined) return { ok: false, code: 'SPEC_INVALID', error: `unknown spec field: ${bad}` };
  return loaded;
}

/** spec 字段类型校验（schema 值域如 platform/mode/allow/effort/commands 仍交 parseChannelsKey） */
function validateSpecShape(spec: Record<string, unknown>): string | undefined {
  for (const key of ['id', 'name', 'secret', 'appId', 'root', 'mode', 'model', 'effort', 'platform', 'sessionKind', 'charter']) {
    if (spec[key] !== undefined && typeof spec[key] !== 'string') return `spec field "${key}" must be a string`;
  }
  const allow = spec['allow'];
  if (allow !== undefined && typeof allow !== 'string') {
    if (allow === null || typeof allow !== 'object' || Array.isArray(allow)) return 'spec field "allow" must be a string or object';
    const rec = allow as Record<string, unknown>;
    if (rec['kind'] !== undefined && typeof rec['kind'] !== 'string') return 'spec field "allow.kind" must be a string';
    const extra = Object.keys(rec).find((k) => k !== 'kind' && k !== 'userIds' && k !== 'chatIds');
    if (extra !== undefined) return `unknown spec field: allow.${extra}`;
    for (const k of ['userIds', 'chatIds']) {
      const v = rec[k];
      if (v !== undefined && (!Array.isArray(v) || v.some((x) => typeof x !== 'string'))) {
        return `spec field "allow.${k}" must be an array of strings`;
      }
    }
  }
  const commands = spec['commands'];
  if (commands !== undefined && typeof commands !== 'string'
    && (!Array.isArray(commands) || commands.some((x) => typeof x !== 'string'))) {
    return 'spec field "commands" must be a comma-separated string or an array of strings';
  }
  return undefined;
}

/** 快捷创建平台恒 feishu：spec 不得声明他平台或凭证字段（凭证由 Device Flow 回传） */
function quickCreateSpecError(spec: Record<string, unknown>): string | undefined {
  if (spec['platform'] !== undefined && spec['platform'] !== 'feishu') return 'spec field "platform" must be "feishu" for quick-create';
  for (const key of ['secret', 'appId']) {
    if (spec[key] !== undefined) return `spec field "${key}" is not allowed for quick-create`;
  }
  return undefined;
}

/** 快捷创建不接受 --platform/--secret/--app-id（平台恒 feishu、凭证由扫码授权回传） */
function quickCreateFlagError(flags: Flags): string | undefined {
  for (const key of ['platform', 'secret', 'app-id']) {
    if (flags[key] !== undefined) return `quick-create does not accept --${key}`;
  }
  return undefined;
}

/** spec + charter-file 载入（charter-file 读本机文本；缺失/不可读 → INVALID_ARG 英文消息） */
function loadSpecAndCharter(
  flags: Flags,
  consume: boolean,
): { ok: true; spec: Record<string, unknown>; charterFileText?: string } | { ok: false; code: string; error: string } {
  const specPath = flagStr(flags, 'spec-file');
  let spec: Record<string, unknown> = {};
  if (specPath !== undefined) {
    const loaded = loadChannelSpec(specPath, consume);
    if (!loaded.ok) return loaded;
    const shape = validateSpecShape(loaded.spec);
    if (shape !== undefined) return { ok: false, code: 'SPEC_INVALID', error: shape };
    spec = loaded.spec;
  }
  let charterFileText: string | undefined;
  const charterFile = flagStr(flags, 'charter-file');
  if (charterFile !== undefined) {
    try {
      charterFileText = fs.readFileSync(charterFile, 'utf8');
    } catch (e) {
      return { ok: false, code: 'INVALID_ARG', error: `cannot read --charter-file ${charterFile}: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  return { ok: true, spec, charterFileText };
}

/* ---------- candidate 构造 / 校验 / 归一 ---------- */

function parseCommands(raw: string | string[]): string[] {
  const list = Array.isArray(raw) ? raw : raw.split(',');
  const out: string[] = [];
  for (const item of list) {
    const v = item.trim();
    if (v !== '' && !out.includes(v)) out.push(v);
  }
  return out;
}

interface ExplicitAllow { kind?: string; userIds?: string[]; chatIds?: string[] }

/** spec 优先于旗标的显式 allow 字段（只收出现过的键，update 增量覆写用） */
function explicitAllow(flags: Flags, spec: Record<string, unknown>): ExplicitAllow {
  const out: ExplicitAllow = {};
  const specAllow = spec['allow'];
  if (typeof specAllow === 'string') out.kind = specAllow;
  else if (specAllow !== null && typeof specAllow === 'object' && !Array.isArray(specAllow)) {
    const rec = specAllow as Record<string, unknown>;
    if (typeof rec['kind'] === 'string') out.kind = rec['kind'];
    if (Array.isArray(rec['userIds'])) out.userIds = rec['userIds'] as string[];
    if (Array.isArray(rec['chatIds'])) out.chatIds = rec['chatIds'] as string[];
  }
  if (out.kind === undefined) {
    const f = flagStr(flags, 'allow');
    if (f !== undefined) out.kind = f;
  }
  if (out.userIds === undefined) {
    const f = flagMulti(flags, 'allow-user-id');
    if (f !== undefined) out.userIds = f;
  }
  if (out.chatIds === undefined) {
    const f = flagMulti(flags, 'allow-chat-id');
    if (f !== undefined) out.chatIds = f;
  }
  return out;
}

function cleanIds(list: string[] | undefined): string[] | undefined {
  if (list === undefined) return undefined;
  return list.map((v) => v.trim()).filter((v) => v !== '');
}

/** 新建候选（add / quick-create）：缺省值对齐 GUI（root=auto、mode=read-only、enabled=true、
 *  allow.kind=first-user、sessionKind 缺席=standard、commands 缺席=全开） */
function candidateFrom(flags: Flags, specObj: Record<string, unknown>, platformDefault: string, charterFileText?: string): ChannelConfig {
  const pick = (specKey: string, flagKey: string): string | undefined => {
    const s = specObj[specKey];
    if (typeof s === 'string') return s;
    return flagStr(flags, flagKey);
  };
  const platform = String(pick('platform', 'platform') ?? platformDefault) as ChannelConfig['platform'];
  const id = typeof specObj['id'] === 'string' ? specObj['id'] : newId(platform);
  const mode = (pick('mode', 'mode') ?? 'read-only') as ChannelConfig['mode'];
  const root = pick('root', 'root') ?? 'auto';
  const name = pick('name', 'name');
  const secret = pick('secret', 'secret');
  const model = pick('model', 'model');
  const effort = pick('effort', 'effort');
  const appId = pick('appId', 'app-id');
  const sessionKindRaw = pick('sessionKind', 'session-kind');
  const charter = typeof specObj['charter'] === 'string' ? specObj['charter'] : charterFileText;
  const commandsRaw = typeof specObj['commands'] === 'string'
    ? specObj['commands']
    : Array.isArray(specObj['commands'])
      ? specObj['commands'] as string[]
      : flagStr(flags, 'commands');
  const allow = explicitAllow(flags, specObj);
  const userIds = cleanIds(allow.userIds);
  const chatIds = cleanIds(allow.chatIds);
  return {
    id,
    platform,
    enabled: true,
    ...(name !== undefined ? { name } : {}),
    ...(secret !== undefined ? { secret } : {}),
    root,
    mode,
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
    ...(platform === 'feishu' && appId !== undefined && appId.trim() !== '' ? { ident: { appId: appId.trim() } } : {}),
    ...(sessionKindRaw !== undefined ? { sessionKind: sessionKindRaw as 'sunx' } : {}),
    ...(charter !== undefined ? { charter } : {}),
    ...(commandsRaw !== undefined ? { commands: parseCommands(commandsRaw) } : {}),
    allow: {
      kind: (allow.kind ?? 'first-user') as AllowKind,
      ...(userIds !== undefined && userIds.length > 0 ? { userIds } : {}),
      ...(chatIds !== undefined && chatIds.length > 0 ? { chatIds } : {}),
    },
  };
}

/** update 读-改-写补丁：只覆盖显式提供的字段，其余保持既有值（含 enabled/ident 扩展键） */
function applyUpdatePatch(target: ChannelConfig, flags: Flags, spec: Record<string, unknown>, charterFileText?: string): ChannelConfig {
  const next: ChannelConfig = {
    ...target,
    allow: { ...target.allow },
    ...(target.ident !== undefined ? { ident: { ...target.ident } } : {}),
  };
  const pick = (specKey: string, flagKey: string): { set: boolean; value?: string } => {
    if (spec[specKey] !== undefined) return { set: true, value: spec[specKey] as string };
    const f = flagStr(flags, flagKey);
    if (f !== undefined) return { set: true, value: f };
    return { set: false };
  };
  const platform = pick('platform', 'platform');
  if (platform.set) next.platform = platform.value as ChannelConfig['platform'];
  const name = pick('name', 'name');
  if (name.set) {
    if (name.value === undefined || name.value.trim() === '') delete next.name;
    else next.name = name.value;
  }
  const secret = pick('secret', 'secret');
  if (secret.set) {
    if (secret.value === undefined || secret.value.trim() === '') delete next.secret;
    else next.secret = secret.value;
  }
  const root = pick('root', 'root');
  if (root.set && root.value !== undefined) next.root = root.value;
  const mode = pick('mode', 'mode');
  if (mode.set) next.mode = mode.value as ChannelConfig['mode'];
  const model = pick('model', 'model');
  if (model.set) {
    if (model.value === undefined || model.value.trim() === '') delete next.model;
    else next.model = model.value;
  }
  const effort = pick('effort', 'effort');
  if (effort.set) {
    if (effort.value === undefined || effort.value.trim() === '') delete next.effort;
    else next.effort = effort.value;
  }
  const appId = pick('appId', 'app-id');
  if (appId.set) {
    if (appId.value === undefined || appId.value.trim() === '') {
      if (next.ident !== undefined) {
        delete next.ident['appId'];
        if (Object.keys(next.ident).length === 0) delete next.ident;
      }
    } else {
      next.ident = { ...(next.ident ?? {}), appId: appId.value.trim() };
    }
  }
  const sessionKind = pick('sessionKind', 'session-kind');
  if (sessionKind.set) {
    if (sessionKind.value === undefined || sessionKind.value.trim() === '') delete next.sessionKind;
    else next.sessionKind = sessionKind.value as 'sunx';
  }
  const charter = typeof spec['charter'] === 'string' ? spec['charter'] : charterFileText;
  if (charter !== undefined) {
    if (charter === '') delete next.charter;
    else next.charter = charter;
  }
  const commandsRaw = typeof spec['commands'] === 'string'
    ? spec['commands']
    : Array.isArray(spec['commands'])
      ? spec['commands'] as string[]
      : flagStr(flags, 'commands');
  if (commandsRaw !== undefined) next.commands = parseCommands(commandsRaw);
  const allow = explicitAllow(flags, spec);
  if (allow.kind !== undefined) next.allow.kind = allow.kind as AllowKind;
  if (allow.userIds !== undefined) {
    const ids = cleanIds(allow.userIds) ?? [];
    if (ids.length > 0) next.allow.userIds = ids;
    else delete next.allow.userIds;
  }
  if (allow.chatIds !== undefined) {
    const ids = cleanIds(allow.chatIds) ?? [];
    if (ids.length > 0) next.allow.chatIds = ids;
    else delete next.allow.chatIds;
  }
  return next;
}

/** 快捷创建预校验占位凭证（凭证由 Device Flow 在授权后回传） */
function withPlaceholderCredentials(c: ChannelConfig): ChannelConfig {
  const secret = c.secret !== undefined && c.secret.trim() !== '' ? c.secret : 'placeholder-secret';
  const appId = c.ident?.['appId'] !== undefined && c.ident['appId'].trim() !== '' ? c.ident['appId'] : 'placeholder-app-id';
  return { ...c, secret, ident: { ...(c.ident ?? {}), appId } };
}

/** 写前校验归一（parseChannelsKey 唯一校验单点；warnings 非空即整表拒绝） */
function normalizeChecked(channels: ChannelConfig[]): { ok: true; value: ChannelConfig[] } | { ok: false; warnings: string[] } {
  const parsed = parseChannelsKey(channels);
  if (parsed.warnings.length > 0) return { ok: false, warnings: parsed.warnings };
  return { ok: true, value: parsed.value };
}

/** 单条候选归一（trim/缺省/值域与整表同一把尺）：查重/回执/落盘一律用归一值 */
function normalizeCandidate(raw: ChannelConfig): { ok: true; value: ChannelConfig } | { ok: false; warnings: string[] } {
  const parsed = parseChannelsKey([raw]);
  if (parsed.warnings.length > 0) return { ok: false, warnings: parsed.warnings };
  const value = parsed.value[0];
  if (value === undefined) return { ok: false, warnings: ['channel validation failed'] };
  return { ok: true, value };
}

/** JSON 错误信封：error 恒英文（parseChannelsKey warnings 原样放 warnings 数组，非 JSON 诊断带 [warn] 行） */
function emitInvalid(warnings: string[], json: boolean): number {
  if (json) return emitError('INVALID', 'channel validation failed', true, warnings);
  for (const w of warnings) console.error(`[warn] ${w}`);
  return emitError('INVALID', 'channel validation failed', false);
}

/* ---------- daemon HTTP 单点 ---------- */

async function readChannels(): Promise<ChannelConfig[]> {
  const body = expectOk(await daemonRequest('GET', '/settings/channels'));
  const channels = asRecord(body)?.['channels'];
  return Array.isArray(channels) ? channels as ChannelConfig[] : [];
}

async function writeChannels(channels: ChannelConfig[]): Promise<void> {
  expectOk(await daemonRequest('PUT', '/settings/channels', { channels }));
}

async function testChannel(id: string): Promise<Record<string, unknown>> {
  const body = expectOk(await daemonRequest('POST', `/channels/${encodeURIComponent(id)}/test`));
  return asRecord(body) ?? { ok: false, error: 'invalid daemon response' };
}

/* ---------- 子命令 ---------- */

/** 列表输出脱敏单点：secret 永不出网/入模型上下文，仅以 hasSecret 布尔标注凭据在场（其余字段原样保留） */
function sanitizeChannel(c: ChannelConfig): Omit<ChannelConfig, 'secret'> & { hasSecret: boolean } {
  const { secret, ...rest } = c;
  return { ...rest, hasSecret: typeof secret === 'string' && secret.trim() !== '' };
}

async function listCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 1) return usageError(json);
  const channels = await readChannels();
  if (json) {
    emitJson({ ok: true, entries: channels.map(sanitizeChannel) });
    return 0;
  }
  const table = new CliTable3({
    head: ['id', 'platform', t('name', '名称'), t('enabled', '启用'), 'mode', 'root'],
    style: { head: [], border: [] },
  });
  for (const c of channels) table.push([c.id, c.platform, c.name ?? '', c.enabled ? 'on' : 'off', c.mode, c.root]);
  console.log(table.toString());
  return 0;
}

async function addCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 1) return usageError(json);
  const specReject = rejectFlagsWithSpec(p.flags, BASE_ALLOWED_FLAGS, json);
  if (specReject !== undefined) return specReject;
  const loaded = loadSpecAndCharter(p.flags, p.flags['consume-spec'] === true);
  if (!loaded.ok) return emitError(loaded.code, loaded.error, json);
  const spec = loaded.spec;
  const explicitPlatform = flagStr(p.flags, 'platform') ?? (typeof spec['platform'] === 'string' ? spec['platform'] : undefined);
  if (explicitPlatform === undefined) return emitError('INVALID_ARG', 'platform is required (--platform=feishu|telegram)', json);
  const normalized = normalizeCandidate(candidateFrom(p.flags, spec, 'feishu', loaded.charterFileText));
  if (!normalized.ok) return emitInvalid(normalized.warnings, json);
  const entry = normalized.value;
  const existing = await readChannels();
  const checked = normalizeChecked([...existing, entry]);
  if (!checked.ok) return emitInvalid(checked.warnings, json);
  if (existing.some((c) => c.id === entry.id)) {
    return emitError('CONFLICT', `channel id already exists: ${entry.id}`, json);
  }
  if (existing.some((c) => channelIdentityKey(c) === channelIdentityKey(entry))) {
    return emitError('CONFLICT', 'a channel with the same identity already exists', json);
  }
  await writeChannels(checked.value);
  if (json) {
    emitJson({ ok: true, id: entry.id, platform: entry.platform, ...(entry.name !== undefined ? { name: entry.name } : {}) });
  } else {
    console.log(t(`ok: channel ${entry.id} added`, `ok：通道 ${entry.id} 已添加`));
  }
  return 0;
}

async function updateCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 2) return usageError(json);
  const id = p.positional[1]!.trim();
  if (id === '') return emitError('INVALID_ARG', 'channel id required', json);
  const specReject = rejectFlagsWithSpec(p.flags, BASE_ALLOWED_FLAGS, json);
  if (specReject !== undefined) return specReject;
  const loaded = loadSpecAndCharter(p.flags, p.flags['consume-spec'] === true);
  if (!loaded.ok) return emitError(loaded.code, loaded.error, json);
  const spec = loaded.spec;
  const specId = typeof spec['id'] === 'string' ? spec['id'].trim() : undefined;
  if (specId !== undefined && specId !== '' && specId !== id) {
    return emitError('INVALID_ARG', `channel id mismatch: positional ${JSON.stringify(id)} vs spec ${JSON.stringify(specId)}`, json);
  }
  const existing = await readChannels();
  const target = existing.find((c) => c.id === id);
  if (target === undefined) return emitError('NOT_FOUND', `channel not found: ${id}`, json);
  const normalized = normalizeCandidate(applyUpdatePatch(target, p.flags, spec, loaded.charterFileText));
  if (!normalized.ok) return emitInvalid(normalized.warnings, json);
  const next = normalized.value;
  const checked = normalizeChecked(existing.map((c) => (c.id === id ? next : c)));
  if (!checked.ok) return emitInvalid(checked.warnings, json);
  if (next.id !== id && existing.some((c) => c.id === next.id)) {
    return emitError('CONFLICT', `channel id already exists: ${next.id}`, json);
  }
  if (channelIdentityKey(next) !== channelIdentityKey(target)
    && existing.some((c) => c.id !== id && channelIdentityKey(c) === channelIdentityKey(next))) {
    return emitError('CONFLICT', 'a channel with the same identity already exists', json);
  }
  await writeChannels(checked.value);
  if (json) emitJson({ ok: true, id: next.id });
  else console.log(t(`ok: channel ${next.id} updated`, `ok：通道 ${next.id} 已更新`));
  return 0;
}

async function removeCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 2) return usageError(json);
  const id = p.positional[1]!.trim();
  if (id === '') return emitError('INVALID_ARG', 'channel id required', json);
  expectOk(await daemonRequest('DELETE', `/channels/${encodeURIComponent(id)}`));
  if (json) emitJson({ ok: true, id });
  else console.log(t(`ok: removed channel ${id}`, `ok：已删除通道 ${id}`));
  return 0;
}

async function testCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 2) return usageError(json);
  const id = p.positional[1]!.trim();
  if (id === '') return emitError('INVALID_ARG', 'channel id required', json);
  const result = expectOk(await daemonRequest('POST', `/channels/${encodeURIComponent(id)}/test`));
  if (json) {
    emitJson(result);
    return 0;
  }
  const rec = asRecord(result) ?? {};
  if (rec['ok'] === true) {
    const botId = typeof rec['botId'] === 'string' && rec['botId'] !== '' ? ` · ${rec['botId']}` : '';
    console.log(`${t('test passed', '测试通过')}${botId}`);
  } else {
    const err = typeof rec['error'] === 'string' ? `: ${rec['error']}` : '';
    console.log(`${t('test failed', '测试失败')}${err}`);
  }
  return 0;
}

async function permissionsCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  if (p.positional.length !== 2) return usageError(json);
  const id = p.positional[1]!.trim();
  if (id === '') return emitError('INVALID_ARG', 'channel id required', json);
  const result = expectOk(await daemonRequest('GET', `/channels/${encodeURIComponent(id)}/permissions`));
  if (json) {
    emitJson(result);
    return 0;
  }
  const rec = asRecord(result) ?? {};
  if (rec['ok'] !== true) {
    const err = typeof rec['error'] === 'string' ? `: ${rec['error']}` : '';
    console.log(`${t('permission check failed', '权限检测失败')}${err}`);
    return 0;
  }
  const rows = Array.isArray(rec['rows']) ? rec['rows'] as Array<Record<string, unknown>> : [];
  if (rows.length === 0) {
    console.log(t('no permission rows', '无权限项'));
    return 0;
  }
  const table = new CliTable3({
    head: ['scope', t('label', '名称'), 'required', 'granted', 'fallback'],
    style: { head: [], border: [] },
  });
  for (const row of rows) {
    const granted = row['granted'] === true ? 'yes' : row['granted'] === false ? 'no' : '?';
    table.push([String(row['scope'] ?? ''), String(row['label'] ?? ''), row['required'] === true ? 'yes' : 'no', granted, String(row['fallback'] ?? '')]);
  }
  console.log(table.toString());
  return 0;
}

async function quickCreateBegin(p: ParsedSubArgs, json: boolean): Promise<number> {
  // begin 只收 spec-file/json/consume-spec：资源旗标（含 --name/--platform）。spec 在场走互斥报错，裸旗标识 else 分支
  const specPresent = flagStr(p.flags, 'spec-file') !== undefined;
  const unexpected = unexpectedFlag(p.flags, BASE_ALLOWED_FLAGS);
  if (unexpected !== undefined) {
    return emitError(
      'INVALID_ARG',
      specPresent ? `--spec-file cannot be combined with --${unexpected}` : `quick-create begin does not accept --${unexpected}`,
      json,
    );
  }
  // begin 不消费 spec 文件（授权成功才落表；同一 spec 留给 finish 复用）
  const loaded = loadSpecAndCharter(p.flags, false);
  if (!loaded.ok) return emitError(loaded.code, loaded.error, json);
  const qcError = quickCreateSpecError(loaded.spec);
  if (qcError !== undefined) return emitError('SPEC_INVALID', qcError, json);
  const candidate = candidateFrom(p.flags, loaded.spec, 'feishu', loaded.charterFileText);
  const checked = normalizeCandidate(withPlaceholderCredentials(candidate));
  if (!checked.ok) return emitInvalid(checked.warnings, json);
  const resp = asRecord(expectOk(await daemonRequest('POST', '/channels/quick-create/begin'))) ?? {};
  if (json) {
    emitJson({ ok: true, ...resp });
  } else {
    console.log(`${t('verification url', '验证链接')}: ${String(resp['verifyUrl'] ?? '')}`);
    console.log(`${t('user code', '用户码')}: ${String(resp['userCode'] ?? '')}`);
    console.log(`${t('device code', '设备码')}: ${String(resp['deviceCode'] ?? '')}`);
  }
  return 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 快捷创建 finish：先无凭证占位校验与 id 查重 → 轮询至终态 → success 落表 + best-effort 试连/回填名 */
async function quickCreateFinish(p: ParsedSubArgs, json: boolean): Promise<number> {
  const deviceCode = p.positional[2]!.trim();
  if (deviceCode === '') return emitError('INVALID_ARG', 'device code required', json);
  const specReject = rejectFlagsWithSpec(p.flags, FINISH_ALLOWED_FLAGS, json);
  if (specReject !== undefined) return specReject;
  const forbidden = quickCreateFlagError(p.flags);
  if (forbidden !== undefined) return emitError('INVALID_ARG', forbidden, json);
  const timeoutRaw = flagStr(p.flags, 'timeout');
  let timeoutSeconds = 300;
  if (timeoutRaw !== undefined) {
    const v = Number(timeoutRaw);
    if (!Number.isFinite(v) || v <= 0) return emitError('INVALID_ARG', '--timeout must be a positive number of seconds', json);
    timeoutSeconds = Math.min(600, Math.max(30, Math.floor(v)));
  }
  const intervalRaw = flagStr(p.flags, 'interval');
  let intervalSeconds = 2;
  if (intervalRaw !== undefined) {
    const v = Number(intervalRaw);
    if (!Number.isFinite(v) || v <= 0) return emitError('INVALID_ARG', '--interval must be a positive number of seconds', json);
    intervalSeconds = v;
  }
  const loaded = loadSpecAndCharter(p.flags, p.flags['consume-spec'] === true);
  if (!loaded.ok) return emitError(loaded.code, loaded.error, json);
  const qcError = quickCreateSpecError(loaded.spec);
  if (qcError !== undefined) return emitError('SPEC_INVALID', qcError, json);
  const base = candidateFrom(p.flags, loaded.spec, 'feishu', loaded.charterFileText);
  const preChecked = normalizeCandidate(withPlaceholderCredentials(base));
  if (!preChecked.ok) return emitInvalid(preChecked.warnings, json);
  const planned = preChecked.value;
  const preExisting = await readChannels();
  if (preExisting.some((c) => c.id === planned.id)) {
    return emitError('CONFLICT', `channel id already exists: ${planned.id}`, json);
  }

  const deadline = Date.now() + timeoutSeconds * 1000;
  for (;;) {
    if (Date.now() >= deadline) {
      return emitError('QUICK_CREATE_TIMEOUT', `timed out waiting for Feishu app creation after ${timeoutSeconds}s`, json);
    }
    const pollBody = asRecord(expectOk(await daemonRequest('POST', '/channels/quick-create/poll', { deviceCode }))) ?? {};
    const state = pollBody['state'];
    if (state === 'pending') {
      const remaining = deadline - Date.now();
      if (remaining <= 0) continue;
      await sleep(Math.min(intervalSeconds * 1000, remaining));
      continue;
    }
    if (state === 'denied') return emitError('QUICK_CREATE_DENIED', 'Feishu app creation was denied', json);
    if (state === 'expired') return emitError('QUICK_CREATE_EXPIRED', 'the quick-create code expired', json);
    if (state === 'error') {
      const message = typeof pollBody['message'] === 'string' && pollBody['message'] !== '' ? pollBody['message'] : 'Feishu quick-create failed';
      return emitError('QUICK_CREATE_ERROR', message, json);
    }
    if (state !== 'success') return emitError('QUICK_CREATE_ERROR', `unexpected quick-create state: ${String(state)}`, json);

    const appId = typeof pollBody['appId'] === 'string' ? pollBody['appId'].trim() : '';
    const appSecret = typeof pollBody['appSecret'] === 'string' ? pollBody['appSecret'] : '';
    if (appId === '' || appSecret === '') {
      return emitError('QUICK_CREATE_ERROR', 'Feishu quick-create returned incomplete credentials', json);
    }
    const normalized = normalizeCandidate({
      ...planned,
      platform: 'feishu',
      secret: appSecret,
      ident: { ...(planned.ident ?? {}), appId },
    });
    if (!normalized.ok) return emitInvalid(normalized.warnings, json);
    const entry = normalized.value;
    // 授权期间配置表可能已变：落盘前重读整表，归一化查重后再写（读-改-写）
    const fresh = await readChannels();
    if (fresh.some((c) => c.id === entry.id)) {
      return emitError('CONFLICT', `channel id already exists: ${entry.id}`, json);
    }
    if (fresh.some((c) => channelIdentityKey(c) === channelIdentityKey(entry))) {
      return emitError('CONFLICT', 'a channel with the same identity already exists', json);
    }
    const checked = normalizeChecked([...fresh, entry]);
    if (!checked.ok) return emitInvalid(checked.warnings, json);
    await writeChannels(checked.value);

    // 试连 best effort：失败仅告警不撤销已落表通道
    let test: Record<string, unknown>;
    try {
      test = await testChannel(entry.id);
    } catch (e) {
      test = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    let savedName = entry.name ?? '';
    const botId = typeof test['botId'] === 'string' ? test['botId'].trim() : '';
    if (savedName === '' && test['ok'] === true && botId !== '' && botId.length <= 80) {
      try {
        const current = await readChannels();
        const target = current.find((c) => c.id === entry.id);
        if (target !== undefined) {
          if ((target.name ?? '') === '') {
            await writeChannels(current.map((c) => (c.id === entry.id ? { ...c, name: botId } : c)));
            savedName = botId;
          } else {
            savedName = target.name ?? '';
          }
        }
      } catch (e) {
        console.error(`[warn] failed to backfill channel name: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const savedAppId = entry.ident?.['appId'] ?? appId;
    const out = { ok: true, id: entry.id, name: savedName, platform: 'feishu', appId: savedAppId, test };
    if (json) {
      emitJson(out);
    } else {
      console.log(t(`ok: channel ${out.id} created for Feishu app ${appId}`, `ok：通道 ${out.id} 已为飞书应用 ${appId} 创建`));
      if (savedName !== '') console.log(`${t('name', '名称')}: ${savedName}`);
      if (test['ok'] === true) {
        console.log(`${t('connection test', '连接测试')}: ${t('passed', '通过')}`);
      } else {
        const err = typeof test['error'] === 'string' ? `: ${test['error']}` : '';
        console.log(`${t('connection test', '连接测试')}: ${t('failed', '失败')}${err}`);
      }
    }
    return 0;
  }
}

async function quickCreateCmd(p: ParsedSubArgs, json: boolean): Promise<number> {
  const action = p.positional[1];
  if (action === 'begin') {
    if (p.positional.length !== 2) return usageError(json);
    return quickCreateBegin(p, json);
  }
  if (action === 'finish') {
    if (p.positional.length !== 3) return usageError(json);
    return quickCreateFinish(p, json);
  }
  return usageError(json);
}

/** 命令入口：channels 子命令族；返回 exit code（0 成功 / 诊断结果 / 1 用法错、写失败或 daemon 错误），调用方落 process.exitCode */
export async function runChannels(args: string[]): Promise<number> {
  const p = parseSubArgs(args, SCHEMA);
  const json = p.flags.json === true;
  if (p.bad) return usageError(json);
  const sub = p.positional[0];
  if (sub === undefined) return usageError(json);
  try {
    switch (sub) {
      case 'list': return await listCmd(p, json);
      case 'add': return await addCmd(p, json);
      case 'update': return await updateCmd(p, json);
      case 'remove': return await removeCmd(p, json);
      case 'test': return await testCmd(p, json);
      case 'permissions': return await permissionsCmd(p, json);
      case 'quick-create': return await quickCreateCmd(p, json);
      default: return usageError(json);
    }
  } catch (e) {
    if (e instanceof DaemonClientError) return emitError(e.code, e.message, json);
    throw e;
  }
}
