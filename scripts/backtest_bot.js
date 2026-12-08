// Backtest the game's trend bot on the downloaded data: node scripts/backtest_bot.js [rounds]
// Samples random rounds exactly like the game (random name, length, window) and scores the bot
// against "always buy". Uses the same bot rule as index.html.
process.chdir(require("path").join(__dirname, ".."));
const { UNIVERSE, fetchDaily } = require("../api/_lib");

function botDecide(p, rel) {
  const n = p.length, skip = Math.min(21, Math.floor(n / 6));
  const mom = p[n - 1 - skip] / p[0] - 1;
  const relStr = rel[n - 1] / rel[0] - 1;
  const m = Math.min(50, Math.floor(n / 3));
  const ma = p.slice(n - m).reduce((a, b) => a + b, 0) / m;
  const trend = p[n - 1] / ma - 1;
  const score = 0.45 * Math.tanh(mom * 3) + 0.3 * Math.tanh(relStr * 3) + 0.25 * Math.tanh(trend * 8) + 0.1;
  const a = Math.abs(score);
  return { act: score > 0 ? "buy" : "short", conv: a > 0.45 ? 3 : a > 0.2 ? 2 : 1 };
}

(async () => {
  const N = +process.argv[2] || 20000, LBS = [63, 126, 252, 504, 756], HZS = [21, 63, 126, 252];
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const idxCache = {};
  const st = { n: 0, botHit: 0, upHit: 0, botPnl: 0, buyAll: 0, units: 0, buys: 0, byConv: { 1: [0, 0, 0], 2: [0, 0, 0], 3: [0, 0, 0] }, byHz: {} };
  while (st.n < N) {
    const s = pick(UNIVERSE), L = pick(LBS), H = pick(HZS);
    let d, ix;
    try { d = await fetchDaily(s.symbol); ix = idxCache[s.index] || (idxCache[s.index] = await fetchDaily(s.index)); } catch (e) { continue; }
    const im = new Map(ix.rows.map((r) => [r.d, r.c]));
    const rows = d.rows.filter((r) => r.d >= "1920-01-01" && im.has(r.d));
    if (rows.length < L + H + 1) continue;
    const e = L - 1 + Math.floor(Math.random() * (rows.length - L - H));
    const w = rows.slice(e - L + 1, e + 1);
    const p = w.map((r) => r.c / w[0].c), rel = w.map((r) => r.c / w[0].c / (im.get(r.d) / im.get(w[0].d)));
    const ret = rows[e + H].c / rows[e].c - 1;
    if (!isFinite(ret) || Math.abs(ret) > 5) continue;
    const b = botDecide(p, rel), dir = b.act === "buy" ? 1 : -1, made = ret > 0;
    st.n++; st.upHit += made; st.botHit += (b.act === "buy") === made;
    st.botPnl += dir * b.conv * ret; st.buyAll += ret; st.units += b.conv; st.buys += b.act === "buy";
    const c = st.byConv[b.conv]; c[0]++; c[1] += (b.act === "buy") === made; c[2] += dir * ret;
    const h = (st.byHz[H] = st.byHz[H] || [0, 0, 0]); h[0]++; h[1] += (b.act === "buy") === made; h[2] += made;
  }
  const pc = (x) => (x * 100).toFixed(1) + "%";
  console.log(`rounds ${st.n} over ${UNIVERSE.length} names`);
  console.log(`bot hit rate ${pc(st.botHit / st.n)}  vs always-buy ${pc(st.upHit / st.n)}  (bot buys ${pc(st.buys / st.n)} of the time)`);
  console.log(`avg P&L per round: bot ${pc(st.botPnl / st.n)}  buy-everything-1x ${pc(st.buyAll / st.n)}  bot per unit sized ${pc(st.botPnl / st.units)}`);
  for (const k of [1, 2, 3]) { const c = st.byConv[k]; console.log(`  bot ${k}x: ${c[0]} calls, hit ${pc(c[1] / c[0])}, avg unsized return ${pc(c[2] / c[0])}`); }
  for (const k of HZS) { const h = st.byHz[k]; console.log(`  window ${k}d: bot hit ${pc(h[1] / h[0])} vs always-buy ${pc(h[2] / h[0])}`); }
})();
