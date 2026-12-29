/**
 * sunshinex skills install <来源> [--as <插件 id>] [--force] [--json] / remove <插件 id> [--json]
 * 技能一键安装：单技能摊平到全局技能根（userSkillsDir，缺省 ~/.sunshinex/skills）；
 * 插件（带 plugin.json 或多技能目录）整体落 ~/.sunshinex/plugins/<插件 id>/：
 * - 来源形态：git URL（https://… 或 git@… ）、owner/repo 简写（缺省按 GitHub 展开为 https URL）、本地目录路径
 * - 仓库内技能目录定位序：skills/ → 项目标准技能根（.sunshinex/.agents/.claude/.codex/.cursor 下的 skills/，
 *   取装载根清单单点 PROJECT_SKILL_ROOTS_ASC）→ 仓库根自身
 *   直接含 {id}/SKILL.md 时整仓即技能集
 * - 落盘形态与装载器同口径：{目标}/skills/{id}/SKILL.md（SKILL.md 优先、skill.md 兜底）；同名已存在缺省跳过，
 *   --force 覆盖；id 与插件 id 走装载面单点 isValidSkillId（小写字母/数字/连字符 kebab），拒绝路径片段
 * 纯节点实现零 shell 语法：git 经 spawnSync 直调（.exe 免 shell，§14 启动形态）
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { userConfigDir } from '../../config/env';
import { userSkillsDir } from '../../config/data-dir';
import { PROJECT_SKILL_ROOTS_ASC, isValidSkillId, skillFileAt } from '../../harness/skills';
import { msg, renderNoticeText, t, userNotice } from '../../i18n';
import type { MessageKey } from '../../i18n';
import type { CliArgs } from '../index';
import { emitError, emitJson } from './json-out';

/** 词库键双面形态：text=词库 en 通道规范串（JSON 面/--json 契约恒英文，语言无关），
 *  localized=按当前语言的词库渲染（人类面；进程语言装配后恒定，调用时求值） */
function keyTexts(key: MessageKey, params?: Readonly<Record<string, string | number>>): { text: string; localized: string } {
  const notice = userNotice(key, params);
  return { text: notice.text, localized: renderNoticeText(notice.text, notice.i18n, (text) => text) };
}

/** skills install/remove 结构化错误：messageEn=词库 en 通道规范串（JSON 面恒英文 + 闭集 code），
 *  Error.message=构造期按当前语言的词库渲染（人类面） */
export class PluginOperationError extends Error {
  readonly code: 'INVALID' | 'NOT_FOUND' | 'CONFLICT';
  readonly messageEn: string;
  constructor(
    code: 'INVALID' | 'NOT_FOUND' | 'CONFLICT',
    key: MessageKey,
    params?: Readonly<Record<string, string | number>>,
  ) {
    const texts = keyTexts(key, params);
    super(texts.localized);
    this.code = code;
    this.messageEn = texts.text;
    this.name = 'PluginOperationError';
  }
}

/** 仓库内候选技能目录（先命先止；skills/ 置顶对齐 superpowers 主形态；标准技能根取装载根清单单点
 *  PROJECT_SKILL_ROOTS_ASC 的逆序=装载优先级降序（.sunshinex 最优先），与装载面遮蔽序同源） */
const REPO_SKILL_DIR_CANDIDATES: readonly string[] = [
  'skills',
  ...PROJECT_SKILL_ROOTS_ASC.map((dot) => path.join(dot, 'skills')).reverse(),
];

/** 技能目录判据（与装载面 skillFileAt 同口径：SKILL.md 优先、skill.md 兜底） */
export function hasSkillFile(dir: string): boolean {
  return skillFileAt(dir) !== undefined;
}

function isGitUrl(src: string): boolean {
  return /^https?:\/\//.test(src) || /^git@[\w.-]+:/.test(src) || src.endsWith('.git');
}

function isOwnerRepoShorthand(src: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(src);
}

/**
 * 定位来源根下的技能目录清单：显式候选目录命中即用（含其下全部 {id}/ 子目录）；
 * 都未命中且根自身直接含 {id}/SKILL.md 时整仓即技能集；两不沾返回空（由调用方报错）。
 */
export function locateSkillDirs(sourceRoot: string): { dirs: string[]; layout: 'candidate' | 'flat-root' } {
  for (const rel of REPO_SKILL_DIR_CANDIDATES) {
    const dir = path.join(sourceRoot, rel);
    if (fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return { dirs: [dir], layout: 'candidate' };
  }
  const root = fs.readdirSync(sourceRoot, { withFileTypes: true }).filter((e) => e.isDirectory());
  if (root.some((e) => hasSkillFile(path.join(sourceRoot, e.name)))) return { dirs: [sourceRoot], layout: 'flat-root' };
  return { dirs: [], layout: 'candidate' };
}

interface InstallOutcome {
  installed: string[];
  skipped: string[];
}

/** 从单个技能目录把全部 {id}/ 拷入目标技能根；非法 id 与非技能目录跳过并计数，不中断其余安装 */
export function installSkillsFromDir(skillDir: string, targetRoot: string, force: boolean): InstallOutcome {
  const out: InstallOutcome = { installed: [], skipped: [] };
  for (const entry of fs.readdirSync(skillDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isValidSkillId(entry.name)) continue;
    const src = path.join(skillDir, entry.name);
    if (!hasSkillFile(src)) continue;
    const dest = path.join(targetRoot, entry.name);
    if (!force && fs.existsSync(dest)) {
      out.skipped.push(entry.name);
      continue;
    }
    fs.mkdirSync(targetRoot, { recursive: true });
    fs.cpSync(src, dest, { recursive: true });
    out.installed.push(entry.name);
  }
  return out;
}

// ─── B-P2 插件安装（spec 2026-12-14-dynamic-prompt-slots §9.3）：多技能目录或带 plugin.json 的源
// 整体落 ~/.sunshinex/plugins/<插件 id>/（插件语义:namespace 装载/停用/卸载一体）；单体模式（源仅一
// 技能）沿既有摊平拷全局 skills 根逐字节不变。真装面在 runSkillsInstall 分流，本段为纯函数族。

/** 内置插件 id（拒删/拒装——user 同名插件会遮蔽内置 sunshinex:* 种子，见 loadEffectivePlugins byId 覆盖序） */
const BUILTIN_PLUGIN_ID = 'sunshinex';

/** 读取来源根 plugin.json 的 manifest id（缺档/坏 JSON → undefined，宽容——合成路径接管） */
export function readManifestId(sourceRoot: string): string | undefined {
  const file = path.join(sourceRoot, 'plugin.json');
  if (!fs.existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { id?: unknown };
    return typeof raw.id === 'string' && raw.id !== '' ? raw.id : undefined;
  } catch {
    return undefined;
  }
}

/** 定位面内的技能 id 计数（插件/单体分流判据：>1 或 manifest 在场 = 插件；=1 = 单体） */
export function countLocatedSkills(sourceRoot: string, dirs: string[], layout: 'candidate' | 'flat-root'): number {
  if (layout === 'candidate') {
    return dirs.flatMap((d) => fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && isValidSkillId(e.name) && hasSkillFile(path.join(d, e.name))).map((e) => e.name)).length;
  }
  return fs.readdirSync(sourceRoot, { withFileTypes: true }).filter((e) => e.isDirectory() && hasSkillFile(path.join(sourceRoot, e.name))).length;
}

/** 插件 id 解析单点（`--as` > 源 manifest id > 仓名/目录名）；非法字符与内置保留 id 以错误抛出（调用方打 stderr + exit 1） */
export function resolvePluginName(source: string, sourceRoot: string, manifestId: string | undefined, asFlag: string | undefined): string {
  let raw = asFlag;
  if (raw === undefined || raw === '') {
    raw = manifestId;
  }
  if (raw === undefined || raw === '') {
    if (isGitUrl(source)) {
      raw = source.replace(/\/+$/, '').split('/').pop() ?? '';
      raw = raw.endsWith('.git') ? raw.slice(0, -4) : raw;
    } else if (isOwnerRepoShorthand(source)) {
      raw = source.split('/')[1] ?? '';
    } else {
      raw = path.basename(sourceRoot);
    }
  }
  const name = raw.trim();
  if (!isValidSkillId(name)) {
    throw new PluginOperationError('INVALID', 'cli.skills.invalidPluginId', { name });
  }
  if (name === BUILTIN_PLUGIN_ID) {
    throw new PluginOperationError('INVALID', 'cli.skills.reservedPluginId', { name });
  }
  return name;
}

/** 枚举已装插件内的技能目录 id（manifest.skills 各相对目录下 {id}/ 技能目录；输出排序稳定） */
function listInstalledSkillIds(pluginDir: string): string[] {
  const manifestPath = path.join(pluginDir, 'plugin.json');
  const out = new Set<string>();
  try {
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { skills?: unknown };
    const rels = Array.isArray(raw.skills) ? raw.skills.filter((r): r is string => typeof r === 'string') : ['skills'];
    for (const rel of rels) {
      const base = path.join(pluginDir, rel);
      if (!fs.existsSync(base)) continue;
      for (const e of fs.readdirSync(base, { withFileTypes: true })) {
        if (e.isDirectory() && hasSkillFile(path.join(base, e.name))) out.add(e.name);
      }
    }
  } catch {
    /* 坏 manifest：空清单（安装已落盘，清单面缺失不回滚安装） */
  }
  return [...out].sort();
}

/** 插件安装：整体落 plugins/<name>/——带 manifest 源 = 原样整拷（manifest.skills 声明的布局自含）；
 *  无 manifest = 技能目录规范化进 <target>/skills/（candidate 布局整目录映射、flat-root 逐 {id} 映射）
 *  + 合成最小 plugin.json（manifestVersion 1 / defaultEnabled true）。target 在座缺省抛错，--force
 *  整目录替换。返回插件目录与技能 id 清单（输出面用）。 */
export function installPlugin(sourceRoot: string, pluginsDir: string, name: string, force: boolean): { dir: string; skills: string[] } {
  const target = path.join(pluginsDir, name);
  if (fs.existsSync(target)) {
    if (!force) {
      throw new PluginOperationError('CONFLICT', 'cli.skills.pluginConflict', { target });
    }
    fs.rmSync(target, { recursive: true, force: true });
  }
  fs.mkdirSync(target, { recursive: true });
  if (fs.existsSync(path.join(sourceRoot, 'plugin.json'))) {
    fs.cpSync(sourceRoot, target, { recursive: true });
  } else {
    const { dirs, layout } = locateSkillDirs(sourceRoot);
    const skillsDir = path.join(target, 'skills');
    if (layout === 'candidate') {
      fs.cpSync(dirs[0]!, skillsDir, { recursive: true });
    } else {
      fs.mkdirSync(skillsDir, { recursive: true });
      for (const entry of fs.readdirSync(sourceRoot, { withFileTypes: true })) {
        if (entry.isDirectory() && hasSkillFile(path.join(sourceRoot, entry.name))) {
          fs.cpSync(path.join(sourceRoot, entry.name), path.join(skillsDir, entry.name), { recursive: true });
        }
      }
    }
    fs.writeFileSync(
      path.join(target, 'plugin.json'),
      // schema 必填字段(version/description)随合成补齐——缺任一 parsePluginManifest 拒档,插件装载不可见
      `${JSON.stringify({ manifestVersion: 1, id: name, name, version: '1.0.0', description: `Skill plugin: ${name}`, skills: ['skills'], defaultEnabled: true }, null, 2)}\n`,
      'utf8',
    );
  }
  return { dir: target, skills: listInstalledSkillIds(target) };
}

/** 插件卸载（readback 确认归属防误删）：目标在座 + plugin.json 存在 + manifest.id 与请求名一致才删；
 *  内置 `sunshinex` 拒删；非本 CLI 语义的目录（缺 manifest / id 不匹配）拒删。 */
export function removePlugin(pluginsDir: string, name: string): void {
  if (name === BUILTIN_PLUGIN_ID) {
    throw new PluginOperationError('INVALID', 'cli.skills.builtinPlugin', { name });
  }
  if (!isValidSkillId(name)) {
    throw new PluginOperationError('INVALID', 'cli.skills.invalidPluginIdShort', { name });
  }
  const target = path.join(pluginsDir, name);
  if (!fs.existsSync(target)) {
    throw new PluginOperationError('NOT_FOUND', 'cli.skills.pluginNotFound', { target });
  }
  const manifestId = readManifestId(target);
  if (manifestId === undefined) {
    throw new PluginOperationError('INVALID', 'cli.skills.removeNoManifest', { target });
  }
  if (manifestId !== name) {
    throw new PluginOperationError('INVALID', 'cli.skills.removeIdMismatch', { manifestId, name });
  }
  fs.rmSync(target, { recursive: true, force: true });
}

/** git 浅克隆到临时目录；返回克隆根（调用方负责清理），失败以含 stderr 摘要的错误抛出 */
function shallowClone(url: string): string {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-skills-'));
  const r = spawnSync('git', ['clone', '--depth', '1', url, dest], { encoding: 'utf8', windowsHide: true });
  if (r.error) {
    fs.rmSync(dest, { recursive: true, force: true });
    throw new PluginOperationError('INVALID', 'cli.skills.cloneFailed', { message: r.error.message });
  }
  if (r.status !== 0) {
    fs.rmSync(dest, { recursive: true, force: true });
    const detail = String(r.stderr ?? '').trim().split('\n').slice(-2).join(' ');
    // status 经 String() 保形（信号中止时为 null，模板插值语义逐字节不变）
    throw new PluginOperationError('INVALID', 'cli.skills.cloneFailedExit', { status: String(r.status), detail });
  }
  return dest;
}

/** JSON 失败出口：错误信封（词库 en 通道规范串，恒英文）走 stdout；人类面打印词库双语错误行到 stderr */
function failSkillsInstall(json: boolean, code: string, key: MessageKey, params?: Readonly<Record<string, string | number>>): void {
  const texts = keyTexts(key, params);
  if (json) emitError(code, texts.text, true);
  else console.error(texts.localized);
  process.exitCode = 1;
}

/** 捕获异常出口：结构化错误取英文 + code；未知异常按 INVALID 处理 */
function reportSkillsError(e: unknown, json: boolean): void {
  if (json) {
    if (e instanceof PluginOperationError) emitError(e.code, e.messageEn, true);
    else emitError('INVALID', e instanceof Error ? e.message : String(e), true);
    process.exitCode = 1;
    return;
  }
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}

/** 命令入口：skills install <来源> [--as <插件 id>] [--force] [--json]；插件/单体自动分流（B-P2,spec §9.3）——
 *  带 plugin.json 或多技能目录=插件模式整体落 plugins/<名>；源仅一技能=单体模式沿既有摊平拷全局
 *  技能根（逐字节不变）。人类输出走外观通道（词库双语）；--json 输出单对象信封（成功 {ok:true,...}，
 *  失败 {ok:false,code,error} 英文且不混人类 stdout），失败 exitCode=1 */
export async function runSkillsInstall(args: CliArgs): Promise<void> {
  const json = args.flags.json === true;
  if (args.positional[0] !== 'install') {
    failSkillsInstall(json, 'INVALID_ARG', 'cli.skills.installUsage');
    return;
  }
  const source = args.positional[1];
  if (!source) {
    failSkillsInstall(json, 'INVALID_ARG', 'cli.skills.missingSource');
    return;
  }
  const force = args.flags.force === true;
  const asFlag = typeof args.flags.as === 'string' ? args.flags.as : undefined;
  let sourceRoot: string;
  let cleanup: (() => void) | undefined;
  if (isGitUrl(source) || isOwnerRepoShorthand(source)) {
    const url = isGitUrl(source) ? source : `https://github.com/${source}.git`;
    if (!json) console.log(msg('cli.skills.cloning', { url }));
    try {
      sourceRoot = shallowClone(url);
    } catch (e) {
      reportSkillsError(e, json);
      return;
    }
    cleanup = () => fs.rmSync(sourceRoot, { recursive: true, force: true });
  } else {
    sourceRoot = path.resolve(source);
    if (!fs.statSync(sourceRoot, { throwIfNoEntry: false })?.isDirectory()) {
      failSkillsInstall(json, 'NOT_FOUND', 'cli.skills.sourceNotFound', { sourceRoot });
      return;
    }
  }
  try {
    const manifestId = readManifestId(sourceRoot);
    const { dirs, layout } = locateSkillDirs(sourceRoot);
    const skillCount = dirs.length > 0 ? countLocatedSkills(sourceRoot, dirs, layout) : 0;
    if (dirs.length === 0 && manifestId === undefined) {
      // 零参数渲染：{id} 为字面模式记号（提示任意技能 id 形态），interpolate 未命中即原样显示
      failSkillsInstall(json, 'NOT_FOUND', 'cli.skills.noSkillsFound');
      return;
    }
    // B-P2 插件/单体分流：带 manifest 或多技能=插件；单体（无 manifest 且恰一技能）沿既有摊平行为
    if (manifestId !== undefined || skillCount > 1) {
      let name: string;
      try {
        name = resolvePluginName(source, sourceRoot, manifestId, asFlag);
      } catch (e) {
        reportSkillsError(e, json);
        return;
      }
      const pluginsDir = path.join(userConfigDir(), 'plugins');
      let result: { dir: string; skills: string[] };
      try {
        result = installPlugin(sourceRoot, pluginsDir, name, force);
      } catch (e) {
        reportSkillsError(e, json);
        return;
      }
      if (json) {
        if (result.skills.length === 0) {
          failSkillsInstall(true, 'INVALID', 'cli.skills.pluginNoSkills');
          return;
        }
        emitJson({ ok: true, mode: 'plugin', id: name, targetDir: result.dir, skills: result.skills });
        return;
      }
      console.log(msg('cli.skills.pluginInstalled', { name, dir: result.dir }));
      // 技能清单连接符语言相关（en ', ' / zh '、'），词库单键单参数集无法逐字承载双形态——本位点暂留迁移期
      // 双语兼容桥，待词库支持语言相关参数渲染后迁入词库（sweep 计数保留 1）
      console.log(t(
        `skills (${result.skills.length}): ${result.skills.join(', ')} — usable as /${name}:<id> (plugin-id prefix; disable via GUI plugins panel or plugins CLI)`,
        `技能 ${result.skills.length} 个：${result.skills.join('、')}——以 /${name}:<id> 使用（插件 id 前缀；可在 GUI 插件面板或 plugins CLI 停用）`,
      ));
      if (result.skills.length === 0) process.exitCode = 1;
      return;
    }
    const target = userSkillsDir();
    if (!json) console.log(msg('cli.skills.layoutTarget', { layout, target }));
    const total: InstallOutcome = { installed: [], skipped: [] };
    for (const dir of dirs) {
      const r = installSkillsFromDir(dir, target, force);
      total.installed.push(...r.installed);
      total.skipped.push(...r.skipped);
    }
    if (total.installed.length === 0 && total.skipped.length === 0) {
      if (json) {
        failSkillsInstall(json, 'INVALID', 'cli.skills.noInstallable');
        return;
      }
    }
    if (json) {
      emitJson({ ok: true, mode: 'skills', layout, targetDir: target, installed: total.installed, skipped: total.skipped });
      return;
    }
    for (const id of total.installed) console.log(msg('cli.skills.installed', { id }));
    for (const id of total.skipped) console.log(msg('cli.skills.skipped', { id }));
    console.log(msg('cli.skills.done', { installed: total.installed.length, skipped: total.skipped.length }));
    if (total.installed.length === 0 && total.skipped.length === 0) process.exitCode = 1;
  } finally {
    cleanup?.();
  }
}
