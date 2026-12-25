// 写保护硬边界与智能体定义政策行钉测（2026-12-24 用户裁定「系统提示词简洁 + 避免 agent 试错」）：
// 跨工具写保护收稳定段一行，技能/团队安装行不再重复 settings.json；agent 定义补齐路径/frontmatter/软引用/下一会话生效。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stableSegmentOf, WRITE_BOUNDARY_LINE, AGENTS_INSTALL_LINE, SKILLS_INSTALL_LINE, TEAMS_INSTALL_LINE } from './shared';

test('WRITE_BOUNDARY_LINE + AGENTS_INSTALL_LINE 进稳定段且英文单语', () => {
  const seg = stableSegmentOf({ contextRoot: '/r' });
  assert.ok(seg.includes(WRITE_BOUNDARY_LINE), '稳定段携带写保护硬边界行');
  assert.ok(seg.includes(AGENTS_INSTALL_LINE), '稳定段携带智能体定义政策行');
  for (const line of [WRITE_BOUNDARY_LINE, AGENTS_INSTALL_LINE]) {
    assert.ok(!/[\u4e00-\u9fff]/.test(line), '提示词恒英文单语');
  }
  assert.ok(WRITE_BOUNDARY_LINE.includes('settings.json') && WRITE_BOUNDARY_LINE.includes('.git/**'), 'settings.json 与 .git 保护在场');
  for (const p of ['skills/**', 'agents/**', 'teams/**', 'prompts/**', 'sunx/<id>/sunx.md', 'tmp/**', 'AGENTS.md']) {
    assert.ok(WRITE_BOUNDARY_LINE.includes(p), `~/.sunshinex 白名单应含 ${p}`);
  }
  assert.ok(!SKILLS_INSTALL_LINE.includes('settings.json'), '技能安装行不再复述 settings.json（收编写边界行）');
  assert.ok(!TEAMS_INSTALL_LINE.includes('settings.json'), '团队安装行不再复述 settings.json（收编写边界行）');
  assert.ok(AGENTS_INSTALL_LINE.includes('.sunshinex/agents') && AGENTS_INSTALL_LINE.includes('~/.sunshinex/agents'), 'agent 项目/全局落位齐备');
  assert.ok(AGENTS_INSTALL_LINE.includes('"$<id>"'), '用户 $<id> 软引用告知');
  assert.ok(AGENTS_INSTALL_LINE.includes('new session'), '新写 agent 当前会话清单冻结、下一会话可用（避 NOT_IN_CATALOG 试错）');
});
