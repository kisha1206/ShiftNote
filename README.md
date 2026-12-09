# ShiftNote: shift log and pay tracker (offline PWA)

Formerly "Payrate". Plain HTML, CSS and JavaScript. No build step, no login, no network calls for data.

## Run it
Serve this folder over HTTP(S) so the service worker can install, for example:

    python3 -m http.server 8080

Open http://localhost:8080 on your phone or computer and use "Install app" / "Add to Home Screen".
After the first load it works with no connection. Any static host (GitHub Pages, Netlify) also works.

## What it does
- **Four ways to be paid**, set on each job:
  - **Hourly**: rate per hour, weekend and public holiday penalty rates, and optional daily overtime (e.g. after 8 hours at ×1.5).
  - **Per shift**: a flat amount per shift or day, whatever its length, with penalty rates.
  - **Per unit**: piece rates such as per delivery, per bin or per item. Each shift asks how many.
  - **Fixed income**: a set amount per week, fortnight, month or year (e.g. $500 a week) with chosen working days. Log attendance each day: Worked, Paid leave, Sick leave or Unpaid leave.
- **Attendance**: a card on Home shows the days logged this period and what they have earned, with a one-tap "Worked today".
- **Payments**: when pay arrives, record the amount received against what was expected. Under- and overpayments are flagged in History → Payments.
- **Tax and super estimates**: set your usual tax rate to see an estimated take-home amount, and the super rate to see employer super.
- **Log shifts**: job, date, start and end (overnight shifts are fine), unpaid break, tips and allowances, notes, holiday switch, and optionally whether it has been paid. Shifts can repeat daily, weekly, every 2 weeks or on chosen weekdays.
- **Clock in and out**: start timing a shift from Home (or the Clock in shortcut), take breaks, then clock out. The shift opens pre-filled to check and save. A running clock survives closing the app.
- **Jobs**: each job has a pay rate and penalty rates (Saturday, Sunday and public holiday multipliers).
- **Earnings**: Week, pay period, Month, Year and All views with payout, hours, average per hour, a chart split into base pay, penalty/holiday extra and tips, a calendar, payout by job, a job filter, and upcoming shifts.
- **Pay periods and payments**: set a weekly, fortnightly or monthly pay cycle in Settings. Turn on payment tracking to see what has not been paid yet and mark shifts as paid.
- **History**: a swipeable 7-day strip, and a search by date range, single date, text in notes or job names, and job. Results export as a CSV timesheet.
- **Public holidays**: Australian national and state holidays worked out by rule for any year, plus your own.

## Pay rules
- Paid hours = (end − start) − unpaid break.
- Hourly pay = paid hours × rate × multiplier + tips and allowances. With overtime, hours past the limit in one shift are paid at the overtime rate, or at the penalty rate if that is higher.
- Per shift = amount × multiplier + tips. Per unit = units × amount + tips.
- Fixed income: the amount for a period is shared by the days logged in it. Each day earns amount ÷ max(the job's working days in that period, days logged). A full period earns exactly the amount; fewer days earn their share; extra days never earn more than the amount. Paid and sick leave count as days and unpaid leave doesn't. Weeks run Monday to Sunday; fortnights follow your pay cycle if it is fortnightly; months and years are calendar ones.
- A shift saves its job's pay type and rate when logged, so changing a job later doesn't change past shifts unless you tick "Also use this pay for the shifts already logged".
- Multiplier: the job's public holiday rate on a public holiday (default ×2), its Saturday rate on Saturdays and Sunday rate on Sundays (default ×1 each), otherwise ×1.
- The defaults are exactly how the first version paid shifts, so existing totals do not change until you set penalty rates.
- A shift keeps the rate its job had when it was saved. Changing a job's rate applies to new shifts; tick "Also use this rate for the shifts already logged" to update past ones. Penalty rates apply to all of a job's shifts.
- An end time at or before the start time means the shift ends the next day. Shifts can't overlap in time.

## Keeping data safe
Data lives in the browser's localStorage on the device. The app protects it in several ways:
- **Same storage keys as the first version** (`payrate.*`). Never rename them. New fields are optional, so data saved by any earlier version loads unchanged, and an older cached copy of the app can still read data saved by this one.
- **Restore points**: a copy of everything is kept once a day and before anything that removes or replaces a lot at once (deleting a job, importing, deleting all data, restoring). Settings → Restore points lists them. They never crowd out real data: if storage is full they are dropped first.
- **Undo** after deleting a shift or marking shifts as paid.
- **Import never silently replaces**: choose "Add to my data" (merge, no duplicates) or "Replace my data". A restore point is saved first either way.
- **Persistent storage** is requested from the browser once there are shifts, so it won't clear the data to free space.
- **Backup reminder** on Home when there has been no backup for 30 days. On iPhone home-screen apps the backup opens the share sheet (save to Files, email, etc.).
- If the device refuses to save (storage full or blocked), a warning appears and changes stay in memory so they can still be exported.
- Data that cannot be read is copied to a `…unreadable-<time>` key instead of being overwritten.
- Changes made in another tab show up automatically.

## Files
- index.html: app shell
- styles.css: look and feel, light and dark
- app.js: screens (Home, History, Jobs, Settings), pay rules, clock in/out, CSV export
- storage.js: the only place data is read or written (localStorage today), plus restore points and import/merge
- holidays-au.js: Australian public holidays worked out by rule for any year, national or per state/territory
- sw.js: offline cache. Bump VERSION in sw.js after changing any file.
- manifest.webmanifest, icons/, screenshots/: install info

## Moving to an online database later
Write a new object with the same methods as `createLocalStore()` in storage.js and assign it to `window.PayStore`.
The screens don't need changes. Export a backup from the app first to migrate existing data.

## Layout on every device
The layout uses the Bootstrap 5.3 grid and utilities (bundled in `vendor/`, so it still works offline), styled to look like the Notion app.

- Phones (iPhone, Android): one column, icon-only tab bar, sheets slide up from the bottom.
- Tablets and iPad portrait (768px and up): two columns, labelled tabs, sheets open in the centre.
- iPad landscape and larger (992px and up): wider content area, tabs show icon and label side by side.

## Install popup
The popup asks visitors to install the app each time they open the site in a browser tab, but not when the app is already installed on that device. The app knows it is installed when it has been opened from the home screen on that device, when the browser reports the install, or when Chrome lists it through `getInstalledRelatedApps()`. On iPhone, Safari keeps its storage separate from the home screen app, so the popup has an "I already have the app" link that hides it for good on that browser.
