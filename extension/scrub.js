// YT Ad Scrubber — MAIN world, document_start. Removes video ads by deleting
// adPlacements / adSlots / playerAds from the player response before the player
// reads it. Hardened against the document_start race and covers fetch + XHR for
// SPA navigations. Emits console logs so you can see exactly what happens:
//   [YT-Ad-Scrubber] ✓ blocked ads [...]   -> an ad descriptor was stripped
//   [YT-Ad-Scrubber] ⚠ AD ON SCREEN ...     -> an ad slipped through the strip
//   [YT-Ad-Scrubber] ✂ killed ad ...        -> the on-screen ad was auto-dismissed
// Two layers: (1) strip ad descriptors from the player response; (2) if a
// client-side video ad still appears, instantly end it (jump to its end + skip).
// The main video is a separate stream, so it still plays in full from the start.
// Not handled: true SSAP/SSDAI server-stitched ads (reported in the log as such).

(function () {
  "use strict";
  if (window.__ytAdScrubberInstalled) return;
  window.__ytAdScrubberInstalled = true;

  var VERSION = "1.6.1-beta";
  var TAG = "[YT-Ad-Scrubber]";
  var AD_FIELDS = [
    "adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams",
    "adParams", "adThrottled", "adSafetyReason", "adServingData",
    "adBreakServiceRenderer", "playerAdBreakRenderer",
    // Tracking renderer that carries ad view-through conversion pings; the mobile
    // InnerTube rewrite modules strip it too, so we match it for parity.
    "pageadViewthroughConversionRenderer"
  ];
  // Quick top-level trigger keys: only deep-walk objects that look like a player
  // response / InnerTube payload, so the JSON.parse hook stays cheap.
  var TRIGGER = AD_FIELDS.concat(["streamingData", "playerResponse", "playerResponseJson", "onResponseReceivedEndpoints"]);

  function log() { try { console.log.apply(console, [TAG].concat([].slice.call(arguments))); } catch (e) {} }
  function warn() { try { console.warn.apply(console, [TAG].concat([].slice.call(arguments))); } catch (e) {} }

  // Settings come from the popup via localStorage (written by config-bridge.js).
  // Default: enabled. Cached briefly so hot paths stay cheap.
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

  // Rolling event log so a "debug code" can be exported from any browser (no CDP
  // port needed). quality.js pushes here too via window.__ytasPlog.
  window.__ytasLog = window.__ytasLog || [];
  function plog(ev, d) {
    try {
      window.__ytasLog.push({ t: Date.now(), ev: ev, d: d });
      if (window.__ytasLog.length > 140) window.__ytasLog.shift();
    } catch (e) {}
  }
  window.__ytasPlog = plog;

  // Recursive walk: delete AD_FIELDS wherever they appear (ad pods are often
  // nested, e.g. inside onResponseReceivedEndpoints or a wrapped playerResponse),
  // and tally what was removed. Bounded by depth + a node budget so it stays fast.
  function deepWalk(o, depth, tally, del, budget) {
    if (!o || typeof o !== "object" || depth > 12 || budget.n <= 0) return;
    budget.n--;
    if (Array.isArray(o)) {
      for (var i = 0; i < o.length && budget.n > 0; i++) deepWalk(o[i], depth + 1, tally, del, budget);
      return;
    }
    for (var j = 0; j < AD_FIELDS.length; j++) {
      var f = AD_FIELDS[j];
      if (o[f] !== undefined) {
        var val = o[f];
        tally[f] = (tally[f] || 0) + (Array.isArray(val) ? (val.length || 1) : 1);
        if (del) { try { delete o[f]; } catch (e) {} }
      }
    }
    for (var k in o) {
      var v = o[k];
      if (v && typeof v === "object") deepWalk(v, depth + 1, tally, del, budget);
    }
  }
  // Non-destructive deep tally (diagnostics).
  function counts(o) { var t = {}; deepWalk(o, 0, t, false, { n: 40000 }); return t; }
  // Deep strip + log if anything was present.
  function scrub(o, src) {
    if (!enabled()) return o;
    if (o && typeof o === "object") {
      var found = {};
      deepWalk(o, 0, found, true, { n: 40000 });
      var has = false; for (var k in found) { has = true; break; }
      if (has) { window.__ytas.blocks++; window.__ytas.last = { src: src, found: found, t: Date.now() }; plog("block", { src: src, found: found }); log("✓ blocked ads [" + src + "]:", JSON.stringify(found)); }
    }
    return o;
  }
  // Does a parsed object look like an ad-bearing payload worth deep-walking?
  function looksAdBearing(o) {
    if (!o || typeof o !== "object") return false;
    for (var i = 0; i < TRIGGER.length; i++) if (o[TRIGGER[i]] !== undefined) return true;
    return false;
  }

  // 1) Embedded global (full page load), race-hardened.
  function guard(name) {
    var existing; try { existing = window[name]; } catch (e) {}
    if (existing) scrub(existing, "embedded(late)");
    var _v = existing, defined = false;
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        get: function () { return _v; },
        set: function (v) { _v = scrub(v, "embedded"); }
      });
      defined = true;
    } catch (e) {}
    if (!defined) {
      var tries = 0, id = setInterval(function () { try { scrub(window[name], "embedded(poll)"); } catch (e) {} if (++tries > 100) clearInterval(id); }, 50);
    }
  }
  guard("ytInitialPlayerResponse");
  guard("ytInitialData");

  // 1b) JSON.parse hook — race-proof. Catches the player response no matter how
  // it is parsed (fetch .json(), XHR, inline bootstrap). Only ad-bearing payloads
  // are deep-walked, so ordinary parses stay cheap.
  var origParse = JSON.parse;
  try {
    JSON.parse = function (text, reviver) {
      var o = origParse.call(JSON, text, reviver);
      try { if (enabled() && looksAdBearing(o)) scrub(o, "json.parse"); } catch (e) {}
      return o;
    };
  } catch (e) {}

  // 2) SPA navigations via fetch / XHR.
  function isAdApi(url) {
    return url.indexOf("/youtubei/v1/player") !== -1 ||
           url.indexOf("/youtubei/v1/next") !== -1 ||
           url.indexOf("/youtubei/v1/reel") !== -1 ||
           url.indexOf("/youtubei/v1/browse") !== -1;
  }
  function scrubText(text, src) {
    try { var j = origParse.call(JSON, text); scrub(j, src); return JSON.stringify(j); } catch (e) { return text; }
  }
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

  // 3) Safety net: if a client-side video ad still reaches the screen, end it
  //    instantly. The ad plays in the SAME <video> element as the content but is
  //    a separate stream/state, so jumping it to its end just finishes the ad —
  //    the real video then starts from 0 as normal (no seeking of your video).
  var SKIP_SEL = [
    ".ytp-ad-skip-button-modern", ".ytp-ad-skip-button",
    ".ytp-skip-ad-button", ".ytp-ad-skip-button-container button",
    "button.ytp-ad-skip-button-modern"
  ];
  var CLOSE_SEL = [
    ".ytp-ad-overlay-close-button", ".ytp-ad-overlay-close-container",
    ".ytp-ad-overlay-close-button .ytp-ad-overlay-close-button"
  ];

  function killAd(mp) {
    var cls = mp.className || "";
    if (!/\bad-showing\b|\bad-interrupting\b/.test(cls)) return false;
    var acted = false, how = [];
    var v = mp.querySelector("video.html5-main-video") || mp.querySelector("video") || document.querySelector("video");
    // Jump the ad to its end + speed it up + mute it. Non-skippable ads vanish.
    if (v) {
      try {
        var d = v.duration;
        if (d && isFinite(d) && d > 0) {
          if (v.currentTime < d - 0.1) { v.currentTime = d; acted = true; how.push("seek-end"); }
        } else if (v.currentTime < 1e6) {
          // unknown / Infinity duration (live-style ad) — jump far ahead to end it
          v.currentTime = 1e7; acted = true; how.push("seek-far");
        }
        if (v.playbackRate !== 16) { v.playbackRate = 16; }
        if (!v.muted) { v.muted = true; }
      } catch (e) {}
    }
    // Click any skip button (skippable ads).
    for (var i = 0; i < SKIP_SEL.length; i++) {
      var b = mp.querySelector(SKIP_SEL[i]);
      if (b) { try { b.click(); acted = true; how.push("skip"); } catch (e) {} }
    }
    // Close overlay/banner ads.
    for (var j = 0; j < CLOSE_SEL.length; j++) {
      var cbtn = mp.querySelector(CLOSE_SEL[j]);
      if (cbtn) { try { cbtn.click(); acted = true; how.push("close"); } catch (e) {} }
    }
    return acted ? how : false;
  }

  function watchAds() {
    var mp = document.getElementById("movie_player");
    if (!mp) { setTimeout(watchAds, 500); return; }
    var was = false, preMuted = null, preRate = 1, loggedKill = false;
    function vid() { return mp.querySelector("video.html5-main-video") || mp.querySelector("video") || document.querySelector("video"); }
    setInterval(function () {
      if (!enabled()) { was = false; return; }
      var cls = mp.className || "";
      var showing = /\bad-showing\b|\bad-interrupting\b/.test(cls);
      if (showing) {
        if (!was) {
          // remember the user's real audio/speed so we can restore after the ad
          var v0 = vid();
          preMuted = v0 ? v0.muted : null;
          preRate = (v0 && v0.playbackRate) || 1;
          window.__ytas.adsSeen++;
          loggedKill = false;
          var pr = mp.getPlayerResponse ? mp.getPlayerResponse() : {};
          var c = counts(pr), had = false; for (var k in c) { had = true; break; }
          var vd = (pr && pr.videoDetails) || {};
          plog("ad-on-screen", { leaked: had, fields: c, videoId: vd.videoId || null });
          if (had) warn("⚠ AD ON SCREEN — leaked past strip; auto-killing. fields=" + JSON.stringify(c));
          else warn("⚠ AD ON SCREEN — no ad fields in response (SSAP or late-injected); auto-killing.");
        }
        var how = killAd(mp);
        if (how) {
          window.__ytas.adsKilled++;
          window.__ytas.lastKill = { how: how, t: Date.now() };
          if (!loggedKill) { plog("kill", { how: how }); loggedKill = true; }
          log("✂ killed ad (" + how.join("+") + ")");
        }
      } else if (was) {
        // ad just ended -> restore the real video's speed and mute state
        var v = vid();
        if (v) {
          try { if (v.playbackRate === 16) v.playbackRate = preRate || 1; } catch (e) {}
          try { if (preMuted === false && v.muted) v.muted = false; } catch (e) {}
        }
        preMuted = null; preRate = 1;
      }
      was = showing;
    }, 250);
  }
  watchAds();

  // 4) bfcache / session-restore (the "restart Edge and the tab comes back" case):
  // content scripts are NOT re-run on a bfcache restore, and the player may already
  // hold an un-stripped response. Re-scrub the live response on restore/visibility.
  function rescrubLive(src) {
    try {
      var mp = document.getElementById("movie_player");
      if (mp && mp.getPlayerResponse) { var pr = mp.getPlayerResponse(); if (pr) scrub(pr, src); }
    } catch (e) {}
    try { if (window.ytInitialPlayerResponse) scrub(window.ytInitialPlayerResponse, src); } catch (e) {}
  }
  window.addEventListener("pageshow", function (e) {
    if (e && e.persisted) { plog("pageshow-bfcache", {}); rescrubLive("pageshow(bfcache)"); }
  });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) rescrubLive("visible"); });

  // Diagnostic snapshot for the popup's "debug code". Works in any browser — no
  // remote-debugging port needed. Contains only playback/ad diagnostics and the
  // event log; no cookies, tokens or account data are read.
  window.__ytasDump = function () {
    var mp = document.getElementById("movie_player");
    var player = null;
    try {
      if (mp) {
        var qd = [];
        try {
          var arr = (mp.getAvailableQualityData && mp.getAvailableQualityData()) || [];
          qd = arr.map(function (d) { return { q: d.quality, label: d.qualityLabel, playable: d.isPlayable !== false, fmt: d.formatId != null ? String(d.formatId) : null }; });
        } catch (e) {}
        var prFields = null, vId = null;
        try {
          var pr = mp.getPlayerResponse && mp.getPlayerResponse();
          if (pr) { prFields = counts(pr); vId = (pr.videoDetails || {}).videoId || null; }
        } catch (e) {}
        player = {
          videoId: vId || (mp.getVideoData && mp.getVideoData().video_id) || null,
          curQ: mp.getPlaybackQuality && mp.getPlaybackQuality(),
          levels: mp.getAvailableQualityLevels && mp.getAvailableQualityLevels(),
          qdata: qd,
          adShowing: /\bad-showing\b|\bad-interrupting\b/.test(mp.className || ""),
          playerResponseAdFields: prFields
        };
      }
    } catch (e) {}
    var cfgNow = null; try { cfgNow = JSON.parse(localStorage.getItem("__ytas_cfg") || "{}"); } catch (e) {}
    var ythd = null;
    try { if (window.__ythd) ythd = { applied: window.__ythd.applied, appliedFormat: window.__ythd.appliedFormat, cap: window.__ythd.cap, forceQuality: window.__ythd.forceQuality, premiumSeen: window.__ythd.premiumSeen, userPick: window.__ythd.userPick }; } catch (e) {}
    return {
      fmt: 2, t: Date.now(),
      url: (location.pathname + location.search).replace(/([?&]list=)[^&]*/,"$1…").slice(0, 160),
      ua: navigator.userAgent,
      ytas: window.__ytas || null,
      ythd: ythd,
      cfg: cfgNow,
      player: player,
      log: (window.__ytasLog || []).slice(-90)
    };
  };

  plog("init", { v: VERSION });
  log("v" + VERSION + " active (MAIN world). Stripping ad descriptors + auto-killing any on-screen ad. Check window.__ytas for stats.");
})();
