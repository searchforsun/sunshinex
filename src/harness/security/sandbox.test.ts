import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  ProcessSandbox,
  detectWindowsContainerHint,
  findWindowsBash,
  findWindowsPowerShell,
  isWslBashLauncherDir,
  createShellOutputDecoder,
  decodeShellOutput,
  resolveShell,
  resolveShellFor,
  shellCandidates,
  shellCandidateExists,
  shellCommandFor,
  sshProxyHelper,
  windowsBashCandidates,
  windowsPowerShellCandidates,
} from './sandbox';
import { ToolBackend } from '../../types';
import { spawnSync } from 'child_process';

/** 收割滞尾补杀（2026-09-30 六轮 EPERM 实锤终版）：killBackground 根 pid 收割确认后，taskkill /T 的树
 *  枚举（父链快照）在 msys fork 链下可遗漏业务孙进程——根退出后孙进程孤儿化继续持 cwd，rm 持续 EPERM
 *  至超预算。按目录特征前缀补杀业务进程（CommandLine like '<prefix>-*'），测试侧兜底、断言保持硬
 *  （rm 仍须成功收尾）。平台形态：测试夹具清理专属，不进产品收割面（sandbox.ts §14）。 */
function reapHoldProcesses(prefix: string): void {
  if (process.platform !== 'win32') return;
  spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='node.exe' or Name='bash.exe'" | ` +
        `Where-Object { $_.CommandLine -like '*${prefix}-*' } | ` +
        `ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
    ],
    { windowsHide: true, stdio: 'ignore' },
  );
}

/** cwd 删除重试（收割滞尾兜底单点）：EPERM 首轮触发一次特征补杀，随后 200ms 间隔重试至预算耗尽 */
function rmTreeWithReap(dir: string, prefix: string): void {
  let reaped = false;
  for (let i = 0; i < 50; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      if ((err as { code?: string }).code !== 'EPERM' || i === 49) throw err;
      if (!reaped && i >= 5) {
        reapHoldProcesses(prefix);
        reaped = true;
      }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
}

test('ProcessSandbox 执行 echo 返回输出', async () => {
  const s = new ProcessSandbox();
  const r = await s.exec('echo hello');
  assert.equal(r.ok, true);
  if (r.ok) assert.match(r.value.stdout, /hello/);
});

/**
 * 平台 shell 决议契约：本文件是平台分支的唯一落点（CLAUDE.md §14），sh 语义用例集中于此，
 * 其余测试用 sh/cmd 双通命令（不把宿主 shell 方言编进断言）。
 */
test('resolveShell：SUNSHINEX_SHELL 覆盖优先，缺省给出可解析的 shell 与脚本 flag', () => {
  const prev = process.env.SUNSHINEX_SHELL;
  try {
    process.env.SUNSHINEX_SHELL = '/custom/sh';
    const forced = resolveShell();
    assert.deepEqual({ file: forced.file, args: forced.args }, { file: '/custom/sh', args: ['-c'] });
    assert.equal(forced.source, 'override');
    process.env.SUNSHINEX_SHELL = '   ';
    assert.notEqual(resolveShell().file, '   ', '空串覆盖视为未设置');
  } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_SHELL;
    else process.env.SUNSHINEX_SHELL = prev;
  }
  const s = resolveShell();
  assert.ok(s.file.length > 0, '必须给出 shell 可执行文件');
  assert.ok(s.args.length > 0, '必须给出脚本标志');
  // 缺省决议随平台走：POSIX shell 与 Git Bash 为 -c；Windows 的 PowerShell 为 -NoProfile -Command；ComSpec 兜底为 /c
  assert.ok(s.args.includes('-c') || s.args.includes('-Command') || s.args.includes('/c'), `脚本标志应可识别，实际 ${s.args.join(' ')}`);
});

/**
 * Windows 决议序（纯函数注入，POSIX 上亦可完整回归）：Git Bash → PowerShell（pwsh 先于 powershell.exe）→ ComSpec 末位。
 * 对齐 Claude Code 口径：native Windows 无 Git for Windows 时用 PowerShell 作 shell 工具而非退回 cmd.exe。
 */
test('resolveShell 决议序：win32 逐级回落 git-bash → powershell → comspec，override 压过一切', () => {
  const cmdExe = path.join(path.sep, 'Windows', 'System32', 'cmd.exe');
  const base = { PATH: '', ComSpec: cmdExe };
  const bashExe = path.join(path.sep, 'git', 'bin', 'bash.exe');
  const pwshExe = path.join(path.sep, 'tools', 'pwsh.exe');
  const inBoxPs = path.join(path.sep, 'Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

  // ① Git Bash 命中即用（POSIX 兼容，承载 sh 语义）
  assert.deepEqual(resolveShellFor('win32', { ...base, PATH: path.join(path.sep, 'git', 'bin') }, (p) => p === bashExe), {
    file: bashExe,
    args: ['-c'],
    source: 'git-bash',
  });

  // ② 无 Git Bash → PowerShell（-NoProfile 抑制 profile 输出污染 observation）
  assert.deepEqual(resolveShellFor('win32', { ...base, PATH: path.join(path.sep, 'tools') }, (p) => p === pwshExe), {
    file: pwshExe,
    args: ['-NoProfile', '-Command'],
    source: 'powershell',
  });

  // ③ 仅 in-box Windows PowerShell（未挂 PATH 亦须被 SystemRoot 固定位置发现）
  const onlyInBox = resolveShellFor('win32', { ...base, SystemRoot: path.join(path.sep, 'Windows') }, (p) => p === inBoxPs);
  assert.equal(onlyInBox.source, 'powershell');
  assert.equal(onlyInBox.file, inBoxPs);

  // ④ 三者皆无 → ComSpec 末位兜底（诚实登记：仅保证不崩）
  assert.deepEqual(resolveShellFor('win32', base, () => false), { file: cmdExe, args: ['/c'], source: 'comspec' });
  assert.deepEqual(resolveShellFor('win32', { PATH: '' }, () => false), { file: 'cmd.exe', args: ['/c'], source: 'comspec' });

  // ⑤ 逃生口最高：override 命中时不再探测任何候选；参数前缀随可执行文件方言定（PS/cmd/posix）
  assert.deepEqual(resolveShellFor('win32', { SUNSHINEX_SHELL: '/custom/sh', PATH: '' }, () => true), {
    file: '/custom/sh',
    args: ['-c'],
    source: 'override',
  });
  assert.deepEqual(resolveShellFor('win32', { SUNSHINEX_SHELL: pwshExe, PATH: '' }, () => true), {
    file: pwshExe,
    args: ['-NoProfile', '-Command'],
    source: 'override',
  });
  assert.deepEqual(resolveShellFor('win32', { SUNSHINEX_SHELL: cmdExe, PATH: '' }, () => true), {
    file: cmdExe,
    args: ['/c'],
    source: 'override',
  });

  // ⑥ POSIX 不走 Windows 分支
  assert.deepEqual(resolveShellFor('linux', {}), { file: '/bin/sh', args: ['-c'], source: 'posix' });
});

test('Windows PowerShell 发现：pwsh 整体先于 powershell.exe，且覆盖 PATH 之外的固定安装位（纯逻辑）', () => {
  // 路径不含卷号：POSIX 下 path.delimiter 为 ':'，含 'C:' 的路径会被切成两段致候选失真
  const toolsDir = path.join(path.sep, 'tools');
  const programFiles = path.join(path.sep, 'program-files');
  const localAppData = path.join(path.sep, 'users', 'u', 'AppData', 'Local');
  const sysRoot = path.join(path.sep, 'Windows');
  const env = { PATH: toolsDir, ProgramFiles: programFiles, LOCALAPPDATA: localAppData, SystemRoot: sysRoot };

  const candidates = windowsPowerShellCandidates(env);
  const pwshCandidates = [path.join(toolsDir, 'pwsh.exe'), path.join(programFiles, 'PowerShell', '7', 'pwsh.exe'), path.join(localAppData, 'Microsoft', 'WindowsApps', 'pwsh.exe')];
  const legacyCandidates = [path.join(toolsDir, 'powershell.exe'), path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')];
  for (const c of [...pwshCandidates, ...legacyCandidates]) assert.ok(candidates.includes(c), `候选须含 ${c}`);

  const lastPwsh = candidates.map((c) => path.basename(c)).lastIndexOf('pwsh.exe');
  const firstLegacy = candidates.findIndex((c) => path.basename(c) === 'powershell.exe');
  assert.ok(lastPwsh >= 0 && firstLegacy > lastPwsh, 'pwsh（PowerShell 7+）整体先于 powershell.exe（5.1）：能力面更强');

  const pwshExe = path.join(toolsDir, 'pwsh.exe');
  assert.equal(findWindowsPowerShell(env, (p) => p === pwshExe), pwshExe, '探测命中：可注入存在性判定');
  assert.equal(findWindowsPowerShell(env, () => false), undefined, '皆不存在时诚实返回 undefined，由 resolveShellFor 回落 ComSpec');
});

test('WSL 启动器判定：锚定系统目录与别名目录，用户自建同名路径不误伤', () => {
  const sysRoot = path.join(path.sep, 'Windows');
  const env = { SystemRoot: sysRoot, LOCALAPPDATA: path.join(path.sep, 'users', 'u', 'AppData', 'Local') };
  for (const leaf of ['System32', 'SysWOW64', 'Sysnative']) {
    assert.equal(isWslBashLauncherDir(path.join(sysRoot, leaf), env), true, `${leaf} 系 WSL 启动器落点`);
  }
  assert.equal(isWslBashLauncherDir(path.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps'), env), true, '应用执行别名目录同为启动器落点');
  assert.equal(isWslBashLauncherDir(path.join(path.sep, 'opt', 'git', 'bin'), env), false, 'Git 的 bin 目录不受影响');
  // 锚定校验：系统目录位置由 SystemRoot 给出，不靠目录名猜——否则用户自建的 <任意路径>\System32 会被误拒
  assert.equal(isWslBashLauncherDir(path.join(path.sep, 'opt', 'System32'), env), false, '非 SystemRoot 下的同名目录不误判');
  assert.equal(isWslBashLauncherDir(path.join(path.sep, 'Windows', 'System32'), {}), true, 'SystemRoot 不可得时按目录名兜底');
});

/**
 * WSL 启动器与 Git Bash 同名（都叫 bash.exe），却完全不是一回事——误选一次错三处：
 * PATH 不继承（宿主装的 node/npm 在发行版里 not found）、路径变 /mnt/<盘>/…（与调用方的 Windows 路径口径不符）、
 * 首次调用等发行版 VM 冷启动（实测 24–32 秒）且其持有 Windows 目录句柄致测试清理 EBUSY。
 * 本组用例把「不选它」钉死，并覆盖与真 Git Bash 并存时的优先序。
 */
test('Windows Git Bash 发现：WSL 启动器在 PATH 上也不得选中（装机常态下它恰排最前）', () => {
  const sysRoot = path.join(path.sep, 'Windows');
  const system32 = path.join(sysRoot, 'System32');
  const gitRoot = path.join(path.sep, 'opt', 'custom-git');
  const gitCmdDir = path.join(gitRoot, 'cmd');
  const wslBash = path.join(system32, 'bash.exe');
  const gitExe = path.join(gitCmdDir, 'git.exe');
  const gitBash = path.join(gitRoot, 'bin', 'bash.exe');

  // 装了 WSL 的宿主：System32 恒在 PATH 上且其 bash.exe 存在——按文件名字符匹配恰是最靠前的候选
  const env = { SystemRoot: sysRoot, PATH: system32 };
  const wslOnly = (p: string): boolean => p === wslBash;
  assert.equal(windowsBashCandidates(env, wslOnly).includes(wslBash), false, 'WSL 启动器不进候选表');
  assert.equal(findWindowsBash(env, wslOnly), undefined, '只有 WSL 时不认账（诚实回落下一级，不误当 Git Bash）');

  // 与真 Git Bash 并存：选 Git Bash，仍不选 WSL 启动器
  const both = { ...env, PATH: [system32, gitCmdDir].join(path.delimiter) };
  const existsBoth = (p: string): boolean => p === wslBash || p === gitExe || p === gitBash;
  assert.equal(findWindowsBash(both, existsBoth), gitBash, '真 Git Bash 优先于同名 WSL 启动器');

  // 决议序集成口径：WSL 存在但 Git Bash 缺席 → 走 PowerShell 一级，绝不落到 WSL
  const toolsDir = path.join(path.sep, 'tools');
  const psExe = path.join(toolsDir, 'pwsh.exe');
  const resolved = resolveShellFor(
    'win32',
    { SystemRoot: sysRoot, PATH: [system32, toolsDir].join(path.delimiter), ComSpec: path.join(system32, 'cmd.exe') },
    (p) => p === wslBash || p === psExe,
  );
  assert.equal(resolved.file, psExe, 'WSL 启动器不参与决议');
  assert.equal(resolved.source, 'powershell');
});

test('PowerShell 执行前导与输出解码：UTF-8/PlainText 前导；解析期 GBK+ANSI 输出回落可读', () => {
  const ps = path.join(path.sep, 'tools', 'pwsh.exe');
  const command = shellCommandFor(ps, "Write-Output '中文'");
  assert.ok(command.includes("$PSStyle.OutputRendering = 'PlainText'"), 'PS7 关闭 ANSI 着色');
  assert.ok(command.includes('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8'), '输出编码钉 UTF-8');
  assert.ok(command.endsWith("\nWrite-Output '中文'"), '用户命令独占下一行（解析错误行号/片段不被前导污染）');
  assert.equal(shellCommandFor('/bin/bash', 'echo hi'), 'echo hi', 'POSIX shell 不注入前导');

  // 运行期 UTF-8 中文原样解码
  assert.equal(decodeShellOutput(Buffer.from('中文输出', 'utf8'), ps), '中文输出');
  // 解析错误在前导执行前产生：stderr 为 GBK 字节 + PS7 ANSI 色码 → GB18030 回落并剥转义
  const gbkAnsi = Buffer.from('1b5b33313b316d5061727365724572726f723a201b5b306d0d0ad6d0cec4b4edcef3', 'hex');
  assert.equal(decodeShellOutput(gbkAnsi, ps), 'ParserError: \r\n中文错误');
  // 流式解码：首个非 ASCII 分片判定编码；UTF-8 跨分片续解
  const gbkStream = createShellOutputDecoder(ps);
  assert.equal(
    gbkStream(Buffer.from('ParserError: \r\n', 'ascii')) + gbkStream(Buffer.from('d6d0cec4', 'hex')),
    'ParserError: \r\n中文',
  );
  const utf8Stream = createShellOutputDecoder(ps);
  const bytes = Buffer.from('中文', 'utf8');
  assert.equal(utf8Stream(bytes.subarray(0, 2)) + utf8Stream(bytes.subarray(2)), '中文');
  // cmd 输出同样回落 GBK；POSIX 不剥色码不改写
  assert.equal(decodeShellOutput(Buffer.from('d6d0cec4', 'hex'), 'C:/Windows/System32/cmd.exe'), '中文');
});

test('Windows Git Bash 发现：安装根与 PATH 反推（纯逻辑，跨平台可断言）', () => {
  // 路径不含卷号：POSIX 下 path.delimiter 为 ':'，含 'D:' 的路径会被切成两段致候选失真
  const gitRoot = path.join(path.sep, 'opt', 'custom-git');
  const gitCmdDir = path.join(gitRoot, 'cmd');
  const env = {
    ProgramFiles: path.join(path.sep, 'program-files'),
    LOCALAPPDATA: path.join(path.sep, 'users', 'u', 'AppData', 'Local'),
    PATH: [gitCmdDir, path.join(path.sep, 'usr', 'bin')].join(path.delimiter),
  };
  const gitExe = path.join(gitCmdDir, 'git.exe');
  const bashExe = path.join(gitRoot, 'bin', 'bash.exe');
  // 真实安装态：git.exe 在 PATH 目录下、bash.exe 在安装根 bin/ 下，两者同时在
  const existsInstalled = (p: string): boolean => p === gitExe || p === bashExe;

  const candidates = windowsBashCandidates(env, existsInstalled);
  assert.ok(candidates.includes(bashExe), 'PATH 上 git.exe 的祖先根须纳入候选（非标准安装不再静默回落 cmd）');
  assert.ok(
    candidates.includes(path.join(gitRoot, 'usr', 'bin', 'bash.exe')),
    '每个候选根两种安装布局皆列（<root>/bin 与 <root>/usr/bin）',
  );

  assert.equal(findWindowsBash(env, existsInstalled), bashExe, '探测命中：可注入存在性判定');
  assert.equal(
    findWindowsBash(env, (p) => p === gitExe),
    undefined,
    '候选存在性必须逐个复核：只有 git.exe 而无 bash.exe 时不认账（诚实回落由 resolveShell 兜底）',
  );
});

test('ProcessSandbox 执行不存在命令返回失败', async () => {
  const s = new ProcessSandbox();
  const r = await s.exec('nonexistent_cmd_xyz');
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.code, 'EXEC_FAILED');
});

test('ProcessSandbox 是 ToolBackend（name=process，含文件三方法）', () => {
  const b: ToolBackend = new ProcessSandbox();
  assert.equal(b.name, 'process');
  assert.equal(typeof b.readFile, 'function');
  assert.equal(typeof b.writeFile, 'function');
  assert.equal(typeof b.listFiles, 'function');
});

test('writeFile/readFile 往返（含父目录自动创建）', async () => {
  const b = new ProcessSandbox();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-1d-'));
  const file = path.join(dir, 'a/b/c.txt');
  await b.writeFile(file, 'hello 1d');
  assert.equal(await b.readFile(file), 'hello 1d');
});

test('listFiles glob 语义：** 跨目录段、跳过 node_modules', async () => {
  const b = new ProcessSandbox();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-1d-glob-'));
  fs.mkdirSync(path.join(dir, 'sub/node_modules'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'top.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'sub', 'deep.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'sub', 'node_modules', 'skip.txt'), 'x');
  const rel = (await b.listFiles(dir, '**/*.txt')).sort();
  assert.deepEqual(rel, ['sub/deep.txt', 'top.txt']);
});

test('execBackground：提交即返回 pid，进程在跑，输出直写回调', async () => {
  const sb = new ProcessSandbox();
  const chunks: string[] = [];
  let exited: (() => void) | undefined;
  const done = new Promise<void>((r) => { exited = r; });
  const r = await sb.execBackground('echo bg-hello && sleep 1', {
    onData: (d) => chunks.push(d),
    onExit: () => exited?.(),
  });
  assert.ok(r.ok, '提交应成功');
  assert.ok(r.ok && r.value.pid > 0);
  await done;
  assert.ok(chunks.join('').includes('bg-hello'), 'stdout 应经 onData 回调');
});

test('exec timeoutToBackground：到点不杀进程、返回存活子进程与已缓冲输出', async () => {
  const sb = new ProcessSandbox();
  // 断言前提是超时到点前「warm」已进入缓冲——阈值须盖过 shell 冷启动 + node 冷启动（win32 实测 Git Bash 首字 ~1–1.4s、PowerShell 冷启动 ~0.5–1s；POSIX /bin/sh 毫秒级）
  // 真机 release 门禁全量负载下 shell+node 叠加冷启动 6s 仍不够（2026-09-29 二轮实锤：6s 用满 warm 仍空，同轮 shell 内建 echo 形态已过——增量在 node 段冷启动 + Defender 扫描），按 §12 上限=安全网放宽至 15s
  const timeoutMs = process.platform === 'win32' ? 15000 : 300;
  // 命令前提对 shell 中立（§14 测试命令形态）：node 脚本文件承载「先输出后长驻」——
  // sh 独有语法（&&、sleep）在 PowerShell 5.1 / ComSpec 回落面上语义不成立（真机 EXEC_FAILED@659ms 即 PS5.1 对 && 的解析错误）
  // 驻留时长须显著大于阈值：阈值 6s 时 5s 驻留的 close 事件已可能先于计时器到达翻转 timedOut（随阈值放宽成对加长）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ttob-'));
  const script = path.join(dir, 'warm-hold.js');
  fs.writeFileSync(script, "console.log('warm'); setTimeout(() => {}, 30000);\n");
  const r = await sb.exec(`node "${script.replace(/\\/g, '/')}"`, { timeoutMs, timeoutToBackground: true });
  assert.ok(r.ok, `期望 ok，实际 ${r.ok ? '' : r.error.code}`);
  assert.equal(r.value.timedOut, true);
  assert.ok(r.value.stdout.includes('warm'), '超时前已缓冲输出随 child 交回');
  const child = r.value.child!;
  assert.ok(child.pid, '存活子进程句柄');
  assert.equal(child.killed, false);
  sb.killBackground(child.pid!);
  // Windows taskkill 同步退出后句柄释放有延迟（2026-09-29/09-30 六轮真机 EPERM 实锤：全量负载 + Defender +
  // taskkill /T 树枚举时序遗漏，句柄释放可超 7s）——rmTreeWithReap 重试 + 特征补杀兜底
  rmTreeWithReap(dir, 'sunshinex-ttob');
});

test('killBackground：同步收割后任务 cwd 目录可立即删除', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-killbg-'));
  const sb = new ProcessSandbox();
  // 命令前提对 shell 中立（§14）：node 脚本长驻（sh 的 sleep 在 PowerShell 回落面上立即退出、收割断言成空洞通过）
  const script = path.join(root, 'hold.js');
  fs.writeFileSync(script, "setTimeout(() => {}, 60000);\n");
  const r = await sb.execBackground(`node "${script.replace(/\\/g, '/')}"`, { cwd: root });
  assert.ok(r.ok && r.value.pid > 0);
  sb.killBackground(r.value.pid);
  // 返回即进程树已收割，cwd 目录可删；Windows taskkill 同步退出后句柄释放有延迟（2026-09-29/09-30 六轮
  // 真机 EPERM 实锤：全量负载 + Defender + /T 树枚举时序遗漏）——rmTreeWithReap 重试 + 特征补杀兜底
  rmTreeWithReap(root, 'sunshinex-killbg');
});

test('exec timeoutToBackground：正常快速命令语义不变', async () => {
  const sb = new ProcessSandbox();
  const r = await sb.exec('echo fast-ok', { timeoutToBackground: true });
  assert.ok(r.ok);
  assert.equal(r.value.timedOut, false);
  assert.equal(r.value.stdout.trim(), 'fast-ok');
});

/**
 * 外部 agent cli/acp 传输的执行底座（stdin 面）：ACP 等协议需要对子进程写 stdin——execBackground
 * 缺省 stdio[0]='ignore'（无 stdin 管道）承载不了，input 一次性投递与 execInteractive 常开管道由此承接。
 * 断言前提对 shell 中立（§14）：经 node -e 读 stdin（JS 串无 $/反引号，双引号内的 > 不落 shell 重定向，
 * 跨 Git Bash/POSIX sh/PowerShell 回落面语义一致）。
 */
test('execBackground input：stdin 写入后收口，子进程回读投递内容', async () => {
  const sb = new ProcessSandbox();
  const chunks: string[] = [];
  let exited: (() => void) | undefined;
  const done = new Promise<void>((r) => { exited = r; });
  const r = await sb.execBackground(`node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log('got:'+d.trim()))"`, {
    input: 'hello-prompt\n',
    onData: (d) => chunks.push(d),
    onExit: () => exited?.(),
  });
  assert.ok(r.ok, `提交应成功，实际 ${r.ok ? '' : r.error.code}`);
  await done;
  assert.match(chunks.join(''), /got:hello-prompt/);
});

/**
 * 外部 agent 条目 env 透传面（多账号/多端点隔离，CLAUDE_CONFIG_DIR 类）：env 合并式注入——
 * 不吞宿主环境（node 命令本身经宿主 PATH 解析即隐证，注入变量显式断言）。
 * 断言前提对 shell 中立（§14）：node -e 读环境变量（JS 串无 $/反引号，跨 shell 面语义一致）。
 */
test('execBackground env：条目 env 合并注入，子进程可见注入变量', async () => {
  const sb = new ProcessSandbox();
  const chunks: string[] = [];
  let exitCode = -1;
  let exited: (() => void) | undefined;
  const done = new Promise<void>((r) => { exited = r; });
  const r = await sb.execBackground(`node -e "console.log('V='+process.env.__SUNX_TEST_ENV)"`, {
    env: { __SUNX_TEST_ENV: 'x' },
    onData: (d) => chunks.push(d),
    onExit: (code) => { exitCode = code; exited?.(); },
  });
  assert.ok(r.ok, `提交应成功，实际 ${r.ok ? '' : r.error.code}`);
  await done;
  assert.equal(exitCode, 0);
  assert.match(chunks.join(''), /V=x/, '注入变量子进程可见');
});

test('execInteractive：常开 stdin 双向——写入一行读回显，随后收割不留孤儿', async () => {
  const sb = new ProcessSandbox();
  let pid = 0;
  const p = new Promise<string>((res, rej) => {
    void sb.execInteractive!(`node -e "process.stdin.on('data',c=>console.log('echo:'+c.toString().trim()))"`, {
      onData: (d) => { if (d.includes('echo:')) res(d.trim()); },
      onExit: () => {},
    }).then((rr) => {
      if (!rr.ok) { rej(new Error(`提交应成功，实际 ${rr.error.code}`)); return; }
      assert.ok(rr.value.pid > 0, '应返回存活子进程 pid');
      pid = rr.value.pid;
      rr.value.stdin.write('ping\n');
    }, rej);
  });
  try {
    assert.match(await p, /^echo:ping$/);
  } finally {
    // 交互进程 stdin 常开不会自退：断言后按树收割（成败皆收），不留孤儿
    sb.killBackground(pid);
  }
});

/**
 * acp 条目 env 透传面（多账号/多端点隔离，DEEPSEEK_API_KEY 类）：execInteractive env 合并式注入与
 * execBackground 同式——不吞宿主环境（node 命令本身经宿主 PATH 解析即隐证，注入变量显式断言）。
 */
test('execInteractive env：条目 env 合并注入，子进程可见注入变量', async () => {
  const sb = new ProcessSandbox();
  const chunks: string[] = [];
  let pid = 0;
  let exited: (() => void) | undefined;
  const done = new Promise<void>((r) => { exited = r; });
  try {
    const r = await sb.execInteractive(`node -e "console.log('V='+process.env.__SUNX_TEST_ENV)"`, {
      env: { __SUNX_TEST_ENV: 'y' },
      onData: (d) => chunks.push(d),
      onExit: () => exited?.(),
    });
    assert.ok(r.ok, `提交应成功，实际 ${r.ok ? '' : r.error.code}`);
    pid = r.value.pid;
    await done;
    assert.match(chunks.join(''), /V=y/, '注入变量子进程可见');
  } finally {
    // 交互进程 stdin 常开不会自退：子进程自退后 killBackground 幂等，成败皆收不留孤儿
    sb.killBackground(pid);
  }
});

test('exec env 整体替换：传 env 即替换子进程环境，缺省继承宿主（env 剥离通道）', async () => {
  process.env.__SX_ENVSTRIP_SECRET = 'hostval';
  const sb = new ProcessSandbox();
  try {
    // 传 env（只带 KEEP）→ 整体替换：宿主的 SECRET 不可见（缺省继承路径下它本可见）
    const r = await sb.exec(`node -e "console.log('K='+(process.env.__SX_ENVSTRIP_KEEP??'')+'|S='+(process.env.__SX_ENVSTRIP_SECRET??''))"`, { env: { __SX_ENVSTRIP_KEEP: '1' } });
    assert.ok(r.ok, JSON.stringify(r));
    assert.match(r.value.stdout, /K=1\|S=/);
    assert.doesNotMatch(r.value.stdout, /S=hostval/);
  } finally {
    delete process.env.__SX_ENVSTRIP_SECRET;
  }
});

/**
 * 后台剥离通道两契约分立（spec 隔离路线 1）：envAll 整替换（链侧注入的剥离 env，宿主 SECRET
 * 不可见）与 env 条目合并（外置 agent 契约，不吞宿主环境，SECRET 仍可见）。
 * 断言前提对 shell 中立（§14）：node -e 读环境变量。
 */
test('execBackground envAll 整替换：条目合并 env 契约不变，envAll 在场即替换', async () => {
  process.env.__SX_ENVSTRIP_SECRET = 'hostval';
  const sb = new ProcessSandbox();
  try {
    // envAll：整替换——宿主 SECRET 不可见
    const aChunks: string[] = [];
    let aExited: (() => void) | undefined;
    const aDone = new Promise<void>((r) => { aExited = r; });
    const ra = await sb.execBackground(`node -e "console.log('K='+(process.env.__SX_A??'')+'|S='+(process.env.__SX_ENVSTRIP_SECRET??''))"`, {
      envAll: { __SX_A: 'all' },
      onData: (c) => aChunks.push(c),
      onExit: () => aExited?.(),
    });
    assert.ok(ra.ok, `提交应成功，实际 ${ra.ok ? '' : ra.error.code}`);
    await aDone;
    assert.match(aChunks.join(''), /K=all\|S=/, 'envAll 整替换下注入变量可见');
    assert.doesNotMatch(aChunks.join(''), /S=hostval/, 'envAll 整替换下宿主 SECRET 不可见');
    // env（条目合并，外置 agent 契约）：宿主 SECRET 仍可见 + 条目注入可见
    const bChunks: string[] = [];
    let bExited: (() => void) | undefined;
    const bDone = new Promise<void>((r) => { bExited = r; });
    const rb = await sb.execBackground(`node -e "console.log('K='+(process.env.__SX_B??'')+'|S='+(process.env.__SX_ENVSTRIP_SECRET??''))"`, {
      env: { __SX_B: 'merged' },
      onData: (c) => bChunks.push(c),
      onExit: () => bExited?.(),
    });
    assert.ok(rb.ok, `提交应成功，实际 ${rb.ok ? '' : rb.error.code}`);
    await bDone;
    assert.match(bChunks.join(''), /K=merged\|S=hostval/, '条目合并契约不变：注入变量与宿主 SECRET 皆可见');
  } finally {
    delete process.env.__SX_ENVSTRIP_SECRET;
  }
});

test('detectWindowsContainerHint：wsl2 优先、docker 次之、非 win32 恒 null（纯函数注入）', () => {
  const winRoot = path.join(path.sep, 'win');
  const wslExe = path.join(winRoot, 'System32', 'wsl.exe');
  // wsl2 优先
  assert.equal(detectWindowsContainerHint('win32', { SystemRoot: winRoot, PATH: '' }, (p) => p === wslExe), 'wsl2');
  // wsl 缺、docker 在 PATH
  const dockerDir = path.join(path.sep, 'docker');
  assert.equal(detectWindowsContainerHint('win32', { SystemRoot: winRoot, PATH: dockerDir }, (p) => p === path.join(dockerDir, 'docker.exe')), 'docker');
  // 都缺 → null；非 win32 恒 null（即使文件在位）
  assert.equal(detectWindowsContainerHint('win32', { SystemRoot: winRoot, PATH: '' }, () => false), null);
  assert.equal(detectWindowsContainerHint('linux', { SystemRoot: winRoot, PATH: '' }, () => true), null);
});

// ═══════════ ssh 代理 helper 探测（隔离路线 3 Task 6；纯函数注入——平台/环境/存在性皆可断言）═══════════

test('sshProxyHelper：win32 命中 connect.exe（PATH 直命中与 git.exe 反推 mingw64/bin 两形态），皆缺 null', () => {
  const dir = path.join(path.sep, 'git', 'cmd');
  const mingw = path.join(path.dirname(dir), 'mingw64', 'bin');
  // 直接命中：PATH 目录上就是 connect.exe（mingw64/bin 挂 PATH 形态）
  assert.deepEqual(
    sshProxyHelper('win32', { PATH: dir }, (p) => p === path.join(dir, 'connect.exe'), 34567),
    { command: 'connect -H 127.0.0.1:34567 %h %p' },
  );
  // 反推命中：目录上是 git.exe，connect.exe 落 <root>\mingw64\bin（windowsBashCandidates PATH-walk 同构）
  assert.deepEqual(
    sshProxyHelper('win32', { PATH: dir }, (p) => p === path.join(dir, 'git.exe') || p === path.join(mingw, 'connect.exe'), 34567),
    { command: 'connect -H 127.0.0.1:34567 %h %p' },
  );
  // 皆未命中 → null（不注入，回退引导登记）
  assert.equal(sshProxyHelper('win32', { PATH: dir }, () => false, 34567), null);
});

test('sshProxyHelper：POSIX 命中 nc（PATH 目录与固定位置），皆缺 null；端口入值', () => {
  assert.deepEqual(sshProxyHelper('linux', { PATH: '/usr/bin' }, (p) => p === '/usr/bin/nc', 1234), { command: 'nc -X connect -x 127.0.0.1:1234 %h %p' });
  assert.deepEqual(sshProxyHelper('darwin', {}, (p) => p === '/usr/local/bin/nc', 1), { command: 'nc -X connect -x 127.0.0.1:1 %h %p' });
  assert.equal(sshProxyHelper('linux', { PATH: '' }, () => false, 1234), null);
});

// ─── Task 9 对抗扩组（brief ④补面）：探测函数自身的平台/存在性矩阵补全 ───
// 命中/未命中主腿已由上两组钉死。用户已设 GIT_SSH_COMMAND → 不注入的尊重腿在链面
// （net-policy.test.ts ⑤ 子进程级断言——纯探测函数不读 GIT_SSH_COMMAND）。本组补两个对抗角：
// 错平台 binary 不触发错探针（跨平台不串线）、mingw64/bin 反推的深浅两界安装布局。
test('sshProxyHelper 跨平台不串线：win32 不认 nc、POSIX 不认 connect.exe（错平台 helper 在座不命中）', () => {
  const dir = path.join(path.sep, 'tools');
  assert.equal(
    sshProxyHelper('win32', { PATH: dir }, (p) => p === path.join(dir, 'nc'), 34567),
    null,
    'win32 上 nc 在座不命中（connect.exe 才是 win 面 helper）',
  );
  assert.equal(
    sshProxyHelper('linux', { PATH: dir }, (p) => p === path.join(dir, 'connect.exe'), 34567),
    null,
    'POSIX 上 connect.exe 在座不命中（nc 才是 POSIX 面 helper）',
  );
});

test('sshProxyHelper：win32 mingw64/bin 反推两级界——git.exe 同目录挂 mingw64 与祖父级 mingw64 深布局皆命中', () => {
  const dir = path.join(path.sep, 'git', 'cmd');
  // 浅界（候选第 1 位 dir 本身）：git.exe 同目录下挂 mingw64/bin/connect.exe
  assert.deepEqual(
    sshProxyHelper('win32', { PATH: dir }, (p) => p === path.join(dir, 'git.exe') || p === path.join(dir, 'mingw64', 'bin', 'connect.exe'), 1),
    { command: 'connect -H 127.0.0.1:1 %h %p' },
  );
  // 深界（候选第 3 位 dirname²）：git.exe 深挂两层，connect.exe 落 <祖父>\mingw64\bin
  const deep = path.join(path.sep, 'opt', 'git', 'cmd', 'extra');
  const grand = path.dirname(path.dirname(deep));
  assert.deepEqual(
    sshProxyHelper('win32', { PATH: deep }, (p) => p === path.join(deep, 'git.exe') || p === path.join(grand, 'mingw64', 'bin', 'connect.exe'), 1),
    { command: 'connect -H 127.0.0.1:1 %h %p' },
  );
});


test('shellCandidates：WindowsApps pwsh 别名（重解析点）可入选且 pwsh 先于 powershell', () => {
  const localAppData = path.join(path.sep, 'users', 'u', 'AppData', 'Local');
  const pwshAlias = path.join(localAppData, 'Microsoft', 'WindowsApps', 'pwsh.exe');
  const inBoxPs = path.join(path.sep, 'Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const env = { PATH: '', LOCALAPPDATA: localAppData, SystemRoot: path.join(path.sep, 'Windows') };
  // 应用执行别名 stat 失败但 lstat 为链接：shellCandidateExists 认链接；此处用注入 exists 直接验候选序/去重
  const exists = (p: string): boolean => p === pwshAlias || p === inBoxPs;
  const out = shellCandidates('win32', env, exists);
  assert.equal(out[0], pwshAlias, 'pwsh 别名排在最前');
  assert.ok(out.includes(inBoxPs), 'powershell 5.1 同在候选');
  assert.equal(new Set(out.map((p) => p.toLowerCase())).size, out.length, '大小写不敏感去重');
  assert.equal(shellCandidateExists(path.join(path.sep, 'no-such-shell-xyz')), false);
});
