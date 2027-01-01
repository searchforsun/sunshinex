import { DatabaseSync } from 'node:sqlite';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export const CATEGORIES = ['travel', 'meals', 'office', 'software', 'training', 'marketing', 'other'];
export const STATUSES = ['draft', 'submitted', 'approved', 'rejected'];
export const SORTS = ['date_desc', 'date_asc', 'amount_desc', 'amount_asc', 'updated_desc'];

const MAX_AMOUNT_CENTS = 100_000_000; // CNY 1,000,000.00
const MAX_TEXT = 500;

export class DomainError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}

export function defaultDbPath() {
  return path.join(os.homedir(), '.sunshinex', 'mcp-data', 'expense-ledger.db');
}

export function todayLocalDate(now = new Date()) {
  const y = String(now.getFullYear());
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function nowIso() {
  return new Date().toISOString();
}

export function formatCents(cents) {
  if (!Number.isInteger(cents)) throw new TypeError('cents must be an integer');
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function parseAmountToCents(input) {
  if (typeof input !== 'string') {
    throw new DomainError('VALIDATION_ERROR', 'amount must be a CNY decimal string with at most 2 decimal places, e.g. "1280.50"');
  }
  const raw = input.trim();
  const m = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(raw);
  if (m === null) {
    throw new DomainError('VALIDATION_ERROR', 'amount must be a positive CNY decimal string with at most 2 decimal places, e.g. "1280.50"');
  }
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (cents <= 0) throw new DomainError('VALIDATION_ERROR', 'amount must be greater than 0');
  if (cents > MAX_AMOUNT_CENTS) throw new DomainError('VALIDATION_ERROR', 'amount exceeds the maximum of 1000000.00 CNY');
  return cents;
}

function asObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new DomainError('VALIDATION_ERROR', 'arguments must be a JSON object');
  }
  return value;
}

function checkKeys(args, allowed) {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) throw new DomainError('VALIDATION_ERROR', `unknown argument: ${key}`);
  }
}

function rejectControlChars(value, field) {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new DomainError('VALIDATION_ERROR', `${field} contains unsupported control characters`);
  }
}

function textOf(value, field, { min = 1, max = 120, multiline = false } = {}) {
  if (typeof value !== 'string') throw new DomainError('VALIDATION_ERROR', `${field} must be a string`);
  const v = value.trim();
  if (!multiline && /[\r\n\t]/.test(v)) throw new DomainError('VALIDATION_ERROR', `${field} must be a single line`);
  rejectControlChars(v, field);
  if (v.length < min) {
    throw new DomainError('VALIDATION_ERROR', min === 1 ? `${field} must not be empty` : `${field} must be at least ${min} characters`);
  }
  if (v.length > max) throw new DomainError('VALIDATION_ERROR', `${field} must be at most ${max} characters`);
  return v;
}

function optionalText(args, field, opts) {
  if (args[field] === undefined) return undefined;
  return textOf(args[field], field, opts);
}

function dateOf(value, field, { allowFuture = false } = {}) {
  if (typeof value !== 'string') throw new DomainError('VALIDATION_ERROR', `${field} must be a YYYY-MM-DD date string`);
  const v = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new DomainError('VALIDATION_ERROR', `${field} must use YYYY-MM-DD format`);
  const parsed = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== v) {
    throw new DomainError('VALIDATION_ERROR', `${field} is not a valid calendar date`);
  }
  if (v < '2000-01-01') throw new DomainError('VALIDATION_ERROR', `${field} must not be earlier than 2000-01-01`);
  if (!allowFuture && v > todayLocalDate()) throw new DomainError('VALIDATION_ERROR', `${field} must not be in the future`);
  return v;
}

function monthOf(value) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.trim())) {
    throw new DomainError('VALIDATION_ERROR', 'month must use YYYY-MM format');
  }
  const v = value.trim();
  if (v < '2000-01') throw new DomainError('VALIDATION_ERROR', 'month must not be earlier than 2000-01');
  return v;
}

function categoryOf(value) {
  if (typeof value !== 'string' || !CATEGORIES.includes(value)) {
    throw new DomainError('VALIDATION_ERROR', `category must be one of: ${CATEGORIES.join(', ')}`);
  }
  return value;
}

function statusFilterOf(value) {
  if (value === undefined) return 'all';
  if (typeof value !== 'string' || (value !== 'all' && !STATUSES.includes(value))) {
    throw new DomainError('VALIDATION_ERROR', `status must be one of: all, ${STATUSES.join(', ')}`);
  }
  return value;
}

function intOf(value, field, { min, max, fallback }) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new DomainError('VALIDATION_ERROR', `${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function sortOf(value) {
  if (value === undefined) return 'date_desc';
  if (typeof value !== 'string' || !SORTS.includes(value)) {
    throw new DomainError('VALIDATION_ERROR', `sort must be one of: ${SORTS.join(', ')}`);
  }
  return value;
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

const SORT_SQL = {
  date_desc: 'expense_date DESC, created_at DESC, id DESC',
  date_asc: 'expense_date ASC, created_at ASC, id ASC',
  amount_desc: 'amount_cents DESC, expense_date DESC, id DESC',
  amount_asc: 'amount_cents ASC, expense_date ASC, id ASC',
  updated_desc: 'updated_at DESC, id DESC',
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'CNY',
  category TEXT NOT NULL,
  submitter TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT '',
  expense_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_submitter ON expenses(submitter);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category);

CREATE TABLE IF NOT EXISTS expense_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor TEXT NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expense_events_expense ON expense_events(expense_id, id);

CREATE TABLE IF NOT EXISTS expense_counters (
  year INTEGER PRIMARY KEY,
  next_seq INTEGER NOT NULL
);
`;

function rowToExpense(row) {
  return {
    id: row.id,
    title: row.title,
    amount: formatCents(row.amount_cents),
    currency: row.currency,
    category: row.category,
    submitter: row.submitter,
    department: row.department,
    expenseDate: row.expense_date,
    status: row.status,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToEvent(row) {
  return {
    id: row.id,
    expenseId: row.expense_id,
    action: row.action,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    actor: row.actor,
    comment: row.comment,
    createdAt: row.created_at,
  };
}

function emptyStatusAmounts() {
  return { draft: 0, submitted: 0, approved: 0, rejected: 0 };
}

function emptyStatusCounts() {
  return { draft: 0, submitted: 0, approved: 0, rejected: 0 };
}

export class ExpenseStore {
  constructor(dbPath = defaultDbPath()) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
    if (dbPath !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec(SCHEMA);
  }

  close() {
    this.db.close();
  }

  #tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure; original error is more useful
      }
      throw err;
    }
  }

  #nextId(year) {
    const row = this.db.prepare('SELECT next_seq FROM expense_counters WHERE year = ?').get(year);
    let seq;
    if (row === undefined) {
      seq = 1;
      this.db.prepare('INSERT INTO expense_counters (year, next_seq) VALUES (?, ?)').run(year, 2);
    } else {
      seq = Number(row.next_seq);
      this.db.prepare('UPDATE expense_counters SET next_seq = ? WHERE year = ?').run(seq + 1, year);
    }
    return `EXP-${year}-${String(seq).padStart(4, '0')}`;
  }

  #rowOf(id) {
    const row = this.db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
    if (row === undefined) throw new DomainError('NOT_FOUND', `expense not found: ${id}`);
    return row;
  }

  #expenseOf(id) {
    return rowToExpense(this.#rowOf(id));
  }

  #appendEvent({ id, action, fromStatus, toStatus, actor, comment }) {
    this.db
      .prepare(
        'INSERT INTO expense_events (expense_id, action, from_status, to_status, actor, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(id, action, fromStatus ?? null, toStatus, actor, comment ?? '', nowIso());
  }

  listExpenses(rawArgs = {}) {
    const args = asObject(rawArgs);
    checkKeys(args, ['status', 'category', 'submitter', 'query', 'from', 'to', 'limit', 'offset', 'sort']);
    const status = statusFilterOf(args.status);
    const category = args.category === undefined ? undefined : categoryOf(args.category);
    const submitterRaw = optionalText(args, 'submitter', { min: 0, max: 60 });
    const submitter = submitterRaw === '' ? undefined : submitterRaw;
    const queryRaw = optionalText(args, 'query', { min: 0, max: 100 });
    const query = queryRaw === '' ? undefined : queryRaw;
    const from = args.from === undefined ? undefined : dateOf(args.from, 'from', { allowFuture: true });
    const to = args.to === undefined ? undefined : dateOf(args.to, 'to', { allowFuture: true });
    if (from !== undefined && to !== undefined && from > to) {
      throw new DomainError('VALIDATION_ERROR', 'from must not be later than to');
    }
    const limit = intOf(args.limit, 'limit', { min: 1, max: 100, fallback: 20 });
    const offset = intOf(args.offset, 'offset', { min: 0, max: 100000, fallback: 0 });
    const sort = sortOf(args.sort);

    const where = [];
    const params = [];
    if (status !== 'all') {
      where.push('status = ?');
      params.push(status);
    }
    if (category !== undefined) {
      where.push('category = ?');
      params.push(category);
    }
    if (submitter !== undefined) {
      where.push('LOWER(submitter) = LOWER(?)');
      params.push(submitter);
    }
    if (from !== undefined) {
      where.push('expense_date >= ?');
      params.push(from);
    }
    if (to !== undefined) {
      where.push('expense_date <= ?');
      params.push(to);
    }
    if (query !== undefined) {
      const like = `%${escapeLike(query)}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\' OR submitter LIKE ? ESCAPE '\\' OR department LIKE ? ESCAPE '\\')");
      params.push(like, like, like, like, like);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const totalRow = this.db.prepare(`SELECT COUNT(*) AS total FROM expenses ${whereSql}`).get(...params);
    const rows = this.db
      .prepare(`SELECT * FROM expenses ${whereSql} ORDER BY ${SORT_SQL[sort]} LIMIT ? OFFSET ?`)
      .all(...params, limit, offset);
    return {
      items: rows.map(rowToExpense),
      total: Number(totalRow.total),
      limit,
      offset,
    };
  }

  getExpense(rawArgs = {}) {
    const args = asObject(rawArgs);
    checkKeys(args, ['id']);
    const id = textOf(args.id, 'id', { max: 40 });
    const expense = this.#expenseOf(id);
    const events = this.db.prepare('SELECT * FROM expense_events WHERE expense_id = ? ORDER BY id ASC').all(id).map(rowToEvent);
    return { expense, events };
  }

  createExpense(rawArgs = {}) {
    const args = asObject(rawArgs);
    checkKeys(args, ['title', 'amount', 'category', 'submitter', 'department', 'expenseDate', 'note', 'submit']);
    const title = textOf(args.title, 'title', { min: 2, max: 120 });
    const amountCents = parseAmountToCents(args.amount);
    const category = categoryOf(args.category);
    const submitter = textOf(args.submitter, 'submitter', { max: 60 });
    const department = optionalText(args, 'department', { min: 0, max: 60 }) ?? '';
    const expenseDate = args.expenseDate === undefined ? todayLocalDate() : dateOf(args.expenseDate, 'expenseDate');
    const note = optionalText(args, 'note', { max: MAX_TEXT, multiline: true }) ?? '';
    if (args.submit !== undefined && typeof args.submit !== 'boolean') {
      throw new DomainError('VALIDATION_ERROR', 'submit must be a boolean');
    }
    const submit = args.submit === true;
    const createdAt = nowIso();
    const id = this.#tx(() => {
      const year = new Date(createdAt).getFullYear();
      const expenseId = this.#nextId(year);
      this.db
        .prepare(
          `INSERT INTO expenses (id, title, amount_cents, currency, category, submitter, department, expense_date, status, note, created_at, updated_at)
           VALUES (?, ?, ?, 'CNY', ?, ?, ?, ?, 'draft', ?, ?, ?)`,
        )
        .run(expenseId, title, amountCents, category, submitter, department, expenseDate, note, createdAt, createdAt);
      this.#appendEvent({ id: expenseId, action: 'created', fromStatus: null, toStatus: 'draft', actor: submitter, comment: '' });
      if (submit) {
        this.db.prepare("UPDATE expenses SET status = 'submitted', updated_at = ? WHERE id = ?").run(createdAt, expenseId);
        this.#appendEvent({ id: expenseId, action: 'submitted', fromStatus: 'draft', toStatus: 'submitted', actor: submitter, comment: '' });
      }
      return expenseId;
    });
    return { expense: this.#expenseOf(id) };
  }

  updateExpense(rawArgs = {}) {
    const args = asObject(rawArgs);
    checkKeys(args, ['id', 'title', 'amount', 'category', 'submitter', 'department', 'expenseDate', 'note', 'actor']);
    const id = textOf(args.id, 'id', { max: 40 });
    const updates = [];
    const params = [];
    if (args.title !== undefined) {
      updates.push('title = ?');
      params.push(textOf(args.title, 'title', { min: 2, max: 120 }));
    }
    if (args.amount !== undefined) {
      updates.push('amount_cents = ?');
      params.push(parseAmountToCents(args.amount));
    }
    if (args.category !== undefined) {
      updates.push('category = ?');
      params.push(categoryOf(args.category));
    }
    if (args.submitter !== undefined) {
      updates.push('submitter = ?');
      params.push(textOf(args.submitter, 'submitter', { max: 60 }));
    }
    if (args.department !== undefined) {
      updates.push('department = ?');
      params.push(textOf(args.department, 'department', { min: 0, max: 60 }));
    }
    if (args.expenseDate !== undefined) {
      updates.push('expense_date = ?');
      params.push(dateOf(args.expenseDate, 'expenseDate'));
    }
    if (args.note !== undefined) {
      updates.push('note = ?');
      params.push(textOf(args.note, 'note', { min: 0, max: MAX_TEXT, multiline: true }));
    }
    const actorArg = optionalText(args, 'actor', { max: 60 });
    if (updates.length === 0) throw new DomainError('VALIDATION_ERROR', 'at least one editable field is required');
    this.#tx(() => {
      const row = this.#rowOf(id);
      if (row.status !== 'draft') {
        throw new DomainError('INVALID_TRANSITION', `only draft expenses can be edited; current status is ${row.status}`);
      }
      const updatedAt = nowIso();
      this.db.prepare(`UPDATE expenses SET ${updates.join(', ')}, updated_at = ? WHERE id = ?`).run(...params, updatedAt, id);
      const changed = updates.map((u) => u.split(' = ')[0]).join(', ');
      this.#appendEvent({
        id,
        action: 'updated',
        fromStatus: 'draft',
        toStatus: 'draft',
        actor: actorArg ?? row.submitter,
        comment: `updated fields: ${changed}`,
      });
    });
    return { expense: this.#expenseOf(id) };
  }

  submitExpense(rawArgs = {}) {
    const args = asObject(rawArgs);
    checkKeys(args, ['id', 'actor', 'comment']);
    const id = textOf(args.id, 'id', { max: 40 });
    const actor = textOf(args.actor, 'actor', { max: 60 });
    const comment = optionalText(args, 'comment', { max: MAX_TEXT, multiline: true }) ?? '';
    this.#tx(() => {
      const row = this.#rowOf(id);
      if (row.status === 'submitted') throw new DomainError('INVALID_TRANSITION', 'expense is already submitted');
      if (row.status !== 'draft' && row.status !== 'rejected') {
        throw new DomainError('INVALID_TRANSITION', `cannot submit an expense in status ${row.status}`);
      }
      const updatedAt = nowIso();
      this.db.prepare("UPDATE expenses SET status = 'submitted', updated_at = ? WHERE id = ?").run(updatedAt, id);
      this.#appendEvent({
        id,
        action: row.status === 'rejected' ? 'resubmitted' : 'submitted',
        fromStatus: row.status,
        toStatus: 'submitted',
        actor,
        comment,
      });
    });
    return { expense: this.#expenseOf(id) };
  }

  approveExpense(rawArgs = {}) {
    const args = asObject(rawArgs);
    checkKeys(args, ['id', 'approver', 'comment']);
    const id = textOf(args.id, 'id', { max: 40 });
    const approver = textOf(args.approver, 'approver', { max: 60 });
    const comment = optionalText(args, 'comment', { max: MAX_TEXT, multiline: true }) ?? '';
    this.#tx(() => {
      const row = this.#rowOf(id);
      if (row.status !== 'submitted') {
        throw new DomainError('INVALID_TRANSITION', `only submitted expenses can be approved; current status is ${row.status}`);
      }
      const updatedAt = nowIso();
      this.db.prepare("UPDATE expenses SET status = 'approved', updated_at = ? WHERE id = ?").run(updatedAt, id);
      this.#appendEvent({
        id,
        action: 'approved',
        fromStatus: 'submitted',
        toStatus: 'approved',
        actor: approver,
        comment,
      });
    });
    return { expense: this.#expenseOf(id) };
  }

  rejectExpense(rawArgs = {}) {
    const args = asObject(rawArgs);
    checkKeys(args, ['id', 'approver', 'reason']);
    const id = textOf(args.id, 'id', { max: 40 });
    const approver = textOf(args.approver, 'approver', { max: 60 });
    const reason = textOf(args.reason, 'reason', { min: 1, max: MAX_TEXT, multiline: true });
    this.#tx(() => {
      const row = this.#rowOf(id);
      if (row.status !== 'submitted') {
        throw new DomainError('INVALID_TRANSITION', `only submitted expenses can be rejected; current status is ${row.status}`);
      }
      const updatedAt = nowIso();
      this.db.prepare("UPDATE expenses SET status = 'rejected', updated_at = ? WHERE id = ?").run(updatedAt, id);
      this.#appendEvent({
        id,
        action: 'rejected',
        fromStatus: 'submitted',
        toStatus: 'rejected',
        actor: approver,
        comment: reason,
      });
    });
    return { expense: this.#expenseOf(id) };
  }

  summary(rawArgs = {}) {
    const args = asObject(rawArgs);
    checkKeys(args, ['month', 'category']);
    const month = args.month === undefined ? undefined : monthOf(args.month);
    const category = args.category === undefined ? undefined : categoryOf(args.category);
    const where = [];
    const params = [];
    if (month !== undefined) {
      where.push("substr(expense_date, 1, 7) = ?");
      params.push(month);
    }
    if (category !== undefined) {
      where.push('category = ?');
      params.push(category);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const counts = emptyStatusCounts();
    const cents = emptyStatusAmounts();
    for (const row of this.db.prepare(`SELECT status, COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS cents FROM expenses ${whereSql} GROUP BY status`).all(...params)) {
      counts[row.status] = Number(row.count);
      cents[row.status] = Number(row.cents);
    }
    const totalCount = STATUSES.reduce((sum, s) => sum + counts[s], 0);
    const totalCents = STATUSES.reduce((sum, s) => sum + cents[s], 0);

    const byCategoryMap = new Map();
    for (const row of this.db
      .prepare(`SELECT category, status, COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS cents FROM expenses ${whereSql} GROUP BY category, status`)
      .all(...params)) {
      let entry = byCategoryMap.get(row.category);
      if (entry === undefined) {
        entry = { category: row.category, count: 0, counts: emptyStatusCounts(), cents: emptyStatusAmounts() };
        byCategoryMap.set(row.category, entry);
      }
      entry.count += Number(row.count);
      entry.counts[row.status] = Number(row.count);
      entry.cents[row.status] = Number(row.cents);
    }
    const byCategory = [...byCategoryMap.values()]
      .map((entry) => ({
        category: entry.category,
        count: entry.count,
        amounts: {
          draft: formatCents(entry.cents.draft),
          submitted: formatCents(entry.cents.submitted),
          approved: formatCents(entry.cents.approved),
          rejected: formatCents(entry.cents.rejected),
          total: formatCents(STATUSES.reduce((sum, s) => sum + entry.cents[s], 0)),
        },
      }))
      .sort((a, b) => Number(b.amounts.total) - Number(a.amounts.total) || a.category.localeCompare(b.category));

    return {
      scope: { month: month ?? 'all', category: category ?? 'all' },
      counts: { ...counts, total: totalCount },
      amounts: {
        draft: formatCents(cents.draft),
        submitted: formatCents(cents.submitted),
        approved: formatCents(cents.approved),
        rejected: formatCents(cents.rejected),
        total: formatCents(totalCents),
      },
      pending: { count: counts.submitted, amount: formatCents(cents.submitted) },
      byCategory,
    };
  }
}

export function openStore(dbPath = process.env.EXPENSE_LEDGER_DB || defaultDbPath()) {
  return new ExpenseStore(dbPath);
}
