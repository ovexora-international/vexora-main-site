/**************************************************************
 * VEXORA INTERNATIONAL — Frontend Config
 * ------------------------------------------------------------
 * FILL IN THESE VALUES:
 *
 * 1) API_URL: the Firebase backend, /api/app on this same site
 * 2) GOOGLE_CLIENT_ID: from console.cloud.google.com credentials
 *    (also paste the SAME client ID into backend Script Properties
 *    as GOOGLE_CLIENT_ID — this locks logins to your site only)
 * 3) HCAPTCHA_SITE_KEY: from hcaptcha.com dashboard
 **************************************************************/

const CONFIG = {
  // The whole site now runs on Firebase (Vercel function /api/app). Same address as the page you are on, so www / no-www both work.
  API_URL: window.location.origin + "/api/app",
  GOOGLE_CLIENT_ID:"28032329800-cbomi45s0ioea9mfoqsq6rlk802gqg59.apps.googleusercontent.com",
  HCAPTCHA_SITE_KEY: "49de5aea-4cc0-4d06-93e4-aef6ab0c9a7e",
  SITE_NAME: "Vexora International",
  TELEGRAM_GROUP_URL: "https://t.me/+hEK82WTteH9lYTZk",   // <- put your Telegram group link here, e.g. "https://t.me/yourgroup" (empty = link hidden)
  TELEGRAM_GROUP_URL_PK: "https://t.me/+wrV-LempJ39lY2Fk",   // <- the Telegram group shown to users in PAKISTAN (empty = they see the main group above)
  TELEGRAM_BOT_USERNAME: "Vexora2026bot",   // <- your bot username WITHOUT the @ sign, e.g. "VexoraBot" (needed for the Telegram login button)
  CURRENCY_SYMBOL: "",
  CURRENCY_NAME: "Token",
  TOKENS_PER_USDT: 100000 // 100,000 Token = 1 USDT
};

// ---- Helper: format a token amount, e.g. "1,250 Token" ----
function formatTokens(amount) {
  const n = Math.round(Number(amount) || 0);
  return n.toLocaleString('en-US') + ' ' + CONFIG.CURRENCY_NAME;
}

// ---- Helper: convert tokens to USDT (used on the withdrawal page) ----
function tokensToUSDT(tokens) {
  return Number(tokens) / CONFIG.TOKENS_PER_USDT;
}

// ---- Helper: get the current user's IP (public API), cached for the
// whole session so we don't re-fetch it on every single API call. ----
let _cachedIP = null;
const FIREBASE_MODE = String(CONFIG.API_URL).indexOf('/api/app') !== -1;   // the Firebase backend reads the visitor's IP from the request itself
async function getUserIP() {
  if (_cachedIP) return _cachedIP;
  try {
    const res = await fetch('https://api.ipify.org?format=json');
    const data = await res.json();
    _cachedIP = data.ip;
    return _cachedIP;
  } catch (e) {
    return 'unknown';
  }
}
// Fire this in the background as soon as a page loads so it's ready
// before any POST request needs it (removes a round-trip from the
// critical path of every earning action).
if (!FIREBASE_MODE) getUserIP();   // (with the Firebase backend the server sees the IP itself; the login page still asks for it to show it)

// ---- Helper: send a GET request to the backend (/api/app).
// The session token (if any) is attached automatically — pages never
// need to pass userId/email by hand, which also means a page can't
// accidentally query someone else's data. ----
async function apiGet(action, params = {}) {
  const url = new URL(CONFIG.API_URL);
  url.searchParams.append('action', action);
  const session = getSession();
  if (session && session.token) url.searchParams.append('token', session.token);
  Object.keys(params).forEach(k => url.searchParams.append(k, params[k]));
  const res = await fetch(url);
  const data = await res.json();
  if (data && data.error === 'Session expired. Please log in again.') {
    clearSession();
    window.location.href = 'index.html';
  }
  return data;
}

// ---- Helper: send a POST request to the backend (/api/app).
// Session token is attached automatically for the same reason as above. ----
async function apiPost(action, payload = {}) {
  const ip = FIREBASE_MODE ? 'server' : await getUserIP();   // Firebase backend: no extra outside request before every earning action
  const session = getSession();
  const token = session && session.token;
  const res = await fetch(CONFIG.API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // keeps Apps Script CORS-friendly
    body: JSON.stringify({ action, ip, token, ...payload })
  });
  const data = await res.json();
  if (data && data.error === 'Session expired. Please log in again.') {
    clearSession();
    window.location.href = 'index.html';
  }
  return data;
}

// ---- Helper: logged-in user session (now includes the signed session token) ----
function saveSession(user) {
  localStorage.setItem('vexora_user', JSON.stringify(user));
}
function getSession() {
  const raw = localStorage.getItem('vexora_user');
  return raw ? JSON.parse(raw) : null;
}
function clearSession() {
  localStorage.removeItem('vexora_user');
  try { if (window.firebase && firebase.apps && firebase.apps.length) firebase.auth().signOut(); } catch (e) {}
}
function requireLogin() {
  const user = getSession();
  if (!user || !user.token) {
    clearSession(); // clear any stale/incomplete session so index.html doesn't bounce back here
    window.location.href = 'index.html';
    return null;
  }
  return user;
}

// ---- Helper: read a ?ref=USERID referral code from the current URL and
// remember it, so it survives from the landing page through to signup. ----
function captureReferralCode() {
  const params = new URLSearchParams(window.location.search);
  const ref = params.get('ref');
  if (ref) localStorage.setItem('vexora_referral_code', ref);
}
function getStoredReferralCode() {
  return localStorage.getItem('vexora_referral_code') || '';
}

// ---- Helper: build a shareable referral link for the current user ----
function getReferralLink(userId) {
  return window.location.origin + window.location.pathname.replace(/[^/]*$/, '') + 'index.html?ref=' + userId;
}

// ---- Helper: slide-out drawer menu toggle (used on all dashboard pages) ----
function toggleMenu() {
  const drawer = document.getElementById('drawer');
  const overlay = document.getElementById('menu-overlay');
  if (drawer) drawer.classList.toggle('open');
  if (overlay) overlay.classList.toggle('open');
}


// ---- PKR rate (must match TOKENS_TO_PKR_RATE in Code.gs) ----
const TOKENS_TO_PKR = 0.0038;

// ---- LTC price in USD (cached 10 min, so it's not fetched on every page) ----
async function getLtcUsd() {
  try {
    const cached = JSON.parse(localStorage.getItem('vexora_ltc_usd') || 'null');
    if (cached && Date.now() - cached.t < 10 * 60 * 1000) return cached.p;
  } catch (e) {}
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=litecoin&vs_currencies=usd');
    const p = Number((await r.json()).litecoin.usd);
    if (p > 0) { localStorage.setItem('vexora_ltc_usd', JSON.stringify({ p, t: Date.now() })); return p; }
  } catch (e) {}
  try {
    const old = JSON.parse(localStorage.getItem('vexora_ltc_usd') || 'null');
    if (old) return old.p;
  } catch (e) {}
  return 0;
}

// ---- Balance pill: "1,250 Token" + a currency dropdown (USDT / LTC / PKR)
// with the converted value shown right next to the Token amount. Works on every
// page automatically: it watches #balance-amount and updates when it changes. ----
document.addEventListener('DOMContentLoaded', function () {
  const amountEl = document.getElementById('balance-amount');
  if (!amountEl) return;
  const holder = amountEl.parentElement;

  const row = document.createElement('div');
  row.className = 'balance-convert';
  row.innerHTML = '<span class="balance-eq" id="balance-converted">≈ —</span>' +
    '<select id="balance-currency" aria-label="Show balance in">' +
    '<option value="USDT">USDT</option><option value="LTC">LTC</option><option value="PKR">PKR</option></select>';
  holder.appendChild(row);

  const sel = row.querySelector('select');
  sel.value = localStorage.getItem('vexora_balance_cur') || 'USDT';

  let ltcUsd = 0;
  async function render() {
    const tokens = Number(String(amountEl.innerText).replace(/[^0-9.\-]/g, '')) || 0;
    const cur = sel.value;
    let text;
    if (cur === 'USDT') text = '≈ ' + tokensToUSDT(tokens).toFixed(4) + ' USDT';
    else if (cur === 'PKR') text = '≈ ' + (tokens * TOKENS_TO_PKR).toFixed(2) + ' PKR';
    else {
      if (!ltcUsd) ltcUsd = await getLtcUsd();
      text = ltcUsd ? '≈ ' + (tokensToUSDT(tokens) / ltcUsd).toFixed(6) + ' LTC' : '≈ LTC rate unavailable';
    }
    document.getElementById('balance-converted').innerText = text;
  }
  sel.addEventListener('change', function () { localStorage.setItem('vexora_balance_cur', sel.value); render(); });
  new MutationObserver(render).observe(amountEl, { childList: true, characterData: true, subtree: true });
  render();
});


// ---- Extra menu items on every page: History, Support and (if set) the Telegram group ----
// Added by script so no page needs to be edited; if the menu is missing nothing happens.
function isTelegramUrl(u) { return /^https:\/\/(t\.me|telegram\.me)\//i.test(String(u || '')); }

// The visitor's country (two letters, like PK). It is looked up on the server at login and kept in the session.
function getUserCountry() {
  const s = getSession();
  return String((s && s.country) || '').toUpperCase();
}
// The Telegram group a visitor sees: people in Pakistan get the Pakistan group (when one is set), everybody else the main group.
function getTelegramGroupUrl() {
  if (getUserCountry() === 'PK' && isTelegramUrl(CONFIG.TELEGRAM_GROUP_URL_PK)) return CONFIG.TELEGRAM_GROUP_URL_PK;
  return CONFIG.TELEGRAM_GROUP_URL;
}

document.addEventListener('DOMContentLoaded', function () {
  const drawer = document.getElementById('drawer');
  if (!drawer) return;
  const footer = drawer.querySelector('.drawer-footer');
  const page = (window.location.pathname.split('/').pop() || '');

  function makeItem(href, icon, label, external) {
    const a = document.createElement('a');
    a.className = 'nav-item' + (page === href ? ' active' : '');
    a.href = href;
    if (external) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    a.innerHTML = '<span class="icon">' + icon + '</span><span class="label">' + label + '</span>';
    return a;
  }

  [['history.html', '📜', 'History'], ['support.html', '💬', 'Support'], ['terms.html', '📄', 'Terms & Conditions'], ['privacy.html', '🔒', 'Privacy Policy']].forEach(function (it) {
    if (drawer.querySelector('a[href="' + it[0] + '"]')) return;
    const el = makeItem(it[0], it[1], it[2], false);
    if (footer) drawer.insertBefore(el, footer); else drawer.appendChild(el);
  });

  // Admin panel link — shown only to admins (the server checks the role again on every admin action).
  // The role is asked from the server once per browser session, so it also works for an old login.
  (async function showAdminLink() {
    const sess = getSession();
    if (!sess || !sess.token) return;
    if (!sessionStorage.getItem('vexora_role_checked')) {
      try {
        const r = await apiGet('getMyRole');
        if (r && r.success) {
          sess.role = r.role;
          if (r.country) sess.country = r.country;
          saveSession(sess);
          sessionStorage.setItem('vexora_role_checked', '1');
        }
      } catch (e) { /* offline: keep what we have */ }
    }
    // people who logged in before the country feature: the country is looked up once, no new login needed
    const sNow = getSession();
    if (sNow && sNow.token && !sNow.country && !sessionStorage.getItem('vexora_country_checked')) {
      sessionStorage.setItem('vexora_country_checked', '1');
      try {
        const c = await apiPost('refreshCountry', {});
        if (c && c.success && c.country) { sNow.country = c.country; saveSession(sNow); }
      } catch (e) { /* offline: try again in the next browser session */ }
    }
    // the menu link of the Telegram group follows the country
    const tgLink = drawer.querySelector('a[data-telegram]');
    if (tgLink && isTelegramUrl(getTelegramGroupUrl())) tgLink.href = getTelegramGroupUrl();

    const fresh = getSession();
    if (fresh && String(fresh.role).trim().toLowerCase() === 'admin' && !drawer.querySelector('a[href="admin.html"]')) {
      const el = makeItem('admin.html', '🛠', 'Admin Panel', false);
      if (footer) drawer.insertBefore(el, footer); else drawer.appendChild(el);
    }
  })();

  // Telegram group link at the very end of the menu (just above Logout)
  if (isTelegramUrl(getTelegramGroupUrl()) && !drawer.querySelector('a[data-telegram]')) {
    const tg = makeItem(getTelegramGroupUrl(), '✈️', 'Telegram Group', true);
    tg.setAttribute('data-telegram', '1');
    if (footer) footer.insertBefore(tg, footer.firstChild); else drawer.appendChild(tg);
  }
});

// ---- Vexora ID next to the balance on every page (the dashboard has its own) ----
document.addEventListener('DOMContentLoaded', async function () {
  const amount = document.getElementById('balance-amount');
  if (!amount || document.getElementById('id-chip')) return;
  const label = amount.parentElement.querySelector('.label'), s = getSession();
  if (!label || !s || !s.token) return;
  let id = s.publicId;
  if (!id) {
    try { const r = await apiGet('getUserFull'); id = r.success && r.user.PublicID; } catch (e) {}
    if (!id) return;
    const now = getSession(); if (now) { now.publicId = id; saveSession(now); }
  }
  const chip = document.createElement('button');
  chip.type = 'button'; chip.id = 'id-chip'; chip.className = 'id-chip'; chip.title = 'Tap to copy your ID';
  chip.textContent = 'ID ' + id + ' ⧉';
  chip.onclick = function () { navigator.clipboard.writeText(id).then(function () { chip.textContent = 'Copied ✓'; setTimeout(function () { chip.textContent = 'ID ' + id + ' ⧉'; }, 1500); }); };
  label.appendChild(chip);
});

// ---- Vexora logo in the top bar on every page that has a balance (the dashboard has its own) ----
document.addEventListener('DOMContentLoaded', function () {
  const pill = document.querySelector('.top-nav .balance-pill');
  if (!pill || document.querySelector('.top-nav .nav-logo')) return;
  const img = document.createElement('img');
  img.className = 'nav-logo'; img.src = 'vexora-logo.png'; img.alt = 'Vexora';
  pill.parentElement.insertBefore(img, pill);
});
