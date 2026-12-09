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
} from './entity-ref';

describe('entity-ref: path & scheme parsing', () => {
  it('parses local project session .jsonl and .transcript.md paths', () => {
    const r1 = parseEntityHref('C:/Users/sunshine/.sunshinex/projects/my-app-1234567890ab/data/sessions/sess_abc-123.jsonl', { label: '登录重构' });
    expect(r1).toMatchObject({ kind: 'session', id: 'sess_abc-123', label: '登录重构' });
    expect(r1?.file).toContain('sess_abc-123.jsonl');

    const r2 = parseEntityHref('C:\\Users\\sunshine\\.sunshinex\\projects\\my-app-1234567890ab\\data\\sessions\\sess_abc-123.transcript.md');
    expect(r2).toMatchObject({ kind: 'session', id: 'sess_abc-123' });
  });

  it('distinguishes remote ssh, sunx, channel, and sunx-group paths', () => {
    const remote = parseEntityHref('C:/Users/me/.sunshinex/projects/ssh-host_1-srv-abcd12345678/data/sessions/sess_r1.jsonl', { label: '远端排查' });
    expect(remote).toMatchObject({ kind: 'remote', id: 'sess_r1', label: '远端排查' });

    const sunx = parseEntityHref('/home/u/.sunshinex/sunx/sess_x1/data/sessions/sess_x1.jsonl', { label: '总控助手' });
    expect(sunx).toMatchObject({ kind: 'sunx', id: 'sess_x1', label: '总控助手' });

    const chan = parseEntityHref('C:/Users/me/.sunshinex/channels/im-feishu-oc123/data/sessions/sess_c1.jsonl', { label: '飞书群' });
    expect(chan).toMatchObject({ kind: 'channel', id: 'sess_c1', platform: 'feishu', label: '飞书群' });

    const grp = parseEntityHref('C:/Users/me/.sunshinex/sunx-groups/grp_001/room.jsonl', { label: '研发群' });
    expect(grp).toMatchObject({ kind: 'group', id: 'grp_001', label: '研发群' });
  });

  it('handles encoded spaces and custom-dir session fallback with metadata hints', () => {
    registerSessionMetaHint('sess_custom_1', { kind: 'channel', platform: 'telegram', title: 'TG 通知' });
    const r = parseEntityHref('C:/Users/My%20Name/custom-data/data/sessions/sess_custom_1.jsonl');
    expect(r).toMatchObject({ kind: 'channel', id: 'sess_custom_1', platform: 'telegram', label: 'TG 通知' });
  });

  it('resolves custom SUNSHINEX_SUNX_DIR containers (settings-driven paths, not hardcoded roots)', () => {
    // 自定义 sunx 容器：域目录即 journalId 的自反形状 <jid>/data/sessions/<jid>.jsonl
    const sunxCustom = parseEntityHref('D:/mydata/sess_sx9/data/sessions/sess_sx9.jsonl', { label: '自定义域' });
    expect(sunxCustom).toMatchObject({ kind: 'sunx', id: 'sess_sx9', label: '自定义域' });
    // 自定义群容器（sunxGroupsDir = <容器>-groups）：grp_ 前缀通配兜底
    const grpCustom = parseEntityHref('D:/mydata-groups/grp_9/room.jsonl', { label: '自定群' });
    expect(grpCustom).toMatchObject({ kind: 'group', id: 'grp_9', label: '自定群' });
    // 项目 slug ≠ 会话 id 的普通项目档不会被自反形状误判
    expect(parseEntityHref('D:/mydata/projects/app-1234567890ab/data/sessions/sess_p9.jsonl')).toMatchObject({ kind: 'session', id: 'sess_p9' });
  });

  it('parses explicit semantic schemes for sessions, subagents, team members/teams, and bg commands', () => {
    expect(parseEntityHref('session:sess_1', { label: 'S1' })).toMatchObject({ kind: 'session', id: 'sess_1', label: 'S1' });
    expect(parseEntityHref('sunx:sess_2', { label: 'X2' })).toMatchObject({ kind: 'sunx', id: 'sess_2', label: 'X2' });
    expect(parseEntityHref('channel:feishu:sess_3', { label: 'C3' })).toMatchObject({ kind: 'channel', platform: 'feishu', id: 'sess_3', label: 'C3' });
    expect(parseEntityHref('subagent:task_111', { label: '探索代码' })).toMatchObject({ kind: 'subagent', id: 'task_111', label: '探索代码' });
    expect(parseEntityHref('bgsub:task_222', { label: '派发任务' })).toMatchObject({ kind: 'subagent', id: 'task_222', label: '派发任务' });
    expect(parseEntityHref('member:developer', { label: '开发同学' })).toMatchObject({ kind: 'member', id: 'developer', label: '开发同学' });
    expect(parseEntityHref('team:team_99', { label: '攻关小组' })).toMatchObject({ kind: 'team', id: 'team_99', label: '攻关小组' });
    expect(parseEntityHref('board:t3', { label: '修测试' })).toMatchObject({ kind: 'board', id: 't3', label: '修测试' });
    expect(parseEntityHref('bg:task_333', { label: '跑全量测试' })).toMatchObject({ kind: 'bg', id: 'task_333', label: '跑全量测试' });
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
  it('formats session with absolute file path and encodes spaces', () => {
    const ref: EntityRef = {
      kind: 'session',
      id: 'sess_1',
      label: '排查 [登录]',
      file: 'C:\\Users\\My Name\\.sunshinex\\projects\\p\\data\\sessions\\sess_1.jsonl',
    };
    expect(formatEntityHref(ref)).toBe('C:/Users/My%20Name/.sunshinex/projects/p/data/sessions/sess_1.jsonl');
    expect(formatEntityMdLink(ref)).toBe('[排查 (登录)](C:/Users/My%20Name/.sunshinex/projects/p/data/sessions/sess_1.jsonl)');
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
    expect(expanded).toContain('[周报](C:/u/.sunshinex/projects/p/data/sessions/sess_a.jsonl)');
    expect(expanded).toContain('[周报](C:/u/.sunshinex/sunx/sess_b/data/sessions/sess_b.jsonl)');
    expect(expanded).toContain('⟦   文本片段1⟧');

    const rebuiltLedger = new Map<string, EntityRef>();
    const rebuilt = rebuildEntityTokens(expanded, rebuiltLedger);
    expect(rebuilt).toContain(`⟦${ENTITY_TOKEN_PAD}周报⟧`);
    expect(rebuilt).toContain(`⟦${ENTITY_TOKEN_PAD}周报·2⟧`);
    expect(rebuiltLedger.size).toBe(2);
  });

  it('serializes and parses drag payloads safely', () => {
    const ref: EntityRef = { kind: 'channel', id: 'sess_c', label: '告警群', platform: 'feishu', file: '/home/u/.sunshinex/channels/im-feishu/data/sessions/sess_c.jsonl' };
    expect(parseEntityDrag(serializeEntityDrag(ref))).toEqual(ref);
    expect(parseEntityDrag('not-json')).toBeNull();
    expect(parseEntityDrag('{"kind":"unknown","id":"1"}')).toBeNull();
  });
});
