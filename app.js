(function () {
  'use strict';

  const Store = window.PayStore;
  const $ = (sel, root = document) => root.querySelector(sel);

  /* ---------- Dates and money ---------- */

  const pad = n => String(n).padStart(2, '0');
  const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return keyOf(d); };
  const dayNum = k => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const todayKey = () => keyOf(new Date());
  const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const hmOf = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const mondayOf = k => addDays(k, -((parseKey(k).getDay() + 6) % 7));
  const firstOfMonth = k => k.slice(0, 8) + '01';

  const fmtDay = k => parseKey(k).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const fmtShort = k => parseKey(k).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const fmtRange = (a, b) => `${fmtShort(a)} – ${fmtShort(b)}`;
  const fmtTime = t => { const d = new Date(2000, 0, 1, ...t.split(':').map(Number)); return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
  const fmtHours = mins => { const h = Math.floor(mins / 60), m = Math.round(mins % 60); return m ? `${h}h ${pad(m)}m` : `${h}h`; };
  const money = (n, digits = 2) => state.settings.currency + n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const moneyShort = n => n >= 10000 ? state.settings.currency + (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'k' : money(n, 0);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- State ---------- */

  const state = {
    jobs: [], profiles: [], holidays: [], settings: { currency: '$', lastRate: null }, active: null,
    tab: 'home', period: 'week', periodOffset: 0,
    calMonth: firstOfMonth(todayKey()),
    histEnd: todayKey(), histSel: todayKey(),
    jobFilter: null,
    histMode: 'week', search: { mode: 'range', from: firstOfMonth(todayKey()), to: todayKey(), day: todayKey(), text: '', job: '' },
    holYear: new Date().getFullYear(),
    snapshots: [], persisted: null, storageOk: true
  };

  /* ---------- Pay rules ---------- */

  // Minutes from a fixed epoch. A shift whose end is not after its start runs past midnight.
  function span(job) {
    const s = toMin(job.start);
    let e = toMin(job.end);
    if (e <= s) e += 1440;
    const base = dayNum(job.date) * 1440;
    return { s: base + s, e: base + e, mins: e - s };
  }
  // The user's own holidays win; otherwise the region's public holidays count unless switched off.
  function holidayFor(k) {
    const own = state.holidays.find(h => h.date === k) || state.holidays.find(h => h.yearly && h.date.slice(5) === k.slice(5));
    if (own) return own;
    if ((state.settings.hiddenHolidays || []).includes(k)) return null;
    return regionHolidays(+k.slice(0, 4)).find(h => h.date === k) || null;
  }
  const regionHolidays = y => window.PayHolidays ? window.PayHolidays.forYear(y, state.settings.region || 'AU') : [];
  const isHoliday = job => (job.holiday === true || job.holiday === false) ? job.holiday : !!holidayFor(job.date);
  const UNTITLED = 'Untitled';
  const untitledProfile = () => state.profiles.find(p => p.name === UNTITLED);
  // A shift keeps the rate its job had when it was saved. Untitled shifts have none and use the Untitled job's rate.
  const rateOf = job => job.rate > 0 ? job.rate : ((profileOf(job) || {}).rate || 0);
  const profileOf = job => profileById(job.jobId) || (!job.jobId ? untitledProfile() : null);

  // Penalty rates are multipliers set on each job. The defaults (weekdays and weekends ×1,
  // public holidays ×2) are how every shift was paid before penalty rates existed.
  const DEFAULT_PEN = { sat: 1, sun: 1, hol: 2 };
  const posNum = (v, d) => (typeof v === 'number' && isFinite(v) && v > 0) ? v : d;
  function penaltiesOf(job) {
    const p = ((profileOf(job) || {}).penalties) || {};
    return { sat: posNum(p.sat, DEFAULT_PEN.sat), sun: posNum(p.sun, DEFAULT_PEN.sun), hol: posNum(p.hol, DEFAULT_PEN.hol) };
  }
  function multiplier(job) {
    const p = penaltiesOf(job);
    if (isHoliday(job)) return p.hol;
    const d = parseKey(job.date).getDay();
    return d === 6 ? p.sat : d === 0 ? p.sun : 1;
  }
  function multLabel(job) {
    if (isHoliday(job)) return 'Public holiday';
    const d = parseKey(job.date).getDay();
    return d === 6 ? 'Saturday' : d === 0 ? 'Sunday' : '';
  }
  const fmtMult = m => '×' + (Math.round(m * 100) / 100);
  const breakOf = j => Math.max(0, Math.round(+j.breakMins || 0));
  const extrasOf = j => Math.max(0, +j.extras || 0);
  // Paid minutes: the time between start and end, less any unpaid break.
  const workedMins = j => Math.max(0, span(j).mins - breakOf(j));
  const basePay = job => workedMins(job) / 60 * rateOf(job);
  const wage = job => basePay(job) * multiplier(job);
  const pay = job => wage(job) + extrasOf(job);
  const isPast = j => j.date < todayKey() || (j.date === todayKey() && j.start <= nowHM());

  function findOverlap(candidate, ignoreId) {
    const c = span(candidate);
    return state.jobs.find(j => {
      if (j.id === ignoreId) return false;
      if (Math.abs(dayNum(j.date) - dayNum(candidate.date)) > 1) return false;
      const o = span(j);
      return c.s < o.e && o.s < c.e;
    });
  }

  function totals(jobs) {
    let mins = 0, total = 0, extra = 0, tips = 0, unpaid = 0, unpaidCount = 0;
    for (const j of jobs) {
      const b = basePay(j), p = pay(j);
      mins += workedMins(j); total += p;
      extra += b * (multiplier(j) - 1);
      tips += extrasOf(j);
      if (!j.paid && isPast(j)) { unpaid += p; unpaidCount++; }
    }
    return { mins, total, extra, tips, unpaid, unpaidCount, count: jobs.length };
  }

  const jobsOn = k => state.jobs.filter(j => j.date === k).sort((a, b) => a.start.localeCompare(b.start));
  const jobsBetween = (a, b) => state.jobs.filter(j => (!a || j.date >= a) && (!b || j.date <= b));

  /* ---------- Home ---------- */

  const PERIODS = { week: 'Week', pay: 'Pay', month: 'Month', year: 'Year', all: 'All' };

  // The pay period that contains date k, moved o periods back or forward.
  function payPeriodAt(k, o) {
    const pc = state.settings.payCycle || {};
    const anchor = /^\d{4}-\d{2}-\d{2}$/.test(pc.anchor || '') ? pc.anchor : '2024-01-01'; // a Monday
    if (pc.type === 'monthly') {
      const dom = +anchor.slice(8, 10), d = parseKey(k);
      const startIn = (y, m) => new Date(y, m, Math.min(dom, new Date(y, m + 1, 0).getDate()));
      let s = startIn(d.getFullYear(), d.getMonth());
      if (keyOf(s) > k) s = startIn(d.getFullYear(), d.getMonth() - 1);
      s = startIn(s.getFullYear(), s.getMonth() + o);
      return { start: keyOf(s), end: addDays(keyOf(startIn(s.getFullYear(), s.getMonth() + 1)), -1) };
    }
    const len = pc.type === 'fortnightly' ? 14 : 7;
    const n = Math.floor((dayNum(k) - dayNum(anchor)) / len) + o;
    const start = addDays(anchor, n * len);
    return { start, end: addDays(start, len - 1) };
  }

  function periodRange() {
    const t = todayKey(), o = state.periodOffset;
    if (state.period === 'week') {
      const start = addDays(mondayOf(t), 7 * o), end = addDays(start, 6);
      return { start, end, label: o === 0 ? 'This week' : o === -1 ? 'Last week' : fmtRange(start, end) };
    }
    if (state.period === 'pay') {
      const { start, end } = payPeriodAt(t, o);
      return { start, end, label: `${o === 0 ? 'This pay period' : o === -1 ? 'Last pay period' : 'Pay period'} · ${fmtRange(start, end)}` };
    }
    if (state.period === 'month') {
      const d = parseKey(t), m = new Date(d.getFullYear(), d.getMonth() + o, 1);
      const start = keyOf(m), end = keyOf(new Date(m.getFullYear(), m.getMonth() + 1, 0));
      return { start, end, label: o === 0 ? 'This month' : m.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) };
    }
    if (state.period === 'year') {
      const y = new Date().getFullYear() + o;
      return { start: `${y}-01-01`, end: `${y}-12-31`, label: o === 0 ? 'This year' : String(y) };
    }
    return { start: null, end: null, label: 'All time' };
  }

  function chartBuckets(range) {
    const buckets = [];
    const add = (label, jobs, full) => {
      let base = 0, extra = 0, tips = 0;
      for (const j of jobs) { const b = basePay(j); base += b; extra += b * (multiplier(j) - 1); tips += extrasOf(j); }
      buckets.push({ label, full, base, extra, tips });
    };
    const byMonth = months => {
      for (const mm of months) {
        const p = keyOf(mm).slice(0, 7);
        add(mm.toLocaleDateString(undefined, { month: 'short' }), state.jobs.filter(j => j.date.startsWith(p)),
          mm.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
      }
    };
    if (state.period === 'all') {
      if (!state.jobs.length) return { buckets, every: 1, unit: 'month' };
      const dates = state.jobs.map(j => j.date).sort();
      let m = parseKey(firstOfMonth(dates[dates.length - 1]));
      const months = [];
      for (let i = 0; i < 12; i++) {
        months.unshift(new Date(m));
        m = new Date(m.getFullYear(), m.getMonth() - 1, 1);
        if (keyOf(m) < firstOfMonth(dates[0])) break;
      }
      byMonth(months);
      return { buckets, every: months.length > 8 ? 2 : 1, unit: 'month' };
    }
    if (state.period === 'year') {
      const y = +range.start.slice(0, 4);
      byMonth([...Array(12)].map((_, i) => new Date(y, i, 1)));
      return { buckets, every: 2, unit: 'month' };
    }
    const days = dayNum(range.end) - dayNum(range.start) + 1;
    for (let k = range.start; k <= range.end; k = addDays(k, 1)) {
      const d = parseKey(k);
      const label = days <= 7 ? d.toLocaleDateString(undefined, { weekday: 'short' }) : String(d.getDate());
      add(label, jobsOn(k), fmtDay(k));
    }
    return { buckets, every: days <= 7 ? 1 : days <= 14 ? 2 : 7, unit: 'day' };
  }

  function niceMax(v) {
    if (v <= 0) return 100;
    const mag = Math.pow(10, Math.floor(Math.log10(v)));
    for (const s of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (s * mag >= v) return s * mag;
    return 10 * mag;
  }

  function chartSVG({ buckets, every, unit }) {
    const W = 360, H = 180, L = 46, R = 4, T = 10, B = 24;
    const iw = W - L - R, ih = H - T - B;
    const max = niceMax(Math.max(0, ...buckets.map(b => b.base + b.extra + b.tips)));
    const bw = buckets.length ? iw / buckets.length : iw;
    const barW = Math.max(3, Math.min(26, bw * 0.64));
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Pay per ${unit}">`;
    for (const f of [0, 0.5, 1]) {
      const y = T + ih - f * ih;
      s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/>`;
      s += `<text x="${L - 8}" y="${y + 4}" text-anchor="end">${esc(moneyShort(max * f))}</text>`;
    }
    const any = buckets.some(b => b.base + b.tips > 0);
    buckets.forEach((b, i) => {
      const x = L + i * bw + (bw - barW) / 2;
      const hb = b.base / max * ih, he = Math.max(0, b.extra) / max * ih, ht = b.tips / max * ih;
      const parts = [b.extra > 0 && `${money(b.extra)} penalty & holiday rates`, b.tips > 0 && `${money(b.tips)} tips & allowances`].filter(Boolean);
      const tip = `${b.full}: ${money(b.base + b.extra + b.tips)}${parts.length ? ` (incl. ${parts.join(', ')})` : ''}`;
      if (b.base + b.tips > 0) {
        s += `<g><title>${esc(tip)}</title>`;
        s += `<rect class="bar" x="${x}" y="${T + ih - hb}" width="${barW}" height="${hb}" rx="3"/>`;
        if (he > 0) s += `<rect class="bar-extra" x="${x}" y="${T + ih - hb - he}" width="${barW}" height="${he}" rx="3"/>`;
        if (ht > 0) s += `<rect class="bar-tips" x="${x}" y="${T + ih - hb - he - ht}" width="${barW}" height="${ht}" rx="3"/>`;
        s += `</g>`;
      }
      if (i % every === 0) s += `<text x="${x + barW / 2}" y="${H - 8}" text-anchor="middle">${esc(b.label)}</text>`;
    });
    if (!any) s += `<text class="empty" x="${L + iw / 2}" y="${T + ih / 2}" text-anchor="middle">No pay logged in this period yet</text>`;
    return s + '</svg>';
  }

  function calendarHTML() {
    const first = parseKey(state.calMonth);
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const t = todayKey();
    const dows = [];
    for (let i = 0; i < 7; i++) dows.push(new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'narrow' }));
    let cells = dows.map(d => `<div class="cal-dow">${esc(d)}</div>`).join('');
    for (let i = 0; i < lead; i++) cells += `<div class="cal-day blank"></div>`;
    for (let d = 1; d <= days; d++) {
      const k = keyOf(new Date(first.getFullYear(), first.getMonth(), d));
      const js = jobsOn(k), hol = holidayFor(k);
      const sum = js.reduce((a, j) => a + pay(j), 0);
      const future = k > t;
      const cls = ['cal-day', js.length && 'has-jobs', js.length && future && 'planned', hol && 'holiday', k === t && 'today'].filter(Boolean).join(' ');
      const label = `${fmtDay(k)}${hol ? ', ' + hol.name : ''}${js.length ? `, ${js.length} shift${js.length > 1 ? 's' : ''}, ${money(sum)}` : ''}. ${js.length ? 'Show shifts' : 'Add a shift'}`;
      cells += `<button class="${cls}" data-action="cal-day" data-date="${k}" aria-label="${esc(label)}">
        <span class="n">${d}</span>${js.length ? `<span class="amt">${esc(moneyShort(sum))}</span>` : ''}</button>`;
    }
    const monthName = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    return `<div class="card h-100">
      <div class="cal-head">
        <h2>${esc(monthName)}</h2>
        <div class="line">
          ${state.calMonth !== firstOfMonth(t) ? `<button class="btn small" data-action="cal-today">Today</button>` : ''}
          <button class="icon-btn" data-action="cal-prev" aria-label="Previous month">${ICON.left}</button>
          <button class="icon-btn" data-action="cal-next" aria-label="Next month">${ICON.right}</button>
        </div>
      </div>
      <div class="cal-grid">${cells}</div>
      <p class="cal-hint">Tap a date to see or add its shifts. Days with a gold line are public holidays.</p>
    </div>`;
  }

  const jobName = j => (j.title || '').trim() || UNTITLED;

  /* Clock in and out */

  function clockElapsed(a, now = Date.now()) {
    let brk = 0;
    for (const b of a.breaks || []) brk += Math.max(0, Date.parse(b.end) - Date.parse(b.start));
    if (a.breakSince) brk += Math.max(0, now - Date.parse(a.breakSince));
    const total = Math.max(0, now - Date.parse(a.startedAt));
    return { total: total / 6e4, brk: brk / 6e4, worked: Math.max(0, (total - brk) / 6e4) };
  }
  const fmtClock = mins => { const s = Math.floor(mins * 60); return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; };

  function clockHTML() {
    const a = state.active;
    if (!a) {
      if (!state.profiles.length) return '';
      return `<button class="clock-row" data-action="clock-in">
        <span class="ck-ico">${PROP_ICON.start}</span>
        <span class="ck-main"><b>Clock in</b><small>Start timing a shift now. Clock out when you finish.</small></span>
        ${ICON.right}</button>`;
    }
    const p = profileById(a.jobId), el = clockElapsed(a);
    return `<div class="clock-card${a.breakSince ? ' on-break' : ''}" role="group" aria-label="Shift in progress">
      <div class="ck-head"><span class="live-dot" aria-hidden="true"></span><span>${a.breakSince ? 'On a break' : 'On shift'} · ${esc(p ? p.name : UNTITLED)}</span></div>
      <div class="ck-time" id="clock-time">${fmtClock(el.worked)}</div>
      <div class="ck-meta" id="clock-meta">${clockMeta(a, el)}</div>
      <div class="ck-actions">
        <button class="btn small" data-action="clock-break">${a.breakSince ? 'End break' : 'Start break'}</button>
        <button class="btn small primary" data-action="clock-out">Clock out</button>
        <button class="btn small danger" data-action="clock-discard" id="clock-discard">Discard</button>
      </div>
    </div>`;
  }
  const clockMeta = (a, el) => `Started ${esc(fmtTime(hmOf(new Date(a.startedAt))))}${parseKey(keyOf(new Date(a.startedAt))) < parseKey(todayKey()) ? ' yesterday' : ''}${el.brk >= 1 ? ` · breaks ${el.brk >= 60 ? fmtHours(el.brk) : Math.floor(el.brk) + ' min'}` : ''}`;

  function tickClock() {
    const a = state.active, t = $('#clock-time');
    if (!a || !t) return;
    const el = clockElapsed(a);
    t.textContent = fmtClock(el.worked);
    $('#clock-meta').innerHTML = clockMeta(a, el);
  }
  setInterval(tickClock, 1000);

  async function clockIn(jobId) {
    state.active = { jobId, startedAt: new Date().toISOString(), breaks: [], breakSince: null };
    await Store.saveActive(state.active);
    closeForm(); render();
    toast(`Clocked in at ${fmtTime(nowHM())}`);
  }

  function openClockPicker() {
    const list = [...state.profiles].filter(p => p.name !== UNTITLED).sort((a, b) => a.name.localeCompare(b.name));
    const filtered = state.jobFilter && list.find(p => p.name === state.jobFilter);
    if (list.length === 1 || filtered) return clockIn((filtered || list[0]).id);
    form = null; jobSheet = null;
    $('#sheet-body').innerHTML = `
      <div class="grabber"></div>
      <div class="sheet-head">
        <button type="button" class="text-btn" data-action="close-sheet">Cancel</button>
        <span id="sheet-title">Clock in</span><span></span>
      </div>
      <div class="menu-label">Which job are you starting?</div>
      <div class="props">${list.map(p => `<button type="button" class="menu-row" data-action="clock-start" data-id="${esc(p.id)}">
        <span class="mr-main"><span>${esc(p.name)}</span>${p.rate ? `<small>${esc(money(p.rate))}/h</small>` : ''}</span>${ICON.right}</button>`).join('')}
        ${list.length ? '' : `<button type="button" class="menu-row" data-action="clock-start" data-id=""><span class="mr-main"><span>${UNTITLED}</span><small>No job, sort it out later</small></span></button>`}
      </div>`;
    $('#sheet').hidden = false;
  }

  async function clockOut() {
    const a = state.active;
    if (!a) return;
    const now = new Date();
    if (a.breakSince) { a.breaks = [...(a.breaks || []), { start: a.breakSince, end: now.toISOString() }]; a.breakSince = null; await Store.saveActive(a); }
    const el = clockElapsed(a, now.getTime()), started = new Date(a.startedAt);
    if (el.total < 1) {
      state.active = null; await Store.saveActive(null); render();
      return toast('Clocked out after less than a minute, so nothing was saved');
    }
    openForm({
      prefill: {
        jobId: a.jobId, date: keyOf(started), start: hmOf(started), end: hmOf(now),
        breakMins: Math.round(el.brk), fromClock: true
      }
    });
    if (el.total > 24 * 60) toast('This shift ran for more than 24 hours. Check the times before saving.');
  }

  /* Home screen */

  // Home can be narrowed to one job name; everything on it then counts that job only.
  function renderHome() {
    const range = periodRange();
    const all = state.jobs;
    const names = [...new Set(all.map(jobName))].sort((a, b) => a.localeCompare(b));
    if (state.jobFilter && !names.includes(state.jobFilter)) state.jobFilter = null;

    // Payout per job name for this period.
    const byName = new Map();
    for (const j of jobsBetween(range.start, range.end)) {
      const n = jobName(j), r = byName.get(n) || { name: n, total: 0, mins: 0, count: 0 };
      r.total += pay(j); r.mins += workedMins(j); r.count++;
      byName.set(n, r);
    }
    const rows = [...byName.values()].sort((a, b) => b.total - a.total);
    const top = rows.length ? rows[0].total : 0;

    const chips = names.length > 1 || state.jobFilter ? `<div class="filter-bar" role="group" aria-label="Filter by job">
        <span class="filter-label">${ICON.filter}Job</span>
        <button class="fchip" data-action="job-filter" data-name="" aria-pressed="${!state.jobFilter}">All jobs</button>
        ${names.map(n => `<button class="fchip" data-action="job-filter" data-name="${esc(n)}" aria-pressed="${state.jobFilter === n}">${esc(n)}</button>`).join('')}
      </div>` : '';

    const breakdown = rows.length > 1 || (rows.length && state.jobFilter) ? `<div class="card stack h-100">
        <h2>Payout by job</h2>
        <div class="by-job">${rows.map(r => `<button class="by-job-row${state.jobFilter === r.name ? ' on' : ''}" data-action="job-filter" data-name="${esc(state.jobFilter === r.name ? '' : r.name)}">
            <span class="bj-name">${esc(r.name)}</span>
            <span class="bj-total">${esc(money(r.total))}</span>
            <span class="bj-bar"><i style="width:${top ? Math.max(2, r.total / top * 100) : 0}%"></i></span>
            <span class="bj-meta">${fmtHours(r.mins)} · ${r.count} shift${r.count === 1 ? '' : 's'}</span>
          </button>`).join('')}</div>
        <p class="cal-hint" style="margin:0">Tap a job to see the analytics for that job only.</p>
      </div>` : '';

    const notices = noticesHTML(all);
    if (state.jobFilter) state.jobs = all.filter(j => jobName(j) === state.jobFilter);
    try { renderHomeInner(range, chips, breakdown, notices); } finally { state.jobs = all; }
  }

  // Warnings that protect the user's data.
  function noticesHTML(all) {
    let out = '';
    if (!state.storageOk) {
      out += `<div class="notice danger-notice" role="alert"><div><b>Changes are not being saved on this device.</b>
        <span>The browser's storage is full or blocked. Export a backup now so nothing is lost.</span></div>
        <button class="btn small" data-action="export">Export backup</button></div>`;
    }
    const last = state.settings.lastBackupAt ? Date.parse(state.settings.lastBackupAt) : 0;
    const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
    if (all.length >= 5 && (days === null || days >= 30) && state.settings.backupNudge !== todayKey()) {
      out += `<div class="notice"><div><b>${days === null ? 'You have never backed up your shifts' : `Last backup was ${days} days ago`}</b>
        <span>Your shifts are saved on this device only. Keep a backup file somewhere safe in case the phone is lost or the browser is reset.</span></div>
        <div class="line"><button class="btn small primary" data-action="export">Back up now</button><button class="btn small" data-action="backup-later">Later</button></div></div>`;
    }
    return out;
  }

  function upcomingHTML() {
    const t = todayKey(), now = nowHM();
    const list = state.jobs.filter(j => j.date > t || (j.date === t && j.start > now))
      .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
    if (!list.length) return '';
    const sum = list.reduce((a, j) => a + pay(j), 0);
    return `<div class="card stack">
      <div class="line between"><h2>Coming up</h2><span class="muted small-text">${list.length} shift${list.length === 1 ? '' : 's'} · ${esc(money(sum))}</span></div>
      <div class="job-list">${list.slice(0, 4).map(j => jobCard(j, { date: true })).join('')}</div>
      ${list.length > 4 ? `<button class="new-row" data-action="show-upcoming"><span>›</span> See all ${list.length} upcoming shifts</button>` : ''}
    </div>`;
  }

  function renderHomeInner(range, chips, breakdown, notices) {
    const inRange = jobsBetween(range.start, range.end);
    const t = totals(inRange);
    const avg = t.mins ? t.total / (t.mins / 60) : 0;
    const seg = Object.entries(PERIODS).map(([p, label]) =>
      `<button data-action="period" data-period="${p}" aria-pressed="${state.period === p}"${p === 'pay' ? ' title="Your pay period, set in Settings"' : ''}>${label}</button>`).join('');
    const canNext = state.period !== 'all';

    let html = `
      <div class="line between wrap">
        <h1>${state.jobFilter ? esc(state.jobFilter) : 'Your earnings'}</h1>
        <div class="seg" role="group" aria-label="Period">${seg}</div>
      </div>
      ${chips}
      ${notices}
      ${clockHTML()}
      ${emptyHTML()}
      <div class="row g-3 home-grid">
      <div class="col-12 col-md-6 d-flex flex-column gap-3">
      <div class="payout">
        <div class="payout-period">
          ${state.period === 'all' ? '<span></span>' : `<button class="icon-btn" data-action="period-prev" aria-label="Previous period">${ICON.left}</button>`}
          <span class="period-label">${esc(range.label)}</span>
          ${canNext ? `<button class="icon-btn" data-action="period-next" aria-label="Next period">${ICON.right}</button>` : '<span></span>'}
        </div>
        <div>
          <div class="eyebrow">Payout${state.periodOffset > 0 ? ' (planned)' : ''}</div>
          <div class="payout-amount">${esc(money(t.total))}</div>
        </div>
        <div class="payout-grid">
          <div><b>${fmtHours(t.mins)}</b><span>Hours worked</span></div>
          <div><b>${t.count}</b><span>Shift${t.count === 1 ? '' : 's'}</span></div>
          <div><b>${esc(money(avg))}</b><span>Avg per hour</span></div>
        </div>
        ${state.settings.trackPaid && t.unpaidCount ? `<div class="unpaid-row">
          <span><b>${esc(money(t.unpaid))}</b> not paid yet · ${t.unpaidCount} shift${t.unpaidCount === 1 ? '' : 's'}</span>
          <button class="btn small" data-action="mark-paid" data-from="${range.start || ''}" data-to="${range.end || ''}">Mark as paid</button></div>` : ''}
      </div>`;
    if (t.extra > 0.004) html += `<div class="holiday-note">Penalty rates and public holidays added ${esc(money(t.extra))} to this period.</div>`;
    if (t.tips > 0) html += `<div class="holiday-note tips-note">Tips and allowances: ${esc(money(t.tips))}.</div>`;
    html += upcomingHTML();
    html += `</div>`;
    const anyTips = inRange.some(j => extrasOf(j) > 0);
    const chart = `<div class="card stack h-100">
        <div class="line between"><h2>${state.period === 'all' || state.period === 'year' ? 'Pay by month' : 'Pay by day'}</h2>
          <div class="legend"><span><i style="background:var(--accent)"></i>Base pay</span><span><i style="background:var(--holiday)"></i>Penalty & holiday</span>${anyTips ? '<span><i style="background:var(--green-text)"></i>Tips</span>' : ''}</div>
        </div>
        ${chartSVG(chartBuckets(range))}
      </div>`;
    if (breakdown) {
      html += `<div class="col-12 col-md-6">${breakdown}</div>`;
      html += `<div class="col-12 col-md-6">${chart}</div>`;
      html += `<div class="col-12 col-md-6">${calendarHTML()}</div>`;
    } else {
      html += `<div class="col-12 col-md-6">${chart}</div>`;
      html += `<div class="col-12 col-lg-8 col-xl-6">${calendarHTML()}</div>`;
    }
    html += `</div>`;
    $('#view-home').innerHTML = html;
  }

  function emptyHTML() {
    if (!state.jobs.length && state.profiles.length) {
      return `<div class="empty-state">
        <strong>No shifts yet</strong>
        <span>Log the hours you work at your jobs. Tap a date on the calendar, clock in when you start, or use the button below.</span>
        <button class="btn primary" data-action="add-shift">Add shift</button>
      </div>`;
    } else if (!state.jobs.length) {
      return `<div class="empty-state">
        <strong>No jobs yet</strong>
        <span>Add the jobs you work, like a cafe or a delivery app, with their pay rate. Then log each shift with its date, hours, breaks and notes. Everything is saved on this device only.</span>
        <div class="line wrap" style="justify-content:center">
          <button class="btn primary" data-action="new-profile">Add your first job</button>
          <button class="btn" data-action="load-sample">Try with sample data</button>
        </div>
      </div>`;
    }
    return '';
  }

  /* ---------- History ---------- */

  function histModeSeg() {
    return `<div class="seg" role="group" aria-label="History view">
      <button data-action="hist-mode" data-mode="week" aria-pressed="${state.histMode === 'week'}">7 days</button>
      <button data-action="hist-mode" data-mode="search" aria-pressed="${state.histMode === 'search'}">Search</button>
    </div>`;
  }

  function searchResults() {
    const q = state.search;
    const from = q.mode === 'day' ? q.day : q.from, to = q.mode === 'day' ? q.day : q.to;
    let problem = '';
    if (!from || !to) problem = q.mode === 'day' ? 'Pick a date to see its shifts.' : 'Pick a start date and an end date.';
    else if (from > to) problem = 'The end date is before the start date. Pick an end date on or after the start date.';
    const text = (q.text || '').trim().toLowerCase();
    const shifts = problem ? [] : jobsBetween(from, to)
      .filter(j => !q.job || jobName(j) === q.job)
      .filter(j => !text || jobName(j).toLowerCase().includes(text) || (j.notes || '').toLowerCase().includes(text))
      .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
    return { from, to, problem, shifts };
  }

  function renderSearch() {
    const q = state.search;
    const { from, to, problem, shifts } = searchResults();
    const t = totals(shifts);
    const days = new Set(shifts.map(j => j.date)).size;
    const names = [...new Set(state.jobs.map(jobName))].sort((a, b) => a.localeCompare(b));
    const filtered = q.job || (q.text || '').trim();

    let results = '';
    if (problem) results = `<div class="error">${esc(problem)}</div>`;
    else if (!shifts.length) results = `<div class="empty-state"><strong>No shifts ${filtered ? 'match your search ' : ''}${from === to ? 'on ' + esc(fmtDay(from)) : 'between ' + esc(fmtRange(from, to))}</strong>
      ${from === to && !filtered ? `<button class="btn primary" data-action="add-shift" data-date="${from}">Add shift for this day</button>` : ''}</div>`;
    else {
      let cur = '';
      results = '<div class="job-list row g-1">';
      for (const j of shifts) {
        if (j.date !== cur) {
          cur = j.date;
          const dt = totals(shifts.filter(x => x.date === cur)), hol = holidayFor(cur);
          results += `<div class="line between wrap col-12" style="margin-top:6px"><h3 style="font-size:var(--step-0)">${esc(fmtDay(cur))}${hol ? `<span class="badge">${esc(hol.name)}</span>` : ''}</h3>
            <span class="muted" style="font-size:var(--step--1)">${fmtHours(dt.mins)} · ${esc(money(dt.total))}</span></div>`;
        }
        results += `<div class="col-12 col-md-6">${jobCard(j)}</div>`;
      }
      results += '</div>';
    }

    $('#view-history').innerHTML = `
      <div class="week-head"><h1>History</h1>${histModeSeg()}</div>
      <div class="card stack">
        <div class="seg" role="group" aria-label="Search by" style="align-self:flex-start">
          <button data-action="search-mode" data-mode="range" aria-pressed="${q.mode === 'range'}">Date range</button>
          <button data-action="search-mode" data-mode="day" aria-pressed="${q.mode === 'day'}">Single date</button>
        </div>
        ${q.mode === 'day'
          ? `<div class="field col-12 col-sm-6 col-md-4 px-0"><label for="s-day">Date</label><input type="date" id="s-day" value="${q.day || ''}"></div>`
          : `<div class="row g-2">
              <div class="field col-6 col-md-4"><label for="s-from">Start date</label><input type="date" id="s-from" value="${q.from || ''}"></div>
              <div class="field col-6 col-md-4"><label for="s-to">End date</label><input type="date" id="s-to" value="${q.to || ''}"></div>
            </div>
            <div class="line wrap">
              <button class="btn small" data-action="search-preset" data-preset="week">This week</button>
              <button class="btn small" data-action="search-preset" data-preset="lastweek">Last week</button>
              <button class="btn small" data-action="search-preset" data-preset="pay">This pay period</button>
              <button class="btn small" data-action="search-preset" data-preset="month">This month</button>
              <button class="btn small" data-action="search-preset" data-preset="lastmonth">Last month</button>
              <button class="btn small" data-action="search-preset" data-preset="year">This year</button>
            </div>`}
        <div class="row g-2">
          <div class="field col-12 col-sm-7 col-md-5"><label for="s-text">Search notes and jobs</label>
            <input type="text" id="s-text" value="${esc(q.text || '')}" placeholder="e.g. training, closing, Cafe" autocomplete="off"></div>
          ${names.length > 1 ? `<div class="field col-12 col-sm-5 col-md-4"><label for="s-job">Job</label>
            <select id="s-job"><option value="">All jobs</option>${names.map(n => `<option value="${esc(n)}"${q.job === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></div>` : ''}
        </div>
      </div>
      ${problem ? '' : `<div class="summary-row">
        <div class="stat"><b>${esc(money(t.total))}</b><span>Payout</span></div>
        <div class="stat"><b>${fmtHours(t.mins)}</b><span>Hours worked</span></div>
        <div class="stat"><b>${t.count}</b><span>Shift${t.count === 1 ? '' : 's'}${q.mode === 'range' ? ` · ${days} day${days === 1 ? '' : 's'}` : ''}</span></div>
      </div>
      ${t.extra > 0.004 ? `<div class="holiday-note">Penalty rates and public holidays added ${esc(money(t.extra))}.</div>` : ''}
      ${t.tips > 0 ? `<div class="holiday-note tips-note">Tips and allowances: ${esc(money(t.tips))}.</div>` : ''}
      ${shifts.length ? `<div class="line wrap">
        <button class="btn small" data-action="export-csv">Export timesheet (CSV)</button>
        ${state.settings.trackPaid && t.unpaidCount ? `<button class="btn small" data-action="mark-paid" data-search="1">Mark ${t.unpaidCount} as paid</button>` : ''}
      </div>` : ''}`}
      ${results}`;
  }

  function renderHistory(dir) {
    if (state.histMode === 'search') return renderSearch();
    const end = state.histEnd, start = addDays(end, -6), t = todayKey();
    if (state.histSel < start || state.histSel > end) state.histSel = end;
    let strip = '';
    for (let k = start; k <= end; k = addDays(k, 1)) {
      const d = parseKey(k), js = jobsOn(k), mins = js.reduce((a, j) => a + workedMins(j), 0);
      const cls = ['strip-day', k === t && 'today', holidayFor(k) && 'holiday'].filter(Boolean).join(' ');
      strip += `<button class="${cls}" data-action="hist-day" data-date="${k}" aria-pressed="${k === state.histSel}" aria-label="${esc(fmtDay(k))}${mins ? ', ' + fmtHours(mins) : ''}">
        <span class="dow">${esc(d.toLocaleDateString(undefined, { weekday: 'short' }))}</span>
        <span class="n">${d.getDate()}</span>
        <span class="h">${mins ? fmtHours(mins) : js.length ? '0h' : ''}</span>
      </button>`;
    }
    const week = totals(jobsBetween(start, end));
    const dayJobs = jobsOn(state.histSel);
    const hol = holidayFor(state.histSel);

    let list;
    if (dayJobs.length) {
      list = `<div class="job-list row g-1">${dayJobs.map(j => `<div class="col-12 col-md-6">${jobCard(j)}</div>`).join('')}</div>`;
    } else {
      list = `<div class="empty-state"><strong>No shifts on ${esc(fmtDay(state.histSel))}</strong>
        <button class="btn primary" data-action="add-shift" data-date="${state.histSel}">Add shift for this day</button></div>`;
    }
    const dayTotal = totals(dayJobs);

    $('#view-history').innerHTML = `
      <div class="week-head"><h1>History</h1>${histModeSeg()}</div>
      <div class="week-head">
        <div class="muted" style="font-weight:600">${esc(fmtRange(start, end))}</div>
        <div class="week-tools">
          <button class="icon-btn" data-action="hist-prev" aria-label="Previous 7 days">${ICON.left}</button>
          <span class="icon-btn date-jump" title="Pick the last day to show">${ICON.cal}
            <input type="date" id="hist-jump" value="${end}" aria-label="Show the 7 days ending on"></span>
          <button class="icon-btn" data-action="hist-next" aria-label="Next 7 days">${ICON.right}</button>
          ${end !== t ? `<button class="btn small" data-action="hist-today">Today</button>` : ''}
        </div>
      </div>
      <div class="strip ${dir ? 'slide-' + dir : ''}" id="strip">${strip}</div>
      <div class="swipe-hint">Swipe the days to move 7 days at a time</div>
      <div class="summary-row">
        <div class="stat"><b>${esc(money(week.total))}</b><span>7-day payout</span></div>
        <div class="stat"><b>${fmtHours(week.mins)}</b><span>7-day hours</span></div>
        <div class="stat"><b>${week.count}</b><span>Shifts</span></div>
      </div>
      <div class="line between wrap">
        <h2>${esc(fmtDay(state.histSel))}${hol ? `<span class="badge">${esc(hol.name)}</span>` : ''}</h2>
        ${dayJobs.length ? `<span class="muted">${fmtHours(dayTotal.mins)} · ${esc(money(dayTotal.total))}</span>` : ''}
      </div>
      ${list}
      ${dayJobs.length ? `<button class="new-row" data-action="add-shift" data-date="${state.histSel}"><span>+</span> New shift on this day</button>` : ''}`;
  }

  function jobCard(j, opts = {}) {
    const hol = isHoliday(j), m = multiplier(j), brk = breakOf(j), ex = extrasOf(j);
    const tags = [];
    if (hol) tags.push(`<span class="badge">Holiday ${fmtMult(m)}</span>`);
    else if (m !== 1) tags.push(`<span class="badge">${esc(multLabel(j))} ${fmtMult(m)}</span>`);
    if (state.settings.trackPaid && j.paid) tags.push('<span class="badge paid">Paid</span>');
    const rate = rateOf(j);
    return `<button class="job" data-action="edit-shift" data-id="${esc(j.id)}">
      <span class="t">${opts.date ? `<span class="jd">${esc(fmtDay(j.date))} · </span>` : ''}${esc(j.title || 'Job')}${tags.join('')}</span>
      <span class="p">${esc(money(pay(j)))}</span>
      <span class="d">${esc(fmtTime(j.start))} – ${esc(fmtTime(j.end))}${toMin(j.end) <= toMin(j.start) ? ' (ends next day)' : ''} · ${fmtHours(workedMins(j))}${brk ? ` · ${brk} min break` : ''}${ex ? ` · +${esc(money(ex))} tips` : ''}${j.seriesId ? ' · Repeats' : ''}</span>
      <span class="r">${rate ? esc(money(rate)) + '/h' : 'No pay rate'}</span>
      ${j.notes ? `<span class="n">${esc(j.notes)}</span>` : ''}
    </button>`;
  }

  /* ---------- Files: backups and timesheets ---------- */

  async function saveFile(name, text, type) {
    const blob = new Blob([text], { type });
    // Home-screen apps on iPhone cannot download files, so hand the file to the share sheet there.
    if (window.navigator.standalone === true && navigator.canShare) {
      try {
        const file = new File([blob], name, { type });
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return true; }
      } catch (e) { if (e && e.name === 'AbortError') return false; }
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return true;
  }

  function csvFor(shifts) {
    // Text cells that start like a formula are prefixed so spreadsheets show them as text.
    const txt = v => /^[=+\-@\t\r]/.test(String(v || '')) ? "'" + v : String(v || '');
    const q = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const n2 = n => (Math.round(n * 100) / 100).toFixed(2);
    const head = ['Date', 'Day', 'Job', 'Start', 'End', 'Unpaid break (min)', 'Hours', 'Rate per hour', 'Rate type', 'Multiplier',
      'Tips and allowances', 'Pay', ...(state.settings.trackPaid ? ['Paid'] : []), 'Notes'];
    const rows = shifts.map(j => [
      j.date, parseKey(j.date).toLocaleDateString('en', { weekday: 'short' }), txt(jobName(j)), j.start, j.end, breakOf(j),
      n2(workedMins(j) / 60), n2(rateOf(j)), isHoliday(j) ? 'Public holiday' : (multLabel(j) || 'Ordinary'), multiplier(j),
      n2(extrasOf(j)), n2(pay(j)), ...(state.settings.trackPaid ? [j.paid ? 'Yes' : 'No'] : []), txt(j.notes)
    ]);
    const t = totals(shifts);
    rows.push([]);
    rows.push(['Total', '', '', '', '', '', n2(t.mins / 60), '', '', '', n2(t.tips), n2(t.total)]);
    return '﻿' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n');
  }

  async function exportBackup() {
    const data = await Store.exportAll();
    const ok = await saveFile(`shiftnote-backup-${todayKey()}.json`, JSON.stringify(data, null, 2), 'application/json');
    if (!ok) return;
    state.settings.lastBackupAt = new Date().toISOString();
    await Store.saveSettings(state.settings);
    render();
    toast('Backup saved. Keep the file somewhere safe, like your cloud drive or email.');
  }

  /* ---------- Holidays and settings ---------- */

  function holidaysHTML() {
    const y = state.holYear, region = state.settings.region || 'AU';
    const hidden = state.settings.hiddenHolidays || [];
    const regionName = window.PayHolidays ? window.PayHolidays.REGIONS[region] : '';
    const rows = regionHolidays(y).map(h => ({ ...h, kind: 'region', off: hidden.includes(h.date) }));
    for (const h of state.holidays) {
      if (h.yearly) rows.push({ ...h, date: y + h.date.slice(4), kind: 'own' });
      else if (h.date.startsWith(String(y))) rows.push({ ...h, kind: 'own' });
    }
    rows.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'own' ? -1 : 1));
    const items = rows.length ? rows.map(h => {
      const d = parseKey(h.date);
      const sub = h.kind === 'own' ? (h.yearly ? 'Added by you · every year' : 'Added by you')
        : h.off ? 'Not counted as a holiday' : d.toLocaleDateString(undefined, { weekday: 'long' });
      const btn = h.kind === 'own'
        ? `<button class="btn small danger" data-action="del-holiday" data-id="${esc(h.id)}">Remove</button>`
        : h.off ? `<button class="btn small" data-action="show-holiday" data-date="${h.date}">Count it</button>`
          : `<button class="btn small" data-action="hide-holiday" data-date="${h.date}">Don't count</button>`;
      return `<div class="col-12 col-lg-6"><div class="hol-item${h.off ? ' off' : ''}">
        <div class="hol-date"><b>${d.getDate()}</b><span>${esc(d.toLocaleDateString(undefined, { month: 'short' }))}</span></div>
        <div class="hol-name"><div>${esc(h.name)}</div><small>${esc(sub)}</small></div>
        ${btn}
      </div></div>`;
    }).join('') : `<p class="muted" style="margin:0">No holidays in ${y}. Pick your state above or add your own below.</p>`;
    const opts = window.PayHolidays ? Object.entries(window.PayHolidays.REGIONS).map(([k, v]) =>
      `<option value="${k}"${k === region ? ' selected' : ''}>${esc(v)}</option>`).join('') : '';

    return `
      <h2 class="section-title" id="holidays">Public holidays</h2>
      <div class="row g-3">
      <div class="col-12 col-md-6"><div class="card stack h-100">
        <div class="field">
          <label for="region">Where you work</label>
          <select id="region">${opts}</select>
        </div>
        <p class="muted small-text" style="margin:0">Shifts on these dates are paid at each job's public holiday rate (double unless you change it on the job). Pick your state to include its own holidays. Regional days such as show days or the AFL Grand Final Friday are not included, so add them below if they apply to you.</p>
      </div></div>
      <div class="col-12 col-md-6">
      <form class="card stack h-100" id="hol-form" novalidate>
        <h2>Add your own holiday</h2>
        <div class="grid-2">
          <div class="field"><label for="hol-date">Date</label><input type="date" id="hol-date" required></div>
          <div class="field"><label for="hol-name">Name</label><input type="text" id="hol-name" placeholder="e.g. Royal Show Day" maxlength="60"></div>
        </div>
        <label class="check"><input type="checkbox" id="hol-yearly"> Repeats every year on this date</label>
        <div class="error" id="hol-error" hidden></div>
        <button class="btn primary" type="submit">Add holiday</button>
      </form></div>
      <div class="col-12">
      <div class="card">
        <div class="cal-head">
          <h2>${y}${region !== 'none' ? ` <span class="muted" style="font-family:var(--font-body);font-size:var(--step--1);font-weight:500">${esc(regionName)}</span>` : ''}</h2>
          <div class="line">
            <button class="icon-btn" data-action="hol-year" data-step="-1" aria-label="Previous year">${ICON.left}</button>
            <button class="icon-btn" data-action="hol-year" data-step="1" aria-label="Next year">${ICON.right}</button>
          </div>
        </div>
        <div class="hol-list row gx-4 gy-0">${items}</div>
      </div></div>
      </div>`;
  }

  const fmtWhen = iso => {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  };

  function renderSettings() {
    const pc = state.settings.payCycle || { type: 'weekly', anchor: mondayOf(todayKey()) };
    const cur = payPeriodAt(todayKey(), 0);
    const last = state.settings.lastBackupAt;
    const snaps = state.snapshots;
    const hasSamples = state.jobs.some(j => (j.title || '').startsWith('Sample · ')) || state.profiles.some(p => p.name.startsWith('Sample · '));
    const storageLine = state.persisted === true
      ? 'This browser has agreed to keep your data and won\'t clear it to free up space.'
      : 'Data is saved in this browser. Installing the app to your home screen helps keep it safe, and a backup file protects it if the phone is lost or reset.';

    $('#view-settings').innerHTML = `
      <h1>Settings</h1>

      <div class="row g-3">
      <div class="col-12 col-md-6"><div class="card stack h-100">
        <h2>Pay</h2>
        <div class="grid-2">
          <div class="field"><label for="pay-type">Pay cycle</label>
            <select id="pay-type">
              ${['weekly', 'fortnightly', 'monthly'].map(t => `<option value="${t}"${pc.type === t ? ' selected' : ''}>${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}
            </select></div>
          <div class="field"><label for="pay-anchor">A pay period starts on</label>
            <input type="date" id="pay-anchor" value="${esc(pc.anchor || mondayOf(todayKey()))}"></div>
        </div>
        <p class="muted small-text" style="margin:0">Current pay period: ${esc(fmtRange(cur.start, cur.end))}. Pick "Pay" on the Home screen to see what you earn each pay period.</p>
        <label class="check"><input type="checkbox" id="track-paid"${state.settings.trackPaid ? ' checked' : ''}> Track which shifts have been paid</label>
        <div class="field" style="max-width:180px">
          <label for="currency">Currency symbol</label>
          <input type="text" id="currency" value="${esc(state.settings.currency)}" maxlength="4">
        </div>
      </div></div>

      <div class="col-12 col-md-6"><div class="card stack h-100" id="backup">
        <h2>Backup and restore</h2>
        <p class="muted small-text" style="margin:0">${esc(storageLine)}</p>
        <p class="small-text" style="margin:0"><b>Last backup:</b> ${last ? esc(fmtWhen(last)) : 'never'}</p>
        <div class="line wrap">
          <button class="btn small primary" data-action="export">Export backup</button>
          <label class="btn small" for="import-file" style="cursor:pointer">Import backup</label>
          <input type="file" id="import-file" accept="application/json,.json" hidden>
          ${state.jobs.length ? '<button class="btn small" data-action="export-csv-all">Export all shifts (CSV)</button>' : ''}
        </div>
        <p class="muted small-text" style="margin:0">Importing lets you choose to add the backup to what is here or replace it. A restore point is saved first either way.</p>
      </div></div>

      <div class="col-12"><div class="card stack">
        <h2>Restore points</h2>
        <p class="muted small-text" style="margin:0">Copies of your data saved automatically on this device once a day and before anything that removes or replaces a lot at once (deleting a job, importing, deleting everything).</p>
        ${snaps.length ? `<div class="snap-list">${snaps.map(s => `<div class="snap-row">
            <div class="snap-main"><b>${esc(fmtWhen(s.at))}</b><small>${esc(s.reason)} · ${s.shifts} shift${s.shifts === 1 ? '' : 's'}, ${s.jobs} job${s.jobs === 1 ? '' : 's'}</small></div>
            <button class="btn small" data-action="restore-snap" data-at="${esc(s.at)}">Restore</button>
          </div>`).join('')}</div>` : '<p class="small-text" style="margin:0">No restore points yet.</p>'}
      </div></div>
      </div>

      ${holidaysHTML()}

      <h2 class="section-title">Data</h2>
      <div class="card stack">
        <p class="muted small-text" style="margin:0">Deleting everything saves a restore point first, so you can bring it back from the list above.</p>
        <div class="line wrap">
          ${hasSamples ? '<button class="btn small" data-action="clear-samples">Remove sample data</button>' : ''}
          <button class="btn small danger" data-action="clear-all" id="clear-all">Delete all data</button>
        </div>
      </div>
      <p class="muted small-text app-version">ShiftNote · works offline · your data never leaves this device unless you export it</p>`;
  }

  /* Import a backup: say what is in it, then add it or replace. */
  let pendingImport = null;

  function openImportSheet(data, info) {
    pendingImport = data;
    form = null; jobSheet = null;
    $('#sheet-body').innerHTML = `
      <div class="grabber"></div>
      <div class="sheet-head">
        <button type="button" class="text-btn" data-action="close-sheet">Cancel</button>
        <span id="sheet-title">Import backup</span><span></span>
      </div>
      <div class="stack">
        <div class="day-jobs"><span class="eyebrow">In this file</span>
          <div><span>Shifts</span><span>${info.shifts}</span></div>
          <div><span>Jobs</span><span>${info.jobs}</span></div>
          <div><span>Your own holidays</span><span>${info.holidays}</span></div>
          ${info.exportedAt ? `<div><span>Saved</span><span>${esc(fmtWhen(info.exportedAt))}</span></div>` : ''}
        </div>
        <button type="button" class="btn primary block" data-action="import-merge">Add to my data</button>
        <p class="muted small-text" style="margin:-4px 0 0">Keeps everything already here and adds the shifts, jobs and holidays from the file that are not here yet. Best for moving data between devices.</p>
        <button type="button" class="btn block danger" data-action="import-replace">Replace my data with this file</button>
        <p class="muted small-text" style="margin:-4px 0 0">Everything here now (${state.jobs.length} shift${state.jobs.length === 1 ? '' : 's'}) is replaced. A restore point is saved first.</p>
      </div>`;
    $('#sheet').hidden = false;
  }

  /* ---------- Job form ---------- */

  let form = null; // { id, seriesId, holidayTouched, fromClock, repeat: { mode, days, until }, repeatOpen }

  const DOW_NAMES = [0, 1, 2, 3, 4, 5, 6].map(i => new Date(2024, 0, 7 + i).toLocaleDateString(undefined, { weekday: 'long' }));
  const DOW_SHORT = [0, 1, 2, 3, 4, 5, 6].map(i => new Date(2024, 0, 7 + i).toLocaleDateString(undefined, { weekday: 'short' }));
  const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
  const MAX_REPEATS = 366;

  const PROP_ICON = {
    date: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
    start: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    end: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12H8"/></svg>',
    rate: '<svg viewBox="0 0 24 24"><path d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3.2c0 4.3 9 2.3 9 6.8 0 1.9-2 3.3-4.5 3.3S7.5 16.5 7.5 15"/></svg>',
    repeat: '<svg viewBox="0 0 24 24"><path d="M17 3l3 3-3 3"/><path d="M4 12V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3"/><path d="M20 12v3a3 3 0 0 1-3 3H4"/></svg>',
    until: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M9 15l2 2 4-4"/></svg>',
    job: '<svg viewBox="0 0 24 24"><rect x="3.5" y="7" width="17" height="13" rx="2"/><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12.5h17"/></svg>',
    holiday: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/></svg>',
    brk: '<svg viewBox="0 0 24 24"><path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5v2.5M12 3.5v2.5"/></svg>',
    tips: '<svg viewBox="0 0 24 24"><rect x="3" y="6.5" width="18" height="11" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9.5v.01M17.5 14.5v.01"/></svg>',
    paid: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M8 12.5l2.8 2.8L16.5 9.5"/></svg>',
    notes: '<svg viewBox="0 0 24 24"><path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14 3.5V8h5M9 12h7M9 15.5h7"/></svg>'
  };

  function repeatLabel(r, date) {
    if (r.mode === 'daily') return 'Every day';
    if (r.mode === 'weekly') return date ? `Every ${DOW_NAMES[parseKey(date).getDay()]}` : 'Every week';
    if (r.mode === 'fortnightly') return date ? `Every 2nd ${DOW_NAMES[parseKey(date).getDay()]}` : 'Every 2 weeks';
    if (r.mode === 'custom') return r.days.length ? WEEK_ORDER.filter(d => r.days.includes(d)).map(d => DOW_SHORT[d]).join(', ') : 'Pick days';
    return 'Just this day';
  }

  function occurrences(v, r) {
    if (!v.date) return [];
    if (r.mode === 'once') return [v.date];
    const first = parseKey(v.date).getDay(), out = [];
    for (let k = v.date; k <= r.until && out.length <= MAX_REPEATS; k = addDays(k, 1)) {
      const dow = parseKey(k).getDay();
      if (r.mode === 'daily' || (r.mode === 'weekly' && dow === first) || (r.mode === 'custom' && r.days.includes(dow)) ||
        (r.mode === 'fortnightly' && (dayNum(k) - dayNum(v.date)) % 14 === 0)) out.push(k);
    }
    return out;
  }

  function defaultJobId() {
    const filtered = state.jobFilter && state.profiles.find(p => p.name === state.jobFilter);
    if (filtered) return filtered.id;
    if (state.profiles.length === 1) return state.profiles[0].id;
    return profileById(state.settings.lastJobId) ? state.settings.lastJobId : null;
  }

  // prefill: values for a new shift (from clocking out or duplicating).
  function openForm({ date, id, jobId, prefill } = {}) {
    const existing = id ? state.jobs.find(j => j.id === id) : null;
    if (id && !existing) return toast('That shift no longer exists');
    let pick = existing ? existing.jobId : prefill ? prefill.jobId : (jobId || defaultJobId());
    if ((profileById(pick) || {}).name === UNTITLED) pick = null;
    const prof = profileById(pick);
    const job = existing || {
      title: '', date: date || todayKey(), start: '09:00', end: '17:00',
      rate: null, holiday: null, breakMins: 0, extras: 0, notes: '', paid: false, ...(prefill || {})
    };
    form = {
      jobId: prof ? prof.id : null, jobOpen: !prof && !existing && !prefill, newJobOpen: false,
      id: existing ? existing.id : null,
      seriesId: existing ? existing.seriesId || null : null,
      holidayTouched: existing ? (existing.holiday === true || existing.holiday === false) : false,
      fromClock: !!(prefill && prefill.fromClock),
      repeat: { mode: 'once', days: [parseKey(job.date).getDay()], until: addDays(job.date, 27) },
      repeatOpen: false
    };
    jobSheet = null;
    const seriesCount = form.seriesId ? state.jobs.filter(j => j.seriesId === form.seriesId).length : 0;
    const title = existing ? 'Edit shift' : form.fromClock ? 'Clocked out' : 'New shift';

    $('#sheet-body').innerHTML = `
      <div class="grabber"></div>
      <div class="sheet-head">
        <button type="button" class="text-btn" data-action="close-sheet">Cancel</button>
        <span id="sheet-title">${title}</span>
        <button type="submit" form="job-form" class="text-btn strong">${existing ? 'Done' : 'Save'}</button>
      </div>
      <form id="job-form" class="page-form" novalidate>
        <div class="page-title" id="f-page-title"></div>
        ${form.fromClock ? '<p class="muted small-text" style="margin:-6px 0 0">Check the times, add a note if you like, then save the shift.</p>' : ''}
        <div class="props">
          <button type="button" class="prop" data-action="toggle-jobpick" id="f-job-btn" aria-expanded="false">
            <span class="prop-k">${PROP_ICON.job}Job</span><span class="prop-v"><span class="tag" id="f-job-val"></span></span></button>
          <div class="menu" id="f-job-menu" hidden></div>
          <label class="prop" for="f-date"><span class="prop-k">${PROP_ICON.date}Date</span>
            <span class="prop-v"><input type="date" id="f-date" required value="${job.date}"></span></label>
          <label class="prop" for="f-start"><span class="prop-k">${PROP_ICON.start}Start</span>
            <span class="prop-v"><input type="time" id="f-start" required value="${job.start}"></span></label>
          <label class="prop" for="f-end"><span class="prop-k">${PROP_ICON.end}End</span>
            <span class="prop-v"><input type="time" id="f-end" required value="${job.end}"></span></label>
          <label class="prop" for="f-break"><span class="prop-k">${PROP_ICON.brk}Unpaid break</span>
            <span class="prop-v money"><input type="number" id="f-break" inputmode="numeric" min="0" step="5" placeholder="0" value="${breakOf(job) || ''}"><span class="unit">min</span></span></label>

          ${existing ? (form.seriesId ? `<div class="prop"><span class="prop-k">${PROP_ICON.repeat}Repeat</span><span class="prop-v muted">Part of a repeating shift (${seriesCount} days)</span></div>` : '') : `
          <button type="button" class="prop" data-action="toggle-repeat" id="f-repeat-btn" aria-expanded="false">
            <span class="prop-k">${PROP_ICON.repeat}Repeat</span><span class="prop-v"><span class="tag" id="f-repeat-val">Just this day</span></span></button>
          <div class="menu" id="f-repeat-menu" hidden></div>
          <label class="prop" for="f-until" id="f-until-row" hidden><span class="prop-k">${PROP_ICON.until}Until</span>
            <span class="prop-v"><input type="date" id="f-until" value="${form.repeat.until}"></span></label>`}
          <div class="prop" id="f-hol-wrap"><span class="prop-k">${PROP_ICON.holiday}Holiday</span>
            <span class="prop-v hol-v"><small id="f-hol-hint"></small>
              <label class="switch"><input type="checkbox" id="f-holiday" aria-label="Public holiday rate"><i></i></label></span></div>
          <label class="prop" for="f-extras"><span class="prop-k">${PROP_ICON.tips}Tips & allowances</span>
            <span class="prop-v money"><span>${esc(state.settings.currency)}</span><input type="number" id="f-extras" inputmode="decimal" min="0" step="0.01" placeholder="0.00" value="${extrasOf(job) || ''}"></span></label>
          ${state.settings.trackPaid ? `<div class="prop"><span class="prop-k">${PROP_ICON.paid}Paid</span>
            <span class="prop-v hol-v"><small id="f-paid-hint">${job.paid ? 'Paid' : 'Not paid yet'}</small>
              <label class="switch"><input type="checkbox" id="f-paid" aria-label="This shift has been paid"${job.paid ? ' checked' : ''}><i></i></label></span></div>` : ''}
        </div>
        <label class="notes-wrap" for="f-notes"><span class="prop-k">${PROP_ICON.notes}Notes</span>
          <textarea id="f-notes" rows="3" maxlength="2000" placeholder="What happened on this shift? Tasks, who you worked with, anything to remember.">${esc(job.notes || '')}</textarea></label>
        <div class="day-jobs" id="f-day-jobs"></div>
        <div class="error" id="f-error" hidden></div>
        <div class="calc"><span class="formula" id="f-formula"></span><span class="total" id="f-total"></span></div>
        <button type="submit" class="btn primary block">${existing ? 'Save changes' : 'Save shift'}</button>
        ${existing ? `<button type="button" class="btn block" data-action="duplicate-shift">Duplicate shift</button>
        <div class="danger-rows">
          <button type="button" class="menu-row danger-row" data-action="delete-shift" data-scope="one">Delete this shift</button>
          ${form.seriesId && seriesCount > 1 ? `<button type="button" class="menu-row danger-row" data-action="delete-shift" data-scope="later">Delete this and later repeats</button>` : ''}
        </div>` : ''}
      </form>`;
    $('#f-holiday').checked = isHoliday(job);
    $('#sheet').hidden = false;
    renderRepeat();
    renderJobPick();
    updateForm();
  }

  function renderJobPick() {
    if (!form) return;
    const prof = profileById(form.jobId);
    $('#f-page-title').textContent = prof ? prof.name : UNTITLED;
    $('#f-page-title').classList.toggle('empty', !prof);
    $('#f-job-val').textContent = prof ? (prof.rate ? `${prof.name} · ${money(prof.rate)}/h` : prof.name) : 'No job selected';
    $('#f-job-val').classList.toggle('on', !!prof);
    $('#f-job-btn').setAttribute('aria-expanded', String(form.jobOpen));
    const menu = $('#f-job-menu');
    menu.hidden = !form.jobOpen;
    if (!form.jobOpen) return;
    const list = [...state.profiles].sort((a, b) => a.name.localeCompare(b.name));
    menu.innerHTML = `<div class="menu-label">${list.length ? 'Which job is this shift for?' : 'You have no jobs yet. Create one, or save the shift as Untitled.'}</div>
      ${list.filter(p => p.name !== UNTITLED).map(p => `<button type="button" class="menu-row" role="menuitemradio" aria-checked="${p.id === form.jobId}" data-action="pick-job" data-id="${esc(p.id)}">
        <span class="mr-main"><span>${esc(p.name)}</span>${p.rate ? `<small>${esc(money(p.rate))}/h</small>` : ''}</span>
        ${p.id === form.jobId ? '<svg viewBox="0 0 24 24" class="check"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : ''}</button>`).join('')}
      <button type="button" class="menu-row" role="menuitemradio" aria-checked="${!form.jobId}" data-action="pick-job" data-id="">
        <span class="mr-main"><span>${UNTITLED}</span><small>No job, sort it out later</small></span>
        ${!form.jobId ? '<svg viewBox="0 0 24 24" class="check"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : ''}</button>
      ${form.newJobOpen ? `<div class="new-job-inline">
          <input type="text" id="f-newjob" maxlength="60" placeholder="Job name, e.g. Cafe" aria-label="New job name">
          <span class="rate-in"><span>${esc(state.settings.currency)}</span><input type="number" id="f-newrate" inputmode="decimal" min="0" step="0.01" placeholder="Rate" aria-label="Pay rate per hour"></span>
          <button type="button" class="btn primary small" data-action="create-job-inline">Add</button>
        </div>` : `<button type="button" class="menu-row add-row" data-action="new-job-inline"><span class="mr-main"><span>+ New job</span><small>For a shift at a job that is not listed</small></span></button>`}`;
    if (form.newJobOpen) setTimeout(() => { const i = $('#f-newjob'); if (i) i.focus(); }, 30);
  }

  async function createJobInline() {
    const input = $('#f-newjob');
    const name = (input.value || '').trim();
    const err = $('#f-error');
    const rate = parseFloat($('#f-newrate').value);
    if (!name) { err.textContent = 'Type a name for the new job.'; err.hidden = false; err.dataset.kind = 'submit'; return; }
    let prof = state.profiles.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (!prof && !(rate > 0)) { err.textContent = 'Enter the pay rate per hour for the new job.'; err.hidden = false; err.dataset.kind = 'submit'; return; }
    if (!prof) {
      prof = await Store.putJobProfile({ name, rate });
      state.profiles = await Store.listJobProfiles();
      toast(`Job "${name}" added`);
    }
    form.jobId = prof.id; form.jobOpen = false; form.newJobOpen = false;
    err.hidden = true; err.dataset.kind = '';
    renderJobPick(); updateForm();
  }

  function renderRepeat() {
    const menu = $('#f-repeat-menu');
    if (!menu || !form) return;
    const r = form.repeat, date = $('#f-date').value;
    const opt = (mode, label) => `<button type="button" class="menu-row" role="menuitemradio" aria-checked="${r.mode === mode}" data-action="repeat-mode" data-mode="${mode}">
      <span>${esc(label)}</span>${r.mode === mode ? '<svg viewBox="0 0 24 24" class="check"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : ''}</button>`;
    menu.innerHTML = `<div class="menu-label">How often do you work this shift?</div>
      ${opt('once', 'Just this day')}
      ${opt('daily', 'Every day')}
      ${opt('weekly', date ? `Every week on ${DOW_NAMES[parseKey(date).getDay()]}` : 'Every week')}
      ${opt('fortnightly', date ? `Every 2 weeks on ${DOW_NAMES[parseKey(date).getDay()]}` : 'Every 2 weeks')}
      ${opt('custom', 'Choose days of the week')}
      ${r.mode === 'custom' ? `<div class="day-chips" role="group" aria-label="Days of the week">${WEEK_ORDER.map(d =>
        `<button type="button" class="chip" data-action="repeat-day" data-day="${d}" aria-pressed="${r.days.includes(d)}" aria-label="${DOW_NAMES[d]}">${esc(DOW_SHORT[d])}</button>`).join('')}</div>` : ''}`;
    menu.hidden = !form.repeatOpen;
    $('#f-repeat-btn').setAttribute('aria-expanded', String(form.repeatOpen));
    $('#f-repeat-val').textContent = repeatLabel(r, date);
    $('#f-repeat-val').classList.toggle('on', r.mode !== 'once');
    $('#f-until-row').hidden = r.mode === 'once';
  }

  function closeForm() { $('#sheet').hidden = true; form = null; jobSheet = null; pendingImport = null; }

  function readForm() {
    const until = $('#f-until');
    if (until && form) form.repeat.until = until.value;
    const prof = form && profileById(form.jobId);
    const v = {
      jobId: prof ? prof.id : null,
      title: prof ? prof.name : UNTITLED,
      rate: shiftRate(prof),
      date: $('#f-date').value,
      start: $('#f-start').value,
      end: $('#f-end').value,
      breakMins: Math.max(0, Math.round(parseFloat($('#f-break').value) || 0)),
      extras: Math.max(0, Math.round((parseFloat($('#f-extras').value) || 0) * 100) / 100),
      notes: $('#f-notes').value.trim()
    };
    if ($('#f-paid')) v.paid = $('#f-paid').checked;
    return v;
  }

  // Editing a shift keeps its saved rate unless it moves to another job.
  function shiftRate(prof) {
    const existing = form && form.id ? state.jobs.find(j => j.id === form.id) : null;
    if (existing && existing.jobId === (prof && prof.id) && existing.rate > 0) return existing.rate;
    return prof && prof.rate ? prof.rate : null;
  }

  function clashText(v, clash) {
    return `your ${clash.title ? `"${clash.title}"` : ''} shift on ${fmtDay(clash.date)}, ${fmtTime(clash.start)} – ${fmtTime(clash.end)}`;
  }

  // Returns { problem, dates }.
  function validate(v) {
    const fail = problem => ({ problem, dates: [] });
    if (!v.date) return fail('Pick the date of the shift.');
    if (!v.start || !v.end) return fail('Enter both a start time and an end time.');
    if (v.start === v.end) return fail('Start and end time are the same. Change one of them.');
    if (v.breakMins >= span(v).mins) return fail('The unpaid break is as long as the shift. Shorten the break or change the times.');
    const r = form.id ? { mode: 'once' } : form.repeat;
    if (r.mode !== 'once') {
      if (!r.until) return fail('Pick the last day this shift repeats until.');
      if (r.until < v.date) return fail('The "Until" date is before the first date. Pick a later date.');
      if (r.mode === 'custom' && !r.days.length) return fail('Pick at least one day of the week.');
    }
    const dates = occurrences(v, r);
    if (!dates.length) return fail('None of the chosen days fall between the start date and the "Until" date.');
    if (dates.length > MAX_REPEATS) return fail(`That makes more than ${MAX_REPEATS} shifts. Pick an earlier "Until" date.`);
    const clashes = [];
    for (const d of dates) {
      const c = findOverlap({ ...v, date: d }, form.id);
      if (c) clashes.push(c);
    }
    if (clashes.length) {
      if (dates.length === 1) {
        const sameDay = clashes[0].date === v.date;
        return fail(`These hours overlap with ${clashText(v, clashes[0])}. ` +
          (sameDay ? 'You can add more shifts on the same day, but not in the same working hours.' : 'Change the times so the shifts do not overlap.'));
      }
      const list = clashes.slice(0, 3).map(c => clashText(v, c)).join('; ');
      return fail(`${clashes.length} of the ${dates.length} days overlap with shifts you already have: ${list}${clashes.length > 3 ? ' and more' : ''}. Change the times or the days.`);
    }
    return { problem: null, dates };
  }

  function holidayValue(date, checked) {
    if (!form.holidayTouched) return null;
    return checked === !!holidayFor(date) ? null : checked;
  }

  function updateForm(fromUser) {
    if (!form) return;
    const v = readForm();
    const repeating = !form.id && form.repeat.mode !== 'once';
    const auto = v.date ? holidayFor(v.date) : null;
    const box = $('#f-holiday');
    if (!form.holidayTouched && !fromUser) box.checked = !!auto;
    const pen = penaltiesOf(v);
    $('#f-hol-wrap').classList.toggle('on', box.checked);
    $('#f-hol-hint').textContent = repeating && !form.holidayTouched
      ? 'Public holidays use the holiday rate automatically'
      : auto ? `${auto.name} · pay ${fmtMult(pen.hol)}` : box.checked ? `Pay ${fmtMult(pen.hol)}` : 'Off';
    if ($('#f-paid')) $('#f-paid-hint').textContent = $('#f-paid').checked ? 'Paid' : 'Not paid yet';

    const others = v.date ? jobsOn(v.date).filter(j => j.id !== form.id) : [];
    $('#f-day-jobs').innerHTML = others.length
      ? `<span class="eyebrow">Already on ${esc(fmtDay(v.date))}</span>` + others.map(j =>
        `<div><span>${esc(j.title || 'Job')}</span><span>${esc(fmtTime(j.start))} – ${esc(fmtTime(j.end))}</span></div>`).join('')
      : '';

    const err = $('#f-error');
    if (v.date && v.start && v.end && v.start !== v.end) {
      const crosses = toMin(v.end) <= toMin(v.start);
      const res = validate(v);
      const dates = res.dates.length ? res.dates : occurrences(v, form.id ? { mode: 'once' } : form.repeat).slice(0, MAX_REPEATS);
      const shiftOn = d => ({ ...v, date: d, holiday: holidayValue(d, box.checked) });
      const rate = rateOf(v), worked = workedMins(v);
      let total = 0, boosted = 0;
      for (const d of dates) {
        const s = shiftOn(d);
        if (multiplier(s) !== 1) boosted++;
        total += pay(s);
      }
      const first = shiftOn(dates[0] || v.date), m = multiplier(first);
      const brk = v.breakMins ? ` after a ${v.breakMins} min break` : '';
      if (!rate) {
        $('#f-formula').textContent = `${dates.length > 1 ? dates.length + ' shifts × ' : ''}${fmtHours(worked)}${brk} · no pay rate yet. ${v.jobId ? 'Set one on this job in the Jobs tab.' : 'Pick a job, or set a rate for Untitled in the Jobs tab.'}`;
      } else if (dates.length > 1) {
        $('#f-formula').textContent = `${dates.length} shifts × ${fmtHours(worked)}${brk} at ${money(rate)}/h${boosted ? ` · ${boosted} at penalty or holiday rates` : ''}${v.extras ? ` · +${money(v.extras)} each` : ''}`;
      } else {
        $('#f-formula').textContent = `${fmtHours(worked)}${crosses ? ' (ends next day)' : ''}${brk} × ${money(rate)}/h${m !== 1 ? ` × ${Math.round(m * 100) / 100} ${multLabel(first).toLowerCase()}` : ''}${v.extras ? ` + ${money(v.extras)}` : ''}`;
      }
      $('#f-total').textContent = money(total);
      const showNow = res.problem && /overlap|break/.test(res.problem);
      if (showNow) { err.textContent = res.problem; err.hidden = false; } else if (err.dataset.kind !== 'submit') err.hidden = true;
    } else {
      $('#f-formula').textContent = 'Set start and end time';
      $('#f-total').textContent = money(0);
    }
  }

  function newSeriesId() {
    return 's-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  async function saveForm() {
    const v = readForm();
    const err = $('#f-error');
    const { problem, dates } = validate(v);
    if (problem) { err.textContent = problem; err.hidden = false; err.dataset.kind = 'submit'; return; }
    if (!v.jobId) {
      // No job picked: file it under an "Untitled" job so it still shows up everywhere.
      let u = untitledProfile();
      if (!u) { u = await Store.putJobProfile({ name: UNTITLED, rate: null }); state.profiles = await Store.listJobProfiles(); }
      v.jobId = u.id; v.title = UNTITLED; v.rate = u.rate || null;
    }
    const checked = $('#f-holiday').checked;
    const wasEdit = !!form.id, fromClock = form.fromClock;
    let saved = [];
    if (wasEdit) {
      const prev = state.jobs.find(j => j.id === form.id);
      const h = form.holidayTouched ? (checked === !!holidayFor(v.date) ? null : checked) : prev.holiday ?? null;
      saved.push(await Store.putJob({ ...prev, ...v, holiday: h }));
    } else {
      const seriesId = dates.length > 1 ? newSeriesId() : undefined;
      const list = dates.map(d => {
        const job = { ...v, date: d, holiday: holidayValue(d, checked) };
        if (seriesId) { job.seriesId = seriesId; job.repeat = { mode: form.repeat.mode, days: form.repeat.days, until: form.repeat.until }; }
        return job;
      });
      saved = await Store.putJobs(list);
    }
    if (v.title !== UNTITLED) state.settings.lastJobId = v.jobId;
    await Store.saveSettings(state.settings);
    if (fromClock) await Store.saveActive(null);
    await reload();
    closeForm();
    state.histSel = v.date;
    if (v.date > state.histEnd || v.date < addDays(state.histEnd, -6)) state.histEnd = v.date;
    render();
    const sum = saved.reduce((a, j) => a + pay(j), 0);
    toast(wasEdit ? 'Shift updated' : saved.length > 1 ? `Saved ${saved.length} shifts · ${money(sum)}` : `Shift saved · ${money(sum)}`);
  }

  /* ---------- Jobs (workplaces) ---------- */

  let jobSheet = null; // { id }

  function renderJobs() {
    const list = [...state.profiles].sort((a, b) => a.name.localeCompare(b.name));
    const rows = list.map(p => {
      const sh = shiftsOf(p.id), t = totals(sh);
      return `<div class="col-12 col-md-6 col-xl-4"><button class="job-row w-100" data-action="edit-profile" data-id="${esc(p.id)}">
        <span class="jr-icon">${PROP_ICON.job}</span>
        <span class="jr-main"><span class="jr-name">${esc(p.name)}</span>
          <span class="jr-meta">${p.rate ? esc(money(p.rate)) + '/h · ' : '<span class="warn">No pay rate</span> · '}${t.count} shift${t.count === 1 ? '' : 's'} · ${fmtHours(t.mins)}${penaltyText(p) ? ' · ' + esc(penaltyText(p)) : ''}</span></span>
        <span class="jr-total">${esc(money(t.total))}</span>
      </button></div>`;
    }).join('');
    $('#view-jobs').innerHTML = `
      <h1>Jobs</h1>
      <p class="muted" style="margin:-8px 0 0;font-size:.875rem">The places or roles you work. Each shift you log belongs to one of these jobs.</p>
      <div class="job-rows row g-1">${rows || ''}
        <div class="col-12"><button class="new-row" data-action="new-profile" style="margin-top:0"><span>+</span> New job</button></div>
      </div>`;
  }

  // "Sat ×1.25, Sun ×1.5" for the rates that differ from the defaults.
  function penaltyText(p) {
    const pen = penaltiesOf({ jobId: p.id });
    return [pen.sat !== 1 && `Sat ${fmtMult(pen.sat)}`, pen.sun !== 1 && `Sun ${fmtMult(pen.sun)}`, pen.hol !== 2 && `Holiday ${fmtMult(pen.hol)}`].filter(Boolean).join(', ');
  }

  function openJobSheet({ id } = {}) {
    const p = id ? profileById(id) : null;
    jobSheet = { id: p ? p.id : null };
    const pen = p ? penaltiesOf({ jobId: p.id }) : { ...DEFAULT_PEN };
    const penInput = (k, label) => `<label class="prop" for="p-pen-${k}"><span class="prop-k">${PROP_ICON.rate}${label}</span>
            <span class="prop-v money"><span>×</span><input type="number" id="p-pen-${k}" inputmode="decimal" min="0.1" max="10" step="0.05" value="${pen[k]}"><span class="unit">${k === 'hol' ? 'default ×2' : 'default ×1'}</span></span></label>`;
    form = null;
    const sh = p ? shiftsOf(p.id) : [], t = totals(sh);
    $('#sheet-body').innerHTML = `
      <div class="grabber"></div>
      <div class="sheet-head">
        <button type="button" class="text-btn" data-action="close-sheet">Cancel</button>
        <span id="sheet-title">${p ? 'Edit job' : 'New job'}</span>
        <button type="submit" form="profile-form" class="text-btn strong">${p ? 'Done' : 'Save'}</button>
      </div>
      <form id="profile-form" class="page-form" novalidate>
        <input type="text" class="page-title-input" id="p-name" maxlength="60" placeholder="Job name" aria-label="Job name" value="${esc(p ? p.name : '')}">
        <div class="props">
          <label class="prop" for="p-rate"><span class="prop-k">${PROP_ICON.rate}Pay rate</span>
            <span class="prop-v money"><span>${esc(state.settings.currency)}</span><input type="number" id="p-rate" inputmode="decimal" min="0" step="0.01" placeholder="Empty" value="${p && p.rate ? p.rate : ''}"><span class="unit">/ hour</span></span></label>
          ${p && sh.length ? `<label class="check" style="padding:6px 4px"><input type="checkbox" id="p-apply"> Also use this rate for the ${sh.length} shift${sh.length === 1 ? '' : 's'} already logged</label>` : ''}
          <details class="pen-box"${p && penaltyText(p) ? ' open' : ''}>
            <summary>Penalty rates <small>Weekend and public holiday multipliers</small></summary>
            ${penInput('sat', 'Saturday')}
            ${penInput('sun', 'Sunday')}
            ${penInput('hol', 'Public holiday')}
            <p class="muted small-text" style="margin:4px 4px 2px">The hourly rate is multiplied by these on those days, for example ×1.25 for time and a quarter. They apply to every shift of this job, including ones already logged.</p>
          </details>
          ${p ? `<div class="prop"><span class="prop-k">${PROP_ICON.start}Shifts</span><span class="prop-v">${t.count} · ${fmtHours(t.mins)}</span></div>
          <div class="prop"><span class="prop-k">${PROP_ICON.rate}Total payout</span><span class="prop-v">${esc(money(t.total))}</span></div>` : ''}
        </div>
        <p class="muted" style="margin:0;font-size:.8125rem">Every shift you add for this job is paid at this rate. If the rate changes later, shifts already logged keep the old rate unless you tick the box above.</p>
        <div class="error" id="p-error" hidden></div>
        <button type="submit" class="btn primary block">${p ? 'Save changes' : 'Save job'}</button>
        ${p ? `<button type="button" class="btn block" data-action="add-shift-for" data-id="${esc(p.id)}">Add a shift for this job</button>
        <div class="danger-rows"><button type="button" class="menu-row danger-row" data-action="delete-profile">${sh.length ? `Delete job and its ${sh.length} shift${sh.length === 1 ? '' : 's'}` : 'Delete job'}</button></div>` : ''}
      </form>`;
    $('#sheet').hidden = false;
    if (!p) setTimeout(() => $('#p-name').focus({ preventScroll: true }), 50);
  }

  async function saveJobSheet() {
    const name = $('#p-name').value.trim(), rate = parseFloat($('#p-rate').value);
    const err = $('#p-error');
    if (!name) { err.textContent = 'Give the job a name, for example the business or role.'; err.hidden = false; return; }
    if (state.profiles.some(p => p.id !== jobSheet.id && p.name.toLowerCase() === name.toLowerCase())) {
      err.textContent = `You already have a job called "${name}". Pick a different name.`; err.hidden = false; return;
    }
    const prev = jobSheet.id ? profileById(jobSheet.id) : {};
    if (!(rate > 0) && name !== UNTITLED) { err.textContent = 'Enter the pay rate per hour for this job.'; err.hidden = false; return; }
    const penalties = {};
    for (const k of ['sat', 'sun', 'hol']) {
      const n = parseFloat($('#p-pen-' + k).value);
      if (!(n > 0 && n <= 10)) { err.textContent = 'Penalty rates must be between ×0.1 and ×10. Use 1 for the normal rate.'; err.hidden = false; return; }
      penalties[k] = Math.round(n * 1000) / 1000;
    }
    const saved = await Store.putJobProfile({ ...prev, name, rate: rate > 0 ? rate : null, penalties });
    const changes = [];
    const applyRate = jobSheet.id && $('#p-apply') && $('#p-apply').checked;
    for (const sh of shiftsOf(saved.id)) {
      if (applyRate || (jobSheet.id && prev.name !== name)) changes.push({ ...sh, ...(applyRate ? { rate: saved.rate } : {}), title: name });
    }
    if (changes.length) await Store.putJobs(changes);
    if (jobSheet.id && prev.name !== name && state.jobFilter === prev.name) state.jobFilter = name;
    const isNew = !jobSheet.id;
    await reload(); closeForm(); render();
    toast(isNew ? `Job "${name}" added. Add shifts with the + button.` : 'Job updated');
  }

  /* ---------- Misc ---------- */

  let toastTimer;
  // action: { label, run } shows a button, for example Undo.
  function toast(msg, action) {
    const t = $('#toast');
    t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button" class="toast-btn">${esc(action.label)}</button>` : ''}`;
    if (action) t.querySelector('button').addEventListener('click', async () => { t.hidden = true; await action.run(); });
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, action ? 6000 : 2600);
  }

  // Puts deleted or changed shifts back exactly as they were.
  const undoWith = before => ({
    label: 'Undo',
    run: async () => { await Store.putJobs(before); await reload(); render(); toast('Restored'); }
  });

  async function reload() {
    [state.jobs, state.profiles, state.holidays, state.settings, state.active] = await Promise.all(
      [Store.listJobs(), Store.listJobProfiles(), Store.listHolidays(), Store.getSettings(), Store.getActive()]);
    if (!Array.isArray(state.jobs)) state.jobs = [];
    if (!Array.isArray(state.profiles)) state.profiles = [];
    if (!Array.isArray(state.holidays)) state.holidays = [];
    // Drop anything that is not a usable shift from view (it stays in storage untouched).
    state.jobs = state.jobs.filter(j => j && /^\d{4}-\d{2}-\d{2}$/.test(j.date) && /^\d{1,2}:\d{2}$/.test(j.start) && /^\d{1,2}:\d{2}$/.test(j.end));
    if (await linkShiftsToJobs()) {
      [state.jobs, state.profiles] = await Promise.all([Store.listJobs(), Store.listJobProfiles()]);
      state.jobs = state.jobs.filter(j => j && /^\d{4}-\d{2}-\d{2}$/.test(j.date) && /^\d{1,2}:\d{2}$/.test(j.start) && /^\d{1,2}:\d{2}$/.test(j.end));
    }
    state.snapshots = await Store.listSnapshots();
    state.storageOk = Store.healthy();
  }

  // Shifts saved before jobs existed only carry a name. Create a job for each name and link them.
  async function linkShiftsToJobs() {
    let changed = false;
    const byId = new Map(state.profiles.map(p => [p.id, p]));
    const byName = new Map(state.profiles.map(p => [p.name.toLowerCase(), p]));
    const sorted = [...state.jobs].sort((a, b) => a.date.localeCompare(b.date));
    for (const sh of sorted) {
      if (sh.jobId && byId.has(sh.jobId)) continue;
      const name = (sh.title || '').trim() || UNTITLED;
      let prof = byName.get(name.toLowerCase());
      if (!prof) {
        prof = await Store.putJobProfile({ name, rate: sh.rate || null });
        byId.set(prof.id, prof); byName.set(name.toLowerCase(), prof);
      } else if (sh.rate) {
        prof = await Store.putJobProfile({ ...prof, rate: sh.rate });
        byName.set(name.toLowerCase(), prof); byId.set(prof.id, prof);
      }
      await Store.putJob({ ...sh, jobId: prof.id, title: prof.name });
      changed = true;
    }
    return changed;
  }
  const profileById = id => state.profiles.find(p => p.id === id);
  const shiftsOf = id => state.jobs.filter(j => j.jobId === id);

  const SCREEN_TITLES = { home: 'Your earnings', history: 'History', jobs: 'Jobs', settings: 'Settings' };
  let lastTab = null;

  function render(dir) {
    $('#top-title').textContent = state.tab === 'home' && state.jobFilter ? state.jobFilter : SCREEN_TITLES[state.tab];
    if (lastTab !== state.tab) {
      const view = $('#view-' + state.tab);
      view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter');
      lastTab = state.tab;
    }
    for (const v of ['home', 'history', 'jobs', 'settings']) {
      $('#view-' + v).hidden = state.tab !== v;
      const tab = $('#tab-' + v);
      if (state.tab === v) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
    }
    if (state.tab === 'home') renderHome();
    if (state.tab === 'history') renderHistory(dir);
    if (state.tab === 'jobs') renderJobs();
    if (state.tab === 'settings') renderSettings();
  }

  function setTab(tab) {
    if (tab === state.tab) { $('main').scrollTo({ top: 0, behavior: 'smooth' }); return; } // tap the active tab to jump to the top
    state.tab = tab;
    try { history.replaceState(null, '', '#' + tab); } catch (e) { /* ignore */ }
    render();
    $('main').scrollTop = 0;
    $('.app').classList.remove('scrolled');
  }

  function shiftHistory(days) {
    state.histEnd = addDays(state.histEnd, days);
    state.histSel = addDays(state.histSel, days);
    render(days > 0 ? 'left' : 'right');
  }

  async function loadSample() {
    const t = todayKey();
    const samples = [
      [-1, '08:00', '12:00', 24, 'Cafe shift', 0, 0, ''], [-1, '14:00', '19:00', 28, 'Delivery', 0, 18.5, 'Busy dinner rush'],
      [-2, '09:00', '17:00', 24, 'Cafe shift', 30, 0, 'Trained the new barista'], [-3, '18:00', '23:00', 28, 'Delivery', 0, 12, ''],
      [-5, '10:00', '16:00', 24, 'Cafe shift', 30, 0, '', true], [-6, '07:30', '13:30', 24, 'Cafe shift', 0, 0, 'Opening shift'],
      [-8, '22:00', '04:00', 32, 'Night stock-take', 45, 0, 'Counted the cool room'], [-10, '09:00', '15:00', 24, 'Cafe shift', 30, 0, ''],
      [-12, '12:00', '20:00', 28, 'Delivery', 30, 9, ''], [2, '09:00', '15:00', 24, 'Cafe shift', 30, 0, '']
    ];
    await Store.putJobs(samples.map(([d, s, e, r, title, brk, extras, notes, hol]) => ({
      title: 'Sample · ' + title, date: addDays(t, d), start: s, end: e, rate: r, holiday: hol ? true : null, breakMins: brk, extras, notes
    })));
    await reload();
    render();
    toast('Added 3 sample jobs and 10 shifts. Remove them any time from Settings.');
  }

  /* ---------- Events ---------- */

  // Two-tap confirm for anything that removes data: the first tap arms the button.
  function confirmTap(el, prompt) {
    if (el.classList.contains('armed')) return true;
    disarm();
    el.dataset.label = el.textContent; el.classList.add('armed'); el.textContent = prompt;
    return false;
  }
  function disarm(except) {
    document.querySelectorAll('.armed[data-label]').forEach(b => {
      if (b === except) return;
      b.classList.remove('armed'); b.textContent = b.dataset.label; delete b.dataset.label;
    });
  }

  async function markPaid(shifts) {
    const todo = shifts.filter(j => !j.paid && isPast(j));
    if (!todo.length) return;
    await Store.putJobs(todo.map(j => ({ ...j, paid: true })));
    await reload(); render();
    toast(`Marked ${todo.length} shift${todo.length === 1 ? '' : 's'} as paid`, undoWith(todo));
  }

  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-action]');
    const menu = $('#compose-menu');
    if (!menu.hidden && !e.target.closest('#compose-menu') && !(el && el.dataset.action === 'compose')) menu.hidden = true;
    if (!el || !el.classList.contains('armed')) disarm();
    if (!el) return;
    const a = el.dataset.action;
    switch (a) {
      case 'tab': setTab(el.dataset.tab); break;
      case 'add-shift': menu.hidden = true; openForm({ date: el.dataset.date || (state.tab === 'history' ? state.histSel : todayKey()) }); break;
      case 'cal-day': {
        // A day with shifts opens History on that day; an empty day opens a new shift.
        const k = el.dataset.date;
        if (jobsOn(k).length) {
          state.histMode = 'week'; state.histSel = k;
          if (k > state.histEnd || k < addDays(state.histEnd, -6)) state.histEnd = addDays(k, Math.min(3, Math.max(0, dayNum(todayKey()) - dayNum(k))));
          setTab('history');
        } else openForm({ date: k });
        break;
      }
      case 'edit-shift': openForm({ id: el.dataset.id }); break;
      case 'close-sheet': closeForm(); break;
      case 'period': state.period = el.dataset.period; state.periodOffset = 0; render(); break;
      case 'period-prev': state.periodOffset--; render(); break;
      case 'period-next': state.periodOffset++; render(); break;
      case 'cal-prev': case 'cal-next': {
        const d = parseKey(state.calMonth);
        state.calMonth = keyOf(new Date(d.getFullYear(), d.getMonth() + (a === 'cal-next' ? 1 : -1), 1));
        render(); break;
      }
      case 'cal-today': state.calMonth = firstOfMonth(todayKey()); render(); break;
      case 'hist-day': state.histSel = el.dataset.date; render(); break;
      case 'hist-prev': shiftHistory(-7); break;
      case 'hist-next': shiftHistory(7); break;
      case 'hist-today': state.histEnd = todayKey(); state.histSel = state.histEnd; render(); break;
      case 'delete-shift': {
        const scope = el.dataset.scope;
        if (!confirmTap(el, scope === 'later' ? 'Tap again to delete this and later repeats' : 'Tap again to delete')) break;
        const me = state.jobs.find(j => j.id === form.id);
        const doomed = scope === 'later' ? state.jobs.filter(j => j.seriesId === me.seriesId && j.date >= me.date) : [me];
        await Store.deleteJobs(doomed.map(j => j.id));
        await reload(); closeForm(); render();
        toast(doomed.length > 1 ? `Deleted ${doomed.length} shifts` : 'Shift deleted', undoWith(doomed)); break;
      }
      case 'duplicate-shift': {
        const src = state.jobs.find(j => j.id === form.id);
        let date = todayKey() === src.date ? addDays(src.date, 1) : todayKey();
        openForm({ prefill: { jobId: src.jobId, date, start: src.start, end: src.end, breakMins: src.breakMins || 0, extras: src.extras || 0, notes: src.notes || '' } });
        break;
      }
      case 'compose': {
        const m = $('#compose-menu'); m.hidden = !m.hidden; break;
      }
      case 'new-profile': $('#compose-menu').hidden = true; openJobSheet(); break;
      case 'edit-profile': openJobSheet({ id: el.dataset.id }); break;
      case 'add-shift-for': openForm({ jobId: el.dataset.id }); break;
      case 'delete-profile': {
        if (!confirmTap(el, 'Tap again to delete')) break;
        const id = jobSheet.id, gone = shiftsOf(id), n = gone.length;
        Store.snapshot(`Before deleting the job "${(profileById(id) || {}).name || ''}"`);
        await Store.deleteJobs(gone.map(s => s.id));
        await Store.deleteJobProfile(id);
        await reload(); closeForm(); render();
        toast(n ? `Job and ${n} shift${n === 1 ? '' : 's'} deleted. A restore point was saved in Settings.` : 'Job deleted'); break;
      }
      case 'toggle-jobpick': form.jobOpen = !form.jobOpen; form.newJobOpen = false; renderJobPick(); break;
      case 'pick-job': {
        form.jobId = el.dataset.id || null; form.jobOpen = false;
        $('#f-error').dataset.kind = ''; renderJobPick(); updateForm(); break;
      }
      case 'new-job-inline': form.newJobOpen = true; renderJobPick(); break;
      case 'create-job-inline': await createJobInline(); break;
      case 'toggle-repeat': form.repeatOpen = !form.repeatOpen; renderRepeat(); break;
      case 'repeat-mode':
        form.repeat.mode = el.dataset.mode;
        if (el.dataset.mode !== 'custom') form.repeatOpen = false;
        renderRepeat(); $('#f-error').dataset.kind = ''; updateForm(); break;
      case 'repeat-day': {
        const d = +el.dataset.day, days = form.repeat.days;
        form.repeat.days = days.includes(d) ? days.filter(x => x !== d) : [...days, d];
        renderRepeat(); $('#f-error').dataset.kind = ''; updateForm(); break;
      }
      case 'clock-in':
        menu.hidden = true;
        if (state.active) { setTab('home'); toast('You are already clocked in'); break; }
        openClockPicker(); break;
      case 'clock-start': await clockIn(el.dataset.id || null); break;
      case 'clock-break': {
        const act = state.active, now = new Date().toISOString();
        if (act.breakSince) { act.breaks = [...(act.breaks || []), { start: act.breakSince, end: now }]; act.breakSince = null; }
        else act.breakSince = now;
        await Store.saveActive(act); render();
        toast(act.breakSince ? 'Break started. Break time is not paid.' : 'Break ended'); break;
      }
      case 'clock-out': await clockOut(); break;
      case 'clock-discard': {
        if (!confirmTap(el, 'Tap again to discard')) break;
        state.active = null; await Store.saveActive(null); render(); toast('Clock-in discarded'); break;
      }
      case 'mark-paid': {
        const list = el.dataset.search ? searchResults().shifts
          : jobsBetween(el.dataset.from || null, el.dataset.to || null).filter(j => !state.jobFilter || jobName(j) === state.jobFilter);
        await markPaid(list); break;
      }
      case 'show-upcoming': {
        const t = todayKey(), last = state.jobs.map(j => j.date).sort().pop() || t;
        state.histMode = 'search'; Object.assign(state.search, { mode: 'range', from: t, to: last, text: '', job: state.jobFilter || '' });
        setTab('history'); break;
      }
      case 'backup-later': state.settings.backupNudge = todayKey(); await Store.saveSettings(state.settings); render(); break;
      case 'del-holiday': await Store.deleteHoliday(el.dataset.id); await reload(); render(); toast('Holiday removed'); break;
      case 'load-sample': await loadSample(); break;
      case 'job-filter': state.jobFilter = el.dataset.name || null; render(); $('main').scrollTo({ top: 0, behavior: 'smooth' }); break;
      case 'hist-mode': state.histMode = el.dataset.mode; render(); break;
      case 'search-mode': state.search.mode = el.dataset.mode; render(); break;
      case 'search-preset': {
        const t = todayKey(), mon = mondayOf(t), d = parseKey(t), pp = payPeriodAt(t, 0);
        const ranges = {
          week: [mon, addDays(mon, 6)], lastweek: [addDays(mon, -7), addDays(mon, -1)], pay: [pp.start, pp.end],
          month: [firstOfMonth(t), keyOf(new Date(d.getFullYear(), d.getMonth() + 1, 0))],
          lastmonth: [keyOf(new Date(d.getFullYear(), d.getMonth() - 1, 1)), keyOf(new Date(d.getFullYear(), d.getMonth(), 0))],
          year: [`${d.getFullYear()}-01-01`, `${d.getFullYear()}-12-31`]
        };
        [state.search.from, state.search.to] = ranges[el.dataset.preset];
        render(); break;
      }
      case 'export-csv': case 'export-csv-all': {
        const r = a === 'export-csv' ? searchResults() : null;
        const shifts = r ? r.shifts : [...state.jobs].sort((x, y) => x.date.localeCompare(y.date) || x.start.localeCompare(y.start));
        if (!shifts.length) break;
        const name = r ? `shiftnote-timesheet-${r.from}${r.to !== r.from ? '_to_' + r.to : ''}.csv` : `shiftnote-all-shifts-${todayKey()}.csv`;
        if (await saveFile(name, csvFor(shifts), 'text/csv')) toast(`Exported ${shifts.length} shift${shifts.length === 1 ? '' : 's'}`);
        break;
      }
      case 'hol-year': state.holYear += +el.dataset.step; render(); break;
      case 'hide-holiday': case 'show-holiday': {
        const set = new Set(state.settings.hiddenHolidays || []);
        if (a === 'hide-holiday') set.add(el.dataset.date); else set.delete(el.dataset.date);
        state.settings.hiddenHolidays = [...set];
        await Store.saveSettings(state.settings); render();
        toast(a === 'hide-holiday' ? 'Shifts on this date now pay the normal rate' : 'Shifts on this date now pay the holiday rate'); break;
      }
      case 'clear-samples': {
        Store.snapshot('Before removing sample data');
        await Store.deleteJobs(state.jobs.filter(j => (j.title || '').startsWith('Sample · ')).map(j => j.id));
        for (const p of state.profiles.filter(p => p.name.startsWith('Sample · '))) await Store.deleteJobProfile(p.id);
        await reload(); render(); toast('Sample data removed'); break;
      }
      case 'export': await exportBackup(); break;
      case 'import-merge': case 'import-replace': {
        if (!pendingImport) break;
        if (a === 'import-replace' && !confirmTap(el, 'Tap again to replace everything')) break;
        try {
          const exportedAt = pendingImport.exportedAt;
          const res = await Store.importAll(pendingImport, { mode: a === 'import-merge' ? 'merge' : 'replace' });
          await reload();
          // The file just imported is a backup the user has, so don't nag them to make one.
          if (!state.settings.lastBackupAt && exportedAt) { state.settings.lastBackupAt = exportedAt; await Store.saveSettings(state.settings); }
          closeForm(); render();
          toast(a === 'import-merge' ? `Backup added: ${res.added} new shift${res.added === 1 ? '' : 's'}` : 'Backup imported. Your previous data is saved as a restore point.');
        } catch (err) { toast(err.message || 'That backup could not be imported.'); }
        break;
      }
      case 'restore-snap': {
        if (!confirmTap(el, 'Tap again to restore')) break;
        try {
          await Store.restoreSnapshot(el.dataset.at);
          await reload(); render(); toast('Restored. What was here before is saved as a restore point too.');
        } catch (err) { toast(err.message); }
        break;
      }
      case 'clear-all':
        if (!confirmTap(el, 'Tap again to delete everything')) break;
        await Store.clearAll(); await reload(); render(); toast('All data deleted. You can bring it back from Restore points.'); break;
    }
  });

  document.addEventListener('input', e => {
    if (e.target.id === 's-text') {
      // Search as you type, keeping the cursor in the box.
      state.search.text = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const box = $('#s-text');
      if (box) { box.focus(); try { box.setSelectionRange(pos, pos); } catch (err) { /* ignore */ } }
      return;
    }
    if (!form) return;
    if (e.target.id === 'f-holiday') { form.holidayTouched = true; updateForm(true); return; }
    if (e.target.id === 'f-notes') return;
    if (e.target.closest('#job-form')) {
      const err = $('#f-error'); err.dataset.kind = '';
      if (e.target.id === 'f-date' && e.target.value && form.repeat.mode === 'once') {
        form.repeat.days = [parseKey(e.target.value).getDay()];
        form.repeat.until = addDays(e.target.value, 27);
        if ($('#f-until')) $('#f-until').value = form.repeat.until;
      }
      renderRepeat(); updateForm();
    }
  });

  document.addEventListener('change', async e => {
    const id = e.target.id;
    if (id === 'hist-jump' && e.target.value) {
      state.histEnd = e.target.value; state.histSel = e.target.value; render();
    } else if (id === 's-from' || id === 's-to' || id === 's-day') {
      state.search[id.slice(2)] = e.target.value; render();
    } else if (id === 's-job') {
      state.search.job = e.target.value; render();
    } else if (id === 'region') {
      state.settings.region = e.target.value;
      await Store.saveSettings(state.settings); render();
      toast(e.target.value === 'none' ? 'Only your own holidays count now' : 'Holidays updated for ' + window.PayHolidays.REGIONS[e.target.value]);
    } else if (id === 'currency') {
      state.settings.currency = e.target.value.trim() || '$';
      await Store.saveSettings(state.settings); toast('Currency updated');
    } else if (id === 'pay-type' || id === 'pay-anchor') {
      const type = $('#pay-type').value, anchor = $('#pay-anchor').value || mondayOf(todayKey());
      state.settings.payCycle = { type, anchor };
      await Store.saveSettings(state.settings); render(); toast('Pay cycle updated');
    } else if (id === 'track-paid') {
      state.settings.trackPaid = e.target.checked;
      await Store.saveSettings(state.settings); render();
      toast(e.target.checked ? 'Mark shifts as paid in each shift, or all at once on Home' : 'Payment tracking turned off');
    } else if (id === 'import-file' && e.target.files[0]) {
      try {
        const data = JSON.parse(await e.target.files[0].text());
        openImportSheet(data, Store.inspect(data));
      } catch (err) {
        toast(err.message && err.message.includes('backup') ? err.message : 'That file could not be read as a ShiftNote backup.');
      }
      e.target.value = '';
    }
  });

  document.addEventListener('submit', async e => {
    e.preventDefault();
    if (e.target.id === 'job-form') {
      if (document.activeElement && document.activeElement.id === 'f-newjob') return createJobInline();
      return saveForm();
    }
    if (e.target.id === 'profile-form') return saveJobSheet();
    if (e.target.id === 'hol-form') {
      const date = $('#hol-date').value, err = $('#hol-error');
      if (!date) { err.textContent = 'Pick the date of the holiday.'; err.hidden = false; return; }
      const yearly = $('#hol-yearly').checked;
      if (state.holidays.some(h => h.date === date || (yearly && h.yearly && h.date.slice(5) === date.slice(5)))) {
        err.textContent = 'That date is already in your holidays list.'; err.hidden = false; return;
      }
      await Store.putHoliday({ date, name: $('#hol-name').value.trim() || 'Public holiday', yearly });
      await reload(); render(); toast('Holiday added. Shifts on this date now pay the holiday rate.');
    }
  });

  // Another tab or window of the app changed the data: show the latest.
  window.addEventListener('storage', async e => {
    if (!e.key || !Store.ownsKey(e.key)) return;
    await reload();
    if (!form && !jobSheet) render();
  });

  Store.onWriteError(() => {
    state.storageOk = false;
    toast('Could not save on this device. Storage may be full. Export a backup from Settings.');
  });

  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) closeForm(); });

  // Swipe the 7-day strip left or right to move a week.
  let touchX = null, touchY = null;
  document.addEventListener('touchstart', e => {
    if (!e.target.closest('#strip')) return;
    touchX = e.touches[0].clientX; touchY = e.touches[0].clientY;
  }, { passive: true });
  document.addEventListener('touchend', e => {
    if (touchX == null) return;
    const dx = e.changedTouches[0].clientX - touchX, dy = e.changedTouches[0].clientY - touchY;
    touchX = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) shiftHistory(dx < 0 ? 7 : -7);
  }, { passive: true });
  // Mouse drag for desktop.
  let dragX = null;
  document.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.target.closest('#strip')) dragX = e.clientX; });
  document.addEventListener('pointerup', e => {
    if (dragX == null) return;
    const dx = e.clientX - dragX; dragX = null;
    if (Math.abs(dx) > 60) { shiftHistory(dx < 0 ? 7 : -7); e.preventDefault(); }
  });

  const ICON = {
    left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>',
    cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    filter: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
  };

  // Show a hairline under the top bar once the content scrolls, like a native app.
  // Like the Notion app: once the big page title scrolls away, its name appears small in the top bar.
  $('main').addEventListener('scroll', e => $('.app').classList.toggle('scrolled', e.target.scrollTop > 44), { passive: true });

  // Drag a sheet down by its top edge to close it.
  (function sheetDrag() {
    let y0 = null, dy = 0, sheet = null;
    document.addEventListener('pointerdown', e => {
      if (!e.target.closest('.grabber, .sheet-head') || e.target.closest('button')) return;
      sheet = $('.sheet'); y0 = e.clientY; dy = 0; sheet.style.transition = 'none';
    });
    document.addEventListener('pointermove', e => {
      if (y0 == null) return;
      dy = Math.max(0, e.clientY - y0);
      sheet.style.transform = `translateY(${dy}px)`;
    });
    const end = () => {
      if (y0 == null) return;
      sheet.style.transition = 'transform .2s ease';
      if (dy > 90) { sheet.style.transform = 'translateY(100%)'; setTimeout(() => { closeForm(); sheet.style.transform = ''; sheet.style.transition = ''; }, 180); }
      else sheet.style.transform = '';
      y0 = null;
    };
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
  })();

  /* ---------- Start ---------- */

  (async function start() {
    await reload();
    const h = (location.hash || '').slice(1);
    if (['home', 'history', 'jobs', 'settings'].includes(h)) state.tab = h;
    render();
    const action = new URLSearchParams(location.search).get('action');
    // Home-screen shortcuts
    if (action === 'add-shift') openForm({});
    if (action === 'clock' && !state.active && state.profiles.length) openClockPicker();
    // Protect the data: ask the browser to keep it, and keep a daily restore point.
    if (Store.dailySnapshot()) state.snapshots = await Store.listSnapshots();
    // (Only once there is something to keep: some browsers ask the user first.)
    state.persisted = state.jobs.length ? await Store.persist() : await Store.persisted();
    if (state.tab === 'settings') render();
  })();

  // Exposed for tests in the browser console.
  window.PayrateDebug = { span, findOverlap, pay, isHoliday, multiplier, workedMins, totals, state };
})();
