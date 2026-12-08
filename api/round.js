// GET /api/round?lookback=252&horizon=63
// Returns an anonymized chart window + a sealed token holding the answer.
const { UNIVERSE, fetchDaily, seal } = require("./_lib");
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
  return u < 0.35 ? [0, 0.5] : u < 0.7 ? [0.5, 1] : u < 0.95 ? [1, 2] : [2, 3];
}

async function buildRound(lookback, horizon, want, relaxed) {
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
  const band = pickBand(), scale = 0.3 * Math.sqrt(horizon / 252);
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

module.exports = async (req, res) => {
  const q = req.query || {};
  const lookback = Math.min(756, Math.max(63, parseInt(q.lookback) || 252));
  const horizon = Math.min(252, Math.max(5, parseInt(q.horizon) || 63));
  const want = q.want === "up" || q.want === "down" ? q.want : null;
  let lastErr;
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const round = await buildRound(lookback, horizon, want, attempt >= 8);
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json(round);
    } catch (e) { lastErr = e; console.error("[round]", e.message); }
  }
  res.status(502).json({ error: "Could not build a round", detail: String(lastErr && lastErr.message) });
};
