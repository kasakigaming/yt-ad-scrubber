// config-bridge.js — ISOLATED world, document_start.
// The ad/quality scripts run in the MAIN world and cannot touch chrome.storage,
// so this bridge mirrors the persisted settings into the page's localStorage
// (shared across worlds, read synchronously by the MAIN scripts). It also pushes
// live updates while a tab is open, so toggling in the popup takes effect at once.

(function () {
  "use strict";
  var KEY = "__ytas_cfg";
  var DEF = { enabled: true, forceQuality: true, cap: null };
  function writeLS(c) { try { window.localStorage.setItem(KEY, JSON.stringify(c || DEF)); } catch (e) {} }
  try {
    chrome.storage.local.get(KEY, function (res) {
      writeLS(res && res[KEY] ? res[KEY] : DEF);
    });
  } catch (e) { writeLS(DEF); }
  try {
    chrome.storage.onChanged.addListener(function (ch, area) {
      if (area === "local" && ch[KEY]) writeLS(ch[KEY].newValue || DEF);
    });
  } catch (e) {}
})();
