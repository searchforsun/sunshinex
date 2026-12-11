import { describe, it, expect, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ArtifactsStrip } from './ArtifactsStrip';
import { applyArtifactCards } from '../../artifact-cards';
import { setLanguage } from '../../i18n';
import type { Artifact } from '../../artifacts';

const conn = {} as never;

function arts(n: number): Artifact[] {
  return Array.from({ length: n }, (_, i) => ({ kind: 'file' as const, path: `f${i}.md`, source: 'write' as const }));
}

/** 折叠阈值 4 + 设置页开关(2026-11-16 用户裁定「产物默认显示 4 个,显示更多」「设置页可以控制
 *  产物显隐开关」) */

describe('ArtifactsStrip 折叠与显隐', () => {
  beforeEach(() => {
    localStorage.clear();
    setLanguage('en');
    applyArtifactCards(true);
  });

  it('默认首屏 4 张;6 张时出「Show more」,点开全显并转「Collapse」', () => {
    render(<ArtifactsStrip artifacts={arts(6)} conn={conn} />);
    expect(document.querySelectorAll('.sx-artifacts-card')).toHaveLength(4);
    const more = screen.getByText('Show more');
    fireEvent.click(more);
    expect(document.querySelectorAll('.sx-artifacts-card')).toHaveLength(6);
    expect(screen.getByText('Collapse')).toBeDefined();
  });

  it('不足 5 张不折叠(无 Show more)', () => {
    render(<ArtifactsStrip artifacts={arts(4)} conn={conn} />);
    expect(document.querySelectorAll('.sx-artifacts-card')).toHaveLength(4);
    expect(screen.queryByText('Show more')).toBeNull();
  });

  it('设置页关掉产物卡→卡区整块不渲染', () => {
    applyArtifactCards(false);
    const { container } = render(<ArtifactsStrip artifacts={arts(3)} conn={conn} />);
    expect(container.querySelector('.sx-artifacts')).toBeNull();
    applyArtifactCards(true);
  });

  it('远程连接模式隐藏文件产物本地编辑器下拉 ▾，url/command 产物保留 ▾', () => {
    sessionStorage.setItem('sx-expose', '1');
    try {
      render(
        <ArtifactsStrip
          artifacts={[
            { kind: 'file', path: 'doc.md', source: 'write' },
            { kind: 'url', url: 'https://example.com', source: 'tool' },
          ]}
          conn={conn}
        />,
      );
      const cards = document.querySelectorAll('.sx-artifacts-card');
      expect(cards).toHaveLength(2);
      expect(cards[0]!.querySelector('.sx-artifacts-openbtn')).not.toBeNull();
      expect(cards[0]!.querySelector('.sx-artifacts-caret')).toBeNull(); // file 隐藏桌面编辑器下拉
      expect(cards[1]!.querySelector('.sx-artifacts-caret')).not.toBeNull(); // url 保留浏览器打开
    } finally {
      sessionStorage.removeItem('sx-expose');
    }
  });

  it('远程工作区 root(Task 14,spec §9):file 产物本地编辑器下拉 ▾ 隐藏,url 产物保留(不经远程暴露模式)', () => {
    render(
      <ArtifactsStrip
        artifacts={[
          { kind: 'file', path: 'doc.md', source: 'write' },
          { kind: 'url', url: 'https://example.com', source: 'tool' },
        ]}
        conn={conn}
        root="ssh://h1/home/u/proj"
      />,
    );
    const cards = document.querySelectorAll('.sx-artifacts-card');
    expect(cards).toHaveLength(2);
    expect(cards[0]!.querySelector('.sx-artifacts-openbtn')).not.toBeNull(); // 应用内预览主钮保留
    expect(cards[0]!.querySelector('.sx-artifacts-caret')).toBeNull(); // 桌面编辑器下拉隐藏(远程根 400 双保险)
    expect(cards[1]!.querySelector('.sx-artifacts-caret')).not.toBeNull(); // url 保留浏览器打开
  });
});
