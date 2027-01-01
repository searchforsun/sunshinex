import { msg } from './i18n';

/** 目标模式轻量跨组件事件（不扩 props 链）：
 *  openGoalTab 由对话流轮次头/顶部目标条调用——App 监听打开目标页签；
 *  GoalTab 监听并消费 pending（页签未挂载时也能在挂载后定位）。 */
export interface GoalFocusDetail {
  goalId?: string;
  round?: number;
  nonce: number;
}

export const OPEN_GOAL_TAB_EVENT = 'sunshinex:open-goal-tab';
const FOCUS_EVENT = 'sunshinex:goal-focus';
let pendingFocus: GoalFocusDetail | null = null;
let seq = 0;

export function openGoalTab(detail?: { goalId?: string; round?: number }): void {
  const d: GoalFocusDetail = {
    ...(detail?.goalId !== undefined ? { goalId: detail.goalId } : {}),
    ...(detail?.round !== undefined ? { round: detail.round } : {}),
    nonce: ++seq,
  };
  if (typeof window === 'undefined') return;
  // goalId 在场即登记/派发定位(2026-12-27「点击顶部目标右侧 3 秒高亮」:卡级定位无 round;
  // round 在场=行级定位)
  if (d.goalId !== undefined) pendingFocus = d;
  window.dispatchEvent(new CustomEvent(OPEN_GOAL_TAB_EVENT, { detail: d }));
  if (d.goalId !== undefined) window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: d }));
}

export function consumeGoalFocus(): GoalFocusDetail | null {
  const p = pendingFocus;
  pendingFocus = null;
  return p;
}

export function onGoalFocus(cb: (d: GoalFocusDetail) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (ev: Event): void => cb((ev as CustomEvent<GoalFocusDetail>).detail);
  window.addEventListener(FOCUS_EVENT, handler);
  return () => window.removeEventListener(FOCUS_EVENT, handler);
}

/** 目标展示名：去掉内嵌验收标准段（观感简洁）；保留完整目标给模型与提示。 */
export function goalDisplayName(text: string, name?: string): string {
  if (name !== undefined && name.trim() !== '') return name.trim(); // 程序性蒸馏的目标名优先(2026-12-28 用户裁定「程序性调用直接生成目标名称」)
  const clean = text.replace(/[（(]\s*验收标准[：:][\s\S]*$/, '').replace(/[，,。.;；\s]+$/, '').trim();
  return clean !== '' ? clean : text.trim();
}

/** 迭代名称（正文轮次头与目标页签行共用；正文不显示轮次数字，只显示名称）。 */
export function iterationName(round: number): string {
  return round <= 1 ? msg('tabs.goal.iterWork') : msg('tabs.goal.iterFixVerify');
}

export function goalStatusLabel(status: string): string {
  switch (status) {
    case 'running':
      return msg('tabs.goal.statusRunning');
    case 'done':
      return msg('tabs.goal.statusCompleted');
    case 'failed':
      return msg('tabs.goal.statusNotCompleted');
    case 'paused':
      return msg('tabs.goal.statusPaused');
    case 'ended':
      return msg('tabs.goal.statusEnded');
    default:
      return status;
  }
}

export function iterationStatusLabel(status: string): string {
  switch (status) {
    case 'running':
      return msg('tabs.goal.iterWorking');
    case 'verifying':
      return msg('tabs.goal.iterVerifying');
    case 'passed':
      return msg('tabs.goal.iterPassed');
    case 'failed':
      return msg('tabs.goal.iterNotPassed');
    case 'impossible':
      return msg('tabs.goal.iterCannotSatisfy');
    case 'paused':
      return msg('tabs.goal.statusPaused');
    default:
      return status;
  }
}

export function formatGoalDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return msg('tabs.goal.durationSeconds', { total });
  const m = Math.floor(total / 60);
  const s = total % 60;
  return msg('tabs.goal.durationMinSec', { m, s });
}
