/**
 * sunshinex prompts 子命令族（creator CLI）：提示词槽位覆盖档 list / get / set / delete。
 * 槽位定义与覆盖落位走 registry PROMPT_SLOTS / promptOverridePath 单点；写/删走 catalog/prompts
 * 单点（composePromptOverride / writePromptOverrideLocal / deletePromptOverrideLocal）；list 读面走
 * catalog/prompts.listPromptSlots 两级覆盖视图。默认 scope：list=all（兼容 all|global|project），
 * get/set/delete=global（creator 默认全局；project 需 --root，缺省 cwd）。--spec-file 与资源旗标互斥。
 * 通道即语义（mcp.ts 先例）：结果面（表格/JSON/ok 行）stdout、诊断面 stderr、非法参数 JSON 错误信封
 * （--json）或 usage + exit 1。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import CliTable3 from 'cli-table3';
import { deletePromptOverrideLocal, listPromptSlots, writePromptOverrideLocal } from '../../catalog/prompts';
import { CatalogWriteError } from '../../catalog/io';
import type { Scope } from '../../catalog/types';
import { parseFrontmatterKV } from '../../frontmatter';
import { PROMPT_SLOTS, promptOverridePath } from '../../harness/prompts/registry';
import type { PromptSlotId, PromptSlotMode } from '../../harness/prompts/registry';
import { t } from '../../i18n';
import { rejectRemoteRoot } from './catalog-common';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';
import { loadSpecFile } from './spec-file';

export const PROMPTS_FLAG_KEYS: readonly string[] = ['scope', 'root', 'mode', 'content-file', 'spec-file', 'json', 'consume-spec'];

function usage(): string {
  return t(
    'usage: sunshinex prompts list [--scope=all|global|project] [--root <dir>] [--json]'
    + ' | get <slot> [--scope=global|project] [--root <dir>] [--json]'
    + ' | set <slot> --scope=global|project [--root <dir>] [--mode=append|replace] (--content-file=<path> | --spec-file=<abs>) [--json]'
    + ' | delete <slot> [--scope=global|project] [--root <dir>] [--json]',
    '用法：sunshinex prompts list [--scope=all|global|project] [--root <目录>] [--json]'
    + ' | get <槽位> [--scope=global|project] [--root <目录>] [--json]'
    + ' | set <槽位> --scope=global|project [--root <目录>] [--mode=append|replace]（--content-file=<路径> | --spec-file=<绝对路径>）[--json]'
    + ' | delete <槽位> [--scope=global|project] [--root <目录>] [--json]',
  );
}

type ItemTarget = { scope: Scope; root: string | null } | { code: 'INVALID_ARG' | 'UNSUPPORTED_REMOTE_ROOT'; error: string };

/** get/set/delete 目标解析：--scope 缺省 global（creator 默认）；project 的 root 缺省 cwd 绝对路径 */
function itemTarget(flags: Record<string, string | boolean | string[]>): ItemTarget {
  const rawScope = flags['scope'];
  if (rawScope !== undefined && rawScope !== 'global' && rawScope !== 'project') {
    return { code: 'INVALID_ARG', error: '--scope must be global|project' };
  }
  const scope: Scope = rawScope === 'project' ? 'project' : 'global';
  const rawRoot = flags['root'];
  if (rawRoot === '') return { code: 'INVALID_ARG', error: '--root must be non-empty' };
  const rawRootStr = typeof rawRoot === 'string' ? rawRoot : undefined;
  const remote = rejectRemoteRoot(rawRootStr);
  if (remote !== undefined) return remote;
  const root = scope === 'project' ? path.resolve(rawRootStr ?? process.cwd()) : null;
  return { scope, root };
}

function slotDef(id: string): (typeof PROMPT_SLOTS)[number] | undefined {
  return PROMPT_SLOTS.find((s) => s.id === id);
}

function overrideFileOf(slot: PromptSlotId, scope: Scope, root: string | null): string {
  return promptOverridePath(slot, scope, scope === 'project' ? (root as string) : '');
}

/* ---------- list ---------- */

function listCmd(args: string[]): number {
  const p = parseSubArgs(args, { value: ['scope', 'root'], bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return emitError('INVALID_ARG', usage(), json);
  const rawScope = p.flags.scope;
  const scope = rawScope === undefined ? 'all' : rawScope === 'all' || rawScope === 'global' || rawScope === 'project' ? rawScope : null;
  if (scope === null) return emitError('INVALID_ARG', '--scope must be all|global|project', json);
  if (p.flags.root === '') return emitError('INVALID_ARG', '--root must be non-empty', json);
  const rawRoot = typeof p.flags.root === 'string' ? p.flags.root : undefined;
  const remote = rejectRemoteRoot(rawRoot);
  if (remote !== undefined) return emitError(remote.code, remote.error, json);
  const root = scope === 'global' ? null : path.resolve(rawRoot ?? process.cwd());
  const listing = listPromptSlots(root);
  const entries =
    scope === 'all'
      ? listing.entries
      : listing.entries.map((e) => ({ ...e, overrides: e.overrides.filter((o) => o.scope === scope) }));
  if (json) {
    emitJson({ ok: true, entries, ...(listing.warnings.length > 0 ? { warnings: listing.warnings } : {}) });
  } else {
    const table = new CliTable3({
      head: ['id', t('title', '标题'), 'timing', t('overrides', '覆盖')],
      style: { head: [], border: [] },
    });
    for (const e of entries) {
      table.push([e.id, e.titleEn, e.timing, e.overrides.map((o) => `${o.scope}:${o.mode}`).join(', ')]);
    }
    console.log(table.toString());
    for (const w of listing.warnings) console.warn(`[warn] ${w}`);
  }
  return 0;
}

/* ---------- get ---------- */

function getCmd(args: string[]): number {
  const p = parseSubArgs(args, { value: ['scope', 'root'], bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return emitError('INVALID_ARG', usage(), json);
  const slot = p.positional[0]!;
  const def = slotDef(slot);
  if (def === undefined) return emitError('NOT_FOUND', `unknown prompt slot: ${slot}`, json);
  const target = itemTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const file = overrideFileOf(slot as PromptSlotId, target.scope, target.root);
  const exists = fs.existsSync(file);
  const content = exists ? fs.readFileSync(file, 'utf8') : def.defaultBody;
  // mode=frontmatter 生效口径（registry 同判：kv.mode==='replace' 才 replace，缺/非法/缺档=append）
  const mode: PromptSlotMode = exists && content !== '' && parseFrontmatterKV(content).mode === 'replace' ? 'replace' : 'append';
  if (json) {
    emitJson({ ok: true, id: slot, exists, path: file, content, mode });
  } else {
    console.log(content);
  }
  return 0;
}

/* ---------- set ---------- */

function setCmd(args: string[]): number {
  const p = parseSubArgs(args, {
    value: ['scope', 'root', 'mode', 'content-file', 'spec-file'],
    bool: ['json', 'consume-spec'],
  });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return emitError('INVALID_ARG', usage(), json);
  const slot = p.positional[0]!;
  const target = itemTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  const specPath = typeof p.flags['spec-file'] === 'string' ? p.flags['spec-file'] : undefined;
  const contentFile = typeof p.flags['content-file'] === 'string' ? p.flags['content-file'] : undefined;
  const modeFlag = typeof p.flags.mode === 'string' ? p.flags.mode : undefined;
  // spec §2.2：出现 --spec-file 时除 --json/--consume-spec/--scope/--root 外的资源旗标一律用法错
  if (specPath !== undefined && (contentFile !== undefined || modeFlag !== undefined)) {
    return emitError('INVALID_ARG', '--spec-file cannot be combined with --mode or --content-file', json);
  }
  if (specPath === undefined && contentFile === undefined) {
    return emitError('INVALID_ARG', 'either --content-file=<path> or --spec-file=<abs> is required', json);
  }
  let content: string;
  let mode: PromptSlotMode = 'append';
  if (specPath !== undefined) {
    const loaded = loadSpecFile(specPath, p.flags['consume-spec'] === true, ['mode', 'content']);
    if (!loaded.ok) return emitError(loaded.code, loaded.error, json);
    if (typeof loaded.spec['content'] !== 'string') return emitError('SPEC_INVALID', 'spec field "content" must be a string', json);
    content = loaded.spec['content'];
    const specMode = loaded.spec['mode'];
    if (specMode !== undefined) {
      if (specMode !== 'append' && specMode !== 'replace') {
        return emitError('SPEC_INVALID', 'spec field "mode" must be "append" or "replace"', json);
      }
      mode = specMode;
    }
  } else {
    if (modeFlag !== undefined && modeFlag !== 'append' && modeFlag !== 'replace') {
      return emitError('INVALID_ARG', '--mode must be append|replace', json);
    }
    if (modeFlag !== undefined) mode = modeFlag;
    try {
      content = fs.readFileSync(path.resolve(contentFile as string), 'utf8');
    } catch (e) {
      return emitError('INVALID_ARG', `cannot read --content-file: ${contentFile} (${e instanceof Error ? e.message : String(e)})`, json);
    }
  }
  try {
    const file = writePromptOverrideLocal(slot as PromptSlotId, target.scope, target.root, mode, content);
    if (json) emitJson({ ok: true, id: slot, scope: target.scope, path: file });
    else console.log(t(`ok: prompt override ${slot} written (${target.scope} ${file})`, `ok：提示词槽位覆盖 ${slot} 已写入（${target.scope} ${file}）`));
    return 0;
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
}

/* ---------- delete ---------- */

function deleteCmd(args: string[]): number {
  const p = parseSubArgs(args, { value: ['scope', 'root'], bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length !== 1) return emitError('INVALID_ARG', usage(), json);
  const slot = p.positional[0]!;
  if (slotDef(slot) === undefined) return emitError('NOT_FOUND', `unknown prompt slot: ${slot}`, json);
  const target = itemTarget(p.flags);
  if ('error' in target) return emitError(target.code, target.error, json);
  try {
    const removed = deletePromptOverrideLocal(slot as PromptSlotId, target.scope, target.root);
    if (!removed) {
      return emitError('NOT_FOUND', `override file not found: ${overrideFileOf(slot as PromptSlotId, target.scope, target.root)}`, json);
    }
  } catch (e) {
    if (e instanceof CatalogWriteError) return emitError(e.code, e.message, json);
    throw e;
  }
  if (json) emitJson({ ok: true, id: slot, scope: target.scope });
  else console.log(t(`ok: prompt override ${slot} deleted (${target.scope})`, `ok：提示词槽位覆盖 ${slot} 已删除（${target.scope}）`));
  return 0;
}

/** 命令入口：prompts 子命令族；返回 exit code（0 成功 / 1 用法错或写失败），调用方落 process.exitCode */
export async function runPrompts(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === 'list') return listCmd(rest);
  if (sub === 'get') return getCmd(rest);
  if (sub === 'set') return setCmd(rest);
  if (sub === 'delete') return deleteCmd(rest);
  return emitError('INVALID_ARG', usage(), args.includes('--json'));
}
