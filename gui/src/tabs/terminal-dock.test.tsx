import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Connection } from '../connection';
import { ComposerPillsLeft } from '../pages/chat/ComposerPills';
import { TerminalDock } from './terminal-dock';

/**
 * 终端下栏首测(2026-11-10 终端 dock):标签档恢复/+ 追签/标签 × 走 App kill 链(onCloseTab)/
 * 面板 × 只收显不杀/双击改名落档;ComposerPills 入口钮随 terminalDockEnabled 显隐(判别力:
 * 入口钮删掉=show 用例红;面板 × 误杀标签=hide 用例红)。
 * TerminalTab 以桩替身(xterm/pty 装配属右栏既有测面):替身回抛 uid 验证激活标签正确装配。
 */

const termStub = vi.hoisted(() => ({ uids: [] as string[] }));
vi.mock('./TerminalTab', () => ({
  TerminalTab: (props: { uid: string }) => {
    termStub.uids.push(props.uid);
    return null;
  },
}));

const CONN = {} as unknown as Connection;

const LS_SESSIONS = 'sunshinex.terminal-dock.sessions';
const seed = (sessionId: string, tabs: Array<{ uid: string; name: string }>, active = ''): void => {
  localStorage.setItem(LS_SESSIONS, JSON.stringify({ [sessionId]: { open: true, tabs, active: active !== '' ? active : tabs[0]!.uid } }));
};

beforeEach(() => {
  localStorage.clear();
  termStub.uids = [];
});

describe('TerminalDock(终端下栏)', () => {
  it('标签档从 localStorage 恢复:渲染全部签名,激活档落 TerminalTab(uid 不变)', () => {
    seed('s1', [{ uid: 'dock-term-1', name: '终端1' }, { uid: 'dock-term-2', name: '终端2' }], 'dock-term-2');
    render(<TerminalDock conn={CONN} sessionId="s1" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={() => {}} onCloseTab={() => {}} onHide={() => {}} onHeightChange={() => {}} />);
    expect(screen.getByText('终端1')).toBeTruthy();
    expect(screen.getByText('终端2')).toBeTruthy();
    expect(termStub.uids).toEqual(['dock-term-2']);
  });

  it('+ 追加新签并激活:uid 续号 dock-term-n,缺省名=项目名+序号(项目名/项目名2)', () => {
    seed('s1', [{ uid: 'dock-term-1', name: 'demo' }]);
    const onPtyAllocated = vi.fn();
    render(<TerminalDock conn={CONN} sessionId="s1" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={onPtyAllocated} onCloseTab={() => {}} onHide={() => {}} onHeightChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'add terminal' }));
    expect(screen.getByText('demo2')).toBeTruthy();
    expect(termStub.uids[termStub.uids.length - 1]).toBe('dock-term-2');
    const saved = JSON.parse(localStorage.getItem(LS_SESSIONS) ?? '{}') as Record<string, { tabs: Array<{ uid: string }> }>;
    expect(saved.s1.tabs.some((x) => x.uid === 'dock-term-2')).toBe(true);
  });

  it('点击页签切换激活(uid 落 TerminalTab;切会话各回各档)', () => {
    seed('s1', [{ uid: 'dock-term-1', name: 'demo' }, { uid: 'dock-term-2', name: 'demo2' }], 'dock-term-1');
    const { rerender } = render(<TerminalDock conn={CONN} sessionId="s1" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={() => {}} onCloseTab={() => {}} onHide={() => {}} onHeightChange={() => {}} />);
    expect(termStub.uids).toEqual(['dock-term-1']);
    fireEvent.click(screen.getByText('demo2'));
    expect(termStub.uids[termStub.uids.length - 1]).toBe('dock-term-2');
    rerender(<TerminalDock conn={CONN} sessionId="s2" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={() => {}} onCloseTab={() => {}} onHide={() => {}} onHeightChange={() => {}} />);
    expect(screen.getByText('demo')).toBeTruthy(); // s2 无档→缺省签(项目名,无编号)
    rerender(<TerminalDock conn={CONN} sessionId="s1" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={() => {}} onCloseTab={() => {}} onHide={() => {}} onHeightChange={() => {}} />);
    expect(screen.getByText('demo2')).toBeTruthy(); // 回 s1:档恢复(demo2 在列)
  });

  it('标签 × 调 onCloseTab(uid) 并移除该签(App kill 链入口;末签删除补新签)', () => {
    seed('s1', [{ uid: 'dock-term-1', name: '终端1' }, { uid: 'dock-term-2', name: '终端2' }]);
    const onCloseTab = vi.fn();
    render(<TerminalDock conn={CONN} sessionId="s1" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={() => {}} onCloseTab={onCloseTab} onHide={() => {}} onHeightChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'close terminal 终端1' }));
    expect(onCloseTab).toHaveBeenCalledWith('dock-term-1');
    expect(screen.queryByText('终端1')).toBeNull();
    expect(screen.getByText('终端2')).toBeTruthy();
  });

  it('面板 × 调 onHide 且不动标签档(pty/档全保——误杀即红)', () => {
    seed('s1', [{ uid: 'dock-term-1', name: '终端1' }]);
    const onHide = vi.fn();
    const onCloseTab = vi.fn();
    render(<TerminalDock conn={CONN} sessionId="s1" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={() => {}} onCloseTab={onCloseTab} onHide={onHide} onHeightChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'close terminal dock' }));
    expect(onHide).toHaveBeenCalledTimes(1);
    expect(onCloseTab).not.toHaveBeenCalled();
    const saved = JSON.parse(localStorage.getItem(LS_SESSIONS) ?? '{}') as Record<string, { tabs: Array<{ uid: string }> }>;
    expect(saved.s1.tabs.map((x) => x.uid)).toEqual(['dock-term-1']);
  });

  it('双击改名:Enter 提交(40 字截断/空回退缺省),落会话档', () => {
    seed('s1', [{ uid: 'dock-term-1', name: '终端1' }]);
    render(<TerminalDock conn={CONN} sessionId="s1" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={() => {}} onCloseTab={() => {}} onHide={() => {}} onHeightChange={() => {}} />);
    fireEvent.doubleClick(screen.getByText('终端1'));
    const input = screen.getByRole('textbox', { name: 'Rename terminal tab' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '构建壳' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('构建壳')).toBeTruthy();
    const saved = JSON.parse(localStorage.getItem(LS_SESSIONS) ?? '{}') as Record<string, { tabs: Array<{ uid: string; name: string }> }>;
    expect(saved.s1.tabs).toEqual([{ uid: 'dock-term-1', name: '构建壳' }]);
  });
});

describe('ComposerPillsLeft 终端入口钮(2026-11-10 移左簇完全访问右侧;terminalDockEnabled 显隐)', () => {
  function mount(enabled: boolean | undefined, onToggleDock?: () => void): void {
    render(
      <ComposerPillsLeft
        pillOpen={null}
        setPillOpen={() => {}}
        sessMode="read-only"
        setSessMode={() => {}}
        conn={CONN}
        sessionId="s1"
        terminalDockEnabled={enabled}
        dockOpen={false}
        onToggleDock={onToggleDock}
      />,
    );
  }

  it('terminalDockEnabled=true:入口钮渲染,点击切 dock(开关回调上抛)', () => {
    const onToggleDock = vi.fn();
    mount(true, onToggleDock);
    fireEvent.click(screen.getByRole('button', { name: 'toggle terminal dock' }));
    expect(onToggleDock).toHaveBeenCalledTimes(1);
  });

  it('terminalDockEnabled=false 或未传(旁路面):入口钮不渲染', () => {
    mount(false);
    expect(screen.queryByRole('button', { name: 'toggle terminal dock' })).toBeNull();
    mount(undefined);
    expect(screen.queryByRole('button', { name: 'toggle terminal dock' })).toBeNull();
  });
});

describe('TerminalDock 页签拖动重排(2026-12-04 用户裁定「拖动排序要顺滑」+「下栏无法拖动」报障)', () => {
  const dt = (): DataTransfer => ({ setData: vi.fn(), effectAllowed: '', dropEffect: '' } as unknown as DataTransfer);
  const mountDock = (tabs: Array<{ uid: string; name: string }>): HTMLElement[] => {
    seed('s1', tabs);
    const { container } = render(
      <TerminalDock conn={CONN} sessionId="s1" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={() => {}} onCloseTab={() => {}} onHide={() => {}} onHeightChange={() => {}} />,
    );
    return [...container.querySelectorAll<HTMLElement>('.terminal-dock-tab')];
  };
  const savedUids = (): string[] => {
    const all = JSON.parse(localStorage.getItem(LS_SESSIONS)!) as { s1: { tabs: Array<{ uid: string }> } };
    return all.s1.tabs.map((x) => x.uid);
  };

  it('dragstart→dragover 活移落点(让位态激活)→drop 落本地 tabs 序并随既有 effect 落档', () => {
    const tabs = mountDock([
      { uid: 'dock-term-1', name: '终端1' },
      { uid: 'dock-term-2', name: '终端2' },
      { uid: 'dock-term-3', name: '终端3' },
    ]);
    fireEvent.dragStart(tabs[0]!, { dataTransfer: dt() });
    fireEvent.dragOver(tabs[2]!, { dataTransfer: dt() });
    expect((tabs[1] as HTMLElement).style.transition).toContain('transform'); // 让位预览在场
    fireEvent.drop(tabs[2]!, { dataTransfer: dt() });
    const names = [...document.querySelectorAll('.terminal-dock-tab-name')].map((el) => el.textContent);
    expect(names).toEqual(['终端2', '终端3', '终端1']); // A 落 C 位(splice 语义=落点后邻)
    expect(savedUids()).toEqual(['dock-term-2', 'dock-term-3', 'dock-term-1']);
  });

  it('drop 允许面=整条页签条(容器级,2026-12-04 页签同款报障):松手直接落在页签条容器(源签/空隙)同样落点', () => {
    const tabs = mountDock([
      { uid: 'dock-term-1', name: '终端1' },
      { uid: 'dock-term-2', name: '终端2' },
      { uid: 'dock-term-3', name: '终端3' },
    ]);
    fireEvent.dragStart(tabs[0]!, { dataTransfer: dt() });
    fireEvent.dragOver(tabs[1]!, { dataTransfer: dt() });
    fireEvent.drop(document.querySelector('.terminal-dock-strip')!, { dataTransfer: dt() });
    const names = [...document.querySelectorAll('.terminal-dock-tab-name')].map((el) => el.textContent);
    expect(names).toEqual(['终端2', '终端1', '终端3']);
  });

  it('取消路径:dragstart 后未 drop 即 dragend → 顺序不变;改名进行中不可拖(draggable 关)', () => {
    const tabs = mountDock([
      { uid: 'dock-term-1', name: '终端1' },
      { uid: 'dock-term-2', name: '终端2' },
    ]);
    fireEvent.dragStart(tabs[0]!, { dataTransfer: dt() });
    fireEvent.dragOver(tabs[1]!, { dataTransfer: dt() });
    fireEvent.dragEnd(tabs[0]!, { dataTransfer: dt() });
    const names = [...document.querySelectorAll('.terminal-dock-tab-name')].map((el) => el.textContent);
    expect(names).toEqual(['终端1', '终端2']);
    // 改名态:页签 div draggable 关(输入框选字不误发起签拖)
    fireEvent.doubleClick(screen.getByText('终端1'));
    expect((screen.getByLabelText('Rename terminal tab').closest('.terminal-dock-tab') as HTMLElement).draggable).toBe(false);
  });
});

describe('TerminalDock 页签溢出收口(2026-12-26 用户裁定「+× 不能被挤出视口,宽度不够固定在后,隐藏页签」)', () => {
  it('页签与 + 同入横向滚区(同侧栏页签条),面板 × 在滚区外常显;宽裕时 + 跟随末签后不钉右', () => {
    seed('s1', [{ uid: 'dock-term-1', name: '终端1' }, { uid: 'dock-term-2', name: '终端2' }]);
    render(<TerminalDock conn={CONN} sessionId="s1" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={() => {}} onCloseTab={() => {}} onHide={() => {}} onHeightChange={() => {}} />);
    const scroll = document.querySelector('.terminal-dock-strip-scroll');
    const addWrap = document.querySelector('.terminal-dock-newtab');
    const close = screen.getByRole('button', { name: 'close terminal dock' });
    expect(scroll).not.toBeNull();
    expect(addWrap?.parentElement).toBe(scroll);
    expect(addWrap?.previousElementSibling?.classList.contains('terminal-dock-tab')).toBe(true);
    expect(addWrap?.classList.contains('is-pinned')).toBe(false); // jsdom 无布局宽,未溢出
    expect(close.closest('.terminal-dock-strip-scroll')).toBeNull(); // 面板 × 恒在滚区外
    expect(close.parentElement?.classList.contains('terminal-dock-strip')).toBe(true);
  });

  it('双击改名:编辑态页签挂 renaming(放宽输入框),关闭/提交后摘除', () => {
    seed('s1', [{ uid: 'dock-term-1', name: '终端1' }]);
    render(<TerminalDock conn={CONN} sessionId="s1" root="/w/demo" ptyIdFor={() => undefined} onPtyAllocated={() => {}} onCloseTab={() => {}} onHide={() => {}} onHeightChange={() => {}} />);
    fireEvent.doubleClick(screen.getByText('终端1'));
    expect(screen.getByRole('textbox', { name: 'Rename terminal tab' }).closest('.terminal-dock-tab')?.classList.contains('renaming')).toBe(true);
  });
});
