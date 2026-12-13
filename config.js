/*
 * Product settings for this copy of Tallyshift. None of these are secrets.
 * After changing anything here, bump VERSION in sw.js so installed apps pick it up.
 */
window.TallyshiftConfig = {
  // Shown in Settings → Help and support, and sent with support emails.
  version: '2.3.0',
  // Where people can reach you. Leave empty to hide the "Email support" button.
  supportEmail: '',
  // Your website or landing page (optional), shown in Settings → Help and support.
  website: '',

  // Tallyshift Pro, sold through Polar (see docs/LAUNCH.md).
  // While checkoutUrl is empty nothing is sold and every feature is unlocked.
  pro: {
    // The product's checkout link from Polar, e.g. 'https://buy.polar.sh/polar_cl_...'
    checkoutUrl: '',
    // Your Polar organization ID (Settings → General), so only your licence keys work.
    organizationId: '',
    // Optional: the licence-key benefit ID, if you sell more than one product.
    benefitId: '',
    // Polar's customer portal for your organization, where buyers find their licence key,
    // e.g. 'https://polar.sh/your-org-slug/portal'. Shown after checkout and next to the key box.
    portalUrl: '',
    // Shown in the app next to the Buy button.
    price: 'A$19.99',
    // The activation limit set on the licence-key benefit in Polar (shown to buyers).
    devices: 3,
    // Jobs anyone can have for free. Pro removes the limit.
    freeJobs: 1,
    // Anyone whose data was first saved before this date keeps every Pro feature free.
    launchDate: '2027-01-01',
    // true while testing with Polar's sandbox (sandbox.polar.sh); false for real sales.
    sandbox: false
  },

  // Moving to a new web address (see docs/LAUNCH.md, "Changing the web address").
  // Saved data belongs to one web address, so it has to be handed over.
  // On the OLD address: set movedTo to the new app's address, e.g. 'https://tallyshift.app/'.
  movedTo: '',
  // On the NEW address: the old addresses allowed to hand data over.
  acceptMovesFrom: ['https://kisha1206.github.io']
};
