// Shared helpers: stock universe, Yahoo Finance fetch, round token crypto.
const crypto = require("crypto");

// Current S&P 500 constituents (US) — a broad cross-section, not just mega caps.
const US = `AAPL MSFT NVDA AMZN GOOGL META TSLA BRK-B JPM V MA JNJ WMT PG XOM CVX KO PEP MRK PFE ABBV LLY UNH HD LOW
MCD NKE SBUX DIS NFLX CMCSA T VZ INTC AMD QCOM TXN AVGO CSCO ORCL IBM ADBE CRM INTU NOW AMAT MU LRCX KLAC ADI
BA CAT DE GE HON MMM UPS FDX UNP CSX NSC LMT RTX GD NOC F GM BAC WFC C GS MS SCHW AXP BLK SPGI MMC AIG MET PRU
COF USB PNC TFC BK SLB COP EOG OXY HAL DVN MPC VLO PSX KMI WMB NEE DUK SO D AEP EXC SRE PLD AMT CCI EQIX SPG O
PSA WELL TGT COST DG DLTR ROST TJX BBY EBAY ULTA WSM KR GIS CPB KHC MDLZ HSY CL KMB EL CLX MO PM STZ TAP BKNG
MAR HLT RCL CCL NCLH UAL DAL LUV EXPE ABT TMO DHR MDT SYK BSX ISRG BDX ZBH BIIB GILD AMGN REGN VRTX MRNA CVS
CI HUM CNC FIS PYPL GPN WDC STX HPQ HPE ANET FTNT PANW ENPH FSLR ALB MOS CF NUE FCX NEM DOW DD LYB IP WY APA
HAS MGM WYNN LVS CZR DPZ CMG YUM DRI ORLY AZO GPC POOL LEN DHI PHM NVR MHK WHR TSCO AAL`.split(/\s+/).filter(Boolean);

// S&P/TSX Composite constituents (Canada), Yahoo ".TO" symbols.
const CA = `RY TD BNS BMO CM NA MFC SLF GWO IFC POW BN BAM ENB TRP PPL CNQ SU CVE IMO TOU ARX CNR CP TFII WCN SHOP CSU
OTEX GIB-A DSG KXS LSPD BCE T RCI-B QBR-B ATD L MRU DOL CTC-A CCL-B SAP WN NTR TECK-B ABX AEM FNV WPM K CCO FM
LUN IVN FTS EMA H AQN CU WSP STN CAE BBD-B AC TIH MG ATZ GIL QSR MTL TOY WEED ACO-X CPX TA FFH X EFN CIGI
BYD PKI GFL CAR-UN REI-UN SJ IAG WFG CLS BB DOO`.split(/\s+/).filter(Boolean).map((s) => s + ".TO");

const UNIVERSE = [
  ...US.map((s) => ({ symbol: s, index: "^GSPC", indexName: "S&P 500", exchange: "US" })),
  ...CA.map((s) => ({ symbol: s, index: "^GSPTSE", indexName: "S&P/TSX Composite", exchange: "TSX" })),
];

const cache = new Map(); // warm-lambda cache: symbol -> {t, rows}

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";
let session = null; // { cookie, crumb, t }

// Yahoo increasingly rejects cookie-less requests from cloud IPs: get a cookie + crumb like a browser would.
async function getSession(force) {
  if (session && !force && Date.now() - session.t < 30 * 60e3) return session;
  const r1 = await fetch("https://fc.yahoo.com", { headers: { "User-Agent": UA }, redirect: "manual" });
  const raw = typeof r1.headers.getSetCookie === "function" ? r1.headers.getSetCookie() : [r1.headers.get("set-cookie") || ""];
  const cookie = raw.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
  const r2 = await fetch("https://query2.finance.yahoo.com/v1/test/getcrumb", { headers: { "User-Agent": UA, Cookie: cookie } });
  const crumb = (await r2.text()).trim();
  if (!r2.ok || !crumb || crumb.includes("<")) throw new Error(`crumb ${r2.status}`);
  session = { cookie, crumb, t: Date.now() };
  return session;
}

async function tryChart(url, headers) {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json", ...headers } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  const res = j?.chart?.result?.[0];
  if (!res || !res.timestamp) throw new Error(j?.chart?.error?.description || "empty result");
  return res;
}

async function fetchDaily(symbol) {
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.t < 6 * 3600e3) return hit.data;
  const path = `/v8/finance/chart/${encodeURIComponent(symbol)}?range=max&interval=1d&events=div%2Csplit&includeAdjustedClose=true`;
  const errors = [];
  let res = null;
  // 1) plain request on both hosts, 2) with cookie + crumb, 3) refreshed cookie + crumb
  for (const host of ["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"]) {
    try { res = await tryChart(host + path, {}); break; } catch (e) { errors.push(`${host.slice(8, 14)} plain: ${e.message}`); }
  }
  for (const force of [false, true]) {
    if (res) break;
    try {
      const s = await getSession(force);
      res = await tryChart(`https://query2.finance.yahoo.com${path}&crumb=${encodeURIComponent(s.crumb)}`, { Cookie: s.cookie });
    } catch (e) { errors.push(`crumb${force ? " (refresh)" : ""}: ${e.message}`); }
  }
  if (!res) {
    const msg = `${symbol}: ${errors.join(" | ")}`;
    console.error("[yahoo]", msg);
    throw new Error(msg);
  }
  const q = res.indicators.quote[0];
  const adj = res.indicators.adjclose?.[0]?.adjclose || q.close;
  const rows = [];
  for (let i = 0; i < res.timestamp.length; i++) {
    const c = adj[i], v = q.volume?.[i];
    if (c == null || !isFinite(c) || c <= 0) continue;
    rows.push({ d: new Date(res.timestamp[i] * 1000).toISOString().slice(0, 10), c, v: v || 0 });
  }
  const data = { rows, name: res.meta.longName || res.meta.shortName || symbol, currency: res.meta.currency };
  cache.set(symbol, { t: Date.now(), data });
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
