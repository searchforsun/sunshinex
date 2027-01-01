import * as fs from 'node:fs';
import * as path from 'node:path';
import { compactSessionChain, sessionContextBreakdown } from '../harness/context';
import { agentsInitGoal } from '../harness/agents-init';
import { resolvePromptSlot } from '../harness/prompts/registry';
import { schedulerGoal, agentTeamGoal, swarmGoal } from '../harness/task-recipes';
import { newId } from '../ids';
import { isModelSummarizer } from '../harness/context/summarizer';
import { removeLearnedSkill } from '../harness/skills';
import { setMemorySessionOverride } from '../config/memory-config';
import { MemoryStore } from '../harness/memory/store';
import { consolidateMemory } from '../harness/memory/consolidate';
import { markSessionArchived, purgeSession, purgeSideJournals, readSessionMeta } from '../session/journal';
import { userNotice, type MessageKey } from '../i18n';
import type { SessionRuntime } from './session';
import type { I18nSidecar, SunxPeerRef } from '../types';

/** command 直跑通道(G10 spec §6):TUI handleSlash 分支的 daemon 移植层。
 *  纪律:操作共享 runtime 单点;纯函数(chainToHistoryItems/runCompaction/contextBreakdown)从
 *  harness/context 公开面直接 import——零复制;pushMsg → transcript.push(notice)。
 *  支持集按批扩:重流程分支(/init /goal /plan /skill /kb-index /memory-add /memory-gc /tasks)随
 *  共享化批次逐批入列,GET /commands 消费面置灰判定同步。
 *  回执文案=规范英文单语产出(底层产出语言中立原始语言——agent 动态内容与报错
 *  除外;语言渲染归前端:GUI 固定头模式表 gui/src/i18n-notice.ts、TUI 自身 t()。daemon 语言不再
 *  影响回执;固定回执文案改词库键单点 src/i18n——userNotice 铸造 sidecar 随行(BatchB /memory 族
 *  起),GUI 按条目旁车词库渲染,模式表只作无旁车旧档兜底) */

/** 当前通道支持集(gui 命令面板置灰判定源;随分支移植批扩) */
export const COMMAND_SUPPORT = ['/status', '/compact', '/context', '/memory', '/memory-rm', '/memory-gc', '/memory-on', '/memory-off', '/archive', '/unarchive', '/delete', '/plan', '/skills-rm', '/init', '/goal', '/scheduler', '/agent-team', '/swarm'] as const;
/** 无参命令（runCommandBody 不消费参数）：带任何参数 → 整体不是合法命令——/commands 载荷下发,
 *  GUI 提交门控同源消费（D125 双写收敛） */
export const ARGLESS_COMMANDS: readonly string[] = ['/status', '/context', '/memory-on', '/memory-off', '/archive', '/unarchive', '/delete'];
/** 自由文本命令：参数体可再含 / 词（目标文本/嵌命令词不破格）——同载荷下发 */
export const FREE_TEXT_COMMANDS: readonly string[] = ['/plan', '/compact', '/skills-rm', '/init', '/goal', '/scheduler', '/agent-team', '/swarm'];

type CommandRunResult = 'ok' | 'unsupported' | 'busy';

const IDLE_ONLY = new Set(['/compact', '/archive', '/unarchive', '/delete', '/memory-rm', '/memory-gc', '/init', '/goal', '/scheduler', '/agent-team', '/swarm']);

function isCommandSupported(line: string): boolean {
  return (COMMAND_SUPPORT as readonly string[]).includes(line.split(/\s/)[0] ?? '');
}

/** 用户消息里的命令协议链接 `[显示名](cmd:<name>)`（可带参数）→ 斜杠命令行；否则 null。
 *  命令以 mdlink 协议呈现，解析在系统层拦截：只有**整条消息**
 *  锚定为单个 cmd 链接才当命令执行（正文里的命令引用不误触）。
 *  参数合法性对齐 GUI submitText 门控：无参命令带任何参数=整条不构成合法命令（回落普通文本），
 *  自由文本命令（plan/compact/skills-rm）允许任意参数；不支持的命令名同样不拦截。 */
export function commandLineFromProtocol(text: string, extraSupported: readonly string[] = []): string | null {
  const m = /^\s*\[[^\]\n]+\]\(cmd:([^)\s]+)\)(?:\s+([\s\S]*))?$/.exec(text);
  if (m === null) return null;
  const name = (m[1] ?? '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) return null;
  const cmd = `/${name}`;
  if (!isCommandSupported(cmd) && !extraSupported.includes(cmd)) return null;
  const args = (m[2] ?? '').trim();
  // 参数合法性单点（ARGLESS_COMMANDS/FREE_TEXT_COMMANDS,/commands 载荷同源下发——D125 GUI 门控消费）
  if (ARGLESS_COMMANDS.includes(cmd) && args !== '') return null;
  // 其余命令：参数里再出现 / 命令词（如 `/status /compact`）同样不构成合法命令
  if (!ARGLESS_COMMANDS.includes(cmd) && !FREE_TEXT_COMMANDS.includes(cmd) && /(^|\s)\/[a-zA-Z][\w-]/.test(args)) return null;
  return `${cmd}${args !== '' ? ` ${args}` : ''}`;
}

export async function runCommand(s: SessionRuntime, line: string, capture?: (text: string, i18n?: I18nSidecar) => void, fromSunx?: SunxPeerRef, displayText?: string): Promise<CommandRunResult> {
  const cmd = line.split(/\s/)[0] ?? '';
  if (!isCommandSupported(line)) return 'unsupported';
  // Sunx 无 exit_plan 出牌面（SUNX_FACE_TOOLS 不含）——计划模式在 Sunx 无闭环
  if (s.sessionKind === 'sunx' && cmd === '/plan') return 'unsupported';
  if (IDLE_ONLY.has(cmd) && s.status() !== 'idle') return 'busy';
  // 命令气泡入档+回显(对齐 TUI submit 先例 j.log({t:'user'})+pushMsg 回显):
  // unsupported/busy 先行拦截——只有真执行的命令落 user 行,回放(刷新/回溯)才可见「执行过什么命令」
  // 的气泡而不仅结果回执;user 事件走 pump 单点(kernel 归约→journal 行+WS 广播),不进模型上下文
  // (命令不调 appendInstructionLine,模型链零影响)。群主 fan-out：
  // fromSunx 随 user 行落归因——命令正文不加前缀，命令解析仍看原始 line（首 token）。
  s.pump({ type: 'user', text: displayText ?? line, ts: Date.now(), ...(fromSunx !== undefined ? { payload: { fromSunx } } : {}) });
  // 命令执行三态(与工具行三态一致):tool-call 行=执行中(波纹),tool-result
  // 行=完成/失败终态——同步命令不再只落孤立 notice;回执文本经 notice 捕获为结果载荷
  const callId = newId('cmd'); // 统一随机标识单点(newId)
  s.pump({ type: 'tool-call', text: cmd, payload: { input: {}, callId, status: 'pending' }, ts: Date.now() });
  let resultText = '';
  let resultI18n: I18nSidecar | undefined;
  const notice = (text: string, i18n?: I18nSidecar): void => {
    resultText = text; // 捕获为工具结果载荷(不再单独落 notice——三态行即回执面)
    resultI18n = i18n; // 词库旁车随行(完成 tool-result 事件+内核 tool 条目同携——GUI 回执面词库渲染)
    capture?.(text, resultI18n); // IM 通道回执面(channels commandText 等):同文本旁路捕获+词库旁车随行(渲染归 IM 呈现层),帧面零变化
  };
  // 命令中断(命令运行态可中断,中断回执=对应命令的专属文案):中止信号
  // 挂 Session.commandAbort,interrupt 端点无 run 在途即中止命令;中断即刻落终态回执(命令名专属文案,
  // 灰色系统提示——用户主动止,非失败),命令体迟到结果不再二次落行;体内在 apply 前检查信号=零副作用回滚
  const ac = new AbortController();
  s.commandAbort = ac;
  let settled = false;
  const emitInterrupted = (): void => {
    if (settled) return;
    settled = true;
    const n = interruptedNotice(cmd);
    s.pump({
      type: 'tool-result',
      text: n.text,
      payload: { callId, status: 'completed', ok: true, interrupted: true },
      ...(n.i18n !== undefined ? { i18n: n.i18n } : {}),
      ts: Date.now(),
    });
  };
  ac.signal.addEventListener('abort', emitInterrupted, { once: true });
  try {
    const r = await runCommandBody(s, line, cmd, notice, ac.signal);
    if (!settled) {
      settled = true;
      s.pump({
        type: 'tool-result',
        text: resultText,
        payload: { callId, status: 'completed', ok: true },
        ...(resultI18n !== undefined ? { i18n: resultI18n } : {}),
        ts: Date.now(),
      });
    }
    return r;
  } catch (err) {
    if (ac.signal.aborted) {
      emitInterrupted(); // 体内因信号抛出=中断收口(非失败),HTTP 面照常 ok
      return 'ok';
    }
    if (!settled) {
      settled = true;
      // 状态校验（P4a 四件套）：失败文本=原始动态 err（无固定模板前缀）——不铸键（sidecar 缺席=
      // 渲染层英文原样兜底），失败回执永不携 done 键
      s.pump({
        type: 'tool-result',
        text: err instanceof Error ? err.message : String(err),
        payload: { callId, status: 'failed', ok: false },
        ts: Date.now(),
      });
    }
    throw err;
  } finally {
    ac.signal.removeEventListener('abort', emitInterrupted);
    if (s.commandAbort === ac) s.commandAbort = undefined;
  }
}

/** /context 摘要单点（daemon 恒规范英文产出——GUI i18n-notice 整块镜像逐字消费；标签双语由
 *  渲染层承载）:runCommandBody /context 分支(GUI/TUI 转录面)与通道 commandText（IM 回执面)
 *  共用本单点,零第二实现 */
export function contextBreakdownNotice(s: SessionRuntime): string {
  const b = sessionContextBreakdown(s.runtime.harness); // 装配单点(D82 批B);紧凑行呈现留本面(GUI i18n 镜像逐字消费)
  const LABELS: Record<string, string> = {
    stable: 'stable segment',
    instructions: 'instructions',
    skills: 'skills',
    agents: 'subagents',
    teams: 'teams',
    memory: 'memory',
    compacted: 'compacted',
    chain: 'chain',
  };
  return (
    'Context breakdown:\n' +
    b.parts.map((p) => `${LABELS[p.id] ?? p.id}: ${p.tokens} (${Math.round((p.tokens / Math.max(1, b.total)) * 100)}%)`).join('\n') +
    `\ntotal ${b.total} / ${b.window}`
  );
}

/** 命令中断文案(命令名专属;规范英文产出,中文渲染归显示层)。恒铸词库旁车(userNotice——en 通道即
 *  唯一英文来源):/compact /plan 专列,其余命令走泛式键(command 参数原样过链,渲染层闭集/透传分流) */
function interruptedNotice(cmd: string): { text: string; i18n?: I18nSidecar } {
  if (cmd === '/compact') return userNotice('notice.compact.interrupted');
  if (cmd === '/plan') return userNotice('notice.plan.interrupted');
  return userNotice('notice.session.interrupted', { command: cmd });
}

/** 命令体(三态包装拆出):notice=结果捕获(不再旁路落 notice 行;i18n=词库旁车随行) */
async function runCommandBody(s: SessionRuntime, line: string, cmd: string, notice: (text: string, i18n?: I18nSidecar) => void, signal?: AbortSignal): Promise<CommandRunResult> {
  /** 词库回执单点(P2 BatchB /memory 族试点):userNotice 铸「英文规范串+sidecar」双件经 notice
   *  捕获——完成 tool-result 事件与内核 tool 条目同携旁车(Task 1 协议线程),GUI 完成回执面
   *  (EntryViews CommandEntryView)按条目 i18n 词库渲染中文;capture/链面正文恒英文不变 */
  const noticeUser = (key: MessageKey, params?: Readonly<Record<string, string | number>>): void => {
    const n = userNotice(key, params);
    notice(n.text, n.i18n);
  };

  if (cmd === '/status') {
    const snap = s.snapshotResponse();
    // daemon 恒规范英文产出（词库 en 通道=唯一英文来源,text 字节不变）;显示侧本地化=条目 i18n 词库
    // 旁车（P4a 四件套:running/idle 闭集拆键+未知状态词泛式透传,GUI legacy 表三行撤除）
    const model = snap.model ?? 'default';
    if (snap.status === 'running') noticeUser('notice.status.sessionRunning', { id: s.id, model, mode: snap.mode });
    else if (snap.status === 'idle') noticeUser('notice.status.sessionIdle', { id: s.id, model, mode: snap.mode });
    else noticeUser('notice.status.sessionGeneric', { id: s.id, status: snap.status, model, mode: snap.mode });
    return 'ok';
  }

  if (cmd === '/compact') {
    // 压缩协调单点(与 Reactor 自动压缩同链路):补链参与 → 压缩 → 摘要 → 折链(TUI /compact 同形移植)
    // 过程回执先行(发送后正文立即显示压缩中说明):压缩成功才落完成回执,
    // 中途失败/中断无完成行=链面自动回滚语义(runCompaction apply 前零副作用)
    noticeUser('notice.compact.running'); // 运行态由波纹承载,不用 … 标识
    const focus = line.trim().split(/\s+/).slice(1).join(' ').trim();
    // 操作序单点 compactSessionChain(D82 批B 与 TUI 收编);signal 透传=apply 前检查,中断即零副作用回滚
    const r = await compactSessionChain(s.runtime.harness.context, {
      summaryModel: s.runtime.harness.model,
      ...(focus.length > 0 ? { focus } : {}),
      ...(signal !== undefined ? { signal } : {}),
    });
    // 终态铸造(P4a 四件套):成功铸 compressed 键(en 通道=词库唯一英文来源,text 字节不变);
    // 失败面在 runCommand catch=原始动态 err(无固定模板)不铸键——失败回执永不携 done 键
    noticeUser('notice.compact.compressed', { count: r.chunks.length, before: r.before, after: r.after });
    return 'ok';
  }

  if (cmd === '/context') {
    // 上下文构成观测(只读零副作用):不经 assemble、不写链(TUI /context 同形移植)。
    // 文案单点 contextBreakdownNotice（daemon 恒英文；GUI i18n-notice 模式表/整块映射渲染期本地化）
    notice(contextBreakdownNotice(s));
    return 'ok';
  }

  if (cmd === '/memory') {
    // 持久记忆清单（与 GUI/TUI memory 面同源;TUI memoryList
    // 同源 MemoryStore(root)——root=会话工作区,通道聊天域会话天然按聊天共享）。只读不设 idle 门
    // §14 daemon 回执恒英文单语（notice 经 pump 入档=写链；中文面按条目 i18n 词库渲染,旧档模式表兜底）
    const records = new MemoryStore(s.root).list();
    if (records.length === 0) {
      noticeUser('notice.memory.none');
      return 'ok';
    }
    noticeUser('notice.memory.list', {
      count: records.length,
      list: records.map((r, i) => `${i + 1}. ${r.slug} [${r.type}] ${r.description}`).join('\n'),
    });
    return 'ok';
  }

  if (cmd === '/memory-rm') {
    // 删除记忆（arg=名称或清单序号;无交互选择面——IM/GUI 面按参数直删,裸命令回清单+用法）
    const store = new MemoryStore(s.root);
    const records = store.list();
    if (records.length === 0) {
      noticeUser('notice.memory.noneRemove');
      return 'ok';
    }
    const arg = line.slice('/memory-rm'.length).trim();
    if (arg === '') {
      noticeUser('notice.memory.removeUsage', {
        list: records.map((r, i) => `${i + 1}. ${r.slug} [${r.type}] ${r.description}`).join('\n'),
      });
      return 'ok';
    }
    const byIdx = /^\d+$/.test(arg) ? records[Number.parseInt(arg, 10) - 1] : undefined;
    const rec = byIdx ?? records.find((r) => r.slug === arg);
    if (rec === undefined) {
      noticeUser('notice.memory.unknown', { name: arg });
      return 'ok';
    }
    const r = store.remove(rec.slug);
    if (r.ok) noticeUser('notice.memory.removed', { slug: rec.slug });
    else noticeUser('notice.memory.removalFailed');
    return 'ok';
  }

  if (cmd === '/memory-gc') {
    // 显式整理（TUI /memory-gc 同源 consolidateMemory force;阈值外强制）;空清单早退零模型调用。
    // 桩模型守卫（D82 批C 与 TUI 同款——consolidate 内部门禁对 Stub/Scripted 静默跳过,无此守卫
    // 即静默空转还报成功=误导回执）
    const records = new MemoryStore(s.root).list();
    if (records.length === 0) {
      noticeUser('notice.memory.noneConsolidate');
      return 'ok';
    }
    if (!isModelSummarizer(s.runtime.harness.model)) {
      noticeUser('notice.memory.consolidateNeedsModel');
      return 'ok';
    }
    await consolidateMemory({ model: s.runtime.harness.model, root: s.root, force: true });
    noticeUser('notice.memory.consolidated');
    return 'ok';
  }

  if (cmd === '/memory-on' || cmd === '/memory-off') {
    const on = cmd === '/memory-on';
    setMemorySessionOverride(on); // 会话内覆盖单点(与 TUI 同一全局控制面;daemon 侧即全局生效)
    noticeUser(on ? 'notice.memory.sessionOn' : 'notice.memory.sessionOff');
    return 'ok';
  }

  if (cmd === '/archive') {
    const jid = s.attachedJournalId;
    if (jid === undefined) {
      noticeUser('notice.archive.none');
      return 'ok';
    }
    markSessionArchived(s.dataDir, jid, true); // 域绑定寻址：随域外窥——resolveDataDir(root) 对 sunx 会落 projects 区杂散 meta 违零污染;standard 字节不变
    noticeUser('notice.archive.done');
    return 'ok';
  }
  if (cmd === '/unarchive') {
    // /unarchive 底层命令，gui 命令通道同名支持——作用于当前附接会话；
    // 跨会话撤销走归档会话页（撤销钮同 markSessionArchived false 原语）
    const jid = s.attachedJournalId;
    if (jid === undefined) {
      noticeUser('notice.archive.unarchiveNone');
      return 'ok';
    }
    const dataDir = s.dataDir; // 域绑定寻址（终审 Fix 3）：随域外窥——旧推导区对 sunx 恒 'not archived' 假回执
    if (readSessionMeta(dataDir, jid).archived !== true) {
      noticeUser('notice.archive.notArchived');
      return 'ok';
    }
    markSessionArchived(dataDir, jid, false);
    noticeUser('notice.archive.unarchived');
    return 'ok';
  }
  if (cmd === '/delete') {
    const jid = s.attachedJournalId;
    if (jid === undefined) {
      noticeUser('notice.archive.deleteNone');
      return 'ok';
    }
    const dataDir = s.dataDir; // 域绑定寻址（终审 Fix 3）：随域外窥——旧推导区对 sunx 恒 'Archive first' 假成功、域内档残留
    if (readSessionMeta(dataDir, jid).archived !== true) {
      noticeUser('notice.archive.archiveFirst');
      return 'ok';
    }
    // 序即正确性(终审 F2):notice 趁运行时在座广播(teardown 后 pump 只入快照不再外发)→ await
    // teardown(seal 落最后一笔)→ purgeSession——旧序 purge 在前,异步 teardown 的 seal 复活已清档。
    // 4A-4 起同步 purge（退役 Fix 3 的 setTimeout(0) 让位）:teardown→dispose 已把 journal 封账
    // （closed=true,log/flush 终止）——下方 body 返回后的 completion tool-result 泵
    // （kernel.pump→persistKernelEvent→journal.log）落封账门即弃行,「迟到写复活已清档」的复活源
    // 消失,让位不再必要;且异步让位窗内 existsSync 断言/读面可见已删档（竞态实测）,同步 purge 后
    // 响应即真删,读面恒一致。
    noticeUser('notice.archive.deleteDone');
    await s.teardown();
    purgeSession(dataDir, jid);
    purgeSideJournals(dataDir, jid); // 辅助会话档连带删除:主删则 side 全家清
    return 'ok';
  }

  if (cmd === '/skills-rm') {
    // 学习技能删除(GUI 学习技能页签删除钮同源 removeLearnedSkill):/skills-rm <id>
    // 只作用于学习根(learnedSkillsDir(root)),project/user 用户资产不可达;共享方=GUI 学习技能页签删除(POST /settings/skills/rm,config-handlers 同源 removeLearnedSkill)——TUI 无此命令(清单面 COMMAND_SUPPORT 独有)
    const id = line.trim().split(/\s+/).slice(1).join(' ').trim();
    if (id.length === 0) {
      noticeUser('notice.skills.learnedUsage', { usage: '/skills-rm <id>' }); // usage 参数携斜杠命令本体(legacy 捕获组语义,zh 模板定位)
      return 'ok';
    }
    const r = removeLearnedSkill(s.root, id);
    if (r === 'ok') noticeUser('notice.skills.learnedRemoved', { id });
    else noticeUser('notice.skills.learnedNone', { id });
    return 'ok';
  }

  if (cmd === '/plan') {
    // 无感化（ask_question 同构）：/plan=纯切档（武装）——任何状态可用、幂等、永不 busy。
    // 带目标分流：挂卡在途→中断弃卡+按新目标重新提交；run 在途（调研/普通任务）→入 steer 队列
    // （run 收口后经 arm 拦截自然转规划,不中断在途工作）；空闲→立即提交（read-only 覆盖+会话作用域 run）。
    // off=解除武装（run 在途先中断弃卡;空闲直接落 acceptEdits）
    const arg = line.trim().split(/\s+/).slice(1).join(' ').trim();
    if (arg === 'off') {
      if (!s.isPlanArmed()) {
        noticeUser('notice.plan.not');
        return 'ok';
      }
      if (s.status() === 'running') await s.interrupt(); // 放弃在途(调研/挂卡阻塞)——回输入态
      if ((await s.setMode('acceptEdits')) !== 'ok') {
        noticeUser('notice.plan.busy');
        return 'ok';
      }
      noticeUser('notice.plan.left');
      return 'ok';
    }
    const wasArmed = s.isPlanArmed();
    await s.setMode('plan'); // 武装快路径:恒 ok
    if (arg.length === 0) {
      noticeUser(wasArmed ? 'notice.plan.already' : 'notice.plan.modeOn');
      return 'ok';
    }
    if (s.hasPlanPending()) {
      // 挂卡期:新目标=放弃当前卡（拒绝回填+run 中断收尾）——abortAndSettle 单点承担「中断+deny 回填+
      // 有界 settle 等待」（teardown 同款锚点）,旧 run 收口后按新目标重新提交
      await s.abortAndSettle();
    }
    if (s.status() === 'running') {
      s.steer(arg);
      noticeUser('notice.plan.queued');
      return 'ok';
    }
    const r = s.submit(arg);
    return r.ok ? 'ok' : 'busy';
  }

  // —— 提示词注入命令（2026-12-26 用户裁定「内置命令=注入特殊提示词，非系统操作」）：
  // 任务配方（协议外壳+策略槽正文）经 submit recipe 选项以链尾 note 入链，模型在主链用既有工具面
  // 完成工作；用户气泡/转录=命令行本身（runCommand 已落命令行 user 条,submit 恒 userEntry:false
  // 防裸参数再落一条=双气泡,2026-12-27 用户报障;模型链不受影响——指令行走 appendInstructionLine）。
  // idle 门=任务启动面（IDLE_ONLY）。daemon 回执恒规范英文（渲染面中文归 GUI i18n-notice 模式表，两处同添）
  if (cmd === '/init') {
    const arg = line.trim().split(/\s+/).slice(1).join(' ').trim();
    const file = path.join(s.root, 'AGENTS.md');
    const existed = fs.existsSync(file);
    notice(existed ? 'Analyzing project, updating AGENTS.md' : 'Analyzing project, generating AGENTS.md');
    const recipe = agentsInitGoal(s.root, existed, resolvePromptSlot('init-guide', s.root).body) + (arg !== '' ? `

User directives: ${arg}` : '');
    const r = s.submit(arg !== '' ? arg : 'Analyze the project and write the AGENTS.md convention file.', undefined, undefined, undefined, { recipe, userEntry: false });
    return r.ok ? 'ok' : 'busy';
  }
  if (cmd === '/goal') {
    // 自动验收修正环（TUI runGoalFlow 同引擎；submit loop 选项走 runLoop 主链入口）：
    // 目标即验收条件（内嵌验收标准多判据），判据裁决经 submit_verdict 结构化出牌 + 系统执行证据，
    // 未过项写 deficit 链行回注下轮修正，直至全过或护栏终止（2026-12-26 用户复裁定「不是真的只有提示词」）
    const goal = line.trim().split(/\s+/).slice(1).join(' ').trim();
    if (goal === '') {
      notice('Usage: /goal <goal>. Runs the verify-fix loop until your condition is met. State the goal as one measurable end state (e.g. /goal all tests in src/auth pass), or embed multiple criteria inline (acceptance criteria: t1=...)');
      return 'ok';
    }
    notice('Goal started. I will verify the result automatically.');
    const r = s.submit(goal, undefined, undefined, undefined, { loop: true, userEntry: false });
    return r.ok ? 'ok' : 'busy';
  }
  if (cmd === '/scheduler' || cmd === '/agent-team' || cmd === '/swarm') {
    if (cmd === '/scheduler' && s.sessionKind === 'sunx') return 'unsupported'; // create_scheduled_task 不在 sunx 工具面
    const arg = line.trim().split(/\s+/).slice(1).join(' ').trim();
    if (arg === '') {
      notice(cmd === '/scheduler'
        ? 'Usage: /scheduler <request>. Creates a scheduled task from your natural-language request'
        : cmd === '/agent-team'
          ? 'Usage: /agent-team <request>. Creates an agent team for your request'
          : 'Usage: /swarm <task>. Assembles a team and completes the task in collaboration');
      return 'ok';
    }
    notice(cmd === '/scheduler' ? 'Creating scheduled task' : cmd === '/agent-team' ? 'Creating agent team' : 'Assembling team to work the task');
    const recipe = cmd === '/scheduler'
      ? schedulerGoal(arg, resolvePromptSlot('scheduler-guide', s.root).body)
      : cmd === '/agent-team'
        ? agentTeamGoal(arg, resolvePromptSlot('agent-team-guide', s.root).body)
        : swarmGoal(arg, resolvePromptSlot('swarm-guide', s.root).body);
    const r = s.submit(arg, undefined, undefined, undefined, { recipe, userEntry: false });
    return r.ok ? 'ok' : 'busy';
  }

  return 'unsupported';
}
