import { textReplyToChatFace } from '../model/chat-stub';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AgentRegistry, builtinAgentRoles, parseAgentFrontmatter, resolveSpawnSpec, SubagentRunner } from './subagent';
import { listAgents, loadAgentsView } from '../catalog/agents';
import { ProcessSandbox } from './security/sandbox';
import { SecurityGuard } from './security/guard';
import { PolicyEngine } from './security/policy';
import { SafetyChain } from './security/chain';
import { ToolRegistry } from './tools';
import { builtinTools } from './tools/builtin';
import { ContextManager } from './context';
import { FileStore } from '../storage/adapter';
import { ScriptedAdapter } from '../model/adapter';
import type { ModelAdapter } from '../model/adapter';
import type { SessionEvent } from '../types';
import { TaskRegistry } from './tasks';
import type { ExecOpts } from '../types';

/** 删除曾作为 exec cwd 的临时树。win32 上 Git Bash/MSYS 退出后目录句柄释放有尾窗；
 *  Node `fs.rmSync` 对此类 EPERM/EBUSY 不按 maxRetries 退避（本机探针：活锁或尾窗下即时上抛），故自写有界轮询。 */
async function rmExecCwdTree(root: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      fs.rmSync(root, { recursive: true, force: true });
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if ((code !== 'EPERM' && code !== 'EBUSY') || i >= 20) throw e;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}

test('AgentRegistry：内建四角色可解析、未命中 fail-fast', () => {
  const reg = new AgentRegistry();
  reg.registerBuiltins();
  for (const id of ['planner', 'developer', 'tester', 'reviewer']) {
    const def = reg.resolve(id);
    assert.ok(def.name.length > 0 && def.framing.length > 0);
  }
  assert.throws(() => reg.resolve('ghost'), /未找到智能体|not found/i);
});

test('AgentRegistry：目录注册制加载与畸形 fail-fast（同 skills/MCP 装配纪律）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-agents-'));
  try {
    fs.mkdirSync(path.join(root, '.sunshinex', 'agents', 'code-reviewer'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.sunshinex', 'agents', 'code-reviewer', 'agent.md'),
      '---\nname: code-reviewer\ndescription: 审查代码变更\nversion: 1.0.0\n---\n\n以审查者角色框定工作，产出审查报告。',
    );
    const reg = new AgentRegistry();
    reg.registerBuiltins();
    reg.loadAgents(root);
    const def = reg.resolve('code-reviewer');
    assert.equal(def.name, 'code-reviewer');
    assert.ok(def.framing.includes('审查者'), '角色框定取 frontmatter 之后正文');

    // 缺 frontmatter → 整次加载 fail-fast，不静默跳过
    fs.mkdirSync(path.join(root, '.sunshinex', 'agents', 'bad'), { recursive: true });
    fs.writeFileSync(path.join(root, '.sunshinex', 'agents', 'bad', 'agent.md'), '无 frontmatter 正文');
    const bad = new AgentRegistry();
    bad.registerBuiltins();
    assert.throws(() => bad.loadAgents(root), /frontmatter/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AgentRegistry：显式解析 live 读盘——会中新写 agent 即时可用，坏档不拖垮其它条目，内置停用 tombstone 生效', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ag-live-'));
  const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ag-live-global-'));
  try {
    const writeAgent = (base: string, id: string, md: string): void => {
      fs.mkdirSync(path.join(base, 'agents', id), { recursive: true });
      fs.writeFileSync(path.join(base, 'agents', id, 'agent.md'), md);
    };
    const reg = new AgentRegistry();
    reg.registerBuiltins();
    reg.loadAgents(root, globalDir);
    assert.throws(() => reg.resolve('late'), /not found/i);

    // 会话装配后新写全局/项目 agent：无需重新 loadAgents，显式解析立即可见
    writeAgent(globalDir, 'glob-late', '---\nname: Global Late\ndescription: gd\n---\nglobal framing');
    fs.mkdirSync(path.join(root, '.sunshinex', 'agents', 'late'), { recursive: true });
    fs.writeFileSync(path.join(root, '.sunshinex', 'agents', 'late', 'agent.md'), '---\nname: Late\ndescription: ld\nmodel: m1\n---\nlate framing');
    assert.equal(reg.resolve('glob-late').name, 'Global Late');
    assert.equal(reg.resolve('late').framing, 'late framing');
    // 新写项目同名覆盖较低全局层
    writeAgent(globalDir, 'late', '---\nname: Old Late\n---\nold');
    assert.equal(reg.resolve('late').framing, 'late framing');

    // 新写的坏档不影响其它 agent 的 live 解析
    fs.mkdirSync(path.join(root, '.sunshinex', 'agents', 'broken'), { recursive: true });
    fs.writeFileSync(path.join(root, '.sunshinex', 'agents', 'broken', 'agent.md'), 'no frontmatter');
    assert.equal(reg.resolve('glob-late').name, 'Global Late');
    assert.throws(() => reg.resolve('broken'), /not found/i);

    // 会中新写 enabled:false 的内置角色 tombstone：内置兜底立即可见停用
    fs.mkdirSync(path.join(globalDir, 'agents', 'planner'), { recursive: true });
    fs.writeFileSync(path.join(globalDir, 'agents', 'planner', 'agent.md'), '---\nname: Planner Off\n---\nbody');
    fs.writeFileSync(path.join(globalDir, 'agents', 'planner', 'agent.md'), '---\nname: Planner Off\nenabled: false\n---\nbody');
    assert.throws(() => reg.resolve('planner'), /not found/i);
    // 非法 id 不拼路径、按未找到失败
    assert.throws(() => reg.resolve('../escape'), /not found/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(globalDir, { recursive: true, force: true });
  }
});

/* ---------- G8c-T1：AgentRegistry 两级装载（全局先装、项目遮蔽）+ 宽容视图 ---------- */

describe('G8c-T1 两级装载与宽容视图', () => {
  /** fixture 单点：向 <dir>/agents/<id>/agent.md 写一份全局注册物料 */
  function writeAgent(dir: string, id: string, md: string): void {
    fs.mkdirSync(path.join(dir, 'agents', id), { recursive: true });
    fs.writeFileSync(path.join(dir, 'agents', id, 'agent.md'), md);
  }

  /** fixture 单点：向 <root>/.sunshinex/agents/<id>/agent.md 写一份项目注册物料 */
  function writeProjectAgent(root: string, id: string, md: string): void {
    fs.mkdirSync(path.join(root, '.sunshinex', 'agents', id), { recursive: true });
    fs.writeFileSync(path.join(root, '.sunshinex', 'agents', id, 'agent.md'), md);
  }

  /** frontmatter 物料模板（extra 透传可选声明键行） */
  const agentMd = (name: string, body: string, extra = ''): string =>
    `---\nname: ${name}\ndescription: d-${name}\n${extra}---\n\n${body}`;

  test('①两级装载+项目遮蔽：同 id 项目版胜出；仅全局有 → 全局版可解析', () => {
    const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ag-global-'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ag-proj-'));
    try {
      writeAgent(globalDir, 'shared', agentMd('shared-global', '全局版框定'));
      writeAgent(globalDir, 'glob-only', agentMd('glob-only', '仅全局框定'));
      writeProjectAgent(root, 'shared', agentMd('shared-project', '项目版框定'));
      const reg = new AgentRegistry();
      reg.registerBuiltins();
      reg.loadAgents(root, globalDir);
      const shadowed = reg.resolve('shared');
      assert.equal(shadowed.name, 'shared-project', '项目同名 id 遮蔽全局条目');
      assert.equal(shadowed.framing, '项目版框定', '遮蔽后框定正文取项目版');
      assert.equal(reg.resolve('glob-only').name, 'glob-only', '仅全局有 → 全局版装载');
    } finally {
      fs.rmSync(globalDir, { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('②loadAgentsView：source/遮蔽标记/bodyPreview 截断/畸形宽容入 warnings 不抛', () => {
    const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-view-global-'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-view-proj-'));
    try {
      writeAgent(globalDir, 'shared', agentMd('g-shared', '全局正文'));
      writeAgent(globalDir, 'glob-only', agentMd('glob-only', '仅全局正文'));
      writeProjectAgent(root, 'shared', agentMd('p-shared', 'P'.repeat(300)));
      writeProjectAgent(root, 'proj-only', agentMd('proj-only', '仅项目正文'));
      // 畸形全局物料：视图必须宽容（入 warnings），不影响其余条目
      fs.mkdirSync(path.join(globalDir, 'agents', 'bad'), { recursive: true });
      fs.writeFileSync(path.join(globalDir, 'agents', 'bad', 'agent.md'), '无 frontmatter 正文');

      const view = loadAgentsView(root, globalDir);
      const by = (id: string, source: 'project' | 'global') =>
        view.entries.find((e) => e.id === id && e.source === source);

      const projShared = by('shared', 'project');
      assert.ok(projShared, '项目撞名条目在列');
      assert.equal(projShared.name, 'p-shared');
      assert.equal(projShared.shadowed, false, '项目条目（生效版）不标 shadowed');
      assert.equal(projShared.bodyPreview.length, 200, '正文前 200 字符截断');
      assert.equal(projShared.bodyPreview, 'P'.repeat(200), 'bodyPreview 取 frontmatter 之后正文前段');

      const globShared = by('shared', 'global');
      assert.ok(globShared, '全局撞名条目保留在列表（不删除）');
      assert.equal(globShared.name, 'g-shared');
      assert.equal(globShared.shadowed, true, '项目撞名 → 全局条 shadowed=true');

      assert.ok(by('glob-only', 'global'), '仅全局条目在列');
      assert.equal(by('glob-only', 'global')!.shadowed, false, '未被遮蔽的全局条目不标 shadowed');
      assert.equal(by('glob-only', 'global')!.bodyPreview, '仅全局正文');
      assert.ok(by('proj-only', 'project'), '仅项目条目在列');

      assert.equal(view.warnings.length, 1, '畸形文件恰好入一条 warning');
      assert.ok(
        view.warnings[0]!.includes(path.join(globalDir, 'agents', 'bad', 'agent.md')),
        `warnings 含文件路径，实际：${view.warnings[0]}`,
      );
      assert.ok(!view.entries.some((e) => e.id === 'bad'), '畸形条目不入清单');
    } finally {
      fs.rmSync(globalDir, { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('③两级任一畸形文件 → loadAgents 整次 throw（fail-fast 纪律零变）', () => {
    const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ff-global-'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ff-proj-'));
    try {
      writeAgent(globalDir, 'ok-g', agentMd('ok-g', '正常全局'));
      writeProjectAgent(root, 'ok-p', agentMd('ok-p', '正常项目'));
      // 全局级畸形
      fs.mkdirSync(path.join(globalDir, 'agents', 'bad-g'), { recursive: true });
      fs.writeFileSync(path.join(globalDir, 'agents', 'bad-g', 'agent.md'), '无 frontmatter 正文');
      const regG = new AgentRegistry();
      regG.registerBuiltins();
      assert.throws(() => regG.loadAgents(root, globalDir), /frontmatter/i, '全局级畸形整次 fail-fast');

      // 项目级畸形（全局干净）
      const cleanGlobal = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ff-clean-'));
      try {
        writeProjectAgent(root, 'bad-p', '无 frontmatter 正文');
        const regP = new AgentRegistry();
        regP.registerBuiltins();
        assert.throws(() => regP.loadAgents(root, cleanGlobal), /frontmatter/i, '项目级畸形整次 fail-fast');
      } finally {
        fs.rmSync(cleanGlobal, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(globalDir, { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('④无全局目录=空注册（既有单参语义零破坏）；缺省 globalDir=userConfigDir()（HOME 重定向夹具）', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-home-'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-solo-'));
    const prevHome = process.env.HOME;
    try {
      writeProjectAgent(root, 'only', agentMd('only', '项目独有框定'));
      // HOME 指向空夹具（无 .sunshinex）→ 缺省全局目录不存在 = 空注册，单参调用零破坏
      process.env.HOME = home;
      const reg = new AgentRegistry();
      reg.registerBuiltins();
      reg.loadAgents(root);
      assert.equal(reg.resolve('only').name, 'only', '项目条目照常装载');
      assert.throws(() => reg.resolve('ghost'), /not found/i, '全局缺席时不引入任何条目');

      // HOME 下补 .sunshinex/agents → 单参缺省即读全局（userConfigDir 解析验证）
      writeAgent(path.join(home, '.sunshinex'), 'home-agent', agentMd('home-agent', '家目录全局框定'));
      const reg2 = new AgentRegistry();
      reg2.registerBuiltins();
      reg2.loadAgents(root);
      assert.equal(reg2.resolve('home-agent').name, 'home-agent', '缺省 globalDir 取 userConfigDir()');
    } finally {
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('⑤builtinAgentRoles：四预设角色展开（role/name/framing）', () => {
    const roles = builtinAgentRoles();
    assert.deepEqual(
      roles.map((r) => r.role),
      ['planner', 'developer', 'tester', 'reviewer'],
      '四角色完整展开',
    );
    for (const r of roles) {
      assert.ok(r.name.length > 0, `${r.role} 角色名非空`);
      assert.ok(r.framing.length > 0, `${r.role} 框定非空`);
    }
  });
});

/* ---------- Task 7：AgentRegistry 两级装载收口（新家遮蔽全局 + enabled 剔除 + 视图 catalog 薄委托） ---------- */

describe('Task 7 两级装载收口', () => {
  /** fixture：向 <dir>/agents/<id>/agent.md 写一份全局注册物料 */
  function writeAgent(dir: string, id: string, md: string): void {
    fs.mkdirSync(path.join(dir, 'agents', id), { recursive: true });
    fs.writeFileSync(path.join(dir, 'agents', id, 'agent.md'), md);
  }

  /** fixture：向项目新家 <root>/.sunshinex/agents/<id>/agent.md 写一份注册物料 */
  function writeNewHomeAgent(root: string, id: string, md: string): void {
    fs.mkdirSync(path.join(root, '.sunshinex', 'agents', id), { recursive: true });
    fs.writeFileSync(path.join(root, '.sunshinex', 'agents', id, 'agent.md'), md);
  }

  /** frontmatter 物料模板（extra 透传可选声明键行，如 enabled: false） */
  const agentMd = (name: string, body: string, extra = ''): string =>
    `---\nname: ${name}\ndescription: d-${name}\n${extra}---\n\n${body}`;

  test('①两级装载：新家遮蔽全局（last-wins），旧位置 <root>/agents 不参与装载', () => {
    const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7-global-'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7-proj-'));
    try {
      writeAgent(globalDir, 'shared', agentMd('g-shared', '全局框定'));
      fs.mkdirSync(path.join(root, 'agents', 'legacy-only'), { recursive: true });
      fs.writeFileSync(path.join(root, 'agents', 'legacy-only', 'agent.md'), agentMd('legacy-only', '旧位置框定'));
      writeNewHomeAgent(root, 'shared', agentMd('newhome-shared', '新家框定'));
      const reg = new AgentRegistry();
      reg.registerBuiltins();
      reg.loadAgents(root, globalDir);
      const def = reg.resolve('shared');
      assert.equal(def.name, 'newhome-shared', '新家最后装载，同 id 遮蔽全局');
      assert.equal(def.framing, '新家框定', '遮蔽后 framing 取新家版正文');
      assert.throws(() => reg.resolve('legacy-only'), /not found/i, '旧位置条目不参与装载');
      assert.equal(fs.existsSync(path.join(root, 'agents', 'legacy-only', 'agent.md')), true, '旧位置目录不被触碰');

      // 项目新家独占条目遮蔽全局
      writeAgent(globalDir, 'migrated', agentMd('g-migrated', '全局框定'));
      writeNewHomeAgent(root, 'migrated', agentMd('l-migrated', '新家框定'));
      const reg2 = new AgentRegistry();
      reg2.registerBuiltins();
      reg2.loadAgents(root, globalDir);
      assert.equal(reg2.resolve('migrated').name, 'l-migrated', '项目新家条目生效（遮蔽全局）');
    } finally {
      fs.rmSync(globalDir, { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('②enabled:false 装配期剔除：不进注册表（resolve 沿现状 throw）；剔除先于遮蔽——停用条目不覆盖低层级；视图不受影响照列', () => {
    // HOME 桩（沿 G8c-T1 ④ 先例）：首段单参 loadAgents 的全局层缺省回落真实 userConfigDir()/agents——
    // 开发机全局恰有启用 id 'off' 则不 throw 断言红、有畸形 agent.md 则整次 fail-fast 红，环境敏感必桩
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7en-home-'));
    const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7en-global-'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7en-proj-'));
    const prevHome = process.env.HOME;
    try {
      process.env.HOME = home;
      writeNewHomeAgent(root, 'off', agentMd('off', '停用框定', 'enabled: false\n'));
      writeNewHomeAgent(root, 'on', agentMd('on', '启用框定'));
      const reg = new AgentRegistry();
      reg.registerBuiltins();
      reg.loadAgents(root);
      assert.throws(() => reg.resolve('off'), /not found/i, 'enabled:false 条目不进注册表');
      assert.equal(reg.resolve('on').name, 'on', 'enabled 缺省 true 照常装载');

      // 剔除先于遮蔽：停用版不覆盖全局启用版（skip 静默跳过、不写 defs——低层级同 id 仍生效）
      writeAgent(globalDir, 'dual', agentMd('dual-global', '全局启用框定'));
      writeNewHomeAgent(root, 'dual', agentMd('dual-newhome', '停用框定', 'enabled: false\n'));
      const reg2 = new AgentRegistry();
      reg2.registerBuiltins();
      reg2.loadAgents(root, globalDir);
      assert.equal(reg2.resolve('dual').name, 'dual-global', '停用条目不遮蔽低层级，全局启用版仍生效');

      // 视图不受运行时剔除影响：enabled:false 条目照列（启停是写面/视图操作，catalog 同口径）
      const view = loadAgentsView(root, globalDir);
      assert.ok(
        view.entries.some((e) => e.id === 'off' && e.source === 'project'),
        'enabled:false 条目仍在视图中（仅注册表剔除）',
      );
      assert.ok(
        view.entries.some((e) => e.id === 'dual' && e.source === 'project') &&
          view.entries.some((e) => e.id === 'dual' && e.source === 'global'),
        '视图双行照列，不受装配剔除影响',
      );
    } finally {
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(globalDir, { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('③loadAgentsView = catalog listAgents 薄委托：两级条目逐行形状映射一致（scope→source/enabled 照列/遮蔽标注）', () => {
    const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7vw-global-'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-t7vw-proj-'));
    try {
      // 全局：独有 + 新家撞名 + enabled:false（三态齐备）
      writeAgent(globalDir, 'gOnly', agentMd('gOnly', '全局正文'));
      writeAgent(globalDir, 'shared', agentMd('g-shared', '全局正文'));
      writeAgent(globalDir, 'offg', agentMd('offg', '停用全局正文', 'enabled: false\n'));
      writeAgent(globalDir, 'dual', agentMd('g-dual', '全局正文'));
      // 新家：独有 ×2 + 撞全局 shared + 撞全局 dual + 畸形 bad
      writeNewHomeAgent(root, 'shared', agentMd('n-shared', '新家正文'));
      writeNewHomeAgent(root, 'nhOnly', agentMd('nhOnly', '新家正文'));
      writeNewHomeAgent(root, 'dual', agentMd('n-dual', '新家正文'));
      fs.mkdirSync(path.join(root, '.sunshinex', 'agents', 'bad'), { recursive: true });
      fs.writeFileSync(path.join(root, '.sunshinex', 'agents', 'bad', 'agent.md'), '无 frontmatter 正文');

      const view = loadAgentsView(root, globalDir);
      const listing = listAgents(root, globalDir);

      // 形状映射一致性：catalog 每条目按视图形状映射（scope→source、可选键按需）后在视图中逐行可寻；
      // shadowed 由 catalog 单点按装载序标注（项目撞全局行照列且生效、全局行降 shadowed）
      for (const e of listing.entries) {
        const row = view.entries.find((v) => v.id === e.id && v.source === e.scope);
        assert.ok(row, `catalog ${e.scope}/${e.id} 应有对应视图行（薄委托不丢行）`);
        assert.equal(row.shadowed, e.shadowed, `shadowed 映射一致（catalog 单点标注）：${e.scope}/${e.id}`);
        assert.equal(row.name, e.meta.name, `name 映射一致：${e.scope}/${e.id}`);
        assert.equal(row.bodyPreview, e.bodyPreview, `bodyPreview 映射一致：${e.scope}/${e.id}`);
        assert.equal(row.description, e.meta.description || undefined, `description 可选键映射一致：${e.scope}/${e.id}`);
        // Task 27.5 富化（控制器 T23/T26 评审裁定的 REST 改面）：enabled 直映 catalog 条目（零二次扫盘）
        assert.equal(row.enabled, e.meta.enabled, `enabled 映射一致：${e.scope}/${e.id}`);
      }
      // enabled:false 照列（视图不受运行时剔除影响）：offg 行在场且不被剔除
      assert.ok(listing.entries.some((e) => e.id === 'offg' && e.scope === 'global'), 'catalog 对 enabled:false 照列');
      assert.ok(view.entries.some((e) => e.id === 'offg' && e.source === 'global'), '视图同口径照列 enabled:false');

      // 项目撞全局行：项目行（生效版）+ 全局行（shadowed=true）两行齐列，与装载序一致
      const nDual = view.entries.find((e) => e.id === 'dual' && e.source === 'project');
      assert.ok(nDual, '项目撞全局行在视图中保留');
      assert.equal(nDual.shadowed, false, '项目行（生效版）不标 shadowed');
      assert.equal(nDual.bodyPreview, '新家正文');
      const gDual = view.entries.find((e) => e.id === 'dual' && e.source === 'global');
      assert.equal(gDual!.shadowed, true, '项目撞名 → 全局行 shadowed=true（catalog 单点标注）');

      // 项目行先于全局行（生效视图优先，G8c-T1 既有序保持）
      const ids = view.entries.map((e) => e.id);
      assert.ok(ids.indexOf('nhOnly') < ids.indexOf('gOnly'), '项目条目先于全局条目');
      // 畸形文件：恰好一条 warning（单次列举，无哨兵去重面），含文件路径；畸形条目不入清单
      assert.equal(view.warnings.length, 1, '畸形文件告警恰一条');
      assert.ok(view.warnings[0]!.includes(path.join(root, '.sunshinex', 'agents', 'bad', 'agent.md')), 'warning 含文件路径');
      assert.ok(!view.entries.some((e) => e.id === 'bad'), '畸形条目不入清单');
    } finally {
      fs.rmSync(globalDir, { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

test('resolveSpawnSpec：同传两行 / 仅 prompt 内联 / 仅 agent_id 缺省续接行 / 显式任务行优先 / 缺名与皆缺报错', () => {
  const reg = new AgentRegistry();
  reg.registerBuiltins();

  const both = resolveSpawnSpec(reg, { agent_id: 'reviewer', prompt: '审查 src/foo.ts', label: '审查' });
  assert.ok(both.roleLine!.includes('reviewer'), '角色行含角色标识（graph 先例模板）');
  assert.equal(both.taskLine, '审查 src/foo.ts');
  assert.equal(both.label, '审查');

  const inline = resolveSpawnSpec(reg, { prompt: '独立任务', label: '独立任务' });
  assert.equal(inline.roleLine, undefined, '内联临时无角色行');
  assert.equal(inline.taskLine, '独立任务');
  assert.equal(inline.label, '独立任务');

  const onlyId = resolveSpawnSpec(reg, { agent_id: 'planner', label: 'planner' });
  assert.ok(onlyId.roleLine !== undefined);
  assert.ok(onlyId.taskLine.length > 0, '仅 agent_id 时缺省续接任务行兜底');

  const explicit = resolveSpawnSpec(reg, { agent_id: 'tester', label: '回归' }, { taskLine: '跑全量回归' });
  assert.equal(explicit.taskLine, '跑全量回归', 'graph 显式任务行优先于缺省续接行');

  assert.throws(() => resolveSpawnSpec(reg, { label: 'x' }), /agent_id 与 prompt 皆缺|both missing/i);
  assert.throws(() => resolveSpawnSpec(reg, { prompt: 'x', label: '' }), /label is required/i, '缺名不做回退兜底');
  assert.throws(() => resolveSpawnSpec(reg, { prompt: 'x', label: '   ' }), /label is required/i, '空白名同拒');
});

/* ---------- 执行半边（Task 3）测试脚手架 ---------- */

interface Harness {
  tmp: string;
  safety: SafetyChain;
  registry: ToolRegistry;
  context: ContextManager;
  makeRunner(model: ModelAdapter, onEvent?: (e: SessionEvent) => void, opts?: { noBudget?: boolean }): SubagentRunner;
}

function makeHarness(tmp: string): Harness {
  const store = new FileStore(path.join(tmp, '.data'));
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), tmp);
  const registry = new ToolRegistry();
  for (const t of builtinTools(safety, tmp)) registry.register(t);
  const context = new ContextManager(tmp, store);
  const reg = new AgentRegistry();
  reg.registerBuiltins();
  return {
    tmp,
    safety,
    registry,
    context,
    // spawn 通道缺省挂标准预算源（对应 reactor run 接线）；失败用例可覆写、INVALID_STATE 用例可关闭
    makeRunner: (model, onEvent, opts) => {
      const runner = new SubagentRunner({ registry, safety, context, model, ...(onEvent ? { onEvent } : {}) }, reg);
      if (!opts?.noBudget) runner.attachParent(() => ({ maxSteps: 200, tokenCap: 100_000 }));
      return runner;
    },
  };
}

/** capture 桩：透传 scripted 应答并记录每次 prompt（回归矩阵取帧用，对齐 graph agents.test 惯用法） */
function captureModel(scripted: ScriptedAdapter): { model: ModelAdapter; prompts: string[] } {
  const prompts: string[] = [];
  const model: ModelAdapter = {
    provider: 'capture',
    chat: async (req, hooks) => {
      prompts.push(req.messages.map((m) => m.content).join('\n'));
      return scripted.chat(req, hooks);
    },
  } as ModelAdapter;
  return { model, prompts };
}

test('Runner 工具面收窄：todo_write 恒不在子面（规格 D9）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-runner-todo-'));
  try {
    const h = makeHarness(tmp);
    const runner = h.makeRunner(new ScriptedAdapter([JSON.stringify({ done: true, reply: 'ok' })]));
    const deft = runner.deriveChildRegistry();
    assert.ok(!deft.has('todo_write'), '缺省派生子面恒无 todo_write');
    assert.ok(!deft.has('ask_question'), '子面无 ask_question：HITL 归主链，fork 内不向用户发问');
    assert.ok(!deft.has('worktree'), '子面无 worktree：活动根是父子共享状态，子智能体不得切换');
    assert.ok(!deft.has('spawn'), '缺省派生子面恒无 spawn');
    // 2026-11-14 spawn tools 口封闭:显式清单分叉退役,单一口径恒剔(与缺省派生同面)
    const single = runner.deriveChildRegistry();
    assert.ok(single.has('read'), '单一口径保留普通工具 read');
    assert.ok(!single.has('todo_write') && !single.has('ask_question') && !single.has('worktree'), '单一口径恒剔 todo_write/ask_question/worktree');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
test('spawn 声明面：isolation 非法值 INVALID_ARG；worktree 合法', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-iso-decl-'));
  try {
    const h = makeHarness(tmp);
    const runner = h.makeRunner(new ScriptedAdapter(['{"done":true,"reply":"ok"}']));
    assert.throws(() => runner.validateSpawnInput({ prompt: 'w', label: 'w', isolation: 'docker' as 'worktree' }), /Unknown isolation/, '非法 isolation fail-fast');
    assert.doesNotThrow(() => runner.validateSpawnInput({ prompt: 'w', label: 'w', isolation: 'worktree' }), '合法值放行');
    assert.doesNotThrow(() => runner.validateSpawnInput({ prompt: 'w', label: 'w' }), '缺省无隔离放行');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
test('frontmatter 解析：isolation: worktree 键透传，缺省无', () => {
  const meta = parseAgentFrontmatter('---\nname: iso-bot\ndescription: d\nisolation: worktree\n---\nbody');
  assert.equal(meta.isolation, 'worktree', '声明键透传');
  assert.equal(parseAgentFrontmatter('---\nname: plain\n---\nb').isolation, undefined, '缺省无隔离');
});
test('Runner fork 组装：子首帧 = 主链严格前缀 + 尾追（role/task 行只在尾部）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-runner-prefix-'));
  try {
    const scripted = new ScriptedAdapter([
      JSON.stringify({ done: true, reply: '子任务完成' }),
    ]);
    const { model, prompts } = captureModel(scripted);
    const h = makeHarness(tmp);
    // 主链预置两条链行（模拟已发生的主任务轨迹）
    h.context.appendChain([{ action: 'node', observation: 'planner：上游结论行' }, { action: 'task', observation: '主任务：落地某功能' }]);
    const mainTail = h.context.chainView();
    const runner = h.makeRunner(model);
    const r = await runner.runSubagent({ prompt: '独立子任务', label: 'worker' });
    assert.ok(r.ok, `runSubagent 应成功：${JSON.stringify(r)}`);
    const forkFrame = prompts[prompts.length - 1];
    assert.ok(forkFrame.length > 0);
    // 主链基线文本必须逐字节出现在子首帧中（严格前缀语义：差异只允许在尾部尾追段）
    for (const step of mainTail) assert.ok(forkFrame.includes(step.observation), `主链行应进子首帧：${step.observation}`);
    assert.ok(
      forkFrame.lastIndexOf('独立子任务') > forkFrame.lastIndexOf('主任务：落地某功能'),
      '任务行尾追位于基线之后（尾部差异）',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Runner 私有性：子运行期间 chainView 零增长；成功终态恰好 +1 行（action node、[label] 前缀、首行截断）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-runner-private-'));
  try {
    // 子 Reactor 先执行一次工具调用再 done：工具观察必须只进 fork，不进主链
    const { model } = captureModel(new ScriptedAdapter([
      JSON.stringify({ tool: 'exec', input: { command: 'echo fork-step' }, done: false }),
      JSON.stringify({ done: true, reply: '结论首行\n第二行不应入链' }),
    ]));
    const h = makeHarness(tmp);
    const baseline = h.context.chainView().length;
    const runner = h.makeRunner(model);
    const r = await runner.runSubagent({ prompt: '干点活', label: 'worker' });
    assert.ok(r.ok);
    assert.equal(r.value.reply, '结论首行\n第二行不应入链');
    const after = h.context.chainView();
    assert.equal(after.length, baseline + 1, '终态恰好回写一行（结论行）');
    const last = after[after.length - 1];
    assert.equal(last.action, 'node');
    assert.ok(last.observation.startsWith('[worker] '), `结论行带 [label] 前缀，实际：${last.observation}`);
    assert.ok(last.observation.includes('结论首行') && !last.observation.includes('第二行'), '结论行只取 reply 首行（截断摘要）');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Runner 失败补丁行：子 Reactor 未完成 → 恰好 +1 行（action note）且 Result.fail', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-runner-fail-'));
  try {
    // 预算钉 maxSteps=1 且模型永远不给 done：步数耗尽 → 子未完成收束
    const { model } = captureModel(new ScriptedAdapter([
      JSON.stringify({ tool: 'exec', input: { command: 'echo step' }, done: false }),
    ]));
    const h = makeHarness(tmp);
    const baseline = h.context.chainView().length;
    const runner = h.makeRunner(model);
    const r = await runner.runSubagent({ prompt: '干点活', label: 'worker' }, { budget: { maxSteps: 1, tokenCap: 100_000 } });
    assert.ok(!r.ok, '未完成收束应返回 fail');
    assert.ok(['INCOMPLETE', 'MAX_STEPS'].includes(r.error.code), `失败码应为护栏语义，实际 ${r.error.code}`);
    const after = h.context.chainView();
    assert.equal(after.length, baseline + 1, '终态恰好回写一行（补丁行）');
    const last = after[after.length - 1];
    assert.equal(last.action, 'note');
    assert.ok(last.observation.startsWith('[worker] '), `补丁行带 [label] 前缀，实际：${last.observation}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Runner 工具面收窄：缺省子面 = 父全量 − spawn；tools 收窄取交集', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-runner-narrow-'));
  try {
    const h = makeHarness(tmp);
    const runner = h.makeRunner(new ScriptedAdapter([JSON.stringify({ done: true, reply: 'ok' })]));
    // 2026-11-14 tools 口封闭:无收窄分叉,缺省派生即唯一子面
    const narrowed = runner.deriveChildRegistry();
    const names = narrowed.list().map((t) => t.name);
    assert.ok(names.includes('read'), '子面保留 read');
    assert.ok(!names.includes('spawn'), '子面恒无 spawn');
    const deft = runner.deriveChildRegistry();
    assert.ok(deft.has('read') && deft.has('exec') && !deft.has('spawn'), '缺省派生 = 父全量 − spawn（深度 1 层缺省收窄）');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Runner 并发护栏：同层第 9 个并发返回 CONCURRENCY_LIMIT，不排队', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-runner-conc-'));
  try {
    // 挂起式桩：首个 done 由测试手动释放，制造 8 个在飞
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    const hanging: ModelAdapter = {
      provider: 'hang',
      chat: textReplyToChatFace(async () => {
        await gate;
        return JSON.stringify({ done: true, reply: 'ok' });
      }),
    };
    const h = makeHarness(tmp);
    const runner = h.makeRunner(hanging);
    const flights = Promise.all(
      Array.from({ length: 8 }, (_, i) => runner.runSubagent({ prompt: `并行任务${i}`, label: `w${i}` })),
    );
    const ninth = await runner.runSubagent({ prompt: '第9个', label: 'x' });
    assert.ok(!ninth.ok && ninth.error.code === 'CONCURRENCY_LIMIT', `第 9 个并发应被拒，实际 ${JSON.stringify(ninth)}`);
    release();
    const results = await flights;
    assert.ok(results.every((r) => r.ok), '前 8 个并发在飞后应正常完成');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Runner 预算源缺失：未 attachParent 时显式 INVALID_STATE（禁静默递归）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-runner-nobudget-'));
  try {
    const h = makeHarness(tmp);
    // 显式关闭脚手架缺省预算源：spawn 通道无预算 → 必须失败而非静默
    const runner = h.makeRunner(new ScriptedAdapter([JSON.stringify({ done: true, reply: 'ok' })]), undefined, { noBudget: true });
    const r = await runner.runSubagent({ prompt: '孤儿派生', label: 'w' });
    assert.ok(!r.ok && r.error.code === 'INVALID_STATE', `无预算源应 INVALID_STATE，实际 ${JSON.stringify(r)}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Runner 事件透传：子智能体事件经 onEvent 流出并带 subagent 标识', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-runner-event-'));
  try {
    const { model } = captureModel(new ScriptedAdapter([JSON.stringify({ done: true, reply: '事件任务完成' })]));
    const h = makeHarness(tmp);
    const events: SessionEvent[] = [];
    const runner = h.makeRunner(model, (e) => events.push(e));
    const r = await runner.runSubagent({ prompt: '发点事件', label: 'evt' });
    assert.ok(r.ok);
    assert.ok(events.some((e) => e.type === 'done'), 'done 事件应透传');
    const doneEvt = events.find((e) => e.type === 'done')!;
    assert.equal(doneEvt.payload?.subagent, 'evt', '透传事件带子智能体标识');
    const band = events.find((e) => e.type === 'step' && typeof e.payload?.taskBand === 'string');
    assert.ok(band !== undefined, 'fork 起步应发 taskBand(GUI 转录页用户气泡)');
    assert.equal(band!.payload?.subagent, 'evt');
    assert.equal(band!.payload?.taskBand, '发点事件');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('同名并发消歧：后到者 label #N 后缀，事件与结论行一致；不冲突时保持裸 label', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sub-disamb-'));
  try {
    let gateResolve!: () => void;
    const gate = new Promise<void>((res) => {
      gateResolve = res;
    });
    let calls = 0;
    // 挂起适配器对齐 subagent.spawn.test.ts 并发用例惯用法（ModelAdapter.complete 签名）
    const model: ModelAdapter = {
      provider: 'probe',
      chat: textReplyToChatFace(async () => {
        calls++;
        if (calls <= 4) {
          await gate;
          return JSON.stringify({ done: true, reply: '子完成' });
        }
        return JSON.stringify({ done: true, reply: '主链完成' });
      }),
    } as ModelAdapter;
    const h = makeHarness(tmp);
    const events: SessionEvent[] = [];
    const runner = h.makeRunner(model, (e) => events.push(e));
    // 注意：此处不经 spawn 工具（子面已剔除 spawn），直接调 runSubagent 双发同名并行
    const p1 = runner.runSubagent({ prompt: 'p1', label: 'w' });
    const p2 = runner.runSubagent({ prompt: 'p2', label: 'w' });
    await new Promise((res) => setTimeout(res, 30)); // 等两个子 Reactor 先后创建（后到者消歧）
    gateResolve();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.ok(r1.ok && r2.ok);
    const tags = events.filter((e) => e.type === 'done').map((e) => e.payload?.subagent);
    assert.deepEqual(
      [...tags].sort(),
      ['w', 'w#2'],
      `两个在飞同名子智能体事件标识应互异，实际 ${JSON.stringify(tags)}`,
    );
    const chain = h.context.chainView();
    const nodeLines = chain.filter((s) => s.action === 'node').map((s) => s.observation);
    assert.equal(nodeLines.length, 2);
    assert.ok(nodeLines.every((l) => l.startsWith('[w')), `结论行前缀应带消歧 label，实际 ${JSON.stringify(nodeLines)}`);
    // 顺序结束后第三次 spawn：计数归零，回裸 label（按 r3 之后的事件切片判定）
    const before = events.length;
    const r3 = await runner.runSubagent({ prompt: 'p3', label: 'w' });
    assert.ok(r3.ok);
    const tagsAfter = events.slice(before).filter((e) => e.type === 'done').map((e) => e.payload?.subagent);
    assert.deepEqual(tagsAfter, ['w'], '并发清零后新 spawn 应回裸 label');
    runner.detachParent();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('exec background:true 提交即返回，观察行含任务 ID 与输出路径，输出落任务日志', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-bgexec-'));
  try {
    const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), root);
    const registry = new ToolRegistry();
    const tasks = new TaskRegistry(path.join(root, 'data'));
    for (const t of builtinTools(safety, root, { tasks })) registry.register(t);
    const input = { purpose: 'two steps', command: 'echo step-1 && echo step-2', background: true };
    const p = registry.execute('exec', input, safety);
    // 等登记：execute 为异步提交（安全链审批→executor.submit），轮询账本出现记录后再断言字段。
    // 上限 10s 为安全网（win32 Git Bash 冷启动首字 ~1–1.4s，release 门禁全量负载下更慢；
    // 2s 上限打满即读文件早于终态行落盘的假红，2026-09-28 Windows release 门禁实锤），
    // 期望路径毫秒级条件退出不受影响
    for (let i = 0; i < 200 && tasks.list().length === 0; i++) await new Promise((r2) => setTimeout(r2, 50));
    const task = tasks.list().at(-1)!;
    assert.equal(task.kind, 'exec');
    assert.equal(task.title, 'two steps', 'purpose 落任务名(后台任务页签/等待行显它)');
    assert.ok(task.outputFilePath.includes(path.join('data', 'tasks')), '日志落 <dataDir>/tasks/');
    for (let i = 0; i < 200 && tasks.get(task.id)?.status === 'running'; i++) await new Promise((r2) => setTimeout(r2, 50));
    const obs = await p.then((r) => (r.ok ? r.value.stdout : `EXEC_FAILED: ${r.error.message}`));
    assert.match(obs, new RegExp(`^${task.id} started in background`), '回执含动态任务 id（业务-时间-随机方言；2026-11-17 根治裸 id 起头）');
    assert.ok(obs.includes(task.outputFilePath), '观察行含输出路径');
    const body = fs.readFileSync(task.outputFilePath, 'utf8');
    assert.ok(body.includes('step-1') && body.includes('step-2'), '输出流式落日志');
    assert.ok(body.endsWith('[exit 0]\n'), '终态行落文件尾');
    assert.equal(tasks.get(task.id)?.status, 'done');
  } finally {
    await rmExecCwdTree(root);
  }
});

test('exec background:true 缺 purpose(null/空白)即拒 INVALID_ARG,不登记任务(2026-11-07 用户裁定后台命令必须命名)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-bgexec-np-'));
  try {
    const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), root);
    const registry = new ToolRegistry();
    const tasks = new TaskRegistry(path.join(root, 'data'));
    for (const t of builtinTools(safety, root, { tasks })) registry.register(t);
    for (const purpose of [null, '   ']) {
      const r = await registry.execute('exec', { purpose, command: 'echo x', background: true }, safety);
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.error.code, 'INVALID_ARG');
        assert.match(r.error.message, /purpose/);
      }
    }
    assert.equal(tasks.list().length, 0, '未登记任务');
  } finally {
    await rmExecCwdTree(root);
  }
});

/** 小超时后端：构造超时转后台边界（CLAUDE.md §12 允许测试显式小值）。
 *  下限须盖过 shell 冷启动：win32 Git Bash 首字 ~1–1.4s（与 sandbox.test 同源），过短则超时瞬间无缓冲输出、断言失败且未 stop，活进程占 cwd 致 finally 删目录 EPERM。 */
class QuickTimeoutSandbox extends ProcessSandbox {
  exec(cmd: string, opts?: ExecOpts) {
    // 真机 release 门禁全量负载下 shell+node 叠加冷启动可超 3s（2026-09-29 实锤：warm 未及缓冲断言红），按 §12 放宽至 6s
    const floor = process.platform === 'win32' ? 6000 : 120;
    return super.exec(cmd, { ...opts, timeoutMs: opts?.timeoutMs ?? floor });
  }
}

test('前台 exec 触超时转后台：观察行含 moved to background、任务接管存活子进程', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-bgtimeout-'));
  let stop: (() => void) | undefined;
  try {
    const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new QuickTimeoutSandbox(), root);
    const registry = new ToolRegistry();
    const tasks = new TaskRegistry(path.join(root, 'data'));
    for (const t of builtinTools(safety, root, { tasks })) registry.register(t);
    // 驻留 30s 与阈值 6s 拉开余量：快机/低负载下 shell 冷启动 <1s 时 sleep 5 会在阈值前跑完、close 先至不再转后台（双向竞态，stop() 兜底收割）
    const r = await registry.execute('exec', { command: 'echo warm && sleep 30' }, safety);
    assert.ok(r.ok);
    assert.match(r.value.stdout, /^\S+ moved to background after timeout/, '转后台回执含动态任务 id(2026-11-17 根治:裸 id 起头不冠 task 名词)');
    const task = tasks.get(r.value.stdout.match(/^(\S+) moved to background after timeout/)![1]!)!;
    stop = () => task.stop?.();
    assert.equal(task.status, 'running', '超时瞬间任务转后台登记');
    assert.ok(fs.readFileSync(task.outputFilePath, 'utf8').includes('warm'), '超时前已缓冲输出随任务落日志');
    stop();
    // 同口径 10s 安全网（win32 shell 冷启动），taskkill 收割毫秒级退出不受影响
    for (let i = 0; i < 200 && tasks.get(task.id)?.status === 'running'; i++) await new Promise((r2) => setTimeout(r2, 50));
    assert.notEqual(tasks.get(task.id)?.status, 'running');
  } finally {
    stop?.();
    await rmExecCwdTree(root);
  }
});

test('sleep 开头命令超时不转后台：EXEC_TIMEOUT 照旧失败（规格 D5 豁免）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-sleepexc-'));
  try {
    const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new QuickTimeoutSandbox(), root);
    const registry = new ToolRegistry();
    const tasks = new TaskRegistry(path.join(root, 'data'));
    for (const t of builtinTools(safety, root, { tasks })) registry.register(t);
    // 驻留 30s 与阈值 6s 拉开余量（同上测）：快机/低负载下 sleep 5 会在阈值前跑完、命令正常成功翻转 !r.ok（双向竞态）
    const r = await registry.execute('exec', { command: 'sleep 30' }, safety);
    assert.ok(!r.ok);
    // 结构化验码（2026-09-30 exec CodedToolError 保码过界）：EXEC_TIMEOUT 以 error.code 承载，
    // 不再靠 message 前缀走私（describe 面仍以「EXEC_TIMEOUT: command timed out…」形态呈现给模型）
    assert.equal(r.error.code, 'EXEC_TIMEOUT');
    assert.match(r.error.message, /command timed out/);
    assert.equal(tasks.list().length, 0, '豁免路径零任务登记');
  } finally {
    await rmExecCwdTree(root);
  }
});
