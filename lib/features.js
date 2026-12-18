// VEXORA — user, PTC ads, advertiser credit, deposits, withdrawals, faucet, shortlinks (Firebase version of Code.gs)
import crypto from 'node:crypto';
import {
  PTC_REWARD_TOKENS, PTC_ADVERTISER_RATE_PER_1000, PTC_COOLDOWN_MS, PTC_MIN_VIEWS, PTC_MAX_VIEWS, PTC_REQUIRE_CAPTCHA, PTC_HCAPTCHA_EVERY,
  PTC_CAPTCHA_DIGITS, PTC_CAPTCHA_MAX_TRIES, PTC_CAPTCHA_MAX_AGE_MS, SHORTLINK_MIN_WAIT_MS, SHORTLINK_MAX_AGE_MS, WITHDRAW_MIN_ACCOUNT_AGE_DAYS,
  MAX_DEPOSIT_USDT, MAX_PROOF_CHARS, MAX_PENDING_DEPOSITS, PKR_ONLY_FOR_PAKISTAN, FAUCET_BASE_COOLDOWN_MS, TOKENS_PER_USDT, TOKENS_TO_PKR_RATE,
  TERMS_VERSION, col, tx, inc, now, genId, round6, sha256Hex, hmacHex, sessionHmac, signToken, verifyToken, createSessionToken, createAdTicket, verifyAdTicket,
  levelFromXp, levelInfoFor, groupRewardsConfig, reservePublicId, resolveUserCode, creditBalance, registerReferral, payReferralSignupBonusIfEligible,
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
  const want = env('GOOGLE_CLIENT_ID');
  if (want && d.aud !== want) fail('Google login token was not issued for this site.');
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
  const u = ctx.user; let publicId = u.PublicID;
  if (!publicId) { publicId = await reservePublicId(ctx.userId); await col('users').doc(ctx.userId).update({ PublicID: publicId }); }
  return { success: true,
    user: { UserID: u.UserID, Name: u.Name, Email: u.Email, Balance: u.Balance, Role: u.Role, Status: u.Status, ReferralCode: u.ReferralCode, PublicID: publicId, Country: String(u.Country || '') },
    todayEarning: u.TodayKey === dayKey() ? Number(u.TodayEarned) || 0 : 0,
    recentTransactions: Array.isArray(u.Recent) ? u.Recent : [], levelInfo: levelInfoFor(u.LifetimeEarned), groupRewards: groupRewardsConfig() };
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
  const tryRef = col('captchaTries').doc(nonce), tries = (await tryRef.get()).data()?.n || 0;
  if (tries >= PTC_CAPTCHA_MAX_TRIES) return { success: false, error: 'Too many wrong tries. Please get a new code.', expired: true };
  const answer = String(body.answer || '').replace(/\D/g, '');
  if (sessionHmac([ctx.userId, adId, nonce, answer].join('|')) !== hash) {
    await tryRef.set({ n: tries + 1, t: now() });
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
  const spent = ads.filter(a => a.Status !== 'rejected').reduce((s, a) => s + (Number(a.CostUSDT) || 0), 0);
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
  if (!PTC_REWARD_TOKENS[duration]) return { success: false, error: 'Invalid duration.' };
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
  const key = env('IMGBB_API_KEY')
