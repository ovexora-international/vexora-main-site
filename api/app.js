// Vercel Serverless Function:  /api/app     — the whole Vexora backend on Firebase (replaces the Google Apps Script web app).
// It speaks the SAME protocol as the old Apps Script (GET ?action=...&token=...  /  POST {action, ...} as text/plain),
// so the website only needs  CONFIG.API_URL = "https://<your-site>/api/app"  in config.js.
import {
  initDb, requireAuth, env, Fail, timingSafeEqual
} from '../lib/base.js';
import * as F from '../lib/features.js';
import * as O from '../lib/offers.js';
import * as T from '../lib/telegram.js';
import * as A from '../lib/admin.js';
import { getReferralStats } from '../lib/base.js';

const ORIGIN_OK = /^https:\/\/([a-z0-9-]+\.)*vexorainternational\.online$/i;

// authenticated GET actions: name -> (ctx, params) => result
const GET = {
  getAds: c => F.getActiveAds(c), getAdCredit: c => F.getAdCredit(c), getAdRates: () => F.getAdRates(),
  getWallUrl: (c, p) => O.getWallUrl(c, p.wallId), getShortlinks: c => F.getActiveShortlinks(c), getUserFull: c => F.getUserFull(c),
  getTransactions: c => F.getUserTransactions(c), getWithdrawals: c => F.getUserWithdrawals(c), getReferralStats: c => getReferralStats(c.userId),
  getMyRole: c => F.getMyRole(c), getTelegramStatus: c => T.getTelegramStatus(c)
};
const POST = {
  refreshCountry: (c, b, r) => F.refreshCountry(c, r.country), startAdView: (c, b) => F.startAdView(c, b), getPtcCaptcha: (c, b) => F.getPtcCaptcha(c, b),
  verifyPtcCaptcha: (c, b) => F.verifyPtcCaptcha(c, b), watchAd: (c, b) => F.watchAd(c, b), submitAd: (c, b) => F.submitAd(c, b),
  requestWithdraw: (c, b) => F.requestWithdraw(c, b), depositFunds: (c, b) => F.depositFunds(c, b), startShortlink: (c, b) => F.startShortlink(c, b),
  completeShortlink: (c, b) => F.completeShortlink(c, b), claimFaucet: (c, b, r) => F.claimFaucet(c, b, r.ip), startTelegramLink: c => T.startTelegramLink(c),
  confirmTelegramLink: c => T.confirmTelegramLink(c), checkTelegramJoin: c => T.checkTelegramJoin(c)
};

function parseBody(req) {
  let b = req.body;
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { return null; } }
  return b && typeof b === 'object' ? b : {};
}

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (ORIGIN_OK.test(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); }
  res.setHeader('Vary', 'Origin'); res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const q = req.query || {}, json = (o, s) => res.status(s || 200).json(o);
  try {
    await initDb();
    let body = {};
    if (req.method === 'POST') { body = parseBody(req); if (body === null) return json({ success: false, error: 'Bad request.' }); }
    else if (req.method !== 'GET') return json({ success: false, error: 'Method not allowed.' }, 405);
    const action = String(q.action || body.action || '');
    const ip = (String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.headers['x-real-ip'] || '') || String(body.ip || 'unknown')).slice(0, 45);
    const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
    const reqInfo = { ip, country };
    const send = r => { if (r && r.raw) { res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return res.status(r.status || 200).send(r.text); } return json(r); };

    // ---- no login needed ----
    if (action === 'offerwallPostback') return send(await O.offerwallPostback(q));
    if (action === 'bitcotaskPostback') return send(await O.offerwallPostback({ ...q, wall_id: q.wall_id || 'BCT1' }));
    const cacheFor = sec => res.setHeader('Cache-Control', 'public, s-maxage=' + sec + ', stale-while-revalidate=' + sec * 5);   // same answer for everybody: served from Vercel's cache
    if (action === 'getOfferwalls') { cacheFor(60); return json(await O.getActiveOfferwalls()); }
    if (action === 'getPrizePool') { cacheFor(30); return json(await A.getWeeklyPrizePool()); }
    if (action === 'telegramWebhook') { const r = await T.telegramWebhook(body, req.headers['x-telegram-bot-api-secret-token']); return res.status(r.status).send(r.text); }
    if (action === 'migrationImport') return json(await A.migrationImport(body));
    if (action === 'cron') {
      const want = env('CRON_SECRET'), got = String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (!want || !timingSafeEqual(want, got)) return json({ success: false, error: 'Not allowed.' }, 401);
      if (q.job === 'weekly') return json({ success: true, result: await A.runWeeklyPrizePool() });
      if (q.job === 'daily') return json({ success: true, result: await A.runCleanup() });
      return json({ success: false, error: 'Unknown job.' }, 400);
    }
    if (action === 'loginWithGoogle' && req.method === 'POST') return json(await F.loginWithGoogle(body, ip, country));

    // ---- login needed ----
    const params = req.method === 'GET' ? q : body;
    const ctx = await requireAuth(params);
    ctx.token = params.token;
    const baseUrl = 'https://' + (req.headers['x-forwarded-host'] || req.headers.host) + '/api/app';

    if (req.method === 'GET') {
      if (action === 'adminProofImage') { const f = await A.adminProofImage(ctx, q.txnId); if (!f) return json({ success: false, error: 'No proof.' }, 404); res.setHeader('Content-Type', f.mime); return res.status(200).send(f.buffer); }
      if (GET[action]) return json(await GET[action](ctx, q));
      if (action.startsWith('admin')) return json(await A.adminGet(action, ctx, q, baseUrl));
      return json({ error: 'Unknown GET action' });
    }
    if (POST[action]) return json(await POST[action](ctx, body, reqInfo));
    if (action.startsWith('admin')) return json(await A.adminPost(action, ctx, body));
    return json({ success: false, error: 'Unknown POST action' });
  } catch (err) {
    if (err instanceof Fail) return json({ success: false, error: err.message });
    console.error('API error:', req.method, q.action, err && err.stack || err);
    return json({ success: false, error: 'Server error. Please try again in a moment.' });
  }
}
