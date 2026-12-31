const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../static/app.js'), 'utf8');
const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const txn = (type, amount, date = '2026-10-10', bank = 'MBB', fields = {}) => ({
  type, amount, date, bank, currency: 'VND', category: 'Groceries', merchant: 'Corner Shop', ref: '', ...fields,
});

async function dashboard(ledger, coverage = {}, { month = '', budget = null, legacyBudget = null } = {}) {
  const charts = new Map();
  const ids = [...template.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id);
  const makeNode = id => ({
    id, markup: '', textContent: '', value: '', hidden: false, dataset: {}, style: {},
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    set innerHTML(html) {
      this.markup = html;
      if (id.endsWith('-select')) this.value = html.match(/<option value="([^"]*)"/)?.[1] || '';
    },
    get innerHTML() { return this.markup; },
    appendChild(child) { this.value ||= child.value; },
    addEventListener(event, fn) { this[event] = fn; },
    setAttribute() {}, getAttribute() { return null; }, focus() {},
  });
  const nodes = new Map(ids.map(id => [id, makeNode(id)]));
  const node = id => { if (!nodes.has(id)) nodes.set(id, makeNode(id)); return nodes.get(id); };
  node('month-select').value = month;
  const requests = [];
  const posts = [];
  const fetch = async (url, opts) => {
    requests.push(url);
    if (opts && opts.method === 'POST') {
      posts.push(url);
      return { ok: true, json: async () => ({ ok: true }) };
    }
    if (url === '/api/ledger') return { ok: true, json: async () => ledger };
    if (url === '/api/income-coverage') return { ok: true, json: async () => ({ months: coverage }) };
    if (url === '/api/budget') return { ok: true, json: async () => ({ budget }) };
    throw new Error(`Unexpected URL: ${url}`);
  };
  const store = legacyBudget === null ? {} : { 'spending-budget': String(legacyBudget) };
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
  };
  class Chart {
    constructor(el, config) { this.id = el.id; charts.set(el.id, config); }
    destroy() { charts.delete(this.id); }
  }
  Chart.defaults = { font: {}, color: '' };
  const documentStub = {
    getElementById: node,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => makeNode('dyn'),
    documentElement: makeNode('root'),
    body: makeNode('body'),
  };
  const windowStub = { addEventListener() {} };
  const getComputedStyle = () => ({ fontFamily: 'sans-serif', getPropertyValue: () => '#888888' });
  await vm.runInNewContext(app, {
    document: documentStub, window: windowStub, fetch, Chart, getComputedStyle, localStorage,
    alert: () => {}, console, setTimeout, clearTimeout,
  });
  const change = (id, value, event = 'change') => {
    node(id).value = value;
    node(id)[event]();
  };
  return { node, charts, requests, posts, change };
}

test('spending totals, charts and filters exclude every non-spend type', async () => {
  const rows = [txn('spend', 70), txn(undefined, 30), txn('spend', 9, '2026-10-11', 'MBB', {
    merchant: 'Elsewhere', category: 'Travel',
  }), ...['income', 'refund', 'repayment', 'pending'].map(type => txn(type, 801, '2026-10-10', 'MBB', {
    merchant: 'Private', category: 'Income-only category',
  }))];
  const { node, charts, change } = await dashboard(rows, {}, { month: '2026-10' });
  assert.equal(node('stat-total').textContent, '109 ₫');
  assert.doesNotMatch(node('txn-body').innerHTML, /Private|801/);
  assert.doesNotMatch(node('category-select').innerHTML, /Income-only category/);
  assert.deepEqual(Array.from(charts.get('trend-chart').data.datasets[0].data), [109]);
  assert.deepEqual(Array.from(charts.get('category-chart').data.datasets[0].data), [100, 9]);
  change('merchant-search', 'corner', 'input');
  assert.equal(node('stat-total').textContent, '100 ₫');
  assert.doesNotMatch(node('txn-body').innerHTML, /Elsewhere/);
  assert.deepEqual(Array.from(charts.get('category-chart').data.datasets[0].data), [100]);
});

test('cumulative chart tracks daily spend and gaps the previous month', async () => {
  const { node, charts } = await dashboard(
    [txn('spend', 100, '2026-10-10'), txn('spend', 50, '2026-09-05')], {}, { month: '2026-10' },
  );
  const config = charts.get('cumulative-chart');
  assert.ok(config, 'Cumulative chart missing');
  const current = Array.from(config.data.datasets[0].data);
  assert.equal(current.length, 31);
  assert.equal(current[9], 100);
  assert.equal(current[30], 100);
  const previous = Array.from(config.data.datasets[1].data);
  assert.equal(previous[4], 50);
  assert.equal(previous[30], null);
  assert.equal(node('cum-label').textContent, '10/2026');
});

test('top list aggregates merchants with counts, biggest first', async () => {
  const { node } = await dashboard(
    [txn('spend', 50), txn('spend', 50, '2026-10-11'), txn('spend', 9, '2026-10-11', 'MBB', {
      merchant: 'Elsewhere', category: 'Travel',
    })], {}, { month: '2026-10' },
  );
  const markup = node('top-list').innerHTML;
  assert.match(markup, /Corner Shop/);
  assert.match(markup, /2 giao dịch/);
  assert.ok(markup.indexOf('Corner Shop') < markup.indexOf('Elsewhere'));
});

test('pending badge only counts the selected month', async () => {
  const inMonth = await dashboard(
    [txn('spend', 1), txn('pending', 43, '2026-10-10', 'MBB', { ref: 'R1' })], {}, { month: '2026-10' },
  );
  assert.equal(inMonth.node('pending-badge').textContent, '1');
  assert.equal(inMonth.node('pending-badge').hidden, false);
  const otherMonth = await dashboard(
    [txn('spend', 1, '2026-10-10'), txn('pending', 43, '2026-09-10', 'MBB', { ref: 'R1' })], {}, { month: '2026-10' },
  );
  assert.equal(otherMonth.node('pending-badge').hidden, true);
});

test('income section is MBB-only and keeps pending review actions', async () => {
  const { node, requests } = await dashboard([
    txn('spend', 100), txn('income', 300), txn('refund', 41), txn('repayment', 42),
    txn('pending', 43, '2026-10-10', 'MBB', { ref: 'R1' }),
    txn('spend', 999, '2026-10-10', 'VietinBank'), txn('income', 777, '2026-10-10', 'MB'),
  ], { '2026-10': 'partial' }, { month: '2026-10' });
  assert.ok(requests.includes('/api/income-coverage'));
  assert.equal(node('income-total').textContent, '300 ₫');
  assert.equal(node('income-difference').textContent, '—');
  assert.match(node('income-bank-note').textContent, /Tất cả bank/);
  const table = node('income-body').innerHTML;
  for (const type of ['Thu nhập', 'Hoàn tiền', 'Hoàn nợ', 'Chờ ghi nhận']) {
    assert.match(table, new RegExp(`>${type}<`));
  }
  assert.match(table, /reviewRow\('R1','income'\)/);
  assert.doesNotMatch(table, /777/);
});

test('quick-add modal validates and posts to /api/add', async () => {
  const { node, requests } = await dashboard([txn('spend', 1)], {}, { month: '2026-10' });
  node('add-btn').click();
  assert.equal(node('add-modal').hidden, false);
  assert.match(node('add-category').innerHTML, /Groceries/);
  await node('add-form').submit({ preventDefault() {} });
  assert.match(node('add-error').textContent, /mô tả/);
  assert.equal(requests.filter(url => url === '/api/add').length, 0);
  node('add-merchant').value = 'Test Cafe';
  node('add-amount').value = '25.000';
  node('add-date').value = '2026-10-15';
  node('add-category').value = 'Groceries';
  node('add-bank').value = 'MBB';
  await node('add-form').submit({ preventDefault() {} });
  assert.equal(requests.filter(url => url === '/api/add').length, 1);
  assert.equal(node('add-modal').hidden, true);
});

test('exclude shows an undo toast that restores the row', async () => {
  const { node, requests } = await dashboard([txn('spend', 5, '2026-10-10')], {}, { month: '2026-10' });
  const fakeBtn = { dataset: { action: 'exclude', merchant: 'Corner Shop', bank: 'MBB', date: '2026-10-10', amount: '5' } };
  node('txn-body').click({ target: { closest: (sel) => (sel === 'button[data-action]' ? fakeBtn : null) } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests.filter(url => url === '/api/exclude').length, 1);
  assert.match(node('toast-wrap').innerHTML, /Hoàn tác/);
  const undoBtn = { dataset: { merchant: 'Corner Shop', bank: 'MBB', date: '2026-10-10', amount: '5' } };
  node('toast-wrap').click({ target: { closest: (sel) => (sel === 'button.toast-undo' ? undoBtn : null) } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests.filter(url => url === '/api/restore').length, 1);
  assert.equal(node('toast-wrap').innerHTML, '');
});

test('donut, direction arrows and category chips render alongside the bar chart', async () => {
  const { node, charts } = await dashboard(
    [txn('spend', 100, '2026-10-10', 'MBB', { category: 'Ăn uống' }),
     txn('spend', 50, '2026-10-10', 'MBB', { category: 'Đi lại' }),
     txn('income', 300)], {}, { month: '2026-10' });
  const donut = charts.get('category-donut');
  assert.ok(donut, 'Donut chart missing');
  assert.equal(donut.type, 'doughnut');
  assert.deepEqual(Array.from(donut.data.datasets[0].data), [100, 50]);
  assert.match(node('txn-body').innerHTML, /amt-arrow down/);
  assert.match(node('txn-body').innerHTML, /cat-emoji/);
  assert.match(node('txn-body').innerHTML, /🍜/);
  assert.match(node('income-body').innerHTML, /amt-arrow up/);
});

test('budget bar shows month spend against the default budget', async () => {
  const { node } = await dashboard([txn('spend', 2500000)], {}, { month: '2026-10' });
  assert.equal(node('budget-month').textContent, '10/2026');
  assert.match(node('budget-spent').textContent, /2\.500\.000/);
  assert.equal(node('budget-pct').textContent, '25%');
  assert.match(node('budget-left').textContent, /còn/);
  assert.equal(node('budget-bar').style.width, '25%');
});

test('monthly budget comes from the server', async () => {
  const { node, requests } = await dashboard([txn('spend', 2500000)], {}, { budget: 5000000 });
  assert.ok(requests.includes('/api/budget'));
  assert.equal(node('budget-pct').textContent, '50%');
});

test('legacy localStorage budget migrates to the server once', async () => {
  const { node, posts } = await dashboard([txn('spend', 3500000)], {}, { budget: null, legacyBudget: 7000000 });
  assert.ok(posts.includes('/api/budget'));
  assert.equal(node('budget-pct').textContent, '50%');
});