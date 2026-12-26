import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGES } from './index';
import { msg, setLanguage, getLanguage } from './index';

test('common/approval domains expose spec §4.2 core terms', () => {
  for (const key of [
    'common.action.save', 'common.action.cancel', 'common.action.close', 'common.action.create',
    'common.action.add', 'common.action.new', 'common.action.edit', 'common.action.configure',
    'common.action.delete', 'common.action.remove', 'common.action.uninstall', 'common.action.clear',
    'common.action.enable', 'common.action.disable', 'common.action.refresh', 'common.action.reload',
    'common.action.restoreDefault', 'common.action.reset', 'common.action.test', 'common.action.testConnection',
    'common.action.retry', 'common.action.back', 'common.action.next', 'common.action.done',
    'common.action.search', 'common.action.filter', 'common.action.copy', 'common.action.open',
    'common.action.hide', 'common.action.show',
    'common.status.loading', 'common.status.saved', 'common.status.noMatches', 'common.status.noDataYet',
    'common.status.default', 'common.status.optional', 'common.status.enabled', 'common.status.disabled',
    'common.status.running', 'common.status.idle', 'common.status.queued',
    'common.field.name', 'common.field.description', 'common.field.version', 'common.field.status',
    'common.field.type', 'common.field.source', 'common.field.model', 'common.field.mode',
    'common.field.group', 'common.field.key', 'common.field.value', 'common.field.none',
    'common.field.all', 'common.field.members',
    'approval.action.approve', 'approval.action.deny', 'approval.action.ask', 'approval.action.allow',
    'approval.action.alwaysAllow',
    'approval.status.pendingApproval', 'approval.status.pendingConfirmation',
    'settings.permission.mode', 'settings.permission.readOnly', 'settings.permission.acceptEdits',
    'settings.permission.fullAccess',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(MESSAGES, key), `missing key ${key}`);
    assert.ok(typeof (MESSAGES as Record<string, { params: Record<string, string> }>)[key].params === 'object');
  }
});

test('core terms render per language with spec §4.2 canonical values', () => {
  const prev = getLanguage();
  try {
    setLanguage('zh');
    assert.equal(msg('common.action.save'), '保存');
    assert.equal(msg('common.action.testConnection'), '测试连接');
    assert.equal(msg('common.status.noMatches'), '无匹配结果');
    assert.equal(msg('settings.permission.readOnly'), '只读');
    assert.equal(msg('settings.permission.fullAccess'), '完全访问');
    assert.equal(msg('approval.action.alwaysAllow'), '始终允许');
    setLanguage('en');
    assert.equal(msg('common.action.restoreDefault'), 'Restore default');
    assert.equal(msg('settings.permission.acceptEdits'), 'Accept edits');
  } finally {
    setLanguage(prev);
  }
});
