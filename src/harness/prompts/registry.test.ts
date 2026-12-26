import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePromptSlot, PROMPT_SLOTS } from './registry';

describe('resolvePromptSlot', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-prompts-home-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-prompts-proj-'));
  after(() => { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(proj, { recursive: true, force: true }); });

  it('无覆盖文件回内置默认', () => {
    const r = resolvePromptSlot('compaction', proj, home);
    assert.equal(r.source, 'builtin');
  });
  it('全局 append 叠在默认之后', () => {
    const f = path.join(home, 'prompts', 'compaction.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '---\nmode: append\n---\nUSER RULE');
    const r = resolvePromptSlot('compaction', proj, home);
    assert.equal(r.source, 'global-append');
    assert.ok(r.body.endsWith('USER RULE'));
    fs.rmSync(f);
  });
  it('全局 replace 整段替换', () => {
    const f = path.join(home, 'prompts', 'compaction.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '---\nmode: replace\n---\nUSER ONLY');
    const r = resolvePromptSlot('compaction', proj, home);
    assert.equal(r.source, 'global-replace');
    assert.equal(r.body, 'USER ONLY');
    fs.rmSync(f);
  });
  it('项目遮蔽全局', () => {
    const gf = path.join(home, 'prompts', 'compaction.md');
    const pf = path.join(proj, '.sunshinex', 'prompts', 'compaction.md');
    fs.mkdirSync(path.dirname(gf), { recursive: true });
    fs.mkdirSync(path.dirname(pf), { recursive: true });
    fs.writeFileSync(gf, '---\nmode: replace\n---\nGLOBAL');
    fs.writeFileSync(pf, '---\nmode: replace\n---\nPROJECT');
    const r = resolvePromptSlot('compaction', proj, home);
    assert.equal(r.source, 'project-replace');
    assert.equal(r.body, 'PROJECT');
    fs.rmSync(gf); fs.rmSync(pf);
  });
  it('缺 mode 合法缺省 append；非法 mode 回退 append', () => {
    const f = path.join(home, 'prompts', 'compaction.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '---\nname: x\n---\nEXTRA');
    const noMode = resolvePromptSlot('compaction', proj, home);
    assert.equal(noMode.source, 'global-append', 'frontmatter 无 mode = 合法缺省 append');
    assert.ok(noMode.body.endsWith('EXTRA'));
    fs.writeFileSync(f, '---\nmode: banana\n---\nEXTRA');
    assert.equal(resolvePromptSlot('compaction', proj, home).source, 'global-append');
    fs.rmSync(f);
  });
  it('坏档（无 frontmatter）或空正文回内置默认', () => {
    const f = path.join(home, 'prompts', 'compaction.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'NO FRONTMATTER');
    assert.equal(resolvePromptSlot('compaction', proj, home).source, 'builtin');
    fs.writeFileSync(f, '---\nmode: append\n---\n   ');
    assert.equal(resolvePromptSlot('compaction', proj, home).source, 'builtin');
    fs.rmSync(f);
  });
  it('槽位清单十员且 timing 三态映射固定（任务配方三槽 call-time 现读,2026-12-26 提示词注入命令）', () => {
    assert.deepEqual(PROMPT_SLOTS.map((s) => s.id).sort(), ['agent-team-guide', 'compaction', 'init-guide', 'learned-distill', 'memory-consolidation', 'memory-extraction', 'plan-doc', 'scheduler-guide', 'sunx-strategy', 'swarm-guide']);
    assert.deepEqual(
      Object.fromEntries(PROMPT_SLOTS.map((s) => [s.id, s.timing])),
      {
        'compaction': 'call-time',
        'learned-distill': 'call-time',
        'memory-extraction': 'call-time',
        'memory-consolidation': 'call-time',
        'init-guide': 'call-time',
        'scheduler-guide': 'call-time',
        'agent-team-guide': 'call-time',
        'swarm-guide': 'call-time',
        'plan-doc': 'chain-tail',
        'sunx-strategy': 'session-frozen',
      },
    );
  });
  it('compaction defaultBody 已回填（Task 13）：内置策略三行单点，append 叠加不再空默认裸奔', () => {
    const def = PROMPT_SLOTS.find((s) => s.id === 'compaction');
    assert.ok(def !== undefined && def.defaultBody.length > 0, 'compaction.defaultBody 必须回填（裁定 2 后续）');
    assert.match(def.defaultBody, /Section semantics:/, '内置策略正文=六节 section semantics');
    assert.equal(resolvePromptSlot('compaction', proj, home).body, def.defaultBody, 'builtin 解析产物=defaultBody 原文');
  });
  it('memory-extraction defaultBody 已回填（Task 14）：内置维护块单点引自模板模块', () => {
    const def = PROMPT_SLOTS.find((s) => s.id === 'memory-extraction');
    assert.ok(def !== undefined && def.defaultBody.length > 0, 'memory-extraction.defaultBody 必须回填');
    assert.match(def.defaultBody, /MAINTENANCE \(/, '内置策略正文=MAINTENANCE 维护块（裁定 3）');
    assert.match(def.defaultBody, /- Be conservative with retraction:/, '维护块末行保守退役条款在场');
    assert.equal(resolvePromptSlot('memory-extraction', proj, home).body, def.defaultBody, 'builtin 解析产物=defaultBody 原文');
  });
  it('memory-consolidation defaultBody 已回填（Task 14）：内置清洗三行单点引自模板模块', () => {
    const def = PROMPT_SLOTS.find((s) => s.id === 'memory-consolidation');
    assert.ok(def !== undefined && def.defaultBody.length > 0, 'memory-consolidation.defaultBody 必须回填');
    assert.match(def.defaultBody, /Merge duplicates,/, '内置策略正文以合并清洗行起');
    assert.match(def.defaultBody, /organize the store as a wiki/, '内置策略正文以 wiki 组织行收');
    assert.ok(!def.defaultBody.includes('{{COUNT}}'), '协议帽行不入策略正文（必须幸存于 replace 覆写，裁定 3）');
    assert.equal(resolvePromptSlot('memory-consolidation', proj, home).body, def.defaultBody, 'builtin 解析产物=defaultBody 原文');
  });
  it('learned-distill defaultBody 已回填（Task 15）：内置 VALUE GATE 价值门控块+章节结构单点引自模板模块', () => {
    const def = PROMPT_SLOTS.find((s) => s.id === 'learned-distill');
    assert.ok(def !== undefined && def.defaultBody.length > 0, 'learned-distill.defaultBody 必须回填');
    assert.match(def.defaultBody, /VALUE GATE \(/, '内置策略正文以 VALUE GATE 价值门控起（spec §2 沉淀价值门控）');
    assert.match(def.defaultBody, /^VALUE GATE /, '门控块头行起首');
    assert.match(def.defaultBody, /- You MAY synthesize one skill/, '门控块末行跨轮合成条款在场');
    assert.match(def.defaultBody, /## When to Use \/ ## Procedure \/ ## Pitfalls \/ ## Verification/, '章节结构行入槽——章节结构可覆写（取舍 b 披露重排，spec §1/§2 槽面）');
    assert.match(def.defaultBody, /A pitfall is a generalizable rule/, 'pitfall 机制行入槽');
    assert.ok(!def.defaultBody.includes('{{MARKER}}'), '协议占位符不入策略正文（恒由外壳承载）');
    assert.equal(resolvePromptSlot('learned-distill', proj, home).body, def.defaultBody, 'builtin 解析产物=defaultBody 原文');
  });
});
