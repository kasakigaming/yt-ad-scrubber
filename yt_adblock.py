#!/usr/bin/env python3
"""Persistent YouTube (desktop web) ad blocker over CDP.

Neutralizes the ad config the server sends *on arrival*, before the player
reads it, and hard-blocks ad/tracking hosts. See README.md for the mechanism.

The scrubber is installed via Page.addScriptToEvaluateOnNewDocument and the
host blocklist via Network.setBlockedURLs. BOTH are removed when the CDP client
disconnects, so this process must stay running to keep the browser ad-free.

Usage:
    python -I yt_adblock.py <page_ws_url> [--verify <video_url>] [--log <path>]

Get <page_ws_url> from  http://127.0.0.1:<port>/json  (a "page" target's
webSocketDebuggerUrl). run_adblock.ps1 automates launch + wiring.
"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import CDP

# Player response fields that drive ad rendering (from base.js analysis).
AD_FIELDS = ["adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams",
             "adParams", "adThrottled", "adSafetyReason", "adServingData",
             "adBreakServiceRenderer"]

# Ad / tracking host markers to hard-block.
AD_URL_MARKERS = ("pagead", "doubleclick.net", "googleadservices",
                  "googlesyndication.com", "/ptracking", "/api/stats/ads",
                  "/get_midroll_info", "/pcs/activeview", "/pagead/", "/aclk",
                  "/youtubei/v1/player/ad_break")

# Document-start script: scrub embedded global + scrub SPA player fetches.
INJECT = r"""
(function(){
  'use strict';
  var AD=%AD_FIELDS%;
  function strip(o){ if(o&&typeof o==='object'){for(var i=0;i<AD.length;i++){try{delete o[AD[i]];}catch(e){}}} return o; }
  function defEmpty(name){
    var _v;
    try{
      Object.defineProperty(window,name,{configurable:true,
        get:function(){return _v;},
        set:function(v){_v=strip(v);}});
    }catch(e){}
  }
  defEmpty('ytInitialPlayerResponse');
  var of=window.fetch;
  if(of){
    window.fetch=function(input,init){
      var url=(typeof input==='string')?input:(input&&input.url)||'';
      var p=of.apply(this,arguments);
      if(url.indexOf('/youtubei/v1/player')!==-1){
        return p.then(function(resp){
          return resp.clone().text().then(function(t){
            try{var j=JSON.parse(t);strip(j);t=JSON.stringify(j);}catch(e){}
            var h=new Headers(resp.headers); h.delete('content-length'); h.delete('content-encoding');
            return new Response(t,{status:resp.status,statusText:resp.statusText,headers:h});
          }).catch(function(){return resp;});
        });
      }
      return p;
    };
  }
  try{window.__ytAdBlockInstalled=true;}catch(e){}
})();
""".replace("%AD_FIELDS%", json.dumps(AD_FIELDS))

PROBE = (r"""(function(){var r=window.ytInitialPlayerResponse||{};return JSON.stringify("""
         r"""{installed:!!window.__ytAdBlockInstalled,adPlacements:(r.adPlacements||[]).length,"""
         r"""adSlots:(r.adSlots||[]).length,playerAds:(r.playerAds||[]).length,"""
         r"""playability:(r.playabilityStatus||{}).status,videoId:(r.videoDetails||{}).videoId});})()""")


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        sys.exit(1)
    ws = args[0]
    verify_url = None
    log_path = None
    i = 1
    while i < len(args):
        if args[i] == "--verify":
            verify_url = args[i + 1]; i += 2
        elif args[i] == "--log":
            log_path = args[i + 1]; i += 2
        else:
            i += 1

    def log(*a):
        line = time.strftime("%H:%M:%S ") + " ".join(str(x) for x in a)
        print(line, flush=True)
        if log_path:
            with open(log_path, "a", encoding="utf-8") as f:
                f.write(line + "\n")

    c = CDP(ws)
    c.call("Page.enable")
    c.call("Network.enable")
    c.call("Runtime.enable")
    c.call("Network.setBlockedURLs", {"urls": [f"*{m}*" for m in AD_URL_MARKERS]})
    c.call("Page.addScriptToEvaluateOnNewDocument", {"source": INJECT})
    log("[*] armed: scrubber + host blocklist active (keep this process running)")

    if verify_url:
        c.call("Page.navigate", {"url": verify_url})
        time.sleep(6)
        res = c.call("Runtime.evaluate", {"expression": PROBE, "returnByValue": True})
        log("[verify]", res.get("result", {}).get("value"))

    log("[*] draining events; browser stays ad-free while running. Ctrl+C to stop.")
    try:
        c.drain_forever()
    except KeyboardInterrupt:
        log("[=] stopped by user (ads will return on next navigation)")
    except Exception as e:
        log("[!] connection ended:", e)


if __name__ == "__main__":
    main()
