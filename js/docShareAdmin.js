(function (root) {
  'use strict';

  const Core = root.DocShareCore;
  const esc = s => Core ? Core.escapeHtml(s) : String(s ?? '');

  let syncBusy = false;
  let configBusy = false;
  let loaded = false;
  let loadingPromise = null;
  let autoSyncTimer = null;
  let antiWipeBlocked = null; // { existingCount, nextCount, dropPct }
  let panelStatusMsg = '';
  let panelStatusIsErr = false;
  let configStatusMsg = '';
  let configStatusIsErr = false;
  let configData = { sharedDriveId: '', oauthClientId: '', updatedAt: 0, updatedBy: '' };
  let rosterMeta = { totalStudents: 0, totalGroups: 0, updatedAt: 0, students: null, classNicknames: {} };

  function getDb(cloud) {
    if (cloud && cloud._firebase && cloud._firebase.db) return cloud._firebase.db;
    if (root.firebase && root.firebase.apps && root.firebase.apps.length) {
      return root.firebase.app().firestore();
    }
    return null;
  }

  function resolvePageUrl(relPath) {
    try {
      return new URL(relPath, root.location ? root.location.href : 'https://example.invalid/').href;
    } catch {
      return relPath;
    }
  }

  function collectClassNicknames() {
    const out = {};
    if (typeof Store === 'undefined' || !Store.trainees) return out;
    const rawMap = (typeof Config !== 'undefined' && typeof Config.rosterClassNames === 'function')
      ? (Config.rosterClassNames() || {})
      : {};
    for (const t of Store.trainees.values()) {
      const cls = String(t?.classKey || t?.homeroom || '').trim();
      if (!cls || Object.prototype.hasOwnProperty.call(out, cls)) continue;
      let label = '';
      if (typeof Config !== 'undefined' && typeof Config.classLabel === 'function') {
        label = String(Config.classLabel(cls) || '').trim();
      } else if (rawMap[cls]) {
        label = String(rawMap[cls]).trim();
      }
      if (label && label !== cls) out[cls] = label;
    }
    return out;
  }

  function formatSyncSummary() {
    if (!rosterMeta.updatedAt) {
      return 'הרשימה מסתנכרנת אוטומטית אחרי ייבוא משו״ב · טרם בוצע סנכרון.';
    }
    return `הרשימה מסתנכרנת אוטומטית אחרי ייבוא משו״ב · ${rosterMeta.totalStudents} חניכים ב-${rosterMeta.totalGroups} קבוצות · סנכרון אחרון: ${Core.formatDateTime(rosterMeta.updatedAt)}`;
  }

  function refreshPanelIfMounted(cloud) {
    const panelHost = document.getElementById('docSharePanelRoot');
    if (panelHost) renderPanelHtml(panelHost, cloud || panelHost._dsCloud);
  }

  async function migrateExistingAssignments(db, sidToKey) {
    if (!db || !sidToKey || typeof sidToKey !== 'object' || !Object.keys(sidToKey).length) return 0;
    const snap = await db.collection('docShareAssignments').get();
    let migratedCount = 0;
    const updates = [];
    snap.forEach(doc => {
      const data = doc.data() || {};
      const res = Core.migrateAssignmentCopies(data.copies, sidToKey);
      if (res.changed) {
        migratedCount++;
        updates.push(doc.ref.update({ copies: res.copies }));
      }
    });
    if (updates.length) await Promise.all(updates);
    return migratedCount;
  }

  async function runAutoSync(cloud) {
    if (syncBusy) return { action: 'skip', reason: 'busy' };
    const db = getDb(cloud);
    const authorized = Boolean(db && cloud && typeof cloud.configured === 'function' && cloud.configured() &&
      typeof cloud.identity === 'function' && cloud.identity() && !cloud._suppress && !cloud._wiping);
    const studentCount = typeof Store !== 'undefined' && Store.trainees ? Store.trainees.size : 0;

    if (!authorized || studentCount <= 0) {
      return Core.evaluateDocShareAutoSync({ authorized, studentCount });
    }

    try {
      const [existingRosterSnap, existingPinsSnap, existingIdMapSnap] = await Promise.all([
        db.collection('docShareMeta').doc('roster').get(),
        db.collection('docShareMeta').doc('pins').get(),
        db.collection('docShareMeta').doc('idMap').get()
      ]);
      const existingRoster = existingRosterSnap.exists ? existingRosterSnap.data() : null;
      const existingPins = existingPinsSnap.exists ? existingPinsSnap.data() : null;
      const existingIdMap = existingIdMapSnap.exists ? existingIdMapSnap.data() : null;
      const classNicknames = collectClassNicknames();
      const { payload, pinsPayload, idMapPayload, stats } = Core.buildRosterSyncPayload({
        trainees: Store.trainees,
        groups: Store.groups,
        classNicknames,
        existingRoster,
        existingPins,
        existingIdMap
      });

      const decision = Core.evaluateDocShareAutoSync({
        authorized,
        studentCount: stats.totalStudents,
        existingRoster,
        nextPayload: payload
      });

      if (decision.action === 'anti_wipe') {
        antiWipeBlocked = {
          existingCount: decision.existingCount,
          nextCount: decision.nextCount,
          dropPct: Math.round(decision.dropRatio * 100)
        };
        refreshPanelIfMounted(cloud);
        return decision;
      }

      if (decision.action !== 'sync') {
        if (antiWipeBlocked && decision.reason === 'unchanged') {
          antiWipeBlocked = null;
          refreshPanelIfMounted(cloud);
        }
        return decision;
      }

      await db.collection('docShareMeta').doc('idMap').set(idMapPayload);
      await Promise.all([
        db.collection('docShareMeta').doc('pins').set(pinsPayload),
        db.collection('docShareMeta').doc('roster').set(payload)
      ]);
      await migrateExistingAssignments(db, idMapPayload.sidToKey);
      antiWipeBlocked = null;
      rosterMeta = {
        totalStudents: stats.totalStudents,
        totalGroups: stats.totalGroups,
        updatedAt: payload.updatedAt,
        students: payload.students,
        classNicknames: payload.classNicknames
      };
      loaded = true;
      refreshPanelIfMounted(cloud);
      return decision;
    } catch (err) {
      console.warn('DocShare quiet auto-sync skipped:', err);
      return { action: 'skip', reason: 'error', error: err };
    }
  }

  function scheduleAutoSync(cloud, delayMs = 1200) {
    if (typeof clearTimeout === 'function') clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => {
      autoSyncTimer = null;
      runAutoSync(cloud).catch(err => console.warn('DocShare auto-sync error:', err));
    }, delayMs);
  }

  async function loadMeta(cloud, force = false) {
    if (loaded && !force) return;
    if (loadingPromise && !force) return loadingPromise;
    const db = getDb(cloud);
    if (!db) return;

    loadingPromise = (async () => {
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
          const classNicknames = r.classNicknames && typeof r.classNicknames === 'object' ? r.classNicknames : {};
          rosterMeta = {
            totalStudents: Object.keys(students).length,
            totalGroups: Array.isArray(r.groups) ? r.groups.length : 0,
            updatedAt: Number(r.updatedAt) || 0,
            students,
            classNicknames
          };
        }
        loaded = true;
      } catch (err) {
        panelStatusIsErr = true;
        panelStatusMsg = `טעינת נתוני DocShare נכשלה: ${err?.message || ''}`;
      } finally {
        loadingPromise = null;
      }
    })();

    return loadingPromise;
  }

  function parsePrintableClassMeta(cls, nickMap) {
    const rawCls = String(cls ?? '').trim();
    const GRADE_META = {
      'ז':  { short: 'ז׳',  accent: '#6E8A74' },
      'ח':  { short: 'ח׳',  accent: '#C49A3D' },
      'ט':  { short: 'ט׳',  accent: '#546D7A' },
      'י':  { short: 'י׳',  accent: '#2F4F3E' },
      'יא': { short: 'י״א', accent: '#896C4A' },
      'יב': { short: 'י״ב', accent: '#B85336' }
    };
    const clean = rawCls.replace(/["״׳']/g, '').trim();
    const gm = clean.match(/^(יב|יא|[זחטי])\s*(\d+)?$/);
    const gKey = gm ? gm[1] : '';
    const gMeta = GRADE_META[gKey] || { short: gKey, accent: '#2F4F3E' };
    const code = gm ? (gm[2] ? `${gMeta.short} ${gm[2]}` : gMeta.short) : rawCls;

    const rawLabel = rawCls === 'ללא כיתת אם' ? rawCls : Core.formatClassLabel(rawCls, nickMap);
    let animal = '';
    if (rawLabel && rawLabel !== rawCls) {
      const parenMatch = rawLabel.match(/\(([^)]+)\)/);
      const beforeParen = rawLabel.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
      const insideParen = parenMatch ? parenMatch[1].trim() : '';
      const beforeIsCode = /^(?:יב|יא|[זחטי])["״׳']?\s*\d*$/.test(beforeParen);
      if (insideParen && beforeIsCode) animal = insideParen;
      else if (beforeParen && !beforeIsCode) animal = beforeParen;
      else animal = rawLabel;
    }

    return {
      animal: animal || code || rawCls,
      hasAnimal: Boolean(animal),
      code,
      clsLabel: rawLabel || rawCls,
      accent: gMeta.accent
    };
  }

  function openPrintablePinList(studentsMap, classNicknames) {
    const entries = Object.entries(studentsMap || {}).map(([dsKey, s]) => Object.assign({ dsKey }, s));
    if (!entries.length) {
      panelStatusIsErr = true;
      panelStatusMsg = 'אין חניכים מסונכרנים להדפסה. יש לסנכרן קודם את הרשימה.';
      return false;
    }

    const nickMap = (classNicknames && typeof classNicknames === 'object' && Object.keys(classNicknames).length)
      ? classNicknames
      : collectClassNicknames();

    const byClass = new Map();
    for (const s of entries) {
      const cls = s.cls || 'ללא כיתת אם';
      if (!byClass.has(cls)) byClass.set(cls, []);
      byClass.get(cls).push(s);
    }
    const sortedClasses = [...byClass.keys()].sort(Core.naturalCompare);
    const dupNames = Core.duplicateFullNamesSet(entries);
    const osbTileUrl = resolvePageUrl('assets/docshare/osb-tile.webp');
    const drawerSvg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="9.5" y1="8" x2="14.5" y2="8"/><line x1="9.5" y1="16" x2="14.5" y2="16"/></svg>';

    const sectionsHtml = sortedClasses.map((cls, idx) => {
      const list = byClass.get(cls).sort((a, b) =>
        Core.naturalCompare(a.lastName, b.lastName) || Core.naturalCompare(a.firstName, b.firstName)
      );
      const meta = parsePrintableClassMeta(cls, nickMap);
      const cardsHtml = list.map(s => {
        const pinStr = String(s.pin || '----').padEnd(4, '—').slice(0, 4);
        const digitBoxes = pinStr.split('').map(d => `<span class="pin-box">${esc(d)}</span>`).join('');
        return `<article class="pin-card" style="--grade-accent:${meta.accent}">
          <div class="pin-card-osb" aria-hidden="true">
            <div class="pin-card-accent"></div>
          </div>
          <div class="pin-card-paper">
            <div class="pin-card-head">
              <div class="pin-card-animal">${esc(meta.animal)}</div>
              ${meta.hasAnimal ? `<span class="pin-card-code">${esc(meta.code)}</span>` : ''}
            </div>
            <div class="pin-card-student">${esc(Core.studentTeacherLabel(s, dupNames))}</div>
            <div class="pin-boxes" dir="ltr" aria-label="קוד אישי ${esc(s.pin || '')}">${digitBoxes}</div>
            <div class="pin-card-foot">
              <span class="pin-card-brand">${drawerSvg}<span>המגירה שלי</span></span>
              <span>קוד כניסה אישי</span>
            </div>
          </div>
        </article>`;
      }).join('');

      return `<section class="cls-sheet${idx > 0 ? ' page-break' : ''}">
        <header class="sheet-head" style="--grade-accent:${meta.accent}">
          <div class="sheet-head-title">
            <span class="sheet-dot" aria-hidden="true"></span>
            <h2>כרטיסיות מגירה — ${esc(meta.clsLabel)}</h2>
          </div>
          <span class="sheet-head-meta">תיכון אתגרי העתיד · ${list.length} כרטיסיות לגזירה</span>
        </header>
        <div class="cards-grid">${cardsHtml}</div>
      </section>`;
    }).join('');

    const win = root.open('', '_blank', 'width=900,height=960');
    if (!win) {
      panelStatusIsErr = true;
      panelStatusMsg = 'הדפדפן חסם את חלון ההדפסה. אפשרו חלונות קופצים ונסו שוב.';
      return false;
    }

    win.document.open();
    win.document.write(`<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>כרטיסיות קודים אישיים — המגירה שלי</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Frank+Ruhl+Libre:wght@700;900&family=Heebo:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      font-family: 'Heebo', 'Rubik', 'Segoe UI', Arial, sans-serif;
      color: #1E2320;
      background: #F4EFE4;
      margin: 0;
      padding: 20px;
      direction: rtl;
    }
    .print-bar {
      max-width: 190mm;
      margin: 0 auto 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      background: #FCFBF7;
      border-radius: 14px;
      padding: 12px 18px;
      box-shadow: 0 8px 22px -8px rgba(30, 35, 32, 0.16);
    }
    .print-bar-info strong {
      display: block;
      font-family: 'Frank Ruhl Libre', Georgia, serif;
      font-size: 19px;
      color: #1E2320;
    }
    .print-bar-info span {
      font-size: 13px;
      color: #4A504B;
    }
    .print-btn {
      background: #2F4F3E;
      color: #FFFFFF;
      border: 0;
      border-radius: 10px;
      padding: 9px 20px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
    }
    .print-btn:hover {
      background: #1E382B;
    }
    .cls-sheet {
      max-width: 190mm;
      margin: 0 auto 24px;
      background: #FFFFFF;
      padding: 8mm;
      border-radius: 12px;
      box-shadow: 0 10px 26px -10px rgba(30, 35, 32, 0.15);
    }
    .sheet-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      margin-bottom: 5mm;
      padding-bottom: 2.5mm;
      border-bottom: 2px solid var(--grade-accent, #2F4F3E);
    }
    .sheet-head-title {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .sheet-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: var(--grade-accent, #2F4F3E);
    }
    .sheet-head h2 {
      margin: 0;
      font-family: 'Frank Ruhl Libre', Georgia, serif;
      font-size: 18px;
      font-weight: 900;
      color: #1E2320;
    }
    .sheet-head-meta {
      font-size: 12px;
      color: #4A504B;
      font-variant-numeric: tabular-nums;
    }
    /* 2 columns x 4-5 rows = 8-10 cut-out drawer cards per A4 page */
    .cards-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 4.5mm 5.5mm;
    }
    .pin-card {
      position: relative;
      border: 1px dashed #B5A790;
      border-radius: 8px;
      overflow: hidden;
      background: #FCFBF7;
      break-inside: avoid;
      page-break-inside: avoid;
      display: flex;
      flex-direction: column;
    }
    .pin-card-osb {
      height: 11px;
      background-color: #C9B08A;
      background-image:
        linear-gradient(rgba(252, 251, 247, 0.24), rgba(252, 251, 247, 0.24)),
        url('${esc(osbTileUrl)}');
      background-size: auto, 180px 180px;
      background-repeat: repeat;
      display: flex;
      align-items: flex-end;
    }
    .pin-card-accent {
      width: 100%;
      height: 3.5px;
      background: var(--grade-accent, #2F4F3E);
    }
    .pin-card-paper {
      padding: 3.2mm 4mm 2.8mm;
      display: flex;
      flex-direction: column;
      gap: 2.2mm;
      background: #FCFBF7;
    }
    .pin-card-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 6px;
    }
    .pin-card-animal {
      font-family: 'Frank Ruhl Libre', Georgia, serif;
      font-size: 20px;
      font-weight: 900;
      line-height: 1.05;
      color: #1E2320;
    }
    .pin-card-code {
      font-size: 11px;
      font-weight: 700;
      color: #4A504B;
      background: #EFE9DC;
      padding: 1.5px 7px;
      border-radius: 4px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .pin-card-student {
      font-size: 14px;
      font-weight: 700;
      color: #2F4F3E;
      line-height: 1.2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pin-boxes {
      display: flex;
      justify-content: center;
      gap: 6px;
      padding: 1.5mm 0 1mm;
    }
    .pin-box {
      width: 11mm;
      height: 11.5mm;
      border-radius: 6px;
      background: #FFFFFF;
      border: 1.5px solid #D3C9B8;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 21px;
      font-weight: 800;
      color: #1E2320;
      font-variant-numeric: tabular-nums;
    }
    .pin-card-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 10px;
      color: #6E746F;
      padding-top: 1mm;
    }
    .pin-card-brand {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-weight: 700;
      color: #2F4F3E;
    }
    .page-break {
      page-break-before: always;
      break-before: page;
    }
    @media print {
      body {
        background: #FFFFFF;
        padding: 0;
      }
      .print-bar {
        display: none !important;
      }
      .cls-sheet {
        max-width: none;
        margin: 0;
        padding: 0;
        border-radius: 0;
        box-shadow: none;
      }
    }
  </style>
</head>
<body>
  <div class="print-bar">
    <div class="print-bar-info">
      <strong>כרטיסיות קודים אישיים — המגירה שלי</strong>
      <span>מותאם להדפסה ב-A4 (8–10 כרטיסיות לגזירה בעמוד, מחולק לפי כיתות אם)</span>
    </div>
    <button type="button" class="print-btn" onclick="window.print()">הדפסה / שמירה כ-PDF</button>
  </div>
  ${sectionsHtml}
</body>
</html>`);
    win.document.close();
    return true;
  }

  /* ==================== 1. Internal Dashboard Panel (#docSharePanelRoot) ==================== */
  function renderPanelHtml(host, cloud) {
    const dis = syncBusy ? ' disabled' : '';
    const configMissing = loaded && (!configData.sharedDriveId || !configData.oauthClientId);

    host.innerHTML = `<div class="space-y-5 max-w-5xl" dir="rtl">
      <header class="space-y-1">
        <h2 class="text-xl font-bold text-[#355747]">הפצת מסמכים לכיתה</h2>
        <p class="text-sm text-slate-600">הפצת עותקי Google Docs אישיים לחניכים ללא טלפונים וללא התחברות חניכים, וסנכרון רשימת הכיתות והקודים האישיים.</p>
      </header>

      ${configMissing ? `<div class="rounded-2xl px-4 py-3 text-sm" style="background:#FDF3DF;color:#8A530B;">
        חיבור Google Drive עדיין לא הושלם. מנהל המערכת יכול להזין את פרטי החיבור תחת <strong>הגדרות ← ניהול מערכת</strong>.
      </div>` : ''}

      <section aria-label="כניסה מהירה למסכי ההפצה" class="grid md:grid-cols-2 gap-4">
        <article class="rounded-2xl p-5 flex flex-col justify-between gap-4" style="background:#FFFFFF;box-shadow:0 4px 18px rgba(34,51,43,0.06);">
          <div class="space-y-1.5">
            <div class="inline-flex items-center gap-2 text-xs font-semibold px-2.5 py-1 rounded-full" style="background:#E8F0EA;color:#355747;">למורים</div>
            <h3 class="text-base font-bold text-[#355747]">כניסת מורה</h3>
            <p class="text-sm text-slate-600">הפצת עותקים אישיים לכיתה או לקבוצת לימוד, נעילת עריכה בסיום השיעור והצצת קודים מהירה.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2 pt-1">
            <a href="docs-teacher.html" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">פתיחת דף המורה ↗</a>
            <button type="button" class="btn btn-ghost btn-sm" data-ds-panel="copyLink" data-url="docs-teacher.html">העתקת קישור</button>
          </div>
        </article>

        <article class="rounded-2xl p-5 flex flex-col justify-between gap-4" style="background:#FFFFFF;box-shadow:0 4px 18px rgba(34,51,43,0.06);">
          <div class="space-y-1.5">
            <div class="inline-flex items-center gap-2 text-xs font-semibold px-2.5 py-1 rounded-full" style="background:#F7F4ED;color:#355747;">לחניכים</div>
            <h3 class="text-base font-bold text-[#355747]">כניסת חניך</h3>
            <p class="text-sm text-slate-600">עמוד שער נקי למחשבי הכיתה והמעבדה — החניך בוחר כיתה ושם, מקליד קוד אישי ונכנס למסמכים שלו.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2 pt-1">
            <a href="docs.html" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">פתיחת דף החניכים ↗</a>
            <button type="button" class="btn btn-ghost btn-sm" data-ds-panel="copyLink" data-url="docs.html">העתקת קישור</button>
          </div>
        </article>
      </section>

      <section aria-label="רשימת חניכים וקודים אישיים" class="rounded-2xl p-5 space-y-4" style="background:#FFFFFF;box-shadow:0 4px 18px rgba(34,51,43,0.06);">
        <div class="space-y-1">
          <h3 class="text-base font-bold text-[#355747]">רשימת חניכים וקודים אישיים</h3>
          <p class="text-sm text-slate-600" style="font-variant-numeric:tabular-nums;">${esc(formatSyncSummary())}</p>
        </div>

        ${antiWipeBlocked ? `<div class="rounded-xl px-4 py-3 text-sm space-y-2.5" style="background:#FDF3DF;color:#8A530B;" role="alert">
          <p><strong>הסנכרון האוטומטי נעצר להגנה על הרשימה:</strong> במצבת הנוכחית יש <span style="font-variant-numeric:tabular-nums;">${antiWipeBlocked.nextCount}</span> חניכים לעומת <span style="font-variant-numeric:tabular-nums;">${antiWipeBlocked.existingCount}</span> בסנכרון הקודם (ירידה של ${antiWipeBlocked.dropPct}%). אם זהו שינוי מכוון, ניתן לאשר עדכון ידני.</p>
          <button type="button" class="btn btn-primary btn-sm" data-ds-panel="syncRoster"${dis}>${syncBusy ? 'מעדכן...' : 'אשר ועדכן ידנית'}</button>
        </div>` : ''}

        <div class="flex flex-wrap items-center gap-2.5">
          <button type="button" class="btn btn-primary btn-sm" data-ds-panel="printPins"${syncBusy || !rosterMeta.totalStudents ? ' disabled' : ''}>
            רשימת קודים להדפסה
          </button>
        </div>

        <p class="text-xs text-slate-500">הקודים האישיים של חניכים קיימים נשמרים לצמיתות, למצטרפים חדשים מוגרל קוד אוטומטית, ושמות הכיתות וקבוצות הלימוד מתעדכנים עם כל ייבוא משו״ב.</p>
        ${panelStatusMsg ? `<p class="text-sm ${panelStatusIsErr ? 'text-rose-700 font-semibold' : 'text-[#355747] font-semibold'}" role="status" aria-live="polite">${esc(panelStatusMsg)}</p>` : ''}
      </section>
    </div>`;

    if (!host._dsPanelBound) {
      host._dsPanelBound = true;
      host.addEventListener('click', async e => {
        const btn = e.target.closest && e.target.closest('[data-ds-panel]');
        if (!btn) return;
        const act = btn.dataset.dsPanel;
        const activeCloud = host._dsCloud || cloud;

        if (act === 'copyLink') {
          const fullUrl = resolvePageUrl(btn.dataset.url || '');
          try {
            await navigator.clipboard.writeText(fullUrl);
            if (typeof UiMicro !== 'undefined' && typeof UiMicro.flashSent === 'function') {
              UiMicro.flashSent(btn, 'הועתק ✓');
            } else {
              panelStatusIsErr = false;
              panelStatusMsg = 'הקישור הועתק ללוח.';
              renderPanelHtml(host, activeCloud);
            }
          } catch {
            panelStatusIsErr = true;
            panelStatusMsg = 'לא הצלחנו להעתיק את הקישור אוטומטית.';
            renderPanelHtml(host, activeCloud);
          }
          return;
        }

        if (act === 'syncRoster') {
          if (syncBusy) return;
          const db = getDb(activeCloud);
          if (!db) {
            panelStatusIsErr = true;
            panelStatusMsg = 'חיבור הענן אינו זמין כרגע.';
            renderPanelHtml(host, activeCloud);
            return;
          }
          if (typeof Store === 'undefined' || !Store.trainees || !Store.trainees.size) {
            panelStatusIsErr = true;
            panelStatusMsg = 'אין חניכים פעילים במצבת הנוכחית. יש לטעון מצבת תלמידים לפני סנכרון.';
            renderPanelHtml(host, activeCloud);
            return;
          }
          syncBusy = true;
          panelStatusMsg = '';
          panelStatusIsErr = false;
          renderPanelHtml(host, activeCloud);
          try {
            const [existingRosterSnap, existingPinsSnap, existingIdMapSnap] = await Promise.all([
              db.collection('docShareMeta').doc('roster').get(),
              db.collection('docShareMeta').doc('pins').get(),
              db.collection('docShareMeta').doc('idMap').get()
            ]);
            const existingRoster = existingRosterSnap.exists ? existingRosterSnap.data() : null;
            const existingPins = existingPinsSnap.exists ? existingPinsSnap.data() : null;
            const existingIdMap = existingIdMapSnap.exists ? existingIdMapSnap.data() : null;
            const classNicknames = collectClassNicknames();
            const { payload, pinsPayload, idMapPayload, stats } = Core.buildRosterSyncPayload({
              trainees: Store.trainees,
              groups: Store.groups,
              classNicknames,
              existingRoster,
              existingPins,
              existingIdMap
            });
            await db.collection('docShareMeta').doc('idMap').set(idMapPayload);
            await Promise.all([
              db.collection('docShareMeta').doc('pins').set(pinsPayload),
              db.collection('docShareMeta').doc('roster').set(payload)
            ]);
            await migrateExistingAssignments(db, idMapPayload.sidToKey);
            antiWipeBlocked = null;
            rosterMeta = {
              totalStudents: stats.totalStudents,
              totalGroups: stats.totalGroups,
              updatedAt: payload.updatedAt,
              students: payload.students,
              classNicknames: payload.classNicknames
            };
            panelStatusMsg = `הסנכרון הושלם: ${stats.totalStudents} חניכים (${stats.preservedPins} קודים נשמרו, ${stats.generatedPins} קודים חדשים נוצרו).`;
          } catch (err) {
            panelStatusIsErr = true;
            panelStatusMsg = `סנכרון הרשימה נכשל: ${err?.message || ''}`;
          } finally {
            syncBusy = false;
            renderPanelHtml(host, activeCloud);
          }
          return;
        }

        if (act === 'printPins') {
          if (!rosterMeta.students) {
            await loadMeta(activeCloud, true);
          }
          const ok = openPrintablePinList(rosterMeta.students, rosterMeta.classNicknames);
          if (!ok) renderPanelHtml(host, activeCloud);
        }
      });
    }
    host._dsCloud = cloud;
  }

  function renderPanel(cloud) {
    const host = document.getElementById('docSharePanelRoot');
    if (!host) return;
    renderPanelHtml(host, cloud);
    const maybeCatchupSync = () => {
      if (document.getElementById('docSharePanelRoot') === host) {
        renderPanelHtml(host, cloud);
      }
      runAutoSync(cloud).catch(err => console.warn('DocShare panel catchup sync', err));
    };
    if (!loaded) {
      loadMeta(cloud).then(maybeCatchupSync);
    } else {
      runAutoSync(cloud).catch(err => console.warn('DocShare panel catchup sync', err));
    }
  }

  /* ==================== 2. Focused Admin Technical Settings Card (#docShareAdminZone) ==================== */
  function renderAdminCardHtml(host, cloud) {
    const dis = configBusy ? ' disabled' : '';
    host.innerHTML = `<section class="card p-4 space-y-3" dir="rtl" aria-label="הגדרות חיבור DocShare">
      <div>
        <h3 class="font-semibold">הגדרות חיבור DocShare</h3>
        <p class="text-xs text-slate-500 mt-0.5">הגדרות טכניות לחיבור Google Drive עבור מסך הפצת המסמכים.</p>
      </div>

      <div class="space-y-3">
        <label class="flex flex-col gap-1 text-xs font-medium text-slate-700">
          מזהה תיקייה משותפת (Shared Drive ID)
          <input type="text" id="dsAdminSharedDriveId" class="inp w-full" dir="ltr" autocomplete="off" value="${esc(configData.sharedDriveId)}" placeholder="0A..."${dis}>
        </label>
        <label class="flex flex-col gap-1 text-xs font-medium text-slate-700">
          מזהה לקוח OAuth (Google Cloud Client ID)
          <input type="text" id="dsAdminOauthClientId" class="inp w-full" dir="ltr" autocomplete="off" value="${esc(configData.oauthClientId)}" placeholder="123456-....apps.googleusercontent.com"${dis}>
        </label>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="btn btn-primary btn-sm" data-ds-admin="saveConfig"${dis}>${configBusy ? 'שומר...' : 'שמירת הגדרות דרייב'}</button>
      </div>

      ${configStatusMsg ? `<p class="text-xs ${configStatusIsErr ? 'text-rose-700 font-semibold' : 'text-[#355747] font-semibold'}" role="status" aria-live="polite">${esc(configStatusMsg)}</p>` : ''}
    </section>`;

    if (!host._dsAdminBound) {
      host._dsAdminBound = true;
      host.addEventListener('click', async e => {
        const btn = e.target.closest && e.target.closest('[data-ds-admin="saveConfig"]');
        if (!btn || configBusy) return;
        const activeCloud = host._dsCloud || cloud;
        const db = getDb(activeCloud);
        if (!db || !activeCloud?.isAdmin?.()) {
          configStatusIsErr = true;
          configStatusMsg = 'פעולה זו זמינה למנהלי מערכת בלבד.';
          renderAdminCardHtml(host, activeCloud);
          return;
        }
        const sharedDriveId = (document.getElementById('dsAdminSharedDriveId')?.value || '').trim();
        const oauthClientId = (document.getElementById('dsAdminOauthClientId')?.value || '').trim();
        configBusy = true;
        configStatusMsg = '';
        configStatusIsErr = false;
        renderAdminCardHtml(host, activeCloud);
        try {
          const payload = {
            sharedDriveId,
            oauthClientId,
            updatedAt: Date.now(),
            updatedBy: activeCloud.identity?.()?.email || ''
          };
          await db.collection('docShareMeta').doc('config').set(payload, { merge: true });
          configData = payload;
          configStatusMsg = 'הגדרות הדרייב נשמרו בענן.';
          if (typeof UiMicro !== 'undefined' && typeof UiMicro.flashSent === 'function') {
            UiMicro.flashSent(btn, 'נשמר ✓');
          }
          const panelHost = document.getElementById('docSharePanelRoot');
          if (panelHost) renderPanelHtml(panelHost, activeCloud);
        } catch (err) {
          configStatusIsErr = true;
          configStatusMsg = `שמירת ההגדרות נכשלה: ${err?.message || ''}`;
        } finally {
          configBusy = false;
          renderAdminCardHtml(host, activeCloud);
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
    renderAdminCardHtml(host, cloud);
    if (!loaded) {
      loadMeta(cloud).then(() => {
        if (document.getElementById('docShareAdminZone') === host && cloud.isAdmin()) {
          renderAdminCardHtml(host, cloud);
        }
      });
    }
  }

  root.DocShareAdmin = { render, renderPanel, openPrintablePinList, collectClassNicknames, scheduleAutoSync, runAutoSync, migrateExistingAssignments };
})(typeof window !== 'undefined' ? window : globalThis);
