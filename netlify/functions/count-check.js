// Expected foreign-currency amounts for the count being entered: the branch's latest Cash Count (from the sheet, via the
// Audit Reader) plus the BUY/SELL transactions posted since. The app compares these with what the teller entered and
// asks them to check before sending when a currency does not match (e.g. a typed 6581 instead of 1 in one bill box).
// PHP: last count + transactions (BUY pays out, SELL takes in) + Cash Log entries of the Forex Drawer since the last count.
// Read only; fails open (no warning) on any error.
const { verifyToken, json, requirePost, parseBody } = require("./_auth");

const num = (v) => { const x = Number(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")); return Number.isFinite(x) ? x : 0; };
// "11/25/2026, 19:02:11" | "11/25/2026 19:09:26" | "2026-11-25 19:02:11" -> "2026-11-25 19:02:11" (Manila time as written)
function stamp(v) {
  const s = String(v == null ? "" : v).trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")} ${m[4].padStart(2, "0")}:${m[5]}:${(m[6] || "00")}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4].padStart(2, "0")}:${m[5]}:${(m[6] || "00")}`;
  return "";
}
const field = (row, ...names) => { for (const n of names) if (row[n] !== undefined) return row[n]; return ""; };

// Shared: expected amounts for a branch right now (last count + transactions + Cash Log since). Also used by php-alert.js.
// opts.dayStart (Ms. Jen, Dec 20): start from the day's MORNING OPENING (the first Opening of the operating day, which runs
// 5:00 AM to 5:00 AM) and add every transaction since; before that day's first opening, start from the last count of the
// previous operating day (the night closing). Mid-day handover counts are ignored, so a count entered late cannot make
// transactions count twice. Used by the stock page and the PHP alerts; the teller's count check still uses the latest count.
async function computeExpected(branch, asOf, opts) {
  const dayStart = !!(opts && opts.dayStart);
  // asOf (optional, "YYYY-MM-DD HH:MM:SS" Manila): the amounts as they stood at that moment (later counts and entries ignored)
  const readerUrl = process.env.AUDIT_READER_URL, secret = process.env.AUDIT_READER_SECRET;
  if (!readerUrl || !secret) return { ok: true, expected: null, warning: "Audit Reader not configured." };
  try {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
    const url = readerUrl + (readerUrl.includes("?") ? "&" : "?") + "branch=" + encodeURIComponent(branch) + "&date=" + today + "&auditRead=all&secret=" + encodeURIComponent(secret);
    const out = JSON.parse(await (await fetch(url, { signal: AbortSignal.timeout(20000) })).text());
    if (!out || out.ok !== true || !out.sheets) return ({ ok: true, expected: null, warning: String((out && out.error) || "No answer from reader.") });
    const counts = (out.sheets[branch + " Cash Count"] || {}).rows || [];
    const cashlog = (out.sheets[branch + " Expense & Cash Movement"] || {}).rows || [];
    const txs = (out.sheets[branch + " Transactions"] || {}).rows || [];
    // latest count = the reference with the latest Submitted At
    let last = null;
    for (const r of counts) {
      const at = stamp(field(r, "Submitted At")), ref = String(field(r, "Reference") || "").trim();
      if (!at || !ref) continue;
      if (asOf && at > asOf) continue;
      if (!last || at > last.at) last = { at, ref, teller: String(field(r, "Teller") || ""), type: String(field(r, "Count Type") || ""), shift: String(field(r, "Shift") || "") };
    }
    if (dayStart) {
      const opDay = (st) => { const d = new Date(Date.parse(st.replace(" ", "T") + "Z") - 5 * 3600000); return d.toISOString().slice(0, 10); };
      const nowSt = asOf || new Date(Date.now() + 8 * 3600000).toISOString().replace("T", " ").slice(0, 19);
      const today = opDay(nowSt);
      const seen = {};
      for (const r of counts) {
        const at = stamp(field(r, "Submitted At")), ref = String(field(r, "Reference") || "").trim();
        if (!at || !ref || at > nowSt || seen[ref]) continue;
        seen[ref] = { at, ref, teller: String(field(r, "Teller") || ""), type: String(field(r, "Count Type") || ""), shift: String(field(r, "Shift") || "") };
      }
      const all = Object.values(seen);
      const firstOpen = all.filter(c => /opening/i.test(c.type) && opDay(c.at) === today).sort((a, b) => a.at < b.at ? -1 : 1)[0];
      const prevLast = all.filter(c => opDay(c.at) < today).sort((a, b) => a.at < b.at ? 1 : -1)[0];
      last = firstOpen || prevLast || last;
    }
    if (!last) return ({ ok: true, expected: null, warning: "No earlier count found." });
    // A handover recount adds rows to the same count (Sync Key "<ref>:RECOUNT-FOREX-PHP"). The recount replaces the first
    // figure for that item; it must not be added on top (Dec 20: Solaire PHP was counted twice on the stock page).
    const lastRows = counts.filter(r => String(field(r, "Reference")).trim() === last.ref && String(field(r, "Category")).trim() === "Forex Cash");
    const itemKey = (r) => String(field(r, "Sync Key") || "").split(":").slice(1).join(":").replace(/^RECOUNT-/i, "").toUpperCase();
    const recounted = new Set(lastRows.filter(r => /:RECOUNT-/i.test(String(field(r, "Sync Key") || ""))).map(itemKey));
    const base = {};
    for (const r of lastRows) {
      const sk = String(field(r, "Sync Key") || "");
      if (!/:RECOUNT-/i.test(sk) && recounted.has(itemKey(r))) continue;   // superseded by the recount
      const cur = String(field(r, "Currency")).trim().toUpperCase();
      if (!cur) continue;
      base[cur] = (base[cur] || 0) + num(field(r, "Amount"));
    }
    const expected = { ...base }, moved = {};
    for (const t of txs) {
      const at = stamp(field(t, "Official Timestamp"));
      if (!at || at <= last.at) continue;
      if (asOf && at > asOf) continue;
      if (/void/i.test(String(field(t, "Status") || ""))) continue;
      const cur = String(field(t, "Currency")).trim().toUpperCase(), type = String(field(t, "Transaction Type")).trim().toUpperCase();
      if (!cur || cur === "PHP") continue;
      const amt = num(field(t, "Foreign Amount")), sign = type === "BUY" ? 1 : type === "SELL" ? -1 : 0;
      if (!sign) continue;
      expected[cur] = (expected[cur] || 0) + sign * amt;
      moved[cur] = (moved[cur] || 0) + sign * amt;
      const php = num(field(t, "PHP Equivalent"));          // BUY pays pesos out, SELL takes pesos in
      expected.PHP = (expected.PHP || 0) - sign * php;
      moved.PHP = (moved.PHP || 0) - sign * php;
    }
    // Cash Log (Expense & Cash Movement) entries that move physical pesos in or out of the Forex Drawer
    const isForex = (v) => /^forex( drawer)?$/i.test(String(v || "").trim());
    for (const e of cashlog) {
      const created = String(field(e, "Created At") || "");
      const t = Date.parse(created);
      if (!Number.isFinite(t)) continue;
      const at = new Date(t + 8 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19);   // Manila wall time
      if (at <= last.at) continue;
      if (asOf && at > asOf) continue;
      const desc = String(field(e, "Description") || "");
      if (/^\[VOIDED/i.test(desc)) continue;
      if (!/physical cash/i.test(String(field(e, "Asset Type") || "Physical Cash"))) continue;
      // Foreign currency moved through the Cash Log (client pickup at the other branch, its "pickup done" settlement,
      // inter-branch sends, owner collection in USD...) changes that currency's stock, not the pesos (Dec 25: the USD
      // 2,000 Father Bendoy pickup left on Dec 23, then AR 1293 sold it; without this it came off the stock twice).
      const fxCur = String(field(e, "Actual Currency") || "PHP").trim().toUpperCase();
      const cat = String(field(e, "Category") || "").trim(), amt = fxCur === "PHP" ? num(field(e, "Amount PHP")) : num(field(e, "Actual Amount"));
      const from = field(e, "Fund / Drawer"), to = field(e, "Destination Fund");
      let sign = 0;
      if (/internal transfer/i.test(cat)) sign = isForex(to) && !isForex(from) ? 1 : isForex(from) && !isForex(to) ? -1 : 0;
      else if (!isForex(from)) sign = 0;
      else if (/inter-branch transfer in|receivable settlement|^payable$|^owner\s+(capital\s+contribution|additional\s+fund)$/i.test(cat)) sign = 1;   // cash comes into the drawer
      else if (/^(hive|lotto)/i.test(cat)) sign = 0;
      else sign = -1;                                                                           // expenses, transfers out, paybacks, cash lent
      if (fxCur !== "PHP" && /exchange/i.test(cat)) sign = 0;                                  // currency exchange: left to the audit
      if (!sign || !amt) continue;
      expected[fxCur] = (expected[fxCur] || 0) + sign * amt;
      moved[fxCur] = (moved[fxCur] || 0) + sign * amt;
    }
    // Latest BUY rate per currency (for showing stock in pesos on the stock board). Any time, not only since the count.
    const rates = {};
    for (const t of txs) {
      const at = stamp(field(t, "Official Timestamp"));
      if (!at || (asOf && at > asOf) || /void/i.test(String(field(t, "Status") || ""))) continue;
      if (String(field(t, "Transaction Type")).trim().toUpperCase() !== "BUY") continue;
      const cur = String(field(t, "Currency")).trim().toUpperCase(), rate = num(field(t, "Rate"));
      if (!cur || cur === "PHP" || !(rate > 0)) continue;
      if (!rates[cur] || at > rates[cur].at) rates[cur] = { rate, at };
    }
    return { ok: true, last, base, moved, expected, rates };
  } catch (e) {
    return { ok: true, expected: null, warning: e instanceof Error ? e.message : String(e) };
  }
}

exports.handler = async (event) => {
  const wrong = requirePost(event);
  if (wrong) return wrong;
  if (!verifyToken(event.headers.authorization || event.headers.Authorization)) return json(401, { ok: false, error: "Session expired. Please log in again." });
  const body = parseBody(event) || {};
  const branch = body.branch === "Alphaland" ? "Alphaland" : body.branch === "Solaire" ? "Solaire" : "";
  if (!branch) return json(400, { ok: false, error: "Unknown branch." });
  return json(200, await computeExpected(branch));
};
exports.computeExpected = computeExpected;
