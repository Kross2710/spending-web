// Transfers attribution page — group unattributed transfers by recipient,
// assign a category per recipient (bulk), exclude/restore single rows.
const BUCKET = 'Chuyển khoản chung';
let ledgerRows = [];
let currentGroups = [];
let currentExcluded = [];

function formatVND(n) {
  return n.toLocaleString('vi-VN') + ' ₫';
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

async function load() {
  const res = await fetch('/api/ledger');
  if (!res.ok) {
    document.getElementById('summary').textContent = 'Không truy cập được dữ liệu.';
    return;
  }
  ledgerRows = await res.json();
  render();
}

function render() {
  const bucket = ledgerRows.filter(r => r.type === 'spend' && r.category === BUCKET);
  currentExcluded = ledgerRows.filter(r => r.type === 'excluded').sort((a, b) => b.date.localeCompare(a.date));
  const others = ledgerRows.filter(r => r.type === 'spend' && r.category !== BUCKET);
  const categories = [...new Set(others.map(r => r.category))].sort();

  // Suggestion per recipient: most common category already used outside the bucket.
  const suggestion = new Map();
  others.forEach(r => {
    const key = r.merchant + '|' + r.bank;
    const counts = suggestion.get(key) || new Map();
    counts.set(r.category, (counts.get(r.category) || 0) + 1);
    suggestion.set(key, counts);
  });

  const groups = new Map();
  bucket.forEach(r => {
    const key = r.merchant + '|' + r.bank;
    if (!groups.has(key)) groups.set(key, { merchant: r.merchant, bank: r.bank, rows: [], total: 0 });
    const g = groups.get(key);
    g.rows.push(r);
    g.total += r.amount;
  });
  currentGroups = [...groups.values()].sort((a, b) => b.total - a.total);
  currentGroups.forEach(g => g.rows.sort((a, b) => b.date.localeCompare(a.date)));

  document.getElementById('summary').textContent = currentGroups.length
    ? `${bucket.length} giao dịch · ${currentGroups.length} người nhận · ${formatVND(bucket.reduce((s, r) => s + r.amount, 0))}`
    : 'Không còn chuyển khoản nào chưa phân loại.';

  document.getElementById('recipients').innerHTML = currentGroups.map((g, i) => {
    const counts = suggestion.get(g.merchant + '|' + g.bank);
    const suggested = counts ? [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0] : null;
    return `
    <div class="card">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="font-semibold">${escapeHtml(g.merchant)}</div>
          <div class="stat-label num">${g.rows.length} giao dịch · ${formatVND(g.total)}${g.bank ? ' · ' + escapeHtml(g.bank) : ''}</div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <select class="ctl flex-1 min-w-0 sm:flex-none" id="cat-${i}" aria-label="Category cho ${escapeHtml(g.merchant)}">
            ${categories.map(c => `<option value="${escapeHtml(c)}"${c === suggested ? ' selected' : ''}>${escapeHtml(c)}</option>`).join('')}
          </select>
          <button type="button" class="ctl font-semibold" onclick="assign(${i})">Gán tất cả</button>
        </div>
      </div>
      <details class="mt-2">
        <summary class="text-[0.8rem] text-muted cursor-pointer">Xem ${g.rows.length} dòng</summary>
        <div class="mt-2">
          ${g.rows.map((r, ri) => `
          <div class="flex items-center justify-between gap-2 text-[0.85rem] border-b border-line py-1.5 last:border-b-0">
            <span class="num text-muted whitespace-nowrap shrink-0">${escapeHtml(r.date)}</span>
            <span class="num font-semibold shrink-0">${formatVND(r.amount)}</span>
            <button type="button" class="text-[0.75rem] text-muted underline underline-offset-2 hover:text-ink shrink-0" onclick="excludeRow(${i}, ${ri})">Loại trừ</button>
          </div>`).join('')}
        </div>
      </details>
    </div>`;
  }).join('');

  document.getElementById('excluded-count').textContent = currentExcluded.length;
  document.getElementById('excluded-list').innerHTML = currentExcluded.length
    ? currentExcluded.map((r, i) => `
      <div class="flex items-center justify-between gap-2 text-[0.85rem] border-b border-line py-1.5 last:border-b-0">
        <span class="num text-muted whitespace-nowrap shrink-0">${escapeHtml(r.date)}</span>
        <span class="flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-center">${escapeHtml(r.merchant)}</span>
        <span class="num font-semibold shrink-0">${formatVND(r.amount)}</span>
        <button type="button" class="text-[0.75rem] text-muted underline underline-offset-2 hover:text-ink shrink-0" onclick="restoreRow(${i})">Hoàn nguyên</button>
      </div>`).join('')
    : '<p class="text-[0.85rem] text-muted">Chưa có giao dịch nào bị loại trừ.</p>';
}

function flash(message) {
  const el = document.getElementById('flash');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(flash.timer);
  flash.timer = setTimeout(() => { el.hidden = true; }, 4000);
}

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    flash('Không lưu được — ' + (await res.text()).slice(0, 120));
    return null;
  }
  return res.json();
}

async function assign(i) {
  const g = currentGroups[i];
  const category = document.getElementById('cat-' + i).value;
  const result = await post('/api/assign', { merchant: g.merchant, bank: g.bank, category });
  if (result) {
    flash(`Đã gán ${result.updated} dòng của ${g.merchant} → ${category}`);
    await load();
  }
}

async function excludeRow(gi, ri) {
  const r = currentGroups[gi].rows[ri];
  const result = await post('/api/exclude', { date: r.date, merchant: r.merchant, bank: r.bank, amount: r.amount });
  if (result) await load();
}

async function restoreRow(i) {
  const r = currentExcluded[i];
  const result = await post('/api/restore', { date: r.date, merchant: r.merchant, bank: r.bank, amount: r.amount });
  if (result) await load();
}

load().then(() => { if (window.lucide) lucide.createIcons(); });