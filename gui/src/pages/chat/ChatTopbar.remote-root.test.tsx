import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { Connection } from '../../connection';
import { setLanguage } from '../../i18n';
import { ChatTopbar } from './ChatTopbar';

setLanguage('zh');

/** 远程工作区顶栏「打开」分体钮降级隐藏(remote-workspace-ssh Task 14,spec §9):
 *  编辑器打开钮对远程 root(ssh://)不渲染——daemon editors 直调对远程根 400 拒(T10 面),
 *  前端隐藏=双保险。root==='default' 字面量与本地路径不受影响;远程暴露模式既有隐藏面不变。 */

function makeConn(): Connection {
  return {} as unknown as Connection; // editorsList 缺名=探测跳过(测试桩/旧 daemon 同径)
}

const base = {
  fixedTitle: 'demo 会话',
  titleEditing: false,
  titleDraft: '',
  setTitleDraft: () => undefined,
  commitTitle: () => undefined,
  setTitleEditing: () => undefined,
  displayTitle: 'demo 会话',
  sessionId: 's1',
  tokens: 0,
  steps: 0,
  running: false,
  blocks: [],
  archived: false,
  onArchive: () => undefined,
};

describe('ChatTopbar 远程 root 编辑器打开钮降级隐藏(Task 14)', () => {
  it('远程 root(ssh://):「打开工作区」分体钮不渲染', () => {
    render(<ChatTopbar {...base} conn={makeConn()} root="ssh://h1/home/u/proj" />);
    expect(screen.queryByRole('button', { name: 'open workspace' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'choose app' })).toBeNull();
  });

  it('本地 root:「打开工作区」分体钮照常(现行语义零变化)', () => {
    render(<ChatTopbar {...base} conn={makeConn()} root="D:/w/proj" />);
    expect(screen.getByRole('button', { name: 'open workspace' })).toBeDefined();
  });

  it('root 缺席(旁路面):分体钮照常渲染仅置灰(既有语义,零回归锚)', async () => {
    render(<ChatTopbar {...base} conn={makeConn()} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'open workspace' })).toBeDefined());
    expect((screen.getByRole('button', { name: 'open workspace' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('ChatTopbar 会话标题设备图标(2026-12-09 用户实测「远程项目的会话顶栏没有云图标」)', () => {
  it("远程 root(ssh://):标题前显 Cloud(2026-12-07 设备图标全局统一的顶栏补齐)", () => {
    render(<ChatTopbar {...base} conn={makeConn()} root="ssh://h1/home/u/proj" />);
    const dev = document.querySelector('.chat-title-dev');
    expect(dev).not.toBeNull();
    expect(dev!.querySelector('svg.lucide-cloud')).not.toBeNull();
    expect(dev!.querySelector('svg.lucide-monitor')).toBeNull();
  });

  it("本地 root:标题前显 Monitor(设备分流同款)", () => {
    render(<ChatTopbar {...base} conn={makeConn()} root="D:/w/proj" />);
    const dev = document.querySelector('.chat-title-dev');
    expect(dev).not.toBeNull();
    expect(dev!.querySelector('svg.lucide-monitor')).not.toBeNull();
    expect(dev!.querySelector('svg.lucide-cloud')).toBeNull();
  });

  it('root 缺席(旁路面):不渲染设备图标', () => {
    render(<ChatTopbar {...base} conn={makeConn()} />);
    expect(document.querySelector('.chat-title-dev')).toBeNull();
  });
});
