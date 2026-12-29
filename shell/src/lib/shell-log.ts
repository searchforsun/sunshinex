import * as fs from 'node:fs';
import * as path from 'node:path';

/** 壳主进程文件日志单点（userData/shell.log，2MB 轮转一份）。
 *  桌面端经 explorer 启动无控制台，main/renderer/daemon 的崩溃与卡顿诊断此前全部丢失；
 *  安装即包 console 三通道（daemon 与 cdp-facade 等日志同进程 console 输出一并落档），
 *  排障时直接读该档即可拿到启动耗时、主线程卡顿、进程崩溃与退出事件。 */
const MAX_LOG_BYTES = 2 * 1024 * 1024;
let logFile: string | undefined;

function fmt(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return arg.stack ?? `${arg.name}: ${arg.message}`;
  try {
    const s = JSON.stringify(arg);
    return s === undefined ? String(arg) : s;
  } catch {
    return String(arg);
  }
}

function append(line: string): void {
  const file = logFile;
  if (file === undefined) return;
  try {
    fs.appendFileSync(file, line, 'utf8');
  } catch {
    /* 日志写失败不影响主流程 */
  }
}

/** 安装文件日志并返回档路径；重复调用幂等 */
export function installShellLog(userDataDir: string): string {
  if (logFile !== undefined) return logFile;
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
  } catch {
    /* 目录不可建：后续写失败静默 */
  }
  const file = path.join(userDataDir, 'shell.log');
  try {
    if (fs.statSync(file).size > MAX_LOG_BYTES) fs.renameSync(file, `${file}.1`);
  } catch {
    /* 无历史档/轮转失败忽略 */
  }
  logFile = file;
  const write = (level: string, args: unknown[]): void => {
    append(`[${new Date().toISOString()}] [${level}] ${args.map(fmt).join(' ')}\n`);
  };
  const originalLog = console.log.bind(console);
  const originalWarn = console.warn.bind(console);
  const originalError = console.error.bind(console);
  console.log = (...args: unknown[]): void => {
    write('info', args);
    originalLog(...args);
  };
  console.warn = (...args: unknown[]): void => {
    write('warn', args);
    originalWarn(...args);
  };
  console.error = (...args: unknown[]): void => {
    write('error', args);
    originalError(...args);
  };
  return file;
}

/** 直接写文件日志（不经 console，用于 console 被替换前/敏感路径） */
export function shellLog(level: 'info' | 'warn' | 'error', message: string): void {
  append(`[${new Date().toISOString()}] [${level}] ${message}\n`);
}
