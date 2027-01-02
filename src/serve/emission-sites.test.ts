import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * P2 守卫（位点只减不增）：daemon 固定提示发射位点 allowlist——spec 2026-12-26 §6.3 的可机检
 * 形态（「新固定提示无 sidecar 即失败」）。三族扫描（非测试文件）：
 * ①事件构造位点（src/serve + src/harness）：`{ type: 'notice'` / `{ type: 'error'` 对象字面量
 *   （平衡花括号取对象体，跨行对象与条件展开都取全）——体含 `i18n` = 已迁 sidecar，不含 = 未迁位点；
 * ②session-commands 捕获闭包族：runCommandBody 内直文 `notice(...)` 调用（结果捕获闭包；
 *   noticeUser 铸造单点内的 `notice(n.text…)` 委托管件是迁移终点常驻，不算位点）；
 * ③harness 私有 emit 族（src/harness）：reactor 式管件 `.emit('notice'|'error', ...)` 调用
 *   （平衡圆括号取实参体）——体含 `i18n` = 已迁 sidecar rider（如 error.context.overflow 随行），
 *   不含 = 未迁位点。
 * ④daemon 回执中文绊线（src/serve，D144/D145 守卫面）：`io.send(...)` / `throw new Error(...)` 调用体
 *   （平衡圆括号取实参体）含 CJK 字符 = 中文回执位点。msg() 词库键化后调用点零字面量 CJK；
 *   动态透传（err.message 等）无字面 CJK 天然不入射程。存量面已全清（D144 六处+D145 余族 50 位点，
 *   2027-01-02 两批收编）——allowlist 归零，本族绊线在岗（新入字面 CJK 即红）。
 * 边界披露：src/tui 泵面为 TUI 自产 face——发射时即词库双语，非 daemon sidecar 契约面，
 * 不入扫描（本守卫只钉 daemon 发射位）。
 * allowlist 与实测**双向相等**：迁移减位点须同步缩表（表内条目在扫描中消失=忘缩表，红），
 * 新增未迁位点=回退即红——只减不增两侧都机检。
 * 标识符选型：**文件级计数**（相对路径 → 未迁位点数），不用行号——行号随无关编辑翻动，
 * 文件级计数对增删/迁移位点敏感、对格式化与移动零敏感。已知盲区：同文件一迁一增同拍抵消
 * （计数不变），守卫是绊线非证明，该面归评审兜底。
 * 实测依据（2026-12-26 P2 Task 6 摸底 grep；2026-12-27 P4a Task 1 /compact 四件套、Task 2 /plan
 * 七键与 Task 4 skills-rm/archive/status/interrupted 回执族迁移后缩表）：事件构造位点共 11
 * （notice 10 + error 1），未迁 2（session-wake.ts 唤醒落链、session.ts run 收束 error）；捕获闭包
 * 直文 1（P2 摸底 19 经 P4a /compact 运行态+完成回执两 notice(、Task 2 /plan 回执五 notice( 与
 * Task 4 /status 三分支+archive 八 notice(+skills-rm 三 notice( 改 noticeUser 铸造缩减；
 * noticeUser 管件 1 处除外，余 /context 整块 1 位点）；harness emit 族共 2（reactor.ts :554 上下文
 * 超限已迁 sidecar rider 不计、:581 模型失败动态 errMsg 计 1）。
 */

/** 仓库根锚（测试经 dist 运行：dist/serve 上两级=仓根；源态直跑兜底单级） */
function repoRoot(): string {
  const candidates = [path.join(__dirname, '..', '..'), path.join(__dirname, '..')];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'src', 'serve', 'session.ts'))) return c;
  }
  return candidates[0]!;
}

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.d.ts')) out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}

/** 平衡花括号取对象体；2000 字符内取不全=保守按 400 字符窗判（未迁方向误报可见，不静默放过） */
function objectSlice(text: string, openIdx: number): string {
  let depth = 0;
  for (let i = openIdx; i < text.length && i - openIdx < 2000; i++) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(openIdx, i + 1);
    }
  }
  return text.slice(openIdx, openIdx + 400);
}

/** 平衡圆括号取调用实参体（emit 族 i18n rider 判定窗）；窗口策略同 objectSlice */
function parenSlice(text: string, openIdx: number): string {
  let depth = 0;
  for (let i = openIdx; i < text.length && i - openIdx < 2000; i++) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(openIdx, i + 1);
    }
  }
  return text.slice(openIdx, openIdx + 400);
}

type EmissionSite = { file: string; line: number; kind: 'notice' | 'error'; migrated: boolean };

function scanEventSites(root: string): EmissionSite[] {
  const sites: EmissionSite[] = [];
  for (const dir of ['src/serve', 'src/harness']) {
    for (const file of listSourceFiles(path.join(root, dir))) {
      const text = fs.readFileSync(file, 'utf8');
      const rel = path.relative(root, file).split(path.sep).join('/');
      const re = /\{\s*type: '(notice|error)'/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        sites.push({
          file: rel,
          line: text.slice(0, m.index).split('\n').length,
          kind: m[1] as 'notice' | 'error',
          migrated: objectSlice(text, m.index).includes('i18n'),
        });
      }
    }
  }
  return sites;
}

/** 捕获闭包族：直文 notice( 调用（word/点号前缀天然不命中 noticeUser( 等长名） */
function scanCaptureSites(root: string): { file: string; line: number }[] {
  const file = path.join(root, 'src', 'serve', 'session-commands.ts');
  const text = fs.readFileSync(file, 'utf8');
  const rel = path.relative(root, file).split(path.sep).join('/');
  const sites: { file: string; line: number }[] = [];
  const re = /(?<![\w$.])notice\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (text.slice(m.index + m[0].length).trimStart().startsWith('n.text')) continue; // 铸造单点委托管件
    sites.push({ file: rel, line: text.slice(0, m.index).split('\n').length });
  }
  return sites;
}

/** 第三族：harness 私有 emit 管件位点 `.emit('notice'|'error', ...)`（reactor announce/emit 形态，
 *  对象字面量扫描不可见）：实参体含 `i18n` = 已迁 sidecar rider，不含 = 未迁位点 */
function scanEmitSites(root: string): EmissionSite[] {
  const sites: EmissionSite[] = [];
  for (const file of listSourceFiles(path.join(root, 'src', 'harness'))) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(root, file).split(path.sep).join('/');
    const re = /\.emit\(\s*'(notice|error)'/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      sites.push({
        file: rel,
        line: text.slice(0, m.index).split('\n').length,
        kind: m[1] as 'notice' | 'error',
        migrated: parenSlice(text, m.index).includes('i18n'),
      });
    }
  }
  return sites;
}

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;

/** 第四族：daemon 回执/异常出站文案中文绊线（D144/D145 守卫面）——`io.send(` / `Promise.reject(` /
 *  Error 构造器（`new \w*Error(`，含 throw/回调 no()/return 各形态与 NodeEnvError 等子类）调用体
 *  （平衡圆括号取实参体）含 CJK 字符即位点。词库键化（msg()/userNotice）后调用点零字面 CJK；
 *  动态透传与英文/结构化载荷天然不入射程。注释不在实参体内（调用实参窗），零注释误报。
 *  Promise.reject 形态随 D145 续轮二入锚（async 契约面的 reject 出站与 throw 同为用户可见回执）；
 *  构造器通配随 D145 余批入锚（包装形态 no(new Error(...))/throw new NodeEnvError(...)/
 *  return new Error(...) 同为出站回执，仅钉 throw 直文形态漏全族）。已知边界：stage('err',直文) 与
 *  entry.error 直文赋值不入本锚射程（收编面经 userNotice 铸造，机制面随 deployer 先例）。 */
function scanReplyCjkSites(root: string): { file: string; line: number; kind: 'send' | 'throw' | 'reject' }[] {
  const sites: { file: string; line: number; kind: 'send' | 'throw' | 'reject' }[] = [];
  for (const file of listSourceFiles(path.join(root, 'src', 'serve'))) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(root, file).split(path.sep).join('/');
    const re = /io\.send\(|Promise\.reject\(|new \w*Error\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const body = parenSlice(text, m.index + m[0].length - 1);
      if (CJK_RE.test(body)) {
        sites.push({ file: rel, line: text.slice(0, m.index).split('\n').length, kind: m[0].startsWith('io.send') ? 'send' : m[0].startsWith('Promise.reject') ? 'reject' : 'throw' });
      }
    }
  }
  return sites;
}

function tally(sites: { file: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of sites) out[s.file] = (out[s.file] ?? 0) + 1;
  return out;
}

/** 双向相等断言：多=新未迁位点（红），少=迁移后忘缩表（红）——表只允许随迁移缩小 */
function assertOnlyShrinks(measured: Record<string, number>, allowlist: Record<string, number>, family: string): void {
  const keys = [...new Set([...Object.keys(measured), ...Object.keys(allowlist)])].sort();
  const diffs = keys
    .map((k) => ({ k, measured: measured[k] ?? 0, allowed: allowlist[k] ?? 0 }))
    .filter((d) => d.measured !== d.allowed);
  assert.equal(
    diffs.length,
    0,
    [
      `${family}位点 allowlist 失衡（双向相等=只减不增）：`,
      ...diffs.map((d) => `  ${d.k}: allowlist=${d.allowed} 实测=${d.measured}`),
      `  实测${family}未迁位点全列：${JSON.stringify(measured)}`,
    ].join('\n'),
  );
}

/** 实测摸底 allowlist（2026-12-26 Task 6）：迁移位点即删键/下调，只减不增
 *  （merge dev1 补迁后刷新：/init /goal /scheduler /agent-team /swarm 与 goal 终态回执已铸 noticeUser sidecar；
 *   新增条目仅动态正文/结构化标记帧：goalIteration 标记 notice、ACP 协议动态正文） */
const ALLOW_EVENT_SITES: Readonly<Record<string, number>> = {
  'src/serve/session-wake.ts': 1, // pumpWakeNoticeOn 唤醒落链 notice（P4 批面迁移）
  'src/serve/session.ts': 1, // run 收束 error 事件（动态正文透传）
  'src/serve/session-goal.ts': 1, // goalIteration 标记帧（text 空，结构化载荷非文案；goal 域运行块出叶随迁）
  'src/harness/external-agents/acp/session.ts': 1, // ACP worktree-kept 动态路径正文透传（kept 串来自 settle 回调）
  'src/harness/external-agents/acp/updates.ts': 3, // ACP plan 更新动态正文（planText/content 来自外部智能体）。注：acp.elicitation.completed 与 acp.session.exited 两模板已铸 sidecar（dev1 合并补迁）
};
const ALLOW_CAPTURE_SITES: Readonly<Record<string, number>> = {
  'src/serve/session-commands.ts': 1, // /context 整块回执直文捕获（无词库键，显示面落英文原文；其余全部已迁 noticeUser 铸造——/compact 两位点 Task 1、/plan 五位点 Task 2、/status 三分支+archive 八位点+skills-rm 三位点+群/删除族 Task 4）
};
const ALLOW_EMIT_SITES: Readonly<Record<string, number>> = {
  'src/harness/reactor.ts': 1, // 模型失败动态 errMsg error（动态正文透传；同文件 :554 上下文超限已迁 sidecar rider 不入表）
};
/** D145 存量面 allowlist（2027-01-02 续轮二收编后归零）：D144 登记面六处+D145 余族 50 位点
 *  （remote/workspace/channels 域 11 文件）已全数词库键化——本族 P5 终态达成，表留空壳
 *  （新入 CJK 字面量即红=绊线在岗；表内条目在扫描中消失=忘缩表的红向亦由空表天然承载） */
const ALLOW_REPLY_CJK_SITES: Readonly<Record<string, number>> = {};

test('事件构造位点（type: notice/error）：未迁位点 allowlist 双向相等，只减不增', () => {
  const events = scanEventSites(repoRoot());
  assert.ok(events.length > 0, '扫描面非空（位点全清零属 P5 终态，届时本断言随锚退役）');
  assertOnlyShrinks(tally(events.filter((s) => !s.migrated)), { ...ALLOW_EVENT_SITES }, '事件构造');
});

test('session-commands 捕获闭包族：直文 notice( 位点 allowlist 双向相等，只减不增', () => {
  assertOnlyShrinks(tally(scanCaptureSites(repoRoot())), { ...ALLOW_CAPTURE_SITES }, '捕获闭包');
});

test('harness 私有 emit 族（this.emit notice/error）：未迁位点 allowlist 双向相等，只减不增', () => {
  const emits = scanEmitSites(repoRoot());
  assert.ok(emits.length > 0, '扫描面非空（位点全清零属 P5 终态，届时本断言随锚退役）');
  assertOnlyShrinks(tally(emits.filter((s) => !s.migrated)), { ...ALLOW_EMIT_SITES }, 'harness emit');
});

test('daemon 回执中文绊线（io.send/throw 体含 CJK）：allowlist 双向相等，只减不增', () => {
  const sites = scanReplyCjkSites(repoRoot());
  assertOnlyShrinks(tally(sites), { ...ALLOW_REPLY_CJK_SITES }, '回执中文');
});
