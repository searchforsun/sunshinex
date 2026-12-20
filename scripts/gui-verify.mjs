#!/usr/bin/env node
/**
 * gui-verify：GUI 手动验证门（AGENTS.md §2；spec 2026-12-14 P1）——自起隔离 daemon+headless 浏览器，
 * 真渲染驱动真实用户路径，截图证据落 .audit/gui-verify/（down 不删证据）。
 * 用法：node scripts/gui-verify.mjs up|doctor|drive <feature>|shot <name>|down [--help]
 * 功能驱动器：scripts/gui-verify/features/<id>.mjs（导出 { id, description, drive(ctx) }）；人读镜像 docs/verify-gui/features/<id>.md。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  AUDIT, REPO, readRegistry, writeRegistry, clearRegistry,
  launchBrowser, launchDaemon, connectCdp, alive,
} from './gui-verify/lib.mjs';

const USAGE = `用法：node scripts/gui-verify.mjs <up|doctor|drive <feature>|shot <name>|down> [--help]
  up              起隔离 daemon + headless 浏览器并登记（幂等：健康实例在场则提示已起）
  doctor          只读探活：daemon/端口/浏览器/页面四查
  drive <feature> 执行功能驱动器（scripts/gui-verify/features/<id>.mjs）
  shot <name>     截图证据 → .audit/gui-verify/
  down            停自起实例（证据保留）`;

const [, , cmd, ...rest] = process.argv;
if (cmd === '--help' || cmd === undefined) { console.log(USAGE); process.exit(cmd === undefined ? 1 : 0); }

/** CDP 截图→落盘单点（shot 子命令与驱动器 ctx.shot 共用） */
async function capturePng(session, file) {
  const r = await session.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
}

async function ensureUp() {
  const reg = readRegistry();
  if (reg && alive(reg.pid) && alive(reg.browserPid)) return { reg, existing: true };
  if (reg) {
    // 半死登记回收：先杀幸存者再清档重建——直接清档会让活着的旧 daemon/浏览器脱管（down 永远够不着）
    for (const pid of [reg.pid, reg.browserPid]) {
      if (typeof pid === 'number' && alive(pid)) { try { process.kill(pid); } catch { /* 已死即目标态 */ } }
    }
    clearRegistry();
  }
  if (!fs.existsSync(path.join(REPO, 'dist-gui', 'index.html'))) {
    throw new Error('dist-gui 不在——先跑 pnpm gui:build（daemon 服务静态产物）');
  }
  const dataDir = path.join(AUDIT, 'data');
  let daemon;
  let browserChild;
  try {
    const d = await launchDaemon(dataDir);
    daemon = d.child;
    const b = await launchBrowser();
    browserChild = b.child;
    const port = await d.portPromise;
    const cdp = await connectCdp(b.port, `http://127.0.0.1:${port}/`);
    const reg = {
      pid: daemon.pid, browserPid: browserChild.pid, browserDebugPort: b.port,
      port, dataDir, startedAt: new Date().toISOString(),
    };
    writeRegistry(reg);
    return { reg, cdp, existing: false };
  } catch (e) {
    // 半起残局回收：登记未落档即败，两进程就地杀（down 无档可读，不回收即孤儿）
    if (browserChild !== undefined) { try { process.kill(browserChild.pid); } catch { /* 已死即目标态 */ } }
    if (daemon !== undefined) { try { process.kill(daemon.pid); } catch { /* 已死即目标态 */ } }
    throw e;
  }
}

async function withCdp(fn) {
  const { reg, cdp, existing } = await ensureUp();
  const session = cdp ?? await connectCdp(reg.browserDebugPort, `http://127.0.0.1:${reg.port}/`);
  try {
    return await fn(reg, session, existing);
  } finally {
    session.close();
  }
}

async function main() {
  if (cmd === 'up') {
    const { reg, existing } = await ensureUp();
    console.log(existing ? `已在（daemon :${reg.port}，pid ${reg.pid}）` : `已起：daemon http://127.0.0.1:${reg.port}/（pid ${reg.pid}）· 浏览器 headless（pid ${reg.browserPid}）· 数据域 ${reg.dataDir}`);
    process.exit(0);
  }
  if (cmd === 'doctor') {
    const reg = readRegistry();
    if (!reg) { console.error('doctor: 实例未起（无登记——先 up）'); process.exit(1); }
    const checks = {
      daemonAlive: alive(reg.pid),
      portResponds: await fetch(`http://127.0.0.1:${reg.port}/`).then((r) => r.ok).catch(() => false),
      browserAlive: alive(reg.browserPid),
      pageReady: false,
    };
    try {
      const cdp = await connectCdp(reg.browserDebugPort);
      checks.pageReady = await cdp.evalJs(`document.readyState === 'complete' && !!document.querySelector('#root')`);
      cdp.close();
    } catch { /* 浏览器死则 false */ }
    console.log(`doctor: daemon=${checks.daemonAlive} port(${reg.port})=${checks.portResponds} browser=${checks.browserAlive} pageReady=${checks.pageReady}`);
    process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
  }
  if (cmd === 'shot') {
    const name = rest[0];
    if (!name) { console.error('shot 需要名称：shot <name>'); process.exit(1); }
    await withCdp(async (reg, session) => {
      const file = path.join(AUDIT, `${Date.now()}-${name}.png`);
      await capturePng(session, file);
      console.log(`shot: ${file}`);
    });
    process.exit(0);
  }
  if (cmd === 'drive') {
    const id = rest[0];
    const featurePath = path.join(import.meta.dirname, 'gui-verify', 'features', `${id}.mjs`);
    if (!id || !fs.existsSync(featurePath)) {
      const have = fs.existsSync(path.join(import.meta.dirname, 'gui-verify', 'features'))
        ? fs.readdirSync(path.join(import.meta.dirname, 'gui-verify', 'features')).filter((f) => !f.startsWith('_')).map((f) => f.replace(/\.mjs$/, '')).join(', ') : '（无）';
      console.error(`drive: 未知功能 ${id ?? '（缺参）'}——可用：${have}；人读镜像 docs/verify-gui/features/`);
      process.exit(1);
    }
    const mod = await import(pathToFileURL(featurePath).href);
    if (mod.id !== id || typeof mod.drive !== 'function') {
      console.error(`drive: 驱动器契约不符（${id}.mjs 须导出 id === "${id}" 且 drive(ctx) 为函数）`);
      process.exit(1);
    }
    await withCdp(async (reg, session) => {
      const ctx = {
        port: reg.port, send: session.send, evalJs: session.evalJs,
        shot: async (name) => {
          const file = path.join(AUDIT, `${Date.now()}-${id}-${name}.png`);
          await capturePng(session, file);
          console.log(`  shot: ${path.basename(file)}`);
        },
        log: (m) => console.log(`  ${m}`),
      };
      console.log(`drive ${id}: ${mod.description ?? ''}`);
      await mod.drive(ctx);
      console.log(`drive ${id}: PASS`);
    });
    process.exit(0);
  }
  if (cmd === 'down') {
    const reg = readRegistry();
    if (!reg) { console.log('down: 无实例在（证据保留于 .audit/gui-verify/）'); process.exit(0); }
    for (const pid of [reg.browserPid, reg.pid]) {
      try { process.kill(pid); } catch { /* 已死即目标态 */ }
    }
    clearRegistry();
    console.log(`down: 已停（daemon pid ${reg.pid} / 浏览器 pid ${reg.browserPid}）——证据保留 .audit/gui-verify/`);
    process.exit(0);
  }
  console.error(`未知子命令 ${cmd}\n${USAGE}`);
  process.exit(1);
}

main().catch((e) => { console.error(`gui-verify: ${e.message}`); process.exit(1); });
