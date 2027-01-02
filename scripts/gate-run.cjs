#!/usr/bin/env node
/**
 * 门链互斥锁单点（T20 根修）：同仓多会话并发门链会互删共享产物——一方 clean-dist/rmSync(.data-test)
 * 落在他方 tsc→collect 间隙或测试中途，即 readdirSync(dist) ENOENT / Cannot find module <dist/**> 级联
 * 假红（断言 diff=0，取证见 docs/TECH-DEBT-LOG.md 教训登记区 T20）。门链经此运行：持锁窗口=整条链
 * （破坏性清段与产物读取段一次性覆盖），锁文件=仓根 .gate-lock（内容 pid/cmd/ts）。
 * 撞锁处置：持锁 pid 已死→残锁接管；锁龄超 TTL→接管（门链分钟级，超龄锁属僵死遗留，取证最长征
 * 3.5h zombie）；持锁进程存活→fast-fail 上屏持锁者信息退出码 1——等待方显式重试不静默排队。
 * 边界：协作面=经本文件的门链；直调 clean-dist.js/run-tests.js 不持锁（历史取证四链全为门链形态）；
 * 隔离副本（独立仓目录）各自持锁互不相扰；gui test:e2e 为手动面不接线（读主仓产物段与接线前同险，
 * 随批触线补线）。SUNSHINEX_GATE_LOCK 可重钉锁文件路径（测试面用）。
 * 纯 node 跨平台：全部步骤以 node 直跑目标 js（tsc 用 typescript/lib/tsc.js），零 shell 依赖。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repoRoot = path.join(__dirname, '..');
const LOCK_PATH = process.env.SUNSHINEX_GATE_LOCK || path.join(repoRoot, '.gate-lock');
// 门链实际时长分钟级（全量 suite 实测 10–25min，build 1–2min）；超 TTL 的锁只能是僵死遗留
const TTL_MS = 4 * 60 * 60 * 1000;

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM'; // EPERM=进程在但不归本用户 → 保守视为存活
  }
}

function readLock(lockPath) {
  try {
    return JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  } catch {
    return null; // 缺档/残档（写侧中途被杀的半行）同候：一律按残锁接管
  }
}

function acquireGate(cmd, lockPath = LOCK_PATH, ttlMs = TTL_MS) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let fd;
    try {
      fd = fs.openSync(lockPath, 'wx'); // 独占创建即持锁
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const holder = readLock(lockPath);
      const stale =
        holder === null ||
        !Number.isInteger(holder.pid) ||
        Date.now() - Number(holder.ts) > ttlMs ||
        !pidAlive(holder.pid);
      if (stale) {
        fs.rmSync(lockPath, { force: true });
        continue; // 残锁接管，重试独占创建
      }
      return { ok: false, holder };
    }
    try {
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, cmd, ts: Date.now() }));
    } finally {
      fs.closeSync(fd);
    }
    return { ok: true };
  }
  // 接管三连撞（他链正抢同一残锁）：按撞锁处置报忙，不空转对抗
  return { ok: false, holder: readLock(lockPath) ?? { pid: 0, cmd: '?', ts: 0 } };
}

function releaseGate(lockPath = LOCK_PATH) {
  const holder = readLock(lockPath);
  // 只摘自己名下的锁：TTL/死锁被他人接过后，迟到 release 不得误删他链的锁
  if (holder && holder.pid === process.pid) fs.rmSync(lockPath, { force: true });
}

// 锁窗口只盖到产物落定（编译/清段）与产物消费段；交互段（pnpm cli 的 REPL/daemon）不占锁，
// 长时交互不得阻塞他链
const CHAINS = {
  build: ['i18n', 'clean-dist', 'tsc', 'bundle-remote'],
  test: ['i18n', 'clean-dist', 'tsc', 'run-tests'],
  selfcheck: ['i18n', 'clean-dist', 'tsc', 'selfcheck'],
  cli: ['i18n', 'tsc'],
  // gui 套件整程持锁：e2e 段运行期 spawn 主仓 dist 产物，主链中途 clean-dist 即撕毁其套件
  'gui-test': ['clean-dist', 'tsc', 'gui-vitest'],
};

function buildSteps(name) {
  const tscJs = path.join(repoRoot, 'node_modules', 'typescript', 'lib', 'tsc.js');
  const vitestJs = path.join(repoRoot, 'gui', 'node_modules', 'vitest', 'vitest.mjs');
  const stepOf = (label) => {
    switch (label) {
      case 'i18n':
        return { label, file: path.join(repoRoot, 'scripts', 'i18n-build.mjs'), args: [] };
      case 'clean-dist':
        return { label, file: path.join(repoRoot, 'scripts', 'clean-dist.js'), args: [] };
      case 'tsc':
        return { label, file: tscJs, args: ['-p', 'tsconfig.json'] };
      case 'bundle-remote':
        return { label, file: path.join(repoRoot, 'scripts', 'bundle-remote-server.mjs'), args: [] };
      case 'run-tests':
        return { label, file: path.join(repoRoot, 'scripts', 'run-tests.js'), args: [] };
      case 'selfcheck':
        return { label, file: path.join(repoRoot, 'dist', 'cli', 'index.js'), args: ['selfcheck'] };
      case 'gui-vitest':
        if (!fs.existsSync(vitestJs)) {
          throw new Error(`gate-run: 未找到 vitest 入口（${vitestJs}）——gui 依赖未安装`);
        }
        return { label, file: vitestJs, args: ['run'], cwd: path.join(repoRoot, 'gui') };
      default:
        throw new Error(`gate-run: 未知步骤 ${label}`);
    }
  };
  return CHAINS[name].map(stepOf);
}

function runChain(name, lockPath = LOCK_PATH) {
  if (!CHAINS[name]) {
    console.error(`gate-run: 未知门链「${name}」——可用：${Object.keys(CHAINS).join(' / ')}`);
    return 1;
  }
  const gate = acquireGate(`pnpm ${name}`, lockPath);
  if (!gate.ok) {
    const h = gate.holder;
    console.error(`gate-run: 门链占用中，本链退出——持锁方 pid ${h.pid}（${h.cmd}，自 ${new Date(h.ts).toLocaleString()}）。`);
    console.error('共享产物 dist/.data-test 同时只允许一条门链独占（并发互删=全量假红根因，见 TECH-DEBT-LOG T20）；待其结束后重试，残锁（持锁进程已死/超龄）由后到链自动接管。');
    return 1;
  }
  process.on('exit', () => releaseGate(lockPath));
  process.on('SIGINT', () => {
    releaseGate(lockPath);
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    releaseGate(lockPath);
    process.exit(143);
  });
  console.log(`[gate] 持锁 pid ${process.pid}（${name}）`);
  const steps = buildSteps(name);
  for (const step of steps) {
    console.log(`[gate] ${step.label}`);
    const r = spawnSync(process.execPath, [step.file, ...step.args], {
      cwd: step.cwd ?? repoRoot,
      stdio: 'inherit',
    });
    if (r.error) {
      console.error(`gate-run: 步骤启动失败（${r.error.code ?? r.error.message}）：${step.label}`);
      return 1;
    }
    if (r.status !== 0) return r.status ?? 1;
  }
  return 0;
}

module.exports = { acquireGate, releaseGate, pidAlive, readLock, LOCK_PATH, TTL_MS, CHAINS };

if (require.main === module) {
  process.exit(runChain(process.argv[2]));
}
