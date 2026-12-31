// Spending dashboard frontend — fetches ledger, renders charts + tables.
let rows = [];
let spendingRows = [];
let incomeCoverage = new Map();
let charts = {};
let currentFiltered = [];
let sortState = { key: 'amount', dir: 'desc' };
let bankState = 'all';
let lastMonth = '';
let lastBank = 'all';
const PAGE_SIZE = 50;
let visibleCount = PAGE_SIZE;
let lastByCat = {};
const categoryColor = new Map();
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

const BUCKET = 'Chuyển khoản chung';
const CAT_COUNT = 6;
const INCOME_BANK = 'MBB';
const BANKS = ['MBB', 'VietinBank'];
const CREDIT_TYPES = new Map([
  ['income', 'Thu nhập'],
  ['refund', 'Hoàn tiền'],
  ['repayment', 'Hoàn nợ'],
  ['pending', 'Chờ ghi nhận'],
]);
const COVERAGE_STATUSES = new Set(['partial', 'observed', 'unknown']);
const CATEGORY_ICONS = new Map([
  ['Ăn uống', '🍜'],
  ['Mua sắm', '🛍️'],
  ['Đi lại', '🛵'],
  ['Giải trí', '🎮'],
  ['Y tế', '💊'],
  ['Du lịch', '✈️'],
  ['Gửi xe', '🅿️'],
  ['Bảo hiểm', '🛡️'],
  ['Gym', '🏋️'],
  ['Khác', '🏷️'],
  ['Chuyển khoản chung', '🔁'],
]);
const catIcon = (category) => CATEGORY_ICONS.get(category) || '📦';
const catChip = (category) =>
  `<span class="cat-chip"><span class="cat-emoji" aria-hidden="true">${catIcon(category)}</span>${escapeHtml(category)}</span>`;
const amountArrow = (kind) =>
  `<span class="amt-arrow ${kind}" aria-hidden="true">${kind === 'up' ? '↑' : '↓'}</span>`;
const INCOME_ARROW = new Map([['income', 'up'], ['refund', 'up'], ['repayment', 'down'], ['pending', 'neutral']]);

function assignCategoryColors(categories) {
  const next = new Map();
  categories.forEach((c, i) => next.set(c, `--cat-${(i % CAT_COUNT) + 1}`));
  categoryColor.clear();
  next.forEach((v, k) => categoryColor.set(k, v));
}

async function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

async function load() {
  const [r, c, b] = await Promise.all([
    fetch('/api/ledger'),
    fetch('/api/income-coverage'),
    fetch('/api/budget'),
  ]);
  rows = await r.json();
  const coveragePayload = await c.json();
  const budgetPayload = await b.json();
  serverBudget = budgetPayload && budgetPayload.budget > 0 ? budgetPayload.budget : null;
  if (serverBudget === null) migrateLegacyBudget();
  incomeCoverage = new Map(
    Object.entries(coveragePayload.months || {})
      .filter(([, status]) => COVERAGE_STATUSES.has(status))
      .map(([month, status]) => [month, status]),
  );
  spendingRows = rows.filter((r) => r.type !== 'income' && r.type !== 'refund' && r.type !== 'repayment' && r.type !== 'pending');
  populateMonthSelect();
  populateCategorySelect();
  bindEvents();
  render();
}

function populateMonthSelect() {
  const sel = document.getElementById('month-select');
  const current = sel.value;
  const months = [...new Set(rows.map((r) => r.date.slice(0, 7)))].sort().reverse();
  sel.innerHTML = months.map((m) => `<option value="${m}">${formatMonthShort(m)}</option>`).join('');
  if (months.includes(current)) sel.value = current;
  else if (months.length) sel.value = months[0];
}

function populateCategorySelect() {
  const sel = document.getElementById('category-select');
  const current = sel.value;
  const categories = [...new Set(spendingRows.map((r) => r.category).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'vi'));
  assignCategoryColors(categories);
  sel.innerHTML = '<option value="all">Tất cả</option>' +
    categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  if (categories.includes(current)) sel.value = current;
  else sel.value = 'all';
}

function filterRows(opts = {}) {
  const month = opts.month ?? document.getElementById('month-select').value;
  const category = opts.category ?? document.getElementById('category-select').value;
  const from = opts.from ?? document.getElementById('date-from').value;
  const to = opts.to ?? document.getElementById('date-to').value;
  const merchant = opts.merchant ?? document.getElementById('merchant-search').value.trim();
  const needle = stripDiacritics(merchant).toLowerCase();
  return spendingRows.filter((r) => {
    if (month && r.date.slice(0, 7) !== month) return false;
    if (category !== 'all' && r.category !== category) return false;
    if (from && r.date < from) return false;
    if (to && r.date > to) return false;
    if (needle && !stripDiacritics(r.merchant).toLowerCase().includes(needle)) return false;
    if (bankState !== 'all' && r.bank !== bankState) return false;
    return true;
  });
}

function bindEvents() {
  if (bindEvents.done) return;
  bindEvents.done = true;
  document.getElementById('month-select').addEventListener('change', render);
  document.getElementById('category-select').addEventListener('change', render);
  document.getElementById('merchant-search').addEventListener('input', render);
  document.getElementById('date-from').addEventListener('change', render);
  document.getElementById('date-to').addEventListener('change', render);
  document.getElementById('filter-clear').addEventListener('click', () => {
    document.getElementById('category-select').value = 'all';
    document.getElementById('date-from').value = '';
    document.getElementById('date-to').value = '';
    document.getElementById('merchant-search').value = '';
    render();
  });
  document.querySelectorAll('#bank-segment [data-bank]').forEach((btn) => {
    btn.addEventListener('click', () => {
      bankState = btn.dataset.bank;
      document.querySelectorAll('#bank-segment [data-bank]').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      render();
    });
  });
  const filterToggle = document.getElementById('filter-toggle');
  const filterPanel = document.getElementById('filter-panel');
  filterToggle.addEventListener('click', () => {
    const expanded = filterToggle.getAttribute('aria-expanded') === 'true';
    filterToggle.setAttribute('aria-expanded', String(!expanded));
    filterPanel.hidden = expanded;
  });
  document.querySelectorAll('#txn-sortbar [data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sortState = { key: btn.dataset.sort, dir: sortState.key === btn.dataset.sort && sortState.dir === 'desc' ? 'asc' : 'desc' };
      visibleCount = PAGE_SIZE;
      render();
    });
  });
  document.querySelectorAll('#txn-table [data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      sortState = { key: th.dataset.sort, dir: sortState.key === th.dataset.sort && sortState.dir === 'desc' ? 'asc' : 'desc' };
      visibleCount = PAGE_SIZE;
      render();
    });
  });
  document.getElementById('txn-more').addEventListener('click', (e) => {
    if (e.target.closest('button')) {
      visibleCount += PAGE_SIZE;
      render();
    }
  });
  // Row actions (exclude / re-assign) — delegated, survives table re-render.
  document.getElementById('txn-body').addEventListener('click', onTxnActionClick);
  document.getElementById('txn-body').addEventListener('change', onTxnActionChange);
  document.getElementById('txn-list').addEventListener('click', onTxnActionClick);
  document.getElementById('txn-list').addEventListener('change', onTxnActionChange);
  document.getElementById('toast-wrap').addEventListener('click', (e) => {
    const btn = e.target.closest('button.toast-undo');
    if (!btn) return;
    const { merchant, bank, date, amount } = btn.dataset;
    document.getElementById('toast-wrap').innerHTML = '';
    fetch('/api/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchant, bank, date, amount: Number(amount) }),
    }).then((res) => { if (res.ok) load(); });
  });
  // Quick-add modal.
  document.getElementById('add-btn').addEventListener('click', openAddModal);
  document.getElementById('add-form').addEventListener('submit', submitAdd);
  document.querySelectorAll('#add-modal [data-close]').forEach((b) => b.addEventListener('click', closeAddModal));
  document.getElementById('add-modal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeAddModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('add-modal').hidden) closeAddModal();
  });
  document.getElementById('budget-edit').addEventListener('click', () => {
    if (typeof prompt !== 'function') return;
    const v = prompt('Ngân sách tháng (VND):', String(getBudget()));
    const n = parseAmountClient(v || '');
    if (n && n > 0) {
      fetch('/api/budget', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ budget: n }),
      }).then((res) => {
        if (!res.ok) return;
        serverBudget = n;
        renderBudget(lastMonth);
      });
    }
  });
  // NOTE: #theme-toggle is owned by theme.js (global delegation) — do not bind here.
}

function onTxnActionClick(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const { action, merchant, bank, date, amount } = btn.dataset;
  if (action === 'exclude') {
    btn.disabled = true;
    fetch('/api/exclude', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchant, bank, date, amount: Number(amount) }),
    }).then((res) => {
      if (!res.ok) return null;
      load();
      showToast(`Đã loại "${merchant}" khỏi tính`, { merchant, bank, date, amount });
      return null;
    }).finally(() => { btn.disabled = false; });
  }
}

let toastTimer = null;
function showToast(message, undo) {
  const wrap = document.getElementById('toast-wrap');
  wrap.innerHTML = undo
    ? `<div class="toast" role="status"><span>${escapeHtml(message)}</span><button type="button" class="toast-undo" data-merchant="${escapeHtml(undo.merchant)}" data-bank="${escapeHtml(undo.bank)}" data-date="${undo.date}" data-amount="${undo.amount}">Hoàn tác</button></div>`
    : `<div class="toast" role="status"><span>${escapeHtml(message)}</span></div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { wrap.innerHTML = ''; }, 6000);
  if (toastTimer && toastTimer.unref) toastTimer.unref();
}

function onTxnActionChange(e) {
  const sel = e.target.closest('select[data-action="assign"]');
  if (!sel) return;
  const { merchant, bank } = sel.dataset;
  fetch('/api/assign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ merchant, bank, category: sel.value }),
  }).then((res) => (res.ok ? load() : null));
}

function openAddModal() {
  const modal = document.getElementById('add-modal');
  document.getElementById('add-error').textContent = '';
  document.getElementById('add-merchant').value = '';
  document.getElementById('add-amount').value = '';
  document.getElementById('add-source').value = '';
  document.getElementById('add-date').value = new Date().toISOString().slice(0, 10);
  const cats = [...categoryColor.keys()].sort((a, b) => a.localeCompare(b, 'vi'));
  document.getElementById('add-category').innerHTML = cats
    .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
    .join('');
  modal.hidden = false;
  document.getElementById('add-merchant').focus();
}

function closeAddModal() {
  document.getElementById('add-modal').hidden = true;
}

function parseAmountClient(v) {
  const s = String(v).replace(/[.,\s]/g, '');
  if (!/^\d+$/.test(s)) return null;
  return Number(s);
}

async function submitAdd(e) {
  e.preventDefault();
  const merchant = document.getElementById('add-merchant').value.trim();
  const amount = parseAmountClient(document.getElementById('add-amount').value);
  const date = document.getElementById('add-date').value;
  const category = document.getElementById('add-category').value;
  const bank = document.getElementById('add-bank').value;
  const source = document.getElementById('add-source').value.trim();
  const err = document.getElementById('add-error');
  err.textContent = '';
  if (!merchant) { err.textContent = 'Nhập mô tả giao dịch.'; return; }
  if (amount === null || amount <= 0) { err.textContent = 'Số tiền không hợp lệ (số nguyên dương, VND).'; return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { err.textContent = 'Ngày không hợp lệ.'; return; }
  const res = await fetch('/api/add', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ merchant, amount, date, category, bank, source }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { err.textContent = data.detail || 'Không thêm được giao dịch.'; return; }
  closeAddModal();
  await load();
}

function formatMonthShort(month) {
  const [y, m] = month.split('-');
  return `${m}/${y}`;
}

function formatVND(n) {
  return n.toLocaleString('vi-VN') + ' ₫';
}

function stripDiacritics(value) {
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hexToRgba(hex, alpha) {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(f.slice(0, 6), 16);
  if (Number.isNaN(n)) return `rgba(136, 136, 136, ${alpha})`;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function render() {
  const month = document.getElementById('month-select').value;
  lastMonth = month;
  lastBank = bankState;
  const filtered = filterRows();
  currentFiltered = filtered;
  const total = filtered.reduce((s, r) => s + r.amount, 0);
  const byCat = {};
  filtered.forEach((r) => {
    byCat[r.category] = (byCat[r.category] || 0) + r.amount;
  });
  lastByCat = byCat;
  const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];

  const monthText = month ? formatMonthShort(month) : '—';
  document.getElementById('summary-month').textContent = monthText;
  document.getElementById('stat-total').textContent = formatVND(total);
  document.getElementById('stat-count').textContent = filtered.length;
  document.getElementById('stat-avg').textContent = filtered.length
    ? formatVND(Math.round(total / filtered.length))
    : '—';
  document.getElementById('stat-top').textContent = top ? top[0] : '—';
  document.getElementById('stat-top-amount').textContent = top ? formatVND(top[1]) : '';
  document.getElementById('month-label').textContent = monthText;
  document.getElementById('month-label-2').textContent = monthText;
  document.getElementById('month-label-3').textContent = monthText;
  document.getElementById('cum-label').textContent = monthText;
  const bucketTotal = byCat[BUCKET] || 0;
  const bucketLink = document.getElementById('bucket-link');
  bucketLink.hidden = !bucketTotal;
  if (bucketTotal) bucketLink.textContent = `Chuyển khoản chung: ${formatVND(bucketTotal)} →`;
  const activeFilters = [
    document.getElementById('category-select').value !== 'all',
    Boolean(document.getElementById('date-from').value),
    Boolean(document.getElementById('date-to').value),
    Boolean(document.getElementById('merchant-search').value.trim()),
    bankState !== 'all',
  ].filter(Boolean).length;
  const filterCount = document.getElementById('filter-count');
  filterCount.textContent = activeFilters ? String(activeFilters) : '';
  filterCount.hidden = !activeFilters;

  renderCategoryChart(filtered, month);
  renderCategoryDonut(filtered, month);
  renderTrendChart(month);
  renderCumulativeChart(month, bankState);
  renderTopList(filtered);
  renderTable(filtered);
  renderIncome(month);
  renderBudget(month);
  updatePendingBadge(month);
  refreshIcons();
}

let serverBudget = null;
const DEFAULT_BUDGET = 10000000;
function getBudget() {
  return serverBudget > 0 ? serverBudget : DEFAULT_BUDGET;
}

/* One-time migration: the budget used to live in localStorage (per-browser). */
function migrateLegacyBudget() {
  let legacy = null;
  try { legacy = Number(localStorage.getItem('spending-budget')); } catch (e) { /* private mode */ }
  if (!(legacy > 0)) return;
  serverBudget = legacy;
  fetch('/api/budget', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ budget: legacy }),
  }).catch(() => {});
}

/* Monthly budget bar: month spend (bank filter only — filters are for the
   tables) against the budget, stored server-side via /api/budget. */
function renderBudget(month) {
  const monthSpend = spendingRows
    .filter((r) => (!month || r.date.slice(0, 7) === month) && (bankState === 'all' || r.bank === bankState))
    .reduce((s, r) => s + r.amount, 0);
  const budget = getBudget();
  const pct = budget > 0 ? Math.round((monthSpend / budget) * 100) : 0;
  document.getElementById('budget-month').textContent = month ? formatMonthShort(month) : '—';
  document.getElementById('budget-spent').textContent = formatVND(monthSpend);
  const left = budget - monthSpend;
  document.getElementById('budget-left').textContent =
    left >= 0 ? `còn ${formatVND(left)}` : `vượt ${formatVND(-left)}`;
  document.getElementById('budget-pct').textContent = `${pct}%`;
  const badge = document.getElementById('budget-pct');
  if (badge.classList) {
    badge.classList.toggle('warn', pct >= 70 && pct < 100);
    badge.classList.toggle('over', pct >= 100);
  }
  const bar = document.getElementById('budget-bar');
  bar.style.width = `${Math.min(100, pct)}%`;
  if (bar.classList) {
    bar.classList.toggle('warn', pct >= 70 && pct < 100);
    bar.classList.toggle('over', pct >= 100);
  }
}

function updatePendingBadge(month) {
  const el = document.getElementById('pending-badge');
  const n = rows.filter((r) => r.type === 'pending' && (!month || r.date.slice(0, 7) === month)).length;
  el.textContent = n ? String(n) : '';
  el.hidden = !n;
}

function renderCategoryChart(filtered, month) {
  const el = document.getElementById('category-chart');
  if (!month) {
    if (charts.cat) { charts.cat.destroy(); charts.cat = null; }
    return;
  }
  const byCat = {};
  filtered.forEach((r) => {
    byCat[r.category] = (byCat[r.category] || 0) + r.amount;
  });
  const entries = Object.entries(byCat).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const monthTotal = entries.reduce((s, [, v]) => s + v, 0);
  const visible = entries.filter(([, v]) => v >= 0.01 * monthTotal);
  if (charts.cat) { charts.cat.destroy(); charts.cat = null; }
  if (!visible.length) return;
  const labels = visible.map(([c]) => c);
  const data = visible.map(([, v]) => v);
  const colors = visible.map(([c]) => cssVar(categoryColor.get(c) || '--cat-6'));
  charts.cat = new Chart(el, {
    type: 'bar',
    data: {
      labels,
      datasets: [{ data, backgroundColor: colors, borderRadius: 4, maxBarThickness: 26 }],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => ' ' + formatVND(ctx.raw),
          },
        },
      },
      scales: {
        x: { ticks: { callback: (v) => (v >= 1e6 ? (v / 1e6) + 'M' : v >= 1e3 ? (v / 1e3) + 'k' : v) } },
        y: { ticks: { autoSkip: false } },
      },
    },
  });
}

// Doughnut beside the bar chart: share of the month by category with the month
// total in the middle. Same >=1% visibility rule so the two never disagree.
const donutCenterPlugin = {
  id: 'donutCenter',
  afterDraw(chart, _args, opts) {
    const meta = chart.getDatasetMeta(0);
    if (!opts || !opts.text || !meta.data.length) return;
    const { x, y } = meta.data[0];
    const ctx = chart.ctx;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = cssVar('--color-ink');
    ctx.font = `700 15px ${Chart.defaults.font.family}`;
    ctx.fillText(opts.text, x, y - 8);
    ctx.fillStyle = cssVar('--color-muted');
    ctx.font = `500 11px ${Chart.defaults.font.family}`;
    ctx.fillText(opts.sub || '', x, y + 11);
    ctx.restore();
  },
};

function renderCategoryDonut(filtered, month) {
  const el = document.getElementById('category-donut');
  const wrap = el.parentElement;
  if (!month) {
    if (charts.donut) { charts.donut.destroy(); charts.donut = null; }
    if (wrap) wrap.hidden = true;
    return;
  }
  const byCat = {};
  const total = filtered.reduce((s, r) => s + r.amount, 0);
  filtered.forEach((r) => { byCat[r.category] = (byCat[r.category] || 0) + r.amount; });
  const entries = Object.entries(byCat).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const monthTotal = entries.reduce((s, [, v]) => s + v, 0);
  const visible = entries.filter(([, v]) => v >= 0.01 * monthTotal);
  if (charts.donut) { charts.donut.destroy(); charts.donut = null; }
  if (!visible.length) { if (wrap) wrap.hidden = true; return; }
  if (wrap) wrap.hidden = false;
  charts.donut = new Chart(el, {
    type: 'doughnut',
    data: {
      labels: visible.map(([c]) => c),
      datasets: [{
        data: visible.map(([, v]) => v),
        backgroundColor: visible.map(([c]) => cssVar(categoryColor.get(c) || '--cat-6')),
        borderColor: cssVar('--color-card'),
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '68%',
      animation: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const sum = ctx.dataset.data.reduce((a, b) => a + b, 0) || 1;
              return ` ${ctx.label}: ${formatVND(ctx.raw)} (${Math.round(ctx.raw / sum * 100)}%)`;
            },
          },
        },
        donutCenter: { text: formatVND(total), sub: 'tổng chi tháng' },
      },
    },
    plugins: [donutCenterPlugin],
  });
}

function renderTrendChart(selectedMonth) {
  const el = document.getElementById('trend-chart');
  if (!selectedMonth) {
    if (charts.trend) { charts.trend.destroy(); charts.trend = null; }
    return;
  }
  const months = [...new Set(rows.map((r) => r.date.slice(0, 7)))].sort();
  const windowMonths = months.slice(-6);
  const labels = windowMonths.map((m) => formatMonthShort(m));
  const spendData = windowMonths.map((m) =>
    spendingRows
      .filter((r) => r.date.slice(0, 7) === m && (bankState === 'all' || r.bank === bankState))
      .reduce((s, r) => s + r.amount, 0)
  );
  const incomeData = windowMonths.map((m) =>
    rows
      .filter((r) => r.type === 'income' && r.date.slice(0, 7) === m && r.bank === INCOME_BANK)
      .reduce((s, r) => s + r.amount, 0)
  );
  const selected = windowMonths.includes(selectedMonth) ? selectedMonth : windowMonths[windowMonths.length - 1];
  const selIdx = windowMonths.indexOf(selected);
  if (charts.trend) { charts.trend.destroy(); }
  charts.trend = new Chart(el, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Tổng chi tiêu',
          data: spendData,
          borderColor: cssVar('--c-spend'),
          backgroundColor: hexToRgba(cssVar('--c-spend'), 0.12),
          pointBackgroundColor: windowMonths.map((m, i) => (m === selected ? cssVar('--c-spend') : cssVar('--color-faint'))),
          pointRadius: windowMonths.map((m, i) => (m === selected ? 5 : 3)),
          pointHoverRadius: 6,
          tension: 0.3,
          fill: true,
        },
        {
          label: 'Thu nhập MBB',
          data: incomeData,
          borderColor: cssVar('--c-income'),
          pointBackgroundColor: windowMonths.map((m, i) => (m === selected ? cssVar('--c-income') : cssVar('--color-faint'))),
          pointRadius: windowMonths.map((m, i) => (m === selected ? 5 : 3)),
          pointHoverRadius: 6,
          tension: 0.3,
          borderDash: [5, 3],
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          position: 'bottom',
          labels: { usePointStyle: true, pointStyle: 'line', boxWidth: 24 },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => ` ${ctx.dataset.label}: ${formatVND(ctx.raw)}`,
          },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: { callback: (v) => (v >= 1e6 ? (v / 1e6) + 'M' : v >= 1e3 ? (v / 1e3) + 'k' : v) },
        },
      },
    },
  });
}

function renderCumulativeChart(month, bank) {
  const el = document.getElementById('cumulative-chart');
  if (!month) {
    if (charts.cum) { charts.cum.destroy(); charts.cum = null; }
    return;
  }
  const [y, m] = month.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const prevMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const prevDays = new Date(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1, 0).getDate();
  const cumFor = (mo, maxDay) => {
    const totals = new Array(maxDay).fill(0);
    spendingRows.forEach((r) => {
      if (r.date.slice(0, 7) !== mo) return;
      if (bank !== 'all' && r.bank !== bank) return;
      const d = Number(r.date.slice(8, 10));
      if (d >= 1 && d <= maxDay) totals[d - 1] += r.amount;
    });
    let run = 0;
    return totals.map((v) => (run += v));
  };
  const cur = cumFor(month, days);
  const prevRaw = cumFor(prevMonth, prevDays);
  const prev = Array.from({ length: days }, (_, i) => (i < prevRaw.length ? prevRaw[i] : null));
  const labels = Array.from({ length: days }, (_, i) => String(i + 1));
  if (charts.cum) { charts.cum.destroy(); }
  charts.cum = new Chart(el, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: formatMonthShort(month),
          data: cur,
          borderColor: cssVar('--c-spend'),
          backgroundColor: hexToRgba(cssVar('--c-spend'), 0.1),
          fill: true,
          pointRadius: 0,
          pointHoverRadius: 4,
          borderWidth: 2,
          tension: 0,
        },
        {
          label: formatMonthShort(prevMonth),
          data: prev,
          borderColor: cssVar('--color-faint'),
          borderDash: [4, 4],
          pointRadius: 0,
          pointHoverRadius: 4,
          borderWidth: 1.5,
          fill: false,
          spanGaps: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          position: 'bottom',
          labels: { usePointStyle: true, pointStyle: 'line', boxWidth: 24 },
        },
        tooltip: {
          callbacks: {
            title: (items) => `Ngày ${items[0].label}`,
            label: (ctx) => ` ${ctx.dataset.label}: ${formatVND(ctx.raw)}`,
          },
        },
      },
      scales: {
        x: { ticks: { maxTicksLimit: 10, autoSkip: true } },
        y: {
          beginAtZero: true,
          ticks: { callback: (v) => (v >= 1e6 ? (v / 1e6) + 'M' : v >= 1e3 ? (v / 1e3) + 'k' : v) },
        },
      },
    },
  });
}

function renderTopList(filtered) {
  const el = document.getElementById('top-list');
  const byMerchant = new Map();
  filtered.forEach((r) => {
    const e = byMerchant.get(r.merchant) || { amount: 0, count: 0 };
    e.amount += r.amount;
    e.count += 1;
    byMerchant.set(r.merchant, e);
  });
  const top = [...byMerchant.entries()].filter(([, v]) => v.amount > 0).sort((a, b) => b[1].amount - a[1].amount).slice(0, 5);
  const max = top.length ? top[0][1].amount : 1;
  el.innerHTML = top.length
    ? top
        .map(
          ([name, v]) => `
      <div>
        <div class="flex items-baseline justify-between gap-3">
          <span class="text-[0.85rem] truncate">${escapeHtml(name)}</span>
          <span class="text-[0.85rem] font-semibold num whitespace-nowrap">${formatVND(v.amount)}</span>
        </div>
        <div class="top-bar"><span style="width:${Math.max(4, Math.round((v.amount / max) * 100))}%"></span></div>
        <div class="text-[0.72rem] text-muted mt-0.5 num">${v.count} giao dịch</div>
      </div>`,
        )
        .join('')
    : '<p class="text-[0.8rem] text-muted">Chưa có dữ liệu trong kỳ đã lọc.</p>';
}

function sortValue(row, key) {
  if (key === 'amount') return row.amount;
  if (key === 'merchant') return row.merchant.localeCompare(row.merchant, 'vi');
  if (key === 'category') return row.category.localeCompare(row.category, 'vi');
  return row.date;
}

function updateSortIndicators() {
  document.querySelectorAll('#txn-table [data-sort]').forEach((th) => {
    th.setAttribute('aria-sort', th.dataset.sort === sortState.key ? (sortState.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    const ind = th.querySelector('.sort-indicator');
    if (ind) ind.textContent = th.dataset.sort === sortState.key ? (sortState.dir === 'asc' ? '↑' : '↓') : '';
  });
  document.querySelectorAll('#txn-sortbar [data-sort]').forEach((btn) => {
    const ind = btn.querySelector('.sort-indicator');
    if (ind) ind.textContent = btn.dataset.sort === sortState.key ? (sortState.dir === 'asc' ? ' ↑' : ' ↓') : '';
  });
}

function renderTable(filtered) {
  const key = sortState.key;
  const dir = sortState.dir === 'asc' ? 1 : -1;
  const sorted = [...filtered].sort((a, b) => {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    let cmp;
    if (typeof va === 'string') cmp = va.localeCompare(vb, 'vi');
    else cmp = va - vb;
    if (!cmp) cmp = a.date.localeCompare(b.date);
    return cmp * dir;
  });
  updateSortIndicators();
  const cats = [...categoryColor.keys()];
  const body = document.getElementById('txn-body');
  body.innerHTML = sorted
    .slice(0, visibleCount)
    .map(
      (r) => {
        const assignSel = r.category === BUCKET
          ? `<select class="ctl ctl-xs" data-action="assign" data-merchant="${escapeHtml(r.merchant)}" data-bank="${escapeHtml(r.bank)}" aria-label="Gán danh mục cho ${escapeHtml(r.merchant)}">${cats
              .map((c) => `<option value="${escapeHtml(c)}"${c === r.category ? ' selected' : ''}>${escapeHtml(c)}</option>`)
              .join('')}</select>`
          : '';
        const excludeBtn = `<button type="button" class="btn btn-icon btn-xs" data-action="exclude" data-merchant="${escapeHtml(r.merchant)}" data-bank="${escapeHtml(r.bank)}" data-date="${r.date}" data-amount="${r.amount}" title="Loại khỏi tính" aria-label="Loại giao dịch ${escapeHtml(r.merchant)}"><i data-lucide="eye-off" class="icon"></i></button>`;
        return `
      <tr>
        <td class="td whitespace-nowrap num">${r.date}</td>
        <td class="td truncate max-w-[180px]" title="${escapeHtml(r.merchant)}">${escapeHtml(r.merchant)}</td>
        <td class="td whitespace-nowrap">${catChip(r.category)}</td>
        <td class="td whitespace-nowrap max-sm:hidden num">${escapeHtml(r.bank || '')}</td>
        <td class="td text-right whitespace-nowrap num font-medium">${amountArrow('down')}${formatVND(r.amount)}</td>
        <td class="td text-right whitespace-nowrap">${assignSel} ${excludeBtn}</td>
      </tr>`;
      }
    )
    .join('');
  if (!sorted.length) {
    body.innerHTML = '<tr><td colspan="6" class="td text-center text-muted">Không có giao dịch.</td></tr>';
  }
  const mobileList = document.getElementById('txn-list');
  mobileList.innerHTML = sorted
    .slice(0, visibleCount)
    .map(
      (r) => {
        const assignSel = r.category === BUCKET
          ? `<select class="ctl ctl-xs" data-action="assign" data-merchant="${escapeHtml(r.merchant)}" data-bank="${escapeHtml(r.bank)}" aria-label="Gán danh mục cho ${escapeHtml(r.merchant)}">${cats
              .map((c) => `<option value="${escapeHtml(c)}"${c === r.category ? ' selected' : ''}>${escapeHtml(c)}</option>`)
              .join('')}</select>`
          : '';
        const excludeBtn = `<button type="button" class="btn btn-icon btn-xs" data-action="exclude" data-merchant="${escapeHtml(r.merchant)}" data-bank="${escapeHtml(r.bank)}" data-date="${r.date}" data-amount="${r.amount}" title="Loại khỏi tính" aria-label="Loại giao dịch ${escapeHtml(r.merchant)}"><i data-lucide="eye-off" class="icon"></i></button>`;
        const actions = assignSel || excludeBtn
          ? `<div class="flex items-center gap-1 mt-1.5">${assignSel}${excludeBtn}</div>`
          : '';
        return `
    <div class="py-2.5 border-b border-line last:border-0">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="truncate text-[0.9rem]" title="${escapeHtml(r.merchant)}">${escapeHtml(r.merchant)}</div>
          <div class="text-[0.78rem] text-muted num">${r.date} · ${catChip(r.category)}${r.bank ? ` · ${escapeHtml(r.bank)}` : ''}</div>
        </div>
        <div class="text-[0.95rem] font-semibold num whitespace-nowrap">${amountArrow('down')}${formatVND(r.amount)}</div>
      </div>${actions}
    </div>`;
      }
    )
    .join('');
  if (!sorted.length) {
    mobileList.innerHTML = '<p class="text-[0.8rem] text-muted py-2">Không có giao dịch.</p>';
  }
  const more = document.getElementById('txn-more');
  more.innerHTML = sorted.length > visibleCount
    ? `<button type="button" class="btn btn-ghost text-[0.8rem]">Xem thêm (${sorted.length - visibleCount})</button>`
    : '';
}

function renderIncome(month) {
  const credits = rows.filter((r) => r.bank === INCOME_BANK && r.currency === 'VND'
    && CREDIT_TYPES.has(r.type) && (!month || r.date.slice(0, 7) === month));
  const total = credits.filter((r) => r.type === 'income').reduce((s, r) => s + r.amount, 0);
  const mbbSpend = spendingRows
    .filter((r) => r.bank === INCOME_BANK && (!month || r.date.slice(0, 7) === month))
    .reduce((s, r) => s + r.amount, 0);
  const incomeTotal = document.getElementById('income-total');
  const difference = document.getElementById('income-difference');
  const bankNote = document.getElementById('income-bank-note');
  const coverageNote = document.getElementById('income-coverage-note');

  incomeTotal.textContent = total ? formatVND(total) : '—';
  if (bankState === INCOME_BANK) {
    difference.textContent = total ? formatVND(total - mbbSpend) : '—';
    bankNote.textContent = '';
    bankNote.style.color = total - mbbSpend >= 0 ? 'var(--c-income)' : 'var(--c-neg)';
  } else if (bankState === 'all') {
    difference.textContent = '—';
    bankNote.textContent = 'Tất cả bank: thu nhập chỉ lấy từ MBB, không so sánh được với tổng chi tiêu mọi bank.';
    bankNote.style.color = 'var(--color-muted)';
  } else {
    difference.textContent = '—';
    bankNote.textContent = 'Bank này chưa có dữ liệu thu nhập.';
    bankNote.style.color = 'var(--color-muted)';
  }
  coverageNote.textContent = bankState === INCOME_BANK
    ? `Độ phủ dữ liệu thu nhập MBB: ${incomeCoverage.get(month) || 'unknown'}. Mức đầy đủ chưa được kiểm chứng; dấu "—" nghĩa là chưa ghi nhận, không phải bằng 0.`
    : '';

  document.getElementById('income-body').innerHTML = credits.length
    ? [...credits].sort((a, b) => b.date.localeCompare(a.date)).map((r) => `
      <tr>
        <td class="td num whitespace-nowrap text-muted">${escapeHtml(r.date)}</td>
        <td class="td">${CREDIT_TYPES.get(r.type)}</td>
        <td class="td text-muted num">${INCOME_BANK}</td>
        <td class="td max-w-[220px] overflow-hidden text-ellipsis whitespace-nowrap">${escapeHtml(r.merchant || '—')}</td>
        <td class="td text-right font-semibold num whitespace-nowrap">${amountArrow(INCOME_ARROW.get(r.type) || 'down')}${formatVND(r.amount)}</td>
        <td class="td">${r.type === 'pending' && r.ref ? `
          <div class="flex flex-wrap gap-1">
            <button type="button" class="btn btn-ghost text-[0.72rem] px-2 py-1" title="Thu nhập" aria-label="Thu nhập" onclick="reviewRow('${escapeHtml(r.ref)}','income')"><i data-lucide="arrow-down-left" class="icon"></i></button>
            <button type="button" class="btn btn-ghost text-[0.72rem] px-2 py-1" title="Hoàn tiền" aria-label="Hoàn tiền" onclick="reviewRow('${escapeHtml(r.ref)}','refund')"><i data-lucide="undo-2" class="icon"></i></button>
            <button type="button" class="btn btn-ghost text-[0.72rem] px-2 py-1" title="Hoàn nợ" aria-label="Hoàn nợ" onclick="reviewRow('${escapeHtml(r.ref)}','repayment')"><i data-lucide="hand-coins" class="icon"></i></button>
            <button type="button" class="btn btn-ghost text-[0.72rem] px-2 py-1" title="Bỏ qua" aria-label="Bỏ qua" onclick="reviewRow('${escapeHtml(r.ref)}','excluded')"><i data-lucide="x" class="icon"></i></button>
          </div>` : ''}</td>
      </tr>`).join('')
    : '<tr><td colspan="6" class="td text-center text-muted py-5">Chưa có giao dịch hoàn tiền/ghi nhận cho lựa chọn này.</td></tr>';
}

async function reviewRow(ref, kind) {
  const res = await fetch('/api/review-pending', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref, kind }),
  });
  if (!res.ok) {
    alert('Không ghi nhận được khoản này — có thể đã được xử lý trước đó. Tải lại trang để cập nhật.');
    return;
  }
  await load();
}

// Chart theme sync (fonts/colors read from CSS vars)
Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
Chart.defaults.color = cssVar('--color-muted');
window.addEventListener('themechange', () => {
  Chart.defaults.color = cssVar('--color-muted');
  renderCategoryChart(currentFiltered, lastMonth);
  renderCategoryDonut(currentFiltered, lastMonth);
  renderTrendChart(lastMonth);
  renderCumulativeChart(lastMonth, lastBank);
});
load();