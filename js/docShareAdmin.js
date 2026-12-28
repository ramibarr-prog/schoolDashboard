(function (root) {
  'use strict';

  const Core = root.DocShareCore;
  const esc = s => Core ? Core.escapeHtml(s) : String(s ?? '');

  let busy = false;
  let loaded = false;
  let statusMsg = '';
  let statusIsErr = false;
  let configData = { sharedDriveId: '', oauthClientId: '', updatedAt: 0, updatedBy: '' };
  let rosterMeta = { totalStudents: 0, totalGroups: 0, updatedAt: 0, students: null };

  function getDb(cloud) {
    if (cloud && cloud._firebase && cloud._firebase.db) return cloud._firebase.db;
    if (root.firebase && root.firebase.apps && root.firebase.apps.length) {
      return root.firebase.app().firestore();
    }
    return null;
  }

  function formatSyncSummary() {
    if (!rosterMeta.updatedAt) return 'טרם בוצע סנכרון חניכים ל-DocShare.';
    return `מסונכרנים ${rosterMeta.totalStudents} חניכים ב-${rosterMeta.totalGroups} קבוצות · סנכרון אחרון: ${Core.formatDateTime(rosterMeta.updatedAt)}`;
  }

  async function loadMeta(cloud) {
    const db = getDb(cloud);
    if (!db) return;
    try {
      const [cfgSnap, rosterSnap] = await Promise.all([
        db.collection('docShareMeta').doc('config').get(),
        db.collection('docShareMeta').doc('roster').get()
      ]);
      if (cfgSnap.exists) {
        const d = cfgSnap.data() || {};
        configData = {
          sharedDriveId: String(d.sharedDriveId || ''),
          oauthClientId: String(d.oauthClientId || ''),
          updatedAt: Number(d.updatedAt) || 0,
          updatedBy: String(d.updatedBy || '')
        };
      }
      if (rosterSnap.exists) {
        const r = rosterSnap.data() || {};
        const students = r.students && typeof r.students === 'object' ? r.students : {};
        rosterMeta = {
          totalStudents: Object.keys(students).length,
          totalGroups: Array.isArray(r.groups) ? r.groups.length : 0,
          updatedAt: Number(r.updatedAt) || 0,
          students
        };
      }
      loaded = true;
    } catch (err) {
      statusIsErr = true;
      statusMsg = `טעינת הגדרות DocShare נכשלה: ${err?.message || ''}`;
    }
  }

  function openPrintablePinList(studentsMap) {
    const entries = Object.entries(studentsMap || {}).map(([sid, s]) => Object.assign({ sid }, s));
    if (!entries.length) {
      statusIsErr = true;
      statusMsg = 'אין חניכים מסונכרנים להדפסה. יש לסנכרן קודם את הרשימה.';
      return false;
    }

    const byClass = new Map();
    for (const s of entries) {
      const cls = s.cls || 'ללא כיתת אם';
      if (!byClass.has(cls)) byClass.set(cls, []);
      byClass.get(cls).push(s);
    }
    const sortedClasses = [...byClass.keys()].sort(Core.naturalCompare);

    const sectionsHtml = sortedClasses.map((cls, idx) => {
      const list = byClass.get(cls).sort((a, b) =>
        Core.naturalCompare(a.lastName, b.lastName) || Core.naturalCompare(a.firstName, b.firstName)
      );
      const rowsHtml = list.map(s => `<tr>
        <td>${esc(Core.studentDisplayName(s))}</td>
        <td class="pin-cell">${esc(s.pin || '----')}</td>
      </tr>`).join('');
      return `<section class="cls-sheet${idx > 0 ? ' page-break' : ''}">
        <header class="sheet-head">
          <h2>קודי כניסה אישיים — ${esc(cls)}</h2>
          <span>תיכון אתגרי העתיד · ${list.length} חניכים</span>
        </header>
        <table>
          <thead><tr><th>שם חניך</th><th>קוד אישי (4 ספרות)</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </section>`;
    }).join('');

    const win = root.open('', '_blank', 'width=820,height=900');
    if (!win) {
      statusIsErr = true;
      statusMsg = 'הדפדפן חסם את חלון ההדפסה. אפשרו חלונות קופצים ונסו שוב.';
      return false;
    }

    win.document.open();
    win.document.write(`<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>רשימת קודים אישיים — DocShare</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Rubik', 'Segoe UI', Arial, sans-serif; color: #22332B; background: #fff; margin: 0; padding: 20px; direction: rtl; }
    .print-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 18px; padding-bottom: 12px; border-bottom: 1px solid #d5dfd8; }
    .print-btn { background: #355747; color: #fff; border: 0; border-radius: 10px; padding: 8px 18px; font-size: 14px; font-weight: 600; cursor: pointer; }
    .sheet-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; border-bottom: 2px solid #355747; padding-bottom: 6px; }
    .sheet-head h2 { margin: 0; font-size: 18px; color: #355747; }
    .sheet-head span { font-size: 13px; color: #586A60; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 14px; }
    th, td { text-align: right; padding: 7px 12px; border-bottom: 1px solid #dce3dc; }
    thead th { background: #E8F0EA; color: #355747; font-weight: 700; }
    tbody tr:nth-child(even) { background: #FAF8F3; }
    .pin-cell { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 16px; font-weight: 700; letter-spacing: 0.16em; direction: ltr; text-align: left; font-variant-numeric: tabular-nums; width: 140px; }
    .page-break { page-break-before: always; break-before: page; }
    @media print { .print-bar { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="print-bar">
    <strong>רשימת קודים אישיים למחנכות (מחולקת לפי כיתות אם)</strong>
    <button type="button" class="print-btn" onclick="window.print()">הדפסה / שמירה כ-PDF</button>
  </div>
  ${sectionsHtml}
</body>
</html>`);
    win.document.close();
    return true;
  }

  function renderHtml(host, cloud) {
    const dis = busy ? ' disabled' : '';
    host.innerHTML = `<section class="card p-4 space-y-4" dir="rtl" aria-label="ניהול הפצת מסמכים DocShare">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="font-semibold text-[#355747]">הפצת מסמכים לחניכים (DocShare)</h3>
          <p class="text-xs text-slate-500 mt-0.5">הגדרות Google Drive, סנכרון מצבת חניכים וקבוצות, והפקת רשימת קודים אישיים למחנכות.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <a href="docs-teacher.html" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">דף המורה ↗</a>
          <a href="docs.html" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">דף החניכים ↗</a>
        </div>
      </div>

      <div class="grid md:grid-cols-2 gap-3">
        <label class="flex flex-col gap-1 text-xs font-medium text-slate-700">
          מזהה תיקייה משותפת (Shared Drive ID)
          <input type="text" id="dsAdminSharedDriveId" class="inp" dir="ltr" autocomplete="off" value="${esc(configData.sharedDriveId)}" placeholder="0A..."${dis}>
        </label>
        <label class="flex flex-col gap-1 text-xs font-medium text-slate-700">
          מזהה לקוח OAuth (Google Cloud Client ID)
          <input type="text" id="dsAdminOauthClientId" class="inp" dir="ltr" autocomplete="off" value="${esc(configData.oauthClientId)}" placeholder="123456-....apps.googleusercontent.com"${dis}>
        </label>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="btn btn-primary btn-sm" data-ds-admin="saveConfig"${dis}>שמירת הגדרות דרייב</button>
        <button type="button" class="btn btn-primary btn-sm" data-ds-admin="syncRoster"${dis}>${busy ? 'מסנכרן...' : 'סנכרן רשימת חניכים וקבוצות ל-DocShare'}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-ds-admin="printPins"${dis || !rosterMeta.totalStudents ? ' disabled' : ''}>רשימת קודים להדפסה</button>
      </div>

      <div class="text-xs text-slate-600" style="font-variant-numeric:tabular-nums;">${esc(formatSyncSummary())}</div>
      ${statusMsg ? `<p class="text-xs ${statusIsErr ? 'text-rose-700 font-semibold' : 'text-[#355747] font-semibold'}" role="status" aria-live="polite">${esc(statusMsg)}</p>` : ''}
    </section>`;

    if (!host._dsAdminBound) {
      host._dsAdminBound = true;
      host.addEventListener('click', async e => {
        const btn = e.target.closest && e.target.closest('[data-ds-admin]');
        if (!btn || busy) return;
        const act = btn.dataset.dsAdmin;
        const activeCloud = host._dsCloud || cloud;
        const db = getDb(activeCloud);
        if (!db || !activeCloud?.isAdmin?.()) {
          statusIsErr = true;
          statusMsg = 'פעולה זו זמינה למנהלי מערכת בלבד.';
          renderHtml(host, activeCloud);
          return;
        }

        if (act === 'saveConfig') {
          const sharedDriveId = (document.getElementById('dsAdminSharedDriveId')?.value || '').trim();
          const oauthClientId = (document.getElementById('dsAdminOauthClientId')?.value || '').trim();
          busy = true;
          statusMsg = '';
          statusIsErr = false;
          renderHtml(host, activeCloud);
          try {
            const payload = {
              sharedDriveId,
              oauthClientId,
              updatedAt: Date.now(),
              updatedBy: activeCloud.identity?.()?.email || ''
            };
            await db.collection('docShareMeta').doc('config').set(payload, { merge: true });
            configData = payload;
            statusMsg = 'הגדרות DocShare נשמרו בענן.';
          } catch (err) {
            statusIsErr = true;
            statusMsg = `שמירת ההגדרות נכשלה: ${err?.message || ''}`;
          } finally {
            busy = false;
            renderHtml(host, activeCloud);
          }
          return;
        }

        if (act === 'syncRoster') {
          if (typeof Store === 'undefined' || !Store.trainees || !Store.trainees.size) {
            statusIsErr = true;
            statusMsg = 'אין חניכים פעילים במצבת הנוכחית. יש לטעון מצבת תלמידים לפני סנכרון.';
            renderHtml(host, activeCloud);
            return;
          }
          busy = true;
          statusMsg = '';
          statusIsErr = false;
          renderHtml(host, activeCloud);
          try {
            const existingSnap = await db.collection('docShareMeta').doc('roster').get();
            const existingRoster = existingSnap.exists ? existingSnap.data() : null;
            const { payload, stats } = Core.buildRosterSyncPayload({
              trainees: Store.trainees,
              groups: Store.groups,
              existingRoster
            });
            await db.collection('docShareMeta').doc('roster').set(payload);
            rosterMeta = {
              totalStudents: stats.totalStudents,
              totalGroups: stats.totalGroups,
              updatedAt: payload.updatedAt,
              students: payload.students
            };
            statusMsg = `הסנכרון הושלם: ${stats.totalStudents} חניכים (${stats.preservedPins} קודים נשמרו, ${stats.generatedPins} קודים חדשים נוצרו).`;
          } catch (err) {
            statusIsErr = true;
            statusMsg = `סנכרון הרשימה נכשל: ${err?.message || ''}`;
          } finally {
            busy = false;
            renderHtml(host, activeCloud);
          }
          return;
        }

        if (act === 'printPins') {
          if (!rosterMeta.students) {
            await loadMeta(activeCloud);
          }
          const ok = openPrintablePinList(rosterMeta.students);
          if (!ok) renderHtml(host, activeCloud);
        }
      });
    }
    host._dsCloud = cloud;
  }

  function render(cloud) {
    const host = document.getElementById('docShareAdminZone');
    if (!host) return;
    if (!cloud || !cloud.isAdmin || !cloud.isAdmin()) {
      host.innerHTML = '';
      return;
    }
    renderHtml(host, cloud);
    if (!loaded) {
      loadMeta(cloud).then(() => {
        if (document.getElementById('docShareAdminZone') === host && cloud.isAdmin()) {
          renderHtml(host, cloud);
        }
      });
    }
  }

  root.DocShareAdmin = { render, openPrintablePinList };
})(typeof window !== 'undefined' ? window : globalThis);
