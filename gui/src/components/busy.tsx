import { Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';

/** 按钮原地 loading：内容保留原宽度占位（仍留 DOM 供读屏/测试可访问名），在途只显示旋转图标 */
export function BusyContent({ busy, children, size = 14 }: { readonly busy: boolean; readonly children: ReactNode; readonly size?: number }): JSX.Element {
  if (!busy) return <>{children}</>;
  return (
    <span className="sx-busy-wrap">
      <span className="sx-busy-content">{children}</span>
      <span className="sx-busy-icon" aria-hidden="true">
        <Loader2 size={size} strokeWidth={1.75} />
      </span>
    </span>
  );
}
