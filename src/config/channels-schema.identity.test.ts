import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelIdentityKey } from './channels-schema';

test('channelIdentityKey: feishu 身份取 ident.appId，缺席回空串', () => {
  assert.equal(channelIdentityKey({ platform: 'feishu', ident: { appId: 'cli_x' } }), 'feishu:cli_x');
  assert.equal(channelIdentityKey({ platform: 'feishu' }), 'feishu:');
  assert.equal(channelIdentityKey({ platform: 'feishu', secret: 'sec', ident: {} }), 'feishu:');
});

test('channelIdentityKey: telegram 身份取 secret，缺席回空串', () => {
  assert.equal(channelIdentityKey({ platform: 'telegram', secret: 'tok' }), 'telegram:tok');
  assert.equal(channelIdentityKey({ platform: 'telegram' }), 'telegram:');
  // feishu/telegram 不把交叉字段拼进身份（只认各自凭证）
  assert.equal(channelIdentityKey({ platform: 'telegram', secret: 'tok', ident: { appId: 'ignored' } }), 'telegram:tok');
});

test('channelIdentityKey: 其余平台 = platform:secret:JSON(ident)，恒返回串', () => {
  assert.equal(channelIdentityKey({ platform: 'mock' }), 'mock::{}');
  assert.equal(channelIdentityKey({ platform: 'dingtalk', secret: 's', ident: { corpId: 'c' } }), 'dingtalk:s:{"corpId":"c"}');
  assert.equal(channelIdentityKey({ platform: 'wecom', secret: 'w' }), 'wecom:w:{}');
});

test('channelIdentityKey: 身份随凭证变化（同平台不同 appId/secret 不等）', () => {
  assert.notEqual(
    channelIdentityKey({ platform: 'feishu', ident: { appId: 'a' } }),
    channelIdentityKey({ platform: 'feishu', ident: { appId: 'b' } }),
  );
  assert.notEqual(
    channelIdentityKey({ platform: 'telegram', secret: 'one' }),
    channelIdentityKey({ platform: 'telegram', secret: 'two' }),
  );
});
