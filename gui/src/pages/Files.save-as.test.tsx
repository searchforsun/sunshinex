import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Files } from './Files';
import type { Connection } from '../connection';
import type { FileResp } from '../connection-types';

function connOf(resp: FileResp): Connection {
  return { readFile: () => Promise.resolve(resp) } as unknown as Connection;
}

async function openSaveAs(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'path actions' }));
  const item = await waitFor(() => {
    const el = Array.from(document.querySelectorAll('[role="menu"] .sx-menuitem')).find((n) => n.textContent === 'Save as...');
    if (el === undefined) throw new Error('save-as item not mounted');
    return el as HTMLElement;
  });
  fireEvent.click(item);
}

function blobText(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsText(b);
  });
}

afterEach(() => {
  delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  vi.restoreAllMocks();
});

describe('Files 另存为', () => {
  it('本地文件：系统保存对话框写入文件内容并回显已保存', async () => {
    const writes: Blob[] = [];
    const picker = vi.fn(async () => ({
      createWritable: async () => ({
        write: async (b: Blob) => { writes.push(b); },
        close: async () => {},
      }),
    }));
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: picker });
    render(<Files conn={connOf({ path: 'C:/w/hello.txt', type: 'file', content: 'hello local' })} sessionId="s1" initialPath="hello.txt" />);
    await openSaveAs();
    await waitFor(() => expect(picker).toHaveBeenCalledWith({ suggestedName: 'hello.txt' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(await blobText(writes[0]!)).toBe('hello local');
    expect(await screen.findByText('Saved')).toBeDefined();
  });

  it('远程工作区：不调系统保存框，直接浏览器下载', async () => {
    const picker = vi.fn();
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: picker });
    const created: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn((b: Blob) => { created.push(b); return 'blob:remote'; }) });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    const clicked: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download });
    });
    render(
      <Files
        conn={connOf({ path: '/root/hello.txt', type: 'file', content: 'hello remote' })}
        sessionId="s1"
        initialPath="/root/hello.txt"
        root="ssh://host/root"
      />,
    );
    await openSaveAs();
    await waitFor(() => expect(clicked).toHaveLength(1));
    expect(picker).not.toHaveBeenCalled();
    expect(clicked[0]).toEqual({ href: 'blob:remote', download: 'hello.txt' });
    expect(await blobText(created[0]!)).toBe('hello remote');
    expect(await screen.findByText('Download started')).toBeDefined();
  });
});
