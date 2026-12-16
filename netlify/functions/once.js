// "Send once" guard for the scheduled alerts. Netlify retries a scheduled run that times out or errors, about a minute
// later, so the same alert could be posted twice (Dec 11, 9:45 and 9:46 AM). Before posting, an alert claims a key for its
// time slot in Netlify Blobs; a retry finds the key and stays quiet. If Blobs is not available, it posts as before.
let blobs = null;
try { blobs = require("@netlify/blobs"); } catch (_) { blobs = null; }

// Manila "YYYY-MM-DD HH:MM", minutes rounded down to the slot (default 15 min), for keys.
function slotKey(ms, slotMin) {
  const d = new Date((ms || Date.now()) + 8 * 3600 * 1000), step = slotMin || 15;
  const mi = Math.floor(d.getUTCMinutes() / step) * step;
  return d.toISOString().slice(0, 11).replace("T", " ") + String(d.getUTCHours()).padStart(2, "0") + ":" + String(mi).padStart(2, "0");
}

// true = this run may post; false = already posted for this key.
async function claim(event, key) {
  if (!blobs) return true;
  try {
    if (event && typeof blobs.connectLambda === "function") blobs.connectLambda(event);
    const store = blobs.getStore("alert-once");
    if (await store.get(key)) { console.log("once: already sent", key); return false; }
    await store.set(key, new Date().toISOString());
    return true;
  } catch (e) {
    console.log("once: blobs unavailable, sending anyway:", e && e.message);
    return true;
  }
}
// true = already claimed (look only, does not claim).
async function seen(event, key) {
  if (!blobs) return false;
  try {
    if (event && typeof blobs.connectLambda === "function") blobs.connectLambda(event);
    return !!(await blobs.getStore("alert-once").get(key));
  } catch (_) { return false; }
}
module.exports = { claim, slotKey, seen };
