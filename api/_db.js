// Data-access layer. Backends: Supabase (PostgREST over fetch, service key, server-side only) or an
// in-memory store for local tests (DB_MODE=memory). With neither configured the game still plays; nothing is saved.
const crypto = require("crypto");
const SB_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || "";
const MEMORY = process.env.DB_MODE === "memory";
const enabled = () => MEMORY || !!(SB_URL && SB_KEY);

async function rest(method, path, body, prefer) {
  const res = await fetch(`${SB_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SB_KEY,
      // legacy service_role keys are JWTs and go in Authorization too; the newer sb_secret_ keys are sent as apikey only
      ...(SB_KEY.startsWith("sb_") ? {} : { Authorization: `Bearer ${SB_KEY}` }),
      "Content-Type": "application/json", ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch (e) {}
  return { status: res.status, ok: res.ok, json };
}

const mem = { players: new Map(), games: [], nonces: new Set(), calls: [] };
const sb = {
  async createPlayer(country) {
    const r = await rest("POST", "players", { country }, "return=representation");
    if (!r.ok) throw new Error("db createPlayer " + r.status);
    return r.json[0];
  },
  async getPlayer(id) {
    const r = await rest("GET", `players?id=eq.${encodeURIComponent(id)}&select=*`);
    return r.ok && r.json && r.json[0] || null;
  },
  async getPlayerByName(name) {
    const r = await rest("GET", `players?username_lower=eq.${encodeURIComponent(name.toLowerCase())}&select=*`);
    return r.ok && r.json && r.json[0] || null;
  },
  async patchPlayer(id, patch) {
    const r = await rest("PATCH", `players?id=eq.${encodeURIComponent(id)}`, patch, "return=minimal");
    return r.ok;
  },
  async claimName(id, patch) {   // only succeeds while the player has no name yet; unique on username_lower
    const r = await rest("PATCH", `players?id=eq.${encodeURIComponent(id)}&username=is.null`, { ...patch, username_lower: patch.username.toLowerCase() }, "return=representation");
    if (r.status === 409) return { taken: true };
    if (!r.ok) throw new Error("db claimName " + r.status);
    return r.json && r.json.length ? { ok: true } : { already: true };
  },
  async markNonces(nonces) {     // false if any was already used (whole insert is atomic)
    const r = await rest("POST", "used_tokens", nonces.map((nonce) => ({ nonce })), "return=minimal");
    if (r.status === 409) return false;
    if (!r.ok) throw new Error("db markNonces " + r.status);
    return true;
  },
  async countRecentGames(pid, sinceISO) {
    const r = await rest("GET", `games?player_id=eq.${encodeURIComponent(pid)}&created_at=gte.${encodeURIComponent(sinceISO)}&select=id`);
    return r.ok ? r.json.length : 0;
  },
  async insertGame(row) {
    let r = await rest("POST", "games", row, "return=minimal");
    // database not migrated yet for slugging columns: save the game without them
    if (!r.ok && r.status === 400 && ("win_rel" in row || "loss_rel" in row)) {
      const { win_rel, loss_rel, ...rest2 } = row;
      r = await rest("POST", "games", rest2, "return=minimal");
    }
    if (!r.ok) throw new Error("db insertGame " + r.status);
  },
  async countGames(pid) {
    const r = await rest("GET", `games?player_id=eq.${encodeURIComponent(pid)}&select=id`);
    return r.ok ? r.json.length : 0;
  },
  async recentGames() {
    const q = (cols) => rest("GET", `games?select=player_id,rounds,total_rel,total_abs,hits_rel,hits_abs,${cols}created_at,players!inner(username,country)&players.username=not.is.null&order=created_at.desc&limit=4000`);
    let r = await q("win_rel,loss_rel,");
    if (!r.ok && r.status === 400) r = await q("");   // slugging columns not added yet
    if (!r.ok) throw new Error("db recentGames " + r.status);
    return r.json.map((g) => ({ player_id: g.player_id, rounds: g.rounds, total_rel: +g.total_rel, total_abs: +g.total_abs, hits_rel: +g.hits_rel || 0, hits_abs: +g.hits_abs || 0, win_rel: g.win_rel == null ? null : +g.win_rel, loss_rel: g.loss_rel == null ? null : +g.loss_rel, created_at: g.created_at, username: g.players.username, country: g.players.country }));
  },
  // one row per call, for the player's stats page. Throws if the calls table is missing (caller logs it).
  async insertCalls(rows) {
    const r = await rest("POST", "calls", rows, "return=minimal");
    if (!r.ok) throw new Error("db insertCalls " + r.status);
  },
  async playerCalls(pid) {
    const r = await rest("GET", `calls?player_id=eq.${encodeURIComponent(pid)}&select=act,conv,index_name,r3,i3,r6,i6,r12,i12,f_ret2y,f_offhigh,f_stretch,f_rs6m,f_vol,f_voltrend,created_at&order=created_at.desc&limit=3000`);
    if (!r.ok) throw new Error("db playerCalls " + r.status);
    return r.json;
  },
  async allCalls() {   // everyone's calls: base rates for "what charts like this actually did"
    const r = await rest("GET", "calls?select=index_name,r3,i3,r6,i6,r12,i12,f_ret2y,f_offhigh,f_stretch,f_rs6m,f_vol,f_voltrend&order=created_at.desc&limit=20000");
    if (!r.ok) throw new Error("db allCalls " + r.status);
    return r.json;
  },
};
const memory = {
  async createPlayer(country) { const p = { id: crypto.randomUUID(), country, username: null, username_lower: null, recovery_hash: null, recovery_salt: null, fail_count: 0, fail_at: null }; mem.players.set(p.id, p); return p; },
  async getPlayer(id) { return mem.players.get(id) || null; },
  async getPlayerByName(n) { return [...mem.players.values()].find((p) => p.username_lower === n.toLowerCase()) || null; },
  async patchPlayer(id, patch) { Object.assign(mem.players.get(id), patch); return true; },
  async claimName(id, patch) {
    const p = mem.players.get(id); if (p.username) return { already: true };
    if ([...mem.players.values()].some((q) => q.username_lower === patch.username.toLowerCase())) return { taken: true };
    Object.assign(p, patch, { username_lower: patch.username.toLowerCase() }); return { ok: true };
  },
  async markNonces(ns) { if (ns.some((n) => mem.nonces.has(n))) return false; ns.forEach((n) => mem.nonces.add(n)); return true; },
  async countRecentGames(pid, since) { return mem.games.filter((g) => g.player_id === pid && g.created_at >= since).length; },
  async insertGame(row) { mem.games.push({ ...row, created_at: new Date().toISOString() }); },
  async countGames(pid) { return mem.games.filter((g) => g.player_id === pid).length; },
  async insertCalls(rows) { rows.forEach((r) => mem.calls.push({ ...r, created_at: new Date().toISOString() })); },
  async playerCalls(pid) { return mem.calls.filter((c) => c.player_id === pid).reverse(); },
  async allCalls() { return mem.calls.slice().reverse(); },
  async recentGames() {
    return mem.games.filter((g) => mem.players.get(g.player_id).username).slice().reverse()
      .map((g) => ({ ...g, username: mem.players.get(g.player_id).username, country: mem.players.get(g.player_id).country }));
  },
};

// Safe diagnostics for /api/health: which tables answer and with what HTTP status (never the keys).
async function probe() {
  if (MEMORY) return { configured: true, mode: "memory" };
  const out = { configured: true, urlLooksRight: /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(SB_URL), keyKind: SB_KEY.startsWith("sb_secret_") ? "secret" : SB_KEY.startsWith("sb_publishable_") ? "PUBLISHABLE (wrong key)" : SB_KEY.startsWith("eyJ") ? "jwt" : "unknown" };
  for (const t of ["players", "games", "used_tokens", "calls"]) {
    try { const r = await rest("GET", `${t}?select=*&limit=1`); out[t] = r.status + (r.ok ? " ok" : " " + String((r.json && (r.json.message || r.json.hint)) || "").slice(0, 120)); }
    catch (e) { out[t] = "fetch failed: " + String(e.message).slice(0, 80); }
  }
  return out;
}

module.exports = { enabled, probe, db: MEMORY ? memory : sb };
