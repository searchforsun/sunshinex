import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ModelMenu } from './model-menu';
import type { ModelMenuChoice } from './model-menu';
import { OPEN_SETTINGS_PANE_EVENT } from './ui-util';

/** 模型弹层(2026-12-11 用户裁定「单列按 provider 分类、支持筛选、限高内滚，视觉可提示」):
 *  组头=provider 保序;搜索模型/源双向命中;无匹配空态;视觉能力 chip;限高内滚 CSS 钉死。
 *  会话页/欢迎页/定时任务共用本组件,测试即三处共同行为锚。 */

const CHOICES: ModelMenuChoice[] = [
  { id: 'bigmodel/glm-5.3-flash', effort: 'high', supportsImages: true },
  { id: 'bigmodel/glm-5.3' },
  { id: 'deepseek/deepseek-flash', supportsImages: true },
  { id: 'deepseek/deepseek-v4-pro' },
];

function mount(over: { current?: string; onPick?: (id: string, effort?: string) => void; onManage?: () => void } = {}): void {
  render(
    <ModelMenu
      choices={CHOICES}
      current={over.current ?? 'bigmodel/glm-5.3-flash'}
      effort="medium"
      onPick={over.onPick ?? (() => {})}
      onEffort={() => {}}
      {...(over.onManage !== undefined ? { onManage: over.onManage } : {})}
    />,
  );
}

describe('ModelMenu(provider 分组/筛选/视觉提示)', () => {
  it('按 provider 分段且保序;当前项命中;视觉能力 chip 随模型行', () => {
    const onPick = vi.fn();
    mount({ onPick });
    const heads = [...document.querySelectorAll('.model-menu-group-head')].map((el) => el.textContent);
    expect(heads).toEqual(['bigmodel', 'deepseek']);
    expect(screen.getByRole('menuitem', { name: /glm-5\.3-flash/ }).className).toContain('current');
    expect(screen.getAllByText('Vision')).toHaveLength(2);
    fireEvent.click(screen.getByRole('menuitem', { name: /deepseek-v4-pro/ }));
    expect(onPick).toHaveBeenCalledWith('deepseek/deepseek-v4-pro', undefined);
  });

  it('current 裸模型名(欢迎页 defaultModel 形态)仍按显示名命中当前项', () => {
    mount({ current: 'glm-5.3' });
    expect(screen.getByRole('menuitem', { name: 'glm-5.3' }).className).toContain('current');
    expect(screen.getByRole('menuitem', { name: /glm-5\.3-flash/ }).className).not.toContain('current');
  });

  it('搜索:只命中 provider 时保留该源全部模型;模型名过滤只留命中行;无匹配出空态', () => {
    mount();
    const search = screen.getByLabelText('Search models');
    fireEvent.change(search, { target: { value: 'deepseek' } });
    expect(screen.queryByRole('menuitem', { name: /glm/ })).toBeNull();
    expect(screen.getByRole('menuitem', { name: /deepseek-flash/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /deepseek-v4-pro/ })).toBeTruthy();
    fireEvent.change(search, { target: { value: 'v4-pro' } });
    expect(screen.queryByRole('menuitem', { name: /deepseek-flash/ })).toBeNull();
    expect(screen.getByRole('menuitem', { name: /deepseek-v4-pro/ })).toBeTruthy();
    fireEvent.change(search, { target: { value: 'no-such-model' } });
    expect(screen.getByText('No matching models')).toBeTruthy();
  });

  it('显示名:配置 displayName 优先;搜索兼容显示名;缺省回退 model;current 可按显示名命中', () => {
    render(
      <ModelMenu
        choices={[
          { id: 'liepin/glm-5.3-flash', model: 'glm-5.3-flash', displayName: 'GLM-5.3-FLASH', supportsImages: true },
          { id: 'liepin/glm-5.4', model: 'glm-5.4' },
        ]}
        current="GLM-5.3-FLASH"
        effort="medium"
        onPick={() => {}}
        onEffort={() => {}}
      />,
    );
    const shown = screen.getByRole('menuitem', { name: /GLM-5\.3-FLASH/ });
    expect(shown.className).toContain('current');
    expect(screen.getByRole('menuitem', { name: 'glm-5.4' })).toBeTruthy(); // 未配置显示名回退 model
    fireEvent.change(screen.getByLabelText('Search models'), { target: { value: 'GLM-5.3' } });
    expect(screen.getByRole('menuitem', { name: /GLM-5\.3-FLASH/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'glm-5.4' })).toBeNull();
  });

  it('顶部右侧模型管理入口:派发设置面板事件并回调宿主收口', () => {
    const onManage = vi.fn();
    const onPane = vi.fn();
    const handler = (e: Event): void => onPane((e as CustomEvent<string>).detail);
    window.addEventListener(OPEN_SETTINGS_PANE_EVENT, handler);
    try {
      mount({ onManage });
      fireEvent.click(screen.getByRole('button', { name: 'Manage models' }));
      expect(onManage).toHaveBeenCalledTimes(1);
      expect(onPane).toHaveBeenCalledWith('providers');
    } finally {
      window.removeEventListener(OPEN_SETTINGS_PANE_EVENT, handler);
    }
  });

  it('展开即定位到当前模型(scrollIntoView center,瞬跳)', () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    try {
      mount({ current: 'deepseek/deepseek-v4-pro' });
      expect(spy).toHaveBeenCalledWith({ block: 'center' });
      const target = spy.mock.instances[0] as unknown as HTMLElement;
      expect(target.classList.contains('current')).toBe(true);
      expect(target.textContent).toContain('deepseek-v4-pro');
    } finally {
      spy.mockRestore();
    }
  });

  it('限高内滚+三弹层同宽+搜索中性边框(用户裁定):项目规范样式', () => {
    const css = fs.readFileSync(path.resolve(__dirname, 'app.css'), 'utf8');
    expect(css).toMatch(/--composer-pop-w:\s*270px/);
    expect(css).toMatch(/\.model-menu\s*\{[^}]*width:\s*var\(--composer-pop-w\)/);
    expect(css).toMatch(/\.mode-pop\s*\{[^}]*width:\s*var\(--composer-pop-w\)/);
    expect(css).toMatch(/\.ctx-pop\s*\{[^}]*width:\s*var\(--composer-pop-w\)/);
    expect(css).toMatch(/\.model-menu\s*\{[^}]*max-height:\s*min\(56vh,\s*440px\)/);
    expect(css).toMatch(/\.model-menu-scroll\s*\{[^}]*overflow-y:\s*auto/);
    expect(css).toMatch(/\.model-menu-search:hover[^{]*\{[^}]*border-color:\s*var\(--border-strong\)/);
    expect(css).not.toMatch(/\.model-menu-search:focus-within\s*\{\s*border-color:\s*var\(--accent\)/);
  });
});

/** 筛选框下侧固定行（2026-12-11 用户裁定「sunx 群聊的模型框换成分组的，筛选框下侧固定一个
 *  跟随成员的选项」）：不参与搜索过滤、不随列表滚动，恒显；active=当前生效（✓）。 */
describe('ModelMenu leading 固定行（群聊「跟随成员」）', () => {
  it('leading 恒显于筛选区之下；不入 groups；active 带 ✓；点击回调；搜索不过滤它', () => {
    const onFollow = vi.fn();
    render(
      <ModelMenu
        choices={CHOICES}
        current="bigmodel/glm-5.3-flash"
        effort="medium"
        onPick={() => {}}
        onEffort={() => {}}
        leading={{ label: 'Follow members', active: true, onPick: onFollow }}
      />,
    );
    const lead = screen.getByRole('menuitem', { name: 'Follow members' });
    expect(lead.className).toContain('current'); // active=✓+强调色
    expect(lead.closest('.model-menu-leading')).not.toBeNull(); // 固定行容器在滚动区之外
    expect(lead.closest('.model-menu-scroll')).toBeNull();
    // 搜索过滤不影响固定行
    fireEvent.change(screen.getByLabelText('Search models'), { target: { value: 'no-such-model' } });
    expect(screen.getByRole('menuitem', { name: 'Follow members' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Follow members' }));
    expect(onFollow).toHaveBeenCalledTimes(1);
  });

  it('leading 缺席（主对话/欢迎页）不渲染固定行', () => {
    render(<ModelMenu choices={CHOICES} current={undefined} effort="medium" onPick={() => {}} onEffort={() => {}} />);
    expect(document.querySelector('.model-menu-leading')).toBeNull();
  });
});
