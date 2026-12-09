// POST /api/player { action: "me" | "claim" | "login", ... }
const { enabled, db } = require("./_db");
const { signPlayer, verifyPlayer, newCode, hashCode, checkCode } = require("./_auth");
const crypto = require("crypto");

const body = (req) => (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {});
const NAME = /^[A-Za-z0-9_]{3,16}$/;

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!enabled()) return res.status(200).json({ enabled: false });
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  let b; try { b = body(req); } catch (e) { return res.status(400).json({ error: "bad json" }); }
  try {
    if (b.action === "me") {
      const pid = verifyPlayer(b.token), row = pid && (await db.getPlayer(pid));
      if (!row) return res.status(200).json({ enabled: true, player: null });
      return res.status(200).json({ enabled: true, player: { username: row.username, country: row.country, games: await db.countGames(row.id) } });
    }
    if (b.action === "claim") {
      const pid = verifyPlayer(b.token), row = pid && (await db.getPlayer(pid));
      if (!row) return res.status(401).json({ error: "play a game first, then claim your name" });
      const username = String(b.username || "").trim();
      if (!NAME.test(username)) return res.status(400).json({ error: "3-16 letters, numbers or underscores" });
      const country = /^[A-Z]{2}$/.test(String(b.country || "")) ? b.country : row.country;
      const code = newCode(), salt = crypto.randomBytes(16).toString("hex");
      const r = await db.claimName(row.id, { username, country, recovery_salt: salt, recovery_hash: hashCode(code, salt) });
      if (r.taken) return res.status(409).json({ error: "that name is taken" });
      if (r.already) return res.status(409).json({ error: "this player already has a name" });
      return res.status(200).json({ username, country, code });
    }
    if (b.action === "login") {
      const row = await db.getPlayerByName(String(b.username || ""));
      const bad = () => res.status(401).json({ error: "wrong name or code" });
      if (!row) return bad();
      const now = Date.now(), since = row.fail_at ? now - new Date(row.fail_at).getTime() : Infinity;
      if (row.fail_count >= 8 && since < 3600e3) return res.status(429).json({ error: "too many tries, wait an hour" });
      if (!checkCode(b.code, row.recovery_salt, row.recovery_hash)) {
        await db.patchPlayer(row.id, { fail_count: since < 3600e3 ? row.fail_count + 1 : 1, fail_at: new Date().toISOString() });
        return bad();
      }
      if (row.fail_count) await db.patchPlayer(row.id, { fail_count: 0 });
      return res.status(200).json({ token: signPlayer(row.id), player: { username: row.username, country: row.country } });
    }
    res.status(400).json({ error: "unknown action" });
  } catch (e) { console.error("[player]", e.message); res.status(500).json({ error: "server error" }); }
};
