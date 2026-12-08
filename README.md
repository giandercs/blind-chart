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

- `api/round.js` picks a random name, pulls its full daily history plus its index from Yahoo Finance's chart endpoint (no API key), picks a random window from 2000 onward, and returns only rebased price, relative-to-index and volume as a multiple of the window average. The ticker, dates and forward path are AES-GCM-sealed into a token.
- `api/reveal.js` unseals the token after you guess.
- `index.html` is the whole front-end (charts are hand-drawn SVG, with no dependencies).

The universe is in `api/_lib.js` (about 190 US and 100 TSX names); edit those lists to change it.

Known bias: the universe is today's constituents, so it carries survivorship bias, and "always up" will score well.
