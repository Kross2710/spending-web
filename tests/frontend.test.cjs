const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../static/app.js'), 'utf8');
const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const txn = (type, amount, date = '2026-10-10', bank = 'MBB', fields = {}) => ({
  type, amount, date, bank, currency: 'VND', category: 'Groceries', merchant: 'Corner Shop', ...fields,
});

async function dashboard(ledger, coverage = {}, { bank = 'all', month = '', coverageFails = false } = {}) {
  const charts = new Map();
  const ids = [...template.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id);
  const nodes = new Map(ids.map(id => [id, {
    id, markup: '', textContent: '', value: '',
    set innerHTML(html) {
      this.markup = html;
      if (id.endsWith('-select')) this.value = html.match(/<option value="([^"]*)"/)?.[1] || '';
    },
    get innerHTML() { return this.markup; },
    appendChild(child) { this.value ||= child.value; },
    addEventListener(event, fn) { this[event] = fn; },
  }]));
  const node = id => nodes.get(id);
  node('bank-select').value = bank;
  node('month-select').value = month;
  const requests = [];
  const fetch = async url => {
    requests.push(url);
    if (url === '/api/ledger') return { ok: true, json: async () => ledger };
    if (url === '/api/income-coverage') {
      if (coverageFails) throw new Error('Coverage unavailable');
      return { ok: true, json: async () => ({ months: coverage }) };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  const document = { getElementById: node, querySelectorAll: () => [], createElement: () => ({}) };
  class Chart {
    constructor(el, config) { this.id = el.id; charts.set(el.id, config); }
    destroy() { charts.delete(this.id); }
  }
  await vm.runInNewContext(app, { document, fetch, Chart });
  const change = (id, value, event = 'change') => {
    node(id).value = value;
    node(id)[event]();
  };
  return { node, charts, requests, change };
}

test('spending totals, charts and filters exclude every non-spend type', async () => {
  const rows = [txn('spend', 70), txn(undefined, 30), txn('spend', 9, '2026-10-11', 'MBB', {
    merchant: 'Elsewhere', category: 'Travel',
  }), ...['income', 'refund', 'repayment', 'pending'].map(type => txn(type, 801, '2026-10-10', 'MBB', {
    merchant: 'Private', category: 'Income-only category',
  }))];
  const { node, charts, change } = await dashboard(rows);
  assert.match(node('summary-cards').innerHTML, /109 ₫/);
  assert.doesNotMatch(node('txn-body').innerHTML, /Private|801/);
  assert.doesNotMatch(node('category-select').innerHTML, /Income-only category/);
  for (const [chart, expected] of [['trend-chart', [109]], ['category-chart', [100, 9]], ['donut-chart', [100, 9]]]) {
    assert.deepEqual(Array.from(charts.get(chart).data.datasets[0].data), expected);
  }
  change('merchant-search', 'corner', 'input');
  assert.match(node('summary-cards').innerHTML, /100 ₫/);
  assert.doesNotMatch(node('txn-body').innerHTML, /Elsewhere/);
  assert.deepEqual(Array.from(charts.get('category-chart').data.datasets[0].data), [100, 9]);
});

test('income totals and difference use matching MBB observations only', async () => {
  const { node, change } = await dashboard([
    txn('spend', 100), txn('income', 300), txn('refund', 41), txn('repayment', 42), txn('pending', 43),
    txn('spend', 999, '2026-10-10', 'VietinBank'), txn('income', 777, '2026-10-10', 'MB'),
    txn('income', 90, '2026-10-01'),
  ], { '2026-10': 'partial' });
  const income = () => node('income-total').textContent;
  const difference = () => node('income-difference').textContent;
  assert.equal(income(), '390 ₫');
  assert.equal(difference(), '—');
  assert.match(node('income-bank-note').textContent, /All banks.*MBB only/i);
  change('bank-select', 'MBB');
  assert.equal(difference(), '290 ₫');
  change('date-from', '2026-10-10');
  assert.equal(income(), '300 ₫');
  assert.equal(difference(), '200 ₫');
  change('merchant-search', 'does not match', 'input');
  assert.equal(difference(), '200 ₫');
  change('date-to', '2026-10-09');
  assert.equal(income(), '—');
  assert.equal(difference(), '—');
  change('bank-select', 'VietinBank');
  assert.equal(income(), '—');
  assert.equal(difference(), '—');
});

test('income table labels types without exposing memo, email, merchant or ref', async () => {
  const rows = ['income', 'refund', 'repayment', 'pending'].map((type, i) => txn(type, i + 1, '2026-10-10', 'MBB', {
    merchant: 'PRIVATE', ref: 'PRIVATE', memo: 'PRIVATE', email: 'PRIVATE',
  }));
  const { node } = await dashboard(rows, {}, { bank: 'MBB' });
  const table = node('income-body').innerHTML;
  for (const type of ['Income', 'Refund', 'Repayment', 'Pending']) assert.match(table, new RegExp(`>${type}<`));
  assert.doesNotMatch(table, /PRIVATE/);
  assert.equal(node('income-total').textContent, '1 ₫');
  assert.equal(node('income-difference').textContent, '—');
});

test('monthly comparison is MBB-only and leaves missing observations as gaps', async () => {
  const { node, charts, change } = await dashboard([
    txn('spend', 30, '2026-08-03'), txn('income', 70, '2026-08-03'),
    txn('spend', 20, '2026-10-10'), txn('refund', 80, '2026-10-10'),
    txn('income', 999, '2026-10-10', 'VietinBank'),
    txn('income', 60, '2026-11-02'),
  ], { '2026-08': 'observed', '2026-10': 'partial', '2026-12': 'unknown' });
  assert.equal(node('income-trend-section')?.hidden, true);
  assert.equal(charts.has('income-trend-chart'), false);
  assert.equal(node('month-select').value, '2026-12');
  change('bank-select', 'MBB');
  assert.equal(node('income-trend-section').hidden, false);
  const data = charts.get('income-trend-chart').data;
  assert.deepEqual(Array.from(data.labels), ['08/2026', '09/2026', '10/2026', '11/2026', '12/2026']);
  const series = Object.fromEntries(Array.from(data.datasets, d => [d.label, Array.from(d.data)]));
  assert.deepEqual(series, {
    'Observed spending': [30, null, 20, null, null],
    'Observed income': [70, null, null, 60, null],
  });
  change('bank-select', 'VietinBank');
  assert.equal(node('income-trend-section').hidden, true);
  assert.equal(charts.has('income-trend-chart'), false);
});

test('MBB comparison never deducts foreign-currency spending from VND income', async () => {
  const { node, charts } = await dashboard([
    txn('spend', 100), txn('spend', 50, '2026-10-10', 'MBB', { currency: 'AUD' }), txn('income', 300),
  ], {}, { bank: 'MBB' });
  assert.equal(node('income-difference').textContent, '200 ₫');
  assert.deepEqual(Array.from(charts.get('income-trend-chart').data.datasets[0].data), [100]);
});

test('coverage is advisory and does not turn missing rows into zero', async () => {
  const { node, change, requests } = await dashboard([txn('spend', 100)], {
    '2026-09': 'unknown', '2026-10': 'partial', '2026-11': 'observed',
  }, { bank: 'MBB' });
  assert.ok(requests.includes('/api/income-coverage'));
  for (const [month, status] of [['2026-09', 'unknown'], ['2026-10', 'partial'], ['2026-11', 'observed']]) {
    change('month-select', month);
    assert.match(node('income-coverage-note').textContent, new RegExp(`coverage: ${status}`, 'i'));
    assert.equal(node('income-total').textContent, '—');
    assert.equal(node('income-difference').textContent, '—');
  }
});

test('unavailable coverage leaves spending and income visible with unknown status', async () => {
  const { node } = await dashboard([txn('spend', 100), txn('income', 300)], {}, {
    bank: 'MBB', coverageFails: true,
  });
  assert.match(node('summary-cards').innerHTML, /100 ₫/);
  assert.equal(node('income-total').textContent, '300 ₫');
  assert.match(node('income-coverage-note')?.textContent || '', /coverage: unknown/i);
});
