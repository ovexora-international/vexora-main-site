// Postback bridge: BitcoTasks (and other offerwalls) call this URL on your
// own domain and it hands the data to the Google Apps Script backend.
//
// Reads the RAW request body itself (bodyParser disabled below) so it
// works no matter what Content-Type (or lack of one) the sender used.
// Handles plain JSON, form-urlencoded, AND multipart/form-data (which is
// what many offerwall servers actually send for POST postbacks).
export const config = {
  api: { bodyParser: false }
};

function readRawBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => resolve(data));
    req.on('error', () => resolve(''));
  });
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
