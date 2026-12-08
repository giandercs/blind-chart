// Shared helpers: stock universe, price files in data/, round token crypto.
const crypto = require("crypto");

const fs = require("fs");
const path = require("path");

// Price history is pre-downloaded into data/ by the GitHub Action (scripts/fetch_data.py).
const DATA = path.join(process.cwd(), "data");
const readJSON = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));
const zlib = require("zlib");
const fname = (sym) => sym.replace("^", "_").replace(/\./g, "_") + ".json";
function readRecord(sym) {
  const f = path.join(DATA, fname(sym));
  if (fs.existsSync(f + ".gz")) return JSON.parse(zlib.gunzipSync(fs.readFileSync(f + ".gz")).toString("utf8"));
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

const U = require("../scripts/universe.json");
let available = null, names = {};
try { available = new Set(readJSON("_index.json").symbols); } catch (e) {}
for (const st of U.stocks) if (st.name) names[st.symbol] = st.name;
try { Object.assign(names, readJSON("_names.json")); } catch (e) {}

const UNIVERSE = U.stocks
  .filter((s) => !available || available.has(s.symbol))
  .map((s) => ({ ...s, indexName: U.indices[s.index] }));

const cache = new Map();
async function fetchDaily(symbol) {
  if (cache.has(symbol)) return cache.get(symbol);
  let rec;
  try { rec = readRecord(symbol); }
  catch (e) { throw new Error(`no price file for ${symbol} (has the "Refresh price data" GitHub Action run yet?)`); }
  const rows = new Array(rec.t.length);
  let day = 0;
  for (let i = 0; i < rec.t.length; i++) {
    day += rec.t[i];
    const c = rec.c[i];
    // open/high/low are stored as bp vs close; older files without them fall back to the close
    let o = rec.o ? c * (1 + rec.o[i] / 1e4) : c, h = rec.h ? c * (1 + rec.h[i] / 1e4) : c, l = rec.l ? c * (1 + rec.l[i] / 1e4) : c;
    h = Math.max(h, o, c); l = Math.min(l, o, c);
    rows[i] = { d: new Date(day * 86400000).toISOString().slice(0, 10), c, o, h, l, v: rec.v[i] };
  }
  const data = { rows, name: (rec.name && rec.name !== symbol ? rec.name : null) || names[symbol] || symbol, currency: rec.currency };
  cache.set(symbol, data);
  return data;
}

function key() {
  return crypto.createHash("sha256").update(process.env.GAME_SECRET || "local-dev-secret-change-me").digest();
}
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64url");
}
function unseal(tok) {
  const b = Buffer.from(tok, "base64url");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"));
}

module.exports = { UNIVERSE, fetchDaily, seal, unseal };
