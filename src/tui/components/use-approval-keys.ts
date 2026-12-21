import * as React from 'react';
import { SessionController, TuiState } from '../session';
import { ApprovalDecision } from '../../types';
import { moveCursor } from './OptionSelector';
import type { RawKey } from './use-input';

/** 审批键盘映射：y 放行一次 / a 本会话放行 / n 拒绝（纯函数，独立单测；App re-export 供既有测试导入） */
export function approvalKeyToDecision(input: string): ApprovalDecision | undefined {
  if (input === 'y') return 'allow';
  if (input === 'a') return 'always';
  if (input === 'n') return 'deny';
  return undefined;
}

/** 审批选择器下标 → 裁决值（渲染层提交映射单点，防两处漂移；App re-export 供既有测试导入） */
export function approvalDecisionByIndex(idx: number): ApprovalDecision {
  return (['allow', 'always', 'deny'] as const)[idx] ?? 'deny';
}

/** 审批/plan 卡键分发 hook（D17-H2 拆自 App useInput 第 7/8 层，行为零变化）：
 *  收编审批卡与 plan 确认卡两段按键分支及其专属状态（aCursor / pCursor / faCursor + 状态转入归位 effect）。
 *  各卡模态在场恒吞键（其余键不落输入缓冲）；Ctrl+C/Esc 全局分流在本层之前已截获，故此处
 *  Ctrl+C/Esc 不可达（既有判定序原样）。快捷键映射复用 App 导出的纯函数单点，两侧永不漂移 */
export function useApprovalKeys({
  controller,
  status,
}: {
  controller: SessionController;
  status: TuiState['status'];
}): {
  /** 审批选择器光标（渲染） */
  aCursor: number;
  /** plan 确认选择器光标（渲染） */
  pCursor: number;
  /** full-access 切档确认卡光标（渲染；武装态两选项=开启/取消） */
  faCursor: number;
  /** 模态接管（判定序第 7/8 位）：awaiting-approval / awaiting-plan 在场恒 true（吞键），否则 false 交下一位 */
  handleKey: (input: string, key: RawKey) => boolean;
} {
  // 审批/plan 选择器光标（T3 迁移）：ref 真值 + state 渲染；状态转入时归位首项
  const [aCursor, setACursorState] = React.useState(0);
  const aCursorRef = React.useRef(0);
  const setACursor = (v: number): void => { aCursorRef.current = v; setACursorState(v); };
  const [pCursor, setPCursorState] = React.useState(0);
  const pCursorRef = React.useRef(0);
  const setPCursor = (v: number): void => { pCursorRef.current = v; setPCursorState(v); };
  // full-access 确认卡光标（路线 5）：三件套镜像 pCursor；awaiting-plan 转入且武装位在场时归位首项
  const [faCursor, setFACursorState] = React.useState(0);
  const faCursorRef = React.useRef(0);
  const setFACursor = (v: number): void => { faCursorRef.current = v; setFACursorState(v); };
  const statusRef = React.useRef(status);
  React.useEffect(() => {
    if (status !== statusRef.current) {
      if (status === 'awaiting-approval') setACursor(0);
      if (status === 'awaiting-plan') {
        setPCursor(0);
        if (controller.fullAccessConfirm === true) setFACursor(0);
      }
      statusRef.current = status;
    }
  }, [status]);
  const handleKey = (input: string, key: RawKey): boolean => {
    // 审批卡（T3 选择器迁移）：y/a/n 单键快捷并存，↑↓ 移动 / Space·Enter 提交 / 数字 1-3 快选 / Esc=拒绝
    if (status === 'awaiting-approval') {
      const quick = approvalKeyToDecision(input);
      if (quick) { controller.resolveApproval(quick); return true; }
      if (key.escape) { controller.resolveApproval('deny'); return true; }
      if (key.upArrow) { setACursor(moveCursor(aCursorRef.current, 3, -1)); return true; }
      if (key.downArrow) { setACursor(moveCursor(aCursorRef.current, 3, 1)); return true; }
      if (key.return || input === ' ') { controller.resolveApproval(approvalDecisionByIndex(aCursorRef.current)); return true; }
      const an = Number.parseInt(input, 10);
      if (Number.isInteger(an) && an >= 1 && an <= 3) { controller.resolveApproval(approvalDecisionByIndex(an - 1)); return true; }
      return true;
    }
    // plan 确认卡（spec §4.2-4.4;键位随当前档自适应）：只读域（plan/read-only）
    // y=实施（工作区编辑,缺省档）/ f=实施（完全访问,显式选择）/ n=进入反馈输入态（重新计划环）;
    // 可写域（acceptEdits/full-access）y=实施（当前档——批准即维持本档,无落档切换）/ f 无键
    // （档位切换不混入计划卡）/ n 同上。↑↓ 移动 / Space·Enter 提交 / 数字快选（域定键数）。
    // Esc 分支不可达（App 判定序全局 Esc 在本层之前截获——中断路径经 approval 拦截转 confirmPlan(false),
    // harness 判定序信号优先=中断语义）。反馈输入态（n 之后）：键面让位 composer——本 hook 放行
    // （return false）,可打印/编辑键落输入缓冲;Enter 经输入行编辑→controller.submit 入口拦截为
    // confirmPlan(false, 反馈文本),Esc 走全局中断位同上
    if (status === 'awaiting-plan') {
      if (controller.planFeedbackMode === true) return false;
      // 武装确认卡分发（路线 5,先于计划卡键面）：plan 卡 f 路径两段式——确认卡在场先裁决,
      // y/首项/1=开启(落 full-access) n/次项/2=取消(回计划卡);其余键吞掉。Esc/Ctrl+C 不可达
      // （App 全局分流在本层之前截获——中断路径转 confirmPlan(false),confirmPlanOn 入口拆武装位）
      if (controller.fullAccessConfirm === true) {
        if (input === 'y') { void controller.fullAccessPick(true); return true; }
        if (input === 'n') { void controller.fullAccessPick(false); return true; }
        if (key.upArrow) { setFACursor(moveCursor(faCursorRef.current, 2, -1)); return true; }
        if (key.downArrow) { setFACursor(moveCursor(faCursorRef.current, 2, 1)); return true; }
        if (key.return || input === ' ') { void controller.fullAccessPick(faCursorRef.current === 0); return true; }
        const fn = Number.parseInt(input, 10);
        if (fn === 1 || fn === 2) { void controller.fullAccessPick(fn === 1); return true; }
        return true; // 武装态吞键（模态口径同审批/计划卡）
      }
      const mode = controller.runtime.harness.security.mode;
      const writable = mode === 'acceptEdits' || mode === 'full-access';
      if (input === 'y') { void controller.confirmPlan(true, undefined, writable ? mode : 'acceptEdits'); return true; }
      // f 路径（只读域）：先武装确认卡不直接落档——切档动作弹一次确认（与 GUI 弹窗同语义）
      if (input === 'f' && !writable) { controller.armFullAccessConfirm(); return true; }
      if (input === 'n') { controller.planFeedbackMode = true; return true; }
      if (key.escape) { void controller.confirmPlan(false); return true; }
      const arity = writable ? 2 : 3;
      if (key.upArrow) { setPCursor(moveCursor(pCursorRef.current, arity, -1)); return true; }
      if (key.downArrow) { setPCursor(moveCursor(pCursorRef.current, arity, 1)); return true; }
      if (key.return || input === ' ') {
        const idx = pCursorRef.current;
        if (idx === arity - 1) { controller.planFeedbackMode = true; return true; }
        if (idx === 0) { void controller.confirmPlan(true, undefined, writable ? mode : 'acceptEdits'); return true; }
        controller.armFullAccessConfirm(); // 只读域三键卡 idx=1：实施（完全访问）——武装确认卡（可写域 idx=1 已被反馈分支截获）
        return true;
      }
      const pn = Number.parseInt(input, 10);
      if (pn >= 1 && pn <= arity) {
        if (pn === arity) { controller.planFeedbackMode = true; return true; }
        if (pn === 1) { void controller.confirmPlan(true, undefined, writable ? mode : 'acceptEdits'); return true; }
        controller.armFullAccessConfirm(); // 只读域三键卡 pn=2：实施（完全访问）——武装确认卡（可写域 pn=2 已被反馈分支截获）
        return true;
      }
      return true;
    }
    return false;
  };
  return { aCursor, pCursor, faCursor, handleKey };
}
