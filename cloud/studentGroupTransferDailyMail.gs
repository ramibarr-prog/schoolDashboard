/**
 * תיכון אתגרי העתיד — ריכוז יומי במייל למזכירה על מעברי קבוצות לשחף
 * פרויקט Apps Script עצמאי: studentGroupTransferDailyMail
 * הפעלה מומלצת: טריגר מונחה־זמן יומי בין 06:00 ל-07:00 בבוקר על sendDailyGroupTransfersDigest.
 * כתובת המזכירה נמשכת אוטומטית מהגדרות הדשבורד ב-Firestore (config/rules.secretaryEmail).
 * אופציונלי: ניתן להגדיר כתובת גיבוי ב-Project Settings -> Script Properties תחת המפתח FALLBACK_SECRETARY_EMAIL.
 */

const PROJECT_ID = 'atgarei-haatid-dashboard';
const REMINDER_AFTER_DAYS = 3; // שליחת תזכורת חד-פעמית לבקשה פתוחה שלא נקלטה אחרי X ימים
const CLOSED_RETENTION_DAYS = 180; // ניקוי אוטומטי של רשומות סגורות ישנות (יומן ביצוע)
const BASE_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function sendDailyGroupTransfersDigest() {
  const token = ScriptApp.getOAuthToken();
  const nowMs = Date.now();
  const reminderThresholdMs = REMINDER_AFTER_DAYS * 24 * 60 * 60 * 1000;

  // 1. שליפת מפת ת"ז הפרטית
  const tzMap = {};
  const tzRes = UrlFetchApp.fetch(`${BASE_URL}/transferPrivate/tzMap`, {
    method: 'get',
    headers: { Authorization: `Bearer ${token}` },
    muteHttpExceptions: true
  });
  if (tzRes.getResponseCode() === 200) {
    const rawMap = JSON.parse(tzRes.getContentText()).fields?.tzMap?.mapValue?.fields || {};
    Object.keys(rawMap).forEach(sid => {
      tzMap[sid] = rawMap[sid]?.stringValue || '';
    });
  } else if (tzRes.getResponseCode() !== 404) {
    throw new Error(`Failed reading transferPrivate/tzMap (${tzRes.getResponseCode()}): ${tzRes.getContentText()}`);
  }

  // 2א. שליפת בקשות חדשות שטרם נשלחו במייל (emailed == false)
  const unemailedDocs = runFirestoreQuery_(token, {
    from: [{ collectionId: 'groupTransfers' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'emailed' },
        op: 'EQUAL',
        value: { booleanValue: false }
      }
    }
  });

  const newToEmail = [];
  const silentMark = [];
  unemailedDocs.forEach(row => {
    const status = getStr(row.f, 'status') || 'pending';
    if (status === 'pending' || status === 'partial') {
      newToEmail.push(row);
    } else {
      silentMark.push(row);
    }
  });

  silentMark.forEach(row => markEmailed(row.name, token));

  // 2ב. שליפת בקשות פתוחות שכבר נשלחו בעבר לצורך תזכורת חד-פעמית
  const openDocs = runFirestoreQuery_(token, {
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

  const remindersToEmail = [];
  openDocs.forEach(row => {
    if (!getBool(row.f, 'emailed') || getBool(row.f, 'reminded')) return;
    const sentMs = getTimestampMs(row.f, 'emailedAt') || getTimestampMs(row.f, 'createdAt');
    if (sentMs > 0 && (nowMs - sentMs) >= reminderThresholdMs) {
      remindersToEmail.push(row);
    }
  });

  if (!newToEmail.length && !remindersToEmail.length) {
    safeCleanupOldClosedTransfers_(token);
    return;
  }

  const secretaryEmail = getSecretaryEmail_(token);
  if (!secretaryEmail) {
    throw new Error('לא הוגדרה כתובת מייל למזכירה ב-config/rules.secretaryEmail או ב-Script Properties (FALLBACK_SECRETARY_EMAIL)');
  }

  const today = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'dd/MM/yyyy');
  const newGrouped = groupRowsByGroupNumber_(newToEmail, tzMap);
  const remGrouped = groupRowsByGroupNumber_(remindersToEmail, tzMap);

  const summaryParts = [];
  if (newToEmail.length) summaryParts.push(`${newToEmail.length} עדכונים ב-${newGrouped.length} קבוצות`);
  if (remindersToEmail.length) summaryParts.push(`${remindersToEmail.length} תזכורות`);

  let sectionsHtml = '';

  if (newGrouped.length) {
    sectionsHtml += buildGroupedCardsHtml_(newGrouped, '#edf3ef', '#1e3a2c', '#cfdcd4');
  }

  if (remGrouped.length) {
    sectionsHtml += `
      <div style="margin-top:${newGrouped.length ? '24px' : '0'}">
        <div style="background:#fef7ec;border-right:4px solid #d97706;padding:8px 12px;border-radius:6px;margin-bottom:12px;font-size:13px;color:#78350f">
          <strong>תזכורת חד־פעמית:</strong> העדכונים הבאים נשלחו לפני ${REMINDER_AFTER_DAYS} ימים או יותר וטרם נקלטו בקובץ המשו"ב.
        </div>
        ${buildGroupedCardsHtml_(remGrouped, '#fdf6eb', '#78350f', '#f3dfc1')}
      </div>`;
  }

  const html = `
    <div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;color:#1f2933;max-width:720px">
      <div style="background:#edf3ef;padding:12px 16px;border-radius:10px;margin-bottom:16px">
        <div style="font-size:12px;color:#4a6b59;font-weight:600">תיכון אתגרי העתיד · ריכוז יומי לשחף</div>
        <h3 style="margin:4px 0 0;font-size:17px;color:#1e3a2c">עדכון קבוצות לימוד — ${today} (${summaryParts.join(' · ')})</h3>
      </div>
      ${sectionsHtml}
    </div>`;

  const subject = newToEmail.length
    ? `תיכון אתגרי העתיד — עדכון קבוצות לימוד בשחף (${today}) · ${summaryParts.join(' · ')}`
    : `תיכון אתגרי העתיד — תזכורת: בקשות פתוחות בשחף (${today}) · ${remindersToEmail.length} עדכונים`;

  Logger.log(`שולח ריכוז מעברי קבוצות אל: ${secretaryEmail}`);
  MailApp.sendEmail({
    to: secretaryEmail,
    subject: subject,
    htmlBody: html
  });

  newToEmail.forEach(row => markEmailed(row.name, token));
  remindersToEmail.forEach(row => markReminded(row.name, token));

  safeCleanupOldClosedTransfers_(token);
}

function getSecretaryEmail_(token) {
  const res = UrlFetchApp.fetch(`${BASE_URL}/config/rules`, {
    method: 'get',
    headers: { Authorization: `Bearer ${token}` },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() === 200) {
    const email = (JSON.parse(res.getContentText()).fields?.secretaryEmail?.stringValue || '').trim();
    if (email) return email;
  } else if (res.getResponseCode() !== 404) {
    Logger.log(`אזהרה בקריאת config/rules (${res.getResponseCode()}), מנסה כתובת גיבוי`);
  }
  return (PropertiesService.getScriptProperties().getProperty('FALLBACK_SECRETARY_EMAIL') || '').trim();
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

  const pushToGroup = (groupNumRaw, groupNameRaw, groupIdRaw, bucket, studentItem) => {
    const num = extractGroupNumber(groupNumRaw, groupNameRaw, groupIdRaw);
    const label = cleanGroupLabel(groupNameRaw);
    const key = num ? `num:${num}` : `lbl:${label || groupIdRaw || 'כללי'}`;

    if (!map[key]) {
      map[key] = {
        num: num,
        label: label,
        remove: [],
        add: []
      };
    } else if (!map[key].label && label) {
      map[key].label = label;
    }

    map[key][bucket].push(studentItem);
  };

  rows.forEach(({ f }) => {
    const sid = getStr(f, 'sid');
    const action = getStr(f, 'action');
    const studentItem = {
      studentName: getStr(f, 'studentName'),
      tz: tzMap[sid] || '—',
      homeroomLabel: getStr(f, 'homeroomLabel')
    };

    if (action === 'remove' || action === 'swap') {
      pushToGroup(getStr(f, 'fromGroupNum'), getStr(f, 'fromGroupName'), getStr(f, 'fromGroupId'), 'remove', studentItem);
    }
    if (action === 'add' || action === 'swap') {
      pushToGroup(getStr(f, 'toGroupNum'), getStr(f, 'toGroupName'), getStr(f, 'toGroupId'), 'add', studentItem);
    }
  });

  const byClassAndName = (a, b) =>
    a.homeroomLabel.localeCompare(b.homeroomLabel, 'he') || a.studentName.localeCompare(b.studentName, 'he');

  return Object.values(map)
    .map(g => {
      g.remove.sort(byClassAndName);
      g.add.sort(byClassAndName);
      return g;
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

function markReminded(docName, token) {
  const nowIso = new Date().toISOString();
  const patchUrl = `https://firestore.googleapis.com/v1/${docName}?updateMask.fieldPaths=reminded&updateMask.fieldPaths=remindedAt`;
  const res = UrlFetchApp.fetch(patchUrl, {
    method: 'patch',
    contentType: 'application/json',
    headers: { Authorization: `Bearer ${token}` },
    payload: JSON.stringify({
      fields: {
        reminded: { booleanValue: true },
        remindedAt: { stringValue: nowIso }
      }
    }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) {
    throw new Error(`Failed marking reminded (${res.getResponseCode()}): ${res.getContentText()}`);
  }
}

function getStr(fields, key) {
  if (!fields || !fields[key]) return '';
  if (fields[key].stringValue !== undefined) return String(fields[key].stringValue);
  if (fields[key].integerValue !== undefined) return String(fields[key].integerValue);
  return '';
}

function getBool(fields, key) {
  return Boolean(fields && fields[key] && fields[key].booleanValue === true);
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
