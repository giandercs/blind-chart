# Blind Chart

Anonymized stock chart game. You see a real S&P 500 or S&P/TSX chart with the ticker, dates, sector and index hidden, then buy or short it with a conviction size (1×–3×). You're scored on size-weighted P&L over a hidden forward window. A trend-following bot calls the same charts, and you're scored against it at the end.

## Deploy (about 2 minutes)

**Option A: CLI**
```bash
npm i -g vercel
cd blind-chart
vercel --prod
vercel env add GAME_SECRET production   # paste any long random string
vercel --prod                           # redeploy so the secret takes effect
```

**Option B: Dashboard.** Push this folder to a GitHub repo, then Vercel → Add New → Project → import it. Leave the framework as "Other", and add the environment variable `GAME_SECRET` (any long random string).

`GAME_SECRET` encrypts each round's answer so it can't be read in the browser's dev tools before you guess. The game still runs without it, but it falls back to a default key that's visible in the source.

## How it works

- **Price data** is pre-downloaded, not fetched live, because Yahoo rate-limits Vercel's servers (HTTP 429). The GitHub Action `Refresh price data` (`.github/workflows/data.yml`) runs `scripts/fetch_data.py` with yfinance. It first refreshes `scripts/universe.json` from the current S&P 500, S&P MidCap 400 and S&P/TSX Composite memberships on Wikipedia (`scripts/build_universe.py`), then saves daily **price-only** history (split-adjusted, no dividends) from as far back as Yahoo has it (S&P 500 index from 1927; the oldest stocks from about 1962) into `data/` as gzipped JSON and commits it. It runs quarterly, on any change to `scripts/`, and on demand from the Actions tab.
- `api/round.js` picks a random name and a random window from any date where both the stock and its index have data. It returns only rebased price, relative-to-index, and volume as a multiple of its average. The ticker, dates, real prices and forward path are sealed into an AES-GCM token.
- `api/reveal.js` unseals the token after you guess.
- `api/health.js` shows what data the deployment has.
- `index.html` is the whole front-end (hand-drawn SVG, with no dependencies).

Benchmarks: S&P 500 names vs `^GSPC`, S&P 400 names vs `^SP400`, TSX names vs `^GSPTSE`. All are price indexes, matching the price-only stock data.

`node scripts/backtest_bot.js 20000` replays the bot on random rounds to measure its hit rate against always-buy.

Known bias: the universe is today's constituents, so it carries survivorship bias, and "buy everything" will score well.
