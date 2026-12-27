// Dashboard page — aggregates /api/ledger client-side and renders Chart.js panels.
// Falls back to plain tables when the Chart.js CDN is unreachable.
const fmtVND = (n) => new Intl.NumberFormat('vi-VN').format(Math.round(n)) + ' ₫';
const mLabel = (m) => 'Th' + parseInt(m.slice(5), 10);
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const spendColor = () => cssVar('--c-spend');
const incomeColor = () => cssVar('--c-income');
let lastMonths = [];
let rows = [];
let coverage = {};
const charts = {};
function refreshIcons() { if (window.lucide) lucide.createIcons(); }

function prevMonthOf(m) {
  let y = +m.slice(0, 4);
  let mo = +m.slice(5, 7) - 1;
  if (mo < 1) { mo = 12; y -= 1; }
  return `${y}-${String(mo).padStart(2, '0')}`;
}
const isSpend = (r) => r.type === 'spend' && r.currency === 'VND';
const isIncome = (r) => (r.type === 'income' || r.type === 'refund') && r.currency === 'VND';

function spendOf(month, fromDay = 1, toDay = 31) {
  return rows.reduce((s, r) => isSpend(r) && r.date.startsWith(month)
    && +r.date.slice(8, 10) >= fromDay && +r.date.slice(8, 10) <= toDay ? s + r.amount : s, 0);
}
function incomeOf(month, fromDay = 1, toDay = 31) {
  return rows.reduce((s, r) => isIncome(r) && r.date.startsWith(month)
    && +r.date.slice(8, 10) >= fromDay && +r.date.slice(8, 10) <= toDay ? s + r.amount : s, 0);
}
function repOf(month) {
  return rows.reduce((s, r) => r.type === 'repayment' && r.currency === 'VND' && r.date.startsWith(month) ? s + r.amount : s, 0);
}
function pendingInfo() {
  const p = rows.filter((r) => r.type === 'pending');
  return { count: p.length, sum: p.reduce((s, r) => s + r.amount, 0) };
}
const monthList = () => [...new Set(rows.map((r) => r.date.slice(0, 7)))].sort();
const labelOf = (m) => mLabel(m) + (coverage[m] !== 'observed' ? '*' : '');

function renderKPI() {
  const now = new Date();
  const m = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const day = now.getDate();
  const pm = prevMonthOf(m);
  const dimPrev = new Date(+pm.slice(0, 4), +pm.slice(5, 7), 0).getDate();
  const cur = spendOf(m, 1, day);
  const prev = spendOf(pm, 1, Math.min(day, dimPrev));
  const curNet = incomeOf(m, 1, day) - cur;
  const prevNet = incomeOf(pm, 1, Math.min(day, dimPrev)) - prev;
  const delta = prev ? ((cur - prev) / prev) * 100 : null;
  const badge = delta === null ? '' :
    `<span class="ml-2 px-1.5 py-0.5 rounded-full text-[0.75rem] font-semibold ${delta > 0 ? 'bg-ink text-app-bg' : 'text-accent border border-line'}">${delta > 0 ? '+' : ''}${delta.toFixed(0)}%</span>`;
  document.getElementById('kpi').innerHTML = `
    <div class="flex flex-wrap items-end gap-x-6 gap-y-2">
      <div>
        <div class="text-[0.75rem] text-muted"><i data-lucide="banknote" class="icon"></i> Tháng này (${day} ngày)</div>
        <div class="font-bold leading-tight" style="font-size:1.6rem">${fmtVND(cur)}</div>
        <div class="text-[0.75rem] text-muted num">TB ${(cur / day / 1000).toFixed(0)}k ₫/ngày</div>
      </div>
      <div>
        <div class="text-[0.75rem] text-muted"><i data-lucide="calendar" class="icon"></i> Cùng kỳ T.trước</div>
        <div class="font-bold leading-tight text-muted" style="font-size:1.6rem">${fmtVND(prev)}</div>
        <div class="text-[0.75rem] text-muted num">TB ${(prev / Math.min(day, dimPrev) / 1000).toFixed(0)}k ₫/ngày</div>
      </div>
      <div>
        <div class="text-[0.75rem] text-muted"><i data-lucide="scale" class="icon"></i> Net (thu − chi)</div>
        <div class="font-bold leading-tight" style="font-size:1.6rem;color:${curNet >= 0 ? spendColor() : cssVar('--c-neg')}">${fmtVND(curNet)}</div>
        <div class="text-[0.75rem] text-muted num">T.trước ${fmtVND(prevNet)}</div>
      </div>
      <div style="padding-bottom:1.5rem">${badge}</div>
    </div>`;
  const p = pendingInfo();
  document.getElementById('kpi-pending').innerHTML = p.count
    ? `<i data-lucide="circle-alert" class="icon"></i> <span class="font-semibold">${p.count} khoản chờ ghi nhận (${fmtVND(p.sum)})</span> — <a href="/#income-heading" class="underline underline-offset-2">xử lý ngay</a>`
    : '<i data-lucide="check" class="icon"></i> Không có khoản chờ ghi nhận';
}

function barOpts() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (c) => fmtVND(c.parsed.y) } },
    },
    scales: { y: { ticks: { callback: (v) => (v / 1e6) + 'tr' } } },
  };
}

function renderTrend(months) {
  if (charts.trend) charts.trend.destroy();
  charts.trend = new Chart(document.getElementById('trend-chart'), {
    type: 'bar',
    data: { labels: months.map(labelOf), datasets: [{ label: 'Chi tiêu', data: months.map((m) => spendOf(m)), backgroundColor: spendColor(), borderRadius: 4 }] },
    options: barOpts(),
  });
}

function populateCatMonths(months) {
  const sel = document.getElementById('cat-month');
  const now = new Date();
  const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  sel.innerHTML = months.slice().reverse()
    .map((m) => `<option value="${m}">${mLabel(m)}/${m.slice(2, 4)}</option>`).join('');
  sel.value = months.includes(cur) ? cur : months[months.length - 1];
  sel.addEventListener('change', renderCategory);
}

function renderCategory() {
  const m = document.getElementById('cat-month').value;
  const byCat = {};
  rows.forEach((r) => { if (isSpend(r) && r.date.startsWith(m)) byCat[r.category] = (byCat[r.category] || 0) + r.amount; });
  const entries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  document.getElementById('cat-total').textContent = fmtVND(entries.reduce((s, e) => s + e[1], 0));
  if (charts.cat) charts.cat.destroy();
  charts.cat = new Chart(document.getElementById('cat-chart'), {
    type: 'bar',
    data: { labels: entries.map((e) => e[0]), datasets: [{ label: 'Chi tiêu', data: entries.map((e) => e[1]), backgroundColor: spendColor(), borderRadius: 4 }] },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (items) => entries[items[0].dataIndex][0],
            label: (c) => fmtVND(c.parsed.x),
          },
        },
      },
      scales: {
        x: { ticks: { callback: (v) => (v / 1e6) + 'tr' } },
        y: {
          ticks: {
            autoSkip: false,
            font: { size: 11 },
            callback: function (v) {
              const s = this.getLabelForValue(v);
              return s.length > 20 ? s.slice(0, 19).trimEnd() + '…' : s;
            },
          },
        },
      },
    },
  });
}

function renderIO(months) {
  if (charts.io) charts.io.destroy();
  charts.io = new Chart(document.getElementById('io-chart'), {
    type: 'bar',
    data: {
      labels: months.map(labelOf),
      datasets: [
        { label: 'Chi tiêu', data: months.map((m) => spendOf(m)), backgroundColor: spendColor(), borderRadius: 4 },
        { label: 'Thu nhập (đã xác nhận)', data: months.map((m) => incomeOf(m)), backgroundColor: incomeColor(), borderRadius: 4 },
        { label: 'Hoàn nợ đã thu', data: months.map((m) => repOf(m)), backgroundColor: cssVar('--c-refund'), borderRadius: 4 },
      ],
    },
    options: { ...barOpts(), plugins: { legend: { display: true, labels: { boxWidth: 12 } }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtVND(c.parsed.y)}` } } } },
  });
  const p = pendingInfo();
  document.getElementById('io-note').textContent =
    p.count ? `${p.count} khoản chờ ghi nhận (${fmtVND(p.sum)})` : 'Chỉ tính khoản đã xác nhận';
}

function tableHTML(headers, bodyRows) {
  return `<table class="w-full border-collapse text-[0.85rem]"><thead><tr>${headers.map((h, i) => `<th scope="col" class="th${i ? ' text-right!' : ''}">${h}</th>`).join('')}</tr></thead><tbody>${bodyRows.map((r) => `<tr>${r.map((c, i) => `<td class="td${i ? ' text-right num' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function renderTablesFallback(months) {
  ['trend-box', 'cat-box', 'io-box'].forEach((id) => { document.getElementById(id).hidden = true; });
  const fb = (id, html) => { const el = document.getElementById(id); el.hidden = false; el.innerHTML = html; };
  fb('trend-fb', tableHTML(['Tháng', 'Chi tiêu', 'Thu nhập'],
    months.map((m) => [labelOf(m), fmtVND(spendOf(m)), fmtVND(incomeOf(m))])));
  const m = monthList()[monthList().length - 1];
  const byCat = {};
  rows.forEach((r) => { if (isSpend(r) && r.date.startsWith(m)) byCat[r.category] = (byCat[r.category] || 0) + r.amount; });
  fb('cat-fb', tableHTML(['Danh mục', 'Chi tiêu'],
    Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, fmtVND(v)])));
  fb('io-fb', `<p class="text-[0.78rem] text-muted">Xem bảng "Chi tiêu theo tháng" ở trên.</p>`);
}

function renderTop5() {
  const now = new Date();
  const m = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const top = rows.filter(isSpend).filter((r) => r.date.startsWith(m))
    .sort((a, b) => b.amount - a.amount).slice(0, 5);
  document.getElementById('top5').innerHTML = top.length
    ? tableHTML(['Ngày', 'Nội dung', 'Danh mục', 'Số tiền'],
        top.map((r) => [`${r.date.slice(8)}/${r.date.slice(5, 7)}`, r.merchant, r.category, fmtVND(r.amount)]))
    : '<p class="text-[0.78rem] text-muted">Chưa có chi tiêu trong tháng này.</p>';
}

async function boot() {
  try {
    const [l, c] = await Promise.all([fetch('/api/ledger'), fetch('/api/income-coverage')]);
    rows = await l.json();
    coverage = c.ok ? ((await c.json()).months || {}) : {};
    document.getElementById('updated-at').textContent = new Date().toLocaleString('vi-VN');
    const months = (lastMonths = monthList());
    if (!months.length) { document.getElementById('kpi').textContent = 'Chưa có dữ liệu.'; return; }
    renderKPI();
    renderTop5();
    populateCatMonths(months);
    if (!window.Chart) { renderTablesFallback(months); return; }
    renderTrend(months);
    renderCategory();
    renderIO(months);
    refreshIcons();
  } catch (err) {
    document.getElementById('kpi').textContent = 'Không tải được dữ liệu: ' + err;
  }
}

Chart.defaults.color = cssVar('--color-muted');
window.addEventListener('themechange', () => {
  if (!rows.length) return;
  Chart.defaults.color = cssVar('--color-muted');
  renderKPI();
  if (window.Chart && lastMonths.length) {
    renderTrend(lastMonths);
    renderIO(lastMonths);
    renderCategory();
  }
  refreshIcons();
});
boot();