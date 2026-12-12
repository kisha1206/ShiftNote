/*
 * Tallyshift Pro: a one-time licence that unlocks the Pro features on a few devices.
 *
 * Selling is switched off until `pro.checkoutUrl` is set in config.js. While it is off,
 * every feature is unlocked, exactly as before.
 *
 * Licences are sold by Polar (polar.sh), the merchant of record: it charges and pays the
 * right GST/VAT/sales tax and emails the buyer a licence key. The app uses Polar's public
 * customer licence API straight from the browser (no secret key), so Tallyshift needs no
 * server of its own:
 *   activate    when a key is entered: uses one of the key's device slots
 *   validate    about once a week when online: notices refunds and revoked keys
 *   deactivate  "Remove from this device": frees the slot for another device
 *
 * Offline first: a licence that was active stays active without a connection. Only a clear
 * answer from Polar (key not found, revoked, disabled, expired) turns it off, and even then
 * no data is ever locked: Pro only gates adding more of a Pro thing or using a Pro tool.
 *
 * People who were already using the app before Pro launched keep everything free
 * ("founding user"), decided once from when their data was first saved.
 *
 * Stored in localStorage under "payrate.licence.v1". It is never put in backup files.
 */
(function () {
  'use strict';

  const KEY = 'payrate.licence.v1';
  const API = ((window.TallyshiftConfig || {}).pro || {}).sandbox
    ? 'https://sandbox-api.polar.sh/v1/customer-portal/license-keys/'   // Polar's test mode
    : 'https://api.polar.sh/v1/customer-portal/license-keys/';
  const WEEK = 7 * 864e5;
  const cfg = Object.assign({
    checkoutUrl: '', organizationId: '', benefitId: '', price: '', freeJobs: 1, launchDate: '', devices: 3
  }, (window.TallyshiftConfig || {}).pro || {});
  const listeners = new Set();

  // What Pro unlocks. Anything not listed here is free for everyone.
  const FEATURES = {
    jobs: cfg.freeJobs === 1 ? 'More than one job' : `More than ${cfg.freeJobs} jobs`,
    payments: 'Payments received: what you have been paid and what is still owed',
    tax: 'Take-home pay with tax and super estimates',
    pdf: 'Printable timesheets (save as PDF) for any pay period',
    autobackup: 'Automatic backup to Dropbox, Google Drive or a folder'
  };

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  let st = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* storage full: kept for this visit */ } notify(); }
  function notify() { for (const fn of listeners) { try { fn(api.status()); } catch (e) { /* ignore */ } } }

  const selling = () => !!cfg.checkoutUrl;
  const active = () => !selling() || st.founder === true || (st.key && st.status === 'active');

  function deviceName() {
    const ua = navigator.userAgent;
    const what = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'device';
    const app = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'browser';
    return `Tallyshift on ${what} (${app}), ${new Date().toISOString().slice(0, 10)}`;
  }

  async function call(path, fields) {
    let res;
    try {
      res = await fetch(API + path, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ organization_id: cfg.organizationId, ...fields })
      });
    } catch (e) { const err = new Error('No connection. Connect to the internet and try again.'); err.offline = true; throw err; }
    let body = {};
    try { body = await res.json(); } catch (e) { /* 204 or not JSON */ }
    if (res.status >= 500 || res.status === 429) { const err = new Error('The licence service is busy. Try again in a minute.'); err.offline = true; throw err; }
    return { status: res.status, body };
  }

  // Keys from other sellers on Polar never match our organization. With several products,
  // benefitId keeps it to Tallyshift Pro.
  const ours = lk => !!lk && lk.organization_id === cfg.organizationId && (!cfg.benefitId || lk.benefit_id === cfg.benefitId);

  function maskEmail(e) {
    if (!e || !e.includes('@')) return '';
    const [u, d] = e.split('@');
    return u.slice(0, 2) + '•••@' + d;
  }

  const api = {
    FEATURES,
    config: cfg,
    status() {
      return {
        selling: selling(), pro: active(), founder: st.founder === true, key: st.key ? '••••' + st.key.slice(-4) : '',
        email: st.email || '', name: st.name || '', status: st.status || null, problem: st.problem || null,
        checkedAt: st.checkedAt || null, price: cfg.price
      };
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // Is this feature available right now?
    has(feature) { return active() || !(feature in FEATURES); },
    freeJobs: () => cfg.freeJobs,

    // Founding users: anyone who saved data before Pro launched keeps everything free.
    // Decided once; a later reset or restore doesn't change the answer.
    // recheck: data was just brought in (import, restore, or moving from the old web address),
    // so someone who wasn't a founding user on this device may turn out to be one.
    grandfather(firstSavedAt, recheck) {
      if (!selling() || !cfg.launchDate) return;
      if (st.founder !== undefined && !(recheck && st.founder === false)) return;
      if (recheck && !(firstSavedAt && firstSavedAt < cfg.launchDate)) return;
      if (firstSavedAt && firstSavedAt < cfg.launchDate) { st.founder = true; st.founderSince = firstSavedAt; }
      else st.founder = false;
      save();
    },

    async activate(rawKey) {
      const key = String(rawKey || '').trim();
      if (!cfg.organizationId) throw new Error('Licences are not set up in this copy of the app yet (organizationId in config.js).');
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new Error('That doesn\'t look like a licence key. Copy it from your purchase email.');
      const { status, body } = await call('activate', { key, label: deviceName(), meta: { app: 'Tallyshift' } });
      if (status === 404) throw new Error('That licence key wasn\'t found. Check it matches the one in your purchase email.');
      if (status === 403) {
        const d = String(body.detail || '').toLowerCase();
        if (d.includes('limit')) throw new Error(`This key is already used on ${cfg.devices} devices. Remove it from one you no longer use (Settings → Tallyshift Pro on that device), or email support.`);
        throw new Error('That licence key is no longer active (it may have been refunded). Email support if this is wrong.');
      }
      if (status !== 200 || !body.id) throw new Error((body && typeof body.detail === 'string' && body.detail) || 'That licence key could not be activated. Try again.');
      const lk = body.license_key;
      if (!ours(lk)) {
        call('deactivate', { key, activation_id: body.id }).catch(() => {});
        throw new Error('That licence key is for a different product.');
      }
      const c = lk.customer || {};
      st = { ...st, key, activationId: body.id, status: 'active', problem: null,
        email: maskEmail(c.email), name: c.name || '', display: lk.display_key || '',
        activatedAt: new Date().toISOString(), checkedAt: new Date().toISOString() };
      save();
      return api.status();
    },

    // Quietly checks once a week. Only a definite "no" from Lemon Squeezy turns Pro off.
    async check(force) {
      if (!selling() || !st.key) return api.status();
      if (!force && st.checkedAt && Date.now() - Date.parse(st.checkedAt) < WEEK) return api.status();
      try {
        const { status, body } = await call('validate', { key: st.key, ...(st.activationId ? { activation_id: st.activationId } : {}), ...(cfg.benefitId ? { benefit_id: cfg.benefitId } : {}) });
        if (status === 200 && body.status === 'granted' && ours(body)) { st.status = 'active'; st.problem = null; }
        else if (status === 200 || status === 404) {
          // Not found, revoked, disabled or expired, or this device's activation was removed.
          st.status = 'inactive';
          st.problem = 'Your licence is no longer active on this device (it may have been refunded, or this device was removed from it). Your data is all still here. Enter your key again or email support.';
        }
        st.checkedAt = new Date().toISOString(); save();
      } catch (e) { /* offline or busy: try again another day */ }
      return api.status();
    },

    // Frees this device's slot so the key can be used on another device.
    async deactivate() {
      if (st.key && st.activationId) {
        const { status } = await call('deactivate', { key: st.key, activation_id: st.activationId });
        if (status !== 204 && status !== 404) throw new Error('Could not remove the licence. Try again.');
      }
      const founder = st.founder;
      st = founder === undefined ? {} : { founder, founderSince: st.founderSince };
      save();
      return api.status();
    },

    buyUrl() {
      if (!cfg.checkoutUrl) return '';
      return cfg.checkoutUrl;
    }
  };

  window.TallyshiftPro = api;
})();
