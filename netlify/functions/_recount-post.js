// Posts the RECOUNT result (image + caption) for an Opening, built only from the recount rows already in the live sheet.
// Used by recount-post-background (right after a teller's recount is saved) and by the one-time deploy hook.
const L = require("./send-report-live");
const H = require("./handover");

async function recountState(branch, ref) {
  const orig = await L.readerRows(branch, { ref });
  if (!orig || orig.ok !== true || !orig.last || !Array.isArray(orig.rows)) return { error: "opening not found" };
  const rec = orig.rows.filter(r => /^RECOUNT-/i.test(String(r.key || "")));
  if (!rec.length) return { error: "no recount" };
  const mine = rec.map(r => ({ ...r, key: String(r.key).replace(/^RECOUNT-/i, "") }));
  const closing = await L.readerRows(branch, { type: "Closing", excludeRef: ref, beforeAt: orig.last.submittedAt });
  if (!closing || closing.ok !== true || !closing.last || !Array.isArray(closing.rows)) return { error: "closing not found" };
  const moved0 = await H.movesBetween(branch, closing.last.submittedAt, orig.last.submittedAt).catch(() => ({}));
  const fit = H.countedBefore(moved0, orig.last.submittedAt, (mv) => L.compareWithClosing(orig.rows, closing.rows, mv), closing.last.submittedAt);
  const moved = fit.moved;
  const still = L.compareWithClosing(mine, closing.rows, moved);
  const items = mine.map(r => {
    const qty = r.category === "Scratch Physical Inventory";
    return { label: L.labelFor(r), currency: r.currency || "", qty, value: L.numOrNull(qty ? r.qty : r.amount) || 0 };
  });
  const note = String((rec[0] && rec[0].notes) || "");
  const m = note.match(/(\d{1,2}):(\d{2}):\d{2}/);
  const at = m ? `${(Number(m[1]) % 12) || 12}:${m[2]} ${Number(m[1]) < 12 ? "AM" : "PM"}` : "";
  return { orig, closing, still, items, at };
}

async function postRecountResult(branch, ref) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = branch === "Alphaland" ? process.env.ALPHALAND_TELEGRAM_CHAT_ID : process.env.SOLAIRE_TELEGRAM_CHAT_ID;
  const threadId = branch === "Alphaland" ? process.env.ALPHALAND_CASH_COUNT_TOPIC_ID : process.env.SOLAIRE_CASH_COUNT_TOPIC_ID;
  if (!token || !chatId || !threadId) return "not configured";
  const st = await recountState(branch, ref);
  if (st.error) return st.error;
  const teller = st.orig.last.teller, closedBy = st.closing.last.teller;
  const caption = st.still.length
    ? `🔁 <b>Opening recount — ${branch}</b>\n⚠️ Still not matching. ${closedBy || "Closing teller"} and ${teller}, please both explain.`
    : `🔁 <b>Opening recount — ${branch}</b>\n✅ Handover OK after the recount.`;
  const fallback = [caption.replace(/<[^>]+>/g, ""), "", ...st.items.map(i => `${i.label}: ${L.fmtVal(i.value, i.currency, i.qty)}`),
    ...(st.still.length ? ["", ...st.still.map(d => d.line)] : [])].join("\n");
  const sent = await H.sendRecountResult({ token, chatId, threadId, caption, fallbackText: fallback,
    data: { branch, teller, ref, recountedAt: st.at, closedBy, items: st.items, still: st.still } });
  return sent ? "posted" : "failed";
}

module.exports = { recountState, postRecountResult };
