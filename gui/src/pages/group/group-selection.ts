/** Sunx 群聊 composer 选择面持久（按群独立：模型/思考强度/权限档）。
 *  群聊发送时这些选择随 `sunxGroupSend` 逐目标下发；页面侧按 groupId 落 localStorage，
 *  切群/重启/重开群聊仍保持上次选择（「跟随会话持久化」）。 */
export interface GroupComposerSelection {
  model: string;
  effort: string;
  mode: '' | 'read-only' | 'acceptEdits' | 'full-access';
}

const EMPTY: GroupComposerSelection = { model: '', effort: '', mode: '' };
const KEY_PREFIX = 'sx-group-selection:';

function keyOf(groupId: string): string {
  return `${KEY_PREFIX}${groupId}`;
}

function isGroupMode(v: unknown): v is GroupComposerSelection['mode'] {
  return v === '' || v === 'read-only' || v === 'acceptEdits' || v === 'full-access';
}

export function readGroupSelection(groupId: string): GroupComposerSelection {
  if (groupId === '') return { ...EMPTY };
  try {
    const raw = localStorage.getItem(keyOf(groupId));
    if (raw === null) return { ...EMPTY };
    const parsed = JSON.parse(raw) as Partial<GroupComposerSelection> | null;
    if (parsed === null || typeof parsed !== 'object') return { ...EMPTY };
    return {
      model: typeof parsed.model === 'string' ? parsed.model : '',
      effort: typeof parsed.effort === 'string' ? parsed.effort : '',
      mode: isGroupMode(parsed.mode) ? parsed.mode : '',
    };
  } catch {
    return { ...EMPTY };
  }
}

export function writeGroupSelection(groupId: string, sel: GroupComposerSelection): void {
  if (groupId === '') return;
  try {
    localStorage.setItem(keyOf(groupId), JSON.stringify(sel));
  } catch {
    // 隐私模式/存储禁用：仅内存态生效
  }
}
