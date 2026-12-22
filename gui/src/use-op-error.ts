import { useCallback, useRef, useState } from 'react';
import { errText } from './ui-util';

/**
 * 会话级操作失败提示 hook(技术债 D53 批E 自 App.tsx 外提,行为零变化):
 * fork/rewind 等旁路操作失败经 sx-toast 底部浮出 3s 自隐(设置页同形态)——旁路失败此前
 * 零反馈,用户点「分叉/回到此轮」无响应会误以为成功(D30 可见化口径)。
 * showOpError/showOpMessage 身份恒定:下游 effect 以它为依赖(ChatTopbar 编辑器清单预取等),
 * 变身份即重拉。showOpMessage=同槽正向提示(缓存清理释放量等)——正反两用一槽,
 * 3s 自隐同口径。tone 按 GUI-STYLE 铁律 9:错误走 sx-toast-err 红档,正向提示保持默认色。
 */
export type OpToastTone = 'info' | 'err';

export function useOpError(): { opError: string; opErrorTone: OpToastTone; showOpError: (err: unknown) => void; showOpMessage: (msg: string) => void } {
  const [opError, setOpError] = useState('');
  const [opErrorTone, setOpErrorTone] = useState<OpToastTone>('info');
  const opErrorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, tone: OpToastTone): void => {
    setOpError(msg);
    setOpErrorTone(tone);
    if (opErrorTimer.current !== null) clearTimeout(opErrorTimer.current);
    opErrorTimer.current = setTimeout(() => setOpError(''), 3_000);
  }, []);
  const showOpMessage = useCallback((msg: string): void => show(msg, 'info'), [show]);
  const showOpError = useCallback((err: unknown): void => show(errText(err), 'err'), [show]);
  return { opError, opErrorTone, showOpError, showOpMessage };
}
