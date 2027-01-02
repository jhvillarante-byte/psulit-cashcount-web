/**
 * PSulit Transaction Sheet Fixer — Jan 2, 2027 (Ms. Jen)
 * A NEW standalone Apps Script project (do not add it to "Transaction Live").
 *   - When Ms. Jen approves a void: the AR's row is marked Voided (crossed out), never deleted.
 *   - When an AR is posted again: the new post is added next to the old row instead of being skipped.
 * Called only by the Cash Count app (Netlify function tx-sheet).
 *
 * Setup:
 *  1. script.google.com -> New project -> name it "PSulit Transaction Sheet Fixer" -> paste all of this into Code.gs -> Save.
 *  2. Project Settings (gear) -> Script properties -> Add: TX_SHEET_SECRET = a long random phrase you make up.
 *  3. Deploy -> New deployment -> type Web app -> Execute as: Me -> Who has access: Anyone -> Deploy -> allow access -> copy the Web app URL.
 *  4. Netlify -> psulit-cashcount -> Environment variables -> add TX_SHEET_WEBHOOK_URL (the URL) and TX_SHEET_SECRET (the same phrase).
 *     Then Deploys -> Trigger deploy -> Deploy site.
 */
const CASH_COUNT_SPREADSHEET_ID = '1_msQClr0yfx_jTKeEfop6lnfNvBPd-sNNMkgLnBgsrU';

function doPost(e) {
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const secret = PropertiesService.getScriptProperties().getProperty('TX_SHEET_SECRET');
    if (!secret) return output_({ ok: false, error: 'TX_SHEET_SECRET is not set.' });
    if (payload.secret !== secret) return output_({ ok: false, error: 'Unauthorized.' });
    if (payload.spreadsheetId !== CASH_COUNT_SPREADSHEET_ID) return output_({ ok: false, error: 'Spreadsheet not allowed.' });
    if (payload.eventType !== 'TX_VOID' && payload.eventType !== 'TX_REPOST') return output_({ ok: false, error: 'Unsupported event type.' });
    return output_(txSheetEvent_(payload));
  } catch (err) {
    return output_({ ok: false, error: String(err && err.message ? err.message : err).slice(0, 300) });
  }
}
function output_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }

function txSheetEvent_(payload) {
  const branch = String(payload.branch || '').trim();
  if (branch !== 'Alphaland' && branch !== 'Solaire') return { ok: false, error: 'Unknown branch.' };
  const ar = String(payload.arNumber || '').replace(/\D/g, '');
  if (!ar) return { ok: false, error: 'Missing AR.' };
  const arPad = ('0000000' + ar).slice(-7);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = SpreadsheetApp.openById(CASH_COUNT_SPREADSHEET_ID).getSheetByName(branch + ' Transactions');
    if (!sheet) return { ok: false, error: 'Missing worksheet: ' + branch + ' Transactions' };
    const lastRow = sheet.getLastRow(), lastCol = sheet.getLastColumn();
    const head = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
    const col = {}; head.forEach(function (h, i) { col[h] = i; });
    ['Sync Key', 'Official Timestamp', 'Reference', 'Status', 'Voided By', 'Voided At', 'Notes'].forEach(function (h) {
      if (col[h] === undefined) throw new Error('Missing column: ' + h);
    });
    const data = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, lastCol).getDisplayValues() : [];
    const mine = [];   // rows of this AR: { row (sheet row number), v (values) }
    data.forEach(function (v, i) { if (String(v[col['Reference']]).trim() === 'AR ' + arPad) mine.push({ row: i + 2, v: v }); });

    if (payload.eventType === 'TX_VOID') {
      if (!mine.length) return { ok: false, error: 'AR ' + arPad + ' is not in the sheet.' };
      // rows of one post share one timestamp; pick the post that was voided (by its time), else the only post
      const want = timeKey_(payload.postTime);
      const posts = {}; mine.forEach(function (m) { const k = timeKey_(m.v[col['Official Timestamp']]); (posts[k] = posts[k] || []).push(m); });
      const keys = Object.keys(posts);
      let rows = want && posts[want] ? posts[want] : (keys.length === 1 ? posts[keys[0]] : null);
      if (!rows) return { ok: false, error: 'AR ' + arPad + ' has ' + keys.length + ' posts and none is at ' + payload.postTime + '.' };
      const stamp = Utilities.formatDate(new Date(), 'Asia/Manila', 'M/d/yyyy H:mm');
      const by = String(payload.by || 'Ms. Jen'), reason = String(payload.reason || '').slice(0, 200);
      rows.forEach(function (m) {
        if (/^void/i.test(String(m.v[col['Status']]))) return;
        sheet.getRange(m.row, col['Status'] + 1).setValue('Voided');
        sheet.getRange(m.row, col['Voided By'] + 1).setValue(by);
        sheet.getRange(m.row, col['Voided At'] + 1).setValue(stamp);
        const note = String(m.v[col['Notes']] || '');
        sheet.getRange(m.row, col['Notes'] + 1).setValue((note ? note + ' • ' : '') + 'Void approved by ' + by + (reason ? ': ' + reason : ''));
      });
      return { ok: true, voided: rows.length, rows: rows.map(function (m) { return m.row; }) };
    }

    if (payload.eventType === 'TX_REPOST') {
      const lines = Array.isArray(payload.lines) ? payload.lines : [];
      if (!lines.length) return { ok: false, error: 'No lines.' };
      const ts = sheetTime_(payload.date, payload.time);
      if (!ts) return { ok: false, error: 'Bad date/time.' };
      const tsKey = timeKey_(ts), B = branch.toUpperCase();
      const keys = {}; data.forEach(function (v) { keys[String(v[col['Sync Key']]).trim()] = v; });
      const add = [];
      lines.forEach(function (l, i) {
        const deal = String(l.deal || '').toUpperCase(), cur = String(l.currency || '').toUpperCase();
        const base = 'LIVE-' + B + '-' + arPad + '-' + (i + 1) + '-' + deal + '-' + cur;
        const old = keys[base];
        if (!old) return;                                           // not blocked: the normal sync saves this line
        if (timeKey_(old[col['Official Timestamp']]) === tsKey) return;  // this very post is already saved
        const key = base + '-' + tsKey.replace(/:/g, '');
        if (keys[key]) return;                                      // already added before
        const buy = deal === 'BUY', fx = Number(l.fxAmount), rate = Number(l.rate);
        const vals = {
          'Sync Key': key, 'Official Timestamp': ts, 'Business Date': businessDate_(branch, ts), 'Branch': branch,
          'Reference': 'AR ' + arPad, 'AR / OR No.': String(Number(ar)), 'Teller': payload.tellerName || '', 'Client / Counterparty': payload.clientName || '',
          'App Type': 'Forex Transaction App', 'Transaction Type': deal, 'Currency': cur, 'Foreign Amount': fx, 'Rate': rate,
          'PHP Equivalent': Math.round(fx * rate * 100) / 100,
          'Cash Direction': buy ? 'PHP Out / FX In' : 'FX Out / PHP In', 'Source Fund': buy ? 'PHP Cash' : 'Foreign Currency Cash',
          'Destination Fund': buy ? 'Foreign Currency Cash' : 'PHP Cash',
          'Notes': 'Client Type: ' + (payload.clientType || '') + ' • Posted again with the same AR; added next to the earlier post (automatic)'
        };
        add.push(head.map(function (h) { return vals[h] === undefined ? '' : vals[h]; }));
      });
      if (!add.length) return { ok: true, added: 0 };
      const after = mine.length ? mine[mine.length - 1].row : sheet.getLastRow();
      sheet.insertRowsAfter(after, add.length);
      sheet.getRange(after + 1, 1, add.length, lastCol).setValues(add);
      return { ok: true, added: add.length, row: after + 1 };
    }
    return { ok: false, error: 'Unsupported event type.' };
  } finally {
    lock.releaseLock();
  }
}

// "1/2/2027 14:02:13" or "2:02:13 PM" -> "14:02:13"
function timeKey_(s) {
  const m = String(s || '').match(/(\d{1,2}):(\d{2}):(\d{2})\s*([AaPp][Mm])?/);
  if (!m) return '';
  let h = Number(m[1]);
  if (m[4]) { h = h % 12; if (/p/i.test(m[4])) h += 12; }
  return ('0' + h).slice(-2) + ':' + m[2] + ':' + m[3];
}
// ("1/2/2027", "2:13:05 PM") -> "1/2/2027 14:13:05", the same format the transaction rows use
function sheetTime_(date, time) {
  const d = String(date || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/), t = timeKey_(time);
  if (!d || !t) return '';
  return Number(d[1]) + '/' + Number(d[2]) + '/' + d[3] + ' ' + Number(t.slice(0, 2)) + t.slice(2);
}
// Solaire's day runs 5 AM to 5 AM: a post before 5 AM belongs to the day before
function businessDate_(branch, ts) {
  const m = ts.match(/^(\d+)\/(\d+)\/(\d{4}) (\d+):/);
  const d = new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2])));
  if (branch === 'Solaire' && Number(m[4]) < 5) d.setUTCDate(d.getUTCDate() - 1);
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}
