// VEXORA — shared core: settings, Firestore access, tokens, levels, balance + referral logic, login check.
// This file is the Firebase version of the "settings + helpers + creditBalance + referral" part of Code.gs.
import crypto from 'node:crypto';

// ============================== SETTINGS (same values as Code.gs) ==============================
export const TOKENS_PER_USDT = 100000;
export const TOKENS_TO_PKR_RATE = 0.0038;
export const SITE_ORIGIN = 'https://www.vexorainternational.online';
export const TERMS_VERSION = '2026-12-17';

export const PTC_REWARD_TOKENS = { '5': 20, '10': 30, '30': 50, '60': 75 };      // what a USER earns per view
// What an ADVERTISER pays (USDT per 1,000 views). Server-only: the margin is never sent to any browser.
// Keep every price >= ~30% above the user reward; level bonuses and referral commissions are paid out of this margin.
export const PTC_ADVERTISER_RATE_PER_1000 = { '5': 0.27, '10': 0.40, '30': 0.66, '60': 0.98 };
export const PTC_COOLDOWN_MS = 24 * 3600 * 1000;
export const PTC_MIN_VIEWS = 100;
export const PTC_MAX_VIEWS = 1000000;
export const PTC_UNLIMITED_VIEWS = 999999999;
export const PTC_REQUIRE_CAPTCHA = true;
export const PTC_HCAPTCHA_EVERY = 6;
export const PTC_CAPTCHA_DIGITS = 5;
export const PTC_CAPTCHA_MAX_TRIES = 3;
export const PTC_CAPTCHA_MAX_AGE_MS = 10 * 60 * 1000;

export const SHORTLINK_MIN_WAIT_MS = 15 * 1000;
export const SHORTLINK_MAX_AGE_MS = 2 * 3600 * 1000;
export const WITHDRAW_MIN_ACCOUNT_AGE_DAYS = 2;
export const MAX_DEPOSIT_USDT = 100000;
export const MAX_PROOF_CHARS = 2500000;
export const MAX_PENDING_DEPOSITS = 5;
export const PKR_ONLY_FOR_PAKISTAN = true;

export const FAUCET_BASE_COOLDOWN_MS = 5 * 60 * 1000;
export const LEVELS = [
  { level: 1, name: 'Bronze',   emoji: '🥉', minXp: 0,       bonus: 0,    reward: 0 },
  { level: 2, name: 'Silver',   emoji: '🥈', minXp: 50000,   bonus: 0.02, reward: 500 },
  { level: 3, name: 'Gold',     emoji: '🥇', minXp: 200000,  bonus: 0.04, reward: 2000 },
  { level: 4, name: 'Platinum', emoji: '💠', minXp: 600000,  bonus: 0.06, reward: 6000,  refL1: 0.06 },
  { level: 5, name: 'Diamond',  emoji: '💎', minXp: 1500000, bonus: 0.08, reward: 15000, refL1: 0.06, faucetCooldownMs: 4 * 60 * 1000 },
  { level: 6, name: 'Master',   emoji: '👑', minXp: 4000000, bonus: 0.10, reward: 40000, refL1: 0.06, faucetCooldownMs: 4 * 60 * 1000 }
];
export const LEVEL_BONUS_TYPES = ['ptc_earning', 'faucet_earning', 'shortlink_earning'];
export const XP_TYPES = ['ptc_earning', 'faucet_earning', 'shortlink_earning', 'offerwall_earning', 'offerwall_chargeback'];
export const EARNING_TYPES = ['ptc_earning', 'faucet_earning', 'shortlink_earning', 'offerwall_earning'];
export const REFERRAL_MILESTONES = [{ count: 5, reward: 3000 }, { count: 10, reward: 8000 }, { count: 25, reward: 25000 }, { count: 50, reward: 60000 }, { count: 100, reward: 150000 }];
export const ACTIVE_REFERRAL_MIN_XP = 2000;
export const DAILY_SHORTLINK_TARGET = 10;
export const DAILY_SHORTLINK_REWARD = 500;
export const FAUCET_REWARD_EVERY = 100;
export const FAUCET_REWARD_TOKENS = 500;
export const REFERRAL_SIGNUP_BONUS = 25000;
export const LEVEL_1_COMMISSION = 0.05;
export const LEVEL_2_COMMISSION = 0.02;
export const TOTAL_WEEKLY_POOL = 3500000;
export const PRIZE_PERCENTAGES = { 1: 0.30, 2: 0.20, 3: 0.15, 4: 0.10, 5: 0.08, 6: 0.06, 7: 0.045, 8: 0.03, 9: 0.02, 10: 0.015 };
export const SUPPORT_MAX_LEN = 500;

const PUBLIC_ID_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const PUBLIC_ID_CHARS = PUBLIC_ID_LETTERS + '23456789';

export const env = (k, d = '') => { const v = process.env[k]; return (v === undefined || v === null || v === '') ? d : String(v); };

// ============================== FIRESTORE ==============================
let _db = null, _fv = null;
// the service-account key from the Vercel variable (also used to write the report into Google Sheets)
export function serviceAccountInfo() {
  const raw = env('FIREBASE_SERVICE_ACCOUNT').trim();
  let cred;
  try { cred = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')); }
  catch (e) { throw new Error('FIREBASE_SERVICE_ACCOUNT is missing or is not valid JSON.'); }
  if (cred.private_key) cred.private_key = cred.private_key.replace(/\\n/g, '\n');
  return cred;
}
export async function initDb() {
  if (_db) return;
  const admin = (await import('firebase-admin')).default;
  if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(serviceAccountInfo()) });
  _db = admin.firestore();
  _fv = admin.firestore.FieldValue;
}
export function setDb(mock, fieldValue) { _db = mock; _fv = fieldValue; }       // used by the tests only
export const db = () => { if (!_db) throw new Error('Database not ready.'); return _db; };
export const col = name => db().collection(name);
export const inc = n => _fv.increment(n);
export const del = () => _fv.delete();
export const tx = fn => db().runTransaction(fn);

// ============================== SMALL HELPERS ==============================
export const now = () => Date.now();
export const genId = prefix => prefix + '_' + crypto.randomBytes(4).toString('hex') + Date.now();
export const round6 = n => Math.round(Number(n) * 1e6) / 1e6;
export const sha256Hex = s => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
export const md5Hex = s => crypto.createHash('md5').update(String(s), 'utf8').digest('hex');
export const hmacHex = (payload, secret) => crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
export function timingSafeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
export const isHttps = u => /^https:\/\/[^\s]+$/i.test(String(u)) && String(u).length <= 500;
export const cleanText = t => String(t == null ? '' : t);
export class Fail extends Error {}                    // a normal "show this message to the user" error
export const fail = msg => { throw new Fail(msg); };

export async function fetchJson(url, opts = {}, ms = 9000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { ...opts, signal: ctl.signal }); const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) {} return { status: r.status, json, text }; }
  finally { clearTimeout(t); }
}

// Pakistan time (UTC+5) is used for "today" and for the prize-pool week, like the Apps Script time zone
const PKT = 5 * 3600 * 1000;
export const dayKey = (ms = Date.now()) => new Date(ms + PKT).toISOString().slice(0, 10).replace(/-/g, '');
export function weekStartMs(ms = Date.now()) {
  const d = new Date(ms + PKT); const dow = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - dow * 86400000 - PKT;
}
export const weekKey = startMs => new Date(startMs + PKT).toISOString().slice(0, 10);

// ============================== SESSION TOKENS (identical format to Code.gs, so old logins keep working) ==============================
const secret = () => { const s = env('SESSION_SECRET'); if (!s) throw new Error('SESSION_SECRET is not set.'); return s; };
const b64w = str => Buffer.from(str, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');   // keeps "=" like Apps Script
const unb64w = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
export const signToken = payload => b64w(payload) + '.' + hmacHex(payload, secret());
export function verifyToken(token) {
  if (!token || String(token).indexOf('.') === -1) fail('Missing or invalid token.');
  token = String(token); const dot = token.lastIndexOf('.');
  const payload = unb64w(token.substring(0, dot));
  if (!timingSafeEqual(hmacHex(payload, secret()), token.substring(dot + 1))) fail('Invalid or tampered token.');
  return payload;
}
export const createSessionToken = userId => signToken(userId + '|' + (Date.now() + 30 * 24 * 3600 * 1000));
export const createAdTicket = (userId, adId) => signToken(['ADT', userId, adId, Date.now()].join('|'));
export function verifyAdTicket(ticket, userId, adId, minWaitMs) {
  const p = verifyToken(ticket).split('|');
  if (p[0] !== 'ADT' || p[1] !== userId || p[2] !== adId) fail('Invalid ad ticket.');
  const elapsed = Date.now() - Number(p[3]);
  if (elapsed < minWaitMs - 1000) fail('Please wait for the ad timer to finish before claiming.');
  if (elapsed > minWaitMs + 15 * 60 * 1000) fail('This ad session expired. Please open the ad again.');
  return true;
}

// ============================== AUTH ==============================
export async function requireAuth(paramsOrBody) {
  const payload = verifyToken(paramsOrBody && paramsOrBody.token).split('|');
  const userId = payload[0], exp = Number(payload[1]);
  if (!userId || !exp || Date.now() > exp) fail('Session expired. Please log in again.');
  const snap = await col('users').doc(userId).get();
  if (!snap.exists) fail('Session expired. Please log in again.');
  const user = snap.data();
  if (String(user.Status || '').toLowerCase() === 'banned') fail('Your account is suspended. Please contact support.');
  return { userId, user };
}
export const isAdmin = u => String(u.Role || '').trim().toLowerCase() === 'admin' && String(u.Status || '').trim().toLowerCase() !== 'banned';
export function requireAdmin(ctx) { if (!isAdmin(ctx.user)) fail('Not authorized.'); }

// ============================== LEVELS ==============================
export function levelFromXp(xp) { const x = Number(xp) || 0; let cur = LEVELS[0]; for (const l of LEVELS) if (x >= l.minXp) cur = l; return cur; }
export function levelInfoFor(xp) {
  const x = Math.max(0, Number(xp) || 0), cur = levelFromXp(x), next = LEVELS[cur.level] || null;
  return { level: cur.level, name: cur.name, emoji: cur.emoji, bonusPct: Math.round(cur.bonus * 100), lifetime: x, floor: cur.minXp,
    nextAt: next ? next.minXp : null, nextName: next ? next.name : '',
    progress: next ? Math.min(100, Math.floor((x - cur.minXp) / (next.minXp - cur.minXp) * 100)) : 100 };
}
// ============================== SETTINGS THE ADMIN CAN CHANGE (document settings/app) ==============================
// Withdrawal methods on/off and the Telegram bonus amounts. Missing values fall back to the defaults below.
export const WITHDRAW_METHODS = ['faucetpay_ltc', 'crypto', 'pkr_easypaisa', 'pkr_jazzcash'];
export const DEFAULT_SETTINGS = {
  withdrawMethods: { faucetpay_ltc: true, crypto: true, pkr_easypaisa: true, pkr_jazzcash: true },
  pkOnlyPkr: false,                                  // true = accounts in Pakistan may only use the PKR methods
  pkrMin: 560,                                       // minimum PKR payout (Easypaisa / JazzCash)
  pkrFeePct: 2,                                      // fee kept from every PKR payout, in percent
  levelRewards: { 2: 500, 3: 2000, 4: 6000, 5: 15000, 6: 40000 },
  referralMilestones: REFERRAL_MILESTONES,
  activeReferralMinXp: ACTIVE_REFERRAL_MIN_XP,
  dailyShortlinks: { count: DAILY_SHORTLINK_TARGET, reward: DAILY_SHORTLINK_REWARD },
  faucetReward: { every: FAUCET_REWARD_EVERY, reward: FAUCET_REWARD_TOKENS }
};
const decimal = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi && Math.round(n * 100) === n * 100 ? n : d; };      // up to 2 decimals
const whole = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) && Number.isInteger(n) && n >= lo && n <= hi ? n : d; };
export function normalizeSettings(raw) {
  const r = raw || {}, d = DEFAULT_SETTINGS, out = { withdrawMethods: {}, levelRewards: {} };
  WITHDRAW_METHODS.forEach(k => { out.withdrawMethods[k] = r.withdrawMethods && typeof r.withdrawMethods[k] === 'boolean' ? r.withdrawMethods[k] : true; });
  out.pkOnlyPkr = r.pkOnlyPkr === true;
  out.pkrMin = whole(r.pkrMin, 1, 1000000, d.pkrMin); out.pkrFeePct = decimal(r.pkrFeePct, 0, 50, d.pkrFeePct);
  [2, 3, 4, 5, 6].forEach(l => { out.levelRewards[l] = whole(r.levelRewards && r.levelRewards[l], 0, 10000000, d.levelRewards[l]); });
  let ms = Array.isArray(r.referralMilestones) ? r.referralMilestones.map(x => ({ count: whole(x && x.count, 1, 100000, 0), reward: whole(x && x.reward, 0, 10000000, -1) })).filter(x => x.count > 0 && x.reward >= 0) : [];
  ms = ms.filter((x, i, a) => a.findIndex(y => y.count === x.count) === i).sort((a, b) => a.count - b.count).slice(0, 10);
  out.referralMilestones = ms.length ? ms : d.referralMilestones;
  out.activeReferralMinXp = whole(r.activeReferralMinXp, 0, 10000000, d.activeReferralMinXp);
  out.dailyShortlinks = { count: whole(r.dailyShortlinks && r.dailyShortlinks.count, 1, 100, d.dailyShortlinks.count), reward: whole(r.dailyShortlinks && r.dailyShortlinks.reward, 0, 10000000, d.dailyShortlinks.reward) };
  out.faucetReward = { every: whole(r.faucetReward && r.faucetReward.every, 1, 100000, d.faucetReward.every), reward: whole(r.faucetReward && r.faucetReward.reward, 0, 10000000, d.faucetReward.reward) };
  return out;
}
let _settings = null, _settingsAt = 0;
export function clearSettingsCache() { _settings = null; }
export async function getSettings(fresh) {           // cached for 60 s per server instance: one read a minute instead of one per page (fresh = the admin screen)
  if (!fresh && _settings && Date.now() - _settingsAt < 60000) return _settings;
  const snap = await col('settings').doc('app').get();
  _settings = normalizeSettings(snap.exists ? snap.data() : null); _settingsAt = Date.now();
  return _settings;
}
export async function saveSettings(settings) { await col('settings').doc('app').set(settings); clearSettingsCache(); }
export const groupRewardsConfig = st => {
  st = st || normalizeSettings(null);
  return {
    levels: LEVELS.filter(l => l.level >= 2).map(l => ({ level: l.level, name: l.name, reward: st.levelRewards[l.level] })),
    referral: st.referralMilestones, activeMinXp: st.activeReferralMinXp,
    dailyShortlinks: st.dailyShortlinks, faucet: st.faucetReward
  };
};

// ============================== PUBLIC ID (6 characters, e.g. K7M2QX) ==============================
function randomPublicId() {
  let s = PUBLIC_ID_LETTERS[crypto.randomInt(PUBLIC_ID_LETTERS.length)];
  for (let i = 1; i < 6; i++) s += PUBLIC_ID_CHARS[crypto.randomInt(PUBLIC_ID_CHARS.length)];
  return s;
}
// reserves a free ID for userId (the publicIds/<ID> document can only be created once, so two users can never share one)
export async function reservePublicId(userId) {
  for (let i = 0; i < 60; i++) {
    const id = randomPublicId();
    try { await col('publicIds').doc(id).create({ UserID: userId }); return id; } catch (e) { /* taken: try another */ }
  }
  fail('Could not create an ID right now. Please try again.');
}
// accepts the OLD long code (UserID) or the short PublicID, returns the real UserID (or null)
export async function resolveUserCode(code) {
  const c = String(code || '').trim(); if (!c) return null;
  if (/^U_[A-Za-z0-9]+$/.test(c)) { const s = await col('users').doc(c).get(); if (s.exists) return c; }
  const p = await col('publicIds').doc(c.toUpperCase()).get();
  return p.exists ? p.data().UserID : null;
}

// ============================== BALANCE ==============================
// Adds (or removes) tokens in ONE safe transaction: balance, level bonus, XP/level, today's earnings, recent list,
// the weekly prize-pool score and the transaction record. Returns the amount that was really credited.
// userInc = extra numeric fields to add on the user in the same transaction, e.g. { PtcViewCount: 1 }
export async function creditBalance(userId, amount, type, reference, userInc) {
  amount = Number(amount) || 0;
  const userRef = col('users').doc(userId), txnRef = col('transactions').doc(genId('TXN')), ts = now();
  let finalAmount = 0;
  await tx(async t => {
    const snap = await t.get(userRef);
    if (!snap.exists) { finalAmount = 0; return; }
    const u = snap.data(), lifetime = Number(u.LifetimeEarned) || 0;
    finalAmount = LEVEL_BONUS_TYPES.includes(type) && amount > 0 ? Math.round(amount * (1 + levelFromXp(lifetime).bonus) * 100) / 100 : amount;
    const upd = { Balance: round6((Number(u.Balance) || 0) + finalAmount) };
    let newLife = lifetime;
    if (XP_TYPES.includes(type)) { newLife = Math.max(0, lifetime + finalAmount); upd.LifetimeEarned = newLife; upd.Level = levelFromXp(newLife).level; }
    if (type === 'faucet_earning') upd.FaucetClaims = (Number(u.FaucetClaims) || 0) + 1;
    const dk = dayKey(ts), base = u.TodayKey === dk ? (Number(u.TodayEarned) || 0) : 0;
    upd.TodayKey = dk; upd.TodayEarned = finalAmount > 0 ? base + finalAmount : base;
    const row = { TxnID: txnRef.id, UserID: userId, Type: type, Amount: finalAmount, Method: 'internal', Status: 'Approved', Reference: String(reference || ''), Timestamp: ts };
    upd.Recent = [row, ...(Array.isArray(u.Recent) ? u.Recent : [])].slice(0, 10);
    if (userInc) for (const k of Object.keys(userInc)) upd[k] = (Number(u[k]) || 0) + userInc[k];
    t.update(userRef, upd);
    t.set(txnRef, row);
    if (EARNING_TYPES.includes(type)) {
      t.set(col('weeks').doc(weekKey(weekStartMs(ts))).collection('earners').doc(userId),
        { UserID: userId, Name: String(u.Name || 'User'), Emoji: levelFromXp(newLife).emoji, Earned: inc(finalAmount) }, { merge: true });
    }
  });
  if (EARNING_TYPES.includes(type) && finalAmount > 0) {
    try { await payReferralCommission(userId, finalAmount); } catch (e) { console.error('referral commission error', e.message); }
  }
  return finalAmount;
}

// ============================== REFERRALS ==============================
// referrals/<referred user id>  (a person has at most one referrer)
export async function registerReferral(referrerId, referredId) {
  await col('referrals').doc(referredId).set({ ReferralID: genId('REF'), ReferrerUserID: referrerId, ReferredUserID: referredId, SignupBonusPaid: false, Level1Earned: 0, Level2Earned: 0, CreatedAt: now() });
}
export async function payReferralSignupBonusIfEligible(referredId) {
  const ref = col('referrals').doc(referredId);
  let referrer = null;
  await tx(async t => {                                  // flips the flag once, so the bonus can never be paid twice
    const s = await t.get(ref);
    if (!s.exists || s.data().SignupBonusPaid === true) return;
    t.update(ref, { SignupBonusPaid: true }); referrer = s.data().ReferrerUserID;
  });
  if (referrer) await creditBalance(referrer, REFERRAL_SIGNUP_BONUS, 'referral_signup_bonus', 'Referred user first withdrawal: ' + referredId);
}
export async function payReferralCommission(earnerId, earned) {
  const r1 = await col('referrals').doc(earnerId).get();
  if (!r1.exists) return;
  const l1Id = r1.data().ReferrerUserID;
  const refUser = await col('users').doc(l1Id).get();
  const rate = levelFromXp(refUser.exists ? refUser.data().LifetimeEarned : 0).refL1 || LEVEL_1_COMMISSION;
  const c1 = earned * rate;
  await creditBalance(l1Id, c1, 'referral_commission_l1', 'From ' + earnerId);
  await col('referrals').doc(earnerId).update({ Level1Earned: inc(c1) });
  const r2 = await col('referrals').doc(l1Id).get();
  if (r2.exists) {
    const c2 = earned * LEVEL_2_COMMISSION;
    await creditBalance(r2.data().ReferrerUserID, c2, 'referral_commission_l2', 'From ' + earnerId);
    await col('referrals').doc(l1Id).update({ Level2Earned: inc(c2) });
  }
}
export async function getReferralStats(userId) {
  const rows = (await col('referrals').where('ReferrerUserID', '==', userId).get()).docs.map(d => d.data());
  return { success: true, referralCode: userId, totalReferrals: rows.length, signupBonusesPaid: rows.filter(r => r.SignupBonusPaid === true).length,
    level1CommissionEarned: rows.reduce((s, r) => s + Number(r.Level1Earned || 0), 0), level2CommissionEarned: rows.reduce((s, r) => s + Number(r.Level2Earned || 0), 0) };
}

// ============================== HCAPTCHA ==============================
export async function verifyHCaptcha(token) {
  const sec = env('HCAPTCHA_SECRET_KEY');
  if (!token || !sec) return false;
  try {
    const r = await fetchJson('https://hcaptcha.com/siteverify', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ secret: sec, response: String(token) }).toString() });
    return !!(r.json && r.json.success === true);
  } catch (e) { return false; }
}

// HMAC with the session secret (used by the number captcha)
export const sessionHmac = payload => hmacHex(payload, secret());
