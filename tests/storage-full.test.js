// Storage that refuses writes: the app must warn, keep working in memory, and never damage what is saved.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const seed = require('./fixtures/legacy-data.js');
const dir = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const server = http.createServer((req, res) => {
  let p = new URL(req.url, 'http://x').pathname; if (p.endsWith('/')) p += 'index.html';
  const f = path.join(dir, p); if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
let failures = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };
(async () => {
  await new Promise(r => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(url);
  await page.evaluate(seed => { localStorage.clear(); for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); localStorage.setItem('payrate.settings.v1', JSON.stringify({ ...seed['payrate.settings.v1'], lastBackupAt: new Date().toISOString() })); }, seed);
  await page.reload(); await page.waitForTimeout(400);
  const savedBefore = await page.evaluate(() => localStorage.getItem('payrate.jobs.v1'));
  // From now on the device storage is full.
  await page.evaluate(() => { const orig = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k.startsWith('payrate.')) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } return orig.call(this, k, v); }; });
  await page.click('#new-job'); await page.click('#m-add-shift');
  await page.fill('#f-date', '2026-12-04'); await page.fill('#f-start', '09:00'); await page.fill('#f-end', '12:00');
  await page.click('#job-form button[type="submit"].btn'); await page.waitForTimeout(300);
  const inMemory = await page.evaluate(() => PayrateDebug.state.jobs.some(j => j.date === '2026-12-04'));
  const warned = await page.isVisible('.danger-notice');
  const savedAfter = await page.evaluate(() => localStorage.getItem('payrate.jobs.v1'));
  check(inMemory, 'new shift still shown this session');
  check(warned, 'warning shown');
  check(savedBefore === savedAfter, 'saved data untouched');
  // Export still works and includes the unsaved shift.
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.danger-notice [data-action="export"]')]);
  const data = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  check(data.jobs.some(j => j.date === '2026-12-04'), 'backup includes unsaved shift');
  // Corrupted JSON is parked, not overwritten
  await page.evaluate(() => { delete Storage.prototype.setItem; });
  const page2 = await ctx.newPage();
  await page2.goto(url);
  await page2.evaluate(() => localStorage.setItem('payrate.holidays.v1', '{broken'));
  await page2.reload(); await page2.waitForTimeout(400);
  const parked = await page2.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('payrate.holidays.v1.unreadable-')).map(k => localStorage.getItem(k)));
  check(parked[0] === '{broken', 'unreadable data parked for recovery');
  check(errors.length === 0, 'no page errors ' + JSON.stringify(errors));
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  await browser.close(); server.close();
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
