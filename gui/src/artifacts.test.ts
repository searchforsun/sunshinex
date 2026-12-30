import { describe, expect, it } from 'vitest';
import { artifactKey, artifactKindLabel, artifactTitleOf, extOf, isDeliverablePath, type Artifact } from './artifacts';

/** 产物共享面(2026-11-12 spec §3.2;2026-11-14 kind 化):三类判别 + 类目标签 + 身份键 */

describe('产物分类器与标签', () => {
  it('extOf:反斜杠/嵌套/点开头顶格', () => {
    expect(extOf('docs\\a\\b.md')).toBe('md'); // 反斜杠归一
    expect(extOf('报告.MD')).toBe('md');
    expect(extOf('dir/.hidden')).toBeUndefined();
    expect(extOf('README')).toBeUndefined();
  });
  it('isDeliverablePath 与内核白名单同形', () => {
    expect(isDeliverablePath('docs/a.md')).toBe(true);
    expect(isDeliverablePath('src/index.ts')).toBe(false);
  });
  it('artifactKindLabel:file=类目·大写扩展名,url=网站,command=命令(随界面语言)', () => {
    expect(artifactKindLabel({ kind: 'file', path: 'docs/TECH-DEBT-LOG.md', source: 'write' })).toBe('Document · MD');
    expect(artifactKindLabel({ kind: 'file', path: 'shot.png', source: 'bash' })).toBe('Image · PNG');
    expect(artifactKindLabel({ kind: 'file', path: '数据.xlsx', source: 'bash' })).toBe('Spreadsheet · XLSX');
    expect(artifactKindLabel({ kind: 'file', path: 'deck.pptx', source: 'write' })).toBe('Slides · PPTX');
    expect(artifactKindLabel({ kind: 'url', url: 'http://localhost:7788', source: 'tool' })).toBe('Website');
    expect(artifactKindLabel({ kind: 'command', command: 'python main.py', source: 'tool' })).toBe('Command');
    // 非交付物扩展名/无扩展名路径不得抛错(全局搜索会扫描全部历史产物)
    expect(artifactKindLabel({ kind: 'file', path: 'src/index.ts', source: 'tool' })).toBe('File · TS');
    expect(artifactKindLabel({ kind: 'file', path: 'README', source: 'tool' })).toBe('File');
  });
  it('artifactTitleOf:title 优先,缺省 file=基名/url=主机+路径/command=首段', () => {
    expect(artifactTitleOf({ kind: 'file', path: 'docs/a.md', source: 'write' })).toBe('a.md');
    expect(artifactTitleOf({ kind: 'file', path: 'docs/a.md', source: 'write', title: '主文档' })).toBe('a.md'); // 2026-11-14 用户裁定:首行展示原始名称,title 不抢占
    expect(artifactTitleOf({ kind: 'url', url: 'http://localhost:7788/play', source: 'tool' })).toBe('http://localhost:7788/play');
    expect(artifactTitleOf({ kind: 'command', command: 'python main.py --dev', source: 'tool' })).toBe('python main.py --dev');
  });
  it('artifactKey:file=path 归一/url=原串/command=trim', () => {
    const a: Artifact = { kind: 'file', path: 'docs\\a.md', source: 'write' };
    const b: Artifact = { kind: 'file', path: 'docs/a.md', source: 'edit' };
    expect(artifactKey(a)).toBe(artifactKey(b));
    expect(artifactKey({ kind: 'url', url: 'http://x', source: 'tool' })).toBe('u:http://x');
    expect(artifactKey({ kind: 'command', command: '  run  ', source: 'tool' })).toBe('c:run');
  });
});
