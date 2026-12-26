import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { Check, Copy } from 'lucide-react';
import { t } from '../../i18n';
import { useCopyFeedback } from '../../use-copy-feedback';
import { TipButton } from './RunFooter';
import { zoomScale } from '../../ui-zoom';
import { mintSnippetToken, refContentRegister } from './mention';

/**
 * 正文圈选悬浮动作条(「主对话正文与子智能体正文圈选后显示 添加到主对话/
 * 辅助对话」):容器内文本选区非空即浮出(fixed 锚选区矩形上方),双动作:
 * - 添加到当前会话:选中文本(截 2000 字)铸 ⟦正文片段⟧ token——原文入会话注册表(hover 预览
 *   与发送期 expandRefContents 的 body-snippet 围栏展开都从注册表取数),token 经全局 insert-ref
 *   落主对话 composer 折芯片(「正文也要 chip」;跨页签可达,子智能体转录页
 *   圈选也能送主对话);
 * - 辅助会话提问:onSideAsk 注入通道(宿主注入,缺席不渲染该钮)。
 * 显隐:mouseup 读选区(锚点须在容器内)/容器滚动即隐;Esc 显式关闭;document mousedown
 * 落容器外且不在条上即隐+selectionchange 坍缩/移出容器兜底——浮条悬在主区外时点击
 * 右栏/侧栏等其他面,旧实现(只听容器 mouseup)不消失(2026-12-22 用户实测)。
 * 条上 mousedown 保选区。横向夹持:条右沿越容器右缘即左移回主区(圈选贴右缘不再探进右栏)。
 */
export function SelActionsOverlay(props: {
  readonly containerRef: MutableRefObject<HTMLElement | null>;
  readonly enabled?: boolean;
  /** 插入钮文案（群聊复用裁定「添加到会话」）：缺省=主对话原「添加到主对话」 */
  readonly insertLabel?: string;
  readonly onInsert: (text: string, content?: string) => void;
  readonly onSideAsk?: (text: string, content?: string) => void;
}): JSX.Element | null {
  const { containerRef, enabled = true, insertLabel, onInsert, onSideAsk } = props;
  const [sel, setSel] = useState<{ top: number; left: number; text: string } | null>(null);
  /** 浮条根(横向夹持量测面;document 收口面的「不在条上」豁免判据) */
  const barRef = useRef<HTMLDivElement | null>(null);
  /** 选区复制回显（「添加到会话最右侧也增加一个复制按钮」）:项目既有
   *  TipButton+useCopyFeedback 单点（图标 Copy→Check,提示「复制/已复制」),正文纯复制出口 */
  const { status: copyStatus, copy: copySelection } = useCopyFeedback();
  useEffect(() => {
    const el = containerRef.current;
    if (enabled === false || el === null) {
      setSel(null);
      return;
    }
    const read = (): void => {
      const s = window.getSelection();
      const text = s?.toString() ?? '';
      if (s === null || s.isCollapsed || text.trim() === '') {
        setSel(null);
        return;
      }
      // 选区锚点须在本容器(其他面/输入框的圈选不接管)
      if (s.anchorNode === null || !el.contains(s.anchorNode)) {
        setSel(null);
        return;
      }
      const rect = s.getRangeAt(0).getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setSel(null);
        return;
      }
      // gBCR=视觉 px,fixed 条在 zoom 子树内样式 px=本地值——zoomScale 归一(Files 选区条同口径)
      const z = zoomScale();
      setSel({
        top: Math.max(8, rect.top / z - 40 / z),
        left: Math.max(8, rect.left / z),
        text: text.trim().slice(0, 2000),
      });
    };
    const onMouseUp = (): void => { window.setTimeout(read, 0); };
    const onHide = (): void => setSel(null);
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setSel(null);
    };
    el.addEventListener('mouseup', onMouseUp);
    el.addEventListener('scroll', onHide, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      el.removeEventListener('mouseup', onMouseUp);
      el.removeEventListener('scroll', onHide);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [enabled, containerRef]);
  useEffect(() => {
    const el = containerRef.current;
    if (enabled === false || el === null) return;
    // 收口二(2026-12-22 用户实测「浮条超出主对话区域后,点击其他地方不消失」):
    // ①document mousedown 落容器外且不在条上即隐——点击右栏/侧栏不触发容器 mouseup,
    //   选区虽坍缩但旧实现无监听面;②selectionchange 坍缩/锚点移出容器兜底(键选/程序改选)。
    // 条上 mousedown 照旧 preventDefault 保选区,不在收口面(按钮 onClick 先于卸载成立)
    const onDocDown = (e: MouseEvent): void => {
      if (e.target instanceof Element && !el.contains(e.target) && barRef.current?.contains(e.target) !== true) setSel(null);
    };
    const onSelChange = (): void => {
      const s = window.getSelection();
      if (s === null || s.isCollapsed) setSel(null);
      else if (s.anchorNode !== null && !el.contains(s.anchorNode)) setSel(null);
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('selectionchange', onSelChange);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('selectionchange', onSelChange);
    };
  }, [enabled, containerRef]);
  // 横向夹持:条右沿越容器右缘即左移回主区(圈选贴主区右缘不再探进右栏;gBCR 视觉 px→
  // 本地 px /zoomScale,ui-zoom 契约)。当拍渲染后量测修正(条宽随文案/语言变,不估算);
  // 常规圈选零位移,已夹持位不回弹(overflow<=0 不写)
  useLayoutEffect(() => {
    const bar = barRef.current;
    const el = containerRef.current;
    if (bar === null || el === null || sel === null) return;
    const br = bar.getBoundingClientRect();
    const overflow = br.right - el.getBoundingClientRect().right;
    if (overflow > 0) {
      const z = zoomScale();
      bar.style.left = `${Math.max(8, (br.left - overflow - 8) / z)}px`;
    }
  }, [sel, containerRef]);
  if (sel === null) return null;
  return (
    <div
      ref={barRef}
      className="files-selbar sel-actions-float"
      style={{ position: 'fixed', top: sel.top, left: sel.left }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        onClick={() => {
          // 正文圈选芯片化:token 走 {text} 通道落 composer 即折芯片,注册表
          // 记账(refContentRegister=写穿 sessionStorage,重载表单恢复 token 后仍可展开)
          // 后 hover/展开全链兜底(账本通道 ref 是终端选取专用,这里无需)
          const token = mintSnippetToken('body');
          refContentRegister(token, sel.text);
          // 串扰根修:全文随 token 同路(主对话私有账本收),不再单靠全局注册表兜底
          onInsert(token, sel.text);
          setSel(null);
        }}
      >
        {insertLabel ?? t('Add to main chat', '添加到主对话')}
      </button>
      {onSideAsk !== undefined && (
        <button
          type="button"
          onClick={() => {
            // 「添加到辅助会话也要 chip 包裹」:与添加到主对话同构——铸 token
            // +注册表记账,onSideAsk 收 token 文本(落辅助草稿/侧 composer 即折芯片)
            const token = mintSnippetToken('body');
            refContentRegister(token, sel.text);
            // 串扰根修:内容随 token 同路(onSideAsk 二参)——辅助面私有账本收,
            // 不再单靠全局注册表兜底(键跨会话共享会取到别会话同键内容)
            onSideAsk(token, sel.text);
            setSel(null);
          }}
        >
          {t('Ask in side chat', '辅助会话提问')}
        </button>
      )}
      {/* 「复制/已复制 提示不用显示,显示成 √ 就可以」:无 tooltip,
          仅图标 Copy→Check 作回执 */}
      <TipButton
        className="files-selbar-copy"
        label="copy selection"
        tip=""
        icon={copyStatus === 'ok' ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
        onClick={() => copySelection(sel.text)}
      />
    </div>
  );
}
