// Player identity without email: a signed device token, plus an optional recovery code for logging in elsewhere.
const crypto = require("crypto");
const secret = () => crypto.createHash("sha256").update("player:" + (process.env.GAME_SECRET || "local-dev-secret-change-me")).digest();
const b64 = (b) => Buffer.from(b).toString("base64url");

function signPlayer(pid) {
  const body = b64(JSON.stringify({ p: pid, v: 1 }));
  return body + "." + crypto.createHmac("sha256", secret()).update(body).digest("base64url");
}
function verifyPlayer(tok) {
  try {
    const [body, sig] = String(tok || "").split(".");
    const want = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
    if (!sig || sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
    return JSON.parse(Buffer.from(body, "base64url").toString()).p || null;
  } catch (e) { return null; }
}

const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no look-alike characters
function newCode() {
  const bytes = crypto.randomBytes(12); let s = "";
  for (let i = 0; i < 12; i++) { s += ALPHA[bytes[i] % 32]; if (i % 4 === 3 && i < 11) s += "-"; }
  return s;
}
const normCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
function hashCode(code, salt) { return crypto.scryptSync(normCode(code), salt, 32).toString("hex"); }
function checkCode(code, salt, hash) {
  const a = Buffer.from(hashCode(code, salt), "hex"), b = Buffer.from(hash || "", "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { signPlayer, verifyPlayer, newCode, hashCode, checkCode };
