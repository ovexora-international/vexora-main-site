// VEXORA — offerwalls, universal postback, wall URLs (Firebase version of Code.gs)
import { col, tx, now, md5Hex, sha256Hex, timingSafeEqual, env, creditBalance, fail } from './base.js';

export async function getActiveOfferwalls() {
  const rows = (await col('offerwalls').where('Status', '==', 'active').get()).docs.map(d => d.data()).filter(o => String(o.IframeURL || '').trim());
  return { success: true, offerwalls: rows.map(o => ({ WallID: o.WallID, ProviderName: o.ProviderName, IframeURL: o.IframeURL, Status: o.Status })) };   // never the keys
}
// secret: the wall's SecretKey field first, then Vercel variables  <WALLID>_SECRET / <WALLID>_PASSWORD / SECRET_<WALLID> / <PROVIDER>_SECRET ...
export function secretEnvNames(wall) {
  const id = String(wall.WallID || '').toUpperCase().replace(/[^A-Z0-9]/g, '_'), pv = String(wall.ProviderName || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return ['SECRET_' + id, id + '_SECRET', id + '_PASSWORD', 'SECRET_' + pv, pv + '_SECRET', pv + '_PASSWORD', pv + '_SECRET_KEY'].filter((n, i, a) => n.length > 7 && a.indexOf(n) === i);
}
export function getWallSecret(wall) {
  const own = String(wall.SecretKey || '').trim(); if (own) return own;
  for (const n of secretEnvNames(wall)) { const v = env(n); if (v) return v.trim(); }
  return '';
}
// what the admin panel may show about a secret: never the value, only whether it is there
export function wallSecretState(wall) {
  const own = String(wall.SecretKey || '').trim();
  if (own) return /^https?:\/\//i.test(own) ? 'bad' : 'set';
  return secretEnvNames(wall).some(n => env(n)) ? 'env' : 'missing';
}
export async function getWallUrl(ctx, wallId) {
  const s = await col('offerwalls').doc(String(wallId || '_')).get(), wall = s.exists ? s.data() : null;
  if (!wall || wall.Status !== 'active') return { success: false, error: 'Offerwall not found' };
  let url = String(wall.IframeURL || '');
  if (url.includes('[USER_ID]')) url = url.split('[USER_ID]').join(encodeURIComponent(ctx.userId));
  if (url.includes('[SECURE_HASH]')) {
    const sec = getWallSecret(wall); if (!sec) return { success: false, error: 'This offerwall has no secret configured.' };
    url = url.split('[SECURE_HASH]').join(md5Hex(ctx.userId + '-' + sec));
  }
  return { success: true, url };
}

// Universal postback. Providers get plain "ok" / "ERROR: ...". Formats: BitcoTasks (signature), CPAGrip (password), CPX (secure_hash),
// MakeYouTask (token), AdsLab (adsl_sig, forwarded by api/adslab-postback.js), manual test (secret_key).
export async function offerwallPostback(params) {
  const p = params || {};
  const providerStyle = !!p.signature, cpagripStyle = !providerStyle && (p.tracking_id !== undefined || p.password !== undefined);
  const cpxStyle = !providerStyle && !cpagripStyle && p.trans_id !== undefined && p.user_id !== undefined;
  const mytStyle = !providerStyle && !cpagripStyle && !cpxStyle && p.tx_id !== undefined && p.token !== undefined && p.reward_vc !== undefined;
  const adslStyle = !providerStyle && !cpagripStyle && !cpxStyle && !mytStyle && p.adsl_sig !== undefined && p.txid !== undefined;
  const plainText = providerStyle || cpagripStyle || cpxStyle || mytStyle || adslStyle;

  const finish = async (code, message, extra) => {
    try {                                                 // the log never shows secrets
      const safe = { ...p }; ['secret_key', 'password', 'pbkey', 'signature', 'token', 'secure_hash', 'hash', 'adsl_sig'].forEach(k => { if (safe[k]) safe[k] = '***'; });
      await col('postbackLog').doc().set({ Timestamp: now(), WallID: p.wall_id || '', Params: JSON.stringify(safe).slice(0, 1500), Result: code + ': ' + message });
    } catch (e) {}
    if (plainText) return { raw: true, status: 200, text: (code === 'OK' || code === 'DUP') ? 'ok' : 'ERROR: ' + message };
    return { success: code !== 'ERR', message, ...(extra || {}) };
  };

  const ws = await col('offerwalls').doc(String(p.wall_id || '_')).get();
  if (!ws.exists) return finish('ERR', 'Unknown wall_id');
  const wall = ws.data();
  if (wall.Status !== 'active') return finish('ERR', 'This offerwall is not active');
  const secret = getWallSecret(wall);
  if (!secret) return finish('ERR', 'No secret found for this wall (SecretKey field or environment variable)');

  if (providerStyle) { if (!timingSafeEqual(md5Hex(String(p.subId || '') + String(p.transId || '') + String(p.reward || '') + secret), String(p.signature).toLowerCase())) return finish('ERR', "Signature doesn't match"); }
  else if (cpagripStyle) { if (!timingSafeEqual(String(p.password || ''), secret)) return finish('ERR', 'Invalid password'); }
  else if (cpxStyle) {
    // The user's own wall link contains md5(user_id-secret), so a user can see it: that hash alone is NOT proof that CPX sent the postback.
    // The private key in the postback address (pbkey, only known to you and CPX) is what protects CPX rewards, so it is required.
    const key = env('CPX_POSTBACK_KEY').trim();
    if (!key) return finish('ERR', 'CPX_POSTBACK_KEY is not set in Vercel: CPX rewards stay off until it is added (see README)');
    if (!timingSafeEqual(key, String(p.pbkey || ''))) return finish('ERR', 'CPX postback key is missing or wrong');
    const got = String(p.secure_hash || p.hash || '').toLowerCase();       // CPX signs with md5(user_id-secret) or md5(trans_id-secret): both are accepted
    if (!(timingSafeEqual(md5Hex(String(p.user_id) + '-' + secret), got) || timingSafeEqual(md5Hex(String(p.trans_id) + '-' + secret), got))) return finish('ERR', "CPX secure hash doesn't match");
  } else if (mytStyle) { if (!timingSafeEqual(sha256Hex(String(p.user_id || '') + String(p.reward_vc) + String(p.tx_id) + secret), String(p.token).toLowerCase())) return finish('ERR', "MakeYouTask token doesn't match"); }
  else if (adslStyle) { if (!timingSafeEqual(sha256Hex(String(p.txid) + '-' + secret), String(p.adsl_sig).toLowerCase())) return finish('ERR', "AdsLab signature doesn't match"); }
  else if (p.secret_key === undefined) return finish('ERR', 'No user/secret received. Params that arrived: ' + Object.keys(p).filter(k => k !== 'action').join(', '));
  else if (!timingSafeEqual(String(p.secret_key), secret)) return finish('ERR', 'Invalid secret key');

  // BitcoTasks / c.cx.ua "Test Postback" (debug=1): the secret and signature are right, so answer ok, but never credit a test
  if (String(p.debug) === '1') return finish('OK', 'Test postback: signature is correct, nothing was credited');

  const userId = String(p.subId || p.tracking_id || p.user_id || '').trim();
  const transId = String(p.transId || p.transaction_id || p.trans_id || p.tx_id || p.txid || '').trim(), offerId = String(p.offer_id || '').trim();
  const rewardRaw = mytStyle ? p.reward_vc : p.reward !== undefined ? p.reward : (p.payout !== undefined ? p.payout : (p.amount_usd !== undefined ? p.amount_usd : p.amount));
  const amount = Math.abs(Number(rewardRaw)) * (Number(wall.TokenMultiplier) || 1);
  if (!userId || !(amount > 0)) return finish('ERR', 'Missing user id or reward (userId="' + userId + '", reward="' + rewardRaw + '"). Check the offer link carries tracking_id=[USER_ID].');

  const isChargeback = String(p.status) === '2', suffix = isChargeback ? ':cb' : '';
  const prefix = wall.WallID + ':' + userId + ':' + (offerId || 'x') + ':';
  const reference = transId ? wall.WallID + ':' + transId + suffix : prefix + now() + suffix;
  if (!(await col('users').doc(userId).get()).exists) return finish('ERR', 'User not found: ' + userId);

  // duplicate guard: with a transaction id it is one marker per id; without one, the same user+offer inside 10 minutes counts as a repeat
  const markRef = col('postbackRefs').doc(sha256Hex(transId ? wall.WallID + ':' + transId + suffix : prefix + suffix));
  let dup = false;
  await tx(async t => {
    const m = await t.get(markRef);
    if (m.exists && (transId || now() - Number(m.data().t) < 10 * 60 * 1000)) { dup = true; return; }
    t.set(markRef, { t: now(), ref: reference });
  });
  if (dup) return finish('DUP', 'Already processed');
  try { await creditBalance(userId, isChargeback ? -amount : amount, isChargeback ? 'offerwall_chargeback' : 'offerwall_earning', reference); }
  catch (e) { await markRef.delete(); return finish('ERR', 'Could not credit, please retry'); }
  return finish('OK', isChargeback ? 'Chargeback applied' : 'Reward credited', { amount });
}
