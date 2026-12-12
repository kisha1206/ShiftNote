// End-to-end check of the new features on top of old saved data.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const seed = require('./fixtures/legacy-data.js');
const dir = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const shots = path.resolve(process.argv[3] || path.join(__dirname, 'output', 'app'));
fs.mkdirSync(shots, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(dir, p);
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
let failures = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'Australia/Melbourne', locale: 'en-AU', viewport: { width: 390, height: 844 }, acceptDownloads: true });
  await ctx.addInitScript(() => { localStorage.setItem('payrate.installed', '1'); });
  const page = await ctx.newPage();
  // A fixed day, so results don't depend on when the tests run (Thursday 10 Dec 2026, 10am Melbourne).
  await page.clock.setSystemTime(new Date('2026-12-09T23:00:00Z'));
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.evaluate(seed => { localStorage.clear(); for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }, seed);
  await page.reload(); await page.waitForTimeout(500);
  const dbg = fn => page.evaluate(fn);
  const shifts = () => page.evaluate(() => JSON.parse(localStorage.getItem('payrate.jobs.v1')));

  await page.screenshot({ path: `${shots}/home.png` });

  // Clock in, break, clock out
  await page.click('.clock-row');
  await page.click('[data-action="clock-start"] >> text=Delivery');
  check(await page.isVisible('.clock-card'), 'clock card shows after clocking in');
  const active = await page.evaluate(() => JSON.parse(localStorage.getItem('payrate.active.v1')));
  check(active && active.startedAt, 'active shift is saved, so it survives closing the app');
  // Pretend the shift started 3 hours ago with a 20 min break.
  await page.evaluate(() => {
    const a = JSON.parse(localStorage.getItem('payrate.active.v1'));
    const now = Date.now();
    a.startedAt = new Date(now - 3 * 3600e3).toISOString();
    a.breaks = [{ start: new Date(now - 2 * 3600e3).toISOString(), end: new Date(now - 2 * 3600e3 + 20 * 60e3).toISOString() }];
    localStorage.setItem('payrate.active.v1', JSON.stringify(a));
  });
  await page.reload(); await page.waitForTimeout(400);
  check((await page.textContent('#clock-time')).startsWith('2:4'), 'timer shows worked time less the break: ' + await page.textContent('#clock-time'));
  await page.screenshot({ path: `${shots}/clock.png` });
  await page.click('[data-action="clock-break"]');
  check((await page.textContent('.ck-head')).includes('On a break'), 'break started');
  await page.click('[data-action="clock-break"]');
  await page.click('[data-action="clock-out"]');
  check(await page.inputValue('#f-break') === '20', 'clock-out form has the break: ' + await page.inputValue('#f-break'));
  await page.fill('#f-notes', 'Busy rush hour');
  await page.screenshot({ path: `${shots}/clockout-form.png` });
  const before = (await shifts()).length;
  await page.click('#job-form button[type="submit"].btn');
  await page.waitForTimeout(300);
  const after = await shifts();
  check(after.length === before + 1, 'clock-out saved a shift');
  const clocked = after.find(s => s.notes === 'Busy rush hour');
  check(clocked && clocked.breakMins === 20 && clocked.jobId === 'p-del', 'clocked shift has job, break and note');
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('payrate.active.v1'))) === null, 'clock cleared after saving');

  // New shift with break and tips
  await page.click('#new-job'); await page.click('#m-add-shift');
  await page.click('[data-action="pick-job"] >> text=Cafe').catch(async () => { await page.click('#f-job-btn'); await page.click('[data-action="pick-job"] >> text=Cafe'); });
  await page.fill('#f-date', '2026-12-02');
  await page.fill('#f-start', '09:00'); await page.fill('#f-end', '17:00');
  await page.fill('#f-break', '30'); await page.fill('#f-extras', '10');
  await page.fill('#f-notes', 'Closing shift, trained Sam');
  check((await page.textContent('#f-total')) === '$208.75', 'form total = 7.5h × 26.50 + 10: ' + await page.textContent('#f-total'));
  await page.screenshot({ path: `${shots}/form.png`, fullPage: true });
  await page.click('#job-form button[type="submit"].btn');
  await page.waitForTimeout(300);
  const s10 = (await shifts()).find(s => s.notes === 'Closing shift, trained Sam');
  check(s10 && s10.breakMins === 30 && s10.extras === 10, 'shift saved with break and tips');
  check(await page.evaluate(id => Math.round(PayrateDebug.pay(PayrateDebug.state.jobs.find(j => j.id === id)) * 100) / 100, s10.id) === 208.75, 'pay includes break and tips');

  // Validation: break longer than shift
  await page.click('#new-job'); await page.click('#m-add-shift');
  await page.fill('#f-date', '2026-12-03'); await page.fill('#f-start', '09:00'); await page.fill('#f-end', '10:00'); await page.fill('#f-break', '60');
  check(!(await page.isHidden('#f-error')) && (await page.textContent('#f-error')).includes('break'), 'break as long as the shift is refused');
  await page.click('.sheet-head [data-action="close-sheet"]');

  // Penalty rates: Sunday ×1.5 on Delivery. s6 (Sun 22 Nov, holiday null) 2h × 31 = 62 → 93
  await page.click('#tab-jobs');
  await page.click('[data-action="edit-profile"] >> text=Delivery');
  await page.click('.pen-box summary');
  await page.fill('#p-pen-sun', '1.5');
  await page.screenshot({ path: `${shots}/job.png`, fullPage: true });
  await page.click('#profile-form button[type="submit"].btn');
  await page.waitForTimeout(300);
  const pay6 = await page.evaluate(() => Math.round(PayrateDebug.pay(PayrateDebug.state.jobs.find(j => j.id === 's6')) * 100) / 100);
  check(pay6 === 93, 'Sunday penalty applied: ' + pay6);
  const pay5 = await page.evaluate(() => Math.round(PayrateDebug.pay(PayrateDebug.state.jobs.find(j => j.id === 's5')) * 100) / 100);
  check(pay5 === 93, 'Sunday penalty applies to a shift whose holiday switch is off: ' + pay5);
  const pay1 = await page.evaluate(() => Math.round(PayrateDebug.pay(PayrateDebug.state.jobs.find(j => j.id === 's1')) * 100) / 100);
  check(pay1 === 212, 'other jobs unchanged');

  // Delete + Undo
  await page.click('#tab-history');
  await page.click('[data-action="hist-mode"][data-mode="search"]');
  await page.click('[data-action="search-preset"][data-preset="lastmonth"]');
  await page.click('[data-action="edit-shift"][data-id="s1"]');
  await page.click('[data-action="delete-shift"][data-scope="one"]');
  await page.click('[data-action="delete-shift"][data-scope="one"]');
  await page.waitForTimeout(200);
  check(!(await shifts()).some(s => s.id === 's1'), 'shift deleted');
  await page.click('.toast-btn');
  await page.waitForTimeout(300);
  check((await shifts()).some(s => s.id === 's1'), 'undo brings the shift back');

  // Search text + CSV
  await page.fill('#s-from', '2026-01-01'); await page.dispatchEvent('#s-from', 'change');
  await page.fill('#s-to', '2026-12-31'); await page.dispatchEvent('#s-to', 'change');
  await page.fill('#s-text', 'trained');
  await page.waitForTimeout(200);
  const found = await page.$$eval('#view-history .job', els => els.length);
  check(found === 1, 'search by note finds 1 shift: ' + found);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="export-csv"]')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  check(csv.includes('Closing shift, trained Sam') && csv.includes('208.75'), 'CSV has the shift');
  fs.writeFileSync(`${shots}/timesheet.csv`, csv);
  await page.screenshot({ path: `${shots}/search.png`, fullPage: true });

  // Pay period + paid tracking
  await page.click('#tab-settings');
  await page.selectOption('#pay-type', 'fortnightly');
  await page.check('#track-paid');
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${shots}/settings.png`, fullPage: true });
  await page.click('#tab-home');
  await page.click('[data-action="period"][data-period="all"]');
  check(await page.isVisible('.unpaid-row'), 'unpaid amount shows when tracking payments');
  await page.click('#view-home [data-action="mark-paid"]');
  await page.click('#pay-form button[type="submit"].btn');
  await page.waitForTimeout(200);
  const unpaidLeft = (await shifts()).filter(s => !s.paid && s.date <= '2026-12-09').length;
  check(unpaidLeft === 0, 'all past shifts marked paid');
  await page.click('[data-action="period"][data-period="pay"]');
  await page.screenshot({ path: `${shots}/home-after.png`, fullPage: true });

  // Backup export, then merge-import the same file: nothing duplicated
  await page.click('#tab-settings');
  const [bk] = await Promise.all([page.waitForEvent('download'), page.click('#view-settings [data-action="export"]')]);
  const backupPath = await bk.path();
  const count = (await shifts()).length;
  await page.setInputFiles('#import-file', backupPath);
  await page.click('[data-action="import-merge"]');
  await page.waitForTimeout(300);
  check((await shifts()).length === count, 'merging the same backup adds no duplicates');

  // Delete everything, then bring it back from a restore point
  await page.click('#clear-all'); await page.click('#clear-all');
  await page.waitForTimeout(300);
  check((await shifts()).length === 0, 'delete all works');
  await page.click('[data-action="restore-snap"] >> nth=0');
  await page.click('[data-action="restore-snap"] >> nth=0');
  await page.waitForTimeout(300);
  check((await shifts()).length === count, 'restore point brings everything back: ' + (await shifts()).length);

  // Replace-import the backup into an empty profile works too
  await page.evaluate(() => localStorage.clear());
  await page.reload(); await page.waitForTimeout(300);
  await page.click('#tab-settings');
  await page.setInputFiles('#import-file', backupPath);
  await page.click('[data-action="import-replace"]'); await page.click('[data-action="import-replace"]');
  await page.waitForTimeout(300);
  check((await shifts()).length === count, 'replace-import restores all shifts');

  // Wide screen render
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.click('#tab-home');
  await page.screenshot({ path: `${shots}/wide.png` });

  check(errors.length === 0, 'no console errors ' + JSON.stringify(errors));
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  await browser.close(); server.close();
  process.exit(failures ? 1 : 0);
})();
