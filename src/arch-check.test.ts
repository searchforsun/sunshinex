import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

/** 被测脚本：scripts/arch-check.mjs（--root 参数化使夹具可注入；缺省 root=仓库根） */
const SCRIPT = path.join(__dirname, '..', 'scripts', 'arch-check.mjs');

function run(root?: string): { status: number | null; out: string } {
  const args = root ? [SCRIPT, '--root', root] : [SCRIPT];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 60_000 });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** 夹具工作区：按相对路径写文件，测毕清理（判别力锚=「换回旧写法它变红」的旧写法本体） */
function fixture(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-check-'));
  for (const [p, body] of Object.entries(files)) {
    const full = path.join(dir, p);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  return dir;
}

function withFixture(files: Record<string, string>, fn: (root: string) => void): void {
  const dir = fixture(files);
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('wiring: 干净仓库根全绿退出 0', () => {
  const r = run();
  assert.equal(r.status, 0, `预期 0，实得输出：${r.out}`);
  assert.match(r.out, /0 违规/);
});

test('R1 判别力锚: 上游层 import tui 即红', () => {
  withFixture({ 'src/harness/x.ts': "import { a } from '../tui/session';\nexport const b = a;\n" }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R1\]/);
  });
});

test('R1 判别力锚: tui→cli 互引即红', () => {
  withFixture({ 'src/tui/x.ts': "import { a } from '../cli/run';\nexport const b = a;\n" }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R1\]/);
  });
});

test('R1 判别力锚: cli→tui 专属夹具即红', () => {
  withFixture({ 'src/cli/x.ts': "import { a } from '../tui/session';\nexport const b = a;\n" }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R1\]/);
  });
});

test('R1 判别力锚: 动态 import() 相对路径同捕（B5 形态）', () => {
  withFixture({ 'src/harness/x.ts': "export const load = (): Promise<unknown> => import('../tui/session');\n" }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R1\]/);
  });
});

test('R1 判别力锚: require() 相对路径同捕（IMPORT_RE 分支）', () => {
  withFixture({ 'src/harness/x.ts': "export const a = require('../tui/session');\n" }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R1\]/);
  });
});

test('R2 判别力锚: Math.random 拼接旧方言即红', () => {
  withFixture({ 'src/a.ts': 'export const id = Math.random().toString(36).slice(2);\n' }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R2\]/);
  });
});

test('R2 判别力锚: Date.now 拼接旧方言即红（第二模式分支）', () => {
  withFixture({ 'src/a.ts': 'export const id = Date.now().toString(36);\n' }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R2\]/);
  });
});

test('R2 例外标注带理由即豁免', () => {
  withFixture(
    { 'src/a.ts': '// arch-check-allow(R2): 判别力锚自证豁免通道\nexport const id = Math.random().toString(36).slice(2);\n' },
    (root) => {
      const r = run(root);
      assert.equal(r.status, 0, `预期豁免，实得输出：${r.out}`);
    },
  );
});

test('R2 例外标注缺理由仍红', () => {
  withFixture({ 'src/a.ts': '// arch-check-allow(R2):\nexport const id = Math.random().toString(36).slice(2);\n' }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /缺理由/);
  });
});

test('R3 判别力锚: 提示词面动态源即红', () => {
  withFixture({ 'src/harness/prompts/t.ts': 'export const x = (): string => new Date().toISOString();\n' }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R3\]/);
  });
});

test('R3 判别力锚: 上下文组装面动态源即红', () => {
  withFixture({ 'src/harness/context/x.ts': 'export const ts = (): string => new Date().toISOString();\n' }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R3\]/);
  });
});

test('R4 判别力锚: spawn shell:true 即红', () => {
  withFixture(
    { 'src/a.ts': "import { spawn } from 'node:child_process';\nspawn('cmd', ['x'], { shell: true });\n" },
    (root) => {
      const r = run(root);
      assert.notEqual(r.status, 0);
      assert.match(r.out, /\[R4\]/);
    },
  );
});

test('R5 判别力锚: title= 即红', () => {
  withFixture({ 'gui/src/a.tsx': 'export const A = (): JSX.Element => <div title="提示">x</div>;\n' }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R5\]/);
  });
});

test('R5 判别力锚: style 内联 hex 即红', () => {
  withFixture({ 'gui/src/a.tsx': "export const s = <div style={{ color: '#123456' }}>x</div>;\n" }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R5\]/);
  });
});

test('R5 var() 回退 hex 豁免', () => {
  withFixture({ 'gui/src/a.tsx': "export const s = <div style={{ color: 'var(--accent, #6ea8fe)' }}>x</div>;\n" }, (root) => {
    const r = run(root);
    assert.equal(r.status, 0, `预期豁免，实得输出：${r.out}`);
  });
});

test('R5 判别力锚: 多行 style 块内联 hex 即红（行号归位到 hex 所在行）', () => {
  withFixture(
    { 'gui/src/a.tsx': "export const s = (\n  <div\n    style={{\n      color: '#123456',\n      padding: 12,\n    }}\n  >x</div>\n" },
    (root) => {
      const r = run(root);
      assert.notEqual(r.status, 0);
      assert.match(r.out, /\[R5\]/);
      assert.match(r.out, /gui\/src\/a\.tsx:4/, `hex 违规行号应映射回第 4 行（hex 所在行），实得输出：${r.out}`);
    },
  );
});

test('R5 判别力锚: var() 之后的裸 hex 不豁免', () => {
  withFixture(
    { 'gui/src/a.tsx': "export const s = <div style={{ background: 'var(--x)', color: '#ff0000' }}>x</div>;\n" },
    (root) => {
      const r = run(root);
      assert.notEqual(r.status, 0);
      assert.match(r.out, /\[R5\]/);
    },
  );
});

test('R6 判别力锚: AGENTS.md 超过行数上限即红', () => {
  const over = Array.from({ length: 151 }, (_, i) => `rule ${i + 1}`).join('\n') + '\n';
  withFixture({ 'AGENTS.md': over }, (root) => {
    const r = run(root);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /\[R6\]/);
  });
});

test('R6 上限内（150 行）照常绿', () => {
  const within = Array.from({ length: 150 }, (_, i) => `rule ${i + 1}`).join('\n') + '\n';
  withFixture({ 'AGENTS.md': within }, (root) => {
    const r = run(root);
    assert.equal(r.status, 0, `预期通过，实得输出：${r.out}`);
  });
});

test('R5 例外标注 3 行外不豁免（窗口=违规行与前 2 行）', () => {
  withFixture(
    { 'gui/src/a.tsx': "export const s = (\n// arch-check-allow(R5): 此标注在违规行前 3 行——窗口只到前 2 行,不得豁免\n  <div\n    style={{\n      color: '#123456',\n    }}\n  >x</div>\n" },
    (root) => {
      const r = run(root);
      assert.notEqual(r.status, 0);
      assert.match(r.out, /\[R5\]/);
    },
  );
});

test('R7 判别力锚: 目录级互引值边即红（旧形态本体=taskboard↔harness 反向值边族）', () => {
  withFixture(
    {
      'src/a/x.ts': "import { b } from '../b/y';\nexport const ax = b;\n",
      'src/b/y.ts': "import { ax } from '../a/x';\nexport const b = (): number => ax;\n",
    },
    (root) => {
      const r = run(root);
      assert.notEqual(r.status, 0);
      assert.match(r.out, /\[R7\]/);
    },
  );
});

test('R7 单向依赖边绿（仅互引对上报，合法分层不咬）', () => {
  withFixture(
    {
      'src/a/x.ts': "import { b } from '../b/y';\nexport const ax = b;\n",
      'src/b/y.ts': 'export const b = 1;\n',
    },
    (root) => {
      const r = run(root);
      assert.equal(r.status, 0, `预期通过，实得输出：${r.out}`);
    },
  );
});

test('R7 判别力锚: type-only 互引不计（type 边随所属域迁移清零，Q 行处置语义）', () => {
  withFixture(
    {
      'src/a/x.ts': "import type { BShape } from '../b/y';\nexport const ax = 1;\n",
      'src/b/y.ts': "import type { AXShape } from '../a/x';\nexport const b = 1;\n",
    },
    (root) => {
      const r = run(root);
      assert.equal(r.status, 0, `预期通过，实得输出：${r.out}`);
    },
  );
});

test('R7 判别力锚: 多行 import type 互引不计（type 区段至 from 行止）', () => {
  withFixture(
    {
      'src/a/x.ts': "import type {\n  BShape,\n} from '../b/y';\nexport const ax = 1;\n",
      'src/b/y.ts': "import type { AXShape } from '../a/x';\nexport const b = 1;\n",
    },
    (root) => {
      const r = run(root);
      assert.equal(r.status, 0, `预期通过，实得输出：${r.out}`);
    },
  );
});

test('R7 src 根级共享中性叶/装配根不参与互引', () => {
  withFixture(
    {
      'src/leaf.ts': "import { b } from './b/y';\nexport const l = b;\n",
      'src/b/y.ts': "import { l } from '../leaf';\nexport const b = 1;\n",
    },
    (root) => {
      const r = run(root);
      assert.equal(r.status, 0, `预期通过，实得输出：${r.out}`);
    },
  );
});

test('R7 例外标注带理由即豁免', () => {
  withFixture(
    {
      'src/a/x.ts': "// arch-check-allow(R7): 判别力锚自证豁免通道\nimport { b } from '../b/y';\nexport const ax = b;\n",
      'src/b/y.ts': "// arch-check-allow(R7): 判别力锚自证豁免通道\nimport { ax } from '../a/x';\nexport const b = (): number => ax;\n",
    },
    (root) => {
      const r = run(root);
      assert.equal(r.status, 0, `预期豁免，实得输出：${r.out}`);
    },
  );
});
