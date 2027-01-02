// send_agent_team_message 双面工具——主链面(leader→任一存活 teammate)与 teammate 派生面(同队队友或 leader,排己)
// 共用同一构造器;白名单与发件人身份由装配点闭包注入(harness/index.ts 双注册点)。投递语义:inbox.send
// 落档(append-only jsonl)→ agent-message 事件(leader 投递轨 = 事件即时呈现 + 落档;teammate 面消息在其
// 回合边界注入消费)。文案恒英文单语(工具 description/回执直接进模型面)。
// 发送方限流闸（智能体团队之间限流，逃生通道=主agent或当前子智能体）：
// 仅拦 teammate→teammate 平级互发——teammate→leader（逃生=主 agent）与 leader→teammate（主 agent
// 协调当前执行体）双向豁免,闸键=队:成员名（跨队同名不串账）。
import { CodedToolError, RegisteredTool } from '../tools';
import type { Inbox } from '../../taskboard/inbox';
import { LEADER_RECIPIENT, type Teammate } from './teammate';
import type { RateGuard } from '../../rate-guard';
import type { SessionEvent } from '../../types';

/** text 上限(spec §5.5 消息体约束):超长违拒,不截断——发件方自查自改 */
const MAX_TEXT = 4000;

interface SendMessageToolDeps {
  inbox: Inbox;
  /** agent-message 事件出口(透传装配层 onEvent;缺省零副作用) */
  onEvent?: (e: SessionEvent) => void;
  /** 同队存活成员(不含 'leader'——'leader' 恒可达由工具内判;teammate 面注入时排己) */
  knownRecipients: () => string[];
  /** 发件人身份注入(主链面 'leader';teammate 面为 teammate 名) */
  from: () => string;
  /** 发件人 teamId。leader 面省略:leader 可投给任一存活成员 */
  teamId?: () => string;
  /** 存活收件人的 teamId;未注册或已停返回 undefined,用于区分跨队与未知名 */
  recipientTeamId?: (name: string) => string | undefined;
  /** 发送方滑动窗限流闸（宿主单实例两面共享）：超窗即拒（teammate→teammate 平级互发;leader 双向豁免）。
   *  缺席（既有测试直构）=不限流 */
  rateGuard?: RateGuard;
  /** 收件人 teammate 实例解析（外部成员禁收消息闸,spec §4.5 收窄形态）：经 TeamRegistry 按名取活实例
   *  （结构面只认 isExternal——闸判据唯一）;缺席（既有测试直构）=零行为变化 */
  recipientTeammate?: (name: string) => Pick<Teammate, 'isExternal'> | undefined;
}

/** send_agent_team_message 工具(to/text 两参,category 'task'):to ∈ {'leader'} ∪ knownRecipients()
 *  (同队存活)、text 非空且 ≤4000。跨队活成员 → cannot send_agent_team_message across teams;
 *  其余不在白名单 → cannot send_agent_team_message to <to>: not a live member of team <teamId>。
 *  合法 → 落档 + 事件 + 回执 message <id> delivered to <to> */
export function makeSendMessageTool(deps: SendMessageToolDeps): RegisteredTool {
  return {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['to', 'text'],
      properties: {
        to: { type: ['string', 'null'], description: 'Living same-team teammate name, or "leader" for the main session.' },
        text: { type: ['string', 'null'], description: 'Message body (max 4000 chars).' },
      },
    },
    name: 'send_agent_team_message',
    description:
      'Send a message to a living teammate on the same team, or to the leader (to="leader"). Cross-team rejected. Persists to the shared inbox; the leader sees it immediately, teammates at their next task boundary. Teammate-to-teammate sends are rate-limited (5 per minute); messages to the leader and the leader\'s own sends are never rate limited - when blocked, escalate to the leader or report in your reply to the user. Errors name the reason.',
    category: 'task',
    fullObservation: true,
    executor: async (input) => {
      const raw = input as { to?: string | null; text?: string | null };
      const to = String(raw.to ?? '');
      if (to !== LEADER_RECIPIENT && !deps.knownRecipients().includes(to)) {
        const mine = deps.teamId?.();
        const theirs = to !== '' ? deps.recipientTeamId?.(to) : undefined;
        if (mine !== undefined && theirs !== undefined && theirs !== mine) {
          throw new CodedToolError('INVALID_ARG', 'cannot send_agent_team_message across teams');
        }
        const who = to === '' ? '(empty)' : to;
        const team = mine !== undefined ? `team ${mine}` : 'team';
        throw new CodedToolError('INVALID_ARG', `cannot send_agent_team_message to ${who}: not a live member of ${team}`);
      }
      // 外部成员禁收消息（spec §4.5 收窄形态）：外部 teammate 零 inbox 注入（无收件箱可投,落档即死信），
      // 收件人解析后按 teammate 实例点名拒并引导板任务通道（外部成员唯一工作入口=create_agent_team_task）
      const tm = deps.recipientTeammate?.(to);
      if (tm !== undefined && tm.isExternal()) {
        throw new CodedToolError('INVALID_ARG', `"${to}" is an external teammate — it does not take messages; assign work with create_agent_team_task`);
      }
      const text = String(raw.text ?? '');
      if (text.trim().length === 0) throw new CodedToolError('INVALID_ARG', 'message text must be non-empty');
      if (text.length > MAX_TEXT) throw new CodedToolError('INVALID_ARG', `message text too long: ${text.length} > ${MAX_TEXT} chars`);
      const from = deps.from();
      // 发送方限流闸：仅拦 teammate→teammate 平级互发——teammate→leader（逃生
      // =主 agent）与 leader→teammate（主 agent 协调当前执行体）双向豁免；错误内含 leader 通道指引
      if (to !== LEADER_RECIPIENT && from !== LEADER_RECIPIENT) {
        const senderTeam = deps.teamId?.();
        const key = typeof senderTeam === 'string' && senderTeam.length > 0 ? `${senderTeam}:${from}` : from;
        const rateError = deps.rateGuard?.check(key, 'report to the leader (to="leader") or in your reply to the user - escalation is never rate limited');
        if (rateError !== undefined) throw new CodedToolError('INVALID_ARG', rateError);
      }
      const m = await deps.inbox.send(to, { from, text });
      const senderTeam = deps.teamId?.();
      const teamId = typeof senderTeam === 'string' && senderTeam.length > 0 ? senderTeam : deps.recipientTeamId?.(to);
      deps.onEvent?.({
        type: 'agent-message',
        payload: {
          messageId: m.id,
          from: m.from,
          to: m.to,
          text: m.text,
          ...(typeof teamId === 'string' && teamId.length > 0 ? { teamId } : {}),
        },
        ts: m.ts,
      });
      return { exitCode: 0, stdout: `message ${m.id} delivered to ${to}`, stderr: '', timedOut: false };
    },
  };
}
