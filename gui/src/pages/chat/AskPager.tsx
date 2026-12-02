/**
 * ask 单卡分页共用件（D114 批1:AskDock 与群聊页 ask 弹窗双实现收敛）——游标态+集合缩小钳制
 * 与 ‹N/M› 控件单点。头行布局（ask-top-line vs sx-group-ask-head）与提交/跳过语义两宿主真异,
 * 留各自面（D41「布局语义真不同」判先例）;DOM 面与 AskDock 原形逐字等价（类名/aria/图标尺寸）。
 */
import { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** 分页游标：集合缩小（答完一题移卡）时钳回末项——AskDock 原位钳制+回写效果随件（群聊页
 *  原先仅渲染期钳制,收编后同获自愈回写,可见行为不变） */
export function useAskCursor(count: number): { idx: number; setIdx: Dispatch<SetStateAction<number>>; cur: number } {
  const [idx, setIdx] = useState(0);
  const cur = Math.min(idx, Math.max(0, count - 1));
  useEffect(() => {
    if (idx > cur) setIdx(cur);
  }, [idx, cur]);
  return { idx, setIdx, cur };
}

/** ‹N/M› 分页控件（2026-11-28 十一轮/九轮裁定形态）：单题宿主自行决定渲染与否（AskDock 只在
 *  多题出;群页恒出,disableSingle 时单题置灰钮） */
export function AskPager(props: {
  readonly count: number;
  readonly idx: number;
  readonly setIdx: Dispatch<SetStateAction<number>>;
  /** 单题置灰（群聊页头行恒渲染形态——AskDock 不传,单题不渲染本件） */
  readonly disableSingle?: boolean;
}): JSX.Element {
  const { count, idx, setIdx, disableSingle } = props;
  const disabled = disableSingle === true && count < 2;
  return (
    <span className="sx-group-ask-pager">
      <button type="button" className="sx-iconbtn" aria-label="previous ask" disabled={disabled} onClick={() => setIdx((i) => (i - 1 + count) % count)}><ChevronLeft size={14} strokeWidth={2} aria-hidden="true" /></button>
      <span className="sx-group-ask-count" aria-label="ask position">{idx + 1}/{count}</span>
      <button type="button" className="sx-iconbtn" aria-label="next ask" disabled={disabled} onClick={() => setIdx((i) => (i + 1) % count)}><ChevronRight size={14} strokeWidth={2} aria-hidden="true" /></button>
    </span>
  );
}
