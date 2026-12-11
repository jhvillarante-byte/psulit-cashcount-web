// LottoMatik wallet alert (owner, Dec 10): when a Cash Count's "LottoMatik Wallet" amount is ₱4,000 or lower, post one image to
// PSulit Internal so the wallet can be topped up. It checks only the count that was just submitted (in the last 15 minutes),
// so each opening/closing count that shows the wallet low alerts once (even if the previous count was low too).
// Limit can be changed with LM_WALLET_LIMIT.
// Scheduled every 15 minutes in netlify.toml. Read only.
const H = require("./handover");
const L = require("./send-report-live");
const O = require("./once");

const STEP_MIN = 15;
const LIMIT = () => Number(process.env.LM_WALLET_LIMIT) || 4000;
const num = (v) => { const x = Number(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")); return Number.isFinite(x) ? x : NaN; };
const peso = (n) => "₱" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// "12/10/2026, 10:00:10" (Manila wall time) -> ms
function stampMs(v) {
  const m = String(v || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  return m ? Date.UTC(+m[3], +m[1] - 1, +m[2], +m[4], +m[5], +(m[6] || 0)) - 8 * 3600 * 1000 : NaN;
}

function walletSvg({ wallet, limit, when, teller, type }) {
  const W = 1000, M = 40, Ht = 600;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Ht}" viewBox="0 0 ${W} ${Ht}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${Ht}" fill="#F4F1EA"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${Ht - 2 * M}" rx="22" fill="#FFFFFF" stroke="#D9D2C3" stroke-width="2"/>`;
  s += `<path d="M${M} ${M + 22} a22 22 0 0 1 22 -22 h${W - 2 * M - 44} a22 22 0 0 1 22 22 v${190 - M - 22} h-${W - 2 * M} z" fill="#F2D88A"/>`;
  s += `<text x="${M + 40}" y="${M + 62}" font-size="26" font-weight="bold" fill="#4A3600" letter-spacing="3">PSULIT · LOTTOMATIK WALLET</text>`;
  s += `<text x="${W - M - 40}" y="${M + 62}" font-size="24" text-anchor="end" fill="#4A3600">${esc(when)}</text>`;
  s += `<rect x="${M + 30}" y="${M + 76}" width="560" height="66" rx="12" fill="#FFE066" stroke="#C99A00" stroke-width="2"/>`;
  s += `<text x="${M + 48}" y="${M + 126}" font-size="46" font-weight="bold" fill="#2A1A00">⚠ TIME TO TOP UP</text>`;
  s += `<rect x="${M + 30}" y="230" width="${W - 2 * M - 60}" height="150" rx="14" fill="#F3EEE3"/>`;
  s += `<text x="${M + 60}" y="290" font-size="30" fill="#3B3024">Wallet on the cash count</text>`;
  s += `<text x="${M + 60}" y="352" font-size="54" font-weight="bold" fill="#9A2F24">${esc(peso(wallet))}</text>`;
  s += `<text x="${W - M - 60}" y="352" font-size="28" text-anchor="end" fill="#3B3024">limit ${esc(peso(limit).replace(".00", ""))}</text>`;
  s += `<text x="${W / 2}" y="450" font-size="28" text-anchor="middle" fill="#3B3024">${esc(type)} count by ${esc(teller)}</text>`;
  s += `<text x="${W / 2}" y="500" font-size="30" font-weight="bold" text-anchor="middle" fill="#7A2318">Please top up the LottoMatik wallet.</text>`;
  return s + `</svg>`;
}

async function readCounts() {
  const url = process.env.AUDIT_READER_URL + (process.env.AUDIT_READER_URL.includes("?") ? "&" : "?") + "branch=Alphaland&date=" +
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date()) + "&auditRead=all&secret=" + encodeURIComponent(process.env.AUDIT_READER_SECRET);
  const out = JSON.parse(await (await fetch(url, { signal: AbortSignal.timeout(20000) })).text());
  if (!out || out.ok !== true || !out.sheets) throw new Error(String((out && out.error) || "no answer from reader"));
  return (out.sheets["Alphaland Cash Count"] || {}).rows || [];
}

exports.handler = async (event) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.AUDIT_READER_URL || !process.env.AUDIT_READER_SECRET) return { statusCode: 200, body: "not configured" };
  try {
    const rows = await readCounts();
    const byRef = {};
    for (const r of rows) {
      if (String(r["Category"] || "").trim() !== "Wallet Balance" || !/lottomatik wallet/i.test(String(r["Fund / Account"] || ""))) continue;
      const ref = String(r["Reference"] || "").trim(), at = stampMs(r["Submitted At"]), amt = num(r["Amount"]);
      if (!ref || !Number.isFinite(at) || !Number.isFinite(amt)) continue;
      byRef[ref] = { ref, at, amt, teller: String(r["Teller"] || ""), type: String(r["Count Type"] || "") };
    }
    const counts = Object.values(byRef).sort((a, b) => a.at - b.at);
    if (counts.length < 2) return { statusCode: 200, body: "not enough counts" };
    const last = counts[counts.length - 1], prev = counts[counts.length - 2], limit = LIMIT(), now = Date.now();
    const fresh = last.at > now - STEP_MIN * 60000 && last.at <= now + 60000;
    const verdict = { wallet: last.amt, prev: prev.amt, fresh };
    if (!(fresh && last.amt <= limit)) { console.log("wallet-alert", JSON.stringify(verdict)); return { statusCode: 200, body: JSON.stringify({ ...verdict, alert: false }) }; }
    if (!(await O.claim(event, "wallet-alert " + last.ref))) return { statusCode: 200, body: "already sent for " + last.ref };
    const target = await H.internalTarget(token);
    if (!target) return { statusCode: 200, body: "low but no Internal chat" };
    const when = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(last.at));
    const caption = `⚠️ <b>LottoMatik wallet is ${peso(last.amt)}</b> on the ${esc(last.type.toLowerCase())} cash count (${esc(last.teller)}). Time to top up.`;
    let sent = false;
    try { sent = await H.sendPhoto(token, { ...target, caption, parse_mode: "HTML" }, H.renderPng(null, walletSvg({ wallet: last.amt, limit, when, teller: last.teller, type: last.type }))); } catch (e) { console.log("wallet image failed:", e && e.message); }
    if (!sent) { try { const r = await L.tgSend(token, { ...target, text: caption, parse_mode: "HTML" }); const d = await r.json().catch(() => ({})); sent = !!(r.ok && d.ok); } catch (_) {} }
    console.log("wallet-alert", JSON.stringify({ ...verdict, sent }));
    return { statusCode: 200, body: JSON.stringify({ ...verdict, alert: true, sent }) };
  } catch (e) {
    console.log("wallet-alert error", e && e.message);
    return { statusCode: 200, body: "error: " + (e && e.message || e) };
  }
};
exports.walletSvg = walletSvg;
