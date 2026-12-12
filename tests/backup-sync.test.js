// Automatic backup: Dropbox (redirect + paste), Google Drive, folder. All cloud APIs are mocked.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const dir = path.resolve(process.argv[2] || path.join(__dirname, '..')), shots = path.resolve(process.argv[3] || path.join(__dirname, 'output', 'backup-sync'));
fs.mkdirSync(shots, { recursive: true });
const seed = require('./fixtures/legacy-data.js');
const server = http.createServer((req, res) => {
  let p = new URL(req.url, 'http://x').pathname; if (p.endsWith('/')) p += 'index.html';
  if (p === '/sync-config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end("window.TallyshiftSyncConfig = { dropboxAppKey: 'dbkey', googleClientId: 'gid.apps.googleusercontent.com' };"); }
  const f = path.join(dir, p); if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
let failures = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 8000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(100); } return false; }

// ---- Fake clouds ----
const dbx = { files: {}, calls: [], refreshes: 0, revoked: 0, failNext: 0 };
const gd = { files: {}, calls: [], nextId: 1 };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const json = (route, obj, status = 200) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(obj) });

async function mockClouds(ctx) {
  await ctx.route('https://www.dropbox.com/oauth2/authorize**', route => {
    const q = new URL(route.request().url()).searchParams;
    dbx.lastAuthorize = q;
    if (!q.get('redirect_uri')) return route.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body: '<p>Code: PASTECODE</p>' });
    const back = q.get('redirect_uri') + '?code=GOODCODE&state=' + q.get('state');
    route.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body: `<script>location.href=${JSON.stringify(back)}</script>` });
  });
  await ctx.route('https://api.dropboxapi.com/**', async route => {
    const req = route.request(), u = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    dbx.calls.push(u.pathname);
    if (u.pathname === '/oauth2/token') {
      const b = new URLSearchParams(req.postData());
      if (b.get('grant_type') === 'refresh_token') { dbx.refreshes++; return json(route, { access_token: 'acc' + dbx.refreshes, expires_in: 14400 }); }
      dbx.tokenBody = b;
      return json(route, { access_token: 'acc0', refresh_token: 'ref0', expires_in: 14400 });
    }
    if (u.pathname === '/2/users/get_current_account') return json(route, { name: { display_name: 'Test User' } });
    if (u.pathname === '/2/auth/token/revoke') { dbx.revoked++; return json(route, null); }
    route.fulfill({ status: 404, headers: CORS, body: '' });
  });
  await ctx.route('https://content.dropboxapi.com/**', async route => {
    const req = route.request(), u = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const arg = JSON.parse(req.headers()['dropbox-api-arg']);
    dbx.calls.push(u.pathname + ' ' + arg.path);
    dbx.lastAuth = req.headers()['authorization'];
    if (u.pathname === '/2/files/upload') {
      if (dbx.failNext) { dbx.failNext--; return route.fulfill({ status: 500, headers: CORS, body: 'oops' }); }
      dbx.files[arg.path] = req.postData(); return json(route, { name: arg.path });
    }
    if (u.pathname === '/2/files/download') {
      if (!(arg.path in dbx.files)) return json(route, { error_summary: 'path/not_found/' }, 409);
      return route.fulfill({ status: 200, headers: CORS, body: dbx.files[arg.path] });
    }
  });
  // Google Identity Services: grants a token straight away.
  await ctx.route('https://accounts.google.com/gsi/client', route => route.fulfill({ status: 200, headers: { 'content-type': 'text/javascript' }, body: `
    window.__gisRequests = 0;
    window.google = { accounts: { oauth2: {
      initTokenClient(c) { return { requestAccessToken(o) { window.__gisRequests++; window.__gisPrompt = o && o.prompt; setTimeout(() => c.callback({ access_token: 'g' + window.__gisRequests, expires_in: 3599 }), 10); } }; },
      revoke(t, cb) { window.__gisRevoked = t; cb && cb(); }
    } } };` }));
  await ctx.route('https://www.googleapis.com/**', async route => {
    const req = route.request(), u = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    gd.calls.push(req.method() + ' ' + u.pathname + (u.searchParams.get('uploadType') ? '?' + u.searchParams.get('uploadType') : ''));
    if (u.pathname === '/drive/v3/files' && req.method() === 'GET') {
      const name = /name='([^']+)'/.exec(u.searchParams.get('q'))[1];
      return json(route, { files: Object.entries(gd.files).filter(([, f]) => f.name === name).map(([id, f]) => ({ id, name: f.name })) });
    }
    if (u.pathname === '/upload/drive/v3/files' && req.method() === 'POST') {
      const body = req.postData();
      const meta = JSON.parse(/\r\n\r\n(\{"name".*?\})\r\n/.exec(body)[1]);
      const content = body.split('\r\n\r\n')[2].replace(/\r\n--tallyshift[a-z0-9]+--$/, '');
      const id = 'f' + gd.nextId++; gd.files[id] = { name: meta.name, content };
      return json(route, { id });
    }
    let m = /^\/upload\/drive\/v3\/files\/(\w+)$/.exec(u.pathname);
    if (m && req.method() === 'PATCH') { if (!gd.files[m[1]]) return json(route, {}, 404); gd.files[m[1]].content = req.postData(); return json(route, { id: m[1] }); }
    m = /^\/drive\/v3\/files\/(\w+)$/.exec(u.pathname);
    if (m && u.searchParams.get('alt') === 'media') return gd.files[m[1]] ? route.fulfill({ status: 200, headers: CORS, body: gd.files[m[1]].content }) : json(route, {}, 404);
    route.fulfill({ status: 404, headers: CORS, body: '' });
  });
}

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const errors = [];
  async function device(name, data, init) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'Australia/Melbourne', locale: 'en-AU', viewport: { width: 390, height: 844 } });
    await mockClouds(ctx);
    await ctx.addInitScript(init || (() => {}));
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(name + ': ' + e));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(name + ': ' + m.text()); });
    await page.goto(url);
    await page.evaluate(d => { localStorage.clear(); for (const [k, v] of Object.entries(d)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }, data);
    await page.goto(url + '#settings'); await page.reload(); await page.waitForSelector('#sync-card h2');
    return { ctx, page };
  }
  const syncState = page => page.evaluate(() => JSON.parse(localStorage.getItem('payrate.sync.v1') || '{}'));
  const toastText = page => page.evaluate(() => { const t = document.querySelector('.toast'); return t ? t.textContent : ''; });
  const addShift = (page, id, date) => page.evaluate(([id, date]) => PayStore.putJob({ id, jobId: 'p-cafe', title: 'Cafe', date, start: '09:00', end: '12:00', rate: 26.5, holiday: null, createdAt: new Date().toISOString() }), [id, date]);

  /* ===== Device A: Dropbox with data, redirect sign-in ===== */
  const A = await device('A', seed);
  let pa = A.page;
  check(await pa.locator('#sync-card .sync-option').count() === 3, 'three storage choices offered');
  await pa.locator('#sync-card').screenshot({ path: `${shots}/1-choices.png` });
  await pa.click('[data-action="sync-connect"][data-kind="dropbox"]');
  await pa.waitForURL(u => !u.search.includes('code=') && !u.host.includes('dropbox'), { timeout: 8000 }).catch(() => {});
  check(dbx.lastAuthorize && dbx.lastAuthorize.get('code_challenge_method') === 'S256' && dbx.lastAuthorize.get('token_access_type') === 'offline', 'Dropbox asked with PKCE and offline access');
  check(await until(() => dbx.files['/tallyshift-backup.json']), 'backup uploaded after connecting');
  check(dbx.tokenBody && dbx.tokenBody.get('code') === 'GOODCODE' && dbx.tokenBody.get('code_verifier') && dbx.tokenBody.get('redirect_uri'), 'code exchanged with verifier and redirect_uri');
  check(!(await pa.evaluate(() => location.search)).includes('code'), 'code removed from the address bar');
  let up = JSON.parse(dbx.files['/tallyshift-backup.json']);
  check(up.jobs.length === 9 && up.jobProfiles.length >= 3 && up.holidays.length === 1 && up.app === 'payrate', `uploaded file is a full backup (${up.jobs.length} shifts, ${up.jobProfiles.length} jobs)`);
  check(!JSON.stringify(up).includes('ref0') && !JSON.stringify(up).includes('acc0'), 'no sign-in tokens inside the backup');
  check(Object.keys(dbx.files).some(k => /^\/tallyshift-backup-\d{4}-\d{2}-\d{2}\.json$/.test(k)), 'daily copy uploaded');
  await until(async () => (await pa.locator('#sync-card').textContent()).includes('Last backed up'));
  const card = await pa.locator('#sync-card').textContent();
  check(card.includes('Dropbox (Test User)') && card.includes('Last backed up'), 'card shows Dropbox account and last backup');
  await pa.locator('#sync-card').screenshot({ path: `${shots}/2-connected.png` });

  // A change is backed up automatically, and only one daily copy a day.
  const dailyBefore = dbx.calls.filter(c => c.includes('tallyshift-backup-')).length;
  await addShift(pa, 'new1', '2026-12-09');
  check(await until(() => JSON.parse(dbx.files['/tallyshift-backup.json']).jobs.length === 10), 'new shift reaches Dropbox automatically');
  check(dbx.calls.filter(c => c.includes('tallyshift-backup-')).length === dailyBefore, 'daily copy not re-uploaded the same day');
  // Several quick changes are sent together.
  const before = dbx.calls.filter(c => c.startsWith('/2/files/upload /tallyshift-backup.json')).length;
  for (let i = 0; i < 5; i++) await addShift(pa, 'burst' + i, '2026-12-0' + (i + 1));
  await until(() => JSON.parse(dbx.files['/tallyshift-backup.json']).jobs.length === 15);
  const after = dbx.calls.filter(c => c.startsWith('/2/files/upload /tallyshift-backup.json')).length;
  check(after - before === 1, `5 quick changes sent as one upload (${after - before})`);

  // Expired access token is refreshed quietly.
  await pa.evaluate(() => { const s = JSON.parse(localStorage.getItem('payrate.sync.v1')); s.dropbox.expires = 0; localStorage.setItem('payrate.sync.v1', JSON.stringify(s)); });
  await pa.reload(); await wait(300);
  await addShift(pa, 'new2', '2026-12-10');
  check(await until(() => dbx.refreshes === 1 && JSON.parse(dbx.files['/tallyshift-backup.json']).jobs.length === 16), 'expired token refreshed and backup sent');
  check(dbx.lastAuth === 'Bearer acc1', 'upload used the refreshed token');

  // A failed upload shows an error, then retries and recovers on "Back up now".
  dbx.failNext = 1;
  await addShift(pa, 'new3', '2026-12-11');
  check(await until(async () => (await syncState(pa)).error), 'failed upload recorded');
  await pa.evaluate(() => { location.hash = 'settings'; });
  await pa.click('[data-action="tab"][data-tab="settings"]').catch(() => {});
  await until(async () => (await pa.locator('#sync-card').textContent()).includes('did not go through'));
  check((await pa.locator('#sync-card').textContent()).includes('did not go through'), 'card says the last backup did not go through');
  await pa.locator('#sync-card').screenshot({ path: `${shots}/3-error.png` });
  await pa.click('#sync-card [data-action="sync-now"]');
  check(await until(() => JSON.parse(dbx.files['/tallyshift-backup.json']).jobs.length === 17), 'Back up now recovers');
  check(await until(async () => !(await syncState(pa)).error), 'error cleared');

  /* ===== Device B: new phone, empty, connects the same Dropbox ===== */
  const B = await device('B', { 'payrate.installed': '1' });
  const pb = B.page;
  const uploadsBefore = dbx.calls.filter(c => c.startsWith('/2/files/upload')).length;
  await pb.click('[data-action="sync-connect"][data-kind="dropbox"]');
  check(await until(async () => await pb.locator('#sheet:not([hidden]) [data-action="import-merge"]').count() > 0), 'new phone: found backup offered for import');
  const sheet = await pb.locator('#sheet').textContent();
  check(sheet.includes('Backup found') && sheet.includes('17'), 'sheet says a backup was found with 17 shifts');
  check(await pb.locator('[data-action="import-keep"]').count() === 0, 'no "keep this device" option on an empty device');
  check(dbx.calls.filter(c => c.startsWith('/2/files/upload')).length === uploadsBefore, 'empty device did not overwrite the backup');
  await pb.screenshot({ path: `${shots}/4-found.png`, fullPage: true });
  await pb.click('[data-action="import-merge"]');
  check(await until(async () => (await pb.evaluate(() => JSON.parse(localStorage.getItem('payrate.jobs.v1') || '[]').length)) === 17), 'new phone has all 17 shifts');
  check(await until(async () => !(await syncState(pb)).hold && (await syncState(pb)).lastSyncAt), 'syncing resumes after import');
  check(JSON.parse(dbx.files['/tallyshift-backup.json']).jobs.length === 17, 'backup still has 17 shifts');

  // Restore from backup on device A opens the import sheet.
  await pa.click('#sync-card [data-action="sync-restore"]');
  check(await until(async () => await pa.locator('#sheet:not([hidden]) [data-action="import-replace"]').count() > 0), 'Restore from backup opens the import choices');
  await pa.click('#sheet-body [data-action="close-sheet"]');

  // Device A disconnects.
  await pa.click('#sync-card [data-action="sync-disconnect"]');
  await pa.click('#sync-card [data-action="sync-disconnect"]');
  check(await until(async () => !(await syncState(pa)).provider), 'disconnected');
  check(dbx.revoked === 1, 'Dropbox token revoked on disconnect');
  check(await pa.locator('#sync-card .sync-option').count() === 3, 'choices shown again after disconnect');
  const n = dbx.calls.length; await addShift(pa, 'new4', '2026-12-12'); await wait(5000);
  check(dbx.calls.length === n, 'nothing sent after disconnect ' + JSON.stringify(dbx.calls.slice(n)));

  /* ===== Device C: device with its own data connects to a Dropbox that has a backup -> keep this device ===== */
  const C = await device('C', { 'payrate.installed': '1', 'payrate.jobs.v1': [{ id: 'c1', title: 'Bar', date: '2026-12-01', start: '18:00', end: '22:00', rate: 30, holiday: null, createdAt: '2026-12-01T00:00:00Z' }], 'payrate.holidays.v1': [] });
  const pc = C.page;
  await pc.click('[data-action="sync-connect"][data-kind="dropbox"]');
  check(await until(async () => await pc.locator('#sheet:not([hidden]) [data-action="import-keep"]').count() > 0), 'device with data gets a "keep this device" option');
  // Cancel: syncing stays on hold, card offers Choose.
  await pc.click('#sheet-body [data-action="close-sheet"]');
  await addShift(pc, 'c2', '2026-12-02'); await wait(5000);
  check(JSON.parse(dbx.files['/tallyshift-backup.json']).jobs.length === 17, 'on hold: backup not overwritten while undecided');
  check((await pc.locator('#sync-card').textContent()).includes('A backup is already in'), 'card asks to choose');
  await pc.locator('#sync-card').screenshot({ path: `${shots}/5-hold.png` });
  await pc.click('#sync-card [data-action="sync-choose"]');
  await pc.click('[data-action="import-keep"]');
  check(await until(() => JSON.parse(dbx.files['/tallyshift-backup.json']).jobs.length === 2), 'keep this device: backup replaced with this device (2 shifts)');
  await C.ctx.close();

  /* ===== Device D: iPhone home-screen app, paste-code sign-in ===== */
  const D = await device('D', seed, () => { Object.defineProperty(navigator, 'standalone', { get: () => true }); });
  const pd = D.page;
  const [popup] = await Promise.all([pd.waitForEvent('popup'), pd.click('[data-action="sync-connect"][data-kind="dropbox"]')]);
  check(!dbx.lastAuthorize.get('redirect_uri'), 'paste flow asks Dropbox without a redirect');
  await popup.close();
  await pd.waitForSelector('#sync-code');
  await pd.locator('#sync-card').screenshot({ path: `${shots}/6-paste.png` });
  await pd.fill('#sync-code', ' PASTECODE ');
  await pd.click('#sync-paste-form button[type="submit"]');
  check(await until(async () => await pd.locator('#sheet:not([hidden]) [data-action="import-keep"]').count() > 0), 'paste code connected and found the existing backup');
  check(dbx.tokenBody.get('code') === 'PASTECODE' && !dbx.tokenBody.get('redirect_uri'), 'pasted code exchanged without redirect_uri');
  await pd.click('[data-action="import-merge"]');
  check(await until(async () => JSON.parse(dbx.files['/tallyshift-backup.json']).jobs.length === 11), 'merge then backup: 9 + 2 = 11 shifts');
  await D.ctx.close();

  /* ===== Device L: Dropbox only has the backup saved under the old name (ShiftNote) ===== */
  dbx.files['/shiftnote-backup.json'] = dbx.files['/tallyshift-backup.json'];
  delete dbx.files['/tallyshift-backup.json'];
  const L = await device('L', { 'payrate.installed': '1', 'payrate.jobs.v1': [{ id: 'f1', title: 'Cafe', date: '2026-12-03', start: '07:00', end: '11:00', rate: 28, holiday: null, createdAt: '2026-12-03T00:00:00Z' }], 'payrate.holidays.v1': [] });
  const pl = L.page;
  await pl.click('[data-action="sync-connect"][data-kind="dropbox"]');
  check(await until(async () => await pl.locator('#sheet:not([hidden]) [data-action="import-keep"]').count() > 0), 'old-name backup (shiftnote-backup.json) is found when connecting');
  await pl.click('[data-action="import-merge"]');
  check(await until(() => dbx.files['/tallyshift-backup.json'] && JSON.parse(dbx.files['/tallyshift-backup.json']).jobs.length === 12), 'merged with the old-name backup and saved under the new name: 11 + 1 = 12');
  check(JSON.parse(dbx.files['/shiftnote-backup.json']).jobs.length === 11, 'old-name backup left untouched');
  await L.ctx.close();

  /* ===== Device E: Google Drive ===== */
  const E = await device('E', seed);
  const pe = E.page;
  await pe.click('[data-action="sync-connect"][data-kind="gdrive"]');
  check(await until(() => Object.values(gd.files).some(f => f.name === 'tallyshift-backup.json')), 'Google Drive: backup created');
  const main = () => Object.values(gd.files).find(f => f.name === 'tallyshift-backup.json');
  check(JSON.parse(main().content).jobs.length === 9, 'Google Drive file has 9 shifts');
  check(Object.values(gd.files).some(f => /^tallyshift-backup-\d{4}-\d{2}-\d{2}\.json$/.test(f.name)), 'Google Drive daily copy');
  check(await pe.evaluate(() => window.__gisPrompt) === 'consent', 'first Google sign-in asks for consent');
  await addShift(pe, 'g1', '2026-12-09');
  check(await until(() => JSON.parse(main().content).jobs.length === 10), 'Google Drive: change sent');
  check(gd.calls.some(c => c.startsWith('PATCH')), 'existing file updated in place (PATCH)');
  check(Object.values(gd.files).filter(f => f.name === 'tallyshift-backup.json').length === 1, 'only one main file in Drive');
  // Token runs out: backup pauses, Home shows a notice, one tap carries on.
  await pe.evaluate(() => { const s = JSON.parse(localStorage.getItem('payrate.sync.v1')); s.gdrive.expires = 0; localStorage.setItem('payrate.sync.v1', JSON.stringify(s)); });
  await pe.goto(url + '#home'); await pe.reload(); await wait(300);
  await addShift(pe, 'g2', '2026-12-10');
  check(await until(async () => (await syncState(pe)).needsAction), 'expired Google token pauses backup');
  check(await until(async () => (await pe.locator('.notice').allTextContents()).join(' ').includes('Automatic backup is paused')), 'Home shows "Automatic backup is paused"');
  await pe.screenshot({ path: `${shots}/7-google-paused.png`, fullPage: true });
  await pe.click('.notice [data-action="sync-now"]');
  check(await until(() => JSON.parse(main().content).jobs.length === 11), 'one tap signs in again and sends the backup');
  check(await until(async () => (await pe.locator('.notice').allTextContents()).join(' ').indexOf('paused') === -1), 'notice goes away');
  // Restore on a second Google device.
  const F = await device('F', { 'payrate.installed': '1' });
  await F.page.click('[data-action="sync-connect"][data-kind="gdrive"]');
  check(await until(async () => await F.page.locator('#sheet:not([hidden]) [data-action="import-replace"]').count() > 0), 'Google Drive: new device finds the backup');
  await F.page.click('[data-action="import-replace"]'); await F.page.click('[data-action="import-replace"]');
  check(await until(async () => (await F.page.evaluate(() => JSON.parse(localStorage.getItem('payrate.jobs.v1') || '[]').length)) === 11), 'Google Drive: new device restored 11 shifts');
  await L.ctx.close(); await E.ctx.close();

  /* ===== Device G: folder (stands in with the browser's private file system) ===== */
  const G = await device('G', seed, () => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Google Drive', { create: true });
  });
  const pg = G.page;
  await pg.click('[data-action="sync-connect"][data-kind="folder"]');
  const readFolder = () => pg.evaluate(async () => {
    let d; try { d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Google Drive'); } catch (e) { return {}; }
    const out = {}; for await (const [n, h] of d.entries()) { if (n.endsWith('.crswap')) continue; try { out[n] = await (await h.getFile()).text(); } catch (e) {} } return out;
  });
  check(await until(async () => (await readFolder())['tallyshift-backup.json']), 'folder: backup file written');
  check(JSON.parse((await readFolder())['tallyshift-backup.json']).jobs.length === 9, 'folder file has 9 shifts');
  check((await pg.locator('#sync-card').textContent()).includes('the folder "Google Drive"'), 'card names the folder');
  await addShift(pg, 'f1', '2026-12-09');
  check(await until(async () => JSON.parse((await readFolder())['tallyshift-backup.json']).jobs.length === 10), 'folder: change written');
  // Survives a reload (handle kept in IndexedDB).
  await pg.reload(); await wait(300);
  await addShift(pg, 'f2', '2026-12-10');
  check(await until(async () => JSON.parse((await readFolder())['tallyshift-backup.json']).jobs.length === 11), 'folder: still writing after reload');
  // Old daily copies pruned to 30.
  await pg.evaluate(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Google Drive');
    for (let i = 1; i <= 35; i++) { const w = await (await d.getFileHandle(`tallyshift-backup-2025-01-${String(i).padStart(2, '0')}.json`, { create: true })).createWritable(); await w.write('{}'); await w.close(); }
    const s = JSON.parse(localStorage.getItem('payrate.sync.v1')); s.lastDaily = null; localStorage.setItem('payrate.sync.v1', JSON.stringify(s));
  });
  await pg.reload(); await wait(300);
  await addShift(pg, 'f3', '2026-12-11');
  check(await until(async () => Object.keys(await readFolder()).filter(n => /\d{4}-\d{2}-\d{2}/.test(n)).length === 30), 'folder: daily copies kept to 30');
  check(Object.keys(await readFolder()).includes('tallyshift-backup.json'), 'folder: main file kept');
  await G.ctx.close();

  /* ===== No config: explains it isn't switched on ===== */
  const H = await device('H', seed);
  await H.page.route('**/sync-config.js', r => r.fulfill({ status: 200, headers: { 'content-type': 'text/javascript' }, body: 'window.TallyshiftSyncConfig = {};' }));
  await H.page.evaluate(() => { window.showDirectoryPicker = undefined; });
  await H.page.addInitScript(() => { delete window.showDirectoryPicker; });
  await H.page.reload();
  const kinds = await H.page.locator('#sync-card .sync-option').evaluateAll(els => els.map(e => e.dataset.kind));
  check(!kinds.includes('dropbox') && !kinds.includes('gdrive'), `no Dropbox/Google without keys (${kinds})`);
  await H.ctx.close();

  // Exports never carry sync state.
  const ex = await pb.evaluate(async () => JSON.stringify(await PayStore.exportAll()));
  check(!ex.includes('acc0') && !ex.includes('ref0') && !ex.includes('payrate.sync'), 'Export backup has no sync tokens');

  check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  await browser.close(); server.close();
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
