# YT Ad Scrubber — MV3 extension

Removes YouTube **video ads** by stripping `adPlacements` / `adSlots` /
`playerAds` from the player response the moment it arrives (before the player
reads it), and blocks ad/tracking hosts. Works whether you are logged in or not,
and re-applies automatically on every F5 / navigation (that is how content
scripts work — no retry logic needed).

## Why it needs MAIN world

`window.ytInitialPlayerResponse` lives in the page's own (MAIN) JS world. A
normal content script runs in an isolated world and cannot touch it, so
`scrub.js` is declared with `"world": "MAIN"` + `"run_at": "document_start"` so
it installs its setter **before** YouTube's inline script assigns that global.
(Requires Chromium/Edge 111+. Edge 159 is fine.)

## Install (unpacked)

**Edge:**
1. Open `edge://extensions`
2. Turn on **Developer mode** (toggle, bottom-left)
3. **Load unpacked** → select this `extension` folder
4. Open any YouTube video. (Pin it / reload once if a tab was already open.)

**Chrome:** same steps at `chrome://extensions`.

## Control panel (popup)

Click the toolbar icon for a panel (`popup.html`) that shows live status and lets
you change settings without the console:

- **Bật/Tắt bảo vệ** — master on/off for ad-blocking (persisted).
- **Live stats** — "Đã chặn (field)" = `__ytas.blocks`, "Ad đã diệt" = `__ytas.adsKilled`.
- **Chất lượng** — Cao nhất (no cap, 4K/8K selectable) / 8K / 4K / 1440p / 1080p /
  Tự động (leave YouTube on Auto). Applies immediately to the open tab.
- **Tải lại trang** — reload the active YouTube tab.

Settings persist in `chrome.storage.local` (`__ytas_cfg`) and are mirrored to the
page's `localStorage` by `config-bridge.js` so the MAIN-world scripts read them
synchronously. Default: `{enabled:true, forceQuality:true, cap:null}` — i.e.
always protecting, best quality, on every tab, no manual reload needed.

### Debug code (works in any browser — no CDP port)

An extension **cannot** open the browser's remote-debugging port (that is a
browser launch flag, blocked for security). Instead, the popup's **🐞 Tạo mã
debug** button exports a snapshot you can copy and send for diagnosis from a
normal (non-debug) browser:

- `scrub.js` keeps a rolling event log in `window.__ytasLog` (block / ad-on-screen
  / kill / quality events) and exposes `window.__ytasDump()`.
- The popup runs `__ytasDump()` in the page (MAIN world), JSON-encodes it UTF-8
  safe, and prefixes `YTAS1:` → one copy-pasteable code (~2–3 KB).
- Decode with: `python -c "import base64,json,sys;print(json.dumps(json.loads(base64.b64decode(sys.argv[1][6:])),indent=1,ensure_ascii=False))" YTAS1:...`

The snapshot contains only playback/ad diagnostics (version, stats, config,
quality levels, the event log, URL path with the `list=` value redacted) — **no
cookies, tokens or account data are read.**

## Verify it is active (and read the logs)

Open the page console (F12) on a youtube.com tab. v1.3 logs what it does:

- `[YT-Ad-Scrubber] v1.3 active (MAIN world)...` — the scrubber injected.
- `[YT-Ad-Scrubber] ✓ blocked ads [embedded|fetch player|xhr]: {...}` — an ad
  descriptor was found and stripped (with counts). **Layer 1.**
- `[YT-Ad-Scrubber] ⚠ AD ON SCREEN ...` — an ad still reached the screen. **Layer 2**
  then takes over and auto-dismisses it:
- `[YT-Ad-Scrubber] ✂ killed ad (seek-end+skip+close)` — the on-screen ad was
  ended instantly (jumped to its end, skip button clicked, overlay closed). The
  real video is a separate stream, so it still plays in full from 0.

Stats live at `window.__ytas` (`{ version, blocks, adsSeen, adsKilled, last, lastKill }`).
Force-quality stats live at `window.__ythd` (`{ cap, applied, premiumSeen, userPick, ... }`).

If you still see ads: at `edge://extensions` click **Reload** on this extension,
then hard-reload the YouTube tab (Ctrl+Shift+R) — a tab opened *before* the
extension loaded is not covered until it reloads (the service worker now also
auto-injects into already-open tabs on install/update).

Verified: logged-in account served `adPlacements:2, playerAds:1`; with the
extension the player response is `0 / 0 / 0` on full load and SPA navigation.

## Force best quality (up to 1080p / "1080p Premium")

`quality.js` forces the highest available quality on every video load and SPA
navigation, re-applying if the player reverts to Auto. Default cap is **1080p**
(`CAP = "hd1080"` in `quality.js`; set to `"highres"` to allow 1440p/4K).

- Verified: on a 1080p video the player is pinned to `hd1080`
  (`window.__ythd` → `{ cap, applied, lastVideo }`, console tag `[YT-ForceHD]`).
- **"1080p Premium"** (higher-bitrate 1080p) is a YouTube **Premium** feature,
  served only to entitled accounts. When the account is Premium, forcing 1080p
  picks that enhanced-bitrate variant automatically; on a free account only
  regular 1080p is available (we can't conjure a format the server won't send).

## Files
- `manifest.json` — MV3; MAIN-world content scripts + static DNR ruleset + SW.
- `scrub.js` — the ad-field scrubber (embedded global + `/youtubei/v1/player` fetch + XHR), with logging.
- `quality.js` — forces best playback quality (cap 1080p).
- `background.js` — service worker; injects the MAIN-world scripts into already-open tabs on install/update.
- `rules.json` — `declarativeNetRequest` rules blocking ad/tracking hosts.

## Notes / limits
- **Anti-adblock nag:** because we make the player see *no ads* (rather than
  blocking ad requests), the "ad blocker detected" nag is normally not triggered.
  The host blocklist is secondary (tracking/display); if a nag ever appears it
  would come from that, not the scrubber.
- **SSAP / SSDAI** server-stitched ads (muxed into the `googlevideo.com` stream
  via `serverAbrStreamingUrl`) are **not** removed by this approach.
- **In-feed / homepage ads** are not stripped yet (only in-video ads). Can be
  added by also scrubbing `/youtubei/v1/next` and `/browse` responses.
- Package for the store with `manifest.json` zipped at the archive root; add
  128/48/16px icons under an `icons` key before publishing.
