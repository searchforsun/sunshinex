import * as path from 'path';
import { ExecResult, I18nSidecar, PromoteGate, ToolCallSpec } from '../types';
import { Result } from '../result';
import { ToolRegistry } from './tools';
import { SafetyChain } from './security/chain';
import { PARALLEL_TOOLS_LIMIT } from './prompts/shared';
import { toolOutputLimit } from '../config/tool-output';

/** 批次重复上限：同一批次集合签名最多执行 2 次（首次 + 原样重试一次），超限整批程序性拒绝——防模型同批死循环空烧（与稳定段异常收敛行配套） */
const MAX_IDENTICAL_CALLS = 2;
/** 批次计数过期间隔：距末次同批次已拉开 N 步即视为过期清零——早期试错不永久封死后续合法调用 */
const IDENTICAL_CALL_EXPIRY_STEPS = 4;

/** 写调用同文件锁键归一：相对路径按安全链活动根解析 + win32 大小写折叠（NTFS 不区分大小写）——
 *  同一目标的两形态（相对/绝对、大小写差、`..` 段）必须收敛到同一键，漏判即锁失效、并发写竞态复现；
 *  解析异常按 null 兜底（不锁 = 退回既有并发语义，不因锁层故障放大调用失败） */
function writeLockKey(root: string, raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  try {
    const abs = path.resolve(root, raw);
    return process.platform === 'win32' ? abs.toLowerCase() : abs;
  } catch {
    return null;
  }
}

/** 批次面事件旁路口（窄化为批次仅有的两类事件：tool-call 执行起点帧（行出生）/ tool-result 逐结果回发）——
 *  只收函数不收 Reactor 实例，抽出件可独立钉测；ts 盖点由注入方（Reactor.emit）单点负责。
 *  i18n 旁车可选第 4 参（P4a：工具回执固定提示随行，exit_plan 裁决回执起用）——只在事件面随行，
 *  观察文本（链行/模型视图）零接触 */
export type BatchEventEmit = (type: 'tool-call' | 'tool-result', text: string, payload: Record<string, unknown>, i18n?: I18nSidecar) => void;

/** 批次结果记账口（整块注入）：观察行入链 + read/grep 成功后的文件追踪——
 *  链与上下文归 Reactor 所有，BatchRunner 只按约定回发、不持记账面 */
export interface BatchLedger {
  /** 观察行入链（出牌顺序、批后统一回放——与完成序即发的 tool-result 事件两口径）；
   *  第二参 images=结果随行图片（成功/失败态均可携带，无图缺省）——链行 images 通道（Task 2 图片通道二） */
  resultRow: (observation: string, images?: string[]) => void;
  /** read/grep 真实成功结果的文件追踪（recentFiles LRU） */
  trackFile: (path: string) => void;
}

/** 单批次执行入参：calls=模型出牌原文，argsOf=出牌消费面已解析的入参（坏参 null），step=当前轮步号 */
interface BatchRunInput {
  calls: ToolCallSpec[];
  argsOf: (Record<string, unknown> | null)[];
  step: number;
  ledger: BatchLedger;
  /** 插入发送让路面（session 作用域才传入；经 ToolRegistry 执行期安全缝下传工具） */
  promote?: PromoteGate;
}

/** 批次执行器（chatRound 抽件，普查 H5）：批次签名去重 + 串行/超限政策 + 串/并发扇出 + 逐结果回发。
 *  显式依赖注入（registry/safety/事件旁路口），不捕 Reactor 实例——批次语义独立可测；消息装配与出牌消费留在 chatRound */
export class BatchRunner {
  constructor(private deps: { registry: ToolRegistry; safety: SafetyChain; emit: BatchEventEmit }) {}

  /** 批次重复计数（批次集合签名 → 已执行次数 + 末次步号）：实例级、每 run 起点由调用方 reset——程序侧异常收敛兜底 */
  private batchCounts = new Map<string, { count: number; lastStep: number }>();

  /** run 边界重置：批次计数按 run 隔离（跨任务不累计） */
  reset(): void {
    this.batchCounts.clear();
  }

  async runBatch(input: BatchRunInput): Promise<void> {
    const { calls, argsOf, step, ledger } = input;
    // 执行面校验（参数 schema 表达不了的跨调用约束）：批内含状态类调用（前后有序依赖）→ 整轮按出牌顺序串行执行，
    // 保证先到的调用完成后后者才开跑、副作用顺序与模型意图一致；仅超上限仍拒绝。单调用不限
    // （todo_write 不在独占集：毫秒级全量替换写、与调研/委派类调用无序依赖，独占会连带整批委派串行）
    const overLimit = calls.length > PARALLEL_TOOLS_LIMIT;
    // ask 移出独占集（「一次发两个 ask_question 只出一张卡」）：ask_question 是
    // 纯等待、无副作用、无前后序依赖——串行会让第一题挂起后第二题根本不执行（daemon 挂起表恒 1 行,
    // GUI 恒单卡无 1/2）;并发挂起后两题同时进挂起表,前端按集合分页（同批工具/子智能体投递同页）。
    const exclusive = (c: ToolCallSpec) => {
      const cat = this.deps.registry.get(c.name)?.category;
      return cat === 'bash' || cat === 'worktree' || cat === 'task' || cat === 'plan' || cat === undefined;
    };
    const sequential = calls.length > 1 && calls.some(exclusive);
    const rejection = overLimit
      ? `Parallel batch rejected: exceeds the limit of ${PARALLEL_TOOLS_LIMIT} tools; use fewer calls per round`
      : '';

    // 轮内事件计账 id：步号+批内序位合成（事件旁路口径，链行不携带）
    const callIds = calls.map((_, i) => `step:${step}-idx:${i}`);

    // 批次重复护栏：签名 = 整批调用的集合标识（成员「工具名+参数」规范化后排序拼接，与出牌顺序无关）；
    // 同一集合标识的批次全链路最多执行 3 次，超限整批程序性拒绝——病理形态是「整批原样重发」，
    // 集合口径下单调用正常复用不受影响（集合不同即计数独立），实例级计数、每 run 起点由调用方 reset
    const signatureOf = (name: string, args: Record<string, unknown> | null): string => {
      const canon = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.map(canon);
        if (v !== null && typeof v === 'object') {
          return Object.keys(v as object).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])]);
        }
        return v;
      };
      return `${name}:${JSON.stringify(args === null ? null : canon(args))}`;
    };
    const batchSig = calls.map((c, i) => signatureOf(c.name, argsOf[i])).sort().join('|');
    const prev = this.batchCounts.get(batchSig);
    // 过期策略：距末次同批次调用已拉开 N 步 → 视为新意图重新计数（跨任务段的正常重复不永久封死）
    const n = prev !== undefined && step - prev.lastStep <= IDENTICAL_CALL_EXPIRY_STEPS ? prev.count : 0;
    const batchRejected = n >= MAX_IDENTICAL_CALLS;
    this.batchCounts.set(batchSig, { count: n + 1, lastStep: step });
    const overDuplicated: boolean[] = calls.map(() => batchRejected);
    // 整批超限跳过实际执行，拒绝观察行统一在下方结果循环产出

    // 调用行出生=执行起点（2026-12-21 用户裁定「完成一个显示一个」：批前 pending 整批预告退役——
    // 多编辑批在消息收口瞬间整批弹出=假进度；排队中的调用不上屏，前一个完成时后一个 running 帧即出生）。
    // 长工具执行中调用行即可见的实时性契约由 running 帧原生承载；拒绝/坏参调用无执行起点，
    // result 携 tool 名直接立行（内核 result 先行路径消费载荷动词）
    if (overLimit) {
      for (let i = 0; i < calls.length; i++) {
        this.deps.emit('tool-result', rejection.slice(0, 200), { ok: false, full: rejection, tool: calls[i].name, callId: callIds[i], status: 'failed' });
        ledger.resultRow(rejection);
      }
      return;
    }

    const runOne = (c: ToolCallSpec, args: Record<string, unknown> | null) =>
      args === null ? null : this.deps.registry.execute(c.name, args, this.deps.safety, input.promote);

    // 执行起点发 running（行出生帧，同 callId 对迟到 pending 槽幂等回填升级，零新事件型）；
    // 超限重复/非法参调用跳执行、无执行起点，不发中态直落 result（Produced 契约：拒绝/坏参调用零 call 帧）
    const emitRunning = (i: number, c: ToolCallSpec): void => {
      if (overDuplicated[i] || argsOf[i] === null) return;
      this.deps.emit('tool-call', c.name, { input: argsOf[i] ?? {}, callId: callIds[i], status: 'running' });
    };

    // 纯并行批（无状态类调用）整批并发；含状态类调用的批按出牌顺序串行——前一个完成后后者才开跑；同参超限调用跳过执行。
    // 结果事件回程即发（活动行实时清行——批内最长调用不再拖住其余调用的结果呈现）；
    // 链行仍按出牌顺序入链（role:tool 与调用行按位配对），事件流为瞬态呈现、链行为事实源
    const results: (Result<ExecResult> | null)[] = new Array(calls.length).fill(null);
    const obsOf: string[] = new Array(calls.length);
    const imgsOf: (string[] | undefined)[] = new Array(calls.length);
    const observationLimit = toolOutputLimit();
    const emitResult = (i: number, c: ToolCallSpec, args: Record<string, unknown> | null, r: Result<ExecResult> | null): void => {
      const obs = overDuplicated[i]
        ? 'Repeated identical batch rejected: this exact set of calls already ran ' +
          MAX_IDENTICAL_CALLS +
          ' times and was skipped this round (not executed)'
        : args === null || r === null
          ? 'Tool call "' + c.name + '" arguments are not valid JSON: ' + c.argsJson.slice(0, 200) + ' — fix the arguments and retry'
          : describe(r, this.deps.registry.get(c.name)?.fullObservation === true, observationLimit);
      // 图片提取（图片通道二）：成功态取 ExecResult.images、失败态取失败载荷随行 images（CodedToolError 经 registry catch 透传）；
      // 超限重复/坏参分支 r 恒 null → imgs 恒 undefined；空数组归一 undefined——事件/链行两口径仅非空携带（避免空数组噪音）
      const raw = r === null ? undefined : r.ok ? r.value.images : (r.error as { images?: string[] | undefined }).images;
      const imgs = raw !== undefined && raw.length > 0 ? raw : undefined;
      imgsOf[i] = imgs;
      // i18n 旁车随行（P4a）：成功态取 ExecResult.i18n（executor userNotice 铸造），失败/坏参/超限分支恒无——
      // 只随事件面第 4 参下行，obs（链行/模型视图数据源）字节零接触
      const i18n = r !== null && r.ok ? r.value.i18n : undefined;
      const ui = r !== null && r.ok ? r.value.ui : undefined;
      this.deps.emit('tool-result', obs.slice(0, 200), { ok: r !== null && r.ok, full: obs, tool: c.name, callId: callIds[i], status: r !== null && r.ok ? 'completed' : 'failed', ...(imgs !== undefined ? { images: imgs } : {}), ...(ui !== undefined ? { ui } : {}) }, i18n);
      obsOf[i] = obs;
    };
    if (sequential) {
      for (let i = 0; i < calls.length; i++) {
        if (overDuplicated[i]) { emitResult(i, calls[i], argsOf[i], null); continue; }
        emitRunning(i, calls[i]);
        const r = await runOne(calls[i], argsOf[i]);
        results[i] = r;
        emitResult(i, calls[i], argsOf[i], r);
      }
    } else {
      // 纯并行批内的同文件写串行锁：write 类调用按归一目标路径链队（后继接前驱尾任务，异路径组间照常并发）——
      // edit 的 old_string 匹配基于执行期才读的文件内容（读-改-写非原子），并发打同文件时第二个调用
      // 的匹配基线是第一个改动前的内容，静默错改/not found 误报；链队保证同路径按出牌顺序生效。
      // 锁键取入参原文归一（生产链 safePath 注入发生在 registry.execute 内部，批次面只见模型原文——
      // 故此处自归一而非复用 safePath）；串行批天然有序不经过此分支。tail 存储侧 catch 收口：
      // 前驱链断裂不得拖死后续批次面的同路径调用（runOne 恒 Result 不 reject，此为防御位）
      const tails = new Map<string, Promise<void>>();
      await Promise.all(calls.map((c, i) => {
        if (overDuplicated[i]) { emitResult(i, c, argsOf[i], null); return Promise.resolve(); }
        const run = async (): Promise<void> => {
          // running 帧（行出生）在锁后发：同路径排队等待不上屏——前一个写完成的瞬间后一个行才出生（「完成一个显示一个」的落点）
          emitRunning(i, c);
          const r = await runOne(c, argsOf[i]);
          results[i] = r;
          emitResult(i, c, argsOf[i], r);
        };
        const key = this.deps.registry.get(c.name)?.category === 'write'
          ? writeLockKey(this.deps.safety.rootReal, (argsOf[i] as { path?: unknown } | null)?.path)
          : null;
        if (key === null) return run();
        const tail = (tails.get(key) ?? Promise.resolve()).then(run);
        tails.set(key, tail.catch(() => {}));
        return tail;
      }));
    }
    // 批后记账（出牌顺序）：观察行入链 + read/grep 成功结果文件追踪——经 ledger 回调整块承载
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i];
      const args = argsOf[i];
      const r = results[i];
      ledger.resultRow(obsOf[i], imgsOf[i]);
      if (r !== null && r.ok && (c.name === 'read' || c.name === 'grep')) {
        const p = (args as { path?: unknown } | null)?.path;
        if (typeof p === 'string' && p.length > 0) ledger.trackFile(p);
      }
    }
    // 整批全拒只回写现象观察行（工具结果行已完整呈现拒绝事实），不发旁路事件——
    // 系统层再报一次即同事实双报（TUI 渲染成 ✗ 错误红行）；被拒步骤可跳过，
    // 续跑/换路/收束的判断权在模型
  }
}

/** 执行结果→观察行：stdout/stderr 兜底 ok；未声明 fullObservation 的工具按出口预算上限截断
 *  （与工具出口归档同源 toolOutputLimit——fitOut 已把超限输出换成预览+归档指针，正常路径不触达；
 *  仅未接归档的工具兜底），截断时保留尾部归档恢复指针（模型据此 read 回全文）；fullObservation
 *  工具（skill 全文/子智能体结论/回执）免截——语义面模型必须整读，超限走反应式压缩（§12）；
 *  失败行 code 前缀去重（仅批次面消费，随抽件搬移） */
function describe(r: Result<ExecResult>, fullObservation: boolean, limit: number): string {
  if (r.ok) {
    const out = r.value.stdout || r.value.stderr || 'ok';
    if (fullObservation || out.length <= limit) return out;
    const marker = /\n\[truncated[^\n]*\]$/.exec(out);
    return out.slice(0, limit) + (marker ? marker[0] : '\n...(truncated)');
  }
  return r.error.message.startsWith(r.error.code) ? r.error.message : `${r.error.code}: ${r.error.message}`;
}
