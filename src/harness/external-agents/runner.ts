/** ExternalAgentRunner（spec §5）：外部 coding agent 拉起并收取终报——
 *  并发信号量护持（Semaphore 单点，帽 = maxConcurrent ?? externalConcurrentEnv()）→ 条目实时决议
 *  （resolve 每次调 load()，disabled 当未知——配置变更下轮即生效，spec §3.5）→ 传输分派：
 *  cli=headless 子进程（transports/cli.ts 单点：{prompt} argv / {promptFile} 临时简报文件 / 皆无 stdin），
 *  输出方言解析（claude/codex 行缓冲喂 dialects 公共单点逐事件转发；text 全量缓冲兜底，不发 token 事件），
 *  exit/deadline 竞速 + abort 杀树；acp=常驻会话状态机（acp/session.ts ExternalSession 单点：JSON-RPC
 *  over stdio，approval 审批经 deps.ask 路由 §5.4）——同 label 隐式续轮复用同一进程/sessionId，
 *  会话事件经 emitFromSession 统一盖戳单投递（轮期 turnSink 优先，deps 常驻出口兜底 sink-less 轮）。按 spec §5.1 不二次登账
 *  （团队板外置成员复用本 runner）。
 *  外部会话续跑（§5.7）：ok 终态双键登记
 *  （label/taskId → { specId, sessionId }，帽 32 FIFO），run(req.resume) 经 resolveResumeTarget 三态
 *  解析（在飞 INVALID_STATE / 未登记 INVALID_ARG 带键清单 / 无能力 INVALID_ARG 明示 / 跨档案归属
 *  INVALID_ARG 带归属）：cli 以 resumeArgs 模板续跑同一外部会话；acp 三态——ready 会话续轮 / dead
 *  会话按能力 session/load|resume 重开 / 无能力 INVALID_ARG（同 label 隐式续轮不经 resume 键，不受此限）。
 *  会话生命周期（§6.5）：帽 maxSessions（缺省 externalSessionCapEnv()）新建准入 + 空闲 TTL（缺省
 *  externalSessionTtlMsEnv()）惰性清扫 + 满帽 LRU 淘汰最旧 ready（pinned 豁免）；控制面单点
 *  openSession（建会话不 prompt——同 label 幂等/跨档案拒/帽准入，serve open 与 GUI 共用）/
 *  control/listSessions/closeSession/sessionCwd/bindTaskAlias，dispose 全量收口（在飞 turn 随 close
 *  以 ABORTED 结束）。
 *  错误通道归 Result EXTERNAL 域（resume 三态归 INVALID_* 域——校验面错误）。 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { expandExternalAgentEnv, loadExternalAgents, type ExternalAgentSpec } from '../../config/external-agents';
import { externalCancelGraceMsEnv, externalConcurrentEnv, externalSessionCapEnv, externalSessionTtlMsEnv } from '../../config/termination-config';
import { Result, ok, fail } from '../../result';
import type { AskUserSeam, ExternalSessionOptions, SessionEvent, ToolBackend } from '../../types';
import { newId } from '../../ids';
import type { ApprovalPolicy } from './acp/ask';
import { ExternalSession, type SessionState } from './acp/session';
import type { AcpSessionCatalog } from './acp/updates';
import { createDialectState, dialectResult, translateClaudeLine, translateCodexLine } from './dialects';
import { Semaphore } from './semaphore';
import { buildCliCommand } from './transports/cli';

export interface ExternalRunRequest {
  /** 配置条目 id（resolve 实时决议） */
  id: string;
  /** 事件 payload.subagent 标与呈现面短标题 */
  label: string;
  /** 简报原文（外部进程零快照，简报即全部上下文）；续跑轮即下一轮指令 */
  prompt: string;
  /** 工作目录（worktree 隔离树根等；缺席=继承当前进程） */
  cwd?: string;
  /** 唯一硬闸（epoch ms）：到点杀进程树 */
  deadlineAt: number;
  /** 中止信号：abort → 杀进程树（父中断级联/task_stop 承接） */
  signal?: AbortSignal;
  /** 后台任务 id（spawnBackground 两段式承接面）：ok 终态双键登记的第二键（§5.7） */
  taskId?: string;
  /** 续跑键（§5.7）：同会话内已终态外部运行的 label 或后台任务 id——命中即续跑该外部会话
   *  （cli=resumeArgs 模板；acp=ready 续轮 / dead 按能力重开）；跨档案归属错配 INVALID_ARG；
   *  三态校验见 validateResume */
  resume?: string;
  /** 方言翻译事件出口（token/tool-call/tool-result） */
  onEvent?: (e: SessionEvent) => void;
  /** 本轮前对 ACP 会话 apply 的动态参数（model/mode/config；null/缺席=保持会话现状） */
  sessionOptions?: ExternalSessionOptions | null;
  /** 会话关闭/淘汰时的资源结算钩子（worktree 随会话：由 subagent 提供，返回非空保留说明） */
  settle?: (cwd: string) => string | undefined;
  /** teammate 持有的长驻会话置 pin（不参与 TTL/CAP 淘汰） */
  pinned?: boolean;
}

export interface ExternalAgentRunnerDeps {
  sandbox: ToolBackend;
  /** 条目清单源：缺省 loadExternalAgents()；resolve/run 每次调用实时取（spawn 非热路径，IO 可忽略），测试注入假 load */
  load?: () => { entries: ExternalAgentSpec[] };
  /** 运行时数据域（promptFile 落 <dataDir>/tmp/）；缺席落 os.tmpdir() 兜底 */
  dataDir?: string;
  /** 问询接缝：acp 传输 approval:'ask' 审批路由用（ACP 会话审批缝消费），缺席按 deny 兜底 */
  ask?: AskUserSeam;
  /** 并发帽：缺省 externalConcurrentEnv()（SUNSHINEX_EXTERNAL_CONCURRENT，缺省 10） */
  maxConcurrent?: number;
  /** 会话级常驻事件出口（长驻会话/control/GUI 用）：与 run 期 onEvent 合流（externalAgent 统一盖戳） */
  onEvent?: (e: SessionEvent) => void;
  /** 取消宽限（缺省 externalCancelGraceMsEnv()） */
  cancelGraceMs?: number;
  /** 会话帽（活会话 ready+turn 计数；缺省 externalSessionCapEnv()=12） */
  maxSessions?: number;
  /** 空闲会话 TTL（缺省 externalSessionTtlMsEnv()=30min；惰性清扫） */
  sessionTtlMs?: number;
}

export type ExternalRunResult = { reply: string; tokens: number; stopReason?: string };

/** 常驻会话外视图（control/listSessions 出口）：不暴露进程句柄与连接，能力按声明快照展开 */
export interface ExternalSessionView {
  key: string;
  specId: string;
  state: SessionState;
  sessionId?: string;
  approval: ApprovalPolicy;
  catalog: AcpSessionCatalog;
  capabilities: { loadSession: boolean; sessionCapabilities: unknown; promptCapabilities: unknown };
  startedAt: number;
  lastActivityAt: number;
  pinned: boolean;
  worktreeKept?: string;
}

/** 外部会话打开请求（openSession）：建会话不 prompt——serve open 端点与 GUI「新建外部会话」共用入参 */
export interface ExternalOpenRequest {
  /** 配置条目 id（resolve 实时决议；cli 传输无会话面即拒） */
  id: string;
  /** 会话键（同 label 命中同档案存活会话即幂等返回） */
  label: string;
  /** 工作目录（缺席=继承当前进程） */
  cwd?: string;
  /** 打开后对会话 apply 的动态参数（model/mode/config；null/缺席=保持会话现状） */
  sessionOptions?: ExternalSessionOptions | null;
  /** 打开的会话置 pin（不参与 TTL/CAP 淘汰） */
  pinned?: boolean;
  /** 会话关闭/淘汰时的资源结算钩子（仅新建路径生效——既有会话的钩子在构造时已定） */
  settle?: (cwd: string) => string | undefined;
}

/** 会话控制请求（target=会话键：label、后台任务 id 或 teammate 名；approval 在场先落审批策略） */
export interface ExternalControlRequest {
  target: string;
  action: 'status' | 'set' | 'cancel' | 'close' | 'reopen';
  set?: ExternalSessionOptions | null;
  approval?: ApprovalPolicy | null;
}

const TEXT_CAP = 512 * 1024;
const DIAG_CAP = 2048;
/** 续跑登记帽（§5.7，对齐 SubagentRunner RESUME_HISTORY_CAP 语义）：双键同映 Map，FIFO 逐键淘汰 */
const RESUME_SESSIONS_CAP = 32;
/** 续跑未知名错误里的键清单截断（前 12 个防长清单击穿观察；SubagentRunner RESUME_HINT_MAX 同值） */
const RESUME_HINT_MAX = 12;

/** 未知条目错误文案单点（runner 自身与 spawn 校验面/team 装配两路共用——错误口径不四份漂移） */
export function unknownExternalAgentMessage(id: string, configured: string[]): string {
  return `unknown external agent "${id}"; configured: ${configured.length > 0 ? configured.join(', ') : '(none)'}`;
}

/** resume 目标决议（§5.7）：cli=登记 session id 走 resumeArgs 模板；acp-session=常驻会话进程内续轮；
 *  acp-reopen=登记键起新进程按 session/load|resume 重开 */
type ResumeTarget =
  | { kind: 'cli'; sessionId: string }
  | { kind: 'acp-session'; session: ExternalSession }
  | { kind: 'acp-reopen'; key: string; sessionId: string };

export class ExternalAgentRunner {
  private readonly sandbox: ToolBackend;
  private readonly load: () => { entries: ExternalAgentSpec[] };
  private readonly dataDir: string | undefined;
  private readonly ask: AskUserSeam | undefined;
  private readonly semaphore: Semaphore;
  /** 续跑登记册（§5.7）：label + 后台任务 id 双键同映 { specId, sessionId }，仅 ok 终态且 dialect
   *  捕获到 session id 才入册；帽 32 FIFO 淘汰。会话域内存（随 runner 生命周期） */
  private readonly resumeSessions = new Map<string, { specId: string; sessionId: string }>();
  /** 在飞键集（label + taskId，Set 去重）：runner 级在飞判据单点——持槽起止即登记窗口，
   *  resume 预检对在飞目标报 INVALID_STATE（§5.7） */
  private readonly activeKeys = new Set<string>();
  /** ACP 常驻会话表（key=label/teammate 名；taskId 别名经 aliases 解析；帽/TTL 由 maxSessions/sessionTtlMs 管辖） */
  private readonly sessions = new Map<string, ExternalSession>();
  private readonly aliases = new Map<string, string>();
  /** 轮期事件出口（req.onEvent 按 session.key 登记）：会话事件经 emitFromSession 盖戳后优先投递（deps
   *  常驻出口兜底 sink-less 轮）——在座即唯一收口，防同函数双注册双投递 */
  private readonly turnSinks = new Map<string, (e: SessionEvent) => void>();
  private readonly onEvent: ((e: SessionEvent) => void) | undefined;
  private readonly cancelGraceMs: number;
  private readonly maxSessions: number;
  private readonly sessionTtlMs: number;

  constructor(deps: ExternalAgentRunnerDeps) {
    this.sandbox = deps.sandbox;
    this.load = deps.load ?? loadExternalAgents;
    this.dataDir = deps.dataDir;
    this.ask = deps.ask;
    this.semaphore = new Semaphore(deps.maxConcurrent ?? externalConcurrentEnv());
    this.onEvent = deps.onEvent;
    this.cancelGraceMs = deps.cancelGraceMs ?? externalCancelGraceMsEnv();
    this.maxSessions = deps.maxSessions ?? externalSessionCapEnv();
    this.sessionTtlMs = deps.sessionTtlMs ?? externalSessionTtlMsEnv();
  }

  /** 条目决议实时读清单（disabled 当未知）：配置变更后下一个调用即按新清单决议（spec §3.5 下轮生效） */
  resolve(id: string): ExternalAgentSpec | undefined {
    return this.load().entries.find((e) => e.enabled && e.id === id);
  }

  /** 已启用 id 清单（spawn 校验面 unknown 提示用）：与 resolve 同一实时读清单口径——单点防两处列表漂移 */
  enabledIds(): string[] {
    return this.load().entries.filter((e) => e.enabled).map((e) => e.id);
  }

  /** resume 校验单点（§5.7；SubagentRunner.validateSpawnInput 薄委托同源——校验只读现行登记与
   *  实时清单，validate 面零状态副本）：resolveResumeTarget 解析失败即拒。run() 持槽后幂等重校验 */
  validateResume(id: string, resume: string): Result<void> {
    const r = this.resolveResumeTarget(id, resume);
    return r.ok ? ok(undefined) : r;
  }

  /** 未知名诊断清单（§5.7）：登记册双键同映同值（label+taskId → 同 {specId,sessionId}），按值去重后
   *  逐组列键并归属 specId（`label/taskId (specId)`）——键清单是诊断面：归属让「键属于哪个外部
   *  agent」可判读，跨条目引用按归属错配拒（resolveResumeTarget）；≤RESUME_HINT_MAX 组截断，空册如实提示 */
  private resumeHint(): string {
    const groups = new Map<string, { specId: string; keys: string[] }>();
    for (const [k, v] of this.resumeSessions) {
      const groupKey = `${v.specId}\u0000${v.sessionId}`;
      const g = groups.get(groupKey);
      if (g === undefined) groups.set(groupKey, { specId: v.specId, keys: [k] });
      else g.keys.push(k);
    }
    if (groups.size === 0) return ' resumable: nothing has finished in this session yet';
    const listed = [...groups.values()].slice(0, RESUME_HINT_MAX).map((g) => `${g.keys.join('/')} (${g.specId})`);
    return ` resumable: ${listed.join(', ')}`;
  }

  /** resume 三态解析（validateResume 与 run()/runAcp() 续跑路径共用单点）：在飞 INVALID_STATE；
   *  acp 条目先查常驻会话表（归属错配 INVALID_ARG；ready 续轮 / dead 按能力重开 / 无能力 INVALID_ARG /
   *  turn 中 INVALID_STATE），再查登记册（归属错配 INVALID_ARG，命中出 acp-reopen）；cli 条目查登记册
   *  （归属错配 INVALID_ARG / 无 resumeArgs INVALID_ARG）出 session id 供模板替换 */
  private resolveResumeTarget(id: string, resume: string): Result<ResumeTarget> {
    const key = resume.trim();
    if (this.activeKeys.has(key)) {
      return fail('INVALID_STATE', `"${key}" is still running — wait for it to finish (task_wait) before resuming`);
    }
    const spec = this.resolve(id);
    if (spec !== undefined && spec.transport === 'acp') {
      const found = this.lookupSession(key);
      if (found !== undefined) {
        if (found.session.specId !== id) {
          return fail('INVALID_ARG', `session "${key}" belongs to ${found.session.specId}, not ${id}`);
        }
        if (found.session.state === 'ready') return ok({ kind: 'acp-session', session: found.session });
        if (found.session.state === 'dead') {
          if (found.session.canResume()) return ok({ kind: 'acp-session', session: found.session });
          return fail('INVALID_ARG', 'this external agent does not support resume');
        }
        if (found.session.state === 'turn') {
          return fail('INVALID_STATE', `"${key}" is still running — wait for it to finish (task_wait) before resuming`);
        }
        return fail('INVALID_STATE', `session "${key}" is ${found.session.state}`);
      }
      const hit = this.resumeSessions.get(key);
      if (hit === undefined) {
        return fail('INVALID_ARG', `no finished external run matched resume="${key}"; use a previous external run's label or background task id.${this.resumeHint()}; keys are per external agent — resume must target the entry that ran the task`);
      }
      if (hit.specId !== id) {
        return fail('INVALID_ARG', `session "${key}" belongs to ${hit.specId}, not ${id}`);
      }
      return ok({ kind: 'acp-reopen', key, sessionId: hit.sessionId });
    }
    const hit = this.resumeSessions.get(key);
    if (hit === undefined) {
      return fail('INVALID_ARG', `no finished external run matched resume="${key}"; use a previous external run's label or background task id.${this.resumeHint()}; keys are per external agent — resume must target the entry that ran the task`);
    }
    if (hit.specId !== id) {
      return fail('INVALID_ARG', `session "${key}" belongs to ${hit.specId}, not ${id}`);
    }
    if (spec === undefined || spec.resumeArgs === undefined) {
      return fail('INVALID_ARG', 'this external agent does not support resume (no resumeArgs configured)');
    }
    return ok({ kind: 'cli', sessionId: hit.sessionId });
  }

  /** 核心执行：resume 预检（§5.7 三态）先于占槽——fail-fast 不占并发额度（id 未决议时跳过预检，
   *  错误归 runHeld 既有 unknown external agent 路径，与首跑同口径）；并发信号量全程护持——槽位获取 →
   *  持槽执行 → finally 释放（排队等待计入 deadline）；在飞双键登记随持槽起止（runHeld 持槽后再校验，
   *  幂等防御排队期登记面变化） */
  async run(req: ExternalRunRequest): Promise<Result<ExternalRunResult>> {
    if (req.resume !== undefined && req.resume.trim() !== '' && this.resolve(req.id) !== undefined) {
      const pre = this.resolveResumeTarget(req.id, req.resume);
      if (!pre.ok) return pre;
    }
    await this.semaphore.acquire();
    this.activeKeys.add(req.label);
    if (req.taskId !== undefined) this.activeKeys.add(req.taskId);
    try {
      // 轮边界事件（model-start/done）：外部一次 run = 转录一「大轮次」——内核开 run 条/封段，
      // 每任务独立轮（非插入会话）；done 封段后 RunFooter 复制钮+时间/活动卡状态齐备。
      // 出口=run 期 onEvent 优先、缺席回退 deps 常驻出口（bare label 直驱/同 label 续轮时轮边界不丢）——
      // 单一出口防双份边界事件；会话级事件走 emitFromSession 单投递（turnSink 优先/deps 兜底，§6.7
      // 合流——生产装配两出口同函数），与此互不重叠
      const boundary = req.onEvent ?? this.onEvent;
      if (boundary !== undefined) {
        boundary({ type: 'model-start', ts: Date.now(), payload: { subagent: req.label, externalAgent: req.id } });
      }
      const r = await this.runHeld(req);
      if (boundary !== undefined) {
        boundary({
          type: 'done',
          text: r.ok ? r.value.reply : '',
          ts: Date.now(),
          payload: {
            subagent: req.label,
            externalAgent: req.id,
            ...(r.ok
              ? { tokensUsed: r.value.tokens, ...(r.value.stopReason !== undefined ? { stopReason: r.value.stopReason } : {}) }
              : { stopReason: 'error' }),
          },
        });
      }
      return r;
    } finally {
      this.activeKeys.delete(req.label);
      if (req.taskId !== undefined) this.activeKeys.delete(req.taskId);
      this.semaphore.release();
    }
  }

  /** 持槽执行前置：条目决议 → 传输分派（acp=常驻会话 runAcp 单点）→ 续跑幂等重校验 → 方言校验 →
   *  简报文件落盘（run 收束 finally 删除） */
  private async runHeld(req: ExternalRunRequest): Promise<Result<ExternalRunResult>> {
    const spec = this.resolve(req.id);
    if (spec === undefined) {
      return fail('EXTERNAL', unknownExternalAgentMessage(req.id, this.enabledIds()));
    }
    // acp 传输：常驻会话状态机（acp/session.ts ExternalSession）承接——同 label 隐式续轮、事件盖戳
    // 单投递、approval:'ask' 审批经 deps.ask 路由（§5.4，headless 缺席按 deny 兜底）在 runAcp 内闭环
    if (spec.transport === 'acp') {
      return this.runAcp(spec, req);
    }
    // 续跑路径（§5.7，cli 传输面）：持槽后幂等重校验（run() 预检与持槽间登记面可能变化——排队期目标
    // 收束/淘汰）；命中即取 session id，args 模板换 resumeArgs（{session} 占位在命令拼装单点替换）
    let resumeArgs: string[] | undefined;
    let resumeSessionId: string | undefined;
    if (req.resume !== undefined && req.resume.trim() !== '') {
      const target = this.resolveResumeTarget(req.id, req.resume);
      if (!target.ok) return target;
      if (target.value.kind !== 'cli') return fail('INVALID_ARG', 'resume target is not a cli session');
      resumeArgs = spec.resumeArgs;
      resumeSessionId = target.value.sessionId;
    }
    // 事件单点盖戳（GUI 外置产品图标面）：转发事件 payload 补 externalAgent=条目 id——CLI 传输经
    // executeCli 的 emit 单点转发，GUI 按 id→command→产品 logo 渲染子智能体页签与转录头；既有字段
    // （subagent 等）原样保留（ACP 传输不经此包装——emitFromSession 已盖戳，双盖冗余）
    const stamped: ExternalRunRequest =
      req.onEvent === undefined
        ? req
        : {
            ...req,
            onEvent: (e: SessionEvent): void => {
              req.onEvent?.({ ...e, payload: { ...e.payload, externalAgent: req.id } });
            },
          };
    if (spec.dialect !== 'text' && spec.dialect !== 'claude-stream-json' && spec.dialect !== 'codex-jsonl') {
      return fail('EXTERNAL', `external agent "${req.id}" has unsupported dialect "${spec.dialect}" for cli transport`);
    }
    if (req.signal?.aborted === true) {
      return fail('EXTERNAL', `external agent "${req.id}" aborted`);
    }
    // {promptFile} 占位：简报先落盘再传路径（dataDir 缺席落 os.tmpdir 兜底），run 收束删除；续跑轮按
    // resumeArgs 模板探测（首跑模板让位）
    let promptFile: string | undefined;
    if ((resumeArgs ?? spec.args).some((a) => a.includes('{promptFile}'))) {
      const taskId = newId('ext');
      promptFile = this.dataDir !== undefined
        ? path.join(this.dataDir, 'tmp', `external-${taskId}.md`)
        : path.join(os.tmpdir(), `sunshinex-external-${taskId}.md`);
      try {
        fs.mkdirSync(path.dirname(promptFile), { recursive: true });
        fs.writeFileSync(promptFile, req.prompt, 'utf8');
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return fail('EXTERNAL', `external agent "${req.id}" unavailable: cannot write prompt file: ${msg}`);
      }
    }
    try {
      return await this.executeCli(spec, stamped, promptFile, resumeArgs, resumeSessionId);
    } finally {
      if (promptFile !== undefined) {
        try {
          fs.rmSync(promptFile, { force: true });
        } catch {
          // 收割失败吞（句柄占用等）：tmp 残留无害，不遮执行终值
        }
      }
    }
  }

  /** 会话事件盖戳单投递单点（spec §6.7 run(req) 的 onEvent 与 sink 合流）：payload 补 externalAgent=
   *  条目 id（subagent 等既有字段原样保留）后按轮期 turnSink（req.onEvent）优先投递——turn sink 在座
   *  即收，deps 常驻出口兜底 sink-less 轮（external_control/GUI 触发事件、轮外进程退出 notice 等）。
   *  同一事件至多一次投递：生产装配两出口同函数（Harness 把 opts.onEvent 同传 runner deps 与
   *  SubagentRunner deps，后者原样作 req.onEvent），双投即 TUI/GUI 转录双份 */
  private emitFromSession(sessionKey: string, specId: string, e: SessionEvent): void {
    const stamped: SessionEvent = { ...e, payload: { ...(e.payload ?? {}), externalAgent: specId } };
    const turnSink = this.turnSinks.get(sessionKey);
    if (turnSink !== undefined) turnSink(stamped);
    else this.onEvent?.(stamped);
  }

  /** 会话查找：key 精确命中，taskId 别名经 aliases 归一（返回 canonical key 供登记面续写） */
  private lookupSession(key: string): { key: string; session: ExternalSession } | undefined {
    const trimmed = key.trim();
    const canonical = this.aliases.get(trimmed) ?? trimmed;
    const session = this.sessions.get(canonical);
    return session !== undefined ? { key: canonical, session } : undefined;
  }

  /** ACP 会话构造单点：runner 级 deps（sandbox/ask/cancelGraceMs）与 req 级参数（cwd/settle）在此装配
   *  （req 取最小结构形——ExternalRunRequest/ExternalOpenRequest 都满足，构造只消费这两键）；
   *  事件经 emitFromSession 盖戳（勿再包 stamped——双盖冗余） */
  private newAcpSession(key: string, spec: ExternalAgentSpec, req: { cwd?: string; settle?: (cwd: string) => string | undefined }, resumeSessionId?: string): ExternalSession {
    return new ExternalSession({
      key,
      spec,
      cwd: req.cwd ?? process.cwd(),
      sandbox: this.sandbox,
      ...(this.ask !== undefined ? { ask: this.ask } : {}),
      approval: spec.approval ?? 'ask',
      onEvent: (e) => this.emitFromSession(key, spec.id, e),
      ...(resumeSessionId !== undefined ? { resumeSessionId } : {}),
      ...(req.settle !== undefined ? { settle: req.settle } : {}),
      cancelGraceMs: this.cancelGraceMs,
    });
  }

  /** ACP 执行体（常驻会话 §6）：入口先 TTL 惰性清扫（sweepSessions）；显式 resume（req.resume）优先
   *  解析——ready 会话进程内续轮 / dead 会话按能力 session/load|resume 重开 / 登记键起新进程重开
   *  （acp-reopen）；cli 目标误入 ACP 条目拒 INVALID_ARG。隐式路径：同 label 命中即续轮；label 已绑定
   *  其他档案拒 INVALID_ARG（不混上下文）；dead 会话按能力 reopen 或重建；turn 中拒 INVALID_STATE
   *  （等当前轮收束）。新建前过会话帽准入（admitNewSession：满帽淘汰最旧 ready），新建 start 走
 *  raceStart 竞速（deadline/abort 判负即收口——不响应 agent 不悬挂持槽）。taskId → aliases
   *  别名 + §5.7 双键登记；pinned 置会话 pin；sessionOptions 轮前 configure；req.onEvent 轮期登记
   *  turnSinks（finally 摘除——出口只在轮窗口在场） */
  private async runAcp(spec: ExternalAgentSpec, req: ExternalRunRequest): Promise<Result<ExternalRunResult>> {
    await this.sweepSessions();
    let explicit: ResumeTarget | undefined;
    if (req.resume !== undefined && req.resume.trim() !== '') {
      const target = this.resolveResumeTarget(spec.id, req.resume);
      if (!target.ok) return target;
      explicit = target.value;
    }
    let session: ExternalSession | undefined;
    let sessionKey = req.label;
    let resumeId: string | undefined;
    if (explicit !== undefined) {
      if (explicit.kind === 'acp-session') {
        session = explicit.session;
        sessionKey = session.key;
      } else if (explicit.kind === 'acp-reopen') {
        sessionKey = explicit.key;
        resumeId = explicit.sessionId;
      } else {
        return fail('INVALID_ARG', `resume target "${req.resume ?? ''}" is not an ACP session of "${spec.id}"`);
      }
    } else {
      const found = this.lookupSession(req.label);
      if (found !== undefined) {
        if (found.session.specId !== spec.id) {
          return fail('INVALID_ARG', `label "${req.label}" is bound to external agent "${found.session.specId}"; use another label or close that session first`);
        }
        session = found.session;
        sessionKey = found.key;
      }
    }
    let created = false;
    if (session === undefined) {
      const duplicate = this.sessions.get(sessionKey);
      if (duplicate !== undefined && duplicate.specId !== spec.id) {
        return fail('INVALID_ARG', `session "${sessionKey}" belongs to ${duplicate.specId}, not ${spec.id}`);
      }
      const admitted = await this.admitNewSession();
      if (!admitted.ok) return admitted;
      session = this.newAcpSession(sessionKey, spec, req, resumeId);
      created = true;
    }
    if (created) {
      const started = await this.raceStart(session, req);
      if (!started.ok) return started;
      this.sessions.set(sessionKey, session);
    } else if (session.state === 'dead') {
      if (session.canResume()) {
        const reopened = await session.reopen();
        if (!reopened.ok) return reopened;
      } else {
        await session.close();
        this.removeSession(sessionKey);
        session = this.newAcpSession(sessionKey, spec, req);
        const started = await session.start();
        if (!started.ok) return started;
        this.sessions.set(sessionKey, session);
      }
    } else if (session.state !== 'ready') {
      return fail('INVALID_STATE', `session "${session.key}" is ${session.state} — wait for the current turn to finish`);
    }
    if (req.taskId !== undefined) this.aliases.set(req.taskId, session.key);
    if (req.pinned === true) session.pinned = true;
    if (session.sessionId !== undefined) {
      this.rememberResumeSession(req.label, req.taskId, spec.id, session.sessionId);
      if (session.key !== req.label) this.rememberResumeSession(session.key, undefined, spec.id, session.sessionId);
    }
    if (req.sessionOptions !== undefined && req.sessionOptions !== null) {
      const configured = await session.configure(req.sessionOptions);
      if (!configured.ok) return configured;
    }
    if (req.onEvent !== undefined) this.turnSinks.set(session.key, req.onEvent);
    try {
      const r = await session.prompt(req.prompt, {
        deadlineAt: req.deadlineAt,
        ...(req.signal !== undefined ? { signal: req.signal } : {}),
        label: req.label,
      });
      if (!r.ok) return r;
      return ok({ reply: r.value.reply, tokens: r.value.tokens, stopReason: r.value.stopReason });
    } finally {
      if (req.onEvent !== undefined) this.turnSinks.delete(session.key);
    }
  }

  /** 外部会话打开（openSession）：runAcp 的「建会话不 prompt」——sweep → 隐式 label 查找：同档案存活
   *  （ready/turn）幂等返回 view（pinned 标记、sessionOptions 仍 apply；settle 是构造期钩子不重挂）；
   *  跨档案 INVALID_ARG（不混上下文，同 runAcp 措辞）；dead 同 runAcp reopen-or-recreate。未命中 →
   *  admitNewSession 准入 → create + start（open 无 deadline/signal 入参，start 不竞速——不响应 agent
   *  会悬挂 open，本阶段接受；serve 面后续可补竞速）→ sessions.set + §5.7 双键登记（label 与 canonical
   *  session.key）→ view。sessionOptions start 后 configure：新建路径失败 close+removeSession+
   *  forgetResumeKeys 收口（半开工会话不留表、不留续跑写痕，同 label 再开即全新）；既有会话失败保留
   *  （幂等面不因 apply 失败拆会话）。
   *  cli 传输无会话面 → INVALID_ARG */
  async openSession(req: ExternalOpenRequest): Promise<Result<ExternalSessionView>> {
    const spec = this.resolve(req.id);
    if (spec === undefined) {
      return fail('EXTERNAL', unknownExternalAgentMessage(req.id, this.enabledIds()));
    }
    if (spec.transport !== 'acp') {
      return fail('INVALID_ARG', `external agent "${req.id}" uses cli transport; persistent sessions require an acp entry`);
    }
    await this.sweepSessions();
    let session: ExternalSession | undefined;
    let sessionKey = req.label;
    let created = false;
    const found = this.lookupSession(req.label);
    if (found !== undefined) {
      if (found.session.specId !== spec.id) {
        return fail('INVALID_ARG', `label "${req.label}" is bound to external agent "${found.session.specId}"; use another label or close that session first`);
      }
      session = found.session;
      sessionKey = found.key;
      if (session.state === 'dead') {
        if (session.canResume()) {
          const reopened = await session.reopen();
          if (!reopened.ok) return reopened;
        } else {
          await session.close();
          this.removeSession(sessionKey);
          session = this.newAcpSession(sessionKey, spec, req);
          const started = await session.start();
          if (!started.ok) return started;
          this.sessions.set(sessionKey, session);
          created = true;
        }
      } else if (session.state !== 'ready' && session.state !== 'turn') {
        return fail('INVALID_STATE', `session "${session.key}" is ${session.state} — wait for the current turn to finish`);
      }
    } else {
      const admitted = await this.admitNewSession();
      if (!admitted.ok) return admitted;
      session = this.newAcpSession(sessionKey, spec, req);
      const started = await session.start();
      if (!started.ok) return started;
      this.sessions.set(sessionKey, session);
      created = true;
    }
    if (req.pinned === true) session.pinned = true;
    if (session.sessionId !== undefined) {
      this.rememberResumeSession(req.label, undefined, spec.id, session.sessionId);
      if (session.key !== req.label) this.rememberResumeSession(session.key, undefined, spec.id, session.sessionId);
    }
    if (req.sessionOptions !== undefined && req.sessionOptions !== null) {
      const configured = await session.configure(req.sessionOptions);
      if (!configured.ok) {
        if (created) {
          await session.close();
          this.removeSession(session.key);
          this.forgetResumeKeys(req.label, session.key);
        }
        return configured;
      }
    }
    return ok(this.viewOf(session));
  }

  /** 新建路径 start 竞速（§6.5）：initialize → session/new → profile configure 对不响应 agent 不悬挂
   *  （spawn 后不应答即永久持并发槽 + 忽略 abort）——deadline 到点 / abort 触发即判负返回（EXTERNAL /
   *  ABORTED）。判负时 start 仍在飞（进程已拉起未应答）→ void close() 收口杀树（close 幂等：迟到的
   *  start 落 closing/dead 态经 cleanupFailedStart 安全自清理）。已中止信号先拒不启 start（对齐 cli
   *  面同防）。续跑 reopen 路径保持既有行为不竞速 */
  private async raceStart(session: ExternalSession, req: ExternalRunRequest): Promise<Result<void>> {
    if (req.signal?.aborted === true) return fail('ABORTED', `external agent "${req.id}" aborted`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<Result<void>>((res) => {
      timer = setTimeout(() => res(fail('EXTERNAL', `external agent "${req.id}" timed out`)), Math.max(0, req.deadlineAt - Date.now()));
      timer.unref?.();
    });
    let onAbort: (() => void) | undefined;
    const abort = new Promise<Result<void>>((res) => {
      if (req.signal === undefined) return;
      onAbort = (): void => { res(fail('ABORTED', `external agent "${req.id}" aborted`)); };
      req.signal.addEventListener('abort', onAbort, { once: true });
      if (req.signal.aborted) onAbort();
    });
    let winner: 'start' | 'deadline' | 'abort' | undefined;
    try {
      const outcome = await Promise.race([
        session.start().then((r) => { winner = 'start'; return r; }),
        deadline.then((r) => { winner = 'deadline'; return r; }),
        abort.then((r) => { winner = 'abort'; return r; }),
      ]);
      if (winner !== 'start') void session.close();
      return outcome;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (req.signal !== undefined && onAbort !== undefined) req.signal.removeEventListener('abort', onAbort);
    }
  }

  /** ok 终态双键登记（§5.7）：label + 后台任务 id 同映 { specId, sessionId }；帽 32 FIFO 淘汰
   *  （Map 插入序=最旧在前，逐键淘汰——对齐 SubagentRunner RESUME_HISTORY_CAP 按键粒度语义） */
  private rememberResumeSession(label: string, taskId: string | undefined, specId: string, sessionId: string): void {
    const entry = { specId, sessionId };
    this.resumeSessions.set(label, entry);
    if (taskId !== undefined) this.resumeSessions.set(taskId, entry);
    while (this.resumeSessions.size > RESUME_SESSIONS_CAP) {
      const oldest = this.resumeSessions.keys().next();
      if (oldest.done === true) break;
      this.resumeSessions.delete(oldest.value);
    }
  }

  /** 续跑登记撤销（openSession 新建路径 configure 失败收口随行）：半开工会的 sessionId 不留续跑写痕
   *  ——label 与 canonical session.key 双键删除（陈旧键会让 resume 解析出 acp-reopen 指向已收口的
   *  sessionId，起新进程 load 一个外部 agent 已丢弃的会话） */
  private forgetResumeKeys(label: string, sessionKey: string): void {
    this.resumeSessions.delete(label);
    if (sessionKey !== label) this.resumeSessions.delete(sessionKey);
  }

  /** 会话新建准入：TTL 清扫 → 满帽淘汰最旧 ready（pinned/在飞不淘汰）→ 无可淘汰拒 EXTERNAL */
  private async admitNewSession(): Promise<Result<void>> {
    await this.sweepSessions();
    const live = (): number => [...this.sessions.values()].filter((s) => s.state === 'ready' || s.state === 'turn').length;
    if (live() < this.maxSessions) return ok(undefined);
    const evictable = [...this.sessions.values()]
      .filter((s) => s.state === 'ready' && !s.pinned)
      .sort((a, b) => a.lastActivityAt - b.lastActivityAt)[0];
    if (evictable === undefined) {
      return fail('EXTERNAL', `external session limit reached (${live()} active sessions, cap ${this.maxSessions}); close one or wait for idle sessions to expire`);
    }
    await evictable.close();
    this.removeSession(evictable.key);
    return ok(undefined);
  }

  private removeSession(key: string): void {
    this.sessions.delete(key);
    for (const [alias, canonical] of [...this.aliases.entries()]) {
      if (canonical === key) this.aliases.delete(alias);
    }
  }

  /** 惰性清扫：空闲 ready 超 TTL → close+移除；dead 残留超 TTL → close（settle 唯一触发点——
   *  killProcess/handleProcessExit 不结算，跳过 close 即毁掉死会话的 worktree 结算债；close 幂等，
   *  已死进程对 conn/kill 零操作）+移除（resumeSessions 仍留 32 FIFO 写痕） */
  async sweepSessions(now: number = Date.now()): Promise<void> {
    for (const session of [...this.sessions.values()]) {
      if (session.pinned) continue;
      if (session.state === 'ready' && now - session.lastActivityAt > this.sessionTtlMs) {
        await session.close();
        this.removeSession(session.key);
      } else if (session.state === 'dead' && now - session.lastActivityAt > this.sessionTtlMs) {
        await session.close();
        this.removeSession(session.key);
      }
    }
  }

  /** 会话探测（subagent 续轮/worktree 复用）：返回 canonical key/cwd/state/specId；无则 undefined */
  sessionCwd(key: string): { key: string; specId: string; cwd: string; state: SessionState } | undefined {
    const found = this.lookupSession(key);
    if (found === undefined) return undefined;
    const s = found.session;
    return { key: found.key, specId: s.specId, cwd: s.cwd, state: s.state };
  }

  /** adopt 路径后置绑定：前台转后台的 run 启动时没有 taskId，台账提交后把 taskId 别名绑到已存会话 */
  bindTaskAlias(taskId: string, sessionKey: string): void {
    const found = this.lookupSession(sessionKey);
    if (found === undefined) return;
    this.aliases.set(taskId, found.key);
    if (found.session.sessionId !== undefined) {
      this.resumeSessions.set(taskId, { specId: found.session.specId, sessionId: found.session.sessionId });
    }
  }

  async closeSession(key: string): Promise<void> {
    const found = this.lookupSession(key);
    if (found === undefined) return;
    await found.session.close();
    this.removeSession(found.key);
  }

  private viewOf(session: ExternalSession): ExternalSessionView {
    const caps = session.capabilities;
    return {
      key: session.key,
      specId: session.specId,
      state: session.state,
      ...(session.sessionId !== undefined ? { sessionId: session.sessionId } : {}),
      approval: session.approval,
      catalog: session.catalog,
      capabilities: {
        loadSession: caps?.loadSession === true,
        sessionCapabilities: caps?.sessionCapabilities ?? null,
        promptCapabilities: caps?.promptCapabilities ?? null,
      },
      startedAt: session.startedAt,
      lastActivityAt: session.lastActivityAt,
      pinned: session.pinned,
      ...(session.worktreeKept !== undefined ? { worktreeKept: session.worktreeKept } : {}),
    };
  }

  private knownSessionKeys(): string {
    const keys = [...new Set([...this.sessions.keys(), ...this.aliases.keys()])];
    return keys.length > 0 ? keys.join(', ') : '(none)';
  }

  async listSessions(): Promise<ExternalSessionView[]> {
    await this.sweepSessions();
    return [...this.sessions.values()].map((s) => this.viewOf(s));
  }

  async control(req: ExternalControlRequest): Promise<Result<ExternalSessionView>> {
    await this.sweepSessions();
    const target = req.target.trim();
    if (target === '') return fail('INVALID_ARG', 'target is required (session key: label, background task id or teammate name)');
    const found = this.lookupSession(target);
    if (found === undefined) return fail('INVALID_ARG', `unknown external session "${target}"; known: ${this.knownSessionKeys()}`);
    const session = found.session;
    if (req.approval !== undefined && req.approval !== null) session.setApproval(req.approval);
    switch (req.action) {
      case 'status':
        return ok(this.viewOf(session));
      case 'set': {
        if (req.set === undefined || req.set === null) return fail('INVALID_ARG', 'set payload is required for action "set"');
        const r = await session.configure(req.set);
        if (!r.ok) return r;
        return ok(this.viewOf(session));
      }
      case 'cancel': {
        if (session.state === 'turn') await session.cancel();
        return ok(this.viewOf(session));
      }
      case 'close': {
        await session.close();
        const view = this.viewOf(session);
        this.removeSession(session.key);
        return ok(view);
      }
      case 'reopen': {
        if (session.state === 'ready' || session.state === 'turn') return ok(this.viewOf(session));
        const r = await session.reopen();
        if (!r.ok) return r;
        return ok(this.viewOf(session));
      }
      default:
        return fail('INVALID_ARG', `unknown action: ${String((req as { action?: unknown }).action)}`);
    }
  }

  /** 运行时收口：全部存活会话 close（在飞 turn 由 session.close 以 ABORTED 收口，不悬挂） */
  async dispose(): Promise<void> {
    const all = [...this.sessions.values()];
    this.sessions.clear();
    this.aliases.clear();
    this.turnSinks.clear();
    await Promise.all(all.map((s) => s.close()));
  }

  /** 持槽执行体（仅经 run 进入，槽位已持有）：拉起 → 行缓冲/全量缓冲喂方言 → exit/deadline 竞速 → 收口；
   *  resumeArgs/sessionId 在场=续跑轮（模板与 {session} 替换交 buildCliCommand 单点） */
  private async executeCli(spec: ExternalAgentSpec, req: ExternalRunRequest, promptFile: string | undefined, resumeArgs?: string[], resumeSessionId?: string): Promise<Result<ExternalRunResult>> {
    // 行翻译跨行状态外置 dialects 公共单点；text 方言无状态（全量缓冲即终值）
    const st = spec.dialect === 'text' ? undefined : createDialectState();
    const emit = (e: SessionEvent): void => { req.onEvent?.(e); };
    let out = ''; // text 方言全量缓冲（cap TEXT_CAP 截尾保尾——结论段在后）
    let diag = ''; // claude/codex 非 JSON 行诊断尾（cap DIAG_CAP 保尾，失败随行）
    const noteDiag = (line: string): void => {
      diag += `${line}\n`;
      if (diag.length > DIAG_CAP) diag = diag.slice(diag.length - DIAG_CAP);
    };
    const handleLine = (line: string): void => {
      const trimmed = line.trim();
      if (trimmed.length === 0) return;
      try {
        JSON.parse(trimmed) as unknown;
      } catch {
        noteDiag(trimmed); // 非 JSON 行：协议方言不识别，留存作失败诊断
      }
      for (const e of (spec.dialect === 'claude-stream-json'
        ? translateClaudeLine(trimmed, st!, req.label, Date.now())
        : translateCodexLine(trimmed, st!, req.label, Date.now()))) emit(e);
    };
    let buffer = '';
    const onData = (chunk: string): void => {
      if (st === undefined) {
        out += chunk;
        if (out.length > TEXT_CAP) out = out.slice(out.length - TEXT_CAP);
        return;
      }
      buffer += chunk;
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        handleLine(line);
        nl = buffer.indexOf('\n');
      }
      // 尾半行留存，待下一 chunk 拼接（跨 chunk 撕裂行缓冲）
    };
    let exitCode: number | undefined;
    let settleExit: (code: number) => void = () => {};
    const exited = new Promise<number>((res) => { settleExit = res; });
    const onExit = (code: number): void => {
      exitCode = code;
      settleExit(code);
    };
    // 拉起：throw 与 Result fail 均降级 unavailable（CLI 不在 PATH 等；后端无 execBackground 同降级）
    let pid = 0;
    try {
      if (this.sandbox.execBackground === undefined) {
        return this.unavailable(spec, 'backend has no execBackground');
      }
      const built = buildCliCommand(spec, req.prompt, promptFile, resumeArgs, resumeSessionId, this.sandbox.shellDialect ?? 'posix');
      const spawned = await this.sandbox.execBackground(built.cmd, {
        cwd: req.cwd,
        onData,
        onExit,
        // 条目 env 透传（多账号/多端点隔离）：值保持盘上原样（~/$ENV: 此处展开注入——配置面不实化密钥）
        ...(spec.env !== undefined && Object.keys(spec.env).length > 0 ? { env: expandExternalAgentEnv(spec.env) } : {}),
        ...(built.stdin !== undefined ? { input: built.stdin } : {}),
      });
      if (!spawned.ok) {
        return this.unavailable(spec, spawned.error.message);
      }
      pid = spawned.value.pid;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return this.unavailable(spec, msg);
    }
    let aborted = false;
    const kill = (): void => {
      if (pid > 0) {
        try {
          this.sandbox.killBackground?.(pid);
        } catch {
          // kill 失败吞（进程已死 ESRCH 等）：收口走 exit 通道，不向上炸
        }
      }
    };
    const onAbort = (): void => { aborted = true; kill(); };
    if (req.signal !== undefined) {
      req.signal.addEventListener('abort', onAbort, { once: true });
      // spawn await 窗口内已触发：addEventListener 不补发已过事件，显式对齐一次
      if (req.signal.aborted) onAbort();
    }
    // deadline 竞速：exit promise vs 定时器（deadline 已过 → 0ms，仍让出事件循环；exit 已决则微任务先行胜出）
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeoutOutcome = new Promise<'timeout'>((res) => {
      timeoutId = setTimeout((): void => res('timeout'), Math.max(0, req.deadlineAt - Date.now()));
      timeoutId.unref?.();
    });
    const outcome = await Promise.race([exited.then((): 'exit' => 'exit'), timeoutOutcome]);
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    if (req.signal !== undefined) req.signal.removeEventListener('abort', onAbort);
    if (outcome === 'timeout') {
      kill(); // 进程树收割；迟到的 onExit 幂等无害
      return fail('EXTERNAL', `external agent "${req.id}" timed out`);
    }
    if (aborted) {
      return fail('EXTERNAL', `external agent "${req.id}" aborted`);
    }
    if (exitCode !== 0) {
      const tail = (st === undefined ? out.slice(-DIAG_CAP) : diag).trim();
      return fail('EXTERNAL', `external agent "${req.id}" failed (exit ${exitCode})${tail !== '' ? `: ${tail}` : ''}`);
    }
    if (st !== undefined) {
      const r = dialectResult(st);
      if (r.reply === '') {
        return fail('EXTERNAL', `external agent "${req.id}" finished without a reply`);
      }
      // ok 终态续跑登记（§5.7）：仅 dialect 捕获到 session id 才入册（text 方言无态、result 行缺
      // session_id 皆不入册——无 id 即无续跑面）；failed/timeout/abort 终态不登记
      if (st.sessionId !== undefined) {
        this.rememberResumeSession(req.label, req.taskId, req.id, st.sessionId);
      }
      return ok(r);
    }
    if (out === '') {
      return fail('EXTERNAL', `external agent "${req.id}" finished without a reply`);
    }
    return ok({ reply: out, tokens: 0 });
  }

  /** 拉起降级单点：throw 与 Result fail 同归一，loginHint 在场随行（登录缺失是首要嫌疑） */
  private unavailable(spec: ExternalAgentSpec, detail: string): Result<ExternalRunResult> {
    return fail('EXTERNAL', `external agent "${spec.id}" unavailable: ${detail}${spec.loginHint !== undefined ? `; ${spec.loginHint}` : ''}`);
  }
}
