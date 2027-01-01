import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { normalizeMarkdownLinkPaths } from './md-link-paths';
import { buildMdComponents, renderMdCached } from './pages/chat/md-render';

describe('markdown Windows 路径链接保护', () => {
  const win = 'D:\\project\\bi-ariescheduler-internal\\.agents\\skills\\middleware-xalert\\references\\meegle-ops-story.md';
  const encodedWin = 'D:%5Cproject%5Cbi-ariescheduler-internal%5C.agents%5Cskills%5Cmiddleware-xalert%5Creferences%5Cmeegle-ops-story.md';

  it('内联链接/图片目标中的反斜杠编码为 %5C；代码围栏与行内代码不动', () => {
    expect(normalizeMarkdownLinkPaths(`[meegle-ops-story.md](${win})`)).toBe(`[meegle-ops-story.md](${encodedWin})`);
    expect(normalizeMarkdownLinkPaths(`![img](D:\\a\\.img\\x.png "title")`)).toContain('D:%5Ca%5C.img%5Cx.png "title"');
    const code = '```md\n[x](D:\\a\\.b)\n```';
    expect(normalizeMarkdownLinkPaths(code)).toBe(code);
    const inline = 'see `[x](D:\\a\\.b)` text';
    expect(normalizeMarkdownLinkPaths(inline)).toBe(inline);
    expect(normalizeMarkdownLinkPaths('[ref]: D:\\a\\.b')).toBe('[ref]: D:%5Ca%5C.b');
  });

  it('表格预览弹窗内点击文件链接：跳转文件并自动关闭弹窗', async () => {
    const onOpen = vi.fn();
    const md = `| 产物 |
| --- |
| [meegle-ops-story.md](${win}) |`;
    render(<>{renderMdCached(md, buildMdComponents(onOpen))}</>);
    fireEvent.click(screen.getByRole('button', { name: 'preview table' }));
    const dialog = await screen.findByRole('dialog', { name: 'Table preview' });
    const link = dialog.querySelector('.file-link') as HTMLElement;
    expect(link).not.toBeNull();
    fireEvent.click(link);
    expect(onOpen).toHaveBeenCalledWith(win);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('渲染管线还原完整 Windows 路径并可点击跳转', () => {
    const onOpen = vi.fn();
    const { container } = render(<>{renderMdCached(`[meegle-ops-story.md](${win})`, buildMdComponents(onOpen))}</>);
    const chip = container.querySelector('.file-link') as HTMLElement;
    expect(chip).not.toBeNull();
    expect(chip.getAttribute('data-tip')).toBe(win);
    fireEvent.click(chip);
    expect(onOpen).toHaveBeenCalledWith(win);
  });
});

describe('markdown 路径目标空格/括号归一（模型直写路径不外露原文）', () => {
  it('未编码空格与括号编码为 %20/%28/%29，title 保留；普通非路径链接不误伤', () => {
    expect(normalizeMarkdownLinkPaths('[报告](D:/My Project/a (1).md)')).toBe('[报告](D:/My%20Project/a%20%281%29.md)');
    expect(normalizeMarkdownLinkPaths('[报告](D:/My Project/a.md "标题")')).toBe('[报告](D:/My%20Project/a.md "标题")');
    expect(normalizeMarkdownLinkPaths('[目录](src/my dir/)')).toBe('[目录](src/my%20dir/)');
    expect(normalizeMarkdownLinkPaths('[x](hello world)')).toBe('[x](hello world)');
    expect(normalizeMarkdownLinkPaths('[x](https://example.com/a(b))')).toBe('[x](https://example.com/a(b))');
  });
  it('渲染为文件/目录芯片并还原完整路径点击', () => {
    const onOpen = vi.fn();
    const { container } = render(<>{renderMdCached('[报告](D:/My Project/a.md) 与 [目录](src/my dir/)', buildMdComponents(onOpen))}</>);
    const chips = [...container.querySelectorAll('.file-link')] as HTMLElement[];
    expect(chips.length).toBe(2);
    expect(chips[0]!.textContent).toBe('a.md');
    expect(chips[1]!.textContent).toBe('my dir');
    fireEvent.click(chips[0]!);
    fireEvent.click(chips[1]!);
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(['D:/My Project/a.md', 'src/my dir/']);
  });
});
