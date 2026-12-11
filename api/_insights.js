// Turns a player's logged calls into the private "My stats" page: where they miss (3/6/12 months), their
// biases, and what to do differently. Everything is measured vs the stock's own index, like the leaderboard.
// A pattern is only called out when the group is big enough and the gap is bigger than noise.

const H = [3, 6, 12];
const MIN_CALLS = 20;     // below this, the page only says how many more calls it needs
const MIN_GROUP = 15;     // smallest group a finding can rest on
const Z = 1.96;           // ~95%: gaps smaller than this are treated as noise
const Z_ADV = 2.6;        // stricter for advice: ~20 chart groups are tested per window, so 95% alone would throw up flukes

const relAt = (c, h) => (c["r" + h] == null || c["i" + h] == null ? null : (1 + c["r" + h]) / (1 + c["i" + h]) - 1);
const rightAt = (c, h) => { const r = relAt(c, h); return r == null ? null : c.act === "buy" ? r > 0 : r <= 0; };
const pnlAt = (c, h) => { const r = relAt(c, h); return r == null ? null : (c.act === "buy" ? 1 : -1) * c.conv * r; };
const pct = (v) => Math.round(v * 100) + "%";
const HZ = { 3: "3 months", 6: "6 months", 12: "12 months" };

// chart features at entry, bucketed with fixed, readable cutoffs
const FEATS = [
  { key: "f_ret2y", name: "2-year move before entry", b: [["fell 20%+ over the 2 years", (v) => v < -0.2], ["were roughly flat over 2 years (−20% to +30%)", (v) => v >= -0.2 && v <= 0.3], ["rose 30%+ over the 2 years", (v) => v > 0.3]] },
  { key: "f_offhigh", name: "distance from the 2-year high", b: [["sat within 10% of their high", (v) => v > -0.1], ["sat 10–30% below their high", (v) => v <= -0.1 && v > -0.3], ["sat 30%+ below their high", (v) => v <= -0.3]] },
  { key: "f_stretch", name: "price vs the 50-day average", b: [["sat 5%+ below the 50-day", (v) => v < -0.05], ["sat near the 50-day (±5%)", (v) => v >= -0.05 && v <= 0.05], ["sat 5%+ above the 50-day", (v) => v > 0.05]] },
  { key: "f_rs6m", name: "RS line over the last 6 months", b: [["had a falling RS line (lagging the index 5%+)", (v) => v < -0.05], ["had a flat RS line", (v) => v >= -0.05 && v <= 0.05], ["had a rising RS line (beating the index 5%+)", (v) => v > 0.05]] },
  { key: "f_vol", name: "volatility", b: [["were calm (under 25% a year)", (v) => v < 0.25], ["had normal volatility (25–45%)", (v) => v >= 0.25 && v < 0.45], ["were wild (45%+ a year)", (v) => v >= 0.45]] },
  { key: "f_voltrend", name: "recent volume", b: [["had volume drying up", (v) => v < 0.8], ["had normal volume", (v) => v >= 0.8 && v <= 1.3], ["had volume surging", (v) => v > 1.3]] },
  { key: "index_name", name: "index", b: [["were S&P 500 stocks", (v) => v === "S&P 500"], ["were MidCap 400 stocks", (v) => v === "S&P MidCap 400"], ["were TSX stocks", (v) => /TSX/.test(v || "")]] },
];

// two-proportion z: is this group's rate really different from the rest?
function zDiff(k1, n1, k2, n2) {
  if (!n1 || !n2) return 0;
  const p = (k1 + k2) / (n1 + n2), se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  return se ? (k1 / n1 - k2 / n2) / se : 0;
}

function summary(calls, h) {
  const v = calls.filter((c) => rightAt(c, h) != null);
  const hits = v.filter((c) => rightAt(c, h)).length;
  return { n: v.length, hits, hit: v.length ? hits / v.length : null, pnl: v.length ? v.reduce((t, c) => t + pnlAt(c, h), 0) / v.length : null };
}

function insights(mine, everyone) {
  const n = mine.length;
  if (n < MIN_CALLS) return { ready: false, calls: n, needed: MIN_CALLS };
  const out = { ready: true, calls: n, horizons: {}, notes: { horizon: [], bias: [], advice: {} } };

  // ---- 1. where you miss: the same calls marked at 3, 6 and 12 months ----
  for (const h of H) out.horizons[h] = summary(mine, h);
  const both = mine.filter((c) => rightAt(c, 3) != null && rightAt(c, 12) != null);
  const faded = both.filter((c) => rightAt(c, 3) && !rightAt(c, 12)).length;
  const early = both.filter((c) => !rightAt(c, 3) && rightAt(c, 12)).length;
  out.turns = { n: both.length, faded, early };
  const h3 = out.horizons[3], h12 = out.horizons[12], h6 = out.horizons[6];
  if (h3.n >= MIN_CALLS && h12.n >= MIN_CALLS) {
    const gap = h12.hit - h3.hit;
    const worst = H.filter((h) => out.horizons[h].n).sort((a, b) => out.horizons[a].hit - out.horizons[b].hit)[0];
    if (gap > 0.08) out.notes.horizon.push({ tone: "warn", title: "You're early, not wrong",
      text: `You're right ${pct(h3.hit)} of the time at 3 months but ${pct(h12.hit)} by 12 months. ${early} of your calls started wrong and came good. Your reads need time: don't judge a call on its first few months, and avoid max size on charts that haven't turned yet.` });
    else if (gap < -0.08) out.notes.horizon.push({ tone: "warn", title: "You catch the next move, not where it ends",
      text: `You're right ${pct(h3.hit)} at 3 months but only ${pct(h12.hit)} at 12. ${faded} calls were right early and wrong by the end. You're reading short-term momentum that tends to reverse within the year, so ask whether the move you're betting on can last 12 months.` });
    else out.notes.horizon.push({ tone: "ok", title: "Consistent across time periods",
      text: `Your hit rate holds steady from 3 months (${pct(h3.hit)}) to 6 (${pct(h6.hit)}) to 12 (${pct(h12.hit)}). Your weakest window is ${HZ[worst]}.` });
  }

  // ---- 2. biases ----
  const buys = mine.filter((c) => c.act === "buy").length, buyShare = buys / n;
  const zb = (buyShare - 0.5) / Math.sqrt(0.25 / n);
  out.direction = { buyShare, buys, shorts: n - buys };
  if (Math.abs(zb) >= Z) out.notes.bias.push({ tone: "warn", title: buyShare > 0.5 ? "Long bias" : "Short bias",
    text: `You buy ${pct(buyShare)} of the time, but every game is dealt half winners and half losers. ${buyShare > 0.5 ? "You lean bullish by default: make shorting a real option on every chart." : "You lean bearish by default: plenty of these charts go up."}` });
  for (const act of ["buy", "short"]) {
    const g = mine.filter((c) => c.act === act), s = summary(g, 12);
    out.direction[act] = s;
  }
  const db = out.direction.buy, ds = out.direction.short;
  if (db.n >= MIN_GROUP && ds.n >= MIN_GROUP && Math.abs(zDiff(db.hits, db.n, ds.hits, ds.n)) >= Z)
    out.notes.bias.push({ tone: "warn", title: db.hit > ds.hit ? "Your shorts are the weak side" : "Your buys are the weak side",
      text: `At 12 months your buys are right ${pct(db.hit)} and your shorts ${pct(ds.hit)}. Be pickier on the weaker side, or size it at 1×.` });

  // conviction: are 3× calls actually better than 1× calls?
  out.conviction = [1, 2, 3].map((k) => ({ conv: k, ...summary(mine.filter((c) => c.conv === k), 12) }));
  const c1 = out.conviction[0], c3 = out.conviction[2];
  if (c1.n >= 10 && c3.n >= 10) {
    if (c3.hit <= c1.hit) out.notes.bias.push({ tone: "warn", title: "Your conviction isn't calibrated",
      text: `Your 3× calls are right ${pct(c3.hit)} and your 1× calls ${pct(c1.hit)}. Sizing up isn't adding anything yet, and it magnifies the misses. Hold 3× for the setups listed below as your edge.` });
    else if (c3.hit - c1.hit > 0.1) out.notes.bias.push({ tone: "ok", title: "Good conviction calibration",
      text: `Your 3× calls are right ${pct(c3.hit)} vs ${pct(c1.hit)} at 1×. You know when you know.` });
  }

  // chart-style tilts: what you tend to buy, and whether the market agrees
  out.groups = [];
  for (const f of FEATS) {
    for (const [label, test] of f.b) {
      const g = mine.filter((c) => c[f.key] != null && test(c[f.key]));
      const base = everyone.filter((c) => c[f.key] != null && test(c[f.key]));
      const row = { feature: f.name, label, n: g.length, buyShare: g.length ? g.filter((c) => c.act === "buy").length / g.length : null, h: {} };
      for (const h of H) {
        const s = summary(g, h);
        const bv = base.filter((c) => relAt(c, h) != null);
        row.h[h] = { ...s, baseUp: bv.length ? bv.filter((c) => relAt(c, h) > 0).length / bv.length : null, baseN: bv.length };
      }
      out.groups.push(row);
    }
  }
  // style: compare how often you buy at the two ends of each feature
  const ends = { f_ret2y: ["Momentum chaser", "Bottom fisher", "after big 2-year rallies", "after big 2-year declines"],
    f_rs6m: ["RS follower", "RS contrarian", "when the RS line is rising", "when the RS line is falling"],
    f_stretch: ["Trend chaser", "Dip buyer", "stretched above the 50-day", "below the 50-day"] };
  for (const [key, [hiName, loName, hiTxt, loTxt]] of Object.entries(ends)) {
    const rows = out.groups.filter((r) => r.feature === FEATS.find((f) => f.key === key).name);
    const lo = rows[0], hi = rows[2];
    if (lo.n < 10 || hi.n < 10) continue;
    const kLo = Math.round(lo.buyShare * lo.n), kHi = Math.round(hi.buyShare * hi.n);
    const zz = zDiff(kHi, hi.n, kLo, lo.n);
    if (Math.abs(zz) < Z) continue;
    const chase = zz > 0;
    const [a, b] = chase ? [hi, lo] : [lo, hi];
    const paid = a.h[12].hit != null && b.h[12].hit != null ? a.h[12].hit >= 0.5 && a.h[12].hit >= b.h[12].hit : null;
    out.notes.bias.push({ tone: paid ? "ok" : "warn", title: chase ? hiName : loName,
      text: `You buy ${pct(a.buyShare)} of charts ${chase ? hiTxt : loTxt} but only ${pct(b.buyShare)} of charts ${chase ? loTxt : hiTxt}. ${paid == null ? "" : paid ? `It's working: you're right ${pct(a.h[12].hit)} on those at 12 months.` : `It isn't paying: you're right ${pct(a.h[12].hit)} on those at 12 months vs ${pct(b.h[12].hit)} on the others.`}` });
  }
  // where your instinct fights what charts like this actually did (base rates from every player's logged calls)
  for (const r of out.groups) {
    const b12 = r.h[12];
    if (r.n < 10 || b12.baseN < 40 || b12.baseUp == null) continue;
    // only groups that genuinely lean one way (not noise around 50%), where you lean the other way
    const skew = (b12.baseUp - 0.5) / Math.sqrt(0.25 / b12.baseN);
    if (Math.abs(skew) >= Z && Math.abs(b12.baseUp - 0.5) >= 0.07 && (b12.baseUp - 0.5) * (r.buyShare - 0.5) < 0 && Math.abs(r.buyShare - b12.baseUp) >= 0.25)
      out.notes.bias.push({ tone: "warn", title: `Against the grain: charts that ${r.label}`,
        text: `Across all players' charts that ${r.label}, the stock beat its index ${pct(b12.baseUp)} of the time over 12 months (${b12.baseN} charts). You bought ${pct(r.buyShare)} of yours.` });
  }

  // ---- 3. what to do better, per time period ----
  for (const h of H) {
    const all = out.horizons[h], found = [];
    if (!all.n) { out.notes.advice[h] = []; continue; }
    for (const r of out.groups) {
      const s = r.h[h];
      const restN = all.n - s.n, restK = all.hits - s.hits;
      if (s.n < MIN_GROUP || restN < MIN_GROUP) continue;
      const zz = zDiff(s.hits, s.n, restK, restN);
      if (Math.abs(zz) < Z_ADV) continue;
      const restHit = restK / restN, mostly = r.buyShare >= 0.5 ? `you bought ${pct(r.buyShare)} of them` : `you shorted ${pct(1 - r.buyShare)} of them`;
      let fix;
      if (zz > 0) fix = "This is your edge. Size these up.";
      else if (s.baseUp != null && s.baseN >= 40 && s.baseUp >= 0.58) fix = `Stocks like this beat their index ${pct(s.baseUp)} of the time. Lean long here.`;
      else if (s.baseUp != null && s.baseN >= 40 && s.baseUp <= 0.42) fix = `Stocks like this beat their index only ${pct(s.baseUp)} of the time. Lean short or pass.`;
      else fix = r.buyShare >= 0.5 ? "Your buys here go wrong: consider shorting more of these, or keep them at 1×." : "Your shorts here go wrong: consider buying more of these, or keep them at 1×.";
      found.push({ z: zz, tone: zz > 0 ? "ok" : "warn", title: `Charts that ${r.label}`,
        text: `You're right ${pct(s.hit)} on these (${s.n} calls) vs ${pct(restHit)} on everything else at ${HZ[h]}; ${mostly}. ${fix}` });
    }
    out.notes.advice[h] = found.sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, 4).map(({ z, ...x }) => x);
  }
  return out;
}

module.exports = { insights, MIN_CALLS };
