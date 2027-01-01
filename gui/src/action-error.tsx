import { useCallback, useState } from 'react';
import { msg } from './i18n';
import { errText } from './ui-util';
import { ModalShell } from './components/modal-shell';
import { useCopyFeedback } from './use-copy-feedback';
import { openResolveInChat } from './settings/create-in-chat-bus';
import type { CreatorTarget } from './settings/create-in-chat';

/**
 * 设置页「主动报错」统一弹窗单点：用户主动操作失败（测试连接/测试模型/语音探测/初始化/新建远程
 * 主机/保存/开关等）不再走 toast 或行内横幅，而是弹窗显示报错原文 + 两个动作：
 * ①在会话中解决——退设置回欢迎页，预填「对应创作者技能 token + 报错原文 + 排查/解决说明」；
 * ②复制报错——把报错原文写入剪贴板。
 * 被动报错（读面装载失败、后台连接状态、配置告警）仍走各自既有行内横幅/状态点；info 成功提示仍
 * 走 toast。target 缺席（无对应创作者技能的页面）只展示复制按钮。
 */
export interface ActionErrorController {
  /** 弹窗显示报错原文（已格式化的错误文本） */
  readonly showActionError: (message: string) => void;
  /** 弹窗显示 errText(err) 归一化原文 */
  readonly showActionErrorFrom: (err: unknown) => void;
  /** 由消费面渲染的弹窗节点（null=未触发） */
  readonly actionErrorDialog: JSX.Element | null;
}

export function useActionError(target?: CreatorTarget): ActionErrorController {
  const [message, setMessage] = useState<string | null>(null);
  const showActionError = useCallback((text: string): void => setMessage(text), []);
  const showActionErrorFrom = useCallback((err: unknown): void => setMessage(errText(err)), []);
  const close = useCallback((): void => setMessage(null), []);
  const actionErrorDialog =
    message === null ? null : <ActionErrorDialog message={message} target={target} onClose={close} />;
  return { showActionError, showActionErrorFrom, actionErrorDialog };
}

function ActionErrorDialog({ message, target, onClose }: { readonly message: string; readonly target?: CreatorTarget; readonly onClose: () => void }): JSX.Element {
  const { status, copy } = useCopyFeedback();
  return (
    <ModalShell title={msg('app.actionError.title')} onClose={onClose} modifier="sx-action-error-dialog" portal>
      <div className="sx-action-error-body">
        <pre className="sx-action-error-text" role="alert">
          {message}
        </pre>
        <div className="sx-action-error-actions">
          {/* 复制在左、在会话中解决（主按钮）在右；「复制报错/已复制」两文案叠格占位，
              切换时按钮宽度不变（长文案定宽，非当前文案隐身但保留占位） */}
          <button type="button" className="sx-action-error-copy" onClick={() => copy(message)}>
            <span className="sx-action-error-copy-labels">
              <span className={status === 'ok' ? 'is-off' : undefined} aria-hidden={status === 'ok'}>
                {msg('app.actionError.copy')}
              </span>
              <span className={status === 'ok' ? undefined : 'is-off'} aria-hidden={status !== 'ok'}>
                {msg('common.status.copied')}
              </span>
            </span>
          </button>
          {target !== undefined && (
            <button
              type="button"
              className="primary"
              onClick={() => {
                onClose();
                openResolveInChat(target, message);
              }}
            >
              {msg('app.actionError.resolveInChat')}
            </button>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
