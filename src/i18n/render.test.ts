import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLanguage, setLanguage } from './index';
import { renderNoticeProgress, renderNoticeText, userNotice } from './render';

test('userNotice: canonical English text interpolates the en locale entry, language-independent', () => {
  const prev = getLanguage();
  try {
    setLanguage('zh'); // daemon 语言无关：语言态不影响铸出的英文规范串
    const n = userNotice('error.channel.duplicate', { name: 'Ops' });
    assert.equal(
      n.text,
      'A channel named "Ops" already exists. Edit the existing channel or choose another name.',
    );
    assert.deepEqual(n.i18n, { key: 'error.channel.duplicate', params: { name: 'Ops' } });
  } finally {
    setLanguage(prev);
  }
});

test('renderNoticeText: sidecar hit renders in current language, evaluated at call time', () => {
  const prev = getLanguage();
  try {
    const n = userNotice('error.channel.duplicate', { name: 'Ops' });
    setLanguage('en');
    assert.equal(
      renderNoticeText(n.text, n.i18n),
      'A channel named "Ops" already exists. Edit the existing channel or choose another name.',
    );
    setLanguage('zh'); // 同一 sidecar 切语言即时生效 = 调用时求值
    assert.equal(
      renderNoticeText(n.text, n.i18n),
      '已有名为「Ops」的通道。请编辑已有通道，或换一个名称。',
    );
  } finally {
    setLanguage(prev);
  }
});

test('renderNoticeText: key not in catalog returns the original text', () => {
  const text = 'raw english text';
  assert.equal(renderNoticeText(text, { key: 'no.such.key' }), 'raw english text');
});

test('renderNoticeText: missing sidecar returns the original text', () => {
  assert.equal(renderNoticeText('raw english text', undefined), 'raw english text');
});

test('renderNoticeText: sidecar hit at en returns the English canonical original', () => {
  const n = userNotice('common.action.save');
  assert.equal(renderNoticeText(n.text, n.i18n), 'Save');
});

test('userNotice/renderNoticeText: number and string params both interpolate', () => {
  const prev = getLanguage();
  try {
    const count = userNotice('notice.group.cleared', { count: 3 });
    assert.equal(count.text, 'Cleared 3 queued messages');
    const name = userNotice('error.channel.duplicate', { name: '运维' });
    assert.equal(
      name.text,
      'A channel named "运维" already exists. Edit the existing channel or choose another name.',
    );
    setLanguage('zh');
    assert.equal(renderNoticeText(count.text, count.i18n), '已清理 3 条排队消息');
    assert.equal(
      renderNoticeText(name.text, name.i18n),
      '已有名为「运维」的通道。请编辑已有通道，或换一个名称。',
    );
  } finally {
    setLanguage(prev);
  }
});

test('renderNoticeProgress: restores the trailing ellipsis when the rendered value drops it', () => {
  const prev = getLanguage();
  try {
    const n = userNotice('notice.remote.connecting');
    assert.equal(n.text, 'Connecting and authenticating over SSH');
    setLanguage('zh');
    assert.equal(renderNoticeProgress(`${n.text}...`, n.i18n), '建立 SSH 连接与认证...');
    assert.equal(renderNoticeProgress(n.text, n.i18n), '建立 SSH 连接与认证');
    setLanguage('en');
    assert.equal(renderNoticeProgress(`${n.text}...`, n.i18n), 'Connecting and authenticating over SSH...');
    assert.equal(renderNoticeProgress('raw english text...', undefined), 'raw english text...');
    assert.equal(renderNoticeProgress('raw english text...', { key: 'no.such.key' }), 'raw english text...');
  } finally {
    setLanguage(prev);
  }
});

test('userNotice: param-less keys omit the sidecar params field entirely', () => {
  const n = userNotice('common.action.save');
  assert.equal(n.text, 'Save');
  assert.equal(n.i18n.key, 'common.action.save');
  assert.ok(!('params' in n.i18n));
});

test('userNotice: plural keys mint the other form en — daemon fixed uninflexed template, byte-faithful', () => {
  // 裁定：daemon 英文为固定不变形模板（n=1 也发 `Cleared 3 queued messages` 同形串），
  // entryTexts().text.en（other 形态）铸造=daemon 实际串的字节保真；
  // en 屈折属 P5 打磨（需改 daemon 组合串），非缺陷——本断言钉住铸造不按计数屈折。
  const n = userNotice('notice.group.cleared', { count: 1 });
  assert.equal(n.text, 'Cleared 1 queued messages'); // other 形态，非 one 形态 'message'
});
