// Background function (Netlify lets it run up to 15 minutes): posts the recount result to Telegram after the recount
// page has already told the teller "Recount saved". Called only by recount.js with the reader secret.
const { postRecountResult } = require("./_recount-post");

exports.handler = async (event) => {
  let b = {}; try { b = JSON.parse(event.body || "{}"); } catch (_) {}
  if (!process.env.AUDIT_READER_SECRET || b.secret !== process.env.AUDIT_READER_SECRET) return { statusCode: 401, body: "no" };
  const branch = b.branch === "Alphaland" ? "Alphaland" : b.branch === "Solaire" ? "Solaire" : "";
  const ref = String(b.ref || "");
  if (!branch || !/^[A-Z0-9-]{6,40}$/i.test(ref)) return { statusCode: 400, body: "bad" };
  try { console.log("recount post", branch, ref, await postRecountResult(branch, ref)); } catch (e) { console.log("recount post error", e && e.message); }
  return { statusCode: 200, body: "ok" };
};
