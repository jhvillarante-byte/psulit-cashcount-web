// Izahar rate check (owner, Dec 16): after Solaire's MORNING opening cash count, then every 2 hours while Solaire is open,
// ask the teller on duty (whoever opened last) what Izahar's USD buying rate is. Goes to PSulit Internal with the teller tagged, as an image like the LottoMatik wallet reminder.
// Runs every 5 minutes (netlify.toml); sends once per opening count (keyed by its reference), only in the first hour after it.
// Read only; never changes the sheet.
const L = require("./send-report-live");
const H = require("./handover");
const O = require("./once");

const BRANCH = "Solaire";
const WINDOW_MIN = 60;   // an opening older than this is not reminded (e.g. right after a deploy)

const esc = (x) => String(x == null ? "" : x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function rateSvg({ teller, when }) {
  const W = 1000, M = 40, Ht = 560;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Ht}" viewBox="0 0 ${W} ${Ht}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${Ht}" fill="#EEF3F0"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${Ht - 2 * M}" rx="22" fill="#FFFFFF" stroke="#C9D6CE" stroke-width="2"/>`;
  s += `<path d="M${M} ${M + 22} a22 22 0 0 1 22 -22 h${W - 2 * M - 44} a22 22 0 0 1 22 22 v${190 - M - 22} h-${W - 2 * M} z" fill="#BFE0CC"/>`;
  s += `<text x="${M + 40}" y="${M + 62}" font-size="26" font-weight="bold" fill="#0E3B25" letter-spacing="3">PSULIT · SOLAIRE</text>`;
  s += `<text x="${W - M - 40}" y="${M + 62}" font-size="24" text-anchor="end" fill="#0E3B25">${esc(when)}</text>`;
  s += `<rect x="${M + 30}" y="${M + 76}" width="640" height="66" rx="12" fill="#0E6B42"/>`;
  s += `<text x="${M + 48}" y="${M + 126}" font-size="42" font-weight="bold" fill="#FFFFFF">IZAHAR RATE CHECK</text>`;
  s += `<text x="${W / 2}" y="270" font-size="34" text-anchor="middle" fill="#1F2A24">${esc(teller)}, what is Izahar's rate today?</text>`;
  s += `<rect x="${M + 30}" y="320" width="${W - 2 * M - 60}" height="150" rx="14" fill="#F3FAF6" stroke="#0E6B42" stroke-width="2"/>`;
  s += `<text x="${W / 2}" y="378" font-size="30" font-weight="bold" text-anchor="middle" fill="#0E3B25">Check Izahar's USD buying rate</text>`;
  s += `<text x="${W / 2}" y="426" font-size="30" font-weight="bold" text-anchor="middle" fill="#0E3B25">and reply here.</text>`;
  return s + `</svg>`;
}

exports.handler = async (event) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.AUDIT_READER_URL || !process.env.AUDIT_READER_SECRET) return { statusCode: 200, body: "not configured" };
  try {
    const open = await L.readerRows(BRANCH, { type: "Opening" });
    if (!open || open.ok !== true || !open.last) return { statusCode: 200, body: "no opening" };
    const last = open.last, ref = String(last.reference || "");
    const openAt = H.stamp(last.submittedAt);
    if (!openAt || !ref) return { statusCode: 200, body: "no time/reference" };
    const minutes = Math.floor((Date.now() - H.stampMs(openAt)) / 60000);
    // 1) right after the MORNING opening count (once per opening)
    let key = "";
    if (/morning/i.test(String(last.shift || "")) && minutes >= 0 && minutes <= WINDOW_MIN) key = "rate-check " + ref;
    // 2) then every 2 hours while Solaire is open (11 AM, 1, 3, 5, 7, 9, 11 PM, 1 AM, 3 AM), to whoever opened last
    if (!key) {
      const ph = new Date(Date.now() + 8 * 3600 * 1000), hr = ph.getUTCHours(), mi = ph.getUTCMinutes();
      const repeatHour = hr % 2 === 1 && hr !== 5 && hr !== 7 && hr !== 9;   // Solaire is closed 5–9 AM; 9 AM is the opening reminder
      if (!repeatHour || mi >= 10) return { statusCode: 200, body: "not a reminder time" };
      if (minutes < 30) return { statusCode: 200, body: "opening reminder was just sent" };
      key = "rate-check " + O.slotKey(Date.now(), 60);
    }
    if (!(await O.claim(event, key))) return { statusCode: 200, body: "already sent" };
    const tag = await H.tagHtml(last.teller);
    const text = `🔔 ${tag} <b>Izahar rate check</b>\nWhat is Izahar's rate today? Please check Izahar's <b>USD buying rate</b> and reply here.`;
    const when = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date());
    let png = null;
    try { png = H.renderPng(null, rateSvg({ teller: last.teller || "Teller", when })); } catch (_) { png = null; }
    const post = async (target) => (png && await H.sendPhoto(token, { ...target, caption: text, parse_mode: "HTML" }, png)) || H.sendText(token, { ...target, text, parse_mode: "HTML" });
    const sent = [];
    const it = await H.internalTarget(token);
    if (it) sent.push(await post(it));
    console.log("rate-check-remind", ref, JSON.stringify(sent));
    return { statusCode: 200, body: JSON.stringify({ ref, sent }) };
  } catch (e) {
    console.log("rate-check-remind error", e && e.message);
    return { statusCode: 200, body: "error: " + (e && e.message || e) };
  }
};
exports.rateSvg = rateSvg;
