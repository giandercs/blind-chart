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


## Accounts and leaderboard (optional)

Without a database the game plays normally and the Leaderboard says it isn't switched on.

**How it works.** The server owns the game. `GET /api/round?start=N` issues a sealed game token that secretly fixes which rounds go up and down.
Each round is sealed too, so the browser never holds an answer. At the end the browser sends its calls to `POST /api/finish`, the server scores
the game itself, saves it, and only then reveals the answers. Tokens are single use. Players are anonymous: the first finished game creates a guest
with a signed device token (kept in localStorage); "Claim name" gives them a username and a one-time recovery code (stored only as a salted hash)
to log in on another device. No email is collected.

**Switch it on (about 10 minutes).**
1. Create a free project at supabase.com.
2. Supabase, SQL Editor, New query: paste `scripts/schema.sql`, Run. (Row Level Security is on with no policies, so the public key can access nothing.)
3. Supabase, Project Settings, API: copy the **Project URL** and the **service_role** key.
4. Vercel, project, Settings, Environment Variables: add `SUPABASE_URL` (the URL) and `SUPABASE_SERVICE_KEY` (the service_role key, server-side only, never put it in the page).
   Keep `GAME_SECRET` as is (it also signs player tokens).
5. Redeploy.

**Ranking.** Average levered return vs the index per round, over a player's last 20 games, minimum 5 games. Leaderboards: Global and the player's country.
