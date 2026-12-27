/**
 * Sunx 群发送 fan-out 域件（D115 批1 自 daemon.ts 外提,逻辑逐字平迁）——群主消息/命令向成员
 * 逐目标投递、模型/强度/权限选择透传、群控制命令（/stop /clear /continue）、命令回执落房间。
 * daemon 留 HTTP handler（校验+prepare+响应）与薄委托;会话表面经 io 注入（D31 模式同形）,
 * 域件不认 daemon 类。
 */
import { appendRoomCommand, appendRoomDelivery, isGroupControlCommand, replyPreviewOf, type GroupSendPrepared, type SunxRoomTarget } from './sunx-groups';
import { deliverToTarget } from './sunx-peers';
import { runCommand } from './session-commands';
import { readSessionMeta } from '../session/journal';
import { userNotice } from '../i18n';
import type { I18nSidecar } from '../types';
import type { Result } from '../result';
import type { SessionRuntime } from './session';

/** 域件对 daemon 的触点面：会话表只读 + journal 寻址 + 后台开座（activate:false 不抢 GUI 焦点） */
export interface GroupsFanoutIo {
  readonly sessions: ReadonlyMap<string, SessionRuntime>;
  runtimeByJournal(journalId: string): SessionRuntime | undefined;
  attachSunxRuntime(journalId: string, opts?: { activate?: boolean }): Result<{ sessionId: string; root: string }>;
}

/** 群选择透传到目标：模型/强度/权限在投递前逐个 set；失败=该目标失败。 */
export async function applyGroupSettings(io: GroupsFanoutIo, prepared: GroupSendPrepared, target: SunxRoomTarget): Promise<string | undefined> {
  if (prepared.model === undefined && prepared.mode === undefined && prepared.effort === undefined) return undefined;
  let rt = io.runtimeByJournal(target.id);
  if (rt === undefined && io.attachSunxRuntime(target.id, { activate: false }).ok) rt = io.runtimeByJournal(target.id);
  if (rt === undefined) return 'unknown or not openable Sunx instance';
  if (prepared.model !== undefined && !rt.setModel(prepared.model)) return `unknown model: ${prepared.model}`;
  if (prepared.effort !== undefined && !rt.setEffort(prepared.effort)) return `invalid effort: ${prepared.effort}`;
  if (prepared.mode !== undefined) {
    const m = await rt.setMode(prepared.mode);
    if (m === 'busy') return 'session is running';
  }
  return undefined;
}

/** 群命令回执落房间（fan-out 控制命令/普通命令两分支共用——行装配与引用预览单点,preview 只取一次;
 *  i18n=userNotice 铸的旁车,仅控制回执三类固定文案随行,普通命令捕获输出为动态内容零旁车） */
function appendRoomCommandOutcome(prepared: GroupSendPrepared, target: SunxRoomTarget, rt: SessionRuntime, command: string, text: string, i18n?: I18nSidecar): void {
  const runSeq = rt.openRunSeq();
  const preview = replyPreviewOf(prepared.groupId, prepared.messageId);
  appendRoomCommand(prepared.groupId, {
    from: { id: target.id, name: target.name, kind: 'sunx', ...(runSeq > 0 ? { runSeq } : {}) },
    to: prepared.owner,
    text,
    command,
    replyTo: prepared.messageId,
    ...(i18n !== undefined ? { i18n } : {}),
    ...(preview !== undefined ? { replyPreview: preview } : {}),
  });
}

/** 群主 fan-out：逐目标顺序执行；正常文本=用户消息（core），命令=daemon 命令通道；逐目标回执落房间。
 *  HTTP 已返回（targets 快照），页面靠房间轮询看饼图进度。 */
export async function fanoutGroupSend(io: GroupsFanoutIo, prepared: GroupSendPrepared): Promise<void> {
  const control = prepared.command !== undefined && isGroupControlCommand(prepared.command);
  for (const target of prepared.targets) {
    let outcome: { ok: boolean; queued?: boolean; error?: string };
    try {
      // 控制命令不改模型/权限：/stop 在运行中发时 setMode 会 busy，且这三条只操作运行/队列。
      const settingError = control ? undefined : await applyGroupSettings(io, prepared, target);
      if (settingError !== undefined) {
        outcome = { ok: false, error: settingError };
      } else if (prepared.command !== undefined) {
        let rt = io.runtimeByJournal(target.id);
        if (rt === undefined && io.attachSunxRuntime(target.id, { activate: false }).ok) rt = io.runtimeByJournal(target.id);
        if (rt === undefined) {
          outcome = { ok: false, error: 'unknown or not openable Sunx instance' };
        } else if (readSessionMeta(rt.dataDir, target.id).archived === true) {
          outcome = { ok: false, error: 'archived Sunx instance' };
        } else if (control) {
          try {
            const receipt = runGroupControl(rt, prepared.command);
            appendRoomCommandOutcome(prepared, target, rt, prepared.command, receipt.text, receipt.i18n);
            outcome = { ok: true };
          } catch (e) {
            outcome = { ok: false, error: e instanceof Error ? e.message : String(e) };
          }
        } else {
          const captured: string[] = [];
          let result: 'ok' | 'busy' | 'unsupported' | 'error' = 'error';
          let errText = '';
          try {
            result = await runCommand(rt, prepared.fanoutText ?? prepared.text, (t) => captured.push(t), prepared.owner, prepared.text);
          } catch (e) {
            errText = e instanceof Error ? e.message : String(e);
          }
          if (result === 'ok') {
            appendRoomCommandOutcome(prepared, target, rt, prepared.command, captured.join('\n').trim() === '' ? '(no output)' : captured.join('\n').trim());
            outcome = { ok: true };
          } else {
            outcome = { ok: false, error: result === 'busy' ? 'session is running' : result === 'unsupported' ? 'unsupported command' : errText || 'command failed' };
          }
        }
      } else {
        const r = deliverToTarget(io.sessions, prepared.owner, target.id, prepared.fanoutText ?? prepared.text, {
          ensureLive: (jid) => io.attachSunxRuntime(jid, { activate: false }).ok,
          ...(prepared.replyPreview !== undefined
            ? { quote: { name: prepared.replyPreview.from.name, text: prepared.replyPreview.text } }
            : {}),
          ...(prepared.images !== undefined ? { images: prepared.images } : {}),
        });
        outcome = r.ok ? { ok: true, queued: r.queued } : { ok: false, error: r.error };
      }
    } catch (e) {
      outcome = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    try {
      appendRoomDelivery(prepared.groupId, {
        msgId: prepared.messageId,
        to: target.id,
        name: target.name,
        ok: outcome.ok,
        ...(outcome.queued === true ? { queued: true } : {}),
        ...(outcome.error !== undefined ? { error: outcome.error } : {}),
      });
    } catch (e) {
      console.error('[serve] group delivery append error:', e);
    }
  }
}

/** 群聊控制命令执行：/stop=中断当前执行并暂停队列；/clear=清空排队；
 *  /continue=恢复队列（idle 有排队即续跑第一条）。返回落房间的回执文本+旁车
 *  （text=userNotice 铸的词库 en 通道串,i18n 随房间命令行下行供 GUI 本地化;
 *  count 铸造恒取 other 形态固定不变形模板,en 屈折归 P5——render.ts 铸造裁定同源）。 */
export function runGroupControl(rt: SessionRuntime, cmd: string): { text: string; i18n?: I18nSidecar } {
  // 群控制回执恒英文单语（§14 daemon 回执；IM 面渲染语言随客户端）
  if (cmd === '/stop') {
    try {
      rt.interrupt(); // 无在跑 run 时 interrupt 会抛；/stop 仍把队列置暂停
    } catch {
      /* idle：仅暂停队列 */
    }
    rt.queuePause();
    return userNotice('notice.group.paused');
  }
  if (cmd === '/clear') {
    const n = rt.clearSteer();
    return userNotice('notice.group.cleared', { count: n });
  }
  if (cmd === '/continue') {
    rt.queueResume();
    return userNotice('notice.group.resumed');
  }
  throw new Error('unsupported command');
}
