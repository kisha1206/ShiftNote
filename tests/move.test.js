// Moving to a new web address: the old copy hands all data to the new one.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const seed = require('./fixtures/legacy-data.js');
const dir = path.resolve(process.argv[2] || path.join(__dirname, '..'));
function serve(config) {
  return http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
    if (p === '/config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(config()); }
    const f = path.join(dir, p); if (!f.startsWith(dir) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
}
let failures = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 8000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(100); } return false; }

(async () => {
  let oldPort, newPort;
  const pro = `pro: { checkoutUrl: 'https://buy.polar.sh/x', organizationId: '11111111-1111-4111-8111-111111111111', launchDate: '2027-01-01' }`;
  const oldSrv = serve(() => `window.TallyshiftConfig = { version: 'old', movedTo: 'http://localhost:${newPort}/index.html' };`);
  const newSrv = serve(() => `window.TallyshiftConfig = { version: 'new', ${pro}, acceptMovesFrom: ['http://127.0.0.1:${oldPort}', 'http://127.0.0.1:1'] };`);
  await new Promise(r => oldSrv.listen(0, r)); await new Promise(r => newSrv.listen(0, r));
  oldPort = oldSrv.address().port; newPort = newSrv.address().port;
  const OLD = `http://127.0.0.1:${oldPort}/index.html`, NEW = `http://localhost:${newPort}/index.html`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'Australia/Melbourne', locale: 'en-AU', viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('payrate.installed', '1'); } catch (e) { /* about:blank */ } });
  const errors = [];
  ctx.on('page', pg => { pg.on('pageerror', e => errors.push(String(e))); pg.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); });
  const page = await ctx.newPage();
  await page.clock.setSystemTime(new Date('2027-02-10T23:00:00Z'));
  await page.goto(OLD);
  await page.evaluate(d => { for (const [k, v] of Object.entries(d)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }, seed);
  await page.reload(); await page.waitForTimeout(300);
  check((await page.locator('.notice').allTextContents()).join(' ').includes('new home'), 'old address: "new home" notice on Home');

  // A page at the new address opened without a hand-over does nothing special.
  const [popup] = await Promise.all([ctx.waitForEvent('page'), page.click('[data-action="move-data"]')]);
  await popup.clock.setSystemTime(new Date('2027-02-10T23:00:00Z')).catch(() => {});
  check(await until(async () => await popup.locator('#sheet:not([hidden]) [data-action="import-merge"]').count() > 0), 'new address: import sheet opens with the moved data');
  const sheet = await popup.locator('#sheet').textContent();
  check(sheet.includes('Moving your data') && sheet.includes('127.0.0.1') && sheet.includes('9'), 'sheet says where the 9 shifts came from');
  check(!(await popup.evaluate(() => location.search)).includes('move-from'), 'hand-over parameter removed from the address');
  await popup.click('[data-action="import-merge"]');
  check(await until(async () => (await popup.evaluate(() => JSON.parse(localStorage.getItem('payrate.jobs.v1') || '[]').length)) === 9), 'new address has all 9 shifts');
  const pays = await popup.evaluate(() => PayrateDebug.state.jobs.map(j => Math.round(PayrateDebug.pay(j) * 100) / 100).sort((a, b) => a - b).join(','));
  check(pays === '0,62,62,116,170.5,174,212,300,318', 'pay is the same at the new address');
  check(await popup.evaluate(() => JSON.parse(localStorage.getItem('payrate.licence.v1') || '{}').founder) === true, 'founding user keeps free Pro after moving');
  check(await until(async () => (await page.locator('.notice').allTextContents()).join(' ').includes('was copied to')), 'old address: notice says the data was copied');
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('payrate.jobs.v1')).length) === 9, 'old address keeps its data');

  // A page that isn't allowed can't push data in.
  const evil = await ctx.newPage();
  await evil.goto(OLD.replace('index.html', '404.html'));
  const p2 = await ctx.newPage();
  await p2.goto(NEW + '?move-from=' + encodeURIComponent('http://evil.example'));
  await p2.waitForTimeout(500);
  check(await p2.locator('#sheet:not([hidden])').count() === 0, 'hand-over from an address not in acceptMovesFrom is ignored');

  check(errors.length === 0, 'no page errors ' + JSON.stringify(errors));
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  await browser.close(); oldSrv.close(); newSrv.close();
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
