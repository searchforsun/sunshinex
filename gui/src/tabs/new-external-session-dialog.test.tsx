import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NewExternalSessionDialog } from './new-external-session-dialog';
import type { Connection } from '../connection';
import type { ExternalSessionOpBody, ExternalSessionView } from '../connection-types';

/** 「新建外部会话」弹窗（external-acp P4 T8）：档案下拉（externalAgentsList 行形）+ 首条消息
 *  textarea + 会话选项折叠组（缺省收起——model/mode 两输入）；提交 → conn.externalSessionOp
 *  {action:'open', specId, prompt?, sessionOptions?}，成功 onOpened(view)（父级关弹窗+清单重拉+
 *  转录页聚焦），失败行内错误+弹窗不关（已填表单保留）。在途沿 loading-feedback 纪律：
 *  提交钮原地旋转+禁连点。 */

const AGENTS = [
  { id: 'dsh', name: 'DeepSeek', description: 'd1', command: 'dsh' },
  { id: 'codex', name: 'Codex', command: 'codex' },
];

const viewOf = (key: string): ExternalSessionView => ({
  key,
  specId: 'dsh',
  state: 'ready',
  approval: 'ask',
  catalog: { configOptions: [], commands: [] },
  capabilities: { loadSession: false, sessionCapabilities: {}, promptCapabilities: {} },
  startedAt: 1,
  lastActivityAt: 1,
  pinned: false,
});

const connStub = () => {
  const externalSessionOp = vi.fn((_sid: string, _body: ExternalSessionOpBody) => Promise.resolve<unknown>(viewOf('ext-dsh-1')));
  return { conn: { externalSessionOp } as unknown as Connection, externalSessionOp };
};

const mounted = (externalSessionOp = connStub().externalSessionOp, onOpened = vi.fn()) => {
  const conn = { externalSessionOp } as unknown as Connection;
  render(<NewExternalSessionDialog conn={conn} sessionId="s1" agents={AGENTS} onOpened={onOpened} onCancel={vi.fn()} />);
  return { externalSessionOp, onOpened };
};

const btn = (name: string): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement;

const submit = (): void => { fireEvent.click(btn('Open session')); };

describe('NewExternalSessionDialog', () => {
  it('档案下拉列出全部外置条目，缺省选首项', async () => {
    mounted();
    fireEvent.click(btn('external profile'));
    expect(screen.getByRole('option', { name: 'DeepSeek' })).not.toBeNull();
    expect(screen.getByRole('option', { name: 'Codex' })).not.toBeNull();
    // 首项缺省:选中标 ✓ 在 DeepSeek 行
    expect(screen.getByRole('option', { name: 'DeepSeek' }).getAttribute('aria-selected')).toBe('true');
  });

  it('提交 → op {action:open, specId, prompt} 精确体（空选项不携 sessionOptions）→ 成功 onOpened(view)', async () => {
    const { externalSessionOp, onOpened } = mounted();
    fireEvent.change(screen.getByRole('textbox', { name: 'first message' }), { target: { value: 'hello there' } });
    submit();
    await waitFor(() =>
      expect(externalSessionOp).toHaveBeenCalledWith('s1', { action: 'open', specId: 'dsh', prompt: 'hello there' }),
    );
    expect(JSON.stringify(externalSessionOp.mock.calls[0]?.[1])).not.contains('sessionOptions');
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith(viewOf('ext-dsh-1')));
  });

  it('切档案下拉 → specId 随选中落体', async () => {
    const { externalSessionOp } = mounted();
    fireEvent.click(btn('external profile'));
    fireEvent.click(screen.getByRole('option', { name: 'Codex' }));
    submit();
    await waitFor(() =>
      expect(externalSessionOp).toHaveBeenCalledWith('s1', { action: 'open', specId: 'codex' }),
    );
  });

  it('会话选项展开 → model/mode 输入在 → 提交体携 sessionOptions；收起时不携', async () => {
    const { externalSessionOp } = mounted();
    // 缺省收起:输入不在场
    expect(screen.queryByRole('textbox', { name: 'session model' })).toBeNull();
    fireEvent.click(btn('session options'));
    fireEvent.change(screen.getByRole('textbox', { name: 'session model' }), { target: { value: 'g-5' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'session mode' }), { target: { value: 'code' } });
    submit();
    await waitFor(() =>
      expect(externalSessionOp).toHaveBeenCalledWith('s1', {
        action: 'open',
        specId: 'dsh',
        sessionOptions: { model: 'g-5', mode: 'code' },
      }),
    );
  });

  it('仅填 model → sessionOptions mode 落 null（wire 三键形）；首条消息空 → 不携 prompt 键', async () => {
    const { externalSessionOp } = mounted();
    fireEvent.click(btn('session options'));
    fireEvent.change(screen.getByRole('textbox', { name: 'session model' }), { target: { value: 'g-5' } });
    submit();
    await waitFor(() =>
      expect(externalSessionOp).toHaveBeenCalledWith('s1', {
        action: 'open',
        specId: 'dsh',
        sessionOptions: { model: 'g-5', mode: null },
      }),
    );
  });

  it('在途:提交禁用+aria-busy+连点零重复;成功后 onOpened 恰一次', async () => {
    let resolveOp: (() => void) | undefined;
    const externalSessionOp = vi.fn(
      (_sid: string, _body: ExternalSessionOpBody) =>
        new Promise<ExternalSessionView>((resolve) => { resolveOp = () => resolve(viewOf('ext-dsh-1')); }),
    );
    const { onOpened } = mounted(externalSessionOp);
    fireEvent.change(screen.getByRole('textbox', { name: 'first message' }), { target: { value: 'hi' } });
    submit();
    await waitFor(() => expect(externalSessionOp).toHaveBeenCalledTimes(1));
    expect(btn('Open session').disabled).toBe(true);
    expect(btn('Open session').getAttribute('aria-busy')).toBe('true');
    submit();
    expect(externalSessionOp).toHaveBeenCalledTimes(1);
    await act(async () => { resolveOp?.(); });
    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
  });

  it('失败:行内错误示出（role=alert）+弹窗不关+表单保留可重试', async () => {
    const externalSessionOp = vi.fn((_sid: string, _body: ExternalSessionOpBody) =>
      Promise.reject(new Error('endpoint dead')));
    mounted(externalSessionOp);
    fireEvent.change(screen.getByRole('textbox', { name: 'first message' }), { target: { value: 'hi' } });
    submit();
    await waitFor(() => expect(screen.getByRole('alert').textContent).contains('endpoint dead'));
    // 弹窗不关:首条消息值保留、提交钮复位可再击
    expect((screen.getByRole('textbox', { name: 'first message' }) as HTMLTextAreaElement).value).toBe('hi');
    await waitFor(() => expect(btn('Open session').disabled).toBe(false));
  });
});
