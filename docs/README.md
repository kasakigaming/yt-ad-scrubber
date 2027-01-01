# Documentation

Docs hub for **YT Ad Scrubber**. Start at the [project README](../README.md).

## Guides
- **[Install & use the extension](../extension/README.md)** — load unpacked, the popup,
  logs, debug code.
- **[Architecture & research notes](architecture.md)** — how YouTube ads work, the
  two-layer block, the CDP research daemon, the PoToken wall, the gated Premium bitrate.
- **[Mobile (iOS / Android)](../mobile/ios/README.md)** — proxy module, webapp userscript,
  modded app.

## Settings reference

Settings live in `chrome.storage.local` under `__ytas_cfg` and are mirrored to the page by
`config-bridge.js`.

| Key | Values | Default | Meaning |
|-----|--------|---------|---------|
| `enabled` | `true` / `false` | `true` | Master on/off for both block layers. |
| `forceQuality` | `true` / `false` | `false` | If true, re-assert the chosen quality; otherwise default to the best available and respect manual changes. |
| `cap` | `null`, `hd2160`, `hd1440`, `hd1080`, `hd720`, `auto` | `null` | Upper quality bound (`null` = up to 8K). |

All three are exposed in the popup (toggle + quality dropdown).

## Debug code format

The popup's **debug code** button copies a string `YTAS1:<base64(UTF-8 JSON)>`. Decode:

```bash
python -c "import base64,json,sys;print(json.dumps(json.loads(base64.b64decode(sys.argv[1][6:])),indent=1,ensure_ascii=False))" YTAS1:...
```

The JSON contains: extension stats (`ytas`: `blocks`, `adsSeen`, `adsKilled`), quality
state (`ythd`), current config (`cfg`), a player snapshot (`videoId`, `curQ`, quality
levels + `qdata`, whether an ad is showing, ad fields still present), and the last ~90 log
events. It carries **no cookies, tokens, or account data**; the URL has `list=` redacted.

`blocks` rising over time is expected — YouTube re-delivers the ad config periodically and
each delivery is stripped again. The health signal is `adsSeen` / `adsKilled` staying at
`0` and `playerResponseAdFields` being empty.

## iOS debug (proxy module)

The Shadowrocket module ships a debug page at `http://ytas.debug/` that shows what the
stripper did (per-response endpoint, bytes, ad messages dropped, markers, protobuf field
shape) and copies a `YTASIOS1:<base64>` code. See
[`mobile/ios/shadowrocket/README.md`](../mobile/ios/shadowrocket/README.md).
