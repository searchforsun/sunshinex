import { t } from '../i18n';
import { renderMd } from './md-ansi';
import { appendLiveText, closeLiveBlock } from './md-stream';
import { onChildEvent } from './child-panel';
import { applyDelegation } from '../delegation/projection';
import { applyBoardEvent } from '../taskboard/model';
import { boardEventFrom } from '../taskboard/translate';
import { applyTaskState } from './task-state';
import { foldOpenThinkingOn, flushPendingCallsOn } from './chat-projection';
import type { SessionEvent } from '../types';
import type { SessionController } from './session';

// 事件分流件（docs/TECH-DEBT-LOG.md D116）：SessionEvent 委派/板/子智能体分流与 token/reasoning/usage/done/error
// 原始事务（md 通道收口/终稿前缀对齐/挂起补档/账本 runs 刷新），接在内核泵入（控制器骨架先行）之后。
// 分流面只做通道/动态区/指标事务，静态区转录条归拆分件 chat-projection（内核段级事件驱动，数据同源）。

/** 原始事件分支路由(P8 起 pump 先行后的余量):委派/板事件分流 → 子智能体面板态 → 任务三态 →
 *  正文/思考流式与终态收口。token 承载纯正文,reasoning 走思考通道;done 终稿与已推源做前缀对齐
 *  (差量补齐,已流式呈现不重发);error 旁路只做通道清理/挂起补档/指标事务(显示行归 chat-projection
 *  seg-open(error) 视图臂) */
export function routeSessionEvent(ctrl: SessionController, e: SessionEvent): void {
  // 委派/板事件分流(P1 收敛,spec §11):类型前缀判定前置——即便上游误打 subagent 标签也不误吞(终审裁定);
  // delegation-* 进委派投影,task-* 进板投影,两者都不触达主链消息分支
  if (e.type.startsWith('delegation-')) {
    ctrl.state = { ...ctrl.state, delegations: applyDelegation(ctrl.state.delegations, e) };
    ctrl.notifyThrottled();
    return;
  }
  if (e.type.startsWith('task-')) {
    const board = applyBoardEvent(ctrl.state.board, boardEventFrom(e));
    if (board !== ctrl.state.board) {
      ctrl.state = { ...ctrl.state, board };
      ctrl.notifyThrottled();
    }
    return;
  }
  // agent-message 即时呈现(P2/Ruling 3)已收编内核:seg-open(notice) 视图臂出显示行(md 同形),
  // 原始分支退役(P8);FileInbox 落档轨不受影响(harness 侧自有写入)

  // 子智能体事件分流(规格 §4.1):带 payload.subagent 标签的事件路由至面板态,不触达主链任何分支
  // (内核对 subagent 事件零条目——面板态是子智能体唯一显示面)
  const sub = e.payload?.subagent;
  if (typeof sub === 'string' && sub.length > 0) {
    onChildEvent(ctrl, e, sub);
    return;
  }
  ctrl.state = { ...ctrl.state, task: applyTaskState(ctrl.state.task, e, ctrl.runtime.toolDisplay) };
  switch (e.type) {
    case 'token':
      // chat 主通道正文增量直连（token 承载纯正文，无协议骨架过滤层）：live 累积 + markdansi 行级喂入（片段即时入档）
      appendLiveText(ctrl, 'reply', e.text ?? '');
      return;
    case 'reasoning':
      appendLiveText(ctrl, 'thinking', e.text ?? '');
      return;
    case 'ctx':
      // P9 收编:ctx 水位唯一权威在内核统计面(stats 事件同步臂)——原始分支退役
      return;
    case 'model-retry':
      // 请求重连计数已由 applyTaskState 更新（不落转录/链）——立即通知重绘活动行
      ctrl.notify();
      return;
    case 'usage': {
      if (typeof e.payload?.turnTotal !== 'number') return; // 无数值载荷不更新
      // 轮首 miss 提示（观测小件）：本轮首个 usage 事件且 cache=0 且 prompt≥50k → 提示一次（只提示不归因展开）
      // P9:计数累计已收编内核统计面,本分支只剩显示面裁定
      if (!ctrl.turnMissHinted) {
        ctrl.turnMissHinted = true;
        const firstCache = typeof e.payload?.cacheHitTotal === 'number' ? e.payload.cacheHitTotal : 0;
        const firstPrompt = typeof e.payload?.promptTotal === 'number' ? e.payload.promptTotal : 0;
        if (firstCache === 0 && firstPrompt >= 50_000) {
          ctrl.pushNotice(t('Round-first prompt cache miss (0 cached): the endpoint cache may have expired (TTL); correctness is not affected', '轮首缓存未命中（cached=0）：端点缓存可能已过期（TTL），不影响正确性'), 'warn');
        }
      }
      return;
    }
    case 'tool-call':
    case 'tool-result':
      // P8 收编:挂起行/委派提示词/成对定格/spawn 关联栈全归内核 seg-open·seg-update 视图臂
      // (chat-projection archiveToolOpenOn/archiveToolEntryOn);边界旁白封口在 seg-close(assistant) 臂(sealLiveReply)。
      // 落此仅当事件不经 pump(测试直呼面不存在)——防御性空分支
      return;
    case 'step':
      // P9 收编:步数计账唯一权威在内核统计面(stats 事件同步臂)——原始分支退役。
      // 叙述单一权威源：只走 token→正文一条通道
      return;
    case 'done': {
      const draft = ctrl.state.live?.kind === 'reply' ? ctrl.state.live.text : '';
      const source = ctrl.md.pushedSource; // 已推源在冲刷前取样（seal 随通道归零）
      closeLiveBlock(ctrl);
      flushPendingCallsOn(ctrl);
      if (ctrl.md.planReplyNoArchive) {
        // 规划轮终稿不重复入档：计划正文仅以确认卡形态上屏一次
        ctrl.md.clear();
        refreshMetricsOn(ctrl);
        return;
      }
      if (e.payload?.stopReason === 'model-error') {
        // D6：模型失败已由 error 通道上屏，done 收尾帧携带的同一错误文案不再以 assistant 终答身份重复入档
        ctrl.md.clear();
        refreshMetricsOn(ctrl);
        return;
      }
      const finalText = e.text && e.text.length > 0 ? e.text : source.length > 0 ? source : draft;
      // 冲刷收口：行尾残段成行喂入 + 缓冲块整体渲染入档（未闭合表格/围栏整块收口），
      // 随后通道置空；流式已入档部分终稿 dedup 天然成立（已入档条目不重发，差量走前缀对齐）
      ctrl.md.seal();
      if (finalText.length > 0) {
        // 终稿与已推源的前缀对齐（已推源跨 reply/thinking 交错块连续，非末 live 块）：前缀命配 →
        // 差量（非流式整帧/终稿多出尾段）单点渲染补齐；前缀失配（协议异常防御）→ 公共前缀差量
        // 降级渲染，不重复已流式呈现的内容
        let common = source.length;
        if (!finalText.startsWith(source)) {
          common = 0;
          const n = Math.min(finalText.length, source.length);
          while (common < n && finalText[common] === source[common]) common += 1;
        }
        const rest = finalText.slice(common);
        if (rest.length > 0) ctrl.md.pushFragment(renderMd(rest, ctrl.mdWidth()));
      }
      refreshMetricsOn(ctrl);
      return;
    }
    case 'error':
      // 错误旁路不封段(G14.51:done 必发,内核收口让位)——思考行就地折叠并登记 seq,随后 done 的
      // seg-close(thinking) 凭登记跳过;错误显示行已由 seg-open(error) 视图臂承载(P8),本分支只剩
      // 通道清理/挂起补档/指标事务
      foldOpenThinkingOn(ctrl);
      closeLiveBlock(ctrl);
      ctrl.md.clear();
      flushPendingCallsOn(ctrl);
      refreshMetricsOn(ctrl);
      return;
    default:
      return; // route / approval-* 不落消息区
  }
}

/** done/error 后刷新账本 runs（缓存命中率已升格会话累计口径，随 usage 事件增量更新） */
export function refreshMetricsOn(ctrl: SessionController): void {
  ctrl.state = {
    ...ctrl.state,
    metrics: { ...ctrl.state.metrics, runs: ctrl.runtime.harness.ledger.summary().runs },
  };
  ctrl.notify();
}
