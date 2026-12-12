# Launch guide: selling Tallyshift as a web app

This guide covers everything that has to happen outside the code. The code is ready: selling stays switched off until `config.js` has a checkout link. Until then every feature stays free, exactly as it is today.

The market research behind these choices is in [market-research.md](market-research.md), with sources. Do the steps in order.

## 1. The name: Tallyshift (checks still to do)

The app was called ShiftNote. **"ShiftNote" is a registered US trademark of ShiftNote, LLC** (Reg. 4230099, workforce software), with a "ShiftNote Schedule" app in the Australian App Store, so the app has been renamed **Tallyshift** in the code.

Before you spend money on the name (domain, business name, logo), check it by hand:

1. Search [IP Australia](https://search.ipaustralia.gov.au/trademarks/search/quick) for "Tallyshift" and close spellings (classes 9 and 42), then USPTO and WIPO. A trade mark attorney search costs far less than another rebrand. If it's clear, consider filing your own application.
2. Check that tallyshift.com / .app / .com.au are free, and search the App Store and Google Play for apps with a similar name.
3. If you have to change the name again, run `grep -rn "Tallyshift" --include=*.html --include=*.js --include=*.webmanifest --include=*.md .` and regenerate `icons/og.png` and the screenshots. **Never rename the storage keys** (`payrate.*`), or existing users lose their data.

What kept the old name on purpose: the storage keys (`payrate.*`), the folder-backup database (`shiftnote-sync`), and the repository path `/ShiftNote/` in today's URLs. Automatic backup now writes `tallyshift-backup.json`, and still reads an older `shiftnote-backup.json` if that's all it finds. People who used ShiftNote see a one-time "ShiftNote is now Tallyshift" note on Home.

## 2. Business basics (Australia)

- **ABN** (free, abr.gov.au). Register a business name with ASIC if you trade under a name other than your own.
- **GST**: you only have to register at A$75k turnover. Polar is the merchant of record and handles consumer GST/VAT on each sale. Ask an accountant how to treat the income you receive from Polar.
- **Support email**: set `supportEmail` in `config.js`. The app's Settings → Help and support then gets an "Email support" button. That email includes the app version and recent errors, never the user's shifts.
- **Fill in the legal pages**: replace every `[PLACEHOLDER]` in `privacy.html`, `terms.html` and `welcome.html` (business name, ABN, state, support email, date, number of devices, hosting provider).
  Run `grep -n "\[[A-Z ]*\]" privacy.html terms.html welcome.html` to list them. The texts match how the app works today, but they are drafts: have them reviewed if you can.

## 3. Set up payments with Polar

Why Polar: it is a merchant of record (it charges and pays GST/VAT), it pays out to Australian bank accounts, and its licence keys can be checked straight from the browser, so the app needs no server. Lemon Squeezy closes to everyone on 31 Mar 2027.

Stripe Managed Payments has lower fees (about 6.7% vs 10%+ per A$19.99 sale). The catch is that it has no licence keys, so it needs a small serverless function to issue them. Consider switching once sales justify running that function. Only `licence.js` would change.

Try everything in Polar's **sandbox** first (sandbox.polar.sh, test cards, no real money):

1. Create an organization. In Settings → Payouts, connect your bank account (Stripe Connect Express, Australia supported).
2. Create a product: **Tallyshift Pro**, **one-time** price. The research recommends **A$19.99** at launch and **A$24.99** later (US$12.99 / US$16.99). Set `price` in `config.js` to exactly what buyers see.
3. Add a **License Keys** benefit to the product:
   - Activation limit **3**. This must match `devices` in `config.js`.
   - No expiry.
   - Optional key prefix, e.g. `TALLYSHIFT`.
4. Create a **checkout link** for the product. Set the success URL to the app's Settings page, e.g. `https://kisha1206.github.io/ShiftNote/#settings`.
5. Copy your **organization ID** (Settings → General).
6. Edit `config.js`:
   ```js
   pro: {
     checkoutUrl: 'https://sandbox.polar.sh/checkout/…',   // your checkout link
     organizationId: '…',                                  // your organization ID
     price: 'A$19.99', devices: 3, freeJobs: 1,
     launchDate: '2027-01-15',   // users with data before this date get Pro free
     sandbox: true               // false for real sales
   }
   ```
7. Bump `VERSION` in `sw.js` and `version` in `config.js`, publish, then test:
   - Buy with a test card. The key arrives by email (and is in Polar's customer portal).
   - In the app: Settings → Tallyshift Pro → Enter licence key.
   - Try the key on a 4th device: it should say the limit is reached. Remove the key from a device, and refund in Polar: within a week, or straight away with "Check licence", Pro turns off with an explanation.
8. Switch to production: create the same product, benefit and checkout link in the live Polar dashboard. Put the live `checkoutUrl` and `organizationId` in `config.js`, set `sandbox: false`, and bump the versions again.

**What buyers and existing users get:**
- Free: unlimited shifts and history, 1 job, penalty rates and public holidays, clock in/out, CSV export, backup file, restore points.
- Pro: more jobs, payments received (paid vs owed), tax and super estimates, printable/PDF timesheets, automatic cloud backup.
- Data is never locked: someone who loses Pro keeps everything they have and can still export it.
- **Founding users**: anyone whose data was saved before `launchDate` gets Pro free, automatically. Set `launchDate` to the day you start selling.

## 4. Changing the web address (custom domain)

Saved data belongs to one web address. If the app moves (say to `tallyshift.app`), people opening the new address start empty unless their data is handed over. The app has a one-tap move for this. **Follow this order, or users can lose data:**

1. **Host the new address separately.** Use another GitHub repository with Pages, or Netlify or Cloudflare Pages. Do **not** add the custom domain to *this* repository: GitHub would redirect the old address straight away, and the old copies on people's phones would never get the move button.
2. On the **new** site: keep `acceptMovesFrom: ['https://kisha1206.github.io']` in `config.js`. Update the canonical and `og:` URLs in `welcome.html`. Add the new address to Dropbox's redirect URIs and Google's JavaScript origins if automatic backup is on. Point Polar's success URL at the new address.
3. On the **old** site (this repository): set `movedTo: 'https://tallyshift.app/'` in `config.js`, bump `VERSION` in `sw.js`, and publish. Home now shows "Tallyshift has a new home". One tap opens the new address and copies everything there. The user chooses whether to add the data to what's already there or replace it. Founding users keep free Pro.
4. Keep the old site up for several months. Fallbacks:
   - Export backup / Import backup works anywhere.
   - Automatic backup: connect the same Dropbox or Drive at the new address and it offers to restore.
   - On iPhone, a home-screen app opens the new address in Safari. Copy the data there, then add the new address to the home screen from Safari. If the data doesn't show in the new home-screen app, use the backup file or automatic backup.

## 5. Automatic backup providers

These are set up as described in the README ("Automatic backup").
- **Dropbox**: an app in "Development" status allows 500 users. Apply for production in the Dropbox app console before you pass that.
- **Google**: publish the OAuth consent screen ("In production"). The `drive.file` scope is non-sensitive, so no security assessment is needed, but Google may ask you to verify the app's name, logo and privacy policy URL. Use the `privacy.html` address.

## 6. Where to sell

1. **The web** (now): `welcome.html` is the landing page. Its prices and buy link come from `config.js`. When you have a domain, make it the home page.
2. **Microsoft Store** (free account): package the PWA at [pwabuilder.com](https://www.pwabuilder.com). Non-game apps may use their own checkout, so declare "third-party purchase" in Partner Center.
3. **Google Play** (later): US$25. New personal accounts need a 14-day closed test with 12 testers, and digital unlocks must use Google Play Billing in the Play version.
4. **Apple App Store**: skip it. Apple rejects repackaged websites and doesn't allow licence-key unlocks. iPhone users install from Safari (Share → Add to Home Screen), and the app shows them how.

## 7. Releasing updates

1. Change the code. Run the tests with `npm test`; they also run automatically on every pull request (GitHub Actions).
2. Bump `VERSION` in `sw.js` (and `version` in `config.js` for anything users would notice).
3. Merge into the `Shiftnote` branch. GitHub Pages publishes it, and installed apps update the next time they're opened. If someone is in the middle of a form, the update waits until they close it.

## 8. Ideas for after launch (from the research)

These are the most-asked-for features among competitors that the app doesn't have yet, roughly in order of value:
- Reminders to log shifts (Web Push).
- A financial-year (1 July) summary.
- Calendar (.ics) export.
- A "check my award minimum" feature using the Fair Work Commission's pay-rates data, which could also become a small yearly add-on.
- Allowances, and payslip comparison.
