// The opponent. Claude Opus 5.5 sees exactly what the player sees (anonymized, rebased series)
// and makes its call before the player does. Without ANTHROPIC_API_KEY, or if the call fails,
// a quant rule tuned on this game's own data takes its place.

const MODEL = process.env.BOT_MODEL || "claude-opus-5-5";
const HZ = { 21: "1 month", 63: "3 months", 126: "6 months", 252: "1 year" };

function features(price, rel, vol) {
  const n = price.length, last = price[n - 1];
  const at = (k) => price[Math.max(0, n - 1 - k)];
  const r = [];
  for (let i = 1; i < n; i++) r.push(Math.log(price[i] / price[i - 1]));
  const annVol = Math.sqrt(r.reduce((a, b) => a + b * b, 0) / r.length) * Math.sqrt(252);
  const hi = Math.max(...price), lo = Math.min(...price);
  const ma = (k) => { const s = price.slice(-Math.min(k, n)); return s.reduce((a, b) => a + b, 0) / s.length; };
  const avgVol = (k) => { const s = vol.slice(-k); return s.reduce((a, b) => a + b, 0) / s.length; };
  const pc = (x) => (x * 100).toFixed(1) + "%";
  return {
    "total change over chart": pc(last / price[0] - 1),
    "last 1 month": pc(last / at(21) - 1),
    "last 3 months": n > 63 ? pc(last / at(63) - 1) : "n/a",
    "vs its index over chart (relative line)": pc(rel[n - 1] / 100 - 1),
    "relative line, last 3 months": n > 63 ? pc(rel[n - 1] / rel[n - 64] - 1) : "n/a",
    "drawdown from chart high": pc(last / hi - 1),
    "above chart low by": pc(last / lo - 1),
    "price vs 50-day average": pc(last / ma(50) - 1),
    "price vs 200-day average": n >= 200 ? pc(last / ma(200) - 1) : "n/a",
    "annualized volatility": pc(annVol),
    "volume, last 10 days vs chart average": avgVol(10).toFixed(2) + "x",
    _annVol: annVol, _dd: last / hi - 1,
  };
}

function sample(arr, maxPts) {
  if (arr.length <= maxPts) return arr;
  const step = arr.length / maxPts, out = [];
  for (let i = 0; i < maxPts; i++) out.push(arr[Math.floor(i * step)]);
  out[out.length - 1] = arr[arr.length - 1];
  return out;
}

// Fallback: what the data says works in this game (see scripts/backtest_bot.js) — buy, and size up
// on longer windows and more volatile names, which have had the highest average forward returns.
function quantBot(round, f) {
  let conv = round.horizon >= 252 ? 3 : round.horizon >= 126 ? 2 : 1;
  if (f._annVol > 0.5) conv++;
  return { act: "buy", conv: Math.min(3, conv), reason: "Base rates favour longs; sized by window length and volatility.", source: "quant" };
}

async function claudeBot(round) {
  const f = features(round.price, round.rel, round.vol);
  if (!process.env.ANTHROPIC_API_KEY) return quantBot(round, f);
  const shown = Object.fromEntries(Object.entries(f).filter(([k]) => !k.startsWith("_")));
  const fmt = (a) => sample(a, 90).map((x) => +x.toFixed(1)).join(",");
  const tail = (a) => a.slice(-21).map((x) => +x.toFixed(1)).join(",");

  const prompt = `You are playing a stock-chart trading game against a human portfolio analyst. Win on total P&L.

THE GAME
- A random stock from the S&P 500, S&P MidCap 400 or S&P/TSX Composite, at a random point since 2000. Ticker, dates, sector and index are hidden.
- You see ${round.lookback} trading days of history. You must BUY or SHORT for the next ${round.horizon} trading days (${HZ[round.horizon]}).
- Conviction 1, 2 or 3 is your position size. P&L = size x the stock's price return (short = minus that). Price only, no dividends.
- Context: across this game's charts, stocks have risen over the hidden window about 57% of the time at 1 month, 59% at 3 months, 62% at 6 months and 66% at 1 year. The pool is today's index members, so it has survivorship bias. Momentum signals have been close to useless here; higher-volatility names and stocks deep in a drawdown have had higher average forward returns.

THE CHART (all series rebased: price starts at 100; relative = price vs its index, 100 = in line; volume = multiple of its average)
Price (${round.lookback} days, sampled): ${fmt(round.price)}
Relative to index (sampled): ${fmt(round.rel)}
Volume (sampled): ${fmt(round.vol)}
Last 21 days, daily — price: ${tail(round.price)}
Last 21 days, daily — relative: ${tail(round.rel)}
Last 21 days, daily — volume: ${tail(round.vol)}
Summary: ${JSON.stringify(shown)}

Think it through, then answer with ONLY this JSON on the last line:
{"action":"buy"|"short","conviction":1|2|3,"reason":"<= 18 words, chart-based, no company guesses"}`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 50000);
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1200, messages: [{ role: "user", content: prompt }] }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`${r.status} ${j?.error?.message || ""}`);
    const text = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    const m = text.match(/\{[^{}]*"action"[^{}]*\}/g);
    if (!m) throw new Error("no JSON in reply");
    const o = JSON.parse(m[m.length - 1]);
    const act = String(o.action).toLowerCase() === "short" ? "short" : "buy";
    const conv = Math.max(1, Math.min(3, parseInt(o.conviction) || 1));
    return { act, conv, reason: String(o.reason || "").slice(0, 160), source: "opus" };
  } catch (e) {
    console.error("[bot] Claude call failed, using quant fallback:", e.message);
    return { ...quantBot(round, f), source: "quant-fallback" };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { claudeBot, quantBot, features };
