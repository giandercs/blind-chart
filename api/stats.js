// GET /api/stats?token=<device token> -> the signed-in player's private stats page (only their own calls)
const { enabled, db } = require("./_db");
const { verifyPlayer } = require("./_auth");
const { insights } = require("./_insights");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!enabled()) return res.status(200).json({ enabled: false });
  const pid = verifyPlayer((req.query || {}).token);
  if (!pid) return res.status(401).json({ error: "Play a game first, or log in, to see your stats." });
  try {
    const [player, mine, everyone] = await Promise.all([db.getPlayer(pid), db.playerCalls(pid), db.allCalls()]);
    res.status(200).json({ enabled: true, player: player ? { username: player.username || null } : null, ...insights(mine, everyone) });
  } catch (e) {
    console.error("[stats]", e.message);
    // most likely the calls table hasn't been created yet
    res.status(200).json({ enabled: true, ready: false, calls: 0, needed: 20, setup: true });
  }
};
