// Image card for AR counter alerts from the transaction app (psulit-transactions.netlify.app).
// POST JSON { kind, branch, title, rows: [[label, value]], note, when } -> image/png
// It only draws the card (fixed design, short text); it sends nothing and reads nothing.
const { renderPng } = require("./handover");

const STYLES = {
  blocked: { bg: "#F6EEEE", band: "#F4C9C9", ink: "#5A1414", pill: "#B42318", box: "#FDF3F2", line: "#E2C4C4" },
  reuse:   { bg: "#F6EEEE", band: "#F4C9C9", ink: "#5A1414", pill: "#B42318", box: "#FDF3F2", line: "#E2C4C4" },
  again:   { bg: "#EEF2F8", band: "#C9D8F0", ink: "#14305A", pill: "#1F5FBF", box: "#F2F6FD", line: "#C4D2E6" },
  reset:   { bg: "#F7F2E8", band: "#F2DFB5", ink: "#5A4214", pill: "#B7791F", box: "#FDF8EE", line: "#E6D6B4" }
};
const x = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clip = (s, n) => String(s == null ? "" : s).slice(0, n);

function wrap(text, max) {
  const out = []; let cur = "";
  for (const w of String(text).split(/\s+/).filter(Boolean)) {
    if ((cur + " " + w).trim().length > max) { if (cur) out.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) out.push(cur);
  return out;
}

function cardSvg({ kind, branch, title, rows, note, when }) {
  const S = STYLES[kind] || STYLES.reset;
  const W = 1000, M = 40, rowH = 56;
  const noteLines = wrap(note, 52).slice(0, 8);
  const boxH = noteLines.length ? 50 + noteLines.length * 42 : 0;
  const H = 230 + rows.length * rowH + 30 + (boxH ? boxH + 30 : 0) + M;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">`;
  s += `<rect width="${W}" height="${H}" fill="${S.bg}"/>`;
  s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${H - 2 * M}" rx="22" fill="#FFFFFF" stroke="${S.line}" stroke-width="2"/>`;
  s += `<path d="M${M} ${M + 22} a22 22 0 0 1 22 -22 h${W - 2 * M - 44} a22 22 0 0 1 22 22 v${190 - M - 22} h-${W - 2 * M} z" fill="${S.band}"/>`;
  s += `<text x="${M + 40}" y="${M + 62}" font-size="26" font-weight="bold" fill="${S.ink}" letter-spacing="3">PSULIT · ${x(branch.toUpperCase())}</text>`;
  s += `<text x="${W - M - 40}" y="${M + 62}" font-size="24" text-anchor="end" fill="${S.ink}">${x(when)}</text>`;
  const fs = title.length > 30 ? 32 : 40;
  s += `<rect x="${M + 30}" y="${M + 76}" width="${W - 2 * M - 60}" height="66" rx="12" fill="${S.pill}"/>`;
  s += `<text x="${M + 48}" y="${M + 124}" font-size="${fs}" font-weight="bold" fill="#FFFFFF">${x(title)}</text>`;
  let y = 250;
  for (const [label, value] of rows) {
    s += `<text x="${M + 50}" y="${y}" font-size="28" fill="#6B6B6B">${x(label)}</text>`;
    s += `<text x="${W - M - 50}" y="${y}" font-size="30" font-weight="bold" text-anchor="end" fill="#1F2A24">${x(value)}</text>`;
    s += `<line x1="${M + 50}" y1="${y + 18}" x2="${W - M - 50}" y2="${y + 18}" stroke="#EEEEEE" stroke-width="2"/>`;
    y += rowH;
  }
  if (boxH) {
    y += 10;
    s += `<rect x="${M + 30}" y="${y}" width="${W - 2 * M - 60}" height="${boxH}" rx="14" fill="${S.box}" stroke="${S.pill}" stroke-width="2"/>`;
    noteLines.forEach((l, i) => { s += `<text x="${W / 2}" y="${y + 60 + i * 42}" font-size="28" text-anchor="middle" fill="${S.ink}">${x(l)}</text>`; });
  }
  return s + `</svg>`;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "POST only" };
  let b; try { b = JSON.parse(event.body || "{}"); } catch (_) { return { statusCode: 400, body: "bad json" }; }
  const data = {
    kind: STYLES[b.kind] ? b.kind : "reset",
    branch: clip(b.branch || "", 20),
    title: clip(b.title || "", 40),
    when: clip(b.when || "", 30),
    rows: (Array.isArray(b.rows) ? b.rows : []).slice(0, 8).map((r) => [clip(r && r[0], 24), clip(r && r[1], 40)]),
    note: clip(b.note || "", 420)
  };
  try {
    const png = renderPng(null, cardSvg(data));
    return { statusCode: 200, headers: { "Content-Type": "image/png", "Cache-Control": "no-store" }, body: png.toString("base64"), isBase64Encoded: true };
  } catch (e) {
    return { statusCode: 500, body: "render failed" };
  }
};
exports.cardSvg = cardSvg;
