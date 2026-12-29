// Posts an AR counter alert from the transaction app to PSulit Internal, as an image card (Dec 30, Ms. Jen).
// The transaction app only sends {id}; the alert itself is read back from the transaction app with that random id,
// so this can only post alerts the transaction app really made, and each one only once.
const H = require("./handover");
const O = require("./once");
const { cardSvg } = require("./ar-alert-card");
const TX_APP = process.env.TX_APP_URL || "https://psulit-transactions.netlify.app";

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "POST only" };
  let b; try { b = JSON.parse(event.body || "{}"); } catch (_) { return { statusCode: 400, body: "bad json" }; }
  const id = String(b.id || "");
  if (!/^[a-f0-9]{18}$/.test(id)) return { statusCode: 400, body: "bad id" };
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { statusCode: 500, body: "no bot token" };
  const r = await fetch(`${TX_APP}/api/alert/info?id=${id}`, { signal: AbortSignal.timeout(10000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok || !d.alert) return { statusCode: 404, body: "not found" };
  if (!(await O.claim(event, `internal-alert ${id}`))) return { statusCode: 200, body: "already sent" };
  const a = d.alert, c = a.card || {};
  const card = { kind: c.kind || "reset", branch: String(c.branch || ""), title: String(c.title || "").slice(0, 40), when: String(c.when || "").slice(0, 30),
    rows: (c.rows || []).slice(0, 8).map((x) => [String(x[0]).slice(0, 24), String(x[1]).slice(0, 40)]), note: String(c.note || "").slice(0, 420) };
  const target = await H.internalTarget(token);
  if (!target) return { statusCode: 500, body: "Internal group not found" };
  let png = null;
  try { png = H.renderPng(null, cardSvg(card)); } catch (e) { console.log("internal-alert image failed:", e && e.message); }
  const caption = H.escHtml(String(a.caption || "").slice(0, 1000));
  const sent = (png && await H.sendPhoto(token, { ...target, caption }, png)) || await H.sendText(token, { ...target, text: String(a.fallbackText || a.caption || "").slice(0, 4000) });
  return { statusCode: 200, body: sent ? "sent" : "failed" };
};
