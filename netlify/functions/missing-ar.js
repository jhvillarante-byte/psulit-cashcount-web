// Missing AR check (Dec 29): a transaction can reach Telegram but never reach the branch Transactions sheet
// (Dec 28: 14 Solaire ARs, ₱236K, found only by the audit the next morning). Every 30 minutes this reads the
// Transactions sheet of each branch (the same reader the audit uses), looks for AR numbers that were skipped between
// two posted ARs, and tags the teller in the PSulit Internal group asking for the details (one message per AR),
// so the row can be added by hand. Each missing AR is reported once. Runs every 10 minutes.
// An AR counts as missing only when a later AR has been in the sheet for 10+ minutes (time for a slow sync to land).
const O = require("./once");
const H = require("./handover");

const BRANCHES = ["Solaire", "Alphaland"];
const num = (v) => { const x = Number(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")); return Number.isFinite(x) ? x : 0; };
const field = (row, ...names) => { for (const n of names) if (row[n] !== undefined && row[n] !== "") return row[n]; return ""; };
const ymd = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date(ms));
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const x = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Same card style as the Izahar rate check reminder, in alert red.
function missingSvg({ branch, ar, tellers, between, when }) {
  const W = 1000, M = 40, Ht = 640;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Ht}" viewBox="0 0 ${W} ${Ht}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${Ht}" fill="#F6EEEE"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${Ht - 2 * M}" rx="22" fill="#FFFFFF" stroke="#E2C4C4" stroke-width="2"/>`;
  s += `<path d="M${M} ${M + 22} a22 22 0 0 1 22 -22 h${W - 2 * M - 44} a22 22 0 0 1 22 22 v${190 - M - 22} h-${W - 2 * M} z" fill="#F4C9C9"/>`;
  s += `<text x="${M + 40}" y="${M + 62}" font-size="26" font-weight="bold" fill="#5A1414" letter-spacing="3">PSULIT · ${x(branch.toUpperCase())}</text>`;
  s += `<text x="${W - M - 40}" y="${M + 62}" font-size="24" text-anchor="end" fill="#5A1414">${x(when)}</text>`;
  s += `<rect x="${M + 30}" y="${M + 76}" width="700" height="66" rx="12" fill="#B42318"/>`;
  s += `<text x="${M + 48}" y="${M + 126}" font-size="40" font-weight="bold" fill="#FFFFFF">AR NOT IN LIVE LEDGER</text>`;
  s += `<text x="${W / 2}" y="262" font-size="34" text-anchor="middle" fill="#1F2A24">${x(tellers)}, <tspan font-weight="bold">AR ${x(ar)}</tspan> is not posted</text>`;
  s += `<text x="${W / 2}" y="306" font-size="34" text-anchor="middle" fill="#1F2A24">in the live ledger.</text>`;
  s += `<rect x="${M + 30}" y="340" width="${W - 2 * M - 60}" height="160" rx="14" fill="#FDF3F2" stroke="#B42318" stroke-width="2"/>`;
  s += `<text x="${W / 2}" y="396" font-size="30" font-weight="bold" text-anchor="middle" fill="#5A1414">Please send here the details:</text>`;
  s += `<text x="${W / 2}" y="446" font-size="28" text-anchor="middle" fill="#5A1414">client · BUY/SELL · currency · amount · rate · total ₱</text>`;
  s += `<text x="${W / 2}" y="540" font-size="22" text-anchor="middle" fill="#6B5A5A">${x(between)}</text>`;
  s += `<text x="${W / 2}" y="572" font-size="22" text-anchor="middle" fill="#6B5A5A">If this AR was voided or skipped, reply "void".</text>`;
  return s + `</svg>`;
}

async function readTxs(branch, day) {
  const readerUrl = process.env.AUDIT_READER_URL, secret = process.env.AUDIT_READER_SECRET;
  const url = readerUrl + (readerUrl.includes("?") ? "&" : "?") + "branch=" + encodeURIComponent(branch) + "&date=" + day + "&auditRead=all&secret=" + encodeURIComponent(secret);
  const out = JSON.parse(await (await fetch(url, { signal: AbortSignal.timeout(20000) })).text());
  if (!out || out.ok !== true || !out.sheets) throw new Error(String((out && out.error) || "no answer from reader"));
  return (out.sheets[branch + " Transactions"] || {}).rows || [];
}

// "12/28/2026 17:01:31" (Manila) -> ms
function atMs(v) {
  const m = String(v || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) return Date.UTC(+m[3], +m[1] - 1, +m[2], +m[4] - 8, +m[5], +(m[6] || 0));
  const t = Date.parse(v); return Number.isFinite(t) ? t : 0;
}
const niceAt = (ms) => new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(ms));

async function findMissing(branch, now) {
  const seenRows = new Set(), byAr = new Map();
  for (const day of [ymd(now - 864e5), ymd(now)]) {
    for (const r of await readTxs(branch, day)) {
      const k = String(field(r, "Sync Key") || JSON.stringify(r)); if (seenRows.has(k)) continue; seenRows.add(k);
      const ar = Math.round(num(field(r, "AR / OR No.") || String(field(r, "Reference")).replace(/^AR\s*/i, "")));
      const at = atMs(field(r, "Official Timestamp"));
      if (!ar || !at || now - at > 36 * 36e5) continue;               // last 36 hours only
      if (!byAr.has(ar)) byAr.set(ar, { ar, at, teller: String(field(r, "Teller") || "").trim() });
    }
  }
  const ars = [...byAr.keys()].sort((a, b) => a - b), missing = [];
  for (let i = 1; i < ars.length; i++) {
    const prev = byAr.get(ars[i - 1]), next = byAr.get(ars[i]);
    if (next.ar - prev.ar <= 1 || next.ar - prev.ar > 30) continue;     // a jump of 30+ is a new booklet, not lost posts
    if (now - next.at < 10 * 60e3) continue;                            // give a slow sync time to land
    for (let n = prev.ar + 1; n < next.ar; n++) missing.push({ ar: n, prev, next });
  }
  return missing;
}

exports.handler = async (event) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { statusCode: 200, body: "no bot token" };
  if (!process.env.AUDIT_READER_URL || !process.env.AUDIT_READER_SECRET) return { statusCode: 200, body: "reader not configured" };
  const now = Date.now(), test = !!(event && event.queryStringParameters && event.queryStringParameters.test);
  const blocks = [], report = {};
  for (const branch of BRANCHES) {
    let missing = [];
    try { missing = await findMissing(branch, now); } catch (e) { report[branch] = "error: " + (e && e.message); continue; }
    const fresh = [];
    // approved void requests (transaction app): those ARs were deleted on purpose, not lost
    let voided = new Set();
    try {
      const vr = await fetch(`https://psulit-transactions.netlify.app/api/void/approved?branch=${String(branch).toLowerCase()}`, { signal: AbortSignal.timeout(10000) });
      const vd = await vr.json();
      if (vd && vd.ok) voided = new Set((vd.approved || []).map(v => Number(v.arNumber)));
    } catch (e) { console.log("void list failed:", e && e.message); }
    missing = missing.filter(m => !voided.has(Number(m.ar)));
    for (const m of missing) {
      const key = `missing-ar ${branch} ${m.ar}`;
      if (test ? await O.seen(event, key) : !(await O.claim(event, key))) continue;   // each AR is reported once
      fresh.push(m);
    }
    report[branch] = fresh.map(m => m.ar);
    for (const m of fresh) blocks.push({ branch, m });
  }
  if (!blocks.length) return { statusCode: 200, body: JSON.stringify({ sent: false, report }) };
  // One message per missing AR in PSulit Internal, tagging the teller who posted it (the teller of the ARs before and
  // after it; both are tagged when the shift changed in between), asking for the details so the row can be added by hand.
  const target = await H.internalTarget(token);
  let sent = 0;
  for (const { branch, m } of blocks) {
    const names = [...new Set([m.prev.teller, m.next.teller].filter(Boolean))];
    const tags = (await Promise.all(names.map(n => H.tagHtml(n)))).join(" or ") || "<b>Teller</b>";
    const text = `⚠️ ${tags} — <b>AR ${String(m.ar).padStart(7, "0")}</b> (${branch}) is <b>not posted in the live ledger</b>.\n` +
      `Please send here the details of the transaction: client name, BUY or SELL, currency, amount, rate and total ₱.\n` +
      `<i>Posted between AR ${m.prev.ar} (${esc(niceAt(m.prev.at))}) and AR ${m.next.ar} (${esc(niceAt(m.next.at))}). If this AR number was voided or skipped, reply "void".</i>`;
    let png = null;
    try { png = H.renderPng(null, missingSvg({ branch, ar: String(m.ar).padStart(7, "0"), tellers: names.join(" / ") || "Teller",
      between: `Between AR ${m.prev.ar} (${niceAt(m.prev.at)}) and AR ${m.next.ar} (${niceAt(m.next.at)})`,
      when: niceAt(now) })); } catch (e) { console.log("missing-ar image failed:", e && e.message); }
    if (target && ((png && await H.sendPhoto(token, { ...target, caption: text, parse_mode: "HTML" }, png)) || await H.sendText(token, { ...target, text, parse_mode: "HTML", disable_web_page_preview: true }))) sent++;
  }
  console.log("missing-ar", JSON.stringify({ sent, report }));
  return { statusCode: 200, body: JSON.stringify({ sent, report }) };
};
