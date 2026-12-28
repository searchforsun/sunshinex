import { msg } from '../i18n';

/** 二期分包:lazy 标签体加载骨架——标签体同构空态(标题行+shimmer 三行),与
 *  sx-tab-empty 视觉同族;Suspense fallback 消费(App tabbody 调用点) */
export function TabSkeleton(): JSX.Element {
  return (
    <div className="sx-tab-skeleton" aria-label={msg('tabs.skeleton.loading')} role="status">
      <div className="sx-tab-skeleton-title" />
      <div className="sx-tab-skeleton-row" />
      <div className="sx-tab-skeleton-row" />
      <div className="sx-tab-skeleton-row short" />
    </div>
  );
}
