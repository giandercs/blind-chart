// The single source of truth for scoring. The browser only displays what this returns.
const DIR = { buy: 1, short: -1 };
const relOf = (a) => (1 + a.fwdReturn) / (1 + a.idxFwdReturn) - 1;        // return relative to the stock's own index
function scoreCall(ans, act, conv) {
  const rel = relOf(ans), fwd = ans.fwdReturn;
  const right = (v) => (act === "buy" ? v > 0 : v <= 0);
  const out = { act, conv, abs: DIR[act] * conv * fwd, rel: DIR[act] * conv * rel, rightAbs: right(fwd), rightRel: right(rel) };
  // the same call marked at 3 and 6 months (display only; the leaderboard stays on 12 months)
  if (ans.checks) {
    out.at = {};
    for (const [m, c] of Object.entries(ans.checks)) {
      const r = relOf(c);
      out.at[m] = { abs: DIR[act] * conv * c.fwdReturn, rel: DIR[act] * conv * r, rightAbs: right(c.fwdReturn), rightRel: right(r), fwd: c.fwdReturn, relRet: r };
    }
  }
  return out;
}
module.exports = { DIR, relOf, scoreCall };
