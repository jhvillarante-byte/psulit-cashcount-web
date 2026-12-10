// LottoMatik wallet reminder (owner, Dec 10): every 3 hours while Alphaland is open, remind the teller on duty to check the
// LottoMatik wallet and tell Ms. Jen if it is ₱4,000 or lower so she can top up. Goes to the Alphaland Cash Count topic (teller
// tagged) and to PSulit Internal. Skipped when the branch is already closed (the last count is a Closing).
// Schedule in netlify.toml (UTC): 12 PM, 3 PM, 6 PM, 9 PM, 12 AM, 3 AM Manila. Read only.
const L = require("./send-report-live");
const H = require("./handover");

exports.handler = async () => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.AUDIT_READER_URL || !process.env.AUDIT_READER_SECRET) return { statusCode: 200, body: "not configured" };
  const chatId = process.env.ALPHALAND_TELEGRAM_CHAT_ID, threadId = process.env.ALPHALAND_CASH_COUNT_TOPIC_ID;
  try {
    const open = await L.readerRows("Alphaland", { type: "Opening" });
    const close = await L.readerRows("Alphaland", { type: "Closing" });
    const openAt = open && open.last ? H.stamp(open.last.submittedAt) : "";
    const closeAt = close && close.last ? H.stamp(close.last.submittedAt) : "";
    if (!openAt) return { statusCode: 200, body: "no opening found" };
    if (closeAt && closeAt > openAt) return { statusCode: 200, body: "closed, no reminder" };
    const tag = await H.tagHtml(open.last.teller);
    const text = `🔔 ${tag} <b>LottoMatik wallet check</b>\nPlease check the LottoMatik wallet balance now. If it is <b>₱4,000 or lower</b>, tell Ms. Jen right away so she can top up.`;
    const sent = [];
    if (chatId && threadId) sent.push(await H.sendText(token, { chat_id: chatId, message_thread_id: Number(threadId), text, parse_mode: "HTML" }));
    const it = await H.internalTarget(token);
    if (it) sent.push(await H.sendText(token, { ...it, text, parse_mode: "HTML" }));
    console.log("wallet-remind", JSON.stringify(sent));
    return { statusCode: 200, body: JSON.stringify({ sent }) };
  } catch (e) {
    console.log("wallet-remind error", e && e.message);
    return { statusCode: 200, body: "error: " + (e && e.message || e) };
  }
};
