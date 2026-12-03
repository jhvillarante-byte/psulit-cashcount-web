// Background function: after an OPENING count, reminds the opening teller (tagged, in PSulit Internal) of the audit
// questions still waiting for an answer at that branch. Called only by send-report-live.js with the reader secret.
const { postAuditQuestionReminder } = require("./send-report-live");

exports.handler = async (event) => {
  let b = {}; try { b = JSON.parse(event.body || "{}"); } catch (_) {}
  if (!process.env.AUDIT_READER_SECRET || b.secret !== process.env.AUDIT_READER_SECRET) return { statusCode: 401, body: "no" };
  const branch = b.branch === "Alphaland" ? "Alphaland" : b.branch === "Solaire" ? "Solaire" : "";
  if (!branch) return { statusCode: 400, body: "bad" };
  try { console.log("audit reminder", branch, await postAuditQuestionReminder({ token: process.env.TELEGRAM_BOT_TOKEN, branch, teller: String(b.teller || "").slice(0, 80) })); }
  catch (e) { console.log("audit reminder error", e && e.message); }
  return { statusCode: 200, body: "ok" };
};
