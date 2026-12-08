// The opponent. Games are balanced (half the charts rise, half fall), and in a 12,000-round backtest on
// balanced rounds no chart feature (momentum, relative strength, trend, volatility, drawdown) called direction
// better than ~50-51%. So the bot is a modest contrarian: it buys charts that have sold off hard from their
// high or are stretched below their short-term average, shorts charts stretched far above it, and keeps
// size small. It sees only the visible chart, same as the player.

function quantBot(round) {
  const p = round.price, n = p.length;
  const m = Math.min(50, Math.floor(n / 3));
  const ma = p.slice(n - m).reduce((a, b) => a + b, 0) / m;
  const stretch = p[n - 1] / ma - 1;                 // + = above short-term average
  const dd = p[n - 1] / Math.max(...p) - 1;          // - = below the high
  const score = -stretch * 2 + (-dd - 0.1) * 1.2;
  const act = score >= 0 ? "buy" : "short";
  const a = Math.abs(score);
  const conv = a > 0.35 ? 3 : a > 0.15 ? 2 : 1;
  const why = act === "buy"
    ? (dd < -0.2 ? "well off its high, fading the selloff" : "below its short-term average, mean-reversion buy")
    : "stretched above its short-term average, fading the run";
  return { act, conv, reason: why, source: "quant" };
}

module.exports = { quantBot };
