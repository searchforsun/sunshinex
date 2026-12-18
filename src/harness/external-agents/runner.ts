/** ExternalAgentRunner（spec §5）：外部 coding agent 拉起并收取终报——
 *  并发信号量护持（Semaphore 单点，帽 = maxConcurrent ?? externalConcurrentEnv()）→ 条目实时决议
 *  （resolve 每次调 load()，disabled 当未知——配置变更下轮即生效，spec §3.5）→ 传输分派：
 *  cli=headless 子进程（transports/cli.ts 单点：{prompt} argv / {promptFile} 临时简报文件 / 皆无 stdin）、
 *  acp=JSON-RPC over stdio（transports/acp.ts，approval 审批经 deps.ask 路由 §5.4）→ 输出方言解析
 *  （claude/codex 行缓冲喂 dialects 公共单点逐事件转发；text 全量缓冲兜底，不发 token 事件）→
 *  exit/deadline 竞速 + abort 杀树（taskboard external-cli 同款机制，收编自 taskboard 形态；
 *  那边自登台账是板分支特例，此处按 spec §5.1 不二次登账）。错误通道归 Result EXTERNAL 域。 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadExternalAgents, type ExternalAgentSpec } from '../../config/external-agents';
import { externalConcurrentEnv } from '../../config/termination-config';
import { Result, ok, fail } from '../../result';
import type { AskUserSeam, SessionEvent, ToolBackend } from '../../types';
import { newId } from '../../ids';
import { createDialectState, dialectResult, translateClaudeLine, translateCodexLine } from './dialects';
import { Semaphore } from './semaphore';
import { buildCliCommand } from './transports/cli';
import { runAcpSession } from './transports/acp';

export interface ExternalRunRequest {
  /** 配置条目 id（resolve 实时决议） */
  id: string;
  /** 事件 payload.subagent 标与呈现面短标题 */
  label: string;
  /** 简报原文（外部进程零快照，简报即全部上下文） */
  prompt: string;
  /** 工作目录（worktree 隔离树根等；缺席=继承当前进程） */
  cwd?: string;
  /** 唯一硬闸（epoch ms）：到点杀进程树 */
  deadlineAt: number;
  /** 中止信号：abort → 杀进程树（父中断级联/task_stop 承接） */
  signal?: AbortSignal;
  /** 方言翻译事件出口（token/tool-call/tool-result） */
  onEvent?: (e: SessionEvent) => void;
}

export interface ExternalAgentRunnerDeps {
  sandbox: ToolBackend;
  /** 条目清单源：缺省 loadExternalAgents()；resolve/run 每次调用实时取（spawn 非热路径，IO 可忽略），测试注入假 load */
  load?: () => { entries: ExternalAgentSpec[] };
  /** 运行时数据域（promptFile 落 <dataDir>/tmp/）；缺席落 os.tmpdir() 兜底 */
  dataDir?: string;
  /** 问询接缝：acp 传输 approval:'ask' 审批路由用（ACP 客户端接线消费），缺席按 deny 兜底 */
  ask?: AskUserSeam;
  /** 并发帽：缺省 externalConcurrentEnv()（SUNSHINEX_EXTERNAL_CONCURRENT，缺省 10） */
  maxConcurrent?: number;
}

export type ExternalRunResult = { reply: string; tokens: number };

const TEXT_CAP = 512 * 1024;
const DIAG_CAP = 2048;

export class ExternalAgentRunner {
  private readonly sandbox: ToolBackend;
  private readonly load: () => { entries: ExternalAgentSpec[] };
  private readonly dataDir: string | undefined;
  private readonly ask: AskUserSeam | undefined;
  private readonly semaphore: Semaphore;

  constructor(deps: ExternalAgentRunnerDeps) {
    this.sandbox = deps.sandbox;
    this.load = deps.load ?? loadExternalAgents;
    this.dataDir = deps.dataDir;
    this.ask = deps.ask;
    this.semaphore = new Semaphore(deps.maxConcurrent ?? externalConcurrentEnv());
  }

  /** 条目决议实时读清单（disabled 当未知）：配置变更后下一个调用即按新清单决议（spec §3.5 下轮生效） */
  resolve(id: string): ExternalAgentSpec | undefined {
    return this.load().entries.find((e) => e.enabled && e.id === id);
  }

  /** 已启用 id 清单（spawn 校验面 unknown 提示用）：与 resolve 同一实时读清单口径——单点防两处列表漂移 */
  enabledIds(): string[] {
    return this.load().entries.filter((e) => e.enabled).map((e) => e.id);
  }

  /** 核心执行：并发信号量全程护持——槽位获取 → 持槽执行 → finally 释放（排队等待计入 deadline） */
  async run(req: ExternalRunRequest): Promise<Result<ExternalRunResult>> {
    await this.semaphore.acquire();
    try {
      return await this.runHeld(req);
    } finally {
      this.semaphore.release();
    }
  }

  /** 持槽执行前置：条目决议 → 传输/方言分派 → 简报文件落盘（run 收束 finally 删除） */
  private async runHeld(req: ExternalRunRequest): Promise<Result<ExternalRunResult>> {
    const spec = this.resolve(req.id);
    if (spec === undefined) {
      const ids = this.enabledIds();
      return fail('EXTERNAL', `unknown external agent "${req.id}"; configured: ${ids.length > 0 ? ids.join(', ') : '(none)'}`);
    }
    if (spec.transport === 'acp') {
      // acp 传输经 ACP 客户端（transports/acp.ts）：JSON-RPC over stdio；approval:'ask' 审批经 deps.ask 路由（§5.4，
      // headless 缺席按 deny 兜底在客户端内裁决）
      return runAcpSession(spec, req, this.sandbox, this.ask !== undefined ? { ask: this.ask } : undefined);
    }
    if (spec.dialect !== 'text' && spec.dialect !== 'claude-stream-json' && spec.dialect !== 'codex-jsonl') {
      return fail('EXTERNAL', `external agent "${req.id}" has unsupported dialect "${spec.dialect}" for cli transport`);
    }
    if (req.signal?.aborted === true) {
      return fail('EXTERNAL', `external agent "${req.id}" aborted`);
    }
    // {promptFile} 占位：简报先落盘再传路径（dataDir 缺席落 os.tmpdir 兜底），run 收束删除
    let promptFile: string | undefined;
    if (spec.args.some((a) => a.includes('{promptFile}'))) {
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
      return await this.executeCli(spec, req, promptFile);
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

  /** 持槽执行体（仅经 run 进入，槽位已持有）：拉起 → 行缓冲/全量缓冲喂方言 → exit/deadline 竞速 → 收口 */
  private async executeCli(spec: ExternalAgentSpec, req: ExternalRunRequest, promptFile?: string): Promise<Result<ExternalRunResult>> {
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
      const built = buildCliCommand(spec, req.prompt, promptFile);
      const spawned = await this.sandbox.execBackground(built.cmd, {
        cwd: req.cwd,
        onData,
        onExit,
        // 条目 env 透传（多账号/多端点隔离）：值已在配置解析面做过 ~/$ENV: 展开，此处原样合并注入
        ...(spec.env !== undefined && Object.keys(spec.env).length > 0 ? { env: spec.env } : {}),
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
