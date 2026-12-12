/**************************************************************
 * AdsLab interstitial (full-screen ad), shown at natural breaks only.
 * Used on the PTC page only: when the visitor taps the "AdsLab Ads" button, and once after a PTC reward was claimed.
 * There is no timer any more: no ad appears by itself while the visitor is just browsing.
 * To switch it off for the whole site: ENABLED = false.
 *
 * TEST: open  earn-ptc.html?adsdebug=1  while logged in. A small box at the bottom tells what happens
 * and an ad is requested after 3 seconds.
 *
 * Note: AdsLab's real script (sdk.js) offers the function  showint_adslab()  for interstitials.
 * (Their dashboard example mentions adslabShowInterstitial; both names are accepted here.)
 **************************************************************/
(function () {
  const ENABLED = true;
  const INT_KEY = 'int-XhZJuvWHfRIK';         // your AdsLab interstitial key
  const MIN_GAP_MS = 60 * 1000;               // never more than one ad per minute per visitor
  const DEBUG = /[?&]adsdebug=1(&|$)/.test(window.location.search || '');
  let loading = false;

  function note(text, bad) {
    if (!DEBUG) return;
    try {
      let box = document.getElementById('adslab-debug');
      if (!box) {
        box = document.createElement('div');
        box.id = 'adslab-debug';
        box.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:1000000;padding:10px 12px;border-radius:12px;' +
          'background:#14172E;border:1px solid rgba(255,255,255,0.2);color:#F2F4FF;font:12px/1.5 system-ui,sans-serif;white-space:pre-wrap;word-break:break-word;';
        document.body.appendChild(box);
      }
      const line = document.createElement('div');
      line.style.color = bad ? '#FF7B8A' : '#4ADE80';
      line.textContent = new Date().toLocaleTimeString() + '  ' + text;
      box.appendChild(line);
    } catch (e) {}
  }

  function currentUserId() {
    try {
      const s = JSON.parse(localStorage.getItem('vexora_user') || 'null');
      return s && s.userId ? String(s.userId) : '';
    } catch (e) { return ''; }
  }

  function loadSdk() {
    if (loading) return;
    loading = true;
    window.ADSLAB_INT = INT_KEY;
    window.ADSLAB_USER = currentUserId();
    const s = document.createElement('script');
    s.src = 'https://adslab.me/api/sdk.js';
    s.async = true;
    s.onload = function () { note('AdsLab script loaded'); };
    s.onerror = function () { loading = false; note('AdsLab script could not be loaded (blocked by network, DNS or an ad blocker)', true); };
    document.head.appendChild(s);
  }

  function showFunction() { return window.showint_adslab || window.adslabShowInterstitial || null; }

  // returns true when an ad was requested, false when it was skipped (switched off, too soon, not logged in)
  // force = true: ignore the one-per-minute rule (used by the AdsLab button).
  // onStatus(state, text) is optional: 'shown' (the ad was requested), 'finished' (the visitor closed it), 'error' (no ad / blocked).
  window.vexoraInterstitial = function (force, onStatus) {
    const report = function (state, text) { try { if (typeof onStatus === 'function') onStatus(state, text); } catch (e) {} };
    try {
      if (!ENABLED || !currentUserId()) { note('Skipped: switched off or not logged in', true); report('error', 'unavailable'); return false; }
      const last = Number(sessionStorage.getItem('vexora_adslab_last') || 0);
      if (!force && Date.now() - last < MIN_GAP_MS) return false;
      loadSdk();
      let tries = 0;                                   // the SDK needs a moment to load: wait up to 10 seconds for it
      const timer = setInterval(function () {
        const fn = showFunction();
        if (fn) {
          clearInterval(timer);
          try { sessionStorage.setItem('vexora_adslab_last', String(Date.now())); } catch (e) {}
          try {
            const r = fn();
            if (r && typeof r.then === 'function') {
              note('Ad requested…');
              report('shown');
              r.then(function () { note('Ad finished'); report('finished'); },
                     function (err) { note('AdsLab says: ' + err, true); report('error', String(err)); });
            } else { report('shown'); }
          } catch (e) { note('AdsLab error: ' + e.message, true); report('error', e.message); }
        } else if (++tries > 40) {
          clearInterval(timer);
          note('The AdsLab show-ad function did not appear', true);
          report('error', 'not loaded');
        }
      }, 250);
      return true;
    } catch (e) { report('error', e.message); return false; }
  };

  if (DEBUG) {
    note('Ad test started. An ad is requested in 3 seconds…');
    setTimeout(function () { window.vexoraInterstitial(true); }, 3000);
  }
})();
