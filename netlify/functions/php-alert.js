// 1:30 PM Manila, Monday to Friday (owner, Dec 10): post an IMAGE to the PSulit Internal group with each branch's PHP cash in
// the Forex drawer, so the tellers contact the buyers and suppliers before 3 PM. The PHP is the last cash count plus the
// transactions and Cash Log entries posted since (the same figure the Cash Count app checks against).
// Runs by itself (schedule in netlify.toml). Read only; never changes the sheet. Falls back to a text message if the image fails.
const C = require("./count-check");
const O = require("./once");
const H = require("./handover");
const L = require("./send-report-live");

const peso = (n) => "₱" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Light card, dark text only (no white or grey text), yellow header like the audit images.
function phpSvg({ rows, when }) {
  const W = 1000, M = 40, rowH = 110;
  const H0 = 190, Hrows = rows.length * (rowH + 16), Hcall = 150;
  const Ht = H0 + 40 + Hrows + 20 + Hcall + 50;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Ht}" viewBox="0 0 ${W} ${Ht}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${Ht}" fill="#F4F1EA"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${Ht - 2 * M}" rx="22" fill="#FFFFFF" stroke="#D9D2C3" stroke-width="2"/>`;
  s += `<path d="M${M} ${M + 22} a22 22 0 0 1 22 -22 h${W - 2 * M - 44} a22 22 0 0 1 22 22 v${H0 - M - 22} h-${W - 2 * M} z" fill="#EDC452"/>`;
  s += `<text x="${M + 40}" y="${M + 62}" font-size="26" font-weight="bold" fill="#3B2F12" letter-spacing="3">PSULIT · 1:30 PM CASH CHECK</text>`;
  s += `<text x="${M + 40}" y="${M + 118}" font-size="48" font-weight="bold" fill="#1F1A0E">PHP CASH ON HAND</text>`;
  s += `<text x="${W - M - 40}" y="${M + 62}" font-size="24" text-anchor="end" fill="#3B2F12">${esc(when)}</text>`;
  let y = H0 + 40;
  for (const r of rows) {
    s += `<rect x="${M + 30}" y="${y}" width="${W - 2 * M - 60}" height="${rowH}" rx="14" fill="#F3EEE3"/>`;
    s += `<text x="${M + 60}" y="${y + 68}" font-size="40" font-weight="bold" fill="#1E2B38">${esc(r.branch)}</text>`;
    s += `<text x="${W - M - 60}" y="${y + 70}" font-size="46" font-weight="bold" text-anchor="end" fill="${r.ok ? "#1D5B3A" : "#9A2F24"}">${esc(r.ok ? peso(r.php) : "not available")}</text>`;
    y += rowH + 16;
  }
  y += 20;
  s += `<rect x="${M + 30}" y="${y}" width="${W - 2 * M - 60}" height="${Hcall - 20}" rx="14" fill="#FBE9E4" stroke="#C9543F" stroke-width="2"/>`;
  s += `<text x="${W / 2}" y="${y + 56}" font-size="33" font-weight="bold" text-anchor="middle" fill="#7A2318">Please contact the buyers</text>`;
  s += `<text x="${W / 2}" y="${y + 100}" font-size="33" font-weight="bold" text-anchor="middle" fill="#7A2318">and suppliers before 3 PM.</text>`;
  return s + `</svg>`;
}

exports.handler = async (event) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.AUDIT_READER_URL || !process.env.AUDIT_READER_SECRET) return { statusCode: 200, body: "not configured" };
  const now = new Date();
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", weekday: "short" }).format(now);
  if (day === "Sat" || day === "Sun") return { statusCode: 200, body: "weekend" };
  const when = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(now);

  const out = {};
  // both branches at the same time, so the run stays short
  const rows = await Promise.all(["Solaire", "Alphaland"].map(async (branch) => {
    let r = null;
    try { r = await C.computeExpected(branch, null, { dayStart: true }); } catch (e) { r = { warning: String(e && e.message || e) }; }
    const php = r && r.expected ? Number(r.expected.PHP) : NaN;
    const ok = Number.isFinite(php);
    out[branch] = ok ? php : "unavailable: " + (r && r.warning || "no data");
    return { branch, php, ok };
  }));

  const target = await H.internalTarget(token);
  if (!target) { console.log("php-alert: PSulit Internal chat not found", JSON.stringify(out)); return { statusCode: 200, body: "no internal chat" }; }
  if (!(await O.claim(event, "php-alert " + O.slotKey(now.getTime(), 60)))) return { statusCode: 200, body: "already sent today" };
  const caption = `💰 <b>PHP cash on hand — 1:30 PM</b>\n` + rows.map(r => `${esc(r.branch)}: <b>${r.ok ? peso(r.php) : "not available"}</b>`).join("\n") +
    `\n\nPlease contact the buyers and suppliers before 3 PM.`;
  let sent = false, how = "image";
  try { const png = H.renderPng(null, phpSvg({ rows, when })); sent = await H.sendPhoto(token, { ...target, caption, parse_mode: "HTML" }, png); } catch (e) { console.log("php-alert image failed:", e && e.message); }
  if (!sent) {
    how = "text";
    try { const res = await L.tgSend(token, { ...target, text: caption, parse_mode: "HTML", disable_web_page_preview: true }); const d = await res.json().catch(() => ({})); sent = !!(res.ok && d.ok); } catch (_) {}
  }
  console.log("php-alert", JSON.stringify({ sent, how, out }));
  return { statusCode: 200, body: JSON.stringify({ sent, how, out }) };
};
exports.phpSvg = phpSvg;
