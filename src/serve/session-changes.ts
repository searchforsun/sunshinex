import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { Result, ok, fail } from '../result';
import type { ChangeFile } from '../types';
import { remoteChannelOf, remoteJoin, remoteWithin, shellSafeArg, shq } from './remote-route';
import { remoteRootPathStrict } from '../config/root-scheme';
import type { RemoteChannel } from './remote/connection-pool';

/**
 * G14.99 工作区未提交变动面（Diff 标签数据源）：git 只读探测 + commit/push 执行。
 * 全部经 execFile 参数数组（零 shell 拼接，message/路径不进命令行解析），cwd 钉 session root。
 * 非 git 仓库 → 零文件空态（前端示「不是 git 仓库」引导）；错误回 Result 带 stderr 摘要。
 *
 * Task 9（spec §8,简报裁定「T8 报告登记的 session-changes 族静默空在本任务清偿」）：git 全家桶
 * 按工作区形态分发——git() 单点(:15-17 execFile)增协议分支(remoteChannelOf 非 undefined →
 * execStart+execWait,stdout 解析复用),status/numstat/show/restore/add/commit/push/branch/checkout
 * 等纯 git 面自动落通道;fs 直触面(.git 探测/untracked 读/丢弃删/diff 磁盘面)逐处补远程镜像
 * (sftpStat/sftpRead/sftpUnlink),判界走 remoteJoin+remoteWithin(§3 远端禁本地 path API)。
 * .git 探测结果缓存于通道生命周期(WeakMap,重连=新通道=重探)。
 */

const MAX_DIFF_BYTES = 512 * 1024;

/** git() 单点的协议分支(Task 9 路由单点):execStart+execWait——命令形态 `git -C <远端路径> <args>`
 *  (cwd 钉远端路径),args 逐参 shellSafeArg(白名单裸形/含空格引用,与本地 argv 序同形,零 shell
 *  拼接语义不破);stdout 解析与本地版共用(调用面 regex 不动);exitCode!==0 → stderr(空则 stdout)
 *  尾 3 行 400 字摘要,与本地 err 回执同形;通道异常(断连/协议错)同归 {ok:false} 调用面降级。 */
async function gitRemote(ch: RemoteChannel, base: string, args: string[]): Promise<{ ok: true; out: string } | { ok: false; err: string }> {
  const cmd = `git -C ${shq(base)}${args.length > 0 ? ` ${args.map(shellSafeArg).join(' ')}` : ''}`;
  try {
    const { execId } = await ch.execStart({ cmd, cwd: base });
    let out = '';
    let errOut = '';
    const { exitCode } = await ch.execWait(execId, (stream, chunk) => {
      if (stream === 'stdout') out += chunk;
      else errOut += chunk;
    });
    if (exitCode !== 0) {
      const src = errOut.trim() !== '' ? errOut : out;
      const msg = src.trim().split('\n').slice(-3).join(' | ').slice(0, 400);
      return { ok: false, err: msg || 'git failed' };
    }
    return { ok: true, out };
  } catch (e) {
    return { ok: false, err: e instanceof Error ? e.message : String(e) };
  }
}

function git(root: string, args: string[]): Promise<{ ok: true; out: string } | { ok: false; err: string }> {
  // Task 9 路由判定单点:远程 root(池通道在)→ 协议 exec;本地 undefined 走原 execFile 路径
  const ch = remoteChannelOf(root);
  if (ch !== undefined) return gitRemote(ch, remoteRootPathStrict(root), args);
  return new Promise((resolve) => {
    execFile('git', ['-C', root, ...args], { maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err !== null) {
        const msg = String(stderr ?? err.message ?? '').trim().split('\n').slice(-3).join(' | ').slice(0, 400);
        resolve({ ok: false, err: msg || 'git failed' });
        return;
      }
      resolve({ ok: true, out: String(stdout ?? '') });
    });
  });
}

/** .git 在场探测(Task 9 路由单点分支):本地 fs.existsSync(root/.git) 原语义;远程 sftpStat
 *  <远端路径>/.git——结果缓存于通道生命周期(WeakMap 随通道回收;重连=新通道=重探)。 */
const remoteGitDirCache = new WeakMap<RemoteChannel, boolean>();
async function hasGitDir(root: string): Promise<boolean> {
  const ch = remoteChannelOf(root);
  if (ch === undefined) return fs.existsSync(path.join(root, '.git'));
  const cached = remoteGitDirCache.get(ch);
  if (cached !== undefined) return cached;
  let hit = false;
  try {
    hit = (await ch.sftpStat(remoteJoin(remoteRootPathStrict(root), '.git'))) !== null;
  } catch {
    hit = false;
  }
  remoteGitDirCache.set(ch, hit);
  return hit;
}

/** untracked 文本读面(Task 9 路由单点分支):本地 fs.readFileSync utf8 原语义;远程 sftpRead
 *  (远端 POSIX 拼装);缺档/断连 → null(调用面回 0,与本地 catch 同降级)。 */
async function readUntrackedText(root: string, rel: string): Promise<string | null> {
  const ch = remoteChannelOf(root);
  if (ch === undefined) {
    try {
      return fs.readFileSync(path.join(root, rel), 'utf8');
    } catch {
      return null;
    }
  }
  try {
    return (await ch.sftpRead(remoteJoin(remoteRootPathStrict(root), rel))).toString('utf8');
  } catch {
    return null;
  }
}

/** 未提交变动清单：working tree + index 合并视图（git status --porcelain 单源，numstat 补行数） */
export async function listChanges(root: string): Promise<Result<{ branch: string; files: ChangeFile[]; staged?: ChangeFile[]; unstaged?: ChangeFile[] }>> {
  if (!(await hasGitDir(root))) return ok({ branch: '', files: [] });
  const st = await git(root, ['status', '--porcelain=v1', '-b']);
  if (!st.ok) return fail('CHANGES_STATUS', st.err);
  const lines = st.out.split('\n').filter((l) => l.trim().length > 0);
  const branch = (lines[0] ?? '').replace(/^## /, '').split('...')[0].trim();
  const files: ChangeFile[] = [];
  const numstat = await git(root, ['diff', '--numstat', 'HEAD']);
  const numMap = new Map<string, { added: number; deleted: number }>();
  if (numstat.ok) {
    for (const line of numstat.out.split('\n')) {
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line.trim());
      if (m === null) continue;
      const p = m[3].includes('=>') ? (m[3].split('=>').pop() ?? m[3]).replace(/[{}]/g, '').trim() : m[3];
      numMap.set(p.replaceAll('\\', '/'), { added: m[1] === '-' ? 0 : Number(m[1]), deleted: m[2] === '-' ? 0 : Number(m[2]) });
    }
  }
  for (const line of lines.slice(1)) {
    const st2 = line.slice(0, 2);
    const p = line.slice(3).trim().replace(/^"|"$/g, '').replaceAll('\\', '/');
    if (p === '') continue;
    const renamed = st2.includes('R');
    const rel = renamed ? (p.split('->').pop() ?? p).trim() : p;
    const num = numMap.get(rel) ?? (numMap.get(p) ?? { added: 0, deleted: 0 });
    const untracked = st2 === '??';
    const status: ChangeFile['status'] = untracked
      ? 'untracked'
      : renamed
        ? 'renamed'
        : st2.includes('D')
          ? 'deleted'
          : st2.includes('A')
            ? 'added'
            : 'modified';
    let newLines: number | undefined;
    if (untracked) {
      const text = await readUntrackedText(root, rel);
      newLines = text === null ? 0 : text.split('\n').filter((l, i2, a) => i2 < a.length - 1 || l.trim() !== '').length;
    }
    files.push({
      path: rel,
      status,
      added: untracked ? null : num.added,
      deleted: untracked ? null : num.deleted,
      ...(untracked ? { newLines } : {}),
    });
  }
  const areas = await listChangeAreas(root, lines.slice(1));
  // 目录项过滤(2026-11-13 用户裁定「文件夹不要显示到 diff 中」):git status 对未跟踪目录出
  // 「?? dir/」(带尾斜杠)——审查页/轮末卡一律只列真实文件,目录行(无行数无内容可看)不出现;
  // 唯一例外无——.sunshinex/ 工作树数据目录同样按目录滤除
  const isDirRow = (path: string): boolean => path.endsWith('/');
  const files2 = files.filter((f) => !isDirRow(f.path));
  const staged2 = areas.staged.filter((f) => !isDirRow(f.path));
  const unstaged2 = areas.unstaged.filter((f) => !isDirRow(f.path));
  // 两区恒返数组(空=[]):审查页两区测试规格锚(branch-checkout.test「空区=空数组」)——
  // 33a4439f 曾误折叠 length>0?:undefined,两区面判空语义由消费方自行承担
  return ok({ branch, files: files2, staged: staged2, unstaged: unstaged2 });
}

/** porcelain XY 拆两区(2026-11-09 审查页分「已暂存/未暂存」):X=暂存区相对 HEAD、Y=工作区相对暂存区;
 *  同一文件可同时在两区(MM)。行数各取 diff --cached / diff 的 numstat;untracked 只在未暂存区 */
async function listChangeAreas(root: string, statusLines: string[]): Promise<{ staged: ChangeFile[]; unstaged: ChangeFile[] }> {
  const numOf = async (args: string[]): Promise<Map<string, { added: number; deleted: number }>> => {
    const m = new Map<string, { added: number; deleted: number }>();
    const r = await git(root, args);
    if (!r.ok) return m;
    for (const line of r.out.split('\n')) {
      const mm = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line.trim());
      if (mm === null) continue;
      const p2 = mm[3].includes('=>') ? (mm[3].split('=>').pop() ?? mm[3]).replace(/[{}]/g, '').trim() : mm[3];
      m.set(p2.replaceAll('\\', '/'), { added: mm[1] === '-' ? 0 : Number(mm[1]), deleted: mm[2] === '-' ? 0 : Number(mm[2]) });
    }
    return m;
  };
  const stagedNum = await numOf(['diff', '--cached', '--numstat']);
  const unstagedNum = await numOf(['diff', '--numstat']);
  const kind = (c: string): ChangeFile['status'] => (c === 'D' ? 'deleted' : c === 'A' ? 'added' : c === 'R' ? 'renamed' : 'modified');
  const staged: ChangeFile[] = [];
  const unstaged: ChangeFile[] = [];
  for (const line of statusLines) {
    const x = line[0] ?? ' ';
    const y = line[1] ?? ' ';
    const raw = line.slice(3).trim().replace(/^"|"$/g, '').replaceAll('\\', '/');
    if (raw === '') continue;
    const rel = x === 'R' || y === 'R' ? (raw.split('->').pop() ?? raw).trim() : raw;
    if (x === '?' && y === '?') {
      const text = await readUntrackedText(root, rel);
      const newLines = text === null ? 0 : text.split('\n').filter((l, i2, a) => i2 < a.length - 1 || l.trim() !== '').length;
      unstaged.push({ path: rel, status: 'untracked', added: null, deleted: null, newLines });
      continue;
    }
    if (x !== ' ' && x !== '?' && x !== '!') {
      const n = stagedNum.get(rel) ?? { added: 0, deleted: 0 };
      staged.push({ path: rel, status: kind(x), added: n.added, deleted: n.deleted });
    }
    if (y !== ' ' && y !== '?' && y !== '!') {
      const n = unstagedNum.get(rel) ?? { added: 0, deleted: 0 };
      unstaged.push({ path: rel, status: kind(y), added: n.added, deleted: n.deleted });
    }
  }
  return { staged, unstaged };
}

/** 单文件 diff 内容面:area 缺省=HEAD 对磁盘(合并视图);'staged'=HEAD 对暂存区;'unstaged'=暂存区对磁盘
 *  (暂存区无此文件回落 HEAD)。untracked → old 缺场(新文件全行增) */
export async function changeContent(
  root: string,
  relPath: string,
  area?: 'staged' | 'unstaged',
): Promise<Result<{ path: string; oldContent?: string; newContent: string; truncated: boolean; deleted: boolean }>> {
  // Task 9 路由判定单点:远程 → 通道镜像(git show 面 git() 自动落通道;磁盘面 sftpRead)
  const ch = remoteChannelOf(root);
  if (ch !== undefined) return changeContentRemote(ch, root, relPath, area);
  const abs = path.resolve(root, relPath);
  if (!abs.startsWith(path.resolve(root))) return fail('CHANGES_PATH', 'path outside workspace');
  const rel = relPath.replaceAll(path.sep, '/');
  const head = await git(root, ['show', `HEAD:${rel}`]);
  const index = area !== undefined ? await git(root, ['show', `:${rel}`]) : undefined;
  const oldSrc = area === 'unstaged' && index !== undefined && index.ok ? index : head;
  const oldContent = oldSrc.ok ? oldSrc.out : undefined;
  let newContent = '';
  let deleted = false;
  if (area === 'staged') {
    if (index !== undefined && index.ok) newContent = index.out;
    else deleted = true; // 暂存区已删
  } else {
    try {
      newContent = fs.readFileSync(abs, 'utf8');
    } catch {
      deleted = true; // 磁盘已删（working tree 删除态）——old 全行删
    }
  }
  const truncated = newContent.length > MAX_DIFF_BYTES;
  if (truncated) newContent = newContent.slice(0, MAX_DIFF_BYTES);
  return ok({ path: relPath.replaceAll(path.sep, '/'), ...(oldContent !== undefined ? { oldContent } : {}), newContent, truncated, deleted });
}

/** changeContent 远程镜像(Task 9 路由单点分支)：判界 remoteJoin+remoteWithin(本地 resolve/startsWith
 *  的远端镜像,§3 远端禁本地 path API);git show/:面 经 git() 单点自动落通道;磁盘面 sftpRead——
 *  旧像优先级/截断口径(字符数)/deleted 语义与本地逐字段同;回执 path 恒 / 分隔(远端 POSIX 面)。 */
async function changeContentRemote(
  ch: RemoteChannel,
  root: string,
  relPath: string,
  area?: 'staged' | 'unstaged',
): Promise<Result<{ path: string; oldContent?: string; newContent: string; truncated: boolean; deleted: boolean }>> {
  const base = remoteRootPathStrict(root);
  if (!remoteWithin(base, remoteJoin(base, relPath))) return fail('CHANGES_PATH', 'path outside workspace');
  const rel = relPath.replaceAll('\\', '/');
  const head = await git(root, ['show', `HEAD:${rel}`]);
  const index = area !== undefined ? await git(root, ['show', `:${rel}`]) : undefined;
  const oldSrc = area === 'unstaged' && index !== undefined && index.ok ? index : head;
  const oldContent = oldSrc.ok ? oldSrc.out : undefined;
  let newContent = '';
  let deleted = false;
  if (area === 'staged') {
    if (index !== undefined && index.ok) newContent = index.out;
    else deleted = true; // 暂存区已删
  } else {
    try {
      newContent = (await ch.sftpRead(remoteJoin(base, relPath))).toString('utf8');
    } catch {
      deleted = true; // 磁盘已删（working tree 删除态）——old 全行删
    }
  }
  const truncated = newContent.length > MAX_DIFF_BYTES;
  if (truncated) newContent = newContent.slice(0, MAX_DIFF_BYTES);
  return ok({ path: rel, ...(oldContent !== undefined ? { oldContent } : {}), newContent, truncated, deleted });
}

/** G14.112 目录树 git 状态映射(含 ignored 目录折叠):path(仓库相对,/分隔,目录尾带/)
 *  → 状态码(VSCode 词汇:modified/added/untracked/deleted/renamed/ignored)。ignored 由
 *  status --ignored 折叠目录级产出(不逐文件展开,.npm-cache 等量级可控) */
export async function gitStatusMap(root: string): Promise<Result<{ branch: string; map: Record<string, string> }>> {
  if (!(await hasGitDir(root))) return ok({ branch: '', map: {} });
  const st = await git(root, ['status', '--porcelain=v1', '-b', '--ignored=matching']);
  if (!st.ok) return fail('CHANGES_STATUS', st.err);
  const lines = st.out.split('\n').filter((l) => l.trim().length > 0);
  const branch = (lines[0] ?? '').replace(/^## /, '').split('...')[0].trim();
  const map: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const code = line.slice(0, 2);
    let p = line.slice(3).trim().replace(/^"|"$/g, '').replaceAll('\\', '/');
    if (p === '') continue;
    if (p.endsWith('/')) p = p.slice(0, -1);
    const renamed = code.includes('R');
    if (renamed) p = (p.split('->').pop() ?? p).trim();
    const status = code === '!!'
      ? 'ignored'
      : code.includes('D')
        ? 'deleted'
        : code.includes('A') || code === '??'
          ? 'untracked'
          : code.includes('R')
            ? 'renamed'
            : 'modified';
    if (map[p] === undefined || map[p] === 'ignored') map[p] = status;
  }
  return ok({ branch, map });
}

/** 提交：缺省 add -A + commit -m(全部变动);stagedOnly=只提交暂存区(审查页「已暂存」区提交,2026-11-09)。
 *  message 必填;空提交无变动报错透传 */
export async function commitChanges(root: string, message: string, stagedOnly = false): Promise<Result<{ out: string }>> {
  if (message.trim() === '') return fail('COMMIT_MSG', 'commit message required');
  if (!stagedOnly) {
    const add = await git(root, ['add', '-A']);
    if (!add.ok) return fail('CHANGES_ADD', add.err);
  }
  const c = await git(root, ['commit', '-m', message]);
  if (!c.ok) return fail('COMMIT_FAIL', c.err);
  return ok({ out: c.out });
}

/** 路径入参收口:仓库相对、不越根(暂存/取消暂存/丢弃三面共用)。Task 9 路由单点分支:远程判界走
 *  remoteJoin 归一+remoteWithin(本地 resolve/startsWith 的远端镜像,§3);rel 重算=切根前缀(本地
 *  path.relative 镜像),恰为根时 rel=''(与本地 relative 同式)。 */
function safeRels(root: string, paths: readonly string[]): Result<string[]> {
  const ch = remoteChannelOf(root);
  if (ch !== undefined) {
    const rbase = remoteRootPathStrict(root);
    const out: string[] = [];
    for (const p of paths) {
      const abs = remoteJoin(rbase, p);
      if (!remoteWithin(rbase, abs)) return fail('CHANGES_PATH', `path outside workspace: ${p}`);
      out.push(abs === rbase ? '' : abs.slice(rbase.length + 1));
    }
    return ok(out);
  }
  const base = path.resolve(root);
  const out: string[] = [];
  for (const p of paths) {
    const abs = path.resolve(root, p);
    if (abs !== base && !abs.startsWith(base + path.sep)) return fail('CHANGES_PATH', `path outside workspace: ${p}`);
    out.push(path.relative(base, abs).replaceAll(path.sep, '/'));
  }
  return ok(out);
}

/** 暂存:paths 缺省=全部未暂存变动(含 untracked) */
export async function stageChanges(root: string, paths?: readonly string[]): Promise<Result<{ out: string }>> {
  const rels = safeRels(root, paths ?? []);
  if (!rels.ok) return rels;
  const r = await git(root, paths === undefined ? ['add', '-A'] : ['add', '-A', '--', ...rels.value]);
  if (!r.ok) return fail('STAGE_FAIL', r.err);
  return ok({ out: r.out });
}

/** 取消暂存(审查页「已暂存」区撤销):暂存区回 HEAD,工作区改动保留(移回未暂存区,不丢内容);
 *  paths 缺省=全部。无提交的新仓库(HEAD 缺)回落 rm --cached */
export async function unstageChanges(root: string, paths?: readonly string[]): Promise<Result<{ out: string }>> {
  const rels = safeRels(root, paths ?? []);
  if (!rels.ok) return rels;
  const spec = paths === undefined ? ['.'] : rels.value;
  const r = await git(root, ['restore', '--staged', '--', ...spec]);
  if (r.ok) return ok({ out: r.out });
  const r2 = await git(root, ['rm', '--cached', '-r', '-q', '--', ...spec]);
  if (!r2.ok) return fail('UNSTAGE_FAIL', r.err);
  return ok({ out: r2.out });
}

/** 丢弃未暂存改动(审查页「未暂存」区撤销,不可恢复——前端二次确认):已跟踪文件工作区回暂存区版本;
 *  untracked 文件删除。paths 缺省=全部未暂存变动 */
export async function discardUnstaged(root: string, paths?: readonly string[]): Promise<Result<{ out: string }>> {
  const listed = await listChanges(root);
  if (!listed.ok) return listed;
  const unstaged = listed.value.unstaged ?? [];
  let targets = unstaged;
  if (paths !== undefined) {
    const rels = safeRels(root, paths);
    if (!rels.ok) return rels;
    const want = new Set(rels.value);
    targets = unstaged.filter((f) => want.has(f.path));
  }
  const tracked = targets.filter((f) => f.status !== 'untracked').map((f) => f.path);
  if (tracked.length > 0) {
    const r = await git(root, ['restore', '--worktree', '--', ...tracked]);
    if (!r.ok) return fail('DISCARD_FAIL', r.err);
  }
  // untracked 丢弃删除(Task 9 路由单点分支):远程 sftpUnlink(远端 POSIX 拼装)替代本地 rmSync
  // ——通道面无递归删,targets 恒文件行(porcelain 目录行已被 listChanges 过滤),unlink 足覆盖;
  // 失败语义同本地(catch → DISCARD_FAIL 带 message)
  const ch = remoteChannelOf(root);
  for (const f of targets.filter((x) => x.status === 'untracked')) {
    try {
      if (ch !== undefined) await ch.sftpUnlink(remoteJoin(remoteRootPathStrict(root), f.path));
      else fs.rmSync(path.join(root, f.path), { force: true, recursive: true });
    } catch (e) {
      return fail('DISCARD_FAIL', e instanceof Error ? e.message : String(e));
    }
  }
  return ok({ out: `discarded ${targets.length}` });
}

/** 推送：push;无上游(首推/新分支常态)且 remote 在场时 -u origin HEAD 自动补上游重试
 *  (2026-10-31 用户实测裸 push 400——错误面原样透出,remote 缺场/凭据失败不掩盖) */
export async function pushChanges(root: string): Promise<Result<{ out: string }>> {
  const p = await git(root, ['push']);
  if (p.ok) return ok({ out: p.out });
  if (/set-upstream|no upstream|has no upstream/i.test(p.err)) {
    const remote = await git(root, ['remote']);
    if (remote.ok && remote.out.trim() !== '') {
      const r2 = await git(root, ['push', '-u', 'origin', 'HEAD']);
      if (r2.ok) return ok({ out: r2.out });
      return fail('PUSH_FAIL', r2.err);
    }
  }
  return fail('PUSH_FAIL', p.err);
}

/** G14.113 分支清单+当前分支(欢迎页分支选择弹窗;非 git 目录 → branches 空数组)。
 *  occupied=worktree 占用清单(2026-11-10 用户裁定「已签出禁用+标记」;porcelain 实测,含主工作区) */
export async function gitBranches(root: string): Promise<{ current: string; branches: string[]; occupied?: Record<string, string> }> {
  if (!(await hasGitDir(root))) return { current: '', branches: [] };
  const r = await git(root, ['branch', '--format=%(refname:short)']);
  if (!r.ok) return { current: '', branches: [] };
  const branches = r.out.split('\n').map((l) => l.replace(/^\*\s*/, '').trim()).filter((l) => l.length > 0);
  const cur = await git(root, ['branch', '--show-current']);
  let occupied: Record<string, string> | undefined;
  // Task 9 路由单点分支:worktree 占用清单是本地 fs 面,远程工作区不适用(通道形态恒不标记——
  // 菜单全可选,发送/切换时 daemon 仍兜底实测);本地原语义零变化
  if (remoteChannelOf(root) === undefined) {
    try {
      const { listWorktreeBranches } = await import('../harness/worktree');
      occupied = listWorktreeBranches(root).occupied;
    } catch {
      // 清单失败=不标记(菜单全可选,发送/切换时 daemon 仍兜底实测)
    }
  }
  return { current: cur.ok ? cur.out.trim() : branches[0] ?? '', branches, ...(occupied !== undefined ? { occupied } : {}) };
}

/** 新建分支不切换(2026-11-10 用户裁定「欢迎页创建分支只创建」):git branch <name>——已存在由 git 拒 */
export async function createBranch(root: string, branch: string): Promise<Result<{ out: string }>> {
  if (/[^\w./-]/.test(branch) || branch.startsWith('-')) return fail('BRANCH_NAME', 'invalid branch name');
  const r = await git(root, ['branch', branch]);
  if (!r.ok) return fail('BRANCH_CREATE_FAIL', r.err);
  return ok({ out: r.out });
}

/** 拉取远程分支到本地(2026-11-13 用户裁定「分支弹窗支持 fetch 按钮,将远程分支拉到本地」):
 *  git fetch --all --prune 刷新远程跟踪引用后,对仅存在于远程的分支逐个 git branch <name> <远程引用>
 *  建本地跟踪分支(已存在跳过)——新建即出现在分支清单,选中/切换/隔离走既有语义零新增;
 *  fetched=本次新建清单(GUI 提示「拉取 N 个」),无远程/无新分支=空数组 */
export async function fetchRemoteBranches(root: string): Promise<Result<{ fetched: string[]; warning?: string }>> {
  if (!(await hasGitDir(root))) return fail('NOT_GIT', 'not a git repository');
  // 拉取失败不整单失败(2026-11-13 用户实测「拉取500」:远程不可达/凭据缺失时 git fetch 报
  // RPC failed 直接 500 太生硬):记 warning 后仍按**本地已有远程引用**建余下分支——
  // 用户上次 fetch 过的远程分支照样能拉到本地;无引用可建时 warning 原文回显
  let warning: string | undefined;
  const f = await git(root, ['fetch', '--all', '--prune']);
  if (!f.ok) {
    const firstLine = f.err.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? f.err.trim();
    warning = firstLine.slice(0, 200);
  }
  const refs = await git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes']);
  if (!refs.ok) return fail('FETCH_FAIL', refs.err);
  const remoteBranches = refs.out
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[^/]+\/.+/.test(l) && !l.endsWith('/HEAD'));
  const local = await git(root, ['branch', '--format=%(refname:short)']);
  const localSet = new Set((local.ok ? local.out : '').split('\n').map((l) => l.replace(/^\*\s*/, '').trim()));
  const created: string[] = [];
  for (const ref of remoteBranches) {
    const name = ref.slice(ref.indexOf('/') + 1);
    if (name === '' || localSet.has(name)) continue;
    const c = await git(root, ['branch', name, ref]);
    if (c.ok) created.push(name);
  }
  return ok({ fetched: created, ...(warning !== undefined ? { warning } : {}) });
}

/** G14.113 切换分支:工作区未提交改动与目标分支冲突时 git 拒绝——识别为 DIRTY_TREE(前端弹「提交并切换」确认) */
export async function checkoutBranch(root: string, branch: string, create = false): Promise<Result<{ out: string }>> {
  if (/[^\w./-]/.test(branch) || branch.startsWith('-')) return fail('BRANCH_NAME', 'invalid branch name');
  // create=新建并切换(欢迎页分支弹窗筛选行「+」,2026-11-09 用户裁定);已存在同名由 git 拒(错误回显)
  const r = await git(root, create ? ['checkout', '-b', branch] : ['checkout', branch]);
  if (!r.ok) return fail(isDirtyTreeError(r.err) ? 'DIRTY_TREE' : 'CHECKOUT_FAIL', r.err);
  return ok({ out: r.out });
}

/** numstat 汇总(文件数+±行数;'-'=binary 计件不计行)——branchDiffStat 单消费,解析口径与
 *  listChanges 的逐行 regex 一致 */
function numstatTotals(out: string): { files: number; added: number; deleted: number } {
  let files = 0;
  let added = 0;
  let deleted = 0;
  for (const line of out.split('\n')) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line.trim());
    if (m === null) continue;
    files += 1;
    if (m[1] !== '-') added += Number(m[1]);
    if (m[2] !== '-') deleted += Number(m[2]);
  }
  return { files, added, deleted };
}

/** untracked 文件行数(脏面 ± 用):512KB 封顶按字节 \n 计(不再整文件 utf8 解码——大未跟踪
 *  文件曾是代价面拉取的隐形大头);超限计件不计行(确认面够用,审查页仍走 listChanges 全量) */
const UNTRACKED_LINES_CAP = 512 * 1024;
/** untracked 文件行数(Task 9 路由单点分支):本地 statSync 前验帽原语义;远程 sftpStat 分型+整量
 *  sftpRead 后**读后验帽**(T8「统一读后验帽」同构——通道 sftpStat 无 size 前验面,超帽计件不计行);
 *  字节 \n 计数式与本地逐行同。 */
async function untrackedLineCount(root: string, rel: string): Promise<number> {
  const ch = remoteChannelOf(root);
  if (ch === undefined) {
    try {
      const abs = path.join(root, rel);
      const s = fs.statSync(abs);
      if (!s.isFile() || s.size > UNTRACKED_LINES_CAP) return 0;
      const buf = fs.readFileSync(abs);
      let n = 0;
      for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n += 1;
      return buf.length > 0 && buf[buf.length - 1] !== 10 ? n + 1 : n;
    } catch {
      return 0;
    }
  }
  try {
    const abs = remoteJoin(remoteRootPathStrict(root), rel);
    const st = await ch.sftpStat(abs);
    if (st === null || st.isDirectory) return 0;
    const buf = await ch.sftpRead(abs);
    if (buf.length > UNTRACKED_LINES_CAP) return 0;
    let n = 0;
    for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n += 1;
    return buf.length > 0 && buf[buf.length - 1] !== 10 ? n + 1 : n;
  } catch {
    return 0;
  }
}

/** 切换代价面(2026-11-10 用户裁定「切换分支弹确认,说明代价」):当前 tip → 目标 tip 的
 *  numstat 汇总(切换=工作区将被更新的文件量)+ 未提交改动数(dirty)。missing=true=目标分支
 *  不存在(新建分支确认不示数);非 git 目录 NOT_GIT(GUI 据此隐藏数字面) */
/** 2026-11-16 用户实测「加载diff非常慢」根修:原先整走 listChanges(4 git 串行+untracked 逐文件
 *  utf8 全文解码),分支 numstat 再串行叠尾——分叉大的分支对(本仓 dev1↔main 2104 文件实测
 *  6.7s)确认框空转半分钟观感。代价面只要三个数:status 脏清单/HEAD numstat 脏±/分支 numstat
 *  切换±三读并发,墙钟=最慢单读;目录行(?? dir/)不计(2026-11-13 审查页同口径) */
export async function branchDiffStat(root: string, branch: string): Promise<Result<{ files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean }>> {
  if (!(await hasGitDir(root))) return fail('NOT_GIT', 'not a git repository');
  if (/[^\w./-]/.test(branch) || branch.startsWith('-')) return fail('BRANCH_NAME', 'invalid branch name');
  const [st, headNum, branchNum] = await Promise.all([
    git(root, ['status', '--porcelain=v1']),
    git(root, ['diff', '--numstat', 'HEAD']),
    git(root, ['diff', '--numstat', 'HEAD', branch]),
  ]);
  // 脏面代价(2026-11-10 用户裁定「提交并切换弹窗示 ±数量」):tracked ±=HEAD numstat 全量汇总;
  // untracked 计件+行数(封顶);目录行不计
  let dirty = 0;
  let dirtyAdded = 0;
  let dirtyDeleted = 0;
  const headTotals = numstatTotals(headNum.ok ? headNum.out : '');
  dirtyAdded += headTotals.added;
  dirtyDeleted += headTotals.deleted;
  if (st.ok) {
    for (const line of st.out.split('\n')) {
      if (line.trim() === '') continue;
      const raw = line.slice(3).trim().replace(/^"|"$/g, '').replaceAll('\\', '/');
      if (raw === '' || (line.startsWith('??') && raw.endsWith('/'))) continue;
      dirty += 1;
      if (line.startsWith('??')) dirtyAdded += await untrackedLineCount(root, raw);
    }
  }
  if (!branchNum.ok) return ok({ files: 0, added: 0, deleted: 0, dirty, dirtyAdded, dirtyDeleted, missing: true }); // 分支不存在(新建面):确认不示数
  const totals = numstatTotals(branchNum.out);
  return ok({ files: totals.files, added: totals.added, deleted: totals.deleted, dirty, dirtyAdded, dirtyDeleted, missing: false });
}

/** git 切换被未提交改动阻断的报错特征(本地改动会被覆盖/请先提交或贮藏) */
function isDirtyTreeError(err: string): boolean {
  return /would be overwritten|commit your changes or stash|Please move or remove them/i.test(err);
}

/** 提交全部未提交改动后切换(2026-11-09 用户裁定「提交并切换」):add -A + commit(无改动可提交时跳过)→ checkout */
export async function commitAndCheckout(root: string, branch: string, create: boolean, message: string): Promise<Result<{ out: string }>> {
  const st = await git(root, ['status', '--porcelain']);
  if (st.ok && st.out.trim() !== '') {
    const c = await commitChanges(root, message);
    if (!c.ok) return c;
  }
  return checkoutBranch(root, branch, create);
}

/** G14.100 撤销变动：restore 回 HEAD（tracked）；本轮新建（HEAD 无此文件）→ 删除。
 *  多轮未提交链下 restore 回最近提交(上一状态语义近似,对齐 Codex) */
export async function restoreChange(root: string, relPath: string): Promise<Result<{ out: string }>> {
  // Task 9 路由判定单点:远程 → 通道镜像(cat-file/checkout 经 git() 落通道;新建件删除 sftpUnlink)
  const ch = remoteChannelOf(root);
  if (ch !== undefined) {
    const rbase = remoteRootPathStrict(root);
    const abs = remoteJoin(rbase, relPath);
    if (!remoteWithin(rbase, abs)) return fail('CHANGES_PATH', 'path outside workspace');
    const rel = relPath.replaceAll('\\', '/');
    const head = await git(root, ['cat-file', '-e', `HEAD:${rel}`]);
    if (head.ok) {
      const r = await git(root, ['checkout', 'HEAD', '--', rel]);
      if (!r.ok) return fail('RESTORE_FAIL', r.err);
      return ok({ out: `restored ${relPath}` });
    }
    // HEAD 无 → 本轮新建:删除(远端 POSIX 面)
    try {
      await ch.sftpUnlink(abs);
    } catch (e) {
      return fail('RESTORE_FAIL', e instanceof Error ? e.message : String(e));
    }
    return ok({ out: `removed ${relPath}` });
  }
  const abs = path.resolve(root, relPath);
  if (!abs.startsWith(path.resolve(root))) return fail('CHANGES_PATH', 'path outside workspace');
  const head = await git(root, ['cat-file', '-e', `HEAD:${relPath.replaceAll(path.sep, '/')}`]);
  if (head.ok) {
    const r = await git(root, ['checkout', 'HEAD', '--', relPath]);
    if (!r.ok) return fail('RESTORE_FAIL', r.err);
    return ok({ out: `restored ${relPath}` });
  }
  // HEAD 无 → 本轮新建:删除
  try {
    fs.rmSync(abs, { force: true });
  } catch (e) {
    return fail('RESTORE_FAIL', e instanceof Error ? e.message : String(e));
  }
  return ok({ out: `removed ${relPath}` });
}

/** 两份变动清单的路径级差集（B 相对 A 的本轮增量）：B 中路径不在 A，或行数/状态变化。
 *  untracked 文件 numstat 不覆盖——newLines(内容行数)参与比较，轮间再改可辨 */
export function diffChangeSets(base: ChangeFile[], now: ChangeFile[]): ChangeFile[] {
  const baseMap = new Map(base.map((f) => [f.path, f]));
  return now.filter((f) => {
    if (f.path.endsWith('/')) return false; // 2026-11-13 用户裁定「文件夹的变更要计入 diff?不要吧」:untracked 目录项(porcelain '?? dir/')不入轮末增量
    const b = baseMap.get(f.path);
    if (b === undefined) return true;
    return b.added !== f.added || b.deleted !== f.deleted || b.status !== f.status || b.newLines !== f.newLines;
  });
}

/** G14.124 git 忽略集(status --ignored=matching 的 '!!' 行;目录项带尾斜杠):索引/@ 面板滤除。
 *  非 git 目录/命令失败静默空集(索引降级可用) */
async function gitIgnoredSet(root: string): Promise<Set<string>> {
  if (!(await hasGitDir(root))) return new Set();
  const r = await git(root, ['status', '--porcelain=v1', '--ignored=matching']);
  if (!r.ok) return new Set();
  const out = new Set<string>();
  for (const line of r.out.split('\n')) {
    if (!line.startsWith('!! ')) continue;
    const p = line.slice(3).trim().replace(/^"|"$/g, '').replaceAll('\\', '/');
    if (p !== '') out.add(p);
  }
  return out;
}

/** G14.121 工作区文件索引(@ 文件面板数据源,Chat 与欢迎页共用):BFS 限深限数、跳噪声目录与
 *  git 忽略文件(G14.124),stat mtime 倒序——最近改动优先;cap 600 控响应体。返回 posix 相对
 *  路径(展示/子序列匹配)。非目录/IO 异常静默空表(面板降级可用)。
 *  目录引用面(@面板可滤出文件夹/拖目录引用):dirs 独立数组带尾斜杠标记(与 mtime 文件序
 *  分离,面板目录排前),cap 300;跳噪/忽略口径与文件同。 */
const WS_INDEX_SKIP = new Set([
  'node_modules', '.git', 'dist', 'dist-gui', 'build', 'target', 'out', '.next',
  '.idea', '.vscode', '__pycache__', '.sunshinex',
  '.pnpm-store', '.cache', 'coverage', '.zcode', 'tmp', 'temp',
]);
export async function workspaceFiles(root: string): Promise<{ files: Array<{ path: string; mtime: number }>; dirs: string[] }> {
  // Task 9 路由判定单点:远程 → sftpReaddir 递归镜像(简报裁定「workspaceFiles → sftpReaddir 递归,
  // 对齐本地输出形状」)
  const ch = remoteChannelOf(root);
  if (ch !== undefined) return workspaceFilesRemote(ch, root);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return { files: [], dirs: [] };
  const ign = await gitIgnoredSet(root);
  const cap = { n: 600 };
  const dcap = { n: 300 };
  const out: Array<{ path: string; mtime: number }> = [];
  const dirs: string[] = [];
  /** rel 或其任一祖先目录命中忽略集 */
  const ignoredRel = (rel: string): boolean => {
    let acc = '';
    for (const seg of rel.split('/')) {
      acc = acc === '' ? seg : `${acc}/${seg}`;
      if (ign.has(acc) || ign.has(`${acc}/`)) return true;
    }
    return false;
  };
  const walk = (rel: string, depth: number): void => {
    // 目录遍历只受自身 cap/深度约束:文件 cap 满额仅停记账不停走——否则大仓 DFS 前段文件
    // 耗尽配额,后段目录(src/tui 等)整块缺席,@面板滤目录残缺
    if (depth > 4 || dcap.n <= 0) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(rel === '' ? root : path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const rel2 = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (WS_INDEX_SKIP.has(e.name) || ignoredRel(rel2) || dcap.n <= 0) continue;
        dirs.push(`${rel2}/`);
        dcap.n -= 1;
        walk(rel2, depth + 1);
        continue;
      }
      if (!e.isFile() || ignoredRel(rel2) || cap.n <= 0) continue;
      let mtime = 0;
      try {
        mtime = fs.statSync(path.join(root, rel2)).mtimeMs;
      } catch {
        /* 竞态亡文件:跳过 */
      }
      out.push({ path: rel2, mtime });
      cap.n -= 1;
    }
  };
  walk('', 0);
  out.sort((x, y) => y.mtime - x.mtime);
  return { files: out, dirs };
}

/** workspaceFiles 远程镜像(Task 9 路由单点分支,简报「sftpReaddir 递归,对齐本地输出形状」):
 *  深度(≤4)/双 cap(文件 600/目录 300)/WS_INDEX_SKIP 同表/git 忽略集同源(gitIgnoredSet 经 git()
 *  单点自动落通道)/目录尾斜杠清单/文件形状 {path,mtime} 与本地逐字段同;文件走「目录先记账不停走」
 *  同款(cap 满额目录仍完整)。差异裁定:通道 sftpStat 无 mtime(T3「stat 面只答在不在」)——mtime
 *  记 0,排序退化为遍历序——await 逐目录递归即 DFS 先序,与本地 DFS 序一致(@ 面板可用,近改优先
 *  降级;待通道面扩 mtime 再补)。 */
async function workspaceFilesRemote(ch: RemoteChannel, root: string): Promise<{ files: Array<{ path: string; mtime: number }>; dirs: string[] }> {
  const base = remoteRootPathStrict(root);
  let rootSt: { isDirectory: boolean } | null = null;
  try {
    rootSt = await ch.sftpStat(base);
  } catch {
    rootSt = null;
  }
  if (rootSt === null || !rootSt.isDirectory) return { files: [], dirs: [] };
  const ign = await gitIgnoredSet(root);
  const cap = { n: 600 };
  const dcap = { n: 300 };
  const out: Array<{ path: string; mtime: number }> = [];
  const dirs: string[] = [];
  /** rel 或其任一祖先目录命中忽略集(与本地同式) */
  const ignoredRel = (rel: string): boolean => {
    let acc = '';
    for (const seg of rel.split('/')) {
      acc = acc === '' ? seg : `${acc}/${seg}`;
      if (ign.has(acc) || ign.has(`${acc}/`)) return true;
    }
    return false;
  };
  const walk = async (rel: string, depth: number): Promise<void> => {
    if (depth > 4 || dcap.n <= 0) return;
    let names: string[];
    try {
      names = await ch.sftpReaddir(rel === '' ? base : remoteJoin(base, rel));
    } catch {
      return; // 单层列举失败(权限面/竞态删除):跳过该层(本地 catch 同语义)
    }
    for (const name of names) {
      const rel2 = rel === '' ? name : `${rel}/${name}`;
      let s: { isDirectory: boolean } | null = null;
      try {
        s = await ch.sftpStat(remoteJoin(base, rel2));
      } catch {
        s = null; // 竞态亡条目:跳过
      }
      if (s === null) continue;
      if (s.isDirectory) {
        if (WS_INDEX_SKIP.has(name) || ignoredRel(rel2) || dcap.n <= 0) continue;
        dirs.push(`${rel2}/`);
        dcap.n -= 1;
        await walk(rel2, depth + 1);
        continue;
      }
      if (ignoredRel(rel2) || cap.n <= 0) continue;
      out.push({ path: rel2, mtime: 0 }); // 通道面无 mtime——记 0(见函数头注裁定)
      cap.n -= 1;
    }
  };
  await walk('', 0);
  out.sort((x, y) => y.mtime - x.mtime); // 全 0 稳定排序=DFS 先序遍历序(见头注裁定)
  return { files: out, dirs };
}
