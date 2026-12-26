/*
 * YT Ad Scrubber — our own, fully LOCAL YouTube ad stripper for Shadowrocket.
 * (Also compatible with Surge / Loon / Quantumult X HTTP-response scripts.)
 *
 * No third-party server, no Cloudflare Worker: everything runs on-device in the
 * proxy app. It rewrites the InnerTube protobuf responses from
 * youtubei.googleapis.com (/youtubei/v1/player|next|browse|search|...) and removes
 * the ad messages, so the stock YouTube app shows no ads.
 *
 * HOW IT WORKS WITHOUT YOUTUBE'S INTERNAL .proto:
 * The YouTube app speaks protobuf, which carries field *numbers*, not names — so we
 * can't look for "adPlacements". Instead we parse the protobuf *wire format*
 * generically and drop the SMALLEST sub-message that directly contains a strong ad
 * marker string (e.g. "/pagead/", "doubleclick"), then re-serialize with corrected
 * length prefixes. Content-based, so it survives field-number churn.
 *
 * SAFETY FIRST: any parse problem, or a result that doesn't re-serialize cleanly,
 * makes it pass the ORIGINAL bytes through unchanged. It must never break playback.
 *
 * TUNING: set DEBUG = true to log what it drops (sizes + matched marker). If ads
 * still leak, capture one real response (see shadowrocket/README.md) and we add the
 * exact field number / marker. Keep this file in sync with the project's approach in
 * extension/scrub.js (same idea, different wire format).
 */

var DEBUG = false;

// Strong, ad-only byte markers. Conservative on purpose: these appear inside ad /
// ad-tracking messages and (practically) never inside real content messages.
var MARKERS = [
  "/pagead/", "pagead", "doubleclick.net", "googleads", "/aclk",
  "/api/stats/ads", "ad_break", "get_midroll_info", "adunit=",
  "/get_ads", "ctier", "adview", "/ad_companion"
].map(toBytes);

// OPTIONAL: exact top-level protobuf field numbers to delete outright, once known
// from a real capture. Empty by default (the marker heuristic does the work).
// Example after tuning: { "player": [X, Y] } to drop fields X,Y from /player.
var AD_FIELD_NUMBERS = {};

// Diagnostics: record a rolling log into the proxy app's persistent store so you can
// export a "debug code" from http://ytas.debug/ (served by yt-ad-debug.js) and send
// it over — no packet capture needed. Only sizes / field shapes / matched markers are
// stored: no URLs, cookies, tokens or account data.
var DIAG = true;
var DIAG_KEY = "ytas_diag";
var DIAG_MAX = 50;
function storeRead(k) { try { if (typeof $persistentStore !== "undefined") return $persistentStore.read(k); if (typeof $prefs !== "undefined") return $prefs.valueForKey(k); } catch (e) {} return null; }
function storeWrite(v, k) { try { if (typeof $persistentStore !== "undefined") return $persistentStore.write(v, k); if (typeof $prefs !== "undefined") return $prefs.setValueForKey(v, k); } catch (e) {} return false; }
function recordDiag(entry) {
  if (!DIAG) return;
  try {
    var arr = []; var s = storeRead(DIAG_KEY);
    if (s) { try { arr = JSON.parse(s) || []; } catch (e) { arr = []; } }
    arr.push(entry);
    while (arr.length > DIAG_MAX) arr.shift();
    storeWrite(JSON.stringify(arr), DIAG_KEY);
  } catch (e) {}
}
function rootShape(buf) { try { var f = parse(buf); if (!f) return "n/a"; return f.slice(0, 60).map(function (x) { return x.no + ":" + x.wt; }).join(","); } catch (e) { return "err"; } }

function log() { if (DEBUG) { try { console.log.apply(console, ["[YT-Ad-Scrubber/iOS]"].concat([].slice.call(arguments))); } catch (e) {} } }

function toBytes(s) { var a = []; for (var i = 0; i < s.length; i++) a.push(s.charCodeAt(i) & 0xff); return a; }

function indexOfBytes(hay, needle) {
  if (needle.length === 0 || hay.length < needle.length) return -1;
  for (var i = 0; i <= hay.length - needle.length; i++) {
    var ok = true;
    for (var j = 0; j < needle.length; j++) { if (hay[i + j] !== needle[j]) { ok = false; break; } }
    if (ok) return i;
  }
  return -1;
}
function hasMarker(bytes) {
  for (var m = 0; m < MARKERS.length; m++) if (indexOfBytes(bytes, MARKERS[m]) !== -1) return MARKERS[m];
  return null;
}

// ---- Minimal protobuf wire-format codec (pure JS, no deps) --------------------
function readVarint(buf, p) { // -> [value, newPos]; values here (tags/lengths) fit in a double
  var result = 0, shift = 1, b;
  do {
    if (p >= buf.length) return null;
    b = buf[p++]; result += (b & 0x7f) * shift; shift *= 128;
  } while (b & 0x80);
  return [result, p];
}
function skipVarint(buf, p) { var b; do { if (p >= buf.length) return -1; b = buf[p++]; } while (b & 0x80); return p; }

// Parse one message level. Returns array of fields, or null if the bytes are not a
// clean protobuf message (consumed exactly to the end, only known wire types).
function parse(buf) {
  var fields = [], p = 0, n = buf.length;
  if (n === 0) return null;
  while (p < n) {
    var tagStart = p;
    var tv = readVarint(buf, p); if (!tv) return null;
    var tag = tv[0]; p = tv[1];
    var no = Math.floor(tag / 8), wt = tag & 7;
    if (no === 0) return null;
    var f = { no: no, wt: wt, tagStart: tagStart };
    if (wt === 0) { p = skipVarint(buf, p); if (p < 0) return null; }
    else if (wt === 1) { p += 8; }
    else if (wt === 2) { var lv = readVarint(buf, p); if (!lv) return null; p = lv[1]; f.payStart = p; f.payEnd = p + lv[0]; p += lv[0]; }
    else if (wt === 5) { p += 4; }
    else return null; // groups / invalid
    if (p > n) return null;
    f.end = p;
    fields.push(f);
  }
  return fields;
}
function isMessage(buf) { var f = parse(buf); return !!(f && f.length > 0); }

function writeVarint(n, out) { while (n > 0x7f) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); } out.push(n & 0x7f); }
function emitField(out, no, wt, payload) { // wt=2 only here
  writeVarint(no * 8 + wt, out);
  writeVarint(payload.length, out);
  for (var i = 0; i < payload.length; i++) out.push(payload[i]);
}
function pushRange(out, buf, start, end) { for (var i = start; i < end; i++) out.push(buf[i]); }

// Does THIS message directly hold a leaf (string/bytes) field whose value matches a
// marker? (Only immediate leaves — so we drop the smallest enclosing ad message.)
function directMarker(buf) {
  var fields = parse(buf); if (!fields) return null;
  for (var i = 0; i < fields.length; i++) {
    var f = fields[i];
    if (f.wt === 2) {
      var pay = buf.subarray ? buf.subarray(f.payStart, f.payEnd) : buf.slice(f.payStart, f.payEnd);
      if (!isMessage(pay)) { var hit = hasMarker(pay); if (hit) return hit; }
    }
  }
  return null;
}

// Recursively strip. Returns { bytes:Array, changed:bool }. stats (optional) tallies
// what was dropped, for the debug log.
function process(buf, endpoint, depth, stats) {
  if (depth > 40) return { bytes: null, changed: false };
  var fields = parse(buf);
  if (!fields) return { bytes: null, changed: false }; // not a message; caller keeps raw
  var dropNums = AD_FIELD_NUMBERS[endpoint] || null;
  var out = [], changed = false;
  for (var i = 0; i < fields.length; i++) {
    var f = fields[i];
    if (dropNums && dropNums.indexOf(f.no) !== -1) { changed = true; if (stats) { stats.dropped++; stats.markers["field#" + f.no] = 1; } log("drop field#", f.no, "(" + endpoint + ")"); continue; }
    if (f.wt === 2) {
      var pay = buf.subarray ? buf.subarray(f.payStart, f.payEnd) : buf.slice(f.payStart, f.payEnd);
      if (isMessage(pay)) {
        var hit = directMarker(pay);
        if (hit) { changed = true; if (stats) { stats.dropped++; stats.markers[String.fromCharCode.apply(null, hit)] = 1; } log("drop ad msg", "field#" + f.no, "len=" + pay.length, "marker=" + String.fromCharCode.apply(null, hit)); continue; }
        var r = process(pay, endpoint, depth + 1, stats);
        if (r.bytes && r.changed) { emitField(out, f.no, 2, r.bytes); changed = true; continue; }
      }
    }
    pushRange(out, buf, f.tagStart, f.end); // keep unchanged
  }
  return { bytes: out, changed: changed };
}

var _lastStats = null;
function stripTop(bytes, endpoint) {
  var stats = { dropped: 0, markers: {} };
  _lastStats = stats;
  try {
    var r = process(bytes, endpoint, 0, stats);
    if (r.bytes && r.changed) {
      var out = new Uint8Array(r.bytes.length);
      out.set(r.bytes);
      log("rewrote", endpoint, bytes.length, "->", out.length);
      return out;
    }
  } catch (e) { log("error, passthrough:", e && e.message); }
  return null; // unchanged
}

function endpointOf(url) {
  var m = /\/youtubei\/v1\/([a-z_]+)/i.exec(url || "");
  return m ? m[1] : "player";
}

// ---- Proxy-app entry point ----------------------------------------------------
// Shadowrocket/Surge/Loon: enable binary body (binary-body-mode=1) so $response
// .bodyBytes is a byte buffer. Any issue -> pass through unchanged ($done({})).
if (typeof $response !== "undefined") {
  try {
    var url = (typeof $request !== "undefined" && $request && $request.url) || "";
    var ep = endpointOf(url);
    var raw = $response.bodyBytes;
    if (!raw) { $done({}); }
    else {
      var inBytes = (raw instanceof Uint8Array) ? raw : new Uint8Array(raw);
      var result = stripTop(inBytes, ep);
      try {
        recordDiag({
          t: Date.now(), ep: ep, inLen: inBytes.length,
          outLen: result ? result.length : inBytes.length,
          drop: (_lastStats && _lastStats.dropped) || 0,
          mk: _lastStats ? Object.keys(_lastStats.markers) : [],
          root: rootShape(inBytes)
        });
      } catch (e) {}
      if (result) $done({ bodyBytes: result.buffer });
      else $done({});
    }
  } catch (e) { $done({}); }
}

// Exported for local testing with node (node yt-ad-scrubber.js is a no-op; require it).
if (typeof module !== "undefined") module.exports = { stripTop: stripTop, parse: parse, process: process, endpointOf: endpointOf };
