// Data saved by the first version of the app must load unchanged and give the same pay.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const seed = require('./fixtures/legacy-data.js');
const dir = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(dir, p); if (!f.startsWith(dir) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
let failures = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };
// Pay per shift worked out by the first version of the app.
const EXPECTED = { s1: 212, s2: 170.5, s3: 318, s4: 300, s5: 62, s6: 62, s7: 0, s8: 174, s9: 116 };

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'Australia/Melbourne', locale: 'en-AU' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.evaluate(seed => { localStorage.clear(); for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }, seed);
  await page.reload(); await page.waitForTimeout(800);
  const r = await page.evaluate(() => {
    const d = window.PayrateDebug, pays = {};
    for (const s of d.state.jobs) pays[s.id] = Math.round(d.pay(s) * 100) / 100;
    return { pays, profiles: d.state.profiles.map(p => p.name).sort(), count: d.state.jobs.length, keys: Object.keys(localStorage) };
  });
  check(r.count === 9, 'all 9 saved shifts load');
  for (const [id, want] of Object.entries(EXPECTED)) check(r.pays[id] === want, `shift ${id} pays ${want} (got ${r.pays[id]})`);
  check(JSON.stringify(r.profiles) === JSON.stringify(['Bar work', 'Cafe', 'Delivery', 'Untitled']), 'jobs kept, and the shift saved before jobs existed gets its own job');
  for (const k of ['payrate.jobs.v1', 'payrate.jobprofiles.v1', 'payrate.holidays.v1', 'payrate.settings.v1']) check(r.keys.includes(k), `storage key ${k} kept`);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('payrate.jobs.v1')));
  check(saved.every(s => seed['payrate.jobs.v1'].some(o => o.id === s.id && o.date === s.date && o.start === s.start && o.end === s.end && o.rate === s.rate)), 'saved shifts unchanged');
  // Existing users get a one-time note about the new name; new users never see it.
  const renameNote = () => page.locator('[data-action="rename-seen"]').count();
  check(await renameNote() === 1, 'existing user sees "ShiftNote is now Tallyshift" once');
  await page.click('[data-action="rename-seen"]'); await page.reload(); await page.waitForTimeout(500);
  check(await renameNote() === 0, 'rename note stays dismissed after reload');
  const fresh = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  await fresh.goto(url); await fresh.evaluate(() => localStorage.setItem('payrate.installed', '1'));
  await fresh.reload(); await fresh.waitForTimeout(500); await fresh.click('[data-action="load-sample"]'); await fresh.reload(); await fresh.waitForTimeout(500);
  check(await fresh.locator('[data-action="rename-seen"]').count() === 0, 'new user does not see the rename note');
  for (const t of ['history', 'jobs', 'settings', 'home']) { await page.click(`#tab-${t}`); await page.waitForTimeout(150); }
  check(errors.length === 0, 'no console errors ' + JSON.stringify(errors));
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  await browser.close(); server.close();
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
