import { useState } from 'react';
import { msg } from '../i18n';
import { ModalField, ModalShell } from '../components/modal-shell';
import { Select } from '../components/controls';
import { BusyContent } from '../components/busy';
import type { Connection } from '../connection';
import type { ExternalSessionOpBody, ExternalSessionView } from '../connection-types';

/**
 * 「新建外部会话」弹窗（external-acp P4 T8）：Agents 页头入口打开——档案下拉
 * （externalAgentsList 行形，父级已拉缓存直传）+ 首条消息 textarea（可选，在场即随
 * open fire-and-forget 首轮）+ 会话选项折叠组（缺省收起；model/mode 两文本输入，
 * 非空才落 sessionOptions，空项落 null=wire 三键形「在场才落键」）。提交 →
 * conn.externalSessionOp {action:'open', specId, prompt?, sessionOptions?}：成功
 * onOpened(view)（善后=关弹窗+清单重拉+新行转录页聚焦，归父级），失败行内错误
 * （role=alert）+弹窗不关（已填表单保留可重试）。在途沿 loading-feedback 纪律：
 * 提交钮原地旋转+禁连点；backdropClose=false（编辑性弹窗误触不丢表单）。
 */

export function NewExternalSessionDialog({
  conn,
  sessionId,
  agents,
  onOpened,
  onCancel,
}: {
  readonly conn: Connection;
  readonly sessionId: string;
  /** 外置档案清单（父级 externalAgentsList 拉取缓存；入口门=非空，本件不再自拉） */
  readonly agents: ReadonlyArray<{ id: string; name: string; description?: string; command: string }>;
  /** open 成功（应答=openSession view）：父级关弹窗+extViews 重拉+按 key 开转录页 */
  readonly onOpened: (view: ExternalSessionView) => void;
  readonly onCancel: () => void;
}): JSX.Element {
  const [specId, setSpecId] = useState(agents[0]?.id ?? '');
  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState('');
  const [mode, setMode] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = (): void => {
    if (busy || specId === '') return;
    const m = model.trim();
    const md = mode.trim();
    const sessionOptions = m !== '' || md !== '' ? { model: m !== '' ? m : null, mode: md !== '' ? md : null } : undefined;
    const body: ExternalSessionOpBody = {
      action: 'open',
      specId,
      ...(prompt !== '' ? { prompt } : {}),
      ...(sessionOptions !== undefined ? { sessionOptions } : {}),
    };
    setBusy(true);
    setError('');
    void conn.externalSessionOp(sessionId, body)
      .then((view) => onOpened(view as ExternalSessionView))
      .catch((err: unknown) => {
        setBusy(false);
        setError(`${msg('tabs.externalSession.openFailed')}: ${err instanceof Error ? err.message : String(err)}`);
      });
  };
  return (
    <ModalShell title={msg('tabs.externalSession.newTitle')} onClose={onCancel} backdropClose={false}>
      <div className="ext-new-body">
        <ModalField label={msg('tabs.externalSession.profile')}>
          <Select
            ariaLabel="external profile"
            value={specId}
            options={agents.map((a) => ({ v: a.id, l: a.name }))}
            disabled={busy}
            noTip
            onChange={setSpecId}
          />
        </ModalField>
        <ModalField label={msg('tabs.externalSession.firstMessage')} hint={msg('tabs.externalSession.firstMessageHint')}>
          <textarea
            className="sx-setting-input"
            aria-label="first message"
            rows={3}
            value={prompt}
            disabled={busy}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </ModalField>
        <button
          type="button"
          className="sx-changes-act ext-adv-toggle"
          aria-label="session options"
          aria-expanded={advanced}
          data-tip={msg('tabs.externalSession.options')}
          onClick={() => setAdvanced((v) => !v)}
        >
          {msg('tabs.externalSession.options')}
        </button>
        {advanced && (
          <>
            <ModalField label={msg('common.field.model')}>
              <input
                className="sx-setting-input"
                aria-label="session model"
                value={model}
                disabled={busy}
                spellCheck={false}
                onChange={(e) => setModel(e.target.value)}
              />
            </ModalField>
            <ModalField label={msg('common.field.mode')}>
              <input
                className="sx-setting-input"
                aria-label="session mode"
                value={mode}
                disabled={busy}
                spellCheck={false}
                onChange={(e) => setMode(e.target.value)}
              />
            </ModalField>
          </>
        )}
        {error !== '' && <p className="dirpicker-error" role="alert">{error}</p>}
      </div>
      <footer className="dirpicker-foot ext-new-foot">
        <button type="button" disabled={busy} onClick={onCancel}>{msg('common.action.cancel')}</button>
        <button type="button" className="primary" disabled={busy || specId === ''} aria-busy={busy} aria-label="Open session" onClick={submit}>
          <BusyContent busy={busy}>{msg('schedule.action.openSession')}</BusyContent>
        </button>
      </footer>
    </ModalShell>
  );
}
