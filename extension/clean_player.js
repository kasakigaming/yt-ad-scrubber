// clean_player.js — SSAP-proof ad-free playback engine.
//
// Data layer: fetch an ad-free player response via the IOS InnerTube client
// (direct, non-throttled media URLs, NO ad fields), with an ANDROID fallback.
// MSE engine: parse each fMP4 track's `sidx` segment index and stream only the
// segments around currentTime, so long videos and seeking work without ever
// touching YouTube's SABR / server-stitched stream (immune to ads + SSAP).
//
// Accepted fragility: iOS clientVersion can go stale / hit bot-checks; media
// URLs expire (~6h -> auto refetch); A/V sync + buffering are ours.

(function (global) {
  "use strict";

  var CLIENTS = [
    { clientName: "IOS", clientVersion: "20.10.4", deviceMake: "Apple",
      deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82",
      hl: "en", gl: "US" },
    { clientName: "IOS", clientVersion: "19.45.4", deviceMake: "Apple",
      deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.1.0.22B83",
      hl: "en", gl: "US" }
  ];
  var BUFFER_GOAL = 30;   // seconds ahead of currentTime to keep buffered
  var EVICT_BEHIND = 60;  // seconds behind currentTime to keep

  function apiKey() {
    return (global.ytcfg && ytcfg.get && ytcfg.get("INNERTUBE_API_KEY")) ||
           "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8";
  }
  function rangeUrl(url, a, b) {
    return url + (url.indexOf("?") === -1 ? "?" : "&") + "range=" + a + "-" + b;
  }
  async function fetchRange(url, a, b) {
    var r = await fetch(rangeUrl(url, a, b), { method: "GET" });
    if (!r.ok && r.status !== 206 && r.status !== 200) throw new Error("range " + r.status);
    return new Uint8Array(await r.arrayBuffer());
  }

  async function getCleanResponse(videoId) {
    var lastReason = "";
    for (var i = 0; i < CLIENTS.length; i++) {
      try {
        var body = { context: { client: CLIENTS[i] }, videoId: videoId,
                     contentCheckOk: true, racyCheckOk: true };
        var resp = await fetch("/youtubei/v1/player?key=" + apiKey() + "&prettyPrint=false", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
        var j = await resp.json();
        var st = (j.playabilityStatus || {}).status;
        if (st === "OK" && ((j.streamingData || {}).adaptiveFormats || []).some(function (f) { return f.url; })) {
          j.__client = CLIENTS[i].clientName + " " + CLIENTS[i].clientVersion;
          return j;
        }
        lastReason = st + " / " + ((j.playabilityStatus || {}).reason || "");
      } catch (e) { lastReason = "" + e; }
    }
    throw new Error("no clean response (" + lastReason + ")");
  }

  function pickFormats(pr, maxHeight) {
    var af = (pr.streamingData || {}).adaptiveFormats || [];
    var vids = af.filter(function (f) { return /video\/mp4/.test(f.mimeType || "") && f.url && f.indexRange; });
    var auds = af.filter(function (f) { return /audio\/mp4/.test(f.mimeType || "") && f.url && f.indexRange; });
    vids.sort(function (a, b) { return (a.height || 0) - (b.height || 0); });
    auds.sort(function (a, b) { return (a.bitrate || 0) - (b.bitrate || 0); });
    var v = vids.filter(function (f) { return (f.height || 0) <= (maxHeight || 1080); }).pop() || vids[vids.length - 1];
    var a = auds[auds.length - 1];
    return { v: v, a: a, vids: vids, auds: auds };
  }

  // Parse an ISO-BMFF sidx box. buf starts at the sidx box; mediaBase is the
  // absolute byte offset of the sidx box's start in the file.
  function parseSidx(buf, sidxStart) {
    var dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    var p = 0;
    // find 'sidx'
    while (p + 8 <= buf.length) {
      var size = dv.getUint32(p);
      var type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
      if (type === "sidx") break;
      p += size || 8;
    }
    var boxStart = p, boxSize = dv.getUint32(p);
    p += 8;
    var version = dv.getUint8(p); p += 4; // version + flags
    p += 4; // reference_ID
    var timescale = dv.getUint32(p); p += 4;
    var firstOffset;
    if (version === 0) { p += 4; firstOffset = dv.getUint32(p); p += 4; }
    else { p += 8; firstOffset = Number(dv.getBigUint64(p)); p += 8; }
    p += 2; // reserved
    var refCount = dv.getUint16(p); p += 2;
    var mediaBase = sidxStart + boxSize + firstOffset; // end of sidx box + firstOffset
    var segs = [], byteCursor = mediaBase, timeCursor = 0;
    for (var i = 0; i < refCount; i++) {
      var w0 = dv.getUint32(p); p += 4;
      var refSize = w0 & 0x7fffffff;
      var dur = dv.getUint32(p); p += 4;
      p += 4; // SAP
      segs.push({ start: byteCursor, end: byteCursor + refSize - 1,
                  tStart: timeCursor / timescale, tEnd: (timeCursor + dur) / timescale });
      byteCursor += refSize; timeCursor += dur;
    }
    return { timescale: timescale, segments: segs };
  }

  function segIndexAt(segs, t) {
    for (var i = 0; i < segs.length; i++) if (t < segs[i].tEnd) return i;
    return Math.max(0, segs.length - 1);
  }
  function bufferedAhead(sb, t) {
    try {
      for (var i = 0; i < sb.buffered.length; i++)
        if (sb.buffered.start(i) - 0.25 <= t && t <= sb.buffered.end(i) + 0.25)
          return sb.buffered.end(i) - t;
    } catch (e) {}
    return 0;
  }
  function isBuffered(sb, t) {
    try {
      for (var i = 0; i < sb.buffered.length; i++)
        if (sb.buffered.start(i) <= t && t <= sb.buffered.end(i)) return true;
    } catch (e) {}
    return false;
  }

  function Engine(videoEl) {
    this.video = videoEl;
    this.tracks = [];
    this.active = false;
    this.pr = null;
  }
  Engine.prototype._appendInit = function (tr) {
    return fetchRange(tr.fmt.url, 0, +tr.fmt.initRange.end).then(this._append.bind(this, tr));
  };
  Engine.prototype._append = function (tr, bytes) {
    return new Promise(function (res, rej) {
      function ok() { tr.sb.removeEventListener("updateend", ok); tr.sb.removeEventListener("error", bad); res(); }
      function bad(e) { tr.sb.removeEventListener("updateend", ok); tr.sb.removeEventListener("error", bad); rej(e); }
      tr.sb.addEventListener("updateend", ok);
      tr.sb.addEventListener("error", bad);
      try { tr.sb.appendBuffer(bytes); } catch (e) { bad(e); }
    });
  };
  Engine.prototype._evict = function (tr) {
    var t = this.video.currentTime;
    try {
      for (var i = 0; i < tr.sb.buffered.length; i++) {
        var s = tr.sb.buffered.start(i), e = tr.sb.buffered.end(i);
        if (e < t - EVICT_BEHIND && !tr.sb.updating) { tr.sb.remove(s, e); return true; }
      }
    } catch (e) {}
    return false;
  };
  Engine.prototype._loop = async function (tr) {
    while (this.active) {
      try {
        var t = this.video.currentTime;
        if (!isBuffered(tr.sb, t) && !tr.seekPending) {
          tr.nextIdx = segIndexAt(tr.segs, t);
          tr.seekPending = true;
        }
        tr.seekPending = false;
        if (bufferedAhead(tr.sb, t) < BUFFER_GOAL && tr.nextIdx < tr.segs.length && !tr.sb.updating) {
          var seg = tr.segs[tr.nextIdx++];
          var bytes = await fetchRange(tr.fmt.url, seg.start, seg.end);
          if (!this.active) return;
          await this._append(tr, bytes);
          this._evict(tr);
        } else {
          await new Promise(function (r) { setTimeout(r, 150); });
        }
      } catch (e) {
        if (("" + e).indexOf("QuotaExceeded") !== -1) { this._evict(tr); await new Promise(function (r){setTimeout(r,300);}); }
        else { await new Promise(function (r){setTimeout(r,500);}); }
      }
    }
  };
  Engine.prototype.load = async function (videoId, opts) {
    opts = opts || {};
    this.destroy();
    var pr = await getCleanResponse(videoId);
    this.pr = pr;
    var pf = pickFormats(pr, opts.maxHeight || 720);
    if (!pf.v || !pf.a) throw new Error("missing fmp4 video/audio");
    this.formats = pf;
    var ms = this.ms = new MediaSource();
    var video = this.video;
    video.src = URL.createObjectURL(ms);
    await new Promise(function (r) { ms.addEventListener("sourceopen", r, { once: true }); });
    var durSec = (+(pr.videoDetails || {}).lengthSeconds) ||
                 (+(pf.v.approxDurationMs || 0) / 1000) || 0;

    // Add ALL source buffers synchronously right after sourceopen (adding one
    // after awaiting an append on another trips Chrome's SourceBuffer limit).
    this.tracks = [];
    var defs = [{ fmt: pf.v, kind: "v" }, { fmt: pf.a, kind: "a" }];
    for (var d = 0; d < defs.length; d++) {
      var fmt = defs[d].fmt;
      var sb = ms.addSourceBuffer(fmt.mimeType);
      this.tracks.push({ fmt: fmt, sb: sb, kind: defs[d].kind, nextIdx: 0, seekPending: false });
    }
    // Then fetch each track's sidx index + init segment.
    for (var k = 0; k < this.tracks.length; k++) {
      var tr = this.tracks[k];
      var sidxBytes = await fetchRange(tr.fmt.url, +tr.fmt.indexRange.start, +tr.fmt.indexRange.end);
      tr.segs = parseSidx(sidxBytes, +tr.fmt.indexRange.start).segments;
      await this._appendInit(tr);
    }
    try { if (durSec) ms.duration = durSec; } catch (e) {}
    this.active = true;
    for (var i = 0; i < this.tracks.length; i++) this._loop(this.tracks[i]);
    var self = this;
    this._onSeek = function () {
      var t = self.video.currentTime;
      self.tracks.forEach(function (tr) { if (!isBuffered(tr.sb, t)) tr.nextIdx = segIndexAt(tr.segs, t); });
    };
    video.addEventListener("seeking", this._onSeek);
    return { client: pr.__client, title: (pr.videoDetails || {}).title,
             duration: durSec, picked: { v: pf.v.itag, vq: pf.v.qualityLabel, a: pf.a.itag },
             qualities: pf.vids.map(function (f) { return { itag: f.itag, label: f.qualityLabel, h: f.height }; }) };
  };
  Engine.prototype.destroy = function () {
    this.active = false;
    if (this._onSeek) try { this.video.removeEventListener("seeking", this._onSeek); } catch (e) {}
    if (this.ms && this.ms.readyState === "open") try { this.ms.endOfStream(); } catch (e) {}
    this.ms = null; this.tracks = [];
  };

  global.CleanPlayer = {
    Engine: Engine, getCleanResponse: getCleanResponse, pickFormats: pickFormats,
    parseSidx: parseSidx
  };
})(window);
