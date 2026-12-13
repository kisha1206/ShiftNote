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

Polar's fees for a new account (Starter plan, no monthly fee): **5% + US$0.50** per sale, **+1.5%** for cards issued outside the US (so most Australian buyers), worked out on the price including GST. On A$19.99 that's roughly A$2.50 per sale. Payouts cost 0.25% + US$0.25 each, plus a currency-conversion fee. Polar keeps your balance in US dollars and converts each sale when it happens.

### 3a. Before you start, have these ready

- **A support email address** you'll answer. Polar verifies it, and it goes in `config.js` and on the legal pages.
- **Your ABN and business name**, filled into `privacy.html` and `terms.html`. Polar's review checks that your website loads, and a page that still shows `[BUSINESS NAME]` doesn't look trustworthy.
- **Photo ID** (passport or driver licence) for Stripe Identity, and your **bank account** details.

### 3b. Practise in the sandbox (no real money)

The sandbox is a separate Polar with its own login, organization and products: [sandbox.polar.sh/start](https://sandbox.polar.sh/start). Test card: **4242 4242 4242 4242**, any future expiry date, any CVC. In the sandbox, emails only go to members of your organization.

1. **Organization.** Create one called Tallyshift. In **Settings → Payments**, set **Default payment currency** to **AUD**.
2. **Product.** Go to **Products → New product**:
   - Name: **Tallyshift Pro**. Description, at least 30 characters, e.g. "Unlock more jobs, automatic cloud backup, PDF timesheets, payments tracking and take-home pay estimates. Pay once, use it on up to 3 devices."
   - Pricing: **one-time**, **A$19.99** (A$24.99 after launch). Set `price` in `config.js` to exactly what buyers see.
3. **Licence keys.** On the product, add a **License Keys** benefit:
   - **Limit activations: 3.** This must match `devices` in `config.js`.
   - **Expires: never.** Leave **Limit usage** off.
   - **Key prefix:** `TALLYSHIFT` (optional).
   - Turn on **"Enable user to deactivate instances via Polar"**, so buyers can free a device slot from the customer portal as well as from the app.
4. **Checkout link.** Go to **Catalog → Checkout Links → New**, choose the product, and set the **Success URL** to:
   `https://kisha1206.github.io/ShiftNote/?checkout_id={CHECKOUT_ID}`
   Type `{CHECKOUT_ID}` exactly as shown: Polar fills it in. When buyers come back, the app thanks them and shows where to get their key. Copy the link from the **Link** tab.
5. **Copy these values:**
   - **Organization ID:** Settings → General → Organization ID.
   - **Customer portal address:** normally `https://sandbox.polar.sh/<your-org-slug>/portal` in the sandbox and `https://polar.sh/<your-org-slug>/portal` in production (the slug is in Settings → General). Open it in a private window to check it asks for an email.
   - Optionally, the licence-key **benefit ID**. You only need it if you sell other products with licence keys.
6. **Edit `config.js`:**
   ```js
   supportEmail: 'help@yourdomain',
   pro: {
     checkoutUrl: '…',                                       // the checkout link you copied
     organizationId: '…',                                    // Settings → General
     benefitId: '',
     portalUrl: 'https://sandbox.polar.sh/your-slug/portal',
     price: 'A$19.99', devices: 3, freeJobs: 1,
     launchDate: '2027-01-15',   // people with data saved before this date get Pro free
     sandbox: true               // false for real sales
   }
   ```
   Bump `VERSION` in `sw.js` and `version` in `config.js`, then publish.
7. **Test it end to end:**
   - Buy with the test card. You land back in the app on the "Thank you" screen. Open the customer portal, copy the key, and paste it in.
   - Activate the same key on 3 devices or browsers. A 4th should say the limit is reached. Remove it from one device (Settings → Tallyshift Pro), and the 4th then works.
   - Refund the order in Polar with **revoke benefits** ticked (it's ticked by default for one-time purchases). Within a week, or straight away with "Check licence" in the app, Pro turns off with an explanation, and no data is lost.

### 3c. Go live

1. In the **production** dashboard ([polar.sh](https://polar.sh)), create the organization, product, licence-key benefit and checkout link again, exactly as above.
2. Complete Polar's account review. It needs all of these: the product and its checkout link, **identity verification** (Stripe Identity: photo ID and a selfie), a connected **payout account** (Stripe Connect Express, which supports Australian individuals and businesses), a **website** starting with `https://` that loads publicly (use `https://kisha1206.github.io/ShiftNote/welcome.html`), and a **verified support email**. Then press **Submit for review**. The automated review usually takes a minute or two.
3. Put the live `checkoutUrl`, `organizationId` and `portalUrl` in `config.js`, set `sandbox: false`, set `launchDate` to the day you start selling, bump both versions, and publish.
4. Buy it once yourself with a real card, then refund yourself, to check the whole flow.
5. Withdrawals are manual: Polar → Finance → Payouts.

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
