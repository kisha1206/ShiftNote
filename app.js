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
    payments: [], snapshots: [], persisted: null, storageOk: true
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
  /* Pay types. A shift saves the pay type and rate its job had when it was logged, so changing a job
     later doesn't change what past shifts paid. Shifts from before pay types existed are hourly.
       hourly: rate per hour, with penalty rates and optional overtime
       shift:  a flat amount per shift (or per day), with penalty rates
       unit:   an amount per unit of work, e.g. per delivery or per bin
       fixed:  a fixed amount per week, fortnight, month or year, earned by logging attendance */
  const PAY_TYPES = { hourly: 'Hourly', shift: 'Per shift', unit: 'Per unit', fixed: 'Fixed income' };
  const FIXED_PER = { week: 'week', fortnight: 'fortnight', month: 'month', year: 'year' };
  const STATUSES = { worked: 'Worked', leave: 'Paid leave', sick: 'Sick leave', unpaid: 'Unpaid leave' };
  const payTypeOf = j => PAY_TYPES[j.payType] ? j.payType : 'hourly';
  const statusOf = j => STATUSES[j.status] ? j.status : 'worked';
  const isAbsence = j => statusOf(j) !== 'worked';
  const isPaidDay = j => statusOf(j) !== 'unpaid';
  const workDaysOf = prof => prof && Array.isArray(prof.workDays) && prof.workDays.length ? prof.workDays : [1, 2, 3, 4, 5];
  const unitNameOf = j => ((profileOf(j) || {}).unitName || '').trim() || 'unit';
  // delivery -> deliveries, box -> boxes, bin -> bins
  const plural = w => /[^aeiou]y$/i.test(w) ? w.slice(0, -1) + 'ies' : /(s|x|z|ch|sh)$/i.test(w) ? w + 'es' : w + 's';
  const unitsText = j => { const n = unitsOf(j), w = unitNameOf(j); return `${n} ${n === 1 ? w : plural(w)}`; };
  const perOf = j => FIXED_PER[j.per] ? j.per : (FIXED_PER[(profileOf(j) || {}).fixedPer] || 'week');
  function rateUnit(j) {
    const t = payTypeOf(j);
    return t === 'hourly' ? '/h' : t === 'shift' ? '/shift' : t === 'unit' ? '/' + unitNameOf(j) : '/' + perOf(j);
  }

  function multiplier(job) {
    const t = payTypeOf(job);
    if (t === 'unit' || t === 'fixed' || isAbsence(job)) return 1;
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
  // Daily overtime for hourly jobs: hours past "after" in one shift are paid at "mult" (or the penalty rate if higher).
  function overtimeOf(job) {
    const o = (profileOf(job) || {}).overtime;
    return o && o.after > 0 && o.mult > 1 ? o : null;
  }
  const fmtMult = m => '×' + (Math.round(m * 100) / 100);
  const breakOf = j => Math.max(0, Math.round(+j.breakMins || 0));
  const extrasOf = j => Math.max(0, +j.extras || 0);
  const unitsOf = j => Math.max(0, +j.units || 0);
  // Worked minutes: the time between start and end, less any unpaid break. Leave days are not worked time.
  const workedMins = j => isAbsence(j) ? 0 : Math.max(0, span(j).mins - breakOf(j));

  /* Fixed income: the amount for a period is shared by the days logged in it.
     A full period of attendance earns exactly the amount; fewer days earn their share
     (amount ÷ the job's working days in that period); extra days never earn more than the amount.
     Paid and sick leave count as days; unpaid leave doesn't. */
  function fixedPeriod(j) {
    const per = perOf(j), k = j.date;
    if (per === 'week') { const s = mondayOf(k); return { per, start: s, end: addDays(s, 6) }; }
    if (per === 'fortnight') {
      const pc = state.settings.payCycle || {};
      const anchor = pc.type === 'fortnightly' && /^\d{4}-\d{2}-\d{2}$/.test(pc.anchor || '') ? pc.anchor : '2024-01-01';
      const start = addDays(anchor, Math.floor((dayNum(k) - dayNum(anchor)) / 14) * 14);
      return { per, start, end: addDays(start, 13) };
    }
    if (per === 'month') { const d = parseKey(k); return { per, start: firstOfMonth(k), end: keyOf(new Date(d.getFullYear(), d.getMonth() + 1, 0)) }; }
    return { per, start: k.slice(0, 4) + '-01-01', end: k.slice(0, 4) + '-12-31' };
  }
  function workDaysBetween(prof, a, b) {
    const days = workDaysOf(prof);
    let n = 0;
    for (let k = a; k <= b; k = addDays(k, 1)) if (days.includes(parseKey(k).getDay())) n++;
    return n;
  }
  let allShifts = [];               // every shift, even while Home is narrowed to one job
  const fixedCache = new Map();     // job + period -> { expected, dates }, cleared on reload
  // list: work out the share against this list instead (used to preview unsaved changes).
  function fixedShare(j, list) {
    const per = fixedPeriod(j), key = `${j.jobId}|${per.per}|${per.start}`;
    let info = list ? null : fixedCache.get(key);
    if (!info) {
      const dates = new Map();
      for (const s of (list || allShifts)) {
        if (s.jobId === j.jobId && payTypeOf(s) === 'fixed' && perOf(s) === per.per && isPaidDay(s) && s.date >= per.start && s.date <= per.end) dates.set(s.date, (dates.get(s.date) || 0) + 1);
      }
      info = { expected: workDaysBetween(profileOf(j), per.start, per.end), dates };
      if (!list) fixedCache.set(key, info);
    }
    const days = Math.max(info.expected, info.dates.size, 1);
    const amount = isPaidDay(j) ? rateOf(j) / days / (info.dates.get(j.date) || 1) : 0;
    return { amount, days, logged: info.dates.size, expected: info.expected, period: per };
  }

  // What one shift pays: base pay, the extra from penalty rates and overtime, and tips/allowances.
  function parts(j, list) {
    const t = payTypeOf(j), rate = rateOf(j), tips = extrasOf(j);
    let base = 0, extra = 0;
    if (t === 'fixed') base = fixedShare(j, list).amount;
    else if (t === 'unit') base = unitsOf(j) * rate;
    else if (!isAbsence(j)) {
      const m = multiplier(j);
      if (t === 'shift') { base = rate; extra = rate * (m - 1); }
      else {
        const hrs = workedMins(j) / 60, ot = overtimeOf(j);
        base = hrs * rate; extra = base * (m - 1);
        if (ot && hrs > ot.after) extra += (hrs - ot.after) * rate * (Math.max(m, ot.mult) - m);
      }
    }
    return { base, extra, tips, total: base + extra + tips };
  }
  const pay = job => parts(job).total;
  const isPast = j => j.date < todayKey() || (j.date === todayKey() && j.start <= nowHM());

  // Leave days have no working hours, so they never clash.
  function findOverlap(candidate, ignoreId) {
    if (isAbsence(candidate)) return null;
    const c = span(candidate);
    return allShifts.find(j => {
      if (j.id === ignoreId || isAbsence(j)) return false;
      if (Math.abs(dayNum(j.date) - dayNum(candidate.date)) > 1) return false;
      const o = span(j);
      return c.s < o.e && o.s < c.e;
    });
  }

  function totals(jobs) {
    let mins = 0, total = 0, extra = 0, tips = 0, unpaid = 0, unpaidCount = 0;
    for (const j of jobs) {
      const pt = parts(j), p = pt.total;
      mins += workedMins(j); total += p;
      extra += pt.extra;
      tips += pt.tips;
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
      for (const j of jobs) { const pt = parts(j); base += pt.base; extra += pt.extra; tips += pt.tips; }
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
        <span class="mr-main"><span>${esc(p.name)}</span>${p.rate ? `<small>${esc(jobRateText(p))}</small>` : ''}</span>${ICON.right}</button>`).join('')}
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
    let out = moveNoticeHTML();
    // One-time note for people who started using the app while it was called ShiftNote.
    if (state.settings.renameSeen === false) {
      out += `<div class="notice"><div><b>ShiftNote is now Tallyshift</b><span>Same app, new name. Your shifts, jobs and settings are all here, and there's nothing you need to do.</span></div>
        <button class="btn small" data-action="rename-seen">Got it</button></div>`;
    }
    if (!state.storageOk) {
      out += `<div class="notice danger-notice" role="alert"><div><b>Changes are not being saved on this device.</b>
        <span>The browser's storage is full or blocked. Export a backup now so nothing is lost.</span></div>
        <button class="btn small" data-action="export">Export backup</button></div>`;
    }
    const sync = Sync ? Sync.status() : {};
    if (sync.provider && sync.needsAction && state.settings.syncNudge !== todayKey()) {
      out += `<div class="notice"><div><b>Automatic backup is paused</b><span>${esc(sync.error || 'Tap to carry on backing up.')}</span></div>
        <div class="line"><button class="btn small primary" data-action="sync-now">Back up now</button><button class="btn small" data-action="sync-later">Later</button></div></div>`;
    }
    const last = Math.max(state.settings.lastBackupAt ? Date.parse(state.settings.lastBackupAt) : 0, sync.lastSyncAt ? Date.parse(sync.lastSyncAt) : 0);
    const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
    if (all.length >= 5 && (days === null || days >= 30) && state.settings.backupNudge !== todayKey()) {
      out += `<div class="notice"><div><b>${days === null ? 'You have never backed up your shifts' : `Last backup was ${days} days ago`}</b>
        <span>Your shifts are saved on this device only. Keep a backup file somewhere safe in case the phone is lost or the browser is reset.</span></div>
        <div class="line"><button class="btn small primary" data-action="export">Back up now</button><button class="btn small" data-action="backup-later">Later</button></div></div>`;
    }
    return out;
  }

  // Estimated tax, take-home and employer super for a period's pay.
  function deductionsHTML(t) {
    if (Pro && !Pro.has('tax')) return '';
    const tax = +state.settings.taxRate || 0, sup = +state.settings.superRate || 0;
    if (!(tax > 0) && !(sup > 0) || !t.total) return '';
    const taxAmt = t.total * tax / 100, superAmt = (t.total - t.tips) * sup / 100;
    return `<div class="payout-extra">
      ${tax > 0 ? `<div><span>Take-home (est.)</span><b>${esc(money(t.total - taxAmt))}</b></div><div><span>Tax at ${tax}%</span><span>${esc(money(taxAmt))}</span></div>` : ''}
      ${sup > 0 ? `<div><span>Employer super at ${sup}%</span><span>${esc(money(superAmt))}</span></div>` : ''}
    </div>`;
  }

  // Fixed-income jobs: how much of this period's attendance is logged, and a one-tap "Worked today".
  function attendanceHTML() {
    const t = todayKey();
    const jobs = state.profiles.filter(p => p.payType === 'fixed' && p.rate > 0 && (!state.jobFilter || p.name === state.jobFilter));
    if (!jobs.length) return '';
    return jobs.map(p => {
      const probe = { jobId: p.id, date: t, payType: 'fixed', per: p.fixedPer, rate: p.rate };
      const sh = fixedShare(probe), per = sh.period;
      const inPeriod = allShifts.filter(j => j.jobId === p.id && payTypeOf(j) === 'fixed' && j.date >= per.start && j.date <= per.end);
      const earned = inPeriod.reduce((a, j) => a + parts(j).base, 0);
      const today = inPeriod.find(j => j.date === t);
      const workday = workDaysOf(p).includes(parseKey(t).getDay());
      const pct = Math.min(100, sh.expected ? sh.logged / sh.expected * 100 : 0);
      return `<div class="card stack attend-card">
        <div class="line between wrap"><h2>${esc(p.name)} · attendance this ${per.per}</h2><span class="muted small-text">${esc(fmtRange(per.start, per.end))}</span></div>
        <div class="attend-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${sh.expected}" aria-valuenow="${sh.logged}"><i style="width:${pct}%"></i></div>
        <div class="line between wrap small-text"><span><b>${sh.logged}</b> of ${sh.expected} working days · ${esc(money(earned))} of ${esc(money(p.rate))}</span>
          ${today ? `<span class="badge ${statusOf(today) === 'unpaid' ? 'unpaid' : 'paid'}">Today: ${STATUSES[statusOf(today)]}</span>`
            : `<span class="line">${workday ? `<button class="btn small primary" data-action="attend-today" data-id="${esc(p.id)}">Worked today</button>` : ''}
               <button class="btn small" data-action="add-shift-for" data-id="${esc(p.id)}">Log a day</button></span>`}</div>
      </div>`;
    }).join('');
  }

  async function attendToday(id) {
    const p = profileById(id), t = todayKey();
    const entry = { jobId: p.id, title: p.name, rate: p.rate, payType: 'fixed', per: FIXED_PER[p.fixedPer] ? p.fixedPer : 'week',
      status: 'worked', date: t, start: p.defaultStart || '09:00', end: p.defaultEnd || '17:00', holiday: null };
    if (findOverlap(entry)) return openForm({ jobId: id, date: t });
    const [saved] = await Store.putJobs([entry]);
    await reload(); render();
    toast(`Attendance logged for ${p.name} · ${money(pay(saved))}`, undoDelete([saved]));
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
      ${attendanceHTML()}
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
        ${deductionsHTML(t)}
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
        <span>Add the jobs you work, paid by the hour, per shift, per delivery or a fixed amount like $500 a week. Then log each shift or day of attendance. Everything is saved on this device only.</span>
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
      <button data-action="hist-mode" data-mode="payments" aria-pressed="${state.histMode === 'payments'}">Payments</button>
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
      .filter(j => !text || jobName(j).toLowerCase().includes(text) || (j.notes || '').toLowerCase().includes(text) ||
        (payTypeOf(j) === 'fixed' && STATUSES[statusOf(j)].toLowerCase().includes(text)))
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
          <div class="field col-12 col-sm-7 col-md-5"><label for="s-text">Search notes, jobs and leave</label>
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
        <button class="btn small" data-action="print-timesheet">Print or save as PDF</button>
        ${state.settings.trackPaid && t.unpaidCount ? `<button class="btn small" data-action="mark-paid" data-search="1">Mark ${t.unpaidCount} as paid</button>` : ''}
      </div>` : ''}`}
      ${results}`;
  }

  function renderHistory(dir) {
    if (state.histMode === 'search') return renderSearch();
    if (state.histMode === 'payments') return renderPayments();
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
    const type = payTypeOf(j), m = multiplier(j), brk = breakOf(j), ex = extrasOf(j), st = statusOf(j);
    const tags = [];
    if (type === 'fixed' && st !== 'worked') tags.push(`<span class="badge ${st === 'unpaid' ? 'unpaid' : 'leave'}">${STATUSES[st]}</span>`);
    else if (m !== 1) tags.push(`<span class="badge">${isHoliday(j) ? 'Holiday' : esc(multLabel(j))} ${fmtMult(m)}</span>`);
    if (state.settings.trackPaid && j.paid) tags.push('<span class="badge paid">Paid</span>');
    const rate = rateOf(j);
    const times = `${esc(fmtTime(j.start))} – ${esc(fmtTime(j.end))}${toMin(j.end) <= toMin(j.start) ? ' (ends next day)' : ''} · ${fmtHours(workedMins(j))}`;
    const detail = [
      type === 'fixed' && st !== 'worked' ? (st === 'unpaid' ? 'No pay for this day' : 'Paid day off') : times,
      brk && st === 'worked' ? `${brk} min break` : '',
      type === 'unit' ? esc(unitsText(j)) : '',
      ex ? `+${esc(money(ex))} ${type === 'fixed' ? 'bonus' : 'tips'}` : '',
      j.seriesId ? 'Repeats' : ''
    ].filter(Boolean).join(' · ');
    return `<button class="job" data-action="edit-shift" data-id="${esc(j.id)}">
      <span class="t">${opts.date ? `<span class="jd">${esc(fmtDay(j.date))} · </span>` : ''}${esc(j.title || 'Job')}${tags.join('')}</span>
      <span class="p">${esc(money(pay(j)))}</span>
      <span class="d">${detail}</span>
      <span class="r">${rate ? esc(money(rate) + rateUnit(j)) : 'No pay rate'}</span>
      ${j.notes ? `<span class="n">${esc(j.notes)}</span>` : ''}
    </button>`;
  }

  /* ---------- Payments received ---------- */

  // Opens "Record payment" for the unpaid shifts in a list: compare what arrived with what was expected.
  let paySheet = null; // { shifts }
  function openPaymentSheet(shifts) {
    const todo = shifts.filter(j => !j.paid && isPast(j)).sort((a, b) => a.date.localeCompare(b.date));
    if (!todo.length) return toast('Nothing to mark as paid here');
    const expected = Math.round(totals(todo).total * 100) / 100;
    const names = [...new Set(todo.map(jobName))];
    form = null; jobSheet = null; paySheet = { shifts: todo, expected };
    $('#sheet-body').innerHTML = `
      <div class="grabber"></div>
      <div class="sheet-head">
        <button type="button" class="text-btn" data-action="close-sheet">Cancel</button>
        <span id="sheet-title">Record payment</span>
        <button type="submit" form="pay-form" class="text-btn strong">Save</button>
      </div>
      <form id="pay-form" class="page-form" novalidate>
        <div class="day-jobs"><span class="eyebrow">Paying for</span>
          <div><span>${todo.length} ${todo.length === 1 ? 'shift' : 'shifts or days'} · ${esc(names.join(', '))}</span><span></span></div>
          <div><span>${esc(fmtRange(todo[0].date, todo[todo.length - 1].date))}</span><span></span></div>
          <div><span>Expected</span><span><b>${esc(money(expected))}</b></span></div>
        </div>
        <div class="props">
          <label class="prop" for="pm-amount"><span class="prop-k">${PROP_ICON.tips}Amount received</span>
            <span class="prop-v money"><span>${esc(state.settings.currency)}</span><input type="number" id="pm-amount" inputmode="decimal" min="0" step="0.01" value="${expected.toFixed(2)}"></span></label>
          <label class="prop" for="pm-date"><span class="prop-k">${PROP_ICON.date}Date received</span>
            <span class="prop-v"><input type="date" id="pm-date" value="${todayKey()}"></span></label>
        </div>
        <label class="notes-wrap" for="pm-note"><span class="prop-k">${PROP_ICON.notes}Note</span>
          <textarea id="pm-note" rows="2" maxlength="500" placeholder="e.g. Payslip #42, paid into savings"></textarea></label>
        <p class="muted small-text" style="margin:0" id="pm-diff"></p>
        <p class="muted small-text" style="margin:0">Enter the amount that actually arrived (before or after tax, whichever you compare against). Tallyshift shows any difference so you can follow up an underpayment.</p>
        <div class="error" id="pm-error" hidden></div>
        <button type="submit" class="btn primary block">Mark ${todo.length} as paid</button>
      </form>`;
    $('#sheet').hidden = false;
    updatePaymentSheet();
  }

  function updatePaymentSheet() {
    if (!paySheet || !$('#pay-form')) return;
    const got = parseFloat($('#pm-amount').value) || 0, diff = Math.round((got - paySheet.expected) * 100) / 100;
    $('#pm-diff').innerHTML = !diff ? 'Matches what you expected.'
      : diff < 0 ? `<b class="neg">${esc(money(-diff))} less</b> than expected.` : `<b class="pos">${esc(money(diff))} more</b> than expected.`;
  }

  async function savePayment() {
    const amount = parseFloat($('#pm-amount').value), date = $('#pm-date').value, err = $('#pm-error');
    if (!(amount >= 0)) { err.textContent = 'Enter the amount you received.'; err.hidden = false; return; }
    if (!date) { err.textContent = 'Pick the date you were paid.'; err.hidden = false; return; }
    const { shifts, expected } = paySheet;
    const payment = await Store.putPayment({
      date, amount: Math.round(amount * 100) / 100, expected, shiftIds: shifts.map(j => j.id),
      jobNames: [...new Set(shifts.map(jobName))], from: shifts[0].date, to: shifts[shifts.length - 1].date,
      note: $('#pm-note').value.trim()
    });
    await Store.putJobs(shifts.map(j => ({ ...j, paid: true, paymentId: payment.id })));
    await reload(); closeForm(); render();
    toast(`Payment of ${money(payment.amount)} recorded`, {
      label: 'Undo',
      run: async () => { await Store.deletePayment(payment.id); await Store.putJobs(shifts); await reload(); render(); toast('Payment removed'); }
    });
  }

  async function deletePayment(id) {
    const pm = state.payments.find(p => p.id === id);
    if (!pm) return;
    const linked = allShifts.filter(j => j.paymentId === id);
    await Store.putJobs(linked.map(j => ({ ...j, paid: false, paymentId: undefined })));
    await Store.deletePayment(id);
    await reload(); render();
    toast(`Payment removed. ${linked.length} shift${linked.length === 1 ? ' is' : 's are'} unpaid again.`, {
      label: 'Undo',
      run: async () => { await Store.putPayment(pm); await Store.putJobs(linked); await reload(); render(); toast('Restored'); }
    });
  }

  function renderPayments() {
    const list = [...state.payments].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
    const got = list.reduce((a, p) => a + (+p.amount || 0), 0), exp = list.reduce((a, p) => a + (+p.expected || 0), 0);
    const diff = Math.round((got - exp) * 100) / 100;
    const owed = totals(allShifts.filter(j => !j.paid && isPast(j)));
    const rows = list.map(p => {
      const d = Math.round(((+p.amount || 0) - (+p.expected || 0)) * 100) / 100;
      return `<div class="col-12 col-md-6"><div class="pay-row">
        <div class="pay-main"><b>${esc(money(+p.amount || 0))}</b>
          <small>${esc(fmtDay(p.date))} · ${esc((p.jobNames || []).join(', '))}${p.from ? ` · for ${esc(p.from === p.to ? fmtShort(p.from) : fmtRange(p.from, p.to))}` : ''}</small>
          ${p.note ? `<small>${esc(p.note)}</small>` : ''}</div>
        <div class="pay-side">${d ? `<span class="badge ${d < 0 ? 'unpaid' : 'paid'}">${d < 0 ? '−' : '+'}${esc(money(Math.abs(d)))}</span>` : '<span class="badge paid">Matches</span>'}
          <small class="muted">expected ${esc(money(+p.expected || 0))}</small>
          <button class="btn small" data-action="del-payment" data-id="${esc(p.id)}">Remove</button></div>
      </div></div>`;
    }).join('');
    $('#view-history').innerHTML = `
      <div class="week-head"><h1>History</h1>${histModeSeg()}</div>
      ${state.settings.trackPaid ? '' : `<div class="notice"><div><b>Payment tracking is off</b><span>Turn on "Track which shifts have been paid" in Settings to mark shifts as paid and record what you received.</span></div>
        <button class="btn small" data-action="tab" data-tab="settings">Open Settings</button></div>`}
      <div class="summary-row">
        <div class="stat"><b>${esc(money(got))}</b><span>Received</span></div>
        <div class="stat"><b class="${diff < 0 ? 'neg' : ''}">${diff ? (diff < 0 ? '−' : '+') + esc(money(Math.abs(diff))) : esc(money(0))}</b><span>vs expected</span></div>
        <div class="stat"><b>${esc(money(owed.total))}</b><span>Not paid yet · ${owed.count}</span></div>
      </div>
      ${state.settings.trackPaid && owed.count ? `<button class="btn primary" data-action="mark-paid" style="align-self:flex-start">Record a payment</button>` : ''}
      ${list.length ? `<div class="row g-2">${rows}</div>` : `<div class="empty-state"><strong>No payments recorded yet</strong>
        <span>When your pay arrives, tap "Mark as paid" on Home or here, and enter the amount you received.</span></div>`}`;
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
    const head = ['Date', 'Day', 'Job', 'Pay type', 'Attendance', 'Start', 'End', 'Unpaid break (min)', 'Hours', 'Units', 'Rate', 'Rate type', 'Multiplier',
      'Tips, bonus and allowances', 'Pay', ...(state.settings.trackPaid ? ['Paid'] : []), 'Notes'];
    const rows = shifts.map(j => {
      const type = payTypeOf(j);
      return [
        j.date, parseKey(j.date).toLocaleDateString('en', { weekday: 'short' }), txt(jobName(j)), PAY_TYPES[type], type === 'fixed' ? STATUSES[statusOf(j)] : '',
        j.start, j.end, breakOf(j), n2(workedMins(j) / 60), type === 'unit' ? unitsOf(j) : '', n2(rateOf(j)) + rateUnit(j),
        type === 'unit' || type === 'fixed' ? '' : isHoliday(j) ? 'Public holiday' : (multLabel(j) || 'Ordinary'), multiplier(j),
        n2(extrasOf(j)), n2(pay(j)), ...(state.settings.trackPaid ? [j.paid ? 'Yes' : 'No'] : []), txt(j.notes)
      ];
    });
    const t = totals(shifts);
    rows.push([]);
    rows.push(['Total', '', '', '', '', '', '', '', n2(t.mins / 60), '', '', '', '', n2(t.tips), n2(t.total)]);
    return '﻿' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n');
  }

  // A printable timesheet (the browser's print dialog can save it as a PDF).
  function printTimesheet(shifts, from, to) {
    const n2 = n => (Math.round(n * 100) / 100).toFixed(2);
    const t = totals(shifts);
    const jobsIn = [...new Set(shifts.map(jobName))];
    const range = from && to ? fmtRange(from, to) : '';
    const rows = shifts.map(j => {
      const type = payTypeOf(j), abs = isAbsence(j);
      const when = type === 'fixed' && abs ? STATUSES[statusOf(j)] : `${fmtTime(j.start)} – ${fmtTime(j.end)}`;
      const qty = type === 'unit' ? unitsText(j) : abs ? '' : fmtHours(workedMins(j));
      return `<tr><td>${esc(parseKey(j.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))}</td>
        <td>${esc(jobName(j))}</td><td>${esc(when)}</td><td class="n">${breakOf(j) ? breakOf(j) + ' min' : ''}</td><td class="n">${esc(qty)}</td>
        <td class="n">${esc(money(rateOf(j)))}${esc(rateUnit(j))}${multiplier(j) !== 1 ? ' ×' + multiplier(j) : ''}</td>
        <td class="n">${esc(money(pay(j)))}</td><td class="notes">${esc(j.notes || '')}</td></tr>`;
    }).join('');
    let root = $('#print-root');
    if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
    root.innerHTML = `<h1>Timesheet</h1>
      <p class="meta">${range ? esc(range) + ' · ' : ''}${esc(jobsIn.join(', '))}</p>
      <table><thead><tr><th>Date</th><th>Job</th><th>Time</th><th class="n">Break</th><th class="n">Hours</th><th class="n">Rate</th><th class="n">Pay</th><th>Notes</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td colspan="4">Total · ${t.count} shift${t.count === 1 ? '' : 's'}</td><td class="n">${fmtHours(t.mins)}</td><td></td><td class="n">${esc(money(t.total))}</td><td>${t.tips > 0 ? 'Includes ' + esc(money(t.tips)) + ' tips and allowances' : ''}</td></tr></tfoot></table>
      ${t.extra > 0.004 ? `<p class="meta">Penalty rates and public holidays added ${esc(money(t.extra))}. Hours total ${n2(t.mins / 60)}.</p>` : `<p class="meta">Hours total ${n2(t.mins / 60)}.</p>`}
      <div class="sign"><div>Employee signature</div><div>Supervisor signature</div><div>Date</div></div>
      <p class="foot">Made with Tallyshift on ${esc(new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }))}. Pay is before tax.</p>`;
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { window.print(); setTimeout(done, 1000); }, 50);
  }

  async function exportBackup() {
    const data = await Store.exportAll();
    const ok = await saveFile(`tallyshift-backup-${todayKey()}.json`, JSON.stringify(data, null, 2), 'application/json');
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
      ${proCardHTML()}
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
        <div class="grid-2">
          <div class="field"><label for="tax-rate">Estimated tax (%)</label>
            <input type="number" id="tax-rate" inputmode="decimal" min="0" max="60" step="0.5" placeholder="0" value="${+state.settings.taxRate || ''}"></div>
          <div class="field"><label for="super-rate">Super (%)</label>
            <input type="number" id="super-rate" inputmode="decimal" min="0" max="30" step="0.5" placeholder="0" value="${+state.settings.superRate || ''}"></div>
        </div>
        <p class="muted small-text" style="margin:0">Pay is shown before tax. Add your usual tax rate to also see an estimated take-home amount (check a payslip: tax ÷ gross pay). Super is paid by your employer on top of your pay; 12% is the Australian minimum from July 2025.</p>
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

      <div class="col-12"><div class="card stack" id="sync-card">${syncCardHTML()}</div></div>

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
      ${helpHTML()}
      <p class="muted small-text app-version">Tallyshift ${esc(CONFIG.version || '')} (formerly ShiftNote) · works offline · ${Sync && Sync.status().provider ? 'a copy of your data is backed up to ' + esc(Sync.status().label) : 'your data never leaves this device unless you export it or turn on automatic backup'}</p>`;
    if (Sync) Sync.prepare();
  }

  /* ---------- Tallyshift Pro (licence.js) ---------- */

  const CONFIG = window.TallyshiftConfig || {};

  const Pro = window.TallyshiftPro || null;

  // Opens the Pro sheet when a feature needs Pro. Returns true when the action should stop.
  function needPro(feature) {
    if (!Pro || Pro.has(feature)) return false;
    if (feature === 'jobs' && state.profiles.length < Pro.freeJobs()) return false;
    openProSheet(feature);
    return true;
  }

  function proFeatureList() {
    return `<ul class="pro-list">${Object.values(Pro.FEATURES).map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
  }

  // opts.bought: the buyer has just come back from Polar's checkout.
  function openProSheet(feature, prefillKey, opts = {}) {
    if (!Pro) return;
    $('#compose-menu').hidden = true;
    form = null; jobSheet = null; paySheet = null;
    const s = Pro.status(), why = feature && Pro.FEATURES[feature];
    const portal = /^https:\/\//.test(Pro.config.portalUrl || '') ? Pro.config.portalUrl : '';
    $('#sheet-body').innerHTML = `
      <div class="grabber"></div>
      <div class="sheet-head">
        <button type="button" class="text-btn" data-action="close-sheet">Close</button>
        <span id="sheet-title">Tallyshift Pro</span><span></span>
      </div>
      <div class="stack">
        ${why ? `<p class="small-text" style="margin:0"><b>${esc(why)}</b> is part of Tallyshift Pro.</p>` : ''}
        ${opts.bought ? `<div class="pro-box" id="pro-thanks">
          <p class="small-text" style="margin:0"><b>Thank you for buying Tallyshift Pro!</b> Your licence key is in ${portal ? 'your Polar customer portal' : 'the email from Polar'}. Copy it, then paste it below to turn on Pro.</p>
          ${portal ? `<a class="btn primary block" href="${esc(portal)}" target="_blank" rel="noopener">Get my licence key</a>` : ''}
        </div>` : `<div class="pro-box">
          <div class="pro-price"><b>${esc(s.price || 'Pro')}</b><span>one payment · no subscription · up to ${esc(String(Pro.config.devices))} devices</span></div>
          ${proFeatureList()}
          <a class="btn primary block" href="${esc(Pro.buyUrl())}" target="_blank" rel="noopener" data-action="pro-buy">Buy Tallyshift Pro</a>
        </div>`}
        ${opts.bought ? '' : `<p class="muted small-text" style="margin:0">Logging shifts, pay rates, penalty rates, holidays, history and backups stay free, with no limit on shifts. Your data always stays yours, Pro or not.</p>`}
        <form id="pro-key-form" class="stack" style="gap:8px">
          <label for="pro-key" class="small-text" style="font-weight:600">${opts.bought ? 'Your licence key' : 'Already bought it? Enter your licence key'}</label>
          <div class="line wrap">
            <input type="text" id="pro-key" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" value="${esc(prefillKey || '')}" style="flex:1 1 240px">
            <button class="btn small primary" type="submit" id="pro-activate">Activate</button>
          </div>
          <div class="error" id="pro-error" hidden></div>
          ${portal && !opts.bought ? `<p class="muted small-text" style="margin:0">Can't find it? <a href="${esc(portal)}" target="_blank" rel="noopener">Look up your key in Polar's customer portal</a> with the email you paid with.</p>` : ''}
        </form>
      </div>`;
    $('#sheet').hidden = false;
  }

  function proCardHTML() {
    if (!Pro || !Pro.status().selling) return '';
    const s = Pro.status();
    let body;
    if (s.founder && !s.key) body = `<p class="small-text" style="margin:0"><b>Founding user: all Pro features are yours, free.</b> Thank you for using Tallyshift from the start.</p>`;
    else if (s.pro) {
      body = `<p class="small-text" style="margin:0"><b>Pro is active on this device.</b>${s.email ? ` Bought by ${esc(s.email)}.` : ''} Key ${esc(s.key)}.</p>
        <div class="line wrap">
          <button class="btn small" data-action="pro-check">Check licence</button>
          <button class="btn small" data-action="pro-remove">Remove from this device</button>
        </div>
        <p class="muted small-text" style="margin:0">Moving to a new phone? Remove Pro here first to free a device, then enter the same key there.</p>`;
    } else {
      body = `${s.problem ? `<div class="notice danger-notice"><div><b>Pro is off</b><span>${esc(s.problem)}</span></div></div>` : ''}
        <p class="small-text" style="margin:0">Unlock more jobs, automatic backup, timesheet export, payments tracking and take-home estimates${s.price ? ` for ${esc(s.price)}, once` : ''}.</p>
        <div class="line wrap"><button class="btn small primary" data-action="pro-open">See Tallyshift Pro</button><button class="btn small" data-action="pro-open-key">Enter licence key</button></div>`;
    }
    return `<div class="col-12"><div class="card stack" id="pro-card"><h2>Tallyshift Pro</h2>${body}</div></div>`;
  }

  if (Pro) Pro.onChange(() => { if (state.tab === 'settings' && !form && !jobSheet && !paySheet) render(); });

  async function activatePro() {
    const btn = $('#pro-activate'), err = $('#pro-error');
    btn.disabled = true; err.hidden = true;
    try {
      await Pro.activate($('#pro-key').value);
      closeForm(); render(); toast('Tallyshift Pro is active. Thank you!');
    } catch (e) { err.textContent = e.message; err.hidden = false; btn.disabled = false; }
  }

  /* ---------- Moving to a new web address ---------- */

  // Saved data belongs to one web address (origin). When the app moves, the old copy hands
  // the data to the new one: it opens the new address, which says "ready" and receives a
  // backup over postMessage. Both sides only talk to the address named in config.js.
  const MOVED_TO = (() => { try { const u = new URL(CONFIG.movedTo); const ok = u.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(u.hostname); return ok && u.origin !== location.origin ? u : null; } catch (e) { return null; } })();

  function moveNoticeHTML() {
    if (!MOVED_TO) return '';
    if (state.settings.movedAt) {
      return `<div class="notice"><div><b>Your data was copied to ${esc(MOVED_TO.host)}</b><span>On ${esc(fmtWhen(state.settings.movedAt))}. Use Tallyshift there from now on: changes made here won't show there.</span></div>
        <div class="line"><a class="btn small primary" href="${esc(MOVED_TO.href)}" target="_blank" rel="noopener">Open the new app</a><button class="btn small" data-action="move-data">Copy again</button></div></div>`;
    }
    return `<div class="notice"><div><b>Tallyshift has a new home: ${esc(MOVED_TO.host)}</b><span>Copy your shifts, jobs and settings there in one tap. Nothing is removed from here.</span></div>
      <button class="btn small primary" data-action="move-data">Move my data</button></div>`;
  }

  async function moveData() {
    const data = await Store.exportAll();
    const target = new URL(MOVED_TO.href);
    target.searchParams.set('move-from', location.origin);
    let win = null, sent = false;
    const done = ok => {
      window.removeEventListener('message', onMsg); clearTimeout(timer);
      if (!ok) toast(`The move didn't finish. Export a backup here (Settings), then import it at ${MOVED_TO.host}.`);
    };
    async function onMsg(e) {
      if (e.origin !== MOVED_TO.origin || !e.data || typeof e.data !== 'object') return;
      if (e.data.type === 'tallyshift-move-ready' && !sent) { sent = true; e.source.postMessage({ type: 'tallyshift-move-data', data }, MOVED_TO.origin); }
      if (e.data.type === 'tallyshift-move-done') {
        done(true);
        state.settings.movedAt = new Date().toISOString(); await Store.saveSettings(state.settings);
        render(); toast(`Your data is at ${MOVED_TO.host}. Choose how to add it there.`);
      }
    }
    window.addEventListener('message', onMsg);
    const timer = setTimeout(() => done(false), 90e3);
    win = window.open(target.href, '_blank');
    if (!win) { done(false); }
  }

  // The new address: accept a hand-over from an allowed old address.
  function acceptMove() {
    const from = new URLSearchParams(location.search).get('move-from');
    if (!from) return;
    try { const u = new URL(location.href); u.searchParams.delete('move-from'); history.replaceState(null, '', u.pathname + u.search + u.hash); } catch (e) { /* ignore */ }
    if (!window.opener || !(CONFIG.acceptMovesFrom || []).includes(from)) return;
    window.addEventListener('message', e => {
      if (e.origin !== from || !e.data || e.data.type !== 'tallyshift-move-data') return;
      let info;
      try { info = Store.inspect(e.data.data); } catch (err) { toast(err.message); return; }
      try { e.source.postMessage({ type: 'tallyshift-move-done' }, from); } catch (err) { /* old window closed */ }
      openImportSheet(e.data.data, info, { movedFrom: new URL(from).host });
    });
    window.opener.postMessage({ type: 'tallyshift-move-ready' }, from);
  }

  const firstSavedAt = () => [...state.jobs, ...state.profiles].map(x => x.createdAt).filter(Boolean).sort()[0] || (state.jobs.length ? '1970-01-01' : null);

  /* ---------- Help and support ---------- */

  // What support needs to help, without any of the person's shifts, jobs or pay.
  function diagnostics() {
    const errs = window.TallyshiftErrors ? window.TallyshiftErrors.list() : [];
    const sync = Sync ? Sync.status() : {};
    const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    return [
      `Tallyshift ${CONFIG.version || '?'}`,
      `Device: ${navigator.userAgent}`,
      `Opened as: ${standalone ? 'installed app' : 'browser tab'} · Screen ${window.innerWidth}×${window.innerHeight}`,
      `Data: ${state.jobs.length} shifts, ${state.profiles.length} jobs, ${state.payments.length} payments · saving ${state.storageOk ? 'OK' : 'FAILING'} · kept by browser: ${state.persisted === true ? 'yes' : 'no'}`,
      `Automatic backup: ${sync.provider || 'off'}${sync.error ? ' · ' + sync.error : ''}`,
      `Pro: ${!Pro || !Pro.status().selling ? 'not selling' : Pro.status().founder ? 'founding user' : Pro.status().pro ? 'active ' + Pro.status().key : 'free' + (Pro.status().problem ? ' · ' + Pro.status().problem : '')}`,
      `Recent errors: ${errs.length ? '' : 'none'}`,
      ...errs.slice(-10).map(e => `  ${e.at} ${e.v || ''} ${e.msg} ${e.where || ''}${e.count > 1 ? ' ×' + e.count : ''}`)
    ].join('\n');
  }

  function helpHTML() {
    const errs = window.TallyshiftErrors ? window.TallyshiftErrors.list().length : 0;
    const mail = CONFIG.supportEmail
      ? `mailto:${encodeURIComponent(CONFIG.supportEmail)}?subject=${encodeURIComponent('Tallyshift help')}&body=${encodeURIComponent('Hi, \n\n(Describe what happened here)\n\n---\n' + diagnostics())}`
      : '';
    return `<h2 class="section-title">Help and support</h2>
      <div class="card stack" id="help-card">
        <p class="muted small-text" style="margin:0">Something not right? ${mail ? 'Email us and we\'ll help. The email includes your app version and recent errors, never your shifts or pay.' : 'Copy the details below and include them when you ask for help.'}</p>
        <div class="line wrap">
          ${mail ? `<a class="btn small primary" href="${esc(mail)}">Email support</a>` : ''}
          <button class="btn small" data-action="copy-diagnostics">Copy app details</button>
          ${errs ? `<button class="btn small" data-action="clear-errors">Clear error list (${errs})</button>` : ''}
        </div>
        <p class="small-text" style="margin:0">
          <a href="welcome.html" target="_blank" rel="noopener">About Tallyshift</a> ·
          <a href="privacy.html" target="_blank" rel="noopener">Privacy</a> ·
          <a href="terms.html" target="_blank" rel="noopener">Terms</a>
          ${CONFIG.website ? ` · <a href="${esc(CONFIG.website)}" target="_blank" rel="noopener">Website</a>` : ''}
        </p>
      </div>`;
  }

  /* ---------- Automatic backup (sync.js) ---------- */

  const Sync = window.TallyshiftSync || null;
  const SYNC_KINDS = [
    ['dropbox', 'Dropbox', 'Backs up after every change, on any device. Stays connected.'],
    ['gdrive', 'Google Drive', 'Backs up after every change. Google asks you to tap once more after about an hour.'],
    ['folder', 'A folder on this computer', 'Pick a folder that Google Drive, OneDrive, iCloud or Dropbox keeps in sync.']
  ];

  function syncCardHTML() {
    if (!Sync) return '';
    const s = Sync.status();
    const head = '<h2>Automatic backup</h2>';
    if (s.pastePending) {
      return head + `<p class="small-text" style="margin:0">Dropbox opened in a new window. Allow access there, then copy the code it shows and paste it here.</p>
        <form id="sync-paste-form" class="line wrap">
          <input type="text" id="sync-code" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the code from Dropbox" style="flex:1 1 220px">
          <button class="btn small primary" type="submit">Connect</button>
          <button class="btn small" type="button" data-action="sync-paste-cancel">Cancel</button>
        </form>`;
    }
    if (!s.provider) {
      const kinds = SYNC_KINDS.filter(([k]) => s.available[k]);
      if (!kinds.length) {
        return head + `<p class="muted small-text" style="margin:0">Keeps a copy of your backup file in your own Dropbox or Google Drive and updates it after every change. It isn't switched on in this copy of the app yet (see "Automatic backup" in the README). Until then, use Export backup.</p>`;
      }
      return head + `<p class="muted small-text" style="margin:0">Keep a copy of your backup file in your own storage, updated after every change. If this phone is lost or reset, install the app again, connect the same storage and your shifts come back.</p>
        <div class="sync-options">${kinds.map(([k, name, note]) => `<button class="sync-option" data-action="sync-connect" data-kind="${k}"><b>${esc(name)}</b><small>${esc(note)}</small></button>`).join('')}</div>
        <p class="muted small-text" style="margin:0">Only Tallyshift's own backup file is read or written. Nothing else in your storage is touched.</p>`;
    }
    let line;
    if (s.hold) line = `<div class="notice"><div><b>A backup is already in ${esc(s.label)}</b><span>Choose whether to bring it into this device or replace it. Backing up waits until you choose.</span></div><button class="btn small primary" data-action="sync-choose">Choose</button></div>`;
    else if (s.busy) line = '<p class="small-text" style="margin:0">Backing up…</p>';
    else if (s.error) line = `<div class="notice${s.needsAction ? '' : ' quiet'}"><div><b>${s.needsAction ? 'Backup is paused' : 'The last backup did not go through'}</b><span>${esc(s.error)}</span></div><button class="btn small primary" data-action="sync-now">Back up now</button></div>`;
    else line = `<p class="small-text" style="margin:0"><b>Last backed up:</b> ${s.lastSyncAt ? esc(fmtWhen(s.lastSyncAt)) : 'not yet'}${s.pending ? ' · changes waiting' : ''}</p>`;
    return head + `<p class="small-text" style="margin:0">Backing up to <b>${esc(s.label)}</b> after every change, as <code>tallyshift-backup.json</code>, plus one copy per day.</p>
      ${line}
      <div class="line wrap">
        ${s.hold ? '' : '<button class="btn small primary" data-action="sync-now">Back up now</button>'}
        <button class="btn small" data-action="sync-restore">Restore from backup</button>
        <button class="btn small danger" data-action="sync-disconnect">Disconnect</button>
      </div>`;
  }

  // Keep the card (and the Home notice) up to date as backups happen.
  let syncNeeded = false;
  if (Sync) Sync.onChange(s => {
    const card = $('#sync-card');
    if (card && state.tab === 'settings' && !(document.activeElement && document.activeElement.id === 'sync-code')) card.innerHTML = syncCardHTML();
    if (s.needsAction !== syncNeeded) { syncNeeded = s.needsAction; if (state.tab === 'home' && !form && !jobSheet && !paySheet) render(); }
  });

  // What to do after a connect: a backup already there gets the import sheet.
  function afterSyncConnect(r) {
    if (!r) return;
    const card = $('#sync-card'); if (card && card.scrollIntoView) card.scrollIntoView({ block: 'center' });
    if (r.error) { toast(r.error); return; }
    if (r.paste || r.redirect) { render(); return; }
    if (r.existing) { let info; try { info = Store.inspect(r.existing); } catch (e) { toast(e.message); return; } openImportSheet(r.existing, info, { fromSync: true }); return; }
    const s = Sync.status();
    render();
    const c2 = $('#sync-card'); if (c2 && c2.scrollIntoView) c2.scrollIntoView({ block: 'center' });
    toast(s.error ? s.error : `Connected. Your data is backed up to ${s.label}.`);
  }

  /* Import a backup: say what is in it, then add it or replace. */
  let pendingImport = null;

  function openImportSheet(data, info, opts = {}) {
    pendingImport = data;
    const where = opts.fromSync && Sync ? Sync.status().label : '';
    const moved = opts.movedFrom || '';
    const hasLocal = state.jobs.length || state.profiles.length;
    form = null; jobSheet = null;
    $('#sheet-body').innerHTML = `
      <div class="grabber"></div>
      <div class="sheet-head">
        <button type="button" class="text-btn" data-action="close-sheet">Cancel</button>
        <span id="sheet-title">${moved ? 'Moving your data' : where ? 'Backup found' : 'Import backup'}</span><span></span>
      </div>
      <div class="stack">
        ${moved ? `<p class="small-text" style="margin:0">These are your shifts from Tallyshift at ${esc(moved)}. Add them to this app to carry on here.</p>` : ''}
        ${where ? `<p class="small-text" style="margin:0">There is already a Tallyshift backup in ${esc(where)}. Automatic backup starts once you choose what to do with it.</p>` : ''}
        <div class="day-jobs"><span class="eyebrow">${where ? 'In the backup' : 'In this file'}</span>
          <div><span>Shifts</span><span>${info.shifts}</span></div>
          <div><span>Jobs</span><span>${info.jobs}</span></div>
          <div><span>Your own holidays</span><span>${info.holidays}</span></div>
          ${info.exportedAt ? `<div><span>Saved</span><span>${esc(fmtWhen(info.exportedAt))}</span></div>` : ''}
        </div>
        <button type="button" class="btn primary block" data-action="import-merge">Add to my data</button>
        <p class="muted small-text" style="margin:-4px 0 0">Keeps everything already here and adds the shifts, jobs and holidays from the file that are not here yet. Best for moving data between devices.</p>
        <button type="button" class="btn block danger" data-action="import-replace">Replace my data with this file</button>
        <p class="muted small-text" style="margin:-4px 0 0">Everything here now (${state.jobs.length} shift${state.jobs.length === 1 ? '' : 's'}) is replaced. A restore point is saved first.</p>
        ${where && hasLocal ? `<button type="button" class="btn block" data-action="import-keep">Keep only this device's data</button>
        <p class="muted small-text" style="margin:-4px 0 0">The backup in ${esc(where)} is replaced with what is on this device. Earlier daily copies stay there.</p>` : ''}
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
    units: '<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/></svg>',
    status: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12.5l2.8 2.8L16 9.5"/></svg>',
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
      title: '', date: date || todayKey(), start: (prof && prof.defaultStart) || '09:00', end: (prof && prof.defaultEnd) || '17:00',
      rate: null, holiday: null, breakMins: 0, extras: 0, units: 0, status: 'worked', notes: '', paid: false, ...(prefill || {})
    };
    form = {
      jobId: prof ? prof.id : null, jobOpen: !prof && !existing && !prefill, newJobOpen: false,
      id: existing ? existing.id : null,
      seriesId: existing ? existing.seriesId || null : null,
      holidayTouched: existing ? (existing.holiday === true || existing.holiday === false) : false,
      fromClock: !!(prefill && prefill.fromClock), timesTouched: !!(existing || prefill),
      repeat: { mode: 'once', days: [parseKey(job.date).getDay()], until: addDays(job.date, 27) },
      repeatOpen: false
    };
    jobSheet = null;
    const seriesCount = form.seriesId ? state.jobs.filter(j => j.seriesId === form.seriesId).length : 0;
    const fixed = (existing ? payTypeOf(existing) : prof && prof.payType) === 'fixed';
    const title = existing ? (fixed ? 'Edit attendance' : 'Edit shift') : form.fromClock ? 'Clocked out' : fixed ? 'Log attendance' : 'New shift';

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
          <label class="prop" for="f-status" id="f-status-row" hidden><span class="prop-k">${PROP_ICON.status}Attendance</span>
            <span class="prop-v"><select id="f-status" class="inline-select">${Object.entries(STATUSES).map(([k, v]) => `<option value="${k}"${statusOf(job) === k ? ' selected' : ''}>${v}</option>`).join('')}</select></span></label>
          <label class="prop" for="f-units" id="f-units-row" hidden><span class="prop-k">${PROP_ICON.units}<span id="f-units-label">Units</span></span>
            <span class="prop-v money"><input type="number" id="f-units" inputmode="decimal" min="0" step="1" placeholder="0" value="${unitsOf(job) || ''}"><span class="unit" id="f-units-unit"></span></span></label>
          <label class="prop" for="f-start"><span class="prop-k">${PROP_ICON.start}Start</span>
            <span class="prop-v"><input type="time" id="f-start" required value="${job.start}"></span></label>
          <label class="prop" for="f-end"><span class="prop-k">${PROP_ICON.end}End</span>
            <span class="prop-v"><input type="time" id="f-end" required value="${job.end}"></span></label>
          <label class="prop" for="f-break" id="f-break-row"><span class="prop-k">${PROP_ICON.brk}Unpaid break</span>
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
          <label class="prop" for="f-extras"><span class="prop-k">${PROP_ICON.tips}<span id="f-extras-label">Tips & allowances</span></span>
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
        <button type="submit" class="btn primary block" id="f-save">${existing ? 'Save changes' : 'Save shift'}</button>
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
    $('#f-job-val').textContent = prof ? (prof.rate ? `${prof.name} · ${jobRateText(prof)}` : prof.name) : 'No job selected';
    $('#f-job-val').classList.toggle('on', !!prof);
    $('#f-job-btn').setAttribute('aria-expanded', String(form.jobOpen));
    const menu = $('#f-job-menu');
    menu.hidden = !form.jobOpen;
    if (!form.jobOpen) return;
    const list = [...state.profiles].sort((a, b) => a.name.localeCompare(b.name));
    menu.innerHTML = `<div class="menu-label">${list.length ? 'Which job is this shift for?' : 'You have no jobs yet. Create one, or save the shift as Untitled.'}</div>
      ${list.filter(p => p.name !== UNTITLED).map(p => `<button type="button" class="menu-row" role="menuitemradio" aria-checked="${p.id === form.jobId}" data-action="pick-job" data-id="${esc(p.id)}">
        <span class="mr-main"><span>${esc(p.name)}</span>${p.rate ? `<small>${esc(jobRateText(p))}</small>` : ''}</span>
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
    if (!prof && needPro('jobs')) return;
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

  function closeForm() { $('#sheet').hidden = true; form = null; jobSheet = null; pendingImport = null; paySheet = null; }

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
    // Pay type: an edited shift keeps the one it was saved with unless it moves to another job.
    const existing = form && form.id ? state.jobs.find(j => j.id === form.id) : null;
    const src = existing && existing.jobId === v.jobId ? { payType: payTypeOf(existing), per: existing.per }
      : { payType: (prof || untitledProfile() || {}).payType, per: (prof || {}).fixedPer };
    v.payType = PAY_TYPES[src.payType] ? src.payType : 'hourly';
    if (v.payType === 'fixed') { v.per = FIXED_PER[src.per] ? src.per : 'week'; v.status = $('#f-status').value; }
    if (v.payType === 'unit') v.units = Math.max(0, parseFloat($('#f-units').value) || 0);
    if (v.payType === 'fixed' && v.status !== 'worked') v.breakMins = 0;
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
    if (!isAbsence(v) && v.breakMins >= span(v).mins) return fail('The unpaid break is as long as the shift. Shorten the break or change the times.');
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

    const type = v.payType, absent = type === 'fixed' && v.status !== 'worked';
    $('#f-status-row').hidden = type !== 'fixed';
    $('#f-units-row').hidden = type !== 'unit';
    $('#f-break-row').hidden = absent;
    $('#f-hol-wrap').hidden = type === 'unit' || type === 'fixed';
    $('#f-extras-label').textContent = type === 'fixed' ? 'Bonus & allowances' : 'Tips & allowances';
    if (type === 'unit') {
      const un = unitNameOf(v);
      $('#f-units-label').textContent = un[0].toUpperCase() + plural(un).slice(1);
      $('#f-units-unit').textContent = `× ${money(rateOf(v))}`;
    }
    if (!form.id) $('#sheet-title').textContent = form.fromClock ? 'Clocked out' : type === 'fixed' ? 'Log attendance' : 'New shift';
    if (!form.id) $('#f-save').textContent = type === 'fixed' ? 'Save attendance' : 'Save shift';

    const err = $('#f-error');
    if (v.date && v.start && v.end && v.start !== v.end) {
      const crosses = toMin(v.end) <= toMin(v.start);
      const res = validate(v);
      const dates = res.dates.length ? res.dates : occurrences(v, form.id ? { mode: 'once' } : form.repeat).slice(0, MAX_REPEATS);
      const shiftOn = d => ({ ...v, id: '__new-' + d, date: d, holiday: holidayValue(d, box.checked) });
      const news = dates.map(shiftOn);
      // Fixed income depends on the other days logged in the period, so work it out as if this were saved.
      const virtual = type === 'fixed' ? allShifts.filter(j => j.id !== form.id).concat(news) : null;
      const rate = rateOf(v), worked = workedMins(v);
      let total = 0, boosted = 0;
      for (const sh of news) {
        if (multiplier(sh) !== 1) boosted++;
        total += parts(sh, virtual).total;
      }
      const first = news[0] || shiftOn(v.date), m = multiplier(first);
      const brk = v.breakMins ? ` after a ${v.breakMins} min break` : '';
      const n = news.length, many = n > 1 ? `${n} ${type === 'fixed' ? 'days' : 'shifts'} · ` : '';
      const tips = v.extras ? ` + ${money(v.extras)}${n > 1 ? ' each' : ''}` : '';
      let text;
      if (!rate) {
        text = `${many}${type === 'hourly' ? fmtHours(worked) + brk + ' · ' : ''}no pay rate yet. ${v.jobId ? 'Set one on this job in the Jobs tab.' : 'Pick a job, or set a rate for Untitled in the Jobs tab.'}`;
      } else if (type === 'fixed') {
        const sh = fixedShare(first, virtual), per = sh.period.per;
        text = absent && v.status === 'unpaid'
          ? `Unpaid leave: no pay for this day. ${sh.logged} of ${sh.expected} working days logged this ${per}.`
          : `${money(rate)}/${per} ÷ ${sh.days} days = ${money(rate / sh.days)} a day · ${sh.logged} of ${sh.expected} working days logged this ${per}${n > 1 ? ' (first one)' : ''}${tips}`;
      } else if (type === 'unit') {
        text = `${many}${unitsText(v)} × ${money(rate)}${tips}`;
      } else if (type === 'shift') {
        text = `${many}${money(rate)} per shift${n === 1 && m !== 1 ? ` × ${Math.round(m * 100) / 100} ${multLabel(first).toLowerCase()}` : boosted ? ` · ${boosted} at penalty or holiday rates` : ''}${tips}`;
      } else {
        const ot = overtimeOf(v), otMins = ot ? Math.max(0, worked - ot.after * 60) : 0;
        text = n > 1
          ? `${n} shifts × ${fmtHours(worked)}${brk} at ${money(rate)}/h${boosted ? ` · ${boosted} at penalty or holiday rates` : ''}${tips}`
          : `${fmtHours(worked)}${crosses ? ' (ends next day)' : ''}${brk} × ${money(rate)}/h${m !== 1 ? ` × ${Math.round(m * 100) / 100} ${multLabel(first).toLowerCase()}` : ''}${otMins ? ` · ${fmtHours(otMins)} overtime ${fmtMult(Math.max(m, ot.mult))}` : ''}${tips}`;
      }
      $('#f-formula').textContent = text;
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

  function jobRateText(p) {
    if (!p.rate) return '';
    const t = PAY_TYPES[p.payType] ? p.payType : 'hourly';
    const unit = t === 'hourly' ? '/h' : t === 'shift' ? '/shift' : t === 'unit' ? '/' + ((p.unitName || '').trim() || 'unit') : '/' + (FIXED_PER[p.fixedPer] || 'week');
    return money(p.rate) + unit;
  }

  function renderJobs() {
    const list = [...state.profiles].sort((a, b) => a.name.localeCompare(b.name));
    const rows = list.map(p => {
      const sh = shiftsOf(p.id), t = totals(sh), type = PAY_TYPES[p.payType] ? p.payType : 'hourly';
      const meta = [
        p.rate ? esc(jobRateText(p)) : '<span class="warn">No pay rate</span>',
        type !== 'hourly' ? PAY_TYPES[type] : '',
        type === 'fixed' ? `${t.count} day${t.count === 1 ? '' : 's'} logged` : `${t.count} shift${t.count === 1 ? '' : 's'} · ${fmtHours(t.mins)}`,
        esc(penaltyText(p))
      ].filter(Boolean).join(' · ');
      return `<div class="col-12 col-md-6 col-xl-4"><button class="job-row w-100" data-action="edit-profile" data-id="${esc(p.id)}">
        <span class="jr-icon">${type === 'fixed' ? PROP_ICON.date : type === 'unit' ? PROP_ICON.units : PROP_ICON.job}</span>
        <span class="jr-main"><span class="jr-name">${esc(p.name)}</span>
          <span class="jr-meta">${meta}</span></span>
        <span class="jr-total">${esc(money(t.total))}</span>
      </button></div>`;
    }).join('');
    $('#view-jobs').innerHTML = `
      <h1>Jobs</h1>
      <p class="muted" style="margin:-8px 0 0;font-size:.875rem">The places or roles you work. Each one can be paid by the hour, per shift, per unit (like per delivery) or a fixed amount per week, fortnight, month or year.</p>
      <div class="job-rows row g-1">${rows || ''}
        <div class="col-12"><button class="new-row" data-action="new-profile" style="margin-top:0"><span>+</span> New job</button></div>
      </div>`;
  }

  // "Sat ×1.25, Sun ×1.5, overtime after 8h ×1.5" for the settings that differ from the defaults.
  function penaltyText(p) {
    const type = PAY_TYPES[p.payType] ? p.payType : 'hourly';
    if (type === 'unit' || type === 'fixed') return '';
    const pen = penaltiesOf({ jobId: p.id }), ot = type === 'hourly' && overtimeOf({ jobId: p.id });
    return [pen.sat !== 1 && `Sat ${fmtMult(pen.sat)}`, pen.sun !== 1 && `Sun ${fmtMult(pen.sun)}`, pen.hol !== 2 && `Holiday ${fmtMult(pen.hol)}`,
      ot && `overtime after ${ot.after}h ${fmtMult(ot.mult)}`].filter(Boolean).join(', ');
  }

  function openJobSheet({ id } = {}) {
    if (!id && needPro('jobs')) return;
    const p = id ? profileById(id) : null;
    const type = p && PAY_TYPES[p.payType] ? p.payType : 'hourly';
    jobSheet = { id: p ? p.id : null, type, origType: type, shifts: p ? shiftsOf(p.id).length : 0, workDays: [...workDaysOf(p)] };
    const pen = p ? penaltiesOf({ jobId: p.id }) : { ...DEFAULT_PEN };
    const ot = p && overtimeOf({ jobId: p.id });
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
        <div class="field"><span class="label">How are you paid?</span>
          <div class="pay-types" role="radiogroup" aria-label="Pay type">${Object.entries(PAY_TYPES).map(([k, v]) =>
            `<button type="button" class="chip" role="radio" data-action="pay-type" data-type="${k}" aria-checked="${k === type}" aria-pressed="${k === type}">${v}</button>`).join('')}</div>
          <small class="muted" id="p-type-hint"></small>
        </div>
        <div class="props">
          <label class="prop" for="p-rate"><span class="prop-k">${PROP_ICON.rate}<span id="p-rate-label">Pay rate</span></span>
            <span class="prop-v money"><span>${esc(state.settings.currency)}</span><input type="number" id="p-rate" inputmode="decimal" min="0" step="0.01" placeholder="Empty" value="${p && p.rate ? p.rate : ''}">
              <span class="unit" id="p-rate-unit">/ hour</span>
              <select id="p-per" aria-label="Fixed amount per" class="inline-select">${Object.keys(FIXED_PER).map(k => `<option value="${k}"${(p && p.fixedPer || 'week') === k ? ' selected' : ''}>per ${k}</option>`).join('')}</select>
            </span></label>
          <label class="prop pt-unit" for="p-unit"><span class="prop-k">${PROP_ICON.units}Unit name</span>
            <span class="prop-v"><input type="text" id="p-unit" maxlength="24" placeholder="e.g. delivery, bin, item" value="${esc(p && p.unitName || '')}"></span></label>
          <div class="prop pt-fixed" style="cursor:default"><span class="prop-k">${PROP_ICON.date}Working days</span>
            <span class="prop-v"><span class="day-chips inline" id="p-days" role="group" aria-label="Working days">${WEEK_ORDER.map(d =>
              `<button type="button" class="chip" data-action="p-workday" data-day="${d}" aria-pressed="${jobSheet.workDays.includes(d)}" aria-label="${DOW_NAMES[d]}">${esc(DOW_SHORT[d].slice(0, 2))}</button>`).join('')}</span></span></div>
          <label class="prop" for="p-start"><span class="prop-k">${PROP_ICON.start}Usual start</span>
            <span class="prop-v"><input type="time" id="p-start" value="${esc(p && p.defaultStart || '09:00')}"></span></label>
          <label class="prop" for="p-end"><span class="prop-k">${PROP_ICON.end}Usual end</span>
            <span class="prop-v"><input type="time" id="p-end" value="${esc(p && p.defaultEnd || '17:00')}"></span></label>
          ${p && sh.length ? `<label class="check" style="padding:6px 4px"><input type="checkbox" id="p-apply"> Also use this pay for the ${sh.length} ${type === 'fixed' ? 'day' : 'shift'}${sh.length === 1 ? '' : 's'} already logged</label>` : ''}
          <details class="pen-box pt-hourly pt-shift"${p && penaltyText(p) ? ' open' : ''}>
            <summary>Penalty rates <small>Weekend and public holiday multipliers</small></summary>
            ${penInput('sat', 'Saturday')}
            ${penInput('sun', 'Sunday')}
            ${penInput('hol', 'Public holiday')}
            <p class="muted small-text" style="margin:4px 4px 2px">The rate is multiplied by these on those days, for example ×1.25 for time and a quarter. They apply to every shift of this job, including ones already logged.</p>
          </details>
          <details class="pen-box pt-hourly"${ot ? ' open' : ''}>
            <summary>Overtime <small>Higher rate after a number of hours in one shift</small></summary>
            <label class="prop" for="p-ot-after"><span class="prop-k">${PROP_ICON.start}After</span>
              <span class="prop-v money"><input type="number" id="p-ot-after" inputmode="decimal" min="0" max="24" step="0.5" placeholder="Off" value="${ot ? ot.after : ''}"><span class="unit">hours in a shift</span></span></label>
            <label class="prop" for="p-ot-mult"><span class="prop-k">${PROP_ICON.rate}Overtime rate</span>
              <span class="prop-v money"><span>×</span><input type="number" id="p-ot-mult" inputmode="decimal" min="1" max="10" step="0.05" value="${ot ? ot.mult : 1.5}"></span></label>
            <p class="muted small-text" style="margin:4px 4px 2px">Leave "After" empty for no overtime. If a penalty rate is higher, the higher one is used.</p>
          </details>
          ${p ? `<div class="prop"><span class="prop-k">${PROP_ICON.start}${type === 'fixed' ? 'Days logged' : 'Shifts'}</span><span class="prop-v">${t.count}${type === 'fixed' ? '' : ' · ' + fmtHours(t.mins)}</span></div>
          <div class="prop"><span class="prop-k">${PROP_ICON.rate}Total payout</span><span class="prop-v">${esc(money(t.total))}</span></div>` : ''}
        </div>
        <p class="muted small-text" style="margin:0" id="p-explain"></p>
        <div class="error" id="p-error" hidden></div>
        <button type="submit" class="btn primary block">${p ? 'Save changes' : 'Save job'}</button>
        ${p ? `<button type="button" class="btn block" data-action="add-shift-for" data-id="${esc(p.id)}">${type === 'fixed' ? 'Log attendance for this job' : 'Add a shift for this job'}</button>
        <div class="danger-rows"><button type="button" class="menu-row danger-row" data-action="delete-profile">${sh.length ? `Delete job and its ${sh.length} ${type === 'fixed' ? 'day' : 'shift'}${sh.length === 1 ? '' : 's'}` : 'Delete job'}</button></div>` : ''}
      </form>`;
    $('#sheet').hidden = false;
    updateJobSheet();
    if (!p) setTimeout(() => $('#p-name').focus({ preventScroll: true }), 50);
  }

  // Shows the fields for the chosen pay type and explains how it pays.
  function updateJobSheet() {
    if (!jobSheet || !$('#profile-form')) return;
    const type = jobSheet.type, rate = parseFloat($('#p-rate').value) || 0, cur = state.settings.currency;
    for (const el of document.querySelectorAll('#profile-form [class*="pt-"]')) {
      el.hidden = ![...el.classList].some(c => c === 'pt-' + type);
    }
    document.querySelectorAll('[data-action="pay-type"]').forEach(b => {
      b.setAttribute('aria-checked', String(b.dataset.type === type)); b.setAttribute('aria-pressed', String(b.dataset.type === type));
    });
    const unitName = ($('#p-unit').value || '').trim() || 'unit';
    $('#p-rate-label').textContent = type === 'fixed' ? 'Amount' : 'Pay rate';
    $('#p-rate-unit').textContent = type === 'hourly' ? '/ hour' : type === 'shift' ? '/ shift' : type === 'unit' ? '/ ' + unitName : '';
    $('#p-rate-unit').hidden = type === 'fixed';
    $('#p-per').hidden = type !== 'fixed';
    const per = $('#p-per').value, days = jobSheet.workDays.length;
    const perDays = { week: days, fortnight: days * 2, month: Math.round(days * 52 / 12 * 10) / 10, year: days * 52 }[per];
    $('#p-type-hint').textContent = {
      hourly: 'Paid for the hours you work.',
      shift: 'A set amount for each shift or day, whatever its length.',
      unit: 'Paid for each piece of work, like each delivery, bin or item.',
      fixed: 'A set amount, like $500 a week. Log your attendance each day.'
    }[type];
    $('#p-explain').textContent = type === 'fixed'
      ? (rate && days ? `Log each day you work (or take paid leave). A full ${per} of ${per === 'month' ? 'about ' : ''}${perDays} working days earns ${money(rate)}, so each day is about ${money(rate / perDays)}. Unpaid leave days take their share off, and extra days never earn more than ${money(rate)}.`
        : 'Pick the days you normally work. A full period of attendance earns the whole amount.')
      : type === 'unit' ? `Each shift asks how many ${plural(unitName)} you did. Pay = number × ${rate ? money(rate) : 'the rate'}.`
      : 'Every shift you add for this job is paid at this rate. If the rate changes later, shifts already logged keep the old rate unless you tick the box above.';
    if (jobSheet.shifts && type !== jobSheet.origType) $('#p-explain').textContent += ` The ${jobSheet.shifts} already logged keep their old pay type unless you tick "Also use this pay" above.`;
    if (type === 'fixed' && !$('#p-rate').placeholder.startsWith('e.g')) $('#p-rate').placeholder = 'e.g. 500';
  }

  async function saveJobSheet() {
    const name = $('#p-name').value.trim(), rate = parseFloat($('#p-rate').value);
    const err = $('#p-error');
    const fail = msg => { err.textContent = msg; err.hidden = false; };
    if (!name) return fail('Give the job a name, for example the business or role.');
    if (state.profiles.some(p => p.id !== jobSheet.id && p.name.toLowerCase() === name.toLowerCase())) return fail(`You already have a job called "${name}". Pick a different name.`);
    const prev = jobSheet.id ? profileById(jobSheet.id) : {};
    const type = jobSheet.type;
    if (!(rate > 0) && name !== UNTITLED) {
      return fail(type === 'fixed' ? 'Enter the amount you are paid, for example 500 per week.' : type === 'unit' ? 'Enter the amount you are paid for each unit.' : type === 'shift' ? 'Enter the amount you are paid for each shift.' : 'Enter the pay rate per hour for this job.');
    }
    if (type === 'fixed' && !jobSheet.workDays.length) return fail('Pick at least one working day.');
    const penalties = {};
    for (const k of ['sat', 'sun', 'hol']) {
      const n = parseFloat($('#p-pen-' + k).value);
      if (!(n > 0 && n <= 10)) return fail('Penalty rates must be between ×0.1 and ×10. Use 1 for the normal rate.');
      penalties[k] = Math.round(n * 1000) / 1000;
    }
    const otAfter = parseFloat($('#p-ot-after').value), otMult = parseFloat($('#p-ot-mult').value);
    let overtime = null;
    if (type === 'hourly' && otAfter > 0) {
      if (!(otMult > 1 && otMult <= 10)) return fail('The overtime rate must be more than ×1, for example ×1.5.');
      if (otAfter > 24) return fail('Overtime must start within 24 hours.');
      overtime = { after: otAfter, mult: Math.round(otMult * 1000) / 1000 };
    }
    const defaultStart = $('#p-start').value || '09:00', defaultEnd = $('#p-end').value || '17:00';
    const saved = await Store.putJobProfile({
      ...prev, name, rate: rate > 0 ? rate : null, penalties, payType: type, overtime,
      unitName: ($('#p-unit').value || '').trim(), fixedPer: $('#p-per').value, workDays: [...jobSheet.workDays].sort(),
      defaultStart, defaultEnd
    });
    const changes = [];
    const apply = jobSheet.id && $('#p-apply') && $('#p-apply').checked;
    for (const sh of shiftsOf(saved.id)) {
      if (apply || (jobSheet.id && prev.name !== name)) {
        changes.push({ ...sh, ...(apply ? { rate: saved.rate, payType: type, per: type === 'fixed' ? saved.fixedPer : undefined } : {}), title: name });
      }
    }
    if (changes.length) await Store.putJobs(changes);
    if (jobSheet.id && prev.name !== name && state.jobFilter === prev.name) state.jobFilter = name;
    const isNew = !jobSheet.id;
    await reload(); closeForm(); render();
    toast(isNew ? (type === 'fixed' ? `Job "${name}" added. Log your attendance with the + button.` : `Job "${name}" added. Add shifts with the + button.`) : 'Job updated');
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

  // Undo for something just added: removes it again.
  const undoDelete = added => ({
    label: 'Undo',
    run: async () => { await Store.deleteJobs(added.map(j => j.id)); await reload(); render(); toast('Removed'); }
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
    allShifts = state.jobs; fixedCache.clear();
    [state.payments, state.snapshots] = await Promise.all([Store.listPayments(), Store.listSnapshots()]);
    if (!Array.isArray(state.payments)) state.payments = [];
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
      case 'pay-type': jobSheet.type = el.dataset.type; updateJobSheet(); break;
      case 'p-workday': {
        const d = +el.dataset.day, w = jobSheet.workDays;
        jobSheet.workDays = w.includes(d) ? w.filter(x => x !== d) : [...w, d];
        el.setAttribute('aria-pressed', String(jobSheet.workDays.includes(d))); updateJobSheet(); break;
      }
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
        const pj = profileById(form.jobId);
        if (!form.id && !form.timesTouched && pj) { $('#f-start').value = pj.defaultStart || '09:00'; $('#f-end').value = pj.defaultEnd || '17:00'; }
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
      case 'attend-today': await attendToday(el.dataset.id); break;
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
        if (needPro('payments')) break;
        const list = el.dataset.search ? searchResults().shifts
          : jobsBetween(el.dataset.from || null, el.dataset.to || null).filter(j => !state.jobFilter || jobName(j) === state.jobFilter);
        openPaymentSheet(list); break;
      }
      case 'del-payment': {
        if (!confirmTap(el, 'Tap again to remove')) break;
        await deletePayment(el.dataset.id); break;
      }
      case 'show-upcoming': {
        const t = todayKey(), last = state.jobs.map(j => j.date).sort().pop() || t;
        state.histMode = 'search'; Object.assign(state.search, { mode: 'range', from: t, to: last, text: '', job: state.jobFilter || '' });
        setTab('history'); break;
      }
      case 'rename-seen': state.settings.renameSeen = true; await Store.saveSettings(state.settings); render(); break;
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
        const name = r ? `tallyshift-timesheet-${r.from}${r.to !== r.from ? '_to_' + r.to : ''}.csv` : `tallyshift-all-shifts-${todayKey()}.csv`;
        if (await saveFile(name, csvFor(shifts), 'text/csv')) toast(`Exported ${shifts.length} shift${shifts.length === 1 ? '' : 's'}`);
        break;
      }
      case 'print-timesheet': {
        if (needPro('pdf')) break;
        const r = searchResults();
        if (r.shifts.length) printTimesheet(r.shifts, r.from, r.to);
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
      case 'pro-open': openProSheet(); break;
      case 'move-data': if (MOVED_TO) await moveData(); break;
      case 'pro-open-key': openProSheet(); setTimeout(() => { const k = $('#pro-key'); if (k) k.focus(); }, 50); break;
      case 'pro-check': {
        el.disabled = true;
        const s = await Pro.check(true);
        toast(s.pro ? 'Your licence is active' : (s.problem || 'Could not check right now. Try again later.'));
        render(); break;
      }
      case 'pro-remove': {
        if (!confirmTap(el, 'Tap again to remove Pro from this device')) break;
        try { await Pro.deactivate(); render(); toast('Pro removed from this device. You can now use the key on another device.'); }
        catch (err) { toast(err.message); }
        break;
      }
      case 'copy-diagnostics': {
        const text = diagnostics();
        try { await navigator.clipboard.writeText(text); toast('App details copied. Paste them into your message.'); }
        catch (err) { await saveFile('tallyshift-app-details.txt', text, 'text/plain'); }
        break;
      }
      case 'clear-errors': if (window.TallyshiftErrors) window.TallyshiftErrors.clear(); render(); toast('Error list cleared'); break;
      case 'import-keep': {
        closeForm();
        if (Sync) { const s = await Sync.release(); toast(s && s.error ? s.error : `Backed up this device's data to ${Sync.status().label}`); }
        render(); break;
      }
      case 'sync-connect': {
        if (needPro('autobackup')) break;
        try { afterSyncConnect(await Sync.connect(el.dataset.kind)); }
        catch (err) { if (err && err.name !== 'AbortError') toast(err.message || 'Could not connect.'); }
        break;
      }
      case 'sync-paste-cancel': Sync.cancelPaste(); render(); break;
      case 'sync-now': {
        el.disabled = true;
        const s = await Sync.now();
        toast(s.error ? s.error : `Backed up to ${s.label}`);
        render(); break;
      }
      case 'sync-later': state.settings.syncNudge = todayKey(); await Store.saveSettings(state.settings); render(); break;
      case 'sync-choose': case 'sync-restore': {
        try {
          const data = await Sync.download(true);
          if (!data) { toast(`There is no backup in ${Sync.status().label} yet.`); break; }
          openImportSheet(data, Store.inspect(data), { fromSync: a === 'sync-choose' });
        } catch (err) { toast(err.message || 'Could not read the backup.'); }
        break;
      }
      case 'sync-disconnect': {
        if (!confirmTap(el, 'Tap again to disconnect')) break;
        await Sync.disconnect(); render();
        toast('Automatic backup is off. Backups already saved stay in your storage.'); break;
      }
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
          if (Sync && Sync.status().hold) Sync.release();
          if (Pro) Pro.grandfather(firstSavedAt(), true);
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
    if (e.target.closest && e.target.closest('#profile-form')) { updateJobSheet(); return; }
    if (e.target.closest && e.target.closest('#pay-form')) { updatePaymentSheet(); return; }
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
      if (e.target.id === 'f-start' || e.target.id === 'f-end') form.timesTouched = true;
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
    } else if ((id === 'tax-rate' || id === 'super-rate') && needPro('tax')) {
      e.target.value = '';
    } else if (id === 'track-paid' && e.target.checked && needPro('payments')) {
      e.target.checked = false;
    } else if (id === 'tax-rate' || id === 'super-rate') {
      const n = parseFloat(e.target.value);
      state.settings[id === 'tax-rate' ? 'taxRate' : 'superRate'] = n > 0 && n < 100 ? n : 0;
      await Store.saveSettings(state.settings); toast(id === 'tax-rate' ? 'Tax estimate updated' : 'Super estimate updated');
    } else if (id === 'track-paid') {
      state.settings.trackPaid = e.target.checked;
      await Store.saveSettings(state.settings); render();
      toast(e.target.checked ? 'Mark shifts as paid in each shift, or all at once on Home' : 'Payment tracking turned off');
    } else if (id === 'import-file' && e.target.files[0]) {
      try {
        const data = JSON.parse(await e.target.files[0].text());
        openImportSheet(data, Store.inspect(data));
      } catch (err) {
        toast(err.message && err.message.includes('backup') ? err.message : 'That file could not be read as a Tallyshift backup.');
      }
      e.target.value = '';
    }
  });

  document.addEventListener('submit', async e => {
    e.preventDefault();
    if (e.target.id === 'pro-key-form') { await activatePro(); return; }
    if (e.target.id === 'sync-paste-form') {
      const code = $('#sync-code').value.trim();
      if (!code) return;
      try { afterSyncConnect(await Sync.finishPaste(code)); } catch (err) { toast(err.message || 'Could not connect Dropbox.'); }
      return;
    }
    if (e.target.id === 'job-form') {
      if (document.activeElement && document.activeElement.id === 'f-newjob') return createJobInline();
      return saveForm();
    }
    if (e.target.id === 'profile-form') return saveJobSheet();
    if (e.target.id === 'pay-form') return savePayment();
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
    if (!form && !jobSheet && !paySheet) render();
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
    // The "ShiftNote is now Tallyshift" note is only for people who already had data when it first ran.
    if (state.settings.renameSeen === undefined) {
      state.settings.renameSeen = firstSavedAt() ? false : true;
      await Store.saveSettings(state.settings);
      if (state.settings.renameSeen === false) render();
    }
    if (Pro) {
      // Founding users: data saved before Pro launched.
      Pro.grandfather(firstSavedAt());
      // Opened from the purchase email: ?licence=KEY
      const q = new URLSearchParams(location.search);
      const lk = q.get('licence') || q.get('license_key');
      // Back from Polar's checkout (success URL ...?checkout_id={CHECKOUT_ID}): help them find the key.
      const bought = q.has('checkout_id');
      if (lk || bought) {
        try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* ignore */ }
        if (!Pro.status().pro || Pro.status().founder) { state.tab = 'settings'; render(); openProSheet(null, lk || '', { bought }); }
      }
      Pro.check();
    }
    acceptMove();
    if (Sync) {
      const r = await Sync.handleRedirect();
      if (r) { state.tab = 'settings'; render(); afterSyncConnect(r); }
    }
  })();

  // Exposed for tests in the browser console.
  window.PayrateDebug = { span, findOverlap, pay, parts, fixedShare, isHoliday, multiplier, workedMins, totals, state };
})();
