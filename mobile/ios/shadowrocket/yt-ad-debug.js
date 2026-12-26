/*
 * YT Ad Scrubber — iOS debug page. Served by Shadowrocket at http://ytas.debug/
 * (and http://ytas.debug/clear to reset). Shows the rolling diagnostics that
 * yt-ad-scrubber.js wrote to the proxy app's persistent store, plus a one-line
 * "debug code" with a Copy button so you can send it over.
 *
 * Privacy: the stored data is only sizes, protobuf field shapes (field#:wiretype)
 * and which ad markers matched. No URLs, cookies, tokens or account data.
 *
 * Install: add this as an http-request script on ^http://ytas\.debug/ (see
 * yt-ad-scrubber.module). Then open http://ytas.debug/ in Safari.
 */

function storeRead(k) { try { if (typeof $persistentStore !== "undefined") return $persistentStore.read(k); if (typeof $prefs !== "undefined") return $prefs.valueForKey(k); } catch (e) {} return null; }
function storeWrite(v, k) { try { if (typeof $persistentStore !== "undefined") return $persistentStore.write(v, k); if (typeof $prefs !== "undefined") return $prefs.setValueForKey(v, k); } catch (e) {} return false; }

var KEY = "ytas_diag";

// UTF-8 + base64 (no btoa dependency), so the code pastes cleanly into chat.
function utf8(str) {
  var out = [];
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) { out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f)); }
    else { out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)); }
  }
  return out;
}
function b64(bytes) {
  var T = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", out = "";
  for (var i = 0; i < bytes.length; i += 3) {
    var b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0, b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += T[b0 >> 2] + T[((b0 & 3) << 4) | (b1 >> 4)];
    out += (i + 1 < bytes.length) ? T[((b1 & 15) << 2) | (b2 >> 6)] : "=";
    out += (i + 2 < bytes.length) ? T[b2 & 63] : "=";
  }
  return out;
}
function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

function respond(inner) {
  var html = "<!doctype html><html lang='vi'><head><meta charset='utf-8'>" +
    "<meta name='viewport' content='width=device-width,initial-scale=1'>" +
    "<title>YT Ad Scrubber — debug</title><style>" +
    "body{font:15px -apple-system,system-ui,sans-serif;margin:0;background:#0f1220;color:#e8eaf2;padding:16px}" +
    "h1{font-size:18px;margin:4px 0 2px}.sub{color:#9aa0b4;font-size:12px;margin-bottom:14px}" +
    "textarea{width:100%;height:92px;box-sizing:border-box;background:#1b2036;color:#cdd3ea;border:1px solid #2c3560;border-radius:10px;padding:10px;font:12px ui-monospace,Menlo,monospace}" +
    "button,a.btn{display:inline-block;margin:8px 8px 0 0;padding:10px 16px;border:0;border-radius:10px;background:#3b6ef5;color:#fff;font-size:15px;text-decoration:none}" +
    "a.btn.sec{background:#2c3560}table{width:100%;border-collapse:collapse;margin-top:14px;font-size:12px}" +
    "th,td{border-bottom:1px solid #232a48;padding:6px 4px;text-align:left;vertical-align:top}" +
    "th{color:#9aa0b4;font-weight:600}.drop{color:#5fe08a}.leak{color:#ffb454}code{color:#aeb6d8}" +
    "</style></head><body>" + inner + "</body></html>";
  $done({ response: { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" }, body: html } });
}

var url = (typeof $request !== "undefined" && $request && $request.url) || "";

if (/\/clear/.test(url)) {
  storeWrite("[]", KEY);
  respond("<h1>Đã xoá log</h1><p class='sub'>Bộ đệm chẩn đoán đã được xoá.</p><a class='btn' href='http://ytas.debug/'>← Quay lại</a>");
} else {
  var raw = storeRead(KEY) || "[]";
  var arr = []; try { arr = JSON.parse(raw) || []; } catch (e) { arr = []; }

  var totResp = arr.length, totDrop = 0, leaks = 0;
  for (var i = 0; i < arr.length; i++) {
    totDrop += (arr[i].drop || 0);
    // "leak suspicion": a player/next response where nothing was dropped
    if ((arr[i].ep === "player" || arr[i].ep === "next") && !(arr[i].drop > 0)) leaks++;
  }

  var payload = { fmt: "ytas-ios-1", t: Date.now(), n: totResp, drop: totDrop, entries: arr };
  var code = "YTASIOS1:" + b64(utf8(JSON.stringify(payload)));

  var rows = "";
  for (var j = arr.length - 1; j >= 0; j--) {
    var e = arr[j];
    var when = new Date(e.t || 0).toTimeString().slice(0, 8);
    var dropCls = (e.drop > 0) ? "drop" : ((e.ep === "player" || e.ep === "next") ? "leak" : "");
    rows += "<tr><td>" + esc(when) + "</td><td>" + esc(e.ep) + "</td><td>" + esc(e.inLen) + "→" + esc(e.outLen) +
      "</td><td class='" + dropCls + "'>" + esc(e.drop || 0) + "</td><td><code>" + esc((e.mk || []).join(" ")) +
      "</code></td><td><code>" + esc(e.root || "") + "</code></td></tr>";
  }
  if (!rows) rows = "<tr><td colspan='6' class='sub'>Chưa có dữ liệu — mở app YouTube, phát 1–2 video rồi tải lại trang này.</td></tr>";

  var inner =
    "<h1>YT Ad Scrubber — debug (iOS)</h1>" +
    "<div class='sub'>" + totResp + " response · gỡ " + totDrop + " message ads · nghi lọt: " + leaks +
    " &nbsp;|&nbsp; chỉ chứa kích thước + cấu trúc field, KHÔNG có URL/cookie/token.</div>" +
    "<textarea id='code' readonly>" + esc(code) + "</textarea>" +
    "<button onclick=\"var t=document.getElementById('code');t.select();t.setSelectionRange(0,99999);var ok=false;try{ok=document.execCommand('copy');}catch(e){}if(navigator.clipboard){navigator.clipboard.writeText(t.value).then(function(){this.textContent='✓ Đã copy';}.bind(this));}this.textContent=ok?'✓ Đã copy':'Bôi đen rồi copy';\">Copy mã debug</button>" +
    "<a class='btn sec' href='http://ytas.debug/'>Tải lại</a>" +
    "<a class='btn sec' href='http://ytas.debug/clear'>Xoá log</a>" +
    "<table><tr><th>Giờ</th><th>Endpoint</th><th>Bytes</th><th>Gỡ</th><th>Marker</th><th>Field gốc (no:wt)</th></tr>" +
    rows + "</table>" +
    "<p class='sub'>Gửi mình nội dung ô “mã debug” ở trên. Cột “Field gốc” giúp mình chốt đúng field ads để gỡ sạch.</p>";
  respond(inner);
}
