import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Files } from './Files';
import type { Connection } from '../connection';

const connOf = (): Connection =>
  ({
    readFile: vi.fn((_: string, p: string) => Promise.resolve({ path: p, type: 'file', content: 'x' })),
  }) as unknown as Connection;

/** 文件顶部面包屑目录段可点：尾斜杠交给 onOpenFile → App openFileTab → openDirectoryPath
 *  （在册项目左树定位展开 / 区外按选中外部方式打开）。 */
describe('Files 面包屑文件夹点击', () => {
  it('工作区内：工作区名/各级目录段传带尾分隔符的目录路径，文件末段不可点', async () => {
    const onOpenFile = vi.fn();
    render(
      <Files
        conn={connOf()}
        sessionId="s1"
        initialPath={'D:\\ws\\demo\\src\\main.java'}
        root={'D:\\ws\\demo'}
        onOpenFile={onOpenFile}
      />,
    );
    const src = await screen.findByRole('button', { name: 'Open folder src' });
    fireEvent.click(src);
    expect(onOpenFile).toHaveBeenLastCalledWith('D:\\ws\\demo\\src\\');
    fireEvent.click(screen.getByRole('button', { name: 'Open folder demo' }));
    expect(onOpenFile).toHaveBeenLastCalledWith('D:\\ws\\demo\\');
    expect(screen.queryByRole('button', { name: /Open folder.*main\.java/ })).toBeNull();
  });

  it('工作区外：绝对路径各级目录段照常可点（盘符段补根分隔符）', async () => {
    const onOpenFile = vi.fn();
    render(
      <Files
        conn={connOf()}
        sessionId="s1"
        initialPath="C:/other/x.ts"
        root={'D:\\ws\\demo'}
        onOpenFile={onOpenFile}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder other' }));
    expect(onOpenFile).toHaveBeenLastCalledWith('C:/other/');
    fireEvent.click(screen.getByRole('button', { name: 'Open folder C:' }));
    expect(onOpenFile).toHaveBeenLastCalledWith('C:/');
  });
});
