import { pathToFileURL } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { APP_HTML } from './app-html.mjs';
import { CATEGORIES, DomainError, STATUSES, openStore } from './store.mjs';

export const SERVER_NAME = 'expense-ledger';
export const SERVER_VERSION = '1.0.0';
export const UI_URI = 'ui://expense-ledger/dashboard.html';

const CATEGORY_ENUM = CATEGORIES;
const STATUS_ENUM = ['all', ...STATUSES];

const CATEGORY_DESCRIPTION = CATEGORIES.join(', ');

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const MUTATING = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

function amountSchema(description) {
  return {
    type: 'string',
    description: description ?? 'Amount in CNY as a positive decimal string with at most 2 decimal places, e.g. "1280.50".',
    pattern: '^(?:[1-9]\\d{0,6}(?:\\.\\d{1,2})?|0\\.\\d{1,2})$',
  };
}

const DATE_DESCRIPTION = 'Calendar date in YYYY-MM-DD format (not in the future).';

export const TOOLS = [
  {
    name: 'expense_list',
    description:
      'Open the interactive expense ledger dashboard and list expense records from the local ledger. Supports filtering by status, category, submitter, date range and free-text query, with pagination. Use this tool whenever the user wants to view, filter or manage expense reimbursements.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        status: { type: 'string', enum: STATUS_ENUM, description: 'Filter by workflow status; "all" returns every status.' },
        category: { type: 'string', enum: CATEGORY_ENUM, description: `Filter by expense category (${CATEGORY_DESCRIPTION}).` },
        submitter: { type: 'string', maxLength: 60, description: 'Filter by exact submitter name (case-insensitive).' },
        query: { type: 'string', maxLength: 100, description: 'Case-insensitive text search over id, title, note, submitter and department.' },
        from: { type: 'string', description: 'Inclusive start date (YYYY-MM-DD) for expenseDate.' },
        to: { type: 'string', description: 'Inclusive end date (YYYY-MM-DD) for expenseDate.' },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum records to return.' },
        offset: { type: 'integer', minimum: 0, maximum: 100000, default: 0, description: 'Pagination offset.' },
        sort: {
          type: 'string',
          enum: ['date_desc', 'date_asc', 'amount_desc', 'amount_asc', 'updated_desc'],
          default: 'date_desc',
          description: 'Result order.',
        },
      },
      required: [],
    },
    annotations: READ_ONLY,
    _meta: { ui: { resourceUri: UI_URI } },
  },
  {
    name: 'expense_get',
    description: 'Get a single expense record by id together with its full audit timeline of status changes.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Expense id, e.g. "EXP-2026-0001".' },
      },
      required: ['id'],
    },
    annotations: READ_ONLY,
  },
  {
    name: 'expense_summary',
    description:
      'Compute expense ledger totals: counts and CNY amounts per status, pending approval totals, and a category breakdown. Optionally scoped to one month (YYYY-MM) and one category. Use this for numeric analysis; call expense_list to open the interactive dashboard.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        month: { type: 'string', description: 'Optional month filter in YYYY-MM format.' },
        category: { type: 'string', enum: CATEGORY_ENUM, description: `Optional category filter (${CATEGORY_DESCRIPTION}).` },
      },
      required: [],
    },
    annotations: READ_ONLY,
  },
  {
    name: 'expense_create',
    description:
      'Create an expense reimbursement record. Creates a draft by default; set submit=true to submit it for approval immediately. Amount must be a CNY decimal string with at most 2 decimal places. Returns the created record. Call expense_list afterwards if the user should see the interactive ledger.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', minLength: 2, maxLength: 120, description: 'Short business purpose of the expense.' },
        amount: amountSchema(),
        category: { type: 'string', enum: CATEGORY_ENUM, description: `Expense category (${CATEGORY_DESCRIPTION}).` },
        submitter: { type: 'string', minLength: 1, maxLength: 60, description: 'Employee who incurred the expense.' },
        department: { type: 'string', maxLength: 60, description: 'Optional department name.' },
        expenseDate: { type: 'string', description: DATE_DESCRIPTION },
        note: { type: 'string', maxLength: 500, description: 'Optional note or reimbursement detail.' },
        submit: { type: 'boolean', default: false, description: 'Submit for approval immediately instead of saving a draft.' },
      },
      required: ['title', 'amount', 'category', 'submitter'],
    },
    annotations: MUTATING,
  },
  {
    name: 'expense_update',
    description: 'Update editable fields of a draft expense. Only records in draft status can be edited. Call expense_list afterwards if the user should see the interactive ledger.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Expense id.' },
        title: { type: 'string', minLength: 2, maxLength: 120 },
        amount: amountSchema(),
        category: { type: 'string', enum: CATEGORY_ENUM },
        submitter: { type: 'string', minLength: 1, maxLength: 60 },
        department: { type: 'string', maxLength: 60 },
        expenseDate: { type: 'string', description: DATE_DESCRIPTION },
        note: { type: 'string', maxLength: 500 },
        actor: { type: 'string', maxLength: 60, description: 'Person making the change; defaults to the submitter.' },
      },
      required: ['id'],
    },
    annotations: MUTATING,
  },
  {
    name: 'expense_submit',
    description: 'Submit a draft or rejected expense for approval. Records an audit event. Call expense_list afterwards to refresh the interactive ledger.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Expense id.' },
        actor: { type: 'string', minLength: 1, maxLength: 60, description: 'Person submitting the expense.' },
        comment: { type: 'string', maxLength: 500, description: 'Optional submission note.' },
      },
      required: ['id', 'actor'],
    },
    annotations: MUTATING,
  },
  {
    name: 'expense_approve',
    description: 'Approve a submitted expense. Records an audit event with the approver and optional comment. Call expense_list afterwards to refresh the interactive ledger.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Expense id.' },
        approver: { type: 'string', minLength: 1, maxLength: 60, description: 'Name of the approver.' },
        comment: { type: 'string', maxLength: 500, description: 'Optional approval note.' },
      },
      required: ['id', 'approver'],
    },
    annotations: MUTATING,
  },
  {
    name: 'expense_reject',
    description: 'Reject a submitted expense with a required reason. Records an audit event. Rejected expenses can be revised and resubmitted. Call expense_list afterwards to refresh the interactive ledger.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Expense id.' },
        approver: { type: 'string', minLength: 1, maxLength: 60, description: 'Name of the approver.' },
        reason: { type: 'string', minLength: 1, maxLength: 500, description: 'Required rejection reason.' },
      },
      required: ['id', 'approver', 'reason'],
    },
    annotations: MUTATING,
  },
];

export const RESOURCES = [
  {
    uri: UI_URI,
    name: 'expense-ledger-dashboard',
    title: 'Expense Ledger Dashboard',
    description: 'Interactive expense ledger: KPI summary, filters, draft creation/editing, submission, approval/rejection and audit timeline.',
    mimeType: 'text/html;profile=mcp-app',
  },
];

export const UI_RESOURCE_META = {
  csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] },
  permissions: {},
  preferredSize: { width: 760, height: 580 },
};

export function createExpenseLedgerServer(store = openStore()) {
  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {}, resources: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = request.params.arguments ?? {};
    try {
      let payload;
      switch (name) {
        case 'expense_list':
          payload = store.listExpenses(args);
          break;
        case 'expense_get':
          payload = store.getExpense(args);
          break;
        case 'expense_summary':
          payload = store.summary(args);
          break;
        case 'expense_create':
          payload = store.createExpense(args);
          break;
        case 'expense_update':
          payload = store.updateExpense(args);
          break;
        case 'expense_submit':
          payload = store.submitExpense(args);
          break;
        case 'expense_approve':
          payload = store.approveExpense(args);
          break;
        case 'expense_reject':
          payload = store.rejectExpense(args);
          break;
        default:
          throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${name}`);
      }
      return { content: [{ type: 'text', text: JSON.stringify(payload) }] };
    } catch (err) {
      if (err instanceof McpError) throw err;
      if (err instanceof DomainError) {
        return { isError: true, content: [{ type: 'text', text: `${err.code}: ${err.message}` }] };
      }
      console.error(`[expense-ledger] unexpected error in ${name}:`, err instanceof Error ? err.stack ?? err.message : String(err));
      return { isError: true, content: [{ type: 'text', text: 'INTERNAL_ERROR: unexpected server error' }] };
    }
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: RESOURCES }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    if (uri !== UI_URI) {
      throw new McpError(ErrorCode.InvalidParams, `Unknown resource: ${uri}`);
    }
    return {
      contents: [
        {
          uri: UI_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: APP_HTML,
          _meta: UI_RESOURCE_META,
        },
      ],
    };
  });

  return server;
}

async function main() {
  const store = openStore();
  const server = createExpenseLedgerServer(store);
  const transport = new StdioServerTransport();
  const close = () => {
    try {
      store.close();
    } catch {
      // ignore close errors during shutdown
    }
  };
  process.on('SIGINT', () => {
    close();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    close();
    process.exit(0);
  });
  server.onclose = () => {
    close();
  };
  await server.connect(transport);
  console.error(`[expense-ledger] started (db=${store.dbPath})`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('[expense-ledger] fatal:', err instanceof Error ? err.stack ?? err.message : String(err));
    process.exit(1);
  });
}
