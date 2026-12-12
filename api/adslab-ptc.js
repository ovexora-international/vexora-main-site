// Vercel Serverless Function:  /api/adslab-ptc     (put it in the SAME "api" folder as postback.js)
// Fetches the AdsLab PTC tasks for the logged-in user (AdsLab "Tasks API"). The API key stays here, never in the browser.
//
// Vercel > the project that holds this api folder > Settings > Environment Variables (Production):
//   ADSLAB_API_KEY            the "Publisher API Key" of your website in AdsLab      (SECRET)
//   ADSLAB_TASKS_PLACEMENT    optional: the tasks placement id (the one that starts with "task-"); a default is built in below
//   ADSLAB_USER_SHARE         optional: the part of the reward the user gets, 0.7 = 70% (default 0.7)
// After saving the variables: Deployments > the latest one > Redeploy.

const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwKJy5tNub9YwG2Og_695bTER4287c65N_zY8Y8AVcBYt0ooq9yxpvQzCCoquJFdP2NKg/exec';
const DEFAULT_PLACEMENT = 'task-O354tT4fwiyG';
const TOKENS_PER_USDT = 100000;                     // same as config.js: 100,000 Token = 1 USDT
// the user gets 70% of what AdsLab pays for the task, the site keeps 30%. To change it: Vercel variable ADSLAB_USER_SHARE (0.7 = 70%).
const DEFAULT_USER_SHARE = 0.7;
const ALLOWED_ORIGINS = [
  'https://www.vexorainternational.online',
  'https://vexorainternational.online',
  'https://app.vexorainternational.online'
];
const ADSLAB_URL = /^https:\/\/([a-z0-9-]+\.)*adslab\.me\//i;

function plain(s, max) { return String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/[<>]/g, '').trim().slice(0, max); }

function cleanTasks(raw, share) {
  const list = raw && Array.isArray(raw.tasks) ? raw.tasks : [];
  const out = [];
  list.slice(0, 60).forEach(t => {
    if (!t) return;
    const url = String(t.url || '');
    if (!ADSLAB_URL.test(url) || url.length > 1500) return;                 // only real AdsLab links
    // the reward in USD is converted with our own rate; a reward in a virtual currency is not trusted
    let usd = Number(t.reward_usd);
    if (!(usd > 0) && String(t.vsingular || '$') === '$') usd = Number(t.reward);
    out.push({
      id: plain(t.id || t._id, 80),
      title: plain(t.title || t.name || 'Task', 80),
      description: plain(t.description, 140),
      duration: Math.max(0, Math.round(Number(t.duration) || 0)),
      tokens: usd > 0 ? Math.round(usd * TOKENS_PER_USDT * share * 100) / 100 : 0,
      url: url
    });
  });
  return out;
}

export default async function handler(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  }
  res.setHeader('Vary', 'Origin, Authorization');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }

  const send = (obj, status) => { res.setHeader('Cache-Control', 'no-store'); res.status(status || 200).json(obj); };
  if (req.method !== 'GET') return send({ tasks: [], reason: 'method' }, 405);

  const key = String(process.env.ADSLAB_API_KEY || '').trim();
  const placement = String(process.env.ADSLAB_TASKS_PLACEMENT || DEFAULT_PLACEMENT).trim();
  const script = String(process.env.APPS_SCRIPT_URL || APPS_SCRIPT_URL).trim();
  let share = Number(process.env.ADSLAB_USER_SHARE);
  if (!(share > 0 && share <= 1)) share = DEFAULT_USER_SHARE;
  if (!key || !placement) return send({ tasks: [], reason: 'not_configured' });

  // 1) who is asking? Apps Script checks the user's own session token and answers with the user's ID.
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || token.length > 600) return send({ tasks: [], reason: 'auth' }, 401);
  let userId = '';
  try {
    const u = new URL(script);
    u.searchParams.set('action', 'getUserFull');
    u.searchParams.set('token', token);
    const r = await fetch(u, { redirect: 'follow' });
    const j = await r.json();
    if (j && j.success && j.user && j.user.UserID) userId = String(j.user.UserID);
  } catch (e) { /* handled below */ }
  if (!userId) return send({ tasks: [], reason: 'auth' }, 401);

  // the visitor's real address and country, set by Vercel (the browser cannot fake them)
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.headers['x-real-ip'] || '').trim();
  if (!/^[0-9a-fA-F:.]{3,45}$/.test(ip)) return send({ tasks: [], reason: 'no_ip' });
  const c = String(req.headers['x-vercel-ip-country'] || '').toLowerCase();
  const country = /^[a-z]{2}$/.test(c) ? c : 'us';

  // 2) ask AdsLab for this user's PTC tasks
  try {
    const url = 'https://adslab.me/api/tasks-share/' + encodeURIComponent(placement) + '/' + encodeURIComponent(key) + '/' + country + '/' +
                encodeURIComponent(userId) + '/' + encodeURIComponent(ip) + '/ptc';
    const r = await fetch(url, { headers: { 'User-Agent': String(req.headers['user-agent'] || 'Mozilla/5.0'), Accept: 'application/json' } });
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch (e) { /* not JSON */ }
    if (!j) return send({ tasks: [], reason: /error code:\s*10(05|20)|cloudflare/i.test(text) ? 'blocked' : 'http_' + r.status });
    if (!j.success) return send({ tasks: [], reason: 'refused', detail: plain(j.message || j.error, 120) });
    const tasks = cleanTasks(j, share);
    if (!tasks.length) return send({ tasks: [], reason: 'empty' });
    res.setHeader('Cache-Control', 'private, max-age=60');
    return res.status(200).json({ tasks: tasks });
  } catch (e) {
    return send({ tasks: [], reason: 'exception' });
  }
}
