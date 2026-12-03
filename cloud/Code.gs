/**
 * שרת סנכרון ל"לוח בקרה פדגוגי" – Google Apps Script (Web App).
 *
 * הגדרה:
 *  1. script.google.com ← פרויקט חדש ← הדביקו קובץ זה.
 *  2. Deploy ← New deployment ← Web app: Execute as "Me", Who has access "Anyone".
 *  3. הגדירו ALLOWED_EMAILS ו-ADMIN_EMAILS ב-Script Properties כרשימות מיילים
 *     מופרדים בפסיק או בשורה חדשה; מנהל חייב להופיע בשתיהן.
 *     בהיעדר ADMIN_EMAILS לא ניתן לנהל את הרשימה. במידת הצורך הגדירו GOOGLE_CLIENT_ID.
 *  4. הגדירו באפליקציה כתובת Web App וקוד בית-ספר, והתחברו עם Google.
 *  אופציונלי: הגדירו ACCOMMODATIONS_SHEET_ID למזהה גיליון ההתאמות.
 *  הגדירו FILE_ID לקובץ קיים או הריצו initCloudFile פעם אחת מעורך הסקריפטים.
 *  בעדכון פרויקט קיים: Deploy ← Manage deployments ← Edit ← New version ← Deploy.
 *
 * כל הפעולות דורשות POST עם Google ID token של איש צוות מורשה.
 */
var FILE_NAME = 'school-dashboard-snapshot.json';
var DEFAULT_GOOGLE_CLIENT_ID = '567539420558-c7ciqfeis5vr320bjhsh47o2af0ltntb.apps.googleusercontent.com';

function snapshotFile_() {
  var props = PropertiesService.getScriptProperties();
  var fileId = props.getProperty('FILE_ID');
  // An inaccessible configured file is an error, not permission to replace it.
  if (fileId) return DriveApp.getFileById(fileId);
  // FILE_ID is missing: adopt an existing snapshot instead of creating an empty file next to it.
  var found = [];
  var matches = DriveApp.getFilesByName(FILE_NAME);
  while (matches.hasNext()) {
    var candidate = matches.next();
    if (!candidate.isTrashed()) found.push(candidate);
  }
  if (found.length > 1) return { error: 'multiple_files' };
  if (found.length === 1) {
    props.setProperty('FILE_ID', found[0].getId());
    return found[0];
  }
  return { error: 'file_id_missing' };
}

function initCloudFile() {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var file = snapshotFile_();
    if (!file.error) return file.getId();
    if (file.error !== 'file_id_missing') throw new Error(file.error);
    file = DriveApp.createFile(FILE_NAME, '', MimeType.PLAIN_TEXT);
    PropertiesService.getScriptProperties().setProperty('FILE_ID', file.getId());
    return file.getId();
  } finally { lock.releaseLock(); }
}

function backupDaily_(file, props, today) {
  if (props.getProperty('LAST_BACKUP_DAY') === today || !file.getBlob().getDataAsString()) return;
  var parents = file.getParents();
  var folder = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  file.makeCopy('school-dashboard-backup-' + today + '.json', folder);
  var cutoff = new Date(Date.parse(today + 'T00:00:00Z') - 14 * 86400000).toISOString().slice(0, 10);
  var backups = folder.getFiles();
  while (backups.hasNext()) {
    var backup = backups.next();
    var match = /^school-dashboard-backup-(\d{4}-\d{2}-\d{2})\.json$/.exec(backup.getName());
    if (match && match[1] < cutoff) backup.setTrashed(true);
  }
  props.setProperty('LAST_BACKUP_DAY', today);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  return json_({ ok: false, error: 'method_not_allowed' });
}

function deny_(reason) {
  console.warn(new Date().toISOString() + ' ' + reason);
  return { error: reason };
}

function emailList_(value) {
  return Array.from(new Set((value || '').split(/[,\r\n]+/)
    .map(function (item) { return item.trim().toLowerCase(); }).filter(Boolean))).sort();
}

function allowedEmail_(props, email) {
  return emailList_(props.getProperty('ALLOWED_EMAILS')).indexOf(email) !== -1;
}

function inputEmails_(value) {
  if (typeof value === 'string') value = [value];
  if (!Array.isArray(value) || !value.length || value.some(function (item) { return typeof item !== 'string'; })) return null;
  var emails = emailList_(value.join('\n'));
  if (!emails.length || emails.some(function (email) { return !/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email); })) return null;
  return emails;
}

function authenticate_(body, props) {
  if (!body || typeof body.idToken !== 'string' || !body.idToken) return deny_('unauthorized');
  var response, info;
  try {
    response = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(body.idToken), { muteHttpExceptions: true });
    var code = response.getResponseCode();
    if (code !== 200) return deny_(code === 400 || code === 401 ? 'unauthorized' : 'auth_unavailable');
    info = JSON.parse(response.getContentText());
  } catch (err) { return deny_('auth_unavailable'); }
  if (!info || (info.iss !== 'https://accounts.google.com' && info.iss !== 'accounts.google.com') ||
      info.aud !== (props.getProperty('GOOGLE_CLIENT_ID') || DEFAULT_GOOGLE_CLIENT_ID) ||
      typeof info.sub !== 'string' || !info.sub || (info.email_verified !== true && info.email_verified !== 'true')) return deny_('unauthorized');
  var expires = Number(info.exp);
  if (!Number.isFinite(expires)) return deny_('unauthorized');
  if (expires * 1000 <= Date.now()) return deny_('token_expired');
  var email = typeof info.email === 'string' ? info.email.trim().toLowerCase() : '';
  var domain = email.split('@');
  if (domain.length !== 2 || !domain[0] || !domain[1] ||
      (domain[1] !== 'gmail.com' && domain[1] !== 'googlemail.com' && !(typeof info.hd === 'string' && info.hd.trim())) ||
      !allowedEmail_(props, email)) return deny_('forbidden');
  var subs = JSON.parse(props.getProperty('ALLOWED_SUBS') || '{}');
  if (!subs || typeof subs !== 'object' || Array.isArray(subs)) throw new Error('invalid subs');
  if (Object.prototype.hasOwnProperty.call(subs, email) && subs[email] !== info.sub) return deny_('forbidden');
  return { email: email, sub: info.sub };
}

function getAccommodations_(props) {
  var id = props.getProperty('ACCOMMODATIONS_SHEET_ID');
  if (!id) return { ok: true, configured: false, rows: [], updatedAt: null };
  try {
    var sheet = SpreadsheetApp.openById(id).getSheetByName('יבוא נתוני משרד החינוך');
    if (!sheet) return { ok: false, error: 'accommodations_sheet_missing' };
    var count = sheet.getLastRow(), rows = [];
    if (count) {
      var source = sheet.getRange(1, 1, count, 1).getDisplayValues();
      var details = sheet.getRange(1, 3, count, 2).getDisplayValues();
      var people = sheet.getRange(1, 6, count, 2).getDisplayValues();
      for (var i = 0; i < count; i++) {
        if (!/\d/.test(people[i][1])) continue;
        rows.push({ id: people[i][1], name: people[i][0], accommodation: details[i][1], subjects: details[i][0], source: source[i][0] });
      }
    }
    return { ok: true, configured: true, updatedAt: DriveApp.getFileById(id).getLastUpdated().toISOString(), rows: rows };
  } catch (err) {
    console.warn('accommodations_unavailable');
    return { ok: false, error: 'accommodations_unavailable' };
  }
}

var EXPORT_LIMITS = { rows: 5000, cols: 12, cell: 2000, title: 150, prompt: 8000 };

function exportText_(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max);
}

function exportTable_(value, width) {
  if (!Array.isArray(value) || value.length > EXPORT_LIMITS.rows) return null;
  var table = [];
  for (var i = 0; i < value.length; i++) {
    if (!Array.isArray(value[i]) || (width && value[i].length !== width)) return null;
    table.push(value[i].map(function (cell) { return exportText_(cell, EXPORT_LIMITS.cell); }));
  }
  return table;
}

// Cells are written as plain text (format '@'), so nothing a user typed can run as a formula.
function writeTable_(sheet, values, row) {
  if (!values.length) return;
  var range = sheet.getRange(row, 1, values.length, values[0].length);
  range.setNumberFormat('@').setValues(values);
}

function exportToSheet_(body, email) {
  var headers = exportTable_([body.headers], 0);
  var width = headers && headers[0].length;
  var rows = width >= 1 && width <= EXPORT_LIMITS.cols ? exportTable_(body.rows, width) : null;
  var reference = exportTable_(body.groupReference || [], 3);
  var title = exportText_(body.title, EXPORT_LIMITS.title).trim();
  var prompt = exportText_(body.aiPrompt, EXPORT_LIMITS.prompt);
  if (!rows || !rows.length || !reference || !title || !prompt) return { ok: false, error: 'invalid_export' };

  var ss = SpreadsheetApp.create(title);
  var sheet = ss.getSheets()[0];
  sheet.setName('חריגות_לטיפול').setRightToLeft(true).setFrozenRows(1);
  writeTable_(sheet, headers.concat(rows), 1);
  sheet.getRange(1, 1, 1, width).setFontWeight('bold').setBackground('#eef2ef');
  sheet.getRange(1, width, rows.length + 1, 1).setBackground('#fdf3d7');
  sheet.getRange(1, width).setFontWeight('bold');
  sheet.getRange(1, width - 1, rows.length + 1, 1).setWrap(true);
  sheet.autoResizeColumns(1, width);
  if (width > 1) sheet.setColumnWidth(width - 1, 380);

  var promptSheet = ss.insertSheet('הנחיה_ל_AI').setRightToLeft(true);
  promptSheet.getRange(1, 1).setNumberFormat('@').setValue(prompt).setWrap(true).setVerticalAlignment('top');
  promptSheet.setColumnWidth(1, 700);

  if (reference.length) {
    var refSheet = ss.insertSheet('מפתח_קבוצות');
    refSheet.setRightToLeft(true).setFrozenRows(1);
    writeTable_(refSheet, [['מספר קבוצה', 'מקצוע', 'שם קבוצה']].concat(reference), 1);
    refSheet.getRange(1, 1, 1, 3).setFontWeight('bold').setBackground('#eef2ef');
    refSheet.autoResizeColumns(1, 3);
  }

  // The sheet stays private. The script owner may differ from the requester, so sharing must not fail the export.
  try { ss.addEditor(email); } catch (err) { console.warn('addEditor failed'); }
  return { ok: true, url: ss.getUrl(), title: title };
}

function doPost(e) {
  var lock = null;
  try {
    var props = PropertiesService.getScriptProperties();
    var body;
    try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: deny_('unauthorized').error }); }
    var identity = authenticate_(body, props);
    if (identity.error) return json_({ ok: false, error: identity.error });
    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    if (!allowedEmail_(props, identity.email)) return json_({ ok: false, error: deny_('forbidden').error });
    var subs = JSON.parse(props.getProperty('ALLOWED_SUBS') || '{}');
    if (!subs || typeof subs !== 'object' || Array.isArray(subs)) throw new Error('invalid subs');
    if (Object.prototype.hasOwnProperty.call(subs, identity.email) && subs[identity.email] !== identity.sub)
      return json_({ ok: false, error: deny_('forbidden').error });
    if (!Object.prototype.hasOwnProperty.call(subs, identity.email)) {
      subs[identity.email] = identity.sub;
      props.setProperty('ALLOWED_SUBS', JSON.stringify(subs));
    }
    var admins = emailList_(props.getProperty('ADMIN_EMAILS'));
    var isAdmin = admins.indexOf(identity.email) !== -1;
    if (body.action === 'getAccommodations') {
      lock.releaseLock();
      lock = null;
      return json_(getAccommodations_(props));
    }
    if (['listAllowedEmails', 'addAllowedEmails', 'removeAllowedEmail', 'setAdmin'].indexOf(body.action) !== -1) {
      if (!isAdmin) return json_({ ok: false, error: deny_('forbidden').error });
      var emails = emailList_(props.getProperty('ALLOWED_EMAILS'));
      if (body.action === 'addAllowedEmails') {
        var added = inputEmails_(body.emails);
        if (!added) return json_({ ok: false, error: 'invalid_email' });
        emails = emailList_(emails.concat(added).join('\n'));
        props.setProperty('ALLOWED_EMAILS', emails.join('\n'));
      } else if (body.action === 'removeAllowedEmail') {
        var removed = inputEmails_(body.email);
        if (!removed || removed.length !== 1 || typeof body.email !== 'string' || /[,\r\n]/.test(body.email))
          return json_({ ok: false, error: 'invalid_email' });
        if (removed[0] === identity.email) return json_({ ok: false, error: 'self_removal' });
        emails = emails.filter(function (email) { return email !== removed[0]; });
        if (!emails.length) return json_({ ok: false, error: 'last_allowed_email' });
        delete subs[removed[0]];
        admins = admins.filter(function (email) { return email !== removed[0]; });
        props.setProperties({ ALLOWED_EMAILS: emails.join('\n'), ADMIN_EMAILS: admins.join('\n'), ALLOWED_SUBS: JSON.stringify(subs) });
      } else if (body.action === 'setAdmin') {
        var targetEmail = inputEmails_(body.email);
        if (!targetEmail || targetEmail.length !== 1 || typeof body.email !== 'string' || /[,\r\n]/.test(body.email))
          return json_({ ok: false, error: 'invalid_email' });
        if (typeof body.isAdmin !== 'boolean') return json_({ ok: false, error: 'invalid_role' });
        if (emails.indexOf(targetEmail[0]) === -1) return json_({ ok: false, error: 'user_not_found' });
        if (!body.isAdmin && targetEmail[0] === identity.email) return json_({ ok: false, error: 'self_demotion' });
        admins = admins.filter(function (email) { return email !== targetEmail[0]; });
        if (body.isAdmin) admins.push(targetEmail[0]);
        admins.sort();
        props.setProperty('ADMIN_EMAILS', admins.join('\n'));
      }
      return json_({ ok: true, emails: emails, admins: admins });
    }
    if (body.action === 'exportToSheet') {
      if (!isAdmin) return json_({ ok: false, error: deny_('admin_required').error });
      return json_(exportToSheet_(body, identity.email));
    }
    var rev = Number(props.getProperty('REV')) || 0;
    var updatedAt = Number(props.getProperty('UPDATED_AT')) || 0;
    if (body.action === 'meta') return json_({ ok: true, rev: rev, updatedAt: updatedAt, isAdmin: isAdmin });
    if (body.action === 'pull') {
      var file = snapshotFile_();
      if (file.error) return json_({ ok: false, error: file.error });
      var text = file.getBlob().getDataAsString();
      var snap = text ? JSON.parse(text) : null;
      return json_({ ok: true, rev: rev, updatedAt: updatedAt || (snap && snap.updatedAt) || 0, payload: snap ? snap.payload : null, isAdmin: isAdmin });
    }
    if (body.action !== 'push') return json_({ ok: false, error: 'internal_error' });
    if (Number(body.baseRev) !== rev && body.force !== true) return json_({ ok: false, error: 'conflict', conflict: true, rev: rev, updatedAt: updatedAt });
    if (!body.payload || body.payload.enc !== 'aes2' || ['iv', 'salt', 'data'].some(function (key) {
      return typeof body.payload[key] !== 'string' || !body.payload[key].trim();
    })) return json_({ ok: false, error: 'invalid_envelope' });
    var target = snapshotFile_();
    if (target.error) return json_({ ok: false, error: target.error });
    backupDaily_(target, props, new Date().toISOString().slice(0, 10));
    var serverNow = Date.now();
    rev = rev + 1;
    target.setContent(JSON.stringify({ rev: rev, updatedAt: serverNow, payload: body.payload }));
    props.setProperties({ REV: String(rev), UPDATED_AT: String(serverNow) });
    return json_({ ok: true, rev: rev, updatedAt: serverNow });
  } catch (err) {
    console.error(String(err && err.stack || err));
    return json_({ ok: false, error: 'internal_error' });
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}
