// /api/postbake : offerwall postback endpoint (GET or POST), credits through the Firebase backend.
// Note: /api/postback already does the same job through api/app.js (see vercel.json).
import { initDb } from '../lib/base.js';
import { offerwallPostback } from '../lib/offers.js';

export const config = { api: { bodyParser: false } };
const MAX_BODY = 100000;   // a postback is tiny

async function readRawBody(req) {
  const chunks = []; let size = 0;
  for await (const c of req) {
    const b = Buffer.from(c); size += b.length;
    if (size > MAX_BODY) throw new Error('Request too large');
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Parses multipart/form-data bodies (no file uploads expected, just
// plain text fields, which is all a postback needs).
function parseMultipart(raw, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  const boundary = match ? (match[1] || match[2]) : null;
  if (!boundary) return {};
  const parts = raw.split('--' + boundary);
  const out = {};
  parts.forEach(part => {
    const nameMatch = /name="([^"]+)"/.exec(part);
    if (!nameMatch) return;
    const name = nameMatch[1];
    const valueStart = part.indexOf('\r\n\r\n');
    if (valueStart === -1) return;
    let value = part.substring(valueStart + 4);
    value = value.replace(/\r\n--$/, '').replace(/\r\n$/, '');
    out[name] = value;
  });
  return out;
}

function parseAnyBody(raw, contentType) {
  if (!raw) return {};
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('multipart/form-data')) {
    return parseMultipart(raw, contentType);
  }
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed); } catch (e) { /* fall through */ }
  }
  try {
    return Object.fromEntries(new URLSearchParams(trimmed));
  } catch (e) {
    return {};
  }
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).send('GET or POST only');

  try {
    let body = {};
    if (req.method === 'POST') {
      let raw = req.body !== undefined && req.body !== null ? req.body : await readRawBody(req);
      if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
      body = typeof raw === 'object' ? raw : parseAnyBody(raw, req.headers['content-type']);
    }
    await initDb();
    // the provider's POST fields win over the ones typed in the link
    const r = await offerwallPostback({ ...(req.query || {}), ...body });
    if (r.raw) return res.status(r.status || 200).send(r.text);
    return res.status(r.success ? 200 : 400).send(r.success ? 'ok' : 'ERROR: ' + r.message);
  } catch (e) {
    console.error('postbake error', e);
    return res.status(500).send('error');      // non-200, so the provider can retry
  }
}
