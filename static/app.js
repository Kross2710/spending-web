// Spending dashboard frontend — fetches ledger, renders charts + table.
let rows = [];
let charts = {};
let currentFiltered = [];
let sortState = { key: 'amount', dir: 'desc' };

const DONUT_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#ef4444', '#8b5cf6', '#64748b'];

async function load() {
  const res = await fetch('/api/ledger');
  if (!res.ok) {
    document.body.innerHTML = '<p style="padding:2rem">Không truy cập được dữ liệu.</p>';
    return;
  }
  rows = await res.json();
  const months = [...new Set(rows.map(r => r.date.slice(0, 7)).filter(Boolean))].sort().reverse();
  populateMonthSelect(months);
  const categories = [...new Set(rows.map(r => r.category).filter(Boolean))].sort();
  populateCategorySelect(categories);
  bindSortHeaders();
  render();
}

function populateMonthSelect(months) {
  const sel = document.getElementById('month-select');
  sel.innerHTML = '';
  months.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = formatMonth(m);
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

function getSelectedMonth() { return document.getElementById('month-select').value; }
function getSelectedBank() { return document.getElementById('bank-select').value; }
function getSelectedCategory() { return document.getElementById('category-select').value; }
function getSelectedMerchant() { return stripDiacritics(document.getElementById('merchant-search').value.trim()); }
function getDateFrom() { return document.getElementById('date-from').value; }
function getDateTo() { return document.getElementById('date-to').value; }

function filterRows(month, bank, category, merchant, dateFrom, dateTo) {
  return rows.filter(r => {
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

function render() {
  const month = getSelectedMonth();
  const bank = getSelectedBank();
  const category = getSelectedCategory();
  const merchant = getSelectedMerchant();
  const dateFrom = getDateFrom();
  const dateTo = getDateTo();

  // Scope filters (month + bank) drive the aggregate charts so they always show the full picture.
  const scopeRows = filterRows(month, bank, 'all', '', '', '');
  // Search filters additionally narrow the summary cards + transaction table.
  const filtered = filterRows(month, bank, category, merchant, dateFrom, dateTo);
  currentFiltered = filtered;

  // Summary cards (reflect all active filters)
  const total = filtered.reduce((s, r) => s + r.amount, 0);
  const count = filtered.length;
  const byCat = {};
  filtered.forEach(r => byCat[r.category] = (byCat[r.category] || 0) + r.amount);
  const topCat = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];

  document.getElementById('summary-cards').innerHTML = `
    <div class="bg-card border border-line rounded-xl p-4 shadow-sm"><div class="text-[0.8rem] text-muted mb-1">Tổng chi tiêu</div><div class="text-[1.5rem] font-bold text-ink">${formatVND(total)}</div></div>
    <div class="bg-card border border-line rounded-xl p-4 shadow-sm"><div class="text-[0.8rem] text-muted mb-1">Số giao dịch</div><div class="text-[1.5rem] font-bold text-ink">${count}</div></div>
    <div class="bg-card border border-line rounded-xl p-4 shadow-sm"><div class="text-[0.8rem] text-muted mb-1">Danh mục lớn nhất</div><div class="text-[1.5rem] font-bold text-ink">${topCat ? topCat[0] : '—'}</div></div>
  `;

  document.getElementById('month-label').textContent = month ? formatMonth(month) : '';
  document.getElementById('month-label-2').textContent = month ? formatMonth(month) : '';
  document.getElementById('month-label-donut').textContent = month ? formatMonth(month) : '';

  // Category charts use the scope (month + bank) so they always show the full breakdown.
  const scopeByCat = {};
  scopeRows.forEach(r => scopeByCat[r.category] = (scopeByCat[r.category] || 0) + r.amount);
  renderDonutChart(scopeByCat);
  renderCategoryChart(scopeByCat);
  renderTrendChart(bank);
  renderTable(filtered);
}

function renderDonutChart(byCat) {
  const entries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const top = entries.slice(0, 5);
  const other = entries.slice(5).reduce((s, e) => s + e[1], 0);
  const labels = top.map(e => e[0]);
  const data = top.map(e => e[1]);
  const colors = top.map((_, i) => DONUT_COLORS[i]);
  if (other > 0) {
    // "Khác" is itself a real spending category in the ledger, so the rest bucket
    // is labelled "Còn lại" (the rest) to avoid a duplicate "Khác" label in the legend.
    labels.push('Còn lại');
    data.push(other);
    colors.push(DONUT_COLORS[5]);
  }
  if (charts.donut) charts.donut.destroy();
  charts.donut = new Chart(document.getElementById('donut-chart'), {
    type: 'doughnut',
    data: { labels, datasets: [{ label: 'Tổng (₫)', data, backgroundColor: colors, borderColor: '#fff', borderWidth: 2 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: true, position: 'bottom' },
        tooltip: { callbacks: { label: ctx => ` ${ctx.label}: ${formatVND(ctx.parsed)} ` } }
      }
    }
  });
}

function renderCategoryChart(byCat) {
  const entries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const labels = entries.map(e => e[0]);
  const data = entries.map(e => e[1]);
  if (charts.category) charts.category.destroy();
  charts.category = new Chart(document.getElementById('category-chart'), {
    type: 'bar',
    data: { labels, datasets: [{ label: 'Tổng (₫)', data }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      animation: false,
      indexAxis: 'y',
      plugins: { legend: { display: false } },
      scales: { x: { ticks: { callback: v => formatAxis(v) } } }
    }
  });
}

function renderTrendChart(bank) {
  const monthly = {};
  rows.forEach(r => {
    if (bank && bank !== 'all' && r.bank !== bank) return;
    const m = r.date.slice(0, 7);
    monthly[m] = (monthly[m] || 0) + r.amount;
  });
  const months = Object.keys(monthly).sort();
  const labels = months.map(m => formatMonthShort(m));
  const data = months.map(m => monthly[m]);
  if (charts.trend) charts.trend.destroy();
  charts.trend = new Chart(document.getElementById('trend-chart'), {
    type: 'line',
    data: { labels, datasets: [{ label: 'Tổng (₫)', data }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false } },
      scales: { y: { ticks: { callback: v => formatAxis(v) } } }
    }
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
  body.innerHTML = sorted.map(r => `
    <tr>
      <td class="px-3 py-2.5 border-b border-line">${r.date}</td>
      <td class="px-3 py-2.5 border-b border-line max-w-[340px] overflow-hidden text-ellipsis whitespace-nowrap">${escapeHtml(r.merchant)}</td>
      <td class="px-3 py-2.5 border-b border-line">${escapeHtml(r.category)}</td>
      <td class="px-3 py-2.5 border-b border-line">${escapeHtml(r.bank)}</td>
      <td class="px-3 py-2.5 border-b border-line font-semibold whitespace-nowrap">${formatVND(r.amount)}</td>
    </tr>
  `).join('');
  updateSortIndicators();
}

function updateSortIndicators() {
  document.querySelectorAll('#txn-table th[data-sort]').forEach(th => {
    const key = th.dataset.sort;
    const indicator = th.querySelector('.sort-indicator');
    if (!indicator) return;
    indicator.textContent = (key === sortState.key) ? (sortState.dir === 'asc' ? '▲' : '▼') : '';
  });
}

function bindSortHeaders() {
  document.querySelectorAll('#txn-table th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (sortState.key === key) {
        sortState.dir = sortState.dir === 'asc' ? 'desc' : 'asc';
      } else {
        sortState.key = key;
        sortState.dir = 'desc';
      }
      renderTable(currentFiltered);
    });
  });
}

document.getElementById('month-select').addEventListener('change', render);
document.getElementById('bank-select').addEventListener('change', render);
document.getElementById('category-select').addEventListener('change', render);
document.getElementById('merchant-search').addEventListener('input', render);
document.getElementById('date-from').addEventListener('change', render);
document.getElementById('date-to').addEventListener('change', render);

load();
