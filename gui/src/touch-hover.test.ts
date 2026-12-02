import { afterEach, describe, expect, it, vi } from 'vitest';
import { _setPointerTypeForTest, isTouchMode, shouldShowTooltip } from './touch-hover';

describe('touch-hover（触摸模式 hover 冲突抑制）', () => {
  afterEach(() => {
    _setPointerTypeForTest(null);
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('桌面端鼠标模式：按钮与纯展示信息均允许显示 hover 提示', () => {
    _setPointerTypeForTest('mouse');
    expect(isTouchMode()).toBe(false);
    const btn = document.createElement('button');
    btn.setAttribute('data-tip', '打开菜单');
    const title = document.createElement('span');
    title.className = 'chat-title';
    title.setAttribute('data-tip', '完整会话名称');
    document.body.append(btn, title);
    expect(shouldShowTooltip(btn)).toBe(true);
    expect(shouldShowTooltip(title)).toBe(true);
  });

  it('触摸模式：交互控件（按钮/链接/菜单项/会话行内元素）抑制 hover，纯信息（如会话名称）保留', () => {
    _setPointerTypeForTest('touch');
    expect(isTouchMode()).toBe(true);

    const btn = document.createElement('button');
    btn.setAttribute('data-tip', '添加上下文');

    const link = document.createElement('a');
    link.href = 'https://example.com';
    link.setAttribute('data-tip', '下载');

    const menuItem = document.createElement('div');
    menuItem.setAttribute('role', 'menuitem');
    menuItem.setAttribute('data-tip', '选项');

    const row = document.createElement('div');
    row.className = 'sx-session-row';
    const schedBadge = document.createElement('span');
    schedBadge.setAttribute('data-tip', '定时任务');
    row.appendChild(schedBadge);

    const chatTitle = document.createElement('span');
    chatTitle.className = 'chat-title';
    chatTitle.setAttribute('data-tip', 'Fork of Oceanus告警Webhook转发');

    const infoSpan = document.createElement('span');
    infoSpan.className = 'channel-info-item';
    infoSpan.setAttribute('data-tip', '通道实例');

    document.body.append(btn, link, menuItem, row, chatTitle, infoSpan);

    expect(shouldShowTooltip(btn)).toBe(false);
    expect(shouldShowTooltip(link)).toBe(false);
    expect(shouldShowTooltip(menuItem)).toBe(false);
    expect(shouldShowTooltip(schedBadge)).toBe(false);
    // 纯 hover 信息无点击弹窗/跳转：触摸模式允许显示
    expect(shouldShowTooltip(chatTitle)).toBe(true);
    expect(shouldShowTooltip(infoSpan)).toBe(true);
  });

  it('无指针事件历史时回退 matchMedia("(hover: none) and (pointer: coarse)") 识别手机触摸模式', () => {
    _setPointerTypeForTest(null);
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    expect(isTouchMode()).toBe(true);
    const btn = document.createElement('button');
    btn.setAttribute('data-tip', '发送');
    document.body.appendChild(btn);
    expect(shouldShowTooltip(btn)).toBe(false);
  });
});
