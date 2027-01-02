// Jan 2, 2027 (Ms. Jen): marks voided transactions and adds re-posted ARs in the live "<Branch> Transactions" tab.
// The transaction app only sends {id}; the job itself is read back from the transaction app with that random id,
// so only jobs the transaction app really made are run, each one once. The sheet work is done by the standalone
// Apps Script "PSulit Transaction Sheet Fixer" (TX_SHEET_WEBHOOK_URL / TX_SHEET_SECRET).
const O = require("./once");
const TX_APP = process.env.TX_APP_URL || "https://psulit-transactions.netlify.app";
const SPREADSHEET_ID = "1_msQClr0yfx_jTKeEfop6lnfNvBPd-sNNMkgLnBgsrU";

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "POST only" };
  let b; try { b = JSON.parse(event.body || "{}"); } catch (_) { return { statusCode: 400, body: "bad json" }; }
  const id = String(b.id || "");
  if (!/^[a-f0-9]{18}$/.test(id)) return { statusCode: 400, body: "bad id" };
  const r = await fetch(`${TX_APP}/api/txsheet/info?id=${id}`, { signal: AbortSignal.timeout(10000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok || !d.job) return { statusCode: 404, body: "not found" };
  const job = d.job;
  if (!["TX_VOID", "TX_REPOST"].includes(job.eventType)) return { statusCode: 400, body: "bad job" };
  if (!(await O.claim(event, `tx-sheet ${id}`))) return { statusCode: 200, body: JSON.stringify({ ok: true, already: true }) };
  // its own Apps Script web app ("PSulit Transaction Sheet Fixer"), separate from the cash count bridge
  const url = process.env.TX_SHEET_WEBHOOK_URL;
  const secrets = [process.env.TX_SHEET_SECRET].filter(Boolean);
  if (!url || !secrets.length) return { statusCode: 500, body: JSON.stringify({ ok: false, error: "TX_SHEET_WEBHOOK_URL / TX_SHEET_SECRET not set in Netlify" }) };
  let last = "failed";
  for (const secret of secrets) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(25000),
        body: JSON.stringify({ ...job, spreadsheetId: SPREADSHEET_ID, secret }) });
      const out = await res.json().catch(() => ({}));
      if (out && out.ok === true) return { statusCode: 200, body: JSON.stringify(out) };
      last = (out && out.error) || `HTTP ${res.status}`;
      if (!/unauthor/i.test(last)) break;
    } catch (e) { last = e.message; }
  }
  return { statusCode: 502, body: JSON.stringify({ ok: false, error: last }) };
};
