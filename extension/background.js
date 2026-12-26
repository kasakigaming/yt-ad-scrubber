// Service worker: keep the scrubber robust against "extension installed/updated
// while a YouTube tab was already open" and against the content-script race. On
// install/update/startup, (1) ensure default settings exist, and (2) inject the
// config bridge (ISOLATED) + scrub/quality (MAIN) into every open YouTube tab so
// the user does not have to reload manually. New navigations are covered by the
// manifest content_scripts.

const YT = ["*://www.youtube.com/*", "*://m.youtube.com/*", "*://www.youtube-nocookie.com/*"];
const KEY = "__ytas_cfg";
const DEF = { enabled: true, forceQuality: true, cap: null };

function ensureDefaults() {
  try {
    chrome.storage.local.get(KEY, (r) => {
      if (!r || !r[KEY]) chrome.storage.local.set({ [KEY]: DEF });
    });
  } catch (e) {}
}

function injectAll() {
  ensureDefaults();
  chrome.tabs.query({ url: YT }, (tabs) => {
    for (const t of tabs || []) {
      if (!t.id) continue;
      // ISOLATED bridge first (writes localStorage), then MAIN scripts read it.
      chrome.scripting.executeScript({
        target: { tabId: t.id, allFrames: true },
        files: ["config-bridge.js"]
      }).then(() => {
        return chrome.scripting.executeScript({
          target: { tabId: t.id, allFrames: true },
          world: "MAIN",
          files: ["scrub.js", "quality.js"]
        });
      }).catch(() => {});
    }
  });
}

chrome.runtime.onInstalled.addListener(injectAll);
chrome.runtime.onStartup.addListener(injectAll);
