import type { Dispatch, SetStateAction } from 'react';
import { memo, useCallback, useRef } from 'react';
import type { ChatEntry, ChatState } from '../../chat-reducer';
import { t } from '../../i18n';
import { MessageList } from './MessageList';
import type { MessageListProps } from './MessageList';
import { SelActionsOverlay } from './SelActionsOverlay';
import type { ChatProps } from './chat-types';

/** G7 write 展开的 diff 寻址键:条目 callId 直取(无 callId 面 undefined——不拉 diff,恒单列现内容)。
 *  4A-6 模块级单点:组件内联箭头每渲染换新引用,击穿 ToolEntryView/UnitView memo 判等面 */
function callIdOf(entry: ChatEntry): string | undefined {
  const cid = entry.callId;
  return cid !== undefined && cid.length > 0 ? cid : undefined;
}

/**
 * 转录区(Chat 外提,D62 批I):更早历史提示条(失败重试/加载中)+ 记忆/学习技能回显点击委托
 * (「点击打开侧栏对应页签」——notice 行 data-notice-tag/ref 由 EntryViews
 * 落 DOM,此处统一接管开页签+定位)+ 圈选操作浮层+消息流。MessageList 装配面整体平移,
 * callIdOf/onOpenTodos 两个内联适配器内化为本件局部(diff 寻址键/待办定位上抛)。
 */
/** 输入卡顿根修:转录区按数据面 memo——输入框逐字 setInput 会重渲整个 Chat,
 *  旧路径连带转录/悬浮层全量 reconciliation(千条模型下打字即卡、CPU 高)。回调面按仓内契约
 *  恒稳(稳定化包装),比较器只认数据/形态键;回调语义变化必伴随 entries/hiddenKeys 等数据
 *  变化(会话切换/折叠/重播),不会漏渲。内部 state(虚拟窗口区间/高度)重渲不受此影响 */
export const ChatTranscript = memo(function ChatTranscript(props: Omit<MessageListProps, 'callIdOf' | 'onOpenTodos'> & {
  history: ChatState['history'];
  setChat: Dispatch<SetStateAction<ChatState>>;
  onOpenMemory: ChatProps['onOpenMemory'];
  onOpenLearned: ChatProps['onOpenLearned'];
  onOpenTab: ChatProps['onOpenTab'];
  onTodoLocate: ChatProps['onTodoLocate'];
  onSideAsk: ChatProps['onSideAsk'];
}): JSX.Element {
  const { history, setChat, onOpenMemory, onOpenLearned, onOpenTab, onTodoLocate, onSideAsk, entries, ...list } = props;
  /** 4A-6 待办定位稳定化:待办行点击适配器经 ref 取最新宿主回调,零依赖 useCallback 恒稳——
   *  内联箭头每渲染换新引用,流式逐帧击穿 ToolEntryView memo(千条会话逐帧全量重渲) */
  const todoHandlersRef = useRef({ onOpenTab, onTodoLocate });
  todoHandlersRef.current = { onOpenTab, onTodoLocate };
  const onOpenTodosStable = useCallback((todos: Parameters<NonNullable<MessageListProps['onOpenTodos']>>[0], title?: string) => {
    todoHandlersRef.current.onOpenTab?.('tasks');
    todoHandlersRef.current.onTodoLocate?.(todos, title);
  }, []);
  return (
    <>
      {history !== undefined && !history.complete && (

        <div className="chat-history-tip" role="status">

          {history.failed === true ? (

            <button

              type="button"

              className="chat-history-retry"

              onClick={() => setChat((c) => (c.history ? { ...c, history: { ...c.history, failed: false } } : c))}

            >

              {t('Older history failed to load — click to retry', '更早的会话加载失败——点击重试')}

            </button>

          ) : (

            t('Loading earlier history...', '正在加载更早的会话...')

          )}

        </div>

      )}
      {/* 记忆/学习技能回显点击委托(「点击打开侧栏对应页签」):notice 行
          data-notice-tag/ref 由 EntryViews 落 DOM,此处统一接管开页签+定位 */}
      <div
        style={{ display: 'contents' }}
        onClick={(e) => {
          const el = (e.target as HTMLElement).closest('[data-notice-tag]');
          if (el === null) return;
          const tag = el.getAttribute('data-notice-tag');
          const ref = el.getAttribute('data-notice-ref') ?? '';
          if (tag === 'memory') onOpenMemory?.(ref);
          if (tag === 'skills') onOpenLearned?.(ref !== '' ? ref : undefined);
        }}
      >
      <SelActionsOverlay
        containerRef={props.chatScrollRef}
        onInsert={(text, content) =>
          // 串扰根修:kind:'ref' 通道(token+content 同投)——主对话私有账本收,
          // 规范化改名后 hover/展开不落全局注册表兜底(键跨会话共享会取到别会话同键内容)
          window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { kind: 'ref', token: text, content, target: 'main' } }))
        }
        onSideAsk={(text, content) => {
          // P5:辅助会话内圈选「辅助会话提问」=插入当前侧 composer(不另开新辅助);
          // 主对话语境=走 onSideAsk 开辅助草稿(App 路由)。
          // 串扰根修:辅助语境广播改 kind:'ref' 通道(token+content 同投,接收面写私有
          // 账本);纯 text 广播只落文字不落账=规范化改名后 hover 落全局兜底取到别会话同键内容
          if (props.sideChat === true) {
            // sideId 作用域(「A 会话截取,B 会话也多一枚」):广播只投本会话
            window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { kind: 'ref', token: text, content, target: 'side', sideId: props.sessionId } }));
            return;
          }
          onSideAsk?.(text, content);
        }}
      />
      <MessageList
        {...list}
        entries={entries}
        callIdOf={callIdOf}
        onOpenTodos={onOpenTodosStable}
      />
      </div>
    </>
  );
}, (a, b) =>
    a.entries === b.entries
    && a.journalId === b.journalId
    && a.onSubmitPlain === b.onSubmitPlain
    && a.history === b.history
    && a.hiddenKeys === b.hiddenKeys
    && a.collapsedRuns === b.collapsedRuns
    && a.runFooterByEntry === b.runFooterByEntry
    && a.structureVersion === b.structureVersion
    && a.seedGen === b.seedGen
    && a.active === b.active
    && a.running === b.running
    && a.liveSteps === b.liveSteps
    && a.liveTokens === b.liveTokens
    && a.retry === b.retry
    && a.sideChat === b.sideChat
    && a.sunxName === b.sunxName
    && a.channelChat === b.channelChat
    && a.channelPlatform === b.channelPlatform
    && a.initialRenderWindow === b.initialRenderWindow
    && a.restoreAnchor === b.restoreAnchor
    && a.heightScope === b.heightScope
    && a.revealRequest === b.revealRequest
    && a.onRevealDone === b.onRevealDone
);
