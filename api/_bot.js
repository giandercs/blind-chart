// The opponent: a quant rule tuned on this game's own data (see scripts/backtest_bot.js).
// Momentum has had ~no predictive power here, while longer windows and more volatile names have
// had the best forward returns, so it always buys and sizes up on those. It sees only the chart.

function annualVol(price) {
  let s = 0;
  for (let i = 1; i < price.length; i++) { const r = Math.log(price[i] / price[i - 1]); s += r * r; }
  return Math.sqrt(s / (price.length - 1)) * Math.sqrt(252);
}

function quantBot(round) {
  let conv = round.horizon >= 252 ? 3 : round.horizon >= 126 ? 2 : 1;
  const vol = annualVol(round.price);
  if (vol > 0.5) conv++;
  conv = Math.min(3, conv);
  const why = [round.horizon >= 126 ? "long window, base rates favour longs" : "short window, smaller size", vol > 0.5 ? "high volatility adds size" : null]
    .filter(Boolean).join("; ");
  return { act: "buy", conv, reason: why, source: "quant" };
}

module.exports = { quantBot };
