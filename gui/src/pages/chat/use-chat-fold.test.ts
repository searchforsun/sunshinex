import { describe, it, expect } from 'vitest';
import { collapsedHiddenKeys, isMidRunInsert } from './use-chat-fold';
import type { ChatEntry } from '../../chat-reducer';

const e = (key: string, kind: ChatEntry['kind']): ChatEntry => ({ key, kind, md: '', ts: 0, seq: 0 } as unknown as ChatEntry);

describe('collapsedHiddenKeys 折叠区间边界', () => {
  it('user 条起新段:其后工具行不折进上一轮折叠区(2026-10-31「/compact 三态行不显示」钉)', () => {
    // 新开场后下一帧必先 model-start(=r2);前瞻见 run 即判定非轮内插入
    const entries = [e('r1', 'run'), e('t1', 'tool'), e('a1', 'assistant'), e('u2', 'user'), e('r2', 'run'), e('t2', 'tool')];
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect(hidden.has('t1')).toBe(true); // 上一轮工具行按折叠隐藏
    expect(hidden.has('u2')).toBe(false); // 终答后的新开场用户条可见
    expect(hidden.has('t2')).toBe(false); // 新 run 未折叠→其后工具可见
  });
  it('斜杠命令行=系统提示行,即便落在折叠区内也不隐藏(2026-10-31 裁定「不受工具折叠影响」)', () => {
    const cmd = { ...e('cmd', 'tool'), name: '/compact' } as ChatEntry;
    const hidden = collapsedHiddenKeys([e('r1', 'run'), e('t1', 'tool'), cmd], new Set(['r1']));
    expect(hidden.has('t1')).toBe(true);
    expect(hidden.has('cmd')).toBe(false);
  });
  it('轮内插入不上折叠行且不复位 hide:其后工具/成员消息仍折;终答后新开场不折', () => {
    const insert = e('u-ins', 'user');
    const peer = { ...e('msg', 'notice'), md: '[w1 → lead] 做完了' } as ChatEntry;
    const other = { ...e('n1', 'notice'), md: 'hello' } as ChatEntry;
    const entries = [
      e('r1', 'run'),
      e('t1', 'tool'),
      insert,
      peer,
      other,
      e('t2', 'tool'),
      e('a1', 'assistant'),
      e('u2', 'user'),
    ];
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect(hidden.has('t1')).toBe(true);
    expect(hidden.has('u-ins')).toBe(false); // 插入可见、不进折叠行
    expect(hidden.has('msg')).toBe(false); // 成员消息同插入:可见、不进折叠行
    expect(hidden.has('n1')).toBe(false); // 普通旁白保留
    expect(hidden.has('t2')).toBe(true); // 插入后工具仍折(不因插入复位 hide)
    expect(hidden.has('u2')).toBe(false);
  });
  it('记忆/技能沉淀旁白随工具进折叠行;普通 notice 保留', () => {
    const mem = { ...e('m1', 'notice'), md: '[memory] saved: foo-bar' } as ChatEntry;
    const skill = { ...e('s1', 'notice'), md: '[skills] learned: baz' } as ChatEntry;
    const memUp = { ...e('m2', 'notice'), md: '[memory] updated: foo-bar, qux' } as ChatEntry;
    const plain = { ...e('n1', 'notice'), md: 'hello' } as ChatEntry;
    const entries = [e('r1', 'run'), e('t1', 'tool'), mem, skill, memUp, plain, e('a1', 'assistant')];
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect(hidden.has('m1')).toBe(true);
    expect(hidden.has('s1')).toBe(true);
    expect(hidden.has('m2')).toBe(true);
    expect(hidden.has('n1')).toBe(false);
    expect(hidden.has('t1')).toBe(true);
  });
  it('连续轮内插入用户气泡:均判插入可见、不复位 hide,其后工具/思考与中间正文随折', () => {
    const entries = [
      e('r1', 'run'),
      e('t1', 'tool'),
      e('a1', 'assistant'),
      e('uA', 'user'),
      e('uB', 'user'),
      e('th', 'thinking'),
      e('t2', 'tool'),
      e('a2', 'assistant'),
    ];
    expect(isMidRunInsert(entries, 3)).toBe(true);
    expect(isMidRunInsert(entries, 4)).toBe(true);
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect(hidden.has('t1')).toBe(true);
    expect(hidden.has('a1')).toBe(true); // 中间正文随折
    expect(hidden.has('uA')).toBe(false);
    expect(hidden.has('uB')).toBe(false);
    expect(hidden.has('th')).toBe(true);
    expect(hidden.has('t2')).toBe(true);
    expect(hidden.has('a2')).toBe(false); // 末条终答保留
  });
  it('紧邻双用户条连发新开场仍非插入:新轮内容不误折进上轮', () => {
    const entries = [
      e('r1', 'run'),
      e('t1', 'tool'),
      e('a1', 'assistant'),
      e('u2', 'user'),
      e('u3', 'user'),
      e('t2', 'tool'),
      e('r2', 'run'),
    ];
    expect(isMidRunInsert(entries, 3)).toBe(false);
    expect(isMidRunInsert(entries, 4)).toBe(false);
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect(hidden.has('t1')).toBe(true);
    expect(hidden.has('u2')).toBe(false);
    expect(hidden.has('u3')).toBe(false);
    expect(hidden.has('t2')).toBe(false);
  });
  it('插入气泡间夹子智能体消息:连续用户条与成员气泡均保留,后续工具仍折', () => {
    const peer = { ...e('msg', 'notice'), md: '[w1 → lead] 收到' } as ChatEntry;
    const entries = [
      e('r1', 'run'),
      e('a1', 'assistant'),
      e('uA', 'user'),
      peer,
      e('uB', 'user'),
      e('th', 'thinking'),
      e('t2', 'tool'),
      e('a2', 'assistant'),
    ];
    expect(isMidRunInsert(entries, 2)).toBe(true);
    expect(isMidRunInsert(entries, 4)).toBe(true);
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect(hidden.has('a1')).toBe(true);
    expect(hidden.has('uA')).toBe(false);
    expect(hidden.has('msg')).toBe(false);
    expect(hidden.has('uB')).toBe(false);
    expect(hidden.has('th')).toBe(true);
    expect(hidden.has('t2')).toBe(true);
    expect(hidden.has('a2')).toBe(false);
  });
  it('正文后轮内插入:前瞻见后续工具→不上折叠行且后续工具仍折', () => {
    const entries = [
      e('r1', 'run'),
      e('t1', 'tool'),
      e('a1', 'assistant'),
      e('u-ins', 'user'),
      e('think', 'thinking'),
      e('t2', 'tool'),
      e('a2', 'assistant'),
    ];
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect(hidden.has('u-ins')).toBe(false);
    expect(hidden.has('t1')).toBe(true);
    expect(hidden.has('think')).toBe(true);
    expect(hidden.has('t2')).toBe(true);
    expect(hidden.has('a1')).toBe(true); // 中间正文随折
    expect(hidden.has('a2')).toBe(false); // 末条终答保留
  });
});

describe('collapsedHiddenKeys 运行中折叠(2026-11-26 用户裁定)', () => {
  const live = (key: string): ChatEntry => ({ ...e(key, 'run'), streaming: true } as ChatEntry);
  const streamingText = (key: string): ChatEntry => ({ ...e(key, 'assistant'), streaming: true } as ChatEntry);

  it('在途轮折叠:留最后一条工具/思考行(原样呈现)与最后一段正文;中间正文/其余工具思考随折', () => {
    const entries = [live('r1'), e('th1', 'thinking'), e('a1', 'assistant'), e('t1', 'tool'), e('t2', 'tool'), e('th2', 'thinking'), e('a2', 'assistant'), e('t3', 'tool'), streamingText('a3')];
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect([...hidden].sort()).toEqual(['a1', 'a2', 't1', 't2', 'th1', 'th2']);
    expect(hidden.has('t3')).toBe(false); // 最后一条工具行(留外,按本来样子显示)
    expect(hidden.has('a3')).toBe(false); // 最后一段正文(流式终答)
  });

  it('末条是思考行时也留外(不管形式);未折叠零隐藏', () => {
    const entries = [live('r1'), e('t1', 'tool'), e('th1', 'thinking')];
    expect([...collapsedHiddenKeys(entries, new Set(['r1']))]).toEqual(['t1']);
    expect(collapsedHiddenKeys(entries, new Set()).size).toBe(0);
  });

  it('封段后回到常规折叠:工具/思考全收,只留终答(不再露工具/折叠行)', () => {
    const entries = [e('r1', 'run'), e('a1', 'assistant'), e('t1', 'tool'), e('a2', 'assistant')];
    expect([...collapsedHiddenKeys(entries, new Set(['r1']))].sort()).toEqual(['a1', 't1']);
  });

  it('在途轮尾部连续插入:均判插入可见,不复位折叠态', () => {
    const entries = [live('r1'), e('t1', 'tool'), e('t2', 'tool'), e('uA', 'user'), e('uB', 'user')];
    expect(isMidRunInsert(entries, 3)).toBe(true);
    expect(isMidRunInsert(entries, 4)).toBe(true);
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect(hidden.has('t1')).toBe(true);
    expect(hidden.has('t2')).toBe(false); // 运行中折叠留末条工具行
    expect(hidden.has('uA')).toBe(false);
    expect(hidden.has('uB')).toBe(false);
  });
  it('轮内插入不截断在途轮的末条判定;斜杠命令行不算末条工具', () => {
    const cmd = { ...e('cmd', 'tool'), name: '/compact' } as ChatEntry;
    const entries = [live('r1'), e('t1', 'tool'), e('u-ins', 'user'), e('t2', 'tool'), cmd];
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect(hidden.has('t1')).toBe(true);
    expect(hidden.has('t2')).toBe(false); // 最后一条工具行留外
    expect(hidden.has('u-ins')).toBe(false);
    expect(hidden.has('cmd')).toBe(false);
  });
});


describe('轮内插入显式内核标记与后续唤醒 run 回归', () => {
  const e = (key: string, kind: ChatEntry['kind'], extra: Partial<ChatEntry> = {}): ChatEntry => ({ key, kind, md: '', ts: 0, seq: 0, ...extra } as unknown as ChatEntry);

  it('插入用户条之后先有 thinking/assistant 再出现后续唤醒 run：仍判插入(旧启发式误判普通气泡回归)', () => {
    const entries = [
      e('r1', 'run'),
      e('t1', 'tool'),
      e('u-ins', 'user'),
      e('th', 'thinking'),
      e('a1', 'assistant'),
      e('t2', 'tool'),
      e('a2', 'assistant'),
      e('notice', 'notice'),
      e('r2', 'run'), // 后台任务完成唤醒的新 run(无新用户条)
      e('th2', 'thinking'),
      e('a3', 'assistant'),
    ];
    expect(isMidRunInsert(entries, 2)).toBe(true);
  });

  it('显式 insert 标记优先(即使其后紧跟 run)', () => {
    const entries = [e('r1', 'run'), e('u-ins', 'user', { insert: true }), e('r2', 'run')];
    expect(isMidRunInsert(entries, 1)).toBe(true);
  });

  it('[user,tool,run] 惰性 run 新回合仍判非插入', () => {
    const entries = [e('r1', 'run'), e('a1', 'assistant'), e('u2', 'user'), e('t2', 'tool'), e('r2', 'run')];
    expect(isMidRunInsert(entries, 2)).toBe(false);
  });
});

describe('命令回合自证:纯系统命令连发非轮内插入(2026-12-27 命令气泡全缩插入档、行距忽长忽短根修)', () => {
  const e = (key: string, kind: ChatEntry['kind'], extra: Partial<ChatEntry> = {}): ChatEntry => ({ key, kind, md: '', ts: 0, seq: 0, ...extra } as unknown as ChatEntry);
  const cmdRow = (key: string, name = '/status'): ChatEntry => ({ ...e(key, 'tool'), name } as ChatEntry);

  it('命令 user 条直接跟随自己的斜杠三态行:每条自成回合,均判非插入(末条与中间条同款正常气泡)', () => {
    // daemon runCommand 同拍泵 [user, 斜杠 tool] 且命令回合不落 run 条——连发命令互不构成「续接旧轮」
    const entries = [
      e('u1', 'user'), // /swarm
      cmdRow('c1', '/swarm'),
      e('u2', 'user'), // /status
      cmdRow('c2'),
      e('u3', 'user'),
      cmdRow('c3'),
    ];
    expect(isMidRunInsert(entries, 0)).toBe(false);
    expect(isMidRunInsert(entries, 2)).toBe(false);
    expect(isMidRunInsert(entries, 4)).toBe(false);
  });

  it('显式内核标记优先:运行中命令插入(通道/群 fan-out)仍判插入', () => {
    const entries = [e('r1', 'run'), e('t1', 'tool'), e('u1', 'user', { insert: true }), cmdRow('c1')];
    expect(isMidRunInsert(entries, 2)).toBe(true);
  });

  it('命令回合隔开两轮:命令 user 条起新回合,前轮工具/中间正文仍折,命令行与后轮不折', () => {
    const entries = [
      e('r1', 'run'),
      e('t1', 'tool'),
      e('a1', 'assistant'),
      e('a2', 'assistant'),
      e('u2', 'user'), // /status
      cmdRow('c1'),
      e('r2', 'run'),
      e('t2', 'tool'),
    ];
    const hidden = collapsedHiddenKeys(entries, new Set(['r1']));
    expect(hidden.has('t1')).toBe(true);
    expect(hidden.has('a1')).toBe(true); // 前轮中间正文随折(末条终答 a2 保留)
    expect(hidden.has('u2')).toBe(false);
    expect(hidden.has('c1')).toBe(false); // 命令三态行不受折叠影响
    expect(hidden.has('t2')).toBe(false); // 命令回合复位 hide,后轮工具不折进前轮
  });
});

describe('useAutoCollapseRuns 首帧同步隐藏（切会话不闪现展开态）', () => {
  it('sealed run 在首次渲染即并入返回折叠集；keepOpen 手动展开不回折', async () => {
    const { renderHook } = await import('@testing-library/react');
    const { useAutoCollapseRuns } = await import('./use-chat-fold');
    const entries = [
      { ...e('r1', 'run'), streaming: false },
      e('t1', 'tool'),
      { ...e('r2', 'run'), streaming: false },
      e('t2', 'tool'),
      { ...e('r3', 'run'), streaming: true },
    ] as ChatEntry[];
    let state: ReadonlySet<string> = new Set();
    const setState = (updater: unknown): void => {
      state = typeof updater === 'function' ? (updater as (p: ReadonlySet<string>) => ReadonlySet<string>)(state) : updater as ReadonlySet<string>;
    };
    const { result } = renderHook(() => useAutoCollapseRuns(entries, state, setState, new Set(['r2'])));
    // 首次渲染返回值即已隐藏 sealed 轮（非等 layoutEffect 之后的第二帧）
    expect([...result.current].sort()).toEqual(['r1']);
    expect(state.has('r1')).toBe(true);
  });
});
