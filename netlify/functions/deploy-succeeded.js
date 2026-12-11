// One-time (Netlify runs this after a successful deploy): post the "Handover OK" image for Angelica's Solaire opening of
// Dec 11, 2026. The first check said mismatch because AR 674 (BUY 200,000 JPY) was posted at 4:48 AM, 13 minutes after
// Joan's 4:35 AM closing, but was already inside her closing count. Posts only if it now matches.
// Expires at 6:00 PM that day, so later deploys do nothing. Read only; never changes the sheet.
const L = require("./send-report-live");
const H = require("./handover");

const BRANCH = "Solaire", REF = "PSC-MXIC0S1Y-S2WV";
const EXPIRES = Date.parse("2026-12-11T18:00:00+08:00");

exports.handler = async () => {
  if (Date.now() > EXPIRES) return { statusCode: 200, body: "expired" };
  const token = process.env.TELEGRAM_BOT_TOKEN, chatId = process.env.SOLAIRE_TELEGRAM_CHAT_ID, threadId = process.env.SOLAIRE_CASH_COUNT_TOPIC_ID;
  if (!token || !chatId || !threadId) return { statusCode: 200, body: "not configured" };
  try {
    const open = await L.readerRows(BRANCH, { ref: REF });
    if (!open || open.ok !== true || !open.last || !Array.isArray(open.rows)) return { statusCode: 200, body: "opening not found" };
    const closing = await L.readerRows(BRANCH, { type: "Closing", excludeRef: REF, beforeAt: open.last.submittedAt });
    if (!closing || closing.ok !== true || !closing.last || !Array.isArray(closing.rows)) return { statusCode: 200, body: "closing not found" };
    const moved0 = await H.movesBetween(BRANCH, closing.last.submittedAt, open.last.submittedAt).catch(() => ({}));
    const mine = open.rows;
    const fit = H.countedBefore(moved0, open.last.submittedAt, (mv) => L.compareWithClosing(mine, closing.rows, mv), closing.last.submittedAt);
    if (fit.diffs.length) return { statusCode: 200, body: "not matching, nothing posted" };
    const checked = mine.filter(r => L.CHECKED.has(r.category) && closing.rows.some(p => p.key === r.key)).length;
    const ok = await H.sendHandoverOk({ token, chatId, threadId, branch: BRANCH, teller: open.last.teller, closedBy: closing.last.teller,
      closedAt: closing.last.submittedAt, openedAt: open.last.submittedAt, moved: fit.moved, skipped: fit.skipped, checked });
    console.log("handover ok", ok, checked);
    return { statusCode: 200, body: ok ? "posted" : "failed" };
  } catch (e) {
    console.log("handover ok error", e && e.message);
    return { statusCode: 200, body: "error" };
  }
};
