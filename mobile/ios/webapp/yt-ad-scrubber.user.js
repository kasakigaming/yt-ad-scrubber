// ==UserScript==
// @name         YT Ad Scrubber (iOS webapp)
// @namespace    yt-ad-scrubber
// @version      1.6.1-beta
// @description  Remove YouTube ads in the browser (iOS Safari via Userscripts app, or Orion). Port of the desktop extension's scrub.js. Strips ad descriptors from the player response + auto-ends any on-screen ad.
// @author       yt-ad-scrubber
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @match        https://music.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

// HOW THIS DIFFERS FROM THE EXTENSION:
// A userscript runs in an isolated world, but YouTube's ad data lives on the PAGE's
// own globals (ytInitialPlayerResponse) and goes through the PAGE's JSON.parse / fetch.
// So we inject the scrubber into the page as a <script> at document-start — that is the
// only way to hook those from a userscript. The logic itself is the extension's scrub.js.
//
// On iOS Safari, for the desktop player (#movie_player) and the on-screen ad killer to
// work best, turn on "Request Desktop Website" for youtube.com (aA menu in the address
// bar). The ad-descriptor strip (the main layer) works on mobile web too regardless.

(function loader() {
  "use strict";

  // ---- The page-world scrubber (injected into the page). Keep in sync with
  // ---- extension/scrub.js; this is a port, not a second implementation. --------
  function pageScrubber() {
    "use strict";
    if (window.__ytAdScrubberInstalled) return;
    window.__ytAdScrubberInstalled = true;

    var VERSION = "1.6.1-beta-ios";
    var TAG = "[YT-Ad-Scrubber]";
    var AD_FIELDS = [
      "adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams",
      "adParams", "adThrottled", "adSafetyReason", "adServingData",
      "adBreakServiceRenderer", "playerAdBreakRenderer",
      "pageadViewthroughConversionRenderer"
    ];
    var TRIGGER = AD_FIELDS.concat(["streamingData", "playerResponse", "playerResponseJson", "onResponseReceivedEndpoints"]);

    function log() { try { console.log.apply(console, [TAG].concat([].slice.call(arguments))); } catch (e) {} }
    function warn() { try { console.warn.apply(console, [TAG].concat([].slice.call(arguments))); } catch (e) {} }

    // No popup/config bridge on iOS: default enabled. Still honours __ytas_cfg if present.
    var _cfgT = 0, _cfg = {};
    function cfg() {
      var n = Date.now();
      if (n - _cfgT < 400) return _cfg;
      _cfgT = n;
      try { _cfg = JSON.parse(localStorage.getItem("__ytas_cfg") || "{}") || {}; } catch (e) { _cfg = {}; }
      return _cfg;
    }
    function enabled() { return cfg().enabled !== false; }

    window.__ytas = { version: VERSION, last: null, adsSeen: 0, adsKilled: 0, blocks: 0, lastKill: null };
    window.__ytasLog = window.__ytasLog || [];
    function plog(ev, d) {
      try { window.__ytasLog.push({ t: Date.now(), ev: ev, d: d }); if (window.__ytasLog.length > 140) window.__ytasLog.shift(); } catch (e) {}
    }
    window.__ytasPlog = plog;

    function deepWalk(o, depth, tally, del, budget) {
      if (!o || typeof o !== "object" || depth > 12 || budget.n <= 0) return;
      budget.n--;
      if (Array.isArray(o)) { for (var i = 0; i < o.length && budget.n > 0; i++) deepWalk(o[i], depth + 1, tally, del, budget); return; }
      for (var j = 0; j < AD_FIELDS.length; j++) {
        var f = AD_FIELDS[j];
        if (o[f] !== undefined) {
          var val = o[f];
          tally[f] = (tally[f] || 0) + (Array.isArray(val) ? (val.length || 1) : 1);
          if (del) { try { delete o[f]; } catch (e) {} }
        }
      }
      for (var k in o) { var v = o[k]; if (v && typeof v === "object") deepWalk(v, depth + 1, tally, del, budget); }
    }
    function counts(o) { var t = {}; deepWalk(o, 0, t, false, { n: 40000 }); return t; }
    function scrub(o, src) {
      if (!enabled()) return o;
      if (o && typeof o === "object") {
        var found = {};
        deepWalk(o, 0, found, true, { n: 40000 });
        var has = false; for (var k in found) { has = true; break; }
        if (has) { window.__ytas.blocks++; window.__ytas.last = { src: src, found: found, t: Date.now() }; plog("block", { src: src, found: found }); log("\u2713 blocked ads [" + src + "]:", JSON.stringify(found)); }
      }
      return o;
    }
    function looksAdBearing(o) {
      if (!o || typeof o !== "object") return false;
      for (var i = 0; i < TRIGGER.length; i++) if (o[TRIGGER[i]] !== undefined) return true;
      return false;
    }

    function guard(name) {
      var existing; try { existing = window[name]; } catch (e) {}
      if (existing) scrub(existing, "embedded(late)");
      var _v = existing, defined = false;
      try {
        Object.defineProperty(window, name, { configurable: true, get: function () { return _v; }, set: function (v) { _v = scrub(v, "embedded"); } });
        defined = true;
      } catch (e) {}
      if (!defined) { var tries = 0, id = setInterval(function () { try { scrub(window[name], "embedded(poll)"); } catch (e) {} if (++tries > 100) clearInterval(id); }, 50); }
    }
    guard("ytInitialPlayerResponse");
    guard("ytInitialData");

    var origParse = JSON.parse;
    try {
      JSON.parse = function (text, reviver) {
        var o = origParse.call(JSON, text, reviver);
        try { if (enabled() && looksAdBearing(o)) scrub(o, "json.parse"); } catch (e) {}
        return o;
      };
    } catch (e) {}

    function isAdApi(url) {
      return url.indexOf("/youtubei/v1/player") !== -1 || url.indexOf("/youtubei/v1/next") !== -1 ||
             url.indexOf("/youtubei/v1/reel") !== -1 || url.indexOf("/youtubei/v1/browse") !== -1;
    }
    function scrubText(text, src) { try { var j = origParse.call(JSON, text); scrub(j, src); return JSON.stringify(j); } catch (e) { return text; } }
    var origFetch = window.fetch;
    if (origFetch) {
      window.fetch = function (input, init) {
        var url = (typeof input === "string") ? input : (input && input.url) || "";
        var p = origFetch.apply(this, arguments);
        if (url && isAdApi(url)) {
          var tag = "fetch " + url.split("?")[0].split("/youtubei/v1/")[1];
          return p.then(function (resp) {
            return resp.clone().text().then(function (t) {
              var h = new Headers(resp.headers); h.delete("content-length"); h.delete("content-encoding");
              return new Response(scrubText(t, tag), { status: resp.status, statusText: resp.statusText, headers: h });
            }).catch(function () { return resp; });
          });
        }
        return p;
      };
    }
    try {
      var X = window.XMLHttpRequest, open = X.prototype.open, send = X.prototype.send;
      X.prototype.open = function (m, u) { this.__ytUrl = u; return open.apply(this, arguments); };
      X.prototype.send = function () {
        var xhr = this;
        if (xhr.__ytUrl && isAdApi("" + xhr.__ytUrl)) {
          xhr.addEventListener("readystatechange", function () {
            if (xhr.readyState === 4) {
              try {
                var s = scrubText(xhr.responseText, "xhr");
                if (s !== xhr.responseText) {
                  Object.defineProperty(xhr, "responseText", { configurable: true, get: function () { return s; } });
                  Object.defineProperty(xhr, "response", { configurable: true, get: function () { return s; } });
                }
              } catch (e) {}
            }
          });
        }
        return send.apply(this, arguments);
      };
    } catch (e) {}

    var SKIP_SEL = [".ytp-ad-skip-button-modern", ".ytp-ad-skip-button", ".ytp-skip-ad-button", ".ytp-ad-skip-button-container button", "button.ytp-ad-skip-button-modern"];
    var CLOSE_SEL = [".ytp-ad-overlay-close-button", ".ytp-ad-overlay-close-container"];

    // Mobile web uses .html5-video-player (no #movie_player id); support both.
    function findPlayer() { return document.getElementById("movie_player") || document.querySelector(".html5-video-player") || document.querySelector(".html5-main-video") && document.querySelector(".html5-video-player"); }

    function killAd(mp) {
      var cls = mp.className || "";
      if (!/\bad-showing\b|\bad-interrupting\b/.test(cls)) return false;
      var acted = false, how = [];
      var v = mp.querySelector("video.html5-main-video") || mp.querySelector("video") || document.querySelector("video");
      if (v) {
        try {
          var d = v.duration;
          if (d && isFinite(d) && d > 0) { if (v.currentTime < d - 0.1) { v.currentTime = d; acted = true; how.push("seek-end"); } }
          else if (v.currentTime < 1e6) { v.currentTime = 1e7; acted = true; how.push("seek-far"); }
          if (v.playbackRate !== 16) { v.playbackRate = 16; }
          if (!v.muted) { v.muted = true; }
        } catch (e) {}
      }
      for (var i = 0; i < SKIP_SEL.length; i++) { var b = mp.querySelector(SKIP_SEL[i]); if (b) { try { b.click(); acted = true; how.push("skip"); } catch (e) {} } }
      for (var j = 0; j < CLOSE_SEL.length; j++) { var cbtn = mp.querySelector(CLOSE_SEL[j]); if (cbtn) { try { cbtn.click(); acted = true; how.push("close"); } catch (e) {} } }
      return acted ? how : false;
    }

    function watchAds() {
      var mp = findPlayer();
      if (!mp) { setTimeout(watchAds, 500); return; }
      var was = false, preMuted = null, preRate = 1, loggedKill = false;
      function vid() { return mp.querySelector("video.html5-main-video") || mp.querySelector("video") || document.querySelector("video"); }
      setInterval(function () {
        if (!enabled()) { was = false; return; }
        var p = findPlayer(); if (p) mp = p;
        var cls = mp.className || "";
        var showing = /\bad-showing\b|\bad-interrupting\b/.test(cls);
        if (showing) {
          if (!was) {
            var v0 = vid(); preMuted = v0 ? v0.muted : null; preRate = (v0 && v0.playbackRate) || 1;
            window.__ytas.adsSeen++; loggedKill = false;
            var pr = mp.getPlayerResponse ? mp.getPlayerResponse() : {};
            var c = counts(pr), had = false; for (var k in c) { had = true; break; }
            var vd = (pr && pr.videoDetails) || {};
            plog("ad-on-screen", { leaked: had, fields: c, videoId: vd.videoId || null });
            if (had) warn("\u26a0 AD ON SCREEN \u2014 leaked past strip; auto-killing. fields=" + JSON.stringify(c));
            else warn("\u26a0 AD ON SCREEN \u2014 no ad fields (SSAP or late-injected); auto-killing.");
          }
          var how = killAd(mp);
          if (how) { window.__ytas.adsKilled++; window.__ytas.lastKill = { how: how, t: Date.now() }; if (!loggedKill) { plog("kill", { how: how }); loggedKill = true; } log("\u2702 killed ad (" + how.join("+") + ")"); }
        } else if (was) {
          var v = vid();
          if (v) { try { if (v.playbackRate === 16) v.playbackRate = preRate || 1; } catch (e) {} try { if (preMuted === false && v.muted) v.muted = false; } catch (e) {} }
          preMuted = null; preRate = 1;
        }
        was = showing;
      }, 250);
    }
    watchAds();

    function rescrubLive(src) {
      try { var mp = findPlayer(); if (mp && mp.getPlayerResponse) { var pr = mp.getPlayerResponse(); if (pr) scrub(pr, src); } } catch (e) {}
      try { if (window.ytInitialPlayerResponse) scrub(window.ytInitialPlayerResponse, src); } catch (e) {}
    }
    window.addEventListener("pageshow", function (e) { if (e && e.persisted) { plog("pageshow-bfcache", {}); rescrubLive("pageshow(bfcache)"); } });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) rescrubLive("visible"); });

    plog("init", { v: VERSION });
    log("v" + VERSION + " active (iOS webapp, page world). window.__ytas for stats.");
  }

  // ---- Inject the scrubber into the page at document-start. ---------------------
  try {
    var s = document.createElement("script");
    s.textContent = "(" + pageScrubber.toString() + ")();";
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  } catch (e) {
    // Fallback: if injection is blocked, run in the sandbox (strips embedded globals
    // and same-world fetch at least).
    try { pageScrubber(); } catch (e2) {}
  }
})();
