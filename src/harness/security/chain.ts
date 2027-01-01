import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GuardDecision, SecurityGuard } from './guard';
import { ProcessSandbox, resolveIsolation, sshProxyHelper } from './sandbox';
import { PATH_TOOL_NAMES, WRITE_TOOL_NAMES, READONLY_DENY } from './modes';
import { matchAnyRule } from '../../config/permissions';
import type { PermissionsConfig } from '../../config/permissions';
import { ExecOpts, ExecResult, ToolBackend } from '../../types';
import { dataDirReal, dirReal, resolveDataDir, sunxContainerDir, userSkillsDir, userTeamsDir } from '../../config/data-dir';
import { specDir } from '../../config/spec-dir';
import { userConfigDir } from '../../config/env';
import { loadGlobalSettings, loadProjectSettings, currentSettingsEnv } from '../../config/settings';
import { resolveMemoryConfig } from '../../config/memory-config';
import { isMemoryPath, MemoryScope } from '../memory/paths';
import { isWithin } from '../../paths';
import { Result, fail } from '../../result';
import { landlockWrap } from './landlock';
import { seatbeltWrap } from './seatbelt';
import { childEnvOf } from './env-strip';
import { DEFAULT_ALLOWED_HOSTS, LOOPBACK_HOSTS } from './net-rules';
import { isRemoteRoot, remoteRootPathStrict } from '../../config/root-scheme';

/** 需要路径边界校验的工具（安全链规范名；单一权威在 modes.ts，与 guard 共用防漂移） */
const PATH_TOOLS = PATH_TOOL_NAMES;

/** 三条硬边界拒绝文案（host-local 与本地写分支共引防漂移；英文单语入链） */
const DENY_SETTINGS = 'COMMAND_DENIED: settings.json is protected (edit it manually)';
const DENY_GIT = 'COMMAND_DENIED: .git is protected (git state changes go through exec git)';
const DENY_USER_CONFIG = 'COMMAND_DENIED: ~/.sunshinex is write-fenced (application profile and data directories are read-only; writable whitelist: skills/**, agents/**, teams/**, prompts/**, sunx/<id>/sunx.md, tmp/**, AGENTS.md)';

/** .git 内部路径判据（spec D6）：路径任一段为 .git 即命中（仓库 .git 目录与 worktree 指针文件同护）。
 *  豁免：.git/sunshinex/worktrees/** = 会话隔离工作树落位(迁入项目内)——
 *  树内文件是会话的工作产物,写保护只护 git 自管状态,不拦自家工作树 */
function isGitInternalPath(real: string): boolean {
  const segs = real.split(path.sep);
  const i = segs.indexOf('.git');
  if (i === -1) return false;
  if (segs[i + 1] === 'sunshinex' && segs[i + 2] === 'worktrees') return false;
  return true;
}

/** 隔离工作树区判据：<仓>/.git/sunshinex/worktrees/** 子树（与 isGitInternalPath 豁免段同源） */
function isIsolatedTreePath(real: string): boolean {
  const segs = real.split(path.sep);
  const i = segs.indexOf('.git');
  return i !== -1 && segs[i + 1] === 'sunshinex' && segs[i + 2] === 'worktrees';
}

/** POSIX 段归一(fix round 2,resolveSafeRemote 专用):相对路径先挂 base,再折叠 '.'/'..'/空段(//)
 *  ——'..' 相对 base 弹段、根界不越(弹到 '/' 止)。**禁本地 path.resolve**:win32 会把远端串解成
 *  本地盘杂交串;归一必须在信任域前缀判定之前,`../` 逃逸形态归一后落域外,与本地分支
 *  (path.resolve 归一后判界,chain resolveSafe:196)同输入同行为 */
function posixNormalizedWithin(base: string, p: string): string {
  const abs = p.startsWith('/') ? p : `${base}/${p}`;
  const out: string[] = [];
  for (const seg of abs.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length > 0) out.pop(); // 根界:out 空(已到 '/')不再弹
      continue;
    }
    out.push(seg);
  }
  return `/${out.join('/')}`;
}

/** 技能子树形态判据（channels §5.3；纯判定零 IO，与 isMemoryPath 同位）：
 *  路径落于 <dataDir>/skills/** 子树（含目录本身）。isWithin 契约：两侧口径同源——判界处
 *  字面∪real 双查各以对应形态传入（对齐记忆窄口 isMemoryPath 的两侧同归一纪律） */
function isSkillsPath(dataDir: string, absPath: string): boolean {
  return isWithin(path.join(path.resolve(dataDir), 'skills'), path.resolve(absPath));
}

/** 内置凭据模式集：命中替换为 ***（零依赖；spec 2.3 逐字清单） */
const MASK_PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9]{20,}/g,
  /Bearer\s+[A-Za-z0-9._\-]{8,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /"(api[_-]?key|secret|token|password)"\s*:\s*"[^"]+"/gi,
  /(?:api[_-]?key|secret|token|password)\s*[=:]\s*\S+/gi,
];

/** 导出给重读等链外安全通道复用同一模式集（唯一权威定义在链内） */
export function maskText(text: string): string {
  let out = text;
  for (const re of MASK_PATTERNS) out = out.replace(re, '***');
  return out;
}

/** 网络出口策略总闸 reader（隔离路线 3，装配面与链面注入闸共用单点）：opt-in 红线（复核⑦）——
 *  仅 'on' 启用，其余含缺席=关（settings.test.ts 钉子同语，读值形态以本单点为准） */
export function networkPolicyEnabled(): boolean {
  return currentSettingsEnv().SUNSHINEX_NETWORK_POLICY === 'on';
}

/** 统一安全链：guard 守门 → 路径边界 → 后端执行（mask 出口见 maskResult） */
export class SafetyChain {
  /** 判界基准：root 归一后真实路径（root 可能位于符号链接路径上；不存在时原样回退）。
   *  公开只读：builtin write 的 AGENTS.md 回执判据共用同一归一根（§9.3，防双套归一漂移） */
  readonly rootReal: string;

  /** 远程形态判界基准（审查 C-1）：`ssh://` root 的远端绝对路径段；本地形态 undefined。
   *  resolveSafe 入口按它分发（远程串判界 vs 本地 fs 判界），见 resolveSafeRemote */
  private readonly remoteRootBase: string | undefined;

  /** 宿主机本机后端（远程会话本机访问）：exec `host:'local'` 显式路由的执行面
   *  （runLocal/execCwdLocal 与 read 工具直取）；构造参缺省=ProcessSandbox */
  readonly localBackend: ToolBackend;

  constructor(
    private guard: SecurityGuard,
    readonly backend: ToolBackend,
    private readonly root: string,
    /** 记忆写 scope（规格 §4.2）：undefined=主链可写 memory/** 整子树；子智能体 fork 传自身 agents/<id> 收窄 */
    readonly memoryScope?: MemoryScope,
    /** 域绑定注入缝：显式持久化域目录（sunx 域绑定）——记忆判界随域
     *  （boundaryDataDir 单点）；缺席=resolveDataDir(root) 既有推导逐字节不变 */
    private readonly dataDirOverride?: string,
    /** 宿主机本机后端（远程会话本机访问）：远程会话 exec `host:'local'` 显式路由的
     *  执行后端——Sunshinex 宿主机自身文件面（会话日志/技能/配置）。缺席=构造期 ProcessSandbox
     *  （本地形态该参数无分叉，零变化）；克隆族透传，fork/域链共享同一实例 */
    localBackend?: ToolBackend,
  ) {
    this.localBackend = localBackend ?? new ProcessSandbox();
    // 远程形态（审查 C-1 翻译面）：`ssh://` root 时提取远端绝对路径段为判界基准——严格形态
    // （~ 不展开/非 '/' 开头）在装配期归一化中文失败（harness 直构远程会话同样 fail-fast）；
    // 本地形态 undefined，判界走既有本地 fs 面
    this.remoteRootBase = isRemoteRoot(root) ? remoteRootPathStrict(root) : undefined;
    // root 可能经符号链接传入；不存在时原样回退；归一遇异常（如权限类）同样防御性原样回退（spec 2.1 兜底条款同源，evaluate 判界层再统一兜底）
    // Task 8 显式化（现状核证：existsSync('ssh://…') 恒 false 走原串回退——行为对但靠巧合,且
    // win32 对 URI 串做本地 fs stat 探测是垃圾语义,spec §3 禁）：远程形态跳过本地探测,rootReal
    // 直接用 root 原串（判界基准=remoteRootBase 同源自 root,resolveSafeRemote 承接全部路径判界）
    if (isRemoteRoot(root)) {
      this.rootReal = root;
    } else {
      try {
        this.rootReal = fs.existsSync(root) ? fs.realpathSync(root) : root;
      } catch {
        this.rootReal = root;
      }
    }
  }

  /** 记忆判界基准目录单点：注入域优先（dirReal 同法归一——与
   *  dataDirReal 归一段共用单点防漂移），缺席=resolveDataDir(root) 既有推导（字节不变）。
   *  narrow gate（字面∪real 双查）与 memoryWriteAllowed（闸内复核）同走本单点——判界与闸
   *  不再各持一份基准，注入域后两处同步随域（纵深防御恢复） */
  private boundaryDataDirReal(): string {
    return this.dataDirOverride !== undefined ? dirReal(this.dataDirOverride) : dataDirReal(this.root);
  }

  /** 记忆判界字面基准（realpath 前的字面目录）：注入域=域目录字面，缺席=resolveDataDir(root) */
  private boundaryDataDirLiteral(): string {
    return this.dataDirOverride ?? resolveDataDir(this.root);
  }

  /** 判定骨架单点（C5 收敛）：guard 决策透传（非放行即定论）→ 非路径工具直放 → 路径工具判界（resolveSafe）。
   *  evaluate（同步 guard 面，测试消费）与 evaluateAsync（生产执行入口 tools.ts）共用本段——「guard →
   *  PATH_TOOLS → resolveSafe」三步只此一份实现，双骨架漂移消除；路径 raw 由各入口按既有口径提取后传入
   *  （evaluate 字面 .path 提取 / evaluateAsync rawPath 归一——两入口历史口径差异原样保持，收敛零行为变化） */
  private decideWithGuard(decision: GuardDecision, tool: string, raw: unknown): GuardDecision {
    if (!decision.allowed) return decision;
    if (!PATH_TOOLS.has(tool)) return { allowed: true };
    return this.resolveSafe(raw, tool);
  }

  /** 同步评估面（C5 后形态）：guard 同步判定 + 判定骨架单点。生产执行入口是 evaluateAsync（tools.ts），
   *  本面留在生产 API 上的消费方是既有测试与同步探针——骨架与异步面同源，不再自带第二份实现 */
  evaluate(tool: string, input: unknown): GuardDecision {
    const raw = typeof input === 'object' && input !== null ? (input as { path?: unknown }).path : undefined;
    return this.decideWithGuard(this.guard.preToolUse(tool, input), tool, raw);
  }

  /** 异步决策（生产执行入口）：guard 段走 preToolUseAsync，判定骨架复用同步面同一单点；acceptEdits 审批请求
   *  经 guard.resolveAsk 路由（spec 5.1 写/读分支：'always' 目录登记，会话内同目录后续读写免批；
   *  asker 缺失/失败维持原拒绝，宁停不误）。非路径工具语义不变。 */
  async evaluateAsync(tool: string, input: unknown): Promise<GuardDecision> {
    // host:'local' 宿主机路径面短路（远程会话本机访问）：宿主机文件不受远程信任根判界
    // 管辖（不同机器，posix 归一会把 Windows 盘符串当远端相对路径改写成杂交串）——read 族直放且
    // safePath 保持原样本机绝对路径（executor 侧 localAbsInput 另行校验绝对性）；write 族走本地真实
    // 文件系统判界（resolveSafeHostLocal），acceptEdits 域外 ask 带 host:'local'、always 仅登记本机放行目录
    if (this.isRemote && PATH_TOOLS.has(tool) && typeof input === 'object' && input !== null && (input as { host?: unknown }).host === 'local') {
      const raw = this.rawPath(input);
      const decision: GuardDecision = WRITE_TOOL_NAMES.has(tool)
        ? this.resolveSafeHostLocal(raw, tool)
        : { allowed: true, safePath: typeof raw === 'string' ? raw : '' };
      if (decision.allowed || decision.ask !== true) return decision;
      const askDecision = await this.guard.resolveAsk({
        id: this.guard.nextApprovalId(),
        kind: 'write',
        subject: typeof raw === 'string' ? raw : '',
        reason: decision.reason,
        host: 'local',
      });
      if (askDecision === null) return decision;
      if (askDecision === 'deny') return { allowed: false, reason: 'COMMAND_DENIED: rejected by user' };
      if (askDecision === 'always' && decision.askDir !== undefined) this.guard.allowSessionDir(decision.askDir, 'local');
      return { allowed: true, safePath: decision.safePath };
    }
    const decision = await this.guard.preToolUseAsync(tool, input);
    const resolved = this.decideWithGuard(decision, tool, this.rawPath(input));
    if (resolved.allowed || resolved.ask !== true) return resolved;
    // 链侧 ask 路由（spec 5.1 写/读分支）：'always' 目录登记，会话内同目录后续读写免批
    const askDecision = await this.guard.resolveAsk({
      id: this.guard.nextApprovalId(),
      kind: WRITE_TOOL_NAMES.has(tool) ? 'write' : 'read',
      subject: this.rawPath(input),
      reason: resolved.reason,
    });
    if (askDecision === null) return resolved;
    if (askDecision === 'deny') return { allowed: false, reason: 'COMMAND_DENIED: rejected by user' };
    if (askDecision === 'always' && resolved.askDir !== undefined) this.guard.allowSessionDir(resolved.askDir);
    return { allowed: true, safePath: resolved.safePath };
  }

  /** D1 读围栏开关（SUNSHINEX_READ_FENCE，onOff，缺省关） */
  private readFenceEnabled(): boolean {
    const v = currentSettingsEnv().SUNSHINEX_READ_FENCE;
    if (v === 'on' || v === 'true') return true;
    if (v === 'off' || v === 'false') return false;
    return false;
  }

  /** fence 触发后的读判据（spec 5.1 读分支：acceptEdits=ask、其余档=拒） */
  private readFenceDecision(real: string): GuardDecision {
    if (this.guard.mode === 'acceptEdits') {
      return {
        allowed: false,
        ask: true,
        askDir: path.dirname(real),
        safePath: real,
        reason: `COMMAND_DENIED: read outside trusted roots requires approval (read fence enabled): ${real}`,
      };
    }
    return { allowed: false, reason: `COMMAND_DENIED: read fence blocks reads outside trusted roots: ${real}` };
  }

  /** 文件工具规则匹配 specifiers：绝对 posix（去首 /）/ root 相对 posix / basename */
  private pathRuleSpecifiers(real: string): string[] {
    const posix = real.split(path.sep).join('/');
    const noLead = posix.startsWith('/') ? posix.slice(1) : posix;
    const rel = path.relative(this.rootReal, real).split(path.sep).join('/');
    const base = posix.slice(posix.lastIndexOf('/') + 1);
    return [...new Set([noLead, rel, base])];
  }

  /** 路径工具输入的 path 字段归一读取 */
  private rawPath(input: unknown): string {
    if (typeof input === 'object' && input !== null && typeof (input as { path?: unknown }).path === 'string') {
      return (input as { path: string }).path;
    }
    return String(input ?? '');
  }

  /**
   * 路径归一判界（spec §5.1 判定序）：存在段 realpathSync 解析符号链接，新建段字面拼接（resolve 产物无 .. 残留）；
   * 异常按拒绝处理不放行（spec 2.1 兜底条款）。求值序：settings.json → .git → 记忆写窄口（字面∪real 双查）→
   * 域绑定防漏 → 技能写窄口（字面∪real 双查）→ userConfigDir 白名单恒拒（写族专属，两豁免）→ worktree 主根拒写 →
   * 用户 deny → 会话目录放行 → 用户 allow → 读分支 → 写分支（信任域放行 → 隔离链根外恒拒 → 数据目录只读 → 档位）。
   * 产品硬底线先于用户规则（规则只可收窄不可放宽；用户 allow 不可放宽白名单恒拒，channels §5.3）；
   * 读分支（D1）信任域内直放、域外缺省全放（fence 开启才收窄：acceptEdits=ask、其余档=拒）；
   * 写分支（D2/D3）信任域放行——**信任域不含 userConfigDir 整根**（channels §5.3：其放行语义由
   * 白名单七面承接（含 tmp/** 创造暂存区），应用档与三容器 projects/sunx/channels 的 data 随之只读）、域外按档位（acceptEdits=ask
   * 且 askDir 记目录），隔离链根外恒拒；
   * 数据目录只读在写分支信任域之后求值：root/活动工作树落在 dataDir 子树内的布局（SUNSHINEX_DATA_DIR 重定向、
   * worktreesRoot 归 dataDir）不得被只读条款误伤——信任域命中即放行，仅两域之外的 dataDir 子树保持只读定性；
   * 白名单恒拒同享同源豁免（自 root/活动树/信任目录族交给信任域放行，自 dataDir 子树交给两窄口与只读条款，
   * 上列 root 落 dataDir 子树布局不误伤）。
   */
  private resolveSafe(raw: unknown, tool: string): GuardDecision {
    // 远程形态分发（审查 C-1）：`ssh://` root 的路径工具判界走远端形态面——本地 fs 判界（resolve/
    // existsSync/realpathSync）对远程路径串全是垃圾语义（产杂交串/误判信任域）
    if (this.remoteRootBase !== undefined) return this.resolveSafeRemote(raw, tool);
    try {
      // 判界基准：活动根在场（worktree 会话）时相对路径锚活动根，缺省回退主根——相对路径与 exec cwd 同源切换；
      // 两根均取 realpath 归一后的真实路径为锚（root 经符号链接传入时判界仍正确；归一异常沿构造先例回退词形态）
      const baseRoot = this.activeRootReal ?? this.rootReal;
      const abs = path.resolve(baseRoot, String(raw ?? ''));
      let anchor = abs;
      while (!fs.existsSync(anchor)) anchor = path.dirname(anchor);
      const real = fs.realpathSync(anchor) + abs.slice(anchor.length);

      // ── 产品硬底线（spec 5.1：先于用户规则；规则只可收窄不可放宽；写族按 WRITE_TOOL_NAMES 判定——edit 与 write 同保护）──
      // ① settings.json 两级写保护（用户裁决：配置正名不可被模型改写；拒绝文案英文单语（入链），两级路径各归一一次）
      if (WRITE_TOOL_NAMES.has(tool) && this.isProtectedSettingsPath(real)) {
        return { allowed: false, reason: `${DENY_SETTINGS}: ${real}` };
      }
      // ② .git/** 写保护（D6）。sunshinex worktrees 子树豁免——树落位在主根
      // .git/sunshinex/worktrees 内,那是隔离会话的工作产物区,不是 git 自管状态
      if (WRITE_TOOL_NAMES.has(tool) && isGitInternalPath(real)) {
        return { allowed: false, reason: `${DENY_GIT}: ${real}` };
      }
      // ③ 记忆写窄口（既有；先于信任域放行，不绕记忆总开关与 scope）。判界随域：注入域在场判界=域（boundary 单点），缺席=resolveDataDir 既有推导。
      // 字面∪real 双查（对齐 realpath 判界不可逃逸语义）：仅查 real 时，dataDir 内 memory 下由模型植入的
      // 符号链接指向子树之外，realpath 后即不呈记忆形态，窄口失察、写面落到下方写分支档位放行（安全回归）；
      // 字面形态先查保证「链接形式上是记忆路径」一律进窄口定论，real 形态维持既有判定（链接目标真实落位）
      const dataDirLiteral = this.boundaryDataDirLiteral();
      const boundaryReal = this.boundaryDataDirReal();
      if (
        WRITE_TOOL_NAMES.has(tool) &&
        (isMemoryPath(boundaryReal, real) !== null || isMemoryPath(boundaryReal, abs) !== null ||
          isMemoryPath(dataDirLiteral, real) !== null || isMemoryPath(dataDirLiteral, abs) !== null)
      ) {
        const memory = this.memoryWriteAllowed(real);
        return memory.allowed
          ? { allowed: true, safePath: real }
          : { allowed: false, reason: `COMMAND_DENIED: ${memory.reason}: ${real}` };
      }
      // ③b 域绑定防漏：注入域在场时，旧 projects 推导区（resolveDataDir
      // (root)）memory/** 的写入恒拒——窄口判界已随域，旧区命中即「跨域写共享记忆区」通道
      // （链窄口误放行 → 域缝 guardMemoryWrite 判不中 → 裸写绕过六闸），不落信任域/档位放行。
      // 非 memory 形态的旧区路径不受本条管辖（既有信任域/档位分支照旧）
      if (
        WRITE_TOOL_NAMES.has(tool) && this.dataDirOverride !== undefined &&
        (isMemoryPath(dataDirReal(this.root), real) !== null || isMemoryPath(dataDirReal(this.root), abs) !== null ||
          isMemoryPath(resolveDataDir(this.root), real) !== null || isMemoryPath(resolveDataDir(this.root), abs) !== null)
      ) {
        return { allowed: false, reason: `COMMAND_DENIED: memory writes are domain-bound (write <dataDir>/memory/** in the session domain instead): ${real}` };
      }
      // ③c 技能写窄口（channels §5.3，记忆窄口同构邻位）：仅 <dataDir>/skills/** 放行
      // （学习技能唯一写入面 learnedSkillsDir——skills.ts learnedSkillsDir 落 <dataDir>/skills），总开关
      // resolveMemoryConfig().learnedSkills 联动。字面∪real 双查对齐记忆窄口（链接形式上是技能路径即进窄口
      // 定论）：仅查 real 时，dataDir 内 skills 下由模型植入的符号链接指向子树之外，realpath 后不呈技能形态，
      // 窄口失察、写面落到下方档位放行（安全回归）
      if (
        WRITE_TOOL_NAMES.has(tool) &&
        (isSkillsPath(boundaryReal, real) || isSkillsPath(boundaryReal, abs) ||
          isSkillsPath(dataDirLiteral, real) || isSkillsPath(dataDirLiteral, abs))
      ) {
        const skills = this.skillsWriteAllowed(real);
        return skills.allowed
          ? { allowed: true, safePath: real }
          : { allowed: false, reason: `COMMAND_DENIED: ${skills.reason}: ${real}` };
      }

      // ── 信任域布尔（单点求值：读/写分支与白名单豁免共用。自写分支原位上移至白名单豁免判定之前——
      // channels §5.3 最小侵入重排，各布尔语义逐字节不变）──
      const cfgReal = this.userConfigReal();
      const inUserConfig = real === cfgReal || isWithin(cfgReal, real);
      const inActiveRoot = this.activeRootReal !== null && (real === this.activeRootReal || isWithin(this.activeRootReal, real));
      const inMainRoot = real === this.rootReal || isWithin(this.rootReal, real);
      const inAdditional = this.additionalDirs.some((d) => real === d || isWithin(d, real));

      // ④ userConfigDir 白名单恒拒（channels §5.3；写族专属——读路径完全不走本判定）：
      // 写族路径 ∈ ~/.sunshinex/ 时白名单七面放行（skills/**、agents/**、teams/**、prompts/**、
      // sunx/<模板id>/sunx.md、tmp/**、AGENTS.md——内容性目录/文件与创造暂存区，agent 协助修改面），其余一律恒拒：
      // 应用档（mcp.json/serve-token/schedules.json/plugins/gui…）
      // 与三容器 data（projects/sunx/channels 均不在白名单，只读成为自然子集，不再单列条款；
      // sunx 容器例外仅模板窄口单文件形态，会话域 sess_ 目录与 data 子树排除）写面封死。
      // 硬底线：不借档位放行（先于档位求值）、用户 allow 不可放宽（先于用户规则面求值）。
      // 两豁免（防误伤）：路径 ∈ 自 root/活动树/信任目录族交给既有信任域放行（root 落 dataDir 子树的布局
      // 不得误伤，见方法头注警示）；路径 ∈ 自 dataDir 子树（underDataDir 单点，与数据目录只读条款同源）
      // 交给既有两窄口与只读条款定论——sessions/teams 等板面运行态由该条款恒拒，本判定不越权代管。
      if (
        WRITE_TOOL_NAMES.has(tool) && inUserConfig && !inActiveRoot && !inAdditional && !inMainRoot &&
        !this.underDataDir(real)
      ) {
        return this.userConfigWhitelistAllowed(real)
          ? { allowed: true, safePath: real }
          : { allowed: false, reason: `${DENY_USER_CONFIG}: ${real}` };
      }
      // ⑤ worktree 主根拒写（既有硬底线；主根读类恒开放）。树落位在主根
      // .git/sunshinex/worktrees 内——字面落在主根域,但那是隔离会话的工作树(活动根域),不按主根拒
      if (this.activeRootReal !== null && WRITE_TOOL_NAMES.has(tool) && !isIsolatedTreePath(real) && (real === this.rootReal || isWithin(this.rootReal, real))) {
        return { allowed: false, reason: `COMMAND_DENIED: path escapes active worktree root (write outside worktree session): ${real}` };
      }

      // ── 用户规则面（D5：deny → 会话目录放行 → allow）──
      const ruleSpecifiers = this.pathRuleSpecifiers(real);
      if (this.permissions !== undefined && matchAnyRule(this.permissions.deny, tool, ruleSpecifiers)) {
        return { allowed: false, reason: `COMMAND_DENIED: denied by user permissions rule: ${real}` };
      }
      if (this.guard.sessionDirAllowed(real)) return { allowed: true, safePath: real };
      if (this.permissions !== undefined && matchAnyRule(this.permissions.allow, tool, ruleSpecifiers)) {
        return { allowed: true, safePath: real };
      }

      // 读分支（D1）：信任域内直放；域外全盘放行，fence 开启时收窄（acceptEdits=ask、其余档=拒）
      // （写族走下方写分支——edit 与 write 同审批/同档位语义，不得借读分支域外直放）
      if (!WRITE_TOOL_NAMES.has(tool)) {
        if (inUserConfig || inActiveRoot || inAdditional || inMainRoot) return { allowed: true, safePath: real };
        if (this.underDataDir(real)) return { allowed: true, safePath: real };
        if (this.readFenceEnabled()) return this.readFenceDecision(real);
        return { allowed: true, safePath: real };
      }

      // 写分支（D2/D3）：信任域放行（userConfigDir 整根已移出写信任域——放行语义由上方白名单四面承接，
      // channels §5.3，应用档与三容器 data 只读随之成立）；隔离链根外恒拒（程序化隔离，spec D2 边界）；
      // 数据目录只读在信任域之后求值（上移会误伤 root/活动树落 dataDir 内的布局，见方法注释）；
      // 两域之外的 dataDir 子树写仍恒拒（不借档位放行），写通道仅两窄口（<dataDir>/memory/** 与 <dataDir>/skills/**）
      if (inActiveRoot || inAdditional || inMainRoot) return { allowed: true, safePath: real };
      if (this.isolatedRootReal !== null) {
        return { allowed: false, reason: `COMMAND_DENIED: path escapes the isolated worktree root: ${real}` };
      }
      if (this.underDataDir(real)) {
        return {
          allowed: false,
          reason: `COMMAND_DENIED: data directory is read-only (only <dataDir>/memory/** and <dataDir>/skills/** are writable): ${real}`,
        };
      }
      const mode = this.guard.mode;
      if (mode === 'read-only') return { allowed: false, reason: READONLY_DENY };
      if (mode === 'full-access') return { allowed: true, safePath: real };
      return {
        allowed: false,
        ask: true,
        askDir: path.dirname(real),
        safePath: real,
        reason: `COMMAND_DENIED: write outside trusted roots requires approval: ${real}`,
      };
    } catch (error) {
      return { allowed: false, reason: `COMMAND_DENIED: path boundary check failed: ${error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120)}` };
    }
  }

  /** host-local 写判定（远程会话写 daemon 主机，spec 2026-12-25-creator-skills-cli §4.2）：本地真实
   *  文件系统判界，不继承远程信任根。判定序：档位 read-only 前置拒（与本地 guard 只读闸门同位，先于
   *  路径形态与全部硬边界）→ 绝对路径 → 真实路径归一 → 硬边界（settings.json / .git / ~/.sunshinex
   *  白名单 / 会话数据域）→ 用户 deny → 本机会话放行目录 → 用户 allow → 本机信任目录（additionalDirs）
   *  → 档位（full-access 放 / acceptEdits ask）。硬边界不借档位放行、用户 allow 不可放宽（与本地
   *  resolveSafe 同纪律）。拒绝文案英文单语（入链）。 */
  private resolveSafeHostLocal(raw: unknown, tool: string): GuardDecision {
    if (this.guard.mode === 'read-only') return { allowed: false, reason: READONLY_DENY };
    const p = String(raw ?? '');
    if (p.trim() === '' || !path.isAbsolute(p)) {
      return { allowed: false, reason: `COMMAND_DENIED: host='local' writes require an absolute path on the daemon host; got: ${p}` };
    }
    const abs = path.resolve(p);
    let real: string;
    try {
      let anchor = abs;
      while (!fs.existsSync(anchor)) {
        const parent = path.dirname(anchor);
        if (parent === anchor) break;
        anchor = parent;
      }
      if (!fs.existsSync(anchor)) {
        return { allowed: false, reason: `COMMAND_DENIED: path boundary check failed: no existing path anchor for: ${abs}` };
      }
      real = fs.realpathSync(anchor) + abs.slice(anchor.length);
    } catch (error) {
      return { allowed: false, reason: `COMMAND_DENIED: path boundary check failed: ${error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120)}` };
    }
    const cfgReal = this.userConfigReal();
    // 硬边界 1: settings.json（全局档路径消费 loadGlobalSettings 单点 + dirReal 同法归一——本面
    // root 可为 ssh:// 串，不得经 isProtectedSettingsPath 对其做本地 fs 探测；basename 形态覆盖
    // 任意 daemon 主机 <proj>/.sunshinex/settings.json）
    if (
      real === dirReal(loadGlobalSettings()) ||
      (path.basename(real) === 'settings.json' && path.basename(path.dirname(real)) === '.sunshinex')
    ) {
      return { allowed: false, reason: `${DENY_SETTINGS}: ${real}` };
    }
    // 硬边界 2: .git/**
    if (isGitInternalPath(real)) {
      return { allowed: false, reason: `${DENY_GIT}: ${real}` };
    }
    // 硬边界 3: ~/.sunshinex 白名单（与本地同一判定，含 tmp/** 创造暂存区）
    const inCfg = real === cfgReal || isWithin(cfgReal, real);
    if (inCfg) {
      if (this.userConfigWhitelistAllowed(real)) return { allowed: true, safePath: real };
      return { allowed: false, reason: `${DENY_USER_CONFIG}: ${real}` };
    }
    // 硬边界 4: 会话本地数据域只读（字面∪real 双查；host-local 写入不开放 memory/skills 窄口）
    const dataDirs = [resolveDataDir(this.root), ...(this.dataDirOverride !== undefined ? [this.dataDirOverride] : [])];
    for (const dataDir of dataDirs) {
      const dataLiteral = path.resolve(dataDir);
      const dataReal = dirReal(dataDir);
      if (real === dataReal || isWithin(dataReal, real) || abs === dataLiteral || isWithin(dataLiteral, abs)) {
        return { allowed: false, reason: `COMMAND_DENIED: session data directory is read-only: ${real}` };
      }
    }
    // 用户规则（按本地路径 specifiers：绝对 posix / 去前导斜杠 / basename；deny 优先）
    const posix = real.split(path.sep).join('/');
    const posixNoLead = posix.startsWith('/') ? posix.slice(1) : posix;
    const specifiers = [...new Set([posix, posixNoLead, path.basename(real)])];
    if (this.permissions !== undefined && matchAnyRule(this.permissions.deny, tool, specifiers)) {
      return { allowed: false, reason: `COMMAND_DENIED: denied by user permissions rule: ${real}` };
    }
    if (this.guard.sessionDirAllowed(real, 'local')) return { allowed: true, safePath: real };
    if (this.permissions !== undefined && matchAnyRule(this.permissions.allow, tool, specifiers)) {
      return { allowed: true, safePath: real };
    }
    // 本机信任目录：additionalDirs 已在 setAdditionalDirs 归一真实路径，只认绝对路径包含
    const trustedLocal = this.additionalDirs.some((d) => path.isAbsolute(d) && (real === path.resolve(d) || isWithin(path.resolve(d), real)));
    if (trustedLocal) return { allowed: true, safePath: real };
    if (this.guard.mode === 'full-access') return { allowed: true, safePath: real };
    return {
      allowed: false,
      ask: true,
      askDir: path.dirname(real),
      safePath: real,
      reason: `COMMAND_DENIED: write outside trusted roots requires approval: ${real}`,
    };
  }

  /** 远程形态路径判界（审查 C-1 翻译面）：`ssh://` root 会话的路径工具判界不走本地 fs——远端信任域
   *  = root 的 path 段前缀（base），归一化安全路径 = 相对拼接 `<base>/<rel>`（POSIX '/'，禁 path.join），
   *  档位语义镜像本地写分支域外三档（read-only 拒 / full-access 放 / acceptEdits ask 记远端目录）。
   *  **归一先于信任域判定**（fix round 2）：`..` 段按 POSIX 语义先折叠（posixNormalizedWithin）再判
   *  前缀——否则 `../../escape/x.txt` 以原样串命中 base 前缀误判信任域，acceptEdits 下越界写无 ask
   *  （本地分支 path.resolve 归一后才判，同输入会被 ask——安全对等性）；safePath 输出归一后形态。
   *  本地盘专属条款（settings.json 保护/worktree 拒写/dataDir 只读/userConfig 白名单/读围栏/会话目录
   *  登记）对远程形态不适用（登记演进）；用户 deny/allow 规则面（spec D5 同序）保留——specifiers 按
   *  远端 POSIX 串计（全 '/' 分隔，无本地 sep 换算）。 */
  private resolveSafeRemote(raw: unknown, tool: string): GuardDecision {
    const baseN = this.remoteRootBase!.replace(/\/+$/, '');
    // 归一先于信任域判定(fix round 2):'..' 逃逸形态归一后落域外,档位三档与本地分支同输入同行为
    const abs = posixNormalizedWithin(baseN, String(raw ?? ''));
    const trusted = abs === baseN || abs.startsWith(`${baseN}/`);
    const noLead = abs.startsWith('/') ? abs.slice(1) : abs;
    const relBase = baseN.startsWith('/') ? baseN.slice(1) : baseN;
    const rel = noLead.startsWith(`${relBase}/`) ? noLead.slice(relBase.length + 1) : noLead;
    const specifiers = [...new Set([noLead, rel, noLead.slice(noLead.lastIndexOf('/') + 1)])];
    if (this.permissions !== undefined && matchAnyRule(this.permissions.deny, tool, specifiers)) {
      return { allowed: false, reason: `COMMAND_DENIED: denied by user permissions rule: ${abs}` };
    }
    if (this.permissions !== undefined && matchAnyRule(this.permissions.allow, tool, specifiers)) {
      return { allowed: true, safePath: abs };
    }
    if (!WRITE_TOOL_NAMES.has(tool)) {
      // 读：D1 fence 缺省关且为本地盘围栏，远程形态不设（登记演进）——缺省全放与本地缺省语义对齐
      return { allowed: true, safePath: abs };
    }
    if (trusted) return { allowed: true, safePath: abs };
    const mode = this.guard.mode;
    if (mode === 'read-only') return { allowed: false, reason: READONLY_DENY };
    if (mode === 'full-access') return { allowed: true, safePath: abs };
    return {
      allowed: false,
      ask: true,
      askDir: abs.slice(0, Math.max(abs.lastIndexOf('/'), 1)) || '/',
      safePath: abs,
      reason: `COMMAND_DENIED: write outside trusted roots requires approval: ${abs}`,
    };
  }

  /** 派生带记忆 scope 的克隆（子智能体 fork 用）：其余依赖引用共享，仅 scope 收窄；原实例零突变 */
  withMemoryScope(scope: MemoryScope): SafetyChain {
    return new SafetyChain(this.guard, this.backend, this.root, scope, this.dataDirOverride, this.localBackend);
  }

  /** 域绑定链式注入：与构造第 5 参等价的换缝克隆——记忆判界随域；
   *  其余依赖引用共享，原实例零突变 */
  withDataDir(dataDir: string): SafetyChain {
    return new SafetyChain(this.guard, this.backend, this.root, this.memoryScope, dataDir, this.localBackend);
  }

  /** 派生换根克隆（隔离子智能体专用，规格 2026-09-23-subagent-worktree-isolation D6）：root 置换为专属树并携带
   * isolatedRoot 标记——exec 判界三查仅隔离子链生效；guard/backend/scope 引用共享，活动根态不继承（克隆从缺省态起步，子链 exec cwd 与路径判界天然锚树） */
  withRoot(root: string): SafetyChain {
    const child = new SafetyChain(this.guard, this.backend, root, this.memoryScope, this.dataDirOverride, this.localBackend);
    child.permissions = this.permissions;
    child.additionalDirs = this.additionalDirs;
    child.additionalHosts = this.additionalHosts;
    child.networkProxyPort = this.networkProxyPort;
    child.isolatedRootPath = root;
    try {
      child.isolatedRootReal = fs.existsSync(root) ? fs.realpathSync(root) : root;
    } catch {
      child.isolatedRootReal = root;
    }
    return child;
  }

  /** exec cwd 判定单点（规格 §11：exec 的 cwd 锚活动根）：活动根在场取活动根，缺省取装配根——
   * 链自身持态，主链/子链各自正确（子面 exec 经共享 executor 时不误锚主根） */
  execCwd(): string {
    return this.activeRootPath ?? this.root;
  }

  /** 远程形态外窥（host:'local' 路由面消费）：`ssh://` 会话=true——host 参数仅远程
   *  会话有分叉（本地形态 'local' 等价缺省，路由面零介入） */
  get isRemote(): boolean {
    return this.remoteRootBase !== undefined;
  }

  /** 宿主机执行 cwd（host:'local' 路由面）：会话 execCwd() 锚会话根（远程形态是 ssh:// 原串，
   *  喂本机 spawn 必炸）——宿主机替跑独立 cwd 语义=用户目录，命令面用绝对路径 */
  execCwdLocal(): string {
    return os.homedir();
  }

  /** 宿主机执行单点（host:'local' 显式路由）：镜像 run 的会话级闸门
   *  （execCommandAllowed 隔离树判界照走——fail-closed），两处分叉：①后端换本机实例；
   *  ②landlock wrap 跳过——可写根从会话根推导（远程形态是 ssh:// 字符串），对宿主机替跑无意义。
   *  只由显式 host:'local' 调用面触达，绝不静默回退（backend-factory 头注同源裁定） */
  async runLocal(cmd: string, opts?: ExecOpts): Promise<Result<ExecResult>> {
    const gate = this.execCommandAllowed(cmd);
    if (!gate.allowed) return Promise.resolve(fail('EXEC_OUT_OF_TREE', gate.reason));
    const cwd = opts?.cwd ?? this.execCwdLocal();
    const env = this.execEnvLocal();
    return this.localBackend.exec(cmd, { ...opts, cwd, ...(env !== undefined ? { env } : {}) });
  }

  /** env 凭据剥离出口（spec 2026-12-21-exec-isolation-analysis 路线 1）：denylist 剥凭据形态
   *  +SUNSHINEX_*（childEnvOf 单点）；full-access 档豁免（该档无 ask 通道，剥离=凭据类命令
   *  以裸报错失败的静默假失败——spec 路线 5 语义钉死）。本地执行面出口：远程 backend 不消费
   *  （跨机 env 无意义，run 内分流），外置 agent 面不经本出口（产品自沙箱假定）。
   *  消费面：前台 run/runLocal 内联注入 + 后台分支经 RuntimeSafetyGate.execEnv（tools.ts 视图） */
  execEnvLocal(): Record<string, string> | undefined {
    if (this.guard.mode === 'full-access') return undefined;
    return this.mergeNetProxyEnv(childEnvOf(process.env));
  }

  /**
   * 代理变量合并注入（隔离路线 3 注入单点，childEnvOf 之后覆写——宿主既有代理变量一并中和）：
   * policy on（networkPolicyEnabled，opt-in 红线复核⑦——off 时零行为变化）+ 代理端口在座
   * （装配期 startNetProxy 回填；off/远程会话恒 null）双闸齐备才注入。十字段：HTTP(S)_PROXY
   * 大小写四名 = 代理 URL；NO_PROXY/no_proxy 显式清空（空串覆写，防宿主继承旁路直连）；
   * ALL_PROXY/all_proxy 同 URL 覆写（防 socks 绕行）；npm_config_proxy/npm_config_https_proxy
   * 同 URL 覆写（npm 优先读这两名，不覆写即代理面在 npm 域静默旁路）。ssh 流（复核⑦用户面单一开关后半）：
   * GIT_SSH_COMMAND 未设时经 sshProxyHelper 探测命中注入 ProxyCommand（用户已设即尊重）。
   * 三消费链（前台 run/runLocal、后台 envAll）自动携带零消费方改动；full-access 豁免继承
   * execEnvLocal 前置分支（该档永不见代理 env——一期零削弱红线延续）。
   */
  private mergeNetProxyEnv(env: Record<string, string>): Record<string, string> {
    const port = this.networkProxyPort.value;
    if (!networkPolicyEnabled() || port === null) return env;
    const url = `http://127.0.0.1:${port}`;
    const merged: Record<string, string> = {
      ...env,
      HTTP_PROXY: url,
      HTTPS_PROXY: url,
      http_proxy: url,
      https_proxy: url,
      ALL_PROXY: url,
      all_proxy: url,
      npm_config_proxy: url,
      npm_config_https_proxy: url,
      NO_PROXY: '',
      no_proxy: '',
    };
    if (process.env.GIT_SSH_COMMAND === undefined) {
      const helper = sshProxyHelper(process.platform, process.env, (p) => fs.existsSync(p), port);
      if (helper !== null) merged.GIT_SSH_COMMAND = `ssh -o ProxyCommand="${helper.command}"`;
    }
    return merged;
  }

  /** RuntimeSafetyGate 视图：exec 围栏包装（前台在 run 内联；registry 注入的 gate 即链实例，fork 克隆自动携带）。
   *  生效后端由隔离口径单点解析（resolveIsolation 读取 isolation 设置并按真实探针判定，不可用诚实回落 host）：
   *  - landlock → landlockWrap（Linux 内核文件写围栏，无网络段；sandbox 总闸/探测均在 wrap 内把关）；
   *  - seatbelt → seatbeltWrap，网络形态随档：policy off 或 full-access → 'open' file-only（零网络段，网络行为
   *    与未包裹逐字节一致——网络策略是独立 opt-in 总闸；文件围栏默认随 auto 生效与 landlock 对等），其余
   *    （policy on 且非 full-access）→ 'deny' 一体形态（deny network* + 代理端口 loopback 放行；端口箱缺席
   *    窗=fail-closed，装配面注已登记接受面）；full-access + policy on 亦 'open'（零削弱红线）；
   *  - container/host 或隔离设置为 host → null（应用层安全链照常生效）。
   *  隔离设置为显式后端但本机探测不可用时 resolveIsolation 已回落 host（不谎报围栏）。 */
  async execWrap(_cmd: string): Promise<ExecOpts['wrap'] | null> {
    const isolation = await resolveIsolation();
    const roots = this.landlockWritableRoots();
    if (isolation === 'landlock') return landlockWrap(roots);
    if (isolation === 'seatbelt') {
      const policyOn = networkPolicyEnabled();
      const networkMode = policyOn && this.guard.mode !== 'full-access' ? 'deny' : 'open';
      return seatbeltWrap(roots, policyOn ? this.networkProxyPort.value : null, networkMode);
    }
    return null;
  }

  /** landlock 可写根（spec 5.4）：活动根/隔离根 ∪ 信任目录 ∪ 会话放行目录 ∪ ~/.sunshinex ∪ 数据目录 ∪ 系统临时目录 */
  private landlockWritableRoots(): string[] {
    const base = this.activeRootPath ?? (this.isolatedRootPath ?? this.root);
    return [base, ...this.additionalDirs, ...this.guard.sessionDirList(), userConfigDir(), dataDirReal(this.root), os.tmpdir()];
  }

  /**
   * 记忆写入窄口（规格 §4.2）：仅 <dataDir>/memory/** 放行，且总开关开启、scope 覆盖三者齐备；判定两侧同走 realpath 归一（数据目录自身含符号链接段时不误拒合法写入），符号链接逃逸仍被拒。
   * 返回**带原因的判定**而非裸 boolean：三种拒绝成因（总开关关闭 / 不在记忆子树内 / 越出本代理 scope）分别给出记忆侧可读原因，
   * 不再与「路径越出项目 root」共用文案——写窄口先于 root 内外分支定论时，调用方只能转述本方法的结论，笼统文案会让「开关在起作用」这一事实不可辨识。
   * 拒绝理由经工具结果入链（进模型上下文）→ 英文单语，不随 --language 分叉。
   */
  private memoryWriteAllowed(real: string): { allowed: true } | { allowed: false; reason: string } {
    if (!resolveMemoryConfig().autoMemory) {
      return {
        allowed: false,
        reason: 'memory write denied: auto memory is off',
      };
    }
    const dataDir = this.boundaryDataDirReal(); // 判界随域：注入域优先，缺席=既有推导
    if (isMemoryPath(dataDir, real) === null) {
      return {
        allowed: false,
        reason: 'memory write denied: outside the memory subtree (<dataDir>/memory/**)',
      };
    }
    if (this.memoryScope !== undefined && isMemoryPath(dataDir, real, this.memoryScope) === null) {
      return {
        allowed: false,
        reason: `memory write denied: outside the writable memory scope (${this.memoryScope})`,
      };
    }
    return { allowed: true };
  }

  /**
   * 技能写入窄口（channels §5.3，memoryWriteAllowed 同构）：仅 <dataDir>/skills/** 放行
   * （学习技能唯一写入面 learnedSkillsDir——skills.ts 单点落 <dataDir>/skills），总开关
   * resolveMemoryConfig().learnedSkills（技能沉淀开关，与记忆窄口 autoMemory 对齐同构）联动；
   * 无 scope 维度（学习技能按工作区隔离落盘，不存在子智能体收窄形态，路径形状即全部判据）。
   * 返回**带原因的判定**而非裸 boolean（memoryWriteAllowed 同款纪律）：拒绝成因（总开关关闭 /
   * 不在技能子树内）分别给出技能侧可读原因，不与「路径越出项目 root」共用文案；
   * 拒绝理由经工具结果入链（进模型上下文）→ 英文单语，不随 --language 分叉。
   */
  private skillsWriteAllowed(real: string): { allowed: true } | { allowed: false; reason: string } {
    if (!resolveMemoryConfig().learnedSkills) {
      return {
        allowed: false,
        reason: 'skills write denied: learned skills are off',
      };
    }
    if (!isSkillsPath(this.boundaryDataDirReal(), real)) {
      return {
        allowed: false,
        reason: 'skills write denied: outside the skills subtree (<dataDir>/skills/**)',
      };
    }
    return { allowed: true };
  }

  /** 用户配置根真实路径（存在段 realpathSync 归一，缺失/归一异常按字面回退——构造 rootReal 同法）：
   *  inUserConfig 信任域布尔与白名单判定共用本单点，防两处归一漂移 */
  private userConfigReal(): string {
    const cfg = userConfigDir();
    try {
      return fs.existsSync(cfg) ? fs.realpathSync(cfg) : cfg;
    } catch {
      return cfg;
    }
  }

  /**
   * userConfigDir 白名单判据（channels §5.3；dynamic-prompt-slots Task 17 扩容；creator-skills-cli §4.4 增 tmp/**）：
   * 写族路径 ∈ ~/.sunshinex/ 时仅七面放行——skills/**（用户级技能根）、
   * agents/**（用户级子智能体定义）、teams/**（预定义团队用户级根；会话级
   * <dataDir>/teams/<journalId>/ 板面运行态**不在此列**，随数据目录只读条款定论）、prompts/**
   * （用户级提示词槽位覆写档）、sunx/<模板id>/sunx.md（Sunx 章程模板窄口，形态由
   * sunxTemplateWriteAllowed 单点定）、tmp/**（创造暂存区：规格文件与插件草稿，不被自动加载/执行）、
   * AGENTS.md（单档）；其余一律恒拒。
   * 面锚定各根的 config 单点（userSkillsDir/userTeamsDir/sunxContainerDir/specDir，dirReal 同法归一——
   * 判界两侧同归一纪律），不在此重复拼接推导：skills/sunx 根带显式覆盖派生（SUNSHINEX_USER_SKILLS_DIR/
   * SUNSHINEX_SUNX_DIR），白名单面随单点同步移动，根挪出 userConfigDir 辖域时该路径不进本判定
   * （inUserConfig 门），按写分支档位定论。agents/**、prompts/**、AGENTS.md 三面 = userConfigDir
   * 本根首段字面拼接（无覆盖派生；权威落位 harness 侧 agentsDir/promptOverridePath 缺省形态）。
   * 三容器 data（projects/sunx/channels 的 data）均在白名单外——只读是本判定的
   * 自然子集，不再单列条款（sunx 容器例外仅模板窄口单文件形态：会话域 sess_ 目录与 data 子树排除）。
   */
  private userConfigWhitelistAllowed(real: string): boolean {
    const cfgReal = this.userConfigReal();
    if (real === cfgReal) return false; // 配置根本身非白名单（只读定性）
    if (isWithin(dirReal(userSkillsDir()), real)) return true;
    if (isWithin(path.join(cfgReal, 'agents'), real)) return true;
    if (isWithin(dirReal(userTeamsDir()), real)) return true;
    if (isWithin(path.join(cfgReal, 'prompts'), real)) return true;
    if (this.sunxTemplateWriteAllowed(real)) return true;
    if (isWithin(dirReal(specDir()), real)) return true;
    return real === path.join(cfgReal, 'AGENTS.md');
  }

  /** sunx 模板写窄口（spec §7）：仅 <userConfigDir>/sunx/<模板id>/sunx.md 形态放行——容器根消费
   *  sunxContainerDir 单点（SUNSHINEX_SUNX_DIR 覆盖随根），模板 id 走 kebab 规范（isValidTeamId 同款
   *  正则），会话域目录（sess_ 前缀 journalId）与 data 子树排除。
   *  容器内其余路径（实例持久化域）保持只读自然子集。 */
  private sunxTemplateWriteAllowed(real: string): boolean {
    const base = dirReal(sunxContainerDir());
    if (!isWithin(base, real)) return false;
    const rel = path.relative(base, real);
    const segs = rel.split(path.sep);
    return segs.length === 2 && segs[1] === 'sunx.md' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(segs[0] ?? '');
  }

  /**
   * 路径是否落在数据目录子树内（每次惰性求值对齐运行期求值先例，SUNSHINEX_DATA_DIR 测试可重定向）
   */
  private underDataDir(real: string): boolean {
    return isWithin(dataDirReal(this.root), real);
  }

  /** settings.json 两级硬保护判据（项目级 <root>/.sunshinex/settings.json + 全局 <userConfigDir>/settings.json）：
   *  两侧同走 realpath 归一（配置文件自身在符号链接路径上时不误判），文件缺失按字面路径比对（合法确定态） */
  private isProtectedSettingsPath(real: string): boolean {
    for (const p of [loadProjectSettings(this.root), loadGlobalSettings()]) {
      let candidate = p;
      try {
        candidate = fs.existsSync(p) ? fs.realpathSync(p) : p;
      } catch {
        /* 归一异常按字面比对 */
      }
      if (real === candidate) return true;
    }
    return false;
  }

  async run(cmd: string, opts?: ExecOpts): Promise<Result<ExecResult>> {
    const gate = this.execCommandAllowed(cmd);
    if (!gate.allowed) return Promise.resolve(fail('EXEC_OUT_OF_TREE', gate.reason));
    const wrap = await this.execWrap(cmd);
    const env = this.isRemote === true ? undefined : this.execEnvLocal();
    return this.backend.exec(cmd, { ...opts, ...(wrap !== null ? { wrap } : {}), ...(env !== undefined ? { env } : {}) });
  }

  /** 活动根（worktree 会话）：切换时防御性 realpath 沿构造先例；null=缺省（既有语义逐字节保持） */
  private activeRootPath: string | null = null;
  private activeRootReal: string | null = null;

  /** 隔离子链专属树（withRoot 设置；null=非隔离子链，判界零介入） */
  private isolatedRootPath: string | null = null;
  private isolatedRootReal: string | null = null;

  /** D5 用户规则（settings permissions 注入面）与 D3 信任目录集（原地变更保引用，fork 克隆共享同一实例） */
  private permissions: PermissionsConfig | undefined = undefined;
  private additionalDirs: string[] = [];

  /** 网络策略链面（隔离路线 3）：附加放行主机（permissions.additionalHosts 装配注入 + /add-host
   *  运行期通道，原地变更保引用，withRoot 克隆共享同一实例）与本地过滤代理端口持有箱（装配期
   *  startNetProxy **异步**回填——克隆可能在端口在座前分叉，箱以引用共享使克隆即见后到端口；
   *  value null=无注入——policy off/远程会话/收口摘除恒 null） */
  private additionalHosts: string[] = [];
  private networkProxyPort: { value: number | null } = { value: null };

  /** 隔离子链 exec 命令判界（规格 2026-09-23-subagent-worktree-isolation §5/D6，对标 CC v2.1.203）：
   * cwd 恒由程序锚树（execCwd），越树通道只剩命令文本——② git 指针参数越树拒；③ GIT_* 环境赋值/cd 越树拒；
   * 含运行期替换（$()`）/反引号）的 git 命令不可验证即拒（fail-closed）。非隔离子链零介入。
   * 拒绝 reason 经工具结果入链（进模型上下文）→ 英文单语 */
  execCommandAllowed(cmd: string): { allowed: true } | { allowed: false; reason: string } {
    if (this.isolatedRootReal === null) return { allowed: true };
    const base = this.isolatedRootPath ?? this.isolatedRootReal;
    const within = (p: string): boolean => {
      try {
        return isWithin(this.isolatedRootReal!, path.resolve(base, p));
      } catch {
        return false;
      }
    };
    const tokens = cmd.split(/\s+/).filter((t) => t.length > 0);
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const kv = /^(--git-dir|--work-tree)=(.*)$/.exec(t);
      if (kv) {
        if (!within(kv[2])) return { allowed: false, reason: `command rejected: git pointer escapes the isolated worktree: ${kv[2]}` };
        continue;
      }
      if (t === '--git-dir' || t === '--work-tree' || t === '-C' || t === '-c') {
        const v = tokens[i + 1];
        if (v !== undefined && !within(v) && t !== '-c') {
          return { allowed: false, reason: `command rejected: git pointer escapes the isolated worktree: ${v}` };
        }
        if (t === '-c' && v !== undefined && v.includes('=')) {
          const cfg = v.split('=');
          const key = cfg[0];
          const val = cfg.slice(1).join('=');
          if (key === 'core.worktree' && !within(val)) {
            return { allowed: false, reason: `command rejected: core.worktree escapes the isolated worktree: ${val}` };
          }
        }
        continue;
      }
      const env = /^(GIT_DIR|GIT_WORK_TREE|GIT_COMMON_DIR)=(.*)$/.exec(t);
      if (env) {
        if (!within(env[2])) return { allowed: false, reason: `command rejected: GIT_* env escapes the isolated worktree: ${env[2]}` };
        continue;
      }
      if (t === 'cd') {
        const v = tokens[i + 1];
        if (v !== undefined && !within(v)) return { allowed: false, reason: `command rejected: cd escapes the isolated worktree: ${v}` };
      }
    }
    if (/\$\(|`/.test(cmd) && /(^|\s|["'()])git(\s|$|["'])/.test(cmd)) {
      return { allowed: false, reason: 'command rejected: runtime-computed git command cannot be verified to stay inside the isolated worktree' };
    }
    return { allowed: true };
  }

  /** 工具结果跨链的唯一脱敏出口：stdout 与 stderr 统一过凭据模式集 */
  maskResult(_tool: string, result: ExecResult): ExecResult {
    return { ...result, stdout: maskText(result.stdout), stderr: maskText(result.stderr) };
  }

  /** 活动根原始路径只读视图（builtinTools exec cwd 接缝与 Harness 转发消费；T4 接线） */
  get activeRoot(): string | null {
    return this.activeRootPath;
  }

  /** 进入 worktree 会话：切换活动根（引用不重建即生效）；路径归一沿构造先例（存在段 realpath，异常原样回退） */
  enterWorktree(tree: string): void {
    try {
      this.activeRootReal = fs.existsSync(tree) ? fs.realpathSync(tree) : tree;
    } catch {
      this.activeRootReal = tree;
    }
    this.activeRootPath = tree;
  }

  /** 退出 worktree 会话：活动根复位为 null，判定序回落既有 root 语义 */
  exitWorktree(): void {
    this.activeRootReal = null;
    this.activeRootPath = null;
  }

  /** D5 用户规则注入（路径工具消费；Bash/mcp/web 通道在 guard PolicyEngine） */
  setPermissions(config: PermissionsConfig): void {
    this.permissions = config;
  }

  /** D3 信任目录集：realpath 归一（缺失锚定向上）；原地变更保引用——fork 克隆共享同一实例 */
  setAdditionalDirs(dirs: string[]): void {
    const normalized = dirs.map((d) => {
      try {
        const abs = path.resolve(d);
        let anchor = abs;
        while (!fs.existsSync(anchor)) anchor = path.dirname(anchor);
        return fs.realpathSync(anchor) + abs.slice(anchor.length);
      } catch {
        return path.resolve(d);
      }
    });
    this.additionalDirs.length = 0;
    this.additionalDirs.push(...normalized);
  }

  /** D3 追加单个信任目录（/add-dir 运行期通道；与 settings/CLI 三面同源） */
  addAdditionalDir(dir: string): void {
    this.setAdditionalDirs([...this.additionalDirs, dir]);
  }

  /** 网络策略附加主机注入（permissions.additionalHosts 装配面）：trim + 去重 + 去空（域名域无
   *  路径归一——大小写与后缀归一在匹配面 net-rules）；原地变更保引用，withRoot 克隆共享同一实例 */
  setAdditionalHosts(hosts: string[]): void {
    const normalized = [...new Set(hosts.map((h) => h.trim()).filter((h) => h.length > 0))];
    this.additionalHosts.length = 0;
    this.additionalHosts.push(...normalized);
  }

  /** 附加主机运行期追加单条（/add-host 通道；与 settings 装配面同源） */
  addAdditionalHost(host: string): void {
    this.setAdditionalHosts([...this.additionalHosts, host]);
  }

  /** 附加主机只读视图（装配/观测面消费） */
  additionalHostsView(): readonly string[] {
    return this.additionalHosts;
  }

  /** 出网规则全集（本地过滤代理 hosts 回调现场求值单点）：loopback 显式 allowlist（复核⑦）∪
   *  缺省注册表 ∪ 附加主机——回调持有方改表即时生效，无需重启代理 */
  defaultNetHostsView(): readonly string[] {
    return [...LOOPBACK_HOSTS, ...DEFAULT_ALLOWED_HOSTS, ...this.additionalHosts];
  }

  /** 代理端口回填（装配期 startNetProxy 异步在座；收口摘除置 null——null=零注入）。
   *  持有箱原地写值：withRoot 克隆共享同一箱引用，后到端口对克隆同样生效 */
  setNetworkProxyPort(port: number | null): void {
    this.networkProxyPort.value = port;
  }
}
