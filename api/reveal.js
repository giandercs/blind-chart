// POST /api/reveal  { token }  -> the hidden answer for that round
const { unseal } = require("./_lib");

module.exports = async (req, res) => {
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const token = body.token || (req.query && req.query.token);
    if (!token) return res.status(400).json({ error: "missing token" });
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(unseal(token));
  } catch (e) {
    res.status(400).json({ error: "invalid token" });
  }
};
