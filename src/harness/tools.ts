import { ToolSpec, ToolCategory, ToolInput, ToolExecutor, ExecResult, ExecOpts, PromoteGate } from '../types';
import { Result, ok, fail } from '../result';
import { SafetyChain } from './security/chain';

/** 内置工具名（小写）→ 安全链规范名：guard/policy 沿用 Bash/Read/Grep/Glob/Write 语法 */
const CANONICAL_TOOL_NAMES: Record<string, string> = {
  exec: 'Bash',
  read: 'Read',
  write: 'Write',
  edit: 'Edit',
  grep: 'Grep',
  glob: 'Glob',
  webfetch: 'WebFetch',
  websearch: 'WebSearch',
  skill: 'Read', // 技能正文加载=只读读取技能文件，归 Read 族（read-only 可读、acceptEdits 免审批）
  // 记忆写入与 Write 同族（规格 §3.7）：acceptEdits 走审批（无 asker 拒绝）、full-access 放行、read-only 只读闸门拒绝；
  // 不新增安全族——写窄口/审批/plan 语义全部沿用既有一份实现
  memory_write: 'Write',
};

/** 工具呈现元数据（D26/J1：呈现知识自 TUI 硬编码表下泄至注册表）——调用行动词与 target 代表字段。
 *  纯用户面呈现数据，绝不进模型侧 tools schema（reactor 装配面与 toWireTools 只取 name/description/
 *  parameters，前缀缓存零影响）；MCP 注册的工具不声明（TUI 侧 mcp__ 前缀统一 MCP 呈现） */
export interface ToolDisplayMeta {
  /** 调用行动词（英文步骤标识，如 READ/FETCH/SPAWN） */
  readonly verb: string;
  /** target 代表字段（按序取首个非空字符串值；缺省回 TUI 候选字段序） */
  readonly targetFields?: readonly string[];
}

export interface RegisteredTool extends ToolSpec {
  category: ToolCategory;
  executor: ToolExecutor;
  /** 呈现元数据（可选，D26/J1）：未声明时 displayMeta() 以工具名大写派生缺省动词（对齐 TUI 原地
   *  fallback 语义——纯名字工具零声明即正确呈现） */
  readonly display?: ToolDisplayMeta;
  /** 结果整读特性（可选）：声明后批次执行面的观察行对该工具免 2000 字符截断——语义面为「模型必须整读」
   *  的输出（skill 策划全文、子智能体结论、task_wait 回执）；上下文超限由反应式压缩兜底（CLAUDE.md §12），
   *  不是截断口的职责 */
  readonly fullObservation?: boolean;
}

/** 工具域带码错误：executor 以业务错误码中止执行（registry 转译为同码 Result.fail，降级语义不再笼统 EXEC_FAILED） */
/** JSON null / 字面 "null"/"undefined"（可选空串）缺席判定单点（D63 三份收敛）：spawn 归一与团队
 *  工具参解析同族——includeEmpty=空串并入缺席面（taskboard 族语义；spawn 族空串为合法值故不含） */
export function jsonAbsent(v: unknown, includeEmpty = false): boolean {
  return v === null || v === 'null' || v === 'undefined' || (includeEmpty === true && v === '');
}

export class CodedToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** isError 随行图片（dataURL，MCP isError 截屏回流）：错误结果亦可带图，图片通道（Task 2 BatchRunner 回发）据错误对象提取 */
    readonly images?: string[],
  ) {
    super(message);
  }
}

/** 入参 null 键剥离单点（执行边界归一）：仓内工具 schema 约定「可选项以 null 联合进 required」
 *  （function calling strict 兼容口径）——严格守约的端点（DeepSeek V3.2 等）对缺省可选项**必发字面 null**
 *  而非省键；null 是「缺席标记」不是值（真值 null 语义在工具面不存在），安全链评估与 executor 前统一剥键。
 *  模型侧把 "null" 当字符串发的病走各工具自己的归一（如 spawn 的 normalizeSpawnInput），此处只收 JSON null */
export function stripNullInputArgs(input: ToolInput): ToolInput {
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === null) {
      changed = true;
      continue;
    }
    out[k] = v;
  }
  return changed ? (out as ToolInput) : input;
}

/** host:'local' 显式宿主机路由谓词单点（exec/run/read 三消费点同源）：仅远程会话分叉——本地
 *  形态该参数等价缺省；显式参数不静默回退，不加 host 的调用严格走会话后端 */
export function hostLocalRequested(input: ToolInput, isRemote: boolean): boolean {
  return input.host === 'local' && isRemote;
}

/** 统一执行面：工具注册表（工具只声明，不直接执行） */
export class ToolRegistry {
  private tools = new Map<string, RegisteredTool>();
  /** O6 工具误用观测（Anthropic ACI「test how the model uses your tools」）：执行面结果分桶计数——
   *  ok=成功;错误码桶（INVALID_ARG=模型传参误用主信号/COMMAND_DENIED=策略拒绝/TOOL_NOT_FOUND=
   *  工具名幻觉/EXEC_FAILED=运行失败）随 run 结果 JSON 出报,经基准集回流工具描述与提示词迭代。
   *  实例独立计数（derive 子面自带,子智能体调用不聚合进父面——聚合面留后续批次） */
  private usage = { calls: 0, byOutcome: {} as Record<string, number> };

  private countOutcome(outcome: string): void {
    this.usage.calls += 1;
    this.usage.byOutcome[outcome] = (this.usage.byOutcome[outcome] ?? 0) + 1;
  }

  /** 执行面观测快照（O6）：run-loop 结果 JSON 与基准集报告的消费源 */
  usageStats(): { calls: number; byOutcome: Record<string, number> } {
    return { calls: this.usage.calls, byOutcome: { ...this.usage.byOutcome } };
  }

  register(spec: RegisteredTool): void {
    this.tools.set(spec.name, spec);
  }

  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  /** 派生子集面（浅克隆，executor 引用共享——工具无状态、安全链执行期注入）：
   * only 按名取交集（未知名静默忽略，未知名校验属 spawn 输入面职责）、exclude 剔除；
   * 无参即全量克隆，供 fork 装配点在克隆面上做排除收口，原 registry 零突变 */
  derive(opts?: { exclude?: string[]; only?: string[] }): ToolRegistry {
    const child = new ToolRegistry();
    const only = opts?.only;
    const exclude = new Set(opts?.exclude ?? []);
    for (const tool of this.tools.values()) {
      if (only && !only.includes(tool.name)) continue;
      if (exclude.has(tool.name)) continue;
      child.register(tool);
    }
    return child;
  }

  list(): RegisteredTool[] {
    return [...this.tools.values()];
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  /** 呈现元数据表（D26/J1）：工具名 → 动词/代表字段，装配点（session/runtime createKernelRuntime）下泄 TUI
   *  呈现层——harness 增改工具时 TUI 呈现零跟表。未声明 display 的条目（skill/memory_write/MCP）
   *  以工具名大写派生缺省动词：对齐 TUI 原地 fallback 语义，缺省派生放 registry 侧使 TUI 拿到的表自洽 */
  displayMeta(): Record<string, ToolDisplayMeta> {
    const out: Record<string, ToolDisplayMeta> = {};
    for (const tool of this.tools.values()) out[tool.name] = tool.display ?? { verb: tool.name.toUpperCase() };
    return out;
  }

  async execute(name: string, rawInput: ToolInput, safety: SafetyChain, promote?: PromoteGate): Promise<Result<ExecResult>> {
    const tool = this.tools.get(name);
    if (!tool) {
      this.countOutcome('TOOL_NOT_FOUND');
      return fail('TOOL_NOT_FOUND', `Tool not registered: ${name}`);
    }

    // null 键剥离（schema 可选项缺省标记）：安全链与 executor 前单点归一（真机
    // 「INVALID_ARG: Unknown isolation: null」——严格守约端点按 enum:['worktree',null] 必发字面 null）
    const input = stripNullInputArgs(rawInput);
    const canonical = CANONICAL_TOOL_NAMES[name] ?? name;
    const decision = await safety.evaluateAsync(canonical, input);
    if (!decision.allowed) {
      this.countOutcome('COMMAND_DENIED');
      return fail('COMMAND_DENIED', decision.reason ?? 'Command denied by security policy');
    }

    // 文件工具：evaluate 已校验并返回 safePath（绝对路径），executor 直接消费，消除二次解析双轨
    const execInput: ToolInput = decision.safePath !== undefined ? { ...input, path: decision.safePath } : input;

    try {
      // 执行期安全缝（规格 D6）：注入运行期链视图，fork 子链 withRoot 换根克隆在此生效；
      // execWrap 转发（spec 5.4）：后台 exec 分支经视图取链侧 landlock 包装（gateView.execWrap 缺省即旧行为）。
      // run 转发（D19-a）：前台 exec 分支经视图取链侧判界+landlock 包装单点（fork 克隆的可写根随链锚树）。
      // `?? null` 收口可选契约的 undefined 余量（RuntimeSafetyGate 契约 Promise<wrap|null>；Task 5 台账 parked 承接）
      // host:'local' 显式宿主机路由（远程会话本机访问）：仅远程会话有分叉（本地形态参数
      // 等价缺省）——execCwd/run 换链侧宿主机面（runLocal 跳 landlock wrap：可写根从 ssh:// 会话根
      // 推导，对宿主机替跑无意义）；显式参数不静默回退，绝不自动切本机
      const hostLocal = hostLocalRequested(input, safety.isRemote);
      const runtimeSafety = {
        execCwd: () => (hostLocal ? safety.execCwdLocal() : safety.execCwd()),
        execCommandAllowed: (cmd: string) => safety.execCommandAllowed(cmd),
        execWrap: async (cmd: string) => (hostLocal ? null : (await safety.execWrap(cmd)) ?? null),
        execEnv: () => (hostLocal || !safety.isRemote ? safety.execEnvLocal() : undefined),
        run: (cmd: string, opts?: ExecOpts) => (hostLocal ? safety.runLocal(cmd, opts) : safety.run(cmd, opts)),
        ...(promote !== undefined ? { promote } : {}),
      };
      const result = await tool.executor(execInput, runtimeSafety);
      this.countOutcome('ok');
      return ok(safety.maskResult(canonical, result));
    } catch (e) {
      if (e instanceof CodedToolError) {
        this.countOutcome(e.code);
        // images 随行透传（图片通道二）：isError 截屏等失败态图片挂错误实例，在此并进失败载荷——
        // 否则错误实例在 catch 处被拆散、图片到不了 BatchRunner 回发面（无图调用方第三参缺省，形态零变化）
        return fail(e.code, e.message, e.images);
      }
      this.countOutcome('EXEC_FAILED');
      return fail('EXEC_FAILED', e instanceof Error ? e.message : 'Tool execution failed');
    }
  }
}
