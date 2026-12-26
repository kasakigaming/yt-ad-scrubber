# ytb-premium — YouTube ad analysis & blocker

Reverse-engineers how YouTube serves ads and blocks them by neutralizing the
ad config **at arrival** (before the player reads it), driven over the Chrome
DevTools Protocol (CDP). Verified on Microsoft Edge (Chromium) 159, player
`base.js` version `32ecd6ef`.

## How YouTube ads work (desktop web)

The player (`base.js`) decides everything from fields in the *player response*:

- `adPlacements`, `adSlots`, `playerAds` — the ad schedule/renderers.
- `adThrottled`, `ssdaiAdsConfig` — throttle flag / server-stitched ad config.

Key functions (de-minified):

- **`rGa(playerResponse)`** — pre-roll gatekeeper. Returns `true` only if an
  `adPlacementRenderer` has kind `AD_PLACEMENT_KIND_START`, or an adSlot has
  trigger `SLOT_TRIGGER_EVENT_BEFORE_CONTENT`.
- **`Feb(a, b)`** — builds ad slots from `a.adSlots` / `a.playerAds`. Returns
  empty (no ads) when `adThrottled` is set, or both arrays are empty.

So **empty `adPlacements`/`adSlots`/`playerAds` ⇒ no ad pipeline runs** — the
same state a Premium account receives.

Placement kinds seen in code: `AD_PLACEMENT_KIND_START` (pre-roll), `_END`
(post-roll), `_MILLISECONDS` / `_CUE_POINT_TRIGGERED` (mid-roll), `_PAUSE`
(pause ad), `_SELF_START`, `_PREFETCH_TRIGGERED`.

### Where the ad config arrives

- **Full page load:** embedded directly in the watch-page HTML as
  `window.ytInitialPlayerResponse` (there is **no** separate `/youtubei/v1/player`
  XHR on first load).
- **SPA navigation (clicking another video):** fetched via
  `POST /youtubei/v1/player`.

A blocker must handle **both** paths.

## The block

`yt_adblock.py` installs, via CDP:

1. `Page.addScriptToEvaluateOnNewDocument` — a document-start script that
   - defines a setter on `window.ytInitialPlayerResponse` that strips the ad
     fields the moment the embedded value is assigned, and
   - wraps `fetch()` so `/youtubei/v1/player` responses are scrubbed before the
     player reads them.
2. `Network.setBlockedURLs` — hard-blocks ad/tracking hosts (pagead,
   doubleclick, googlesyndication, ptracking, stats/ads, …).

### Verified (not logged in)

| Video | Before | After |
|-------|--------|-------|
| `dQw4w9WgXcQ` | `adPlacements: 1` (pre-roll) | `0 / 0 / 0` |
| `9bZkp7q19f0` | `adPlacements: 2, playerAds: 1` | `0 / 0 / 0`, `playability: OK` |

### Important: must stay running

`addScriptToEvaluateOnNewDocument` and `setBlockedURLs` are **removed when the
CDP client disconnects**. The Python process must keep running (it drains CDP
events to stay alive). Closing it ⇒ ads return on the next navigation.

### Not covered

**SSAP / SSDAI** — server-stitched ads muxed into the `googlevideo.com` media
stream via `serverAbrStreamingUrl`. Field-stripping and host-blocking do **not**
remove those; that would require stream-level handling.

## Usage

```powershell
# one shot: launch a clean (logged-out) Edge + start the blocker
powershell -ExecutionPolicy Bypass -File run_adblock.ps1

# or against an Edge you already started with --remote-debugging-port=9333:
#   get a page ws from http://127.0.0.1:9333/json
python -I yt_adblock.py "ws://127.0.0.1:9333/devtools/page/<ID>" --verify "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
```

Launch Edge manually with a dedicated profile (required for the debug port):

```
msedge.exe --remote-debugging-port=9333 --user-data-dir="%TEMP%\edge-clean" --no-first-run
```

## Files

- `extension/` — **MV3 browser extension** (the production form; load unpacked in
  Edge/Chrome, works on your normal logged-in profile, re-applies on every F5).
  See `extension/README.md`.
- `cdp.py` — minimal stdlib CDP websocket client (no third-party deps).
- `yt_adblock.py` — the ad-field scrubber + host blocklist daemon (analysis/demo
  path; needs the debug port and must stay running).
- `run_adblock.ps1` — launches a clean Edge and wires the daemon to it.

## Roadmap — YouTube Android app

Same server-driven model, different transport. Planned once the desktop path is
confirmed OK:

1. Spin up an Android emulator (AVD / `emulator`), install the YouTube app.
2. The app uses the same InnerTube `/youtubei/v1/player` endpoint over HTTPS,
   carrying the same `adPlacements`/`adSlots`/`playerAds`. Inspect with REA
   (`inspect_adb_*`, `list_adb_packages`, `read_adb_logcat`) + a man-in-the-middle
   proxy (mitmproxy) with a user-installed CA to see/alter the response.
3. Blocking options to evaluate: response rewrite at the proxy (strip the same
   fields) vs. host blocklist. Note newer app builds pin certs / use SSAP, so a
   proxy rewrite may need more work and won't touch stream-stitched ads.
4. Verify on the emulator: play an ad-heavy video, confirm no pre/mid-roll.

## Findings: the PoToken wall (custom player)

`clean_player.js` (client-spoof + MSE custom player, to be SSAP-proof) was taken
end to end and every layer works EXCEPT full streaming:

- IOS InnerTube client returns an ad-free response with direct, non-throttled
  URLs (`adPlacements/adSlots/playerAds = 0`, `n`-param absent). ✅
- CORS fetch of a segment from the youtube.com origin works. ✅
- MSE (2 SourceBuffers) + `sidx` segment-index parsing + initial buffering +
  decode all work. ✅
- **Deep byte ranges return HTTP 403.** The media URL is signed (`sig`/`lsig`)
  but has **no `pot`** (Proof-of-Origin Token). YouTube serves only the opening
  chunk without a valid PoToken and 403s the rest — its anti-bot/anti-adblock
  gate. ANDROID_VR now returns "Sign in to confirm you're not a bot".
- The WEB session's PoToken is **not** reusable: it is not in any URL; it rides
  inside the SABR POST body (protobuf, minted by BotGuard) and is bound to the
  WEB client + visitorData, so it does not validate iOS-client URLs.

**Consequence:** the direct-URL custom player cannot stream whole videos without
minting a valid PoToken (running YouTube's BotGuard attestation in-page). That is
a large, very fragile sub-project. It does NOT block the shipping extension:
`scrub.js` strips the ad descriptor and lets YouTube's own player play its SABR
content stream (PoToken handled by YouTube) — smooth, seamless, ad-free for
today's client-side ads. **The extension is the shipping artifact;
`clean_player.js` is research, blocked on PoToken.**

## iOS devices

A desktop-style extension does not help the native YouTube **app** on iOS (nor on
Android). Realistic iOS options: YouTube Premium; sideloaded patched clients
(uYouPlus / YTLitePlus via AltStore/Sideloadly); or a Safari content blocker for
youtube.com **in Safari only**. (Note: the "IOS client" used above is just an API
identity in requests — unrelated to running on an iPhone.)
