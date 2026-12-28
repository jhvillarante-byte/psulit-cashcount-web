// Solaire currency stock update for Jay (owner, Dec 21): every 30 minutes from 1:00 PM to 11:00 PM Manila, post the
// running stock (PHP + each currency) to the "PSulit Cash Count Updates" Telegram group, via the Cash Count bot.
// Stock = the day's morning opening (or last night's closing) + every transaction and Cash Log entry since (dayStart rule).
// Group: env STOCK_UPDATE_CHAT ("-100…"), or found once by its title in getUpdates and remembered in Netlify Blobs.
// Read only; never changes the sheet.
const C = require("./count-check");
const O = require("./once");
const L = require("./send-report-live");
const H = require("./handover");

let blobs = null;
try { blobs = require("@netlify/blobs"); } catch (_) { blobs = null; }

const BRANCH = "Solaire";
// "Cash Count Updates" group (ID from @RawDataBot, Dec 21).
const DEFAULT_CHAT = "-5327463205";
const TITLE_RE = /cash\s*count\s*update|stock\s*update/i;
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const peso = (n) => "₱" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amt = (n) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const FLAG = { USD: "🇺🇸", EUR: "🇪🇺", GBP: "🇬🇧", JPY: "🇯🇵", CNY: "🇨🇳", HKD: "🇭🇰", SGD: "🇸🇬", AUD: "🇦🇺", CAD: "🇨🇦", KRW: "🇰🇷",
  TWD: "🇹🇼", THB: "🇹🇭", MYR: "🇲🇾", AED: "🇦🇪", SAR: "🇸🇦", KWD: "🇰🇼", QAR: "🇶🇦", BHD: "🇧🇭", VND: "🇻🇳", IDR: "🇮🇩", CHF: "🇨🇭", NZD: "🇳🇿", BND: "🇧🇳" };

async function target(event, token) {
  const m = String(process.env.STOCK_UPDATE_CHAT || "").trim().match(/^(-?\d+)(?:[:/](\d+))?$/);
  if (m) return { chat_id: m[1], ...(m[2] ? { message_thread_id: m[2] } : {}) };
  let store = null;
  try { if (blobs) { if (event && blobs.connectLambda) blobs.connectLambda(event); store = blobs.getStore("alert-once"); } } catch (_) { store = null; }
  try { const saved = store && await store.get("stock-update chat"); if (saved) return { chat_id: saved }; } catch (_) {}
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=100&timeout=0`, { signal: AbortSignal.timeout(5000) });
    const d = await r.json();
    for (const u of (d && d.result) || []) {
      const chat = (u.my_chat_member || u.message || u.channel_post || {}).chat;
      if (chat && TITLE_RE.test(String(chat.title || ""))) {
        console.log("stock-update chat id (set STOCK_UPDATE_CHAT):", chat.id);
        try { if (store) await store.set("stock-update chat", String(chat.id)); } catch (_) {}
        return { chat_id: String(chat.id) };
      }
    }
  } catch (_) {}
  return { chat_id: DEFAULT_CHAT };
}

async function sendText(token, chat, text) {
  try { const res = await L.tgSend(token, { ...chat, text, parse_mode: "HTML", disable_web_page_preview: true }); const d = await res.json().catch(() => ({})); return !!(res.ok && d.ok); } catch (_) { return false; }
}

const NAMES = { USD: "US Dollar", EUR: "Euro", GBP: "British Pound", JPY: "Japanese Yen", CNY: "Chinese Yuan", HKD: "Hong Kong Dollar",
  SGD: "Singapore Dollar", AUD: "Australian Dollar", CAD: "Canadian Dollar", KRW: "Korean Won", TWD: "Taiwan Dollar", THB: "Thai Baht",
  MYR: "Malaysian Ringgit", AED: "UAE Dirham", SAR: "Saudi Riyal", KWD: "Kuwaiti Dinar", QAR: "Qatari Riyal", BHD: "Bahraini Dinar",
  VND: "Vietnamese Dong", IDR: "Indonesian Rupiah", CHF: "Swiss Franc", NZD: "NZ Dollar", BND: "Brunei Dollar" };
const x = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Same look as the Currency Stock page (stock.html): green header, white PHP / Foreign / Total cards, a flag per currency.
const star = (cx, cy, r, fill) => { let p = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.42 : r; p.push((cx + rr * Math.cos(a)).toFixed(1) + "," + (cy + rr * Math.sin(a)).toFixed(1)); } return `<polygon points="${p.join(" ")}" fill="${fill}"/>`; };
function flagSvg(cur, X, Y) {
  const w = 66, h = 44, r = (x, y, ww, hh, f) => `<rect x="${X + x}" y="${Y + y}" width="${ww}" height="${hh}" fill="${f}"/>`;
  let g = "";
  switch (cur) {
    case "USD": g = r(0, 0, w, h, "#FFFFFF"); for (let i = 0; i < 7; i++) g += r(0, i * h / 6.5, w, h / 13, "#B22234"); g += r(0, 0, 28, 24, "#3C3B6E"); break;
    case "CNY": g = r(0, 0, w, h, "#DE2910") + star(X + 13, Y + 13, 8, "#FFDE00") + star(X + 25, Y + 6, 2.5, "#FFDE00") + star(X + 28, Y + 12, 2.5, "#FFDE00") + star(X + 28, Y + 19, 2.5, "#FFDE00") + star(X + 25, Y + 24, 2.5, "#FFDE00"); break;
    case "EUR": g = r(0, 0, w, h, "#003399"); for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; g += star(X + 33 + 13 * Math.cos(a), Y + 22 + 13 * Math.sin(a), 2.6, "#FFCC00"); } break;
    case "AED": g = r(0, 0, w, h / 3, "#00732F") + r(0, h / 3, w, h / 3, "#FFFFFF") + r(0, 2 * h / 3, w, h / 3, "#000000") + r(0, 0, 17, h, "#FF0000"); break;
    case "CAD": g = r(0, 0, w, h, "#FFFFFF") + r(0, 0, 16, h, "#FF0000") + r(w - 16, 0, 16, h, "#FF0000") + star(X + 33, Y + 22, 11, "#FF0000"); break;
    case "HKD": g = r(0, 0, w, h, "#DE2910"); for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * 2 * Math.PI / 5; g += `<ellipse cx="${(X + 33 + 8 * Math.cos(a)).toFixed(1)}" cy="${(Y + 22 + 8 * Math.sin(a)).toFixed(1)}" rx="6" ry="3.6" transform="rotate(${(a * 180 / Math.PI).toFixed(0)} ${(X + 33 + 8 * Math.cos(a)).toFixed(1)} ${(Y + 22 + 8 * Math.sin(a)).toFixed(1)})" fill="#FFFFFF"/>`; } break;
    case "JPY": g = r(0, 0, w, h, "#FFFFFF") + `<circle cx="${X + 33}" cy="${Y + 22}" r="12" fill="#BC002D"/>`; break;
    case "GBP": g = r(0, 0, w, h, "#012169") + `<path d="M${X} ${Y}L${X + w} ${Y + h}M${X + w} ${Y}L${X} ${Y + h}" stroke="#FFFFFF" stroke-width="8"/><path d="M${X} ${Y}L${X + w} ${Y + h}M${X + w} ${Y}L${X} ${Y + h}" stroke="#C8102E" stroke-width="3"/>` + r(0, 16, w, 12, "#FFFFFF") + r(27, 0, 12, h, "#FFFFFF") + r(0, 18.5, w, 7, "#C8102E") + r(29.5, 0, 7, h, "#C8102E"); break;
    case "AUD": g = r(0, 0, w, h, "#012169") + r(0, 9, 30, 4, "#FFFFFF") + r(13, 0, 4, 22, "#FFFFFF") + r(0, 10, 30, 2, "#C8102E") + r(14, 0, 2, 22, "#C8102E") + star(X + 16, Y + 33, 5, "#FFFFFF") + star(X + 50, Y + 10, 3, "#FFFFFF") + star(X + 44, Y + 22, 3, "#FFFFFF") + star(X + 56, Y + 20, 3, "#FFFFFF") + star(X + 50, Y + 36, 3, "#FFFFFF"); break;
    case "KRW": g = r(0, 0, w, h, "#FFFFFF") + `<path d="M${X + 23} ${Y + 22}A10 10 0 0 1 ${X + 43} ${Y + 22}Z" fill="#CD2E3A"/><path d="M${X + 23} ${Y + 22}A10 10 0 0 0 ${X + 43} ${Y + 22}Z" fill="#0047A0"/>`; break;
    case "SGD": g = r(0, 0, w, h / 2, "#EF3340") + r(0, h / 2, w, h / 2, "#FFFFFF") + `<circle cx="${X + 13}" cy="${Y + 11}" r="6" fill="#FFFFFF"/><circle cx="${X + 15}" cy="${Y + 11}" r="6" fill="#EF3340"/>`; break;
    case "THB": g = r(0, 0, w, h, "#A51931") + r(0, h / 6, w, 2 * h / 3, "#F4F5F8") + r(0, h / 3, w, h / 3, "#2D2A4A"); break;
    case "TWD": g = r(0, 0, w, h, "#FE0000") + r(0, 0, 33, 22, "#000095") + star(X + 16.5, Y + 11, 6, "#FFFFFF"); break;
    case "MYR": g = r(0, 0, w, h, "#FFFFFF"); for (let i = 0; i < 7; i++) g += r(0, i * h / 7, w, h / 14, "#CC0001"); g += r(0, 0, 33, 25, "#010066") + star(X + 22, Y + 12, 5, "#FFCC00"); break;
    case "SAR": g = r(0, 0, w, h, "#006C35") + r(16, 27, 34, 3, "#FFFFFF"); break;
    case "KWD": g = r(0, 0, w, h / 3, "#007A3D") + r(0, h / 3, w, h / 3, "#FFFFFF") + r(0, 2 * h / 3, w, h / 3, "#CE1126") + `<polygon points="${X},${Y} ${X + 17},${Y + 15} ${X + 17},${Y + 29} ${X},${Y + h}" fill="#000"/>`; break;
    case "QAR": g = r(0, 0, w, h, "#8A1538") + r(0, 0, 20, h, "#FFFFFF"); break;
    case "IDR": g = r(0, 0, w, h / 2, "#CE1126") + r(0, h / 2, w, h / 2, "#FFFFFF"); break;
    case "VND": g = r(0, 0, w, h, "#DA251D") + star(X + 33, Y + 22, 12, "#FFFF00"); break;
    case "CHF": g = r(0, 0, w, h, "#FF0000") + r(29, 10, 8, 24, "#FFFFFF") + r(21, 18, 24, 8, "#FFFFFF"); break;
    case "NZD": g = r(0, 0, w, h, "#012169") + r(0, 9, 30, 4, "#FFFFFF") + r(13, 0, 4, 22, "#FFFFFF") + r(0, 10, 30, 2, "#C8102E") + r(14, 0, 2, 22, "#C8102E") + star(X + 50, Y + 10, 3.5, "#C8102E") + star(X + 44, Y + 22, 3.5, "#C8102E") + star(X + 56, Y + 20, 3.5, "#C8102E") + star(X + 50, Y + 36, 3.5, "#C8102E"); break;
    default: g = r(0, 0, w, h, "#D9E2DC") + `<text x="${X + 33}" y="${Y + 28}" font-size="14" font-weight="bold" text-anchor="middle" fill="#4B5A52">${x(cur)}</text>`;
  }
  const id = "f" + cur;
  return `<clipPath id="${id}"><rect x="${X}" y="${Y}" width="${w}" height="${h}" rx="6"/></clipPath><g clip-path="url(#${id})">${g}</g><rect x="${X}" y="${Y}" width="${w}" height="${h}" rx="6" fill="none" stroke="#000000" stroke-opacity="0.12" stroke-width="1.5"/>`;
}
function stockSvg({ when, lastCount, phpCash, fxPhp, total, items }) {
  const W = 1000, M = 40, rowH = 120, head = 150, info = 90, cards = 330;
  const Ht = head + info + cards + items.length * rowH + 50;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Ht}" viewBox="0 0 ${W} ${Ht}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${Ht}" fill="#F3F5F2"/><rect width="${W}" height="${head}" fill="#1F6B45"/>`;
  s += `<text x="${M}" y="92" font-size="50" font-weight="bold" fill="#FFFFFF">Currency Stock</text>`;
  s += `<rect x="${W - M - 190}" y="45" width="190" height="62" rx="14" fill="#174F34"/><rect x="${W - M - 184}" y="51" width="178" height="50" rx="10" fill="#FFFFFF"/>`;
  s += `<text x="${W - M - 95}" y="85" font-size="26" text-anchor="middle" font-weight="bold" fill="#1F6B45">Solaire</text>`;
  const lc = lastCount ? ` · last count: ${lastCount.type} by ${lastCount.teller}, ${String(lastCount.at || "").slice(5, 16).replace("-", "/")}` : "";
  const line = `Solaire · ${when}${lc}`;
  const cut = line.length > 62 ? line.lastIndexOf(" ", 62) : -1;
  const l1 = cut > 0 ? line.slice(0, cut) : line, l2 = cut > 0 ? line.slice(cut + 1) : "";
  s += `<text x="${M}" y="${head + 42}" font-size="25" fill="#6B7A72"><tspan font-weight="bold">Solaire</tspan>${x(l1.slice(7))}</text>`;
  if (l2) s += `<text x="${M}" y="${head + 76}" font-size="25" fill="#6B7A72">${x(l2)}</text>`;
  const top = head + info;
  const card = (cx, cy, w, h, label, val) => `<rect x="${cx}" y="${cy}" width="${w}" height="${h}" rx="22" fill="#FFFFFF" stroke="#E3E8E4" stroke-width="2"/>` +
    `<text x="${cx + 32}" y="${cy + 52}" font-size="26" font-weight="bold" fill="#6B7A72" letter-spacing="2">${x(label)}</text>` +
    `<text x="${cx + 32}" y="${cy + 112}" font-size="46" font-weight="bold" fill="#1D2A24">${x(val)}</text>`;
  const cw = (W - 2 * M - 26) / 2;
  s += card(M, top, cw, 150, "PHP CASH", peso(phpCash));
  s += card(M + cw + 26, top, cw, 150, "FOREIGN (IN ₱)", peso(fxPhp));
  s += card(M, top + 175, W - 2 * M, 150, "TOTAL", peso(total));
  const y = top + cards + 10;
  s += `<rect x="${M}" y="${y}" width="${W - 2 * M}" height="${items.length * rowH}" rx="22" fill="#FFFFFF" stroke="#E3E8E4" stroke-width="2"/>`;
  items.forEach((it, i) => {
    const ry = y + i * rowH;
    if (i) s += `<line x1="${M}" x2="${W - M}" y1="${ry}" y2="${ry}" stroke="#E3E8E4" stroke-width="2"/>`;
    s += flagSvg(it.cur, M + 40, ry + 38);
    s += `<text x="${M + 140}" y="${ry + 55}" font-size="38" font-weight="bold" fill="${it.amount < 0 ? "#B4322A" : "#1D2A24"}">${x(it.cur)}</text>`;
    s += `<text x="${M + 140}" y="${ry + 95}" font-size="28" fill="#6B7A72">${x(NAMES[it.cur] || "")}</text>`;
    s += `<text x="${W - M - 36}" y="${ry + 58}" font-size="42" font-weight="bold" text-anchor="end" fill="${it.amount < 0 ? "#B4322A" : "#1D2A24"}">${x(amt(it.amount))}</text>`;
    s += `<text x="${W - M - 36}" y="${ry + 95}" font-size="24" text-anchor="end" fill="#4B5A52">${it.php != null ? x(peso(it.php) + " · @" + it.rate) : ""}</text>`;
  });
  return s + `</svg>`;
}

exports.handler = async (event) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.AUDIT_READER_URL || !process.env.AUDIT_READER_SECRET) return { statusCode: 200, body: "not configured" };
  const now = new Date();
  const mnl = new Date(now.getTime() + 8 * 3600000);
  const mins = mnl.getUTCHours() * 60 + mnl.getUTCMinutes();
  const force = !!(event && event.queryStringParameters && event.queryStringParameters.test === "1");
  if (!force && (mins < 10 * 60 - 2 || mins > 23 * 60 + 10)) return { statusCode: 200, body: "outside 10 AM to 11 PM" };

  const chat = await target(event, token);
  if (!chat) { console.log("stock-update: group not found yet"); return { statusCode: 200, body: "group not found" }; }
  if (!force && !(await O.claim(event, "stock-update " + O.slotKey(now.getTime(), 30)))) return { statusCode: 200, body: "already sent" };

  let r = null;
  try { r = await C.computeExpected(BRANCH, null, { dayStart: true }); } catch (e) { r = { warning: String(e && e.message || e) }; }
  const when = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(now);
  let sent = false, how = "image";
  if (!r || !r.expected) {
    const text = `💱 <b>PSulit Solaire — currency stock</b> · ${esc(when)}\nNot available right now (${esc(r && r.warning || "no data")}). Next update in 30 minutes.`;
    sent = await sendText(token, chat, text); how = "text";
    return { statusCode: 200, body: JSON.stringify({ sent, how }) };
  }
  const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
  const items = Object.entries(r.expected).filter(([cur]) => cur !== "PHP")
    .map(([cur, amount]) => { const rate = r.rates && r.rates[cur] ? r.rates[cur].rate : null; return { cur, amount: round(amount, 2), rate, php: rate != null ? round(amount * rate, 2) : null }; })
    .filter(x => Math.abs(x.amount) > 0.004).sort((a, b) => (b.php || 0) - (a.php || 0));
  const phpCash = round(Number(r.expected.PHP || 0), 2);
  const fxPhp = round(items.reduce((t, x) => t + (x.php || 0), 0), 2);
  const total = round(phpCash + fxPhp, 2);
  const caption = `💱 <b>PSulit Solaire — currency stock</b> · ${esc(when)}\n🇵🇭 PHP cash: <b>${peso(phpCash)}</b>\nForeign (in ₱): <b>${peso(fxPhp)}</b>\nTotal: <b>${peso(total)}</b>`;
  try { const png = H.renderPng(null, stockSvg({ when: "updated " + new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" }).format(now), lastCount: r.last ? { at: r.last.at, teller: r.last.teller, type: r.last.type } : null, phpCash, fxPhp, total, items })); sent = await H.sendPhoto(token, { ...chat, caption, parse_mode: "HTML" }, png); } catch (e) { console.log("stock-update image failed:", e && e.message); }
  if (!sent) {
    how = "text";
    sent = await sendText(token, chat, caption + "\n\n" + items.map(x => `${FLAG[x.cur] || "💵"} ${x.cur}: <b>${amt(x.amount)}</b>${x.php != null ? " · " + peso(x.php) : ""}`).join("\n"));
  }
  console.log("stock-update", JSON.stringify({ sent, how, phpCash, fxPhp }));
  return { statusCode: 200, body: JSON.stringify({ sent, how }) };
};
