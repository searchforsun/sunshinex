import * as fs from 'fs';
import * as path from 'path';
import { SkillManifest } from '../types';
import { Result, ok, fail } from '../result';
import { projectsRoot, resolveDataDir, userSkillsDir } from '../config/data-dir';
import { homeDir } from '../config/env';
import { loadEffectivePlugins } from '../config/plugins';
import { isRemoteRoot } from '../config/root-scheme';
import { FRONTMATTER_RE, parseFrontmatterFields } from '../frontmatter';
import type { FrontmatterValue } from '../frontmatter';

/** 解析 skill.md 的 frontmatter（支持 YAML 折叠块 `description: >-` 与缩进嵌套元数据；
 *  params 兼容空格分隔串/列表/缩进映射键；全量字段保留在 metadata 供 GUI 展示） */
export function parseSkillFrontmatter(md: string): Omit<SkillManifest, 'id'> {
  const fields = parseFrontmatterFields(md);
  const strOf = (v: FrontmatterValue | undefined): string => (typeof v === 'string' ? v : '');
  const name = strOf(fields.name);
  const description = strOf(fields.description);
  const version = strOf(fields.version) || '0.1.0';
  const rawParams = fields.params;
  const params = typeof rawParams === 'string'
    ? rawParams.split(/\s+/).filter((p) => p.length > 0)
    : Array.isArray(rawParams)
      ? rawParams.map((p) => (typeof p === 'string' ? p : JSON.stringify(p)))
      : rawParams !== undefined && typeof rawParams === 'object'
        ? Object.keys(rawParams)
        : undefined;
  const metadata: Record<string, FrontmatterValue> = { ...fields };
  return {
    name,
    description,
    version,
    ...(params !== undefined && params.length > 0 && { params }),
    ...(fields.kind === 'prompt' && { kind: 'prompt' as const }),
    ...(Object.keys(metadata).length > 0 && { metadata }),
  };
}

/** 学习技能目录（LearnedSkillStore 写入面与双根合并共用的唯一定位）：落全局数据目录 ~/.sunshinex/projects/<工作区>/data/skills（HOME 不可写回退项目 .data） */
export function learnedSkillsDir(root: string): string {
  return path.join(resolveDataDir(root), 'skills');
}

/** 项目技能根清单（升序=优先级升序，右遮左；.sunshinex 原生恒最高）：项目技能装载
 *  {root}/<根>/skills/{id}/SKILL.md（标准形态）——.cursor/.codex/.claude/.agents 四兼容根 + .sunshinex
 *  原生根；同 id 跨根就近遮蔽（.sunshinex 胜出，被遮蔽者静默让位）。装载/解析/清单/watch 四面
 *  一律经本单点派生目录，防根清单漂移 */
export const PROJECT_SKILL_ROOTS_ASC = ['.cursor', '.codex', '.claude', '.agents', '.sunshinex'] as const;

/** 全局兼容技能根清单（升序=优先级升序，.agents 最高）：HOME 下四兼容根 ~/.cursor/.codex/.claude/
 *  .agents 的 skills/（「skills 加载兼容 ~/.agents/skills ~/.claude/skills
 *  ~/.codex/skills ~/.cursor/skills」）——与项目五根同形；原生 userSkillsDir()（~/.sunshinex/skills,
 *  含 SUNSHINEX_USER_SKILLS_DIR 覆盖）恒在本段最高。装载/清单/watch 三面共此单点 */
export const USER_SKILL_ROOTS_ASC = ['.cursor', '.codex', '.claude', '.agents'] as const;

/** 用户段目录（优先级降序单点）：原生根恒首位 + HOME 兼容根逆序（.agents>.claude>.codex>.cursor） */
function userSkillDirs(): string[] {
  return [userSkillsDir(), ...USER_SKILL_ROOTS_ASC.map((dot) => path.join(homeDir(), dot, 'skills')).reverse()];
}

/** 项目技能目录（升序）。Task 8 远程降级(spec §7「显式降级」,报告同记):远程 root 下五根是
 *  **远端机**目录——本地 path.join(`ssh://…`) 产杂交串再 existsSync 是垃圾本地探测(spec §3 禁
 *  本地 path API;现状核证:杂交串探测 existsSync 恒 false 本就静默空),显式早退空清单+头注登记。
 *  user 根(HOME/覆盖)与 learned 根(本地数据目录 resolveDataDir 对远程 root 的归约)不受影响。 */
function projectSkillDirs(root: string): string[] {
  if (isRemoteRoot(root)) return []; // 远程形态不装项目五根(user/learned 照常,见头注)
  return PROJECT_SKILL_ROOTS_ASC.map((dot) => path.join(root, dot, 'skills'));
}

/** 技能条目目录内实际文件名（SKILL.md 优先、skill.md 兜底）：装载/解析/点击定位/视图/安装共用 */
export function skillFileAt(skillDir: string): string | undefined {
  return ['SKILL.md', 'skill.md'].map((f) => path.join(skillDir, f)).find((f) => fs.existsSync(f));
}

/** 技能文件名查找单点（SKILL.md 标准名优先、skill.md 兜底）：装载与解析共用，防两处漂移。
 *  兜底理由——Windows/macOS 文件系统本不区分大小写（两者同一文件），Linux 显式补齐才保三平台装载结果一致。
 *  导出面：GUI 学习技能页「原样展示正文」按此定位读原文件 */
export function skillFileIn(dir: string, id: string): string | undefined {
  return skillFileAt(path.join(dir, id));
}

/** 技能 id 格式规范（程序校验单点）：`^[a-z0-9]+(-[a-z0-9]+)*$`——ASCII 小写字母数字、连字符分段、
 *  不以连字符开头/结尾、无连续连字符。装载面（非规范目录跳过）与 resolve 面（非规范 id 即拒）共用，
 *  防中文/大写/畸形 id 目录进入清单与出牌面 */
const SKILL_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function isValidSkillId(id: string): boolean {
  return SKILL_ID_PATTERN.test(id);
}

/** 技能引用解析（插件技能）：全名 `<插件id>:<leaf>` → {pluginId, leaf}；裸名 `<leaf>` →
 *  {leaf}（pluginId 缺席 = 裸名别名通道）。词形校验：两段各自过 SKILL_ID_PATTERN（冒号仅作切分符，
 *  不入 id 字符集）；非法词形返回 null（调用方落 SKILL_NOT_FOUND）。 */
export function parseSkillRef(id: string): { pluginId?: string; leaf: string } | null {
  const idx = id.indexOf(':');
  if (idx < 0) return SKILL_ID_PATTERN.test(id) ? { leaf: id } : null;
  const pluginId = id.slice(0, idx);
  const leaf = id.slice(idx + 1);
  if (!SKILL_ID_PATTERN.test(pluginId) || !SKILL_ID_PATTERN.test(leaf)) return null;
  return { pluginId, leaf };
}

/** 扫描单根目录下 {id}/SKILL.md（文件名口径见 skillFileIn）。
 *  pluginId 在场 = 插件技能根：条目 id 装载为 `<pluginId>:<目录id>` */
function loadSkillsFrom(dir: string, pluginId?: string): SkillManifest[] {
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return []; // 枚举瞬间目录不可读（并发移除等）：本根视为空，其余根照常装载
  }
  const out: SkillManifest[] = [];
  for (const d of entries) {
    if (!d.isDirectory()) continue;
    if (!isValidSkillId(d.name)) continue; // id 格式程序校验：非规范目录（中文/大写/畸形连字符）跳过不装载
    const named = skillFileIn(dir, d.name);
    if (named === undefined) continue;
    try {
      const meta = parseSkillFrontmatter(fs.readFileSync(named, 'utf8'));
      const id = pluginId !== undefined ? `${pluginId}:${d.name}` : d.name;
      out.push({ id, sourceRoot: path.join(dir, d.name), ...meta } as SkillManifest);
    } catch {
      // 单条目不可读（枚举与读取之间被移除 / 目录占位 / 权限）逐条跳过，不拖垮整次扫描：
      // 技能清单是装配面的尽力而为视图，一条坏条目不得阻断会话装配
      //（历史事故：共享数据目录下并发移除致 captureBaselines 抛 ENOENT，整场 /init 崩）
    }
  }
  return out;
}

/** 插件 skills 目录收集单点（装载入口一次调用）：启用且平台可用的插件，把 manifest.skills（相对插件根）
 *  解析为绝对目录，作为最低优先级根并入装载链。尽力而为口径：loadEffectivePlugins 的 warnings 不入技能链
 *  （技能装载静默容忍，沿装配面既有口径），目录不存在/为空由 loadSkillsFrom 容错跳过 */
/** 插件技能贡献：插件 skills 相对目录解析为 `{dir, pluginId}` 二元组——
 *  dir=物理技能根（链尾参与装载），pluginId=插件 manifest id（技能全名 `<pluginId>:<目录id>` 的前缀） */
export interface PluginSkillDir { dir: string; pluginId: string }

/** 全部插件技能根（含停用插件——视图启用态列消费） */
export function allPluginSkills(root: string | undefined, builtinRoot?: string): PluginSkillDir[] {
  return loadEffectivePlugins(root, builtinRoot !== undefined ? { builtinRoot } : {}).plugins
    .flatMap((p) => (p.manifest.skills ?? []).map((rel) => ({ dir: path.join(p.dir, rel), pluginId: p.manifest.id })));
}

/** 启用且平台可用的插件技能根（装载链尾参与消费） */
export function pluginSkills(root: string | undefined, builtinRoot?: string): PluginSkillDir[] {
  return loadEffectivePlugins(root, builtinRoot !== undefined ? { builtinRoot } : {}).plugins
    .filter((p) => p.enabled && p.platformSupported)
    .flatMap((p) => (p.manifest.skills ?? []).map((rel) => ({ dir: path.join(p.dir, rel), pluginId: p.manifest.id })));
}

/** 插件技能叶子目录（装载链 sourceRoot 同源单点）：manifest 指向容器目录（如 skills/），
 *  链上 sourceRoot = 容器/叶目录——叶子展开即停用槽（按叶子精确命中）与测试隔离面的消费形态；
 *  容器不存在/为空由容错跳过（沿 loadSkillsFrom 尽力而为口径） */
export function pluginSkillLeafDirs(root: string | undefined, builtinRoot?: string): string[] {
  return pluginSkills(root, builtinRoot).flatMap((t) =>
    fs.existsSync(t.dir)
      ? fs.readdirSync(t.dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(t.dir, e.name))
      : [],
  );
}

/** 链目录 → 插件 id 映射（归一化键，与 disabledSkillDirs 同款 win32 小写口径；扁平根不在映射=undefined） */
function pluginIdOfSkillDir(root: string | undefined, builtinRoot?: string): (dir: string) => string | undefined {
  const map = new Map(pluginSkills(root, builtinRoot).map((t) => [normSkillDir(t.dir), t.pluginId] as const));
  return (dir) => map.get(normSkillDir(dir));
}

/** 停用技能目录判定(「技能卡片项目标签换加载开关,默认开启」+「项目名无法
 *  区分,需要绝对路径」):settings `disabledSkills` 语义键 → SUNSHINEX_DISABLED_SKILLS 槽,值为逗号
 *  分隔的技能目录**绝对路径**(id 跨项目/跨来源撞名,路径才是唯一落点;Windows 路径含空格合法,
 *  故只按逗号切分)。每次装载现读 env——PUT /settings 链重载改槽,惰性装载立即可见 */
function disabledSkillDirs(): ReadonlySet<string> {
  const raw = process.env.SUNSHINEX_DISABLED_SKILLS ?? '';
  const out = new Set<string>();
  for (const tok of raw.split(',')) {
    const p = tok.trim();
    if (p !== '') out.add(normSkillDir(p));
  }
  return out;
}

/** 停用判定的路径归一:resolve 收敛相对/别名;win32 小写(NTFS 大小写不敏感,settings 手写路径与
 *  daemon 解析路径大小写常不一致) */
function normSkillDir(p: string): string {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

/** 单条技能目录是否被停用(装载过滤/视图标注共用判定单点;undefined=无路径行=不停用) */
export function isSkillDisabled(sourceDir: string | undefined): boolean {
  return sourceDir !== undefined && disabledSkillDirs().has(normSkillDir(sourceDir));
}

/** 装载/解析优先级链（降序）：项目五根（.sunshinex > .agents > .claude > .codex > .cursor）→ 全局根 → 学习根
 *  → 插件 skills 根（最低优先级，启用且平台可用的插件贡献，装载入口经 pluginSkills 注入）。
 *  插件根尾参为可选保持纯函数可测（测试钉目录免真写插件根）；不传时与既有链逐位一致 */
export function priorityChain(root: string, pluginSkillDirs: string[] = []): string[] {
  return [...projectSkillDirs(root)].reverse().concat(userSkillDirs(), [learnedSkillsDir(root)], pluginSkillDirs);
}

/** 多根链装载单点（R6 同族收敛）：按入参目录序（=优先级降序）装载，id 撞名就近遮蔽（先装者留、
 *  后到同名跳过，被遮蔽者静默让位不抛）——loadSkills 全链与 loadSkillsGrouped 各组段共用，
 *  防两处去重口径漂移。pluginIdOf：链目录 → 插件 id，命中目录的条目 id 装载为
 *  `<pluginId>:<目录id>`（同全名仍就近遮蔽；不同插件同目录名全名天然不同=共载） */
function loadSkillsChain(dirs: string[], pluginIdOf?: (dir: string) => string | undefined): SkillManifest[] {
  const out: SkillManifest[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    for (const s of loadSkillsFrom(dir, pluginIdOf?.(dir))) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
    }
  }
  return out;
}

/** 技能清单（规格 v2）：按优先级链降序装载，id 撞名就近遮蔽（被遮蔽者静默让位不抛）；
 *  链尾并入插件 skills 根（最低优先级，启用且平台可用才并入） */
/** 测试/嵌入隔离口（可选）：builtinRoot 显式传入即重定向内置插件根（测试钉不存在目录 = 隔离内置
 *  插件贡献，user/learned/project 面不受影响）；缺省 undefined = REPO 候选根既有行为逐位一致 */
export interface SkillsLoadOpts {
  builtinRoot?: string;
}

export function loadSkills(root: string, opts?: SkillsLoadOpts): SkillManifest[] {
  // 停用过滤(加载开关):被停用目录的技能不进装配面(工具清单/上下文技能索引/漂移检测
  // 全走本单点);视图面 loadSkillsGrouped/listSkills 不滤——设置页开关要能看见关态拨回来
  return loadSkillsChain(priorityChain(root, pluginSkills(root, opts?.builtinRoot).map((t) => t.dir)), pluginIdOfSkillDir(root, opts?.builtinRoot)).filter((m) => !isSkillDisabled(m.sourceRoot));
}

/** 装载链上被停用的技能 id(漂移检测区分「停用」与「移除」:停用技能文件仍在,只是开关关闭) */
export function disabledSkillIds(root: string, opts?: SkillsLoadOpts): ReadonlySet<string> {
  const pluginIdOf = pluginIdOfSkillDir(root, opts?.builtinRoot);
  return new Set(loadSkillsChain(priorityChain(root, pluginSkills(root, opts?.builtinRoot).map((t) => t.dir)), pluginIdOf).filter((m) => isSkillDisabled(m.sourceRoot)).map((m) => m.id));
}

/** 技能来源段（点击解析回执用；与 priorityChain 三段 + 插件尾段同口径） */
export type SkillSource = 'project' | 'user' | 'learned' | 'plugin';

type EffectiveSkillResolution =
  | { state: 'effective'; id: string; file: string; sourceDir: string; source: SkillSource }
  | { state: 'disabled'; id: string; sourceDir: string; source: SkillSource }
  | { state: 'missing'; id: string };

function isUnder(dir: string, base: string): boolean {
  const rel = path.relative(base, dir);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function skillSourceOf(sourceDir: string, root: string): SkillSource {
  if (projectSkillDirs(root).some((d) => isUnder(sourceDir, d))) return 'project';
  if (userSkillDirs().some((d) => isUnder(sourceDir, d))) return 'user';
  if (isUnder(sourceDir, learnedSkillsDir(root))) return 'learned';
  return 'plugin';
}

/** 点击定位单点（「保证定位到当前真正生效的文件，可能存在多个重名技能」）：
 *  与装配面 loadSkills **同一优先级链/遮蔽/停用口径**——沿链取第一个同 id 条目（它就是遮蔽胜者），
 *  胜者被停用 → disabled（不再向下找同名兜底，与 loadSkills 先遮蔽后过滤一致）；否则返回该条目
 *  目录内实际命中的 SKILL.md/skill.md 绝对路径。id 非法（扁平与 `<插件id>:<leaf>` 引用形之外）/链上
 *  无条目 = missing（插件技能以全名 `<pluginId>:<leaf>` 定位）。 */
export function resolveEffectiveSkill(root: string, id: string, opts?: SkillsLoadOpts): EffectiveSkillResolution {
  const pluginIdOf = pluginIdOfSkillDir(root, opts?.builtinRoot);
  const dirs = priorityChain(root, pluginSkills(root, opts?.builtinRoot).map((t) => t.dir));
  const winner = loadSkillsChain(dirs, pluginIdOf).find((m) => m.id === id);
  if (winner === undefined) return { state: 'missing', id };
  if (winner?.sourceRoot === undefined) return { state: 'missing', id };
  const source = skillSourceOf(winner.sourceRoot, root);
  if (isSkillDisabled(winner.sourceRoot)) return { state: 'disabled', id, sourceDir: winner.sourceRoot, source };
  const file = skillFileAt(winner.sourceRoot);
  if (file === undefined) return { state: 'missing', id };
  return { state: 'effective', id, file, sourceDir: winner.sourceRoot, source };
}

/** 技能三源分组（G8c T6 /settings/skills 数据源）：source 三段对齐装载优先级链的三个语义级——
 *  project（项目五根 .sunshinex/.agents/.claude/.codex/.cursor 合并一组）/ user（全局用户根）/ learned（工作区学习根）。组内去重沿装载序
 *  （同 loadSkills 语义）；跨组**不去重**——分组是展示面，多源同名 id 两组各在（GUI 可标注遮蔽关系） */
export interface SkillsGroup {
  source: 'project' | 'user' | 'learned' | 'plugin';
  /** 项目归属显示名(设置·技能页项目筛选面;scope=all 跨项目枚举时携带——project 组=当前项目,
   *  learned 组=沉淀时项目;user 组无归属不载) */
  project?: string;
  skills: Array<{ id: string; name?: string; description?: string; createdMs?: number; /** 原样正文(learned 组专附:SKILL.md/skill.md 原文件全文,GUI 展开行直读) */ body?: string; /** 落盘目录绝对路径(加载开关落点键:id 跨源撞名,路径唯一) */ sourceDir?: string }>;
}

/** 分组行投影：id 恒在，name/description 空串不透出（无 frontmatter 的技能行只含 id） */
function skillRow(m: SkillManifest): { id: string; name?: string; description?: string; sourceDir?: string } {
  return {
    id: m.id,
    // 落盘目录绝对路径(加载开关落点键:GUI 卡片开关据此读写);清单缺路径行(理论不达)不落键
    ...(m.sourceRoot !== undefined ? { sourceDir: m.sourceRoot } : {}),
    ...(m.name.length > 0 ? { name: m.name } : {}),
    ...(m.description.length > 0 ? { description: m.description } : {}),
  };
}

/** 条目目录创建时刻（学习技能页「显示创建时间」）：birthtime 优先（win32 落盘可靠），
 *  回退 mtime（跨平台拷贝丢出生时间）；stat 失败/无意义值 = 不透出（GUI 缺省不列） */
function createdMsOf(dir: string, id: string): { createdMs?: number } {
  try {
    const st = fs.statSync(path.join(dir, id));
    const ms = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;
    return Number.isFinite(ms) && ms > 0 ? { createdMs: ms } : {};
  } catch {
    return {};
  }
}

/** 学习技能删除（GUI/TUI 删除面单点后端）：只作用于 learnedSkillsDir(root) 学习根
 *  （学习沉淀=机器产物可删;project/user 技能=用户资产,目录物理上不在学习根=天然不可达）。
 *  id 过 isValidSkillId 规范校验（防路径逃逸）;'unknown'=目录不存在/校验拒/清理失败（幂等安全） */
export function removeLearnedSkill(root: string, id: string): 'ok' | 'unknown' {
  if (!isValidSkillId(id)) return 'unknown';
  const dir = path.join(learnedSkillsDir(root), id);
  if (!fs.existsSync(dir)) return 'unknown'; // 学习根无此 id(含已删幂等)——rmSync force 对缺路径静默成功,须显式判
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    return 'unknown';
  }
  return fs.existsSync(dir) ? 'unknown' : 'ok';
}

/** 三源分组装载（G8c T6）：project 段=projectSkillDirs(root) 逆转序（.sunshinex > .agents > .claude > .codex > .cursor）合并一组；
 *  user 段=userSkillsDir()（全局，root 无关）；learned 段=learnedSkillsDir(root)（工作区锚定）+
 *  createdMs（学习技能页创建时间列） */
export function loadSkillsGrouped(root: string, opts?: SkillsLoadOpts): SkillsGroup[] {
  return [
    { source: 'project', skills: loadSkillsChain(projectSkillDirs(root).reverse()).map(skillRow) },
    { source: 'user', skills: loadSkillsChain(userSkillDirs()).map(skillRow) },
    {
      source: 'learned',
      skills: loadSkillsChain([learnedSkillsDir(root)]).map(skillRow).map((r) => ({ ...r, ...createdMsOf(learnedSkillsDir(root), r.id) })),
    },
    ...pluginSkillGroups(root, opts?.builtinRoot),
  ];
}

/** 插件技能分组（设置页按插件分组数据源）：一插件一组（插件 id 落 project 槽——GUI 组头直渲染），
 *  组内沿装载链（全名 id 撞名就近遮蔽同款）；空组滤除。root 随 loadEffectivePlugins 传导项目级
 *  插件设置（缺席=纯全局链） */
function pluginSkillGroups(root: string | undefined, builtinRoot?: string): SkillsGroup[] {
  const pluginIdOf = pluginIdOfSkillDir(root, builtinRoot);
  const dirs = pluginSkills(root, builtinRoot).map((t) => t.dir);
  const bySpace = new Map<string, string[]>();
  for (const dir of dirs) {
    const sp = pluginIdOf(dir);
    if (sp === undefined) continue;
    const list = bySpace.get(sp);
    if (list !== undefined) list.push(dir);
    else bySpace.set(sp, [dir]);
  }
  return [...bySpace.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([pluginId, dirs]) => ({ source: 'plugin' as const, project: pluginId, skills: loadSkillsChain(dirs, pluginIdOf).map(skillRow) }))
    .filter((g) => g.skills.length > 0);
}

/** 跨项目技能全量分组（设置·技能页「项目筛选」数据面）：枚举 projectsRoot 下全部注册项目域，
 *  逐域产出 project 组（该域根的五根合并，归属=basename(workspace.json.root)）与 learned 组
 *  （域内 data/skills，归属同上；历史档缺根 → 仅 learned、归属回退 slug）。root 入参 = 当前
 *  项目锚：其 project 组置首（归属=basename(root)，未注册项目亦覆盖），域枚举跳过其 project 组
 *  防重复；装载走同款 loadSkillsChain，空组滤除。设置页 root 可能为空（欢迎页入口）——本枚举
 *  不依赖 root，跨项目可见性由此全面承担 */
export function loadCrossProjectSkillGroups(root?: string, opts?: SkillsLoadOpts): SkillsGroup[] {
  const base = projectsRoot();
  let domains: string[] = [];
  try {
    domains = fs.readdirSync(base).filter((s) => fs.existsSync(path.join(base, s, 'data')));
  } catch {
    // projects 根不存在/不可读 = 无学习级技能组——空组是合法确定态（学习沉淀未启用），非错误
    return pluginSkillGroups(root, opts?.builtinRoot); // 插件组与域枚举无关，照常出
  }
  const out: SkillsGroup[] = [];
  if (root !== undefined) {
    for (const g of loadSkillsGrouped(root, opts)) {
      if (g.source === 'project' && g.skills.length > 0) out.push({ ...g, project: path.basename(root) });
    }
  }
  const seenRoots = new Set<string>(root !== undefined ? [path.resolve(root).toLowerCase()] : []);
  for (const slug of domains) {
    const domain = path.join(base, slug);
    let domRoot: string | undefined;
    try {
      const reg = JSON.parse(fs.readFileSync(path.join(domain, 'data', 'workspace.json'), 'utf8')) as { root?: unknown };
      if (typeof reg?.root === 'string' && reg.root.length > 0) domRoot = reg.root;
    } catch {
      /* 历史档无 workspace.json → slug 兜底(仅 learned) */
    }
    if (domRoot !== undefined) {
      const key = path.resolve(domRoot).toLowerCase();
      if (!seenRoots.has(key)) {
        seenRoots.add(key);
        for (const g of loadSkillsGrouped(domRoot, opts)) {
          if (g.source === 'project' && g.skills.length > 0) out.push({ ...g, project: path.basename(domRoot) });
        }
      }
    }
    const learnedDir = path.join(domain, 'data', 'skills');
    const learned = loadSkillsChain([learnedDir]).map(skillRow).map((r) => ({ ...r, ...createdMsOf(learnedDir, r.id) }));
    if (learned.length > 0) {
      out.push({ source: 'learned', project: domRoot !== undefined ? path.basename(domRoot) : slug, skills: learned });
    }
  }
  return [...out, ...pluginSkillGroups(root, opts?.builtinRoot)]; // 插件组尾随一份（全局资产，不随域枚举展开）
}

/** 仅 user 组（G8c T6 daemon 裁定）：无项目上下文（root 缺省）时的分组面——全局用户根链
 *  （原生 userSkillsDir + HOME 四兼容根）与装载面 user 段同口径；project/learned 两段均 root 锚定，
 *  缺席即不出（空组不占位） */
export function loadUserSkillsGroup(): SkillsGroup {
  return { source: 'user', skills: loadSkillsChain(userSkillDirs()).map(skillRow) };
}

/** 无 root 全局面分组：全局用户根 + 全局启用的插件技能（插件是全局资产，root 缺省按全局插件配置
 *  装载）；project/learned 锚定 root 不出。群聊/全局设置视图等无项目上下文面共用 */
export function loadGlobalSkillGroups(root?: string, opts?: SkillsLoadOpts): SkillsGroup[] {
  return [loadUserSkillsGroup(), ...pluginSkillGroups(root, opts?.builtinRoot)];
}

/** 技能清单格式化（对标 Claude Code 常驻技能清单）：每技能一行 `- name: description`，按 name 码点字典序排序（locale 无关，跨环境逐字节稳定——前置段冻结先例）；description 截 128 加省略号控预算；空清单返回 null（零条目零注入开销） */
export function formatSkillsIndex(manifests: SkillManifest[]): string | null {
  if (manifests.length === 0) return null;
  const sorted = [...manifests].sort((a, b) =>
    a.name === b.name ? (a.id < b.id ? -1 : 1) : a.name < b.name ? -1 : 1,
  );
  return sorted
    .map((m) => {
      // 描述压成单行（块标量可能带换行）：清单每条恒一行，防模型索引断行
      const flat = m.description.replace(/\s+/g, ' ').trim();
      const desc = flat.length > 128 ? `${flat.slice(0, 128)}…` : flat;
      return `- ${m.name} (id: ${m.id}): ${desc}`;
    })
    .join('\n');
}

/** 技能回执头行单点（skill 工具回执 / /skill 链注入两方同源，防格式漂移）：
 *  首行与既有格式逐字节一致（会话去重判据依赖 `(id=x v=` 前缀）；sourceRoot 在位补 Directory，
 *  sourceFile 在位补实际文件路径（SKILL.md/skill.md 大小写以磁盘为准，供 GUI 点击定位），
 *  description 在位补 Description 元数据行（展开面/预览元数据展示同源） */
export function skillHeader(m: SkillManifest, sourceFile?: string): string {
  const lines = [`[Skill] ${m.name} (id=${m.id} v=${m.version})`];
  const desc = m.description !== undefined ? m.description.replace(/\s+/g, ' ').trim() : '';
  if (desc !== '') lines.push(`Description: ${desc}`);
  if (m.sourceRoot !== undefined) lines.push(`Directory: ${m.sourceRoot}`);
  if (sourceFile !== undefined) lines.push(`File: ${sourceFile}`);
  // 全量元数据（name/description/version 已上行头，其余字段含 kind/params/自定义键编码一行）
  if (m.metadata !== undefined) {
    const extra: Record<string, FrontmatterValue> = {};
    for (const [k, v] of Object.entries(m.metadata)) {
      if (k === 'name' || k === 'description' || k === 'version') continue;
      extra[k] = v;
    }
    if (Object.keys(extra).length > 0) lines.push(`Metadata: ${JSON.stringify(extra)}`);
  }
  return lines.join('\n');
}

/** 技能门面：装配根暴露 list/get/resolve 三能力（Harness.skills；skill 工具接缝消费） */
export interface SkillsFacade {
  list(): SkillManifest[];
  get(id: string): SkillManifest | undefined;
  resolve(id: string, params?: Record<string, string>): Result<ResolvedSkill>;
  /** 学习技能条数（双根合并视角被遮蔽的也计入；无 .data/skills 目录返回 0） */
  learnedCount(): number;
}

export function createSkillsFacade(root: string, opts?: SkillsLoadOpts): SkillsFacade {
  const learnedDir = learnedSkillsDir(root);
  const pluginIdOf = pluginIdOfSkillDir(root, opts?.builtinRoot);
  const chain = priorityChain(root, pluginSkills(root, opts?.builtinRoot).map((t) => t.dir));
  return {
    list: () => loadSkills(root, opts),
    get: (id) => loadSkills(root, opts).find((s) => s.id === id),
    resolve: (id, params) => {
      // 引用两形：全名 `<pluginId>:<leaf>` 只在该插件内解析；裸名 `<leaf>` 沿链解析——扁平根
      // 精确命中恒优先（链序天然承载），插件根作裸名别名候选**全量收集**（多插件撞名不遮蔽
      // → INVALID_ARG 列全名清单，ZCode 同款逃生指引）。
      // 停用目录(加载开关)按未注册处理——开关关掉的技能不可出牌,照常下探下一根
      const ref = parseSkillRef(id);
      if (ref === null) return fail('SKILL_NOT_FOUND', `SKILL_NOT_FOUND: skill not registered: ${id}`);
      const disabled = disabledSkillDirs();
      const physical = (dir: string): string => path.join(dir, ref.leaf);
      if (ref.pluginId !== undefined) {
        // 全名：只在该插件的技能根内沿链解析（命中或缺参即止——SKILL_PARAM_MISSING 就近不回退）
        let result: Result<ResolvedSkill> | null = null;
        for (const dir of chain) {
          if (pluginIdOf(dir) !== ref.pluginId) continue;
          if (disabled.has(normSkillDir(physical(dir)))) continue;
          result = resolveSkill(dir, ref.leaf, params);
          if (result.ok || result.error.code !== 'SKILL_NOT_FOUND') break;
        }
        if (result === null) return fail('SKILL_NOT_FOUND', `SKILL_NOT_FOUND: skill not registered: ${id}`);
        return result;
      }
      // 裸名：扁平根精确解析（既有语义），插件根收集别名候选
      const aliasDirs: string[] = [];
      for (const dir of chain) {
        if (disabled.has(normSkillDir(physical(dir)))) continue;
        if (pluginIdOf(dir) !== undefined) {
          if (skillFileIn(dir, ref.leaf) !== undefined) aliasDirs.push(dir);
          continue;
        }
        const result = resolveSkill(dir, ref.leaf, params);
        if (result.ok || result.error.code !== 'SKILL_NOT_FOUND') return result;
      }
      // 裸名别名兑付：唯一候选 → 解析；多插件撞名 → INVALID_ARG 带全名清单（前缀均为插件 id）
      if (aliasDirs.length === 1) return resolveSkill(aliasDirs[0]!, ref.leaf, params);
      if (aliasDirs.length >= 2) {
        const fullNames = aliasDirs.map((dir) => `${pluginIdOf(dir)}:${ref.leaf}`).join(', ');
        return fail('INVALID_ARG', `skill id "${ref.leaf}" is ambiguous across plugins: ${fullNames} — retry with the fully qualified id`);
      }
      // 链已含学习根；至此扁平根/学习根/插件别名均无命中（含停用跳过）→ 未注册
      return fail('SKILL_NOT_FOUND', `SKILL_NOT_FOUND: skill not registered: ${id}`);
    },
    learnedCount: () => loadSkillsFrom(learnedDir).length,
  };
}

/** 解析后的技能：清单 + 占位符已替换的正文（供 Loop 首帧注入） */
interface ResolvedSkill {
  manifest: SkillManifest;
  body: string;
  /** 实际命中的 SKILL.md/skill.md 绝对路径（大小写以磁盘为准，供 GUI 跳转文件页签） */
  file: string;
}

const PLACEHOLDER = /\{\{(\w+)\}\}/g;

/**
 * 技能解析三态：未注册 id → SKILL_NOT_FOUND；manifest.params 白名单内形参缺失 → SKILL_PARAM_MISSING（报缺失名）；
 * 命中 → 仅白名单内形参被替换（白名单外 {{x}} 原样保留，多余实参被过滤），返回参数化正文
 */
export function resolveSkill(skillsDir: string, id: string, params?: Record<string, string>): Result<ResolvedSkill> {
  if (!isValidSkillId(id)) return fail('SKILL_NOT_FOUND', `SKILL_NOT_FOUND: skill not registered: ${id}`);
  const file = skillFileIn(skillsDir, id);
  if (file === undefined) return fail('SKILL_NOT_FOUND', `SKILL_NOT_FOUND: skill not registered: ${id}`);

  let md: string;
  try {
    md = fs.readFileSync(file, 'utf8');
  } catch {
    // 命中条目在探测与读取之间不可用（并发移除等）：按未注册处理，让回退链照常下探下一根，
    // 而不是把读取异常抛给调用方（resolve 契约：仅 SKILL_NOT_FOUND 回退、其余即止）
    return fail('SKILL_NOT_FOUND', `SKILL_NOT_FOUND: skill not registered: ${id}`);
  }
  const manifest: SkillManifest = { id, sourceRoot: path.join(skillsDir, id), ...parseSkillFrontmatter(md) };
  const body = md.replace(FRONTMATTER_RE, '').trim();

  const provided = params ?? {};
  const missing = (manifest.params ?? []).filter((p) => !(p in provided));
  if (missing.length > 0) return fail('SKILL_PARAM_MISSING', `SKILL_PARAM_MISSING: skill ${id} missing params: ${missing.join(', ')}`);

  const whitelist = manifest.params ?? [];
  const resolved = body.replace(PLACEHOLDER, (raw, name: string) => (whitelist.includes(name) ? provided[name] : raw));
  return ok({ manifest, body: resolved, file });
}
