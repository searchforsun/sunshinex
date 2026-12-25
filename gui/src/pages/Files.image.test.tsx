import { test, expect } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Files } from './Files';
import type { Connection } from '../connection';
import type { FileResp } from '../connection-types';

/** 2026-10-26 侧栏预览:图片扩展名(type=image 载荷)→ dataURL 直显替代源码视图;
 *  复制/换行/md 预览对图片无意义全部让位;文本文件回归源码视图。
 *  2026-12-22 预览/换行/复制三动作收进 ⋯ 菜单(嵌内容区的悬浮图标钮 hover 反复闪断)——断言改菜单行。 */

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUg=='; // PNG 魔数前缀的占位 base64

function connOf(resp: FileResp): Connection {
  return { readFile: () => Promise.resolve(resp) } as unknown as Connection;
}

/** ⋯ 菜单行标签读取单点(portal 面板内 .sx-menuitem 文本序) */
function menuItemLabels(): string[] {
  const menu = document.querySelector('[role="menu"]');
  return menu !== null ? [...menu.querySelectorAll('.sx-menuitem')].map((el) => el.textContent ?? '') : [];
}

test('Files 图片文件:dataURL 直显(居中+棋盘格垫底),⋯ 菜单含路径复制与另存为', async () => {
  render(<Files conn={connOf({ path: 'C:/w/shot.png', type: 'image', content: '', mime: 'image/png', data: PNG_B64 })} sessionId="s1" initialPath="shot.png" />);
  await waitFor(() => expect(document.querySelector('[aria-label="file content"] img')).not.toBeNull());
  const img = document.querySelector('[aria-label="file content"] img') as HTMLImageElement;
  expect(img.getAttribute('src')).toBe(`data:image/png;base64,${PNG_B64}`);
  expect(img.style.objectFit).toBe('contain'); // 适配视口(棋盘格垫底为视觉面,jsdom cssstyle 不解析 conic-gradient,实机目验)
  // 图片面对预览/换行/复制三动作无意义:⋯ 菜单只出路径复制两行(2026-12-22 三动作收进菜单)
  fireEvent.click(screen.getByRole('button', { name: 'path actions' }));
  await waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
  expect(menuItemLabels()).toEqual(['Copy absolute path', 'Copy relative path', 'Save as…']);
});

test('Files 文本文件:⋯ 菜单含复制/换行行,非 md 无预览行', async () => {
  render(<Files conn={connOf({ path: 'C:/w/hello.ts', type: 'file', content: 'const x = 1;\n' })} sessionId="s1" initialPath="hello.ts" />);
  fireEvent.click(await screen.findByRole('button', { name: 'path actions' }));
  await waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
  const labels = menuItemLabels();
  expect(labels).toContain('Copy');
  expect(labels).toContain('Wrap long lines');
  expect(labels[labels.length - 1]).toBe('Save as…'); // 中间分割线后最后一项
  expect(labels).not.toContain('Preview'); // 非 md:预览切换项不出
  expect(document.querySelector('.files-md img')).toBeNull();
});
