import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  actionTextOf,
  COMPUTER_USE_CONTROL_TOOLS,
  COMPUTER_USE_PREFIX,
  ComputerUseTracker,
  HIDE_DELAY_MS,
  isComputerUseControlTool,
  overlayHtml,
  overlayThemeOfColor,
  type ComputerUseOverlayState,
} from './computer-use-overlay';

const manifest = JSON.parse(readFileSync(resolve(process.cwd(), '..', 'plugins', 'computer-use', 'plugin.json'), 'utf8')) as {
  id: string;
  mcpServers: Record<string, { safety: { act: string[] } }>;
};

const eventFrame = (type: string, text: string, payload: Record<string, unknown> = {}, sessionId = 's1'): unknown => ({
  kind: 'event',
  sessionId,
  seq: 1,
  e: { type, text, payload, ts: 1 },
});

const callFrame = (tool: string, input: Record<string, unknown>, callId = 'c1', sessionId = 's1'): unknown =>
  eventFrame('tool-call', `${COMPUTER_USE_PREFIX}${tool}`, { input, callId, status: 'running' }, sessionId);

const resultFrame = (callId = 'c1', sessionId = 's1'): unknown =>
  eventFrame('tool-result', 'done', { callId, ok: true, status: 'completed' }, sessionId);

function trackerOf(hideDelayMs = 0): { tracker: ComputerUseTracker; states: ComputerUseOverlayState[] } {
  const states: ComputerUseOverlayState[] = [];
  return { tracker: new ComputerUseTracker((s) => states.push(s), { hideDelayMs }), states };
}

describe('computer-use 桌面悬浮指示器契约(与真 manifest 对拍)', () => {
  it('前缀/控制动作集与 plugins/computer-use/plugin.json 同源', () => {
    expect(manifest.id).toBe('computer-use');
    expect(COMPUTER_USE_PREFIX).toBe(`mcp__${manifest.id}__`);
    expect([...COMPUTER_USE_CONTROL_TOOLS].sort()).toEqual([...manifest.mcpServers['computer-use']!.safety.act].sort());
  });

  it('只认控制类动作;观察/等待/他 server 不点亮', () => {
    expect(isComputerUseControlTool('mcp__computer-use__click')).toBe(true);
    expect(isComputerUseControlTool('mcp__computer-use__app')).toBe(true);
    expect(isComputerUseControlTool('mcp__computer-use__screenshot')).toBe(false);
    expect(isComputerUseControlTool('mcp__computer-use__wait_for')).toBe(false);
    expect(isComputerUseControlTool('mcp__browser-use__click')).toBe(false);
    expect(isComputerUseControlTool(undefined)).toBe(false);
  });
});

describe('ComputerUseTracker(daemon 帧 → 气泡状态)', () => {
  it('控制类 tool-call 携带 purpose → active 气泡显示该说明;tool-result 消退', () => {
    const { tracker, states } = trackerOf();
    tracker.handleFrame(callFrame('click', { purpose: '  Open   the menu ', x: 10, y: 20 }, 'c1'));
    expect(states.at(-1)).toEqual({ active: true, action: 'Open the menu', tool: 'click' });
    expect(tracker.state()).toEqual({ active: true, action: 'Open the menu', tool: 'click' });

    tracker.handleFrame(resultFrame('c1'));
    expect(states.at(-1)).toEqual({ active: false, action: '' });
  });

  it('观察/等待/其他 server 工具与非法帧不改变状态', () => {
    const { tracker, states } = trackerOf();
    tracker.handleFrame(callFrame('screenshot', { purpose: 'Look at screen' }, 'c1'));
    tracker.handleFrame(callFrame('wait_for', { purpose: 'Wait for dialog' }, 'c2'));
    tracker.handleFrame(eventFrame('tool-call', 'mcp__browser-use__click', { callId: 'c3', input: { purpose: 'browser click' } }));
    tracker.handleFrame(eventFrame('tool-call', 'click', { callId: 'c4', input: { purpose: 'unprefixed' } }));
    tracker.handleFrame(null);
    tracker.handleFrame({ kind: 'event' });
    expect(states).toEqual([]);
    expect(tracker.state().active).toBe(false);
  });

  it('缺 purpose 时回退可读动作摘要(参数摘要)', () => {
    expect(actionTextOf(`${COMPUTER_USE_PREFIX}click`, { x: 12.4, y: 30 })).toBe('Click (12, 30)');
    expect(actionTextOf(`${COMPUTER_USE_PREFIX}key`, { keys: ['Ctrl', 'C'] })).toBe('Press Ctrl+C');
    expect(actionTextOf(`${COMPUTER_USE_PREFIX}app`, { action: 'launch', target: 'notepad' })).toBe('Open notepad');
    const { tracker, states } = trackerOf();
    tracker.handleFrame(callFrame('drag', {}, 'c1'));
    expect(states.at(-1)).toEqual({ active: true, action: 'Drag', tool: 'drag' });
  });

  it('多调用按开始序取最新;最新完成回落前一个,全部完成隐藏', () => {
    const { tracker, states } = trackerOf();
    tracker.handleFrame(callFrame('click', { purpose: 'Step A' }, 'c1'));
    tracker.handleFrame(callFrame('type', { purpose: 'Step B' }, 'c2'));
    expect(states.at(-1)?.action).toBe('Step B');
    tracker.handleFrame(resultFrame('c2'));
    expect(states.at(-1)).toEqual({ active: true, action: 'Step A', tool: 'click' });
    tracker.handleFrame(resultFrame('c1'));
    expect(states.at(-1)).toEqual({ active: false, action: '' });
  });

  it('done/error/reset 清理该会话残余动作(异常中断不留僵尸气泡),他会话不受牵连', () => {
    const { tracker, states } = trackerOf();
    tracker.handleFrame(callFrame('click', { purpose: 'S1 action' }, 'c1', 's1'));
    tracker.handleFrame(callFrame('key', { purpose: 'S2 action' }, 'c2', 's2'));
    tracker.handleFrame(eventFrame('done', '', {}, 's1'));
    expect(states.at(-1)).toEqual({ active: true, action: 'S2 action', tool: 'key' });
    tracker.handleFrame({ kind: 'reset', sessionId: 's2' });
    expect(states.at(-1)).toEqual({ active: false, action: '' });

    tracker.handleFrame(callFrame('click', { purpose: 'Again' }, 'c3', 's1'));
    tracker.handleFrame(eventFrame('error', 'boom', {}, 's1'));
    expect(states.at(-1)).toEqual({ active: false, action: '' });
  });

  it('同 callId 重复 tool-call 幂等更新(不重复入栈)', () => {
    const { tracker, states } = trackerOf();
    tracker.handleFrame(callFrame('click', { purpose: 'First' }, 'c1'));
    tracker.handleFrame(callFrame('click', { purpose: 'Updated' }, 'c1'));
    expect(states.filter((s) => s.active).length).toBe(2);
    tracker.handleFrame(resultFrame('c1'));
    expect(states.at(-1)).toEqual({ active: false, action: '' });
  });

  it('延迟收起默认 3s:动作完成后气泡保留最后动作,满窗才隐藏', () => {
    vi.useFakeTimers();
    try {
      const defStates: ComputerUseOverlayState[] = [];
      const def = new ComputerUseTracker((s) => defStates.push(s), { hideDelayMs: HIDE_DELAY_MS });
      def.handleFrame(callFrame('click', { purpose: 'Open the menu' }, 'c1'));
      def.handleFrame(resultFrame('c1'));
      expect(def.state()).toEqual({ active: true, action: 'Open the menu', tool: 'click' });
      expect(defStates.filter((s) => !s.active)).toHaveLength(0);
      vi.advanceTimersByTime(HIDE_DELAY_MS - 1);
      expect(def.state().active).toBe(true);
      vi.advanceTimersByTime(1);
      expect(def.state()).toEqual({ active: false, action: '' });
      expect(defStates.at(-1)).toEqual({ active: false, action: '' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('延迟窗口内新动作到达取消收起并续场;完整动作后再重新计时', () => {
    vi.useFakeTimers();
    try {
      const { tracker, states } = trackerOf(HIDE_DELAY_MS);
      tracker.handleFrame(callFrame('click', { purpose: 'Step A' }, 'c1'));
      tracker.handleFrame(resultFrame('c1'));
      vi.advanceTimersByTime(2000);
      expect(tracker.state().active).toBe(true); // 仍在延迟窗内
      tracker.handleFrame(callFrame('type', { purpose: 'Step B' }, 'c2'));
      expect(tracker.state()).toEqual({ active: true, action: 'Step B', tool: 'type' });
      vi.advanceTimersByTime(5000);
      expect(tracker.state().active).toBe(true); // 新动作在途不倒计时;取消旧定时器
      tracker.handleFrame(resultFrame('c2'));
      vi.advanceTimersByTime(HIDE_DELAY_MS - 1);
      expect(tracker.state().active).toBe(true);
      vi.advanceTimersByTime(1);
      expect(tracker.state().active).toBe(false);
      expect(states.filter((s) => s.active).map((s) => s.action)).toEqual(['Step A', 'Step B']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('悬浮窗主题(随应用明暗切换)', () => {
  it('由应用背景色判定明暗:亮色主题/暗色主题/非法回落', () => {
    expect(overlayThemeOfColor('#f9f9f9')).toBe('light');
    expect(overlayThemeOfColor('#ffffff')).toBe('light');
    expect(overlayThemeOfColor('#eee8d5')).toBe('light');
    expect(overlayThemeOfColor('#eef1f6')).toBe('light');
    expect(overlayThemeOfColor('#131313')).toBe('dark');
    expect(overlayThemeOfColor('#002b36')).toBe('dark');
    expect(overlayThemeOfColor('#000000')).toBe('dark');
    expect(overlayThemeOfColor('#241b2f')).toBe('dark');
    expect(overlayThemeOfColor('not-a-color')).toBe('dark');
  });

  it('HTML 内置亮/暗主题 CSS 变量(平面气泡/文字/光晕/阴影均随 data-theme 切换)', () => {
    const html = overlayHtml();
    expect(html).toContain(':root {');
    expect(html).toContain("html[data-theme='light'] {");
    for (const v of ['--bubble-bg', '--bubble-text', '--bubble-shadow', '--bubble-tail', '--halo-core', '--badge-shadow']) {
      expect(html).toContain(v);
    }
    expect(html).toContain('background: var(--bubble-bg)');
    expect(html).toContain('color: var(--bubble-text)');
    expect(html).not.toContain('backdrop-filter'); // 透明窗模糊采样致气泡边缘毛刺
    expect(html).not.toContain('border: 1px solid transparent'); // 无渐变描边拟物
  });
});

describe('悬浮窗 HTML(产品动态图标 + 鼠标指针 + 下方气泡)', () => {
  const html = overlayHtml();
  it('含产品轨道环星盘、内部鼠标指针(圆滑小三角)与气泡文案节点;光由内向外+呼吸旋转', () => {
    expect(html).toContain('class="emblem"');
    expect(html).toContain('class="halo"');
    expect(html).toContain('class="orbit"');
    expect(html).toContain('class="light-spill"');
    expect(html).toContain('class="light-inner"');
    expect(html).toContain('class="rim-light"');
    expect(html).not.toContain('rim-glow'); // 旧表面贴层退役
    expect(html).not.toContain('rim-inner'); // 旧内环蒙版层退役
    expect(html).not.toContain('surface-sheen');
    // 光从内向外：外溢光层在徽标之外层之下；内壁受光层在徽标内、轨道/指针之下；边缘亮芯在最上
    const spill = html.indexOf('class="light-spill"');
    const badge = html.indexOf('class="badge"');
    const inner = html.indexOf('class="light-inner"');
    const emblem = html.indexOf('class="emblem"');
    const rim = html.indexOf('class="rim-light"');
    expect(spill).toBeGreaterThan(0);
    expect(spill).toBeLessThan(badge);
    expect(inner).toBeGreaterThan(badge);
    expect(inner).toBeLessThan(emblem);
    expect(rim).toBeGreaterThan(emblem);
    expect(html).toContain('M4.037 4.688'); // 圆滑指针三角路径
    expect(html).toContain('id="bubble"');
    expect(html).toContain('id="action"');
    expect(html).toContain('@keyframes sx-breathe');
    expect(html).toContain('@keyframes sx-orbit-breathe');
    expect(html).toContain('@keyframes sx-light-spin');
    expect(html).toContain('@keyframes sx-light-breathe');
    expect(html).toContain('rotate(360deg)'); // 光旋转
    expect(html).toContain('cubic-bezier(0.45, 0.05, 0.55, 0.95)'); // 非机械匀速：缓入缓出
    expect(html).toContain('animation: sx-light-spin 4.2s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite, sx-light-breathe 4.2s ease-in-out infinite');
    expect(html).toContain('conic-gradient(from 0deg');
    expect(html).toContain('animation: sx-breathe 4.2s ease-in-out infinite');
    expect(html).toContain('animation: sx-orbit-breathe 4.2s ease-in-out infinite');
    expect(html).toContain('scale(0.92)');
    expect(html).toContain('scale(1.075)');
    expect(html).toContain('scale(0.95)');
    expect(html).toContain('scale(1.055)');
    expect(html).toContain('.hud.shown');
    expect(html).toContain('transition: opacity 220ms ease');
    expect(html).toContain('-webkit-line-clamp: 2');
  });
});
