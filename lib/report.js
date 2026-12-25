// VEXORA — admin report + "copy everything into a Google Sheet" (the sheet is only a READ-ONLY copy for looking and reporting;
// the real data lives in Firebase). Uses the same service account as Firebase: share the Google Sheet with its e-mail as Editor.
import { col, now, env, fail, fetchJson, serviceAccountInfo, PTC_REWARD_TOKENS, TOKENS_PER_USDT, getSettings } from './base.js';

const PKT = 5 * 3600 * 1000, DAY = 86400000, TX_LIMIT = 20000;
const when = ms => (ms ? new Date(Number(ms) + PKT).toISOString().replace('T', ' ').slice(0, 19) : '');
const n2 = (n, d = 2) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;
const tok = n => Math.round(Number(n) || 0).toLocaleString('en-US') + ' Token';
const usd = n => n2(n, 4).toFixed(4) + ' USDT';
const sum = (list, f) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);

async function readAll(name, limit) { const q = limit ? col(name).limit(limit) : col(name); return (await q.get()).docs.map(d => d.data()); }
export async function gatherData() {
  const [users, ads, withdrawals, transactions, referrals, shortlinks, offerwalls, prizePool] = await Promise.all(
    [readAll('users'), readAll('ads'), readAll('withdrawals'), readAll('transactions', TX_LIMIT), readAll('referrals'), readAll('shortlinks'), readAll('offerwalls'), readAll('prizePool')]);
  return { users, ads, withdrawals, transactions, referrals, shortlinks, offerwalls, prizePool };
}

// ============================== THE NUMBERS (pure function: easy to test) ==============================
export function buildReport(d, ts = now(), activeMinXp = 2000) {
  const ACTIVE_REFERRAL_MIN_XP = activeMinXp;
  const users = d.users, ads = d.ads, wds = d.withdrawals, tx = d.transactions, sections = [];
  const held = sum(users, u => u.Balance);
  sections.push({ title: '👥 Users', rows: [
    ['Total users', users.length], ['New in the last 7 days', users.filter(u => ts - Number(u.CreatedAt) < 7 * DAY).length],
    ['Logged in during the last 24 hours', users.filter(u => ts - Number(u.LastLoginAt) < DAY).length],
    ['Banned', users.filter(u => String(u.Status).toLowerCase() === 'banned').length], ['Telegram connected', users.filter(u => u.TelegramID).length],
    ['Active referrals (earned ' + ACTIVE_REFERRAL_MIN_XP + '+ Token)', users.filter(u => u.ReferredBy && Number(u.LifetimeEarned) >= ACTIVE_REFERRAL_MIN_XP).length],
    ['Tokens held by users', tok(held), '≈ ' + usd(held / TOKENS_PER_USDT)]] });

  const wd = s => wds.filter(w => String(w.Status).toLowerCase() === s), wdTok = l => sum(l, w => w.TokenAmount);
  sections.push({ title: '💳 Withdrawals', rows: [
    ['Waiting for review', wd('pending').length + ' request(s)', tok(wdTok(wd('pending'))) + ' ≈ ' + usd(wdTok(wd('pending')) / TOKENS_PER_USDT)],
    ['Paid / approved', wd('approved').length + ' request(s)', tok(wdTok(wd('approved'))) + ' ≈ ' + usd(wdTok(wd('approved')) / TOKENS_PER_USDT)],
    ['Processing (check FaucetPay)', wd('processing').length + ' request(s)', tok(wdTok(wd('processing')))],
    ['Rejected', wd('rejected').length + ' request(s)'],
    ['Fees kept on paid PKR withdrawals', n2(sum(wd('approved'), w => w.FeeValue)) + ' PKR', 'users received ' + n2(sum(wd('approved').filter(w => w.PayoutCurrency === 'PKR'), w => w.PayoutValue)) + ' PKR']] });

  const own = ads.filter(a => String(a.AdvertiserEmail) !== 'admin'), deps = tx.filter(t => t.Type === 'deposit');
  const dep = s => deps.filter(t => String(t.Status).toLowerCase() === s), live = own.filter(a => a.Status !== 'rejected');
  const spent = sum(live, a => a.CostUSDT), approved = sum(dep('approved'), t => t.Amount);
  sections.push({ title: '📢 Advertisers', rows: [
    ['Payments approved', usd(approved), dep('approved').length + ' payment(s)'], ['Payments waiting', usd(sum(dep('pending'), t => t.Amount)), dep('pending').length + ' payment(s)'],
    ['Ad credit used (reserved by ads)', usd(spent)], ['Ad credit not used yet', usd(approved - spent)],
    ['Ads by status', ['pending_review', 'active', 'paused', 'completed', 'rejected'].map(s => s + ': ' + ads.filter(a => a.Status === s).length).join(' · ')]] });

  // PTC profit: what advertisers paid for the views already delivered, minus what users earned for them
  const delivered = own.filter(a => Number(a.TotalViewsBought) > 0 && Number(a.ViewsUsed) > 0);
  const views = sum(delivered, a => a.ViewsUsed);
  const revenue = sum(delivered, a => Number(a.CostUSDT) * Number(a.ViewsUsed) / Number(a.TotalViewsBought));
  const userCost = sum(delivered, a => Number(a.ViewsUsed) * (PTC_REWARD_TOKENS[String(a.Duration)] || 0) / TOKENS_PER_USDT);
  const margin = revenue - userCost;
  sections.push({ title: '🎬 PTC ads: your profit', rows: [
    ['Views delivered (advertiser ads)', views.toLocaleString('en-US')], ['Advertisers paid for these views', usd(revenue)],
    ['Users earned for these views', usd(userCost), '(base reward only)'], ['Your profit on these views', usd(margin), revenue > 0 ? n2(margin / revenue * 100, 1) + '% of what advertisers paid' : ''],
    ['Money still reserved for undelivered views', usd(sum(live.filter(a => a.Status === 'active' || a.Status === 'paused'), a => a.RemainingUSDT))],
    ['Note', 'Level bonuses and referral commissions are extra costs: see the next table for what was really paid out.']] });

  const cut = ts - 14 * DAY, byType = {};
  tx.filter(t => Number(t.Timestamp) >= cut && Number(t.Amount) > 0 && t.Type !== 'deposit').forEach(t => { byType[t.Type] = (byType[t.Type] || 0) + Number(t.Amount); });
  const types = Object.keys(byType).sort((a, b) => byType[b] - byType[a]);
  sections.push({ title: '🪙 Tokens paid to users (last 14 days)', rows: types.length ? types.map(t => [t, tok(byType[t]), '≈ ' + usd(byType[t] / TOKENS_PER_USDT)]).concat([['Total', tok(sum(types, t => byType[t])), '≈ ' + usd(sum(types, t => byType[t]) / TOKENS_PER_USDT)]]) : [['Nothing recorded', '']] });
  return { success: true, generatedAt: ts, sections };
}

// ============================== THE SHEET TABS ==============================
const COLS = {
  Users: [['UserID'], ['PublicID'], ['Name'], ['Email'], ['Country'], ['Balance'], ['LifetimeEarned'], ['Level'], ['Status'], ['Role'], ['TelegramUsername'], ['TelegramID'], ['ReferredBy'], ['CreatedAt', 'd'], ['LastLoginAt', 'd'], ['SignupIP'], ['LastLoginIP'], ['TermsVersion']],
  Transactions: [['TxnID'], ['UserID'], ['Type'], ['Amount'], ['Method'], ['Status'], ['Reference'], ['Timestamp', 'd']],
  Withdrawals: [['WithdrawID'], ['UserID'], ['TokenAmount'], ['Method'], ['WalletAddress'], ['Status'], ['RequestedAt', 'd'], ['ProcessedAt', 'd'], ['PayoutValue'], ['PayoutCurrency'], ['GrossValue'], ['FeeValue'], ['FeePct']],
  Ads: [['AdID'], ['AdvertiserEmail'], ['Title'], ['TargetURL'], ['Duration'], ['TotalViewsBought'], ['ViewsUsed'], ['Status'], ['ViewMode'], ['CostUSDT'], ['RemainingUSDT'], ['CreatedAt', 'd']],
  Referrals: [['ReferralID'], ['ReferrerUserID'], ['ReferredUserID'], ['SignupBonusPaid'], ['Level1Earned'], ['Level2Earned'], ['CreatedAt', 'd']],
  Shortlinks: [['LinkID'], ['Title'], ['ShortURL'], ['Reward'], ['Status']],
  Offerwalls: [['WallID'], ['ProviderName'], ['Status'], ['TokenMultiplier']],                 // never the keys or secrets
  PrizePool: [['Date'], ['Rank'], ['UserID'], ['UserName'], ['TokensEarned'], ['PrizeToken'], ['Status']]
};
const SORT = { Users: 'CreatedAt', Transactions: 'Timestamp', Withdrawals: 'RequestedAt', Ads: 'CreatedAt', Referrals: 'CreatedAt' };
const SOURCE = { Users: 'users', Transactions: 'transactions', Withdrawals: 'withdrawals', Ads: 'ads', Referrals: 'referrals', Shortlinks: 'shortlinks', Offerwalls: 'offerwalls', PrizePool: 'prizePool' };

export function buildTabs(d, report) {
  const tabs = { Report: [['Vexora report', when(report.generatedAt) + ' (Pakistan time)'], []] };
  report.sections.forEach(s => { tabs.Report.push([s.title]); s.rows.forEach(r => tabs.Report.push(r.map(String))); tabs.Report.push([]); });
  Object.keys(COLS).forEach(name => {
    let rows = d[SOURCE[name]].slice(); const key = SORT[name];
    if (key) rows.sort((a, b) => (Number(b[key]) || 0) - (Number(a[key]) || 0));
    tabs[name] = [COLS[name].map(c => c[0])].concat(rows.map(r => COLS[name].map(([f, kind]) => {
      const v = r[f]; if (v === undefined || v === null) return '';
      return kind === 'd' ? when(v) : typeof v === 'boolean' ? (v ? 'yes' : 'no') : v;
    })));
  });
  return tabs;
}

// ============================== GOOGLE SHEETS (REST, service account) ==============================
let tokenGetter = null;
export function _setTokenGetter(f) { tokenGetter = f; }                    // tests only
async function accessToken() {
  if (tokenGetter) return tokenGetter();
  const { GoogleAuth } = await import('google-auth-library');
  const auth = new GoogleAuth({ credentials: serviceAccountInfo(), scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  const t = await (await auth.getClient()).getAccessToken();
  return typeof t === 'string' ? t : t.token;
}
async function sheetsCall(token, method, path, body) {
  const r = await fetchJson('https://sheets.googleapis.com/v4/spreadsheets/' + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, 40000);
  if (r.status >= 400) {
    const m = (r.json && r.json.error && r.json.error.message) || ('HTTP ' + r.status), mail = (() => { try { return serviceAccountInfo().client_email; } catch (e) { return ''; } })();
    if (r.status === 403) fail('Google says no (' + m + '). Fix: open your Google Sheet → Share → add ' + (mail || 'the Firebase service-account e-mail') + ' as Editor, and make sure "Google Sheets API" is turned on in Google Cloud.');
    if (r.status === 404) fail('That Google Sheet was not found. Check the GOOGLE_SHEET_ID variable in Vercel.');
    fail('Google Sheets: ' + m);
  }
  return r.json || {};
}
const lastExportRef = () => col('settings').doc('lastExport');

export async function adminReport() {
  const st = await getSettings(), report = buildReport(await gatherData(), now(), st.activeReferralMinXp), last = (await lastExportRef().get()).data() || null;
  return { ...report, sheetConfigured: !!env('GOOGLE_SHEET_ID'), sheetUrl: env('GOOGLE_SHEET_ID') ? 'https://docs.google.com/spreadsheets/d/' + env('GOOGLE_SHEET_ID') : '', lastExport: last };
}

export async function adminExportSheet() {
  const id = env('GOOGLE_SHEET_ID').trim();
  if (!id) fail('Not set up yet: create an empty Google Sheet, copy the long ID from its address, and save it in Vercel as GOOGLE_SHEET_ID (see the README).');
  const st = await getSettings(), data = await gatherData(), report = buildReport(data, now(), st.activeReferralMinXp), tabs = buildTabs(data, report), names = Object.keys(tabs), token = await accessToken();
  const meta = async () => (await sheetsCall(token, 'GET', id + '?fields=sheets.properties(sheetId,title)')).sheets || [];
  let have = await meta();
  const missing = names.filter(n => !have.some(s => s.properties.title === n));
  if (missing.length) { await sheetsCall(token, 'POST', id + ':batchUpdate', { requests: missing.map(title => ({ addSheet: { properties: { title } } })) }); have = await meta(); }
  const idOf = n => have.find(s => s.properties.title === n).properties.sheetId;
  // size every tab to its data, freeze + bold the first row, wipe the old content
  await sheetsCall(token, 'POST', id + ':batchUpdate', { requests: names.flatMap(n => {
    const rows = tabs[n].length, cols = Math.max(2, ...tabs[n].map(r => r.length)), sid = idOf(n);
    return [{ updateSheetProperties: { properties: { sheetId: sid, gridProperties: { rowCount: Math.max(rows + 20, 50), columnCount: cols + 1, frozenRowCount: n === 'Report' ? 0 : 1 } }, fields: 'gridProperties(rowCount,columnCount,frozenRowCount)' } },
      { repeatCell: { range: { sheetId: sid, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } }];
  }) });
  await sheetsCall(token, 'POST', id + '/values:batchClear', { ranges: names.map(n => "'" + n + "'") });
  for (const n of names) {                                                       // RAW = the text is stored as text, never as a formula
    for (let i = 0; i < tabs[n].length; i += 2000) await sheetsCall(token, 'POST', id + '/values:batchUpdate', { valueInputOption: 'RAW', data: [{ range: "'" + n + "'!A" + (i + 1), values: tabs[n].slice(i, i + 2000) }] });
  }
  const rows = {}; names.forEach(n => { rows[n] = Math.max(0, tabs[n].length - (n === 'Report' ? 0 : 1)); });
  const info = { at: now(), rows };
  await lastExportRef().set(info);
  return { success: true, message: 'Copied. The Google Sheet now has the latest data.', url: 'https://docs.google.com/spreadsheets/d/' + id, rows, lastExport: info };
}
