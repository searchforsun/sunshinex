import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ExpandableTextarea } from './expandable-textarea';
import { ModalShell } from './modal-shell';
import { setLanguage } from '../i18n';

describe('ExpandableTextarea 大文本域弹窗编辑/预览', () => {
  beforeEach(() => setLanguage('en'));

  it('行内右上角展开钮 → 加宽弹窗：编辑回写与 Markdown 预览切换、退出关闭', () => {
    const onChange = vi.fn();
    const Harness = (): JSX.Element => {
      const [v, setV] = useState('# Title');
      return (
        <ExpandableTextarea
          value={v}
          onChange={(next) => {
            onChange(next);
            setV(next);
          }}
          ariaLabel="agent body"
          modalTitle="Instructions"
          placeholder="Write roles"
        />
      );
    };
    render(<Harness />);
    const inline = screen.getByLabelText('agent body') as HTMLTextAreaElement;
    expect(inline.value).toBe('# Title');
    const expand = screen.getByRole('button', { name: 'Expand Instructions' });
    expect(expand.className).toContain('sx-expandable-btn');

    fireEvent.click(expand);
    const dialog = screen.getByRole('dialog', { name: 'Instructions' });
    const editor = within(dialog).getByLabelText('Instructions editor') as HTMLTextAreaElement;
    expect(editor.value).toBe('# Title');
    fireEvent.change(editor, { target: { value: '# Title\n\n**bold**' } });
    expect(onChange).toHaveBeenLastCalledWith('# Title\n\n**bold**');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Markdown preview' }));
    expect(within(dialog).getByRole('heading', { level: 1, name: 'Title' })).toBeDefined();
    expect(within(dialog).getByText('bold').tagName).toBe('STRONG');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
    expect(within(dialog).getByLabelText('Instructions editor')).toBeDefined();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Instructions' })).toBeNull();
    expect((screen.getByLabelText('agent body') as HTMLTextAreaElement).value).toBe('# Title\n\n**bold**');
  });

  it('嵌套在父弹窗内：Esc 只关闭最上层预览弹窗，父弹窗不连坐关闭', () => {
    const onParentClose = vi.fn();
    render(
      <ModalShell title="Parent" onClose={onParentClose}>
        <ExpandableTextarea value="text" onChange={vi.fn()} ariaLabel="team body" modalTitle="Charter" />
      </ModalShell>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand Charter' }));
    expect(screen.getByRole('dialog', { name: 'Charter' })).toBeDefined();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Charter' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Parent' })).toBeDefined();
    expect(onParentClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onParentClose).toHaveBeenCalledTimes(1);
  });

  it('弹窗头部编辑图标前有复制按钮：复制当前正文并回显已复制', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<ExpandableTextarea value="charter body" onChange={vi.fn()} ariaLabel="品性" modalTitle="品性" />);
    fireEvent.click(screen.getByRole('button', { name: 'Expand 品性' }));
    const dialog = screen.getByRole('dialog', { name: '品性' });
    const copyBtn = within(dialog).getByRole('button', { name: 'Copy' });
    const editBtn = within(dialog).getByRole('button', { name: 'Edit' });
    expect(copyBtn.compareDocumentPosition(editBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // 复制在编辑前面
    fireEvent.click(copyBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('charter body'));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Copied' })).toBeDefined());
  });

  it('空内容预览显示占位；disabled 时展开钮不可用', () => {
    const { rerender } = render(<ExpandableTextarea value="" onChange={vi.fn()} ariaLabel="品性" modalTitle="品性" disabled />);
    expect((screen.getByRole('button', { name: 'Expand 品性' }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<ExpandableTextarea value="" onChange={vi.fn()} ariaLabel="品性" modalTitle="品性" />);
    fireEvent.click(screen.getByRole('button', { name: 'Expand 品性' }));
    const dialog = screen.getByRole('dialog', { name: '品性' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Markdown preview' }));
    expect(within(dialog).getByText('Nothing to preview')).toBeDefined();
  });

  it('悬浮展开钮只留图标：不铺底层背景框/边线/阴影（四处共用单点）', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'app.css'), 'utf8');
    const base = /\.sx-expandable-btn \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(base).toContain('background: transparent');
    expect(base).toContain('border: none');
    expect(base).not.toContain('box-shadow');
    const hover = /\.sx-expandable-btn:hover:not\(:disabled\) \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(hover).not.toContain('background');
  });
});
