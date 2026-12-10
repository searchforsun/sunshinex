import * as fs from 'fs';
import * as path from 'path';
import { SkillManifest } from '../types';
import { Result, ok, fail } from '../result';
import { projectsRoot, resolveDataDir, userSkillsDir } from '../config/data-dir';
import { homeDir } from '../config/env';
import { loadEffectivePlugins } from '../config/plugins';
import { isRemoteRoot } from '../config/root-scheme';

const FRONTMATTER = /^---\s*\n([\s\S]*?)\n---/;

/** frontmatter 词法单点（R6·harness 族）：`---` 块内 `key: value` 行抽取（key 须标识符形态，其余行忽略）。
 *  skills 宽容策略（缺省回退）与 subagent 严格策略（无块/缺 name 即拒）只共用本词法、策略各自保留 */
export function parseFrontmatterKV(md: string): Record<string, string> {
  const out: Record<string, string> = {};
  const m = FRONTMATTER.exec(md);
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w]*)\s*:\s*(.*)$/.exec(line.trim());
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}

/** 解析 skill.md 的简易 frontmatter（--- 块内 key: value；params 为空格分隔的形参清单，kind 仅认 prompt） */
export function parseSkillFrontmatter(md: string): Omit<SkillManifest, 'id'> {
  const out: Record<string, string> = { name: '', description: '', version: '0.1.0', ...parseFrontmatterKV(md) };
  const params = out.params ? out.params.split(/\s+/).filter((p) => p.length > 0) : undefined;
  return {
    name: out.name,
    description: out.description,
    version: out.version,
    ...(params !== undefined && { params }),
    ...(out.kind === 'prompt' && { kind: 'prompt' as const }),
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
 *  .agents 的 skills/（2026-11-13 用户裁定「skills 加载兼容 ~/.agents/skills ~/.claude/skills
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

/** 技能条目目录内实际文件名（SKILL.md 优先、skill.md 兜底）：装载/解析/点击定位共用 */
export function skillFileAt(skillDir: string): string | undefined {
  return ['SKILL.md', 'skill.md'].map((f) => path.join(skillDir, f)).find((f) => fs.existsSync(f));
}

/** 技能文件名查找单点（SKILL.md 标准名优先、skill.md 兜底）：装载与解析共用，防两处漂移。
 *  兜底理由——Windows/macOS 文件系统本不区分大小写（两者同一文件），Linux 显式补齐才保三平台装载结果一致。
 *  导出面(2026-11-01)：GUI 学习技能页「原样展示正文」按此定位读原文件 */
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

/** 扫描单根目录下 {id}/SKILL.md（文件名口径见 skillFileIn） */
function loadSkillsFrom(dir: string): SkillManifest[] {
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
      out.push({ id: d.name, sourceRoot: path.join(dir, d.name), ...meta } as SkillManifest);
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
function pluginSkillDirs(root: string): string[] {
  return loadEffectivePlugins(root).plugins
    .filter((p) => p.enabled && p.platformSupported)
    .flatMap((p) => (p.manifest.skills ?? []).map((rel) => path.join(p.dir, rel)));
}

/** 停用技能目录判定(2026-11-07 用户裁定「技能卡片项目标签换加载开关,默认开启」+「项目名无法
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
 *  → 插件 skills 根（最低优先级，启用且平台可用的插件贡献，装载入口经 pluginSkillDirs 注入）。
 *  pluginSkillDirs 为可选尾参保持纯函数可测（测试钉目录免真写插件根）；不传时与既有链逐位一致 */
export function priorityChain(root: string, pluginSkillDirs: string[] = []): string[] {
  return [...projectSkillDirs(root)].reverse().concat(userSkillDirs(), [learnedSkillsDir(root)], pluginSkillDirs);
}

/** 多根链装载单点（R6 同族收敛）：按入参目录序（=优先级降序）装载，id 撞名就近遮蔽（先装者留、
 *  后到同名跳过，被遮蔽者静默让位不抛）——loadSkills 全链与 loadSkillsGrouped 各组段共用，
 *  防两处去重口径漂移 */
function loadSkillsChain(dirs: string[]): SkillManifest[] {
  const out: SkillManifest[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    for (const s of loadSkillsFrom(dir)) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
    }
  }
  return out;
}

/** 技能清单（规格 v2）：按优先级链降序装载，id 撞名就近遮蔽（被遮蔽者静默让位不抛）；
 *  链尾并入插件 skills 根（最低优先级，启用且平台可用才并入） */
export function loadSkills(root: string): SkillManifest[] {
  // 停用过滤(2026-11-07 加载开关):被停用目录的技能不进装配面(工具清单/上下文技能索引/漂移检测
  // 全走本单点);视图面 loadSkillsGrouped/listSkills 不滤——设置页开关要能看见关态拨回来
  return loadSkillsChain(priorityChain(root, pluginSkillDirs(root))).filter((m) => !isSkillDisabled(m.sourceRoot));
}

/** 装载链上被停用的技能 id(漂移检测区分「停用」与「移除」:停用技能文件仍在,只是开关关闭) */
export function disabledSkillIds(root: string): ReadonlySet<string> {
  return new Set(loadSkillsChain(priorityChain(root, pluginSkillDirs(root))).filter((m) => isSkillDisabled(m.sourceRoot)).map((m) => m.id));
}

/** 技能来源段（点击解析回执用；与 priorityChain 三段 + 插件尾段同口径） */
export type SkillSource = 'project' | 'user' | 'learned' | 'plugin';

export type EffectiveSkillResolution =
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

/** 点击定位单点（2026-12-10 用户裁定「保证定位到当前真正生效的文件，可能存在多个重名技能」）：
 *  与装配面 loadSkills **同一优先级链/遮蔽/停用口径**——沿链取第一个同 id 条目（它就是遮蔽胜者），
 *  胜者被停用 → disabled（不再向下找同名兜底，与 loadSkills 先遮蔽后过滤一致）；否则返回该条目
 *  目录内实际命中的 SKILL.md/skill.md 绝对路径。id 非法/链上无条目 = missing。 */
export function resolveEffectiveSkill(root: string, id: string): EffectiveSkillResolution {
  if (!isValidSkillId(id)) return { state: 'missing', id };
  const dirs = priorityChain(root, pluginSkillDirs(root));
  const winner = loadSkillsChain(dirs).find((m) => m.id === id);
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
  source: 'project' | 'user' | 'learned';
  /** 项目归属显示名(设置·技能页项目筛选面;scope=all 跨项目枚举时携带——project 组=当前项目,
   *  learned 组=沉淀时项目;user 组无归属不载) */
  project?: string;
  skills: Array<{ id: string; name?: string; description?: string; createdMs?: number; /** 原样正文(2026-11-01 learned 组专附:SKILL.md/skill.md 原文件全文,GUI 展开行直读) */ body?: string; /** 落盘目录绝对路径(2026-11-07 加载开关落点键:id 跨源撞名,路径唯一) */ sourceDir?: string }>;
}

/** 分组行投影：id 恒在，name/description 空串不透出（无 frontmatter 的技能行只含 id） */
function skillRow(m: SkillManifest): { id: string; name?: string; description?: string; sourceDir?: string } {
  return {
    id: m.id,
    // 落盘目录绝对路径(2026-11-07 加载开关落点键:GUI 卡片开关据此读写);清单缺路径行(理论不达)不落键
    ...(m.sourceRoot !== undefined ? { sourceDir: m.sourceRoot } : {}),
    ...(m.name.length > 0 ? { name: m.name } : {}),
    ...(m.description.length > 0 ? { description: m.description } : {}),
  };
}

/** 条目目录创建时刻（2026-10-31 学习技能页「显示创建时间」）：birthtime 优先（win32 落盘可靠），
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

/** 学习技能删除（2026-10-31 GUI/TUI 删除面单点后端）：只作用于 learnedSkillsDir(root) 学习根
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
 *  createdMs（学习技能页创建时间列,2026-10-31） */
export function loadSkillsGrouped(root: string): SkillsGroup[] {
  return [
    { source: 'project', skills: loadSkillsChain(projectSkillDirs(root).reverse()).map(skillRow) },
    { source: 'user', skills: loadSkillsChain(userSkillDirs()).map(skillRow) },
    {
      source: 'learned',
      skills: loadSkillsChain([learnedSkillsDir(root)]).map(skillRow).map((r) => ({ ...r, ...createdMsOf(learnedSkillsDir(root), r.id) })),
    },
  ];
}

/** 跨项目技能全量分组（设置·技能页「项目筛选」数据面）：枚举 projectsRoot 下全部注册项目域，
 *  逐域产出 project 组（该域根的五根合并，归属=basename(workspace.json.root)）与 learned 组
 *  （域内 data/skills，归属同上；历史档缺根 → 仅 learned、归属回退 slug）。root 入参 = 当前
 *  项目锚：其 project 组置首（归属=basename(root)，未注册项目亦覆盖），域枚举跳过其 project 组
 *  防重复；装载走同款 loadSkillsChain，空组滤除。设置页 root 可能为空（欢迎页入口）——本枚举
 *  不依赖 root，跨项目可见性由此全面承担 */
export function loadCrossProjectSkillGroups(root?: string): SkillsGroup[] {
  const base = projectsRoot();
  let domains: string[] = [];
  try {
    domains = fs.readdirSync(base).filter((s) => fs.existsSync(path.join(base, s, 'data')));
  } catch {
    // projects 根不存在/不可读 = 无学习级技能组——空组是合法确定态（学习沉淀未启用），非错误
    return [];
  }
  const out: SkillsGroup[] = [];
  if (root !== undefined) {
    for (const g of loadSkillsGrouped(root)) {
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
        for (const g of loadSkillsGrouped(domRoot)) {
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
  return out;
}

/** 仅 user 组（G8c T6 daemon 裁定）：无项目上下文（root 缺省）时的分组面——userSkillsDir 全局可扫
 *  仍出 user 组；project/learned 两段均 root 锚定，缺席即不出（空组不占位） */
export function loadUserSkillsGroup(): SkillsGroup {
  return { source: 'user', skills: loadSkillsChain([userSkillsDir()]).map(skillRow) };
}

/** 技能清单格式化（对标 Claude Code 常驻技能清单）：每技能一行 `- name: description`，按 name 码点字典序排序（locale 无关，跨环境逐字节稳定——前置段冻结先例）；description 截 128 加省略号控预算；空清单返回 null（零条目零注入开销） */
export function formatSkillsIndex(manifests: SkillManifest[]): string | null {
  if (manifests.length === 0) return null;
  const sorted = [...manifests].sort((a, b) =>
    a.name === b.name ? (a.id < b.id ? -1 : 1) : a.name < b.name ? -1 : 1,
  );
  return sorted
    .map((m) => {
      const desc = m.description.length > 128 ? `${m.description.slice(0, 128)}…` : m.description;
      return `- ${m.name} (id: ${m.id}): ${desc}`;
    })
    .join('\n');
}

/** 技能回执头行单点（skill 工具回执 / /skill 链注入两方同源，防格式漂移）：
 *  首行与既有格式逐字节一致（会话去重判据依赖 `(id=x v=` 前缀）；sourceRoot 在位时第二行携带来源目录——
 *  技能正文引用伴随文件（脚本/资源）时模型按此目录而非项目根解析 */
export function skillHeader(m: SkillManifest): string {
  const head = `[Skill] ${m.name} (id=${m.id} v=${m.version})`;
  return m.sourceRoot !== undefined ? `${head}\nDirectory: ${m.sourceRoot}` : head;
}

/** 技能门面：装配根暴露 list/get/resolve 三能力（Harness.skills；skill 工具接缝消费） */
export interface SkillsFacade {
  list(): SkillManifest[];
  get(id: string): SkillManifest | undefined;
  resolve(id: string, params?: Record<string, string>): Result<ResolvedSkill>;
  /** 学习技能条数（双根合并视角被遮蔽的也计入；无 .data/skills 目录返回 0） */
  learnedCount(): number;
}

export function createSkillsFacade(root: string): SkillsFacade {
  const learnedDir = learnedSkillsDir(root);
  const chain = priorityChain(root, pluginSkillDirs(root));
  return {
    list: () => loadSkills(root),
    get: (id) => loadSkills(root).find((s) => s.id === id),
    resolve: (id, params) => {
      // 沿优先级链逐级解析：命中或缺参即止（SKILL_PARAM_MISSING 就近不回退），仅未注册（SKILL_NOT_FOUND）才下探下一根；
      // 停用目录(2026-11-07 加载开关)按未注册处理——开关关掉的技能不可出牌,照常下探下一根
      const disabled = disabledSkillDirs();
      let result: Result<ResolvedSkill> | null = null;
      for (const dir of chain) {
        if (disabled.has(normSkillDir(path.join(dir, id)))) continue;
        result = resolveSkill(dir, id, params);
        if (result.ok || result.error.code !== 'SKILL_NOT_FOUND') break;
      }
      if (result === null) {
        // 链尾学习根兜底同受开关约束(链已含学习根,此路仅在链全 NOT_FOUND 时触达)
        if (disabled.has(normSkillDir(path.join(learnedDir, id)))) return fail('SKILL_NOT_FOUND', `SKILL_NOT_FOUND: skill not registered: ${id}`);
        return resolveSkill(learnedDir, id, params);
      }
      return result;
    },
    learnedCount: () => loadSkillsFrom(learnedDir).length,
  };
}

/** 解析后的技能：清单 + 占位符已替换的正文（供 Loop 首帧注入） */
interface ResolvedSkill {
  manifest: SkillManifest;
  body: string;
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
  const body = md.replace(FRONTMATTER, '').trim();

  const provided = params ?? {};
  const missing = (manifest.params ?? []).filter((p) => !(p in provided));
  if (missing.length > 0) return fail('SKILL_PARAM_MISSING', `SKILL_PARAM_MISSING: skill ${id} missing params: ${missing.join(', ')}`);

  const whitelist = manifest.params ?? [];
  const resolved = body.replace(PLACEHOLDER, (raw, name: string) => (whitelist.includes(name) ? provided[name] : raw));
  return ok({ manifest, body: resolved });
}
