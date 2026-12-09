// GET /api/leaderboard?scope=global|country&country=CA&token=<device token>
// Ranks players by average levered return vs the index per round, over their last 20 games (min 5 games).
const { enabled, db } = require("./_db");
const { verifyPlayer } = require("./_auth");
const WINDOW = 20, MIN_GAMES = 5;

module.exports = async (req, res) => {
  const q = req.query || {};
  if (!enabled()) return res.status(200).json({ enabled: false });
  try {
    const games = await db.recentGames();                       // newest first
    const by = new Map();
    for (const g of games) {
      const e = by.get(g.player_id) || { id: g.player_id, name: g.username, country: g.country, n: 0, rel: 0, abs: 0, hits: 0, rounds: 0 };
      if (e.n < WINDOW) { e.n++; e.rel += g.total_rel / g.rounds; e.abs += g.total_abs / g.rounds; e.hits += g.hits_rel || 0; e.rounds += g.rounds; }
      by.set(g.player_id, e);
    }
    let all = [...by.values()].filter((e) => e.n >= MIN_GAMES).map((e) => ({ ...e, rel: e.rel / e.n, abs: e.abs / e.n, hit: e.rounds ? e.hits / e.rounds : 0 }));
    const me = verifyPlayer(q.token);
    const country = q.scope === "country" ? String(q.country || "").toUpperCase() : null;
    if (country) all = all.filter((e) => e.country === country);
    all.sort((a, b) => b.rel - a.rel);
    const rows = all.slice(0, 50).map((e, i) => ({ rank: i + 1, name: e.name, country: e.country, games: e.n, rel: e.rel, abs: e.abs, hit: e.hit, you: e.id === me }));
    const mine = all.findIndex((e) => e.id === me);
    let you = null;
    if (me) {
      const count = games.filter((g) => g.player_id === me).length;
      you = mine >= 0 ? { rank: mine + 1, of: all.length, rel: all[mine].rel, abs: all[mine].abs, games: all[mine].n } : { rank: null, games: Math.min(count, WINDOW), needed: MIN_GAMES };
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ enabled: true, scope: country ? "country" : "global", country, minGames: MIN_GAMES, window: WINDOW, rows, you });
  } catch (e) { console.error("[leaderboard]", e.message); res.status(500).json({ error: "server error" }); }
};
