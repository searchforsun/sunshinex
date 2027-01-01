export const APP_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>费用报销台账</title>
<style>
  :root {
    color-scheme: light dark;
    --fg: #1f2937;
    --muted: #6b7280;
    --faint: #9ca3af;
    --line: rgba(0, 0, 0, 0.12);
    --line-strong: rgba(0, 0, 0, 0.22);
    --panel: rgba(0, 0, 0, 0.035);
    --panel-hover: rgba(0, 0, 0, 0.055);
    --input: rgba(255, 255, 255, 0.72);
    --accent: #2563eb;
    --ok: #15803d;
    --warn: #b45309;
    --err: #b91c1c;
    --ok-bg: rgba(21, 128, 61, 0.1);
    --warn-bg: rgba(180, 83, 9, 0.12);
    --err-bg: rgba(185, 28, 28, 0.1);
    --accent-bg: rgba(37, 99, 235, 0.1);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --fg: #e5e7eb;
      --muted: #9ca3af;
      --faint: #6b7280;
      --line: rgba(255, 255, 255, 0.14);
      --line-strong: rgba(255, 255, 255, 0.24);
      --panel: rgba(255, 255, 255, 0.05);
      --panel-hover: rgba(255, 255, 255, 0.085);
      --input: rgba(255, 255, 255, 0.07);
      --accent: #60a5fa;
      --ok: #4ade80;
      --warn: #fbbf24;
      --err: #f87171;
      --ok-bg: rgba(74, 222, 128, 0.14);
      --warn-bg: rgba(251, 191, 36, 0.14);
      --err-bg: rgba(248, 113, 113, 0.14);
      --accent-bg: rgba(96, 165, 250, 0.16);
    }
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: transparent; }
  body {
    padding: 12px 14px 14px;
    color: var(--fg);
    font: 13px/1.45 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
  }
  button, input, select, textarea { font: inherit; color: inherit; }
  button { cursor: pointer; }
  button:disabled { cursor: default; opacity: 0.5; }
  .hidden { display: none !important; }
  .app { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .top { display: flex; align-items: center; gap: 12px; }
  .top-main { flex: 1; min-width: 0; }
  .title { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: 0.01em; }
  .subtitle { margin-top: 2px; color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .top-actions { display: flex; align-items: center; gap: 6px; flex: none; }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    height: 28px; padding: 0 10px; border-radius: 7px;
    border: 1px solid var(--line-strong); background: transparent; color: var(--fg);
    white-space: nowrap; transition: background 0.12s ease, border-color 0.12s ease;
  }
  .btn:hover:not(:disabled) { background: var(--panel-hover); }
  .btn.primary { border-color: transparent; background: var(--fg); color: var(--panel-solid, #fff); }
  @media (prefers-color-scheme: dark) { .btn.primary { color: #111827; } }
  .btn.small { height: 24px; padding: 0 7px; font-size: 12px; border-radius: 6px; }
  .btn.danger { color: var(--err); border-color: color-mix(in srgb, var(--err) 45%, transparent); }
  .btn.ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 45%, transparent); }
  .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
  .stat {
    border: 1px solid var(--line); border-radius: 9px; padding: 8px 10px;
    background: var(--panel); min-width: 0;
  }
  .stat-label { color: var(--muted); font-size: 11px; }
  .stat-value { margin-top: 2px; font-size: 17px; font-weight: 650; letter-spacing: 0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .stat-sub { margin-top: 1px; color: var(--faint); font-size: 11px; }
  .stat.pending .stat-value { color: var(--warn); }
  .stat.approved .stat-value { color: var(--ok); }
  .stat.rejected .stat-value { color: var(--err); }
  .toolbar { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .tabs { display: inline-flex; align-items: center; gap: 2px; padding: 2px; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); flex: none; }
  .tab { height: 24px; padding: 0 8px; border: none; border-radius: 6px; background: transparent; color: var(--muted); font-size: 12px; }
  .tab:hover { color: var(--fg); }
  .tab.active { background: var(--fg); color: var(--panel-solid, #fff); }
  @media (prefers-color-scheme: dark) { .tab.active { color: #111827; } }
  .search {
    flex: 1; min-width: 120px; height: 30px; padding: 0 9px;
    border: 1px solid var(--line); border-radius: 8px; background: var(--input); outline: none;
  }
  .search:focus, .field input:focus, .field select:focus, .field textarea:focus { border-color: var(--accent); }
  .select {
    height: 30px; padding: 0 8px; border: 1px solid var(--line); border-radius: 8px;
    background: var(--input); outline: none; flex: none;
  }
  .alert {
    padding: 7px 9px; border-radius: 8px; border: 1px solid color-mix(in srgb, var(--err) 40%, transparent);
    background: var(--err-bg); color: var(--err); font-size: 12px; white-space: pre-wrap;
  }
  .table-card { border: 1px solid var(--line); border-radius: 9px; overflow: hidden; background: var(--panel); }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th {
    padding: 7px 6px; text-align: left; font-size: 11px; font-weight: 550; color: var(--muted);
    border-bottom: 1px solid var(--line); white-space: nowrap; background: transparent;
  }
  th.num, td.num { text-align: right; }
  td { padding: 7px 6px; border-bottom: 1px solid var(--line); vertical-align: middle; }
  tbody tr:last-child td { border-bottom: none; }
  tbody tr { cursor: pointer; }
  tbody tr:hover { background: var(--panel-hover); }
  .cell-title { min-width: 0; }
  .cell-title .name { font-weight: 550; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cell-title .meta { margin-top: 1px; color: var(--faint); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cell-muted { color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .amount { font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
  .badge { display: inline-flex; align-items: center; height: 20px; padding: 0 6px; border-radius: 999px; font-size: 11px; white-space: nowrap; }
  .badge.draft { color: var(--muted); background: var(--panel-hover); }
  .badge.submitted { color: var(--warn); background: var(--warn-bg); }
  .badge.approved { color: var(--ok); background: var(--ok-bg); }
  .badge.rejected { color: var(--err); background: var(--err-bg); }
  .actions { display: flex; align-items: center; justify-content: flex-end; gap: 4px; white-space: nowrap; }
  .empty { padding: 22px 10px; text-align: center; color: var(--muted); font-size: 12px; }
  .pager { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 9px; border-top: 1px solid var(--line); color: var(--muted); font-size: 11px; }
  .pager-actions { display: flex; gap: 4px; }
  .overlay {
    position: fixed; inset: 0; z-index: 20; padding: 16px;
    display: flex; align-items: center; justify-content: center;
    background: rgba(0, 0, 0, 0.45);
  }
  .modal {
    width: min(100%, 520px); max-height: calc(100vh - 32px); overflow-y: auto;
    border: 1px solid var(--line-strong); border-radius: 12px;
    background: #ffffff; color: #1f2937; box-shadow: 0 16px 48px rgba(0, 0, 0, 0.28);
  }
  @media (prefers-color-scheme: dark) {
    .modal { background: #171b22; color: #e5e7eb; }
  }
  .modal-head { display: flex; align-items: center; gap: 8px; padding: 12px 14px; border-bottom: 1px solid var(--line); }
  .modal-head h2 { margin: 0; flex: 1; font-size: 14px; font-weight: 650; }
  .modal-x { width: 26px; height: 26px; border: none; border-radius: 6px; background: transparent; color: var(--muted); font-size: 18px; line-height: 1; }
  .modal-x:hover { color: var(--fg); background: var(--panel-hover); }
  .modal-body { padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 10px; }
  .modal-foot { display: flex; justify-content: flex-end; gap: 6px; padding-top: 2px; }
  .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .field > label { color: var(--muted); font-size: 11px; }
  .field input, .field select, .field textarea {
    width: 100%; border: 1px solid var(--line); border-radius: 7px; background: var(--input);
    padding: 6px 8px; outline: none; color: inherit;
  }
  .field textarea { resize: vertical; min-height: 58px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .form-error { color: var(--err); font-size: 12px; white-space: pre-wrap; }
  .detail-grid { display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 5px 10px; font-size: 12px; }
  .detail-grid dt { color: var(--muted); }
  .detail-grid dd { margin: 0; overflow-wrap: anywhere; }
  .timeline { list-style: none; margin: 2px 0 0; padding: 0; display: flex; flex-direction: column; gap: 7px; }
  .timeline li { display: flex; gap: 8px; }
  .timeline-dot { width: 7px; height: 7px; border-radius: 50%; margin-top: 5px; background: var(--muted); flex: none; }
  .timeline-dot.submitted { background: var(--warn); }
  .timeline-dot.approved { background: var(--ok); }
  .timeline-dot.rejected { background: var(--err); }
  .timeline-main { min-width: 0; font-size: 12px; }
  .timeline-meta { color: var(--faint); font-size: 11px; margin-top: 1px; }
  .section-title { margin: 2px 0 0; color: var(--muted); font-size: 11px; font-weight: 550; }
  .toast {
    position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); z-index: 40;
    max-width: calc(100% - 28px); padding: 7px 11px; border-radius: 8px; font-size: 12px;
    background: #111827; color: #f9fafb; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  }
  .toast.err { background: #991b1b; }
  .loading { color: var(--muted); font-size: 12px; padding: 4px 1px; }
  @media (max-width: 620px) {
    .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .toolbar { flex-wrap: wrap; }
    .search { flex-basis: 100%; order: 3; }
  }
</style>
</head>
<body>
<div id="app" class="app">
  <header class="top">
    <div class="top-main">
      <h1 class="title">费用报销台账</h1>
      <div class="subtitle" id="subtitle">正在加载台账数据…</div>
    </div>
    <div class="top-actions">
      <button type="button" class="btn" id="refreshBtn">刷新</button>
      <button type="button" class="btn primary" id="newBtn">＋ 新建报销</button>
    </div>
  </header>

  <section class="stats" aria-label="费用概览">
    <div class="stat pending">
      <div class="stat-label">待审批</div>
      <div class="stat-value" id="statPendingAmount">¥0.00</div>
      <div class="stat-sub" id="statPendingCount">0 笔</div>
    </div>
    <div class="stat approved">
      <div class="stat-label">已通过</div>
      <div class="stat-value" id="statApprovedAmount">¥0.00</div>
      <div class="stat-sub" id="statApprovedCount">0 笔</div>
    </div>
    <div class="stat">
      <div class="stat-label">全部单据</div>
      <div class="stat-value" id="statTotalAmount">¥0.00</div>
      <div class="stat-sub" id="statTotalCount">0 笔</div>
    </div>
    <div class="stat rejected">
      <div class="stat-label">已驳回</div>
      <div class="stat-value" id="statRejectedAmount">¥0.00</div>
      <div class="stat-sub" id="statRejectedCount">0 笔</div>
    </div>
  </section>

  <div class="toolbar">
    <div class="tabs" role="tablist" aria-label="状态筛选" id="statusTabs">
      <button type="button" class="tab active" data-status="all" role="tab" aria-selected="true">全部</button>
      <button type="button" class="tab" data-status="submitted" role="tab" aria-selected="false">待审批</button>
      <button type="button" class="tab" data-status="draft" role="tab" aria-selected="false">草稿</button>
      <button type="button" class="tab" data-status="approved" role="tab" aria-selected="false">已通过</button>
      <button type="button" class="tab" data-status="rejected" role="tab" aria-selected="false">已驳回</button>
    </div>
    <input class="search" id="search" type="search" placeholder="搜索编号、标题、提交人…" aria-label="搜索报销单">
    <select class="select" id="categoryFilter" aria-label="分类筛选">
      <option value="all">全部分类</option>
      <option value="travel">差旅</option>
      <option value="meals">餐饮</option>
      <option value="office">办公用品</option>
      <option value="software">软件订阅</option>
      <option value="training">培训</option>
      <option value="marketing">市场活动</option>
      <option value="other">其他</option>
    </select>
  </div>

  <div id="alert" class="alert hidden" role="alert"></div>

  <section class="table-card" aria-label="报销单列表">
    <div class="table-wrap">
      <table>
        <colgroup>
          <col style="width: 27%">
          <col style="width: 10%">
          <col style="width: 14%">
          <col style="width: 12%">
          <col style="width: 13%">
          <col style="width: 24%">
        </colgroup>
        <thead>
          <tr>
            <th>报销事项</th>
            <th>分类</th>
            <th>提交人</th>
            <th>费用日期</th>
            <th class="num">金额</th>
            <th class="num">状态 / 操作</th>
          </tr>
        </thead>
        <tbody id="tbody"></tbody>
      </table>
      <div id="empty" class="empty hidden">暂无符合条件的报销单</div>
    </div>
    <footer class="pager">
      <span id="pagerInfo">共 0 条</span>
      <span class="pager-actions">
        <button type="button" class="btn small" id="prevBtn">上一页</button>
        <button type="button" class="btn small" id="nextBtn">下一页</button>
      </span>
    </footer>
  </section>
  <div id="loading" class="loading hidden" role="status">正在刷新台账…</div>
</div>

<div id="overlay" class="overlay hidden">
  <div class="modal" role="dialog" aria-modal="true" id="modal">
    <div class="modal-head">
      <h2 id="modalTitle">标题</h2>
      <button type="button" class="modal-x" id="modalClose" aria-label="关闭">×</button>
    </div>
    <div class="modal-body" id="modalBody"></div>
  </div>
</div>

<div id="toast" class="toast hidden" role="status"></div>

<script>
(function () {
  'use strict';

  var pending = new Map();
  var nextId = 1;
  var booted = false;
  var refreshTimer = null;

  function post(msg) {
    window.parent.postMessage(msg, '*');
  }

  function request(method, params) {
    var id = nextId++;
    return new Promise(function (resolve) {
      pending.set(id, resolve);
      var msg = { jsonrpc: '2.0', id: id, method: method };
      if (params !== undefined) msg.params = params;
      post(msg);
    });
  }

  function notify(method, params) {
    var msg = { jsonrpc: '2.0', method: method };
    if (params !== undefined) msg.params = params;
    post(msg);
  }

  function scheduleRefresh() {
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      refreshTimer = null;
      refreshData();
    }, 180);
  }

  window.addEventListener('message', function (ev) {
    var m = ev.data;
    if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0') return;
    if (m.id !== undefined && pending.has(m.id)) {
      var resolve = pending.get(m.id);
      pending.delete(m.id);
      resolve(m);
      return;
    }
    if (m.method === 'ui/notifications/tool-result' && booted) scheduleRefresh();
  });

  function callTool(name, args) {
    return request('tools/call', { name: name, arguments: args || {} }).then(function (r) {
      if (r.error) throw new Error(r.error.message || 'Tool call failed');
      var result = r.result || {};
      if (result.isError) {
        var errText = (result.content || []).map(function (c) { return c && c.type === 'text' ? c.text : ''; }).join('\\n');
        throw new Error(errText || 'Tool call failed');
      }
      var text = (result.content || []).map(function (c) { return c && c.type === 'text' ? c.text : ''; }).filter(Boolean).join('\\n');
      try {
        return JSON.parse(text);
      } catch (e) {
        return { text: text };
      }
    });
  }

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  var CATEGORY_LABELS = {
    travel: '差旅', meals: '餐饮', office: '办公用品', software: '软件订阅',
    training: '培训', marketing: '市场活动', other: '其他'
  };
  var STATUS_LABELS = { draft: '草稿', submitted: '待审批', approved: '已通过', rejected: '已驳回' };
  var ACTION_LABELS = {
    created: '创建草稿', updated: '修改草稿', submitted: '提交审批', resubmitted: '重新提交',
    approved: '审批通过', rejected: '审批驳回'
  };
  var CATEGORY_ORDER = ['travel', 'meals', 'office', 'software', 'training', 'marketing', 'other'];

  var state = {
    status: 'all', category: 'all', query: '',
    offset: 0, limit: 6, total: 0,
    items: [], summary: null, loading: false,
    detail: null
  };

  function $(id) { return document.getElementById(id); }

  function money(v) {
    var n = Number(v);
    if (!isFinite(n)) return '¥' + String(v);
    return '¥' + n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function timeText(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString('zh-CN', { hour12: false });
  }

  function todayInput() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }

  function toast(text, tone) {
    var el = $('toast');
    el.textContent = text;
    el.className = 'toast' + (tone === 'err' ? ' err' : '');
    el.classList.remove('hidden');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.classList.add('hidden'); }, 3200);
  }

  function showAlert(text) {
    var el = $('alert');
    if (!text) { el.classList.add('hidden'); el.textContent = ''; return; }
    el.textContent = text;
    el.classList.remove('hidden');
  }

  function setLoading(on) {
    state.loading = on;
    $('loading').classList.toggle('hidden', !on);
    $('refreshBtn').disabled = on;
  }

  function renderSummary(summary) {
    var counts = summary.counts || {};
    var amounts = summary.amounts || {};
    $('statPendingAmount').textContent = money(summary.pending ? summary.pending.amount : '0.00');
    $('statPendingCount').textContent = (summary.pending ? summary.pending.count : 0) + ' 笔';
    $('statApprovedAmount').textContent = money(amounts.approved || '0.00');
    $('statApprovedCount').textContent = (counts.approved || 0) + ' 笔';
    $('statTotalAmount').textContent = money(amounts.total || '0.00');
    $('statTotalCount').textContent = (counts.total || 0) + ' 笔';
    $('statRejectedAmount').textContent = money(amounts.rejected || '0.00');
    $('statRejectedCount').textContent = (counts.rejected || 0) + ' 笔';
    $('subtitle').textContent = '共 ' + (counts.total || 0) + ' 笔 · 合计 ' + money(amounts.total || '0.00') + ' · 本地 SQLite 持久化';
  }

  function renderRows() {
    var tbody = $('tbody');
    if (state.items.length === 0) {
      tbody.innerHTML = '';
      $('empty').classList.remove('hidden');
    } else {
      $('empty').classList.add('hidden');
      var html = '';
      for (var i = 0; i < state.items.length; i++) {
        var e = state.items[i];
        var cat = CATEGORY_LABELS[e.category] || e.category;
        var status = STATUS_LABELS[e.status] || e.status;
        var actionHtml = '';
        if (e.status === 'draft') {
          actionHtml = '<button type="button" class="btn small ok" data-action="submit" data-id="' + esc(e.id) + '">提交</button>';
        } else if (e.status === 'submitted') {
          actionHtml = '<button type="button" class="btn small ok" data-action="approve" data-id="' + esc(e.id) + '">通过</button>' +
            '<button type="button" class="btn small danger" data-action="reject" data-id="' + esc(e.id) + '">驳回</button>';
        } else if (e.status === 'rejected') {
          actionHtml = '<button type="button" class="btn small" data-action="submit" data-id="' + esc(e.id) + '">重提</button>';
        }
        var dept = e.department ? ' · ' + e.department : '';
        html += '<tr data-id="' + esc(e.id) + '">' +
          '<td class="cell-title"><div class="name">' + esc(e.title) + '</div><div class="meta">' + esc(e.id) + (e.note ? ' · ' + esc(e.note) : '') + '</div></td>' +
          '<td class="cell-muted">' + esc(cat) + '</td>' +
          '<td class="cell-muted">' + esc(e.submitter + dept) + '</td>' +
          '<td class="cell-muted">' + esc(e.expenseDate) + '</td>' +
          '<td class="num amount">' + esc(money(e.amount)) + '</td>' +
          '<td><div class="actions"><span class="badge ' + esc(e.status) + '">' + esc(status) + '</span>' + actionHtml + '</div></td>' +
          '</tr>';
      }
      tbody.innerHTML = html;
    }
    var pages = Math.max(1, Math.ceil(state.total / state.limit));
    var page = Math.floor(state.offset / state.limit) + 1;
    $('pagerInfo').textContent = '第 ' + page + ' / ' + pages + ' 页 · 共 ' + state.total + ' 条';
    $('prevBtn').disabled = state.offset <= 0;
    $('nextBtn').disabled = state.offset + state.limit >= state.total;
  }

  function refreshData() {
    if (state.loading) return;
    setLoading(true);
    showAlert('');
    var params = { limit: state.limit, offset: state.offset, sort: 'date_desc' };
    if (state.status !== 'all') params.status = state.status;
    if (state.category !== 'all') params.category = state.category;
    var q = state.query.trim();
    if (q !== '') params.query = q;
    Promise.all([callTool('expense_list', params), callTool('expense_summary', {})]).then(function (res) {
      var list = res[0];
      var summary = res[1];
      state.items = Array.isArray(list.items) ? list.items : [];
      state.total = Number(list.total) || 0;
      state.summary = summary;
      renderSummary(summary);
      renderRows();
      setLoading(false);
    }, function (err) {
      setLoading(false);
      showAlert('加载失败：' + (err && err.message ? err.message : String(err)));
    });
  }

  // ---- modal plumbing ----
  var modalClickHandler = null;
  var modalErrorText = '';
  function openModal(title, bodyHtml) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = bodyHtml;
    modalClickHandler = null;
    modalErrorText = '';
    $('overlay').classList.remove('hidden');
    var first = $('modalBody').querySelector('input, select, textarea');
    if (first) first.focus();
  }
  function closeModal() {
    $('overlay').classList.add('hidden');
    $('modalBody').innerHTML = '';
    modalClickHandler = null;
    modalErrorText = '';
  }
  function setModalError(text) {
    modalErrorText = text;
    var el = $('modalError');
    if (el) { el.textContent = text; el.classList.toggle('hidden', !text); }
  }
  function modalErrorHtml() {
    return '<div id="modalError" class="form-error hidden" role="alert"></div>';
  }

  // ---- new / edit form ----
  function categoryOptions(selected) {
    var out = '';
    for (var i = 0; i < CATEGORY_ORDER.length; i++) {
      var c = CATEGORY_ORDER[i];
      out += '<option value="' + c + '"' + (c === selected ? ' selected' : '') + '>' + esc(CATEGORY_LABELS[c]) + '</option>';
    }
    return out;
  }

  function openFormModal(expense) {
    var editing = !!expense;
    var e = expense || { title: '', amount: '', category: 'travel', submitter: '', department: '', expenseDate: todayInput(), note: '' };
    var html = '<form id="expenseForm" novalidate>' +
      '<div class="field"><label for="fTitle">报销事项</label><input id="fTitle" maxlength="120" placeholder="例如：上海客户现场差旅费" value="' + esc(e.title) + '"></div>' +
      '<div class="grid2">' +
        '<div class="field"><label for="fAmount">金额（CNY）</label><input id="fAmount" inputmode="decimal" placeholder="0.00" value="' + esc(e.amount) + '"></div>' +
        '<div class="field"><label for="fCategory">费用分类</label><select id="fCategory">' + categoryOptions(e.category) + '</select></div>' +
      '</div>' +
      '<div class="grid2">' +
        '<div class="field"><label for="fSubmitter">提交人</label><input id="fSubmitter" maxlength="60" placeholder="姓名" value="' + esc(e.submitter) + '"></div>' +
        '<div class="field"><label for="fDepartment">部门</label><input id="fDepartment" maxlength="60" placeholder="例如：研发部" value="' + esc(e.department) + '"></div>' +
      '</div>' +
      '<div class="grid2">' +
        '<div class="field"><label for="fDate">费用日期</label><input id="fDate" type="date" value="' + esc(e.expenseDate) + '"></div>' +
        '<div class="field"><label>合计预览</label><div id="fPreview" class="cell-muted" style="padding-top:6px">' + esc(money(e.amount || '0')) + '</div></div>' +
      '</div>' +
      '<div class="field"><label for="fNote">备注</label><textarea id="fNote" maxlength="500" placeholder="可选：事由、票据说明等">' + esc(e.note) + '</textarea></div>' +
      modalErrorHtml() +
      '<div class="modal-foot">' +
        '<button type="button" class="btn" data-modal-cancel="1">取消</button>' +
        (editing
          ? '<button type="button" class="btn primary" id="saveEditBtn">保存草稿</button>'
          : '<button type="button" class="btn primary" id="saveDraftBtn">保存草稿</button><button type="button" class="btn primary" id="saveSubmitBtn">提交审批</button>') +
      '</div></form>';
    openModal(editing ? '编辑报销单 · ' + e.id : '新建报销单', html);
    var amountInput = $('fAmount');
    amountInput.addEventListener('input', function () {
      $('fPreview').textContent = money(amountInput.value || '0');
    });
    modalClickHandler = function (ev) {
      var cancel = ev.target.closest ? ev.target.closest('[data-modal-cancel]') : null;
      if (cancel) { closeModal(); return; }
      var saveDraft = ev.target.closest ? ev.target.closest('#saveDraftBtn') : null;
      var saveSubmit = ev.target.closest ? ev.target.closest('#saveSubmitBtn') : null;
      var saveEdit = ev.target.closest ? ev.target.closest('#saveEditBtn') : null;
      if (!saveDraft && !saveSubmit && !saveEdit) return;
      var title = $('fTitle').value.trim();
      var amount = $('fAmount').value.trim();
      var category = $('fCategory').value;
      var submitter = $('fSubmitter').value.trim();
      var department = $('fDepartment').value.trim();
      var expenseDate = $('fDate').value;
      var note = $('fNote').value.trim();
      if (title.length < 2) { setModalError('请填写至少 2 个字符的报销事项'); return; }
      if (!/^(0|[1-9]\\d{0,6})(\\.\\d{1,2})?$/.test(amount) || Number(amount) <= 0) { setModalError('金额需为正数，最多两位小数，例如 1280.50'); return; }
      if (submitter === '') { setModalError('请填写提交人'); return; }
      if (!expenseDate) { setModalError('请选择费用日期'); return; }
      var buttons = $('modalBody').querySelectorAll('button');
      for (var i = 0; i < buttons.length; i++) buttons[i].disabled = true;
      setModalError('');
      var args = { title: title, amount: amount, category: category, submitter: submitter, department: department, expenseDate: expenseDate, note: note };
      var op;
      if (editing) {
        args.id = e.id;
        op = callTool('expense_update', args);
      } else {
        args.submit = !!saveSubmit;
        op = callTool('expense_create', args);
      }
      op.then(function () {
        closeModal();
        toast(editing ? '草稿已保存' : (saveSubmit ? '报销单已提交审批' : '草稿已保存'));
        refreshData();
      }, function (err) {
        for (var j = 0; j < buttons.length; j++) buttons[j].disabled = false;
        setModalError(err && err.message ? err.message : String(err));
      });
    };
  }

  // ---- decision modal (approve / reject) ----
  function openDecisionModal(expense, action) {
    var isReject = action === 'reject';
    var html = '<div class="cell-muted">' + esc(expense.id) + ' · ' + esc(expense.title) + '</div>' +
      '<div class="amount">' + esc(money(expense.amount)) + ' · ' + esc(CATEGORY_LABELS[expense.category] || expense.category) + '</div>' +
      '<div class="field"><label for="dApprover">审批人</label><input id="dApprover" maxlength="60" value="财务管理员"></div>' +
      '<div class="field"><label for="dComment">' + (isReject ? '驳回原因（必填）' : '审批意见（可选）') + '</label><textarea id="dComment" maxlength="500" placeholder="' + (isReject ? '请说明驳回原因' : '可填写审批备注') + '"></textarea></div>' +
      modalErrorHtml() +
      '<div class="modal-foot">' +
        '<button type="button" class="btn" data-modal-cancel="1">取消</button>' +
        '<button type="button" class="btn ' + (isReject ? 'danger' : 'ok') + '" id="decisionConfirm">' + (isReject ? '确认驳回' : '确认通过') + '</button>' +
      '</div>';
    openModal(isReject ? '驳回报销单' : '通过报销单', html);
    modalClickHandler = function (ev) {
      var cancel = ev.target.closest ? ev.target.closest('[data-modal-cancel]') : null;
      if (cancel) { closeModal(); return; }
      var confirm = ev.target.closest ? ev.target.closest('#decisionConfirm') : null;
      if (!confirm) return;
      var approver = $('dApprover').value.trim();
      var comment = $('dComment').value.trim();
      if (approver === '') { setModalError('请填写审批人'); return; }
      if (isReject && comment === '') { setModalError('驳回必须填写原因'); return; }
      confirm.disabled = true;
      setModalError('');
      var args = isReject
        ? { id: expense.id, approver: approver, reason: comment }
        : { id: expense.id, approver: approver, comment: comment };
      callTool(isReject ? 'expense_reject' : 'expense_approve', args).then(function () {
        closeModal();
        toast(isReject ? '已驳回报销单' : '已通过报销单');
        refreshData();
      }, function (err) {
        confirm.disabled = false;
        setModalError(err && err.message ? err.message : String(err));
      });
    };
  }

  // ---- detail modal ----
  function openDetailModal(id) {
    openModal('报销单详情', '<div id="detailLoading" class="loading">正在加载详情…</div>' + modalErrorHtml());
    callTool('expense_get', { id: id }).then(function (res) {
      var e = res.expense;
      var events = res.events || [];
      var timeline = '';
      for (var i = 0; i < events.length; i++) {
        var ev = events[i];
        timeline += '<li><span class="timeline-dot ' + esc(ev.toStatus) + '"></span><div class="timeline-main">' +
          '<div>' + esc(ACTION_LABELS[ev.action] || ev.action) + ' · ' + esc(ev.actor) + '</div>' +
          (ev.comment ? '<div>' + esc(ev.comment) + '</div>' : '') +
          '<div class="timeline-meta">' + esc(timeText(ev.createdAt)) + ' · ' + esc(STATUS_LABELS[ev.fromStatus] || '无') + ' → ' + esc(STATUS_LABELS[ev.toStatus] || ev.toStatus) + '</div>' +
          '</div></li>';
      }
      var actions = '';
      if (e.status === 'draft') actions = '<button type="button" class="btn" data-detail-action="edit" data-id="' + esc(e.id) + '">编辑草稿</button><button type="button" class="btn primary" data-detail-action="submit" data-id="' + esc(e.id) + '">提交审批</button>';
      else if (e.status === 'submitted') actions = '<button type="button" class="btn danger" data-detail-action="reject" data-id="' + esc(e.id) + '">驳回</button><button type="button" class="btn ok" data-detail-action="approve" data-id="' + esc(e.id) + '">通过</button>';
      else if (e.status === 'rejected') actions = '<button type="button" class="btn primary" data-detail-action="submit" data-id="' + esc(e.id) + '">重新提交</button>';
      var html = '<div class="cell-title"><div class="name">' + esc(e.title) + '</div><div class="meta">' + esc(e.id) + ' · <span class="badge ' + esc(e.status) + '">' + esc(STATUS_LABELS[e.status] || e.status) + '</span></div></div>' +
        '<dl class="detail-grid">' +
          '<dt>金额</dt><dd class="amount">' + esc(money(e.amount)) + '</dd>' +
          '<dt>分类</dt><dd>' + esc(CATEGORY_LABELS[e.category] || e.category) + '</dd>' +
          '<dt>提交人</dt><dd>' + esc(e.submitter + (e.department ? ' · ' + e.department : '')) + '</dd>' +
          '<dt>费用日期</dt><dd>' + esc(e.expenseDate) + '</dd>' +
          '<dt>备注</dt><dd>' + esc(e.note || '—') + '</dd>' +
          '<dt>创建时间</dt><dd>' + esc(timeText(e.createdAt)) + '</dd>' +
        '</dl>' +
        '<div class="section-title">审批记录</div>' +
        '<ul class="timeline">' + (timeline || '<li class="cell-muted">暂无记录</li>') + '</ul>' +
        modalErrorHtml() +
        '<div class="modal-foot">' + actions + '<button type="button" class="btn" id="detailCloseBtn">关闭</button></div>';
      $('modalBody').innerHTML = html;
      modalClickHandler = function (ev) {
        var t = ev.target;
        if (!t || !t.closest) return;
        if (t.closest('#detailCloseBtn')) { closeModal(); return; }
        var btn = t.closest('[data-detail-action]');
        if (!btn) return;
        var act = btn.getAttribute('data-detail-action');
        var eid = btn.getAttribute('data-id');
        var item = e;
        if (act === 'edit') { closeModal(); openFormModal(item); }
        else if (act === 'approve' || act === 'reject') openDecisionModal(item, act);
        else if (act === 'submit') submitExpense(item, { refreshDetail: false });
      };
    }, function (err) {
      $('modalBody').innerHTML = '<div class="form-error">' + esc(err && err.message ? err.message : String(err)) + '</div><div class="modal-foot"><button type="button" class="btn" id="detailCloseBtn">关闭</button></div>';
      modalClickHandler = function (ev) {
        if (ev.target && ev.target.closest && ev.target.closest('#detailCloseBtn')) closeModal();
      };
    });
  }

  function submitExpense(expense, opts) {
    var actor = expense.submitter || '提交人';
    callTool('expense_submit', { id: expense.id, actor: actor }).then(function () {
      if (!opts || opts.closeDetail !== false) closeModal();
      toast('已提交审批');
      refreshData();
    }, function (err) {
      toast(err && err.message ? err.message : String(err), 'err');
    });
  }

  // ---- page event wiring ----
  $('refreshBtn').addEventListener('click', function () { refreshData(); });
  $('newBtn').addEventListener('click', function () { openFormModal(null); });
  $('modalClose').addEventListener('click', closeModal);
  $('modalBody').addEventListener('click', function (ev) { if (modalClickHandler) modalClickHandler(ev); });
  $('overlay').addEventListener('click', function (ev) { if (ev.target === $('overlay')) closeModal(); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !$('overlay').classList.contains('hidden')) closeModal();
  });

  $('statusTabs').addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-status]') : null;
    if (!btn) return;
    state.status = btn.getAttribute('data-status');
    state.offset = 0;
    var tabs = $('statusTabs').querySelectorAll('[data-status]');
    for (var i = 0; i < tabs.length; i++) {
      var active = tabs[i] === btn;
      tabs[i].classList.toggle('active', active);
      tabs[i].setAttribute('aria-selected', active ? 'true' : 'false');
    }
    refreshData();
  });
  $('categoryFilter').addEventListener('change', function (ev) {
    state.category = ev.target.value;
    state.offset = 0;
    refreshData();
  });
  var searchTimer = null;
  $('search').addEventListener('input', function (ev) {
    var value = ev.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      state.query = value;
      state.offset = 0;
      refreshData();
    }, 300);
  });
  $('prevBtn').addEventListener('click', function () {
    state.offset = Math.max(0, state.offset - state.limit);
    refreshData();
  });
  $('nextBtn').addEventListener('click', function () {
    if (state.offset + state.limit < state.total) {
      state.offset += state.limit;
      refreshData();
    }
  });
  $('tbody').addEventListener('click', function (ev) {
    var target = ev.target;
    if (!target || !target.closest) return;
    var actionBtn = target.closest('[data-action]');
    var row = target.closest('tr[data-id]');
    if (!row) return;
    var id = row.getAttribute('data-id');
    var item = null;
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === id) { item = state.items[i]; break; }
    }
    if (actionBtn) {
      if (!item) return;
      var action = actionBtn.getAttribute('data-action');
      if (action === 'approve' || action === 'reject') openDecisionModal(item, action);
      else if (action === 'submit') submitExpense(item, { closeDetail: false });
      return;
    }
    openDetailModal(id);
  });

  // ---- MCP Apps handshake + initial load ----
  (async function boot() {
    try {
      var init = await request('ui/initialize', {
        appInfo: { name: 'expense-ledger-ui', version: '1.0.0' },
        protocolVersion: '2026-01-26'
      });
      if (init.error) {
        showAlert('初始化失败：' + (init.error.message || JSON.stringify(init.error)));
        return;
      }
      notify('ui/notifications/initialized');
      booted = true;
      refreshData();
    } catch (err) {
      showAlert('初始化失败：' + (err && err.message ? err.message : String(err)));
    }
  })();
})();
</script>
</body>
</html>`;
