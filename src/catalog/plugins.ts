/**
 * catalog/plugins：插件两级清单视图 + 启用态/配置结构化写单点（设置页与 CLI 后续同源消费）。
 * 启用态两级 per-id 语义（项目记录遮蔽全局记录，记录级整面替换；合并面单点 config/plugins.loadEffectivePlugins）。本模块是合并读面的配套读写面：
 * - 读 = listPlugins：loadEffectivePlugins 薄包装（root=null 仅全局装载；零增值字段先不做）；
 * - 写 = setPluginEnabled/setPluginConfig：目标 scope 的 settings.json plugins.<id> 记录读改写，
 *   记录内另一字段保留（开关写保 config、config 写保 enabled）——handlePluginsPut 同口径
 *   记录内合并保留——两写面语义一致；跨层级遮蔽语义在装载侧合并）。
 * - 安装 = installPluginFromDir：本地插件目录整包落 ~/.sunshinex/plugins/<id>（manifest 校验走
 *   parsePluginManifest 单点；临时目录 + rename 换位；源/目标互相包含拒装；写通知 plugins/global）。
 * 写纪律沿 catalog/approvals（Task 3）同款：
 * - 读原文（readJsoncDoc）→ 改 doc → writeJsonAtomic 原子写回；盘上形态 2-space + 尾随换行，新档补 version:1；
 * - 目标文件含 JSONC 注释 → CatalogWriteError('COMMENTS')（结构化整写会毁注释，Task 15 映射 409 引流 raw 编辑面）；
 * - 畸形 JSON/根非对象 → CatalogWriteError('INVALID')（结构化写不越权覆盖既有内容）；
 * - id 定位（listPlugins）在文件守卫之后（与 handlePluginsPut 同序：定位面真读两级 settings，先收口
 *   目标文件现状再定位）；未知 id → CatalogWriteError('INVALID')——无装载态的 id 无从写语义键；
 * - 零变化不落盘（同值重写零盘上副作用）；plugins 键形状坏 → 整键重置（装载面告警忽略坏形状，不保留垃圾）；
 * - 定位面对他级 settings 畸形 fail-fast 抛错沿装载链同纪律不在此兜（静默降级会演变成「配置没生效」的排查泥潭）。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { BUNDLED_PLUGIN_IDS } from '../config/builtin-plugin-install';
import { userConfigDir } from '../config/env';
import { loadEffectivePlugins, parsePluginManifest, type EffectivePlugin } from '../config/plugins';
import { randomUuid } from '../ids';
import { isWithin } from '../paths';
import type { Scope } from './types';
import { CatalogWriteError, finishCatalogWrite, notifyCatalogWrite, readWritableDoc, requireProjectRoot, settingsPathOf } from './io';

/** 两级清单（loadEffectivePlugins 薄包装）：plugins + 装载聚合警告单；root=null 仅全局装载（无项目锚） */
export function listPlugins(root: string | null): { plugins: EffectivePlugin[]; warnings: string[] } {
  return loadEffectivePlugins(root ?? undefined);
}

/** plugins.<id> 记录形状裁决：{enabled?, config?} 浅对象；形状坏按无记录处理（装载面告警忽略坏记录，写面重建） */
const recordOf = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/**
 * 写面公共体：目标 scope settings plugins.<id> 记录读改写，patch 由既有记录（形状坏按空记录）
 * 产出整条新记录（enabled/config 两字段互不覆写，记录内其余键原样透传）。纪律见模块头
 * （COMMENTS/INVALID 拒写、未知 id 拒写、原子写、零变化不落盘）。
 */
function updatePluginRecord(
  root: string | null,
  scope: Scope,
  id: string,
  patch: (prev: Record<string, unknown>) => Record<string, unknown>,
): void {
  const file = settingsPathOf(scope, requireProjectRoot(scope, root, 'plugin'));
  const read = readWritableDoc(file); // 守卫公共体单点（io，D60）
  // id 定位（文件守卫后——见模块头）：无装载态的 id 无从写语义键（与 handlePluginsPut 404 同源判据）
  if (!listPlugins(root).plugins.some((p) => p.manifest.id === id)) {
    throw new CatalogWriteError('INVALID', `plugin not found: ${id}`);
  }
  const doc = read.doc;
  const pluginsMap = recordOf(doc['plugins']) ?? {}; // 既有键形状坏 → 整键重置（装载面告警忽略坏形状，写面不保留垃圾）
  doc['plugins'] = pluginsMap;
  const prev = recordOf(pluginsMap[id]);
  const record = patch(prev ?? {});
    if (prev === undefined || JSON.stringify(prev) !== JSON.stringify(record)) {
    pluginsMap[id] = record;
    // 写通知：目标 scope settings.json（plugins 语义键）→ ('settings', scope, root)——收口公共体单点（D60）
    finishCatalogWrite(file, doc, read.exists, { resource: 'settings', scope, root });
  }
}

/** 置插件启用态（写目标 scope settings plugins.<id>.enabled，保留该记录既有 config 与其余键） */
export function setPluginEnabled(root: string | null, scope: Scope, id: string, enabled: boolean): void {
  updatePluginRecord(root, scope, id, (prev) => ({ ...prev, enabled }));
}

/** 置插件 config（写目标 scope settings plugins.<id>.config，保留该记录既有 enabled 与其余键） */
export function setPluginConfig(root: string | null, scope: Scope, id: string, config: Record<string, unknown>): void {
  updatePluginRecord(root, scope, id, (prev) => ({ ...prev, config }));
}

/** 内置插件 id 保留集（随包播种三插件同源单点）：用户同名安装会遮蔽内置版，拒装 */
const RESERVED_PLUGIN_IDS: ReadonlySet<string> = new Set(BUNDLED_PLUGIN_IDS);

/** 路径规范形态（目标可能尚不存在）：对最近存在祖先 realpath 后拼回余段，与源侧同口径做包含判定 */
function canonicalPath(p: string): string {
  const abs = path.resolve(p);
  let cur = abs;
  const tail: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...tail.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

/**
 * 本地插件目录整包安装：manifest 校验（parsePluginManifest 单点）→ 落 ~/.sunshinex/plugins/<id>。
 * 先拷到同父临时目录（`.installing-<uuid>`；装载面跳过该名）再换位，失败清理临时目录；
 * 源目录与目标互相包含（同路/祖孙）拒装——防 cpSync 自我递归与 --force 误删源。
 */
export function installPluginFromDir(
  sourceDir: string,
  opts: { asId?: string; force?: boolean } = {},
): { id: string; version: string; targetDir: string } {
  const abs = path.resolve(sourceDir);
  const parsed = parsePluginManifest(abs);
  if (parsed.manifest === null || parsed.errors.length > 0) {
    throw new CatalogWriteError('INVALID', parsed.errors.join('; ') || `invalid plugin: ${abs}`);
  }
  const manifest = parsed.manifest;
  const id = (opts.asId ?? manifest.id).trim();
  if (id !== manifest.id) throw new CatalogWriteError('INVALID', `--as ${id} does not match manifest id ${manifest.id}`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new CatalogWriteError('INVALID', `invalid plugin id: ${id}`);
  if (RESERVED_PLUGIN_IDS.has(id)) throw new CatalogWriteError('INVALID', `reserved built-in plugin id: ${id}`);
  const target = path.join(userConfigDir(), 'plugins', id);
  const sourceReal = canonicalPath(abs);
  const targetReal = canonicalPath(target);
  if (isWithin(targetReal, sourceReal) || isWithin(sourceReal, targetReal)) {
    throw new CatalogWriteError('INVALID', `source directory overlaps the plugin install target: ${abs}`);
  }
  if (fs.existsSync(target) && opts.force !== true) {
    throw new CatalogWriteError('INVALID', `plugin already installed: ${id} (use --force)`);
  }
  const tmp = `${target}.installing-${randomUuid()}`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try {
    fs.cpSync(abs, tmp, { recursive: true });
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(tmp, target);
  } catch (e) {
    if (fs.existsSync(tmp)) fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  notifyCatalogWrite('plugins', 'global', null);
  return { id, version: manifest.version, targetDir: target };
}
