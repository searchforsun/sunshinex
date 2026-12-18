import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ChatRequest } from '../../types';
import { ContextManager, runCompaction } from './index';
import { FileStore } from '../../storage/adapter';
import type { ModelAdapter } from '../../model/adapter';

/** Task 6b 余量锚：无 focus 时压缩摘要 prompt 零变形（机器消费区提取已退役，压缩偏好唯一入口=prompts/compaction 槽，spec 2026-12-14 §4） */

function recorderModel(seen: string[]): ModelAdapter {
  return {
    provider: 'openai',
    capabilities: { chat: true }, // J2：真实模型夹具声明能力位（isModelSummarizer 门禁判据，字符串探针退役）
    complete: async () => {
      throw new Error('complete must not be called on the chat path');
    },
    chat: async (req: ChatRequest) => {
      seen.push(req.messages.map((m) => (m.role === 'user' ? m.content : '')).join('\n'));
      return {
        finish: 'tool_calls' as const,
        content: '',
        toolCalls: [{ id: 'call_0', name: 'submit_summary', argsJson: JSON.stringify({ goal: 'x', constraints: 'x', progress: 'x', verified: 'x', open: 'x', rationale: 'x' }) }],
      };
    },
  } as unknown as ModelAdapter;
}

test('Task6b 集成：无 focus 时摘要 prompt 零变形（不含关注点）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshine-t6b-'));
  try {
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# P\nrule\n');
    const cm = new ContextManager(tmp, new FileStore(tmp));
    cm.appendChain([{ action: 'tool-result', observation: 'Y'.repeat(2000) }]);
    const seen: string[] = [];
    await runCompaction(cm, cm.assemble([{ kind: 'history', content: '1: read -> Y' }]), {
      summaryTokenBudget: 2000,
      rereadTokenBudget: 2000,
      chainFoldedCount: 1,
      summaryModel: recorderModel(seen),
    });
    const call = seen.find((p) => p.includes('handoff summary'));
    assert.ok(call);
    assert.doesNotMatch(call, /Focus|关注点/, '无 focus 时零变形');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
