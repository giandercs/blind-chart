// GET /api/round?start=10 -> a new game token (the server secretly decides which rounds go up / down)
// GET /api/round?game=<token>&i=<n> -> round n of that game: an anonymized chart plus a sealed answer token
const crypto = require("crypto");
const { UNIVERSE, fetchDaily, seal, unseal } = require("./_lib");
const { quantBot } = require("./_bot");

const MIN_DATE = "1920-01-01"; // any date where both the stock and its index have data
const r2 = (x) => Math.round(x * 100) / 100;

function alignIndex(rows, idxRows) {
  // forward-filled index close for every stock date
  const out = new Array(rows.length);
  let j = 0, last = null;
  for (let i = 0; i < rows.length; i++) {
    while (j < idxRows.length && idxRows[j].d <= rows[i].d) { last = idxRows[j].c; j++; }
    out[i] = last;
  }
  return out;
}

// Magnitude bands (in units of a typical move for the window length), same draw for winners and losers,
// so a +40% winner is as likely as a -40% loser and "buy everything big" is no edge either.
function pickBand() {
  const u = Math.random();
  return u < 0.4 ? [0, 0.5] : u < 0.8 ? [0.5, 1] : [1, 1.6];
}

async function buildRound(lookback, horizon, want, relaxed, meta) {
  const pick = UNIVERSE[Math.floor(Math.random() * UNIVERSE.length)];
  const [stock, index] = await Promise.all([fetchDaily(pick.symbol), fetchDaily(pick.index)]);
  const rows = stock.rows;
  const ix = alignIndex(rows, index.rows);

  let first = rows.findIndex((r, i) => r.d >= MIN_DATE && ix[i] != null);
  if (first < 0) throw new Error("no usable history");
  const lastEnd = rows.length - 1 - horizon; // last day the visible chart can end on
  const firstEnd = first + lookback - 1;
  if (lastEnd < firstEnd) throw new Error("history too short");

  // Survivorship balance: the game is told whether this round's hidden window should end up or down,
  // and keeps drawing dates for this stock until one matches (so ~half of every game's charts lose money).
  let end = -1;
  const band = pickBand(), scale = Math.min(0.45, 0.3 * Math.sqrt(horizon / 252));
  for (let t = 0; t < 30; t++) {
    const e = firstEnd + Math.floor(Math.random() * (lastEnd - firstEnd + 1));
    const ret = rows[e + horizon].c / rows[e].c - 1;
    const z = Math.abs(ret) / scale;
    if (want && (want === "up") !== ret > 0) continue;
    if (!relaxed && (z < band[0] || z >= band[1])) continue;
    end = e; break;
  }
  if (end < 0) throw new Error("no " + want + " window for this stock");
  const s = end - lookback + 1;
  const win = rows.slice(s, end + 1 + horizon);
  const winIx = ix.slice(s, end + 1 + horizon);

  // reject windows with missing volume (old TSX data) or broken prints
  const zeroVol = win.slice(0, lookback).filter((r) => !r.v).length;
  if (zeroVol > lookback * 0.05) throw new Error("volume gaps");
  for (let i = 1; i < win.length; i++) {
    const g = win[i].c / win[i - 1].c;
    if (g > 3 || g < 0.25) throw new Error("bad print");
  }

  const p0 = win[0].c, i0 = winIx[0];
  const avgVol = win.slice(0, lookback).reduce((a, r) => a + r.v, 0) / lookback;
  const price = win.map((r) => r2((r.c / p0) * 100));
  const rel = win.map((r, k) => r2((r.c / p0) / (winIx[k] / i0) * 100));
  const vol = win.map((r) => r2(r.v / avgVol));
  const open = win.map((r) => r2((r.o / p0) * 100));
  const high = win.map((r) => r2((r.h / p0) * 100));
  const low = win.map((r) => r2((r.l / p0) * 100));
  // 10/21/50-day moving averages, warmed up on the history before the chart (null until enough data)
  const sma = (n) => win.map((_, k) => {
    const j = s + k; if (j - n + 1 < 0) return null;
    let t = 0; for (let q = j - n + 1; q <= j; q++) t += rows[q].c;
    return r2((t / n / p0) * 100);
  });
  const ma10 = sma(10), ma21 = sma(21), ma50 = sma(50);

  const entry = win[lookback - 1].c, exit = win[win.length - 1].c;
  const idxEntry = winIx[lookback - 1], idxExit = winIx[winIx.length - 1];

  const answer = {
    ...meta,   // gid, idx, nonce, iat: ties the round to one server-issued game, single use
    symbol: pick.symbol,
    name: stock.name,
    exchange: pick.exchange,
    indexName: pick.indexName,
    chartStart: win[0].d,
    chartEnd: win[lookback - 1].d,
    horizonEnd: win[win.length - 1].d,
    fwdReturn: exit / entry - 1,
    idxFwdReturn: idxExit / idxEntry - 1,
    madeMoney: exit > entry,
    // the same position held for shorter windows (trading days after entry): 3 and 6 months
    // what the visible chart looked like at entry, for the player's stats page (revealed only after the game)
    feat: (() => {
      const e = lookback - 1, cl = win.slice(0, lookback).map((r) => r.c);
      const lr = []; for (let i = Math.max(1, e - 62); i <= e; i++) lr.push(Math.log(cl[i] / cl[i - 1]));
      const mu = lr.reduce((a, b) => a + b, 0) / lr.length;
      const sd = Math.sqrt(lr.reduce((a, b) => a + (b - mu) ** 2, 0) / Math.max(1, lr.length - 1));
      return {
        ret2y: cl[e] / cl[0] - 1,
        offHigh: cl[e] / Math.max(...cl) - 1,
        stretch: ma50[e] ? price[e] / ma50[e] - 1 : null,
        rs6m: rel[e] / rel[Math.max(0, e - 126)] - 1,
        vol: sd * Math.sqrt(252),
        volTrend: vol.slice(e - 20, e + 1).reduce((a, b) => a + b, 0) / 21,
      };
    })(),
    checks: Object.fromEntries([[3, 63], [6, 126]].map(([m, d]) => {
      const k = Math.min(lookback - 1 + d, win.length - 1);
      return [m, { fwdReturn: win[k].c / entry - 1, idxFwdReturn: winIx[k] / idxEntry - 1, date: win[k].d }];
    })),
    future: { price: price.slice(lookback), rel: rel.slice(lookback), vol: vol.slice(lookback),
      open: open.slice(lookback), high: high.slice(lookback), low: low.slice(lookback),
      ma10: ma10.slice(lookback), ma21: ma21.slice(lookback), ma50: ma50.slice(lookback) },
    dates: win.map((r) => r.d),
    closes: win.map((r) => r2(r.c)),
    currency: stock.currency || (pick.exchange === "TSX" ? "CAD" : "USD"),
  };

  const cut = (a) => a.slice(0, lookback);
  const shown = { lookback, horizon, price: cut(price), rel: cut(rel), vol: cut(vol), open: cut(open), high: cut(high), low: cut(low),
    ma10: cut(ma10), ma21: cut(ma21), ma50: cut(ma50) };
  // the opponent decides now, from the visible chart only, and its call is sealed with the answer
  answer.bot = quantBot(shown);
  return { ...shown, token: seal(answer) };
}

const GAME_TTL = 6 * 3600 * 1000;
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

module.exports = async (req, res) => {
  const q = req.query || {};
  res.setHeader("Cache-Control", "no-store");
  // 1) start a game: the server decides, secretly, which rounds go up and which go down
  if (q.start) {
    const n = parseInt(q.start);
    if (![5, 10, 20].includes(n)) return res.status(400).json({ error: "rounds must be 5, 10 or 20" });
    const wants = shuffle(Array.from({ length: n }, (_, i) => (i % 2 ? "up" : "down")));
    return res.status(200).json({ game: seal({ gid: crypto.randomBytes(9).toString("hex"), n, wants, iat: Date.now() }) });
  }
  // 2) fetch round i of that game
  let g;
  try { g = unseal(String(q.game || "")); } catch (e) { return res.status(400).json({ error: "bad game" }); }
  const idx = parseInt(q.i);
  if (!g || Date.now() - g.iat > GAME_TTL || !(idx >= 0 && idx < g.n)) return res.status(400).json({ error: "game expired or round out of range" });
  const lookback = 504, horizon = 252, want = g.wants[idx];
  const meta = { gid: g.gid, idx, nonce: crypto.randomBytes(9).toString("hex"), iat: Date.now() };
  let lastErr;
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const round = await buildRound(lookback, horizon, want, attempt >= 8, meta);
      return res.status(200).json(round);
    } catch (e) { lastErr = e; console.error("[round]", e.message); }
  }
  res.status(502).json({ error: "Could not build a round", detail: String(lastErr && lastErr.message) });
};
