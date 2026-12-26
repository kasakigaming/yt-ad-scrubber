// quality.js — default each video to the best quality available, and (when the
// account is entitled) to the higher-bitrate "Premium" variant of that quality.
// MAIN world (needs the page's #movie_player API). Logs as [YT-ForceHD].
//
// Behaviour (settings come from the popup via localStorage / config-bridge.js):
//   forceQuality=false -> do nothing, leave YouTube on Auto.
//   forceQuality=true  -> on each fresh video, set the TOP level allowed by `cap`
//                         (cap=null => highest, incl. 4K/8K), preferring the
//                         "Premium" (enhanced-bitrate) format when exposed.
//   Manual choice is always respected: once you pick a quality by hand we stop
//   overriding it for that video.
//
// "1080p Premium" (enhanced bitrate) is a YouTube Premium entitlement, gated
// server-side. On a non-Premium account the format is simply absent and we pick
// the best REGULAR format instead.

(function () {
  "use strict";
  if (window.__ytForceHDInstalled) return;
  window.__ytForceHDInstalled = true;

  var TAG = "[YT-ForceHD]";
  function log() { try { console.log.apply(console, [TAG].concat([].slice.call(arguments))); } catch (e) {} }
  function plog(ev, d) { try { if (window.__ytasPlog) window.__ytasPlog(ev, d); } catch (e) {} }

  var ORDER = ["highres", "hd2880", "hd2160", "hd1440", "hd1080", "hd720", "large", "medium", "small", "tiny"];

  // Settings cache (shared contract with scrub.js).
  var _cfgT = 0, _cfg = {};
  function cfg() {
    var n = Date.now();
    if (n - _cfgT < 400) return _cfg;
    _cfgT = n;
    try { _cfg = JSON.parse(localStorage.getItem("__ytas_cfg") || "{}") || {}; } catch (e) { _cfg = {}; }
    return _cfg;
  }
  function forceOn() { return cfg().forceQuality !== false; }
  function capVal() { var c = cfg().cap; return (c === undefined) ? null : c; } // null => no cap

  window.__ythd = {
    get cap() { return capVal(); },
    get forceQuality() { return forceOn(); },
    applied: null, appliedFormat: null, premiumSeen: false,
    userPick: false, lastVideo: null
  };

  function rank(q) { var i = ORDER.indexOf(q); return i < 0 ? ORDER.length : i; }

  function pickLabel(levels) {
    if (!levels || !levels.length) return null;
    var cap = capVal();
    var capIdx = cap ? ORDER.indexOf(cap) : 0;
    if (capIdx < 0) capIdx = 0;
    for (var i = capIdx; i < ORDER.length; i++) {
      if (levels.indexOf(ORDER[i]) !== -1) return ORDER[i];
    }
    return levels[0];
  }

  function pickData(mp) {
    try {
      if (!mp.getAvailableQualityData) return null;
      var data = mp.getAvailableQualityData() || [];
      if (!data.length) return null;
      var cap = capVal(), best = null;
      for (var i = 0; i < data.length; i++) {
        var d = data[i];
        if (!d || d.isPlayable === false) continue;
        if (cap && rank(d.quality) < rank(cap)) continue;
        var label = (d.qualityLabel || "");
        var isPremium = /premium/i.test(label);
        if (isPremium) window.__ythd.premiumSeen = true;
        if (!best) { best = { d: d, premium: isPremium }; continue; }
        var better = rank(d.quality) < rank(best.d.quality) ||
          (rank(d.quality) === rank(best.d.quality) && isPremium && !best.premium);
        if (better) best = { d: d, premium: isPremium };
      }
      if (!best) return null;
      return {
        quality: best.d.quality,
        label: best.d.qualityLabel || best.d.quality,
        formatId: best.d.formatId != null ? String(best.d.formatId) : null,
        premium: best.premium
      };
    } catch (e) { return null; }
  }

  function apply(mp) {
    try {
      if (!mp) return null;
      var choice = pickData(mp);
      var want, formatId = null, label;
      if (choice) { want = choice.quality; formatId = choice.formatId; label = choice.label; }
      else {
        var levels = mp.getAvailableQualityLevels ? mp.getAvailableQualityLevels() : null;
        want = pickLabel(levels); label = want;
        if (!want) return null;
      }
      window.__ythd._expected = want;
      window.__ythd._applyingUntil = Date.now() + 2500;
      if (mp.setPlaybackQualityRange) {
        if (formatId) mp.setPlaybackQualityRange(want, want, formatId);
        else mp.setPlaybackQualityRange(want, want);
      } else if (mp.setPlaybackQuality) { mp.setPlaybackQuality(want); }
      window.__ythd.applied = label;
      window.__ythd.appliedFormat = formatId;
      return { quality: want, label: label, formatId: formatId, premium: choice && choice.premium };
    } catch (e) { return null; }
  }

  function player() { return document.getElementById("movie_player"); }

  function onVideo(mp) {
    if (!forceOn()) return;
    var vid = "";
    try { vid = mp.getVideoData ? (mp.getVideoData().video_id || "") : ""; } catch (e) {}
    if (vid && vid !== window.__ythd.lastVideo) {
      window.__ythd.lastVideo = vid;
      window.__ythd.userPick = false;
      var r = apply(mp);
      if (r) {
        plog("quality-default", { label: r.label, fmt: r.formatId, premium: !!r.premium, video: vid });
        log("default ->", r.label, r.premium ? "(PREMIUM bitrate, fmt " + r.formatId + ")" :
          (window.__ythd.premiumSeen ? "(regular; premium offered elsewhere)" : "(regular)"));
      }
    }
  }

  // Called by the popup when the user changes the quality setting — re-apply now.
  window.__ytForceApply = function () {
    var mp = player();
    if (!mp) return;
    window.__ythd.userPick = false;
    window.__ythd.lastVideo = null; // force onVideo to re-apply
    if (forceOn()) { var r = apply(mp); if (r) log("re-applied ->", r.label); }
  };

  function hook() {
    var mp = player();
    if (!mp || !mp.getAvailableQualityLevels) { setTimeout(hook, 700); return; }

    try {
      mp.addEventListener("onPlaybackQualityChange", function (e) {
        var q = (typeof e === "string") ? e : (e && e.data);
        var within = Date.now() < (window.__ythd._applyingUntil || 0);
        if (within || q === window.__ythd._expected) return;
        window.__ythd.userPick = true;
        plog("quality-manual", { to: q });
        log("manual quality change ->", q, "(respecting your choice)");
      });
    } catch (e) {}

    setInterval(function () {
      try {
        if (!forceOn()) return;
        onVideo(mp);
        if (window.__ythd.userPick) return;
        var levels = mp.getAvailableQualityLevels && mp.getAvailableQualityLevels();
        if (!levels || !levels.length) return;
        var want = pickLabel(levels);
        var cur = mp.getPlaybackQuality && mp.getPlaybackQuality();
        if (want && cur && cur !== want && rank(cur) > rank(want)) apply(mp);
      } catch (e) {}
    }, 1500);

    document.addEventListener("yt-navigate-finish", function () {
      setTimeout(function () { onVideo(mp); }, 1000);
    });

    log("active; manual choice respected (settings from popup).");
  }
  hook();
})();
