// Vercel Serverless Function:  /api/bitco-ptc      (put it in the SAME "api" folder as postback.js)
// Fetches the BitcoTasks PTC ads for the logged-in user. It runs on Vercel because BitcoTasks' firewall blocks Google Apps Script.
//
// Vercel > the project that holds this api folder > Settings > Environment Variables (Production):
//   BITCOTASKS_API_KEY        the API key of your BitcoTasks app             (SECRET)
//   BITCOTASKS_BEARER_TOKEN   the Bearer token of your BitcoTasks app        (SECRET)
//   BITCO_TOKEN_MULTIPLIER    the TokenMultiplier of the BCT1 row in the Offerwalls sheet (a number)
//   APPS_SCRIPT_URL           optional: the Apps Script web app URL (the same one postback.js uses is built in below)
// After saving the variables: Deployments > the latest one > Redeploy.

const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxCZjoWqYJpaOfoQnkllciCJxI7eO0S413FXJkxTEAGTd1xWpy1dKVoouaMFWuo_2IptQ/exec';

// websites that may call this function from the browser (the website and this function can be on different domains)
const ALLOWED_ORIGINS = [
  'https://www.vexorainternational.online',
  'https://vexorainternational.online',
  'https://app.vexorainternational.online'
];

const BITCO_URL = /^https:\/\/([a-z0-9-]+\.)*bitcotasks\.com\//i;

function pickList(raw) {
  let list = raw;
  if (!Array.isArray(list)) list = (raw && (raw.data || raw.ptc || raw.ads || raw.result || raw.items || raw.offers)) || [];
  return Array.isArray(list) ? list : [];
}

function parseAds(raw, mult) {
  const ads = [];
  pickList(raw).slice(0, 60).forEach(a => {
    if (!a) return;
    const url = String(a.url || a.link || '');
    if (!BITCO_URL.test(url) || url.length > 1500) return;            // only real BitcoTasks links
    ads.push({
      title: String(a.title || a.name || 'Ad').replace(/[<>]/g, '').slice(0, 80),
      duration: Math.max(0, Math.round(Number(a.duration) || 0)),
      reward: Math.round((Number(a.reward) || 0) * mult * 100) / 100,
      url: url
    });
  });
  return ads;
}

// the real visitor address, set by Vercel (the browser cannot fake it)
function clientIp(req) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.headers['x-real-ip'] || '').trim();
  return /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : '';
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
  if (req.method !== 'GET') return send({ ads: [], reason: 'method' }, 405);

  const key = String(process.env.BITCOTASKS_API_KEY || '').trim();
  const bearer = String(process.env.BITCOTASKS_BEARER_TOKEN || '').trim();
  const script = String(process.env.APPS_SCRIPT_URL || APPS_SCRIPT_URL).trim();
  const mult = Number(process.env.BITCO_TOKEN_MULTIPLIER) || 1;
  if (!key || !bearer) return send({ ads: [], reason: 'not_configured' });

  // 1) who is asking? The user's own session token is checked by Apps Script, which answers with the user's ID.
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || token.length > 600) return send({ ads: [], reason: 'auth' }, 401);
  let userId = '';
  try {
    const u = new URL(script);
    u.searchParams.set('action', 'getUserFull');
    u.searchParams.set('token', token);
    const r = await fetch(u, { redirect: 'follow' });
    const j = await r.json();
    if (j && j.success && j.user && j.user.UserID) userId = String(j.user.UserID);
  } catch (e) { /* handled below */ }
  if (!userId) return send({ ads: [], reason: 'auth' }, 401);

  const ip = clientIp(req);
  if (!ip) return send({ ads: [], reason: 'no_ip' });

  // 2) ask BitcoTasks for this user's PTC ads
  try {
    const r = await fetch('https://bitcotasks.com/api/' + encodeURIComponent(key) + '/' + encodeURIComponent(userId) + '/' + encodeURIComponent(ip),
      { headers: { Authorization: 'Bearer ' + bearer, Accept: 'application/json', 'User-UA': String(req.headers['user-agent'] || '').slice(0, 300) } });   // BitcoTasks wants the VISITOR's browser, ads are chosen for the visitor's device
    const text = await r.text();
    if (r.status !== 200) {
      const blocked = /error code:\s*10(05|20)|cloudflare/i.test(text);   // Cloudflare firewall page
      return send({ ads: [], reason: blocked ? 'blocked' : 'http_' + r.status });
    }
    let raw;
    try { raw = JSON.parse(text); } catch (e) { return send({ ads: [], reason: 'not_json' }); }
    const ads = parseAds(raw, mult);
    if (!ads.length) return send({ ads: [], reason: 'empty' });
    res.setHeader('Cache-Control', 'private, max-age=60');
    return res.status(200).json({ ads: ads });
  } catch (e) {
    return send({ ads: [], reason: 'exception' });
  }
}
