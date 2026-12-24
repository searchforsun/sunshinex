import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ComposerCard } from './ComposerCard';

function renderCard(opts: { highlight?: React.ReactNode; onCompositionRange?: (r: { start: number; end: number } | null) => void }) {
  render(
    <ComposerCard
      label="test input"
      value=""
      placeholder=""
      onChange={() => {}}
      onKeyDown={() => {}}
      highlight={opts.highlight}
      onCompositionRange={opts.onCompositionRange}
    />,
  );
  return screen.getByLabelText('test input') as HTMLTextAreaElement;
}

describe('ComposerCard 组字范围上抛', () => {
  it('无高亮层(纯文本)时组字开始/更新不上抛,仅结束归零一次', () => {
    const onRange = vi.fn();
    const ta = renderCard({ highlight: undefined, onCompositionRange: onRange });
    fireEvent.compositionStart(ta);
    fireEvent.compositionUpdate(ta, { data: 'ni' });
    expect(onRange).not.toHaveBeenCalled();
    fireEvent.compositionEnd(ta, { data: '你' });
    expect(onRange).toHaveBeenCalledTimes(1);
    expect(onRange).toHaveBeenCalledWith(null);
  });

  it('有高亮层时组字开始/更新/结束全拍上抛', () => {
    const onRange = vi.fn();
    const ta = renderCard({ highlight: <span>hl</span>, onCompositionRange: onRange });
    fireEvent.compositionStart(ta);
    expect(onRange).toHaveBeenLastCalledWith({ start: 0, end: 0 });
    fireEvent.compositionUpdate(ta, { data: 'ni' });
    expect(onRange).toHaveBeenLastCalledWith({ start: 0, end: 2 });
    fireEvent.compositionEnd(ta, { data: '你' });
    expect(onRange).toHaveBeenLastCalledWith(null);
  });
});
