import { describe, expect, it } from 'vitest';
import { entityRefOfRefItem, expandEntityRefs, formatEntityHref, parseEntityHref, type EntityRef } from '../entity-ref';
import type { RefItem } from '../../ref-palette';

/** 2026-12-10 用户裁定「全实体统一 mdlink 协议」：skill/cmd 协议解析 + $/# 面板行到实体映射 +
 *  输入框 chip 发送期展开（团队/子智能体/成员/任务一律 [名称](kind:id)）。 */
describe('统一实体协议（skill / cmd / $# 面板映射）', () => {
  it('parseEntityHref: skill:/cmd: 判实体', () => {
    expect(parseEntityHref('skill:deploy')?.kind).toBe('skill');
    expect(parseEntityHref('skill:deploy')?.id).toBe('deploy');
    // B-P1 双冒号锚：首冒号切 kind、余量整体作 id（`skill:sunshinex:bro` → id = `sunshinex:bro`）
    expect(parseEntityHref('skill:sunshinex:bro')?.kind).toBe('skill');
    expect(parseEntityHref('skill:sunshinex:bro')?.id).toBe('sunshinex:bro');
    expect(parseEntityHref('cmd:compact')?.kind).toBe('cmd');
    expect(parseEntityHref('cmd:compact')?.id).toBe('compact');
  });

  it('formatEntityHref: 协议往返稳定', () => {
    expect(formatEntityHref({ kind: 'skill', id: 'deploy', label: 'deploy' })).toBe('skill:deploy');
    // B-P1 命名空间（spec §9.2 双冒号词法锚）：namespaced id 全名往返——href 承载 `skill:<空间>:<名>`，解析首冒号切 kind、余量整体作 id（换回旧解析即红）
    expect(formatEntityHref({ kind: 'skill', id: 'sunshinex:bro', label: 'bro' })).toBe('skill:sunshinex:bro');
    expect(formatEntityHref({ kind: 'cmd', id: 'compact', label: 'compact' })).toBe('cmd:compact');
  });

  it('$/# 面板行 → 实体：$=subagent/成员、#=team/板任务', () => {
    const row = (sym: '$' | '#', id: string, name: string, section?: string): RefItem => ({ sym, id, name, ...(section !== undefined ? { section } : {}) });
    expect(entityRefOfRefItem(row('$', 'devx', 'Dev X')).kind).toBe('subagent');
    expect(entityRefOfRefItem(row('$', 'alice', 'alice', 'Live members')).kind).toBe('member');
    expect(entityRefOfRefItem(row('#', 'core-team', 'Core')).kind).toBe('team');
    expect(entityRefOfRefItem(row('#', 't3', '质量评估', 'Live tasks')).kind).toBe('board');
  });

  it('chip 发送期展开为 mdlink（团队/技能/命令同形）', () => {
    const cases: Array<[EntityRef, string]> = [
      [{ kind: 'team', id: 'core-team', label: 'Core' }, '[Core](team:core-team)'],
      [{ kind: 'skill', id: 'deploy', label: 'deploy' }, '[deploy](skill:deploy)'],
      [{ kind: 'cmd', id: 'compact', label: 'compact' }, '[compact](cmd:compact)'],
    ];
    for (const [ref, want] of cases) {
      const tok = `⟦   ${ref.label}⟧`;
      expect(expandEntityRefs(tok, new Map([[tok, ref]]))).toBe(want);
    }
  });
});
