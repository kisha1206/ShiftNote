// Pay types: fixed income with attendance, per shift, per unit, overtime, payments, tax.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const dir = path.resolve(process.argv[2] || path.join(__dirname, '..')), shots = path.resolve(process.argv[3] || path.join(__dirname, 'output', 'pay-types'));
fs.mkdirSync(shots, { recursive: true });
const server = http.createServer((req, res) => {
  let p = new URL(req.url, 'http://x').pathname; if (p.endsWith('/')) p += 'index.html';
  const f = path.join(dir, p); if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
let failures = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };
const r2 = n => Math.round(n * 100) / 100;

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'Australia/Melbourne', locale: 'en-AU', viewport: { width: 390, height: 844 }, acceptDownloads: true });
  await ctx.addInitScript(() => localStorage.setItem('payrate.installed', '1'));
  const page = await ctx.newPage();
  // A fixed weekday, so attendance checks don't depend on the day the tests run (Thursday 10 Dec 2026, 10am Melbourne).
  await page.clock.setSystemTime(new Date('2026-12-09T23:00:00Z'));
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url); await page.evaluate(() => { localStorage.clear(); localStorage.setItem('payrate.installed', '1'); }); await page.reload();

  async function addJob(name, type, rate, opts = {}) {
    await page.click('#new-job'); await page.click('#m-add-job');
    await page.fill('#p-name', name);
    await page.click(`[data-action="pay-type"][data-type="${type}"]`);
    await page.fill('#p-rate', String(rate));
    if (opts.per) await page.selectOption('#p-per', opts.per);
    if (opts.unit) await page.fill('#p-unit', opts.unit);
    if (opts.sun) { await page.click('.pen-box:not([hidden]) summary >> nth=0'); await page.fill('#p-pen-sun', String(opts.sun)); }
    if (opts.sat) { if (!opts.sun) await page.click('.pen-box:not([hidden]) summary >> nth=0'); await page.fill('#p-pen-sat', String(opts.sat)); }
    if (opts.ot) { await page.click('.pen-box:not([hidden]) summary >> nth=1'); await page.fill('#p-ot-after', String(opts.ot[0])); await page.fill('#p-ot-mult', String(opts.ot[1])); }
    if (opts.shot) await page.screenshot({ path: `${shots}/${opts.shot}`, fullPage: true });
    await page.click('#profile-form button[type="submit"].btn');
    await page.waitForTimeout(150);
    return page.evaluate(n => PayrateDebug.state.profiles.find(p => p.name === n).id, name);
  }
  // Opens the form for a job and fills it in.
  async function log(jobId, date, o = {}) {
    await page.evaluate(() => PayrateDebug); // keep page alive
    await page.click('#tab-jobs');
    await page.click(`[data-action="edit-profile"][data-id="${jobId}"]`);
    await page.click('#sheet [data-action="add-shift-for"]');
    await page.fill('#f-date', date); await page.dispatchEvent('#f-date', 'input');
    if (o.start) await page.fill('#f-start', o.start);
    if (o.end) await page.fill('#f-end', o.end);
    if (o.status) await page.selectOption('#f-status', o.status);
    if (o.units != null) await page.fill('#f-units', String(o.units));
    if (o.extras) await page.fill('#f-extras', String(o.extras));
    if (o.repeatDays) {
      await page.click('#f-repeat-btn'); await page.click('[data-action="repeat-mode"][data-mode="custom"]');
      // deselect the default day, then choose the given days
      const cur = await page.$$eval('[data-action="repeat-day"][aria-pressed="true"]', els => els.map(e => +e.dataset.day));
      for (const d of cur) if (!o.repeatDays.includes(d)) await page.click(`[data-action="repeat-day"][data-day="${d}"]`);
      for (const d of o.repeatDays) if (!cur.includes(d)) await page.click(`[data-action="repeat-day"][data-day="${d}"]`);
      await page.click('#f-repeat-btn');
      await page.fill('#f-until', o.until); await page.dispatchEvent('#f-until', 'input');
    }
    const total = await page.textContent('#f-total');
    if (o.shot) await page.screenshot({ path: `${shots}/${o.shot}`, fullPage: true });
    await page.click('#job-form button[type="submit"].btn');
    await page.waitForTimeout(150);
    const err = await page.isVisible('#f-error') ? await page.textContent('#f-error') : '';
    if (err) { console.log('form error:', err); await page.click('.sheet-head [data-action="close-sheet"]'); }
    return total;
  }
  const sumFor = (jobId, from, to) => page.evaluate(([id, a, b]) => Math.round(PayrateDebug.state.jobs
    .filter(j => j.jobId === id && j.date >= a && j.date <= b).reduce((s, j) => s + PayrateDebug.pay(j), 0) * 100) / 100, [jobId, from, to]);

  // ---- Fixed income: $500 per week, Mon–Fri ----
  const sec = await addJob('Security', 'fixed', 500, { per: 'week', shot: 'job-fixed.png' });
  const preview = await log(sec, '2026-11-30', { repeatDays: [1, 2, 3, 4, 5], until: '2026-12-04', shot: 'attendance-form.png' });
  check(preview === '$500.00', 'preview for a full week of attendance is $500: ' + preview);
  check(await sumFor(sec, '2026-11-30', '2026-12-06') === 500, 'full week (5 days) earns exactly $500');
  check(await page.evaluate(() => Math.round(PayrateDebug.pay(PayrateDebug.state.jobs.find(j => j.date === '2026-12-01')) * 100) / 100) === 100, 'each day is $100');
  await log(sec, '2026-12-05', { status: 'worked' });
  check(await sumFor(sec, '2026-11-30', '2026-12-06') === 500, 'an extra Saturday never makes it more than $500');
  // 4 days + 1 unpaid leave
  await log(sec, '2026-11-23', { repeatDays: [1, 2, 3, 4, 5], until: '2026-11-27' });
  const wed = await page.evaluate(() => PayrateDebug.state.jobs.find(j => j.date === '2026-11-25').id);
  await page.click('#tab-history'); await page.click('[data-action="hist-mode"][data-mode="search"]');
  await page.fill('#s-from', '2026-11-01'); await page.dispatchEvent('#s-from', 'change');
  await page.fill('#s-to', '2026-12-31'); await page.dispatchEvent('#s-to', 'change');
  await page.click(`[data-action="edit-shift"][data-id="${wed}"]`);
  await page.selectOption('#f-status', 'unpaid');
  check((await page.textContent('#f-formula')).includes('Unpaid leave'), 'form explains unpaid leave');
  await page.click('#job-form button[type="submit"].btn'); await page.waitForTimeout(150);
  check(await sumFor(sec, '2026-11-23', '2026-11-29') === 400, 'one unpaid leave day takes $100 off: week = $400');
  // Paid leave counts as a day
  await log(sec, '2026-11-16', { repeatDays: [1, 2, 3, 4], until: '2026-11-19' });
  await log(sec, '2026-11-20', { status: 'leave' });
  check(await sumFor(sec, '2026-11-16', '2026-11-22') === 500, 'paid leave counts as a working day: week = $500');
  // Partial week
  await log(sec, '2026-11-09', { repeatDays: [1, 2, 3], until: '2026-11-11' });
  check(await sumFor(sec, '2026-11-09', '2026-11-15') === 300, '3 of 5 days = $300');
  // Leave overlaps nothing
  await log(sec, '2026-11-12', { status: 'sick', start: '09:00', end: '17:00' });
  check(await sumFor(sec, '2026-11-09', '2026-11-15') === 400, 'sick leave is paid: 4 of 5 days = $400');

  // Fortnight and month
  const fn = await addJob('Nanny', 'fixed', 2000, { per: 'fortnight' });
  await log(fn, '2026-10-05', { repeatDays: [1, 2, 3, 4, 5], until: '2026-10-16', start: '06:00', end: '08:00' });
  const fortnight = await page.evaluate(() => { const j = PayrateDebug.state.jobs.find(x => x.title === 'Nanny'); return PayrateDebug.fixedShare(j); });
  check(fortnight.expected === 10, 'a fortnight has 10 working days');
  const fnSum = await sumFor(fn, fortnight.period.start, fortnight.period.end);
  check(fnSum === r2(2000 * fortnight.logged / 10), `fortnight pay matches days logged in it (${fortnight.logged} of 10): ${fnSum}`);
  const mo = await addJob('Office', 'fixed', 4000, { per: 'month' });
  await log(mo, '2026-10-01', { repeatDays: [1, 2, 3, 4, 5], until: '2026-10-31', start: '10:00', end: '11:00' });
  check(await sumFor(mo, '2026-10-01', '2026-10-31') === 4000, 'a full month of attendance earns exactly $4,000');

  // Per shift with Sunday penalty
  const ev = await addJob('Event staff', 'shift', 180, { sun: 1.5 });
  check(await log(ev, '2026-11-01', { start: '12:00', end: '14:00' }) === '$270.00', 'per-shift job on a Sunday ×1.5 = $270');
  check(await log(ev, '2026-11-03', { start: '12:00', end: '23:00' }) === '$180.00', 'per-shift pay ignores shift length');

  // Per unit
  const dl = await addJob('Deliveries', 'unit', 2.5, { unit: 'delivery' });
  check(await log(dl, '2026-11-02', { start: '17:00', end: '21:00', units: 34, extras: 12, shot: 'unit-form.png' }) === '$97.00', '34 deliveries × $2.50 + $12 tips = $97');

  // Hourly with overtime after 8h at ×1.5, and Saturday ×1.25
  const wh = await addJob('Warehouse', 'hourly', 30, { sat: 1.25, ot: [8, 1.5], shot: 'job-overtime.png' });
  check(await log(wh, '2026-11-04', { start: '07:00', end: '17:00' }) === '$330.00', '10h weekday: 8h × $30 + 2h × $45 = $330');
  check(await log(wh, '2026-11-07', { start: '07:00', end: '17:00' }) === '$390.00', '10h Saturday: 8h × $37.50 + 2h × $45 = $390');

  // Changing a job's pay type leaves past shifts alone unless asked
  const before = await sumFor(ev, '2026-11-01', '2026-11-30');
  await page.click('#tab-jobs'); await page.click(`[data-action="edit-profile"][data-id="${ev}"]`);
  await page.click('[data-action="pay-type"][data-type="hourly"]'); await page.fill('#p-rate', '40');
  check((await page.textContent('#p-explain')).includes('keep their old pay type'), 'job sheet warns that logged shifts keep their pay type');
  await page.click('#profile-form button[type="submit"].btn'); await page.waitForTimeout(150);
  check(await sumFor(ev, '2026-11-01', '2026-11-30') === before, 'switching Event staff to hourly does not change its past shifts');

  // Attendance card on Home: "Worked today"
  await page.click('#tab-home');
  await page.screenshot({ path: `${shots}/home-attendance.png`, fullPage: true });
  await page.click(`[data-action="attend-today"][data-id="${sec}"]`); await page.waitForTimeout(150);
  check(await page.evaluate(id => { const d = new Date(), k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; return PayrateDebug.state.jobs.some(j => j.jobId === id && j.date === k); }, sec), '"Worked today" logs attendance');

  // Tax and super
  await page.click('#tab-settings');
  await page.fill('#tax-rate', '20'); await page.dispatchEvent('#tax-rate', 'change');
  await page.fill('#super-rate', '12'); await page.dispatchEvent('#super-rate', 'change');
  await page.check('#track-paid');
  await page.click('#tab-home'); await page.click('[data-action="period"][data-period="all"]');
  const extra = await page.textContent('.payout-extra');
  check(extra.includes('Take-home') && extra.includes('Employer super at 12%'), 'take-home and super shown');

  // Record a payment that is $50 short
  await page.click('#view-home [data-action="mark-paid"]');
  const expected = parseFloat(await page.inputValue('#pm-amount'));
  await page.fill('#pm-amount', String(r2(expected - 50)));
  check((await page.textContent('#pm-diff')).includes('less'), 'payment sheet flags an underpayment');
  await page.screenshot({ path: `${shots}/payment.png`, fullPage: true });
  await page.click('#pay-form button[type="submit"].btn'); await page.waitForTimeout(150);
  await page.click('#tab-history'); await page.click('[data-action="hist-mode"][data-mode="payments"]');
  check((await page.textContent('#view-history')).includes('−$50.00'), 'Payments shows the $50 shortfall');
  await page.screenshot({ path: `${shots}/payments.png`, fullPage: true });
  const paidCount = await page.evaluate(() => PayrateDebug.state.jobs.filter(j => j.paid && j.paymentId).length);
  check(paidCount > 0, 'shifts linked to the payment');
  await page.click('[data-action="del-payment"]'); await page.click('[data-action="del-payment"]'); await page.waitForTimeout(150);
  check(await page.evaluate(() => PayrateDebug.state.jobs.filter(j => j.paid).length) === 0, 'removing a payment marks its shifts unpaid again');
  await page.click('.toast-btn'); await page.waitForTimeout(200);
  check(await page.evaluate(() => PayrateDebug.state.payments.length) === 1, 'undo brings the payment back');

  // Backup includes payments; CSV has pay types
  await page.click('#tab-settings');
  const [bk] = await Promise.all([page.waitForEvent('download'), page.click('#view-settings [data-action="export"]')]);
  const data = JSON.parse(fs.readFileSync(await bk.path(), 'utf8'));
  check(data.payments.length === 1 && data.jobProfiles.some(p => p.payType === 'fixed'), 'backup includes payments and pay types');
  const [csvDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="export-csv-all"]')]);
  const csv = fs.readFileSync(await csvDl.path(), 'utf8');
  check(csv.includes('Fixed income') && csv.includes('Unpaid leave') && csv.includes('/delivery'), 'CSV includes pay type, attendance and units');
  fs.writeFileSync(`${shots}/all.csv`, csv);

  // Clock in on a fixed job produces an attendance entry
  await page.click('#tab-home');
  await page.click('.clock-row'); await page.click(`[data-action="clock-start"][data-id="${mo}"]`);
  await page.evaluate(() => { const a = JSON.parse(localStorage.getItem('payrate.active.v1')); a.startedAt = new Date(Date.now() - 2 * 3600e3).toISOString(); localStorage.setItem('payrate.active.v1', JSON.stringify(a)); });
  await page.reload(); await page.waitForTimeout(300);
  await page.click('[data-action="clock-out"]');
  check(await page.isVisible('#f-status-row') && (await page.textContent('#sheet-title')).includes('Clocked out'), 'clocking out of a fixed job shows attendance');
  await page.click('.sheet-head [data-action="close-sheet"]');

  check(errors.length === 0, 'no console errors ' + JSON.stringify(errors));
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  await browser.close(); server.close();
  process.exit(failures ? 1 : 0);
})();
