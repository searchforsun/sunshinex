/** external_control 工具：主链 only 的外部 ACP 会话控制面——status/set/cancel/close/reopen。
 *  单点实现归 ExternalAgentRunner.control()；本工厂只做参数归一与回执文本 JSON 成形（serve/GUI 后续复用 control）。 */
import { CodedToolError, type RegisteredTool } from '../tools';
import type { ExternalAgentRunner } from '../external-agents/runner';
import { parseSessionOptions } from '../../config/external-agents';

export const EXTERNAL_CONTROL_TOOL_NAME = 'external_control';

type Action = 'status' | 'set' | 'cancel' | 'close' | 'reopen';

export function makeExternalControlTool(runner: ExternalAgentRunner): RegisteredTool {
  return {
    name: EXTERNAL_CONTROL_TOOL_NAME,
    description:
      'Control a live external ACP subagent session (keyed by the spawn label, background task id or teammate name): status returns state/sessionId/catalog/capabilities; set applies model/mode/config via configure() and returns the refreshed catalog; cancel stops the current turn (session stays ready); close ends the session process and releases the key; reopen reopens a dead session via session/load or session/resume. External sessions keep context across spawn calls with the same label.',
    category: 'subagent',
    fullObservation: true,
    display: { verb: 'EXT_CTL', targetFields: ['target', 'action'] },
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['target', 'action', 'set', 'approval'],
      properties: {
        target: { type: 'string', description: 'Session key: the spawn label, background task id or teammate name' },
        action: { type: 'string', enum: ['status', 'set', 'cancel', 'close', 'reopen'], description: 'Control action' },
        set: {
          type: ['object', 'null'],
          additionalProperties: false,
          required: ['model', 'mode', 'config'],
          properties: {
            model: { type: ['string', 'null'], description: 'Model id from the session catalog; null keeps current' },
            mode: { type: ['string', 'null'], description: 'Mode id from the session catalog; null keeps current' },
            config: { type: ['object', 'null'], additionalProperties: { type: ['string', 'boolean'] }, description: 'Config option id → string/boolean; null applies none' },
          },
          description: 'Required for action=set; pass null for other actions',
        },
        approval: { type: ['string', 'null'], enum: ['ask', 'deny', 'allow', null], description: 'Override the sunshinex-side permission policy for this session; null leaves it unchanged' },
      },
    },
    executor: async (input) => {
      const raw = input as { target?: unknown; action?: unknown; set?: unknown; approval?: unknown };
      const target = typeof raw.target === 'string' ? raw.target.trim() : '';
      if (target === '') throw new CodedToolError('INVALID_ARG', 'target is required');
      const action = raw.action;
      if (action !== 'status' && action !== 'set' && action !== 'cancel' && action !== 'close' && action !== 'reopen') {
        throw new CodedToolError('INVALID_ARG', `unknown action: ${String(action)}`);
      }
      let set: import('../../types').ExternalSessionOptions | null = null;
      if (action === 'set') {
        const parsed = parseSessionOptions(raw.set);
        if (!parsed.ok) throw new CodedToolError('INVALID_ARG', parsed.message);
        if (parsed.value === undefined) throw new CodedToolError('INVALID_ARG', 'set payload is required for action "set"');
        set = parsed.value;
      }
      let approval: 'ask' | 'deny' | 'allow' | null = null;
      if (raw.approval !== undefined && raw.approval !== null) {
        if (raw.approval !== 'ask' && raw.approval !== 'deny' && raw.approval !== 'allow') {
          throw new CodedToolError('INVALID_ARG', `approval must be "ask" | "deny" | "allow"`);
        }
        approval = raw.approval;
      }
      const r = await runner.control({
        target,
        action: action as Action,
        ...(set !== null ? { set } : {}),
        ...(approval !== null ? { approval } : {}),
      });
      if (!r.ok) throw new CodedToolError(r.error.code, r.error.message);
      const view = r.value;
      let out: unknown;
      if (action === 'status') out = view;
      else if (action === 'set') out = view.catalog;
      else out = { state: view.state };
      return { exitCode: 0, stdout: JSON.stringify(out), stderr: '', timedOut: false };
    },
  };
}
