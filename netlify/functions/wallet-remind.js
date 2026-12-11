// LottoMatik wallet reminder (owner, Dec 10): every 2 hours while Alphaland is open, remind the teller on duty to check the
// LottoMatik wallet and tell Ms. Jen if it is ₱4,000 or lower so she can top up. Goes to the Alphaland Cash Count topic (teller
// tagged) and to PSulit Internal. Skipped when the branch is already closed (the last count is a Closing).
// Schedule in netlify.toml (UTC): 12 PM, 2, 4, 6, 8 PM Manila (Alphaland opens 10 AM, closes 9 PM). Read only.
const L = require("./send-report-live");
const H = require("./handover");
const O = require("./once");

const esc = (x) => String(x == null ? "" : x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function remindSvg({ teller, when }) {
  const W = 1000, M = 40, Ht = 560;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Ht}" viewBox="0 0 ${W} ${Ht}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${Ht}" fill="#F4F1EA"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${Ht - 2 * M}" rx="22" fill="#FFFFFF" stroke="#D9D2C3" stroke-width="2"/>`;
  s += `<path d="M${M} ${M + 22} a22 22 0 0 1 22 -22 h${W - 2 * M - 44} a22 22 0 0 1 22 22 v${190 - M - 22} h-${W - 2 * M} z" fill="#F2D88A"/>`;
  s += `<text x="${M + 40}" y="${M + 62}" font-size="26" font-weight="bold" fill="#4A3600" letter-spacing="3">PSULIT · ALPHALAND</text>`;
  s += `<text x="${W - M - 40}" y="${M + 62}" font-size="24" text-anchor="end" fill="#4A3600">${esc(when)}</text>`;
  s += `<rect x="${M + 30}" y="${M + 76}" width="800" height="66" rx="12" fill="#FFE066" stroke="#C99A00" stroke-width="2"/>`;
  s += `<text x="${M + 48}" y="${M + 126}" font-size="42" font-weight="bold" fill="#2A1A00">LOTTOMATIK WALLET CHECK</text>`;
  s += `<text x="${W / 2}" y="270" font-size="34" text-anchor="middle" fill="#3B3024">${esc(teller)}, please check the</text>`;
  s += `<text x="${W / 2}" y="318" font-size="34" text-anchor="middle" fill="#3B3024">LottoMatik wallet balance now.</text>`;
  s += `<rect x="${M + 30}" y="360" width="${W - 2 * M - 60}" height="110" rx="14" fill="#FBE9E4" stroke="#C9543F" stroke-width="2"/>`;
  s += `<text x="${W / 2}" y="408" font-size="30" font-weight="bold" text-anchor="middle" fill="#7A2318">If it is ₱4,000 or lower,</text>`;
  s += `<text x="${W / 2}" y="448" font-size="30" font-weight="bold" text-anchor="middle" fill="#7A2318">tell Ms. Jen right away to top up.</text>`;
  return s + `</svg>`;
}

exports.handler = async (event) => {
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
    if (!(await O.claim(event, "wallet-remind " + O.slotKey(Date.now(), 60)))) return { statusCode: 200, body: "already sent this hour" };
    const tag = await H.tagHtml(open.last.teller);
    const text = `🔔 ${tag} <b>LottoMatik wallet check</b>\nPlease check the LottoMatik wallet balance now. If it is <b>₱4,000 or lower</b>, tell Ms. Jen right away so she can top up.`;
    const when = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" }).format(new Date());
    let png = null;
    try { png = H.renderPng(null, remindSvg({ teller: open.last.teller || "Teller", when })); } catch (_) { png = null; }
    // image with the tagged caption; plain text if the image cannot be made or sent
    const post = async (target) => (png && await H.sendPhoto(token, { ...target, caption: text, parse_mode: "HTML" }, png)) || H.sendText(token, { ...target, text, parse_mode: "HTML" });
    const sent = [];
    if (chatId && threadId) sent.push(await post({ chat_id: chatId, message_thread_id: Number(threadId) }));
    const it = await H.internalTarget(token);
    if (it) sent.push(await post(it));
    console.log("wallet-remind", JSON.stringify(sent));
    return { statusCode: 200, body: JSON.stringify({ sent }) };
  } catch (e) {
    console.log("wallet-remind error", e && e.message);
    return { statusCode: 200, body: "error: " + (e && e.message || e) };
  }
};
exports.remindSvg = remindSvg;
