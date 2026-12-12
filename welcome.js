// Fills the website's prices and links from config.js, so they always match the app.
(function () {
  'use strict';
  const cfg = window.TallyshiftConfig || {}, pro = cfg.pro || {};
  const $ = id => document.getElementById(id);
  if (pro.price && $('pro-price')) $('pro-price').textContent = pro.price;
  if (pro.devices && $('pro-devices')) $('pro-devices').textContent = String(pro.devices);
  const buy = $('buy-pro');
  if (buy && pro.checkoutUrl) { buy.href = pro.checkoutUrl; buy.rel = 'noopener'; }
  if (cfg.supportEmail && $('support-link')) $('support-link').href = 'mailto:' + cfg.supportEmail;
  if ($('year')) $('year').textContent = String(new Date().getFullYear());
})();
