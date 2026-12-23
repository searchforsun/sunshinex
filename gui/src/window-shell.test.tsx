import { test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WindowControls, isWindowDragExcluded } from './window-shell';

/** 2026-12-10 用户裁定「手机不管开着还是收起都要显示 [|]——开着为了关闭,关闭为了开启」:
 *  web/移动端无 preload 窗控桥时簇内只有 [|];左菜单宽抽屉的隐簇(sx-drawer-wide)只许
 *  隐 −□× 组(sx-winbtns),[|] 是功能开关必须恒可达(旧整簇隐藏=窄屏把它一起藏掉)。 */

test('drag band 与弹窗排除：弹窗覆盖层内标题不触发拖窗/双击最大化', () => {
  const band = document.createElement('header');
  band.setAttribute('data-drag-band', '');
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  const title = document.createElement('div');
  title.className = 'dirpicker-head';
  modal.appendChild(title);
  band.appendChild(modal);
  document.body.appendChild(band);
  expect(isWindowDragExcluded(title)).toBe(true);
  expect(isWindowDragExcluded(band)).toBe(false);
  band.remove();
});

test('web/移动端:[|] 侧栏开关渲染且不属 −□× 隐簇组', () => {
  render(<WindowControls showSideToggle={true} onToggleRightSidebar={() => undefined} />);
  const btn = screen.getByRole('button', { name: 'toggle side panel' });
  expect(btn).toBeDefined();
  // 抽屉隐簇选择器只命中 sx-winbtns——[|] 不得落在其中(否则手机档又跟着消失)
  expect(btn.closest('.sx-winbtns')).toBeNull();
  expect(btn.closest('.sx-wincontrols')).not.toBeNull();
});

test('群聊页不渲染 [|](无右侧页签栏,入口在群聊顶栏)', () => {
  render(<WindowControls showSideToggle={true} onToggleRightSidebar={() => undefined} groupChat={true} />);
  expect(screen.queryByRole('button', { name: 'toggle side panel' })).toBeNull();
});

test('showSideToggle=false 不渲染 [|](欢迎/设置/定时任务层内不占位)', () => {
  render(<WindowControls showSideToggle={false} onToggleRightSidebar={() => undefined} />);
  expect(screen.queryByRole('button', { name: 'toggle side panel' })).toBeNull();
});
