import * as path from 'node:path';
import { PolicyEngine } from './policy';
import { READONLY_WHITELIST, PermissionMode, DESTRUCTIVE_COMMANDS, DESTRUCTIVE_PIPE, WRITE_TOOL_NAMES, READONLY_DENY, BROWSER_PROCESS_IMAGES } from './modes';
import { resolveWebSearchEndpoint } from './websearch-endpoint';
import { ApprovalDecision, ApprovalRequest } from '../../types';
import { isWithin } from '../../paths';
import { isSafeCreatorCliCommand } from './cli-allow';
import type { McpSafetyDecl } from '../../config/plugins';

export type GuardDecision =
  | { allowed: true; safePath?: string }
  | { allowed: false; reason: string; /** acceptEdits 模式 ask 标记：非硬底线拒绝，可被 asker 交互豁免 */ ask?: boolean; askDir?: string; safePath?: string };

/** PreToolUse 决策点（enforcement 层） */
export class SecurityGuard {
  constructor(
    private policy: PolicyEngine = new PolicyEngine(),
    private modeName: PermissionMode = 'acceptEdits',
    /** 已登记 MCP 服务器名（源自项目级 .sunshinex/mcp.json 与全局 ~/.sunshinex/mcp.json，项目遮蔽全局）；空 = mcp__ 工具全禁 */
    private mcpServers: string[] = [],
  ) {}

  /** 插件 safety 声明表（spec §2.4 声明式安全三类；Task 9 接线：harness 构造期注入 pluginMcpServers 合成产物）。
   *  空表 = 全部 mcp__ 工具走通用 MCP 审批面（用户 mcp.json 的 server 与未声明插件零变化）。 */
  private mcpSafety: Record<string, McpSafetyDecl> = {};
  setMcpSafety(map: Record<string, McpSafetyDecl>): void {
    this.mcpSafety = map;
  }

  /** 登记名单运行期对齐（MCP 会话内热载）：mcp.json 变更经 harness mcpReady 同步重注册后
   *  调用——新 server 工具才放行、移除/停用 server 名单同步收口（防已卸载 server 的残留工具被放行）。
   *  整表替换语义（调用方传合并后全量名单），与构造期名单同源同形 */
  setMcpServers(names: string[]): void {
    this.mcpServers = names;
  }

  /** `mcp__<server>__<tool>` 拆解后按 server 声明归类三类：act → confirm → observe（同工具名落入多类时取最严问线，
   *  fail-closed 取向）。server 未声明或工具名三类均未命中返回 undefined——调用方落穿通用面，未声明路径零变化。 */
  private mcpSafetyClass(tool: string): 'act' | 'confirm' | 'observe' | undefined {
    const rest = tool.slice('mcp__'.length);
    const sp = rest.indexOf('__');
    if (sp < 0) return undefined;
    const decl = this.mcpSafety[rest.slice(0, sp)];
    if (decl === undefined) return undefined;
    const name = rest.slice(sp + 2);
    if (decl.act?.includes(name)) return 'act';
    if (decl.confirm?.includes(name)) return 'confirm';
    if (decl.observe?.includes(name)) return 'observe';
    return undefined;
  }

  preToolUse(tool: string, input: unknown): GuardDecision {
    const specifier = this.extractSpecifier(tool, input);
    const decision = this.policy.decide(tool, specifier);

    if (decision === 'deny') return { allowed: false, reason: 'COMMAND_DENIED: deny rule matched' };
    if (tool === 'Bash' && this.isDestructiveCommand(specifier)) {
      return { allowed: false, reason: `COMMAND_DENIED: destructive command blocked by safety floor: ${specifier.slice(0, 80)}` };
    }
    // 自进程/浏览器击杀底线与破坏性命令同级：任何权限模式生效、allow 规则不豁免——免审批 ≠ 免策略
    if (tool === 'Bash' && this.isSelfOrBrowserKill(specifier)) {
      return { allowed: false, reason: `COMMAND_DENIED: killing the host app or the user's browser processes is blocked by safety floor (kill only processes you started, by their PID): ${specifier.slice(0, 80)}` };
    }
    // 类别硬底线与破坏性命令同级：先于 allow 规则求值，策略规则不可豁免；full-access 模式同样不豁免（免审批 ≠ 免策略）
    if (tool === 'WebFetch') {
      const denied = this.checkWebFetch(input);
      if (denied) return denied;
    }
    // WebSearch 无用户 URL 入参，判界对象是引擎端点主机（与 Provider 同源解析，见 checkWebSearch）
    if (tool === 'WebSearch') {
      const denied = this.checkWebSearch();
      if (denied) return denied;
    }
    if (tool.startsWith('mcp__')) {
      const server = tool.split('__')[1] ?? '';
      if (!this.mcpServers.includes(server)) {
        return { allowed: false, reason: `COMMAND_DENIED: MCP server not registered, external tools denied by default: ${server || '(empty)'}` };
      }
      // 声明式插件安全契约（spec §2.4，Task 9）：safety 三类的通用消费单点。次序依据：deny 规则已在函数开头
      // policy.decide 处先行返回（observe 早退不越过 deny）；本早退先于后段档位处理（read-only 闸门/allow 短路/
      // ask 面）——act 的「full-access 不豁免」即此机制
      const cls = this.mcpSafetyClass(tool);
      if (cls === 'observe') return { allowed: true };
      if (cls === 'act') {
        // 档位语义：act 类直执行工具 full-access 自动授权、acceptEdits 弹确认、
        // read-only 拒绝（full-access 弹卡会打断全自动桌面/浏览器流）
        if (this.mode === 'read-only') return { allowed: false, reason: 'COMMAND_DENIED: read-only mode denies plugin action tools' };
        if (this.mode === 'full-access') return { allowed: true };
        return { allowed: false, ask: true, reason: 'COMMAND_DENIED: plugin action tools require approval in acceptEdits mode' };
      }
      // confirm 不在此处理：落穿既有 policy ask 面（read-only 闸门拒/full-access 自动放行/acceptEdits ask+会话
      // always，经 preToolUseAsync 复用既有 sessionAllows），零新状态
    }
    // ask_question 即问询通道本身（零 IO 副作用，AskQuestion 线 D4/D7）：三档放行——
    // read-only 下的澄清式提问是对标 CC AskUserQuestion 的核心场景；deny 规则与破坏性硬底线仍先行
    if (tool === 'ask_question') return { allowed: true };
    // surface_call（A2UI renderer 函数 RPC）：只执行声明式 catalog 函数，无直接 IO 副作用；三档放行
    if (tool === 'surface_call') return { allowed: true };
    // todo_write（todo_write 规格 D4）：零 IO 副作用的进程内状态写，三档放行（对标 ask_question/spawn 先例）；
    // deny 规则与破坏性硬底线仍先行
    if (tool === 'todo_write') return { allowed: true };
    // exit_plan（泛化提案工具）：guard 恒放行——审批面=计划卡本体（宿主弹卡,
    // 按钮集按当前档自适应）
    if (tool === 'exit_plan') return { allowed: true };
    // create_scheduled_task（会话中创建）：定时任务定义面=零直接 IO
    // （只落 schedules.json 配置）；任务执行权限由当前输入框 mode 继承（工具面无 root/effort/mode
    // 参数，只降不升）。三档放行——否则 read-only 被只读闸门拒、acceptEdits 挂审批卡，无法配置
    // 一条与输入框同档的任务。deny 规则与破坏性硬底线仍先行。
    if (tool === 'create_scheduled_task') return { allowed: true };
    // worktree 工具（规格 D7）：deny 规则仍先行；单发独占由 reactor 并行闸门承载；
    // 免审批对标 spawn 先例（建树/切换活动根产物全在数据目录，非破坏性副作用）；read-only 闸门：
    // create/exit 拦截（写语义：建树+切换活动根），list 只读放行（与 Read/Grep/Glob 同列白名单语义）
    if (tool === 'worktree') {
      const action = typeof input === 'object' && input !== null ? String((input as { action?: unknown }).action ?? '') : '';
      if (action === 'list') return { allowed: true };
      if (this.mode === 'read-only') return { allowed: false, reason: READONLY_DENY };
      return { allowed: true };
    }
    // read-only 只读闸门：先于 allow 短路求值——allow 免批规则不放宽 read-only 只读（task 1 ⑤a）
    if (this.mode === 'read-only') {
      if (tool !== 'Read' && tool !== 'Grep' && tool !== 'Glob') {
        return { allowed: false, reason: READONLY_DENY };
      }
      return { allowed: true };
    }
    if (decision === 'allow') return { allowed: true };

    // decision === 'ask'
    // O3 观测面（干预需求口径）：ask 决策发生即计数——full-access 自动放行形态也计（基准集「人工干预次数」
    // 的权限面：headless 下审批不真实发生,计的是「若有实时审批会有几次打断」）；deny 不计（非干预）
    this.askDecisions += 1;
    // full-access：不询问用户，自动批准未 deny 的操作（deny 规则仍拦截），即「最大权限」
    if (this.mode === 'full-access') return { allowed: true };
    // acceptEdits 模式：只读白名单放行，其余 ask（阶段一 CLI 未实现交互，ask 视为放行只读、拒绝写）
    if (tool === 'Bash' && this.isReadonlyCommand(specifier)) return { allowed: true };
    // 首方 CLI 安全放行（creator skills 会话内调用 sunshinex）：简单命令+白名单子命令免审批；
    // deny 规则、破坏性/自进程击杀底线与 read-only 闸门均已先行
    if (tool === 'Bash' && isSafeCreatorCliCommand(specifier)) return { allowed: true };
    if (tool === 'Read' || tool === 'Grep' || tool === 'Glob') return { allowed: true };
    // 行为变更①（spec 5.1 写分支）：path 形态的写族（write/edit）直放——acceptEdits 审批下放安全链（链持归一路径与目录粒度会话放行）。
    // 仅限带 path 的路径写工具；无 path 的结构化入参（memory_write 同族形态）保留 guard 层 ask（同族非别名，逐字任务口径）
    if (WRITE_TOOL_NAMES.has(tool) && this.hasPathInput(input)) return { allowed: true };
    // spawn 无直接 IO 副作用（派生即编排；子智能体内部每个工具调用独立过安全链），acceptEdits 下免审批放行
    if (tool === 'spawn') return { allowed: true };
    // task_stop / agent_team_task_stop：账本或板态操作，零直接 IO 副作用（进程组终止经由账本已登记的 stop 句柄），acceptEdits 下免审批对齐 spawn 先例
    if (tool === 'task_stop' || tool === 'agent_team_task_stop') return { allowed: true };
    // task_wait / agent_team_task_wait：等待面回执读账本/板态，零直接 IO 副作用，acceptEdits 下免审批对齐 task_stop 先例
    if (tool === 'task_wait' || tool === 'agent_team_task_wait') return { allowed: true };
    return { allowed: false, ask: true, reason: 'COMMAND_DENIED: acceptEdits mode requires interactive confirmation' };
  }

  private asker?: (req: ApprovalRequest) => Promise<ApprovalDecision>;
  /** 会话级 always 登记面（内存态；会话结束由调用方 clearSessionAllows，不落盘）。键经 allowKey 归一 */
  private sessionAllows = new Set<string>();

  /** 放行登记键：Bash 归一为命令族（首 token basename，放行 npm run build 即放行本会话 npm 族），其余工具用 subject 原样（path/url）。
   *  空 subject 一律并入工具规范名（`<tool>:`）：键空间必须至少含工具身份——否则 `''` 成为跨工具族的公共键，
   *  一次 always（如无 path/url/query 入参的记忆写入或 MCP 工具）会连带放行本会话内所有「键同为空」的其它工具。
   *  host 维度（远程会话本机访问）：host:'local' 的审批键带前缀——「总是放行」不跨机器复用
   *  （同一命令族在远程主机放行过，不等于宿主机替跑也放行；机器身份是安全参数不是显示参数） */
  private allowKey(tool: string, subject: string, host?: string): string {
    const prefix = host !== undefined ? `${host}:` : '';
    if (subject === '') return `${prefix}${tool}:`;
    if (tool !== 'Bash') return `${prefix}${subject}`;
    const first = subject.trim().split(/\s+/)[0] ?? '';
    const base = first.split('/').pop() ?? first;
    return base === '' ? `${prefix}${tool}:` : `${prefix}${base}`;
  }
  private seq = 0;
  /** ask 决策累计（askCount 数据源；进程内生命周期） */
  private askDecisions = 0;

  /** 会话目录放行集（spec 5.1 会话放行集；默认=非本机会话目录）。本机集合单列：远程会话
   *  host:'local' 的 always 只登记本机目录——本机放行不跨机器复用，也不进会话 landlock 可写根 */
  private readonly sessionDirAllows = new Set<string>();
  private readonly sessionDirAllowsLocal = new Set<string>();

  /** 档位临时覆盖（计划模式规划轮 read-only;enter/exit 配对,try/finally 由调用方保证）：
   *  判定面按覆盖值;轻量字段不重建 runtime,运行中模式切换本就 409/禁用,覆盖期无并发源（spec §4.1） */
  private override: PermissionMode | undefined;
  enterModeOverride(mode: PermissionMode): void { this.override = mode; }
  exitModeOverride(): void { this.override = undefined; }
  /** override 活跃外窥（轻量切档边界):规划轮 read-only 覆盖在座=true——真档 setBaseMode
   *  活改在此窗口被遮蔽到 exitReadOnly,serve setMode 边界据此 busy 不放开 */
  get overrideActive(): boolean { return this.override !== undefined; }

  /** 基档切换通道（spec §4.4 批准落档:计划批准续段/宿主消费;Task8 审查裁定——只回执不实切被推翻）：
   *  运行中模式切换的 409 纪律由宿主保证（guard 判定面无并发写源） */
  setBaseMode(mode: PermissionMode): void { this.modeName = mode; }

  /** 当前权限模式（链侧消费：读/写分支按档位定论，spec 5.1）：覆盖优先，缺省回落基档 modeName */
  get mode(): PermissionMode {
    return this.override ?? this.modeName;
  }

  /** 会话目录集合分派：host='local' 走本机集合，缺省/其余走默认集合 */
  private dirSet(host?: string): Set<string> {
    return host === 'local' ? this.sessionDirAllowsLocal : this.sessionDirAllows;
  }

  /** 'always' 目录登记（spec 5.1 会话放行集；链侧 realpath 归一后传入；host='local' 记本机集合） */
  allowSessionDir(dir: string, host?: string): void {
    this.dirSet(host).add(dir);
  }

  /** 会话目录放行判据：real 落在任一已登记目录内（含自身）；host='local' 只听本机集合 */
  sessionDirAllowed(real: string, host?: string): boolean {
    for (const dir of this.dirSet(host)) {
      if (real === dir || isWithin(dir, real)) return true;
    }
    return false;
  }

  /** landlock 可写根消费（spec 5.4：工具面与 exec 面对齐同一目录集；仅默认集合，本机集合不进会话围栏） */
  sessionDirList(): string[] {
    return [...this.sessionDirAllows];
  }

  /** 审批请求 id 单点（链侧发起的 ask 复用同一序号空间） */
  nextApprovalId(): string {
    return `ap-${++this.seq}`;
  }

  /** ask 决策计数（O3 观测面）：policy 判 ask 的次数，含 full-access 自动放行形态——「人工干预次数」
   *  权限面口径（run-loop 结果 JSON approvals 字段数据源）；deny/allow 不计 */
  askCount(): number {
    return this.askDecisions;
  }

  /** 链侧发起的 ask 决策通道（spec 5.1 写/读分支）：asker 缺失返回 null（宁停不误，调用方维持原拒绝） */
  async resolveAsk(req: ApprovalRequest): Promise<ApprovalDecision | null> {
    if (!this.asker) return null;
    try {
      return await this.asker(req);
    } catch {
      return null;
    }
  }

  setAsker(asker?: (req: ApprovalRequest) => Promise<ApprovalDecision>): void {
    this.asker = asker;
  }

  clearSessionAllows(): void {
    this.sessionAllows.clear();
    this.sessionDirAllows.clear();
    this.sessionDirAllowsLocal.clear();
  }

  /** 审批机器身份提取（远程会话本机访问）：工具入参显式 `host:'local'` 时返回 'local'——
   *  审批卡徽标与会话放行键分离共用此单点；缺席=会话缺省后端不标记 */
  private approvalHost(input: unknown): string | undefined {
    if (typeof input === 'object' && input !== null && (input as { host?: unknown }).host === 'local') return 'local';
    return undefined;
  }

  /** 异步决策：与 preToolUse 同口径；仅 acceptEdits ask 标记拒绝接入 asker（deny/硬底线不被交互豁免，宁停不误） */
  async preToolUseAsync(tool: string, input: unknown): Promise<GuardDecision> {
    const sync = this.preToolUse(tool, input);
    if (sync.allowed) return sync;
    if (!sync.ask) return sync;
    const subject = this.approvalSubject(tool, input);
    const host = this.approvalHost(input);
    // 会话级放行对所有审批类工具生效（此前仅 Bash 且按完整命令行匹配，'a' 后同族命令仍逐步询问）
    if (this.sessionAllows.has(this.allowKey(tool, subject, host))) return { allowed: true };
    if (!this.asker) return sync;
    const req: ApprovalRequest = {
      id: this.nextApprovalId(),
      kind: tool === 'Bash' ? 'command' : tool.startsWith('mcp__') ? 'mcp' : tool === 'WebFetch' ? 'webfetch' : tool === 'WebSearch' ? 'websearch' : 'write',
      subject,
      reason: sync.reason, // 携原判定语(acceptEdits 交互面/插件 act 强制问线各自如实)
      ...(host !== undefined ? { host } : {}),
    };
    let d: ApprovalDecision;
    try {
      d = await this.asker(req);
    } catch (e) {
      return { allowed: false, reason: `COMMAND_DENIED: asker failed (${e instanceof Error ? e.message : String(e)})` };
    }
    if (d === 'deny') return { allowed: false, reason: 'COMMAND_DENIED: rejected by user' };
    if (d === 'always') this.sessionAllows.add(this.allowKey(tool, subject, host));
    return { allowed: true };
  }

  /** 审批 subject 提取：Bash 取命令行，write 类取 path，webfetch 取 url，websearch 取 query；
   *  path/url/query 三者全缺时退到结构化入参摘要（`<type>: <description|正文首行>`）——memory_write 一类无路径入参的写工具
   *  必须给出非空且看得出「在写什么」的 subject（空 subject 的卡片只有一行空白，空键的会话放行又会跨内容命中）。 */
  private approvalSubject(tool: string, input: unknown): string {
    if (tool === 'Bash') return this.extractSpecifier(tool, input);
    if (typeof input === 'object' && input !== null) {
      const p = (input as { path?: unknown }).path;
      if (typeof p === 'string') return p;
      const u = (input as { url?: unknown }).url;
      if (typeof u === 'string') return u;
      const q = (input as { query?: unknown }).query;
      if (typeof q === 'string') return q;
      const structured = structuredSubject(input);
      if (structured !== '') return structured;
    }
    return this.extractSpecifier(tool, input);
  }

  private extractSpecifier(tool: string, input: unknown): string {
    if (tool === 'Bash' && typeof input === 'object' && input !== null) {
      const cmd = (input as { command?: unknown }).command;
      return typeof cmd === 'string' ? cmd : '';
    }
    if (typeof input === 'string') return input;
    return '';
  }

  /** Write 直放分支的入参形态判定：入参含 string path 字段即视为路径写工具（builtin write/webfetch 形态）；
   *  memory_write 一类无 path 的结构化入参不命中，保留 guard 层审批（会话放行键为 type:description，不跨内容） */
  private hasPathInput(input: unknown): boolean {
    return typeof input === 'object' && input !== null && typeof (input as { path?: unknown }).path === 'string';
  }

  private isReadonlyCommand(specifier: string): boolean {
    const first = specifier.trim().split(/\s+/)[0] ?? '';
    const base = first.split('/').pop() ?? first;
    if (!READONLY_WHITELIST.includes(base)) return false;
    // 债 D22：重定向/tee 使白名单命令产生写效果（echo pwned > ~/.bashrc 借 echo 免审批直放，而 ~/.sunshinex
    // 在 landlock 可写根内，内核围栏亦不拦），首 token 判据失效；命中即不豁免降为 ask——
    // 误伤方向只是多一次审批，漏放方向是任意写文件，安全侧取舍。
    // `>` 覆盖 >> 与 2> 等一切重定向形态；`\btee\b` 捕获管道侧写（cat a | tee b）。
    if (specifier.includes('>') || /\btee\b/.test(specifier)) return false;
    return true;
  }

  /** 破坏性命令底线：首 token basename 归一（防 /bin/rm 绕过）；递归删除/写盘/电源/下载执行管道即拒（spec 2.2） */
  private isDestructiveCommand(cmd: string): boolean {
    const tokens = cmd.trim().split(/\s+/);
    const first = tokens[0] ?? '';
    const base = first.split('/').pop() ?? first;
    if (base === 'rm') {
      const recursive = tokens.slice(1).some((t) => t === '--recursive' || /^-[a-zA-Z]*[rR]/.test(t));
      if (recursive) return true;
    }
    if (base.startsWith('mkfs')) return true;
    if (DESTRUCTIVE_COMMANDS.includes(base)) return true;
    return DESTRUCTIVE_PIPE.test(cmd);
  }

  /** 自进程/浏览器击杀底线（2026-12-21 用户报障「重启浏览器把应用带重启」的结构闸）：桌面端应用=
   *  内置浏览器=daemon 宿主同进程（shell/src/daemon.ts「壳主进程即 daemon 宿主」）,网页端 GUI 页签
   *  住在用户浏览器里——按映像名整族杀或按 PID 杀自身/父进程都是不可逆自毁,浏览器工具面杀不到
   *  （CDP facade 禁 Browser.close）,命令面由此闸封死。按 PID 杀自己拉起的进程不受影响（测试清理
   *  等既有流零感知）。脚本语言/wmic/命令替换等绕行形态不逐个追——底线是防轻率误伤面,与 curl|sh
   *  同口径（CC 同款诚实边界：safety floor isn't a security boundary） */
  private isSelfOrBrowserKill(cmd: string): boolean {
    const tokens = cmd.trim().split(/\s+/);
    const first = tokens[0] ?? '';
    const base = (first.split(/[\\/]/).pop() ?? first).toLowerCase();
    const unquote = (t: string): string => t.replace(/^["']|["']$/g, '');
    const imageOf = (t: string): string => unquote(t).toLowerCase().replace(/\.exe$/, '');
    const ownPids = new Set([String(process.pid), String(process.ppid)]);
    const ownImage = path.basename(process.execPath).toLowerCase().replace(/\.exe$/, '');
    const protectedImage = (img: string): boolean => BROWSER_PROCESS_IMAGES.has(img) || img === ownImage;
    if (base === 'taskkill') {
      const targets = tokens.slice(1).map((t) => t.toLowerCase());
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i] ?? '';
        if ((t === '/pid' || t === '-pid') && ownPids.has(targets[i + 1] ?? '')) return true;
        if ((t === '/im' || t === '-im') && protectedImage(imageOf(targets[i + 1] ?? ''))) return true;
      }
      return false;
    }
    if (base === 'kill') return tokens.slice(1).some((t) => ownPids.has(t));
    if (base === 'pkill' || base === 'killall') {
      return tokens.slice(1).some((t) => {
        if (t.startsWith('-')) return false;
        return protectedImage(imageOf(t));
      });
    }
    if (/(?:^|[\\/])(?:powershell|pwsh)(?:\.exe)?$/i.test(first) || base === 'stop-process') {
      const name = /-Name\s+["']?([^\s"']+)/i.exec(cmd);
      if (name !== null && protectedImage(imageOf(name[1] ?? ''))) return true;
      const id = /-Id\s+(\d+)/i.exec(cmd);
      if (id !== null && ownPids.has(id[1] ?? '')) return true;
    }
    return false;
  }

  /** webfetch 卫生底线：URL 合法 → 仅 http/https（不做域名限制）；返回拒绝决策，放行返回 null */
  private checkWebFetch(input: unknown): GuardDecision | null {
    let raw = '';
    if (typeof input === 'object' && input !== null) raw = String((input as { url?: unknown }).url ?? '');
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return { allowed: false, reason: 'COMMAND_DENIED: invalid WebFetch URL' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { allowed: false, reason: `COMMAND_DENIED: WebFetch allows http/https only: ${parsed.protocol}` };
    }
    return null;
  }

  /** websearch 卫生底线：判界对象是引擎端点（与 Provider 同源解析，见 websearch-endpoint）——端点非法或非 http/https 即拒 */
  private checkWebSearch(): GuardDecision | null {
    let parsed: URL;
    try {
      parsed = new URL(resolveWebSearchEndpoint());
    } catch {
      return { allowed: false, reason: 'COMMAND_DENIED: invalid WebSearch endpoint' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { allowed: false, reason: `COMMAND_DENIED: WebSearch allows http/https endpoints only: ${parsed.protocol}` };
    }
    return null;
  }
}

/**
 * 结构化入参摘要（approvalSubject 的无 path/url/query 兜底单点）：`<type>: <摘要>`，摘要取 description、缺省取 content 首行；
 * 截 80 字符且只取首行——审批卡片单行展示，subject 同时充当会话放行键，须看得出「在写什么」。
 * 三字段全缺返回 `''`（调用方退回既有 extractSpecifier 语义，空 subject 的跨族风险由 allowKey 的 `<tool>:` 兜住）。
 */
function structuredSubject(input: object): string {
  const obj = input as { type?: unknown; description?: unknown; content?: unknown };
  const type = typeof obj.type === 'string' ? obj.type.trim() : '';
  const raw =
    typeof obj.description === 'string' && obj.description.trim() !== ''
      ? obj.description
      : typeof obj.content === 'string'
        ? obj.content
        : '';
  const summary = (raw.trim().split('\n')[0] ?? '').trim();
  return [type, summary].filter((s) => s !== '').join(': ').slice(0, 80);
}
