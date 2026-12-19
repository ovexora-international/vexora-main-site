# Vexora International — v5 update

This package contains **(A)** changes that are safe to publish today and **(B)** the new **Firebase backend** that replaces Google Sheets + Apps Script.
Nothing in (B) is active until *you* switch `API_URL` — until then the live site keeps running on Sheets exactly as before.

---

## 1. What changed

| Request | What was done | Files |
|---|---|---|
| Don't break anything | Old pages and old backend keep working. The new backend speaks the **same protocol** as Apps Script, so no page needs rewriting. | – |
| Sheets → Firebase | New backend on Vercel + Cloud Firestore, a data-copy script, and a 20-check test suite for all money logic. | `api/app.js`, `lib/*`, `scripts/Migration.gs`, `test/*` |
| Mobile-friendly design | Tap-friendly sizes, no sideways scrolling, 16 px inputs (no iPhone zoom), compact 2-column ad grid. | `style.css` (new block at the end) |
| Small, good-looking PTC buttons | The 8 section buttons are now one scrolling row of small pills; "Watch Ad" is a small rounded button. | `style.css`, `earn-ptc.html` |
| Terms & Conditions | New Terms + Privacy pages, a required tick-box on the login page (login button stays locked until ticked), links in the side menu of every page, acceptance saved on the user (Firebase backend). | `terms.html`, `privacy.html`, `index.html`, `config.js` |
| Advertising + hidden 30% profit | The advertiser sees **only a price per 1,000 views**. The user reward table and the `1.3` margin are **gone from the page** and live only on the server. | `advertising.html`, `Code.gs`, `lib/base.js` |
| Review | See section 6. | – |

---

## 2. The 30% profit (how it works, honestly)

* Users earn per view: 5 s = 20, 10 s = 30, 30 s = 50, 60 s = 75 Token (100,000 Token = 1 USDT).
* Advertisers now pay (USDT per 1,000 views): **5 s = 0.27, 10 s = 0.40, 30 s = 0.66, 60 s = 0.98**. Set in `PTC_ADVERTISER_RATE_PER_1000` (in `Code.gs` and `lib/base.js` — change both).
* Gross profit over what the user earns: 35%, 33%, 32%, 31%.
* **No browser ever receives both numbers.** The Advertising page gets prices only (`getAdRates`), the PTC page shows the user's reward only. The prices are *not* a fixed 1.3× of the reward any more, so the margin cannot be read from the page source.
* Be aware: someone who is both a user *and* an advertiser can still compare the two numbers with a calculator. Nothing can prevent that; it is simply no longer written in the code or shown on a page.

**Important — bonuses come out of your 30%.** Level bonus (up to +10%) and referral commission (5–6% + 2%) are paid on top of the user's reward:

| User type | Cost per 1,000 × 5 s views | Your profit on 0.27 |
|---|---|---|
| Bronze, no referrer | 0.200 | 0.070 (26% of price) |
| Bronze, with referrer | 0.214 | 0.056 (21%) |
| Master + referrer chain | 0.238 | 0.032 (12%) |

If you want **at least ~30% of the price after all bonuses**, raise the prices ×1.5, e.g. `{5: 0.30, 10: 0.46, 30: 0.76, 60: 1.14}`.

---

## 3. Publish today (safe, nothing moves to Firebase yet)

Order matters:

1. **Apps Script:** replace `Code.gs` with the new one → *Deploy → Manage deployments → Edit → New version → Deploy* (same URL).
2. **Website files** (upload to the site root, replace): `style.css`, `config.js`, `index.html`, `earn-ptc.html`, `advertising.html`, `terms.html` (new), `privacy.html` (new).
3. **Vercel:** replace `postback.js` (it now reads `APPS_SCRIPT_URL` from Vercel variables if present).
4. Check: login page shows the tick-box; Advertising page shows "Price per 1,000 views"; PTC page shows the small pills.

> Existing ads keep the price they were bought at. Only new orders use the new price list.

---

## 4. Move from Sheets to Firebase

### 4.1 Things to know first
* **Plan / cost.** Firestore's free (Spark) plan allows **20,000 writes and 50,000 reads per day**. One PTC view = about 4–9 writes, so the free plan covers roughly 2,000–4,000 views a day. A real earning site should be on **Blaze (pay-as-you-go)** — small cost, but Google asks for a card. Check this *before* you switch.
* **Where proofs go.** Google Drive is not used any more. Set `IMGBB_API_KEY` (free) and payment screenshots go to ImgBB; without it, small screenshots (≤ ~650 KB) are stored in Firestore.
* **Security rules.** Do not touch your existing `firestore.rules` (support chat + prize switch). All new collections are written only by the server (Admin SDK). Make sure the rules end with a deny-all rule: `match /{document=**} { allow read, write: if false; }`.

### 4.2 Set-up
1. **Firebase console → Project settings → Service accounts → Generate new private key.** Paste the whole JSON into Vercel as `FIREBASE_SERVICE_ACCOUNT`. Never put it in a file or in chat.
2. **Vercel → Settings → Environment Variables** (Production):

| Variable | Value |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | the service-account JSON |
| `SESSION_SECRET` | **copy the value from Apps Script → Script Properties → `SESSION_SECRET`** (then everyone stays logged in) |
| `GOOGLE_CLIENT_ID` | same as in `config.js` |
| `HCAPTCHA_SECRET_KEY`, `FAUCETPAY_API_KEY` | from Script Properties |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_CHAT_ID_PK` | from Script Properties |
| `TELEGRAM_WEBHOOK_SECRET` | any long random text (new) |
| `CPX_POSTBACK_KEY` | from Script Properties (if you use it) |
| `IMGBB_API_KEY` | optional, see above |
| `MIGRATION_SECRET` | any long random text (new, used once) |
| `CRON_SECRET` | any long random text (new; Vercel sends it to the cron jobs) |

3. Upload to the repo: `api/app.js`, the whole `lib/` folder, `package.json`, `vercel.json`. Vercel installs `firebase-admin` itself. Keep your other `api/*.js` files.
4. Open `https://<your-site>/api/app?action=getOfferwalls` — you must see `{"success":true,"offerwalls":[]}`.

### 4.3 Copy the data
1. In Apps Script add a new file `Migration` (paste `scripts/Migration.gs`). Script Properties: `MIGRATION_URL = https://<your-site>/api/app`, `MIGRATION_SECRET = <same as Vercel>`.
2. Run `backfillLevelData` once if you never did, then `migrationPreview` (counts only), then `migrateAll`.
3. Test with a **Vercel preview deployment** whose `config.js` has the new `API_URL`: log in, earn, withdraw, open the admin panel.

### 4.4 Switch (≈10 minutes, choose a quiet hour)
1. Apps Script → Script Properties → `MAINTENANCE = on` (users see "site is being updated").
2. Run `migrateAll` again (final copy).
3. Vercel: set `APPS_SCRIPT_URL = https://<your-site>/api/app` (used by `postback.js`, `bitco-ptc.js`, `ccx.js`, `adslab-ptc.js`, `adslab-postback.js`) and redeploy.
4. `config.js`: `API_URL: "https://<your-site>/api/app"` → upload.
5. **Telegram:** stop the old bot trigger (Apps Script → Triggers → delete `runTelegramBot`), then open once in a browser:
   `https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<your-site>/api/app?action=telegramWebhook&secret_token=<TELEGRAM_WEBHOOK_SECRET>`
6. Apps Script: delete the old time triggers (weekly prize, clean-up). Vercel Cron now does both (weekly Monday 00:30 and daily 04:00, Pakistan time).
7. Test: login, faucet, PTC, shortlink, withdraw request, admin approve, `#1 YOURID` in the Telegram group.

**Rollback:** only possible in the first minutes (set `API_URL` and `APPS_SCRIPT_URL` back, `MAINTENANCE` off). Anything earned on Firebase afterwards is not in the sheets, so test well before step 4.

Keep the spreadsheet as a backup. Postbacks that arrive between steps 2 and 3 go to the old system: check the `PostbackLog` sheet and credit them by hand if needed.

---

## 5. Differences from the Sheets version
* **Telegram bot** uses a webhook instead of polling every minute (faster, no trigger).
* **Country** comes from Vercel (`x-vercel-ip-country`), not from an IP lookup service. The IP is taken from the request itself, not from the browser's value.
* **Admin → Users search** matches Public ID, User ID, e-mail (exact) and the *start* of the name (Firestore cannot search "contains").
* **Support chat** and the **prize-pool switch** already lived in Firestore — unchanged. `adminSupport` returns an empty list (the admin page reads Firestore itself).
* **AdClicks** log is not kept (every view is a Transaction already; fewer writes = lower cost). The 24-hour ad lock is stored per user.
* **Safer than before:** balance changes, withdrawals, deposits, faucet, shortlinks, ad views and admin approve/reject run as database transactions — a double tap or two parallel requests can never pay or refund twice (this is covered by the tests).
* `getBitcoPtc` (old Apps Script version) is not ported; the site already uses the Vercel function.

---

## 6. Review notes (things I found)
1. **Margin was visible** in `advertising.html` (`PLATFORM_MARGIN = 1.3` + "user earns X Token") → fixed.
2. **Level bonus and referrals shrink your margin** (section 2) → decide whether to raise prices.
3. **Secrets in the repo.** `config.js`/`firebase-config.js` values are public by design, but `adslab-postback.js`, `postback.js`, `adslab-ptc.js`, `bitco-ptc.js` contain your Apps Script URL — fine, but anyone who knows it can call it. After the move to Firebase, the Apps Script can be switched off.
4. **PKR-only for Pakistan and the Telegram rule** depend on a working country/Telegram check — kept as is.
5. **`ad-test.html`** is only a test page: delete it from the live site.
6. **Duplicate upload files** (`*_1.html`, `*_c0ad3b.html`) were identical to the originals — nothing to merge.
7. Terms & Privacy are a solid starting point written for how this platform works, but they are **not legal advice** — have a lawyer in Pakistan read them once, and check the "laws of Pakistan" sentence.
8. The Telegram bot token you already use should stay secret; if it was ever pasted in chat or a file, revoke it in BotFather and put the new one in Vercel.

---

## 7. Tests
`npm install` then `npm test` runs 20 checks on an in-memory database: token compatibility, login/referrals, faucet, level bonus, PTC + captcha + cooldown, advertiser credit, deposits, shortlinks, offerwall signatures/duplicates/chargebacks, withdrawals (rules + parallel taps), admin actions, Telegram link + group rewards, prize pool, clean-up, data import, and the HTTP layer.
The tests use a mock Firestore, so they prove the *logic*; the first real run against Firebase (step 4.3) is still your final check.

## 8. File map
```
api/app.js            the whole backend entry (same protocol as Apps Script)
lib/base.js           settings, tokens, levels, balance + referral engine
lib/features.js       login, PTC, advertiser, deposits, withdrawals, faucet, shortlinks
lib/offers.js         offerwalls + postbacks     lib/telegram.js  Telegram
lib/admin.js          admin panel, prize pool, clean-up, data import
scripts/Migration.gs  Sheets -> Firebase copy (Apps Script)
test/                 mock database + 20 checks
Code.gs               old backend, patched (price list, maintenance switch)
```
