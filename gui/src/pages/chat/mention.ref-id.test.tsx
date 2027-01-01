import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderMentionSpans, setRefLabels, splitMentionTokens } from './mention';
import { noteSubagentExternals, setExtAgentEntries } from '../../ext-agent-logos';

/** 2026-12-10 用户实测「用户气泡和队列中的还是无法识别智能体团队」根修锚：
 *  团队 id 形如 `team_<uuid>`（下划线）,发送期 expandRefNames 落档的是 `#team_<uuid>`。
 *  旧词法 `[a-zA-Z0-9-]*` 在 `_` 处截断成 `#team` → 查名失败、整枚 id 裸文上屏；
 *  新词法含 `_` 后整枚 id 认出并折回团队名（图标+名称），气泡/队列/输入框三面同源。 */
describe('$ / # id 含下划线（team_<uuid>）', () => {
  const TEAM = 'team_2dc026a4-4103-4b9a-a35f-2ed53ca28d0e';

  it('整枚 token 识别，不在 _ 处截断', () => {
    const toks = splitMentionTokens(`#${TEAM} 跟进`);
    expect(toks.find((t) => t.kind === 'team')).toEqual({ text: `#${TEAM}`, kind: 'team' });
  });

  it('$ 子智能体 id 含下划线同样整枚识别', () => {
    const toks = splitMentionTokens('让 $agent_research_1 看一下');
    expect(toks.find((t) => t.kind === 'agent')).toEqual({ text: '$agent_research_1', kind: 'agent' });
  });

  it('用户气泡/队列：发送期展开后的 #id 折回团队名（图标+名称，id 不上屏）', () => {
    setRefLabels([], [{ id: TEAM, name: '智能体团队自测' }]);
    const html = renderToStaticMarkup(<>{renderMentionSpans(`#${TEAM} 一二三四`)}</>);
    expect(html).toContain('智能体团队自测');
    expect(html).not.toContain(TEAM);
    expect(html).toContain('hn-team');
    expect(html).toContain('hn-sym-ico');
  });

  it('输入框高亮层：id 形态同样折名（mask 字形 + 名称）', () => {
    setRefLabels([], [{ id: TEAM, name: '智能体团队自测' }]);
    const html = renderToStaticMarkup(<>{renderMentionSpans(`#${TEAM}`, undefined, undefined, undefined, true)}</>);
    expect(html).toContain('智能体团队自测');
    expect(html).toContain('hn-sym-t');
    expect(html).not.toContain(TEAM);
  });
});

describe('$ 外置子智能体产品图标（正文/队列/输入框）', () => {
  it('队列/正文：外置条目->官方产品 SVG（非 Bot 兜底）;输入框高亮层：产品字形 mask', () => {
    setExtAgentEntries([{ id: 'claude-1', command: 'claude' }]);
    // D142① 后 label 路由登记单点=noteSubagentExternals（setRefLabels 只写名注册表与 liveMembers 段）
    noteSubagentExternals([{ id: 'cc-worker', name: 'cc-worker', externalAgent: 'claude-1' }]);
    setRefLabels([{ id: 'cc-worker', name: 'cc-worker' }], []);
    const body = renderToStaticMarkup(<>{renderMentionSpans('$cc-worker 完成')}</>);
    expect(body).toContain('sx-ext-logo');
    expect(body).toContain('<title>Claude</title>');
    const composer = renderToStaticMarkup(<>{renderMentionSpans('$cc-worker 完成', undefined, undefined, undefined, true)}</>);
    expect(composer).toContain('mask-image');
    expect(composer).toContain('data:image/svg+xml');
    expect(composer).toContain('cc-worker');
  });
});
