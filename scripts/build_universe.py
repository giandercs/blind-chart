"""Refresh scripts/universe.json from the current index memberships on Wikipedia.

  S&P 500           -> benchmark ^GSPC
  S&P MidCap 400    -> benchmark ^SP400
  S&P/TSX Composite -> benchmark ^GSPTSE

Names already in universe.json are kept (union), so a scrape failure never shrinks the game.
"""
import json, os, re
from io import StringIO
import pandas as pd
import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATH = os.path.join(ROOT, "scripts", "universe.json")
UA = {"User-Agent": "blind-chart-universe/1.0 (github.com/giandercs/blind-chart)"}

SOURCES = [
    ("https://en.wikipedia.org/wiki/List_of_S%26P_500_companies", "^GSPC", "US", "S&P 500"),
    ("https://en.wikipedia.org/wiki/List_of_S%26P_400_companies", "^SP400", "US", "S&P MidCap 400"),
    ("https://en.wikipedia.org/wiki/S%26P/TSX_Composite_Index", "^GSPTSE", "TSX", "S&P/TSX Composite"),
]


def constituents(url):
    html = requests.get(url, headers=UA, timeout=30).text
    best = None
    for t in pd.read_html(StringIO(html)):
        cols = {str(c).strip().lower(): c for c in t.columns}
        sym = next((cols[k] for k in ("symbol", "ticker", "ticker symbol") if k in cols), None)
        name = next((cols[k] for k in ("security", "company", "name") if k in cols), None)
        if sym is not None and (best is None or len(t) > len(best[0])):
            best = (t, sym, name)
    if best is None:
        raise ValueError("no constituents table")
    t, sym, name = best
    out = []
    for _, r in t.iterrows():
        s = str(r[sym]).strip().upper()
        if not re.fullmatch(r"[A-Z0-9.\-]+", s):
            continue
        out.append((s, str(r[name]).strip() if name is not None else s))
    return out


def yahoo(sym, exchange):
    if exchange == "TSX":
        return sym.replace(".", "-") + ".TO"      # BBD.B -> BBD-B.TO, CAR.UN -> CAR-UN.TO
    return sym.replace(".", "-")                    # BRK.B -> BRK-B


u = json.load(open(PATH))
by_sym = {s["symbol"]: s for s in u["stocks"]}
indices = {"^GSPC": "S&P 500", "^SP400": "S&P MidCap 400", "^GSPTSE": "S&P/TSX Composite"}

for url, index, exchange, label in SOURCES:
    try:
        rows = constituents(url)
        added = 0
        for raw, name in rows:
            ys = yahoo(raw, exchange)
            if ys in by_sym:
                by_sym[ys].setdefault("name", name)
                continue
            by_sym[ys] = {"symbol": ys, "index": index, "exchange": exchange, "name": name}
            added += 1
        print(f"{label}: {len(rows)} constituents, {added} new")
    except Exception as e:
        print(f"{label}: scrape failed ({e}); keeping existing names")

u = {"indices": indices, "stocks": sorted(by_sym.values(), key=lambda s: (s["exchange"], s["symbol"]))}
json.dump(u, open(PATH, "w"), indent=1)
print(f"universe: {len(u['stocks'])} stocks")
