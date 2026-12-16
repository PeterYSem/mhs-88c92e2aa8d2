// Registers the offline service worker and shows a small first-load progress note while the app + chart history are saved.
(function () {
  if (!('serviceWorker' in navigator)) return;
  var box = document.getElementById('pwa-load'), txt = document.getElementById('pwa-load-txt'), bar = document.querySelector('#pwa-load-bar i');
  var hideT = null;
  function show(msg, frac) {
    if (!box) return;
    box.hidden = false; txt.textContent = msg;
    if (bar && frac != null) bar.style.width = Math.round(frac * 100) + '%';
  }
  function hide(delay) { if (!box) return; clearTimeout(hideT); hideT = setTimeout(function () { box.hidden = true; }, delay || 0); }
  navigator.serviceWorker.addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.type === 'mhs-progress') show('Saving charts for offline use… ' + d.done + '/' + d.total, d.done / d.total);
    else if (d.type === 'mhs-done') {
      if (d.failed) { show('Offline saving incomplete (' + d.failed + ' files). It will retry next time.', 1); hide(6000); }
      else { show('Ready to use offline ✓', 1); hide(2500); }
    }
  });
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('./sw.js').then(function (reg) {
      // show the note only while a fresh install is running (not on later opens)
      var w = reg.installing;
      if (w) {
        show('Saving charts for offline use…', 0);
        w.addEventListener('statechange', function () { if (w.state === 'redundant') hide(0); });
      }
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing; if (!nw) return;
        var hadController = !!navigator.serviceWorker.controller;
        if (hadController) show('Updating offline copy…', 0);
      });
    }).catch(function () { hide(0); });
  });
  // Ask the browser to keep saved trades/settings and the offline copy from being cleaned up.
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {}); } catch (e) {}
})();
