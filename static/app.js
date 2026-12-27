// Spending dashboard frontend — fetches ledger, renders charts + tables.
let rows = [];
let spendingRows = [];
let incomeCoverage = new Map();
let charts = {};
let currentFiltered = [];
let sortState = { key: 'amount', dir: 'desc' };
let bankState = 'all';
const PAGE_SIZE = 50;
let visibleCount = PAGE_SIZE;
let lastBank = 'all';
let lastByCat = {};
const categoryColor = new Map();
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

const BUCKET = 'Chuyển khoản chung';
const CAT_COUNT = 6;
const INCOME_BANK = 'MBB';
const CREDIT_TYPES = new Map([
  ['income', 'Thu nhập'], ['refund', 'Hoàn tiền'], ['repayment', 'Hoàn nợ'], ['pending', 'Chờ ghi nhận'],
]);
const MONTH_KEY = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const COVERAGE_STATUSES = new Set(['partial', 'observed', 'unknown']);

function assignCategoryColors(categories) {
  categories.forEach((c, i) => categoryColor.set(c, i % CAT_COUNT));
}

async function refreshIcons() { if (window.lucide) lucide.createIcons(); }

async function load() {
  const monthSel = document.getElementById('month-select');
  const catSel = document.getElementById('category-select');
  const prevMonth = monthSel.value;
  const prevCat = catSel.value;
  const coverage = loadIncomeCoverage();
  const res = await fetch('/api/ledger');
  if (!res.ok) {
    document.body.innerHTML = '<p style="padding:2rem">Không truy cập được dữ liệu.</p>';
    return;
  }
  rows = await res.json();
  // Untyped rows are legacy spending records.
  spendingRows = rows.filter(r => r.type === 'spend' || r.type == null);
  incomeCoverage = await coverage;
  const months = [...new Set([...rows.map(r => r.date.slice(0, 7)), ...incomeCoverage.keys()])]
    .filter(m => MONTH_KEY.test(m)).sort().reverse();
  populateMonthSelect(months);
  // Keep the user's filter choices across reloads (e.g. after reviewing a pending row).
  if (prevMonth && months.includes(prevMonth)) monthSel.value = prevMonth;
  const categories = [...new Set(spendingRows.map(r => r.category).filter(Boolean))].sort();
  assignCategoryColors(categories);
  populateCategorySelect(categories);
  if (prevCat && [...catSel.options].some(o => o.value === prevCat)) catSel.value = prevCat;
  bindEvents();
  render();
}

async function loadIncomeCoverage() {
  try {
    const res = await fetch('/api/income-coverage');
    if (res.ok) {
      const { months } = await res.json();
      return new Map(Object.entries(months || {}).filter(([month, status]) =>
        MONTH_KEY.test(month) && COVERAGE_STATUSES.has(status)));
    }
  } catch {
    // Coverage is advisory; the ledger is usable without it.
  }
  return new Map();
}

function populateMonthSelect(months) {
  const sel = document.getElementById('month-select');
  sel.innerHTML = '';
  months.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = formatMonthShort(m);
    sel.appendChild(opt);
  });
}

function populateCategorySelect(categories) {
  const sel = document.getElementById('category-select');
  sel.innerHTML = '<option value="all">Tất cả</option>';
  categories.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    sel.appendChild(opt);
  });
}

function bindEvents() {
  document.getElementById('month-select').addEventListener('change', render);
  document.getElementById('category-select').addEventListener('change', render);
  document.getElementById('merchant-search').addEventListener('input', render);
  document.getElementById('date-from').addEventListener('change', render);
  document.getElementById('date-to').addEventListener('change', render);
  document.querySelectorAll('#bank-segment .seg').forEach(btn => {
    btn.addEventListener('click', () => {
      bankState = btn.dataset.bank;
      document.querySelectorAll('#bank-segment .seg').forEach(b => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      render();
    });
  });
  document.getElementById('filter-toggle').addEventListener('click', () => {
    const panel = document.getElementById('filter-panel');
    panel.hidden = !panel.hidden;
    document.getElementById('filter-toggle').setAttribute('aria-expanded', String(!panel.hidden));
  });
  document.getElementById('filter-clear').addEventListener('click', () => {
    document.getElementById('category-select').value = 'all';
    document.getElementById('date-from').value = '';
    document.getElementById('date-to').value = '';
    render();
  });
  const applySort = key => {
    if (sortState.key === key) {
      sortState.dir = sortState.dir === 'asc' ? 'desc' : 'asc';
    } else {
      sortState.key = key;
      sortState.dir = 'desc';
    }
    renderTable(currentFiltered);
  };
  document.querySelectorAll('#txn-table th[data-sort], #txn-sortbar [data-sort]').forEach(el => {
    el.addEventListener('click', () => applySort(el.dataset.sort));
    if (el.tagName !== 'BUTTON') {  // <th> triggers aren't natively focusable
      el.tabIndex = 0;
      el.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); applySort(el.dataset.sort); }
      });
    }
  });
}

function getSelectedMonth() { return document.getElementById('month-select').value; }
function getSelectedBank() { return bankState; }
function getSelectedCategory() { return document.getElementById('category-select').value; }
function getSelectedMerchant() { return stripDiacritics(document.getElementById('merchant-search').value.trim()); }
function getDateFrom() { return document.getElementById('date-from').value; }
function getDateTo() { return document.getElementById('date-to').value; }

function filterRows(month, bank, category, merchant, dateFrom, dateTo) {
  return spendingRows.filter(r => {
    const m = r.date.slice(0, 7);
    if (month && m !== month) return false;
    if (bank && bank !== 'all' && r.bank !== bank) return false;
    if (category && category !== 'all' && r.category !== category) return false;
    if (merchant && !stripDiacritics(r.merchant).includes(merchant)) return false;
    if (dateFrom && r.date < dateFrom) return false;
    if (dateTo && r.date > dateTo) return false;
    return true;
  });
}

function stripDiacritics(s) {
  return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function formatMonth(m) {
  const [y, mo] = m.split('-');
  return `Tháng ${mo}/${y}`;
}
function formatMonthShort(m) {
  const [y, mo] = m.split('-');
  return `${mo}/${y}`;
}
function formatVND(n) {
  return n.toLocaleString('vi-VN') + ' ₫';
}
function formatAxis(v) {
  if (v >= 1000000) return (v / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
  return v.toLocaleString('vi-VN');
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function chipHtml(category) {
  const col = cssVar(categoryColor.has(category) ? `--cat-${categoryColor.get(category) + 1}` : '--cat-6');
  return `<span class="inline-flex items-center gap-1.5 whitespace-nowrap"><span class="w-2 h-2 rounded-full shrink-0" style="background:${col}" aria-hidden="true"></span>${escapeHtml(category)}</span>`;
}

function render() {
  const month = getSelectedMonth();
  const bank = getSelectedBank();
  const category = getSelectedCategory();
  const merchant = getSelectedMerchant();
  const dateFrom = getDateFrom();
  const dateTo = getDateTo();

  // Scope filters (month + bank) drive the aggregate charts so they always show the full picture.
  const scopeRows = filterRows(month, bank, 'all', '', '', '');
  // Search filters additionally narrow the summary stats + transaction table.
  const filtered = filterRows(month, bank, category, merchant, dateFrom, dateTo);
  currentFiltered = filtered;

  const total = filtered.reduce((s, r) => s + r.amount, 0);
  const count = filtered.length;
  const byCat = {};
  filtered.forEach(r => byCat[r.category] = (byCat[r.category] || 0) + r.amount);
  const topCat = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];

  document.getElementById('summary-month').textContent = month ? formatMonth(month) : '';
  document.getElementById('stat-total').textContent = formatVND(total);
  document.getElementById('stat-count').textContent = count.toLocaleString('vi-VN');
  document.getElementById('stat-avg').textContent = count ? formatVND(Math.round(total / count)) : '—';
  const topEl = document.getElementById('stat-top');
  if (topCat && topCat[0] === BUCKET) {
    topEl.innerHTML = `<a href="/transfers" class="underline decoration-dotted underline-offset-2">${escapeHtml(BUCKET)} →</a>`;
  } else {
    topEl.textContent = topCat ? topCat[0] : '—';
  }
  document.getElementById('stat-top-amount').textContent = topCat ? formatVND(topCat[1]) : '';

  const monthText = month ? formatMonth(month) : '';
  document.getElementById('month-label').textContent = monthText;
  document.getElementById('month-label-2').textContent = monthText;
  document.getElementById('month-label-3').textContent = monthText;

  let activeFilters = 0;
  if (category !== 'all') activeFilters++;
  if (dateFrom) activeFilters++;
  if (dateTo) activeFilters++;
  const badge = document.getElementById('filter-count');
  badge.textContent = activeFilters ? String(activeFilters) : '';
  badge.hidden = !activeFilters;

  // Category charts use the scope (month + bank) so they always show the full breakdown.
  const scopeByCat = {};
  scopeRows.forEach(r => scopeByCat[r.category] = (scopeByCat[r.category] || 0) + r.amount);
  document.getElementById('bucket-link').hidden = !scopeByCat[BUCKET];
  renderCategoryChart(scopeByCat);
  renderTrendChart(bank);
  lastBank = bank;
  lastByCat = scopeByCat;
  visibleCount = PAGE_SIZE;
  renderTable(filtered);
  renderIncome(month, bank, dateFrom, dateTo);
  refreshIcons();
}

function observedTotal(records) {
  return records.length ? records.reduce((sum, row) => sum + row.amount, 0) : null;
}

function renderIncome(month, bank, dateFrom, dateTo) {
  const showMBB = bank === INCOME_BANK || bank === 'all';
  const credits = showMBB ? rows.filter(r => r.bank === INCOME_BANK && r.currency === 'VND' && CREDIT_TYPES.has(r.type)
    && (!month || r.date.slice(0, 7) === month)
    && (!dateFrom || r.date >= dateFrom) && (!dateTo || r.date <= dateTo)) : [];
  const income = observedTotal(credits.filter(r => r.type === 'income'));
  const spend = bank === INCOME_BANK
    ? observedTotal(filterRows(month, bank, 'all', '', dateFrom, dateTo).filter(r => r.currency === 'VND')) : null;

  document.getElementById('income-total').textContent = income === null ? '—' : formatVND(income);
  document.getElementById('income-difference').textContent = income === null || spend === null
    ? '—' : formatVND(income - spend);
  document.getElementById('income-bank-note').textContent = bank === 'all'
    ? 'Tất cả bank: thu nhập chỉ lấy từ MBB, không so sánh được với tổng chi tiêu mọi bank.'
    : showMBB ? '' : 'Bank này chưa có dữ liệu thu nhập.';
  document.getElementById('income-coverage-note').textContent = showMBB
    ? `Độ phủ dữ liệu thu nhập MBB: ${incomeCoverage.get(month) || 'unknown'}. Mức đầy đủ chưa được kiểm chứng; dấu "—" nghĩa là chưa ghi nhận, không phải bằng 0.`
    : '';

  document.getElementById('income-body').innerHTML = credits.length
    ? credits.sort((a, b) => b.date.localeCompare(a.date)).map(r => `
      <tr>
        <td class="td num whitespace-nowrap text-muted">${escapeHtml(r.date)}</td>
        <td class="td">${CREDIT_TYPES.get(r.type)}</td>
        <td class="td text-muted">${INCOME_BANK}</td>
        <td class="td max-w-[220px] overflow-hidden text-ellipsis whitespace-nowrap">${escapeHtml(r.merchant || '—')}</td>
        <td class="td text-right font-semibold num whitespace-nowrap">${formatVND(r.amount)}</td>
        <td class="td">${r.type === 'pending' && r.ref ? `
          <div class="flex flex-wrap gap-1">
            <button type="button" class="ctl text-[0.72rem] px-2 py-1.5" title="Thu nhập" aria-label="Thu nhập" onclick="reviewRow('${escapeHtml(r.ref)}','income')"><i data-lucide="arrow-down-left" class="icon"></i></button>
            <button type="button" class="ctl text-[0.72rem] px-2 py-1.5" title="Hoàn tiền" aria-label="Hoàn tiền" onclick="reviewRow('${escapeHtml(r.ref)}','refund')"><i data-lucide="undo-2" class="icon"></i></button>
            <button type="button" class="ctl text-[0.72rem] px-2 py-1.5" title="Hoàn nợ" aria-label="Hoàn nợ" onclick="reviewRow('${escapeHtml(r.ref)}','repayment')"><i data-lucide="hand-coins" class="icon"></i></button>
            <button type="button" class="ctl text-[0.72rem] px-2 py-1.5" title="Bỏ qua" aria-label="Bỏ qua" onclick="reviewRow('${escapeHtml(r.ref)}','excluded')"><i data-lucide="x" class="icon"></i></button>
          </div>` : ''}</td>
      </tr>`).join('')
    : `<tr><td colspan="6" class="td text-center text-muted py-5">Chưa có giao dịch hoàn tiền/ghi nhận cho lựa chọn này.</td></tr>`;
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

function renderTrendChart(bank) {
  const spend = new Map(), income = new Map();
  function addMonthly(totals, r) {
    const m = r.date.slice(0, 7);
    if (MONTH_KEY.test(m)) totals.set(m, (totals.get(m) ?? 0) + r.amount);
  }
  spendingRows.forEach(r => {
    if (bank !== 'all' && r.bank !== bank) return;
    addMonthly(spend, r);
  });

  const datasets = [{ label: 'Chi tiêu', data: null, borderColor: cssVar('--c-spend'), backgroundColor: cssVar('--c-spend'), pointRadius: 2 }];
  let months;
  if (bank === INCOME_BANK) {
    rows.forEach(r => {
      if (r.type === 'income' && r.bank === INCOME_BANK && r.currency === 'VND') addMonthly(income, r);
    });
    // Include intervening months so the lines do not bridge unobserved periods.
    const knownMonths = [...incomeCoverage.keys(), ...spend.keys(), ...income.keys()].sort();
    months = [];
    if (knownMonths.length) {
      const monthIndex = key => Number(key.slice(0, 4)) * 12 + Number(key.slice(5)) - 1;
      const end = monthIndex(knownMonths.at(-1));
      for (let i = monthIndex(knownMonths[0]); i <= end; i++) {
        months.push(`${String(Math.floor(i / 12)).padStart(4, '0')}-${String(i % 12 + 1).padStart(2, '0')}`);
      }
    }
    datasets[0].data = months.map(m => spend.get(m) ?? null);
    datasets.push({ label: 'Thu nhập', data: months.map(m => income.get(m) ?? null), borderColor: cssVar('--c-income'), backgroundColor: cssVar('--c-income'), pointRadius: 2 });
  } else {
    months = [...spend.keys()].sort();
    datasets[0].data = months.map(m => spend.get(m));
  }

  if (charts.trend) charts.trend.destroy();
  charts.trend = new Chart(document.getElementById('trend-chart'), {
    type: 'line',
    data: { labels: months.map(formatMonthShort), datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, spanGaps: false,
      plugins: {
        legend: { display: datasets.length > 1, labels: { boxWidth: 10, boxHeight: 10 } },
        tooltip: { callbacks: {
          label: ctx => `${ctx.dataset.label}: ${formatVND(ctx.parsed.y)}`,
          footer: items => bank === INCOME_BANK && months[items[0]?.dataIndex]
            ? `Độ phủ thu nhập: ${incomeCoverage.get(months[items[0].dataIndex]) || 'unknown'}` : '',
        } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: cssVar('--color-muted') } },
        y: { grid: { color: cssVar('--color-line') }, ticks: { color: cssVar('--color-muted'), callback: v => formatAxis(v) } },
      },
    },
  });
}

function renderCategoryChart(byCat) {
  const entries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const labels = entries.map(e => e[0]);
  const data = entries.map(e => e[1]);
  if (charts.category) charts.category.destroy();
  charts.category = new Chart(document.getElementById('category-chart'), {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Tổng (₫)', data,
        backgroundColor: entries.map(e => cssVar(categoryColor.has(e[0]) ? `--cat-${categoryColor.get(e[0]) + 1}` : '--cat-6')),
        borderRadius: 3, barPercentage: 0.72,
      }],
    },
    options: {
      indexAxis: 'y', responsive: true, maintainAspectRatio: false, animation: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: ctx => ` ${formatVND(ctx.parsed.x)} ` } },
      },
      scales: {
        x: { grid: { color: cssVar('--color-line') }, ticks: { color: cssVar('--color-muted'), callback: v => formatAxis(v) } },
        y: { grid: { display: false }, ticks: { color: cssVar('--color-ink'), font: { size: 11 } } },
      },
    },
  });
}

function renderTable(filtered) {
  const body = document.getElementById('txn-body');
  const sorted = [...filtered].sort((a, b) => {
    const va = a[sortState.key], vb = b[sortState.key];
    let cmp;
    if (typeof va === 'number' && typeof vb === 'number') {
      cmp = va - vb;
    } else {
      cmp = String(va).localeCompare(String(vb));
    }
    return sortState.dir === 'asc' ? cmp : -cmp;
  });
  const shown = sorted.slice(0, visibleCount);
  body.innerHTML = sorted.length
    ? shown.map(r => `
    <tr class="hover:bg-app-bg/70">
      <td class="td num whitespace-nowrap text-muted">${escapeHtml(r.date)}</td>
      <td class="td max-w-[300px] overflow-hidden text-ellipsis whitespace-nowrap">${escapeHtml(r.merchant)}</td>
      <td class="td">${chipHtml(r.category)}</td>
      <td class="td text-muted max-sm:hidden">${escapeHtml(r.bank)}</td>
      <td class="td text-right font-semibold num whitespace-nowrap">${formatVND(r.amount)}</td>
    </tr>`).join('')
    : `<tr><td colspan="5" class="td text-center text-muted py-6">Không có giao dịch khớp bộ lọc.</td></tr>`;
  renderTxnList(shown);
  renderTxnMore(sorted.length);
  updateSortIndicators();
}

// Mobile (<sm): two-line list rows instead of the table — merchant + amount on
// line one, date · category · bank on line two. No horizontal scrolling.
function renderTxnList(sorted) {
  const el = document.getElementById('txn-list');
  el.innerHTML = sorted.length
    ? sorted.map(r => `
    <div class="flex items-start justify-between gap-3 py-2 border-b border-line last:border-b-0">
      <div class="min-w-0">
        <div class="text-[0.9rem]">${escapeHtml(r.merchant)}</div>
        <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.75rem] text-muted mt-0.5">
          <span class="num whitespace-nowrap">${escapeHtml(r.date)}</span>
          ${chipHtml(r.category)}
          <span class="whitespace-nowrap">${escapeHtml(r.bank)}</span>
        </div>
      </div>
      <div class="font-semibold num whitespace-nowrap text-[0.9rem]">${formatVND(r.amount)}</div>
    </div>`).join('')
    : '<p class="text-[0.85rem] text-muted text-center py-4">Không có giao dịch khớp bộ lọc.</p>';
}

// The table + mobile list render at most `visibleCount` rows; this expands the
// window. Reset on filter change (render), kept across sorts (applySort).
function renderTxnMore(total) {
  const wrap = document.getElementById('txn-more');
  if (!wrap) return;
  const remaining = total - Math.min(visibleCount, total);
  if (!total || remaining <= 0) { wrap.innerHTML = ''; return; }
  const next = Math.min(PAGE_SIZE, remaining);
  wrap.innerHTML = `<button type="button" class="ctl text-[0.78rem]" id="txn-more-btn"><i data-lucide="chevron-down" class="icon"></i> Hiện thêm ${next} · còn ${remaining.toLocaleString('vi-VN')}</button>`;
  document.getElementById('txn-more-btn').addEventListener('click', () => {
    visibleCount += PAGE_SIZE;
    renderTable(currentFiltered);
  });
  refreshIcons();
}

function updateSortIndicators() {
  document.querySelectorAll('#txn-table th[data-sort], #txn-sortbar [data-sort]').forEach(th => {
    const key = th.dataset.sort;
    const active = key === sortState.key;
    if (th.tagName === 'TH') {
      th.setAttribute('aria-sort', active ? (sortState.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    }
    const indicator = th.querySelector('.sort-indicator');
    if (!indicator) return;
    indicator.textContent = active ? (sortState.dir === 'asc' ? '▲' : '▼') : '';
  });
}

Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
Chart.defaults.color = cssVar('--color-muted');

window.addEventListener('themechange', () => {
  Chart.defaults.color = cssVar('--color-muted');
  if (!rows.length) return;
  renderTrendChart(lastBank);
  renderCategoryChart(lastByCat);
  renderTable(currentFiltered);
});

load();