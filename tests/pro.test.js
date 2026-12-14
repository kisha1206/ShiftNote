// Tallyshift Pro: paywall gates, founding users, licence activation, refunds, offline. Polar's API is mocked.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const seed = require('./fixtures/legacy-data.js');
const dir = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const shots = path.resolve(process.argv[3] || path.join(__dirname, 'output', 'pro'));
fs.mkdirSync(shots, { recursive: true });
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(dir, p); if (!f.startsWith(dir) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
let failures = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 6000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(100); } return false; }

const ORG = '11111111-1111-4111-8111-111111111111';
const CONFIG = `window.TallyshiftConfig = { version: 'test', supportEmail: 'help@example.com', website: '',
  pro: { checkoutUrl: 'https://buy.polar.sh/polar_cl_test', organizationId: '${ORG}', price: 'A$19.99', devices: 3, freeJobs: 1, launchDate: '2027-01-01', portalUrl: 'https://polar.sh/tallyshift/portal' } };`;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };

// Fake Polar licence keys.
const polar = { keys: { 'GOOD-KEY-1234': { org: ORG, status: 'granted', limit: 3, acts: [] }, 'FULL-KEY-0000': { org: ORG, status: 'granted', limit: 1, acts: ['x'] }, 'OTHER-ORG-KEY': { org: '22222222-2222-4222-8222-222222222222', status: 'granted', limit: 3, acts: [] } }, calls: [], down: false };
function lkBody(key) { const k = polar.keys[key]; return { id: 'lk_' + key, organization_id: k.org, benefit_id: 'ben_1', key, display_key: '****' + key.slice(-4), status: k.status, customer: { email: 'buyer@example.com', name: 'Sam Buyer' } }; }
async function mockPolar(ctx) {
  await ctx.route('https://api.polar.sh/**', route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (polar.down) return route.abort('internetdisconnected');
    const op = new URL(req.url()).pathname.split('/').pop(), b = JSON.parse(req.postData() || '{}');
    polar.calls.push(op + ' ' + b.key);
    const k = polar.keys[b.key];
    const json = (status, body) => route.fulfill({ status, headers: CORS, body: body === undefined ? '' : JSON.stringify(body) });
    if (!k || b.organization_id !== k.org) return json(404, { error: 'ResourceNotFound', detail: 'License key not found.' });
    if (op === 'activate') {
      if (!k) return json(404, { error: 'ResourceNotFound', detail: 'Not found' });
      if (k.status !== 'granted') return json(403, { error: 'NotPermitted', detail: 'License key is revoked.' });
      if (k.acts.length >= k.limit) return json(403, { error: 'NotPermitted', detail: 'License key activation limit reached' });
      const id = 'act_' + (k.acts.length + 1); k.acts.push(id);
      return json(200, { id, license_key_id: 'lk_' + b.key, label: b.label, meta: {}, created_at: new Date().toISOString(), modified_at: null, license_key: lkBody(b.key) });
    }
    if (op === 'validate') {
      if (k.status !== 'granted' || (b.activation_id && !k.acts.includes(b.activation_id))) return json(404, { error: 'ResourceNotFound', detail: 'License key not found.' });
      return json(200, { ...lkBody(b.key), activation: { id: b.activation_id } });
    }
    if (op === 'deactivate') { if (!k.acts.includes(b.activation_id)) return json(404, { error: 'ResourceNotFound', detail: 'x' }); k.acts = k.acts.filter(a => a !== b.activation_id); return json(204); }
    return json(404, {});
  });
}

(async () => {
  await new Promise(r => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const errors = [];
  async function device(name, data, { selling = true } = {}) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'Australia/Melbourne', locale: 'en-AU', viewport: { width: 390, height: 844 } });
    if (selling) await ctx.route('**/config.js', r => r.fulfill({ status: 200, headers: { 'content-type': 'text/javascript' }, body: CONFIG }));
    await mockPolar(ctx);
    await ctx.addInitScript(() => localStorage.setItem('payrate.installed', '1'));
    const page = await ctx.newPage();
    await page.clock.setSystemTime(new Date('2027-02-10T23:00:00Z'));
    page.on('pageerror', e => errors.push(name + ': ' + e));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(name + ': ' + m.text()); });
    await page.goto(base + 'index.html');
    await page.evaluate(d => { localStorage.clear(); localStorage.setItem('payrate.installed', '1'); for (const [k, v] of Object.entries(d)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }, data);
    await page.reload(); await page.waitForTimeout(300);
    return { ctx, page };
  }
  const sheetOpen = p => p.locator('#sheet:not([hidden]) #pro-key-form').count().then(n => n > 0);
  const closeSheet = p => p.click('#sheet-body [data-action="close-sheet"]');
  const lic = p => p.evaluate(() => JSON.parse(localStorage.getItem('payrate.licence.v1') || '{}'));
  const addJob = async (p, name) => { await p.click('#new-job'); await p.click('#m-add-job'); if (await sheetOpen(p)) return false; await p.fill('#p-name', name); await p.fill('#p-rate', '30'); await p.click('#profile-form button[type="submit"].btn'); await p.waitForTimeout(150); return true; };

  /* ===== Not selling (no checkout link): everything unlocked, no Pro card ===== */
  {
    const { ctx, page } = await device('off', { 'payrate.installed': '1' }, { selling: false });
    check(await addJob(page, 'One') && await addJob(page, 'Two'), 'not selling: any number of jobs');
    await page.click('#tab-settings');
    check(await page.locator('#pro-card').count() === 0, 'not selling: no Pro card');
    check(await page.locator('#tax-rate').count() === 1, 'not selling: tax settings available');
    await ctx.close();
  }

  /* ===== New user after launch: free tier ===== */
  const N = await device('new', { 'payrate.installed': '1' });
  let p = N.page;
  check((await lic(p)).founder === false, 'new user after launch is not a founding user');
  check(await addJob(p, 'Cafe'), 'free: first job can be added');
  check(!(await addJob(p, 'Bar')), 'free: second job opens Tallyshift Pro');
  check((await p.locator('#sheet').textContent()).includes('More than one job'), 'Pro sheet says why');
  check(await p.locator('#sheet a[data-action="pro-buy"]').getAttribute('href') === 'https://buy.polar.sh/polar_cl_test', 'Buy link goes to the checkout');
  await p.locator('#sheet-body').screenshot({ path: `${shots}/pro-sheet.png` });
  await closeSheet(p);
  // Log a shift so the other gates have something to act on.
  await p.evaluate(() => PayStore.putJob({ id: 'n1', jobId: PayrateDebug.state.profiles[0].id, title: 'Cafe', date: '2027-02-08', start: '09:00', end: '17:00', rate: 30, createdAt: new Date().toISOString() }));
  await p.reload(); await p.waitForTimeout(300);
  await p.click('#tab-settings');
  await p.fill('#tax-rate', '20'); await p.locator('#tax-rate').dispatchEvent('change');
  check(await sheetOpen(p), 'free: tax estimate opens Pro');
  await closeSheet(p);
  check(!(await p.evaluate(() => JSON.parse(localStorage.getItem('payrate.settings.v1') || '{}').taxRate)), 'free: tax rate not saved');
  await p.click('#track-paid');
  check(await sheetOpen(p), 'free: payment tracking opens Pro');
  await closeSheet(p);
  check(await p.locator('#sync-card [data-action="sync-connect"]').count() > 0, 'backup choices are shown');
  await p.click('#sync-card [data-action="sync-connect"] >> nth=0');
  check(await sheetOpen(p), 'free: automatic backup opens Pro');
  await closeSheet(p);
  check(await p.locator('#view-settings [data-action="export"]').count() === 1, 'free: Export backup is never paywalled');
  // History search: CSV free, print is Pro.
  await p.click('#tab-history'); await p.click('[data-action="hist-mode"][data-mode="search"]');
  await p.evaluate(() => { const s = PayrateDebug.state.search; s.mode = 'range'; s.from = '2027-02-01'; s.to = '2027-02-28'; });
  await p.click('#tab-home'); await p.click('#tab-history');
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 5000 }).catch(() => null), p.click('[data-action="export-csv"]')]);
  check(!!dl && !(await sheetOpen(p)), 'free: CSV timesheet export works');
  await p.click('[data-action="print-timesheet"]');
  check(await sheetOpen(p), 'free: printable timesheet opens Pro');

  // Activation errors
  const activate = async key => { await p.fill('#pro-key', key); await p.click('#pro-activate'); await p.waitForTimeout(300); return (await p.locator('#pro-error').isVisible()) ? await p.locator('#pro-error').textContent() : ''; };
  check((await activate('nope')).includes('doesn\'t look like'), 'bad format rejected without a network call');
  check((await activate('MISSING-KEY-999')).includes('wasn\'t found'), 'unknown key: not found');
  check((await activate('FULL-KEY-0000')).includes('already used on 3 devices'), 'activation limit explained');
  check((await activate('OTHER-ORG-KEY')).includes('wasn\'t found'), 'another seller\'s key is not accepted');
  polar.down = true;
  check((await activate('GOOD-KEY-1234')).includes('No connection'), 'offline activation explained');
  polar.down = false;
  check(await activate('GOOD-KEY-1234') === '', 'good key activates');
  check(await until(async () => (await lic(p)).status === 'active'), 'licence saved as active');
  check(polar.keys['GOOD-KEY-1234'].acts.length === 1, 'one device slot used');
  // Pro now unlocked
  check(await p.locator('#sheet').isHidden(), 'sheet closes after activating');
  await p.click('[data-action="print-timesheet"]');
  check(!(await sheetOpen(p)), 'Pro: printable timesheet available');
  check(await addJob(p, 'Bar'), 'Pro: second job can be added');
  await p.click('#tab-settings');
  const card = await p.locator('#pro-card').textContent();
  check(card.includes('Pro is active') && card.includes('bu•••@example.com') && card.includes('1234') && !card.includes('GOOD-KEY'), 'card shows Pro active with masked email and key');
  await p.locator('#pro-card').screenshot({ path: `${shots}/pro-card.png` });
  const ex = await p.evaluate(async () => JSON.stringify(await PayStore.exportAll()));
  check(!ex.includes('GOOD-KEY') && !ex.includes('payrate.licence'), 'licence key never goes into backups');

  // Weekly check: offline keeps Pro; a refund turns it off without touching data.
  const shiftsBefore = await p.evaluate(() => localStorage.getItem('payrate.jobs.v1'));
  polar.down = true;
  await p.click('[data-action="pro-check"]'); await p.waitForTimeout(300);
  check((await lic(p)).status === 'active', 'offline check keeps Pro');
  polar.down = false;
  polar.keys['GOOD-KEY-1234'].status = 'revoked';
  await p.click('#tab-settings'); await p.click('[data-action="pro-check"]');
  check(await until(async () => (await lic(p)).status === 'inactive'), 'refunded key turns Pro off');
  check(await p.evaluate(() => localStorage.getItem('payrate.jobs.v1')) === shiftsBefore, 'data untouched when Pro turns off');
  await p.click('#tab-settings');
  check((await p.locator('#pro-card').textContent()).includes('Pro is off'), 'card explains Pro is off');
  check(await p.locator('#view-jobs, #tab-jobs').count() > 0, 'app still usable');
  // Reinstate, then remove from this device to free the slot.
  polar.keys['GOOD-KEY-1234'].status = 'granted';
  await p.click('[data-action="pro-open-key"]'); await p.waitForTimeout(100);
  check(await activate('GOOD-KEY-1234') === '', 're-entering the key works');
  await p.click('#tab-settings');
  await p.click('[data-action="pro-remove"]'); await p.click('[data-action="pro-remove"]');
  check(await until(async () => !(await lic(p)).key), 'removed from this device');
  check(polar.keys['GOOD-KEY-1234'].acts.length === 1, 'deactivate freed a slot (1 of the 2 used)');
  await N.ctx.close();

  /* ===== Founding user: data saved before launch ===== */
  const F = await device('founder', seed);
  check((await lic(F.page)).founder === true, 'existing user before launch becomes a founding user');
  check(await addJob(F.page, 'Another'), 'founder: more jobs without paying');
  await F.page.click('#tab-settings');
  check((await F.page.locator('#pro-card').textContent()).includes('Founding user'), 'card thanks the founding user');
  await F.ctx.close();

  /* ===== Opened from the purchase email with ?licence=KEY ===== */
  const L = await device('link', { 'payrate.installed': '1' });
  await L.page.goto(base + 'index.html?licence=GOOD-KEY-1234'); await L.page.waitForTimeout(300);
  check(await L.page.locator('#pro-key').inputValue() === 'GOOD-KEY-1234', 'licence link fills in the key');
  check(!(await L.page.evaluate(() => location.search)).includes('GOOD'), 'key removed from the address bar');
  await L.ctx.close();

  /* ===== Back from Polar's checkout: success URL ?checkout_id={CHECKOUT_ID} ===== */
  const C = await device('checkout', { 'payrate.installed': '1' });
  await C.page.goto(base + 'index.html?checkout_id=chk_123'); await C.page.waitForTimeout(300);
  check(await C.page.locator('#sheet:not([hidden]) #pro-thanks').count() === 1, 'after checkout: thank-you shown with the key box');
  check(await C.page.locator('#pro-thanks a').getAttribute('href') === 'https://polar.sh/tallyshift/portal', 'after checkout: links to the customer portal');
  check(await C.page.locator('#sheet [data-action="pro-buy"]').count() === 0, 'after checkout: no second Buy button');
  check(!(await C.page.evaluate(() => location.search)).includes('checkout_id'), 'checkout id removed from the address bar');
  await C.page.fill('#pro-key', 'GOOD-KEY-1234'); await C.page.click('#pro-activate');
  check(await until(async () => (await lic(C.page)).key === 'GOOD-KEY-1234'), 'after checkout: pasting the key activates Pro');
  await C.ctx.close();

  check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  await browser.close(); server.close();
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
