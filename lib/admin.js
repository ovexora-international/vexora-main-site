// VEXORA — admin panel actions, weekly prize pool, clean-up, data import (Firebase version of Code.gs)
import {
  PTC_REWARD_TOKENS, PTC_UNLIMITED_VIEWS, TOTAL_WEEKLY_POOL, PRIZE_PERCENTAGES, SITE_ORIGIN, col, db, tx, now, genId, round6, sha256Hex, env, fail, isHttps,
  requireAdmin, levelFromXp, creditBalance, payReferralSignupBonusIfEligible, weekStartMs, weekKey, timingSafeEqual,
  getSettings, saveSettings, normalizeSettings, WITHDRAW_METHODS
} from './base.js';
import { adminReport, adminExportSheet } from './report.js';
import { wallSecretState, secretEnvNames } from './offers.js';
import { telegramCheck, telegramSetWebhook } from './telegram.js';
import { adViewMode, parseYouTubeId, checkYouTubeEmbeddable, youTubeWatchUrl, sendFaucetPayLTC } from './features.js';

const LAST = 60;
const PROCESSING_LOCK_MS = 2 * 60 * 1000;
async function userMap(ids) {                          // {id: {Name, Email}} only for the ids that are needed
  const map = {}; await Promise.all([...new Set(ids)].map(async id => { const s = await col('users').doc(id).get(); if (s.exists) map[id] = { Name: s.data().Name, Email: s.data().Email }; })); return map;
}

export async function adminGet(action, ctx, params, baseUrl) {
  requireAdmin(ctx);
  switch (action) {
    case 'adminOverview': return adminOverview();
    case 'adminReport': return adminReport();
    case 'adminWithdrawals': return adminWithdrawals(params.status || 'Pending');
    case 'adminDeposits': return adminDeposits(params.status || 'Pending', baseUrl, params.token);
    case 'adminAds': return adminAdsList();
    case 'adminShortlinks': return adminShortlinksList();
    case 'adminShortlinkNext': return adminShortlinkNext();
    case 'adminOfferwalls': return adminOfferwallsList();
    case 'adminPostbacks': return adminPostbacks();
    case 'adminTelegramCheck': return telegramCheck();
    case 'adminSettings': return { success: true, settings: await getSettings(true) };
    case 'adminUsers': return adminUsersList(params.q);
    case 'adminDuplicates': return adminDuplicates();
    case 'adminSupport': return { success: true, messages: [] };                    // support chat lives in Firestore ("support" collection), read by the admin page itself
  }
  return { success: false, error: 'Unknown admin action' };
}
export async function adminPost(action, ctx, body, baseUrl) {
  requireAdmin(ctx);
  switch (action) {
    case 'adminWithdrawalAction': return adminWithdrawalAction(body);
    case 'adminDepositAction': return adminDepositAction(body);
    case 'adminAdAction': return adminAdAction(body);
    case 'adminAddAd': return adminAddAd(body);
    case 'adminShortlinkSave': return adminShortlinkSave(body);
    case 'adminOfferwallUpdate': return adminOfferwallUpdate(body);
    case 'adminOfferwallAdd': return adminOfferwallAdd(body);
    case 'adminSettingsSave': return adminSettingsSave(body);
    case 'adminUserAction': return adminUserAction(body);
    case 'adminExportSheet': return adminExportSheet();
    case 'adminTelegramSetWebhook': return telegramSetWebhook(baseUrl);
  }
  return { success: false, error: 'Unknown admin action' };
}

async function count(q) { try { return (await q.count().get()).data().count; } catch (e) { return (await q.get()).size; } }
async function adminOverview() {
  let totalBalance = 0;
  try { const r = await col('users').aggregate({ total: (await import('firebase-admin/firestore')).AggregateField.sum('Balance') }).get(); totalBalance = r.data().total || 0; }
  catch (e) { totalBalance = 0; }
  const [users, pw, pd, review, active] = await Promise.all([
    count(col('users')), count(col('withdrawals').where('Status', '==', 'Pending')),
    count(col('transactions').where('Type', '==', 'deposit').where('Status', '==', 'Pending')),
    count(col('ads').where('Status', '==', 'pending_review')), count(col('ads').where('Status', '==', 'active'))]);
  return { success: true, users, totalBalance, pendingWithdrawals: pw, pendingDeposits: pd, adsToReview: review, activeAds: active, supportWaiting: 0 };
}

async function adminWithdrawals(status) {
  const want = String(status).toLowerCase();
  const all = (await col('withdrawals').get()).docs.map(d => d.data()).filter(w => String(w.Status).toLowerCase() === want);
  all.sort(want === 'pending' ? (a, b) => a.RequestedAt - b.RequestedAt : (a, b) => b.RequestedAt - a.RequestedAt);
  const rows = all.slice(0, LAST), users = await userMap(rows.map(w => w.UserID));
  return { success: true, withdrawals: rows.map(w => ({ WithdrawID: w.WithdrawID, UserID: w.UserID, Name: (users[w.UserID] || {}).Name || '', Email: (users[w.UserID] || {}).Email || '',
    TokenAmount: Number(w.TokenAmount) || 0, Method: w.Method, WalletAddress: w.WalletAddress, Status: w.Status, RequestedAt: Number(w.RequestedAt) || 0, PayoutValue: Number(w.PayoutValue) || 0, PayoutCurrency: w.PayoutCurrency || '', FeeValue: Number(w.FeeValue) || 0, GrossValue: Number(w.GrossValue) || 0, FeePct: Number(w.FeePct) || 0 })) };
}
async function adminWithdrawalAction(body) {
  const ref = col('withdrawals').doc(String(body.withdrawId || '_')), op = String(body.op);
  if (!['approve', 'reject', 'pay'].includes(op)) return { success: false, error: 'Unknown operation.' };
  // Claim the request inside ONE transaction BEFORE any money or tokens move, so two taps / two admins can never both act.
  const claim = await tx(async t => {
    const s = await t.get(ref); if (!s.exists) return { error: 'Withdrawal not found.' };
    const w = s.data();
    if (w.Status === 'Processing') {
      if (op === 'pay') return { error: 'This payment may already have been sent. Check FaucetPay history, then use "Mark as paid" or "Reject".' };
      if (now() - Number(w.ProcessingAt || 0) < PROCESSING_LOCK_MS) return { error: 'This payment is still running. Wait 2 minutes, then check FaucetPay history.' };
    } else if (w.Status !== 'Pending') return { error: 'Already processed (' + w.Status + ').' };
    if (op === 'pay') {
      if (!/faucetpay/i.test(String(w.Method))) return { error: 'Only FaucetPay withdrawals can be paid here.' };
      t.update(ref, { Status: 'Processing', ProcessingAt: now() });
    } else t.update(ref, { Status: op === 'reject' ? 'Rejected' : 'Approved', ProcessedAt: now() });
    return { w };
  });
  if (claim.error) return { success: false, error: claim.error };
  const w = claim.w;
  if (op === 'reject') { await creditBalance(w.UserID, Number(w.TokenAmount), 'withdrawal_refund', 'Rejected ' + w.WithdrawID); return { success: true, message: 'Rejected and tokens returned to the user.' }; }
  if (op === 'approve') { await payReferralSignupBonusIfEligible(w.UserID); return { success: true, message: 'Approved.' }; }

  const pay = await sendFaucetPayLTC(String(w.WalletAddress).trim(), Number(w.PayoutValue));
  if (pay.unknown) return { success: false, error: 'No clear answer from FaucetPay: it may have been sent. Do NOT pay again. Check FaucetPay history (see the Processing tab).' };
  if (!pay.success) {                                  // definitely not sent: it can be tried again
    await ref.update({ Status: 'Pending', ProcessingAt: 0 });
    return { success: false, error: 'FaucetPay: ' + pay.error };
  }
  await ref.update({ Status: 'Approved', ProcessedAt: now(), PayoutValue: pay.ltc, PayoutCurrency: 'LTC' });
  const id = genId('TXN');
  await col('transactions').doc(id).set({ TxnID: id, UserID: w.UserID, Type: 'withdrawal', Amount: -Number(w.TokenAmount), Method: w.Method, Status: 'Approved', Reference: 'FaucetPay ' + (pay.payoutId || w.WithdrawID) + ' | ' + pay.ltc + ' LTC', Timestamp: now() });
  await payReferralSignupBonusIfEligible(w.UserID);
  return { success: true, message: 'Paid ' + pay.ltc + ' LTC.' };
}

async function adminDeposits(status, baseUrl, token) {
  const want = String(status).toLowerCase();
  const all = (await col('transactions').where('Type', '==', 'deposit').get()).docs.map(d => d.data()).filter(t => String(t.Status).toLowerCase() === want);
  all.sort(want === 'pending' ? (a, b) => a.Timestamp - b.Timestamp : (a, b) => b.Timestamp - a.Timestamp);
  const rows = all.slice(0, LAST), users = await userMap(rows.map(t => t.UserID));
  return { success: true, deposits: rows.map(t => {
    const p = String(t.ProofURL || ''), proof = p.startsWith('inline:') ? baseUrl + '?action=adminProofImage&txnId=' + encodeURIComponent(p.slice(7)) + '&token=' + encodeURIComponent(token || '') : (/^https:\/\//.test(p) ? p : '');
    return { TxnID: t.TxnID, UserID: t.UserID, Name: (users[t.UserID] || {}).Name || '', Email: (users[t.UserID] || {}).Email || '', Amount: Number(t.Amount) || 0, Method: t.Method, Status: t.Status, Reference: String(t.Reference || ''), ProofUrl: proof, Timestamp: Number(t.Timestamp) || 0 };
  }) };
}
export async function adminProofImage(ctx, txnId) {
  requireAdmin(ctx);
  const s = await col('proofs').doc(String(txnId || '_')).get();
  const m = s.exists && String(s.data().data).match(/^data:(image\/[a-z]+);base64,(.+)$/i);
  return m ? { mime: m[1], buffer: Buffer.from(m[2], 'base64') } : null;
}
async function adminDepositAction(body) {
  const ref = col('transactions').doc(String(body.txnId || '_')), op = String(body.op);
  if (op !== 'approve' && op !== 'reject') return { success: false, error: 'Unknown operation.' };
  const res = await tx(async t => {
    const s = await t.get(ref); if (!s.exists) return { error: 'Payment not found.' };
    const d = s.data();
    if (d.Type !== 'deposit') return { error: 'Not a payment record.' };
    if (d.Status !== 'Pending') return { error: 'Already processed (' + d.Status + ').' };
    t.update(ref, { Status: op === 'approve' ? 'Approved' : 'Rejected' }); return { d };
  });
  if (res.error) return { success: false, error: res.error };
  if (op === 'reject') await col('depositRefs').doc(sha256Hex(String(res.d.Reference || '').toLowerCase())).delete();   // a rejected reference may be sent again
  return { success: true, message: op === 'approve' ? 'Approved. The advertiser now has ad credit.' : 'Rejected.' };
}

async function adminAdsList() {
  const rows = (await col('ads').orderBy('CreatedAt', 'desc').limit(150).get()).docs.map(d => d.data()).map(a => ({
    AdID: a.AdID, Advertiser: a.AdvertiserEmail, Title: a.Title, TargetURL: a.TargetURL, Duration: Number(a.Duration) || 0, TotalViews: Number(a.TotalViewsBought) || 0, ViewsUsed: Number(a.ViewsUsed) || 0,
    Status: a.Status, ViewMode: adViewMode(a.ViewMode), CostUSDT: Number(a.CostUSDT) || 0, RemainingUSDT: a.RemainingUSDT === undefined || a.RemainingUSDT === '' ? null : Number(a.RemainingUSDT), CreatedAt: Number(a.CreatedAt) || 0 }));
  return { success: true, ads: rows };
}
async function adminAdAction(body) {
  const ref = col('ads').doc(String(body.adId || '_')), s = await ref.get(); if (!s.exists) return { success: false, error: 'Ad not found.' };
  const a = s.data(), op = String(body.op);
  if (op === 'activate') { if (a.Status !== 'pending_review' && a.Status !== 'paused') return { success: false, error: 'This ad cannot be activated (' + a.Status + ').' }; await ref.update({ Status: 'active' }); }
  else if (op === 'pause') { if (a.Status !== 'active') return { success: false, error: 'Only active ads can be paused.' }; await ref.update({ Status: 'paused' }); }
  else if (op === 'reject') {                  // only the views NOT yet delivered return to the advertiser's credit
    return tx(async t => {                     // in a transaction, so a view counted at the same moment is not lost
      const d = (await t.get(ref)).data();
      if (d.Status === 'rejected' || d.Status === 'completed') return { success: false, error: 'Already ' + d.Status + '.' };
      const total = Number(d.TotalViewsBought) || 0, used = Math.min(Number(d.ViewsUsed) || 0, total);
      t.update(ref, { Status: 'rejected', SpentUSDT: total ? round6((Number(d.CostUSDT) || 0) * used / total) : 0, RemainingUSDT: 0 });
      return { success: true };
    });
  }
  else return { success: false, error: 'Unknown operation.' };
  return { success: true };
}
async function adminAddAd(body) {
  const title = String(body.title || '').trim();
  if (title.length < 3 || title.length > 80 || /[<>]/.test(title)) return { success: false, error: 'Title must be 3 to 80 characters, without < or >.' };
  const url = String(body.url || '').trim();
  if (!isHttps(url)) return { success: false, error: 'Link must start with https:// and have no spaces.' };
  const duration = String(body.duration);
  if (!PTC_REWARD_TOKENS[duration]) return { success: false, error: 'Duration must be 5, 10, 30 or 60.' };
  let views = PTC_UNLIMITED_VIEWS;
  if (!body.unlimited) { views = Math.floor(Number(body.views)); if (!(views >= 1) || views > PTC_UNLIMITED_VIEWS) return { success: false, error: 'Enter the number of views.' }; }
  const viewMode = adViewMode(body.viewMode); let saved = url;
  if (viewMode === 'video') {
    const vid = parseYouTubeId(url); if (!vid) return { success: false, error: 'For a video ad, paste a normal YouTube link (youtube.com/watch?v=... or youtu.be/...).' };
    const bad = await checkYouTubeEmbeddable(vid); if (bad) return { success: false, error: bad };
    saved = youTubeWatchUrl(vid);
  }
  const ref = col('ads').doc(genId('AD'));
  await ref.set({ AdID: ref.id, AdvertiserEmail: 'admin', Title: title, TargetURL: saved, Duration: duration, PricePerView: PTC_REWARD_TOKENS[duration], TotalViewsBought: views, ViewsUsed: 0, Status: 'active', CreatedAt: now(), ProofImageURL: '', ViewMode: viewMode, CostUSDT: 0 });
  return { success: true, adId: ref.id };
}

async function adminShortlinksList() {
  return { success: true, links: (await col('shortlinks').get()).docs.map(d => d.data()).map(l => ({ LinkID: l.LinkID, Title: l.Title, OriginalURL: l.OriginalURL, ShortURL: l.ShortURL, Reward: Number(l.Reward) || 0, Status: l.Status })) };
}
async function adminShortlinkNext() {
  let max = 0; (await col('shortlinks').get()).docs.forEach(d => { const m = /^SL(\d+)$/.exec(d.id); if (m) max = Math.max(max, Number(m[1])); });
  return { success: true, linkId: 'SL' + (max + 1), destination: SITE_ORIGIN + '/claim.html?linkId=SL' + (max + 1) };
}
async function adminShortlinkSave(body) {
  const id = String(body.linkId || '').trim();
  if (!/^SL\d+$/.test(id)) return { success: false, error: 'Bad link id.' };
  const title = String(body.title || '').trim();
  if (title.length < 2 || title.length > 60 || /[<>]/.test(title)) return { success: false, error: 'Title must be 2 to 60 characters, without < or >.' };
  const shortUrl = String(body.shortUrl || '').trim(); if (!isHttps(shortUrl)) return { success: false, error: 'Short link must start with https://' };
  const reward = Math.floor(Number(body.reward)); if (!(reward >= 1) || reward > 1000000) return { success: false, error: 'Reward must be a whole number of Tokens (1 or more).' };
  const status = String(body.status) === 'inactive' ? 'inactive' : 'active';
  await col('shortlinks').doc(id).set({ LinkID: id, Title: title, OriginalURL: SITE_ORIGIN + '/claim.html?linkId=' + id, ShortURL: shortUrl, Reward: reward, Status: status }, { merge: true });
  return { success: true };
}
async function adminOfferwallsList() {
  return { success: true, walls: (await col('offerwalls').get()).docs.map(d => d.data()).map(w => ({ WallID: w.WallID, ProviderName: w.ProviderName, Status: w.Status, TokenMultiplier: Number(w.TokenMultiplier) || 0,
    HasLink: !!String(w.IframeURL || '').trim(), Link: String(w.IframeURL || '').slice(0, 400), SecretState: wallSecretState(w), EnvNames: secretEnvNames(w).slice(0, 3) })) };      // the secret itself is never sent
}
// Withdrawal methods on/off + Telegram bonus amounts. A partial update is fine: only the parts that are sent change.
async function adminSettingsSave(body) {
  const cur = (await col('settings').doc('app').get()).data() || {}, next = JSON.parse(JSON.stringify(normalizeSettings(cur)));
  const int = (v, lo, hi, label) => { const n = Number(v); if (v === '' || v === null || !Number.isInteger(n) || n < lo || n > hi) throw new Error(label + ' must be a whole number from ' + lo + ' to ' + hi.toLocaleString('en-US') + '.'); return n; };
  try {
    if (body.withdrawMethods) for (const k of WITHDRAW_METHODS) if (body.withdrawMethods[k] !== undefined) { if (typeof body.withdrawMethods[k] !== 'boolean') throw new Error('Bad value for ' + k + '.'); next.withdrawMethods[k] = body.withdrawMethods[k]; }
    if (body.pkOnlyPkr !== undefined) { if (typeof body.pkOnlyPkr !== 'boolean') throw new Error('Bad value.'); next.pkOnlyPkr = body.pkOnlyPkr; }
    if (body.pkrMin !== undefined) next.pkrMin = int(body.pkrMin, 1, 1000000, 'Minimum PKR payout');
    if (body.pkrFeePct !== undefined) { const f = Number(body.pkrFeePct); if (body.pkrFeePct === '' || !Number.isFinite(f) || f < 0 || f > 50 || Math.round(f * 100) !== f * 100) throw new Error('PKR fee must be a number from 0 to 50 with at most 2 decimals.'); next.pkrFeePct = f; }
    if (body.levelRewards) for (const l of [2, 3, 4, 5, 6]) if (body.levelRewards[l] !== undefined) next.levelRewards[l] = int(body.levelRewards[l], 0, 10000000, 'Level ' + l + ' reward');
    if (body.referralMilestones !== undefined) {
      const list = Array.isArray(body.referralMilestones) ? body.referralMilestones : [];
      if (!list.length || list.length > 10) throw new Error('Give 1 to 10 referral milestones.');
      const m = list.map((x, i) => ({ count: int(x && x.count, 1, 100000, 'Referral milestone ' + (i + 1) + ' (number of referrals)'), reward: int(x && x.reward, 0, 10000000, 'Referral milestone ' + (i + 1) + ' reward') }));
      if (new Set(m.map(x => x.count)).size !== m.length) throw new Error('Each referral milestone needs a different number of referrals.');
      next.referralMilestones = m.sort((a, b) => a.count - b.count);
    }
    if (body.activeReferralMinXp !== undefined) next.activeReferralMinXp = int(body.activeReferralMinXp, 0, 10000000, 'Active-referral minimum');
    if (body.dailyShortlinks) { next.dailyShortlinks = { count: int(body.dailyShortlinks.count, 1, 100, 'Daily shortlinks needed'), reward: int(body.dailyShortlinks.reward, 0, 10000000, 'Daily shortlinks reward') }; }
    if (body.faucetReward) { next.faucetReward = { every: int(body.faucetReward.every, 1, 100000, 'Faucet claims needed'), reward: int(body.faucetReward.reward, 0, 10000000, 'Faucet reward') }; }
  } catch (e) { return { success: false, error: e.message }; }
  await saveSettings(next);
  return { success: true, message: 'Saved. Users see the change within a minute.', settings: next };
}

// the newest postbacks (offerwall / task rewards) and what happened to each: the quickest way to see why a reward did not arrive
async function adminPostbacks() {
  const rows = (await col('postbackLog').orderBy('Timestamp', 'desc').limit(20).get()).docs.map(d => d.data());
  return { success: true, now: now(), postbacks: rows.map(r => {
    let p = {}; try { p = JSON.parse(r.Params || '{}'); } catch (e) {}
    return { Timestamp: Number(r.Timestamp) || 0, WallID: String(r.WallID || ''), Result: String(r.Result || ''), User: String(p.subId || p.tracking_id || p.user_id || ''), Reward: String(p.reward !== undefined ? p.reward : (p.reward_vc !== undefined ? p.reward_vc : (p.amount_usd !== undefined ? p.amount_usd : (p.payout !== undefined ? p.payout : '')))) };
  }) };
}
const LINK_OK = /^(https:\/\/[^\s]+|[A-Za-z0-9_\-.\/]+\.html(\?[^\s]*)?)$/;      // a web address, or one of our own pages like cpagrip-wall.html?tracking_id=[USER_ID]
function checkSecretAndLink(body, patch) {
  if (body.secretKey !== undefined && String(body.secretKey).trim() !== '') {
    const sec = String(body.secretKey).trim();
    if (/^https?:\/\//i.test(sec)) return 'That looks like a web address, not a secret key. Copy the Secret / Security hash / Password from the provider\'s dashboard.';
    if (sec.length < 4 || sec.length > 200 || /\s/.test(sec)) return 'The secret key must be 4 to 200 characters without spaces.';
    patch.SecretKey = sec;
  }
  if (body.iframeUrl !== undefined && String(body.iframeUrl).trim() !== '') {
    const u = String(body.iframeUrl).trim();
    if (u.length > 600 || !LINK_OK.test(u)) return 'The wall link must start with https:// (or be one of our own .html pages).';
    patch.IframeURL = u;
  }
  return '';
}
async function adminOfferwallUpdate(body) {
  const ref = col('offerwalls').doc(String(body.wallId || '_')); if (!(await ref.get()).exists) return { success: false, error: 'Offerwall not found.' };
  const mult = Number(body.tokenMultiplier); if (!(mult > 0) || mult > 1000000) return { success: false, error: 'Token multiplier must be a number above 0.' };
  const patch = { Status: String(body.status) === 'inactive' ? 'inactive' : 'active', TokenMultiplier: mult };
  const bad = checkSecretAndLink(body, patch); if (bad) return { success: false, error: bad };
  await ref.update(patch); return { success: true, message: patch.SecretKey ? 'Saved (secret key updated).' : 'Saved.' };
}
async function adminOfferwallAdd(body) {
  const id = String(body.wallId || '').trim().toUpperCase();
  if (!/^[A-Z0-9_]{2,12}$/.test(id)) return { success: false, error: 'Wall ID: 2 to 12 letters or numbers, like BCT2.' };
  const name = String(body.providerName || '').trim();
  if (name.length < 2 || name.length > 40 || /[<>]/.test(name)) return { success: false, error: 'Write the provider name (2 to 40 characters).' };
  const mult = Number(body.tokenMultiplier); if (!(mult > 0) || mult > 1000000) return { success: false, error: 'Token multiplier must be a number above 0.' };
  const ref = col('offerwalls').doc(id); if ((await ref.get()).exists) return { success: false, error: id + ' already exists. Edit it instead.' };
  const doc = { WallID: id, ProviderName: name, IframeURL: '', APIKey: '', SecretKey: '', TokenMultiplier: mult, Status: String(body.status) === 'inactive' ? 'inactive' : 'active' };
  const bad = checkSecretAndLink(body, doc); if (bad) return { success: false, error: bad };
  await ref.set(doc); return { success: true, message: id + ' added.' };
}

// Firestore cannot search "contains": a search term is matched as Public ID, User ID, e-mail, or the start of the name.
// accounts that share a payout wallet or a signup IP (newest 2000 withdrawals and 1000 users)
async function adminDuplicates() {
  const [wd, us] = await Promise.all([col('withdrawals').orderBy('RequestedAt', 'desc').limit(2000).get(), col('users').orderBy('CreatedAt', 'desc').limit(1000).get()]);
  const users = new Map(us.docs.map(d => [d.data().UserID, d.data()]));
  const wallets = {}, ips = {};
  const add = (map, key, id) => { (map[key] = map[key] || new Set()).add(id); };
  wd.docs.forEach(d => { const w = d.data(); if (w.WalletAddress) add(wallets, String(w.WalletAddress).toLowerCase(), w.UserID); });
  users.forEach((u, id) => { if (u.SignupIP && u.SignupIP !== 'unknown') add(ips, String(u.SignupIP), id); });
  const pick = (map, type) => Object.entries(map).filter(([, s]) => s.size > 1).sort((a, b) => b[1].size - a[1].size).slice(0, 25).map(([key, s]) => ({ type, key, ids: [...s].slice(0, 10) }));
  const groups = [...pick(wallets, 'Same wallet'), ...pick(ips, 'Same signup IP')];
  await Promise.all([...new Set(groups.flatMap(g => g.ids))].filter(id => !users.has(id)).map(async id => { const s = await col('users').doc(id).get(); if (s.exists) users.set(id, s.data()); }));
  return { success: true, groups: groups.map(g => ({ type: g.type, key: g.key, users: g.ids.map(id => { const u = users.get(id) || {}; return { UserID: id, Name: u.Name || '', Email: u.Email || '', Status: u.Status || '', Role: u.Role || '' }; }) })) };
}

async function adminUsersList(q) {
  const term = String(q || '').trim(); let docs = [];
  if (!term) docs = (await col('users').orderBy('CreatedAt', 'desc').limit(25).get()).docs;
  else {
    const found = new Map(), add = s => s.docs.forEach(d => found.set(d.id, d));
    const byId = await col('users').doc(term).get(); if (byId.exists) found.set(byId.id, byId);
    const pid = await col('publicIds').doc(term.toUpperCase()).get(); if (pid.exists) { const u = await col('users').doc(pid.data().UserID).get(); if (u.exists) found.set(u.id, u); }
    add(await col('users').where('Email', '==', term).limit(5).get()); add(await col('users').where('Email', '==', term.toLowerCase()).limit(5).get());
    add(await col('users').where('Name', '>=', term).where('Name', '<=', term + '\uf8ff').limit(15).get());
    docs = [...found.values()].slice(0, 25);
  }
  return { success: true, users: docs.map(d => d.data()).map(u => ({ UserID: u.UserID, PublicID: String(u.PublicID || ''), Country: String(u.Country || ''), Name: u.Name, Email: u.Email, Balance: Number(u.Balance) || 0, Role: u.Role, Status: u.Status || 'active', CreatedAt: Number(u.CreatedAt) || 0, Telegram: u.TelegramID ? (u.TelegramUsername ? '@' + u.TelegramUsername : 'id ' + u.TelegramID) : '' })) };
}
async function adminUserAction(body) {
  const ref = col('users').doc(String(body.targetUserId || '_')), s = await ref.get(); if (!s.exists) return { success: false, error: 'User not found.' };
  const u = s.data(), op = String(body.op);
  if (op === 'ban' || op === 'unban') {
    if (String(u.Role).trim().toLowerCase() === 'admin') return { success: false, error: 'An admin cannot be banned.' };
    await ref.update({ Status: op === 'ban' ? 'banned' : 'active' }); return { success: true, message: op === 'ban' ? 'User banned.' : 'User unbanned.' };
  }
  if (op === 'unlinkTelegram') { await ref.update({ TelegramID: '', TelegramUsername: '', TelegramLinkedAt: 0, TelegramJoined: '' }); return { success: true, message: 'Telegram unlinked. The user can link a Telegram account again.' }; }
  if (op === 'adjust') {
    const amount = Math.round(Number(body.amount)), reason = String(body.reason || '').trim();
    if (!amount || Math.abs(amount) > 10000000) return { success: false, error: 'Enter a whole number of Tokens (use - to remove).' };
    if (reason.length < 3 || reason.length > 100) return { success: false, error: 'Write a short reason (3 to 100 characters).' };
    await creditBalance(u.UserID, amount, 'admin_adjustment', 'Admin: ' + reason);
    const bal = Number((await ref.get()).data().Balance) || 0; return { success: true, message: 'Done. New balance: ' + bal + ' Token.', balance: bal };
  }
  return { success: false, error: 'Unknown operation.' };
}

// ============================== WEEKLY PRIZE POOL ==============================
const prizeOn = async () => { const s = await col('settings').doc('prizepool').get(); return !(s.exists && s.data().enabled === false); };
export async function getWeeklyPrizePool() {
  if (!(await prizeOn())) return { success: true, enabled: false, leaderboard: [], totalPool: 0, endsAt: 0 };
  const start = weekStartMs(), top = await col('weeks').doc(weekKey(start)).collection('earners').orderBy('Earned', 'desc').limit(10).get();
  const leaderboard = top.docs.map((d, i) => { const e = d.data(); return { rank: i + 1, name: e.Name || 'User', tokensEarned: e.Earned, emoji: e.Emoji || '', estimatedPrize: Math.round(TOTAL_WEEKLY_POOL * (PRIZE_PERCENTAGES[i + 1] || 0)) }; });
  return { success: true, enabled: true, leaderboard, totalPool: TOTAL_WEEKLY_POOL, endsAt: start + 7 * 86400000 };
}
// cron: Monday shortly after midnight (Pakistan time) pays LAST week's top 10, once
export async function runWeeklyPrizePool() {
  if (!(await prizeOn())) return 'Prize pool is OFF. Nothing paid.';
  const last = weekStartMs() - 7 * 86400000, key = weekKey(last), runRef = col('prizeRuns').doc(key);
  try { await runRef.create({ t: now() }); } catch (e) { return 'Already paid: ' + key; }
  const top = await col('weeks').doc(key).collection('earners').orderBy('Earned', 'desc').limit(10).get();
  let i = 0;
  for (const d of top.docs) {
    const rank = ++i, e = d.data(), prize = Math.round(TOTAL_WEEKLY_POOL * (PRIZE_PERCENTAGES[rank] || 0));
    await col('prizePool').doc(key + '_' + rank).set({ Date: 'Week of ' + key, Rank: rank, UserID: e.UserID, UserName: e.Name, TokensEarned: e.Earned, PrizeToken: prize, Status: 'Paid' });
    await creditBalance(e.UserID, prize, 'weekly_prize_pool', 'Rank ' + rank + ' - Week of ' + key);
  }
  return 'Paid ' + top.size + ' winners for ' + key;
}

// ============================== CLEAN-UP (cron, daily) ==============================
// earning history older than 14 days (deposits and withdrawals are never deleted), logs, old week boards, finished markers
async function purge(collection, field, cutoff, keep) {
  let removed = 0, cursor = null;
  for (let round = 0; round < 15; round++) {
    let q = col(collection).where(field, '<', cutoff).orderBy(field).limit(400); if (cursor) q = q.startAfter(cursor);
    const snap = await q.get(); if (snap.empty) break;
    const batch = db().batch();
    snap.docs.forEach(d => { if (keep && keep(d.data())) return; batch.delete(d.ref); removed++; });
    await batch.commit(); cursor = snap.docs[snap.docs.length - 1];
    if (snap.size < 400) break;
  }
  return removed;
}
export async function runCleanup() {
  const day = 86400000, t = now(), out = {};
  out.transactions = await purge('transactions', 'Timestamp', t - 14 * day, r => r.Type === 'deposit' || r.Type === 'withdrawal');
  out.postbackLog = await purge('postbackLog', 'Timestamp', t - 7 * day);
  out.ipLog = await purge('ipLog', 'Timestamp', t - 30 * day);
  out.captchaTries = await purge('captchaTries', 't', t - day);
  out.slStarts = await purge('slStarts', 't', t - day);
  out.tgLinks = await purge('tgLinks', 'exp', t);
  out.postbackRefs = await purge('postbackRefs', 't', t - 30 * day);
  return out;
}

// ============================== DATA IMPORT (from the Apps Script exporter, scripts/Migration.gs) ==============================
const IMPORT_OK = /^(users|ads|transactions|withdrawals|shortlinks|offerwalls|referrals|prizePool|cooldowns|slClaims|weeks\/\d{4}-\d{2}-\d{2}\/earners)$/;
export async function migrationImport(body) {
  const want = env('MIGRATION_SECRET');
  if (!want || !timingSafeEqual(want, String(body.secret || ''))) return { success: false, error: 'Not allowed.' };
  const name = String(body.collection || ''), docs = Array.isArray(body.docs) ? body.docs : [];
  if (!IMPORT_OK.test(name)) return { success: false, error: 'Unknown collection.' };
  if (docs.length > 400) return { success: false, error: 'Too many documents in one call (max 400).' };
  const batch = db().batch(); let n = 0;
  for (const item of docs) {
    const id = String(item.id || '').trim(), data = item.data;
    if (!id || id.includes('/') || !data || typeof data !== 'object') continue;
    const ref = name.startsWith('weeks/') ? col('weeks').doc(name.split('/')[1]).collection('earners').doc(id) : col(name).doc(id);
    batch.set(ref, data); n++;
    if (name === 'users' && data.PublicID) { batch.set(col('publicIds').doc(String(data.PublicID).toUpperCase()), { UserID: id }); n++; }
    if (name === 'transactions' && data.Type === 'deposit' && data.Status !== 'Rejected') { batch.set(col('depositRefs').doc(sha256Hex(String(data.Reference || '').toLowerCase())), { TxnID: id, UserID: data.UserID, t: now() }); n++; }
  }
  await batch.commit();
  return { success: true, written: n };
}
