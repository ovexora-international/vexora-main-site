// Vercel Serverless Function:  /api/adslab-postback     (put it in the SAME "api" folder as postback.js)
// AdsLab calls this address (GET) when a user finishes a task or a PTC view (and also when an interstitial ad was seen).
// It passes the data to Apps Script, which checks AdsLab's signature with the secret Security Hash and credits the user.
//
// In your AdsLab account: Websites > your website > Postback URL =  https://vexorainternational.online/api/adslab-postback
// (no "?" in it: AdsLab adds uid, txid, reward, signature ... by itself)

const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwKJy5tNub9YwG2Og_695bTER4287c65N_zY8Y8AVcBYt0ooq9yxpvQzCCoquJFdP2NKg/exec';
const SAFE = /^[A-Za-z0-9_\-=.:]{1,100}$/;

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') { res.status(405).send('GET only'); return; }

  const q = req.query || {};
  const uid = String(q.uid || ''), txid = String(q.txid || ''), sig = String(q.signature || '');
  const reward = String(q.reward === undefined ? '' : q.reward);

  // an interstitial ad view carries no reward: there is nothing to credit, just answer
  if (reward === '' || !(Number(reward) > 0)) { res.status(200).send('ok'); return; }

  if (!SAFE.test(uid) || !SAFE.test(txid) || !/^[0-9a-fA-F]{64}$/.test(sig)) { res.status(400).send('bad request'); return; }

  const script = String(process.env.APPS_SCRIPT_URL || APPS_SCRIPT_URL).trim();
  const out = new URLSearchParams({
    action: 'offerwallPostback',
    wall_id: 'ADSL1',
    user_id: uid,
    txid: txid,
    reward: reward.slice(0, 30),
    status: String(q.status || 'completed').toLowerCase() === 'reversed' ? '2' : '1',   // 2 = take the reward back
    adsl_sig: sig,
    adsl_type: String(q.type || '').slice(0, 20),         // only for the PostbackLog sheet
    adsl_name: String(q.name || '').slice(0, 60)
  });

  try {
    const r = await fetch(script + '?' + out.toString(), { redirect: 'follow' });
    const text = (await r.text()).trim();
    if (/^<(!doctype|html)/i.test(text)) { res.status(502).send('Apps Script returned an HTML page'); return; }
    if (/^ok/i.test(text)) { res.status(200).send('ok'); return; }
    if (/signature/i.test(text)) { res.status(403).send('invalid signature'); return; }
    res.status(400).send('rejected');
  } catch (e) {
    res.status(500).send('error');
  }
}
