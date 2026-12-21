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
// Colourful version of the Currency Stock page: green header, coloured PHP / Foreign / Total cards, a coloured badge per currency.
const PALETTE = ["#2E7D5B", "#1F6FB2", "#C2185B", "#E07A1F", "#6A4BC4", "#00838F", "#B23A3A", "#7A8B1F", "#AD5AA8", "#3F51B5"];
const CUR_COLOR = { USD: "#2E7D5B", EUR: "#1F6FB2", JPY: "#C2185B", CNY: "#B23A3A", KRW: "#3F51B5", HKD: "#E07A1F", SGD: "#00838F",
  AUD: "#6A4BC4", CAD: "#D84315", GBP: "#283593", AED: "#7A8B1F", THB: "#AD5AA8", TWD: "#00897B", MYR: "#F9A825", SAR: "#2E7D32" };
function stockSvg({ when, phpCash, fxPhp, total, items }) {
  const W = 1000, M = 30, rowH = 100, head = 170, cards = 300;
  const Ht = head + cards + items.length * rowH + 70;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Ht}" viewBox="0 0 ${W} ${Ht}" font-family="DejaVu Sans">`;
  s += `<defs><linearGradient id="hd" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1E7B4F"/><stop offset="1" stop-color="#0F5A8A"/></linearGradient></defs>`;
  s += `<rect width="${W}" height="${Ht}" fill="#F1F4F2"/><rect width="${W}" height="${head}" fill="url(#hd)"/>`;
  s += `<text x="${M + 10}" y="75" font-size="46" font-weight="bold" fill="#FFFFFF">Currency Stock · Solaire</text>`;
  s += `<text x="${M + 10}" y="128" font-size="26" fill="#E3F2EA">${x(when)} · today's opening + all transactions since</text>`;
  const card = (cx, cy, w, h, label, val, bg, fg) => `<rect x="${cx}" y="${cy}" width="${w}" height="${h}" rx="18" fill="${bg}"/>` +
    `<text x="${cx + 28}" y="${cy + 48}" font-size="24" fill="#FFFFFF" fill-opacity="0.85" letter-spacing="2">${x(label)}</text>` +
    `<text x="${cx + 28}" y="${cy + 100}" font-size="40" font-weight="bold" fill="${fg}">${x(val)}</text>`;
  const cw = (W - 2 * M - 20) / 2;
  s += card(M, head + 20, cw, 125, "PHP CASH", peso(phpCash), "#2E9E5B", "#FFFFFF");
  s += card(M + cw + 20, head + 20, cw, 125, "FOREIGN (IN ₱)", peso(fxPhp), "#1F78C8", "#FFFFFF");
  s += card(M, head + 160, W - 2 * M, 125, "TOTAL", peso(total), "#F2A91E", "#3A2600");
  let y = head + cards + 10;
  s += `<rect x="${M}" y="${y}" width="${W - 2 * M}" height="${items.length * rowH}" rx="18" fill="#FFFFFF" stroke="#DDE5E0" stroke-width="2"/>`;
  items.forEach((it, i) => {
    const ry = y + i * rowH, c = CUR_COLOR[it.cur] || PALETTE[i % PALETTE.length];
    if (i) s += `<line x1="${M + 20}" x2="${W - M - 20}" y1="${ry}" y2="${ry}" stroke="#E6ECE8" stroke-width="2"/>`;
    s += `<rect x="${M + 22}" y="${ry + 18}" width="110" height="64" rx="32" fill="${c}"/>`;
    s += `<text x="${M + 77}" y="${ry + 61}" font-size="28" font-weight="bold" text-anchor="middle" fill="#FFFFFF">${x(it.cur)}</text>`;
    s += `<text x="${M + 155}" y="${ry + 60}" font-size="26" fill="#55625B">${x(NAMES[it.cur] || "")}</text>`;
    s += `<text x="${W - M - 30}" y="${ry + 48}" font-size="36" font-weight="bold" text-anchor="end" fill="${c}">${x(amt(it.amount))}</text>`;
    s += `<text x="${W - M - 30}" y="${ry + 82}" font-size="22" text-anchor="end" fill="#55625B">${it.php != null ? x(peso(it.php) + " · @" + it.rate) : ""}</text>`;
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
  if (!force && (mins < 13 * 60 - 2 || mins > 23 * 60 + 10)) return { statusCode: 200, body: "outside 1 PM to 11 PM" };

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
  try { const png = H.renderPng(null, stockSvg({ when, phpCash, fxPhp, total, items })); sent = await H.sendPhoto(token, { ...chat, caption, parse_mode: "HTML" }, png); } catch (e) { console.log("stock-update image failed:", e && e.message); }
  if (!sent) {
    how = "text";
    sent = await sendText(token, chat, caption + "\n\n" + items.map(x => `${FLAG[x.cur] || "💵"} ${x.cur}: <b>${amt(x.amount)}</b>${x.php != null ? " · " + peso(x.php) : ""}`).join("\n"));
  }
  console.log("stock-update", JSON.stringify({ sent, how, phpCash, fxPhp }));
  return { statusCode: 200, body: JSON.stringify({ sent, how }) };
};
