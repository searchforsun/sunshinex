import { describe, it, expect } from 'vitest';
import { hasUnclosedFence, PENDING_IMAGE_SRC, sealPartialImage, sealPartialLinks, streamMdBlocks, streamMdCut, unclosedFenceLang } from './stream-md';

describe('hasUnclosedFence', () => {
  it('无围栏 / 已闭合 → false', () => {
    expect(hasUnclosedFence('hello\n\nworld')).toBe(false);
    expect(hasUnclosedFence('```ts\nconst a = 1;\n```\n\nok')).toBe(false);
    expect(hasUnclosedFence('```mermaid\ngraph TD; A-->B\n```')).toBe(false);
  });

  it('未闭合 → true', () => {
    expect(hasUnclosedFence('```mermaid\nstateDiagram-v2\n')).toBe(true);
    expect(hasUnclosedFence('前置\n\n```ts\nconst a = ')).toBe(true);
  });

  it('围栏内空行仍算未闭合', () => {
    expect(hasUnclosedFence('```mermaid\nstateDiagram-v2\n\n[*] --> pending\n')).toBe(true);
  });
});

describe('streamMdCut', () => {
  it('普通空行切分', () => {
    expect(streamMdCut('一段。\n\n二段')).toEqual({ head: '一段。', tail: '二段' });
  });

  it('空行后接列表/引用/缩进续行不切——整块留在尾块，避免拆散列表/编号重置/引用段距跳动', () => {
    expect(streamMdCut('- 一\n\n- 二')).toEqual({ head: '', tail: '- 一\n\n- 二' });
    expect(streamMdCut('1. 一\n\n2. 二')).toEqual({ head: '', tail: '1. 一\n\n2. 二' });
    expect(streamMdCut('> 一\n\n> 二')).toEqual({ head: '', tail: '> 一\n\n> 二' });
    expect(streamMdCut('段\n\n  续行')).toEqual({ head: '', tail: '段\n\n  续行' });
    // 列表结束后的普通段落=安全边界：整个列表成头块
    expect(streamMdCut('- 一\n\n- 二\n\n普通段')).toEqual({ head: '- 一\n\n- 二', tail: '普通段' });
  });

  it('mermaid 围栏内空行不切断——整段留尾,防半截源码外泄', () => {
    const md = [
      '说明\n\n```mermaid',
      'stateDiagram-v2',
      '',
      '[*] --> pending',
      '',
      'state "terminal 终态" as terminal',
    ].join('\n');
    const { head, tail } = streamMdCut(md);
    expect(head).toBe('说明');
    expect(tail.startsWith('```mermaid')).toBe(true);
    expect(tail).toContain('state "terminal 终态"');
    expect(hasUnclosedFence(tail)).toBe(true);
  });

  it('围栏闭合后可在后续空行晋升', () => {
    const md = '前置\n\n```mermaid\ngraph TD; A-->B\n```\n\n后文';
    expect(streamMdCut(md)).toEqual({
      head: '前置\n\n```mermaid\ngraph TD; A-->B\n```',
      tail: '后文',
    });
  });

  it('全文在未闭合围栏内 → 头空尾满', () => {
    const md = '```mermaid\nstateDiagram-v2\n\n[*] --> a\n';
    expect(streamMdCut(md)).toEqual({ head: '', tail: md });
  });
});

describe('streamMdBlocks(稳定分块)', () => {
  it('多个安全空行切成完成块序列+尾块；列表/未闭合围栏不切断', () => {
    expect(streamMdBlocks('一段\n\n二段\n\n三段')).toEqual({ blocks: ['一段', '二段'], tail: '三段', starts: [0, 4], tailStart: 8 });
    expect(streamMdBlocks('- 一\n\n- 二\n\n普通段')).toEqual({ blocks: ['- 一\n\n- 二'], tail: '普通段', starts: [0], tailStart: 10 });
    expect(streamMdBlocks('A\n\n```ts\nconst x = 1')).toEqual({ blocks: ['A'], tail: '```ts\nconst x = 1', starts: [0], tailStart: 3 });
    expect(streamMdBlocks('A\n\n')).toEqual({ blocks: ['A'], tail: '', starts: [0], tailStart: 3 });
  });
});

describe('sealPartialImage(流式尾块半截图片语法不外露原文)', () => {
  const P = `](${PENDING_IMAGE_SRC})`;
  it('各书写阶段 → 占位图;alt 写完才保留', () => {
    expect(sealPartialImage('截图如下:![')).toBe(`截图如下:![${P}`);
    expect(sealPartialImage('截图如下:![桌面截')).toBe(`截图如下:![${P}`);
    expect(sealPartialImage('截图如下:![桌面截图]')).toBe(`截图如下:![桌面截图${P}`);
    expect(sealPartialImage('截图如下:![桌面截图](C:\\Users\\a\\shot')).toBe(`截图如下:![桌面截图${P}`);
  });
  it('末字符单个 ! 先藏一帧(可能是图片起笔)', () => {
    expect(sealPartialImage('完成!')).toBe('完成');
  });
  it('已闭合图片/非图片文本/代码内原样', () => {
    expect(sealPartialImage('![a](b.png) 之后的字')).toBe('![a](b.png) 之后的字');
    expect(sealPartialImage('![a](b.png)')).toBe('![a](b.png)');
    expect(sealPartialImage('用 `![alt](')).toBe('用 `![alt](');
    expect(sealPartialImage('```md\n![alt](')).toBe('```md\n![alt](');
    expect(sealPartialImage('![a\n下一行')).toBe('![a\n下一行');
  });
});

describe('stream-md 4A-2 linear scan & unclosedFenceLang', () => {
  it('identifies unclosed fence language and returns null when closed', () => {
    expect(unclosedFenceLang('plain text')).toBeNull();
    expect(unclosedFenceLang('```ts\nconst x = 1;')).toBe('ts');
    expect(unclosedFenceLang('```MERMAID\ngraph TD\nA-->B')).toBe('mermaid');
    expect(unclosedFenceLang('```\nno lang')).toBe('');
    expect(unclosedFenceLang('```ts\nconst x = 1;\n```\nafter')).toBeNull();
  });

  it('handles 200KB unclosed fence with 500 blank lines in single pass without splitting', () => {
    const body = Array.from({ length: 500 }, (_, i) => `const line${i} = "${'x'.repeat(380)}";`).join('\n\n');
    const md = `intro paragraph\n\n\`\`\`ts\n${body}`;
    const cut = streamMdCut(md);
    expect(cut.head).toBe('intro paragraph');
    expect(cut.tail.startsWith('```ts\n')).toBe(true);
    expect(unclosedFenceLang(cut.tail)).toBe('ts');
  });
});


describe('sealPartialLinks(流式尾块半截链接不外露原始目标字段)', () => {
  it('文件夹/文件/实体链接半截 → 藏目标只留标签;闭合后正常渲染', () => {
    expect(sealPartialLinks('参考 [报告](D:/a/report')).toBe('参考 报告');
    expect(sealPartialLinks('看 [会话](session:sess_1')).toBe('看 会话');
    expect(sealPartialLinks('看 [目录](src/my dir/')).toBe('看 目录');
    expect(sealPartialLinks('看 [链接](<D:/a b')).toBe('看 链接');
    expect(sealPartialLinks('看 [图](D:/a(1)')).toBe('看 图');
    expect(sealPartialLinks('看 [x](D:/a(b')).toBe('看 x');
    expect(sealPartialLinks('前文\n看 [任务](board:t7')).toBe('前文\n看 任务');
    expect(sealPartialLinks('[](')).toBe('');
  });
  it('标签按纯文本转义;图片半截交图片分支;已闭合/普通括号/行内码/围栏内原样', () => {
    expect(sealPartialLinks('看 [a*b_c](x')).toBe('看 a\\*b\\_c');
    expect(sealPartialLinks('![图](D:/a')).toBe('![图](D:/a');
    expect(sealPartialLinks('看 [完整](session:s1) 后续')).toBe('看 [完整](session:s1) 后续');
    expect(sealPartialLinks('看 [普通] 文本')).toBe('看 [普通] 文本');
    expect(sealPartialLinks('用 `[x](D:/a')).toBe('用 `[x](D:/a');
    expect(sealPartialLinks('```\n[x](D:/a')).toBe('```\n[x](D:/a');
  });
});
