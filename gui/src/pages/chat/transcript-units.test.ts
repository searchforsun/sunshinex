import { describe, it, expect } from 'vitest';
import type { ChatEntry } from '../../chat-reducer';
import { dayUnitSpans, isSegmentEntry, prefixOffsets, reuseUnchangedSpans, sliceRange, unitEstimate } from './transcript-units';
import type { UnitSpan } from './transcript-units';

/** 2026-11-18 结构性改造第一层:转录块模型(纯投影)单测。
 *  块的划分口径必须与 DayGroupBlock 的节点装配循环逐条一致——否则虚拟窗口按块切片时会
 *  劈开工具折叠段/丢日分隔/多出旁白。 */

const e = (key: string, kind: ChatEntry['kind'], md = ''): ChatEntry => ({ key, kind, md, seq: 1, ts: 0 }) as unknown as ChatEntry;
const isCmd = (x: ChatEntry): boolean => x.kind === 'tool' && typeof x.name === 'string' && x.name.startsWith('/');
const officeHidden = (k: ChatEntry['kind'], md: string): boolean => k === 'notice' && md.startsWith('office:');

describe('转录块模型:块划分(镜像 DayGroupBlock 聚合规则)', () => {
  it('日分隔行 2026-12-10 退役后不再产块;命令/run/用户/正文各成单块', () => {
    const entries = [e('u1', 'user', 'hi'), e('r1', 'run'), e('c1', 'tool'), e('a1', 'assistant', 'ok')];
    // 命令三态行:tool + name 以 / 开头
    (entries[2] as unknown as { name: string }).name = '/plan';
    const spans = dayUnitSpans(0, entries, new Set(), false, isCmd, officeHidden);
    expect(spans.map((s) => [s.kind, s.key, s.start, s.end])).toEqual([
      ['user', 'u1', 0, 1],
      ['run', 'r1', 1, 2],
      ['cmd', 'c1', 2, 3],
      ['assistant', 'a1', 3, 4],
    ]);
  });

  it('带 MCP Apps ui 的工具行随工具段折叠，HTML 作为独立正文块排在段后', () => {
    const uiTool = { ...e('t2', 'tool'), ui: { server: 'srv', resourceUri: 'ui://demo/app.html' } } as ChatEntry;
    const entries = [e('t1', 'thinking'), uiTool, e('a1', 'assistant', 'done')];
    const hidden = new Set(['t1', 't2']);
    const spans = dayUnitSpans(0, entries, hidden, false, isCmd, officeHidden);
    expect(spans.map((s) => [s.kind, s.key, s.start, s.end])).toEqual([
      ['seg', 'seg:t1', 0, 2],
      ['app', 'app:t2', 1, 2],
      ['assistant', 'a1', 2, 3],
    ]);
    expect(isSegmentEntry(uiTool, hidden)).toBe(true);
    expect(spans[1]!.est).toBe(460);
  });

  it('连续工具/思考聚成一段;hidden 态相异处断段(运行中折叠留出的末条独立成段)', () => {
    const hidden = new Set(['t1', 'th1']);
    const entries = [e('t1', 'tool'), e('th1', 'thinking'), e('t2', 'tool'), e('u1', 'user', 'next')];
    const spans = dayUnitSpans(2, entries, hidden, false, isCmd, officeHidden);
    expect(spans.map((s) => [s.kind, s.key, s.start, s.end])).toEqual([
      ['seg', 'seg:t1', 0, 2],
      ['seg', 'seg:t2', 2, 3],
      ['user', 'u1', 3, 4],
    ]);
    expect(spans[0]!.group).toBe(2);
  });

  it('折叠态正文/用户/旁白并入折叠段(与工具同段);notice 非折叠态独立成块', () => {
    const hidden = new Set(['t1', 'a1', 'n1', 't2']);
    const entries = [e('t1', 'tool'), e('a1', 'assistant', 'mid'), e('n1', 'notice', 'x'), e('t2', 'tool'), e('n2', 'notice', 'visible')];
    const spans = dayUnitSpans(0, entries, hidden, false, isCmd, officeHidden);
    expect(spans.map((s) => [s.kind, s.key, s.start, s.end])).toEqual([
      ['seg', 'seg:t1', 0, 4],
      ['assistant', 'n2', 4, 5],
    ]);
    expect(isSegmentEntry(entries[1]!, hidden)).toBe(true); // 折叠态 assistant 并入段
    expect(isSegmentEntry(entries[4]!, hidden)).toBe(false); // 可见 notice 独立
  });

  it('办公模式隐藏旁白整条跳过且不断段;无日分隔块(2026-12-10 退役)', () => {
    const entries = [e('t1', 'tool'), e('n1', 'notice', 'office:cfg'), e('t2', 'tool')];
    const spans = dayUnitSpans(1, entries, new Set(), true, isCmd, officeHidden);
    expect(spans).toHaveLength(1);
    expect([spans[0]!.kind, spans[0]!.start, spans[0]!.end]).toEqual(['seg', 0, 3]);
  });

  it('内容估算:按视觉行数随文长放大且不高估、CJK 记双宽、折叠段估 0(2026-11-26 折叠段整段不可见)', () => {
    const long = 'x'.repeat(3000); // 无换行长文:按 88 半角宽/行折行
    const entries = [e('u1', 'user', long), e('a1', 'assistant', long), e('t1', 'tool', long)];
    const spans = dayUnitSpans(0, entries, new Set(['t1']), false, isCmd, officeHidden);
    const byKey = new Map(spans.map((s) => [s.key, s]));
    // 3000 半角字符 ≈ 35 视觉行 × 22px + 头高:随长度放大,但不再按旧口径 0.7px/字高估 2-3 倍
    // (高估=spacer 空洞超 overscan → 滑动白屏,见 transcript-units estLines 注)
    const estA = byKey.get('a1')!.est!;
    expect(estA).toBeGreaterThan(150 + 500);
    expect(estA).toBeLessThan(1200);
    // 用户气泡长文默认限高折叠(CollapsibleBubble max-height 168+气泡内距/展开钮行实测块高 279):
    // 估算按折叠后高度,与真实排版一致——避免未挂载时 spacer 虚高数百 px、挂载换界回钉跳变
    expect(byKey.get('u1')!.est!).toBe(279);
    expect(byKey.get('seg:t1')!.est).toBe(0); // 整段折叠=不可见(0 高;旧 44 会在尾部留空洞)
    // 显式 0 估算生效(不回落默认常数 44)
    expect(unitEstimate('seg', undefined, 0)).toBe(0);
    // 简洁模式未折叠段只露折叠头(26) vs 非简洁/展开体按行数放大
    const tools = [e('t2', 'tool'), e('t3', 'tool')];
    (tools[0] as unknown as { name: string }).name = 'exec';
    (tools[1] as unknown as { name: string }).name = 'read';
    const spConcise = dayUnitSpans(0, tools, new Set(), false, isCmd, officeHidden, true);
    const spFull = dayUnitSpans(0, tools, new Set(), false, isCmd, officeHidden, false);
    expect(spConcise[0]!.est).toBe(26);
    expect(spFull[0]!.est!).toBeGreaterThan(60);
    // 显式换行=行数直算;CJK/全角记 2 宽(50 字/行折成 2 视觉行)
    const ascii30 = Array.from({ length: 30 }, () => 'x'.repeat(60)).join('\n');
    const cjk30 = Array.from({ length: 30 }, () => '中'.repeat(50)).join('\n');
    const sp2 = dayUnitSpans(0, [e('a2', 'assistant', ascii30), e('a3', 'assistant', cjk30)], new Set(), false, isCmd, officeHidden);
    const byKey2 = new Map(sp2.map((s) => [s.key, s]));
    expect(byKey2.get('a2')!.est!).toBe(120 + 30 * 22);
    expect(byKey2.get('a3')!.est!).toBe(120 + 60 * 22);
    // 前缀和吃 est + 块间 flex gap(8);实测值仍优先
    const off = prefixOffsets(spans, new Map());
    expect(off[2]! - off[1]!).toBe(byKey.get('a1')!.est! + 8);
    const off2 = prefixOffsets(spans, new Map([['a1', 42]]));
    expect(off2[2]! - off2[1]!).toBe(42 + 8);
    // 整段折叠 seg 高 0:margin-top:-8 抵消前一个 gap,占用 0
    const segHidden = dayUnitSpans(0, [e('t1', 'tool')], new Set(['t1']), false, isCmd, officeHidden);
    expect(prefixOffsets(segHidden, new Map([['seg:t1', 0]]))).toEqual([0, 0]);
  });
});

describe('转录块模型:高度前缀与视口切片', () => {
  const spans: UnitSpan[] = [
    { key: 'a', kind: 'day', group: 0, start: 0, end: 0, label: 'd' }, // 估算 46
    { key: 'b', kind: 'user', group: 0, start: 0, end: 1, label: '' }, // 估算 96(实测 200)
    { key: 'c', kind: 'seg', group: 0, start: 1, end: 3, label: '' }, // 实测 50
    { key: 'd', kind: 'assistant', group: 0, start: 3, end: 4, label: '', entryKind: 'assistant' }, // 估算 150
  ];

  it('实测优先、缺省估算;前缀和=块顶偏移', () => {
    const heights = new Map([['b', 200], ['c', 50]]);
    // 每块占用 = 高 + 块间距 8(a=46+8,b=200+8,c=50+8,d=150+8)
    expect(prefixOffsets(spans, heights)).toEqual([0, 54, 262, 320, 478]);
    expect(prefixOffsets(spans, new Map())).toEqual([0, 54, 158, 210, 368]);
    expect(unitEstimate('assistant', 'notice')).toBe(48);
  });

  it('切片含 overscan;底部贴底时取尾部;视口上方块不挂', () => {
    const offsets = prefixOffsets(spans, new Map([['b', 200], ['c', 50]])); // [0,54,262,320,478]
    // 视口 100,滚动到 150:可见块 = b(54-262);overscan 0
    expect(sliceRange(offsets, 150, 100, 0)).toEqual({ first: 1, last: 2 });
    // overscan 120:首块前探到 a(46+120>150→a 的 bottom 46 不大于 lo=30... lo=30 → a(bottom 46)>30 → first=0)
    expect(sliceRange(offsets, 150, 100, 120)).toEqual({ first: 0, last: 4 });
    // 贴底:scrollTop=346,视口 100 → 末块 d 覆盖 [296,446),top=346 落在 c 之后 → first=3
    expect(sliceRange(offsets, 346, 100, 0)).toEqual({ first: 3, last: 4 });
    // 顶部:scrollTop 0 → first=0,视口 100 只覆盖 a(0-46)与 b(46-246)→ 末块 2
    expect(sliceRange(offsets, 0, 100, 0)).toEqual({ first: 0, last: 2 });
  });

  it('空列表/单块边界', () => {
    expect(sliceRange([0], 0, 500, 0)).toEqual({ first: 0, last: 0 });
    const one = prefixOffsets([spans[1]!], new Map());
    expect(sliceRange(one, 0, 100, 0)).toEqual({ first: 0, last: 1 });
    expect(sliceRange(one, 900, 100, 0)).toEqual({ first: 0, last: 1 }); // 越界钳到唯一块
  });
});

describe('块 identity 复用(2026-11-19 流式组重切不整组重渲)', () => {
  const mk = (entries: ChatEntry[], hidden = new Set<string>()): UnitSpan[] =>
    dayUnitSpans(0, entries, hidden, false, isCmd, officeHidden);

  it('只有成员引用真变的块换新 span,其余沿用旧对象', () => {
    const u1 = e('u1', 'user', 'a');
    const a1 = e('a1', 'assistant', 'old');
    const u2 = e('u2', 'user', 'b');
    const oldEntries = [u1, a1, u2];
    const oldSpans = mk(oldEntries);
    const changed = e('a1', 'assistant', 'new'); // 流式尾块:key 同、对象换新
    const newEntries = [u1, changed, u2];
    const fresh = mk(newEntries);
    const out = reuseUnchangedSpans(fresh, oldSpans, oldEntries, newEntries);
    expect(out[0]).toBe(oldSpans[0]); // u1 未变
    expect(out[1]).not.toBe(oldSpans[1]); // a1 真变
    expect(out[2]).toBe(oldSpans[2]); // u2 未变
  });

  it('折叠段:段内成员不变则整段复用,任一成员变化即整段换新', () => {
    const t1 = e('t1', 'tool');
    const t2 = e('t2', 'tool');
    const u1 = e('u1', 'user', 'hi');
    const oldEntries = [t1, t2, u1];
    const oldSpans = mk(oldEntries);
    // 段成员引用全同(数组重排但对象未换):整段复用
    const same = [t1, t2, u1];
    const sameOut = reuseUnchangedSpans(mk(same), oldSpans, oldEntries, same);
    expect(sameOut[0]).toBe(oldSpans[0]);
    expect(sameOut[1]).toBe(oldSpans[1]);
    // 段内 t2 流式换新:段换新,后面的用户条仍复用
    const t2new = e('t2', 'tool');
    const changed = [t1, t2new, u1];
    const changedOut = reuseUnchangedSpans(mk(changed), oldSpans, oldEntries, changed);
    expect(changedOut[0]).not.toBe(oldSpans[0]);
    expect(changedOut[1]).toBe(oldSpans[1]);
  });

  it('开头插入使 start 平移时按条目引用仍复用(日分隔行 2026-12-10 退役后无零成员首块)', () => {
    const u1 = e('u1', 'user', 'a');
    const u2 = e('u2', 'user', 'b');
    const oldEntries = [u1, u2];
    const oldSpans = dayUnitSpans(0, oldEntries, new Set(), false, isCmd, officeHidden);
    const u0 = e('u0', 'user', 'z');
    const inserted = [u0, u1, u2];
    const fresh = dayUnitSpans(0, inserted, new Set(), false, isCmd, officeHidden);
    const out = reuseUnchangedSpans(fresh, oldSpans, oldEntries, inserted);
    expect(out[0]).not.toBe(oldSpans[0]); // u0 新块
    expect(out[1]).toBe(oldSpans[0]); // u1(start 0→1)按引用命中
    expect(out[2]).toBe(oldSpans[1]); // u2 同理
  });
});
