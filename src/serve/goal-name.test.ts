import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distillGoalNameViaModel } from './goal-name';
import type { ModelAdapter } from '../model/adapter';
import type { ChatRequest, ChatResult } from '../types';

/** 脚本化 chat 桩（nodes.chat.test 同款窄形态）：按脚本逐轮出牌 */
class NameStub implements ModelAdapter {
  readonly provider = 'openai';
  private i = 0;
  constructor(private steps: ChatResult[]) {}
  async chat(_req: ChatRequest): Promise<ChatResult> {
    const s = this.steps[Math.min(this.i, this.steps.length - 1)];
    this.i += 1;
    return s;
  }
}

const stop = (content: string): ChatResult => ({ finish: 'stop', content, toolCalls: [] });

test('goal 名称程序性生成：纯文本出牌蒸馏一行短名（无 tools 协议,2026-12-28 用户裁定）', async () => {
  const stub = new NameStub([stop('统计 .ts 文件行数生成报告')]);
  const name = await distillGoalNameViaModel(stub, '把 src 下所有 .ts 文件的行数统计写入 line-report.txt，每个文件一行');
  assert.equal(name, '统计 .ts 文件行数生成报告');
});

test('goal 名称程序性生成：剥引号/取首行/与原文同文返回 null（显示回退原文）', async () => {
  const raw = '统计 .ts 行数';
  assert.equal(await distillGoalNameViaModel(new NameStub([stop('"统计 .ts 行数"\n第二行忽略')]), raw), null, '剥引号后与原文同文=null');
  assert.equal(await distillGoalNameViaModel(new NameStub([stop('   ')]), raw), null, '空出牌=null');
  const long = '长'.repeat(30);
  const got = await distillGoalNameViaModel(new NameStub([stop(long)]), raw);
  assert.ok(got !== null && [...got].length <= 15, '超长截 15 字帽（2026-12-28 用户裁定「目标名称小于 15 汉字」）');
});

test('goal 名称程序性生成：chat 抛错返回 null（fail-bounded,显示回退原文）', async () => {
  const boom: ModelAdapter = {
    provider: 'boom',
    async chat(): Promise<ChatResult> {
      throw new Error('model down');
    },
  };
  assert.equal(await distillGoalNameViaModel(boom, '任一目标'), null);
});
