// Every 5 minutes: if a branch's latest OPENING still does not match the last closing (after the transactions posted
// between the two counts) and the teller has not recounted yet, remind them again in PSulit Internal only (teller tagged; no private message, not the Cash Count topic). Stops as soon as the recount is done, a newer Closing is posted, or 12 hours have passed.
// Scheduled in netlify.toml. Read only; never changes the sheet.
const L = require("./send-report-live");
const H = require("./handover");

const FIRST_AFTER_MIN = 5, STOP_AFTER_MIN = 12 * 60;

async function checkBranch(branch, token) {
  const chatId = branch === "Alphaland" ? process.env.ALPHALAND_TELEGRAM_CHAT_ID : process.env.SOLAIRE_TELEGRAM_CHAT_ID;
  const threadId = branch === "Alphaland" ? process.env.ALPHALAND_CASH_COUNT_TOPIC_ID : process.env.SOLAIRE_CASH_COUNT_TOPIC_ID;
  const open = await L.readerRows(branch, { type: "Opening" });
  if (!open || open.ok !== true || !open.last || !Array.isArray(open.rows) || !open.rows.length) return "no opening";
  const openAt = H.stamp(open.last.submittedAt), ref = String(open.last.reference || "");
  if (!openAt || !ref) return "no time";
  const minutes = Math.floor((Date.now() - H.stampMs(openAt)) / 60000);
  if (minutes < FIRST_AFTER_MIN || minutes > STOP_AFTER_MIN) return `outside window (${minutes} min)`;
  if (open.rows.some(r => /^RECOUNT-/i.test(String(r.key || "")))) return "recounted";
  const lastClose = await L.readerRows(branch, { type: "Closing" });
  if (lastClose && lastClose.last && H.stamp(lastClose.last.submittedAt) > openAt) return "closed since";
  const closing = await L.readerRows(branch, { type: "Closing", excludeRef: ref, beforeAt: open.last.submittedAt });
  if (!closing || closing.ok !== true || !closing.last || !Array.isArray(closing.rows)) return "no closing";
  if (!H.isNightToMorning(open.last.shift, closing.last.shift, closing.last.submittedAt, open.last.submittedAt)) return "not night closing to morning opening";
  const moved = await H.movesBetween(branch, closing.last.submittedAt, open.last.submittedAt);
  const diffs = L.compareWithClosing(open.rows, closing.rows, moved);
  if (!diffs.length) return "matched";
  const r = await H.sendHandoverAlert({ token, chatId, threadId, branch, teller: open.last.teller, ref, closedBy: closing.last.teller,
    closedAt: closing.last.submittedAt, openedAt: open.last.submittedAt, diffs, moved, internal: false, reminder: { minutes } });
  return `reminded (${JSON.stringify(r)})`;
}

exports.handler = async () => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.AUDIT_READER_URL || !process.env.AUDIT_READER_SECRET) return { statusCode: 200, body: "not configured" };
  const out = {};
  for (const b of ["Solaire", "Alphaland"]) { try { out[b] = await checkBranch(b, token); } catch (e) { out[b] = "error: " + (e && e.message || e); } }
  console.log("handover-remind", JSON.stringify(out));
  return { statusCode: 200, body: JSON.stringify(out) };
};
