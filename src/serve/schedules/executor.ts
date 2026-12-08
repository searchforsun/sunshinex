import { defaultScratchRoot } from '../session-lifecycle';
import type { CreateSessionOpts } from '../session-lifecycle';
import type { Result } from '../../result';
import type { RunEndInfo, SessionRuntime } from '../session';
import { purgeSession, writeSessionMeta } from '../../session/journal';
import { newId } from '../../ids';
import type { RunRecord, RunStatus, RunTrigger, ScheduleJob, ScheduleTargetKind } from './model';
import type { ScheduleStore } from './store';

const RETAIN_MAX = 10;

/** 执行器对 daemon 的触点面（Task 6 装配注入）：建/取/释放运行时 + 当前 active 会话 + 时钟 */
interface ScheduleExecutorIo {
  createSession(root: string, opts?: CreateSessionOpts): Result<{ sessionId: string }>;
  getSession(id: string): SessionRuntime | undefined;
  releaseSession(id: string): void;
  activeSessionId(): string | undefined;
  /** 通道绑定会话复用（2026-11-25 用户裁定②「定时/唤醒落最新会话,sunx 只有一个活的」）：
   *  按工作区根回列通道绑定且在座的会话（daemon 按绑定档+channelMeta 判定）——定时触发提交进
   *  它（闲=新轮,忙=排队）,不再另建会话;缺席=按既有建席流程 */
  reuseChannelSession?(root: string): SessionRuntime | undefined;
  /** SUNX 目标（2026-11-21 用户裁定「指令落点三种」）：按 journal id 取在座会话，缺席则复活
   *  （不抢 GUI active）；不可用=undefined。执行器只提交，不再建会话。 */
  sunxTargetSession?(journalId: string): SessionRuntime | undefined;
  /** 通道目标：按 通道id+聊天id 取该聊天绑定会话（在座直接用；离座按绑定 journal 复活）。 */
  channelTargetSession?(channelId: string, chatId: string): SessionRuntime | undefined;
  /** 项目指定会话目标（2026-12-07 用户裁定「项目会话添加指定会话的定时任务」）：按工作区根+
   *  journal id 取会话（在座直接用；离座按 root 建席+attach 复活，不抢 active）。 */
  projectTargetSession?(root: string, journalId: string): SessionRuntime | undefined;
  now?: () => number;
}

/** runId 铸造(2026-12-08 用户裁定「前缀_UUIDv4」):run_<uuid>——旧 run-+8hex(仅 32bit 防撞)退役 */
function newRunId(): string {
  return newId('run');
}
function pad(n: number): string {
  return String(n).padStart(2, '0');
}
/** 标题时间戳（本地墙钟）：`MM-DD HH:mm` */
function stamp(now: number): string {
  const d = new Date(now);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 定时任务执行器（spec §6）：到点建普通会话 → 提交任务 → 记 running 记录 → onRunEnd 回填终态。
 * `run` 是 ScheduleEngine 的 execute 回调；契约要求**绝不抛**（引擎 timer 面不设防，一次异常不得
 * 打断 daemon 调度）：任何失败都落 failed 记录并返回 runId，运行态尽力释放/清理。
 * LRU（spec §6.10）：已结束的运行时最多保留 10 个，超出释放最旧且非 daemon active 的。
 */
export class ScheduleExecutor {
  private readonly now: () => number;
  private readonly retained: Array<{ id: string; endedAt: number }> = [];
  /** 复用座集（裁定②）：finish 的 LRU 释放对其跳过——释放=通道聊天断链 */
  private readonly reused = new Set<string>();

  constructor(private readonly io: ScheduleExecutorIo, private readonly store: ScheduleStore) {
    this.now = io.now ?? (() => Date.now());
  }

  /** running 行落账（三落点共用：行装配单点——新落点只经 extra 补差异列）。sessionId 由调用方
   *  显式传入（created=建席返回 id；reused/existing=运行时 id），journalId 取运行时随挂档 */
  private addRunningRow(
    job: ScheduleJob,
    id: string,
    trigger: RunTrigger,
    plannedAt: number | undefined,
    startedAt: number,
    root: string,
    sessionId: string,
    target: SessionRuntime,
    extra?: Pick<RunRecord, 'target' | 'targetLabel' | 'targetPlatform'>,
  ): void {
    this.store.addRun(job.id, {
      id,
      trigger,
      ...(plannedAt !== undefined ? { scheduledAt: plannedAt } : {}),
      startedAt,
      status: 'running',
      sessionId,
      ...(target.attachedJournalId !== undefined ? { journalId: target.attachedJournalId } : {}),
      root,
      ...extra,
    });
  }

  /** 终态观测注册（三落点共用）：onRunEnd→finish 回填（sessionId 显式传入，同上行口径）；
   *  注册失败不改已受理事实（记录停 running，daemon 重启对账兜底） */
  private observeRunEnd(job: ScheduleJob, id: string, sessionId: string, target: SessionRuntime): void {
    try {
      target.onRunEnd((info) => this.finish(job.id, id, sessionId, info));
    } catch {
      /* 观测面注册失败不改已受理事实：记录停在 running,daemon 重启对账兜底 */
    }
  }

  run(job: ScheduleJob, trigger: RunTrigger, plannedAt?: number): string | undefined {
    let id: string;
    try {
      id = newRunId();
    } catch {
      return undefined; // 随机源不可用：无可记录标识，宁缺记录不抛
    }
    let startedAt = 0;
    let root = '';
    let sessionId: string | undefined;
    let session: SessionRuntime | undefined;
    let journalId: string | undefined;
    try {
      startedAt = this.now();
      root = job.root === 'default' ? defaultScratchRoot() : job.root;
      // 指令落点（2026-11-21 用户裁定三种；2026-12-07 project 增指定会话）：sunx/channel 发给
      // 已有会话（不建席）；project 带目标 journal=发该已有项目会话（不建席，忙=排队）；
      // project 无目标/旧任务（target 缺席）走下方原建席链，行为不变
      if (job.target === 'sunx' || job.target === 'channel' || (job.target === 'project' && job.targetJournalId !== undefined)) {
        return this.runOnExisting(id, job, trigger, plannedAt, startedAt, root);
      }
      // 通道绑定会话复用（裁定②,见 io 注）：提交进最新绑定会话,零新席;忙=steer 排队不丢;
      // 复用座标记 reused——finish 不进 retained LRU（释放=聊天断链）
      const reused = this.io.reuseChannelSession?.(root);
      if (reused !== undefined) {
        const submitted = reused.submitExternal(job.prompt);
        if (!submitted.ok && submitted.status === 409) reused.steer(job.prompt);
        else if (!submitted.ok) {
          this.addFailed(id, job, trigger, plannedAt, startedAt, root, submitted.error);
          return id;
        }
        this.reused.add(reused.id);
        this.addRunningRow(job, id, trigger, plannedAt, startedAt, root, reused.id, reused);
        this.observeRunEnd(job, id, reused.id, reused);
        return id;
      }
      const created = this.io.createSession(root, { mode: job.mode, activate: false, ...(job.model !== undefined ? { model: job.model } : {}) });
      if (!created.ok) {
        this.addFailed(id, job, trigger, plannedAt, startedAt, root, created.error.message);
        return id;
      }
      sessionId = created.value.sessionId;
      session = this.io.getSession(sessionId);
      if (session === undefined) {
        this.release(sessionId);
        this.addFailed(id, job, trigger, plannedAt, startedAt, root, 'session not found after create');
        return id;
      }
      // 强度边界（spec §6.6 防御）：非法/不可用档位 setEffort 返回 false——回落 medium，仍失败则
      // 保持会话缺省（提交链不因强度设置失败中断）
      if (!session.setEffort(job.effort)) session.setEffort('medium');
      session.ensureJournalMinted();
      journalId = session.attachedJournalId;
      if (journalId !== undefined) {
        // scheduled=定时任务执行会话标记（2026-11-21）：侧栏会话行在相对时间左侧挂钟面图标
        writeSessionMeta(session.dataDir, journalId, { title: `${job.name} · ${stamp(startedAt)}`, scheduled: true });
      }
      const submitted = session.submit(job.prompt);
      if (!submitted.ok) {
        // 拒收（如 409 运行中）：运行时释放 + 出生档/meta 清除——不留空会话痕迹
        this.release(sessionId);
        this.purge(session.dataDir, journalId);
        this.addFailed(id, job, trigger, plannedAt, startedAt, root, submitted.error);
        return id;
      }
      this.addRunningRow(job, id, trigger, plannedAt, startedAt, root, sessionId, session);
      this.observeRunEnd(job, id, sessionId, session);
      return id;
    } catch (e) {
      // 建会话后的任一环节抛错（ensureJournalMinted/meta 写/submit 内部异常等）：尽力收尸再记 failed
      const message = e instanceof Error ? e.message : String(e);
      const jid = journalId ?? session?.attachedJournalId;
      if (sessionId !== undefined) this.release(sessionId);
      if (session !== undefined && jid !== undefined) this.purge(session.dataDir, jid);
      this.addFailed(id, job, trigger, plannedAt, startedAt, root, message);
      return id;
    }
  }

  /** 发给已有会话（2026-11-21 用户裁定「SUNX/通道 后面两种发给已有会话」）：解析目标 → 记 running
   *  → 透传模型/强度/权限 → 提交（忙=steer 排队）。目标不可用=记 failed，绝不新建会话。
   *  设置透传与提交异步完成（setMode 是 Promise），提交失败回写 failed。 */
  private runOnExisting(
    id: string,
    job: ScheduleJob,
    trigger: RunTrigger,
    plannedAt: number | undefined,
    startedAt: number,
    fallbackRoot: string,
  ): string {
    const kind: ScheduleTargetKind = job.target === 'channel' ? 'channel' : job.target === 'project' ? 'project' : 'sunx';
    let resolved: SessionRuntime | undefined;
    try {
      resolved =
        kind === 'sunx'
          ? job.targetJournalId !== undefined
            ? this.io.sunxTargetSession?.(job.targetJournalId)
            : undefined
          : kind === 'project'
            ? job.targetJournalId !== undefined
              ? this.io.projectTargetSession?.(fallbackRoot, job.targetJournalId)
              : undefined
            : job.targetChannelId !== undefined && job.targetChatId !== undefined
              ? this.io.channelTargetSession?.(job.targetChannelId, job.targetChatId)
              : undefined;
    } catch {
      resolved = undefined;
    }
    if (resolved === undefined) {
      this.addFailed(
        id,
        job,
        trigger,
        plannedAt,
        startedAt,
        fallbackRoot,
        kind === 'sunx' ? 'Sunx session is not available' : kind === 'project' ? 'Project session is not available' : 'Channel chat is not available',
        kind,
        job.targetLabel,
      );
      return id;
    }
    const target = resolved;
    this.reused.add(target.id); // 已有会话永不 LRU 释放（释放=会话/tab 断链）
    try {
      this.addRunningRow(job, id, trigger, plannedAt, startedAt, target.root !== '' ? target.root : fallbackRoot, target.id, target, {
        target: kind,
        ...(job.targetLabel !== undefined ? { targetLabel: job.targetLabel } : {}),
        ...(job.targetPlatform !== undefined ? { targetPlatform: job.targetPlatform } : {}),
      });
    } catch {
      /* 落盘失败由 store 内兜底；run 契约不抛 */
    }
    void (async () => {
      try {
        // 右侧权限/模型/强度透传（2026-11-21 用户裁定）：模型/强度立即生效；权限在会话运行中
        // 改不了（busy）则保持当前，提交仍走 steer 排队
        if (job.model !== undefined) {
          try {
            target.setModel(job.model);
          } catch {
            /* 未知模型：沿用会话当前模型 */
          }
        }
        // 强度边界（spec §6.6 防御，同建席链）：非法/不可用档位 setEffort 返回 false——回落 medium，
        // 仍失败则保持会话缺省（提交链不因强度设置失败中断）
        if (!target.setEffort(job.effort)) target.setEffort('medium');
        try {
          await target.setMode(job.mode);
        } catch {
          /* 会话忙/非法档：保持当前权限 */
        }
        const submitted = target.submitExternal(job.prompt);
        if (!submitted.ok && submitted.status === 409) target.steer(job.prompt);
        else if (!submitted.ok) {
          this.store.patchRun(job.id, id, { status: 'failed', endedAt: this.now(), error: submitted.error });
          return;
        }
        this.observeRunEnd(job, id, target.id, target);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        try {
          this.store.patchRun(job.id, id, { status: 'failed', endedAt: this.now(), error: message });
        } catch {
          /* 落盘兜底 */
        }
      }
    })();
    return id;
  }

  /** run 收尾回填（spec §6.9）：done→succeeded，interrupted→stopped，其它/异常→failed。
   *  seconds 可为 0（边界拒收）——信息性字段，无正值不变量 */
  private finish(jobId: string, runIdValue: string, sessionId: string, info: RunEndInfo): void {
    const status: RunStatus = info.stopReason === 'done' ? 'succeeded' : info.stopReason === 'interrupted' ? 'stopped' : 'failed';
    try {
      this.store.patchRun(jobId, runIdValue, {
        status,
        endedAt: info.endedAt,
        seconds: info.seconds,
        ...(status === 'failed' ? { error: info.stopReason ?? 'run failed' } : {}),
      });
    } catch {
      /* 落盘已在 store 内兜底；此处再兜 callback 面不向 run teardown 抛 */
    }
    this.retain(sessionId, info.endedAt);
  }

  /** LRU（spec §6.10）：保留至多 RETAIN_MAX 个已结束运行时，释放最旧的非 active；active 永不释放
   *  （全为 active 的极端下宁超留断循环——内存卫生不得牺牲在座会话） */
  private retain(sessionId: string, endedAt: number): void {
    if (this.reused.has(sessionId)) return; // 复用座永不释放(聊天活链)
    this.retained.push({ id: sessionId, endedAt });
    while (this.retained.length > RETAIN_MAX) {
      let active: string | undefined;
      try {
        active = this.io.activeSessionId();
      } catch {
        active = undefined;
      }
      const idx = this.retained.findIndex((r) => r.id !== active);
      if (idx < 0) return;
      const [old] = this.retained.splice(idx, 1);
      if (old === undefined) return;
      this.release(old.id);
    }
  }

  private release(sessionId: string): void {
    try {
      this.io.releaseSession(sessionId);
    } catch {
      /* 尽力释放：注册表触点异常不得击穿 run 契约 */
    }
  }

  private purge(dataDir: string, journalId: string | undefined): void {
    if (journalId === undefined) return;
    try {
      purgeSession(dataDir, journalId);
    } catch {
      /* 尽力清理出生空档（purge 自身已逐档容错） */
    }
  }

  private addFailed(id: string, job: ScheduleJob, trigger: RunTrigger, plannedAt: number | undefined, at: number, root: string, error: string, target?: ScheduleTargetKind, targetLabel?: string): void {
    const run: RunRecord = {
      id,
      trigger,
      ...(plannedAt !== undefined ? { scheduledAt: plannedAt } : {}),
      startedAt: at,
      endedAt: at,
      status: 'failed',
      root,
      error,
      ...(target !== undefined ? { target } : {}),
      ...(targetLabel !== undefined ? { targetLabel } : {}),
      ...(target === 'channel' && job.targetPlatform !== undefined ? { targetPlatform: job.targetPlatform } : {}),
    };
    try {
      this.store.addRun(job.id, run);
    } catch {
      /* 记录失败不改控制流：run 契约绝不抛 */
    }
  }
}
