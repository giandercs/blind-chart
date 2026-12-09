// GET /api/health -> what price data this deployment has
const fs = require("fs"), path = require("path");
const { UNIVERSE, fetchDaily } = require("./_lib");
const { enabled, probe } = require("./_db");
module.exports = async (req, res) => {
  let idx = null;
  try { idx = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "_index.json"), "utf8")); } catch (e) {}
  const out = { dataUpdated: idx && idx.updated, symbolsWithData: idx ? idx.symbols.length : 0, playable: UNIVERSE.length };
  try { const d = await fetchDaily("^GSPC"); out.sp500 = { rows: d.rows.length, first: d.rows[0].d, last: d.rows.at(-1).d }; }
  catch (e) { out.error = e.message; }
  out.database = enabled() ? await probe() : { configured: false };
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(out);
};
