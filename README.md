# Tallyshift: shift log and pay tracker (offline PWA)

Formerly "ShiftNote" and, before that, "Payrate". The storage keys (`payrate.*`) and the repository path (`/ShiftNote/`) keep their old names so nobody loses data or links. Plain HTML, CSS and JavaScript. No build step, no login, no network calls for data.

**Selling it:** see [docs/LAUNCH.md](docs/LAUNCH.md) (name, legal pages, Polar payments, custom domain, stores) and the research behind it in [docs/market-research.md](docs/market-research.md).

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
- **Automatic backup** (below) keeps a copy in the user's own Dropbox, Google Drive or a synced folder.

## Automatic backup
Settings → Automatic backup keeps `tallyshift-backup.json` (the same file as Export backup) in the user's own storage and updates it a few seconds after every change, plus one dated copy per day (`tallyshift-backup-YYYY-MM-DD.json`). On a new or reset phone: install the app, connect the same storage, and the app offers to bring the backup in.
- **Dropbox**: stays connected on every device, including iPhone. The file is in Dropbox → Apps → Tallyshift.
- **Google Drive**: the file is in My Drive. Google only lets a web page stay signed in for about an hour, so after that the app shows "Automatic backup is paused" with a Back up now button.
- **A folder on this computer** (Chrome and Edge on a computer): choose a folder that the Google Drive, OneDrive, iCloud or Dropbox app syncs. Needs no setup. The browser may ask again for permission after it restarts. Keeps the last 30 daily copies.

Safety: nothing is uploaded while the device has no data, so a new phone can't overwrite a good backup. If the storage already has a backup when connecting, backing up waits until the user picks Add to my data, Replace my data, or Keep only this device's data. Sign-in details stay in `payrate.sync.v1` on the device and are never put in backup files. Only the app's own files can be reached (Dropbox app folder, Google `drive.file` scope).

### Switching on Dropbox and Google Drive (one time, by the person who hosts the app)
Dropbox and Google need the app to be registered with them. It's free and gives an ID that goes in `sync-config.js`. Neither is a secret, so it's fine for it to be in the public repository. Leave one empty to hide that option.

Dropbox:
1. Go to dropbox.com/developers/apps → Create app → Scoped access → **App folder** → name it Tallyshift.
2. Permissions tab: tick `files.content.write` and `files.content.read`, then Submit.
3. Settings tab: under OAuth 2 → Redirect URIs add `https://kisha1206.github.io/ShiftNote/` (the app's address, ending in `/`).
4. Copy the **App key** into `dropboxAppKey` in `sync-config.js`.
5. While the app is in "Development" status, up to 500 Dropbox users can connect. Apply for production in the same page if more people use it.

Google Drive:
1. Go to console.cloud.google.com → create a project → APIs & Services → Library → turn on **Google Drive API**.
2. OAuth consent screen (Google Auth Platform): External, app name Tallyshift, add the scope `.../auth/drive.file`. Add yourself as a test user, or publish the app so anyone can use it (`drive.file` doesn't need Google's review).
3. Credentials → Create credentials → OAuth client ID → **Web application**. Authorised JavaScript origins: `https://kisha1206.github.io`.
4. Copy the **Client ID** into `googleClientId` in `sync-config.js`.

After editing `sync-config.js`, bump `VERSION` in sw.js so installed apps pick up the change.

## Tallyshift Pro (free and paid features)
Selling is off until `pro.checkoutUrl` is set in `config.js`; until then everything is free. When it is on:
- **Free**: unlimited shifts and history, 1 job (any pay type), penalty rates and public holidays, overtime, clock in/out, CSV timesheet, backup file, restore points.
- **Pro** (one-time, licence key from Polar, up to 3 devices): more jobs, payments received, tax and super estimates, printable/PDF timesheets, automatic cloud backup.
- Data is never locked behind Pro, and the backup file is never paywalled. Founding users (data saved before `launchDate`) get Pro free.
- The licence is checked with Polar's public licence API (no server needed), about once a week when online. Offline it stays as it was; only a definite "revoked/refunded" answer turns it off. Stored in `payrate.licence.v1`, never in backups.

## Tests
`npm test` runs every suite in `tests/` in a real browser (Playwright, installed with `npm install`). They also run on every pull request through GitHub Actions.
- legacy-data: data saved by the first version loads unchanged and pays the same, shift by shift.
- app, pay-types: the main screens and every kind of pay.
- storage-full: storage that refuses writes never damages saved data.
- backup-sync: Dropbox, Google Drive and folder backup (the cloud APIs are mocked).
- pro: free limits, licence activation, refunds, offline, founding users (Polar is mocked).
- move: handing data over to a new web address.

## Files
- index.html: app shell
- styles.css: look and feel, light and dark
- app.js: screens (Home, History, Jobs, Settings), pay rules, clock in/out, CSV export
- storage.js: the only place data is read or written (localStorage today), plus restore points and import/merge
- sync.js: automatic backup to Dropbox, Google Drive or a folder; sync-config.js: the Dropbox app key and Google client ID
- holidays-au.js: Australian public holidays worked out by rule for any year, national or per state/territory
- config.js: product settings (version, support email, Pro and Polar, moving address). boot.js: error log for support, service worker updates.
- licence.js: Tallyshift Pro licences (Polar)
- welcome.html, welcome.js, site.css: the website (landing page with pricing). privacy.html, terms.html: privacy policy, terms and refunds. 404.html: missing pages.
- docs/: launch guide and market research. tests/: browser tests.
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
