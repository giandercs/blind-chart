// GET /api/health -> tries one stock + one index and reports exactly what happened
const { fetchDaily } = require("./_lib");
module.exports = async (req, res) => {
  const out = {};
  for (const s of ["AAPL", "^GSPC", "RY.TO", "^GSPTSE"]) {
    const t = Date.now();
    try { const d = await fetchDaily(s); out[s] = { ok: true, rows: d.rows.length, first: d.rows[0]?.d, last: d.rows.at(-1)?.d, ms: Date.now() - t }; }
    catch (e) { out[s] = { ok: false, error: e.message, ms: Date.now() - t }; }
  }
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(out);
};
