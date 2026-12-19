/** 外部 CLI 输出方言 → SessionEvent 翻译公共单点:claude-code stream-json 与 codex exec
 *  --jsonl 两种行协议翻译为统一 SessionEvent 流(token/tool-call/tool-result)。纯函数形态——
 *  跨行状态显式经 DialectState 传入更新,事件以数组返回(不内嵌 emit 回调),消费方自持状态并
 *  逐事件发射;行内多事件共享同一 ts(由调用点传入)。单点动机:taskboard external 执行体与
 *  external-agents 会话装配两消费方共享同一翻译语义,taskboard 侧既有回归锚
 *  字节级钉死 claude 分支行为。黑盒韧性:坏 JSON/未知行忽略;
 *  tool_result 配对按发序 FIFO 尽力而为(外部 CLI 输出非契约面)。 */
import type { SessionEvent } from '../../types';

/** 单次外部 CLI 会话的跨行翻译状态:callId 自增序号、待配对 FIFO 队列、结论/累计正文/tokens。
 *  reply 仅由 codex agent_message 累计(claude 正文不经 state 回流,结论以 conclusion 承载) */
export interface DialectState {
  /** 累计正文(codex agent_message 拼接;无 result/结论行方言的兜底正文) */
  reply: string;
  /** 累计 tokens(result/turn.completed 行 usage input+output 覆写) */
  tokens: number;
  /** claude result 行结论文本(在场即终态) */
  conclusion?: string;
  /** 外部会话 id（spec §5.7 续跑登记源）：claude=result 行 `session_id`、codex=`thread.started`
   *  `thread_id`；text/acp 方言不产出——缺席即该运行不可续跑 */
  sessionId?: string;
  /** tool-call 自增序号(callId `ext-<n>` 单调递增) */
  toolCallSeq: number;
  /** 待配对 tool_use/command_execution callId FIFO 队列(结果行按发序出队) */
  pendingCallIds: string[];
}

/** tool-result 观察行文本截断帽（外部方言翻译与 acp update 消费共用——链行载荷防长输出击穿链预算；
 *  字符数口径，观察行非原文存档） */
export const TOOL_RESULT_TEXT_CAP = 200;

export function createDialectState(): DialectState {
  return { reply: '', tokens: 0, toolCallSeq: 0, pendingCallIds: [] };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** callId 发放单点(两方言共用同组 FIFO 机制):自增序号铸 `ext-<n>` 并入队待配对 */
function nextCallId(st: DialectState): string {
  st.toolCallSeq += 1;
  const callId = `ext-${st.toolCallSeq}`;
  st.pendingCallIds.push(callId);
  return callId;
}

/** usage tokens 归一:input+output(缺字段计 0),result/turn.completed 两行共用 */
function usageTokens(usage: unknown): number {
  const u = isObj(usage) ? usage : {};
  return (typeof u.output_tokens === 'number' ? u.output_tokens : 0)
    + (typeof u.input_tokens === 'number' ? u.input_tokens : 0);
}

/** claude-code stream-json 行翻译(语义对齐 Claude Code --output-format stream-json 事件流):
 *  assistant content 块(text→token、tool_use→tool-call 自增 callId 入 FIFO)、user content
 *  含 tool_result→tool-result FIFO 出队配对、result 行→conclusion+tokens(input+output)。
 *  空/坏 JSON/未知行忽略返回空数组。 */
export function translateClaudeLine(line: string, st: DialectState, subagent: string, ts: number): SessionEvent[] {
  const trimmed = line.trim();
  if (trimmed.length === 0) return [];
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return []; // 解析失败行忽略(黑盒韧性)
  }
  if (!isObj(obj)) return [];
  if (obj.type === 'assistant' && isObj(obj.message)) {
    const content = obj.message.content;
    if (!Array.isArray(content)) return [];
    const events: SessionEvent[] = [];
    for (const block of content) {
      if (!isObj(block)) continue;
      if (block.type === 'text' && typeof block.text === 'string') {
        events.push({ type: 'token', text: block.text, payload: { subagent }, ts });
      } else if (block.type === 'tool_use' && typeof block.name === 'string') {
        const callId = nextCallId(st);
        events.push({ type: 'tool-call', text: block.name, payload: { input: block.input, callId, subagent }, ts });
      }
    }
    return events;
  }
  if (obj.type === 'user' && isObj(obj.message)) {
    const content = obj.message.content;
    if (!Array.isArray(content)) return [];
    if (!content.some((b) => isObj(b) && b.type === 'tool_result')) return [];
    const callId = st.pendingCallIds.shift();
    if (callId === undefined) return []; // 无配对 tool_use 的结果行丢弃(FIFO 尽力配对,黑盒降级容忍)
    return [{ type: 'tool-result', text: JSON.stringify(content).slice(0, TOOL_RESULT_TEXT_CAP), payload: { ok: true, callId, subagent }, ts }];
  }
  if (obj.type === 'result') {
    if (typeof obj.result === 'string') st.conclusion = obj.result;
    if (typeof obj.session_id === 'string') st.sessionId = obj.session_id;
    st.tokens = usageTokens(obj.usage);
  }
  return [];
  // 其他行类型忽略(system/ping 等)
}

/** codex exec --jsonl 行翻译:`item.completed && item.type==='agent_message'` → token 事件 +
 *  st.reply 累计;`command_execution` item started → tool-call(input={command},callId 入 FIFO)、
 *  completed → tool-result(text=aggregated_output 截 200,FIFO 出队配对);`turn.completed` →
 *  usage input+output 入 st.tokens;`thread.started` 捕获 thread_id 入 st.sessionId(零事件产出);
 *  codex 无 result 行——结论以累计正文承载(dialectResult 兜底)。
 *  空/坏 JSON/未知行(item.updated 等)忽略返回空数组。 */
export function translateCodexLine(line: string, st: DialectState, subagent: string, ts: number): SessionEvent[] {
  const trimmed = line.trim();
  if (trimmed.length === 0) return [];
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return []; // 解析失败行忽略(黑盒韧性)
  }
  if (!isObj(obj)) return [];
  const type = typeof obj.type === 'string' ? obj.type : '';
  if (type === 'item.started' || type === 'item.completed') {
    const item = obj.item;
    if (!isObj(item)) return [];
    if (item.type === 'agent_message') {
      if (type !== 'item.completed' || typeof item.text !== 'string') return [];
      st.reply += item.text;
      return [{ type: 'token', text: item.text, payload: { subagent }, ts }];
    }
    if (item.type === 'command_execution') {
      if (type === 'item.started') {
        const command = typeof item.command === 'string' ? item.command : '';
        const callId = nextCallId(st);
        return [{ type: 'tool-call', text: 'command_execution', payload: { input: { command }, callId, subagent }, ts }];
      }
      const output = typeof item.aggregated_output === 'string' ? item.aggregated_output : '';
      const callId = st.pendingCallIds.shift();
      if (callId === undefined) return []; // 无配对 started 的结果丢弃(FIFO 尽力配对,黑盒降级容忍)
      return [{ type: 'tool-result', text: output.slice(0, TOOL_RESULT_TEXT_CAP), payload: { ok: true, callId, subagent }, ts }];
    }
    return [];
  }
  if (type === 'thread.started' && typeof obj.thread_id === 'string') {
    st.sessionId = obj.thread_id; // 续跑登记源（§5.7）：thread id 捕获,行本身仍零事件产出
  }
  if (type === 'turn.completed') {
    st.tokens = usageTokens(obj.usage);
  }
  return [];
  // 其他行类型忽略(thread.started 之外的元行/turn.failed 等)
}

/** 终值归一:reply=conclusion ?? 累计正文(双空 → '',调用方按无正文 fail),tokens=累计值 */
export function dialectResult(st: DialectState): { reply: string; tokens: number } {
  return { reply: st.conclusion ?? st.reply, tokens: st.tokens };
}
