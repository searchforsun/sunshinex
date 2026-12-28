import { msg } from '../../i18n';
import { BusyContent } from '../../components/busy';
import { AgentLogo } from '../../components/agent-logo';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { AskCard, pickAnswered } from './PendingCards';
import { AskPager, useAskCursor } from './AskPager';
import type { AskPick } from './PendingCards';
import type { GuiAskReq } from '../../connection';

/** 问询挂起 dock(D32 第六批批F-2 自 Chat.tsx 平移;改单卡分页)。
 *  用户实测「第二个或者多个的 ask_question 没有关掉」:旧实现多卡纵排且
 *  「全部答完才能提交」——答了 A 未答 B 时提交按钮恒禁用,已答的 A 也关不掉,旧卡越攒越死。
 *  现改为与群聊 ask 弹窗同构:单卡显示,顶行 ‹ 1/N › 切换,跳过/提交只作用于当前题,提交成功
 *  即移卡(卡集合由快照权威裁剪),后续题自动顶上来。 */
interface AskDockProps {
  readonly askCards: Array<{ pid: string; req: GuiAskReq }>;
  readonly askPicks: Record<string, AskPick>;
  readonly setAskPicks: Dispatch<SetStateAction<Record<string, AskPick>>>;
  readonly sendAsk: (pid: string, reply: { type: 'dismissed' } | { type: 'custom'; text: string } | { type: 'selected'; labels: string[] }) => void | Promise<unknown>;
  /** 子智能体转录跳转(ask 路由):归因卡超链接回调,App 注入 openAgentTab */
  readonly onOpenAgent?: (label: string, agentTitle: string, task?: string, activityKey?: string) => void;
}

export function AskDock(props: AskDockProps): JSX.Element {
  const { askCards, askPicks, setAskPicks, sendAsk, onOpenAgent } = props;
  const { idx, setIdx, cur } = useAskCursor(askCards.length); // 集合缩小钳回末项（AskPager 单点）
  const [pending, setPending] = useState<'skip' | 'submit' | null>(null);
  const card = askCards[cur];
  const pick = card === undefined ? { labels: [], custom: '' } : (askPicks[card.pid] ?? { labels: [], custom: '' });
  const submittable = card !== undefined && pickAnswered(pick);
  const clearPick = (pid: string): void => setAskPicks((m) => {
    const next = { ...m };
    delete next[pid];
    return next;
  });
  /** 提交当前题(逐题):自由输入优先,其次所选标签;成功/失败由 settle 移卡 */
  const track = (kind: 'skip' | 'submit', result: void | Promise<unknown>): void => {
    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
      setPending(kind);
      void Promise.resolve(result).catch(() => undefined).finally(() => setPending(null));
    }
  };
  const submit = (): void => {
    if (card === undefined || !submittable || pending !== null) return;
    const custom = pick.custom.trim();
    if (custom !== '') track('submit', sendAsk(card.pid, { type: 'custom', text: custom }));
    else if (pick.labels.length > 0) track('submit', sendAsk(card.pid, { type: 'selected', labels: pick.labels }));
    clearPick(card.pid);
  };
  if (card === undefined) return <></>;
  // 分页控件：
  //  · 有来源行（子智能体 fork 问询）→ 来源行「来自 图标 名称 …… ‹1/N›」
  //  · 无来源行 → 放进「问题？」行最右侧（AskCard headRight），不再单独占一行
  //  · 单题不渲染分页
  const pager = askCards.length > 1 ? <AskPager count={askCards.length} idx={idx} setIdx={setIdx} /> : null;
  const askedBy = card.req.askedBy;
  // 顶带（「在？上侧单独一行放置<1/n>,来自子智能体的 ask 也进同一集合」）：
  // 左=来源（有子智能体归因才显示图标+名称,可点跳转录）,右=分页;同一行统管「本轮并发工具 /
  // 子智能体投递」进来的全部 ask——不再把分页塞进问题行
  const topLine = (askCards.length > 1 || askedBy !== undefined) ? (
    <div className="ask-top-line">
      {askedBy !== undefined ? (
        <span className="ask-source-who">
          <span>{msg('group.ask.from')}</span>
          <AgentLogo label={askedBy.label} size={14} />
          <button type="button" className="ask-card-agent-link" onClick={() => onOpenAgent?.(askedBy.label, askedBy.label)}>
            {askedBy.label}
          </button>
        </span>
      ) : <span />}
      {pager}
    </div>
  ) : null;
  return (
    <div
      className="ask-dock sx-group-ask-dock"
      onKeyDown={(e) => {
        // Enter=提交当前题(dock 级;选项/自定义输入聚焦均冒泡到此)
        if (e.key !== 'Enter' || e.shiftKey || !submittable) return;
        e.preventDefault();
        submit();
      }}
    >
      {topLine}
      <div className="ask-scroll sx-group-ask-body">
        <AskCard
          key={card.pid}
          req={card.req}
          pick={pick}
          onPick={(patch) => setAskPicks((m) => {
            const base = m[card.pid] ?? { labels: [], custom: '' };
            return { ...m, [card.pid]: { ...base, ...patch } };
          })}
          onOpenAgent={onOpenAgent}
          hideSource={askedBy !== undefined}
        />
      </div>
      <div className="ask-actions">
        <button
          type="button"
          disabled={pending !== null}
          aria-busy={pending === 'skip'}
          onClick={() => {
            if (pending !== null) return;
            track('skip', sendAsk(card.pid, { type: 'dismissed' }));
            clearPick(card.pid);
          }}
        >
          <BusyContent busy={pending === 'skip'}>{msg('group.ask.skip')}</BusyContent>
        </button>
        <button type="button" className="primary" disabled={!submittable || pending !== null} aria-busy={pending === 'submit'} onClick={submit}>
          <BusyContent busy={pending === 'submit'}>{msg('group.ask.submit')}</BusyContent>
        </button>
      </div>
    </div>
  );
}
