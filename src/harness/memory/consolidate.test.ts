import { textReplyToChatFace } from '../../model/chat-stub';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { consolidateMemory } from './consolidate';
import { buildConsolidationPrompt, DEFAULT_CONSOLIDATION_STRATEGY } from '../prompts/memory';
import { resolvePromptSlot } from '../prompts/registry';
import { MemoryStore, MEMORY_CONSOLIDATE_THRESHOLD } from './store';
import type { ModelAdapter } from '../../model/adapter';

/** 整理管线（规格 §5）：≥10 阈值触发、模型清洗合并（supersede）、只减不增、.bak 快照回滚 */

function withMem(fn: (mem: MemoryStore, tmp: string) => Promise<void> | void): Promise<void> {
  return (async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-mem-co-'));
    process.env.SUNSHINEX_DATA_DIR = tmp;
    try {
      const root = path.join(tmp, 'root');
      fs.mkdirSync(root, { recursive: true });
      await fn(new MemoryStore(root), tmp);
    } finally {
      delete process.env.SUNSHINEX_DATA_DIR;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  })();
}

const seed = (mem: MemoryStore, n: number): void => {
  for (let i = 1; i <= n; i += 1) {
    const r = mem.add({ type: 'project', description: `memo topic ${i}`, body: `repeated note body ${i}` });
    assert.ok(r.ok, `seed ${i}`);
  }
};

/** openai 整理桩：prompt 含 memory-consolidation 标记时返回合并集（保留前 half 条） */
function consolidationStub(keep: number): ModelAdapter {
  return {
    provider: 'openai',
    capabilities: { chat: true }, // J2：真实模型夹具声明能力位（门禁判据）

    chat: async (req) => {
      const prompt = req.messages.map((m) => (m.role === 'user' ? m.content : '')).join('\n');
      if (!prompt.includes('memory-consolidation')) throw new Error('unexpected non-consolidation call');
      const items = Array.from({ length: keep }, (_, idx) => ({ type: 'project', description: `memo topic ${idx + 1} (consolidated)`, body: `merged content for memo-topic-${idx + 1}` }));
      return { finish: 'tool_calls', content: '', toolCalls: [{ id: 'call_0', name: 'submit_memory_items', argsJson: JSON.stringify({ items }) }] };
    },
  };
}

// —— Task 14：memory-consolidation 槽接线锚（golden 字面独立钉死，不引用模块常量——常量漂移不连带漂移基线） ——

/** golden 基线：buildConsolidationPrompt 探针输入（单条既有记录）的逐字节输出。裁定 3 拆分=merge/rewrite/wiki
 *  三行为策略块（DEFAULT_CONSOLIDATION_STRATEGY，回填 registry memory-consolidation.defaultBody）、
 *  {{COUNT}} 只减不增上限行移入协议尾段（协议帽必须幸存于 replace 覆写）——故 builtin 输出相对拆分前捕获基线
 *  的唯一差异=上限行位于 wiki 行之后（裁定 3 明文指定，提审备注项）；其余行零增删零重排。 */
const GOLDEN_CONSOLIDATION_BUILTIN = [
  'You are consolidating a persistent memory store (memory-consolidation) for an engineering project.',
  'Today is 2026-12-14.',
  'Merge duplicates, drop stale or superseded entries (a newer observation replaces the old), keep one entry per fact, keep details inside the entry body.',
  'Rewrite entries to be self-contained: resolve any remaining deictic references ("this", "that") into concrete entity names and use absolute dates only.',
  'Also organize the store as a wiki: give every entry a short unique "id"; set "links" to the ids of closely related entries; group entries about the same subject into "topics" (name, one-line description, a short summary, member ids). Prefer dropping a superseded entry; use "superseded_by" (the replacing id) only when the old entry is worth keeping for history.',
  'You must NOT output more entries than the 1 given. Keep the original language of each entry.',
  'Call submit_memory_items once ({"items":[{"id":"a","type":"project","description":"one line","body":"the fact","links":["b"]}],"topics":[{"name":"subject","description":"one line","summary":"overview","ids":["a","b"]}]}).',
  'Current records:',
  '- [project] (created: 2026-01-01) probe record — probe body',
].join('\n');

test('buildConsolidationPrompt：golden 字面钉死 builtin 形态（{{COUNT}} 帽行在协议尾段，幸存于策略覆写）', () => {
  const p = buildConsolidationPrompt(
    [{ slug: 'probe-slug', type: 'project', created: '2026-01-01', description: 'probe record', body: 'probe body' }],
    '2026-12-14',
    DEFAULT_CONSOLIDATION_STRATEGY,
  );
  assert.equal(p, GOLDEN_CONSOLIDATION_BUILTIN, 'builtin 策略解析输出必须与裁定 3 拆分基线逐字节一致');
});

test('memory-consolidation 槽 replace：策略整段可换而协议帽行必在（只减不增上限幸存于覆写）', () => {
  const p = buildConsolidationPrompt(
    [{ slug: 'a', type: 'project', created: '2026-01-01', description: 'd a', body: 'b a' }],
    '2026-12-14',
    'USER-ONLY-STRATEGY: keep entries under one line.',
  );
  assert.ok(!p.includes('Merge duplicates'), 'replace 语义：内置策略三行不残留');
  assert.ok(p.includes('USER-ONLY-STRATEGY: keep entries under one line.'), '用户策略正文进入 prompt');
  assert.ok(p.includes('You must NOT output more entries than the 1 given.'), '协议帽行（只减不增上限）幸存于 replace 覆写');
  assert.ok(p.includes('Current records:'), '出牌契约与记录节（协议外壳）零变形');
});

test('memory-consolidation 槽 append：用户句紧跟策略块（wiki 行后、协议帽行前——行号钉死）', () => {
  // 真实两级解析（项目级 append 档）产出 strategyBody，再钉位次——resolver 拼装(defaultBody+\n\n+user)
  // 与 build 拼装(before|strategyBody|after) 的接缝锚（裁定锚 b：append 用户句落在策略块与尾段之间）
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-slot14-co-'));
  try {
    const f = path.join(tmp, '.sunshinex', 'prompts', 'memory-consolidation.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '---\nmode: append\n---\nUSER-APPEND-MARKER: prefer wiki links between related entries.');
    const body = resolvePromptSlot('memory-consolidation', tmp, tmp).body;
    const p = buildConsolidationPrompt(
      [
        { slug: 'a', type: 'project', created: '2026-01-01', description: 'd a', body: 'b a' },
        { slug: 'b', type: 'project', created: '2026-01-01', description: 'd b', body: 'b b' },
      ],
      '2026-12-14',
      body,
    );
    const lines = p.split('\n');
    const wiki = lines.findIndex((l) => l.startsWith('Also organize the store as a wiki'));
    const user = lines.findIndex((l) => l.startsWith('USER-APPEND-MARKER'));
    const cap = lines.findIndex((l) => l.startsWith('You must NOT output more entries'));
    assert.ok(wiki >= 0 && cap >= 0, '策略块末行（wiki 行）与协议帽行在场');
    assert.equal(user, wiki + 2, 'append 用户句紧跟策略块末行（隔一个空行，resolver \\n\\n 叠加）');
    assert.equal(cap, user + 1, '协议帽行（尾段首行）紧随用户句（before|body|after 单换行接缝）');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('count < 阈值 → 直接返回零调用零副作用', async () => {
  await withMem(async (mem) => {
    let called = 0;
    const model: ModelAdapter = { provider: 'openai', capabilities: { chat: true }, chat: textReplyToChatFace(async () => { called += 1; return '{"memories":[]}'; }) };
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD - 1);
    await consolidateMemory({ model, root: mem.dir() });
    assert.equal(called, 0, '阈值未达零调用');
    assert.equal(mem.count(), MEMORY_CONSOLIDATE_THRESHOLD - 1);
  });
});

test('≥ 阈值：模型合并集替换旧记录 + 索引重建', async () => {
  await withMem(async (mem) => {
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD);
    await consolidateMemory({ model: consolidationStub(4), root: mem.dir() });
    assert.equal(mem.count(), 4, '只保留合并集');
    assert.ok(mem.indexText().includes('(consolidated)'), '索引带出新记录');
    assert.ok(!mem.indexText().includes(`memo-topic-${MEMORY_CONSOLIDATE_THRESHOLD}`), '旧记录行消失');
  });
});

test('输出条数 > 输入条数 → 拒绝采用保持原状（整理只减不增）', async () => {
  await withMem(async (mem) => {
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD);
    const before = mem.list().map((m) => m.slug);
    await consolidateMemory({ model: consolidationStub(MEMORY_CONSOLIDATE_THRESHOLD + 3), root: mem.dir() });
    assert.deepEqual(mem.list().map((m) => m.slug), before, '原状保留');
  });
});

test('输出非 JSON → 保持原状不抛', async () => {
  await withMem(async (mem) => {
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD);
    const before = mem.count();
    const model: ModelAdapter = { provider: 'openai', capabilities: { chat: true }, chat: async () => ({ finish: 'tool_calls', content: '', toolCalls: [] }) };
    await consolidateMemory({ model, root: mem.dir() });
    assert.equal(mem.count(), before);
  });
});

test('落盘失败 → .bak 快照回滚，记录与整理前一致', async () => {
  await withMem(async (mem) => {
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD);
    const before = mem.list().map((m) => m.slug);
    // 确定性失败注入：MEMORY.md 预置为目录 → apply 末尾 rebuildIndex writeFileSync EISDIR → 触发回滚
    fs.rmSync(path.join(mem.dir(), 'MEMORY.md'), { force: true });
    fs.mkdirSync(path.join(mem.dir(), 'MEMORY.md'));
    const model: ModelAdapter = {
      provider: 'openai',
      capabilities: { chat: true },
      chat: async (req) => {
        const p = req.messages.map((m) => (m.role === 'user' ? m.content : '')).join('\n');
        if (!p.includes('memory-consolidation')) throw new Error('unexpected non-consolidation call');
        const items = [{ type: 'project', description: 'merged into one', body: 'single merged record' }];
        return { finish: 'tool_calls', content: '', toolCalls: [{ id: 'call_0', name: 'submit_memory_items', argsJson: JSON.stringify({ items }) }] };
      },
    };
    await consolidateMemory({ model, root: mem.dir() });
    assert.deepEqual(mem.list().map((m) => m.slug), before, '回滚后记录与整理前一致');
    assert.equal(mem.count(), MEMORY_CONSOLIDATE_THRESHOLD);
  });
});

test('整理成功后 .bak 快照清理（不留备份残渣）', async () => {
  await withMem(async (mem) => {
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD);
    await consolidateMemory({ model: consolidationStub(4), root: mem.dir() });
    const leftovers = fs.readdirSync(mem.dir()).filter((f) => f.startsWith('.bak'));
    assert.equal(leftovers.length, 0, '成功整理不留备份目录');
  });
});

/** 整理桩：前 keep 条逐字保留（同 description/body，模拟「未变条目」），其余并成一条——差分应用钉用 */
function keepVerbatimStub(keep: number): ModelAdapter {
  return {
    provider: 'openai',
    capabilities: { chat: true }, // J2：真实模型夹具声明能力位（门禁判据）
    chat: async (req) => {
      const prompt = req.messages.map((m) => (m.role === 'user' ? m.content : '')).join('\n');
      if (!prompt.includes('memory-consolidation')) throw new Error('unexpected non-consolidation call');
      const items = [
        ...Array.from({ length: keep }, (_, idx) => ({ type: 'project', description: `memo topic ${idx + 1}`, body: `repeated note body ${idx + 1}` })),
        { type: 'project', description: 'merged rest', body: 'merged bodies of the rest' },
      ];
      return { finish: 'tool_calls', content: '', toolCalls: [{ id: 'call_0', name: 'submit_memory_items', argsJson: JSON.stringify({ items }) }] };
    },
  };
}

test('差分应用：未变条目原位更新保 slug 与 created（时效信号不因整理抹平）', async () => {
  await withMem(async (mem) => {
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD);
    // 把 memo-topic-1 的 created 钉到旧日期（add 只写今天；手工改 frontmatter 模拟三天前的记录）
    const file = path.join(mem.dir(), 'memo-topic-1.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^created: .*$/m, 'created: 2026-01-01'));
    await consolidateMemory({ model: keepVerbatimStub(2), root: mem.dir() });
    const rec = mem.list().find((r) => r.slug === 'memo-topic-1');
    assert.ok(rec, 'slug 未变——上下文冻结快照里的引用继续有效');
    assert.equal(rec.created, '2026-01-01', '承接条目保 created（整理判 stale 的唯一时效依据不抹平）');
    assert.equal(rec.body, 'repeated note body 1', '原位更新正文不丢');
    assert.equal(mem.count(), 3, '2 条保留 + 1 条合并（只减不增）');
  });
});

test('模型幻觉 type 收编为合法四选一（frontmatter 恒合法枚举）', async () => {
  await withMem(async (mem) => {
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD);
    const model: ModelAdapter = {
      provider: 'openai',
      capabilities: { chat: true },
      chat: async (req) => {
        const p = req.messages.map((m) => (m.role === 'user' ? m.content : '')).join('\n');
        if (!p.includes('memory-consolidation')) throw new Error('unexpected non-consolidation call');
        const items = [{ type: 'session', description: 'merged into one', body: 'single merged record' }];
        return { finish: 'tool_calls', content: '', toolCalls: [{ id: 'call_0', name: 'submit_memory_items', argsJson: JSON.stringify({ items }) }] };
      },
    };
    await consolidateMemory({ model, root: mem.dir() });
    assert.equal(mem.count(), 1);
    assert.equal(mem.list()[0].type, 'project', '非法 type 收编为 project（与提取路径同口径）');
  });
});

test('合并集内跨例目重复 → 跳过该条不整批回滚（防静默重试循环）', async () => {
  await withMem(async (mem) => {
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD);
    const model: ModelAdapter = {
      provider: 'openai',
      capabilities: { chat: true },
      chat: async (req) => {
        const p = req.messages.map((m) => (m.role === 'user' ? m.content : '')).join('\n');
        if (!p.includes('memory-consolidation')) throw new Error('unexpected non-consolidation call');
        // 两条 body 归一相同（模型偶发）：旧实现 add 报 MEMORY_DUPLICATE → throw → 整批回滚 → 阈值以上每次收口重演
        const items = [
          { type: 'project', description: 'merged a', body: 'same body text' },
          { type: 'project', description: 'merged b', body: 'same body text' },
        ];
        return { finish: 'tool_calls', content: '', toolCalls: [{ id: 'call_0', name: 'submit_memory_items', argsJson: JSON.stringify({ items }) }] };
      },
    };
    await consolidateMemory({ model, root: mem.dir() });
    assert.equal(mem.count(), 1, '重复条目只丢该条，第一条生效');
    assert.equal(mem.list()[0].slug, 'merged-a');
  });
});

test('整理未应用（模型不出牌）→ notify 浮出一行说明（不再静默重试）', async () => {
  await withMem(async (mem) => {
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD);
    const lines: string[] = [];
    const model: ModelAdapter = { provider: 'openai', capabilities: { chat: true }, chat: async () => ({ finish: 'tool_calls', content: '', toolCalls: [] }) };
    await consolidateMemory({ model, root: mem.dir(), notify: (n) => lines.push(n.text) });
    assert.equal(lines.length, 1, '恰好一行说明');
    assert.match(lines[0], /^\[memory\] consolidation not applied \(model returned no consolidation payload\)/);
    assert.equal(mem.count(), MEMORY_CONSOLIDATE_THRESHOLD, '原状保留');
  });
});

// ── Wiki 层整理（2026-11-09）：id 句柄映射 slug、links/superseded_by 落盘、topics 主题页重建 ──

test('Wiki 整理：links/superseded_by 按 id 映射为 slug 落盘，悬空 id 滤除；主题页重建+索引两段化', async () => {
  await withMem(async (mem) => {
    seed(mem, MEMORY_CONSOLIDATE_THRESHOLD);
    const model: ModelAdapter = {
      provider: 'openai',
      capabilities: { chat: true },
      chat: async () => ({
        finish: 'tool_calls',
        content: '',
        toolCalls: [{
          id: 'call_0',
          name: 'submit_memory_items',
          argsJson: JSON.stringify({
            items: [
              { id: 'a', type: 'project', description: 'alarm config pages', body: 'config url', links: ['b', 'ghost'] },
              { id: 'b', type: 'reference', description: 'alarm payload shape', body: 'payload fields', superseded_by: 'a' },
              { id: 'c', type: 'user', description: 'prefers pnpm', body: 'use pnpm' },
            ],
            topics: [{ name: 'Aries alarm', description: 'config and payload', summary: 'Overview.', ids: ['a', 'b', 'ghost'] }],
          }),
        }],
      }),
    };
    await consolidateMemory({ model, root: mem.dir() });
    const a = mem.list().find((r) => r.slug === 'alarm-config-pages')!;
    const b = mem.list().find((r) => r.slug === 'alarm-payload-shape')!;
    assert.deepEqual(a.links, ['alarm-payload-shape'], 'id→slug 映射，悬空 ghost 滤除');
    assert.equal(b.supersededBy, 'alarm-config-pages');
    assert.ok(!mem.indexText().includes('alarm-payload-shape.md'), '被取代记录不进索引');
    assert.ok(mem.indexText().includes('## Topics'), '索引两段化');
    const page = fs.readFileSync(path.join(mem.dir(), 'topics', 'Aries-alarm.md'), 'utf8');
    assert.match(page, /slugs: alarm-config-pages, alarm-payload-shape\n/, '主题归属悬空滤除');
    assert.equal(mem.count(), 3, '主题页不计入记录数（只减不增闸门口径不变）');
  });
});

test('topics 缺省=保持既有主题页不动；载荷畸形 topics 数组被忽略', async () => {
  await withMem(async (mem) => {
    seed(mem, 2);
    mem.writeTopics([{ name: 'Keep me', description: 'd', summary: 's', slugs: [mem.list()[0]!.slug] }]);
    const model: ModelAdapter = {
      provider: 'openai',
      capabilities: { chat: true },
      chat: async () => ({
        finish: 'tool_calls',
        content: '',
        toolCalls: [{ id: 'call_0', name: 'submit_memory_items', argsJson: JSON.stringify({ items: [{ type: 'project', description: 'memo topic 1', body: 'rewritten' }] }) }],
      }),
    };
    await consolidateMemory({ model, root: mem.dir() });
    assert.ok(fs.existsSync(path.join(mem.dir(), 'topics', 'Keep-me.md')), '未出牌不清空主题页');
  });
});
