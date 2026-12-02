// One-time (Netlify runs this after a successful deploy): post the recount IMAGE for Irene's Alphaland
// opening recount of Dec 2, 2026 (it was posted as text before the image existed). Expires at 5 PM that day,
// so later deploys do nothing. Read only; never changes the sheet.
const L = require("./send-report-live");
const H = require("./handover");

const BRANCH = "Alphaland", REF = "PSC-MX5HI5JS-J1IV";
const EXPIRES = Date.parse("2026-12-02T17:00:00+08:00");

exports.handler = async () => {
  if (Date.now() > EXPIRES) return { statusCode: 200, body: "expired" };
  const token = process.env.TELEGRAM_BOT_TOKEN, chatId = process.env.ALPHALAND_TELEGRAM_CHAT_ID, threadId = process.env.ALPHALAND_CASH_COUNT_TOPIC_ID;
  if (!token || !chatId || !threadId) return { statusCode: 200, body: "not configured" };
  try {
    const orig = await L.readerRows(BRANCH, { ref: REF });
    if (!orig || orig.ok !== true || !orig.last || !Array.isArray(orig.rows)) return { statusCode: 200, body: "opening not found" };
    const rec = orig.rows.filter(r => /^RECOUNT-/i.test(String(r.key || "")));
    if (!rec.length) return { statusCode: 200, body: "no recount" };
    const mine = rec.map(r => ({ ...r, key: String(r.key).replace(/^RECOUNT-/i, "") }));
    const closing = await L.readerRows(BRANCH, { type: "Closing", excludeRef: REF, beforeAt: orig.last.submittedAt });
    if (!closing || closing.ok !== true || !closing.last || !Array.isArray(closing.rows)) return { statusCode: 200, body: "closing not found" };
    const moved = await H.movesBetween(BRANCH, closing.last.submittedAt, orig.last.submittedAt).catch(() => ({}));
    const still = L.compareWithClosing(mine, closing.rows, moved);
    const items = mine.map(r => {
      const qty = r.category === "Scratch Physical Inventory";
      return { label: L.labelFor(r), currency: r.currency || "", qty, value: L.numOrNull(qty ? r.qty : r.amount) || 0 };
    });
    const note = String((rec[0] && rec[0].notes) || "");
    const m = note.match(/(\d{1,2}):(\d{2}):\d{2}/);
    const at = m ? `${(Number(m[1]) % 12) || 12}:${m[2]} ${Number(m[1]) < 12 ? "AM" : "PM"}` : "3:18 PM";
    const teller = orig.last.teller, closedBy = closing.last.teller;
    const caption = still.length
      ? `🔁 <b>Opening recount — ${BRANCH}</b>\n⚠️ Still not matching. ${closedBy} and ${teller}, please both explain.`
      : `🔁 <b>Opening recount — ${BRANCH}</b>\n✅ Handover OK after the recount.`;
    const sent = await H.sendRecountResult({ token, chatId, threadId, caption, fallbackText: caption.replace(/<[^>]+>/g, ""),
      data: { branch: BRANCH, teller, ref: REF, recountedAt: at, closedBy, items, still } });
    console.log("recount image", sent, items.length, still.length);
    return { statusCode: 200, body: sent ? "posted" : "failed" };
  } catch (e) {
    console.log("recount image error", e && e.message);
    return { statusCode: 200, body: "error" };
  }
};
