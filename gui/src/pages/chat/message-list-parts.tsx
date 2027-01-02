import { memo, useState } from 'react';
import type { ReactNode } from 'react';
import { msg } from '../../i18n';
import { fmtTokens as fmtTokensShared } from '../../ui-util';
import { platformMeta } from '../../channel-platforms';
import type { UnitSpan } from './transcript-units';

/** MessageList 拆分呈现件叶（D73 立项批一,group-page-parts 同形态）：块视图/通道空态/
 *  虚拟窗探针/tokens 缩写四件自宿主迁出——均为零宿主态耦合的呈现/调试件,逐字平迁行为零变化 */

/** 运行状态行 tokens 缩写(宿主 JSX 直用) */
export function fmtTokens(n: number): string {
  return fmtTokensShared(n);
}

/** 虚拟块视图(滑动去重渲):滚动期 unit 对象与 renderUnit 回调恒稳(useCallback),
 *  React.memo 让已挂载块整段 bail-out;模型/折叠/流式换新回调时照常重渲(身份判等) */
export const UnitView = memo(function UnitView({ unit, render, unitRef, claimEnter, live }: {
  unit: UnitSpan;
  render: (u: UnitSpan) => ReactNode;
  unitRef: (el: HTMLDivElement | null) => void;
  /** 入场认领:只在**本实例挂载**时问一次,结果存进 state——切片换界重挂的块
   *  已在宿主登记,认领返回 false 不重放动画;同一实例后续重渲沿用初值,属性不掉、动画不被
   *  流式更新打断 */
  claimEnter: (key: string) => boolean;
  /** 在途轮块(「工具思考行运行态时调亮一点,和展开时一个亮度」):
   *  该轮工具/思考/聚合头/折叠行统一 secondary 字档(app.css .chat-unit-live) */
  live: boolean;
}): JSX.Element {
  const [enter] = useState(() => claimEnter(unit.key));
  return (
    <div className={`chat-unit${live ? ' chat-unit-live' : ''}`} data-unit-key={unit.key} data-enter={enter ? '' : undefined} ref={unitRef}>
      {render(unit)}
    </div>
  );
});

/** 通道会话空态(「改回欢迎页样式,图标随应用」):平台大图标占 logo 位,
 *  标语=新会话;首条消息后生成会话名,侧栏标题随之归位 */
export function ChannelEmpty({ platform }: { platform?: string }): JSX.Element {
  const ChannelIcon = platformMeta(platform).Icon;
  return (
    <div className="chat-empty chat-empty-welcome chat-empty-channel" aria-label="chat empty">
      <ChannelIcon size={72} strokeWidth={1.25} className="chat-empty-mark" />
      <h1 className="welcome-tagline">{msg('welcome.heading.newSession')}</h1>
    </div>
  );
}

/** 虚拟窗探针(默认关;localStorage 'sunshinex.vlist-probe'='1' 开启):白屏/跳动实机排查用——
 *  覆盖补挂触发时打一行(模型总高 vs 真实 scrollHeight、挂载区真实上下缺口、窗口、贴底态),
 *  ≤2 行/秒。关时零成本(一次惰性读) */
let probeOn: boolean | null = null;
let probeAt = 0;
export function vlistProbe(o: Record<string, number | boolean | string>): void {
  if (probeOn === null) {
    try {
      probeOn = localStorage.getItem('sunshinex.vlist-probe') === '1';
    } catch {
      probeOn = false;
    }
  }
  if (probeOn !== true) return;
  const now = performance.now();
  if (now - probeAt < 500) return;
  probeAt = now;
  // eslint-disable-next-line no-console
  console.log('[vlist]', o);
}
