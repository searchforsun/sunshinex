import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { DomainError, ExpenseStore, todayLocalDate } from '../store.mjs';
import { UI_URI } from '../server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(HERE, '../server.mjs');
const SEED = path.resolve(HERE, '../seed-sample.mjs');

const isCode = (code) => (err) => err instanceof DomainError && err.code === code;

test('store: create/submit/approve workflow with cents precision and audit timeline', () => {
  const store = new ExpenseStore(':memory:');
  try {
    const created = store.createExpense({
      title: '上海客户差旅费',
      amount: '1280.5',
      category: 'travel',
      submitter: '张伟',
      department: '销售部',
      expenseDate: todayLocalDate(),
      note: '高铁票与住宿',
    });
    assert.match(created.expense.id, /^EXP-\d{4}-0001$/);
    assert.equal(created.expense.amount, '1280.50');
    assert.equal(created.expense.status, 'draft');
    assert.equal(created.expense.currency, 'CNY');

    const submitted = store.submitExpense({ id: created.expense.id, actor: '张伟' });
    assert.equal(submitted.expense.status, 'submitted');
    assert.throws(() => store.submitExpense({ id: created.expense.id, actor: '张伟' }), isCode('INVALID_TRANSITION'));

    const approved = store.approveExpense({ id: created.expense.id, approver: '周岚', comment: '合规' });
    assert.equal(approved.expense.status, 'approved');
    assert.throws(() => store.approveExpense({ id: created.expense.id, approver: '周岚' }), isCode('INVALID_TRANSITION'));

    const full = store.getExpense({ id: created.expense.id });
    assert.deepEqual(full.events.map((e) => e.action), ['created', 'submitted', 'approved']);
    assert.equal(full.events[2].actor, '周岚');
    assert.equal(full.events[2].comment, '合规');
  } finally {
    store.close();
  }
});

test('store: draft editing, reject/resubmit, action allowlist and validation errors', () => {
  const store = new ExpenseStore(':memory:');
  try {
    const created = store.createExpense({
      title: '办公椅子',
      amount: '1499.00',
      category: 'office',
      submitter: '赵敏',
      department: '行政部',
    });
    const id = created.expense.id;

    const edited = store.updateExpense({ id, amount: '1399.00', note: '补充报价', actor: '赵敏' });
    assert.equal(edited.expense.amount, '1399.00');
    assert.equal(edited.expense.note, '补充报价');
    assert.throws(() => store.updateExpense({ id, bogus: 1 }), isCode('VALIDATION_ERROR'));
    assert.throws(() => store.updateExpense({ id }), isCode('VALIDATION_ERROR'));

    store.submitExpense({ id, actor: '赵敏' });
    const rejected = store.rejectExpense({ id, approver: '周岚', reason: '缺少比价说明' });
    assert.equal(rejected.expense.status, 'rejected');
    assert.throws(() => store.rejectExpense({ id, approver: '周岚', reason: '' }), isCode('VALIDATION_ERROR'));

    const resubmitted = store.submitExpense({ id, actor: '赵敏', comment: '已补充报价' });
    assert.equal(resubmitted.expense.status, 'submitted');
    const full = store.getExpense({ id });
    assert.deepEqual(full.events.map((e) => e.action), ['created', 'updated', 'submitted', 'rejected', 'resubmitted']);

    assert.throws(() => store.createExpense({ title: 'x', amount: '1.00', category: 'travel', submitter: 'A' }), isCode('VALIDATION_ERROR'));
    assert.throws(() => store.createExpense({ title: '测试', amount: '12.345', category: 'travel', submitter: 'A' }), isCode('VALIDATION_ERROR'));
    assert.throws(() => store.createExpense({ title: '测试', amount: 12.5, category: 'travel', submitter: 'A' }), isCode('VALIDATION_ERROR'));
    assert.throws(() => store.createExpense({ title: '测试', amount: '0', category: 'travel', submitter: 'A' }), isCode('VALIDATION_ERROR'));
    assert.throws(() => store.createExpense({ title: '测试', amount: '10.00', category: 'travel', submitter: 'A', expenseDate: '2999-01-01' }), isCode('VALIDATION_ERROR'));
    assert.throws(() => store.createExpense({ title: '测试', amount: '10.00', category: 'travel', submitter: 'A', extra: true }), isCode('VALIDATION_ERROR'));
    assert.throws(() => store.getExpense({ id: 'EXP-2026-9999' }), isCode('NOT_FOUND'));
  } finally {
    store.close();
  }
});

test('store: list filters, safe LIKE query, pagination, sorting and summary aggregation', () => {
  const store = new ExpenseStore(':memory:');
  try {
    const today = todayLocalDate();
    const mk = (title, amount, category, submitter, date) =>
      store.createExpense({ title, amount, category, submitter, expenseDate: date, submit: true }).expense;
    mk('差旅 100% 报销', '100.00', 'travel', 'Alice', today);
    mk('团队餐费', '200.50', 'meals', 'Bob', today);
    mk('云服务', '300.00', 'software', 'Alice', today);
    const draft = store.createExpense({ title: '草稿办公用品', amount: '50.00', category: 'office', submitter: 'Cara', expenseDate: today }).expense;
    assert.equal(draft.status, 'draft');

    assert.equal(store.listExpenses({ query: '' }).total, 4);
    assert.equal(store.listExpenses({ query: '100%' }).total, 1);
    assert.equal(store.listExpenses({ query: '%' }).total, 1);
    assert.equal(store.listExpenses({ status: 'draft' }).total, 1);
    assert.equal(store.listExpenses({ category: 'software' }).total, 1);
    assert.equal(store.listExpenses({ submitter: 'alice' }).total, 2);
    assert.equal(store.listExpenses({ limit: 2, offset: 1 }).items.length, 2);
    assert.equal(store.listExpenses({ status: 'draft' }).items[0].id, draft.id);
    assert.throws(() => store.listExpenses({ from: '2026-02-01', to: '2026-01-01' }), isCode('VALIDATION_ERROR'));
    assert.throws(() => store.listExpenses({ status: 'unknown' }), isCode('VALIDATION_ERROR'));
    assert.throws(() => store.listExpenses({ limit: 0 }), isCode('VALIDATION_ERROR'));

    const summary = store.summary();
    assert.equal(summary.counts.total, 4);
    assert.equal(summary.counts.submitted, 3);
    assert.equal(summary.counts.draft, 1);
    assert.equal(summary.amounts.total, '650.50');
    assert.equal(summary.pending.count, 3);
    assert.equal(summary.pending.amount, '600.50');
    const software = summary.byCategory.find((c) => c.category === 'software');
    assert.equal(software.amounts.submitted, '300.00');
    const month = today.slice(0, 7);
    assert.equal(store.summary({ month }).counts.total, 4);
    assert.equal(store.summary({ month: '2000-01' }).counts.total, 0);
    assert.throws(() => store.summary({ month: '2026-13' }), isCode('VALIDATION_ERROR'));
  } finally {
    store.close();
  }
});

test('store: SQLite persistence survives reopen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'expense-ledger-store-'));
  const dbPath = path.join(dir, 'ledger.db');
  try {
    const first = new ExpenseStore(dbPath);
    const created = first.createExpense({
      title: '持久化测试',
      amount: '88.80',
      category: 'other',
      submitter: '测试员',
      expenseDate: todayLocalDate(),
    }).expense;
    first.close();

    const second = new ExpenseStore(dbPath);
    assert.equal(second.getExpense({ id: created.id }).expense.title, '持久化测试');
    const next = second.createExpense({
      title: '第二笔',
      amount: '12.00',
      category: 'other',
      submitter: '测试员',
      expenseDate: todayLocalDate(),
    }).expense;
    assert.notEqual(next.id, created.id);
    second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MCP stdio integration: tools/list _meta, resources/read UI, tool calls and error fallback', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'expense-ledger-mcp-'));
  const dbPath = path.join(dir, 'ledger.db');
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: { ...process.env, EXPENSE_LEDGER_DB: dbPath },
  });
  const client = new Client({ name: 'expense-ledger-test', version: '1.0.0' });
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'expense_approve',
      'expense_create',
      'expense_get',
      'expense_list',
      'expense_reject',
      'expense_submit',
      'expense_summary',
      'expense_update',
    ]);
    const listTool = tools.find((t) => t.name === 'expense_list');
    assert.equal(listTool?._meta?.ui?.resourceUri, UI_URI);
    assert.equal(listTool?.annotations?.readOnlyHint, true);
    assert.equal(listTool?.inputSchema?.additionalProperties, false);

    const resources = await client.listResources();
    assert.ok(resources.resources.some((r) => r.uri === UI_URI));
    const resource = await client.readResource({ uri: UI_URI });
    const content = resource.contents[0];
    assert.equal(content?.mimeType, 'text/html;profile=mcp-app');
    assert.equal(typeof content?.text, 'string');
    assert.equal(content?._meta?.preferredSize?.height, 580);
    const script = /<script>([\s\S]*)<\/script>/.exec(content.text);
    assert.ok(script);
    assert.doesNotThrow(() => new Function(script[1]));

    const createdRes = await client.callTool({
      name: 'expense_create',
      arguments: {
        title: '集成测试差旅',
        amount: '256.70',
        category: 'travel',
        submitter: 'Tester',
        expenseDate: todayLocalDate(),
      },
    });
    assert.notEqual(createdRes.isError, true);
    const created = JSON.parse(createdRes.content[0].text).expense;
    assert.equal(created.status, 'draft');

    const submitted = JSON.parse((await client.callTool({ name: 'expense_submit', arguments: { id: created.id, actor: 'Tester' } })).content[0].text).expense;
    assert.equal(submitted.status, 'submitted');
    const approved = JSON.parse((await client.callTool({ name: 'expense_approve', arguments: { id: created.id, approver: 'CFO' } })).content[0].text).expense;
    assert.equal(approved.status, 'approved');

    const list = JSON.parse((await client.callTool({ name: 'expense_list', arguments: { status: 'approved' } })).content[0].text);
    assert.equal(list.total, 1);
    assert.equal(list.items[0].id, created.id);
    const summary = JSON.parse((await client.callTool({ name: 'expense_summary', arguments: {} })).content[0].text);
    assert.equal(summary.counts.approved, 1);
    assert.equal(summary.amounts.approved, '256.70');

    const invalid = await client.callTool({ name: 'expense_approve', arguments: { id: created.id, approver: 'CFO' } });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /INVALID_TRANSITION/);

    // unknown argument rejected by the domain validator
    const badArg = await client.callTool({ name: 'expense_create', arguments: { title: 'Bad', amount: '1.00', category: 'travel', submitter: 'X', unknown: 1 } });
    assert.equal(badArg.isError, true);
    assert.match(badArg.content[0].text, /VALIDATION_ERROR/);
  } finally {
    await client.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('seed script populates sample data once and is idempotent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'expense-ledger-seed-'));
  const dbPath = path.join(dir, 'seed.db');
  try {
    const first = spawnSync(process.execPath, [SEED, '--db', dbPath], { encoding: 'utf8' });
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /Records: 8/);
    const second = spawnSync(process.execPath, [SEED, '--db', dbPath], { encoding: 'utf8' });
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /already has 8 record/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
