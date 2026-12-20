// Stock board (owner, Dec 12): what each currency the branch has RIGHT NOW (last Cash Count + transactions and Cash Log
// since), with its peso value at the latest BUY rate. Teller login required. Read only.
const { verifyToken, json, requirePost, parseBody } = require("./_auth");
const C = require("./count-check");

exports.handler = async (event) => {
  const wrong = requirePost(event);
  if (wrong) return wrong;
  const who = verifyToken(event.headers.authorization || event.headers.Authorization);
  if (!who) return json(401, { ok: false, error: "Session expired. Please log in again." });
  const body = parseBody(event) || {};
  const branch = String(body.branch || "").trim();
  if (!["Solaire", "Alphaland"].includes(branch)) return json(400, { ok: false, error: "Choose Solaire or Alphaland." });
  if (Array.isArray(who.branches) && who.branches.length && !who.branches.includes(branch)) return json(403, { ok: false, error: "You can only view your own branch." });
  const r = await C.computeExpected(branch, null, { dayStart: true });
  if (!r || !r.expected) return json(200, { ok: false, error: (r && r.warning) || "Could not read the stock right now. Tap Refresh." });
  const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
  const items = Object.entries(r.expected)
    .filter(([cur]) => cur !== "PHP")
    .map(([cur, amount]) => {
      const rate = r.rates && r.rates[cur] ? r.rates[cur].rate : null;
      return { cur, amount: round(amount, 2), rate, rateAt: rate ? r.rates[cur].at : null, php: rate != null ? round(amount * rate, 2) : null };
    })
    .filter(x => Math.abs(x.amount) > 0.004)
    .sort((a, b) => (b.php || 0) - (a.php || 0));
  const phpCash = round(Number(r.expected.PHP || 0), 2);
  const fxPhp = round(items.reduce((t, x) => t + (x.php || 0), 0), 2);
  return json(200, { ok: true, branch, phpCash, fxPhp, total: round(phpCash + fxPhp, 2), items,
    lastCount: r.last ? { at: r.last.at, teller: r.last.teller, type: r.last.type } : null,
    updatedAt: new Date().toISOString() });
};
