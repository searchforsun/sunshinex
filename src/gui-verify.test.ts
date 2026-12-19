import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

/** 被测脚本：scripts/gui-verify.mjs（wiring 测试只验 CLI 面，不真起 daemon/浏览器） */
const CLI = path.join(__dirname, '..', 'scripts', 'gui-verify.mjs');

function run(args: string[], env?: Record<string, string>): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: 30_000,
    ...(env !== undefined ? { env: { ...process.env, ...env } } : {}),
  });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('wiring: --help 列出五子命令并 exit 0', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0, `预期 0，实得输出：${r.out}`);
  for (const sub of ['up', 'doctor', 'drive', 'shot', 'down']) assert.match(r.out, new RegExp(sub));
});

test('wiring: 未知子命令 exit 1 与用法提示', () => {
  const r = run(['nonsense']);
  assert.equal(r.status, 1);
  assert.match(r.out, /用法|usage/i);
});

test('wiring: 无实例时 doctor 报未起且 exit 1、down 干净退出 0', () => {
  // 独立审计目录注入（GUI_VERIFY_AUDIT_DIR → 一次性临时目录），防读污染真实 .audit（env 槽为此 CLI 专用约定）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gui-verify-wiring-'));
  try {
    const r1 = run(['doctor'], { GUI_VERIFY_AUDIT_DIR: dir });
    assert.equal(r1.status, 1, `预期 1，实得输出：${r1.out}`);
    assert.match(r1.out, /未|not/i);
    const r2 = run(['down'], { GUI_VERIFY_AUDIT_DIR: dir });
    assert.equal(r2.status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** D140② daemonEnv 单测（scripts/gui-verify/lib.mjs 纯函数——launchDaemon 环境构造单源）：
 *  凭据 env 槽整组剥除/USER_CONFIG_DIR 继承缝中和/HOME·USERPROFILE 钉扎/数据四目录假档化+清扫短路。
 *  换回「launchDaemon 内联构造无剥除」旧实现（凭据漏进 daemon 环境）即红。 */
test('daemonEnv:凭据槽剥除+USER_CONFIG_DIR 中和+HOME 钉扎+数据四目录假档化', async () => {
  const lib = await import(path.join(__dirname, '..', 'scripts', 'gui-verify', 'lib.mjs')) as {
    daemonEnv: (dataDir: string, base?: NodeJS.ProcessEnv) => Record<string, string | undefined>;
  };
  const dataDir = path.join(os.tmpdir(), 'gui-verify-env-data');
  const env = lib.daemonEnv(dataDir, {
    PATH: '/keep-me',
    SUNSHINEX_API_KEY: 'secret-a',
    SUNSHINEX_BASE_URL: 'https://secret.example',
    SUNSHINEX_MODEL: 'secret-model',
    SUNSHINEX_EMBEDDING_API_KEY: 'secret-emb',
    SUNSHINEX_EMBEDDING_BASE_URL: 'https://emb.example',
    SUNSHINEX_EMBEDDING_MODEL: 'emb-model',
    SUNSHINEX_BING_API_KEY: 'secret-bing',
    SUNSHINEX_USER_CONFIG_DIR: 'D:/leak-config-override',
  });
  for (const k of ['SUNSHINEX_API_KEY', 'SUNSHINEX_BASE_URL', 'SUNSHINEX_MODEL', 'SUNSHINEX_EMBEDDING_API_KEY', 'SUNSHINEX_EMBEDDING_BASE_URL', 'SUNSHINEX_EMBEDDING_MODEL', 'SUNSHINEX_BING_API_KEY']) {
    assert.equal(env[k], undefined, `${k} 应剥除`);
  }
  assert.equal(env.SUNSHINEX_USER_CONFIG_DIR, undefined, 'USER_CONFIG_DIR 继承缝应中和');
  assert.equal(env.PATH, '/keep-me', '非名单键原样保留');
  assert.match(env.HOME!, /home$/);
  assert.equal(env.USERPROFILE, env.HOME);
  assert.equal(env.SUNSHINEX_DATA_DIR, dataDir);
  assert.equal(env.SUNSHINEX_ARCHIVE_RETENTION_DAYS, '0');
  assert.match(env.SUNSHINEX_PROJECTS_DIR!, /projects$/);
  assert.match(env.SUNSHINEX_SUNX_DIR!, /sunx$/);
  assert.match(env.SUNSHINEX_CHANNELS_DIR!, /channels$/);
});
