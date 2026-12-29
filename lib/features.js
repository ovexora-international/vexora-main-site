// VEXORA — user, PTC ads, advertiser credit, deposits, withdrawals, faucet, shortlinks (Firebase version of Code.gs)
import crypto from 'node:crypto';
import {
  PTC_REWARD_TOKENS, PTC_ADVERTISER_RATE_PER_1000, PTC_COOLDOWN_MS, PTC_MIN_VIEWS, PTC_MAX_VIEWS, PTC_REQUIRE_CAPTCHA, PTC_HCAPTCHA_EVERY,
  PTC_CAPTCHA_DIGITS, PTC_CAPTCHA_MAX_TRIES, PTC_CAPTCHA_MAX_AGE_MS, SHORTLINK_MIN_WAIT_MS, SHORTLINK_MAX_AGE_MS, WITHDRAW_MIN_ACCOUNT_AGE_DAYS,
  MAX_DEPOSIT_USDT, MAX_PROOF_CHARS, MAX_PENDING_DEPOSITS, PKR_ONLY_FOR_PAKISTAN, FAUCET_BASE_COOLDOWN_MS, TOKENS_PER_USDT, TOKENS_TO_PKR_RATE,
  TERMS_VERSION, col, tx, inc, now, genId, round6, sha256Hex, hmacHex, sessionHmac, signToken, verifyToken, createSessionToken, createAdTicket, verifyAdTicket,
  levelFromXp, levelInfoFor, groupRewardsConfig, getSettings, reservePublicId, resolveUserCode, creditBalance, registerReferral, payReferralSignupBonusIfEligible,
  verifyHCaptcha, fetchJson, dayKey, env, fail, isHttps
} from './base.js';
import { telegramWithdrawBlock } from './telegram.js';

// ============================== LOGIN + USER ==============================
async function verifyGoogleIdToken(idToken) {
  if (!idToken) fail('Missing Google ID token.');
  const r = await fetchJson('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken));
  const d = r.json;
  if (!d || d.error || !d.email) fail('Invalid Google login token.');
  if (Number(d.exp) * 1000 < now()) fail('Google login token expired.');
  // the fallback is the same public ID as in config.js, so the check can never be skipped
  const want = env('GOOGLE_CLIENT_ID', '28032329800-cbomi45s0ioea9mfoqsq6rlk802gqg59.apps.googleusercontent.com').trim();
  if (d.aud !== want) fail('Google login token was not issued for this site.');
  return { email: d.email, name: d.name || d.email, sub: d.sub, picture: d.picture || '' };
}

export async function loginWithGoogle(body, ip, country) {
  const profile = await verifyGoogleIdToken(body.idToken);
  const found = await col('users').where('Email', '==', profile.email).limit(1).get();
  let user = found.empty ? null : found.docs[0].data();
  if (user && String(user.Status).toLowerCase() === 'banned') return { success: false, error: 'Your account is suspended.' };
  const ts = now(), accepted = String(body.acceptedTerms || '').slice(0, 20);

  if (!user) {
    const userId = genId('U'), publicId = await reservePublicId(userId);
    const referrerId = await resolveUserCode(body.referredBy);
    user = { UserID: userId, Name: profile.name, Email: profile.email, GoogleID: profile.sub, Balance: 0, Role: 'user', Status: 'active', SignupIP: ip, LastLoginIP: ip,
      CreatedAt: ts, LastLoginAt: ts, ReferredBy: referrerId || '', ReferralCode: userId, PublicID: publicId, LifetimeEarned: 0, Level: 1, ReferralMilestone: 0,
      ShortlinkDailyClaim: '', FaucetClaims: 0, FaucetClaimsRewarded: 0, PtcViewCount: 0, LastFaucetAt: 0, Country: country || '', Recent: [],
      TermsVersion: accepted, TermsAcceptedAt: accepted ? ts : 0 };
    await col('users').doc(userId).create(user);
    await logIP(userId, profile.email, ip, 'signup');
    if (referrerId && referrerId !== userId) {
      const ref = (await col('users').doc(referrerId).get()).data();
      const sameIp = ref && ip && ip !== 'unknown' && (String(ref.SignupIP) === ip || String(ref.LastLoginIP) === ip);   // same network = no referral (account is not blocked)
      if (!sameIp) await registerReferral(referrerId, userId);
    }
  } else {
    const upd = { LastLoginIP: ip, LastLoginAt: ts };
    if (country && (!user.Country || String(user.LastLoginIP) !== String(ip))) { upd.Country = country; user.Country = country; }
    if (!user.PublicID) { upd.PublicID = await reservePublicId(user.UserID); user.PublicID = upd.PublicID; }
    if (accepted) { upd.TermsVersion = accepted; upd.TermsAcceptedAt = ts; }
    await col('users').doc(user.UserID).update(upd);
    await logIP(user.UserID, profile.email, ip, 'login');
  }
  return { success: true,
    user: { UserID: user.UserID, Name: user.Name, Email: user.Email, Balance: user.Balance, Role: user.Role || 'user', ReferralCode: user.ReferralCode || user.UserID, PublicID: String(user.PublicID || ''), Country: String(user.Country || '') },
    picture: profile.picture, token: createSessionToken(user.UserID) };
}
async function logIP(userId, email, ip, action) { try { await col('ipLog').doc(genId('LOG')).set({ UserID: userId, Email: email, IPAddress: ip, Action: action, Timestamp: now() }); } catch (e) {} }

export async function getUserFull(ctx) {
  const u = ctx.user, st = await getSettings(); let publicId = u.PublicID;
  if (!publicId) { publicId = await reservePublicId(ctx.userId); await col('users').doc(ctx.userId).update({ PublicID: publicId }); }
  return { success: true,
    user: { UserID: u.UserID, Name: u.Name, Email: u.Email, Balance: u.Balance, Role: u.Role, Status: u.Status, ReferralCode: u.ReferralCode, PublicID: publicId, Country: String(u.Country || '') },
    todayEarning: u.TodayKey === dayKey() ? Number(u.TodayEarned) || 0 : 0,
    recentTransactions: Array.isArray(u.Recent) ? u.Recent : [], levelInfo: levelInfoFor(u.LifetimeEarned), groupRewards: groupRewardsConfig(st),
    withdrawSettings: { methods: st.withdrawMethods, pkOnlyPkr: st.pkOnlyPkr, pkrMin: st.pkrMin, pkrFeePct: st.pkrFeePct } };
}
export const getMyRole = ctx => ({ success: true, role: String(ctx.user.Role || 'user').trim().toLowerCase(), country: String(ctx.user.Country || '') });
export async function refreshCountry(ctx, country) {
  if (country && country !== String(ctx.user.Country || '')) await col('users').doc(ctx.userId).update({ Country: country });
  return { success: true, country: country || String(ctx.user.Country || '') };
}
export async function getUserTransactions(ctx) {
  const rows = (await col('transactions').where('UserID', '==', ctx.userId).get()).docs.map(d => d.data());
  return { success: true, transactions: rows };
}
export async function getUserWithdrawals(ctx) {
  const rows = (await col('withdrawals').where('UserID', '==', ctx.userId).get()).docs.map(d => d.data());
  return { success: true, withdrawals: rows };
}

// ============================== PTC: price list, captcha, ads ==============================
export const ptcCostUSDT = (duration, totalViews) => round6(Number(totalViews) * (PTC_ADVERTISER_RATE_PER_1000[String(duration)] || 0) / 1000);
export const getAdRates = () => ({ success: true, rates: PTC_ADVERTISER_RATE_PER_1000, minViews: PTC_MIN_VIEWS, maxViews: PTC_MAX_VIEWS });
export const adViewMode = v => { v = String(v || ''); return (v === 'tab' || v === 'video') ? v : 'frame'; };

const SEG = { a: [0, 0, 16, 0], b: [16, 0, 16, 15], c: [16, 15, 16, 30], d: [0, 30, 16, 30], e: [0, 15, 0, 30], f: [0, 0, 0, 15], g: [0, 15, 16, 15] };
const DIGIT_SEGS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];
export function captchaSvg(code) {
  const rnd = (a, b) => a + Math.random() * (b - a), colors = ['#2B3A67', '#7B2D8E', '#0F7B6C', '#B5471B', '#1D5FA8'];
  const jit = v => (v + rnd(-1.3, 1.3)).toFixed(1);
  const noise = o => { let s = ''; for (let i = 0; i < 4; i++) s += `<line x1="${rnd(0, 220).toFixed(0)}" y1="${rnd(0, 72).toFixed(0)}" x2="${rnd(0, 220).toFixed(0)}" y2="${rnd(0, 72).toFixed(0)}" stroke="${colors[Math.floor(rnd(0, colors.length))]}" stroke-width="1.6" opacity="${o}"/>`; return s; };
  let out = '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="72" viewBox="0 0 220 72"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FBFCFF"/><stop offset="1" stop-color="#E4EAFB"/></linearGradient></defs><rect width="220" height="72" rx="10" fill="url(#g)"/>' + noise(0.55);
  for (let i = 0; i < 16; i++) out += `<circle cx="${rnd(2, 218).toFixed(0)}" cy="${rnd(2, 70).toFixed(0)}" r="${rnd(0.8, 1.8).toFixed(1)}" fill="#8A93B8" opacity="0.5"/>`;
  const startX = 110 - (code.length * 38) / 2 + 11;
  for (let i = 0; i < code.length; i++) {
    const segs = DIGIT_SEGS[Number(code[i])], color = colors[Math.floor(rnd(0, colors.length))];
    out += `<g transform="translate(${(startX + i * 38).toFixed(1)},${(21 + rnd(-4, 4)).toFixed(1)}) rotate(${rnd(-12, 12).toFixed(1)} 8 15)" stroke="${color}" stroke-width="3.4" stroke-linecap="round" fill="none">`;
    for (const sg of segs) { const p = SEG[sg]; out += `<path d="M${jit(p[0])} ${jit(p[1])} L${jit(p[2])} ${jit(p[3])}"/>`; }
    out += '</g>';
  }
  return out + noise(0.35) + '</svg>';
}
// the answer is never sent to the browser: the challenge holds only a signed hash of (user, ad, nonce, answer)
export function makeNumberCaptcha(userId, adId, forcedCode) {
  let code = forcedCode ? String(forcedCode) : '';
  while (code.length < PTC_CAPTCHA_DIGITS) code += String(crypto.randomInt(10));
  const nonce = crypto.randomBytes(6).toString('hex');
  const hash = sessionHmac([userId, adId, nonce, code].join('|'));
  return { challenge: signToken(['CAPC', userId, adId, nonce, hash, now()].join('|')), image: 'data:image/svg+xml;base64,' + Buffer.from(captchaSvg(code)).toString('base64') };
}
const ptcCaptchaMode = u => !PTC_REQUIRE_CAPTCHA ? 'none' : ((Number(u.PtcViewCount) || 0) % PTC_HCAPTCHA_EVERY) === PTC_HCAPTCHA_EVERY - 1 ? 'hcaptcha' : 'simple';

export async function getPtcCaptcha(ctx, body) {
  const adId = String(body.adId || ''), s = adId ? await col('ads').doc(adId).get() : null;
  if (!s || !s.exists || s.data().Status !== 'active') return { success: false, error: 'Ad not found or no longer active.' };
  return Object.assign({ success: true }, makeNumberCaptcha(ctx.userId, adId));
}
export async function verifyPtcCaptcha(ctx, body) {
  const adId = String(body.adId || ''); let p;
  try { p = verifyToken(String(body.challenge || '')).split('|'); } catch (e) { return { success: false, error: 'This code is not valid any more. Tap "New code".', expired: true }; }
  if (p[0] !== 'CAPC' || p[1] !== ctx.userId || p[2] !== adId) return { success: false, error: 'This code is not valid. Tap "New code".', expired: true };
  const nonce = p[3], hash = p[4];
  if (now() - Number(p[5]) > PTC_CAPTCHA_MAX_AGE_MS) return { success: false, error: 'This code expired. Tap "New code".', expired: true };
  const tryRef = col('captchaTries').doc(nonce), answer = String(body.answer || '').replace(/\D/g, '');
  const right = sessionHmac([ctx.userId, adId, nonce, answer].join('|')) === hash;
  // read and count in ONE transaction, so many requests sent together cannot get around the try limit
  const tries = await tx(async t => {
    const n = (await t.get(tryRef)).data()?.n || 0;
    if (n < PTC_CAPTCHA_MAX_TRIES && !right) t.set(tryRef, { n: n + 1, t: now() });
    return n;
  });
  if (tries >= PTC_CAPTCHA_MAX_TRIES) return { success: false, error: 'Too many wrong tries. Please get a new code.', expired: true };
  if (!right) {
    const left = PTC_CAPTCHA_MAX_TRIES - tries - 1;
    return { success: false, error: left > 0 ? 'Wrong code. ' + left + (left === 1 ? ' try left.' : ' tries left.') : 'Wrong code. Please get a new code.', expired: left <= 0 };
  }
  return { success: true, pass: signToken(['CPASS', ctx.userId, adId, now()].join('|')) };
}
function verifyCaptchaPass(pass, userId, adId) {
  try { const p = verifyToken(String(pass || '')).split('|'); return p[0] === 'CPASS' && p[1] === userId && p[2] === adId && (now() - Number(p[3])) < 15 * 60 * 1000; } catch (e) { return false; }
}

const cooldownLeftMsg = last => { const left = last + PTC_COOLDOWN_MS - now(); return 'You can watch this ad again in ' + Math.floor(left / 3600000) + 'h ' + Math.ceil((left % 3600000) / 60000) + 'm.'; };
async function cooldownDoc(userId) { return ((await col('cooldowns').doc(userId).get()).data() || {}).ptc || {}; }

// only the fields users need (never the advertiser's e-mail or proof)
export async function getActiveAds(ctx) {
  const [adsSnap, cd] = await Promise.all([col('ads').where('Status', '==', 'active').get(), cooldownDoc(ctx.userId)]);
  const t = now();
  const ads = adsSnap.docs.map(d => d.data()).filter(a => Number(a.ViewsUsed) < Number(a.TotalViewsBought)).map(a => {
    const next = cd[a.AdID] ? cd[a.AdID] + PTC_COOLDOWN_MS : 0;
    return { AdID: a.AdID, Title: a.Title, TargetURL: a.TargetURL, Duration: a.Duration, ViewMode: adViewMode(a.ViewMode), AvailableAt: next > t ? next : 0 };
  });
  return { success: true, ads, serverNow: t };
}

export async function startAdView(ctx, body) {
  const s = await col('ads').doc(String(body.adId || '_')).get(), ad = s.exists ? s.data() : null;
  if (!ad || ad.Status !== 'active') return { success: false, error: 'Ad not found or no longer active.' };
  if (Number(ad.ViewsUsed) >= Number(ad.TotalViewsBought)) return { success: false, error: 'This ad has finished all its views.' };
  const last = (await cooldownDoc(ctx.userId))[ad.AdID] || 0;
  if (last && now() - last < PTC_COOLDOWN_MS) return { success: false, error: cooldownLeftMsg(last) };
  const mode = ptcCaptchaMode(ctx.user);
  const out = { success: true, ticket: createAdTicket(ctx.userId, ad.AdID), duration: Number(ad.Duration), title: String(ad.Title), targetUrl: String(ad.TargetURL), viewMode: adViewMode(ad.ViewMode), captchaMode: mode, captcha: PTC_REQUIRE_CAPTCHA };
  if (mode === 'simple') { const c = makeNumberCaptcha(ctx.userId, ad.AdID); out.challenge = c.challenge; out.image = c.image; }
  return out;
}

export async function watchAd(ctx, body) {
  const adId = String(body.adId || ''), adRef = col('ads').doc(adId || '_'), s = await adRef.get();
  if (!s.exists) return { success: false, error: 'Ad not found' };
  const ad = s.data();
  if (ad.Status !== 'active') return { success: false, error: 'This ad is no longer active.' };
  if (Number(ad.ViewsUsed) >= Number(ad.TotalViewsBought)) return { success: false, error: 'This ad has finished all its views.' };
  verifyAdTicket(body.ticket, ctx.userId, adId, Number(ad.Duration) * 1000);
  if (PTC_REQUIRE_CAPTCHA) {
    const mode = ptcCaptchaMode(ctx.user);
    const hcOk = body.captchaToken ? await verifyHCaptcha(body.captchaToken) : false, passOk = body.pass ? verifyCaptchaPass(body.pass, ctx.userId, adId) : false;
    if (!(hcOk || (mode === 'simple' && passOk))) return { success: false, captchaMode: mode, error: mode === 'hcaptcha' ? 'Captcha needed: please solve the hCaptcha to claim.' : 'Captcha not verified: please solve the number code first.' };
  }
  const reward = PTC_REWARD_TOKENS[String(ad.Duration)] || 0, cdRef = col('cooldowns').doc(ctx.userId);
  // one transaction: the view slot is taken (views counter + 24h lock) BEFORE any token is paid, so a double tap cannot pay twice
  await tx(async t => {
    const [as, cs] = await Promise.all([t.get(adRef), t.get(cdRef)]);
    const a = as.data(), ptc = (cs.data() || {}).ptc || {}, last = ptc[adId] || 0, ts = now();
    if (a.Status !== 'active') fail('This ad is no longer active.');
    if (Number(a.ViewsUsed) >= Number(a.TotalViewsBought)) fail('This ad has finished all its views.');
    if (last && ts - last < PTC_COOLDOWN_MS) fail(cooldownLeftMsg(last));
    const used = Number(a.ViewsUsed || 0) + 1, upd = { ViewsUsed: used };
    if (used >= Number(a.TotalViewsBought)) upd.Status = 'completed';
    if (String(a.AdvertiserEmail) !== 'admin') upd.RemainingUSDT = Math.max(0, round6((Number(a.TotalViewsBought) - used) * ptcCostUSDT(a.Duration, 1)));
    t.update(adRef, upd);
    for (const k of Object.keys(ptc)) if (ts - ptc[k] > PTC_COOLDOWN_MS) delete ptc[k];     // forget locks that are over
    ptc[adId] = ts; t.set(cdRef, { ptc });
  });
  const paid = await creditBalance(ctx.userId, reward, 'ptc_earning', 'Ad:' + adId, { PtcViewCount: 1 });
  return { success: true, reward: paid };
}

// ============================== ADVERTISER: credit + submit ==============================
function creditFrom(deposits, ads) {
  const deposited = deposits.reduce((s, t) => s + (Number(t.Amount) || 0), 0);
  // a rejected ad only costs what was already delivered (SpentUSDT, saved when it was rejected)
  const spent = ads.reduce((s, a) => s + (Number(a.Status === 'rejected' ? a.SpentUSDT : a.CostUSDT) || 0), 0);
  return { deposited, spent, available: round6(deposited - spent) };
}
const depositsQ = uid => col('transactions').where('UserID', '==', uid).where('Type', '==', 'deposit').where('Status', '==', 'Approved');
export async function getAdCredit(ctx) {
  const [d, a] = await Promise.all([depositsQ(ctx.userId).get(), col('ads').where('AdvertiserEmail', '==', ctx.user.Email).get()]);
  const c = creditFrom(d.docs.map(x => x.data()), a.docs.map(x => x.data()));
  return { success: true, deposited: c.deposited, spent: c.spent, available: c.available };
}

export function parseYouTubeId(url) {
  const u = String(url || '').trim();
  const m = u.match(/^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:[^#\s]*&)?v=([A-Za-z0-9_-]{11})(?:[&#][^\s]*)?$/i) || u.match(/^https:\/\/youtu\.be\/([A-Za-z0-9_-]{11})(?:[?&#][^\s]*)?$/i)
    || u.match(/^https:\/\/(?:www\.|m\.)?youtube\.com\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})(?:[?&#\/][^\s]*)?$/i);
  return m ? m[1] : '';
}
export const youTubeWatchUrl = id => 'https://www.youtube.com/watch?v=' + id;
export async function checkYouTubeEmbeddable(id) {
  try {
    const r = await fetchJson('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(youTubeWatchUrl(id)));
    if (r.status === 200) return '';
    if (r.status === 404) return 'This YouTube video was not found (or it is private).';
    if (r.status === 401 || r.status === 403) return 'This YouTube video does not allow embedding (or it is private). Turn embedding on in YouTube Studio, or use another video.';
  } catch (e) { /* YouTube did not answer: the admin review still checks the ad */ }
  return '';
}

export async function submitAd(ctx, body) {
  const title = String(body.title || '').trim();
  if (title.length < 3 || title.length > 80) return { success: false, error: 'Title must be 3 to 80 characters.' };
  if (/[<>]/.test(title)) return { success: false, error: 'Title cannot contain < or >.' };
  const targetUrl = String(body.targetUrl || '').trim();
  if (!isHttps(targetUrl)) return { success: false, error: 'Target URL must start with https:// and contain no spaces.' };
  const viewMode = adViewMode(body.viewMode); let savedUrl = targetUrl;
  if (viewMode === 'video') {
    const vid = parseYouTubeId(targetUrl);
    if (!vid) return { success: false, error: 'For a video ad, paste a normal YouTube link (youtube.com/watch?v=... or youtu.be/...).' };
    const bad = await checkYouTubeEmbeddable(vid); if (bad) return { success: false, error: bad };
    savedUrl = youTubeWatchUrl(vid);
  }
  const duration = String(body.duration);
  if (!Object.hasOwn(PTC_REWARD_TOKENS, duration)) return { success: false, error: 'Invalid duration.' };
  const totalViews = Math.floor(Number(body.totalViews));
  if (!(totalViews >= PTC_MIN_VIEWS) || totalViews > PTC_MAX_VIEWS) return { success: false, error: 'Views must be between ' + PTC_MIN_VIEWS + ' and ' + PTC_MAX_VIEWS + '.' };
  const cost = ptcCostUSDT(duration, totalViews), adRef = col('ads').doc(genId('AD'));
  await tx(async t => {                                  // the credit check and the booking happen together
    const [d, a] = await Promise.all([t.get(depositsQ(ctx.userId)), t.get(col('ads').where('AdvertiserEmail', '==', ctx.user.Email))]);
    const c = creditFrom(d.docs.map(x => x.data()), a.docs.map(x => x.data()));
    if (c.available + 1e-9 < cost) fail('Not enough ad credit. This ad costs ' + cost.toFixed(5) + ' USDT but you only have ' + Math.max(0, c.available).toFixed(5) + ' USDT of approved payments left. Send payment and wait for approval.');
    t.set(adRef, { AdID: adRef.id, AdvertiserEmail: ctx.user.Email, Title: title, TargetURL: savedUrl, Duration: duration, PricePerView: PTC_REWARD_TOKENS[duration],
      TotalViewsBought: totalViews, ViewsUsed: 0, Status: 'pending_review', CreatedAt: now(), ProofImageURL: '', ViewMode: viewMode, CostUSDT: cost, RemainingUSDT: cost });
  });
  return { success: true, message: 'Ad submitted (' + cost.toFixed(5) + ' USDT reserved). It goes live after admin review.', adId: adRef.id, cost };
}

// ============================== DEPOSITS (ad payments) ==============================
// Proof picture: ImgBB when IMGBB_API_KEY is set (free), otherwise a small copy is kept inside Firestore.
async function saveProof(dataUrl, txnId) {
  const m = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/i);
  if (!m) return '';
  const key = env('IMGBB_API_KEY');
  if (key) {
    try {
      const r = await fetchJson('https://api.imgbb.com/1/upload?key=' + encodeURIComponent(key), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ image: m[2], name: txnId }).toString() }, 25000);
      const url = r.json && r.json.data && r.json.data.url;
      if (/^https:\/\//.test(url || '')) return url;
    } catch (e) { /* falls back below */ }
  }
  if (dataUrl.length <= 900000) { await col('proofs').doc(txnId).set({ data: dataUrl, t: now() }); return 'inline:' + txnId; }
  fail('The proof image is too large. Please use a smaller screenshot.');
}
export async function depositFunds(ctx, body) {
  const amount = round6(Number(body.amount));
  if (!(amount > 0) || amount > MAX_DEPOSIT_USDT) return { success: false, error: 'Enter a valid amount.' };
  const method = String(body.method || '');
  if (['faucetpay', 'crypto'].indexOf(method) === -1) return { success: false, error: 'Invalid payment method.' };
  const reference = String(body.reference || '').trim().replace(/proof\s*:/ig, 'proof -');
  if (reference.length < 5 || reference.length > 200) return { success: false, error: 'Reference must be 5 to 200 characters.' };
  const pending = (await col('transactions').where('UserID', '==', ctx.userId).where('Type', '==', 'deposit').where('Status', '==', 'Pending').get()).size;
  if (pending >= MAX_PENDING_DEPOSITS) return { success: false, error: 'You already have ' + MAX_PENDING_DEPOSITS + ' payments waiting for approval.' };
  const txnId = genId('TXN'); let proofUrl = '';
  if (body.proofImageBase64) {
    const raw = String(body.proofImageBase64);
    if (raw.length > MAX_PROOF_CHARS) return { success: false, error: 'The proof image is too large. Please use a smaller screenshot.' };
    if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(raw.slice(0, 40))) return { success: false, error: 'The proof must be a PNG, JPG, WEBP or GIF image.' };
    proofUrl = await saveProof(raw, txnId);
  }
  const refDoc = col('depositRefs').doc(sha256Hex(reference.toLowerCase()));
  await tx(async t => {
    if ((await t.get(refDoc)).exists) fail('This transaction reference was already submitted.');
    t.set(refDoc, { TxnID: txnId, UserID: ctx.userId, t: now() });
    t.set(col('transactions').doc(txnId), { TxnID: txnId, UserID: ctx.userId, Type: 'deposit', Amount: amount, Method: method, Status: 'Pending', Reference: reference, Timestamp: now(), ProofURL: proofUrl });
  });
  return { success: true, message: 'Payment recorded. You can submit ads after approval.', txnId };
}

// ============================== WITHDRAWALS ==============================
export function getMinTokensForMethod(method, st) {
  if (method === 'faucetpay_ltc') return 10000;
  if (method === 'crypto') return TOKENS_PER_USDT;
  if (method === 'pkr_easypaisa' || method === 'pkr_jazzcash') return Math.ceil(((st && st.pkrMin) || 560) / TOKENS_TO_PKR_RATE);       // minimum PKR set by the admin
  return 50000;
}
const round2 = n => Math.round(Number(n) * 100) / 100;
export function validateWalletForMethod(method, raw) {
  const w = String(raw || '').trim();
  if (method === 'faucetpay_ltc') {
    if (w.length <= 100 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(w)) return { ok: true, value: w };
    if (/^[A-Za-z0-9]{26,64}$/.test(w)) return { ok: true, value: w };
    return { ok: false, error: 'Enter your FaucetPay email (or LTC address) correctly.' };
  }
  if (method === 'crypto') return /^[A-Za-z0-9]{25,100}$/.test(w) ? { ok: true, value: w } : { ok: false, error: 'Enter a valid wallet address (letters and numbers only, no spaces).' };
  if (method === 'pkr_easypaisa' || method === 'pkr_jazzcash') {
    const digits = w.replace(/[\s\-+]/g, '');
    return /^(?:0092|92|0)?3\d{9}$/.test(digits) ? { ok: true, value: '0' + digits.slice(-10) } : { ok: false, error: 'Enter a valid mobile number like 03XXXXXXXXX.' };
  }
  return { ok: false, error: 'Invalid payout method.' };
}

let _ltc = { p: 0, t: 0 };
async function getLtcUsdPrice() {
  if (_ltc.p && now() - _ltc.t < 300000) return _ltc.p;
  let price = 0;
  try { price = Number(((await fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=litecoin&vs_currencies=usd')).json || {}).litecoin?.usd); } catch (e) {}
  if (!(price > 0)) { try { price = Number(((await fetchJson('https://api.binance.com/api/v3/ticker/price?symbol=LTCUSDT')).json || {}).price); } catch (e) {} }
  if (!(price > 0)) fail('Could not fetch LTC price, try again shortly.');
  _ltc = { p: price, t: now() }; return price;
}
// Result: success:true = sent. success:false = definitely NOT sent. unknown:true = it MAY have been sent: never refund or retry automatically.
export async function sendFaucetPayLTC(toAddress, usdtValue) {
  let sending = false;
  try {
    const apiKey = env('FAUCETPAY_API_KEY');
    if (!apiKey) return { success: false, error: 'FaucetPay API key not configured.' };
    const ltc = Math.floor((usdtValue / await getLtcUsdPrice()) * 1e8) / 1e8, litoshi = Math.floor(ltc * 1e8);
    if (litoshi < 1) return { success: false, error: 'Amount too small.' };
    sending = true;
    const r = await fetchJson('https://faucetpay.io/api/v1/send', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ api_key: apiKey, to: toAddress, amount: String(litoshi), currency: 'LTC' }).toString() }, 20000);
    if (r.json && Number(r.json.status) === 200) return { success: true, ltc, payoutId: r.json.payout_id || '' };
    const code = Number(r.json && r.json.status);
    if (r.status >= 500 || !(code > 0) || code >= 500) return { success: false, unknown: true, error: 'No clear answer from FaucetPay.' };
    return { success: false, error: r.json.message || 'FaucetPay error ' + code };
  } catch (e) { return { success: false, unknown: sending, error: e.message }; }
}

export async function requestWithdraw(ctx, body) {
  const st = await getSettings(), method = String(body.method || ''), tokenAmount = Math.floor(Number(body.amount)), minTokens = getMinTokensForMethod(method, st);
  if (['faucetpay_ltc', 'crypto', 'pkr_easypaisa', 'pkr_jazzcash'].indexOf(method) === -1) return { success: false, error: 'Invalid payout method.' };
  if (!tokenAmount || tokenAmount < minTokens) return { success: false, error: 'Minimum withdrawal for this method is ' + minTokens.toLocaleString('en-US') + ' tokens.' };
  const wallet = validateWalletForMethod(method, body.walletAddress);
  if (!wallet.ok) return { success: false, error: wallet.error };
  const me = ctx.user;
  if (Number(me.Balance) < tokenAmount) return { success: false, error: 'Insufficient balance.' };
  if (WITHDRAW_MIN_ACCOUNT_AGE_DAYS > 0) {
    const ageDays = (now() - Number(me.CreatedAt)) / 86400000;
    if (!isNaN(ageDays) && ageDays < WITHDRAW_MIN_ACCOUNT_AGE_DAYS) return { success: false, error: 'New accounts can withdraw after ' + WITHDRAW_MIN_ACCOUNT_AGE_DAYS + ' days. Please try again later.' };
  }
  if (st.withdrawMethods[method] === false) return { success: false, error: 'This payout method is switched off right now. Please choose another one.' };
  const country = String(me.Country || '').toUpperCase(), isPkr = method === 'pkr_easypaisa' || method === 'pkr_jazzcash';
  if (country === 'PK' && st.pkOnlyPkr && !isPkr) return { success: false, error: 'Accounts in Pakistan withdraw in PKR (Easypaisa or JazzCash).' };
  if (PKR_ONLY_FOR_PAKISTAN && country && country !== 'PK' && isPkr) return { success: false, error: 'PKR withdrawals (Easypaisa / JazzCash) are only for accounts in Pakistan.' };
  const tgBlock = await telegramWithdrawBlock(ctx.userId, me); if (tgBlock) return { success: false, error: tgBlock };

  let payoutValue, payoutCurrency, methodLabel, grossValue = 0, feeValue = 0;
  if (method === 'faucetpay_ltc') { payoutValue = tokenAmount / TOKENS_PER_USDT; payoutCurrency = 'USDT (paid in LTC)'; methodLabel = 'FaucetPay (LTC)'; }
  else if (method === 'crypto') { payoutValue = tokenAmount / TOKENS_PER_USDT; payoutCurrency = 'USDT'; methodLabel = 'Crypto Wallet'; }
  else {                                              // PKR: the fee stays with the site, the user gets the rest
    grossValue = round2(tokenAmount * TOKENS_TO_PKR_RATE); feeValue = round2(grossValue * st.pkrFeePct / 100); payoutValue = round2(grossValue - feeValue);
    payoutCurrency = 'PKR'; methodLabel = method === 'pkr_easypaisa' ? 'Easypaisa' : 'JazzCash';
  }

  const autoPay = method === 'faucetpay_ltc' && env('FAUCETPAY_AUTO', 'true') !== 'false' && !!env('FAUCETPAY_API_KEY');
  const userRef = col('users').doc(ctx.userId), wRef = col('withdrawals').doc(genId('WD')), ts = now();
  const rowBase = { WithdrawID: wRef.id, UserID: ctx.userId, TokenAmount: tokenAmount, Method: methodLabel, WalletAddress: wallet.value, Status: autoPay ? 'Processing' : 'Pending', ProcessingAt: autoPay ? ts : 0, RequestedAt: ts, ProcessedAt: 0, PayoutValue: payoutValue, PayoutCurrency: payoutCurrency, GrossValue: grossValue, FeeValue: feeValue, FeePct: feeValue ? st.pkrFeePct : 0 };
  // one wallet = one account. The first account that used a wallet keeps it.
  const usedMsg = 'This wallet is already linked to another account. Please contact support.';
  const ownerRef = col('walletOwners').doc(sha256Hex(wallet.value.toLowerCase()));
  const first = (await col('withdrawals').where('WalletAddress', '==', wallet.value).get()).docs.map(d => d.data())
    .filter(w => w.Status !== 'Rejected').sort((a, b) => a.RequestedAt - b.RequestedAt)[0];
  await tx(async t => {                                  // balance check + deduction + "only one pending request" together
    const [us, own, pend] = await Promise.all([t.get(userRef), t.get(ownerRef), t.get(col('withdrawals').where('UserID', '==', ctx.userId).where('Status', 'in', ['Pending', 'Processing']))]);
    const bal = Number(us.data().Balance) || 0;
    const owner = own.exists ? own.data().UserID : (first && first.UserID);
    if (owner && owner !== ctx.userId) fail(usedMsg);
    if (bal < tokenAmount) fail('Insufficient balance.');
    if (!pend.empty) fail('You already have a withdrawal waiting for review. Please wait until it is processed.');
    t.update(userRef, { Balance: round6(bal - tokenAmount) });
    t.set(wRef, rowBase);
    t.set(ownerRef, { UserID: ctx.userId, t: ts });
  });

  if (autoPay) {   // instant automatic payout
    const pay = await sendFaucetPayLTC(wallet.value, payoutValue);
    if (pay.unknown) {                                   // maybe sent: keep the tokens held until an admin checks FaucetPay
      console.error('FaucetPay result unknown', wRef.id, pay.error);
      return { success: true, message: 'Your withdrawal is being checked. Please do not request it again.', withdrawId: wRef.id, payoutValue, payoutCurrency };
    }
    if (!pay.success) {                                  // definitely not sent: tokens go back, the request disappears
      await tx(async t => { const [us, ws] = await Promise.all([t.get(userRef), t.get(wRef)]); if (!ws.exists || ws.data().Status !== 'Processing') return; t.update(userRef, { Balance: round6((Number(us.data().Balance) || 0) + tokenAmount) }); t.delete(wRef); });
      return { success: false, error: 'FaucetPay payout failed: ' + pay.error };
    }
    await wRef.update({ Status: 'Approved', ProcessedAt: now(), PayoutValue: pay.ltc, PayoutCurrency: 'LTC' });
    const tid = genId('TXN');
    await col('transactions').doc(tid).set({ TxnID: tid, UserID: ctx.userId, Type: 'withdrawal', Amount: -tokenAmount, Method: methodLabel, Status: 'Approved', Reference: 'FaucetPay ' + (pay.payoutId || wRef.id) + ' | ' + pay.ltc + ' LTC', Timestamp: now() });
    try { await payReferralSignupBonusIfEligible(ctx.userId); } catch (e) { console.error('referral bonus error', e.message); }
    return { success: true, message: 'Paid! ' + pay.ltc + ' LTC was sent to your FaucetPay account.', withdrawId: wRef.id, payoutValue: pay.ltc, payoutCurrency: 'LTC' };
  }
  return { success: true, message: feeValue ? 'Withdrawal request submitted. You will receive ' + payoutValue.toFixed(2) + ' PKR (' + grossValue.toFixed(2) + ' PKR minus ' + st.pkrFeePct + '% fee).' : 'Withdrawal request submitted for review.', withdrawId: wRef.id, payoutValue, payoutCurrency, grossValue, feeValue };
}

// ============================== FAUCET ==============================
export async function claimFaucet(ctx, body, ip) {
  if (!(await verifyHCaptcha(body.captchaToken))) return { success: false, error: 'Captcha verification failed. Please try again.' };
  const userRef = col('users').doc(ctx.userId); let cooldownMs = FAUCET_BASE_COOLDOWN_MS;
  await tx(async t => {                                  // the claim slot is taken first, so two quick taps cannot pay twice
    const u = (await t.get(userRef)).data(), ts = now();
    cooldownMs = levelFromXp(u.LifetimeEarned).faucetCooldownMs || FAUCET_BASE_COOLDOWN_MS;
    const diff = ts - (Number(u.LastFaucetAt) || 0);
    if (diff < cooldownMs) fail('Next claim available in ' + Math.ceil((cooldownMs - diff) / 60000) + ' minutes.');
    t.update(userRef, { LastFaucetAt: ts });
  });
  const reward = Math.floor(Math.random() * 21) + 30;
  const paid = await creditBalance(ctx.userId, reward, 'faucet_earning', 'Faucet claim IP:' + ip);
  return { success: true, reward: paid, cooldownMs };
}

// ============================== SHORTLINKS ==============================
function shortlinkNetwork(link) {
  const explicit = String(link.Network || '').trim(); if (explicit) return explicit;
  const title = String(link.Title || '').trim();
  return title.replace(/[\s\-_#:.(]*\d+\s*\)?\s*$/, '').trim() || title || 'Shortlink';
}
const slClaimRef = userId => col('slClaims').doc(userId + '_' + dayKey());
export async function getActiveShortlinks(ctx) {
  const [links, claims] = await Promise.all([col('shortlinks').where('Status', '==', 'active').get(), slClaimRef(ctx.userId).get()]);
  const done = claims.data() || {};
  return { success: true, shortlinks: links.docs.map(d => d.data()).map(l => ({ ...l, Network: shortlinkNetwork(l), ClaimedToday: !!done[l.LinkID] })) };
}
export async function startShortlink(ctx, body) {
  const linkId = String(body.linkId || ''), s = await col('shortlinks').doc(linkId || '_').get();
  if (!s.exists || s.data().Status !== 'active') return { success: false, error: 'Link not found' };
  if (((await slClaimRef(ctx.userId).get()).data() || {})[linkId]) return { success: false, error: 'You already claimed this link today. It resets at midnight.' };
  await col('slStarts').doc(ctx.userId + '_' + linkId).set({ t: now() });
  return { success: true, minWaitSeconds: Math.round(SHORTLINK_MIN_WAIT_MS / 1000) };
}
export async function completeShortlink(ctx, body) {
  const linkId = String(body.linkId || ''), s = await col('shortlinks').doc(linkId || '_').get();
  if (!s.exists || s.data().Status !== 'active') return { success: false, error: 'Link not found' };
  const startRef = col('slStarts').doc(ctx.userId + '_' + linkId), claimRef = slClaimRef(ctx.userId);
  await tx(async t => {
    const [st, cl] = await Promise.all([t.get(startRef), t.get(claimRef)]);
    if ((cl.data() || {})[linkId]) fail('You already claimed this link today. It resets at midnight.');
    if (!st.exists) fail('Please open this link from the Shortlinks page first, then finish it.');
    const waited = now() - Number(st.data().t);
    if (waited > SHORTLINK_MAX_AGE_MS) { t.delete(startRef); fail('This link session expired. Please open the link again from the Shortlinks page.'); }
    if (waited < SHORTLINK_MIN_WAIT_MS) fail('That was too fast. Please complete all the steps of the link, then try again.');
    t.set(claimRef, { [linkId]: now() }, { merge: true }); t.delete(startRef);
  });
  const paid = await creditBalance(ctx.userId, Number(s.data().Reward), 'shortlink_earning', 'Link:' + linkId);
  return { success: true, reward: paid };
}
