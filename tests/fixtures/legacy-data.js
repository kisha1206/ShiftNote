// Data exactly as the first version of the app (Payrate) left it in localStorage. Never change: it proves old data still loads.
module.exports = {
  'payrate.jobprofiles.v1': [
    { id: 'p-cafe', name: 'Cafe', rate: 26.5, createdAt: '2026-08-01T00:00:00.000Z' },
    { id: 'p-del', name: 'Delivery', rate: 31, createdAt: '2026-08-01T00:00:00.000Z' },
    { id: 'p-unt', name: 'Untitled', rate: null, createdAt: '2026-08-01T00:00:00.000Z' }
  ],
  'payrate.jobs.v1': [
    { id: 's1', jobId: 'p-cafe', title: 'Cafe', date: '2026-11-02', start: '09:00', end: '17:00', rate: 26.5, holiday: null, createdAt: '2026-11-02T00:00:00Z' },
    { id: 's2', jobId: 'p-del', title: 'Delivery', date: '2026-11-07', start: '18:00', end: '23:30', rate: 31, holiday: null, createdAt: '2026-11-07T00:00:00Z' },
    { id: 's3', jobId: 'p-cafe', title: 'Cafe', date: '2026-12-25', start: '08:00', end: '14:00', rate: 26.5, holiday: null, createdAt: '2026-11-07T00:00:00Z' },
    { id: 's4', jobId: 'p-cafe', title: 'Cafe', date: '2026-11-10', start: '22:00', end: '04:00', rate: 25, holiday: true, createdAt: '2026-11-07T00:00:00Z' },
    { id: 's5', jobId: 'p-del', title: 'Delivery', date: '2026-11-15', start: '10:00', end: '12:00', rate: 31, holiday: false, createdAt: '2026-11-07T00:00:00Z', seriesId: 's-abc', repeat: { mode: 'weekly', days: [0], until: '2026-11-29' } },
    { id: 's6', jobId: 'p-del', title: 'Delivery', date: '2026-11-22', start: '10:00', end: '12:00', rate: 31, holiday: null, createdAt: '2026-11-07T00:00:00Z', seriesId: 's-abc', repeat: { mode: 'weekly', days: [0], until: '2026-11-29' } },
    { id: 's7', jobId: 'p-unt', title: 'Untitled', date: '2026-12-01', start: '13:00', end: '15:00', rate: null, holiday: null, createdAt: '2026-11-07T00:00:00Z' },
    // Very old shift saved before jobs existed: only a title and rate.
    { id: 's8', title: 'Bar work', date: '2026-10-03', start: '19:00', end: '01:00', rate: 29, holiday: null, createdAt: '2026-10-03T00:00:00Z' },
    { id: 's9', title: 'Bar work', date: '2026-12-08', start: '19:00', end: '23:00', rate: 29, holiday: null, createdAt: '2026-12-08T00:00:00Z' }
  ],
  'payrate.holidays.v1': [
    { id: 'h1', date: '2026-11-04', name: 'Melbourne Cup', yearly: true }
  ],
  'payrate.settings.v1': { currency: '$', lastRate: null, region: 'AU-VIC', hiddenHolidays: ['2026-01-26'], lastJobId: 'p-cafe' },
  'payrate.installed': '1'
};
