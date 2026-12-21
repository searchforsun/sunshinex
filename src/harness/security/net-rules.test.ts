// src/harness/security/net-rules.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHost, matchDomainRule, hostAllowed, LOOPBACK_HOSTS, DEFAULT_ALLOWED_HOSTS } from './net-rules';

test('normalizeHost：小写/去尾点/去方括号/去端口', () => {
  assert.equal(normalizeHost('Example.COM.'), 'example.com');
  assert.equal(normalizeHost('[::1]:443'), '::1');
  assert.equal(normalizeHost('Host.EXAMPLE.com:8080'), 'host.example.com');
});

test('matchDomainRule：精确等值命中与未命中', () => {
  assert.equal(matchDomainRule('github.com', 'github.com'), true);
  assert.equal(matchDomainRule('a.github.com', 'github.com'), false);
  assert.equal(matchDomainRule('evil.example', 'github.com'), false);
});

test('matchDomainRule：*.suffix 仅子域放行，apex 不放行', () => {
  assert.equal(matchDomainRule('a.github.com', '*.github.com'), true);
  assert.equal(matchDomainRule('a.b.github.com', '*.github.com'), true);
  assert.equal(matchDomainRule('github.com', '*.github.com'), false);
  assert.equal(matchDomainRule('x.github.com.evil.com', '*.github.com'), false);
});

test('matchDomainRule：**.suffix apex 与子域都放行', () => {
  assert.equal(matchDomainRule('github.com', '**.github.com'), true);
  assert.equal(matchDomainRule('a.github.com', '**.github.com'), true);
  assert.equal(matchDomainRule('a.b.github.com', '**.github.com'), true);
  assert.equal(matchDomainRule('evil.example', '**.github.com'), false);
});

test('matchDomainRule：* 全放行', () => {
  assert.equal(matchDomainRule('anything.example', '*'), true);
  assert.equal(matchDomainRule('localhost', '*'), true);
});

test('matchDomainRule：规则归一（大写规则/带端口规则）不漏判', () => {
  assert.equal(matchDomainRule('a.github.com', '*.GITHUB.COM'), true);
  assert.equal(matchDomainRule('github.com', '**.GITHUB.COM:443'), true);
  assert.equal(matchDomainRule('example.com', 'EXAMPLE.COM:8080.'), true);
});

test('hostAllowed：空规则表不放行', () => {
  assert.equal(hostAllowed('github.com', []), false);
});

test('hostAllowed：loopback 三形态全真（复核⑦显式 allowlist 口径）', () => {
  assert.deepEqual(LOOPBACK_HOSTS, ['localhost', '127.0.0.1', '::1']);
  assert.equal(hostAllowed('localhost', LOOPBACK_HOSTS), true);
  assert.equal(hostAllowed('127.0.0.1', LOOPBACK_HOSTS), true);
  assert.equal(hostAllowed('::1', LOOPBACK_HOSTS), true);
  assert.equal(hostAllowed('loopback.test', LOOPBACK_HOSTS), false);
});

test('hostAllowed：缺省注册表命中与未命中', () => {
  assert.equal(hostAllowed('registry.npmjs.org', DEFAULT_ALLOWED_HOSTS), true);
  assert.equal(hostAllowed('evil.example', DEFAULT_ALLOWED_HOSTS), false);
});

test('大小写不敏感：host 大写命中缺省表', () => {
  assert.equal(hostAllowed('Registry.NPMJS.ORG', DEFAULT_ALLOWED_HOSTS), true);
});
