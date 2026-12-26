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
    // 切到 md 预览态（默认源码视图，链接芯片只在预览渲染;2026-12-22 预览切换收进 ⋯ 菜单）
    fireEvent.click(await findByRole('button', { name: 'path actions' }));
    fireEvent.click(await findByRole('menuitem', { name: 'Preview' }));
    const chip = await waitFor(() => {
      const el = document.querySelector('.files-md .file-link');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    fireEvent.click(chip);
    await waitFor(() => expect(onOpenFile).toHaveBeenCalledWith('D:/proj/.agents/skills/mw-xalert/references/middleware-template.md'));
  });
});

/** 2026-12-09 用户实测「从目录树还是无法打开文件,是不是有 ssh 前缀」回归钉:树开签产物是
 *  `ssh://<hostId>/<远端绝对路径>` 形态(joinWsPath 随 root 拼装),直发 daemon 会被远端分支
 *  remoteJoin 当相对段拼穿(ssh: 成一个段)→404。readFileOf 入口须 remoteAbsOf 剥成远端绝对
 *  `/root/gitproj/a.py` 再读;正文相对链接(two)不受影响,一并钉住。 */
describe('readFileOf:远程 ssh:// 树开签形态剥前缀直读', () => {
  it('initialPath=ssh://host/root/gitproj/a.py → readFile 收到 /root/gitproj/a.py', async () => {
    const readFile = vi.fn((_sid: string, p: string) =>
      p.startsWith('/')
        ? Promise.resolve({ path: p, type: 'file' as const, content: 'print(1)\n' })
        : Promise.reject(Object.assign(new Error('not found'), { status: 404 })),
    );
    render(
      <Files
        conn={{ readFile } as unknown as Connection}
        sessionId="s1"
        initialPath="ssh://host_5c0aaa23/root/gitproj/tests/test_utils.py"
        root="ssh://host_5c0aaa23/root/gitproj"
      />,
    );
    await waitFor(() => expect(readFile).toHaveBeenCalledWith('s1', '/root/gitproj/tests/test_utils.py'));
  });

  it('正文相对链接形态照旧直读(回归不劣化)', async () => {
    const readFile = vi.fn((_sid: string, p: string) =>
      p === 'tests/test_utils.py'
        ? Promise.resolve({ path: 'tests/test_utils.py', type: 'file' as const, content: 'print(1)\n' })
        : Promise.reject(Object.assign(new Error('not found'), { status: 404 })),
    );
    render(
      <Files
        conn={{ readFile } as unknown as Connection}
        sessionId="s1"
        initialPath="tests/test_utils.py"
        root="ssh://host_5c0aaa23/root/gitproj"
      />,
    );
    await waitFor(() => expect(readFile).toHaveBeenCalledWith('s1', 'tests/test_utils.py'));
  });
});


/** 2026-12-09 用户裁定「正文中的绝对路径...本地和远程都能打开」回归钉:远程会话读面形状判机——
 *  盘符/UNC=宿主机绝对路径直走 appFile 本机读(远端 remoteJoin 会拼穿);POSIX 先会话设备(远端
 *  sftp)404 落本机回退;远端命中不回退(会话设备优先,零回归锚)。 */
describe('readFileOf:远程会话设备形状判机', () => {
  it('盘符形态 → 直走 appFile 本机读(不走会话远程臂)', async () => {
    const readFile = vi.fn();
    const appFile = vi.fn((_root: string, p: string) =>
      Promise.resolve({ path: p, type: 'file' as const, content: 'local data' }),
    );
    render(
      <Files
        conn={{ readFile, appFile } as unknown as Connection}
        sessionId="s1"
        initialPath="D:/sunshinex/projects/x/data/sessions/sess_1.transcript.md"
        root="ssh://h1/root/gitproj"
      />,
    );
    await waitFor(() => expect(appFile).toHaveBeenCalledWith('', 'D:/sunshinex/projects/x/data/sessions/sess_1.transcript.md'));
    expect(readFile).not.toHaveBeenCalled();
  });

  it('POSIX 形态先会话设备,404 落 appFile 本机回退', async () => {
    const readFile = vi.fn((_sid: string) =>
      Promise.reject(Object.assign(new Error('not found -> 404'), { status: 404 })),
    );
    const appFile = vi.fn((_root: string, p: string) =>
      Promise.resolve({ path: p, type: 'file' as const, content: 'local posix data' }),
    );
    render(
      <Files
        conn={{ readFile, appFile } as unknown as Connection}
        sessionId="s1"
        initialPath="/home/u/proj/README.md"
        root="ssh://h1/root/gitproj"
      />,
    );
    await waitFor(() => expect(appFile).toHaveBeenCalledWith('', '/home/u/proj/README.md'));
    expect(readFile).toHaveBeenCalledWith('s1', '/home/u/proj/README.md');
  });

  it('POSIX 形态远端命中不回退(会话设备优先零回归)', async () => {
    const readFile = vi.fn((_sid: string, p: string) =>
      Promise.resolve({ path: p, type: 'file' as const, content: 'remote data' }),
    );
    const appFile = vi.fn();
    render(
      <Files
        conn={{ readFile, appFile } as unknown as Connection}
        sessionId="s1"
        initialPath="/root/gitproj/a.py"
        root="ssh://h1/root/gitproj"
      />,
    );
    await waitFor(() => expect(readFile).toHaveBeenCalledWith('s1', '/root/gitproj/a.py'));
    expect(appFile).not.toHaveBeenCalled();
  });
});
