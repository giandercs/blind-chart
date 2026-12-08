"""Download daily PRICE history (split-adjusted, NOT dividend-adjusted) for every name in
scripts/universe.json into data/, so stocks and indexes are compared on the same price-only basis.

One gzipped JSON per symbol:
  {"name", "currency", "t": [day offsets, delta-encoded from 1970-01-01], "c": [close], "v": [volume],
   "o"/"h"/"l": [open/high/low as basis points away from that day's close, for candles]}
"""
import gzip, json, os, sys, time
from datetime import date
import yfinance as yf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data")
START = "1920-01-01"   # as far back as Yahoo has data (S&P 500 index from 1927, oldest stocks ~1962)
os.makedirs(OUT, exist_ok=True)

u = json.load(open(os.path.join(ROOT, "scripts", "universe.json")))
names = {s["symbol"]: s.get("name") for s in u["stocks"]}
names.update(u["indices"])
symbols = list(u["indices"]) + [s["symbol"] for s in u["stocks"]]


def fname(sym):
    return sym.replace("^", "_").replace(".", "_") + ".json.gz"


def sig(x, n=5):
    return float(f"{x:.{n}g}")


ok, failed = [], []
for i in range(0, len(symbols), 50):
    batch = symbols[i : i + 50]
    # auto_adjust=False -> "Close" is split-adjusted only: pure price, no dividend reinvestment
    df = yf.download(batch, start=START, auto_adjust=False, actions=False, group_by="ticker",
                     threads=True, progress=False)
    for sym in batch:
        try:
            d = df[sym] if len(batch) > 1 else df
            d = d.dropna(subset=["Close"])
            d = d[d["Close"] > 0]
            if len(d) < 300:
                raise ValueError(f"only {len(d)} rows")
            days = [(ix.date() - date(1970, 1, 1)).days for ix in d.index]
            t = [days[0]] + [b - a for a, b in zip(days, days[1:])]
            rec = {
                "name": names.get(sym) or sym,
                "currency": "CAD" if sym.endswith(".TO") or sym == "^GSPTSE" else "USD",
                "t": t,
                "c": [sig(x) for x in d["Close"]],
                "v": [int(x) if x == x else 0 for x in d["Volume"]],
            }
            # open/high/low as small integers (bp vs close) so they compress well; 0 when missing
            for k, col in (("o", "Open"), ("h", "High"), ("l", "Low")):
                rec[k] = [int(round((x / c - 1) * 1e4)) if x == x and x > 0 and abs(x / c - 1) < 0.9 else 0
                          for x, c in zip(d[col], d["Close"])]
            raw = json.dumps(rec, separators=(",", ":")).encode()
            with open(os.path.join(OUT, fname(sym)), "wb") as f:
                f.write(gzip.compress(raw, mtime=0))
            ok.append(sym)
        except Exception as e:
            failed.append(f"{sym}: {e}")
    time.sleep(2)

# drop files for names that are no longer in the universe or failed this run
keep = {fname(s) for s in ok}
for f in os.listdir(OUT):
    if f.endswith((".json", ".json.gz")) and not f.startswith("_") and f not in keep:
        os.remove(os.path.join(OUT, f))
for f in ("_names.json",):
    if os.path.exists(os.path.join(OUT, f)):
        os.remove(os.path.join(OUT, f))

json.dump({"updated": date.today().isoformat(), "basis": "price (split-adjusted, no dividends)", "symbols": ok},
          open(os.path.join(OUT, "_index.json"), "w"), indent=0)
print(f"ok {len(ok)}  failed {len(failed)}")
for f in failed:
    print("  ", f)
if len([s for s in ok if not s.startswith("^")]) < 50:
    sys.exit("too few symbols downloaded")
