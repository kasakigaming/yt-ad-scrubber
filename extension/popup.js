// popup.js — control panel for the YT Ad Scrubber.
// Reads/writes settings in chrome.storage.local (mirrored to the page by
// config-bridge.js) and pulls live stats from the active YouTube tab.

const KEY = "__ytas_cfg";
const DEF = { enabled: true, forceQuality: true, cap: null };

const $ = (id) => document.getElementById(id);
function manifestVer() {
  try { const m = chrome.runtime.getManifest(); return "v" + (m.version_name || m.version); } catch (e) { return "v1.6.1-beta"; }
}
function setVer() {
  const v = manifestVer();
  els.ver.textContent = v;
  els.ver.classList.toggle("beta", /beta/i.test(v));
}
const els = {
  disc: $("disc"), shieldPath: $("shieldPath"), status: $("status"), sub: $("sub"),
  ver: $("ver"), toggle: $("toggle"), nBlocked: $("nBlocked"), nKilled: $("nKilled"),
  quality: $("quality"), qnow: $("qnow"), reload: $("reload"), hint: $("hint"),
  dbgBtn: $("dbgBtn"), dbgOut: $("dbgOut"), dbgNote: $("dbgNote")
};

function getCfg() {
  return new Promise((res) => {
    try { chrome.storage.local.get(KEY, (r) => res(Object.assign({}, DEF, (r && r[KEY]) || {}))); }
    catch (e) { res(Object.assign({}, DEF)); }
  });
}
function setCfg(cfg) {
  return new Promise((res) => {
    try { chrome.storage.local.set({ [KEY]: cfg }, () => res()); } catch (e) { res(); }
  });
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}
function isYT(url) { return !!url && /:\/\/([^/]*\.)?youtube(-nocookie)?\.com\//.test(url); }

async function readLive(tabId) {
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId }, world: "MAIN",
      func: () => ({ ytas: window.__ytas || null, ythd: window.__ythd || null })
    });
    return r && r.result;
  } catch (e) { return null; }
}

// Map the dropdown value <-> {forceQuality, cap}
function valFromCfg(cfg) {
  if (cfg.forceQuality === false) return "auto";
  if (!cfg.cap) return "max";
  return cfg.cap; // highres | hd2160 | hd1440 | hd1080
}
function cfgFromVal(cfg, v) {
  const n = Object.assign({}, cfg);
  if (v === "auto") { n.forceQuality = false; }
  else if (v === "max") { n.forceQuality = true; n.cap = null; }
  else { n.forceQuality = true; n.cap = v; }
  return n;
}

function paint(cfg) {
  const on = cfg.enabled !== false;
  els.status.textContent = on ? "Đang bảo vệ" : "Đã tắt";
  els.status.className = "status " + (on ? "on" : "off");
  els.sub.textContent = on ? "Chặn quảng cáo YouTube • 2 lớp" : "Quảng cáo không bị chặn";
  els.disc.className = "disc" + (on ? "" : " off");
  els.shieldPath.setAttribute("fill", on ? "#2563eb" : "#94a3b8");
  els.toggle.textContent = on ? "Tắt bảo vệ" : "Bật bảo vệ";
  els.toggle.className = "btn" + (on ? "" : " off");
  els.quality.value = valFromCfg(cfg);
}

async function pushToTab(cfg) {
  const tab = await activeTab();
  if (tab && isYT(tab.url)) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id }, world: "MAIN", args: [cfg],
        func: (c) => {
          try { localStorage.setItem("__ytas_cfg", JSON.stringify(c)); } catch (e) {}
          try { if (window.__ytForceApply) window.__ytForceApply(); } catch (e) {}
        }
      });
    } catch (e) {}
  }
}

async function refreshStats() {
  const tab = await activeTab();
  if (!tab || !isYT(tab.url)) {
    els.nBlocked.textContent = "—"; els.nKilled.textContent = "—";
    els.qnow.textContent = ""; els.hint.style.display = "block";
    setVer();
    return;
  }
  els.hint.style.display = "none";
  setVer();
  const live = await readLive(tab.id);
  if (live && live.ytas) {
    els.nBlocked.textContent = live.ytas.blocks != null ? live.ytas.blocks : 0;
    els.nKilled.textContent = live.ytas.adsKilled != null ? live.ytas.adsKilled : 0;
  } else {
    els.nBlocked.textContent = "0"; els.nKilled.textContent = "0";
  }
  if (live && live.ythd) {
    const q = live.ythd.applied || "—";
    const prem = live.ythd.premiumSeen ? " • Premium có sẵn" : "";
    els.qnow.textContent = "Đang phát: " + q + prem;
  } else els.qnow.textContent = "";
}

// Encode a snapshot to a compact, copy-pasteable debug code.
function encodeCode(obj) {
  const json = JSON.stringify(obj);
  // UTF-8 safe base64
  const b64 = btoa(unescape(encodeURIComponent(json)));
  return "YTAS1:" + b64;
}

async function makeDebugCode() {
  const tab = await activeTab();
  if (!tab || !isYT(tab.url)) {
    els.dbgNote.className = "dbgNote";
    els.dbgNote.textContent = "Hãy mở một tab youtube.com đang phát video rồi thử lại.";
    return;
  }
  let snap = null;
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, world: "MAIN",
      func: () => (window.__ytasDump ? window.__ytasDump() : { err: "scripts chưa nạp — tải lại trang" })
    });
    snap = r && r.result;
  } catch (e) { snap = { err: String(e && e.message || e) }; }

  const code = encodeCode(snap || { err: "no data" });
  els.dbgOut.style.display = "block";
  els.dbgOut.value = code;
  els.dbgOut.select();
  let copied = false;
  try { await navigator.clipboard.writeText(code); copied = true; }
  catch (e) { try { copied = document.execCommand("copy"); } catch (e2) {} }
  els.dbgNote.className = "dbgNote" + (copied ? " ok" : "");
  els.dbgNote.textContent = copied
    ? "✓ Đã copy. Dán (Ctrl+V) gửi cho Claude. Chỉ chứa dữ liệu chẩn đoán, không có cookie/tài khoản."
    : "Chọn hết trong ô trên và Ctrl+C để copy, rồi gửi cho Claude.";
}

async function init() {
  let cfg = await getCfg();
  paint(cfg);
  await refreshStats();

  els.toggle.addEventListener("click", async () => {
    cfg = await getCfg();
    cfg.enabled = cfg.enabled === false ? true : false;
    await setCfg(cfg);
    await pushToTab(cfg);
    paint(cfg);
  });

  els.quality.addEventListener("change", async () => {
    cfg = await getCfg();
    cfg = cfgFromVal(cfg, els.quality.value);
    await setCfg(cfg);
    await pushToTab(cfg);
    paint(cfg);
    setTimeout(refreshStats, 400);
  });

  els.reload.addEventListener("click", async () => {
    const tab = await activeTab();
    if (tab && isYT(tab.url)) chrome.tabs.reload(tab.id);
  });

  els.dbgBtn.addEventListener("click", makeDebugCode);

  setInterval(refreshStats, 1200);
}

document.addEventListener("DOMContentLoaded", init);
