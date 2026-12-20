// Low PHP alert (owner, Dec 10): every 15 minutes, check each branch's PHP in the Forex drawer (last cash count + the
// transactions and Cash Log entries posted since). When it DROPS below the limit — Solaire ₱500,000, Alphaland ₱50,000 —
// post one red image to PSulit Internal (at night, 6 PM–9 AM, it says to ask for rates as soon as the shop opens; Solaire
// still low at 4:00 AM is alerted again). No alerts while a branch is closed: Solaire 5 AM–9 AM, Alphaland 9 PM–10 AM
// (Alphaland gets one at 9:45 AM if still low). It compares "now" with 15 minutes ago, so it alerts once per drop (no state kept);
// if PHP goes back above the limit and drops again, it alerts again.
// Limits can be changed with LOW_PHP_SOLAIRE / LOW_PHP_ALPHALAND. Scheduled in netlify.toml. Read only.
const C = require("./count-check");
const H = require("./handover");
const L = require("./send-report-live");
const O = require("./once");

const STEP_MIN = 15;
const NIGHT_FROM = 18, DAY_FROM = 9;   // Manila hours: night alert from 6 PM until 9 AM
// Shop hours (Manila): no alerts while a branch is closed. "re" is the one repeat alert for a branch that is still low:
// Solaire (9 AM to 5 AM) at 4:00 AM, before closing; Alphaland (10 AM to 9 PM) at 9:45 AM, before opening.
const HOURS = { Solaire: { open: 9, close: 5, re: [4, 0] }, Alphaland: { open: 10, close: 21, re: [9, 45] } };
const isClosed = (h, hr) => h.close > h.open ? (hr < h.open || hr >= h.close) : (hr >= h.close && hr < h.open);
const manilaHour = (ms) => new Date(ms + 8 * 3600 * 1000).getUTCHours();
const LIMITS = () => ({
  Solaire: Number(process.env.LOW_PHP_SOLAIRE) || 500000,
  Alphaland: Number(process.env.LOW_PHP_ALPHALAND) || 50000,
});
const peso = (n) => "₱" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pesoShort = (n) => "₱" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const manila = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19);

function lowSvg({ branch, php, limit, when, night }) {
  const ask = night ? ["Please ask for rates immediately", "upon opening of shop."] : ["Please contact the buyers", "and suppliers to bring in PHP."];
  const W = 1000, M = 40, Ht = 640;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Ht}" viewBox="0 0 ${W} ${Ht}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${Ht}" fill="#F4F1EA"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${Ht - 2 * M}" rx="22" fill="#FFFFFF" stroke="#D9D2C3" stroke-width="2"/>`;
  s += `<path d="M${M} ${M + 22} a22 22 0 0 1 22 -22 h${W - 2 * M - 44} a22 22 0 0 1 22 22 v${190 - M - 22} h-${W - 2 * M} z" fill="#F2B8AA"/>`;
  s += `<text x="${M + 40}" y="${M + 62}" font-size="26" font-weight="bold" fill="#5E1B12" letter-spacing="3">PSULIT · LOW PHP CASH</text>`;
  // branch highlighted: yellow marker band behind the name, dark text
  const bn = esc(branch.toUpperCase()), bw = Math.round(branch.length * 40 + 120);
  s += `<rect x="${M + 30}" y="${M + 76}" width="${bw}" height="66" rx="12" fill="#FFE066" stroke="#C99A00" stroke-width="2"/>`;
  s += `<text x="${M + 48}" y="${M + 126}" font-size="52" font-weight="bold" fill="#2A1A00">⚠ ${bn}</text>`;
  s += `<text x="${W - M - 40}" y="${M + 62}" font-size="24" text-anchor="end" fill="#5E1B12">${esc(when)}</text>`;
  s += `<rect x="${M + 30}" y="230" width="${W - 2 * M - 60}" height="150" rx="14" fill="#F3EEE3"/>`;
  s += `<text x="${M + 60}" y="290" font-size="30" fill="#3B3024">PHP in the Forex drawer</text>`;
  s += `<text x="${M + 60}" y="352" font-size="54" font-weight="bold" fill="#9A2F24">${esc(peso(php))}</text>`;
  s += `<text x="${W - M - 60}" y="352" font-size="28" text-anchor="end" fill="#3B3024">below ${esc(pesoShort(limit))}</text>`;
  s += `<rect x="${M + 30}" y="410" width="${W - 2 * M - 60}" height="140" rx="14" fill="#FBE9E4" stroke="#C9543F" stroke-width="2"/>`;
  s += `<text x="${W / 2}" y="465" font-size="33" font-weight="bold" text-anchor="middle" fill="#7A2318">${esc(ask[0])}</text>`;
  s += `<text x="${W / 2}" y="510" font-size="33" font-weight="bold" text-anchor="middle" fill="#7A2318">${esc(ask[1])}</text>`;
  return s + `</svg>`;
}

async function checkBranch(branch, limit, token, target, event) {
  const nowMs = Date.now();
  // Closed and not the repeat slot: nothing to do, so skip the slow reads (keeps the run short, so Netlify does not retry it).
  const hours = HOURS[branch];
  const hr = manilaHour(nowMs), mi = new Date(nowMs + 8 * 3600 * 1000).getUTCMinutes();
  const reAlert = hr === hours.re[0] && mi >= hours.re[1] && mi < hours.re[1] + STEP_MIN;
  if (!reAlert && isClosed(hours, hr)) return `${branch} is closed`;
  const now = await C.computeExpected(branch, null, { dayStart: true });
  const php = now && now.expected ? Number(now.expected.PHP) : NaN;
  if (!Number.isFinite(php)) return "no data: " + (now && now.warning || "");
  if (php >= limit) return `ok (${Math.round(php)})`;
  const before = await C.computeExpected(branch, manila(nowMs - STEP_MIN * 60000), { dayStart: true });
  const was = before && before.expected ? Number(before.expected.PHP) : NaN;
  // Night (6 PM to 9 AM Manila): buyers and suppliers are closed, so the alert says to ask for rates as soon as the shop opens.
  // At 4:00 AM (closing time) a branch that is still low gets the night alert again, for the morning team.
  const night = hr >= NIGHT_FROM || hr < DAY_FROM || reAlert;
  if (!reAlert && isClosed(hours, hr)) return `low (${Math.round(php)}) but ${branch} is closed`;
  // Alert only on a real drop: the reading 15 minutes ago was at or above the limit. If that reading failed, do not alert
  // (a failed read used to look like a new drop and made the alert repeat).
  if (!reAlert && !(Number.isFinite(was) && was >= limit)) return `still low (${Math.round(php)}), already alerted` + (Number.isFinite(was) ? "" : " (earlier reading failed)");
  if (!target) return "low but no Internal chat";
  if (!(await O.claim(event, `low-php ${branch} ${O.slotKey(nowMs, STEP_MIN)}`))) return `low (${Math.round(php)}), already sent this slot`;
  const when = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(nowMs));
  const caption = `⚠️ <b>Low PHP — ${esc(branch)}</b>\nPHP in the Forex drawer is <b>${peso(php)}</b>, below ${pesoShort(limit)}.\n${night ? "Please ask for rates immediately upon opening of shop." : "Please contact the buyers and suppliers to bring in PHP."}`;
  let sent = false;
  try { sent = await H.sendPhoto(token, { ...target, caption, parse_mode: "HTML" }, H.renderPng(null, lowSvg({ branch, php, limit, when, night }))); } catch (e) { console.log("low-php image failed:", e && e.message); }
  if (!sent) { try { const r = await L.tgSend(token, { ...target, text: caption, parse_mode: "HTML" }); const d = await r.json().catch(() => ({})); sent = !!(r.ok && d.ok); } catch (_) {} }
  return `ALERT ${sent ? "sent" : "failed"} (${Math.round(php)})`;
}

exports.handler = async (event) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.AUDIT_READER_URL || !process.env.AUDIT_READER_SECRET) return { statusCode: 200, body: "not configured" };
  const limits = LIMITS(), out = {};
  const target = await H.internalTarget(token);
  // both branches at the same time, so the run stays short
  await Promise.all(["Solaire", "Alphaland"].map(async (branch) => {
    try { out[branch] = await checkBranch(branch, limits[branch], token, target, event); } catch (e) { out[branch] = "error: " + (e && e.message || e); }
  }));
  console.log("low-php-alert", JSON.stringify(out));
  return { statusCode: 200, body: JSON.stringify(out) };
};
exports.lowSvg = lowSvg;
