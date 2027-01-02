// one-time check (Jan 2, 2027): is the Transaction Sheet Fixer reachable? Harmless: AR 2089's 2:02 PM row is already Voided,
// so the script finds it and changes nothing. Deleted right after use.
const O = require("./once");
exports.handler = async (event) => {
  if (!(await O.claim(event, "tx-check-once-20270102"))) return { statusCode: 200, body: "already used" };
  const url = process.env.TX_SHEET_WEBHOOK_URL, secret = process.env.TX_SHEET_SECRET;
  if (!url || !secret) return { statusCode: 200, body: JSON.stringify({ url: !!url, secret: !!secret }) };
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventType: "TX_VOID", branch: "Alphaland", arNumber: "0002089", postTime: "2:02:13 PM", by: "Ms. Jen", reason: "check", spreadsheetId: "1_msQClr0yfx_jTKeEfop6lnfNvBPd-sNNMkgLnBgsrU", secret }) });
  return { statusCode: 200, body: (await r.text()).slice(0, 500) };
};
