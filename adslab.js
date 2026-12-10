/**************************************************************
 * AdsLab interstitial (full-screen ad), shown at natural breaks only.
 * Usage on a page:   <script src="adslab.js"></script>   then call   window.vexoraInterstitial();
 * It is used on the PTC page only: after a reward was claimed, and then every minute while the visitor stays on the page.
 * To switch it off for the whole site: ENABLED = false.
 **************************************************************/
(function () {
  const ENABLED = true;
  const INT_KEY = 'int-XhZJuvWHfRIK';         // your AdsLab interstitial key
  const MIN_GAP_MS = 60 * 1000;               // never more than one ad per minute per visitor
  let loading = false;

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
    document.head.appendChild(s);
  }

  // returns true when an ad was requested, false when it was skipped (switched off, too soon, not logged in)
  window.vexoraInterstitial = function () {
    try {
      if (!ENABLED || !currentUserId()) return false;
      const last = Number(sessionStorage.getItem('vexora_adslab_last') || 0);
      if (Date.now() - last < MIN_GAP_MS) return false;
      loadSdk();
      let tries = 0;                                   // the SDK needs a moment to load: wait up to 5 seconds for it
      const timer = setInterval(function () {
        if (typeof window.adslabShowInterstitial === 'function') {
          clearInterval(timer);
          try { sessionStorage.setItem('vexora_adslab_last', String(Date.now())); } catch (e) {}
          try { window.adslabShowInterstitial(); } catch (e) {}
        } else if (++tries > 20) { clearInterval(timer); }
      }, 250);
      return true;
    } catch (e) { return false; }
  };
})();
