// 2:00 PM Manila, Monday to Friday (owner, Dec 10): post each branch's PHP cash in the Forex drawer to the PSulit Internal
// group, so the tellers contact the USD buyers or Sheba before 3 PM. The PHP is the last cash count plus the transactions
// and Cash Log entries posted since (same figure the Cash Count app checks against). Scheduled in netlify.toml.
// Read only; never changes the sheet.
const C = require("./count-check");
const H = require("./handover");
const L = require("./send-report-live");

const peso = (n) => "₱" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

exports.handler = async () => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.AUDIT_READER_URL || !process.env.AUDIT_READER_SECRET) return { statusCode: 200, body: "not configured" };
  // weekdays only (the schedule already says Mon–Fri; this guards a late run that slips past midnight)
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", weekday: "short" }).format(new Date());
  if (day === "Sat" || day === "Sun") return { statusCode: 200, body: "weekend" };

  const lines = [], out = {};
  for (const branch of ["Solaire", "Alphaland"]) {
    let r = null;
    try { r = await C.computeExpected(branch); } catch (e) { r = { warning: String(e && e.message || e) }; }
    if (r && r.expected && Number.isFinite(Number(r.expected.PHP))) {
      out[branch] = r.expected.PHP;
      lines.push(`${branch} has <b>${peso(r.expected.PHP)}</b>`);
    } else {
      out[branch] = "unavailable: " + (r && r.warning || "no data");
      lines.push(`${branch}: <i>PHP not available right now</i>`);
    }
  }
  const text = `💰 <b>PHP cash on hand — 2:00 PM</b>\n\n${lines.join("\n")}\n\nPlease contact the USD buyers or Sheba before 3 PM.`;

  const target = await H.internalTarget(token);
  if (!target) { console.log("php-alert: PSulit Internal chat not found", JSON.stringify(out)); return { statusCode: 200, body: "no internal chat" }; }
  let sent = false;
  try { const res = await L.tgSend(token, { ...target, text, parse_mode: "HTML", disable_web_page_preview: true }); const d = await res.json().catch(() => ({})); sent = !!(res.ok && d.ok); } catch (_) {}
  console.log("php-alert", JSON.stringify({ sent, out }));
  return { statusCode: 200, body: JSON.stringify({ sent, out }) };
};
