// src/harness/external-agents/acp/updates.ts
/** ACP session/update 与 session/new catalog 的纯归约：不触连接/IO，单测直接喂 SDK schema 形状。
 *  - 流式事件：agent_message_chunk→token、agent_thought_chunk→reasoning、tool_call→tool-call、
 *    tool_call_update（completed/failed）→tool-result（toolCallId 配对，中间态不发）、
 *    plan/plan_update→notice、usage_update→usage；其余忽略。
 *  - catalog：modes/configOptions/commands 随 new/load 响应与 current_mode/config_option/available_commands
 *    update 实时刷新（config select 分组展开为扁平 options）。 */
import type {
  PlanEntry,
  SessionConfigOption,
  SessionConfigSelectOption,
  SessionConfigSelectGroup,
  SessionModeState,
  SessionUpdate,
  UsageUpdate,
} from '@agentclientprotocol/sdk';
import type { SessionEvent } from '../../../types';
import { TOOL_RESULT_TEXT_CAP } from '../dialects';

export interface AcpConfigOptionOption {
  value: string;
  name: string;
}

export interface AcpConfigOption {
  id: string;
  name: string;
  type: 'select' | 'boolean';
  category?: string;
  currentValue: string | boolean;
  options?: AcpConfigOptionOption[];
}

/** catalog 入参宽松 select 形态：SDK SessionConfigSelect 的 options 从「平铺数组|分组数组」二选一
 *  放宽为同数组混排（SDK 的数组级并集吞不下混合字面量），其余字段同 SDK。 */
export interface AcpConfigOptionInputSelect {
  id: string;
  name: string;
  type: 'select';
  description?: string | null;
  category?: string | null;
  currentValue: string;
  options?: Array<SessionConfigSelectOption | SessionConfigSelectGroup>;
}

export type AcpConfigOptionInput = SessionConfigOption | AcpConfigOptionInputSelect;

export interface AcpSessionCatalog {
  modes?: { currentModeId: string; availableModes: Array<{ id: string; name: string; description?: string }> };
  configOptions: AcpConfigOption[];
  commands: string[];
}

export function emptyCatalog(): AcpSessionCatalog {
  return { configOptions: [], commands: [] };
}

function normalizeModes(modes: SessionModeState | null | undefined): AcpSessionCatalog['modes'] {
  if (modes === undefined || modes === null) return undefined;
  return {
    currentModeId: modes.currentModeId,
    availableModes: modes.availableModes.map((m) => ({
      id: m.id,
      name: m.name,
      ...(typeof m.description === 'string' && m.description !== '' ? { description: m.description } : {}),
    })),
  };
}

function flattenSelectOptions(options: Array<SessionConfigSelectOption | SessionConfigSelectGroup>): AcpConfigOptionOption[] {
  const out: AcpConfigOptionOption[] = [];
  for (const item of options) {
    if ('group' in item) {
      for (const o of item.options) out.push({ value: o.value, name: o.name });
    } else {
      out.push({ value: item.value, name: item.name });
    }
  }
  return out;
}

export function normalizeConfigOptions(options: Array<AcpConfigOptionInput> | null | undefined): AcpConfigOption[] {
  if (options === undefined || options === null) return [];
  return options.map((o) => {
    const common = {
      id: o.id,
      name: o.name,
      ...(typeof o.category === 'string' && o.category !== '' ? { category: o.category } : {}),
    };
    if (o.type === 'boolean') {
      return { ...common, type: 'boolean' as const, currentValue: o.currentValue };
    }
    return {
      ...common,
      type: 'select' as const,
      currentValue: o.currentValue,
      options: flattenSelectOptions(o.options as Array<SessionConfigSelectOption | SessionConfigSelectGroup>),
    };
  });
}

export function catalogFromNewSession(res: {
  /** new/load 响应整体直传：sessionId 仅作透传接受，归约不消费 */
  sessionId?: string;
  modes?: SessionModeState | null;
  configOptions?: Array<AcpConfigOptionInput> | null;
}): AcpSessionCatalog {
  const modes = normalizeModes(res.modes);
  return {
    ...(modes !== undefined ? { modes } : {}),
    configOptions: normalizeConfigOptions(res.configOptions),
    commands: [],
  };
}

export function applyCatalogUpdate(catalog: AcpSessionCatalog, update: SessionUpdate): AcpSessionCatalog {
  switch (update.sessionUpdate) {
    case 'current_mode_update': {
      if (catalog.modes === undefined) return catalog;
      if (catalog.modes.currentModeId === update.currentModeId) return catalog;
      return { ...catalog, modes: { ...catalog.modes, currentModeId: update.currentModeId } };
    }
    case 'config_option_update':
      return { ...catalog, configOptions: normalizeConfigOptions(update.configOptions) };
    case 'available_commands_update':
      return { ...catalog, commands: update.availableCommands.map((c) => c.name) };
    default:
      return catalog;
  }
}

function planText(entries: ReadonlyArray<Pick<PlanEntry, 'content' | 'status'>>): string {
  return ['Plan:', ...entries.map((e) => `- [${e.status}] ${e.content}`)].join('\n');
}

export interface UpdateEffect {
  events: SessionEvent[];
  replyText?: string;
}

export function translateUpdate(update: SessionUpdate, label: string, ts: number): UpdateEffect {
  const events: SessionEvent[] = [];
  switch (update.sessionUpdate) {
    case 'agent_message_chunk': {
      if (update.content.type !== 'text') return { events };
      const text = update.content.text;
      events.push({ type: 'token', text, payload: { subagent: label }, ts });
      return { events, replyText: text };
    }
    case 'agent_thought_chunk': {
      if (update.content.type !== 'text') return { events };
      events.push({ type: 'reasoning', text: update.content.text, payload: { subagent: label }, ts });
      return { events };
    }
    case 'tool_call': {
      events.push({
        type: 'tool-call',
        text: update.title !== '' ? update.title : 'tool',
        payload: {
          subagent: label,
          callId: update.toolCallId,
          ...(update.rawInput !== undefined ? { input: update.rawInput } : {}),
          ...(update.kind !== undefined && update.kind !== null ? { kind: update.kind } : {}),
          status: 'pending',
        },
        ts,
      });
      return { events };
    }
    case 'tool_call_update': {
      if (update.status !== 'completed' && update.status !== 'failed') return { events };
      events.push({
        type: 'tool-result',
        text: JSON.stringify(update).slice(0, TOOL_RESULT_TEXT_CAP),
        payload: { subagent: label, callId: update.toolCallId, ok: update.status === 'completed' },
        ts,
      });
      return { events };
    }
    case 'plan': {
      events.push({ type: 'notice', text: planText(update.entries), payload: { subagent: label, kind: 'plan', entries: update.entries }, ts });
      return { events };
    }
    case 'plan_update': {
      const plan = update.plan;
      if (plan.type === 'items') {
        events.push({ type: 'notice', text: planText(plan.entries), payload: { subagent: label, kind: 'plan', planId: plan.planId, entries: plan.entries }, ts });
      } else if (plan.type === 'markdown') {
        events.push({ type: 'notice', text: plan.content, payload: { subagent: label, kind: 'plan', planId: plan.planId }, ts });
      }
      return { events };
    }
    case 'usage_update': {
      const u: UsageUpdate = update;
      events.push({
        type: 'usage',
        payload: {
          subagent: label,
          turnTotal: u.used,
          contextSize: u.size,
          ...(u.cost !== undefined && u.cost !== null ? { cost: u.cost } : {}),
        },
        ts,
      });
      return { events };
    }
    default:
      return { events };
  }
}
