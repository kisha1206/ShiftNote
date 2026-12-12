/*
 * Loaded first. Two jobs:
 *  1. Remember the last few errors on this device (never any shift data), so a
 *     person can send them to support from Settings → Help and support.
 *  2. Offline support: register the service worker, and when a new version has
 *     been published, switch to it without interrupting someone mid-edit.
 */
(function () {
  'use strict';
  const KEY = 'payrate.errors.v1';
  const MAX = 20;
  const version = (window.TallyshiftConfig || {}).version || '';

  function read() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } }
  function log(msg, where) {
    try {
      const list = read();
      const text = String(msg || 'Unknown error').slice(0, 300);
      const last = list[list.length - 1];
      if (last && last.msg === text && last.where === where) { last.count = (last.count || 1) + 1; last.at = new Date().toISOString(); }
      else list.push({ at: new Date().toISOString(), msg: text, where: String(where || '').slice(0, 160), v: version });
      localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
    } catch (e) { /* storage full or blocked: nothing more to do */ }
  }
  window.addEventListener('error', e => {
    if (!e.message) return; // a missing image or similar, not a script error
    const file = (e.filename || '').split('/').pop();
    log(e.message, file ? `${file}:${e.lineno}:${e.colno}` : '');
  });
  window.addEventListener('unhandledrejection', e => {
    const r = e.reason;
    log(r && r.message ? r.message : String(r), r && r.stack ? String(r.stack).split('\n')[1] || '' : 'promise');
  });
  window.TallyshiftErrors = {
    list: read,
    clear() { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } },
    log
  };

  // Offline support. When a new version takes over, reload into it, but wait while
  // a form or sheet is open so nothing being typed is lost.
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    const hadController = !!navigator.serviceWorker.controller;
    let pending = false;
    const busy = () => { const s = document.getElementById('sheet'); return !!(s && !s.hidden); };
    function reloadWhenFree() {
      if (!busy()) { location.reload(); return; }
      const s = document.getElementById('sheet');
      new MutationObserver((_, obs) => { if (!busy()) { obs.disconnect(); location.reload(); } })
        .observe(s, { attributes: true, attributeFilter: ['hidden'] });
    }
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !pending) { pending = true; reloadWhenFree(); }
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').then(reg => {
        document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
      }).catch(() => {});
    });
  }
})();
