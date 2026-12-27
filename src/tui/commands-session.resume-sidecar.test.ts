import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entriesToChatItems } from './commands-session';
import { commandActivityLabel, commandRunningText, localizeCommandResultText } from './command-entry';
import { getLanguage, setLanguage } from '../i18n';
import type { KernelEntry } from '../session/entry';
import type { I18nSidecar } from '../types';

// P3 Task1 恢复面收口（P2 遗留）：entriesToChatItems 三臂（notice/error/斜杠命令）接 renderNoticeText
// ——sidecar 命中词库按当前语言渲染；无旁车/未迁移事件英文原样=现状（TUI 无 legacy 表）。
// /compact 族键入词库（notice.compact.*），命令回执通道 sidecar 命中词库优先、否则落既有迷你表（零行为变化）。

const TS = 1760000000000;

function noticeEntry(md: string, i18n?: I18nSidecar): KernelEntry {
  return { seq: 1, ts: TS, kind: 'notice', md, ...(i18n !== undefined ? { i18n } : {}) };
}

function errorEntry(md: string, i18n?: I18nSidecar): KernelEntry {
  return { seq: 1, ts: TS, kind: 'error', md, ...(i18n !== undefined ? { i18n } : {}) };
}

function compactToolEntry(result: { text: string; ok: boolean } | undefined, i18n?: I18nSidecar): KernelEntry {
  return {
    seq: 1, ts: TS, kind: 'tool', md: '', name: '/compact',
    ...(result !== undefined ? { result } : { status: 'running' as const }),
    ...(i18n !== undefined ? { i18n } : {}),
  };
}

/** 单条目 → 恢复面首条 system 行正文（entriesToChatItems 直测形态） */
function renderOne(e: KernelEntry): string {
  const items = entriesToChatItems([e], () => 80);
  assert.equal(items.length, 1);
  return items[0]!.text;
}

test('恢复面 notice 臂：i18n 旁车在场 → 词库值按当前语言渲染', () => {
  const prev = getLanguage();
  try {
    const e = noticeEntry('Model switched from ModelA to ModelB', { key: 'notice.model.switched', params: { from: 'ModelA', to: 'ModelB' } });
    setLanguage('zh');
    assert.equal(renderOne(e), '模型从 ModelA 切换至 ModelB');
    setLanguage('en');
    assert.equal(renderOne(e), 'Model switched from ModelA to ModelB');
  } finally {
    setLanguage(prev);
  }
});

test('恢复面 notice 臂：无旁车 → 英文原样（未迁移事件=现状，双语言零差异）', () => {
  const prev = getLanguage();
  try {
    const e = noticeEntry('Some unmigrated notice line');
    setLanguage('zh');
    assert.equal(renderOne(e), 'Some unmigrated notice line');
    setLanguage('en');
    assert.equal(renderOne(e), 'Some unmigrated notice line');
  } finally {
    setLanguage(prev);
  }
});

test('恢复面 /compact 臂：sidecar 命中词库优先于迷你表正则', () => {
  const prev = getLanguage();
  try {
    // 正文与迷你表正则不匹配：若走迷你表应原样透传 raw 文本；sidecar 在场 → 渲染器按 params 出词库值
    const e = compactToolEntry({ text: 'raw-unmatched-receipt', ok: true }, { key: 'notice.compact.done', params: { before: 12000, after: 4000 } });
    setLanguage('zh');
    assert.equal(renderOne(e), '上下文已压缩（水位 12000 → 4000 tokens）');
    setLanguage('en');
    assert.equal(renderOne(e), 'Context compacted (ctx 12000 → 4000 tokens)');
  } finally {
    setLanguage(prev);
  }
});

test('恢复面 /compact 臂：规范回执文本 + sidecar → 词库值（真实档形态）', () => {
  const prev = getLanguage();
  try {
    const e = compactToolEntry({ text: 'Context compacted (ctx 12000 → 4000 tokens)', ok: true }, { key: 'notice.compact.done', params: { before: 12000, after: 4000 } });
    setLanguage('zh');
    assert.equal(renderOne(e), '上下文已压缩（水位 12000 → 4000 tokens）');
    setLanguage('en');
    assert.equal(renderOne(e), 'Context compacted (ctx 12000 → 4000 tokens)');
  } finally {
    setLanguage(prev);
  }
});

test('恢复面 /compact 臂：无旁车 → 迷你表现行路径零行为变化', () => {
  const prev = getLanguage();
  try {
    const e = compactToolEntry({ text: 'Context compacted (ctx 12000 → 4000 tokens)', ok: true });
    setLanguage('zh');
    assert.equal(renderOne(e), '上下文已压缩（水位 12000 → 4000 tokens）');
    setLanguage('en');
    assert.equal(renderOne(e), 'Context compacted (ctx 12000 → 4000 tokens)');
    const failed = compactToolEntry({ text: 'quota exceeded', ok: false });
    setLanguage('zh');
    assert.equal(renderOne(failed), '上下文压缩失败：quota exceeded');
    setLanguage('en');
    assert.equal(renderOne(failed), 'Context compaction failed: quota exceeded');
  } finally {
    setLanguage(prev);
  }
});

test('恢复面命令运行态：无旁车 → 现行 commandRunningText 文案', () => {
  const prev = getLanguage();
  try {
    const e = compactToolEntry(undefined);
    setLanguage('zh');
    assert.equal(renderOne(e), '上下文压缩中');
    setLanguage('en');
    assert.equal(renderOne(e), 'Compacting context');
  } finally {
    setLanguage(prev);
  }
});

test('恢复面 error 臂：sidecar 正文经词库，Error 前缀保留', () => {
  const prev = getLanguage();
  try {
    const e = errorEntry('Context overflow at the endpoint — compacting and retrying once', { key: 'error.context.overflow' });
    setLanguage('zh');
    assert.equal(renderOne(e), '错误：上下文超出端点上限——压缩后重试一次');
    setLanguage('en');
    assert.equal(renderOne(e), 'Error: Context overflow at the endpoint — compacting and retrying once');
  } finally {
    setLanguage(prev);
  }
});

test('恢复面 error 臂：无旁车 → 现行 t() 前缀形态零行为变化', () => {
  const prev = getLanguage();
  try {
    setLanguage('zh');
    assert.equal(renderOne(errorEntry('boom')), '错误：boom');
    setLanguage('en');
    assert.equal(renderOne(errorEntry('boom')), 'Error: boom');
  } finally {
    setLanguage(prev);
  }
});

test('commandRunningText/commandActivityLabel：sidecar 命中词库优先，无旁车零变化', () => {
  const prev = getLanguage();
  try {
    setLanguage('zh');
    assert.equal(commandRunningText('/compact', { key: 'notice.compact.running' }), '上下文压缩中');
    assert.equal(commandRunningText('/compact'), '上下文压缩中');
    // 活动行短语同样走 sidecar 通道：命中词库 → 完整短语（词库值），无旁车 → 现行短标签
    assert.equal(commandActivityLabel('/compact', { key: 'notice.compact.running' }), '上下文压缩中');
    assert.equal(commandActivityLabel('/compact'), '压缩中');
    setLanguage('en');
    assert.equal(commandRunningText('/compact', { key: 'notice.compact.running' }), 'Compacting context');
    assert.equal(commandRunningText('/compact'), 'Compacting context');
    assert.equal(commandActivityLabel('/compact'), 'Compacting');
  } finally {
    setLanguage(prev);
  }
});

test('localizeCommandResultText：sidecar 通道命中词库优先，无旁车零变化', () => {
  const prev = getLanguage();
  try {
    setLanguage('zh');
    assert.equal(
      localizeCommandResultText('/compact', 'quota exceeded', false, { key: 'notice.compact.failed', params: { text: 'quota exceeded' } }),
      '上下文压缩失败：quota exceeded',
    );
    assert.equal(localizeCommandResultText('/compact', 'quota exceeded', false), '上下文压缩失败：quota exceeded');
    setLanguage('en');
    assert.equal(
      localizeCommandResultText('/compact', 'quota exceeded', false, { key: 'notice.compact.failed', params: { text: 'quota exceeded' } }),
      'Context compaction failed: quota exceeded',
    );
  } finally {
    setLanguage(prev);
  }
});
