// Run with node --test tests/frontend-headless.cjs. Uses fixture data, not the live dashboard.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const root = path.join(__dirname, '..');
const firefox = process.env.FIREFOX || 'firefox';

const checkInBrowser = String(async function () {
  const $ = id => document.getElementById(id);
  const expect = (value, message) => { if (!value) throw new Error(message); };
  const pick = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('change')); };
  const clickBank = bank => document.querySelector(`#bank-segment [data-bank="${bank}"]`).click();
  try {
    for (let i = 0; !window.Chart && i < 100; i++) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    expect(window.Chart, 'Chart.js never loaded');
    for (let i = 0; !Chart.getChart('category-chart') && i < 100; i++) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    expect($('month-select').value === '2026-10', 'Latest month is unavailable');
    expect($('pending-badge').textContent === '1', 'Pending badge is wrong');
    expect($('top-list').textContent.includes('Shop'), 'Top list is missing the fixture merchant');
    expect($('txn-body').rows.length === 2, 'Spend table includes a credit');
    $('txn-table').querySelector('th[data-sort=date]').click();
    expect($('txn-body').rows[0].cells[0].textContent === '2026-10-12', 'Spending date sort is broken');
    pick('month-select', '2026-09');
    expect($('income-total').textContent === '200 ₫', 'September income total is wrong');
    expect($('pending-badge').hidden, 'Pending badge leaks across months');
    pick('month-select', '2026-10');
    expect($('income-total').textContent === '300 ₫', 'Income total is wrong');
    expect($('income-difference').textContent === '—', 'Mixed-bank difference was rendered');
    expect($('income-bank-note').textContent.includes('Tất cả bank'), 'All-bank warning is missing');
    clickBank('MBB');
    expect($('income-difference').textContent === '200 ₫', 'MBB difference is wrong');
    expect($('income-coverage-note').textContent.includes('partial'), 'Coverage status is missing');
    const cum = Chart.getChart('cumulative-chart');
    expect(cum, 'Cumulative chart missing');
    expect(cum.data.datasets[0].data.at(-1) === 100, 'Cumulative total is wrong');
    const ctx = cum.ctx;
    const data = ctx.getImageData(0, 0, cum.canvas.width, cum.canvas.height).data;
    let colored = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (data[i + 3] > 128 && Math.max(r, g, b) - Math.min(r, g, b) > 40) colored++;
    }
    expect(colored > 200, 'Cumulative canvas did not paint data');
    $('add-btn').click();
    expect(!$('add-modal').hidden, 'Add modal did not open');
    expect($('add-category').options.length > 0, 'Add form categories are empty');
    $('add-modal').querySelector('[data-close]').click();
    expect($('add-modal').hidden, 'Add modal did not close');
    expect(!document.body.innerText.includes('PRIVATE'), 'Private fixture fields were rendered');
    expect(window.fixtureErrors.length === 0, window.fixtureErrors.join(', '));
    await fetch('/result', { method: 'POST', body: 'PASS' });
  } catch (error) {
    await fetch('/result', { method: 'POST', body: `${error.message}\n${error.stack}\n${window.fixtureErrors.join('\n')}` });
  }
});

test('Firefox headless renders and filters the dashboard against fixture APIs', async t => {
  if (spawnSync(firefox, ['--version']).status !== 0) return t.skip('Firefox not installed');
  const row = (type, amount, date, bank = 'MBB') => ({
    type, amount, date, bank, currency: 'VND', merchant: type === 'spend' ? 'Shop' : 'Salary Co',
    category: 'Groceries', ref: 'PRIVATE', email: 'PRIVATE',
  });
  const fixture = [
    row('spend', 100, '2026-10-10'), row('spend', 50, '2026-10-12', 'VietinBank'),
    row('income', 300, '2026-10-10'), row('refund', 12, '2026-10-10'),
    row('repayment', 13, '2026-10-10'), row('pending', 14, '2026-10-10'),
    row('income', 200, '2026-09-15'), row('spend', 60, '2026-09-10'),
  ];
  const coverage = { months: { '2026-09': 'observed', '2026-10': 'partial', '2026-11': 'unknown' } };
  const assets = new Map([
    ['/static/style.css', 'text/css'], ['/static/app.js', 'text/javascript'], ['/static/chart.min.js', 'text/javascript'],
  ]);
  const index = fs.readFileSync(path.join(root, 'templates/index.html'), 'utf8')
    .replace('</head>', '<script>window.fixtureErrors = []; addEventListener("error", e => fixtureErrors.push(e.message)); addEventListener("unhandledrejection", e => fixtureErrors.push(String(e.reason)));</script></head>')
    .replace('</body>', `<script>(${checkInBrowser})();</script></body>`);
  const { promise: result, resolve } = Promise.withResolvers();
  const server = http.createServer(async (req, res) => {
    if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(index);
    if (assets.has(req.url)) return res.writeHead(200, { 'Content-Type': assets.get(req.url) }).end(fs.readFileSync(path.join(root, req.url.slice(1))));
    if (req.url === '/api/ledger' || req.url === '/api/income-coverage' || req.url === '/api/budget') {
      const payload = req.url === '/api/ledger' ? fixture
        : req.url === '/api/budget' ? { budget: null } : coverage;
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload));
    }
    if (req.url === '/result' && req.method === 'POST') {
      let report = '';
      for await (const chunk of req) report += chunk;
      res.writeHead(204).end();
      resolve(report);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'spending-firefox-'));
  const browser = spawn(firefox, ['--headless', '--no-remote', '--profile', profile, `http://127.0.0.1:${server.address().port}/`]);
  const closed = new Promise(resolve => browser.once('close', resolve));
  let browserLog = '';
  browser.stderr.on('data', data => { browserLog += data; });
  const timer = setTimeout(() => resolve(`Timed out waiting for browser result. ${browserLog}`), 20000);
  try {
    const output = await Promise.race([result, closed.then(code => `Firefox exited (${code}): ${browserLog}`)]);
    assert.equal(output, 'PASS', output);
  } finally {
    clearTimeout(timer);
    browser.kill();
    server.closeAllConnections();
    server.close();
    await closed;
    fs.rmSync(profile, { recursive: true, force: true });
  }
});