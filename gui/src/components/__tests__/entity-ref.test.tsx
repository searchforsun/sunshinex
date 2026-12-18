import { describe, expect, it } from 'vitest';
import {
  ENTITY_TOKEN_PAD,
  expandEntityRefs,
  formatEntityHref,
  formatEntityMdLink,
  mintEntityToken,
  parseEntityDrag,
  parseEntityHref,
  rebuildEntityTokens,
  registerSessionMetaHint,
  serializeEntityDrag,
  type EntityRef,
} from '../entity-ref';

describe('entity-ref: path & scheme parsing', () => {
  it('plain paths (even session .jsonl/.transcript.md) are FILES, not entities (2026-12-09 三轮裁定「路径解析匹配不稳定,协议才是实体」)', () => {
    // agent 想展示 .jsonl 日志/转录文件 → 文件芯片(点击=文件预览),不误判成会话芯片
    expect(parseEntityHref('C:/Users/sunshine/.sunshinex/projects/my-app-1234567890ab/data/sessions/sess_abc-123.jsonl', { label: '登录重构' })).toBeNull();
    expect(parseEntityHref('C:\\Users\\sunshine\\.sunshinex\\projects\\p\\data\\sessions\\sess_abc-123.transcript.md')).toBeNull();
    expect(parseEntityHref('C:/Users/me/.sunshinex/sunx-groups/grp_001/room.jsonl')).toBeNull();
    expect(parseEntityHref('/home/u/.sunshinex/sunx/sess_x1/data/sessions/sess_x1.jsonl')).toBeNull();
    expect(parseEntityHref('C:/Users/My%20Name/custom-data/data/sessions/sess_custom_1.jsonl')).toBeNull();
    expect(parseEntityHref('D:/mydata/sess_sx9/data/sessions/sess_sx9.jsonl')).toBeNull();
    expect(parseEntityHref('D:/mydata-groups/grp_9/room.jsonl')).toBeNull();
  });

  it('parses explicit semantic schemes for sessions, subagents, team members/teams, and bg commands', () => {
    expect(parseEntityHref('session:sess_1', { label: 'S1' })).toMatchObject({ kind: 'session', id: 'sess_1', label: 'S1' });
    expect(parseEntityHref('remote:sess_r1', { label: 'R1' })).toMatchObject({ kind: 'remote', id: 'sess_r1', label: 'R1' });
    expect(parseEntityHref('sunx:sess_2', { label: 'X2' })).toMatchObject({ kind: 'sunx', id: 'sess_2', label: 'X2' });
    expect(parseEntityHref('channel:feishu:sess_3', { label: 'C3' })).toMatchObject({ kind: 'channel', platform: 'feishu', id: 'sess_3', label: 'C3' });
    expect(parseEntityHref('group:grp_9', { label: 'G9' })).toMatchObject({ kind: 'group', id: 'grp_9', label: 'G9' });
    expect(parseEntityHref('subagent:task_111', { label: '探索代码' })).toMatchObject({ kind: 'subagent', id: 'task_111', label: '探索代码' });
    expect(parseEntityHref('bgsub:task_222', { label: '派发任务' })).toMatchObject({ kind: 'subagent', id: 'task_222', label: '派发任务' });
    expect(parseEntityHref('member:developer', { label: '开发同学' })).toMatchObject({ kind: 'member', id: 'developer', label: '开发同学' });
    expect(parseEntityHref('team:team_99', { label: '攻关小组' })).toMatchObject({ kind: 'team', id: 'team_99', label: '攻关小组' });
    expect(parseEntityHref('board:t3', { label: '修测试' })).toMatchObject({ kind: 'board', id: 't3', label: '修测试' });
    expect(parseEntityHref('bg:task_333', { label: '跑全量测试' })).toMatchObject({ kind: 'bg', id: 'task_333', label: '跑全量测试' });
  });

  it('protocol ids enrich via metadata hints (kind/platform/title/file)', () => {
    registerSessionMetaHint('sess_custom_1', { kind: 'channel', platform: 'telegram', title: 'TG 通知' });
    const r = parseEntityHref('session:sess_custom_1');
    expect(r).toMatchObject({ kind: 'channel', id: 'sess_custom_1', platform: 'telegram', label: 'TG 通知' });
  });

  it('treats tasks/<id>.log as an ordinary file (log = file, task refs only via bg:/subagent:)', () => {
    // 2026-12-09 用户裁定「输出的日志怎么识别成智能体了,不应该是普通文件吗」:dispatch_task
    // 等后台任务日志一律回落普通文件(点击=文件预览),不再按会话台账判型
    expect(parseEntityHref('C:/Users/me/.sunshinex/projects/p-123/data/tasks/task_aaa.log')).toBeNull();
    expect(parseEntityHref('C:/Users/me/.sunshinex/sunx/sess_x/data/tasks/task_aaa.log')).toBeNull();
    // 任务引用仍走显式协议
    expect(parseEntityHref('bg:task_aaa', { label: '跑测试' })).toMatchObject({ kind: 'bg', id: 'task_aaa' });
  });

  it('does not misclassify ordinary files, Windows paths, or web URLs', () => {
    expect(parseEntityHref('https://example.com/sessions/sess_1.jsonl')).toBeNull();
    expect(parseEntityHref('C:/repo/src/app.ts')).toBeNull();
    expect(parseEntityHref('./data/records.jsonl')).toBeNull();
    expect(parseEntityHref('D:/work/output.log')).toBeNull();
    expect(parseEntityHref('mailto:a@b.com')).toBeNull();
    expect(parseEntityHref('#section')).toBeNull();
  });
});

describe('entity-ref: formatting, composer token roundtrip, and drag payload', () => {
  it('formats every entity as semantic protocol (plain path = file, no path targets)', () => {
    expect(formatEntityHref({ kind: 'session', id: 'sess_1', label: '会话' })).toBe('session:sess_1');
    expect(formatEntityHref({ kind: 'sunx', id: 'sess_2', label: 'X' })).toBe('sunx:sess_2');
    expect(formatEntityHref({ kind: 'channel', id: 'sess_3', platform: 'feishu', label: 'C' })).toBe('channel:feishu:sess_3');
    expect(formatEntityHref({ kind: 'bg', id: 'task_1', label: 'B' })).toBe('bg:task_1');
    const ref: EntityRef = { kind: 'session', id: 'sess_1', label: '排查 [登录]' };
    expect(formatEntityMdLink(ref)).toBe('[排查 (登录)](session:sess_1)');
  });

  it('mints unique composer tokens for same-named distinct entities and expands/rebuilds cleanly', () => {
    const ledger = new Map<string, EntityRef>();
    const a: EntityRef = { kind: 'session', id: 'sess_a', label: '周报', file: 'C:/u/.sunshinex/projects/p/data/sessions/sess_a.jsonl' };
    const b: EntityRef = { kind: 'sunx', id: 'sess_b', label: '周报', file: 'C:/u/.sunshinex/sunx/sess_b/data/sessions/sess_b.jsonl' };
    const tA = mintEntityToken(a, '', ledger);
    const tB = mintEntityToken(b, `${tA} `, ledger);
    expect(tA).toBe(`⟦${ENTITY_TOKEN_PAD}周报⟧`);
    expect(tB).toBe(`⟦${ENTITY_TOKEN_PAD}周报·2⟧`);

    const draft = `请对比 ${tA} 和 ${tB} 以及 ⟦   文本片段1⟧`;
    const expanded = expandEntityRefs(draft, ledger);
    expect(expanded).toContain('[周报](session:sess_a)');
    expect(expanded).toContain('[周报](sunx:sess_b)');
    expect(expanded).toContain('⟦   文本片段1⟧');

    const rebuiltLedger = new Map<string, EntityRef>();
    const rebuilt = rebuildEntityTokens(expanded, rebuiltLedger);
    expect(rebuilt).toContain(`⟦${ENTITY_TOKEN_PAD}周报⟧`);
    expect(rebuilt).toContain(`⟦${ENTITY_TOKEN_PAD}周报·2⟧`);
    expect(rebuiltLedger.size).toBe(2);
  });

  it('文件链接反折叠(2026-12-16 用户报障「有超链接的回到编辑光标跑到最后」):@引用展开形 [名](路径) 折回 @token,与 expandFileRefs 互逆', () => {
    // 相对路径:剥 ./ 前缀(=用户原始键入形)
    expect(rebuildEntityTokens('[prometheus.md](./prometheus.md) 没有日志吗?')).toBe('@prometheus.md 没有日志吗?');
    // 行锚:#L 形态转 :L
    expect(rebuildEntityTokens('[x.md L30-L35](./x.md#L30-L35)')).toBe('@x.md:L30-L35');
    // 绝对路径(win 盘符)原样
    expect(rebuildEntityTokens('[p.md](D:\\proj\\p.md)')).toBe('@D:\\proj\\p.md');
    // posix 根原样
    expect(rebuildEntityTokens('[p.md](/home/u/p.md)')).toBe('@/home/u/p.md');
    // 目录尾斜杠保留
    expect(rebuildEntityTokens('[docs](./docs/)')).toBe('@docs/');
    // 混排文本其余部分原样
    expect(rebuildEntityTokens('前缀 [a.md](./a.md) 后缀')).toBe('前缀 @a.md 后缀');
    // 非路径 href(web url)不折叠
    expect(rebuildEntityTokens('[site](https://a.com/x) 保持')).toBe('[site](https://a.com/x) 保持');
    // bare 相对名(非 ./ 形,展开面不产出)不折叠
    expect(rebuildEntityTokens('[x](x.md)')).toBe('[x](x.md)');
  });

  it('serializes and parses drag payloads safely', () => {
    const ref: EntityRef = { kind: 'channel', id: 'sess_c', label: '告警群', platform: 'feishu', file: '/home/u/.sunshinex/channels/im-feishu/data/sessions/sess_c.jsonl' };
    expect(parseEntityDrag(serializeEntityDrag(ref))).toEqual(ref);
    expect(parseEntityDrag('not-json')).toBeNull();
    expect(parseEntityDrag('{"kind":"unknown","id":"1"}')).toBeNull();
  });
});
