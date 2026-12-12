# ShiftNote: market research for a paid launch

> **Note:** the app has since been renamed **Tallyshift** (see section 7 and [LAUNCH.md](LAUNCH.md), step 1). This report is kept as written, so it still says ShiftNote.

*Research date: 12 December 2026. Every source below was accessed on that date. Prices are in the currency the source shows. App Store and Google Play prices were read from the **Australian storefront (AUD)** unless marked USD. Prices and policies change often, so check them again before launch. Where something could not be confirmed, the report says so.*

---

## 1. Executive summary

- **The name "ShiftNote" is already taken, so don't launch under it.** ShiftNote, LLC owns a live US trademark for **SHIFTNOTE**: US Serial 85575286, registered 23 Oct 2012 and renewed 8 Feb 2023. It covers Class 42 "Software as a service (SAAS) services featuring software for use in work force, operations, and sales management" ([USPTO TSDR](https://tsdr.uspto.gov/statusview/sn85575286)). The company still runs shiftnote.com (it now redirects to shiftforce.com), sells the "ShiftNote Manager Logbook" ([ShiftForce](https://www.shiftforce.com/shiftnote-restaurant-manager-log-book)) and has an iPhone app in the **Australian** App Store called "ShiftNote Schedule" that handles employee shifts ([App Store AU](https://apps.apple.com/au/app/shiftnote-schedule/id6503695141)). The overlap is direct: same word, same field (workforce and shift software), same customers (hospitality). I could not run an IP Australia search because the register blocked automated queries, so check it by hand. A rename is advisable either way. Candidate names are in section 7.
- **The market is crowded but split up.** Global hours trackers have strong ratings: Timesheet (aadhk) has 1M+ installs at 4.8★, Hours Tracker (Cribasoft) 4.7★, and Supershift 1M+ installs at 4.7★. None of them understands Australian penalty rates or state public holidays. The Australian apps that do (MyRoster, Shift It, RosterMateAU, ShiftTrak, ShiftSavvy, DiT Pay Check) are mostly new, iOS-only or niche (nursing and doctors), and nearly all charge subscriptions. The free government app, Fair Work's Record My Hours, rates 2.4★ on iOS and 2.9★ on Android. Its reviews complain about data loss and that it does not calculate pay.
- **Users complain about the same things over and over:** subscriptions replacing one-time purchases, free tiers that cap history (for example "21 days of entries"), full-screen ads, **data loss after updates**, and no way to handle complicated Australian pay (rates that differ by day, allowances, the financial year starting 1 July). ShiftNote already answers several of these: offline-first, no account, data on the device, and automatic backup to the user's own cloud drive.
- **Pricing recommendation:** a free tier plus a **one-time Pro unlock of A$24.99 / US$16.99**, with a launch price of **A$19.99 / US$12.99**. Optionally, add a cheap yearly "Award rates" add-on later if you build Fair Work award-rate lookups, because award rates change every 1 July. This undercuts the Australian lifetime prices on the stores (A$49.99–A$99.99) and is about one year of a typical subscription. It is also high enough that payment fees stay under about 10%.
- **Payment provider recommendation: Stripe Managed Payments**, using a Stripe Payment Link plus a tiny serverless function that issues a signed licence. Stripe acts as merchant of record and handles GST, VAT and sales tax. It became generally available in **Australia on 22 April 2026** and works with Payment Links. It is the cheapest merchant-of-record option for Australian card sales (3.5% plus normal Stripe processing). **Lemon Squeezy is not an option:** it closed to new sign-ups on 16 Nov 2026 and shuts down on 31 Mar 2027. If you want **no backend at all**, use **Polar**. It is a merchant of record, pays out to Australia, and its licence-key validation endpoint works from a browser without a secret key (I tested the CORS behaviour). It costs a few points more per sale.
- **Before launch:** get an ABN (free), a privacy policy, terms, and a refund policy that respects the Australian Consumer Law (no "no refunds" wording), plus a support email. GST registration is only required once your GST turnover reaches **A$75,000**.

---

## 2. Recommendations (decision list)

| Decision | Recommendation | Why (details in later sections) |
|---|---|---|
| **Name** | Rename before launch. Shortlist: **Tallyshift**, **ShiftLedger**, **PayDiary** (more in section 7). Have IP Australia and USPTO searched properly before buying domains. | The SHIFTNOTE US registration is live, and the same company has an AU App Store app in the same field. |
| **Business model** | Freemium with a **one-time Pro unlock**. No ads, no tracking. | Subscription fatigue and ads are the top complaints. A static PWA has no running server costs to justify a subscription. |
| **Price** | Pro **A$24.99 / US$16.99** (launch **A$19.99 / US$12.99**). Optional later: an "Award rates" yearly add-on of about **A$7.99/yr**, only if you ship automatic Fair Work award rates. | Competitors charge A$14.99–A$69.99/yr or A$39.99–A$99.99 lifetime. Fixed per-transaction fees make prices under about A$10 inefficient. |
| **Free vs Pro** | **Free:** one job, unlimited shifts and history, hourly pay, AU public holidays and penalty multipliers, timer, pay-period totals, CSV export, manual backup file. **Pro:** multiple jobs, per-shift / per-unit / fixed income, payments ledger (paid vs owed), tax and super estimates, overtime rules, automatic Dropbox/Drive backup, PDF timesheet/invoice, financial-year reports, themes. | Never lock users out of their own data or history, which is a common complaint. Put the time-saving and money-tracking features behind Pro. |
| **Payments** | **Stripe Managed Payments** (Payment Link) + small function (Cloudflare Worker / Netlify / Vercel) → Ed25519-signed licence checked offline in the app. Fallback with no backend: **Polar** licence keys. | Merchant of record, available in AU since Apr 2026, lowest fees. The licence check works offline. |
| **Distribution** | Sell on the web first. Add **Microsoft Store** (free individual registration; non-game apps may use their own payment). Treat **Google Play** (US$25 plus closed testing with 12 testers for 14 days; Play Billing rules) as phase 2. Skip the **iOS App Store**: iPhone users install the PWA from Safari. | Apple guideline 4.2 rejects repackaged websites, and 3.1.1 bans licence-key unlocks. |
| **Product gaps to close first** | PDF timesheet export, reminders (Web Push), .ics calendar export, financial-year summary, casual-loading-aware penalty rules, allowances, a backup health check, an "award check lite" against the Fair Work Commission's Modern Awards Pay Database API. | These are table stakes among competitors or explicit user requests (section 5). |

---

## 3. Competitor landscape

### 3.1 Competitor table

Prices are from the AU storefront in AUD unless marked otherwise. Ratings and installs were read on 12 Dec 2026.

| # | App | Platform | Pricing (actual) | Key features | Standout | Complaints / weaknesses | Rating / installs |
|---|---|---|---|---|---|---|---|
| 1 | **Hours Tracker: Time Tracking** (Cribasoft) | iOS, Watch | Free tier: 3 jobs, 21 days of entries. Premium A$7.99/mo or A$49.99/yr. Unlimited A$9.99/mo or A$79.99/yr ([App Store AU](https://apps.apple.com/au/app/id336456412)). US: $3.99/mo, $29.99/yr ([App Store US](https://apps.apple.com/us/app/336456412)). | Timers, geofence clock-in reminders, daily/weekly OT, tips, mileage, pay periods, CSV, Face ID, cloud backup | Mature, rich OT and geofencing | Users must pay to keep records past 21 days. Users ask for a **financial-year (1 July) range for AU** and different rates by weekday. Moved from a one-time US$15 Pro to subscriptions ([reviews via search summary](https://apps.apple.com/ca/app/id336456412)). | 4.7★ (1.9K AU ratings) |
| 2 | **Timesheet: Work Hours Tracking** (aadhk) | Android | IAPs A$1.59–A$44.99 per item ([Google Play](https://play.google.com/store/apps/details?id=com.aadhk.time&hl=en_AU)) | Hours, earnings, invoices, widget | No forced cloud, rich features | Recent reviews (Nov–Dec 2026): widget vanished after an update. One user says they paid in 2022 and is now being asked to pay again and to consent to third-party data sharing. | **4.8★, 65K reviews, 1M+ installs** |
| 3 | **Work Hours Tracker & Payslip** (trasco) | Android | IAPs A$3.99–A$37.99 ([Google Play](https://play.google.com/store/apps/details?id=trasco.crist.calculadorajornada&hl=en_AU)) | Overtime and penalty-rate shifts, **payslip comparison** | Payslip check | Generic (originally Spanish), not AU-award-aware (from listing) | 4.4★, 13.4K reviews, 1M+ |
| 4 | **Hours Keeper: Time Tracker** (Beesoft) | iOS | Premium A$2.99/mo, A$10.99/3 mo, A$22.99–A$32.99/yr. One-time upgrades A$39.99–A$59.99. Pro A$49.99 ([App Store AU](https://apps.apple.com/au/app/id563155321)) | Multi-client hours, timesheets, **PDF invoices, payment tracking**, OT, CSV, sync | Invoicing and "paid" tracking | **Full-screen ads every 30–40 s.** Legacy one-time buyers pushed to subscriptions. Data-loss reports ([search summary](https://apps.apple.com/nl/app/hours-keeper/id563155321?l=en)) | 4.2★ (150 AU) |
| 5 | **Supershift** (Supershift GmbH) | iOS, Android | Pro A$4.99/mo, **A$14.99/yr**, **A$59.99 lifetime** ([App Store AU](https://apps.apple.com/au/app/id1104165041)). Contains ads (Android) ([Google Play](https://play.google.com/store/apps/details?id=app.supershift&hl=en_AU)) | Rotating roster calendar, earnings, **penalty rates**, OT, widgets, PDF (Pro), calendar sync | Best-in-class shift calendar and widgets | Reports "don't work for pay calculation" with complex pay (18 Nov 2024). Users ask for on-call and **meal allowance** rates (3 Jan 2025). | 4.8★ (4.6K AU iOS); 4.7★, 32K reviews, 1M+ Android |
| 6 | **ServerLife: Income Insights** (MZBApps) | iOS, Android | US: Premium $2.99/mo or $19.99/yr (plus other tiers), remove ads $0.99/mo ([App Store US](https://apps.apple.com/us/app/id1098987860)). Android A$1.79–A$46.99 ([Google Play](https://play.google.com/store/apps/details?id=com.mzbapps.serverlife&hl=en_AU)) | Tips/income tracking, pay periods, **entry reminders**, forecasting, deliveries, mileage | Tips and forecasting for hospitality | Reminders unreliable (older review), US-centric | 4.8★ (10K US); 100K+ Android |
| 7 | **MyRoster – For Shift Workers** (AU) | iOS | Subscription required after trial: A$6.99/mo, **A$69.99/yr**, family A$9.99/mo or A$99.99/yr ([App Store AU](https://apps.apple.com/au/app/id6745118804)) | **Award/EBA pay calc** (penalties, OT, allowances, tax), roster photo scan, AI payslip check, Watch | Most complete AU award engine, nurse-focused | Expensive, iOS-only, mostly healthcare awards | 4.8★ (84) |
| 8 | **Shift It – Shift Work Calendar** (AU) | iOS | Free + Pro A$4.99/mo, A$39.99/yr, **A$99.99 lifetime** ([App Store AU](https://apps.apple.com/au/app/id6478290000)) | **Roster spreadsheet import**, widgets, Live Activities. Pro: pay check against AU awards/EBAs (incl. hospitality, fast food, SCHADS), **payslip comparison**, PDF/CSV, multiple employers | Roster import plus award pay rules | Listing says "Contains Advertising" while the description says "no ads". Small user base. | 5.0★ (22) |
| 9 | **RosterMateAU** (AU) | iOS | A$4.99/mo or **A$49.99 lifetime** ([App Store](https://apps.apple.com/app/id6761872087)) | Penalty multipliers ×1.5/×2/×2.5, on-call, TOIL, payslip with ATO tax + LITO + Medicare, PDF payslip, leave | AU tax/payslip | Uses **11.5% super** (FY24-25); the rate has been 12% since 1 Jul 2025 ([ATO](https://www.ato.gov.au/businesses-and-organisations/small-business-newsroom/the-final-sg-rate-increase-is-coming-on-1-july)). No ratings yet. | No rating |
| 10 | **ShiftTrak: Shift Pay Tracker** (AU) | Android | 14-day trial, IAPs A$4.49–A$39.99 ([Google Play](https://play.google.com/store/apps/details?id=com.shifttrack.shift_track&hl=en_AU)) | Penalty rates, OT, tax, take-home, offline on device ([AppGoblin](https://appgoblin.info/apps/com.shifttrack.shift_track)) | Closest Android analogue to ShiftNote | Tiny user base | 5.0★ (9), 100+ installs |
| 11 | **Record My Hours** (Fair Work Ombudsman) | iOS, Android | **Free** ([App Store AU](https://apps.apple.com/au/app/id1166423759)) | Geofenced automatic recording, manual entry, multiple jobs, PDF export (v2.4), payslip photos, backup | Government-backed, free | **No pay calculation.** Data lost in the 2024 rebuild ("WARNING – RECORDS LOST", 28 Nov 2024). Unreliable geofencing (18 Dec 2025). The rebuild did not migrate old data ([FWO](https://www.fairwork.gov.au/tools-and-resources/record-my-hours-app)). | **2.4★ iOS (88)**; 2.9★, 10K+ Android ([Google Play](https://play.google.com/store/apps/details?id=au.gov.fairwork.recordmyhours&hl=en_AU)) |
| 12 | **ShiftPocket** (Zhizhan Studio) | Android | Free (current period only). Pro US$3.99/mo, US$19.99/yr, **US$49.99 lifetime** ([site](https://zhizhanstudio.com/shiftpocket/)) | Planned vs actual shifts, differentials, paycheck comparison, PDF/CSV (Pro), data on device | Same "personal, on-device" pitch as ShiftNote | Free tier limited to the current pay period. Not AU-specific. | n/a |

**Free substitutes worth knowing:** the Fair Work Ombudsman's **Pay and Conditions Tool (PACT)** calculates minimum award pay, penalties and allowances for free ([calculate.fairwork.gov.au](https://calculate.fairwork.gov.au)). Niche AU apps include **DiT Pay Check** (doctors' EBA; A$2.49/mo, A$24.99/yr, 5.0★ from 9 ratings) ([App Store AU](https://apps.apple.com/au/app/dit-pay-check/id1496583518)) and **ShiftSavvy** (AU shift pay, on-device, v1.3, 3 Dec 2026; price not confirmed) ([mirror listing](https://iphoneaddict.fr/apps/finance/shiftsavvy-425.html)). In the US, **WageWatch** pitches underpayment checking ([App Store](https://apps.apple.com/app/id6744068979)). In AU, the union **Hospo Voice** offers pay-check and hours-recording tools to members ([United Workers Union](https://unitedworkers.org.au/archive/unions-mobilise-ai-to-turn-the-tables-on-wage-theft-in-hospitality/)).

**Limits of this research:** I could not retrieve Reddit threads. Web search returned none, and Reddit's API refused unauthenticated requests. Complaints therefore come from App Store and Google Play reviews. Review dates are as shown on each store page. Some iOS pages show only "x days ago" for update dates.

### 3.2 What the landscape tells us

1. **Nobody combines all of these:** offline/no account, AU penalty rates and public holidays, cross-platform (web, Android, iOS, desktop), and a one-time price. AU award apps are iOS-only subscriptions. Cross-platform global apps don't understand AU pay.
2. **Price anchors in AUD:** subscriptions run A$14.99–A$79.99/yr (Supershift A$14.99, DiT A$24.99, Shift It A$39.99, HoursTracker A$49.99, MyRoster A$69.99). Lifetime unlocks run **A$49.99–A$99.99** (RosterMateAU A$49.99, Hours Keeper Pro A$49.99, Supershift A$59.99, Shift It A$99.99).
3. **Trust is a differentiator.** Data-loss stories (Record My Hours, Hours Keeper) and data-sharing prompts (Timesheet) make "your data never leaves your device, and it backs itself up to *your* Drive or Dropbox" a credible headline.

---

## 4. Gaps and differentiators

### 4.1 What users complain about, and how ShiftNote can win

| Pain (evidence) | ShiftNote angle |
|---|---|
| **Subscriptions replacing one-time purchases.** HoursTracker went from a US$15 one-time Pro to US$29.99–US$59.99/yr. Hours Keeper legacy buyers felt abandoned. A Timesheet buyer from 2022 was asked to pay again ([search summary of App Store reviews](https://apps.apple.com/us/app/hours/id895933956); [Google Play reviews](https://play.google.com/store/apps/details?id=com.aadhk.time&hl=en_AU)) | One-time unlock and a public "no subscription for core features" promise |
| **History paywalls.** HoursTracker free tier keeps 21 days; ShiftPocket free covers the current period only | Unlimited history in the free tier |
| **Ads.** Hours Keeper shows full-screen ads every 30–40 s. Supershift and Shift It contain ads | No ads, no trackers. Say so on the landing page. |
| **Data loss after updates.** Record My Hours (2024 rebuild; complaints in Nov 2024 and Dec 2025), Hours Keeper | Automatic backup to the user's own cloud, a "last backup" health indicator, restore tested on install, versioned backup files |
| **Complex AU pay not supported.** Different weekday rates, allowances (meal, on-call), financial-year ranges (HoursTracker and Supershift reviews) | Per-day and per-time-band rate rules, allowances, FY (1 Jul–30 Jun) reports, state public holidays |
| **Not knowing whether you're underpaid.** Underpayment is widespread in hospitality. A Shiftly blog reports Fair Work audits finding 22 of 28 venues underpaying ([Shiftly](https://www.shiftly.au/blog/fair-work-checked-28-venues-and-22-were-underpaying-the-two-lines-to-check-on-yo); secondary source) | "Paid vs owed" ledger plus a payslip comparison view. Later: an award minimum check via the FWC API (section 4.3) |

### 4.2 Table-stakes features ShiftNote may be missing

| Feature | Who has it | Priority for ShiftNote | PWA feasibility |
|---|---|---|---|
| **PDF timesheet / invoice export** | Record My Hours (PDF from v2.4), Hours Keeper (PDF invoices), Shift It Pro, Supershift Pro, ShiftPocket Pro, RosterMateAU (PDF payslip) | **High** (Pro) | Easy (client-side PDF) |
| **Reminders** (clock-in/out, "log your shift", payday) | HoursTracker (geofence), ServerLife (entry reminders) | **High** | Web Push works for home-screen web apps on iOS 16.4+ ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)), but **needs a push server**. Local-only alternatives: calendar (.ics) reminders, or the app badge ([WebKit badging](https://webkit.org/blog/14112/badging-for-home-screen-web-apps/)). Geofencing is not possible in a PWA. |
| **Roster import / calendar export** | Shift It (spreadsheet import), MyRoster (photo scan), Supershift (calendar export) | Medium: .ics export first, CSV roster import second | Easy |
| **Payslip check** | Shift It Pro, MyRoster (AI), Work Hours Tracker & Payslip | Medium-high: an "expected vs paid" per-period comparison fits the ledger | Easy |
| **Award-rate / underpayment check** | MyRoster, Shift It (selected awards); free PACT | Medium (phase 2): see 4.3 | Needs data updates |
| **Tips** | HoursTracker, ServerLife | Low-medium (gig and hospitality; tips are less common in AU) | Easy |
| **Allowances / on-call / TOIL** | RosterMateAU, MyRoster, DiT | Medium | Easy |
| **Widgets / Live Activities / Watch** | Supershift, Shift It, HoursTracker | Can't match in a PWA. Lean on a fast-loading home-screen app with an app badge instead. | Not feasible (iOS) |
| **Dark mode** | Most apps | **High** (cheap) | Easy |
| **Multi-currency** | Few | Low. Useful for working-holiday makers, but set one currency per job. | Easy |
| **Passcode / biometric lock** | HoursTracker | Low-medium | WebAuthn is possible but fiddly |

### 4.3 A differentiator worth considering: award minimum check

The Fair Work Commission runs a free **Modern Awards Pay Database (MAPD) API**. It has been live since 20 March 2023 and exposes minimum, penalty, overtime and casual rates for modern awards, with change notifications. You register at the developer portal ([FWC developer portal](https://developer.fwc.gov.au/); [FWC news](https://web-prd.fwc.gov.au/about-us/news-and-media/news/api-modern-awards-pay-database-now-available); [FWC page](https://www.fwc.gov.au/agreements-awards/awards/modern-awards-pay-database/modern-awards-pay-database-api)). A static PWA can't safely hold an API key. Instead, publish a monthly or 1-July JSON snapshot of popular awards (Hospitality General, Restaurant, Fast Food, Retail, Clerks) alongside the app. That lets you offer "check my rate against the award minimum" with a clear disclaimer. Rules to get right:

- **Casual penalty percentages already include the 25% casual loading.** Under the Hospitality Award, casual rates are 125% midweek, 150% Saturday, 175% Sunday and 250% public holiday. Penalties are not cumulative ([RosterElf HIGA guide](https://www.rosterelf.com/guides/award-rates/hospitality); [Shiftly](https://www.shiftly.au/blog/hospitality-s-lowest-award-rates-went-up-6-on-1-july-2026-not-4-75)). Check these against the award text and Fair Work pay guides.
- **Award rates change every 1 July.** That ongoing maintenance is the only real justification for a recurring charge (the optional "Award rates" add-on).
- **Super estimates should use 12%.** That has been the SG rate since 1 Jul 2025 and stays at 12% for 2026–27. "Payday Super" applies from 1 Jul 2026 ([ATO](https://www.ato.gov.au/businesses-and-organisations/small-business-newsroom/the-final-sg-rate-increase-is-coming-on-1-july)).

---

## 5. Pricing

### 5.1 What comparable apps charge (AUD, AU storefront unless noted)

| Model | Examples |
|---|---|
| Subscription only | MyRoster A$6.99/mo or A$69.99/yr; DiT A$2.49/mo or A$24.99/yr; HoursTracker A$7.99–A$9.99/mo or A$49.99–A$79.99/yr |
| Subscription + lifetime | Supershift A$14.99/yr or A$59.99 lifetime; Shift It A$39.99/yr or A$99.99 lifetime; RosterMateAU A$4.99/mo or A$49.99 lifetime; ShiftPocket US$19.99/yr or US$49.99 lifetime |
| One-time | Hours Keeper Pro A$49.99 (also sells subscriptions); HoursKeeper (different app) US$4.99 one-time, iOS ([App Store](https://apps.apple.com/us/app/-/id6473959611)) |
| Free | Record My Hours, PACT (government) |

### 5.2 Which model fits a web-sold PWA

- **One-time unlock (recommended).** A static PWA with on-device data has almost no marginal cost per user. Cloud backup goes to the user's own storage, so you pay nothing for it. A one-time price matches the anti-subscription sentiment above and makes a clean marketing contrast. The downside is that revenue depends on new users. Offset this with paid major versions every 2–3 years, or the optional add-on.
- **Subscription.** This is only justified if you add something with ongoing cost, such as award-rate data maintenance, a push-notification server, or sync. Keep it optional.
- **Freemium is essential for distribution.** Word of mouth among casual workers depends on a genuinely useful free tier.

### 5.3 Fees at different price points (why not A$4.99)

Fixed per-transaction fees (A$0.30–US$0.50) take a large share of small prices. Approximate fees on a sale, before income tax:

| Provider | A$19.99 sale to an AU card | US$12.99 sale to a non-US card |
|---|---|---|
| **Stripe Managed Payments** (3.5% MP on the tax-inclusive total + AU processing 1.65% + A$0.30 domestic / 3.5% + A$0.30 international) ([Stripe AU MP pricing](https://stripe.com/au/managed-payments/pricing); [Stripe AU pricing](https://stripe.com/au/pricing); [Stripe support](https://support.stripe.com/questions/managed-payments-pricing)) | ≈ A$1.33 (6.7%) | ≈ 7% + A$0.30 plus any currency conversion. Stripe flags lower international card pricing from 1 Apr 2027. |
| **Paddle** 5% + US$0.50 ([Paddle](https://www.paddle.com/pricing)) | ≈ 8–9% | ≈ US$1.15 (8.8%). Paddle says products **under US$10 may get different pricing**. |
| **Polar** Starter 5% + US$0.50, +1.5% non-US cards, plus payout fees (US$2/mo active + 0.25% + US$0.25 per payout) and 1% FX ([Polar pricing](https://polar.sh/resources/pricing)) | ≈ 10% + payout costs | ≈ US$1.34 (10.3%) + payout costs |
| **Gumroad** 10% + US$0.50 **plus** card processing 2.9% + US$0.30 ([Gumroad pricing](https://gumroad.com/pricing); [Gumroad help](https://gumroad.com/help/article/66-gumroads-fees.html)) | ≈ 17–19% | ≈ US$2.48 (19%) |

At A$4.99 the same fees would be about 11–25%, so don't go that low. Prices around A$15–A$30 keep merchant-of-record fees in single digits.

### 5.4 Recommended split and prices

**Free ("ShiftNote Basic"):** one job; unlimited shifts and history; hourly pay; AU public holidays (all states) with Sat/Sun/holiday multipliers; clock in/out timer; weekly, fortnightly or monthly pay-period totals; CSV export; manual backup/restore file; dark mode.

**Pro (one-time):**
- multiple jobs;
- per-shift, per-unit and fixed weekly/fortnightly/monthly income with attendance;
- overtime rules;
- payments-received ledger (paid vs owed) and payslip comparison;
- tax and super estimates;
- **automatic backup** to Dropbox, Google Drive or a synced folder;
- PDF timesheet and invoice export;
- financial-year and custom-range reports;
- .ics export, themes;
- every future 1.x feature included.

| Tier | AUD (GST-inclusive display) | USD | Notes |
|---|---|---|---|
| Free | A$0 | US$0 | |
| **Pro, one-time (launch)** | **A$19.99** | **US$12.99** | First 3 months / first 1,000 buyers |
| **Pro, one-time (regular)** | **A$24.99** | **US$16.99** | About half the cheapest AU lifetime competitor (A$49.99) |
| Optional later: "Award rates" add-on | A$7.99/yr | US$4.99/yr | Only if you ship maintained award-rate data. Never required for core features. |

Reasoning: (1) about A$20–25 is roughly one year of a mid-priced competitor subscription and a third to a half of competitors' lifetime prices. (2) It keeps merchant-of-record fees at about 7–10%. (3) USD pricing slightly above the exchange rate allows for the US being a less targeted market and for tax-exclusive US pricing. With Stripe Managed Payments, you can let Adaptive Pricing localise currencies ([Stripe MP changelog](https://docs.stripe.com/payments/managed-payments/changelog)). (4) Offer a **14-day refund, no questions asked**. It builds trust for a new brand and sits above Australian Consumer Law obligations.

---

## 6. Taking payment for a static PWA

### 6.1 Comparison

| | **Stripe Managed Payments** | **Stripe (standard, you are the merchant)** | **Polar** | **Paddle** | **Gumroad** | **Lemon Squeezy** | **Dodo Payments** | **Creem** |
|---|---|---|---|---|---|---|---|---|
| **Merchant of record (handles GST/VAT)** | **Yes.** Stripe handles indirect tax in 80+ countries ([docs](https://docs.stripe.com/payments/managed-payments)). Invoices are issued by "Sold through Link" ([changelog](https://docs.stripe.com/payments/managed-payments/changelog)). | **No.** You are liable. Stripe Tax is an optional add-on at 0.5%/txn ([Stripe AU](https://stripe.com/au/pricing)). | Yes ([pricing](https://polar.sh/resources/pricing)) | Yes ([pricing](https://www.paddle.com/pricing)) | Yes since 1 Jan 2025 ([pricing](https://gumroad.com/pricing)) | Yes, but shutting down | Yes ([pricing](https://dodopayments.com/pricing)) | Yes (per vendor) |
| **Fees** | 3.5% + Stripe processing (AU: 1.65% + A$0.30 domestic; 3.5% + A$0.30 international). US$15 dispute fee | 1.65% + A$0.30 domestic; 3.5% + A$0.30 international | 5% + 50¢ (Starter) + 1.5% non-US + payout and FX fees. $15/dispute | 5% + 50¢. Small products may differ | 10% + 50¢ + processing (2.9% + 30¢) | n/a (closed) | 4% + 40¢, +1.5% international, $1/refund, $30/dispute; payout fee unclear | 3.9% + 40¢ ([Creem blog](https://creem.io/blog/best-merchant-of-record-saas-2026); vendor claim) |
| **AU sole trader can sell** | **Yes.** AU added at GA on **22 Apr 2026** ([changelog](https://docs.stripe.com/payments/managed-payments/changelog); [eligibility](https://docs.stripe.com/payments/managed-payments/eligibility)). Subject to Stripe's eligibility review. | Yes | **Yes.** Payouts via Stripe Connect Express, Australia listed ([Polar docs](https://polar.sh/docs/merchant-of-record/supported-countries.md)) | Yes. Individuals and sole traders skip business verification, but domain review and ID are required ([Paddle help](https://www.paddle.com/help/start/account-verification/what-is-business-verification)) | Yes (payout by bank or PayPal) | **No new sign-ups** | **Not confirmed** for AU sellers | Not confirmed |
| **Payment Links / hosted checkout** | Checkout + **Payment Links** ([docs](https://docs.stripe.com/payments/managed-payments/use-payment-links.md)) | Yes | Yes | Paddle.js overlay | Yes | – | Yes | Yes |
| **Licence keys** | **No native licence keys.** Build your own: webhook or success page → function → signed licence. LS migrants are told MP lacks licence-key fulfilment ([TechStartups](https://techstartups.com/2026/11/16/stripe-shuts-down-lemon-squeezy-just-two-years-after-acquisition-giving-businesses-until-march-2027-to-migrate)) | No | **Yes**, built in ([Polar docs](https://polar.sh/docs)) | Not native in Paddle Billing as far as I could confirm (Paddle help mentions checkout-issued licence codes; legacy SDKs) ([Paddle help](https://paddle.com/help/start/intro-to-paddle/selling-a-mac-app-with-trials-and-licensing)) | **Yes** (basic) | Yes (until shutdown) | **Yes** ([pricing](https://dodopayments.com/pricing)) | Yes per some sources, disputed |
| **Verify from a browser without a secret key (CORS)** | **No.** Checkout Session lookup needs the secret key, so you need a serverless function. | No (same) | **Yes.** `POST api.polar.sh/v1/customer-portal/license-keys/validate` returns `Access-Control-Allow-Origin: *` and needs no auth (only organization_id + key). *Tested 12 Dec 2026.* | No (server API key) | **Yes.** `POST api.gumroad.com/v2/licenses/verify` returns ACAO `*` and needs no auth (product_id + license_key). *Tested 12 Dec 2026.* | Was yes (`/v1/licenses/validate`, ACAO `*`, tested), but the service ends 31 Mar 2027 | **Yes.** `/licenses/validate` reflects the origin and returned `{"valid":false}` without auth. *Tested 12 Dec 2026.* | **No.** Returned 401 "API Key is missing". *Tested 12 Dec 2026.* |
| **2026 status** | **GA since 22 Apr 2026.** "All digital businesses can now use Managed Payments" ([Stripe Sessions 2026](https://stripe.com/au/blog/everything-we-announced-at-sessions-2026), 29 Apr 2026) | Stable | Active. New pricing plans for orgs created on or after 27 May 2026. | Active | Active. Minimum payout raised to $100 in Mar 2026 ([secondary](https://roo.beehiiv.com/p/gumroad-fees-2026)) | **Shutting down:** new sign-ups closed 16 Nov 2026, payments stop **31 Mar 2027**, migration to Stripe MP from 2 Dec 2026 ([Lemon Squeezy](https://www.lemonsqueezy.com/blog/2026-update); [TechStartups](https://techstartups.com/2026/11/16/stripe-shuts-down-lemon-squeezy-just-two-years-after-acquisition-giving-businesses-until-march-2027-to-migrate)) | Active (newer, smaller) | Active (newer, smaller) |

*CORS tests: I sent preflight OPTIONS and POST requests with `Origin: https://example.com` and dummy keys, and looked at the response headers and status. A validation error (404/422) rather than a 401 shows the endpoint does not require a secret.*

### 6.2 Recommended architecture

**Primary: Stripe Managed Payments + a tiny function + an offline signed licence**

1. Create a product with tax code `txcd_10202001` (downloadable software, non-recreational, personal use) or `txcd_10103000` (SaaS, personal use) ([eligibility](https://docs.stripe.com/payments/managed-payments/eligibility)). Enable Managed Payments on a **Payment Link**, and set the success URL to `https://app.example/unlock?session_id={CHECKOUT_SESSION_ID}`.
2. A Cloudflare Worker, Netlify Function or Vercel Function (free tiers are enough) receives the `session_id`. It checks the session with the Stripe secret key (`payment_status === "paid"`) and returns a **licence token signed with Ed25519**, containing email, product, purchase ID and date. Add a `checkout.session.completed` webhook that emails the same token as a backup.
3. The PWA ships the **public key** and checks the token **offline**. Store the token in IndexedDB and include it in backup files, so restoring on a new device also restores Pro. Add a "recover licence by email" form to the same function.

Why this approach: it is the cheapest merchant-of-record option for Australian buyers, Stripe takes GST/VAT liability, refunds and chargebacks are handled, and the offline-first design is kept (no network check on every launch). The cost is roughly 50–100 lines of serverless code.

**No-backend alternative: Polar.** Polar's checkout delivers a licence key. The PWA calls the public validate endpoint directly (CORS-open, no secret), then caches a validation result locally for offline use. The trade-off is fees about 3–4 points higher, plus payout fees. A client-only check is also easier to bypass, but that is acceptable at this price.

**Avoid:** Lemon Squeezy (shutting down); Gumroad (about 19% effective fee at this price, although its verify API is browser-friendly); Creem for browser-only verification (needs an API key); and standard Stripe without a merchant of record (see 6.3).

### 6.3 Tax: Australian GST and foreign VAT for a sole trader

- **GST registration threshold:** you must register when your **GST turnover reaches A$75,000**, measured as the current month plus the previous 11 months, or projected over the next 12. You must register **within 21 days** of passing it ([ATO – registering for GST](https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/registering-for-gst); [business.gov.au](https://business.gov.au/registrations/register-for-taxes/register-for-goods-and-services-tax-gst)). Below that, registration is optional.
- **Digital sales:**
  - Sales of digital products to **Australian consumers** attract GST once you are registered.
  - Supplies to **non-residents outside Australia** are generally **GST-free exports**, but they **still count toward your GST turnover** ([ATO – exports and GST](https://www.ato.gov.au/businesses-and-organisations/international-tax-for-business/australians-doing-business-overseas/exports-and-gst)).
- **With a merchant of record:** the MoR (Stripe/Link, Paddle, Polar) is the legal seller to the customer and collects and remits consumer GST/VAT. Your income is then a supply to the MoR. That is often a GST-free export of services to a non-resident company, but it still counts toward turnover. **Confirm the treatment with an accountant.** I could not find ATO guidance specific to merchant-of-record platforms.
- **Without a merchant of record:** non-EU sellers of digital services to EU consumers have **no VAT threshold**. VAT is due from the first euro, through the non-Union OSS ([Revenue.ie non-Union OSS](https://www.revenue.ie/en/vat/vat-ecommerce/non-union-scheme/index.aspx); [VATit](https://vatit.com/blog/oss-for-digital-services-10-things-eu-and-non-eu-suppliers-need-to-check/)). The UK also has **no threshold** for non-established suppliers ([GOV.UK Notice 741A](https://www.gov.uk/guidance/vat-place-of-supply-of-services-notice-741a)). This is the main reason to use a merchant of record when selling worldwide.

---

## 7. Name and trademark

### 7.1 "ShiftNote": conflict found

| Check | Finding |
|---|---|
| **USPTO** | **SHIFTNOTE**, Serial 85575286, owner **ShiftNote, LLC**, registered **23 Oct 2012**. Status: "The registration has been renewed" (8 Feb 2023). Class 042: "Software as a service (SAAS) services featuring software for use in work force, operations, and sales management" ([TSDR](https://tsdr.uspto.gov/statusview/sn85575286)). Reg. No. 4230099 per [Justia](https://trademark.justia.com/855/75/shiftnote-85575286.html). The same owner also filed SHIFTFORCE ([Justia owner page](https://trademarks.justia.com/owners/shiftnote-llc-3949103/)). A separate **SHIFTNOTES** application (99234589, athletic feedback software) is **abandoned** as of 2 Nov 2026 ([TSDR](https://tsdr.uspto.gov/statusview/sn99234589)). |
| **Product in use** | shiftnote.com returns a 301 redirect to shiftforce.com. ShiftForce pages still sell "ShiftNote Manager Logbook" and "ShiftNote Hotel Logbook" for restaurants and hotels ([ShiftForce restaurant](https://www.shiftforce.com/shiftnote-restaurant-manager-log-book); [hotel](https://www.shiftforce.com/shiftnote-hotel-logbook)). Its support site documents a "ShiftNote app" ([support](https://support.shiftnote.com/knowledge/shiftnote-app)). |
| **App stores (AU)** | **"ShiftNote Schedule"** by ShiftNote LLC, a free iPhone app for viewing schedules, swapping shifts and requesting time off, listed in the **Australian** App Store ([App Store AU](https://apps.apple.com/au/app/shiftnote-schedule/id6503695141)). Also "MyShiftForce" by ShiftNote LLC ([App Store](https://apps.apple.com/us/app/myshiftforce/id1507236037)). |
| **IP Australia** | **Not confirmed.** The register's search blocked automated queries (HTTP 403). Web searches found no AU mark for "ShiftNote" ([search results](https://search.ipaustralia.gov.au/trademarks/search/view/2535768)), but that is not a reliable check. Search by hand at search.ipaustralia.gov.au: "shiftnote", "shift note", and Classes 9 and 42. |

**Assessment:** the name is identical, the services are closely related (shift and workforce software in Class 42; downloadable apps would sit in Class 9), the channels overlap (hospitality workers, app stores), and the AU App Store already has a ShiftNote-branded shift app. That makes a confusion or passing-off complaint plausible in the US and Australia, and an app-store takedown on an IP complaint is a real risk. **Recommendation: rename now, before you buy domains, print or market anything.** This is not legal advice. A trade mark attorney search costs far less than a forced rebrand.

### 7.2 Alternative names (quick web and app-store check, 12 Dec 2026)

| Name | Quick check result | Verdict |
|---|---|---|
| **Tallyshift** | No app or product found under "Tallyshift" or "Shift Tally" ([search](https://apps.apple.com/app/id288732372) showed only generic tally counters) | **Shortlist #1:** distinctive, says "count your shifts" |
| **ShiftLedger** | No store app. One GitHub prototype "shift-ledger" (local-first ledger for tradespeople, no releases) ([mirror](https://dr.molodetz.nl/_proxy/https/github.com/adam-abundis/shift-ledger)) | **Shortlist #2:** fits the paid-vs-owed ledger |
| **PayDiary** | No app found for "PayDiary", "Payday Book" or "Paydaybook" | **Shortlist #3:** friendly, not tied to "shift" |
| **Wagebook** | No exact match. Nearby: WageWatch, WageFlow, WageStructure ([search results](https://apps.apple.com/app/id6744068979)) | Good, but the "wage-" prefix is crowded |
| **ShiftPurse** | No app found. Fintech names nearby (Shift Wallet, ShiftKey Wallet) | Possible. Risk of a fintech association. |
| **Hourwise** | No exact match. "Hours Tracker – TimeWise" exists ([App Store](https://apps.apple.com/py/app/hours-tracker-timewise/id6749357674?l=en-GB)) | Possible, but somewhat generic |
| **Owedly** | No app found. A debt-tracker called "Owed" exists ([App Store](https://apps.apple.com/nz/app/owed/id875672885)) | Possible if you lead with paid vs owed |
| **ShiftKeep** | No app found. "Shiftkeeper" is a Slack scheduling app ([Slack](https://slack.com/marketplace/A0833T5N0TC-shiftkeeper)) | Weaker: close to Shiftkeeper |
| ~~PayTally~~ | Taken (iOS bookkeeping app, WCHING TECH) ([App Store](https://apps.apple.com/ly/app/paytally/id6749519880)) | Avoid |
| ~~Hourbook~~ | Taken (iOS hours tracker) ([App Store](https://apps.apple.com/app/id6771013197)) | Avoid |
| ~~ShiftPocket~~ | Taken (Android personal shift/pay tracker, a direct competitor) ([site](https://zhizhanstudio.com/shiftpocket/)) | Avoid |
| ~~Shiftly / ShiftPal / ShiftBuddy / ShiftTrak / Shift It~~ | All used by shift apps or services ([shiftly.au](https://www.shiftly.au/blog/fair-work-checked-28-venues-and-22-were-underpaying-the-two-lines-to-check-on-yo); [ShiftPal](https://apps.apple.com/us/app/shiftpal-app/id6757287002); [ShiftBuddy](https://apps.apple.com/us/app/id6786795975)) | Avoid |

These were quick web and app-store checks only, not trademark clearance. Before committing, search IP Australia (Classes 9 and 42), USPTO, WIPO Global Brand Database and EUIPO, and check that .com / .app / .com.au domains are available.

---

## 8. PWA distribution

| Store | Can a PWA be listed? | Cost / requirements | Rules on selling digital unlocks |
|---|---|---|---|
| **Google Play** | Yes, as a **Trusted Web Activity** built with Bubblewrap or PWABuilder. Requires Digital Asset Links and HTTPS ([Chrome TWA Play Billing](https://developer.chrome.com/docs/android/trusted-web-activity/receive-payments-play-billing)). | **US$25 one-off** registration ([Play help](https://support.google.com/googleplay/android-developer/answer/10632485)). **New personal accounts** (created after 13 Nov 2023) must run a closed test with **≥12 testers opted in for 14 continuous days** before production ([Play help](https://support.google.com/googleplay/android-developer/answer/14151465)). | "Apps on Google Play that sell digital goods or subscriptions must use Google Play Billing", which applies to TWAs through the Digital Goods API + Payment Request (Bubblewrap `playBilling` feature) ([Chrome docs](https://developer.chrome.com/docs/android/trusted-web-activity/receive-payments-play-billing)). A **new fee structure** announced 4 Mar 2026 charges a service fee **even on alternative billing and external web links**, with a 5% billing fee on Play Billing. **Australia's changes started 30 Sep 2026** ([Play help](https://support.google.com/googleplay/android-developer/answer/16954621?hl=en)). The tables are complex, so check them before building. Practical options: sell the unlock through Play Billing in the Play build (expect roughly 10–20% + 5%), or keep the web as the main channel. |
| **Microsoft Store** | Yes. PWAs can be packaged with PWABuilder. | **Free** registration for individual developers since Sep 2025 ([Windows blog](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/)). Company accounts became free too, per a May 2026 post ([Windows blog](https://blogs.windows.com/windowsdeveloper/2026/05/07/publish-to-microsoft-store-as-a-company-now-with-free-registration-and-faster-onboarding/)). | Policy 10.8.1 (v7.20, effective 22 Oct 2026): "**Non-game products** made available on PC devices may either use a secure third-party purchase API or the Microsoft Store in-product purchase API." You must declare third-party purchase in Partner Center, and processing must be PCI DSS compliant ([Store Policies](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)). **Your Stripe or Polar checkout is allowed.** |
| **Apple App Store** | Only as a native wrapper (for example Capacitor or PWABuilder's iOS package). High rejection risk under **4.2 Minimum Functionality**: "features, content, and UI that elevate it beyond a repackaged website" ([guidelines](https://developer.apple.com/app-store/review/guidelines/), last updated 16 Oct 2026). | US$99/yr (or local equivalent) ([Apple fee-waiver page](https://developer.apple.com/support/fee-waiver)). Roughly A$149/yr per a secondary source ([OzBargain](https://ozbargain.com.au/node/519154)). | **3.1.1:** unlocking features "must use in-app purchase. Apps may not use their own mechanisms to unlock content or functionality, such as **license keys**." In the **US storefront only**, apps may link to external purchase after court rulings. Apple may again charge a commission on link-outs after the Dec 2025 Ninth Circuit decision; the rate is still undecided, with remand in Apr 2026 ([MacRumors](https://www.macrumors.com/2025/12/11/apple-app-store-fees-external-payment-links/); [MacRumors Apr 2026](https://www.macrumors.com/2026/04/29/epic-games-wins-reversal-app-store-fee-battle/)). For Australian buyers, you would need IAP. |
| **iOS without the store** | Safari "Add to Home Screen". Web Push and badging work for home-screen web apps on iOS 16.4+ ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)). | Free | Web checkout is fine |

**Recommendation:** web first (all platforms), then Microsoft Store (free, own payments allowed), then Google Play once the core app is stable. For Play, budget time for the 12-tester closed test and implement Play Billing or Google's alternative billing for the unlock. Skip the iOS App Store unless you are prepared to build a native-feeling wrapper with IAP.

---

## 9. Launch checklist for a paid consumer web app in Australia

| Item | What's required | Sources |
|---|---|---|
| **ABN** | You are entitled to one if you carry on an enterprise as a sole trader. A hobby generally doesn't qualify. Applying online is free (per third-party guides; confirm at abr.gov.au). | [ABR – sole trader](https://abr.gov.au/business-super-funds-charities/applying-abn/abn-entitlement/sole-trader); [business.gov.au – business vs hobby](https://business.gov.au/planning/new-businesses/difference-between-a-business-and-a-hobby) |
| **Business name** | Register with ASIC if you trade under a name other than your own. From 1 Jul 2026: **A$47 for 1 year / A$108 for 3 years** (secondary sources; ASIC's page didn't render the figures). | [business.gov.au – changes from 1 Jul 2026](https://business.gov.au/news/changes-for-businesses-from-1-july-2026); [WA licence finder](https://www.licence.smallbusiness.wa.gov.au/BusinessLicenceFinder/guided-search/fc4a4549-a7ac-4cfe-9a83-3cc5dda06b04/service/pid/4703) |
| **GST** | Register within 21 days of reaching A$75k GST turnover. A merchant of record handles consumer GST and VAT on its sales. | Section 6.3 |
| **Privacy policy (AU)** | Businesses with turnover of **A$3m or less** are generally exempt from the Privacy Act and the APPs. The **Tranche 2** exposure draft (31 Aug 2026) does **not** directly remove the exemption, and the bill had not been introduced as of the sources found. Publish an APP-style policy anyway: app stores, payment providers and GDPR expect one, and the exemption may go later. Say clearly: data stays on the device; backups go to the user's own Dropbox/Drive (with the OAuth scopes listed); payment data is processed by the MoR; there are no analytics, or name any you use. | [OAIC submission on exemptions](https://www.oaic.gov.au/engage-with-us/submissions/privacy-act-review-issues-paper-submission/part-4-exemptions); [HSF Kramer, Sep 2026](https://www.hsfkramer.com/en_US/insights/2026-09/the-draft-tranche-2-privacy-act-reforms-whats-there-whats-new-and-whats-missing); [MinterEllison, Sep 2026](https://www.minterellison.com/insights/2026/09/draft-tranche-2-privacy-reforms-what-they-mean-for-businesses) |
| **GDPR (if selling to the EU)** | GDPR applies to non-EU businesses that offer goods or services to people in the EU (Art. 3(2)). Because data stays on the device, your exposure is mostly the licence email and support emails. State the lawful basis (contract), retention and rights, plus the MoR as a separate controller for payments. | [GDPR Art. 3](https://gdpr-info.eu/art-3-gdpr/) |
| **Google / Dropbox OAuth** | Automatic cloud backup needs OAuth consent screens. Google may require verification for Drive scopes. Use the narrow `drive.file` or `drive.appdata` scope where possible. *Not researched in depth here; check Google's OAuth verification rules before launch.* | Not confirmed in this research |
| **Terms of use / EULA** | Licence scope (personal, per user, devices), the pay estimates disclaimer ("not payroll or legal advice; check against Fair Work"), limitation of liability within what ACL allows, and the merchant of record named as reseller. | Advisory |
| **Refund policy (ACL)** | Consumer guarantees cover digital products. **"No refunds" statements are generally unlawful.** "No refunds for change of mind" is acceptable. The ACCC is pursuing misleading refund claims, for example Booktopia over eBooks. Recommend a **14-day change-of-mind refund** on top of ACL rights. For EU buyers, the 14-day withdrawal right for digital content only ends if the buyer **expressly consents** to immediate supply and acknowledges losing the right. The MoR checkout usually handles this. | [Consumer Protection WA](https://www.commerce.wa.gov.au/consumer-protection/no-refunds); [ACCC – Booktopia](https://www.accc.gov.au/media-release/booktopia-in-court-for-alleged-false-or-misleading-claims-on-refund-rights); [ACCC consumer guarantees](https://www.accc.gov.au/business/selling-products-and-services/consumer-rights-and-guarantees); [Your Europe](https://europa.eu/youreurope/citizens/consumers/shopping/returns/index_en.htm) |
| **Support contact** | A visible support email on the site and in the app. Paddle and Stripe MP expect your legal name and entity to match your website, terms and policies. | [Paddle domain approval](https://www.paddle.com/help/start/account-verification/what-is-domain-approval) |
| **Accuracy disclaimers** | Pay, tax and super are **estimates**. Link to the Fair Work PACT and pay guides. Use current figures: SG 12%, ATO tax tables updated each 1 July. | [PACT](https://calculate.fairwork.gov.au); [ATO SG](https://www.ato.gov.au/businesses-and-organisations/small-business-newsroom/the-final-sg-rate-increase-is-coming-on-1-july) |
| **Spam Act (if you email marketing)** | Get consent, identify yourself, include an unsubscribe link. *Not researched in detail.* | Not confirmed in this research |

---

## 10. Open items and things I could not confirm

- IP Australia search for "ShiftNote" and the alternative names (the register blocked automated access). **Do this by hand.**
- Reddit sentiment (no threads returned; the API refused unauthenticated requests).
- Whether Stripe Managed Payments' eligibility review accepts very small new Australian sole traders. The docs list AU as supported, and access depends on Stripe's review.
- Dodo Payments and Creem support for Australian sellers; Dodo's payout fee (its page contradicts itself).
- The exact Google Play fee cells under the 2026 structure, and how Google treats a TWA that unlocks via a licence bought on the web.
- Gumroad's high-volume rate and current payout thresholds (secondary sources only).
- The GST treatment of income received from a foreign merchant of record (ask an accountant).
