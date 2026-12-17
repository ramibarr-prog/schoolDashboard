/**
 * נוהל חזרה ידני למייל היומי (daily_email) — פעולת מנהל/קוד בלבד
 * -----------------------------------------------------------------
 * 1. שינוי מצב מסירה: ב-Apps Script (Bagrut-Cloud-Sync) → הגדרות פרויקט → Script Properties,
 *    לשנות TRANSFER_DELIVERY_MODE מ-sheet_realtime ל-daily_email.
 *    (ערך זה גובר על ההגדרה ב-config/rules ב-Firestore.)
 * 2. דגל השליחה ב-Firestore: ב-Firebase Console → Firestore → config/rules, לוודא ש-
 *    transferDigest.autoEmailEnabled אינו false (אין כיום כפתור הפעלה/כיבוי בדשבורד —
 *    אם השדה חסר או true, השליחה מאופשרת).
 * 3. כתובת הנמען: לבדוק ש-secretaryEmail מוגדר ב-config/rules ב-Firestore.
 *    לשים לב ש-FALLBACK_SECRETARY_EMAIL בקובץ זה הוא עדיין ramibarr@gmail.com (משמש כגיבוי בלבד).
 * 4. טריגר: הטריגר sendDailyGroupTransfersDigest כבר קיים ופעיל (לא נמחק במעבר ל-sheet_realtime,
 *    כי הוא ממשיך להריץ את runHousekeeping_: ניקוי רשומות סגורות מעל 180 יום ו-checkMashovSyncHealth_ Watchdog).
 * 5. שער ייבוא משו״ב: ברירת המחדל של requireNewerMashovImport היא true — המייל הראשון יישלח רק
 *    אחרי ייבוא משו״ב חדש יותר מ-LAST_DIGEST_MASHOV_IMPORT_AT ב-Script Properties (או אם משנים זמנית ל-false).
 * 6. מניעת עבודה כפולה: לפני ההפעלה מחדש, לוודא מול אתי אילו שורות שכבר יושבות בטאב "בקשות לטיפול"
 *    טופלו, כדי לא להציף אותן שוב במייל.
 */
const PROJECT_ID = 'atgarei-haatid-dashboard';
const FALLBACK_SECRETARY_EMAIL = 'YOUR_FALLBACK_EMAIL@example.com'; // גיבוי רק אם לא הוגדר מייל בדשבורד (להחליף בעותק ה-Apps Script)
const CLOSED_RETENTION_DAYS = 180; // ניקוי אוטומטי של רשומות סגורות ישנות (יומן ביצוע)
const LAST_DIGEST_IMPORT_PROP = 'LAST_DIGEST_MASHOV_IMPORT_AT';
const BASE_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function sendDailyGroupTransfersDigest() {
  const token = ScriptApp.getOAuthToken();
  const props = PropertiesService.getScriptProperties();
  const deliveryMode = typeof getTransferDeliveryMode_ === 'function'
    ? getTransferDeliveryMode_(props)
    : (String(props.getProperty('TRANSFER_DELIVERY_MODE') || '').trim().toLowerCase() || 'sheet_realtime');
  if (deliveryMode !== 'daily_email') {
    Logger.log(`דילוג על שליחת מייל יומי: מצב המשלוח הוא ${deliveryMode} (להפעלת המייל היומי יש להגדיר TRANSFER_DELIVERY_MODE=daily_email)`);
    runHousekeeping_(token);
    return;
  }

  const mailConfig = getMailConfig_(token);

  if (!mailConfig.autoEmailEnabled) {
    Logger.log('דילוג על שליחת מייל יומי: המייל האוטומטי מושהה בהגדרות (autoEmailEnabled=false)');
    runHousekeeping_(token);
    return;
  }

  // 1. שליפת מפת ת"ז הפרטית ומועד ייבוא משו״ב אחרון בקריאה אחת
  const { tzMap, lastMashovImportAt } = fetchTzMapAndImportMeta_(token);

  // 2. שער סנכרון משו״ב חדש
  const prevImportAt = (props.getProperty(LAST_DIGEST_IMPORT_PROP) || '').trim();
  if (mailConfig.requireNewerMashovImport && !isNewerMashovImport_(lastMashovImportAt, prevImportAt)) {
    Logger.log(
      `דילוג על שליחת מייל יומי: לא זוהה סנכרון משו״ב חדש יותר (אחרון: ${lastMashovImportAt || 'אין'}, נשלח לאחרונה: ${prevImportAt || 'אין'})`
    );
    runHousekeeping_(token);
    return;
  }

  // 3. שליפת כל הבקשות הפתוחות (pending / partial)
  const openDocs = fetchOpenTransfers_(token);
  if (!openDocs.length) {
    Logger.log('אין בקשות מעבר פתוחות לשליחה.');
    runHousekeeping_(token);
    return;
  }

  const digest = buildDigestEmail_(openDocs, tzMap);
  if (!digest) {
    Logger.log('אין פריטים פתוחים להצגה במייל.');
    runHousekeeping_(token);
    return;
  }

  Logger.log(`שולח ריכוז מעברי קבוצות אל: ${mailConfig.secretaryEmail}`);
  MailApp.sendEmail({
    to: mailConfig.secretaryEmail,
    subject: digest.subject,
    htmlBody: digest.html
  });

  // 4. עדכון לאחר שליחה מוצלחת
  if (lastMashovImportAt) {
    props.setProperty(LAST_DIGEST_IMPORT_PROP, lastMashovImportAt);
  }
  openDocs.forEach(row => {
    if (!getBool(row.f, 'emailed')) {
      markEmailed(row.name, token);
    }
  });
  runHousekeeping_(token);
}

function sendDailyGroupTransfersDigestPreview() {
  const token = ScriptApp.getOAuthToken();
  const { tzMap } = fetchTzMapAndImportMeta_(token);
  const openDocs = fetchOpenTransfers_(token);

  if (!openDocs.length) {
    Logger.log('תצוגה מקדימה: אין בקשות מעבר פתוחות לשליחה.');
    return;
  }

  const digest = buildDigestEmail_(openDocs, tzMap);
  if (!digest) {
    Logger.log('תצוגה מקדימה: אין פריטים פתוחים להצגה במייל.');
    return;
  }

  Logger.log(`שולח תצוגה מקדימה של ריכוז מעברי קבוצות אל: ${FALLBACK_SECRETARY_EMAIL}`);
  MailApp.sendEmail({
    to: FALLBACK_SECRETARY_EMAIL,
    subject: digest.subject,
    htmlBody: digest.html
  });
}

function runHousekeeping_(token) {
  safeCleanupOldClosedTransfers_(token);
  if (typeof checkMashovSyncHealth_ === 'function') checkMashovSyncHealth_();
}

function fetchTzMapAndImportMeta_(token) {
  const tzMap = {};
  let lastMashovImportAt = '';
  const tzRes = UrlFetchApp.fetch(`${BASE_URL}/transferPrivate/tzMap`, {
    method: 'get',
    headers: { Authorization: `Bearer ${token}` },
    muteHttpExceptions: true
  });
  if (tzRes.getResponseCode() === 200) {
    const docFields = JSON.parse(tzRes.getContentText()).fields || {};
    const rawMap = docFields.tzMap?.mapValue?.fields || {};
    Object.keys(rawMap).forEach(sid => {
      tzMap[sid] = rawMap[sid]?.stringValue || '';
    });
    lastMashovImportAt = (
      docFields.lastMashovImportAt?.stringValue ||
      docFields.lastMashovImportAt?.timestampValue ||
      ''
    ).trim();
  } else if (tzRes.getResponseCode() !== 404) {
    throw new Error(`Failed reading transferPrivate/tzMap (${tzRes.getResponseCode()}): ${tzRes.getContentText()}`);
  }
  return { tzMap, lastMashovImportAt };
}

function isNewerMashovImport_(currentIso, previousIso) {
  if (!currentIso) return false;
  const currentMs = Date.parse(currentIso);
  if (!isFinite(currentMs) || currentMs <= 0) return false;
  if (!previousIso) return true;
  const previousMs = Date.parse(previousIso);
  if (!isFinite(previousMs) || previousMs <= 0) return currentIso !== previousIso;
  return currentMs > previousMs;
}

function fetchOpenTransfers_(token) {
  return runFirestoreQuery_(token, {
    from: [{ collectionId: 'groupTransfers' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'status' },
        op: 'IN',
        value: {
          arrayValue: {
            values: [
              { stringValue: 'pending' },
              { stringValue: 'partial' }
            ]
          }
        }
      }
    }
  });
}

function buildDigestEmail_(openDocs, tzMap) {
  const grouped = groupRowsByGroupNumber_(openDocs, tzMap);
  const totalUpdates = grouped.reduce((sum, g) => sum + g.remove.length + g.add.length, 0);
  if (!grouped.length || !totalUpdates) return null;

  const today = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'dd/MM/yyyy');
  const updatesLabel = totalUpdates === 1 ? 'עדכון אחד' : `${totalUpdates} עדכונים`;
  const groupsPhrase = grouped.length === 1 ? 'בקבוצה אחת' : `ב-${grouped.length} קבוצות`;
  const summaryText = `${updatesLabel} ${groupsPhrase}`;

  const sectionsHtml = buildGroupedCardsHtml_(grouped, '#edf3ef', '#1e3a2c', '#cfdcd4');

  const html = `
    <div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;color:#1f2933;max-width:720px">
      <div style="background:#edf3ef;padding:12px 16px;border-radius:10px;margin-bottom:16px">
        <div style="font-size:12px;color:#4a6b59;font-weight:600">תיכון אתגרי העתיד · ריכוז יומי</div>
        <h3 style="margin:4px 0 0;font-size:17px;color:#1e3a2c">עדכון קבוצות לימוד — ${today} (${summaryText})</h3>
      </div>
      ${sectionsHtml}
    </div>`;

  const subject = `תיכון אתגרי העתיד — עדכון קבוצות לימוד (${today}) · ${summaryText}`;
  return { subject, html, grouped };
}

function safeCleanupOldClosedTransfers_(token) {
  try {
    cleanupOldClosedTransfers_(token);
  } catch (err) {
    Logger.log('שגיאה לא חוסמת בניקוי רשומות סגורות ישנות: ' + err);
  }
}

function cleanupOldClosedTransfers_(token) {
  const cutoffMs = Date.now() - (CLOSED_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const closedDocs = runFirestoreQuery_(token, {
    from: [{ collectionId: 'groupTransfers' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'status' },
        op: 'IN',
        value: {
          arrayValue: {
            values: [
              { stringValue: 'applied' },
              { stringValue: 'cancelled' }
            ]
          }
        }
      }
    }
  });

  let deleted = 0;
  for (let i = 0; i < closedDocs.length; i++) {
    if (deleted >= 200) break;
    const row = closedDocs[i];
    const tsMs =
      getTimestampMs(row.f, 'updatedAt') ||
      getTimestampMs(row.f, 'appliedAt') ||
      getTimestampMs(row.f, 'cancelledAt') ||
      getTimestampMs(row.f, 'closedAt') ||
      getTimestampMs(row.f, 'createdAt');

    if (!tsMs || tsMs >= cutoffMs) continue;

    const res = UrlFetchApp.fetch(`https://firestore.googleapis.com/v1/${row.name}`, {
      method: 'delete',
      headers: { Authorization: `Bearer ${token}` },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() === 200) deleted++;
  }

  if (deleted > 0) {
    Logger.log(`נוקו ${deleted} רשומות סגורות בנות יותר מ-${CLOSED_RETENTION_DAYS} יום מ-groupTransfers`);
  }
}

function groupRowsByGroupNumber_(rows, tzMap) {
  const map = {};

  const pushToGroup = (groupNumRaw, groupNameRaw, groupIdRaw, bucket, studentKey, studentItem) => {
    const num = extractGroupNumber(groupNumRaw, groupNameRaw, groupIdRaw);
    const label = cleanGroupLabel(groupNameRaw);
    const key = num ? `num:${num}` : `lbl:${label || groupIdRaw || 'כללי'}`;

    if (!map[key]) {
      map[key] = {
        num: num,
        label: label,
        remove: [],
        add: [],
        seen: { remove: {}, add: {} }
      };
    } else if (!map[key].label && label) {
      map[key].label = label;
    }

    if (map[key].seen[bucket][studentKey]) return;
    map[key].seen[bucket][studentKey] = true;
    map[key][bucket].push(studentItem);
  };

  rows.forEach(({ f }) => {
    const sid = getStr(f, 'sid').trim();
    const action = getStr(f, 'action');
    const studentItem = {
      studentName: getStr(f, 'studentName'),
      tz: tzMap[sid] || '—',
      homeroomLabel: getStr(f, 'homeroomLabel')
    };
    const studentKey = sid
      ? `sid:${sid}`
      : `fallback:${studentItem.studentName}|${studentItem.tz}|${studentItem.homeroomLabel}`;

    const fromDone = getBool(f, 'fromApplied') || getBool(f, 'removedApplied');
    const toDone = getBool(f, 'toApplied') || getBool(f, 'addedApplied');

    if ((action === 'remove' || action === 'swap') && !fromDone) {
      pushToGroup(
        getStr(f, 'fromGroupNum'),
        getStr(f, 'fromGroupName'),
        getStr(f, 'fromGroupId') || getStr(f, 'fromGroupKey'),
        'remove',
        studentKey,
        studentItem
      );
    }
    if ((action === 'add' || action === 'swap') && !toDone) {
      pushToGroup(
        getStr(f, 'toGroupNum'),
        getStr(f, 'toGroupName'),
        getStr(f, 'toGroupId') || getStr(f, 'toGroupKey'),
        'add',
        studentKey,
        studentItem
      );
    }
  });

  const byClassAndName = (a, b) =>
    a.homeroomLabel.localeCompare(b.homeroomLabel, 'he') || a.studentName.localeCompare(b.studentName, 'he');

  return Object.values(map)
    .map(g => {
      g.remove.sort(byClassAndName);
      g.add.sort(byClassAndName);
      return {
        num: g.num,
        label: g.label,
        remove: g.remove,
        add: g.add
      };
    })
    .sort((a, b) => {
      if (a.num && b.num) return Number(a.num) - Number(b.num);
      if (a.num) return -1;
      if (b.num) return 1;
      return a.label.localeCompare(b.label, 'he');
    });
}

function buildGroupedCardsHtml_(groups, headBg, headColor, borderColor) {
  return groups.map(g => {
    const titleMain = g.num ? `קבוצה ${escapeHtml(g.num)}` : escapeHtml(g.label || 'קבוצה');
    const titleSub = (g.num && g.label)
      ? `<span style="font-weight:400;font-size:13px;color:#526358"> · ${escapeHtml(g.label)}</span>`
      : '';

    let bodyHtml = '';

    if (g.remove.length) {
      bodyHtml += renderBucketBlock_('להוציא:', g.remove, '#8f2d2d', '#fdf6f6');
    }
    if (g.add.length) {
      bodyHtml += renderBucketBlock_('להוסיף:', g.add, '#1f6b36', '#f5fbf7');
    }

    return `
      <div style="border:1px solid ${borderColor};border-radius:10px;overflow:hidden;margin-bottom:14px;background:#ffffff">
        <div style="background:${headBg};padding:9px 14px;border-bottom:1px solid ${borderColor};font-size:15px;font-weight:700;color:${headColor}">
          ${titleMain}${titleSub}
        </div>
        <div style="padding:10px 14px">
          ${bodyHtml}
        </div>
      </div>`;
  }).join('');
}

function renderBucketBlock_(heading, items, accentColor, rowTint) {
  const rowsHtml = items.map((st, idx) => {
    const bg = idx % 2 === 1 ? rowTint : '#ffffff';
    return `
      <tr style="background:${bg}">
        <td style="padding:6px 8px;border-bottom:1px solid #eef2ef;font-weight:600;color:#1f2933;width:42%">${escapeHtml(st.studentName)}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eef2ef;font-family:monospace;font-size:13px;letter-spacing:0.4px;color:#1f2933;width:30%" dir="ltr">${escapeHtml(st.tz)}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eef2ef;color:#475569;font-size:13px;width:28%">${escapeHtml(st.homeroomLabel)}</td>
      </tr>`;
  }).join('');

  return `
    <div style="margin-bottom:8px">
      <div style="font-size:13px;font-weight:700;color:${accentColor};margin-bottom:4px">${escapeHtml(heading)}</div>
      <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;text-align:right;font-size:14px">
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>`;
}

function runFirestoreQuery_(token, structuredQuery) {
  const res = UrlFetchApp.fetch(`${BASE_URL}:runQuery`, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: `Bearer ${token}` },
    payload: JSON.stringify({ structuredQuery }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) {
    throw new Error(`Firestore query failed (${res.getResponseCode()}): ${res.getContentText()}`);
  }
  return JSON.parse(res.getContentText())
    .filter(r => r.document)
    .map(r => ({
      name: r.document.name,
      f: r.document.fields || {}
    }));
}

function extractGroupNumber(groupNum, groupName, groupId) {
  if (groupNum !== undefined && groupNum !== null && String(groupNum).trim() !== '') {
    return String(groupNum).trim();
  }
  const bracketMatch = String(groupName || '').match(/\[(\d+)\]/);
  if (bracketMatch) return bracketMatch[1];

  const idStr = String(groupId || '').trim();
  if (/^\d+$/.test(idStr)) return idStr;
  const idSuffix = idStr.match(/(?:^|[_:\-])(\d+)$/);
  if (idSuffix) return idSuffix[1];

  return '';
}

function cleanGroupLabel(raw) {
  if (!raw) return '';
  const withoutBracketNum = String(raw).replace(/\s*\[\d+\]\s*/g, ' ').trim();
  const parts = withoutBracketNum.split(/\s*·\s*/).map(p => p.trim()).filter(Boolean);
  if (parts.length <= 1) return withoutBracketNum;
  const deduped = [];
  parts.forEach(part => {
    const alreadyInside = deduped.some(prev => prev.includes(part));
    const subsumesPrev = deduped.length > 0 && part.startsWith(deduped[deduped.length - 1]);
    if (subsumesPrev) {
      deduped[deduped.length - 1] = part;
    } else if (!alreadyInside) {
      deduped.push(part);
    }
  });
  return deduped.join(' · ');
}

function markEmailed(docName, token) {
  const nowIso = new Date().toISOString();
  const patchUrl = `https://firestore.googleapis.com/v1/${docName}?updateMask.fieldPaths=emailed&updateMask.fieldPaths=emailedAt`;
  const res = UrlFetchApp.fetch(patchUrl, {
    method: 'patch',
    contentType: 'application/json',
    headers: { Authorization: `Bearer ${token}` },
    payload: JSON.stringify({
      fields: {
        emailed: { booleanValue: true },
        emailedAt: { stringValue: nowIso }
      }
    }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) {
    throw new Error(`Failed marking emailed (${res.getResponseCode()}): ${res.getContentText()}`);
  }
}

function getBool(fields, key) {
  return Boolean(fields && fields[key] && fields[key].booleanValue === true);
}

function getStr(fields, key) {
  if (!fields || !fields[key]) return '';
  if (fields[key].stringValue !== undefined) return String(fields[key].stringValue);
  if (fields[key].integerValue !== undefined) return String(fields[key].integerValue);
  return '';
}

function getTimestampMs(fields, key) {
  if (!fields || !fields[key]) return 0;
  if (fields[key].integerValue !== undefined || fields[key].doubleValue !== undefined) {
    const num = Number(fields[key].integerValue || fields[key].doubleValue);
    return isNaN(num) ? 0 : num;
  }
  const raw = fields[key].stringValue || fields[key].timestampValue || '';
  if (!raw) return 0;
  const ms = Date.parse(raw);
  return isNaN(ms) ? 0 : ms;
}

function escapeHtml(str) {
  const amp = String.fromCharCode(38);
  return String(str)
    .replace(/&/g, amp + 'amp;')
    .replace(/</g, amp + 'lt;')
    .replace(/>/g, amp + 'gt;')
    .replace(/"/g, amp + 'quot;')
    .replace(/'/g, amp + '#39;');
}

function getMailConfig_(token) {
  const config = {
    secretaryEmail: FALLBACK_SECRETARY_EMAIL,
    autoEmailEnabled: true,
    requireNewerMashovImport: true
  };
  const res = UrlFetchApp.fetch(`${BASE_URL}/config/rules`, {
    method: 'get',
    headers: { Authorization: `Bearer ${token}` },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() === 200) {
    const fields = JSON.parse(res.getContentText()).fields || {};
    const email = (fields.secretaryEmail?.stringValue || '').trim();
    if (email) config.secretaryEmail = email;
    const digestFields = fields.transferDigest?.mapValue?.fields || {};
    if (digestFields.autoEmailEnabled?.booleanValue !== undefined) {
      config.autoEmailEnabled = digestFields.autoEmailEnabled.booleanValue;
    }
    if (digestFields.requireNewerMashovImport?.booleanValue !== undefined) {
      config.requireNewerMashovImport = digestFields.requireNewerMashovImport.booleanValue;
    }
  } else if (res.getResponseCode() !== 404) {
    Logger.log(`אזהרה בקריאת config/rules (${res.getResponseCode()}), משתמש בברירות מחדל`);
  }
  return config;
}
