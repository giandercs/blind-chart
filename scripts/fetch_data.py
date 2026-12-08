"""Download full daily history for every name in scripts/universe.json into data/.

Run by .github/workflows/data.yml (monthly + on demand). One compact JSON per symbol:
  {"name", "currency", "t": [day offsets, delta-encoded from 1970-01-01], "c": [adj close], "v": [volume]}
"""
import json, os, sys, time
from datetime import date
import yfinance as yf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data")
START = "1999-01-01"
os.makedirs(OUT, exist_ok=True)

u = json.load(open(os.path.join(ROOT, "scripts", "universe.json")))
symbols = list(u["indices"]) + [s["symbol"] for s in u["stocks"]]


def fname(sym):
    return sym.replace("^", "_").replace(".", "_") + ".json"


def sig(x, n=5):
    return float(f"{x:.{n}g}")


ok, failed = [], []
for i in range(0, len(symbols), 40):
    batch = symbols[i : i + 40]
    df = yf.download(batch, start=START, auto_adjust=True, actions=False, group_by="ticker",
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
            rec = {"t": t, "c": [sig(x) for x in d["Close"]], "v": [int(x) if x == x else 0 for x in d["Volume"]]}
            rec["name"], rec["currency"] = sym, ("CAD" if sym.endswith(".TO") or sym == "^GSPTSE" else "USD")
            json.dump(rec, open(os.path.join(OUT, fname(sym)), "w"), separators=(",", ":"))
            ok.append(sym)
        except Exception as e:
            failed.append(f"{sym}: {e}")
    time.sleep(2)

# company names (best effort; a missing name falls back to the ticker)
names = {}
old = os.path.join(OUT, "_names.json")
if os.path.exists(old):
    names = json.load(open(old))
for sym in ok:
    if sym in names or sym.startswith("^"):
        continue
    try:
        info = yf.Ticker(sym).get_info()
        names[sym] = info.get("longName") or info.get("shortName") or sym
    except Exception:
        pass
    time.sleep(0.3)
names.update(u["indices"])
json.dump(names, open(old, "w"), indent=0)

json.dump({"updated": date.today().isoformat(), "symbols": ok}, open(os.path.join(OUT, "_index.json"), "w"), indent=0)
print(f"ok {len(ok)}  failed {len(failed)}")
for f in failed:
    print("  ", f)
if len([s for s in ok if not s.startswith("^")]) < 50:
    sys.exit("too few symbols downloaded")
