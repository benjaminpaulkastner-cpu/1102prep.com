/* 1102 Prep app glue.
   mobile/scripts/sync-web.mjs adds this file, and Capacitor's runtime (capacitor.js), to the app's copy of
   index.html and live.html only. The website never loads it. It does three things:
   1. Opens links to other sites (the source links in explanations, for example) in an in-app Safari sheet,
      so the app keeps its place and a live game keeps running underneath.
   2. Shows a notice while the device is offline. Practice works offline; live games need a connection.
   3. Marks the page with the class "in-app" on <html>, for any app-only styling later. */
(function () {
  'use strict';

  var cap = window.capacitorExports;
  var runtime = window.Capacitor;
  var native = !!(cap && runtime && typeof runtime.isNativePlatform === 'function' && runtime.isNativePlatform());
  var Browser = native ? cap.registerPlugin('Browser') : null;
  var Network = native ? cap.registerPlugin('Network') : null;

  document.documentElement.classList.add('in-app');

  /* ---- 1. links to other sites ---- */
  /* Runs after the page's own click handlers, so a link the page already handled is left alone.
     mailto: and other non-web links fall through to iOS, which hands them to the right app. */
  window.addEventListener('click', function (e) {
    if (!Browser || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var url;
    try { url = new URL(a.getAttribute('href'), location.href); } catch (err) { return; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
    if (url.origin === location.origin) return;
    e.preventDefault();
    Browser.open({ url: url.href, presentationStyle: 'popover' }).catch(function () {
      /* plugin failed: Capacitor sends a new-window link to Safari instead */
      window.open(url.href, '_blank');
    });
  }, false);

  /* ---- 2. offline notice ---- */
  var LIVE = /\/live(\.html)?$/.test(location.pathname);
  var MSG = LIVE
    ? 'No internet connection. Live games need one: the game picks up again when you’re back online. Practice questions still work offline.'
    : 'You’re offline. Practice questions, exams and flashcards still work. Live games need an internet connection.';
  var bar = null;

  function showOffline(offline) {
    if (!document.body) return;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'app-offline';
      bar.setAttribute('role', 'status');
      bar.hidden = true;
      bar.textContent = MSG;
      var s = bar.style;
      s.position = 'sticky'; s.top = '0'; s.zIndex = '1000';
      s.padding = '10px 16px'; s.font = '600 15px/1.4 -apple-system, system-ui, sans-serif';
      s.background = '#fff3c4'; s.color = '#3d2e00'; s.borderBottom = '1px solid #e0c96a'; s.textAlign = 'center';
      document.body.insertBefore(bar, document.body.firstChild);
    }
    bar.hidden = !offline;
  }

  /* Offline if either source says so: the web view's own online/offline events, or the Network plugin,
     which also notices a connection that is up but can't reach anything (captive Wi-Fi, for example). */
  var lastBrowser = navigator.onLine === false;
  var lastNative = false;
  function update() { showOffline(lastBrowser || lastNative); }
  window.addEventListener('online', function () { lastBrowser = false; update(); });
  window.addEventListener('offline', function () { lastBrowser = true; update(); });
  if (Network) {
    Network.getStatus().then(function (st) { lastNative = !st.connected; update(); }).catch(function () { /* keep navigator.onLine */ });
    Network.addListener('networkStatusChange', function (st) { lastNative = !st.connected; update(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', update);
  else update();
})();
