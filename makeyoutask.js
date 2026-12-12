/**************************************************************
 * MakeYouTask (TaskWall) frames: the video wall on the PTC page and the YouTube subscription task on the Dashboard.
 * 1) Put your App Key below. It is PUBLIC (it is inside the frame address). The Secret Key never goes here.
 * 2) SANDBOX = true keeps the framed page from taking over the whole website (it cannot redirect your page).
 *    If something inside the frame does not work (a popup, the video), set it to false.
 **************************************************************/
(function () {
  const APP_KEY = 'app_d794d463383bcb141ad6d270';
  const SANDBOX = true;

  const KEY_OK = /^[A-Za-z0-9_-]{6,100}$/;
  function ready() { return KEY_OK.test(APP_KEY) && APP_KEY.indexOf('PASTE') === -1; }

  // kind 'wall' = the full wall (videos, PTC, Telegram, subscriptions); kind 'task' = the YouTube subscription task page only
  function url(kind, userId) {
    const path = kind === 'task' ? '/wall/task' : '/wall';
    return 'https://makeyoutask.com' + path + '?app_id=' + encodeURIComponent(APP_KEY) + '&user_id=' + encodeURIComponent(userId);
  }

  // returns the frame element, or null when the App Key is not set or nobody is logged in
  function iframe(kind, userId, height) {
    if (!ready() || !userId) return null;
    const f = document.createElement('iframe');
    f.src = url(kind, String(userId));
    f.style.cssText = 'border:0;width:100%;height:' + (Number(height) || 850) + 'px;border-radius:12px;';
    f.setAttribute('title', 'MakeYouTask');
    f.setAttribute('loading', 'lazy');
    f.setAttribute('allow', 'autoplay; encrypted-media; fullscreen; clipboard-write');
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    if (SANDBOX) f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation');
    return f;
  }

  window.MYT = { ready: ready, url: url, iframe: iframe };
})();
