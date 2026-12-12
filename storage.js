/*
 * Storage layer for Tallyshift (formerly ShiftNote, and before that Payrate).
 *
 * Every screen talks to window.PayStore only, never to localStorage directly.
 * To move to an online database later, write another object with the same
 * async methods (for example one that calls a REST API) and assign it to
 * window.PayStore instead of createLocalStore(). Nothing else has to change.
 *
 * IMPORTANT: the localStorage keys below are the ones the first version of the
 * app used. Never rename them: people's saved shifts live under these keys.
 * New fields are always optional so data saved by older versions keeps working.
 *
 * Shapes:
 *   Job      { id, name, rate: number | null, createdAt, updatedAt?,
 *              penalties?: { sat: number, sun: number, hol: number } }  (multipliers; default 1, 1, 2)
 *   Shift    { id, jobId, title (the job's name), date: 'YYYY-MM-DD', start: 'HH:MM',
 *              end: 'HH:MM', rate: number, holiday: true | false | null,
 *              breakMins?: number, extras?: number (tips, allowances), notes?: string,
 *              paid?: boolean, seriesId?, repeat?, createdAt, updatedAt? }
 *              holiday null = follow the holidays list automatically.
 *              Shifts are stored under the older "jobs" key and methods
 *              (listJobs/putJob/deleteJob) so existing data keeps working.
 *   Holiday  { id, date: 'YYYY-MM-DD', name, yearly: boolean }
 *   Settings { currency, lastRate, region, hiddenHolidays: ['YYYY-MM-DD'], lastJobId?,
 *              payCycle?: { type: 'weekly' | 'fortnightly' | 'monthly', anchor: 'YYYY-MM-DD' },
 *              trackPaid?: boolean, lastBackupAt?: ISO string }
 *   Job adds { payType?: 'hourly' | 'shift' | 'unit' | 'fixed', unitName?, fixedPer?: 'week' | 'fortnight' | 'month' | 'year',
 *              workDays?: [0-6], overtime?: { after: hours, mult }, defaultStart?, defaultEnd? }
 *              For each pay type "rate" is the amount per hour, per shift, per unit or per period.
 *   Shift adds { payType?, per?, units?, status?: 'worked' | 'leave' | 'sick' | 'unpaid', paymentId? }
 *              (saved from the job when logged, like the rate; missing = hourly, worked)
 *   Payment  { id, date, amount, expected, shiftIds: [], jobNames: [], note, createdAt }  money received
 *   Active   { jobId, startedAt: ISO, breaks: [{ start: ISO, end: ISO }], breakSince: ISO | null } | null
 *              (a shift that is being clocked right now)
 *   Snapshot { at: ISO, reason, data }  automatic restore points, kept on this device only
 */
(function () {
  'use strict';

  const KEYS = {
    profiles: 'payrate.jobprofiles.v1', jobs: 'payrate.jobs.v1', holidays: 'payrate.holidays.v1', settings: 'payrate.settings.v1',
    active: 'payrate.active.v1', payments: 'payrate.payments.v1', snapshots: 'payrate.snapshots.v1'
  };
  const DATA_KEYS = ['profiles', 'jobs', 'holidays', 'settings', 'active', 'payments'];
  const DEFAULT_SETTINGS = { currency: '$', lastRate: null, region: 'AU', hiddenHolidays: [] };
  const MAX_SNAPSHOTS = 6;

  function createLocalStore() {
    // When localStorage is blocked (private windows, previews) or full, the
    // latest value is kept in memory so the app stays usable for the session.
    const memory = {};
    const failed = new Set();
    let onError = null;

    function read(key, fallback) {
      if (failed.has(key)) return memory[key];
      let raw = null;
      try { raw = localStorage.getItem(key); } catch (e) { return key in memory ? memory[key] : fallback; }
      if (raw == null) return key in memory ? memory[key] : fallback;
      try { return JSON.parse(raw); } catch (e) {
        // Never overwrite data we cannot read: park a copy so it can be recovered by hand.
        try { localStorage.setItem(key + '.unreadable-' + Date.now(), raw); } catch (e2) { /* ignore */ }
        return fallback;
      }
    }

    function tryWrite(key, text) {
      try { localStorage.setItem(key, text); return true; } catch (e) { return false; }
    }

    // Returns true when the value reached localStorage.
    let onChange = null;
    function write(key, value) {
      if (onChange && key !== KEYS.snapshots) { try { onChange(key); } catch (e) { /* ignore */ } }
      const text = JSON.stringify(value);
      let ok = tryWrite(key, text);
      // Full? Restore points are the only thing we may give up, oldest first.
      if (!ok && key !== KEYS.snapshots) {
        let snaps = readSnapshots();
        while (!ok && snaps.length) {
          snaps = snaps.slice(1);
          tryWrite(KEYS.snapshots, JSON.stringify(snaps)) || tryRemove(KEYS.snapshots);
          ok = tryWrite(key, text);
        }
      }
      if (ok) { failed.delete(key); delete memory[key]; return true; }
      memory[key] = value; failed.add(key);
      if (key !== KEYS.snapshots && onError) onError(key);
      return false;
    }

    function tryRemove(key) { try { localStorage.removeItem(key); return true; } catch (e) { return false; } }

    function readSnapshots() { const s = read(KEYS.snapshots, []); return Array.isArray(s) ? s : []; }

    function newId() {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
      return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }

    function putIn(key, item) {
      const list = read(key, []);
      const now = new Date().toISOString();
      const saved = { ...item, id: item.id || newId(), createdAt: item.createdAt || now, updatedAt: now };
      const i = list.findIndex(x => x.id === saved.id);
      if (i >= 0) list[i] = saved; else list.push(saved);
      write(key, list);
      return saved;
    }

    function currentData() {
      return {
        jobProfiles: read(KEYS.profiles, []), jobs: read(KEYS.jobs, []), holidays: read(KEYS.holidays, []),
        settings: read(KEYS.settings, {}), active: read(KEYS.active, null), payments: read(KEYS.payments, [])
      };
    }

    function isEmpty(d) { return !d.jobs.length && !d.jobProfiles.length && !d.holidays.length; }

    const store = {
      kind: 'local',

      onWriteError(fn) { onError = fn; },
      // Called after any saved data changes (used to keep the cloud backup up to date).
      onChange(fn) { onChange = fn; },
      // True when there is nothing worth backing up (so an empty device never overwrites a backup).
      async isEmpty() { return isEmpty(currentData()); },
      // True when every save so far reached the device's storage.
      healthy() { return !DATA_KEYS.some(k => failed.has(KEYS[k])); },

      async listJobs() { return read(KEYS.jobs, []); },
      async putJob(job) { return putIn(KEYS.jobs, job); },
      async putJobs(list) {
        // Save many shifts in one write.
        const all = read(KEYS.jobs, []), now = new Date().toISOString(), out = [];
        const index = new Map(all.map((j, i) => [j.id, i]));
        for (const job of list) {
          const saved = { ...job, id: job.id || newId(), createdAt: job.createdAt || now, updatedAt: now };
          if (index.has(saved.id)) all[index.get(saved.id)] = saved; else { index.set(saved.id, all.length); all.push(saved); }
          out.push(saved);
        }
        write(KEYS.jobs, all);
        return out;
      },
      async deleteJob(id) { write(KEYS.jobs, read(KEYS.jobs, []).filter(j => j.id !== id)); },
      async deleteJobs(ids) { const set = new Set(ids); write(KEYS.jobs, read(KEYS.jobs, []).filter(j => !set.has(j.id))); },

      async listJobProfiles() { return read(KEYS.profiles, []); },
      async putJobProfile(p) { return putIn(KEYS.profiles, p); },
      async deleteJobProfile(id) { write(KEYS.profiles, read(KEYS.profiles, []).filter(p => p.id !== id)); },

      async listHolidays() { return read(KEYS.holidays, []); },
      async putHoliday(h) {
        const list = read(KEYS.holidays, []);
        const saved = { ...h, id: h.id || newId() };
        const i = list.findIndex(x => x.id === saved.id);
        if (i >= 0) list[i] = saved; else list.push(saved);
        write(KEYS.holidays, list);
        return saved;
      },
      async deleteHoliday(id) { write(KEYS.holidays, read(KEYS.holidays, []).filter(h => h.id !== id)); },

      async getSettings() { return { ...DEFAULT_SETTINGS, ...read(KEYS.settings, {}) }; },
      async saveSettings(s) { write(KEYS.settings, { ...DEFAULT_SETTINGS, ...s }); },

      async listPayments() { return read(KEYS.payments, []); },
      async putPayment(p) { return putIn(KEYS.payments, p); },
      async deletePayment(id) { write(KEYS.payments, read(KEYS.payments, []).filter(p => p.id !== id)); },

      async getActive() { return read(KEYS.active, null); },
      async saveActive(a) { if (a) write(KEYS.active, a); else { write(KEYS.active, null); } },

      async exportAll() {
        return { app: 'payrate', appName: 'Tallyshift', version: 2, exportedAt: new Date().toISOString(), ...currentData() };
      },

      // Checks a backup file and says what is in it, without changing anything.
      inspect(data) {
        if (!data || typeof data !== 'object' || !Array.isArray(data.jobs) || !Array.isArray(data.holidays)) {
          throw new Error('This file is not a Tallyshift backup (or a ShiftNote or Payrate one).');
        }
        return {
          shifts: data.jobs.length, jobs: Array.isArray(data.jobProfiles) ? data.jobProfiles.length : 0,
          holidays: data.holidays.length, exportedAt: data.exportedAt || null
        };
      },

      // mode 'merge' (default): adds what is in the file and keeps everything already here.
      // mode 'replace': the file replaces what is here. A restore point is taken first either way.
      async importAll(data, { mode = 'replace' } = {}) {
        this.inspect(data);
        this.snapshot(mode === 'merge' ? 'Before importing a backup (merge)' : 'Before importing a backup (replace)');
        const incoming = {
          jobProfiles: Array.isArray(data.jobProfiles) ? data.jobProfiles : [], jobs: data.jobs, holidays: data.holidays,
          settings: data.settings || {}, payments: Array.isArray(data.payments) ? data.payments : []
        };
        if (mode !== 'merge') {
          write(KEYS.profiles, incoming.jobProfiles);
          write(KEYS.jobs, incoming.jobs);
          write(KEYS.holidays, incoming.holidays);
          write(KEYS.settings, { ...DEFAULT_SETTINGS, ...incoming.settings });
          write(KEYS.payments, incoming.payments);
          return { added: incoming.jobs.length };
        }
        const cur = currentData();
        // Jobs: same id or same name (any case) is the same job.
        const profiles = [...cur.jobProfiles], remap = new Map();
        const byId = new Map(profiles.map(p => [p.id, p])), byName = new Map(profiles.map(p => [String(p.name).toLowerCase(), p]));
        for (const p of incoming.jobProfiles) {
          const same = byId.get(p.id) || byName.get(String(p.name).toLowerCase());
          if (same) { remap.set(p.id, same.id); continue; }
          profiles.push(p); byId.set(p.id, p); byName.set(String(p.name).toLowerCase(), p);
        }
        // Shifts: keep the newer copy of a shift that exists in both.
        const shifts = [...cur.jobs], at = new Map(shifts.map((s, i) => [s.id, i]));
        let added = 0;
        for (const s0 of incoming.jobs) {
          const s = s0.jobId && remap.has(s0.jobId) ? { ...s0, jobId: remap.get(s0.jobId) } : s0;
          if (at.has(s.id)) {
            const i = at.get(s.id), mine = shifts[i];
            if ((s.updatedAt || s.createdAt || '') > (mine.updatedAt || mine.createdAt || '')) shifts[i] = s;
          } else { at.set(s.id, shifts.length); shifts.push(s); added++; }
        }
        const holidays = [...cur.holidays];
        for (const h of incoming.holidays) {
          if (!holidays.some(x => x.id === h.id || (x.date === h.date && !!x.yearly === !!h.yearly))) holidays.push(h);
        }
        const payments = [...cur.payments];
        for (const pm of incoming.payments) if (!payments.some(x => x.id === pm.id)) payments.push(pm);
        write(KEYS.profiles, profiles);
        write(KEYS.jobs, shifts);
        write(KEYS.holidays, holidays);
        write(KEYS.payments, payments);
        return { added };
      },

      async clearAll() {
        this.snapshot('Before deleting all data');
        write(KEYS.profiles, []);
        write(KEYS.jobs, []);
        write(KEYS.holidays, []);
        write(KEYS.active, null);
        write(KEYS.payments, []);
        write(KEYS.settings, { ...DEFAULT_SETTINGS });
      },

      /* Restore points: copies of all data taken automatically before anything
         that removes or replaces a lot at once, and once a day. */
      snapshot(reason) {
        const data = currentData();
        if (isEmpty(data)) return false;
        let snaps = readSnapshots().filter(s => s && s.data);
        snaps.push({ at: new Date().toISOString(), reason, data });
        if (snaps.length > MAX_SNAPSHOTS) snaps = snaps.slice(-MAX_SNAPSHOTS);
        // A restore point must never push out real data: if it does not fit, drop the oldest ones.
        while (snaps.length) {
          if (tryWrite(KEYS.snapshots, JSON.stringify(snaps))) return true;
          snaps = snaps.slice(1);
        }
        return false;
      },
      async listSnapshots() {
        return readSnapshots().filter(s => s && s.data).map(s => ({
          at: s.at, reason: s.reason, shifts: (s.data.jobs || []).length, jobs: (s.data.jobProfiles || []).length
        })).reverse();
      },
      async restoreSnapshot(at) {
        const snap = readSnapshots().find(s => s.at === at);
        if (!snap) throw new Error('That restore point is no longer available.');
        const data = JSON.parse(JSON.stringify(snap.data));
        this.snapshot('Before restoring an earlier copy');
        write(KEYS.profiles, data.jobProfiles || []);
        write(KEYS.jobs, data.jobs || []);
        write(KEYS.holidays, data.holidays || []);
        write(KEYS.settings, { ...DEFAULT_SETTINGS, ...(data.settings || {}) });
        write(KEYS.active, data.active || null);
        write(KEYS.payments, data.payments || []);
      },
      // Takes the daily restore point if the last one is more than a day old.
      dailySnapshot() {
        const snaps = readSnapshots();
        const last = snaps.filter(s => s.reason === 'Daily copy').map(s => s.at).sort().pop();
        if (last && Date.now() - Date.parse(last) < 20 * 3600e3) return false;
        return this.snapshot('Daily copy');
      },

      // Asks the browser not to clear this site's storage when space runs low.
      async persist() {
        try {
          if (!navigator.storage || !navigator.storage.persist) return null;
          if (await navigator.storage.persisted()) return true;
          return await navigator.storage.persist();
        } catch (e) { return null; }
      },
      async persisted() {
        try { return navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch (e) { return null; }
      },

      // localStorage keys this store owns, so other tabs' changes can be picked up.
      ownsKey(key) { return DATA_KEYS.some(k => KEYS[k] === key); }
    };
    return store;
  }

  window.PayStore = createLocalStore();
})();
