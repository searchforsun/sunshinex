import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateDraft } from './model';

/** 2026-11-21 用户裁定「指令落点三种」：project（缺省，原行为）/sunx/通道，后两者发给已有会话 */

function base(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: '巡检',
    prompt: '检查',
    root: 'D:/w',
    effort: 'medium',
    mode: 'full-access',
    recurrence: { unit: 'day', every: 1, at: '09:00' },
    startAt: 1_000,
    ...over,
  };
}

test('validateDraft：target 缺省=project；通道两段剔除；杂散 journalId 依新语义保留为指定会话（2026-12-07）', () => {
  const r = validateDraft(base({ targetJournalId: 'old-jid', targetChannelId: 'c', targetChatId: 'x' }), 2_000);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.value.target, 'project');
  assert.equal(r.value.targetJournalId, 'old-jid', 'project 可带目标 journal=指定项目会话（2026-12-07 语义）');
  assert.equal(r.value.targetChannelId, undefined);
  assert.equal(r.value.targetChatId, undefined);
});

test('validateDraft：sunx 必须带 targetJournalId，合法时透出 label', () => {
  const bad = validateDraft(base({ target: 'sunx' }), 2_000);
  assert.equal(bad.ok, false);
  const ok = validateDraft(base({ target: 'sunx', targetJournalId: ' jid-1 ', targetLabel: ' 运维助手 ' }), 2_000);
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.value.target, 'sunx');
  assert.equal(ok.value.targetJournalId, 'jid-1');
  assert.equal(ok.value.targetLabel, '运维助手');
  assert.equal(ok.value.targetChannelId, undefined);
});

test('validateDraft：channel 必须带两段（通道 id + 聊天 id）', () => {
  assert.equal(validateDraft(base({ target: 'channel', targetChannelId: 'feishu' }), 2_000).ok, false);
  const ok = validateDraft(base({ target: 'channel', targetChannelId: 'feishu', targetChatId: 'oc_1', targetLabel: '飞书 · 项目群' }), 2_000);
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.value.target, 'channel');
  assert.equal(ok.value.targetChannelId, 'feishu');
  assert.equal(ok.value.targetChatId, 'oc_1');
  assert.equal(ok.value.targetLabel, '飞书 · 项目群');
});

test('validateDraft：非法 target 拒绝', () => {
  const r = validateDraft(base({ target: 'wechat' }), 2_000);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /target/);
});

test('validateDraft：project 带目标 journal=指定项目会话（2026-12-07）；不带=新建（journalId 剔除）', () => {
  const withJid = validateDraft(base({ target: 'project', targetJournalId: ' jid-p1 ', targetLabel: ' 迁移方案 ' }), 2_000);
  assert.equal(withJid.ok, true);
  if (!withJid.ok) return;
  assert.equal(withJid.value.target, 'project');
  assert.equal(withJid.value.targetJournalId, 'jid-p1');
  assert.equal(withJid.value.targetLabel, '迁移方案');
  assert.equal(withJid.value.targetChannelId, undefined);
  const plain = validateDraft(base({ target: 'project' }), 2_000);
  assert.equal(plain.ok, true);
  if (!plain.ok) return;
  assert.equal(plain.value.targetJournalId, undefined);
});

