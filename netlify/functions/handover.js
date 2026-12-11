// Handover mismatch: the morning (or next-shift) OPENING count vs the LAST CLOSING.
// - movesBetween: BUY/SELL transactions and Forex Drawer cash moves posted between the two counts, so a teller who served
//   clients before counting is not flagged (the opening should be closing + those moves).
// - sendHandoverAlert: an easy-to-read image card + short caption that tags the opening teller, with an "Answer here" button
//   (the recount page). Sent to the Cash Count topic, privately to the teller, and (first alert only) to the Internal group.
// Settings (Netlify environment variables):
//   TELLER_TELEGRAM        "Joan Legaspi=123456789, Angelica Besid=987654321, Cristina Mirang=@tina_mirang"
//                          numeric Telegram ID = tag + private message (the teller must press Start on the bot once);
//                          @username = tag only.
//   HANDOVER_INTERNAL_CHAT "-100xxxxxxxxxx" or "-100xxxxxxxxxx:topicId" (the Internal group; the bot must be a member).
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const L = () => require("./send-report-live");

// ---------- time ----------
// "11/25/2026, 19:02:11" | "2026-11-25 19:02:11" | ISO -> "2026-11-25 19:02:11" (Manila wall time)
function stamp(v) {
  const s = String(v == null ? "" : v).trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (m) {
    let h = Number(m[4]);
    if (m[7]) h = (h % 12) + (/pm/i.test(m[7]) ? 12 : 0);
    return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")} ${String(h).padStart(2, "0")}:${m[5]}:${m[6] || "00"}`;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?/);
  if (m && m[7]) { const t = Date.parse(s); if (Number.isFinite(t)) return manilaStamp(t); }
  if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4].padStart(2, "0")}:${m[5]}:${m[6] || "00"}`;
  const t = Date.parse(s);
  return Number.isFinite(t) ? manilaStamp(t) : "";
}
const manilaStamp = (ms) => new Date(ms + 8 * 3600e3).toISOString().replace("T", " ").slice(0, 19);
const stampMs = (st) => st ? Date.parse(st.replace(" ", "T") + "+08:00") : NaN;
function niceTime(v) {                                     // "Dec 1, 6:22 PM"
  const st = stamp(v); if (!st) return String(v || "");
  const [, mo, d] = st.slice(0, 10).split("-").map(Number), h = Number(st.slice(11, 13)), mi = st.slice(14, 16);
  return `${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][mo - 1]} ${d}, ${h % 12 || 12}:${mi} ${h < 12 ? "AM" : "PM"}`;
}

// ---------- what moved between the two counts ----------
const num = (v) => { const x = Number(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")); return Number.isFinite(x) ? x : 0; };
const field = (row, ...names) => { for (const n of names) if (row[n] !== undefined && row[n] !== "") return row[n]; return ""; };
async function readDay(branch, ymd) {
  const readerUrl = process.env.AUDIT_READER_URL, secret = process.env.AUDIT_READER_SECRET;
  const url = readerUrl + (readerUrl.includes("?") ? "&" : "?") + "branch=" + encodeURIComponent(branch) + "&date=" + ymd + "&auditRead=all&secret=" + encodeURIComponent(secret);
  const out = JSON.parse(await (await fetch(url, { signal: AbortSignal.timeout(20000) })).text());
  if (!out || out.ok !== true || !out.sheets) throw new Error("reader");
  return { txs: (out.sheets[branch + " Transactions"] || {}).rows || [], cashlog: (out.sheets[branch + " Expense & Cash Movement"] || {}).rows || [] };
}
async function movesBetween(branch, fromAt, toAt) {
  const from = stamp(fromAt), to = stamp(toAt);
  if (!from || !to || to <= from) return {};
  const days = [...new Set([from.slice(0, 10), to.slice(0, 10)])];
  const seen = new Set(), txs = [], cashlog = [];
  for (const d of days) {
    const r = await readDay(branch, d);
    for (const t of r.txs) { const k = JSON.stringify(t); if (!seen.has(k)) { seen.add(k); txs.push(t); } }
    for (const e of r.cashlog) { const k = JSON.stringify(e); if (!seen.has(k)) { seen.add(k); cashlog.push(e); } }
  }
  const moved = {};
  const add = (c, v) => { moved[c] = Math.round(((moved[c] || 0) + v) * 100) / 100; };
  // transactions in the window, not voided; an AR posted twice counts once (the latest posting wins)
  const inWin = [];
  for (const t of txs) {
    const at = stamp(field(t, "Official Timestamp", "Timestamp"));
    if (!at || at <= from || at > to) continue;
    if (/void/i.test(String(field(t, "Status") || ""))) continue;
    inWin.push({ t, at, ar: String(field(t, "AR Number", "AR", "Reference", "AR/OR No.")).replace(/\D/g, "").replace(/^0+/, "") });
  }
  const latest = new Map();
  for (const x of inWin) if (x.ar && (!latest.has(x.ar) || x.at > latest.get(x.ar))) latest.set(x.ar, x.at);
  const txList = [];
  for (const { t, at, ar } of inWin) {
    if (ar && latest.get(ar) !== at) continue;
    const cur = String(field(t, "Currency")).trim().toUpperCase(), type = String(field(t, "Transaction Type")).trim().toUpperCase();
    const sign = type === "BUY" ? 1 : type === "SELL" ? -1 : 0;
    if (!cur || !sign) continue;
    const fx = cur !== "PHP" ? sign * num(field(t, "Foreign Amount")) : 0, php = -sign * num(field(t, "PHP Equivalent"));
    if (fx) add(cur, fx);
    add("PHP", php);               // BUY pays pesos out, SELL takes pesos in
    txList.push({ at, ar, type, cur, fx, php, teller: String(field(t, "Teller", "Teller Name", "Posted By") || "").trim() });
  }
  // Cash Log entries that move physical pesos in or out of the Forex Drawer (same rules as the count check)
  const isForex = (v) => /^forex( drawer)?$/i.test(String(v || "").trim());
  const logList = [];
  for (const e of cashlog) {
    const ms = Date.parse(String(field(e, "Created At") || ""));
    if (!Number.isFinite(ms)) continue;
    const at = manilaStamp(ms);
    if (at <= from || at > to) continue;
    if (/^\[VOIDED/i.test(String(field(e, "Description") || ""))) continue;
    if (String(field(e, "Actual Currency") || "PHP").trim().toUpperCase() !== "PHP") continue;
    if (!/physical cash/i.test(String(field(e, "Asset Type") || "Physical Cash"))) continue;
    const cat = String(field(e, "Category") || "").trim(), amt = num(field(e, "Amount PHP"));
    const src = field(e, "Fund / Drawer"), dst = field(e, "Destination Fund");
    let sign = 0;
    if (/internal transfer/i.test(cat)) sign = isForex(dst) && !isForex(src) ? 1 : isForex(src) && !isForex(dst) ? -1 : 0;
    else if (!isForex(src)) sign = 0;
    else if (/inter-branch transfer in|receivable settlement|^payable$/i.test(cat)) sign = 1;
    else if (/^(hive|lotto)/i.test(cat)) sign = 0;
    else sign = -1;
    if (sign && amt) { add("PHP", sign * amt); logList.push({ at, cat, desc: String(field(e, "Description") || "").trim(), php: sign * amt }); }
  }
  Object.defineProperty(moved, "_txs", { value: txList, enumerable: false });   // for countedBefore (not a currency)
  Object.defineProperty(moved, "_log", { value: logList, enumerable: false });  // Cash Log moves, listed on the mismatch image
  return moved;
}

// A count is SUBMITTED some minutes after the cash is physically counted. A transaction posted in between (before the submit
// time, but after the drawer was counted) is not in what the teller counted. So when the Forex cash does not match, the latest
// transactions posted within 60 minutes before the count are left out one by one (newest first); if that makes the Forex cash
// match exactly, they are treated as AFTER the count. compare(moved) returns the differing lines. (Owner, Dec 4: AR 6373.)
const COUNT_LAG_MIN = 60;
// The other way round (owner, Dec 11: AR 674): a deal done BEFORE the closing count but posted AFTER it is already inside
// the closing count. So when it still does not match, transactions posted within 30 minutes after the closing are also left
// out one by one (oldest first); if that makes the Forex cash match exactly, they are treated as counted in the closing.
const LATE_POST_MIN = 30;
function countedBefore(moved, toAt, compare, fromAt) {
  const diffs = compare(moved);
  const isFx = (d) => !d.qty && /^[A-Z]{3}$/.test(d.label || "") && d.label === String(d.currency || "").toUpperCase();
  if (!diffs.some(isFx)) return { moved, diffs, skipped: [] };
  const all = ((moved && moved._txs) || []).filter(x => Number.isFinite(stampMs(x.at)));
  const hide = (o, txs) => { Object.defineProperty(o, "_txs", { value: txs, enumerable: false }); Object.defineProperty(o, "_log", { value: (moved && moved._log) || [], enumerable: false }); return o; };
  const tryList = (list, late) => {
    let cand = { ...moved };
    const skipped = [];
    for (const x of list) {
      if (x.fx) cand[x.cur] = Math.round(((cand[x.cur] || 0) - x.fx) * 100) / 100;
      cand.PHP = Math.round(((cand.PHP || 0) - x.php) * 100) / 100;
      skipped.push(late ? { ...x, late: true } : x);
      const d2 = compare(cand);
      if (!d2.some(isFx)) { const used = new Set(list.slice(0, skipped.length)); return { moved: hide(cand, all.filter(t => !used.has(t))), diffs: d2, skipped }; }
    }
    return null;
  };
  // 1) posted just before the opening count was submitted, but after the cash was counted (newest first)
  const toMs = stampMs(stamp(toAt));
  const before = all.filter(x => toMs - stampMs(x.at) <= COUNT_LAG_MIN * 60000).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const r1 = tryList(before, false);
  if (r1) return r1;
  // 2) posted just after the closing count, but the deal was done before it (oldest first)
  if (fromAt) {
    const fromMs = stampMs(stamp(fromAt));
    const late = all.filter(x => stampMs(x.at) - fromMs >= 0 && stampMs(x.at) - fromMs <= LATE_POST_MIN * 60000).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    const r2 = tryList(late, true);
    if (r2) return r2;
  }
  return { moved, diffs, skipped: [] };
}
const skipLabel = (x) => (x.ar ? "AR " + x.ar : x.type + " " + x.cur);
function skipText(skipped, withTime) {
  if (!Array.isArray(skipped) || !skipped.length) return "";
  const t = (x) => withTime ? ` (${niceTime(x.at).replace(/^.*, /, "")})` : "";
  const late = skipped.filter(x => x.late), early = skipped.filter(x => !x.late);
  const parts = [];
  if (early.length) parts.push(`${early.map(x => skipLabel(x) + t(x)).join(", ")} left out: counted before it.`);
  if (late.length) parts.push(`${late.map(x => skipLabel(x) + t(x)).join(", ")} posted late: already in the closing count.`);
  return parts.join(" ");
}

// ---------- tags ----------
const escHtml = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function sameTeller(a, b) {
  const x = String(a || "").trim().toLowerCase(), y = String(b || "").trim().toLowerCase();
  if (!x || !y) return false;
  if (x === y) return true;
  const fx = x.split(/\s+/)[0], fy = y.split(/\s+/)[0];
  return fx === y || fy === x || (fx === fy && (x.split(/\s+/).length === 1 || y.split(/\s+/).length === 1));
}
// Each teller's Telegram ID comes from the PAYROLL app (the "Telegram Chat ID" used for payslips), read from its database
// with PAYROLL_SUPABASE_URL + PAYROLL_SUPABASE_SERVICE_ROLE_KEY. TELLER_TELEGRAM (optional) adds or overrides names.
const DEFAULT_TELLER_IDS = [
  { names: ["Irene Maligat", "Irene"], id: "5582524994" },
  { names: ["Angelica Besid", "Gheka", "Ghelka", "Angelica"], id: "329576744" },
  { names: ["Cristina Mirang", "Tina"], id: "6016568327" },
  { names: ["Joan Legaspi", "Joan"], id: "6274133553" },
  { names: ["Jazelle Espiritu", "Jazelle"], id: "6196732232" },
];
let payrollIds = null;
async function payrollTellers() {
  if (payrollIds) return payrollIds;
  payrollIds = [];
  const url = String(process.env.PAYROLL_SUPABASE_URL || "").replace(/\/$/, ""), key = process.env.PAYROLL_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return payrollIds;
  try {
    const r = await fetch(`${url}/rest/v1/app_kv?key=eq.employees&select=value,updated_at&order=updated_at.desc&limit=1`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) });
    const rows = await r.json();
    let list = rows && rows[0] && rows[0].value;
    if (typeof list === "string") list = JSON.parse(list);
    for (const e of Array.isArray(list) ? list : []) {
      const id = String(e && e.telegramId || "").trim();
      if (e && e.name && /^-?\d{5,}$/.test(id)) payrollIds.push({ name: String(e.name), handle: id });
    }
  } catch (e) { console.log("payroll telegram ids could not be read:", e && e.message); }
  return payrollIds;
}
async function tellerHandle(name) {
  for (const part of String(process.env.TELLER_TELEGRAM || "").split(/[,;\n]/)) {
    const m = part.match(/^\s*([^=]+?)\s*=\s*(@?[A-Za-z0-9_]{3,64})\s*$/);
    if (m && sameTeller(m[1], name)) return m[2];
  }
  const p = (await payrollTellers()).find(x => sameTeller(x.name, name));
  if (p) return p.handle;
  const d = DEFAULT_TELLER_IDS.find(x => x.names.some(n => sameTeller(n, name)));   // built-in list (given by Ms. Jen)
  return d ? d.id : "";
}
async function tagHtml(name) {
  const h = await tellerHandle(name);
  if (/^\d+$/.test(h)) return `<a href="tg://user?id=${h}">${escHtml(name)}</a>`;
  if (h) return escHtml(h.startsWith("@") ? h : "@" + h);
  return `<b>${escHtml(name || "Teller")}</b>`;
}
// HANDOVER_INTERNAL_CHAT, or (until it is set) the group named "PSulit Internal" found in the bot's recent updates
// (it works for 24 hours after the bot was added to the group; set HANDOVER_INTERNAL_CHAT to keep it working).
async function internalTarget(token) {
  const m = String(process.env.HANDOVER_INTERNAL_CHAT || "").trim().match(/^(-?\d+)(?:[:/](\d+))?$/);
  if (m) return { chat_id: m[1], ...(m[2] ? { message_thread_id: m[2] } : {}) };
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=100&timeout=0`, { signal: AbortSignal.timeout(5000) });
    const d = await r.json();
    for (const u of (d && d.result) || []) {
      const chat = (u.my_chat_member || u.message || u.channel_post || {}).chat;
      if (chat && /psulit\s*internal/i.test(String(chat.title || ""))) { console.log("PSulit Internal chat id (set HANDOVER_INTERNAL_CHAT):", chat.id); return { chat_id: String(chat.id) }; }
    }
  } catch (_) { /* no Internal copy */ }
  return null;
}
function recountLink(branch, ref) {
  const site = process.env.URL || "https://psulit-cashcount.netlify.app";
  return `${site}/?recount=${encodeURIComponent(ref)}&branch=${encodeURIComponent(branch)}`;
}

// ---------- the image card ----------
const escXml = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function fmt(v, cur, qty) {
  const a = Math.abs(v);
  if (qty) return `${a.toLocaleString("en-US")} pcs`;
  if (!cur || cur === "PHP") return "₱" + a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${a.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${cur}`;
}
// Colour themes for the handover image. "paper" = warm light card (default), "slate" = muted dark card.
const THEMES = {
  paper: { bg: "#E9E1D3", card: "#FBF7EF", border: "#DDD2BF", head: "#7A2E22", headR: "#7A2E22", kicker: "#F2C9B8", title: "#FFF3E2",
           label: "#8A7A63", strong: "#3B3024", item: "#2F4A5E", rowBg: "#F2EADD", short: "#B23A2E", over: "#2E7D4F", call: "#7A2E22", note: "#2F6E8F" },
  slate: { bg: "#1E2328", card: "#2A3036", border: "#3A424A", head: "#5A3A2E", headR: "#5E2F2F", kicker: "#D9A992", title: "#E8D6BF",
           label: "#9A9184", strong: "#D8C7AE", item: "#B9C7CF", rowBg: "#323940", short: "#D98274", over: "#8FC2A0", call: "#D8B98A", note: "#9FBFD0" },
};
// Lines for "Posted after the closing": the transactions (and Cash Log drawer moves) between the closing and the opening
// that touch a currency on the mismatch list. Each: "Dec 6, 7:12 AM · AR 6390 · SELL 500 USD · +₱29,000 · Irene".
function afterClosingLines(diffs, moved, max = 10, all_ = false) {
  const curs = new Set((diffs || []).filter(d => !d.qty && /^[A-Z]{3}$/.test(d.currency || "") && d.label === d.currency).map(d => d.currency));
  if (all_) { curs.add("PHP"); for (const t of ((moved && moved._txs) || [])) curs.add(t.cur); }
  if (!curs.size) return [];
  const peso = (v) => (v < 0 ? "−" : "+") + "₱" + Math.abs(v).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const all = [];
  for (const t of ((moved && moved._txs) || [])) {
    if (!curs.has(t.cur) && !(curs.has("PHP") && t.php)) continue;
    const parts = [niceTime(t.at), t.ar ? "AR " + t.ar : "", `${t.type} ${t.cur !== "PHP" ? Math.abs(t.fx).toLocaleString("en-PH", { maximumFractionDigits: 2 }) + " " + t.cur : ""}`.trim(), t.php ? peso(t.php) : "", t.teller].filter(Boolean);
    all.push({ at: t.at, text: parts.join(" · ") });
  }
  if (curs.has("PHP")) for (const e of ((moved && moved._log) || []))
    all.push({ at: e.at, text: [niceTime(e.at), "Cash Log", (e.cat + (e.desc ? ": " + e.desc : "")).slice(0, 34), peso(e.php)].filter(Boolean).join(" · ") });
  all.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (!all.length) return [{ text: "Nothing was posted between the closing and this opening.", more: true }];
  const out = all.slice(0, max);
  if (all.length > max) out.push({ text: `…and ${all.length - max} more`, more: true });
  return out;
}
function handoverSvg({ branch, teller, closedBy, closedAt, openedAt, diffs, moved, reminder, theme, skipped }) {
  const P = THEMES[theme || process.env.HANDOVER_THEME || "paper"] || THEMES.paper;
  const W = 1000, M = 40, rowH = 132;
  const anyMoved = diffs.some(d => d.moved);
  const skipNote = skipText(skipped, true);
  const after = afterClosingLines(diffs, moved);
  const H = 330 + (anyMoved ? 44 : 0) + (skipNote ? 36 : 0) + diffs.reduce((t, d) => t + rowH + (d.moved ? 38 : 0), 0) + (after.length ? 90 + after.length * 40 : 0) + 150;
  const flag = (c, x, y) => { try { return require("./report-image").flagSvg(c, x, y) || ""; } catch (_) { return ""; } };
  const hc = reminder ? P.headR : P.head;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${H}" fill="${P.bg}"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${H - 2 * M}" rx="28" fill="${P.card}" stroke="${P.border}" stroke-width="2"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="150" rx="28" fill="${hc}"/>`;
  s += `<rect x="${M}" y="${M + 120}" width="${W - 2 * M}" height="30" fill="${hc}"/>`;
  s += `<text x="${M + 34}" y="${M + 50}" font-size="24" font-weight="700" letter-spacing="3" fill="${P.kicker}">${reminder ? `REMINDER · ${reminder.minutes} MIN · ${escXml(branch.toUpperCase())}` : "PSULIT · " + escXml(branch.toUpperCase())}</text>`;
  s += `<text x="${M + 34}" y="${M + 112}" font-size="50" font-weight="700" fill="${P.title}">⚠ HANDOVER MISMATCH</text>`;
  let y = M + 205;
  s += `<text x="${M + 34}" y="${y}" font-size="27" fill="${P.label}">Closed by <tspan font-weight="700" fill="${P.strong}">${escXml(closedBy || "?")}</tspan> · ${escXml(niceTime(closedAt))}</text>`;
  y += 44;
  s += `<text x="${M + 34}" y="${y}" font-size="27" fill="${P.label}">Opened by <tspan font-weight="700" fill="${P.strong}">${escXml(teller || "?")}</tspan> · ${escXml(niceTime(openedAt))}</text>`;
  if (anyMoved) { y += 44; s += `<text x="${M + 34}" y="${y}" font-size="22" fill="${P.note}">Transactions posted after the closing are already included (list below).</text>`; }
  if (skipNote) { y += 36; s += `<text x="${M + 34}" y="${y}" font-size="22" fill="${P.note}">${escXml(skipNote)}</text>`; }
  y += 36;
  for (const d of diffs) {
    const short = d.diff < 0, col = short ? P.short : P.over;
    const rh = rowH + (d.moved ? 38 : 0);
    s += `<rect x="${M + 24}" y="${y}" width="${W - 2 * M - 48}" height="${rh - 16}" rx="18" fill="${P.rowBg}"/>`;
    const fx = /^[A-Z]{3}$/.test(d.currency) && d.label === d.currency ? flag(d.currency, M + 48, y + 22) : "";
    s += fx;
    s += `<text x="${M + (fx ? 104 : 48)}" y="${y + 46}" font-size="34" font-weight="700" fill="${P.item}">${escXml(d.label === "PHP" ? "PHP (peso cash)" : d.label)}</text>`;
    s += `<text x="${W - M - 48}" y="${y + 48}" text-anchor="end" font-size="36" font-weight="700" fill="${col}">${short ? "SHORT" : "OVER"} ${escXml(fmt(d.diff, d.currency, d.qty))}</text>`;
    if (d.moved) {
      s += `<text x="${M + 48}" y="${y + 90}" font-size="24" fill="${P.label}">Closing ${escXml(fmt(d.closing, d.currency, d.qty))} ${d.moved > 0 ? "+" : "−"} ${escXml(fmt(Math.abs(d.moved), d.currency, d.qty))} posted after = <tspan fill="${P.strong}" font-weight="700">${escXml(fmt(d.expected, d.currency, d.qty))}</tspan></text>`;
      s += `<text x="${M + 48}" y="${y + 128}" font-size="24" fill="${P.label}">Counted <tspan fill="${P.strong}" font-weight="700">${escXml(fmt(d.counted, d.currency, d.qty))}</tspan></text>`;
    } else s += `<text x="${M + 48}" y="${y + 92}" font-size="25" fill="${P.label}">Should be <tspan fill="${P.strong}" font-weight="700">${escXml(fmt(d.expected, d.currency, d.qty))}</tspan>   ·   Counted <tspan fill="${P.strong}" font-weight="700">${escXml(fmt(d.counted, d.currency, d.qty))}</tspan></text>`;
    y += rh;
  }
  if (after.length) {
    y += 20;
    s += `<text x="${M + 34}" y="${y + 24}" font-size="25" font-weight="700" fill="${P.item}">Posted after the closing (already in “should be”):</text>`;
    y += 50;
    for (const ln of after) { s += `<text x="${M + 48}" y="${y + 24}" font-size="21" fill="${ln.more ? P.label : P.strong}">${escXml(ln.text)}</text>`; y += 40; }
    y += 20;
  }
  y += 30;
  s += `<text x="${W / 2}" y="${y}" text-anchor="middle" font-size="30" font-weight="700" fill="${P.call}">${escXml(teller || "Teller")}: recount ONLY these items now.</text>`;
  s += `<text x="${W / 2}" y="${y + 44}" text-anchor="middle" font-size="25" fill="${P.label}">Tap “Answer here” under this image.</text>`;
  return s + `</svg>`;
}
function renderPng(data, svgText) {
  const { Resvg } = require("@resvg/resvg-js");
  const dir = path.resolve(__dirname, "../../node_modules/dejavu-fonts-ttf/ttf");
  const fontFiles = ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"].map(f => path.join(dir, f)).filter(f => fs.existsSync(f));
  return Buffer.from(new Resvg(svgText || handoverSvg(data), { fitTo: { mode: "width", value: 1000 }, font: { fontFiles, defaultFontFamily: "DejaVu Sans", loadSystemFonts: false } }).render().asPng());
}

// Image for the RECOUNT result: the recounted figures, then either "Handover OK" or what still differs.
// items: [{ label, currency, qty, value }]; still: diffs from compareWithClosing (may be empty).
function recountSvg({ branch, teller, ref, recountedAt, closedBy, items, still, theme }) {
  const P = THEMES[theme || process.env.HANDOVER_THEME || "paper"] || THEMES.paper;
  const ok = !still.length, W = 1000, M = 40, lineH = 54, rowH = 132;
  const H = 300 + items.length * lineH + 40 + (ok ? 160 : 70 + still.length * rowH + 160);
  const hc = ok ? "#2E6B47" : P.headR;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${H}" fill="${P.bg}"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${H - 2 * M}" rx="28" fill="${P.card}" stroke="${P.border}" stroke-width="2"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="150" rx="28" fill="${hc}"/><rect x="${M}" y="${M + 120}" width="${W - 2 * M}" height="30" fill="${hc}"/>`;
  s += `<text x="${M + 34}" y="${M + 50}" font-size="24" font-weight="700" letter-spacing="3" fill="${ok ? "#CDEBD7" : P.kicker}">OPENING RECOUNT · ${escXml(branch.toUpperCase())}</text>`;
  s += `<text x="${M + 34}" y="${M + 112}" font-size="50" font-weight="700" fill="${P.title}">${ok ? "✓ HANDOVER OK" : "⚠ STILL NOT MATCHING"}</text>`;
  let y = M + 205;
  s += `<text x="${M + 34}" y="${y}" font-size="27" fill="${P.label}">Recounted by <tspan font-weight="700" fill="${P.strong}">${escXml(teller || "?")}</tspan> · ${escXml(recountedAt || "")}</text>`;
  y += 40;
  s += `<text x="${M + 34}" y="${y}" font-size="22" fill="${P.label}">Ref ${escXml(ref || "")}</text>`;
  y += 30;
  s += `<rect x="${M + 24}" y="${y}" width="${W - 2 * M - 48}" height="${items.length * lineH + 30}" rx="18" fill="${P.rowBg}"/>`;
  y += 15;
  for (const it of items) {
    y += lineH;
    s += `<text x="${M + 48}" y="${y - 16}" font-size="30" font-weight="700" fill="${P.item}">${escXml(it.label)}</text>`;
    s += `<text x="${W - M - 48}" y="${y - 16}" text-anchor="end" font-size="30" font-weight="700" fill="${P.strong}">${escXml(fmt(it.value, it.currency, it.qty))}</text>`;
  }
  y += 55;
  if (ok) {
    s += `<text x="${W / 2}" y="${y + 20}" text-anchor="middle" font-size="30" font-weight="700" fill="${P.over}">The recount matches the last closing. Thank you!</text>`;
  } else {
    s += `<text x="${M + 34}" y="${y}" font-size="28" font-weight="700" fill="${P.short}">Still different from the last closing:</text>`;
    y += 26;
    for (const d of still) {
      const short = d.diff < 0, col = short ? P.short : P.over;
      s += `<rect x="${M + 24}" y="${y}" width="${W - 2 * M - 48}" height="${rowH - 16}" rx="18" fill="${P.rowBg}"/>`;
      s += `<text x="${M + 48}" y="${y + 46}" font-size="34" font-weight="700" fill="${P.item}">${escXml(d.label === "PHP" ? "PHP (peso cash)" : d.label)}</text>`;
      s += `<text x="${W - M - 48}" y="${y + 48}" text-anchor="end" font-size="36" font-weight="700" fill="${col}">${short ? "SHORT" : "OVER"} ${escXml(fmt(d.diff, d.currency, d.qty))}</text>`;
      s += `<text x="${M + 48}" y="${y + 92}" font-size="25" fill="${P.label}">Should be <tspan fill="${P.strong}" font-weight="700">${escXml(fmt(d.expected, d.currency, d.qty))}</tspan>   ·   Recounted <tspan fill="${P.strong}" font-weight="700">${escXml(fmt(d.counted, d.currency, d.qty))}</tspan></text>`;
      y += rowH;
    }
    y += 34;
    s += `<text x="${W / 2}" y="${y}" text-anchor="middle" font-size="28" font-weight="700" fill="${P.call}">${escXml(closedBy || "Closing teller")} (closing) and ${escXml(teller || "opening teller")} (opening):</text>`;
    s += `<text x="${W / 2}" y="${y + 42}" text-anchor="middle" font-size="28" font-weight="700" fill="${P.call}">please both explain.</text>`;
  }
  return s + `</svg>`;
}
async function sendRecountResult({ token, chatId, threadId, caption, data, fallbackText }) {
  let png = null;
  try { png = renderPng(null, recountSvg(data)); } catch (_) { png = null; }
  if (png && await sendPhoto(token, { chat_id: chatId, message_thread_id: Number(threadId), caption: caption.slice(0, 1000), parse_mode: "HTML" }, png)) return true;
  return sendText(token, { chat_id: chatId, message_thread_id: Number(threadId), text: fallbackText.slice(0, 4000) });
}

// ---------- sending ----------
async function sendPhoto(token, fields, png) {
  const boundary = `----psulit-${crypto.randomBytes(12).toString("hex")}`;
  const part = (k, v) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
  const body = Buffer.concat([...Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => part(k, typeof v === "object" ? JSON.stringify(v) : String(v))),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="handover-mismatch.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  const r = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: "POST", headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` }, body });
  const d = await r.json().catch(() => ({}));
  return !!(r.ok && d.ok);
}
async function sendText(token, payload) {
  try { const r = await L().tgSend(token, payload); const d = await r.json().catch(() => ({})); return !!(r.ok && d.ok); } catch (_) { return false; }
}
// One alert: the Cash Count topic (teller tagged, first alert only) and the PSulit Internal group (teller tagged). No private messages.
// Handover OK: the opening matches the last closing (after what was posted in between). Green image, Cash Count topic only.
function handoverOkSvg({ branch, teller, closedBy, closedAt, openedAt, moved, skipped, checked, theme }) {
  const P = THEMES[theme || process.env.HANDOVER_THEME || "paper"] || THEMES.paper;
  const W = 1000, M = 40;
  const after = afterClosingLines([], moved, 10, true);
  const skipNote = skipText(skipped, false);
  const H = 330 + 60 + (skipNote ? 36 : 0) + (after.length ? 70 + after.length * 40 : 0) + 40;
  const hc = "#2E6B47";
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${H}" fill="${P.bg}"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${H - 2 * M}" rx="28" fill="${P.card}" stroke="${P.border}" stroke-width="2"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="150" rx="28" fill="${hc}"/><rect x="${M}" y="${M + 120}" width="${W - 2 * M}" height="30" fill="${hc}"/>`;
  s += `<text x="${M + 34}" y="${M + 50}" font-size="24" font-weight="700" letter-spacing="3" fill="#CDEBD7">PSULIT · ${escXml(branch.toUpperCase())}</text>`;
  s += `<text x="${M + 34}" y="${M + 112}" font-size="50" font-weight="700" fill="${P.title}">✓ HANDOVER OK</text>`;
  let y = M + 205;
  s += `<text x="${M + 34}" y="${y}" font-size="27" fill="${P.label}">Closed by <tspan font-weight="700" fill="${P.strong}">${escXml(closedBy || "?")}</tspan> · ${escXml(niceTime(closedAt))}</text>`;
  y += 44;
  s += `<text x="${M + 34}" y="${y}" font-size="27" fill="${P.label}">Opened by <tspan font-weight="700" fill="${P.strong}">${escXml(teller || "?")}</tspan> · ${escXml(niceTime(openedAt))}</text>`;
  y += 56;
  s += `<text x="${M + 34}" y="${y}" font-size="28" font-weight="700" fill="#2E6B47">All ${checked || ""} items match the last closing.</text>`.replace("All  items", "All items");
  if (skipNote) { y += 36; s += `<text x="${M + 34}" y="${y}" font-size="22" fill="${P.note}">${escXml(skipNote)}</text>`; }
  if (after.length) {
    y += 30;
    s += `<text x="${M + 34}" y="${y + 24}" font-size="25" font-weight="700" fill="${P.item}">Posted after the closing (included):</text>`;
    y += 50;
    for (const ln of after) { s += `<text x="${M + 48}" y="${y + 24}" font-size="21" fill="${ln.more ? P.label : P.strong}">${escXml(ln.text)}</text>`; y += 40; }
  }
  return s + `</svg>`;
}
async function sendHandoverOk({ token, chatId, threadId, branch, teller, closedBy, closedAt, openedAt, moved, skipped, checked, replyTo }) {
  if (!chatId || !threadId) return false;
  const caption = `✅ <b>Handover OK — ${escHtml(branch)}</b>\n${escHtml(teller || "")}'s opening matches ${escHtml(closedBy || "the last")}'s closing.`;
  const target = { chat_id: chatId, message_thread_id: threadId, ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}) };
  let png = null;
  try { png = renderPng(null, handoverOkSvg({ branch, teller, closedBy, closedAt, openedAt, moved, skipped, checked })); } catch (_) { png = null; }
  if (png && await sendPhoto(token, { ...target, caption, parse_mode: "HTML" }, png)) return true;
  const after = afterClosingLines([], moved, 10, true);
  return sendText(token, { ...target, text: [caption, ...(after.length ? ["", "<b>Posted after the closing:</b>", ...after.map(l => escHtml(l.text))] : [])].join("\n").slice(0, 4000), parse_mode: "HTML", link_preview_options: { is_disabled: true } });
}
async function sendHandoverAlert({ token, chatId, threadId, branch, teller, ref, closedBy, closedAt, openedAt, diffs, moved, replyTo, internal, reminder, skipped }) {
  const link = recountLink(branch, ref);
  const markup = { inline_keyboard: [[{ text: "✍️ Answer here (recount)", url: link }]] };
  const caption = [`${reminder ? `⏰ <b>Reminder (${reminder.minutes} min)</b> — ` : "⚠️ "}<b>Handover mismatch — ${escHtml(branch)}</b>`,
    `${await tagHtml(teller)}, your opening count does not match the last closing. Please recount the items in the image.`,

    `👉 <a href="${escHtml(link)}">Answer here</a>`].join("\n").slice(0, 1000);
  let png = null;
  try { png = renderPng({ branch, teller, closedBy, closedAt, openedAt, diffs, moved, reminder, skipped }); } catch (_) { png = null; }
  const after = afterClosingLines(diffs, moved);
  const textBody = [caption, "", ...diffs.map(d => escHtml(d.line)), ...(after.length ? ["", "<b>Posted after the closing:</b>", ...after.map(l => escHtml(l.text))] : [])].join("\n").slice(0, 4000);
  const deliver = async (target, reply, tk = token) => png
    ? (await sendPhoto(tk, { ...target, caption, parse_mode: "HTML", reply_markup: markup, ...(reply ? { reply_parameters: { message_id: reply, allow_sending_without_reply: true } } : {}) }, png))
      || sendText(tk, { ...target, text: textBody, parse_mode: "HTML", reply_markup: markup, link_preview_options: { is_disabled: true } })
    : sendText(tk, { ...target, text: textBody, parse_mode: "HTML", reply_markup: markup, link_preview_options: { is_disabled: true },
        ...(reply ? { reply_parameters: { message_id: reply, allow_sending_without_reply: true } } : {}) });
  const result = { topic: false, internal: "not set" };
  if (!reminder && chatId && threadId) result.topic = await deliver({ chat_id: chatId, message_thread_id: threadId }, replyTo);   // reminders: not the Cash Count topic
  const it = (internal || reminder) ? await internalTarget(token) : null;   // reminders go to PSulit Internal (teller tagged); no private messages
  if (it) result.internal = (await deliver(it)) ? "sent" : "failed (is the bot in the Internal group?)";
  return result;
}

// Only the overnight handover is checked: the last closing of the previous day -> the MORNING opening
// (not the shift changes during the day). Solaire: Night closing (posted after midnight) -> Morning opening.
// Alphaland has one shift, so its closing is labelled "Morning" but is posted the evening before.
function calDay(stampText) {
  const m = String(stampText || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return Number(m[3]) * 10000 + Number(m[1]) * 100 + Number(m[2]);
  const iso = String(stampText || "").match(/(\d{4})-(\d{2})-(\d{2})/);
  return iso ? Number(iso[1]) * 10000 + Number(iso[2]) * 100 + Number(iso[3]) : null;
}
function isNightToMorning(openingShift, closingShift, closedAt, openedAt) {
  // Every MORNING opening (both branches) is checked against the branch's last closing, whatever that closing's shift.
  return /morning/i.test(String(openingShift || ""));
}

module.exports = { renderPng, sendPhoto, handoverOkSvg, sendHandoverOk, afterClosingLines, countedBefore, internalTarget, sendText, escHtml, recountSvg, sendRecountResult, isNightToMorning, stamp, stampMs, manilaStamp, niceTime, movesBetween, sendHandoverAlert, handoverSvg, tellerHandle, tagHtml };
