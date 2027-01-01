# YT Ad Scrubber

**A free, open browser extension that makes YouTube genuinely ad‑free — it *removes* ads, it doesn't just skip them.**

![version](https://img.shields.io/badge/version-1.6.1-blue)
![platform](https://img.shields.io/badge/platform-Chrome%20%7C%20Edge%20(Chromium)-informational)
![manifest](https://img.shields.io/badge/manifest-v3-success)
![status](https://img.shields.io/badge/ads-blocked%2C%20not%20skipped-brightgreen)

YT Ad Scrubber neutralizes YouTube's ad configuration **at arrival** — it strips the
ad descriptors out of the player response *before* the player ever reads them, so in
the common case no ad is ever scheduled. For the rare ad that still reaches the screen
(e.g. server‑injected), a second layer ends it instantly. The result is a clean video,
free quality selection, and a small control panel — no account, no server, no tracking.

<p align="center">
  <img src="docs/img/popup.png" alt="YT Ad Scrubber control panel" width="320">
</p>

> [!IMPORTANT]
> This is a personal / educational project. It is **not affiliated with, endorsed by, or
> connected to YouTube or Google**. Blocking ads may conflict with YouTube's Terms of
> Service; use it on your own responsibility.

---

## Table of contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Installation](#installation)
  - [Desktop (Chrome / Edge)](#desktop-chrome--edge)
  - [Mobile (iOS / Android)](#mobile-ios--android)
- [How it works](#how-it-works)
- [Control panel & debug code](#control-panel--debug-code)
- [Documentation](#documentation)
- [Privacy](#privacy)
- [Known limitations](#known-limitations)
- [Project layout](#project-layout)
- [License](#license)

---

## Features

- **Ads removed, not skipped.** Deletes `adPlacements` / `adSlots` / `playerAds` and
  related fields from the player response, recursively (nested ad pods included), before
  the player reads them.
- **Second‑layer safety net.** If a client‑side video ad still appears, it is ended
  instantly (seek‑to‑end + skip/close), then your real speed and mute state are restored.
- **Host‑level blocklist.** Blocks ad/tracking hosts via `declarativeNetRequest`.
- **Free quality choice.** Defaults every video to the best available resolution (up to
  8K) and respects any manual change you make.
- **Popup control panel.** One click: on/off, quality cap, live block/kill counters, and
  a one‑click **debug code** you can share for diagnosis.
- **Local only.** No account, no remote server, no analytics. Settings live in
  `chrome.storage.local`.

---

## Screenshots

| Control panel | On YouTube |
|---|---|
| <img src="docs/img/popup.png" alt="popup" width="300"> | <img src="docs/img/youtube.png" alt="clean YouTube player" width="420"> |

The popup shows the master toggle, live `blocks` / `kills` counters, and the quality cap.
On a YouTube tab the video plays clean — `window.__ytas` reports `adsSeen: 0`, `adsKilled: 0`
while `blocks` climbs (each re-delivery of the ad config is stripped again).

---

## Installation

### Desktop (Chrome / Edge)

The extension ships unpacked (not on the Web Store yet):

1. Download / clone this repository.
2. Open `chrome://extensions` (or `edge://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the [`extension/`](extension/) folder.
5. Open YouTube — ads are gone. Click the toolbar icon for the control panel.

Details and troubleshooting: **[`extension/README.md`](extension/README.md)**.

### Mobile (iOS / Android)

The desktop extension can't run inside the native YouTube app, so mobile uses a
different approach. Full guide: **[`mobile/ios/README.md`](mobile/ios/README.md)**.

- **iOS — proxy module (stock YouTube app):** our own local Shadowrocket module rewrites
  the InnerTube protobuf to strip ads — install once, open the app, no ads. See
  [`mobile/ios/shadowrocket/`](mobile/ios/shadowrocket/README.md). Includes a copy‑debug
  page at `http://ytas.debug/`.
- **iOS — webapp (no proxy, no cert):** a userscript port of the blocker for Safari
  (Userscripts app) / Orion, or a proxy frontend (Piped / Invidious) as a PWA. See
  [`mobile/ios/webapp/`](mobile/ios/webapp/README.md).
- **iOS — modded app:** uYouPlus via Sideloadly / AltStore / TrollStore.
- **Android:** ReVanced (planned).

---

## How it works

YouTube's player (`base.js`) decides whether and when to show ads entirely from fields in
the **player response** — mainly `adPlacements`, `adSlots`, `playerAds`,
`adBreakHeartbeatParams`. The ad config arrives three ways, and this extension covers all
of them:

1. **Embedded global** — `window.ytInitialPlayerResponse` on a full page load, guarded via
   a race‑proof property setter at `document_start`.
2. **SPA fetches / XHR** — `/youtubei/v1/{player,next,reel,browse}` responses are rewritten
   in flight.
3. **Any parse** — a `JSON.parse` hook catches the payload however it is decoded, including
   ad pods **nested** inside `onResponseReceivedEndpoints` (the session‑restore leak).

Each candidate is deep‑walked (bounded by depth + a node budget) and every ad field is
deleted, then the value is handed back clean. A 250 ms watcher forms the second layer:
if the player enters `ad-showing`/`ad-interrupting`, the ad is seeked to its end, sped up
and muted; skippable ads are clicked; overlays are closed; your pre‑ad speed/mute are
restored afterward.

The `cdp.py` / `yt_adblock.py` tooling in this repo is the research/automation harness that
reverse‑engineers the player over the Chrome DevTools Protocol and verifies the strip.

---

## Control panel & debug code

Click the toolbar icon for a small panel: master toggle, quality cap, and live counters
(`blocks` = ad descriptors stripped, `kills` = on‑screen ads ended). A rising `blocks`
count is normal — YouTube re‑sends the ad config periodically and each delivery is
stripped again; the health check is that **no ad ever reaches the screen**.

The **Debug code** button copies a compact `YTAS1:…` snapshot (playback + ad diagnostics
and a short event log — **no cookies, tokens or account data**) so any issue can be
diagnosed from any browser without a remote‑debugging port.

---

## Documentation

Full docs live in **[`docs/`](docs/README.md)**:

- **[Install & use the extension](extension/README.md)**
- **[Architecture & research notes](docs/architecture.md)** — how YouTube ads work
  (`rGa` / `Feb`, placement kinds), the two‑layer block, the CDP research daemon, the
  PoToken wall, and why the "1080p Premium" bitrate is gated server‑side.
- **[Settings & debug‑code reference](docs/README.md#settings-reference)**
- **[Mobile (iOS / Android)](mobile/ios/README.md)**

---

## Privacy

- No account, no login, no remote server, no analytics.
- Settings are stored locally in `chrome.storage.local`.
- The debug code contains only playback/ad diagnostics; it redacts playlist IDs and
  carries no cookies, tokens, or personal data.

---

## Known limitations

- **Server‑stitched ads (SSAP / SSDAI)** are muxed into the video stream itself and cannot
  be cleanly stripped client‑side; the second layer still minimizes them, and they are
  reported as such in the log.
- **"1080p Premium" enhanced bitrate is gated server‑side.** It is a separate media stream
  that Google only serves to accounts with a Premium entitlement — verified absent from the
  manifest for non‑Premium accounts (the menu entry shows as `playable: false`). No client
  can conjure those bytes; a Premium subscription is the only way, and the extension already
  selects the enhanced format when you are entitled.

---

## Project layout

```
extension/            MV3 browser extension (the product)
  scrub.js              ad‑descriptor strip + on‑screen ad killer (MAIN world)
  quality.js            best‑quality selector, respects manual changes
  config-bridge.js      mirrors settings into the page (ISOLATED world)
  background.js         service worker: defaults + injection
  rules.json            declarativeNetRequest ad/tracking host blocklist
  popup.html/.js        control panel + debug code
mobile/ios/           iOS guides (proxy module, webapp userscript, modded app)
cdp.py, yt_adblock.py research/automation harness (CDP) used to verify the strip
```

---

## License

No license has been chosen yet, so default copyright applies (all rights reserved). If you
intend this to be open source, add a `LICENSE` file — GPLv3 (as used by uBlock Origin) or
MIT are common choices.
