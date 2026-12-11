// GET /api/leaderboard?scope=global|country&country=CA&token=<device token>
// Ranks players by an edge score built from hit rate and slugging (vs the index), over their last 20 games (min 5).
// Both are shrunk toward "no skill" (50% hit rate, slugging 1.0) in proportion to how few calls a player has made,
// so a short lucky streak can't outrank a long good record.
const { enabled, db } = require("./_db");
const { verifyPlayer } = require("./_auth");
const WINDOW = 20, MIN_GAMES = 5;
const K_HIT = 50;    // calls of "coin flip" mixed into every hit rate
const K_SIZE = 10;   // calls of "average size" mixed into the average win and the average loss

function score(e, m) {
  const R = e.rounds, H = e.hits;
  const hitAdj = (H + K_HIT / 2) / (R + K_HIT);
  // slugging only from games that recorded wins and losses separately
  const avgWin = (e.win + K_SIZE * m) / (e.nWin + K_SIZE);
  const avgLoss = (e.loss + K_SIZE * m) / (e.nLoss + K_SIZE);
  const slugAdj = avgWin / avgLoss;
  return {
    hit: R ? H / R : 0,
    slug: e.nWin && e.nLoss ? (e.win / e.nWin) / (e.loss / e.nLoss) : null,
    score: hitAdj * slugAdj - (1 - hitAdj),   // expected gain per unit of typical loss; 0 = no edge
  };
}

module.exports = async (req, res) => {
  const q = req.query || {};
  if (!enabled()) return res.status(200).json({ enabled: false });
  try {
    const games = await db.recentGames();                       // newest first
    const by = new Map();
    for (const g of games) {
      const e = by.get(g.player_id) || { id: g.player_id, name: g.username, country: g.country, n: 0, total: 0, rel: 0, abs: 0, hits: 0, rounds: 0, win: 0, loss: 0, nWin: 0, nLoss: 0 };
      e.total++;
      if (e.n < WINDOW) {
        e.n++; e.rel += g.total_rel / g.rounds; e.abs += g.total_abs / g.rounds; e.hits += g.hits_rel || 0; e.rounds += g.rounds;
        if (g.win_rel != null && g.loss_rel != null) {
          e.win += g.win_rel; e.loss += g.loss_rel; e.nWin += g.hits_rel || 0; e.nLoss += g.rounds - (g.hits_rel || 0);
        }
      }
      by.set(g.player_id, e);
    }
    const pool = [...by.values()];
    const calls = pool.reduce((t, e) => t + e.nWin + e.nLoss, 0);
    const m = calls >= 20 ? pool.reduce((t, e) => t + e.win + e.loss, 0) / calls : 0.3;   // typical size of one call's P&L
    let all = pool.filter((e) => e.n >= MIN_GAMES).map((e) => ({ ...e, rel: e.rel / e.n, abs: e.abs / e.n, ...score(e, m) }));
    const me = verifyPlayer(q.token);
    const country = q.scope === "country" ? String(q.country || "").toUpperCase() : null;
    if (country) all = all.filter((e) => e.country === country);
    all.sort((a, b) => b.score - a.score || b.rel - a.rel);
    const rows = all.slice(0, 50).map((e, i) => ({ rank: i + 1, name: e.name, country: e.country, games: e.total, scored: e.n, calls: e.rounds, score: e.score, hit: e.hit, slug: e.slug, rel: e.rel, abs: e.abs, you: e.id === me }));
    const mine = all.findIndex((e) => e.id === me);
    let you = null;
    if (me) {
      const count = games.filter((g) => g.player_id === me).length;
      you = mine >= 0 ? { rank: mine + 1, of: all.length, score: all[mine].score, rel: all[mine].rel, abs: all[mine].abs, games: all[mine].n } : { rank: null, games: Math.min(count, WINDOW), needed: MIN_GAMES };
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ enabled: true, scope: country ? "country" : "global", country, minGames: MIN_GAMES, window: WINDOW, rows, you });
  } catch (e) { console.error("[leaderboard]", e.message); res.status(500).json({ error: "server error" }); }
};
