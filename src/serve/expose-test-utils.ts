/**
 * expose 测试族共用原子件（轻债批七：fakeSpawn/URL 横幅/waitFor 曾在 expose.test.ts 与
 * daemon.expose.test.ts/daemon.expose-auth.test.ts 三处复制粘贴且已漂移——waitFor 轮询间隔
 * 5ms/20ms 两形、fakeSpawn kill 语义 exit 派发/静默两形——收敛单点防继续漂移）。
 * daemon 装配 harness（withDaemon）**不在**本件：各测试文件 harness 形态真异（token opts/ctx 面），
 * 自包含惯例在案（daemon.expose-auth.test 头注）；test 文件互引会在 runner 里双跑注册，故独立叶子承载。
 */
import { EventEmitter } from 'node:events';
import type { SpawnFn } from './expose';
import { msg } from '../i18n';

export type FakeProc = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: () => boolean };

/** cloudflared quick tunnel stdout URL 横幅（真机形；「新 URL 上线」断言用同形换域派生，见 expose.test） */
export const URL_LINE = '2026-01-01T00:00:00Z +----------------------------------------+\n |  Your quick Tunnel has been created! Visit it at:  |\n |  https://demo-test.trycloudflare.com               |\n +----------------------------------------------------+\n';

/** 可编程 fake spawn：进程创建后在一个微任务里跑 script（向 stdout 写行 / emit exit）；kill 即微任务后
 *  exit(null)（引用身份识别配套：killProc 先摘引用再 kill,exit 不双计）。procs/calls/kills 供断言
 *  （spawn 计数/vendor 路径钉/收割钉用） */
export function fakeSpawn(script?: (p: FakeProc, i: number) => void): {
  fn: SpawnFn;
  procs: FakeProc[];
  calls: { cmd: string; args: string[] }[];
  kills: number[];
} {
  const procs: FakeProc[] = [];
  const calls: { cmd: string; args: string[] }[] = [];
  const kills: number[] = [];
  const fn = (cmd: string, args: string[]): FakeProc => {
    calls.push({ cmd, args });
    const p = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: () => { kills.push(procs.indexOf(p)); queueMicrotask(() => p.emit('exit', null)); return true; },
    }) as FakeProc;
    procs.push(p);
    if (script) queueMicrotask(() => script(p, procs.indexOf(p)));
    return p;
  };
  return { fn: fn as unknown as SpawnFn, procs, calls, kills };
}

/** 轮询等待（条件满足即返；超时抛错）。轮询步 5ms（原 expose.test 口径,daemon.expose.test 的 20ms 随收敛归一） */
export async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error(msg('expose.test.waitForTimeout'));
    await new Promise((r) => setTimeout(r, 5));
  }
}
