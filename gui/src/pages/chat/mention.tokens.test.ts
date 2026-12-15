import { describe, expect, it } from 'vitest';
import { splitMentionTokens } from './mention';

describe('$ / # 软引用 token（spec 2026-11-04 §3.1）', () => {
  it('$id 命中为 agent token（词边界）', () => {
    expect(splitMentionTokens('让 $devx 亲自写').find((t) => t.kind === 'agent')).toEqual({ text: '$devx', kind: 'agent' });
  });
  it('#id 命中为 team token', () => {
    expect(splitMentionTokens('#fullstack-delivery 交付这个特性').find((t) => t.kind === 'team')).toEqual({ text: '#fullstack-delivery', kind: 'team' });
  });
  it('# 后大写不命中（#L30 行锚不误伤）', () => {
    expect(splitMentionTokens('见 [a L30](./a.ts#L30) 与 #Title').every((t) => t.kind !== 'team' && t.kind !== 'agent')).toBe(true);
  });
  it('$var 粘贴文本不命中（需词边界起手）', () => {
    expect(splitMentionTokens('export PATH=$PATH/bin').every((t) => t.kind !== 'agent')).toBe(true);
  });
  it('同一消息多引用各自成 token', () => {
    const kinds = splitMentionTokens('#t1 加 $a1').filter((t) => t.kind === 'team' || t.kind === 'agent').map((t) => t.kind);
    expect(kinds).toEqual(['team', 'agent']);
  });
  it('既有 / 词法不回归(正则旗改动 i→显式 a-zA-Z 的等价钉)', () => {
    expect(splitMentionTokens('/cmd x').find((t) => t.text === '/cmd')).toEqual({ text: '/cmd', kind: 'cmd' });
    // 2026-11-05 用户二次裁定:行中 /word = skill 芯片照亮(视觉),「普通文本」仅指派发语义
    expect(splitMentionTokens('a /sk b').find((t) => t.text === '/sk')).toEqual({ text: '/sk', kind: 'skill' });
  });
  it('B-P1 命名空间:/软引用词法放行冒号(全名 /sunshinex:bro 整枚 token,不截断成 /sunshinex)', () => {
    // spec §9.2 双冒号词法锚:换回旧词法(不含 :)即红
    expect(splitMentionTokens('a /sunshinex:bro b').find((t) => t.text === '/sunshinex:bro')).toEqual({ text: '/sunshinex:bro', kind: 'skill' });
    expect(splitMentionTokens('/sunshinex:bro 帮我').find((t) => t.text === '/sunshinex:bro')).toEqual({ text: '/sunshinex:bro', kind: 'cmd' });
  });
});
