(function () {
  'use strict';
  const E = Util.esc;
  const headers = ['סוג פער', 'שם מלא', 'ת״ז', 'כיתה במשו״ב', 'כיתה בפועל', 'הערה', 'דווח על ידי'];
  const state = {
    cls: '', grade: 'all', report: false, busy: false, excelExporting: false,
    sharing: false, sharedWithSecretary: false, sharedAddress: '', shareError: '', error: '',
    savedSignoffs: {}, app: null, sheetUrl: '', spreadsheetId: '', sheetSummary: null, sheetSignature: '',
    sheetClasses: [], missingNoteItems: [], wizard: false, wizardMode: 'decision', wizardDraft: {},
    resetModalGrade: ''
  };
  const label = cls => {
    const parsed = Util.parseClass('', cls);
    return `${Util.gl(parsed.gradeKey)}${parsed.num}`;
  };
  const fullLabel = (cls, separator = ' • ') => {
    const short = label(cls), name = Config.getHomeroomDisplayName(cls);
    return Util.norm(name) === Util.norm(short) ? short : `${short}${separator}${name}`;
  };
  const rawRows = () => Config.getRosterEntry()?.data || [];
  function currentSignoffs() {
    const signoffs = { ...(CloudSync.homeroomAudit?.signoffs || {}) };
    Object.entries(state.savedSignoffs).forEach(([cls, saved]) => {
      if ((signoffs[cls]?.decisionRev || 0) < saved.decisionRev) signoffs[cls] = saved;
      else delete state.savedSignoffs[cls];
    });
    return signoffs;
  }
  function model() {
    const audit = { ...CloudSync.homeroomAudit, signoffs: currentSignoffs() }, rows = rawRows();
    const openDecisions = Object.fromEntries(Object.entries(audit.signoffs).map(([cls, signoff]) =>
      [cls, HomeroomAudit.decisionsOpen(cls, signoff.decisions || {}, rows)]));
    const incomingCounts = {};
    Object.values(openDecisions).forEach(decs => {
      Object.values(decs || {}).forEach(dec => {
        if (dec?.action === 'transfer' && dec.targetClass) {
          const target = HomeroomAudit.normalizeClassKey(dec.targetClass);
          if (target) incomingCounts[target] = (incomingCounts[target] || 0) + 1;
        }
      });
    });
    const incomingCount = cls => incomingCounts[HomeroomAudit.normalizeClassKey(cls)] || 0;
    const classes = [...new Set([...rows.map(row => row.homeroom),
      ...Object.keys(Config.data.ghostClasses || {}).filter(cls => !Config.data.ghostClasses[cls].dormant),
      ...Object.keys(audit.signoffs).filter(cls =>
        audit.signoffs[cls].status === 'approved' ||
        audit.signoffs[cls].status === 'resolved' ||
        HomeroomAudit.pendingOpen(audit.signoffs[cls].pendingStudents || [], rows).length ||
        Object.keys(openDecisions[cls]).length)])]
      .filter(cls => Util.GRADE_KEYS.includes(Util.parseClass('', cls).gradeKey))
      .sort((a, b) => Util.ord(Util.parseClass('', a).gradeKey) - Util.ord(Util.parseClass('', b).gradeKey) ||
        Number(Util.parseClass('', a).num) - Number(Util.parseClass('', b).num));
    const approved = cls => audit.signoffs[cls]?.status === 'approved' && incomingCount(cls) === 0;
    return { audit, rows, classes, approved, incomingCount, openDecisions,
      gaps: HomeroomAudit.report(rows, audit.signoffs, CloudSync._teamNames) };
  }
  function canWrite(m) {
    return m.audit.ready && !!m.audit.snapshotId && CloudSync.configured() && CloudSync._ready &&
      !CloudSync._engine.main.dirty && !CloudSync._batchActive &&
      m.audit.rev <= CloudSync._engine.main.rev && navigator.onLine !== false && !state.busy;
  }
  const newStudentBadge = (row, approvedIds) => row && approvedIds && row.homeroom === state.cls &&
    !approvedIds.has(Util.normId(row.tz)) ? ' <span class="ha-new-student">חדש במצבת</span>' : '';
  async function saveSignoff(cls, payload) {
    state.savedSignoffs[cls] = await CloudSync.saveHomeroomSignoff(cls, payload);
  }
  async function perform(operation, needsEdit = true) {
    if (state.busy || (needsEdit && !state.app.requireEdit())) return;
    state.busy = true; state.error = '';
    render(state.app);
    try { await operation(); }
    catch (error) {
      console.error('Homeroom audit action', error);
      state.error = error.message || 'שמירת השינוי נכשלה';
      state.app.toast(state.error, 'error');
    } finally { state.busy = false; render(state.app); }
  }
  async function copyText(value, message, triggerEl) {
    try {
      await navigator.clipboard.writeText(value);
      if (triggerEl && typeof UiMicro !== 'undefined') UiMicro.flashSent(triggerEl, 'הועתק ✓');
      state.app?.toast(message, 'ok');
    } catch (error) {
      state.app?.toast('לא ניתן להעתיק ללוח', 'error');
    }
  }
  function homeroomUrl() {
    const url = new URL(location.href);
    url.search = '?mode=homeroom';
    url.hash = '';
    return url.href;
  }
  function formatShortDate(value) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit' });
  }
  function formatFullDate(value) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  function sentBadgeHtml(signoff) {
    if (!signoff?.sentToSecretaryAt) return '';
    const date = new Date(signoff.sentToSecretaryAt);
    if (Number.isNaN(date.getTime())) return '';
    const shortDate = date.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit' });
    const fullDate = date.toLocaleString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    return `<span class="hm-pill-sent" title="נשלח למזכירה: ${E(fullDate)}">נשלח למזכירה ב־${E(shortDate)}</span>`;
  }
  function rosterResetDetail(added, removed) {
    const a = Number(added) || 0, r = Number(removed) || 0;
    if (a > 0 && r === 0) return a === 1 ? 'נכנס חניך חדש' : `נכנסו ${a} חניכים חדשים`;
    if (r > 0 && a === 0) return r === 1 ? 'עזב חניך' : `עזבו ${r} חניכים`;
    if (a > 0 && r > 0) return `${a === 1 ? 'נכנס 1' : `נכנסו ${a}`}, ${r === 1 ? 'עזב 1' : `עזבו ${r}`}`;
    return 'התעדכנו חניכים';
  }
  function incomingRequestsPhrase(count, withSecretaryNote = false) {
    if (count === 1) return withSecretaryNote ? 'נכנסה בקשה חדשה (ממתינה לטיפול המזכירה)' : 'נכנסה בקשה חדשה';
    return withSecretaryNote ? `נכנסו ${count} בקשות חדשות (ממתינות לטיפול המזכירה)` : `נכנסו ${count} בקשות חדשות`;
  }
  function pastApprovalReasonText(signoff, incoming = 0) {
    if (incoming > 0) return incomingRequestsPhrase(incoming, false);
    const reason = signoff?.approvalResetReason;
    if (reason === 'roster_changed') return rosterResetDetail(signoff.approvalResetAdded, signoff.approvalResetRemoved);
    if (reason === 'new_round') return 'סבב חדש';
    if (reason === 'reopened') return 'נפתחה מחדש';
    return '';
  }
  function approvedBadgeHtml(signoff, isApproved, incoming = 0) {
    if (isApproved) return '';
    const ts = signoff?.lastApprovedAt || (typeof signoff?.approvedAt === 'number' ? signoff.approvedAt : 0);
    const shortDate = formatShortDate(ts);
    if (!shortDate) {
      if (incoming <= 0) return '';
      const labelText = incomingRequestsPhrase(incoming, false);
      const title = incoming === 1
        ? 'נכנסה בקשת העברה אחת לכיתה שממתינה לטיפול המזכירה'
        : `נכנסו ${incoming} בקשות העברה לכיתה שממתינות לטיפול המזכירה`;
      return `<span class="hm-pill-approved is-past" title="${E(title)}">${E(labelText)}</span>`;
    }
    const fullDate = formatFullDate(ts);
    const reasonText = pastApprovalReasonText(signoff, incoming);
    const labelText = reasonText ? `אושרה ב־${shortDate} · ${reasonText}` : `אושרה ב־${shortDate}`;
    const title = reasonText ? `אושרה ב־${fullDate} — ${reasonText}` : `אושרה בעבר ב־${fullDate}`;
    return `<span class="hm-pill-approved is-past" title="${E(title)}">${E(labelText)}</span>`;
  }
  function isClassResolved(signoff, ownOpenCount, incoming = 0) {
    return signoff?.status === 'resolved' && !ownOpenCount && incoming === 0;
  }
  function cardBadgesHtml(signoff, isApproved, incoming = 0) {
    const approvedHtml = approvedBadgeHtml(signoff, isApproved, incoming);
    const sentHtml = sentBadgeHtml(signoff);
    if (!approvedHtml && !sentHtml) return '';
    return `<div class="hm-card-badges">${approvedHtml}${sentHtml}</div>`;
  }
  function detailSubtitleText(selectedCount, signoff, isApproved, incoming, hasOpenOwn, rosterChange, changed) {
    const base = `${selectedCount} חניכים במצבת`;
    if (isApproved) {
      const approvedShort = formatShortDate(signoff?.approvedAt || signoff?.lastApprovedAt);
      const approvedPart = approvedShort ? `מאושרת ב־${approvedShort}` : 'מאושרת';
      return `${base} · ${approvedPart}${rosterChange && !changed ? ' · תואמת למצבת' : ''}`;
    }
    if (signoff?.status === 'approved' && incoming > 0) {
      return `${base} · לא מאושרת · ${incomingRequestsPhrase(incoming, true)}`;
    }
    const statusBase = isClassResolved(signoff, hasOpenOwn ? 1 : 0, incoming)
      ? 'כל הבקשות טופלו · ממתינה לאישור מחנך'
      : 'ממתינה לאישור מחנך';
    const pastTs = signoff?.lastApprovedAt || (typeof signoff?.approvedAt === 'number' ? signoff.approvedAt : 0);
    const pastShort = formatShortDate(pastTs);
    if (incoming > 0) {
      return `${base} · ${statusBase} • ${incomingRequestsPhrase(incoming, true)}`;
    }
    if (pastShort && signoff?.approvalResetReason === 'roster_changed') {
      return `${base} · ${statusBase} • ${rosterResetDetail(signoff.approvalResetAdded, signoff.approvalResetRemoved)} מאז האישור ב־${pastShort}`;
    }
    if (pastShort && signoff?.approvalResetReason === 'new_round') {
      return `${base} · ${statusBase} • אושרה בסבב קודם ב־${pastShort}`;
    }
    if (pastShort && signoff?.approvalResetReason === 'reopened') {
      return `${base} · ${statusBase} • נפתחה מחדש (אושרה ב־${pastShort})`;
    }
    return `${base} · ${statusBase}`;
  }
  function classOpenCounts(m, cls) {
    return HomeroomAudit.classOpenCounts(cls, m.audit.signoffs[cls], m.rows);
  }
  function openCountBadgeHtml(counts) {
    if (!counts || counts.total <= 0) return '';
    const parts = [];
    if (counts.decisions > 0) parts.push(counts.decisions === 1 ? 'הסרה אחת' : `${counts.decisions} הסרות`);
    if (counts.pending > 0) parts.push(counts.pending === 1 ? 'חסר אחד' : `${counts.pending} חסרים`);
    const detail = parts.length ? ` (${parts.join(', ')})` : '';
    const title = counts.total === 1 ? `שינוי פתוח אחד לטיפול${detail}` : `${counts.total} שינויים פתוחים לטיפול${detail}`;
    return `<span class="hm-open-count-badge" title="${E(title)}" aria-label="${E(title)}">${counts.total}</span>`;
  }
  function secretaryReport(m, options = {}) {
    const sheets = [];
    const classKeys = [];
    const onlyClass = options.classKey || '';
    const targetClasses = onlyClass ? m.classes.filter(cls => cls === onlyClass) : m.classes;
    const byId = new Map(m.rows.map(row => [Util.normId(row.tz), row]));
    const classNames = new Map();
    m.rows.forEach(row => {
      if (row.className && !classNames.has(row.homeroom)) classNames.set(row.homeroom, row.className);
    });
    const nickname = cls => {
      const name = classNames.get(cls) || '';
      return name && Util.parseClass('', name).classKey !== cls ? name : '';
    };
    const usedNames = new Set();
    const missingItems = [];
    targetClasses.forEach(cls => {
      const decisions = m.openDecisions[cls] || {};
      const pending = HomeroomAudit.pendingOpen(m.audit.signoffs[cls]?.pendingStudents || [], m.rows);
      if (!Object.keys(decisions).length && !pending.length) return;
      classKeys.push(cls);
      const parsed = Util.parseClass('', cls), name = nickname(cls);
      const title = `כיתה ${parsed.gradeKey}${parsed.num}${name ? ` (${name})` : ''}`;
      const truncate = (value, limit) => value.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').replace(/'+$/g, '');
      const base = truncate(title.replace(/[\x00-\x1f\\/?*[\]:]/g, ' ').replace(/^'+|'+$/g, '').trim(), 31);
      let sheetName = base, suffix = 1;
      while (usedNames.has(sheetName.toLowerCase())) {
        const tail = ` (${++suffix})`;
        sheetName = truncate(base, 31 - tail.length) + tail;
      }
      usedNames.add(sheetName.toLowerCase());
      const students = m.rows.filter(row => row.homeroom === cls).map(row => ({ ...row }));
      Object.keys(decisions).forEach(id => {
        if (students.some(row => Util.normId(row.tz) === id)) return;
        const row = byId.get(id);
        students.push(row ? { ...row } : { tz: id, firstName: 'חניך שאינו במצבת הנוכחית', lastName: '' });
        missingItems.push({
          cls,
          classLabel: fullLabel(cls, ' — '),
          tz: id,
          name: row ? HomeroomAudit.name(row) : id
        });
      });
      students.sort((a, b) => String(a.lastName || '').localeCompare(String(b.lastName || ''), 'he') ||
        String(a.firstName || '').localeCompare(String(b.firstName || ''), 'he'));
      const action = decision => {
        if (!decision) return '';
        if (decision.action === 'transfer')
          return `להעביר ל${nickname(decision.targetClass) || decision.targetClass}`;
        if (decision.action === 'unassigned_inquiry') return 'להוציא מהכיתה';
        if (decision.action === 'left_school') return 'עזב את ביה"ס';
        throw new Error('החלטת מחנך לא מוכרת בייצוא');
      };
      const rows = students.map(row => [String(row.tz ?? ''), row.lastName || '', row.firstName || '', parsed.gradeKey,
        parsed.num, name, action(decisions[Util.normId(row.tz)])]);
      pending.forEach(student => {
        const parts = String(student.name || '').trim().split(/\s+/).filter(Boolean);
        rows.push([String(student.tz ?? ''), parts.slice(1).join(' '), parts[0] || '', parsed.gradeKey,
          parsed.num, name, 'להוסיף לכיתה']);
      });
      sheets.push({ title: sheetName, rows: [
        [title], [], ['מספר', 'ת.ז', 'שם משפחה', 'שם פרטי', 'כיתה', 'מקבילה', 'שם כיתה', 'פעולה'],
        ...rows.map((row, i) => [i + 1, ...row])
      ] });
    });
    if (!sheets.length) throw new Error('אין בקשות פתוחות לייצוא');
    return { sheets, missing: missingItems.length, missingItems, classKeys };
  }
  function secretarySignature(m) {
    return JSON.stringify({ rows: m.rows, classes: m.classes, decisions: m.openDecisions,
      pending: m.classes.map(cls => HomeroomAudit.pendingOpen(m.audit.signoffs[cls]?.pendingStudents || [], m.rows)) });
  }
  function rosterChangeText(change) {
    if (!change || (!change.added && !change.removed)) return '';
    if (change.added && change.removed)
      return `שינוי ממשו״ב: +${change.added}, -${change.removed}`;
    if (change.added) return change.added === 1 ? 'נוסף תלמיד ממשו״ב' : `נוספו ${change.added} ממשו״ב`;
    return change.removed === 1 ? 'ירד תלמיד ממשו״ב' : `ירדו ${change.removed} ממשו״ב`;
  }
  function formatMissingNote(items) {
    if (!Array.isArray(items) || !items.length) return '';
    const formatOne = item => `${item.name} (${item.classLabel})`;
    if (items.length === 1)
      return `לידיעה: ${formatOne(items[0])} כבר לא בכיתה במשו״ב — ייתכן שטופל.`;
    const preview = items.slice(0, 3).map(formatOne).join(' · ');
    const more = items.length > 3 ? ` ועוד ${items.length - 3}` : '';
    return `לידיעה: ${items.length} חניכים כבר לא בכיתת המקור במשו״ב (ייתכן שטופל) — ${preview}${more}.`;
  }
  function noteMissing(missingItems) {
    state.missingNoteItems = Array.isArray(missingItems) ? missingItems : [];
  }
  async function downloadExcel(sheets) {
    if (!window.ExcelJS) throw new Error('ספריית ייצוא Excel אינה זמינה');
    const workbook = new ExcelJS.Workbook();
    const border = { style: 'thin', color: { argb: 'FF000000' } };
    sheets.forEach(({ title, rows }) => {
      const sheet = workbook.addWorksheet(title, { views: [{ rightToLeft: true }] });
      [8, 15, 20, 20, 9, 10, 20, 25].forEach((width, i) => { sheet.getColumn(i + 1).width = width; });
      rows.forEach((values, i) => {
        const row = sheet.getRow(i + 1);
        values.forEach((value, j) => { row.getCell(j + 1).value = value; });
        if (i >= 2) {
          for (let j = 1; j <= 8; j++) {
            const cell = row.getCell(j);
            cell.border = { top: border, bottom: border, left: border, right: border };
            if (i === 2) cell.font = { bold: true };
          }
        }
      });
    });
    const bytes = await workbook.xlsx.writeBuffer();
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = `פערי-מצבת-${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function decisionPill(decision) {
    if (!decision) return '';
    if (decision.action === 'transfer')
      return `ממתין להעברה ל${fullLabel(decision.targetClass, ' — ')}`;
    return decision.action === 'left_school' ? 'ממתין להסרה מהכיתה - עזב את ביס' : HomeroomAudit.decisionLabel(decision.action);
  }
  function openWizard(m) {
    state.wizard = true;
    state.wizardMode = 'decision';
    const cls = state.cls || m.classes[0] || '';
    state.wizardDraft = { cls, tz: '', action: 'transfer', targetClass: '', note: '', name: '', pendingTz: '' };
  }
  function wizardHtml(m) {
    if (!state.wizard) return '';
    const d = state.wizardDraft, cls = m.classes.includes(d.cls) ? d.cls : (m.classes[0] || '');
    const students = m.rows.filter(row => row.homeroom === cls)
      .sort((a, b) => HomeroomAudit.name(a).localeCompare(HomeroomAudit.name(b), 'he'));
    const targets = m.classes.filter(c => c !== cls);
    const disabled = canWrite(m) ? '' : 'disabled';
    return `<div class="hm-wizard-backdrop" data-ha-action="wizard-backdrop">
      <section class="hm-wizard-card" role="dialog" aria-modal="true" aria-labelledby="hm-wizard-title" dir="rtl">
        <header class="hm-wizard-head">
          <div><h3 id="hm-wizard-title">דיווח ידני נקודתי</h3><p class="ha-muted">עדכון ישיר מטעם הרכזת — נשמר מיידית במעקב.</p></div>
          <button type="button" class="ha-btn ha-btn-secondary" data-ha-action="wizard-close" aria-label="סגירה">✕</button>
        </header>
        <div class="hm-wizard-modes" role="tablist" aria-label="סוג פעולה">
          <button type="button" class="hm-pill" data-ha-action="wizard-mode" data-mode="decision" aria-pressed="${state.wizardMode === 'decision'}">שינוי לחניך קיים</button>
          <button type="button" class="hm-pill" data-ha-action="wizard-mode" data-mode="pending" aria-pressed="${state.wizardMode === 'pending'}">הוספת חניך חסר</button>
          <button type="button" class="hm-pill" data-ha-action="wizard-mode" data-mode="approve" aria-pressed="${state.wizardMode === 'approve'}">אישור כיתה ישיר</button>
        </div>
        <form id="ha-wizard-form" class="hm-wizard-form">
          <label>כיתת אם
            <select data-ha-wfield="cls" ${disabled}>
              ${m.classes.map(c => `<option value="${E(c)}" ${c === cls ? 'selected' : ''}>${E(fullLabel(c, ' — '))}</option>`).join('')}
            </select>
          </label>
          ${state.wizardMode === 'decision' ? `
            <label>חניך/ה
              <select data-ha-wfield="tz" required ${disabled}>
                <option value="">בחירת חניך</option>
                ${students.map(s => `<option value="${E(s.tz)}" ${s.tz === d.tz ? 'selected' : ''}>${E(HomeroomAudit.name(s))}</option>`).join('')}
              </select>
            </label>
            <label>סוג השינוי
              <select data-ha-wfield="action" ${disabled}>
                <option value="transfer" ${d.action === 'transfer' ? 'selected' : ''}>עבר/ה כיתה</option>
                <option value="left_school" ${d.action === 'left_school' ? 'selected' : ''}>עזב/ה את בית הספר</option>
                <option value="unassigned_inquiry" ${d.action === 'unassigned_inquiry' ? 'selected' : ''}>לא שייך/ת לכיתה</option>
              </select>
            </label>
            ${d.action === 'transfer' ? `<label>כיתת יעד
              <select data-ha-wfield="targetClass" required ${disabled}>
                <option value="">בחירת כיתת יעד</option>
                ${targets.map(c => `<option value="${E(c)}" ${c === d.targetClass ? 'selected' : ''}>${E(fullLabel(c, ' — '))}</option>`).join('')}
              </select>
            </label>` : ''}
            <label>הערה קצרה (לא חובה)
              <input data-ha-wfield="note" maxlength="200" value="${E(d.note || '')}" ${disabled}>
            </label>
          ` : state.wizardMode === 'pending' ? `
            <label>שם מלא
              <input data-ha-wfield="name" maxlength="150" required value="${E(d.name || '')}" placeholder="שם פרטי ושם משפחה" ${disabled}>
            </label>
            <label>ת״ז (לא חובה)
              <input data-ha-wfield="pendingTz" maxlength="30" value="${E(d.pendingTz || '')}" ${disabled}>
            </label>
            <label>הערה קצרה (לא חובה)
              <input data-ha-wfield="note" maxlength="200" value="${E(d.note || '')}" ${disabled}>
            </label>
          ` : `
            <p class="hm-wizard-info">פעולה זו תאשר את רשימת הכיתה <strong>${E(fullLabel(cls, ' — '))}</strong> כמוכנה ונכונה מול המצבת הנוכחית.</p>
          `}
          <div class="hm-wizard-actions">
            <button type="submit" class="ha-btn ha-btn-primary" ${disabled}>${state.wizardMode === 'approve' ? 'אשר כיתה עכשיו' : 'שמירת עדכון'}</button>
            <button type="button" class="ha-btn ha-btn-secondary" data-ha-action="wizard-close">ביטול</button>
          </div>
        </form>
      </section>
    </div>`;
  }
  function resetModalHtml(m) {
    const grade = state.resetModalGrade;
    if (!grade) return '';
    const gradeClasses = m.classes.filter(cls => Util.parseClass('', cls).gradeKey === grade);
    const affected = gradeClasses.filter(cls => {
      const s = m.audit.signoffs[cls];
      return s && (s.status === 'approved' || s.status === 'resolved' || Object.keys(s.decisions || {}).length || (s.pendingStudents || []).length);
    }).length;
    const affectedText = affected === 1 ? 'כיתה אחת תאופס' : `${affected} כיתות יאופסו`;
    return `<div class="hm-modal-backdrop" data-ha-action="reset-round-backdrop">
      <div class="hm-modal" role="dialog" aria-modal="true" aria-labelledby="haResetTitle">
        <div class="hm-modal-head">
          <h3 id="haResetTitle">סבב אישורים חדש — שכבה ${E(Util.gl(grade))}</h3>
          <button type="button" class="hm-modal-close" data-ha-action="reset-round-close" aria-label="סגירה">×</button>
        </div>
        <div class="hm-modal-body">
          <p class="hm-reset-summary"><strong>${E(affectedText)}</strong> לסטטוס &quot;טרם אושר&quot; (מתוך ${gradeClasses.length} כיתות בשכבה ${E(Util.gl(grade))}).</p>
          <p class="ha-muted">הפעולה מאפסת את סטטוס האישורים של כיתות שכבה ${E(Util.gl(grade))} בלבד, ואינה מוחקת נתוני משו״ב, ציונים, כללים או מעברי קבוצות.</p>
          <div class="hm-modal-actions">
            <button type="button" class="ha-btn ha-btn-primary" data-ha-action="reset-round-confirm" ${state.busy ? 'disabled' : ''}>אפס אישורים לשכבה</button>
            <button type="button" class="ha-btn ha-btn-secondary" data-ha-action="reset-round-close" ${state.busy ? 'disabled' : ''}>ביטול</button>
          </div>
        </div>
      </div>
    </div>`;
  }
  async function sendToSecretary(m, classKey = '') {
    let email;
    try {
      email = CloudSync._normalizeSecretaryEmail(CloudSync.secretaryEmail());
      if (!email) throw new Error('יש להגדיר את מייל המזכירה במסך הגדרות המערכת לפני השליחה');
    } catch (error) {
      state.app.toast(error.message || 'קריאת מייל המזכירה נכשלה', 'error');
      return;
    }
    const identity = CloudSync.identity()?.email, revision = CloudSync._settingsRevision;
    const sameSession = () => CloudSync.identity()?.email === identity && CloudSync._settingsRevision === revision;
    state.shareError = ''; state.sharing = true;
    return perform(async () => {
      try {
        if (classKey) {
          const { sheets, missingItems, classKeys } = secretaryReport(m, { classKey });
          const classLabel = fullLabel(classKey, ' — ');
          const dateShort = new Date().toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit' });
          const sheetTitle = `עדכון כיתת אם — ${classLabel} (${dateShort})`;
          const requests = sheets.reduce((count, sheet) => count + sheet.rows.slice(3).filter(row => row[7]).length, 0);
          const gapText = requests === 1 ? 'בקשה אחת' : `${requests} בקשות`;
          const message = `שלום אתי המלכה, מצורף דוח עדכון כיתת אם — ${classLabel} (${dateShort}) הכולל ${gapText}. תודה!`;
          noteMissing(missingItems);
          const result = await CloudSync.sendHomeroomAuditViaAppsScript({
            sheets, title: sheetTitle, secretaryEmail: email, message, scopeLabel: classLabel
          });
          if (!sameSession()) throw new Error('החשבון השתנה במהלך השליחה; יש לנסות שוב');
          state.sheetUrl = result.sheetUrl;
          const sentAt = new Date().toISOString();
          await CloudSync.markHomeroomSent(classKeys, sentAt);
          classKeys.forEach(cls => {
            if (state.savedSignoffs[cls]) state.savedSignoffs[cls] = { ...state.savedSignoffs[cls], sentToSecretaryAt: sentAt };
          });
          state.app?.toast(`כיתה ${classLabel} נשלחה למזכירה ✓`, 'ok');
          return;
        }
        const signature = secretarySignature(m);
        const { sheets, missingItems, classKeys } = secretaryReport(m);
        const requests = sheets.reduce((count, sheet) => count + sheet.rows.slice(3).filter(row => row[7]).length, 0);
        const classText = sheets.length === 1 ? 'כיתה אחת' : `${sheets.length} כיתות`;
        const gapText = requests === 1 ? 'ובקשה אחת' : `ו-${requests} בקשות`;
        const message = `שלום אתי המלכה, מצורף דוח עדכון כיתות אם (${new Date().toLocaleDateString('he-IL')}) הכולל ${classText} ${gapText}. תודה!`;
        const scopeLabel = state.grade === 'all' ? 'כל הכיתות' : `שכבה ${Util.gl(state.grade)}`;
        noteMissing(missingItems);
        const result = await CloudSync.sendHomeroomAuditViaAppsScript({
          sheets, secretaryEmail: email, message, scopeLabel
        });
        if (!sameSession()) throw new Error('החשבון השתנה במהלך השליחה; יש לנסות שוב');
        state.sheetUrl = result.sheetUrl; state.spreadsheetId = result.fileId;
        state.sheetSignature = signature; state.sharedWithSecretary = true; state.sharedAddress = email;
        state.sheetClasses = classKeys;
        state.sheetSummary = { classes: sheets.length, requests };
        const sentAt = new Date().toISOString();
        await CloudSync.markHomeroomSent(classKeys, sentAt);
        classKeys.forEach(cls => {
          if (state.savedSignoffs[cls]) state.savedSignoffs[cls] = { ...state.savedSignoffs[cls], sentToSecretaryAt: sentAt };
        });
        state.app?.toast('הדוח נשלח למזכירה ✓', 'ok');
      } catch (error) {
        console.error('Homeroom secretary send', error);
        if (sameSession()) state.shareError = error.message || 'השליחה למזכירה נכשלה. יש לנסות שוב.';
      } finally { state.sharing = false; }
    }, false);
  }
  function bind(root) {
    root.addEventListener('input', event => {
      const wfield = event.target.dataset.haWfield;
      if (wfield) state.wizardDraft[wfield] = event.target.value;
    });
    root.addEventListener('change', event => {
      const wfield = event.target.dataset.haWfield;
      if (!wfield) return;
      state.wizardDraft[wfield] = event.target.value;
      if (wfield === 'cls') { state.wizardDraft.tz = ''; state.wizardDraft.targetClass = ''; render(state.app); }
      else if (wfield === 'action') render(state.app);
    });
    root.addEventListener('click', event => {
      const el = event.target.closest('[data-ha-action]');
      if (!el || el.disabled) return;
      const action = el.dataset.haAction, m = model();
      if (action === 'wizard-backdrop' && event.target !== el) return;
      if (action === 'reset-round-backdrop' && event.target !== el) return;
      if (action === 'copy-portal') return copyText(homeroomUrl(), 'הקישור למחנכים הועתק ללוח', el);
      if (action === 'qr-portal') {
        return window.QrShare?.openModal({
          title: 'אישור כיתות אם',
          message: 'אשמח לעדכון ואישור רשימת הכיתה:',
          url: homeroomUrl()
        });
      }
      if (action === 'copy-names') {
        const names = m.rows.filter(r => r.homeroom === state.cls)
          .map(r => HomeroomAudit.name(r))
          .sort((a, b) => a.localeCompare(b, 'he'));
        if (!names.length) return state.app?.toast('אין שמות להעתקה בכיתה זו', 'warn');
        return copyText(names.join('\n'), `הועתקו ${names.length} שמות ללוח`, el);
      }
      if (action === 'grade') { state.grade = el.dataset.grade; return render(state.app); }
      if (action === 'class') { state.cls = el.dataset.cls; state.report = false; state.error = ''; return render(state.app); }
      if (action === 'report' || action === 'report-back') {
        state.report = action === 'report' ? !state.report : false;
        return render(state.app);
      }
      if (action === 'wizard-open') { openWizard(m); return render(state.app); }
      if (action === 'wizard-close' || action === 'wizard-backdrop') { state.wizard = false; return render(state.app); }
      if (action === 'wizard-mode') { state.wizardMode = el.dataset.mode; return render(state.app); }
      if (action === 'excel') {
        state.excelExporting = true;
        return perform(async () => {
          const { sheets, missingItems } = secretaryReport(m);
          await downloadExcel(sheets);
          noteMissing(missingItems);
        }, false).finally(() => { state.excelExporting = false; });
      }
      if (action === 'refresh') {
        CloudSync._stopHomeroomAudit();
        CloudSync._watchHomeroomAudit(CloudSync._authGeneration);
        return;
      }
      if (action === 'send-secretary') return sendToSecretary(m);
      if (action === 'send-secretary-class') return sendToSecretary(m, el.dataset.cls || state.cls);
      if (action === 'reset-round-open') {
        if (state.grade !== 'all') { state.resetModalGrade = state.grade; render(state.app); }
        return;
      }
      if (action === 'reset-round-close' || action === 'reset-round-backdrop') {
        state.resetModalGrade = ''; render(state.app); return;
      }
      if (action === 'reset-round-confirm') {
        const grade = state.resetModalGrade;
        if (!grade || !Util.GRADE_KEYS.includes(grade)) return;
        return perform(async () => {
          await CloudSync.resetHomeroomGradeRound(grade);
          Object.keys(state.savedSignoffs).forEach(cls => {
            if (Util.parseClass('', cls).gradeKey === grade) delete state.savedSignoffs[cls];
          });
          state.resetModalGrade = '';
          state.app?.toast(`סבב האישורים אופס לשכבה ${Util.gl(grade)}`, 'ok');
        });
      }
      if (!canWrite(m)) {
        state.error = 'יש להשלים התחברות וסנכרון לפני שינוי מצבת';
        return render(state.app);
      }
      if (action === 'unapprove') {
        const cls = state.cls;
        return perform(() => saveSignoff(cls, {
          status: 'pending', snapshotId: m.audit.snapshotId, expectedRev: m.audit.rev
        }));
      }
      if (action === 'undo') {
        const cls = state.cls;
        return perform(() => saveSignoff(cls, {
          snapshotId: m.audit.snapshotId, expectedRev: m.audit.rev,
          decision: { studentId: el.dataset.tz, action: null }
        }));
      }
      if (action === 'undo-pending') {
        const cls = state.cls, id = el.dataset.pendingId;
        return perform(() => saveSignoff(cls, {
          snapshotId: m.audit.snapshotId, expectedRev: m.audit.rev, removePendingStudentId: id
        }));
      }
      if (action === 'undo-incoming') {
        const cls = el.dataset.source, studentId = el.dataset.tz, targetClass = state.cls;
        const decision = m.openDecisions[cls]?.[studentId];
        if (decision?.action !== 'transfer' || decision.targetClass !== targetClass) {
          state.error = 'השיוך השתנה או בוטל. יש לבדוק את הכיתה מחדש';
          return render(state.app);
        }
        return perform(() => saveSignoff(cls, {
          snapshotId: m.audit.snapshotId, expectedRev: m.audit.rev, expectedTransferTarget: targetClass,
          decision: { studentId, action: null }
        }));
      }
    });
    root.addEventListener('submit', event => {
      if (event.target.id !== 'ha-wizard-form') return;
      event.preventDefault();
      const m = model();
      if (!canWrite(m)) {
        state.error = 'יש להשלים התחברות וסנכרון לפני שינוי מצבת';
        return render(state.app);
      }
      const d = state.wizardDraft, cls = m.classes.includes(d.cls) ? d.cls : (m.classes[0] || '');
      const snapshotId = m.audit.snapshotId, expectedRev = m.audit.rev;
      if (state.wizardMode === 'approve') {
        return perform(async () => {
          await saveSignoff(cls, {
            status: 'approved', snapshotId, expectedRev,
            expectedDecisionRev: m.audit.signoffs[cls]?.decisionRev || 0,
            approvedName: CloudSync._firebase?.auth?.currentUser?.displayName || CloudSync.identity().email
          });
          state.cls = cls; state.wizard = false;
        });
      }
      if (state.wizardMode === 'pending') {
        const name = String(d.name || '').trim(), tz = Util.normId(d.pendingTz || '');
        if (!name || (d.pendingTz && !tz)) {
          state.error = !name ? 'יש להזין שם מלא' : 'ת״ז אינה תקינה';
          return render(state.app);
        }
        return perform(async () => {
          const student = {
            id: Util.uid('pending'), name, tz, note: String(d.note || '').trim(),
            reportedBy: CloudSync.identity().email, addedByName: CloudSync.currentUserDisplayName(), reportedAt: Date.now()
          };
          await saveSignoff(cls, { snapshotId, expectedRev, pendingStudent: student });
          state.cls = cls; state.wizard = false;
        });
      }
      const validStudent = m.rows.some(r => r.homeroom === cls && r.tz === d.tz);
      if (!validStudent || (d.action === 'transfer' && !m.classes.some(c => c === d.targetClass && c !== cls))) {
        state.error = !validStudent ? 'יש לבחור חניך מהכיתה' : 'יש לבחור כיתת יעד';
        return render(state.app);
      }
      return perform(async () => {
        await saveSignoff(cls, {
          snapshotId, expectedRev,
          decision: { studentId: d.tz, action: d.action, targetClass: d.action === 'transfer' ? d.targetClass : '',
            note: String(d.note || '').trim() }
        });
        state.cls = cls; state.wizard = false;
      });
    });
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && (state.wizard || state.resetModalGrade)) {
        state.wizard = false; state.resetModalGrade = ''; render(state.app);
      }
    });
  }
  function render(app) {
    state.app = app;
    const root = document.getElementById('homeroom-audit-root');
    if (!root) return;
    if (!root.dataset.bound) { bind(root); root.dataset.bound = 'true'; }
    const prevList = root.querySelector('.hm-class-list');
    const preserveListScroll = prevList && root.dataset.lastGrade === state.grade ? prevList.scrollTop : 0;
    const m = model(), count = m.classes.filter(m.approved).length;
    if (typeof CloudSync !== 'undefined' && typeof CloudSync.ensureHomeroomPortal === 'function' &&
        m.audit.ready && m.audit.snapshotId && canWrite(m)) {
      CloudSync.ensureHomeroomPortal().catch(err => console.warn('Homeroom portal auto-publish', err));
    }
    const visibleClasses = state.grade === 'all' ? m.classes :
      m.classes.filter(cls => Util.parseClass('', cls).gradeKey === state.grade);
    if (!visibleClasses.includes(state.cls)) state.cls = visibleClasses[0] || m.classes[0] || '';
    const approved = m.approved(state.cls);
    const approvedIds = approved && Array.isArray(m.audit.signoffs[state.cls]?.approvedIds) ?
      new Set(m.audit.signoffs[state.cls].approvedIds) : null;
    const rosterChange = approved ? HomeroomAudit.rosterChange(state.cls, m.audit.signoffs[state.cls], m.rows) : null;
    const changed = rosterChange && (rosterChange.added || rosterChange.removed);
    const selected = m.rows.filter(row => row.homeroom === state.cls)
      .sort((a, b) => HomeroomAudit.name(a).localeCompare(HomeroomAudit.name(b), 'he'));
    const decisions = m.openDecisions[state.cls] || {};
    const pending = HomeroomAudit.pendingOpen(m.audit.signoffs[state.cls]?.pendingStudents || [], m.rows);
    const selectedCounts = classOpenCounts(m, state.cls);
    const byId = new Map(m.rows.map(row => [Util.normId(row.tz), row]));
    const incoming = Object.entries(m.openDecisions).flatMap(([source, decs]) =>
      Object.entries(decs).filter(([, dec]) => dec.action === 'transfer' && dec.targetClass === state.cls)
        .map(([id, dec]) => ({ id, source, decision: dec, row: byId.get(id) })));
    const disabled = canWrite(m) ? '' : 'disabled';
    const exportReady = m.audit.ready && CloudSync._ready && !CloudSync._engine.main.dirty &&
      m.audit.rev <= CloudSync._engine.main.rev && !state.busy;
    const canExport = exportReady && m.gaps.length > 0;
    const canRetryPrevious = exportReady && !m.gaps.length && state.shareError && state.spreadsheetId;
    const synced = m.audit.ready && !!m.audit.snapshotId && CloudSync.configured() && CloudSync._ready &&
      !CloudSync._engine.main.dirty && !CloudSync._batchActive && navigator.onLine !== false &&
      m.audit.rev <= CloudSync._engine.main.rev;
    const roster = Config.getRosterEntry(), uploadedAt = roster?.uploadedAt && new Date(roster.uploadedAt);
    const pulse = [!roster ? 'טרם נקלטה מצבת' : !synced ? 'המצבת ממתינה לסנכרון' :
      uploadedAt && !Number.isNaN(uploadedAt.getTime()) ? `מצבת עדכנית ל-${uploadedAt.toLocaleDateString('he-IL')}` : 'תאריך המצבת אינו זמין'];
    const closed = m.audit.reconciliation?.closed;
    if (synced && Number.isSafeInteger(closed) && closed > 0)
      pulse.push(closed === 1 ? 'בסנכרון האחרון נסגרה בקשה אחת שבוצעה במשו״ב' :
        `בסנכרון האחרון נסגרו ${closed} בקשות שבוצעו במשו״ב`);
    if (synced) pulse.push(!m.gaps.length ? 'כל הבקשות טופלו' :
      m.gaps.length === 1 ? 'בקשה אחת פתוחה למזכירה' : `${m.gaps.length} בקשות פתוחות למזכירה`);
    const currentSheet = state.sheetSignature && state.sheetSignature === secretarySignature(m);
    const sentCurrent = state.sharedWithSecretary && currentSheet && state.sharedAddress === CloudSync._secretaryEmail;

    const statusNotice = state.error || m.audit.error ||
      (!CloudSync.configured() ? 'יש להתחבר עם Google כדי לטעון ולאשר מצבת' :
        !m.audit.ready ? 'טוען אישורי כיתות מהענן…' : !canWrite(m) ? state.busy ?
          (state.sharing ? 'מכין ושולח למזכירה…' : state.excelExporting ? 'מכין קובץ Excel…' : 'שומר בענן…') :
          'יש להשלים התחברות וסנכרון כדי לעדכן ולאשר' : '');

    root.innerHTML = `
      <header class="hm-topbar">
        <div class="ha-progress">
          <strong><span>${count}</span> מתוך <span>${m.classes.length}</span> כיתות מאושרות</strong>
          <progress max="${m.classes.length || 1}" value="${count}" aria-label="התקדמות אישור כיתות אם"></progress>
          ${m.gaps.length ? `<button type="button" class="hm-gap-pill" data-ha-action="report" aria-pressed="${state.report}">${m.gaps.length === 1 ? 'עדכון אחד למזכירה' : `${m.gaps.length} עדכונים למזכירה`}</button>` :
            `<button type="button" class="hm-gap-pill hm-gap-clear" data-ha-action="report" aria-pressed="${state.report}">אין פערים פתוחים</button>`}
        </div>
        <div class="hm-top-actions">
          <button type="button" class="ha-btn ${m.gaps.length ? 'ha-btn-primary' : 'ha-btn-secondary'} ha-secretary-share" data-ha-action="send-secretary" aria-live="polite"
            ${(!canExport && !canRetryPrevious) || sentCurrent ? 'disabled' : ''}>${state.sharing ? 'מכין ושולח למזכירה...' : sentCurrent ? 'נשלח למזכירה ✓' : canRetryPrevious ? 'נסה לשתף שוב' : 'שלח עדכון למזכירה'}</button>
          <div class="sd-share-pill" role="group" aria-label="שיתוף קישור למחנכים">
            <button type="button" data-ha-action="copy-portal" title="העתקת קישור לאישור כיתות אם"><span aria-hidden="true">🔗</span> קישור לצוות</button>
            <span class="sd-share-pill-sep" aria-hidden="true"></span>
            <button type="button" data-ha-action="qr-portal" title="קוד QR לשיתוף בוואטסאפ"><span aria-hidden="true">⊞</span> QR</button>
          </div>
          <button type="button" class="ha-btn hm-quiet-btn" data-ha-action="wizard-open" ${disabled}>+ דיווח ידני</button>
          ${state.grade !== 'all' ? `<button type="button" class="ha-btn hm-quiet-btn hm-reset-round-btn" data-ha-action="reset-round-open" ${disabled}>סבב אישורים חדש לשכבה ${E(Util.gl(state.grade))}</button>` : ''}
        </div>
      </header>
      <p class="ha-sync-pulse">${E(pulse.join(' · '))}</p>
      ${state.missingNoteItems.length ? `<p class="ha-stale-note" role="status">${E(formatMissingNote(state.missingNoteItems))}</p>` : ''}
      ${statusNotice || state.shareError ? `<div class="ha-notice" role="status" aria-live="polite">${E(statusNotice || state.shareError)}
        ${m.audit.error && CloudSync.configured() ? '<button type="button" class="ha-btn ha-btn-secondary" data-ha-action="refresh">נסה שוב</button>' : ''}
        ${state.sheetUrl ? `<a class="ha-btn ha-btn-secondary" href="${E(state.sheetUrl)}" target="_blank" rel="noopener noreferrer">פתח גיליון</a>` : ''}
      </div>` : ''}
      <nav class="hm-grade-bar" aria-label="סינון לפי שכבה">
        <button type="button" class="hm-pill" data-ha-action="grade" data-grade="all" aria-pressed="${state.grade === 'all'}">הכל</button>
        ${Util.GRADE_KEYS.map(g => `<button type="button" class="hm-pill" data-ha-action="grade" data-grade="${E(g)}" aria-pressed="${state.grade === g}">${E(Util.gl(g))}</button>`).join('')}
      </nav>
      <div class="hm-workspace">
        <aside class="hm-class-list" aria-label="כיתות אם">
          ${visibleClasses.map(cls => {
            const signoff = m.audit.signoffs[cls] || {}, isApproved = m.approved(cls);
            const clsIncoming = m.incomingCount(cls);
            const clsCounts = classOpenCounts(m, cls);
            const clsUpdates = clsCounts.total;
            const isResolved = isClassResolved(signoff, clsUpdates, clsIncoming);
            const clsCount = m.rows.filter(r => r.homeroom === cls).length;
            const change = isApproved ? HomeroomAudit.rosterChange(cls, signoff, m.rows) : null;
            const changeText = rosterChangeText(change);
            const displayName = Config.getHomeroomDisplayName(cls);
            const descriptive = Util.norm(displayName) !== Util.norm(label(cls));
            const resolvedTs = signoff.resolvedAt || signoff.updatedAt;
            const resolvedDate = resolvedTs ? new Date(resolvedTs).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
            const approvedShort = formatShortDate(signoff.approvedAt || signoff.lastApprovedAt);
            const approver = signoff.approvedName || signoff.approvedBy || '';
            const approvedLabel = ['מאושרת', approver, approvedShort].filter(Boolean).join(' • ');
            const statusPill = !clsUpdates && isApproved
              ? `<span class="hm-pill-status hm-st-approved">${E(approvedLabel)}</span>`
              : isResolved
                ? `<span class="hm-pill-status hm-st-resolved">כל הבקשות טופלו${resolvedDate ? ` • ${E(resolvedDate)}` : ''}</span>`
                : '';
            return `<div class="hm-class-card ${isApproved ? 'ha-approved' : 'ha-waiting'}${cls === state.cls ? ' is-selected' : ''}">
              <button type="button" class="hm-class-select" data-ha-action="class" data-cls="${E(cls)}" aria-pressed="${cls === state.cls}">
                <div class="hm-card-top"><strong class="hm-card-title">${E(label(cls))}${descriptive ? ` <span class="hm-card-sub">${E(displayName)}</span>` : ''}${openCountBadgeHtml(clsCounts)}</strong>
                  <span class="hm-card-count">${!isApproved && !clsUpdates ? '<span class="hm-dot-waiting" aria-hidden="true"></span> ' : ''}${clsCount} חניכים</span></div>
                ${statusPill}
                ${cardBadgesHtml(signoff, isApproved, clsIncoming)}
                ${changeText ? `<small class="ha-roster-change">${E(changeText)}</small>` : ''}
              </button>
            </div>`;
          }).join('') || '<p class="ha-muted">אין כיתות להצגה בשכבה זו.</p>'}
        </aside>
        <section class="ha-class-panel" aria-live="polite">
          ${state.report ? `
            <div class="ha-heading"><button type="button" class="nav-back" data-ha-action="report-back"><span class="ui-back-arrow" aria-hidden="true">→</span> חזרה לכיתה</button><h3>עדכונים פתוחים למזכירה (${m.gaps.length})</h3>
              <div class="ha-actions"><button type="button" class="ha-btn ha-btn-secondary" data-ha-action="excel" ${canExport ? '' : 'disabled'}>הורד לאקסל</button>
              ${state.sheetUrl ? `<a class="ha-btn ha-btn-secondary" href="${E(state.sheetUrl)}" target="_blank" rel="noopener noreferrer">פתח גיליון</a>` : ''}</div>
            </div>
            <div class="ha-table-wrap"><table><thead><tr>${headers.map(h => `<th>${E(h)}</th>`).join('')}</tr></thead>
              <tbody>${m.gaps.map(row => `<tr>${row.map(value => `<td>${E(value)}</td>`).join('')}</tr>`).join('') ||
                '<tr><td colspan="7">אין פערים פתוחים</td></tr>'}</tbody></table></div>
          ` : !state.cls ? '<p class="ha-muted">יש לקלוט ולסנכרן מצבת משו״ב כדי להתחיל במעקב כיתות האם.</p>' : `
            <header class="hm-detail-head">
              <div>
                <h3 class="hm-detail-title">${E(fullLabel(state.cls))}${openCountBadgeHtml(selectedCounts)}</h3>
                <p class="ha-muted">${E(detailSubtitleText(selected.length, m.audit.signoffs[state.cls], approved, m.incomingCount(state.cls), selectedCounts.total > 0, rosterChange, changed))}</p>
                ${cardBadgesHtml(m.audit.signoffs[state.cls], approved, m.incomingCount(state.cls))}
              </div>
              <div class="hm-detail-actions">
                ${selectedCounts.total > 0 ? `<button type="button" class="ha-btn hm-text-btn hm-send-class-btn" data-ha-action="send-secretary-class" data-cls="${E(state.cls)}" ${!exportReady ? 'disabled' : ''}>שלח כיתה למזכירה</button>` : ''}
                <button type="button" class="ha-btn hm-text-btn" data-ha-action="copy-names">העתק שמות</button>
                ${approved ? `<button type="button" class="ha-btn hm-text-btn hm-reopen-btn" data-ha-action="unapprove" ${disabled}>פתיחה מחדש לבדיקה</button>` : ''}
              </div>
            </header>
            <ul class="hm-truth-list">
              ${selected.map(row => {
                const dec = decisions[row.tz];
                return `<li class="hm-truth-row">
                  <span class="hm-student-name">${E(HomeroomAudit.name(row))}${newStudentBadge(row, approvedIds)}</span>
                  ${dec ? `<span class="hm-row-tag">${E(decisionPill(dec))}
                    <button type="button" class="hm-undo-mini" data-ha-action="undo" data-tz="${E(row.tz)}" aria-label="ביטול עדכון עבור ${E(HomeroomAudit.name(row))}" ${disabled}>×</button></span>` : ''}
                </li>`;
              }).join('') || '<li class="hm-truth-row ha-muted">אין חניכים רשומים בכיתה זו.</li>'}
            </ul>
            ${incoming.length || pending.length ? `<section class="hm-extras">
              <h4>מצטרפים וחניכים שדווחו כחסרים (${incoming.length + pending.length})</h4>
              <ul class="hm-truth-list">
                ${incoming.map(({ id, source, decision, row }) => `<li class="hm-truth-row">
                  <span class="hm-student-name">${E(row ? HomeroomAudit.name(row) : id)}</span>
                  <span class="hm-row-tag hm-row-tag-in">מצטרף מ־${E(fullLabel(source, ' — '))}
                    <button type="button" class="hm-undo-mini" data-ha-action="undo-incoming" data-source="${E(source)}" data-tz="${E(id)}" aria-label="ביטול שיוך" ${disabled}>×</button></span>
                </li>`).join('')}
                ${pending.map(student => `<li class="hm-truth-row">
                  <span class="hm-student-name">${E(student.name)}${student.note ? ` <small class="ha-muted">· ${E(student.note)}</small>` : ''}</span>
                  <span class="hm-row-tag hm-row-tag-add">ממתין להוספה
                    <button type="button" class="hm-undo-mini" data-ha-action="undo-pending" data-pending-id="${E(student.id)}" aria-label="הסרת ${E(student.name)}" ${disabled}>×</button></span>
                </li>`).join('')}
              </ul>
            </section>` : ''}
          `}
        </section>
      </div>
      ${wizardHtml(m)}
      ${resetModalHtml(m)}`;
    root.dataset.lastGrade = state.grade;
    const nextList = root.querySelector('.hm-class-list');
    if (nextList && preserveListScroll > 0) nextList.scrollTop = preserveListScroll;
    if (typeof App !== 'undefined' && typeof App.renderHomeroomsBadge === 'function') App.renderHomeroomsBadge();
  }
  window.addEventListener('sd:homeroom-audit', () => { if (state.app) render(state.app); });
  window.addEventListener('sd:secretary-email', () => { if (state.app) render(state.app); });
  window.addEventListener('sd:cloud-status', () => { if (state.app) render(state.app); });
  window.addEventListener('sd:config-changed', () => { if (state.app) render(state.app); });
  window.addEventListener('sd:roster-changed', () => { if (state.app) render(state.app); });
  window.addEventListener('sd:cloud-signedout', () => {
    state.savedSignoffs = {}; state.sheetUrl = ''; state.spreadsheetId = ''; state.sheetSummary = null;
    state.sheetSignature = ''; state.sheetClasses = []; state.missingNoteItems = []; state.sharedWithSecretary = false; state.sharedAddress = ''; state.shareError = '';
    state.error = ''; state.wizard = false; state.wizardDraft = {}; state.resetModalGrade = '';
    if (state.app) render(state.app);
  });
  window.HomeroomAuditView = { render, currentSignoffs, _test: { model, approvedBadgeHtml, detailSubtitleText, rosterResetDetail, isClassResolved } };
})();
