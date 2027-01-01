# Architecture & research notes

How YouTube serves ads on desktop web, and how YT Ad Scrubber neutralizes them **at
arrival** — before the player ever reads the ad config. Verified on Microsoft Edge
(Chromium) 159, player `base.js` version `32ecd6ef`.

## How YouTube ads work (desktop web)

The player (`base.js`) decides everything from fields in the **player response**:

- `adPlacements`, `adSlots`, `playerAds` — the ad schedule / renderers.
- `adThrottled`, `ssdaiAdsConfig` — throttle flag / server-stitched ad config.
- `adBreakHeartbeatParams` — mid-roll heartbeat params.

Key functions (de-minified):

- **`rGa(playerResponse)`** — pre-roll gatekeeper. Returns `true` only if an
  `adPlacementRenderer` has kind `AD_PLACEMENT_KIND_START`, or an adSlot has trigger
  `SLOT_TRIGGER_EVENT_BEFORE_CONTENT`.
- **`Feb(a, b)`** — builds ad slots from `a.adSlots` / `a.playerAds`. Returns empty
  (no ads) when `adThrottled` is set, or both arrays are empty.

So **empty `adPlacements` / `adSlots` / `playerAds` ⇒ no ad pipeline runs** — the same
state a Premium account receives.

Placement kinds seen in code: `AD_PLACEMENT_KIND_START` (pre-roll), `_END` (post-roll),
`_MILLISECONDS` / `_CUE_POINT_TRIGGERED` (mid-roll), `_PAUSE` (pause ad), `_SELF_START`,
`_PREFETCH_TRIGGERED`.

### Where the ad config arrives

1. **Full page load** — embedded directly in the watch-page HTML as
   `window.ytInitialPlayerResponse` (there is **no** separate `/youtubei/v1/player` XHR
   on first load).
2. **SPA navigation** (clicking another video) — fetched via `POST /youtubei/v1/player`
   (and `/next`, `/reel`, `/browse`).
3. **Nested** — ad pods can sit *inside* `onResponseReceivedEndpoints[].…playerResponse`
   (playlist-radio autoplay / session-restore after a browser restart), which bypasses
   top-level-only stripping.

A blocker must handle **all** of these.

## The block (extension)

[`extension/scrub.js`](../extension/scrub.js) runs in the page's MAIN world at
`document_start` and applies two layers:

1. **Strip ad descriptors.** Three entry points converge on one recursive `deepWalk`
   (bounded by depth 12 + a 40k-node budget) that deletes every ad field wherever it
   appears:
   - a race-proof setter on `window.ytInitialPlayerResponse` / `ytInitialData`,
   - `fetch()` + `XMLHttpRequest` wrappers for the InnerTube endpoints,
   - a `JSON.parse` hook that catches the payload however it is decoded (this is what
     reaches the **nested** pods).
   It also re-scrubs the live response on `pageshow` (bfcache) and `visibilitychange`.
2. **Kill any on-screen ad.** A 250 ms watcher detects `ad-showing` / `ad-interrupting`,
   seeks the ad to its end (or far ahead for Infinity/NaN-duration ads), speeds it up and
   mutes it, clicks skip buttons and closes overlays — then restores your pre-ad speed
   and mute state.

[`extension/rules.json`](../extension/rules.json) adds a `declarativeNetRequest` host
blocklist (doubleclick, googlesyndication, googleadservices, pagead, ptracking,
stats/ads, get_midroll_info).

## The block (CDP research daemon)

[`yt_adblock.py`](../yt_adblock.py) is the analysis/automation form. It installs, via the
Chrome DevTools Protocol:

1. `Page.addScriptToEvaluateOnNewDocument` — a document-start script that strips the ad
   fields on assignment and wraps `fetch()` for `/youtubei/v1/player`.
2. `Network.setBlockedURLs` — hard-blocks ad/tracking hosts.

> **Must stay running:** `addScriptToEvaluateOnNewDocument` and `setBlockedURLs` are
> removed when the CDP client disconnects, so the Python process has to keep running. This
> is why the **extension** — not the daemon — is the shipping artifact.

### Verified (not logged in)

| Video | Before | After |
|-------|--------|-------|
| `dQw4w9WgXcQ` | `adPlacements: 1` (pre-roll) | `0 / 0 / 0` |
| `9bZkp7q19f0` | `adPlacements: 2, playerAds: 1` | `0 / 0 / 0`, `playability: OK` |

## Not covered: server-stitched ads (SSAP / SSDAI)

Server-stitched ads are muxed into the `googlevideo.com` media stream itself via
`serverAbrStreamingUrl`. Field-stripping and host-blocking do **not** remove those; that
would require stream-level handling. The on-screen killer still minimizes them, and they
are reported as such in the log.

## The PoToken wall (why a custom player is not the answer)

[`extension/clean_player.js`](../extension/clean_player.js) (client-spoof + MSE custom
player, intended to be SSAP-proof) works at every layer **except** full streaming:

- The IOS InnerTube client returns an ad-free response with direct, non-throttled URLs. ✅
- CORS fetch of a segment from the youtube.com origin works; MSE + `sidx` parsing +
  buffering + decode all work. ✅
- **Deep byte ranges return HTTP 403.** The media URL is signed but has **no `pot`**
  (Proof-of-Origin Token). YouTube serves only the opening chunk and 403s the rest — its
  anti-bot / anti-adblock gate.
- The WEB session's PoToken is not reusable (it rides inside the SABR POST body, minted by
  BotGuard, bound to the WEB client + visitorData).

**Consequence:** a direct-URL custom player cannot stream whole videos without minting a
valid PoToken in-page — a large, fragile sub-project. It is **not** needed: `scrub.js`
strips the ad descriptor and lets YouTube's own player play its SABR content stream
(PoToken handled by YouTube) — smooth, seamless, ad-free for client-side ads.

## The "1080p Premium" bitrate is gated server-side

The enhanced-bitrate "1080p Premium" format is a **separate media stream** that Google
serves only to accounts with a Premium entitlement. Verified over CDP on a non-Premium
session (video `CsdkIwLK-L8`): the top 1080p stream is itag **303 @ ~1.19 Mbps**, there is
**no** premium itag (e.g. 616) in `adaptiveFormats`, and the menu entry shows as
`playable: false` with `formatId: null`. Forcing the flag to `true` just falls back to
normal 1080p — there are no premium bytes to select. A Premium subscription is the only
way; [`extension/quality.js`](../extension/quality.js) already selects the enhanced format
when you are entitled.

## Roadmap — native apps

- **Android:** same InnerTube model over HTTPS. Evaluate ReVanced (patch the app) or a
  proxy response-rewrite. Newer builds pin certs / use SSAP.
- **iOS:** the stock app speaks InnerTube **protobuf**. See
  [`mobile/ios/`](../mobile/ios/README.md) for the proxy module, webapp userscript, and
  modded-app paths.
