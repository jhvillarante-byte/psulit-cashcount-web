// Izahar rate check (owner, Dec 16): after Solaire's MORNING opening cash count, then every 2 hours while Solaire is open,
// ask the teller on duty what Izahar's USD buying rate is. The first one each day goes out on the first movement after 5 AM
// (morning opening count or first transaction / Cash Log entry, whichever is first). Goes to PSulit Internal with the teller tagged, as an image like the LottoMatik wallet reminder.
// Runs every 5 minutes (netlify.toml); sends once per opening count (keyed by its reference), only in the first hour after it.
// Read only; never changes the sheet.
const L = require("./send-report-live");
const H = require("./handover");
const O = require("./once");

const BRANCH = "Solaire";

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
    const ph = new Date(Date.now() + 8 * 3600 * 1000), hr = ph.getUTCHours(), mi = ph.getUTCMinutes();
    const today = ph.toISOString().slice(0, 10);
    const open = await L.readerRows(BRANCH, { type: "Opening" });
    const last = open && open.ok === true && open.last ? open.last : null;
    const openAt = last ? H.stamp(last.submittedAt) : "";
    const minutes = openAt ? Math.floor((Date.now() - H.stampMs(openAt)) / 60000) : 1e9;
    let key = "", teller = last ? last.teller : "";
    // 1) First reminder of the day (owner, Dec 16): as soon as there is any movement at Solaire after 5 AM — the morning
    //    opening count OR the first transaction / Cash Log movement, whichever comes first. Once per day.
    if (hr >= 5 && hr < 14 && !(await O.seen(event, "rate-check day " + today))) {
      const morningOpen = last && /morning/i.test(String(last.shift || "")) && openAt.slice(0, 10) === today && Number(openAt.slice(11, 13)) >= 5;
      let firstMove = null;
      if (!morningOpen) {
        try {
          const nowStamp = H.manilaStamp(Date.now());
          const moved = await H.movesBetween(BRANCH, today + " 05:00:00", nowStamp);
          const all = [...(moved._txs || []), ...(moved._log || [])].sort((a, b) => (a.at < b.at ? -1 : 1));
          firstMove = all[0] || null;
        } catch (_) { firstMove = null; }
      }
      if (morningOpen || firstMove) {
        key = "rate-check day " + today;
        if (!morningOpen && firstMove && firstMove.teller) teller = firstMove.teller;
      }
    }
    // One-off: Ms. Jen asked to send it right away on Dec 16 (before any movement). Counts as that day's first reminder.
    if (!key && today === "2026-12-16" && hr === 9 && !(await O.seen(event, "rate-check day " + today))) {
      key = "rate-check day " + today;
      if (!(last && openAt.slice(0, 10) === today)) teller = "Solaire teller on duty";
    }
    // 2) Then every 2 hours while Solaire is open (11 AM, 1, 3, 5, 7, 9, 11 PM, 1 AM, 3 AM), to whoever opened last
    if (!key) {
      const repeatHour = hr % 2 === 1 && hr !== 5 && hr !== 7 && hr !== 9;   // Solaire is closed 5–9 AM
      if (!repeatHour || mi >= 10) return { statusCode: 200, body: "not a reminder time" };
      if (!last) return { statusCode: 200, body: "no opening" };
      const dayKey = await O.seen(event, "rate-check day " + (hr < 5 ? new Date(Date.now() + 8 * 3600e3 - 864e5).toISOString().slice(0, 10) : today));
      if (!dayKey) return { statusCode: 200, body: "no movement yet today" };
      if (minutes < 30) return { statusCode: 200, body: "first reminder was just sent" };
      key = "rate-check " + O.slotKey(Date.now(), 60);
    }
    if (!(await O.claim(event, key))) return { statusCode: 200, body: "already sent" };
    const ref = key;
    const tag = await H.tagHtml(teller);
    const text = `🔔 ${tag} <b>Izahar rate check</b>\nWhat is Izahar's rate today? Please check Izahar's <b>USD buying rate</b> and reply here.`;
    const when = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date());
    let png = null;
    try { png = H.renderPng(null, rateSvg({ teller: teller || "Teller", when })); } catch (_) { png = null; }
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
