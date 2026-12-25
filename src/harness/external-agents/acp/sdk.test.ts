// src/harness/external-agents/acp/sdk.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('ACP SDK 可在 CommonJS 构建产物下加载并暴露连接原语', async () => {
  const sdk = await import('@agentclientprotocol/sdk');
  assert.equal(typeof sdk.client, 'function', 'client() 工厂');
  assert.equal(typeof sdk.ndJsonStream, 'function', 'ndJsonStream()');
  assert.equal(sdk.methods.agent.session.new, 'session/new');
  assert.equal(sdk.methods.agent.session.prompt, 'session/prompt');
  assert.equal(sdk.methods.agent.session.setMode, 'session/set_mode');
  assert.equal(sdk.methods.agent.session.setConfigOption, 'session/set_config_option');
  assert.equal(sdk.methods.client.session.requestPermission, 'session/request_permission');
  assert.equal(sdk.methods.client.elicitation.create, 'elicitation/create');
});
