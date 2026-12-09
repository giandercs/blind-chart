// The single source of truth for scoring. The browser only displays what this returns.
const DIR = { buy: 1, short: -1 };
const relOf = (a) => (1 + a.fwdReturn) / (1 + a.idxFwdReturn) - 1;        // return relative to the stock's own index
function scoreCall(ans, act, conv) {
  const rel = relOf(ans), fwd = ans.fwdReturn;
  const right = (v) => (act === "buy" ? v > 0 : v <= 0);
  return { act, conv, abs: DIR[act] * conv * fwd, rel: DIR[act] * conv * rel, rightAbs: right(fwd), rightRel: right(rel) };
}
module.exports = { DIR, relOf, scoreCall };
