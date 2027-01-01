// src/harness/external-agents/acp/ask.ts
/** ACP 双向 ask 桥：
 *  - session/request_permission：按 approval 策略自动选择或弹 AskUserSeam 卡；选「allow」优先
 *    allow_once→allow_always→首个非 reject；「deny」优先 reject_once→reject_always→cancelled；
 *    seam 缺席按 deny；seam 异常/弃权按 cancelled。
 *  - elicitation/create：form 逐字段弹卡（枚举/自由文本/数字/布尔/多选 array），>8 字段或未支持类型
 *    decline；url 单卡 accept/decline；headless → cancel。 */
import type {
  CreateElicitationRequest,
  CreateElicitationResponse,
  PermissionOption,
  RequestPermissionResponse,
  ToolCallUpdate,
} from '@agentclientprotocol/sdk';
import { msg } from '../../../i18n';
import type { AskUserAnswer, AskUserRequest, AskUserSeam } from '../../../types';

export type ApprovalPolicy = 'ask' | 'deny' | 'allow';

export interface PermissionDecisionOpts {
  options: PermissionOption[];
  toolCall?: ToolCallUpdate | null;
  policy: ApprovalPolicy;
  ask?: AskUserSeam;
  agentName: string;
  sessionLabel: string;
}

export async function decidePermission(opts: PermissionDecisionOpts): Promise<RequestPermissionResponse> {
  const cancelled: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } };
  const selected = (optionId: string): RequestPermissionResponse => ({ outcome: { outcome: 'selected', optionId } });
  const byKind = (kind: PermissionOption['kind']): PermissionOption | undefined => opts.options.find((o) => o.kind === kind);
  const autoAllow = (): PermissionOption | undefined => byKind('allow_once') ?? byKind('allow_always') ?? opts.options.find((o) => !o.kind.startsWith('reject'));
  const autoDeny = (): PermissionOption | undefined => byKind('reject_once') ?? byKind('reject_always');
  if (opts.policy === 'allow') {
    const pick = autoAllow();
    return pick !== undefined ? selected(pick.optionId) : cancelled;
  }
  if (opts.policy === 'deny' || opts.ask === undefined) {
    const pick = autoDeny();
    return pick !== undefined ? selected(pick.optionId) : cancelled;
  }
  const title = typeof opts.toolCall?.title === 'string' && opts.toolCall.title !== '' ? `: ${opts.toolCall.title}` : '';
  const req: AskUserRequest = {
    question: `External agent "${opts.agentName}" requests permission${title}`,
    options: opts.options.map((o) => ({ label: o.name })),
    multiple: false,
    askedBy: { label: opts.sessionLabel },
  };
  let answer: AskUserAnswer;
  try {
    answer = await opts.ask(req);
  } catch {
    return cancelled;
  }
  if (answer.type !== 'selected' || answer.labels.length === 0) return cancelled;
  const picked = opts.options.find((o) => o.name === answer.labels[0]);
  return picked !== undefined ? selected(picked.optionId) : cancelled;
}

export interface ElicitationDeps {
  ask?: AskUserSeam;
  sessionLabel: string;
}

type FieldValue = string | number | boolean | string[];
type FormResult = { action: 'accept'; content: Record<string, FieldValue> } | { action: 'decline' } | { action: 'cancel' };

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function stringChoices(raw: Record<string, unknown>): Array<{ value: string; label: string }> | undefined {
  if (Array.isArray(raw['enum'])) {
    const values = raw['enum'].filter((x): x is string => typeof x === 'string');
    if (values.length > 0) return values.map((value) => ({ value, label: value }));
  }
  for (const key of ['oneOf', 'anyOf'] as const) {
    const list = raw[key];
    if (!Array.isArray(list)) continue;
    const out: Array<{ value: string; label: string }> = [];
    for (const item of list) {
      const rec = asRecord(item);
      if (rec !== undefined && typeof rec['const'] === 'string') {
        out.push({ value: rec['const'], label: typeof rec['title'] === 'string' && rec['title'] !== '' ? rec['title'] : rec['const'] });
      }
    }
    if (out.length > 0) return out;
  }
  return undefined;
}

function fieldQuestion(message: string, raw: Record<string, unknown>, key: string): string {
  const title = typeof raw['title'] === 'string' && raw['title'] !== '' ? raw['title'] : key;
  const desc = typeof raw['description'] === 'string' && raw['description'] !== '' ? raw['description'] : undefined;
  return [message, title, ...(desc !== undefined ? [desc] : [])].join('\n');
}

async function askText(ask: AskUserSeam, question: string, askedBy: { label: string }): Promise<string | undefined> {
  const answer = await ask({
    question,
    options: [{ label: msg('acp.ask.enterValue') }, { label: 'Other...' }],
    customIndex: 1,
    askedBy,
  });
  if (answer.type === 'custom') {
    const text = answer.text.trim();
    return text === '' ? undefined : text;
  }
  return undefined;
}

async function elicitationForm(req: Extract<CreateElicitationRequest, { mode: 'form' }>, ask: AskUserSeam, askedBy: { label: string }): Promise<FormResult> {
  const props = req.requestedSchema.properties ?? {};
  const entries = Object.entries(props);
  if (entries.length > 8) return { action: 'decline' };
  const values: Record<string, FieldValue> = {};
  for (const [key, prop] of entries) {
    const raw = asRecord(prop);
    if (raw === undefined) return { action: 'decline' };
    const question = fieldQuestion(req.message, raw, key);
    const type = raw['type'];
    if (type === 'string') {
      const choices = stringChoices(raw);
      if (choices !== undefined) {
        if (choices.length === 1) {
          values[key] = choices[0]!.value;
          continue;
        }
        const answer = await ask({
          question,
          options: choices.map((c) => ({ label: c.label })),
          ...(choices.length > 8 ? { filterable: true } : {}),
          askedBy,
        });
        if (answer.type !== 'selected' || answer.labels.length === 0) return { action: 'cancel' };
        const picked = choices.find((c) => c.label === answer.labels[0]);
        if (picked === undefined) return { action: 'cancel' };
        values[key] = picked.value;
        continue;
      }
      const text = await askText(ask, question, askedBy);
      if (text === undefined) return { action: 'cancel' };
      values[key] = text;
      continue;
    }
    if (type === 'number' || type === 'integer') {
      let parsed: number | undefined;
      for (let attempt = 0; attempt < 2 && parsed === undefined; attempt += 1) {
        const text = await askText(ask, question, askedBy);
        if (text === undefined) return { action: 'cancel' };
        const n = Number(text);
        if (Number.isFinite(n) && (type !== 'integer' || Number.isInteger(n))) parsed = n;
        else if (attempt === 1) return { action: 'decline' };
      }
      if (parsed === undefined) return { action: 'decline' };
      values[key] = parsed;
      continue;
    }
    if (type === 'boolean') {
      const yes = msg('acp.ask.yes');
      const no = msg('acp.ask.no');
      const answer = await ask({ question, options: [{ label: yes }, { label: no }], askedBy });
      if (answer.type !== 'selected' || answer.labels.length === 0) return { action: 'cancel' };
      values[key] = answer.labels[0] === yes;
      continue;
    }
    if (type === 'array') {
      const items = asRecord(raw['items']);
      const choices = items !== undefined ? stringChoices(items) : undefined;
      if (choices === undefined) return { action: 'decline' };
      if (choices.length === 1) {
        values[key] = [choices[0]!.value];
        continue;
      }
      const answer = await ask({
        question,
        options: choices.map((c) => ({ label: c.label })),
        multiple: true,
        ...(choices.length > 8 ? { filterable: true } : {}),
        askedBy,
      });
      if (answer.type !== 'selected' || answer.labels.length === 0) return { action: 'cancel' };
      const picked: string[] = [];
      for (const label of answer.labels) {
        const hit = choices.find((c) => c.label === label);
        if (hit !== undefined) picked.push(hit.value);
      }
      if (picked.length === 0) return { action: 'cancel' };
      values[key] = picked;
      continue;
    }
    return { action: 'decline' };
  }
  return { action: 'accept', content: values };
}

export async function handleElicitation(req: CreateElicitationRequest, deps: ElicitationDeps): Promise<CreateElicitationResponse> {
  if (deps.ask === undefined) return { action: 'cancel' };
  const askedBy = { label: deps.sessionLabel };
  if (req.mode === 'form') {
    const r = await elicitationForm(req as Extract<CreateElicitationRequest, { mode: 'form' }>, deps.ask, askedBy);
    return r;
  }
  if (req.mode === 'url' && 'url' in req && typeof (req as { url?: unknown }).url === 'string') {
    const url = (req as { url: string }).url;
    const done = msg('acp.ask.done');
    const decline = msg('acp.ask.decline');
    const answer = await deps.ask({
      question: `${req.message}\n${url}`,
      options: [{ label: done }, { label: decline }],
      askedBy,
    });
    return answer.type === 'selected' && answer.labels[0] === done ? { action: 'accept' } : { action: 'decline' };
  }
  return { action: 'decline' };
}
