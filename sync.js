/*
 * Automatic backup for Tallyshift: keeps a copy of the backup file in the user's own storage.
 *
 *   dropbox  Dropbox, signed in with OAuth (PKCE, no server needed). Stays connected.
 *   gdrive   Google Drive, signed in with Google. Google's sign-in from a web page lasts
 *            about an hour, so after that the user taps "Back up now" to carry on.
 *   folder   A folder on this computer (Chrome and Edge), for example one that the
 *            Google Drive, OneDrive, iCloud or Dropbox app keeps in sync.
 *
 * What is written: "tallyshift-backup.json" (always the latest) and, once a day,
 * "tallyshift-backup-YYYY-MM-DD.json" so earlier days can be brought back. Reading falls
 * back to "shiftnote-backup.json", the file written before the app was renamed.
 * The file is the same as Export backup, so Import backup reads it on any device.
 *
 * Safety: nothing is uploaded while this device has no data, so a new or reset phone
 * can never overwrite a good backup. When a backup already exists in the storage being
 * connected, uploading waits until the user decides what to do with it.
 *
 * Sign-in details are kept in localStorage under "payrate.sync.v1" (never in backups).
 */
(function () {
  'use strict';

  const KEY = 'payrate.sync.v1';
  const PKCE_KEY = 'payrate.sync.pkce';
  const FILE = 'tallyshift-backup.json';
  const LEGACY_FILE = 'shiftnote-backup.json'; // the name used before the app became Tallyshift
  const cfg = window.TallyshiftSyncConfig || {};
  const listeners = new Set();
  const Store = () => window.PayStore;

  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const datedName = () => `tallyshift-backup-${today()}.json`;

  /* ---------- Saved sync state ---------- */

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  let st = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* storage full: keep in memory */ } notify(); }
  function notify() { for (const fn of listeners) { try { fn(status()); } catch (e) { /* ignore */ } } }

  class NeedsAction extends Error {}
  class Offline extends Error {}

  async function http(url, opts, what) {
    let res;
    try { res = await fetch(url, opts); } catch (e) { throw new Offline('No connection. The backup will be sent when you are back online.'); }
    if (res.status === 401) throw new NeedsAction(`${what} asked you to sign in again.`);
    return res;
  }

  /* ---------- Dropbox ---------- */

  const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const randomString = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const redirectUri = () => new URL('./', location.href).href;
  const iosHomeScreen = () => window.navigator.standalone === true;

  const dropbox = {
    name: 'Dropbox',
    available: () => !!cfg.dropboxAppKey && !!(window.crypto && crypto.subtle),
    // Opens Dropbox's sign-in. Comes back to the app with ?code=…, or on an iPhone
    // home-screen app shows a code to paste (the page can't return into the app there).
    async connect() {
      const verifier = randomString(48), stateId = randomString(16);
      const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      const paste = iosHomeScreen();
      localStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state: stateId, paste }));
      const q = new URLSearchParams({
        client_id: cfg.dropboxAppKey, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256',
        token_access_type: 'offline', state: stateId
      });
      if (!paste) q.set('redirect_uri', redirectUri());
      const url = 'https://www.dropbox.com/oauth2/authorize?' + q;
      if (paste) { window.open(url, '_blank'); return { paste: true }; }
      location.href = url;
      return { redirect: true };
    },
    async finish(code) {
      const p = JSON.parse(localStorage.getItem(PKCE_KEY) || 'null');
      if (!p) throw new Error('The Dropbox sign-in expired. Tap Dropbox again.');
      const body = new URLSearchParams({ code: code.trim(), grant_type: 'authorization_code', client_id: cfg.dropboxAppKey, code_verifier: p.verifier });
      if (!p.paste) body.set('redirect_uri', redirectUri());
      const res = await http('https://api.dropboxapi.com/oauth2/token', { method: 'POST', body }, 'Dropbox');
      if (!res.ok) throw new Error('Dropbox did not accept the sign-in. Try again.');
      const t = await res.json();
      localStorage.removeItem(PKCE_KEY);
      st.dropbox = { refresh: t.refresh_token, access: t.access_token, expires: Date.now() + (t.expires_in || 14400) * 1000 };
      try {
        const who = await http('https://api.dropboxapi.com/2/users/get_current_account', { method: 'POST', headers: { Authorization: 'Bearer ' + t.access_token } }, 'Dropbox');
        if (who.ok) { const a = await who.json(); st.dropbox.account = (a.name && a.name.display_name) || a.email || ''; }
      } catch (e) { /* the name is only for display */ }
    },
    async token() {
      const d = st.dropbox || {};
      if (d.access && d.expires - 60e3 > Date.now()) return d.access;
      if (!d.refresh) throw new NeedsAction('Connect Dropbox again.');
      const res = await http('https://api.dropboxapi.com/oauth2/token', {
        method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: d.refresh, client_id: cfg.dropboxAppKey })
      }, 'Dropbox');
      if (res.status === 400) throw new NeedsAction('Dropbox access was removed. Connect Dropbox again.');
      if (!res.ok) throw new Error('Dropbox is not responding. It will be tried again.');
      const t = await res.json();
      d.access = t.access_token; d.expires = Date.now() + (t.expires_in || 14400) * 1000;
      st.dropbox = d; save();
      return d.access;
    },
    async upload(name, text) {
      const res = await http('https://content.dropboxapi.com/2/files/upload', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + await this.token(), 'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': JSON.stringify({ path: '/' + name, mode: 'overwrite', mute: true }) },
        body: new Blob([text], { type: 'application/octet-stream' })
      }, 'Dropbox');
      if (res.status === 507 || res.status === 409) throw new Error('Your Dropbox is full or the file could not be saved.');
      if (!res.ok) throw new Error('Dropbox could not save the backup. It will be tried again.');
    },
    async download(name) {
      const res = await http('https://content.dropboxapi.com/2/files/download', {
        method: 'POST', headers: { Authorization: 'Bearer ' + await this.token(), 'Dropbox-API-Arg': JSON.stringify({ path: '/' + name }) }
      }, 'Dropbox');
      if (res.status === 409) return null;
      if (!res.ok) throw new Error('Could not read the backup from Dropbox.');
      return res.text();
    },
    async disconnect() {
      try { const t = (st.dropbox || {}).access; if (t) await fetch('https://api.dropboxapi.com/2/auth/token/revoke', { method: 'POST', headers: { Authorization: 'Bearer ' + t } }); } catch (e) { /* ignore */ }
      delete st.dropbox;
    },
    label: () => 'Dropbox' + ((st.dropbox || {}).account ? ` (${st.dropbox.account})` : '')
  };

  /* ---------- Google Drive ---------- */

  let gisLoading = null;
  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (!gisLoading) {
      gisLoading = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
        s.onload = () => resolve(); s.onerror = () => { gisLoading = null; reject(new Offline('Could not reach Google. Check your connection.')); };
        document.head.appendChild(s);
      });
    }
    return gisLoading;
  }
  // Must be called straight from a tap: Google opens a small sign-in window.
  async function googleSignIn(prompt) {
    await loadGis();
    return new Promise((resolve, reject) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: cfg.googleClientId, scope: 'https://www.googleapis.com/auth/drive.file',
        callback: r => {
          if (r && r.access_token) {
            st.gdrive = { ...(st.gdrive || {}), access: r.access_token, expires: Date.now() + (r.expires_in || 3600) * 1000 };
            save(); resolve();
          } else reject(new Error('Google sign-in was cancelled.'));
        },
        error_callback: () => reject(new Error('Google sign-in was closed before it finished.'))
      });
      client.requestAccessToken({ prompt });
    });
  }

  const gdrive = {
    name: 'Google Drive',
    available: () => !!cfg.googleClientId,
    async connect() { await googleSignIn('consent'); st.gdrive.files = {}; return {}; },
    async token(interactive) {
      const g = st.gdrive || {};
      if (g.access && g.expires - 60e3 > Date.now()) return g.access;
      if (!interactive) throw new NeedsAction('Google needs you to sign in again. Tap "Back up now".');
      await googleSignIn('');
      return st.gdrive.access;
    },
    async findId(name, interactive) {
      const files = (st.gdrive.files = st.gdrive.files || {});
      if (files[name]) return files[name];
      const q = encodeURIComponent(`name='${name}' and trashed=false`);
      const res = await http(`https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name)`,
        { headers: { Authorization: 'Bearer ' + await this.token(interactive) } }, 'Google');
      if (!res.ok) throw new Error('Google Drive is not responding. It will be tried again.');
      const found = (await res.json()).files || [];
      if (found[0]) { files[name] = found[0].id; save(); }
      return found[0] ? found[0].id : null;
    },
    async upload(name, text, interactive) {
      const auth = { Authorization: 'Bearer ' + await this.token(interactive) };
      const id = await this.findId(name, interactive);
      if (id) {
        const res = await http(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`,
          { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' }, body: text }, 'Google');
        if (res.ok) return;
        if (res.status !== 404) throw new Error('Google Drive could not save the backup. It will be tried again.');
        delete st.gdrive.files[name];
      }
      const boundary = 'tallyshift' + Math.random().toString(36).slice(2);
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: 'application/json' })}\r\n` +
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--`;
      const res = await http('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
        { method: 'POST', headers: { ...auth, 'Content-Type': 'multipart/related; boundary=' + boundary }, body }, 'Google');
      if (!res.ok) throw new Error('Google Drive could not save the backup. It will be tried again.');
      st.gdrive.files[name] = (await res.json()).id; save();
    },
    async download(name, interactive) {
      const id = await this.findId(name, interactive);
      if (!id) return null;
      const res = await http(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { Authorization: 'Bearer ' + await this.token(interactive) } }, 'Google');
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('Could not read the backup from Google Drive.');
      return res.text();
    },
    async disconnect() {
      try { const t = (st.gdrive || {}).access; if (t && window.google && google.accounts) google.accounts.oauth2.revoke(t, () => {}); } catch (e) { /* ignore */ }
      delete st.gdrive;
    },
    label: () => 'Google Drive'
  };

  /* ---------- A folder on this computer ---------- */

  // Folder handles can't go in localStorage, so they live in a tiny IndexedDB store.
  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('shiftnote-sync', 1) // name kept from ShiftNote so the chosen folder is remembered;
      open.onupgradeneeded = () => open.result.createObjectStore('handles');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('handles', mode), os = tx.objectStore('handles');
        const req = fn(os);
        tx.oncomplete = () => { open.result.close(); resolve(req && req.result); };
        tx.onerror = () => reject(tx.error);
      };
    });
  }
  let dirHandle = null;
  async function folderHandle() {
    if (!dirHandle) dirHandle = await idb('readonly', os => os.get('dir'));
    if (!dirHandle) throw new NeedsAction('Choose the backup folder again.');
    return dirHandle;
  }
  async function folderPermission(h, interactive) {
    const opts = { mode: 'readwrite' };
    if ((await h.queryPermission(opts)) === 'granted') return;
    if (interactive && (await h.requestPermission(opts)) === 'granted') return;
    throw new NeedsAction('The browser needs your OK to write to the backup folder again. Tap "Back up now".');
  }

  const folder = {
    name: 'Folder',
    available: () => typeof window.showDirectoryPicker === 'function' && typeof indexedDB !== 'undefined',
    async connect() {
      const h = await window.showDirectoryPicker({ id: 'shiftnote-backup', mode: 'readwrite' });
      await idb('readwrite', os => os.put(h, 'dir'));
      dirHandle = h; st.folder = { name: h.name };
      return {};
    },
    async upload(name, text, interactive) {
      const h = await folderHandle();
      await folderPermission(h, interactive);
      const w = await (await h.getFileHandle(name, { create: true })).createWritable();
      await w.write(text); await w.close();
      // Keep the last 30 daily copies in the folder.
      if (name !== FILE) {
        const old = [];
        for await (const [n] of h.entries()) if (/^tallyshift-backup-\d{4}-\d{2}-\d{2}\.json$/.test(n)) old.push(n);
        old.sort();
        for (const n of old.slice(0, Math.max(0, old.length - 30))) { try { await h.removeEntry(n); } catch (e) { /* ignore */ } }
      }
    },
    async download(name, interactive) {
      const h = await folderHandle();
      await folderPermission(h, interactive);
      try { return await (await (await h.getFileHandle(name)).getFile()).text(); } catch (e) { return null; }
    },
    async disconnect() { dirHandle = null; try { await idb('readwrite', os => os.delete('dir')); } catch (e) { /* ignore */ } delete st.folder; },
    label: () => `the folder "${(st.folder || {}).name || 'backup'}"`
  };

  const PROVIDERS = { dropbox, gdrive, folder };
  const current = () => PROVIDERS[st.provider] || null;

  /* ---------- Syncing ---------- */

  let timer = null, running = null;

  function status() {
    const p = current();
    return {
      provider: st.provider || null, label: p ? p.label() : '', lastSyncAt: st.lastSyncAt || null, error: st.error || null,
      needsAction: !!st.needsAction, pending: !!st.dirty, busy: !!running, hold: !!st.hold, pastePending: !!st.pastePending,
      available: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, v.available()]))
    };
  }

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => { if (st.dirty) run(false); }, ms);
  }

  // Sends the backup. interactive: started by a tap, so a sign-in window may be shown.
  async function run(interactive) {
    const p = current();
    if (!p || st.hold) return status();
    if (running) { st.dirty = true; return running; }
    running = (async () => {
      notify();
      try {
        if (await Store().isEmpty()) { st.error = null; st.dirty = false; return; }
        st.dirty = false;
        const text = JSON.stringify(await Store().exportAll(), null, 1);
        await p.upload(FILE, text, interactive);
        if (st.lastDaily !== today()) { await p.upload(datedName(), text, interactive); st.lastDaily = today(); }
        st.lastSyncAt = new Date().toISOString(); st.error = null; st.needsAction = false;
      } catch (e) {
        st.dirty = true;
        st.error = e.message || 'The backup could not be sent. It will be tried again.';
        st.needsAction = e instanceof NeedsAction;
        if (!(e instanceof NeedsAction) && !(e instanceof Offline)) schedule(60e3);
      } finally {
        running = null; save();
      }
    })();
    await running;
    if (st.dirty && !st.needsAction && !st.error) schedule(1000);
    return status();
  }

  // Reads the latest backup, or the one saved under the app's old name if there is no new one yet.
  async function downloadLatest(p, interactive) {
    return (await p.download(FILE, interactive)) || (await p.download(LEGACY_FILE, interactive));
  }

  // After connecting: if the storage already has a backup, don't overwrite it until the user decides.
  async function afterConnect() {
    let remote = null;
    try { const text = await downloadLatest(current(), true); remote = text ? JSON.parse(text) : null; } catch (e) { remote = null; }
    if (remote && Array.isArray(remote.jobs) && Array.isArray(remote.holidays) && (remote.jobs.length || (remote.jobProfiles || []).length)) { st.hold = true; save(); return { existing: remote }; }
    st.dirty = true; save();
    await run(true);
    return {};
  }

  const api = {
    status,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    providers: () => Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { name: v.name, available: v.available() }])),

    // Starts connecting. Returns { existing } when a backup is already there, { paste } when a
    // Dropbox code must be pasted, { redirect } when the page is leaving for Dropbox.
    async connect(kind) {
      const p = PROVIDERS[kind];
      if (!p || !p.available()) throw new Error('That storage is not available in this browser.');
      if (st.provider && st.provider !== kind) await api.disconnect();
      const r = await p.connect();
      if (r && (r.redirect || r.paste)) { if (r.paste) { st.pastePending = true; save(); } return r; }
      st.provider = kind; st.error = null; st.needsAction = false; st.lastDaily = null; save();
      return afterConnect();
    },
    // Dropbox: finish signing in with the code from the page Dropbox showed.
    async finishPaste(code) {
      await dropbox.finish(code);
      st.provider = 'dropbox'; st.pastePending = false; st.error = null; st.needsAction = false; st.lastDaily = null; save();
      return afterConnect();
    },
    cancelPaste() { st.pastePending = false; localStorage.removeItem(PKCE_KEY); save(); },
    // Dropbox: the sign-in came back to the app with ?code=…
    async handleRedirect() {
      const q = new URLSearchParams(location.search);
      const code = q.get('code'), stateId = q.get('state');
      const p = JSON.parse(localStorage.getItem(PKCE_KEY) || 'null');
      if (!code && !q.get('error')) return null;
      try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* ignore */ }
      if (q.get('error')) { localStorage.removeItem(PKCE_KEY); return { error: 'Dropbox sign-in was cancelled.' }; }
      if (!p || p.state !== stateId) return { error: 'That Dropbox sign-in could not be matched. Tap Dropbox again.' };
      try {
        await dropbox.finish(code);
        st.provider = 'dropbox'; st.error = null; st.needsAction = false; st.lastDaily = null; save();
        return { connected: true, ...(await afterConnect()) };
      } catch (e) { return { error: e.message }; }
    },
    async disconnect() {
      const p = current();
      if (p) await p.disconnect();
      st = { }; save();
    },
    // Release the hold after the user chose what to do with a backup found in the storage.
    async release() { if (!st.hold) return; st.hold = false; st.dirty = true; save(); return run(true); },
    async download(interactive) {
      const p = current();
      if (!p) return null;
      const text = await downloadLatest(p, interactive);
      return text ? JSON.parse(text) : null;
    },
    now: () => { st.dirty = true; return run(true); },
    markDirty() { if (!st.provider) return; if (!st.dirty) { st.dirty = true; save(); } schedule(4000); },
    // Load Google's sign-in script ahead of the tap, so its window isn't blocked as a pop-up.
    prepare() { if (gdrive.available() && (!st.provider || st.provider === 'gdrive')) loadGis().catch(() => {}); },
    flush() { if (st.provider && st.dirty && !st.hold) { clearTimeout(timer); run(false); } }
  };

  // Every saved change to shifts, jobs, holidays or settings queues a backup.
  if (Store() && Store().onChange) Store().onChange(() => api.markDirty());
  // Another tab of the app connected, synced or disconnected: use its state.
  window.addEventListener('storage', e => { if (e.key === KEY) { st = load(); dirHandle = null; notify(); } });

  // Keep it moving: when the app is put away, when the connection returns, and on start.
  document.addEventListener('visibilitychange', () => { if (document.hidden) api.flush(); });
  window.addEventListener('online', () => { if (st.provider && st.dirty) run(false); });
  window.addEventListener('pagehide', () => api.flush());
  if (st.provider && (st.dirty || !st.lastSyncAt || Date.now() - Date.parse(st.lastSyncAt) > 864e5)) setTimeout(() => api.flush(), 2500);

  window.TallyshiftSync = api;
})();
