import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const read = (rel: string): string => fs.readFileSync(path.join(__dirname, rel), 'utf8');

describe('会话输入 dock 静态底栏（流区止于输入卡上檐，无覆盖层）', () => {
  it('chat-dock 静态 flex 底栏居中，不再绝对定位/transform；流区底部不再预留悬浮 dock 高度', () => {
    const css = read('app.css');
    const m = /\.chat-dock\s*\{([^}]*)\}/.exec(css);
    expect(m).not.toBeNull();
    const block = m![1];
    expect(block).toContain('position: relative');
    expect(block).toContain('flex: none');
    expect(block).toContain('margin: 0 auto 10px');
    expect(block).not.toContain('transform');
    expect(block).not.toContain('position: absolute');
    expect(css).not.toContain('.chat-dock-fade');
    expect(css).not.toContain('calc(var(--thread-gutter) + 132px)');
    expect(css).not.toContain('calc(var(--thread-gutter) + 176px)');
  });

  it('ask 弹窗内卡不自描边（2026-12-26 用户报障「ask_question 里面多了一圈边框」:外框在场的 pending-card 一律去框,防类名漂移漏网）', () => {
    const css = read('app.css');
    expect(css).toContain(
      '.sx-group-ask-dock .pending-card { border: none; border-image: none; background: transparent; padding: 0; border-radius: 0; box-shadow: none; }',
    );
  });

  it('主对话/群聊/辅助会话均不再渲染遮字覆盖层；终端下栏由 DOM 序排在输入卡之后', () => {
    const dockTsx = read('pages/chat/chat-composer-dock.tsx');
    const groupTsx = read('pages/group/GroupChatPage.tsx');
    expect(dockTsx).not.toContain('chat-dock-fade');
    expect(groupTsx).not.toContain('chat-dock-fade');
    expect(dockTsx).not.toContain('dockLift');
    expect(dockTsx).not.toContain('dockRef');
    expect(read('pages/Chat.tsx')).not.toContain('dockLift');
    expect(read('pages/chat/ChatScrollbar.tsx')).not.toContain('bottomOffset');
  });

  it('流区底部只留 CSS 边距（不再按 dock 实测高注入 padding），群聊 ask 让位同退', () => {
    const css = read('app.css');
    expect(css).toMatch(/\.sx-main \.chat\s*\{[^}]*padding-bottom:\s*var\(--thread-gutter\)/);
    const scrollHook = read('pages/chat/use-chat-scroll.ts');
    expect(scrollHook).not.toContain('paddingBottom');
    expect(scrollHook).not.toContain('dockRef');
    const groupTsx = read('pages/group/GroupChatPage.tsx');
    expect(groupTsx).not.toContain('paddingBottom');
    expect(groupTsx).not.toContain('askH');
    expect(read('pages/group/use-group-ask-dock.ts')).not.toContain('askH');
  });

  it('主会话滚动条轨道下沿延至应用面板底（extendToPanelBottom）', () => {
    expect(read('pages/Chat.tsx')).toContain('<ChatScrollbar containerRef={chatScrollRef} extendToPanelBottom />');
    expect(read('pages/chat/ChatScrollbar.tsx')).toContain('extendToPanelBottom');
  });

  it('辅助会话面（含欢迎草稿态）透明直透全局背景，不单独渲染自有背景图层', () => {
    expect(read('tabs/registry.tsx')).toContain('className="sx-sidechat sx-sidechat-draft"');
    const bg = read('app-background.css');
    expect(bg).toContain('html[data-app-bg] .sx-sidechat,');
    expect(bg).not.toContain('html[data-app-bg] .sx-sidechat::before,');
  });

  it('冷开加载面替换当前会话内容（切会话先显加载面，旧会话/欢迎页仅隐藏保留挂载）；右栏加载期视觉收起不改持久态', () => {
    expect(read('app-shell-panes.tsx')).toContain("openingSession !== null ? 'sx-session-opening' : ''");
    expect(read('app.tsx')).toContain('!tabState.collapsed && openingSession === null');
    expect(read('use-shell-layout.ts')).toContain('!opening && !sidebarFloating');
    expect(read('app-shell-panes.tsx')).toContain('openingSession === null && activeTab?.type === \'web\'');
    const css = read('app.css');
    expect(css).toMatch(/\.sx-main\.sx-session-opening > :not\(\.sx-chat-opening\) \{ display: none !important; \}/);
    expect(css).toContain('.sx-shell.sx-session-opening > .sx-sidebar { display: none !important; }');
  });

  it('欢迎页 dock 不用 transform 居中（避免 fixed 背景图层失准），输入卡独立背景图层统一生效', () => {
    const css = read('app.css');
    const m = /\.welcome-dock\s*\{([^}]*)\}/.exec(css);
    expect(m).not.toBeNull();
    expect(m![1]).not.toContain('transform');
    expect(m![1]).toContain('left: 0');
    expect(m![1]).toContain('right: 0');
    expect(m![1]).toContain('margin: 0 auto');
    const bg = read('app-background.css');
    expect(bg).toContain('html[data-app-bg] .sx-composer::before {');
  });
});
