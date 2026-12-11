import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { UNIFIED_ID_RE } from '../ids';
import {
  SessionJournal,
  forkIncludeCut,
  listAnchors,
  listSessions,
  markSessionArchived,
  newSessionId,
  parseJournalFile,
  purgeSession,
  readSessionMeta,
  reduceJournal,
  sessionsDir,
  writeSessionMeta,
  type JournalEvent,
} from '../session/journal';
type ParsedJournal = ReturnType<typeof parseJournalFile>;

const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-jr-'));

test('newSessionId：统一 id sess_<uuid>，50 次无重复(2026-12-08 前缀_UUIDv4 裁定,旧 UTC stamp 方言退役)', () => {
  const id = newSessionId();
  assert.match(id, UNIFIED_ID_RE);
  assert.ok(id.startsWith('sess_'));
  const seen = new Set<string>();
  for (let i = 0; i < 50; i++) seen.add(newSessionId());
  assert.equal(seen.size, 50);
});

test('空会话零落盘：未建档 log 丢弃、目录不创建', () => {
  const dataDir = tmp();
  const j = new SessionJournal(dataDir);
  j.log({ t: 'user', text: '早于建档应丢弃' });
  assert.equal(j.currentId, undefined);
  assert.equal(fs.existsSync(sessionsDir(dataDir)), false, '空会话零文件');
});

test('建档即落盘：header 立即写盘；事件逐条 append（规格 2026-09-22 D1/D3）', () => {
  const dataDir = tmp();
  const j = new SessionJournal(dataDir);
  j.start();
  const id = j.currentId!;
  const file = path.join(sessionsDir(dataDir), id + '.jsonl');
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 1, 'header 先于任何事件在盘');
  assert.equal(listSessions(dataDir)[0]!.id, id, '建档即唯一会话档');
  j.log({ t: 'user', text: '你好' });
  j.log({ t: 'model', tier: 'large' });
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as JournalEvent);
  assert.equal(lines.length, 3, 'header + 2 事件逐行在盘（无缓冲）');
  assert.equal(lines[0].t, 'header');
  assert.deepEqual(lines.slice(1), [{ t: 'user', text: '你好' }, { t: 'model', tier: 'large' }]);
  const { events } = parseJournalFile(file);
  assert.equal(events[0].t, 'header');
});

test('rotate：旧档不动、新档 header 立即写盘', () => {
  const dataDir = tmp();
  const j = new SessionJournal(dataDir);
  j.start();
  const oldId = j.currentId!;
  j.log({ t: 'user', text: '旧会话输入' });
  const newId = newSessionId();
  assert.notEqual(newId, oldId);
  j.rotate(newId);
  assert.equal(j.currentId, newId);
  j.log({ t: 'user', text: '新会话输入' });
  const oldLines = fs.readFileSync(path.join(sessionsDir(dataDir), oldId + '.jsonl'), 'utf8').trim().split('\n');
  assert.equal(oldLines.length, 2, '旧档 header+事件不动');
  const newLines = fs.readFileSync(path.join(sessionsDir(dataDir), newId + '.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as JournalEvent);
  assert.equal(newLines.length, 2, '新档 header+事件');
  assert.equal(newLines[0].t, 'header');
  fs.utimesSync(path.join(sessionsDir(dataDir), oldId + '.jsonl'), new Date(1_000_000_000), new Date(1_000_000_000)); // 钉旧档为过去：消除同毫秒并列的排序不确定（先例见 session.journal.test.ts）
  assert.equal(listSessions(dataDir)[0]!.id, newId, '轮转会话为最新档');
});

test('attach 续挂：换 id 后续事件追加至既有文件', () => {
  const dataDir = tmp();
  const id = newSessionId();
  const a = new SessionJournal(dataDir);
  a.start();
  const firstId = a.currentId!;
  a.rotate(id);
  a.log({ t: 'user', text: '第一段' });
  const b = new SessionJournal(dataDir);
  b.attach(id);
  fs.utimesSync(path.join(sessionsDir(dataDir), firstId + '.jsonl'), new Date(1_000_000_000), new Date(1_000_000_000)); // 钉首档为过去：消除同毫秒并列的排序不确定（先例见 session.journal.test.ts）
  assert.equal(listSessions(dataDir)[0]!.id, id, 'attach 目标档为最新档');
  b.log({ t: 'user', text: '第二段' });
  const lines = fs.readFileSync(path.join(sessionsDir(dataDir), id + '.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.filter((l) => (JSON.parse(l) as JournalEvent).t === 'header').length, 1, 'header 不重复');
  assert.equal(lines.length, 3, 'header + 2 事件');
});

test('seal：清单非空尾追 snapshots 事件、空清单零事件（规格 D2）', () => {
  const dataDir = tmp();
  const j = new SessionJournal(dataDir);
  j.start();
  const id = j.currentId!;
  const file = path.join(sessionsDir(dataDir), id + '.jsonl');
  j.seal([]);
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 1, '空清单零事件');
  j.seal([{ path: 'src/a.ts', hash: 'h1' }]);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as JournalEvent);
  assert.deepEqual(lines[1], { t: 'snapshots', files: [{ path: 'src/a.ts', hash: 'h1' }] });
});

test('listSessions 旁车 meta（G14.17）：title/统计透出、坏值容错、createdAt 取 header；旁车不入档列表', () => {
  const dataDir = tmp();
  const j = new SessionJournal(dataDir);
  j.start();
  j.log({ t: 'user', text: '首条输入' });
  const id = j.currentId!;
  // 无旁车:仅 firstUser 摘要,title/统计缺席
  let rows = listSessions(dataDir);
  assert.equal(rows.length, 1, 'meta.json 不入档列表');
  assert.equal(rows[0]!.firstUser, '首条输入');
  assert.equal(rows[0]!.title, undefined);
  // 写 meta(标题+累计统计):listSessions 全量透出;createdAt 取 header(旁车不另存创建时刻)
  writeSessionMeta(dataDir, id, { title: '自定义名', scheduled: true, runs: 1, tokens: 1200, cacheTokens: 800, ctxUsed: 42_000, ctxWindow: 200_000, model: 'glm-5.3-flash', effort: 'medium', root: 'D:\\proj\\.git\\sunshinex\\worktrees\\wt-x' });
  rows = listSessions(dataDir);
  const row = rows[0]!;
  assert.equal(row.root, 'D:\\proj\\.git\\sunshinex\\worktrees\\wt-x', 'root 字符串键透出(读侧漏列=树会话重启回主分支真根因)');
  assert.equal(row.title, '自定义名');
  assert.equal(row.scheduled, true, 'scheduled 布尔键透出(侧栏会话行定时任务标)');
  assert.equal(row.firstUser, '首条输入', '摘要原样保留');
  assert.equal(row.runs, 1);
  assert.equal(row.tokens, 1200);
  assert.equal(row.cacheTokens, 800);
  assert.equal(row.ctxUsed, 42_000);
  assert.equal(row.ctxWindow, 200_000);
  assert.equal(row.model, 'glm-5.3-flash');
  assert.equal(row.effort, 'medium');
  assert.equal(typeof row.createdAt, 'string', 'header createdAt 兜底');
  // 读改写合并:第二笔只带统计,标题保留(调用面读旧值算累计——这里模拟 runs +1)
  const prev = readSessionMeta(dataDir, id);
  writeSessionMeta(dataDir, id, { runs: (prev.runs ?? 0) + 1, tokens: (prev.tokens ?? 0) + 300 });
  const merged = readSessionMeta(dataDir, id);
  assert.equal(merged.title, '自定义名', '合并不丢标题');
  assert.equal(merged.runs, 2);
  assert.equal(merged.tokens, 1500);
  assert.equal(listSessions(dataDir)[0]!.runs, 2);
  // 坏旁车(坏 JSON):静默降级全空,但 header createdAt 兜底不受扰
  fs.writeFileSync(path.join(sessionsDir(dataDir), id + '.meta.json'), '{oops', 'utf8');
  const degraded = listSessions(dataDir)[0]!;
  assert.equal(degraded.title, undefined);
  assert.equal(degraded.runs, undefined);
  assert.equal(typeof degraded.createdAt, 'string', '坏旁车不影响 header createdAt 兜底');
  // 空白 title/非法值类型:该键弃置不回流
  writeSessionMeta(dataDir, id, { title: '   ', runs: Number.NaN });
  const cleaned = readSessionMeta(dataDir, id);
  assert.equal(cleaned.title, undefined);
  assert.equal(cleaned.runs, undefined);
  // side 标记:列表全滤除(G14.29 辅助会话)
  writeSessionMeta(dataDir, id, { side: true });
  assert.equal(listSessions(dataDir).length, 0);
  writeSessionMeta(dataDir, id, { side: false });
  assert.equal(listSessions(dataDir).length, 1);
});

test('sidecar meta 携带 kind/charterRev 读写往返；缺省缺席不落键', () => {
  const dataDir = tmp();
  const jid = newSessionId();
  const otherJid = newSessionId();
  writeSessionMeta(dataDir, jid, { kind: 'sunx', charterRev: 2, title: '构建管家' });
  const m = readSessionMeta(dataDir, jid);
  assert.equal(m.kind, 'sunx');
  assert.equal(m.charterRev, 2);
  // 旧档/普通会话：无 kind 键（缺席=standard，不落档）
  writeSessionMeta(dataDir, otherJid, { title: '普通会话' });
  assert.equal(readSessionMeta(dataDir, otherJid).kind, undefined);
  const raw = JSON.parse(fs.readFileSync(path.join(sessionsDir(dataDir), otherJid + '.meta.json'), 'utf8')) as Record<string, unknown>;
  assert.equal('kind' in raw, false, '普通会话不落 kind 键');
});

test('逐事件追加零越界写：仅本档追加，旧档与其余文件零触碰（规格 D4）', () => {
  const dataDir = tmp();
  const j = new SessionJournal(dataDir);
  j.start();
  j.log({ t: 'user', text: '旧档输入' });
  const oldId = j.currentId!;
  j.rotate(newSessionId());
  const id = j.currentId!;
  // 钉旧档 mtime 为过去（评审 Minor M-1：消除同毫秒写入假绿），追加期间任何越界写都会抬高它
  for (const m of listSessions(dataDir)) {
    if (m.id !== id) fs.utimesSync(m.file, new Date(1_000_000_000), new Date(1_000_000_000));
  }
  const beforeTop = fs.readdirSync(dataDir).sort();
  for (let i = 0; i < 20; i++) j.log({ t: 'msg', item: { role: 'assistant', text: 'r' + i, ts: i, seq: i } });
  for (const m of listSessions(dataDir)) {
    if (m.id !== oldId) continue;
    assert.equal(fs.statSync(m.file).mtimeMs, 1_000_000_000, '追加不触碰旧档');
  }
  assert.deepEqual(fs.readdirSync(dataDir).sort(), beforeTop, '目录树顶层零新增文件');
});

test('parseJournalFile：事件往返逐条相等；尾行撕裂与中段坏行截断并标 truncated', () => {
  const dataDir = tmp();
  fs.mkdirSync(sessionsDir(dataDir), { recursive: true });
  const good = path.join(sessionsDir(dataDir), 'good.jsonl');
  fs.writeFileSync(good, [
    JSON.stringify({ t: 'header', v: 1, id: 'good', createdAt: 'x' }),
    JSON.stringify({ t: 'user', text: '完整事件' }),
  ].join('\n'), 'utf8');
  const ok = parseJournalFile(good);
  assert.equal(ok.truncated, false);
  assert.equal((ok.events[1] as { t: string }).t, 'user');

  const torn = path.join(sessionsDir(dataDir), 'torn.jsonl');
  fs.writeFileSync(torn, [
    JSON.stringify({ t: 'header', v: 1, id: 'torn', createdAt: 'x' }),
    JSON.stringify({ t: 'user', text: '完整' }),
    '{"t":"user","te',
  ].join('\n'), 'utf8');
  const rt = parseJournalFile(torn);
  assert.equal(rt.truncated, true);
  assert.equal(rt.events.length, 2, '停在上条完整事件');

  const mid = path.join(sessionsDir(dataDir), 'mid.jsonl');
  fs.writeFileSync(mid, [
    JSON.stringify({ t: 'header', v: 1, id: 'mid', createdAt: 'x' }),
    '{broken',
    JSON.stringify({ t: 'user', text: '坏行之后' }),
  ].join('\n'), 'utf8');
  const rm = parseJournalFile(mid);
  assert.equal(rm.truncated, true);
  assert.equal(rm.events.length, 1);
});

test('reduceJournal：未知版本上报 version（拒载判断由调用方守卫）', () => {
  const dataDir = tmp();
  fs.mkdirSync(sessionsDir(dataDir), { recursive: true });
  const file = path.join(sessionsDir(dataDir), 'v99.jsonl');
  fs.writeFileSync(file, [
    JSON.stringify({ t: 'header', v: 99, id: 'v99', createdAt: 'x' }),
    JSON.stringify({ t: 'user', text: 'x' }),
  ].join('\n'), 'utf8');
  const r = reduceJournal(parseJournalFile(file).events);
  assert.equal(r.version, 99);
});

test('reduceJournal：全词汇归约 + 未知事件类型跳过（additive 兼容，规格 D6）', () => {
  const r = reduceJournal([
    { t: 'header', v: 1, id: 'a', createdAt: 'x' },
    { t: 'snapshots', files: [{ path: 'a.ts', hash: 'h1' }] }, // reduce 不消费（快照属回退面非恢复面）
    JSON.parse('{"t":"future-event","x":1}') as JournalEvent, // 真未知类型（未来版本事件）：跳过不炸（switch 无 default）
    { t: 'user', text: '问一句' },
    { t: 'msg', item: { role: 'user', text: '问一句', ts: 1, seq: 1 } },
    { t: 'chain', steps: [{ step: 1, observation: 's1' }] },
    { t: 'chain', steps: [{ step: 2, action: 'edit', observation: 's2' }] },
    { t: 'compact', chainFrom: 1, compacted: [{ kind: 'system', content: '摘要块' }] },
    { t: 'msg', item: { role: 'assistant', text: '答一句', ts: 2, seq: 5 } },
    // msg-update（2026-09-30 归档富化回写）：同 seq 原位终态覆盖，序不重复
    { t: 'msg-update', item: { role: 'assistant', text: '答一句(终稿)', ts: 2, seq: 5 } },
    { t: 'todos', items: [{ text: '旧待办', done: true }] },
    { t: 'todos', items: [{ text: '新待办', done: false }] },
    { t: 'model', tier: 'small' },
    { t: 'model', tier: 'large' },
    { t: 'view', expandAll: false, latestFull: true },
  ] as unknown as JournalEvent[]); // 旧布尔载荷与三态 TodoItem 类型不可直转（tsc2352）：双重断言保留旧形态输入以驱动归一
  assert.equal(r.version, 1);
  assert.deepEqual(r.history, ['问一句']);
  assert.deepEqual(r.chain, [{ step: 1, observation: 's1' }, { step: 2, action: 'edit', observation: 's2' }]);
  assert.equal(r.chainFrom, 1);
  assert.deepEqual(r.compacted, [{ kind: 'system', content: '摘要块' }]);
  assert.equal(r.messages.length, 2);
  assert.equal(r.messages[1]!.text, '答一句(终稿)', 'msg-update 同 seq 原位终态覆盖（序不重复）');
  assert.equal(r.nextSeq, 5);
  assert.deepEqual(r.todos, [{ text: '新待办', status: 'pending' }]);
  assert.equal(r.tier, 'large');
  assert.deepEqual(r.view, { expandAll: false, latestFull: true });
  assert.equal(JSON.stringify(r).includes('snapshots'), false, '回放零快照泄漏');
});

test('msg-update：同 seq 原位替换、基行缺失防御性追加（崩溃窗口内 update 先行即丢基行，内容不蒸发）', () => {
  const base = { role: 'tool' as const, text: 'SPAWN w', ts: 1, seq: 3 };
  const rich = { ...base, detail: '转录', subagentMeta: { steps: 2, durationMs: 5000, tokens: 100 } };
  const replaced = reduceJournal([
    { t: 'msg', item: base },
    { t: 'msg', item: { role: 'user', text: '后到', ts: 2, seq: 4 } },
    { t: 'msg-update', item: rich },
  ]);
  assert.deepEqual(replaced.messages, [rich, { role: 'user', text: '后到', ts: 2, seq: 4 }], '原位替换、append-only 序不动');
  const orphan = reduceJournal([{ t: 'msg-update', item: rich }]);
  assert.equal(orphan.messages.length, 1, '基行缺失防御性追加');
  assert.equal(orphan.messages[0]!.seq, 3);
});

test('listSessions：mtime 降序 + 首条用户输入摘要；缺目录返回空数组', () => {
  const dataDir = tmp();
  assert.deepEqual(listSessions(dataDir), []);
  const older = newSessionId();
  const newer = newSessionId();
  const a = new SessionJournal(dataDir);
  a.rotate(older);
  a.log({ t: 'user', text: '较早会话的首条输入' });
  fs.utimesSync(path.join(sessionsDir(dataDir), older + '.jsonl'), new Date(), new Date(1_000_000_000));
  const b = new SessionJournal(dataDir);
  b.rotate(newer);
  b.log({ t: 'user', text: '较新会话的首条输入' });
  const metas = listSessions(dataDir);
  assert.deepEqual(metas.map((m) => m.id), [newer, older], '最新在前');
  assert.equal(metas[0].firstUser, '较新会话的首条输入');
});

test('建档/轮转/续挂：目录树零指针文件，最近会话由 listSessions 解析', () => {
  const dataDir = tmp();
  const j = new SessionJournal(dataDir);
  j.start();
  j.log({ t: 'user', text: '你好' });
  assert.equal(fs.existsSync(path.join(dataDir, 'sessions-active.json')), false, '建档后目录树无指针文件');
  j.rotate(newSessionId());
  assert.equal(fs.existsSync(path.join(dataDir, 'sessions-active.json')), false, '轮转后仍无指针文件');
  const b = new SessionJournal(dataDir);
  b.attach(j.currentId!);
  assert.deepEqual(
    fs.readdirSync(dataDir).filter((n) => n !== 'sessions'),
    [],
    'dataDir 顶层仅 sessions 目录',
  );
});

test('todos 旧载荷布尔形态重放归一为三态（todo_write 规格 D8）', () => {
  const r = reduceJournal([
    { t: 'todos', items: [{ text: '旧项', done: true }, { text: '中项', done: false }, { text: '新项', status: 'in_progress' }] },
  ] as unknown as JournalEvent[]); // 旧布尔载荷与三态类型不可直转（tsc2352）：双重断言保留旧形态输入
  assert.deepEqual(r.todos, [
    { text: '旧项', status: 'completed' },
    { text: '中项', status: 'pending' },
    { text: '新项', status: 'in_progress' },
  ]);
});

const JID = '20261021T000000Z-test';

function tmpDataDir(): string {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-arch-'));
  return path.join(tmp, 'ws-slug', 'data');
}

test('archive 标记:markSessionArchived(true) 落 archived+archivedAt;false 撤销两键同删', () => {
  const dataDir = tmpDataDir();
  writeSessionMeta(dataDir, JID, { title: 't' });
  markSessionArchived(dataDir, JID, true);
  const on = readSessionMeta(dataDir, JID);
  assert.equal(on.archived, true);
  assert.equal(typeof on.archivedAt, 'number');
  markSessionArchived(dataDir, JID, false);
  const off = readSessionMeta(dataDir, JID);
  assert.equal(off.archived, undefined);
  assert.equal(off.archivedAt, undefined);
  assert.equal(off.title, 't', '其余键合并不丢');
});

test('purgeSession:会话档全家清(journal/meta/transcript 前缀匹配)+ gui 面私有档;幂等;不触他档', () => {
  const dataDir = tmpDataDir();
  const dir = path.join(dataDir, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${JID}.jsonl`), '{}', 'utf8');
  fs.writeFileSync(path.join(dir, `${JID}.meta.json`), '{}', 'utf8');
  fs.writeFileSync(path.join(dir, `${JID}.transcript.jsonl`), '{}', 'utf8');
  fs.writeFileSync(path.join(dir, 'other.jsonl'), '{}', 'utf8');
  const guiSession = path.join(path.dirname(dataDir), 'gui', 'sessions', `${JID}.json`);
  fs.mkdirSync(path.dirname(guiSession), { recursive: true });
  fs.writeFileSync(guiSession, '{}', 'utf8');
  purgeSession(dataDir, JID);
  assert.equal(fs.existsSync(path.join(dir, `${JID}.jsonl`)), false);
  assert.equal(fs.existsSync(path.join(dir, `${JID}.meta.json`)), false);
  assert.equal(fs.existsSync(path.join(dir, `${JID}.transcript.jsonl`)), false);
  assert.equal(fs.existsSync(path.join(dir, 'other.jsonl')), true, '他档不触');
  assert.equal(fs.existsSync(guiSession), false, 'gui 面私有档清');
  assert.doesNotThrow(() => purgeSession(dataDir, JID), '幂等:重复 purge 不炸');
});

const snapRow = (content: string): JournalEvent => ({
  t: 'ctx-snap',
  items: [{ part: 'skills', kind: 'system', content }],
  sig: { skills: 'a', memory: '', sunshinex: null, globalSunshine: null },
});

test('reduceJournal: ctx-snap 末行为准', () => {
  const r = reduceJournal([{ t: 'header', v: 3, id: 'x', createdAt: 'c' } as unknown as JournalEvent, snapRow('old'), snapRow('new')]);
  assert.equal(r.snapshot?.items[0]?.content, 'new');
});

test('reduceJournal: ctx-snap 载荷不合法视同不存在（坏档不炸归约）', () => {
  const bad = { t: 'ctx-snap', items: 'nope', sig: null } as unknown as JournalEvent;
  const r = reduceJournal([{ t: 'header', v: 3, id: 'x', createdAt: 'c' } as unknown as JournalEvent, bad, snapRow('ok')]);
  assert.equal(r.snapshot?.items[0]?.content, 'ok');
  const r2 = reduceJournal([{ t: 'header', v: 3, id: 'x', createdAt: 'c' } as unknown as JournalEvent, bad]);
  assert.equal(r2.snapshot, undefined);
});

test('reduceJournal: ctx-snap sig.charter 随档透传（string/null）；旧档无字段原样通过', () => {
  const hdr = { t: 'header', v: 3, id: 'x', createdAt: 'c' } as unknown as JournalEvent;
  // string 形（sunx 会话品性层随档，2026-11-15）——归约面不吞不补
  const withCharter = reduceJournal([hdr, { t: 'ctx-snap', items: [{ part: 'instructions', kind: 'instruction', content: 'C1' }], sig: { skills: 'a', memory: '', sunshinex: null, globalSunshine: null, charter: 'Charter v1' } } as unknown as JournalEvent]);
  assert.equal(withCharter.snapshot?.sig.charter, 'Charter v1');
  // null 形（standard 会话缺省态）原样通过
  const nullCharter = reduceJournal([hdr, { t: 'ctx-snap', items: [], sig: { skills: 'a', memory: '', sunshinex: null, globalSunshine: null, charter: null } } as unknown as JournalEvent]);
  assert.equal(nullCharter.snapshot?.sig.charter, null);
  // 旧档无字段 → undefined（restore 侧 ?? null 容错，历史档零迁移）
  const legacy = reduceJournal([hdr, snapRow('old')]);
  assert.equal(legacy.snapshot?.sig.charter, undefined);
});

test('forkIncludeCut:含点击轮整轮+回撤下轮悬挂 user 段行(GUI 档形,实测 29/30 线)', () => {
  // 档形=实测 vph1:seg user 先于其 chain task 行;锚点=chain task 行(listAnchors 无 user 事件回退)
  const rows: JournalEvent[] = [
    { t: 'header', v: 3, id: 'x', createdAt: 'c' },
    { t: 'seg', kind: 'user', text: '第一问' } as unknown as JournalEvent,      // L2
    { t: 'chain', steps: [{ action: 'task', observation: '第一问' }] } as unknown as JournalEvent, // L3
    { t: 'seg', kind: 'assistant', text: '答' } as unknown as JournalEvent,     // L4
    { t: 'chain', steps: [{ action: 'note', observation: 'note' }] } as unknown as JournalEvent, // L5
    { t: 'seg', kind: 'user', text: '第二问' } as unknown as JournalEvent,      // L6 悬挂面
    { t: 'chain', steps: [{ action: 'task', observation: '第二问' }] } as unknown as JournalEvent, // L7
    { t: 'seg', kind: 'assistant', text: '答2' } as unknown as JournalEvent,    // L8
  ];
  const parsed: ParsedJournal = { events: rows, lines: rows.map((r) => JSON.stringify(r)), truncated: false };
  const anchors = listAnchors(parsed);
  assert.deepEqual(anchors.map((a) => a.line), [3, 7]);
  assert.equal(forkIncludeCut(parsed, anchors, 1), 5, '轮1:切 L5(L6 user 段行回撤,轮1 内容含 L4 note 完整)');
  assert.equal(forkIncludeCut(parsed, anchors, 2), 8, '末轮:整档');
});

test('forkIncludeCut:TUI 档 user 事件行同形回撤', () => {
  const rows: JournalEvent[] = [
    { t: 'header', v: 3, id: 'x', createdAt: 'c' },
    { t: 'user', text: '第一问' },                                  // L2
    { t: 'user', text: '第二问' },                                  // L3
  ];
  const parsed: ParsedJournal = { events: rows, lines: rows.map((r) => JSON.stringify(r)), truncated: false };
  const anchors = listAnchors(parsed);
  assert.equal(forkIncludeCut(parsed, anchors, 1), 1, '轮1:下轮 user 行回撤后=仅 header');
  assert.equal(forkIncludeCut(parsed, anchors, 2), 3, '末轮:整档');
});

test('forkIncludeCut:run-open 轮前导行一并回撤(2026-11-29「fork 多余复制一个用户气泡」)', () => {
  // 现行档形:submit 行序=run-open/kernel.openRun 先于 kernel.submit 的 seg user——
  // 旧回撤词汇只认 user/seg user,走到 run-open 即停 → 下轮 seg user 行整行留在子档尾
  // =子档末多出一条无答气泡(+悬空 run-open 重放标 stopped 的怪异空行)
  const rows: JournalEvent[] = [
    { t: 'header', v: 3, id: 'x', createdAt: 'c' },
    { t: 'seg', kind: 'user', text: '第一问' } as unknown as JournalEvent,      // L2
    { t: 'chain', steps: [{ action: 'task', observation: '第一问' }] } as unknown as JournalEvent, // L3
    { t: 'seg', kind: 'assistant', text: '答' } as unknown as JournalEvent,     // L4
    { t: 'run-open', ts: 1, seq: 10 } as unknown as JournalEvent,               // L5 下轮前导(悬挂面)
    { t: 'seg', kind: 'user', text: '第二问' } as unknown as JournalEvent,      // L6 悬挂面
    { t: 'chain', steps: [{ action: 'task', observation: '第二问' }] } as unknown as JournalEvent, // L7
  ];
  const parsed: ParsedJournal = { events: rows, lines: rows.map((r) => JSON.stringify(r)), truncated: false };
  const anchors = listAnchors(parsed);
  assert.deepEqual(anchors.map((a) => a.line), [3, 7]);
  assert.equal(forkIncludeCut(parsed, anchors, 1), 4, '轮1:切 L4(L5 run-open+L6 user 段行一并回撤,子档末不再挂无答气泡)');
  assert.equal(forkIncludeCut(parsed, anchors, 2), 7, '末轮:整档');
});
