// POST /api/finish { picks: [{token, act, conv}], player?: <device token> }
// The server scores the game itself from the sealed answers, saves it, and only now reveals the answers.
const { unseal } = require("./_lib");
const { enabled, db } = require("./_db");
const { signPlayer, verifyPlayer } = require("./_auth");
const { scoreCall } = require("./_score");

const TTL = 6 * 3600 * 1000;
const body = (req) => (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {});

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  let b; try { b = body(req); } catch (e) { return res.status(400).json({ error: "bad json" }); }
  const picks = b.picks;
  if (!Array.isArray(picks) || ![5, 10, 20].includes(picks.length)) return res.status(400).json({ error: "bad picks" });

  const rounds = [];
  for (const p of picks) {
    if (!p || (p.act !== "buy" && p.act !== "short") || ![1, 2, 3].includes(p.conv)) return res.status(400).json({ error: "bad pick" });
    let a; try { a = unseal(String(p.token)); } catch (e) { return res.status(400).json({ error: "bad token" }); }
    if (!a.gid || !a.nonce || Date.now() - a.iat > TTL) return res.status(400).json({ error: "expired round" });
    rounds.push({ a, p });
  }
  const gid = rounds[0].a.gid;
  const idxs = new Set(rounds.map((r) => r.a.idx));
  if (!rounds.every((r) => r.a.gid === gid) || idxs.size !== rounds.length || ![...idxs].every((i) => i >= 0 && i < rounds.length))
    return res.status(400).json({ error: "rounds do not belong to one game" });
  rounds.sort((x, y) => x.a.idx - y.a.idx);

  const sc = rounds.map(({ a, p }) => ({ you: scoreCall(a, p.act, p.conv), bot: scoreCall(a, a.bot.act, a.bot.conv) }));
  const sum = (who, k) => sc.reduce((t, r) => t + r[who][k], 0);
  const totals = { youRel: sum("you", "rel"), youAbs: sum("you", "abs"), botRel: sum("bot", "rel"), botAbs: sum("bot", "abs") };

  let saved = false, playerToken = null, player = null;
  if (enabled()) {
    try {
      if (!(await db.markNonces(rounds.map((r) => r.a.nonce)))) return res.status(409).json({ error: "this game was already submitted" });
      let pid = verifyPlayer(b.player), row = pid ? await db.getPlayer(pid) : null;
      if (!row) {
        const c = String(req.headers["x-vercel-ip-country"] || "").toUpperCase();
        row = await db.createPlayer(/^[A-Z]{2}$/.test(c) ? c : null);
        playerToken = signPlayer(row.id);
      }
      if ((await db.countRecentGames(row.id, new Date(Date.now() - 3600e3).toISOString())) >= 40) return res.status(429).json({ error: "too many games this hour" });
      // a game only counts for the leaderboard when it is balanced (the server dealt it that way, so this is a guard)
      const ups = rounds.filter((r) => r.a.fwdReturn > 0).length;
      if (Math.abs(ups - (rounds.length - ups)) <= 1) {
        await db.insertGame({ player_id: row.id, rounds: rounds.length, total_rel: totals.youRel, total_abs: totals.youAbs, bot_rel: totals.botRel, bot_abs: totals.botAbs,
          hits_rel: sc.filter((r) => r.you.rightRel).length, hits_abs: sc.filter((r) => r.you.rightAbs).length,
          win_rel: sc.reduce((t, r) => t + Math.max(0, r.you.rel), 0), loss_rel: sc.reduce((t, r) => t + Math.max(0, -r.you.rel), 0) });
        saved = true;
        // log every call for the player's stats page (needs the calls table; a failure here never blocks the game)
        try {
          await db.insertCalls(rounds.map(({ a: ans, p: pk }) => {
            const c = ans.checks || {}, f = ans.feat || {};
            return { player_id: row.id, game_id: gid, idx: ans.idx, symbol: ans.symbol, index_name: ans.indexName, act: pk.act, conv: pk.conv,
              r3: c[3] ? c[3].fwdReturn : null, i3: c[3] ? c[3].idxFwdReturn : null, r6: c[6] ? c[6].fwdReturn : null, i6: c[6] ? c[6].idxFwdReturn : null,
              r12: ans.fwdReturn, i12: ans.idxFwdReturn,
              f_ret2y: f.ret2y ?? null, f_offhigh: f.offHigh ?? null, f_stretch: f.stretch ?? null, f_rs6m: f.rs6m ?? null, f_vol: f.vol ?? null, f_voltrend: f.volTrend ?? null };
          }));
        } catch (e) { console.error("[finish] calls", e.message); }
      }
      player = { username: row.username || null, country: row.country || null };
    } catch (e) { console.error("[finish]", e.message); }
  }
  const answers = rounds.map(({ a }) => { const { nonce, gid: _g, idx, iat, ...rest } = a; return rest; });
  res.status(200).json({ answers, scores: sc, totals, saved, player, playerToken });
};
