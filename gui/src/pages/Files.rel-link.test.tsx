import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { Files, resolveHref } from './Files';
import type { Connection } from '../connection';

/** 2026-12-09 用户实测「md 文件里的相对路径不能跳转」回归钉：md 预览内相对 href 必须相对
 *  **本文件所在目录**解析（标准 Markdown 语义），不是工作区根。旧实现目录截取在未归一化串上
 *  lastIndexOf('/')，Windows 反斜杠绝对路径恒 -1 → dir 截空 → 相对 href 被当根相对路径打开
 *  （项目根下不存在=404），跳转静默落空。 */
describe('resolveHref：md 相对链接相对本文件目录解析', () => {
  it('Windows 反斜杠绝对路径 + 子目录相对 href（本次报障形态）', () => {
    expect(resolveHref('D:\\proj\\.agents\\skills\\mw-xalert\\SKILL.md', 'references/middleware-template.md')).toBe(
      'D:/proj/.agents/skills/mw-xalert/references/middleware-template.md',
    );
  });

  it('正斜杠路径、./ 与 ../ 爬层、根级文件、绝对 href 原样', () => {
    expect(resolveHref('D:/proj/docs/guide.md', './spec.md')).toBe('D:/proj/docs/spec.md');
    expect(resolveHref('D:/proj/docs/sub/guide.md', '../shared/a.md')).toBe('D:/proj/docs/shared/a.md');
    expect(resolveHref('D:/proj/docs/sub/guide.md', '../../README.md')).toBe('D:/proj/README.md');
    expect(resolveHref('SKILL.md', 'references/x.md')).toBe('references/x.md');
    expect(resolveHref('D:/proj/a.md', 'D:/other/b.md')).toBe('D:/other/b.md');
    expect(resolveHref('D:/proj/a.md', '/etc/b.md')).toBe('/etc/b.md');
  });

  it('预览内点击相对链接：onOpenFile 收到本文件目录解析后的绝对路径', async () => {
    const onOpenFile = vi.fn();
    const md = '框架见 [middleware-template.md](references/middleware-template.md) 与 [上层](../README.md)。';
    const { findByRole } = render(
      <Files
        conn={
          {
            readFile: (_sid: string, p: string) => Promise.resolve({ path: p, type: 'file' as const, content: md }),
          } as unknown as Connection
        }
        sessionId="s1"
        initialPath="D:\\proj\\.agents\\skills\\mw-xalert\\SKILL.md"
        onOpenFile={onOpenFile}
      />,
    );
    // 切到 md 预览态（默认源码视图，链接芯片只在预览渲染）
    fireEvent.click(await findByRole('button', { name: 'preview markdown' }));
    const chip = await waitFor(() => {
      const el = document.querySelector('.files-md .file-link');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    fireEvent.click(chip);
    await waitFor(() => expect(onOpenFile).toHaveBeenCalledWith('D:/proj/.agents/skills/mw-xalert/references/middleware-template.md'));
  });
});
