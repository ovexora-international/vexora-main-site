// VEXORA — Telegram: connect account, group-membership check before withdrawal, group reward commands (#1 .. #4).
// Firebase version: instead of polling getUpdates every minute, Telegram calls our webhook (action=telegramWebhook).
import crypto from 'node:crypto';
import {
  LEVELS, getSettings,
  col, tx, now, dayKey, env, fail, fetchJson, levelInfoFor, creditBalance, timingSafeEqual
} from './base.js';

const token = () => env('TELEGRAM_BOT_TOKEN').trim();
export const telegramEnabled = () => !!token();
export async function telegramApi(method, params = {}) {
  const r = await fetchJson('https://api.telegram.org/bot' + token() + '/' + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) });
  return r.json || { ok: false, description: 'no answer' };
}
const telegramSay = async (chatId, text, replyTo) => { try { await telegramApi('sendMessage', { chat_id: chatId, text, ...(replyTo ? { reply_to_message_id: replyTo } : {}) }); } catch (e) {} };
export function telegramChatFor(country) {
  const pk = env('TELEGRAM_CHAT_ID_PK').trim();
  return (String(country || '').toUpperCase() === 'PK' && pk) ? pk : env('TELEGRAM_CHAT_ID').trim();
}
async function isGroupMember(telegramId, chatId) {
  const chat = String(chatId || env('TELEGRAM_CHAT_ID')).trim();
  if (!chat) return { ok: false, error: 'The group is not set up yet. Please contact support.' };
  try {
    const r = await telegramApi('getChatMember', { chat_id: chat, user_id: telegramId });
    if (!r.ok) { console.error('getChatMember failed:', r.description); return { ok: false, error: 'Could not check the group right now. Please try again.' }; }
    const st = r.result.status;
    return { ok: true, member: st === 'member' || st === 'administrator' || st === 'creator' || (st === 'restricted' && r.result.is_member) };
  } catch (e) { return { ok: false, error: 'Could not check the group right now. Please try again.' }; }
}

export function getTelegramStatus(ctx) {
  const u = ctx.user;
  return { success: true, enabled: telegramEnabled(), linked: !!u.TelegramID, username: u.TelegramUsername ? String(u.TelegramUsername) : '', joined: String(u.TelegramJoined) === 'yes' };
}

// website: "Connect Telegram" -> one-time code, valid 15 minutes
export async function startTelegramLink(ctx) {
  if (!telegramEnabled()) return { success: false, error: 'Telegram linking is not available yet.' };
  if (ctx.user.TelegramID) return { success: false, error: 'Telegram is already connected.' };
  const code = 'L' + crypto.randomBytes(10).toString('hex').slice(0, 19);
  await col('tgLinks').doc(code).set({ UserID: ctx.userId, exp: now() + 15 * 60 * 1000 });
  return { success: true, code };
}
// website: "Check" button. The webhook does the real linking; this only reports the result.
export async function confirmTelegramLink(ctx) {
  if (!telegramEnabled()) return { success: false, error: 'Telegram linking is not available yet.' };
  const u = (await col('users').doc(ctx.userId).get()).data();
  if (u.TelegramID) return { success: true, username: u.TelegramUsername ? String(u.TelegramUsername) : '' };
  const e = await col('tgErrors').doc(ctx.userId).get();
  if (e.exists) { await col('tgErrors').doc(ctx.userId).delete(); return { success: false, error: e.data().error }; }
  return { success: false, error: 'We did not see your START yet. Open the bot in Telegram, press START, then tap Check again.' };
}
export async function checkTelegramJoin(ctx) {
  if (!telegramEnabled()) return { success: false, error: 'Telegram check is not available yet.' };
  const u = (await col('users').doc(ctx.userId).get()).data();
  if (!u.TelegramID) return { success: false, error: 'Connect your Telegram first.' };
  const m = await isGroupMember(String(u.TelegramID), telegramChatFor(u.Country));
  if (!m.ok) return { success: false, error: m.error };
  if (!m.member) return { success: false, error: 'We could not find you in the group yet. Join the group, then tap Verify again.' };
  await col('users').doc(ctx.userId).update({ TelegramJoined: 'yes' });
  return { success: true };
}
// '' = may withdraw, otherwise the reason
export async function telegramWithdrawBlock(userId, u) {
  if (!telegramEnabled()) return '';
  if (!u.TelegramID) return 'Please connect your Telegram account before withdrawing (Withdrawal page, Step 1).';
  const m = await isGroupMember(String(u.TelegramID), telegramChatFor(u.Country));
  if (!m.ok) return m.error;
  if (!m.member) { await col('users').doc(userId).update({ TelegramJoined: '' }); return 'Please join our Telegram group before withdrawing (Withdrawal page, Step 2).'; }
  return '';
}

async function finalizeLink(userId, from) {
  const tgId = String(from.id), ref = col('users').doc(userId), s = await ref.get();
  if (!s.exists) return { ok: false, error: 'User not found' };
  if (s.data().TelegramID) return { ok: false, error: 'This website account already has a Telegram connected.' };
  const taken = await col('users').where('TelegramID', '==', tgId).limit(2).get();
  if (taken.docs.some(d => d.id !== userId)) return { ok: false, error: 'This Telegram account is already linked to another account.' };
  await ref.update({ TelegramID: tgId, TelegramUsername: from.username ? String(from.username).replace(/[^A-Za-z0-9_]/g, '') : '', TelegramLinkedAt: now(), TelegramJoined: '' });
  return { ok: true };
}

// ---- called by Telegram for every message the bot can see ----
export async function telegramWebhook(update, secretHeader) {
  const want = env('TELEGRAM_WEBHOOK_SECRET');
  if (!want || !timingSafeEqual(want, String(secretHeader || ''))) return { status: 403, text: 'forbidden' };
  const m = update && update.message;
  if (!m || !m.from || !m.text || !m.chat) return { status: 200, text: 'ok' };
  try {
    if (m.chat.type !== 'private') { await handleGroupCommand(m); return { status: 200, text: 'ok' }; }
    const mt = /^\/start\s+(L[A-Za-z0-9]{10,40})\s*$/.exec(m.text.trim());
    if (!mt) return { status: 200, text: 'ok' };
    const link = await col('tgLinks').doc(mt[1]).get();
    if (!link.exists || link.data().exp < now()) { await telegramSay(m.chat.id, 'This link has expired. Go back to the website and tap Connect Telegram again.'); return { status: 200, text: 'ok' }; }
    const uid = link.data().UserID, res = await finalizeLink(uid, m.from);
    await col('tgLinks').doc(mt[1]).delete();
    if (!res.ok) await col('tgErrors').doc(uid).set({ error: res.error, t: now() });
    await telegramSay(m.chat.id, res.ok ? 'Connected! Now go back to the website, join our group and tap Verify.' : res.error);
  } catch (e) { console.error('telegram webhook error', e.message); }
  return { status: 200, text: 'ok' };
}

// ---- group rewards: "#1 K7M2QX" (1 level, 2 referrals, 3 daily shortlinks, 4 faucet) ----
const fmtTok = n => Math.round(Number(n) || 0).toLocaleString('en-US') + ' Token';
function isRewardChat(chat) {
  return ['TELEGRAM_CHAT_ID', 'TELEGRAM_CHAT_ID_PK'].some(k => { const want = env(k).trim().toLowerCase(); return !!want && (String(chat.id).toLowerCase() === want || (!!chat.username && ('@' + chat.username).toLowerCase() === want)); });
}
export async function handleGroupCommand(m) {
  if (m.from.is_bot) return;
  const txt = String(m.text).trim(); let cmd, pidRaw, loose = false;
  const a1 = /^#([1-4])\s*([A-Za-z0-9]{6})$/.exec(txt);
  if (a1) { cmd = Number(a1[1]); pidRaw = a1[2]; } else { const a2 = /^([A-Za-z0-9]{6})\s*#([1-4])$/.exec(txt); if (!a2) return; cmd = Number(a2[2]); pidRaw = a2[1]; loose = true; }
  if (!isRewardChat(m.chat)) {                          // a real command, but from a group that is not set up: tell the owner which number to save
    if (!loose) await telegramSay(m.chat.id, 'ℹ️ This group is not connected to Vexora yet. Its Group ID is ' + m.chat.id + '. The site owner must save this number in Vercel as TELEGRAM_CHAT_ID (main group) or TELEGRAM_CHAT_ID_PK (Pakistan group).', m.message_id);
    return;
  }
  const say = t => telegramSay(m.chat.id, t, m.message_id), pid = pidRaw.toUpperCase();
  const p = await col('publicIds').doc(pid).get();
  if (!p.exists) { if (!loose) await say('❌ ID ' + pid + ' was not found. Copy your ID from the website dashboard.'); return; }
  const uref = col('users').doc(p.data().UserID), u = (await uref.get()).data();
  if (String(u.Status).toLowerCase() === 'banned') return;
  if (!u.TelegramID) { await say('❌ Connect your Telegram on the website first (Withdrawal page, Step 1).'); return; }
  if (String(u.TelegramID) !== String(m.from.id)) { await say('❌ This ID belongs to a different Telegram account.'); return; }
  const res = cmd === 1 ? await claimLevel(u, uref) : cmd === 2 ? await claimReferral(u, uref) : cmd === 3 ? await claimDailyShortlink(u, uref) : await claimFaucetMilestone(u, uref);
  await say((res.ok ? '✅ ' : 'ℹ️ ') + pid + ': ' + res.message);
}
// every claim marker is written in a transaction BEFORE the tokens are paid, so a reward can never be paid twice
async function mark(uref, check) {
  let out = null;
  await tx(async t => { const u = (await t.get(uref)).data(); const r = check(u); if (r.update) t.update(uref, r.update); out = r; });
  return out;
}
async function claimLevel(u0, uref) {
  const st = await getSettings();
  const r = await mark(uref, u => {
    const info = levelInfoFor(u.LifetimeEarned), claimed = Math.max(1, Number(u.LevelClaimed) || 1);
    if (info.level <= claimed) return { ok: false, message: 'No new level reward yet. You are Level ' + info.level + ' (' + info.name + ').' + (info.nextAt ? ' Earn ' + fmtTok(Math.max(0, info.nextAt - info.lifetime)) + ' more to reach ' + info.nextName + '.' : '') };
    let total = 0; for (let l = claimed + 1; l <= info.level; l++) total += Number(st.levelRewards[l] !== undefined ? st.levelRewards[l] : LEVELS[l - 1].reward);
    return { ok: true, total, info, from: claimed + 1, update: { LevelClaimed: info.level } };
  });
  if (!r.ok) return r;
  await creditBalance(u0.UserID, r.total, 'group_reward', 'Level ' + r.from + ' to ' + r.info.level);
  return { ok: true, message: '+' + fmtTok(r.total) + ' for reaching ' + r.info.emoji + ' ' + r.info.name + ' (Level ' + r.info.level + ')!' };
}
async function claimReferral(u0, uref) {
  const st = await getSettings(), REFERRAL_MILESTONES = st.referralMilestones, ACTIVE_REFERRAL_MIN_XP = st.activeReferralMinXp;
  const refs = (await col('referrals').where('ReferrerUserID', '==', u0.UserID).get()).docs.map(d => d.data());
  const lifetimes = await Promise.all(refs.map(async r => Number(((await col('users').doc(r.ReferredUserID).get()).data() || {}).LifetimeEarned) || 0));
  const active = lifetimes.filter(x => x >= ACTIVE_REFERRAL_MIN_XP).length;
  const r = await mark(uref, u => {
    const done = Number(u.ReferralMilestone) || 0, due = REFERRAL_MILESTONES.filter(ms => ms.count <= active && ms.count > done);
    if (!due.length) { const next = REFERRAL_MILESTONES.find(ms => ms.count > active && ms.count > done);
      return { ok: false, message: 'Active referrals: ' + active + ' (a referral counts after it earns ' + fmtTok(ACTIVE_REFERRAL_MIN_XP) + ').' + (next ? ' Next reward at ' + next.count + ' referrals.' : ' You have claimed every milestone!') }; }
    const top = due[due.length - 1].count;
    return { ok: true, total: due.reduce((s, ms) => s + ms.reward, 0), top, update: { ReferralMilestone: top } };
  });
  if (!r.ok) return r;
  await creditBalance(u0.UserID, r.total, 'group_reward', 'Referral milestone ' + r.top);
  return { ok: true, message: '+' + fmtTok(r.total) + ' for ' + r.top + ' active referrals!' };
}
async function claimDailyShortlink(u0, uref) {
  const st = await getSettings(), DAILY_SHORTLINK_TARGET = st.dailyShortlinks.count, DAILY_SHORTLINK_REWARD = st.dailyShortlinks.reward;
  const today = 'D' + dayKey(), count = Object.keys(((await col('slClaims').doc(u0.UserID + '_' + dayKey()).get()).data()) || {}).length;
  const r = await mark(uref, u => {
    if (String(u.ShortlinkDailyClaim) === today) return { ok: false, message: "You already claimed today's shortlink reward. Come back tomorrow." };
    if (count < DAILY_SHORTLINK_TARGET) return { ok: false, message: 'You completed ' + count + '/' + DAILY_SHORTLINK_TARGET + ' shortlinks today. Finish ' + (DAILY_SHORTLINK_TARGET - count) + ' more.' };
    return { ok: true, update: { ShortlinkDailyClaim: today } };
  });
  if (!r.ok) return r;
  await creditBalance(u0.UserID, DAILY_SHORTLINK_REWARD, 'group_reward', 'Daily shortlinks ' + today);
  return { ok: true, message: '+' + fmtTok(DAILY_SHORTLINK_REWARD) + ' for finishing ' + DAILY_SHORTLINK_TARGET + ' shortlinks today!' };
}
async function claimFaucetMilestone(u0, uref) {
  const st = await getSettings(), FAUCET_REWARD_EVERY = st.faucetReward.every, FAUCET_REWARD_TOKENS = st.faucetReward.reward;
  const r = await mark(uref, u => {
    const total = Number(u.FaucetClaims) || 0, rewarded = Number(u.FaucetClaimsRewarded) || 0, pending = Math.max(0, total - rewarded), blocks = Math.floor(pending / FAUCET_REWARD_EVERY);
    if (blocks < 1) return { ok: false, message: 'Faucet claims: ' + pending + '/' + FAUCET_REWARD_EVERY + '. Keep claiming!' };
    return { ok: true, blocks, update: { FaucetClaimsRewarded: rewarded + blocks * FAUCET_REWARD_EVERY } };
  });
  if (!r.ok) return r;
  await creditBalance(u0.UserID, r.blocks * FAUCET_REWARD_TOKENS, 'group_reward', 'Faucet claims x' + r.blocks * FAUCET_REWARD_EVERY);
  return { ok: true, message: '+' + fmtTok(r.blocks * FAUCET_REWARD_TOKENS) + ' for ' + r.blocks * FAUCET_REWARD_EVERY + ' faucet claims!' };
}

// ---- admin button: point the bot at this site (same as opening the setWebhook link by hand) ----
export async function telegramSetWebhook(baseUrl) {
  if (!telegramEnabled()) return { success: false, error: 'TELEGRAM_BOT_TOKEN is not set in Vercel.' };
  const secret = env('TELEGRAM_WEBHOOK_SECRET');
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) return { success: false, error: 'TELEGRAM_WEBHOOK_SECRET is missing or has a wrong character. Use only letters and numbers, then redeploy.' };
  const r = await telegramApi('setWebhook', { url: baseUrl + '?action=telegramWebhook', secret_token: secret });
  return r.ok ? { success: true, message: 'Webhook is set.' } : { success: false, error: 'Telegram said: ' + (r.description || 'unknown error') };
}

// ---- admin check: is the bot, the webhook and each group really connected? (never returns the token) ----
export async function telegramCheck() {
  if (!telegramEnabled()) return { success: false, error: 'TELEGRAM_BOT_TOKEN is not set in Vercel.' };
  const me = await telegramApi('getMe');
  if (!me.ok) return { success: false, error: 'Telegram refused the bot token: ' + (me.description || 'unknown error') };
  const hook = (await telegramApi('getWebhookInfo')).result || {}, groups = [];
  for (const [label, key] of [['Main group', 'TELEGRAM_CHAT_ID'], ['Pakistan group', 'TELEGRAM_CHAT_ID_PK']]) {
    const id = env(key).trim(), g = { label, variable: key, configured: !!id, id };
    if (id) {
      const c = await telegramApi('getChat', { chat_id: id });
      if (!c.ok) { g.error = c.description || 'Telegram could not find this chat'; if (c.parameters && c.parameters.migrate_to_chat_id) g.newId = String(c.parameters.migrate_to_chat_id); }
      else {
        g.title = c.result.title || ''; g.type = c.result.type || ''; g.realId = String(c.result.id);
        const m = await telegramApi('getChatMember', { chat_id: id, user_id: me.result.id });
        g.botStatus = m.ok ? m.result.status : 'unknown (' + (m.description || '') + ')';
      }
    }
    groups.push(g);
  }
  return { success: true, bot: { username: me.result.username || '', readsAllMessages: me.result.can_read_all_group_messages === true },
    webhook: { url: hook.url || '', pending: hook.pending_update_count || 0, lastError: hook.last_error_message || '', ok: /action=telegramWebhook/.test(hook.url || '') }, groups };
}
