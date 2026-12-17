// c.cx.ua bridge: PTC/Video ads + Tasks. The API key and token stay on the server.
// Vercel env: CCXUA_API_KEY, CCXUA_API_TOKEN, APPS_SCRIPT_URL, CCXUA_MULTIPLIER (optional, default 1)
const BASE = 'https://c.cx.ua/';

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (/^https:\/\/([a-z0-9-]+\.)*vexorainternational\.online$/i.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  res.setHeader('Cache-Control', 'no-store');

  const { CCXUA_API_KEY: api, CCXUA_API_TOKEN: token, APPS_SCRIPT_URL: gas } = process.env;
  if (!api || !token || !gas) return res.status(200).json({ success: false, reason: 'not_configured' });

  try {
    // the user id comes only from the verified login, never from the browser
    const session = (req.headers.authorization || '').replace(/^Bearer /, '');
    const me = await (await fetch(gas + '?' + new URLSearchParams({ action: 'getUserFull', token: session }))).json();
    const sub = me && me.success && me.user && me.user.UserID;
    if (!sub) return res.status(200).json({ success: false, reason: 'auth' });

    const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const q = req.query || {};
    const mult = Number(process.env.CCXUA_MULTIPLIER) || 1;
    const base = { api, sub_id: sub, ip };
    const tasks = async (params, post) => {
      const p = new URLSearchParams({ ...base, type: 'tasks', ...params });
      const r = await fetch(BASE + 'tasks-api.php' + (post ? '' : '?' + p), {
        method: post ? 'POST' : 'GET',
        headers: { 'X-API-TOKEN': token, ...(post ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        body: post ? p.toString() : undefined
      });
      return r.json();
    };

    if (q.what === 'ptc') {
      const device = /mobi|android|iphone/i.test(req.headers['user-agent'] || '') ? '2' : '1';
      const data = await (await fetch(BASE + 'ptc-api.php?' + new URLSearchParams({ ...base, token, device }))).json();
      const ads = (data.status === 200 ? data.data || [] : [])
        .filter(a => /^https:\/\/c\.cx\.ua\//i.test(a.url))
        .map(a => ({ title: a.title, duration: a.duration, reward: Number(a.reward) * mult, url: a.url }));
      return res.status(200).json({ success: data.status === 200, ads, reason: data.message || '' });
    }
    if (q.what === 'tasks') {
      const data = await tasks({ action: 'list' });
      const list = (data.status === 200 ? data.data || [] : []).map(t => ({ ...t, reward: Number(t.reward) * mult }));
      return res.status(200).json({ success: data.status === 200, tasks: list, reason: data.message || '' });
    }
    if (q.what === 'submit' && req.method === 'POST') {
      const b = req.body || {};
      const data = await tasks({ action: 'submit', task_id: String(b.taskId || ''), proof: String(b.proof || '').slice(0, 255) }, true);
      return res.status(200).json({ success: data.status === 201, id: data.data && data.data.submission_id, reason: data.message || '' });
    }
    if (q.what === 'status') {
      const data = await tasks({ action: 'status', submission_id: String(q.id || '') });
      return res.status(200).json({ success: data.status === 200, status: data.data && data.data.status });
    }
    return res.status(400).json({ success: false, reason: 'bad_request' });
  } catch (e) {
    return res.status(200).json({ success: false, reason: 'exception' });
  }
}
