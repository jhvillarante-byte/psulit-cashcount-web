// One-time (Netlify runs this after a successful deploy): post the recount result for Irene's Alphaland opening recount
// of Dec 3, 2026 (PSC-MX6X05BF-A5O2). Her recount was saved to the live sheet but the page timed out before the result
// was posted. Expires at 9 PM that day, so later deploys do nothing. Read only; never changes the sheet.
const { postRecountResult } = require("./_recount-post");

const BRANCH = "Alphaland", REF = "PSC-MX6X05BF-A5O2";
const EXPIRES = Date.parse("2026-12-03T21:00:00+08:00");

exports.handler = async () => {
  if (Date.now() > EXPIRES) return { statusCode: 200, body: "expired" };
  try { const r = await postRecountResult(BRANCH, REF); console.log("one-time recount post", r); return { statusCode: 200, body: r }; }
  catch (e) { console.log("one-time recount post error", e && e.message); return { statusCode: 200, body: "error" }; }
};
