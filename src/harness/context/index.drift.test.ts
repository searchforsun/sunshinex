import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ContextManager } from './index';
import { FileStore } from '../../storage/adapter';
import { resolveDataDir } from '../../config/data-dir';

/** 动态改动尾追（规范 N1 / 规格 §9.2 + §9.1）：AGENTS.md 会话中途漂移在指令行落点尾追最新全文块；
 *  同一变更只追一次（基线前进，刷新点重置）；超 4KB 截断 + read 指针；技能清单增量只给一行 id（正文不进上下文）；
 *  前缀零击穿（前置段首条字节不变）。全部写链文案恒英文单语（CLAUDE.md §15）。 */

function withRoot(fn: (root: string) => void): void {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-cm-drift-'));
  process.env.SUNSHINEX_DATA_DIR = tmp;
  try {
    const root = path.join(tmp, 'root');
    fs.mkdirSync(root, { recursive: true });
    fn(root);
  } finally {
    delete process.env.SUNSHINEX_DATA_DIR;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const cmAt = (root: string): ContextManager => new ContextManager(root, new FileStore(resolveDataDir(root)));

test('轮次起点 AGENTS.md 不一致 → 尾追全文块，且指令行仍是链尾最后一行', () => {
  withRoot((root) => {
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'rule A\n');
    const cm = cmAt(root); // 构造 = 刷新点：基线捕获 'rule A\n'
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'rule A\nrule B\n');
    const notices = cm.appendInstructionLine('Current instruction: do X');
    assert.equal(notices.length, 1);
    assert.match(notices[0], /^AGENTS\.md changed/, '说明行以变更头开始（英文单语）');
    assert.match(notices[0], /rule B/, '承载最新磁盘全文');
    const chain = cm.chainView();
    assert.equal(chain[chain.length - 1].observation, 'Current instruction: do X', '指令恒为链尾最后一行');
    assert.equal(chain[chain.length - 2].action, 'notice', '说明行紧邻其前');
  });
});

test('同一变更只尾追一次（baseline 前进），再改再追', () => {
  withRoot((root) => {
    const cm = cmAt(root);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'v2\n');
    assert.equal(cm.appendInstructionLine('t1').length, 1);
    assert.equal(cm.appendInstructionLine('t2').length, 0, '未再改不重复');
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'v3\n');
    assert.equal(cm.appendInstructionLine('t3').length, 1);
  });
});

test('AGENTS.md 消失 → 尾追 (AGENTS.md is gone)', () => {
  withRoot((root) => {
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'v1\n');
    const cm = cmAt(root);
    fs.unlinkSync(path.join(root, 'AGENTS.md'));
    const notices = cm.appendInstructionLine('t');
    assert.equal(notices.length, 1);
    assert.match(notices[0], /^AGENTS\.md changed/);
    assert.match(notices[0], /\(AGENTS\.md is gone\)/);
  });
});

test('超 4096 字符截断 + read 指针', () => {
  withRoot((root) => {
    const cm = cmAt(root);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), `start\n${'x'.repeat(5000)}\n`);
    const [notice] = cm.appendInstructionLine('t');
    assert.ok(notice.length < 5000, '已截断');
    assert.match(notice, /read .*AGENTS\.md/, '含 read 指针');
    assert.match(notice, /\(truncated\)/);
  });
});

test('技能清单新增 → 尾追一行（正文不进上下文，描述随行）', () => {
  withRoot((root) => {
    const cm = cmAt(root);
    const dir = path.join(root, '.sunshinex', 'skills', 'newone');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), ['---', 'name: New One', 'description: brand new skill', '---', 'body', ''].join('\n'));
    const notices = cm.appendInstructionLine('t');
    assert.equal(notices.filter((n) => n.includes('newone')).length, 1);
    // 2026-10-30 用户裁定「技能描述变化后肯定要追尾」：added 行随带描述（正文仍不进上下文）
    assert.match(notices.find((n) => n.includes('newone'))!, /^\[skills\] added: newone \(brand new skill\) — load with the skill tool$/);
    assert.ok(!notices.some((n) => n.includes('body')), '技能正文不进上下文');
  });
});

test('技能描述变更 → updated 行；移除 → removed 行（基线随比对前进各告知一次）', () => {
  withRoot((root) => {
    const dir = path.join(root, '.sunshinex', 'skills', 'evolve');
    fs.mkdirSync(dir, { recursive: true });
    const write = (description: string): void =>
      fs.writeFileSync(path.join(dir, 'SKILL.md'), ['---', 'name: Evolve', `description: ${description}`, '---', 'body', ''].join('\n'));
    write('v1 desc'); // 构造前就位（基线含该技能——否则首条消息误报 added）
    const cm = cmAt(root);
    assert.equal(cm.appendInstructionLine('t1').filter((n) => n.includes('evolve')).length, 0, '基线捕获后无漂移');
    write('v2 desc changed');
    assert.match(cm.appendInstructionLine('t2').find((n) => n.includes('evolve'))!, /^\[skills\] updated: evolve — v2 desc changed$/, '描述变更尾追 updated 行');
    assert.equal(cm.appendInstructionLine('t3').filter((n) => n.includes('evolve')).length, 0, '同一变更只告知一次');
    fs.rmSync(dir, { recursive: true, force: true });
    assert.match(cm.appendInstructionLine('t4').find((n) => n.includes('removed'))!, /^\[skills\] removed: evolve \(no longer available\)$/, '移除尾追 removed 行');
  });
});

test('reloadContext 后基线重置：快照已是最新，不再重复尾追', () => {
  withRoot((root) => {
    const cm = cmAt(root);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'v2\n');
    assert.equal(cm.appendInstructionLine('t1').length, 1);
    cm.reloadContext();
    assert.equal(cm.appendInstructionLine('t2').length, 0);
  });
});

test('前缀不变量：变更后相邻帧仅尾部新增（断言 contextSnapshot 首条字节不变）', () => {
  withRoot((root) => {
    const cm = cmAt(root);
    const head = cm.assemble([])[0].content;
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'v2\n');
    cm.appendInstructionLine('t');
    assert.equal(cm.assemble([])[0].content, head, '前置段首条字节不变');
  });
});


test('记忆索引中途变化 → 尾追正文级漂移块（supersession 声明 + 新索引全文 + slug 失联警告），基线前进只告知一次', () => {
  withRoot((root) => {
    const cm = cmAt(root);
    const before = cm.assemble();
    // 快照冻结后落一条记忆（模拟下会话/他端写入或收口提取落盘）
    const memDir = path.join(resolveDataDir(root), 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    fs.writeFileSync(path.join(memDir, 'user-prefers-md.md'), '---\ntype: user\ncreated: 2026-09-18\ndescription: prefers tables\n---\nbody');
    fs.writeFileSync(path.join(memDir, 'MEMORY.md'), '# Memory Index\n\n- [prefers tables](user-prefers-md.md)：tables preferred for structured output');
    const notices = cm.appendInstructionLine('Current instruction: do Y');
    assert.equal(notices.filter((n) => n.startsWith('[memory] index changed')).length, 1, '记忆索引变更恰好一条说明');
    const memNotice = notices.find((n) => n.startsWith('[memory] index changed'))!;
    assert.match(memNotice, /supersedes|authoritative until the next refresh point/, 'supersession 声明（链尾即权威）');
    assert.match(memNotice, /may no longer resolve/, 'slug 失联警告（整理合并后旧 slug 可能 404）');
    assert.match(memNotice, /prefers tables/, '承载新索引全文（正文级尾追，非读取指针）');
    const chain = cm.chainView();
    assert.equal(chain[chain.length - 1].observation, 'Current instruction: do Y', '指令仍为链尾最后一行');
    // 前置段字节冻结：快照首条与变更前逐字节一致，差异只允许落在尾部
    const after = cm.assemble();
    assert.equal(JSON.stringify(after[0]), JSON.stringify(before[0]), '前置段首条逐字节不变（前缀零击穿）');
    assert.ok(after.length >= before.length, '装配产物只增不减');
    // 基线前进：同一变更不重复告知
    const again = cm.checkConstantsDrift();
    assert.equal(again.filter((n) => n.startsWith('[memory]')).length, 0, '同一变更只告知一次');
    // 刷新点（reloadContext）重读后快照与基线对齐，不再漂移
    cm.reloadContext();
    assert.equal(cm.checkConstantsDrift().length, 0, '刷新点对齐后零漂移');
  });
});

test('记忆索引清空 → 漂移块显式空态标注（不产空正文）', () => {
  withRoot((root) => {
    const memDir = path.join(resolveDataDir(root), 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    fs.writeFileSync(path.join(memDir, 'MEMORY.md'), '# Memory Index\n\n- [old fact](old-slug.md)：stale entry');
    const cm = cmAt(root); // 基线 = 有一条
    fs.writeFileSync(path.join(memDir, 'MEMORY.md'), ''); // 全部删除（rebuildIndex 空集写空文件形态）
    const notices = cm.appendInstructionLine('t');
    const memNotice = notices.find((n) => n.startsWith('[memory] index changed'));
    assert.ok(memNotice !== undefined, '清空也构成漂移');
    assert.match(memNotice, /\(the memory index is now empty\)/, '空态显式标注');
  });
});

test('外置 agent 清单漂移（第八基线）→ 尾追一行 [external agents] 说明（spawn 工具描述可能过期，该行为当前），基线前进只告知一次', () => {
  // 外置清单只读全局档：SUNSHINEX_USER_CONFIG_DIR 重定向（config/external-agents.test 同款夹具）
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-cm-extdrift-'));
  const prevConfigDir = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  const writeAgents = (entries: object[]): void =>
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({ version: 1, externalAgents: entries }), 'utf8');
  try {
    const root = path.join(cfg, 'root');
    fs.mkdirSync(root, { recursive: true });
    writeAgents([{ id: 'codex', preset: 'codex' }]); // 构造前就位（基线含该条——首查零漂移）
    const cm = cmAt(root);
    assert.equal(cm.appendInstructionLine('t1').filter((n) => n.startsWith('[external agents]')).length, 0, '基线捕获后零漂移');
    writeAgents([{ id: 'codex', preset: 'codex' }, { id: 'claude-code', preset: 'claude-code' }]); // 全局档加一条
    const notices = cm.appendInstructionLine('t2');
    const ext = notices.find((n) => n.startsWith('[external agents]'));
    assert.ok(ext !== undefined, '外置清单变更尾追说明行');
    assert.match(
      ext!,
      /^\[external agents\] added: claude-code \(Claude Code\) — spawn with the external parameter \(the list in the spawn tool description above may be stale; this line is current\)$/,
      'added 行带实例名与尾追提示（链行英文单语）',
    );
    assert.equal(cm.checkConstantsDrift().filter((n) => n.startsWith('[external agents]')).length, 0, '基线前进：同一变更只告知一次');
    // 指令恒为链尾最后一行（说明行紧邻其前——appendInstructionLine 既有秩序不变）
    const chain = cm.chainView();
    assert.equal(chain[chain.length - 1].observation, 't2');
    assert.equal(chain[chain.length - 2].action, 'notice');
  } finally {
    if (prevConfigDir === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prevConfigDir;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
});
