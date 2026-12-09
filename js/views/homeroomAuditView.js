(function () {
  'use strict';
  const E = Util.esc;
  const headers = ['סוג פער', 'שם מלא', 'ת״ז', 'כיתה במשו״ב', 'כיתה בפועל', 'הערה', 'דווח על ידי'];
  const state = { cls: '', renderedClass: '', truth: false, wasApproved: false, report: false, busy: false, truthExporting: false, excelExporting: false, sharing: false, sharedWithSecretary: false, sharedAddress: '', shareError: '', error: '', pendingOpen: false, pendingDraft: {}, rosterDraft: {}, savedSignoffs: {}, app: null, sheetUrl: '', spreadsheetId: '', sheetSummary: null, sheetSignature: '', truthSheetUrl: '', move: null, nextNameClass: '' };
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
    const signoffs = { ...CloudSync.homeroomAudit.signoffs };
    // Keep confirmed writes visible until the signoff listener catches up.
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
    const classes = [...new Set([...rows.map(row => row.homeroom),
      ...Object.keys(Config.data.ghostClasses || {}).filter(cls => !Config.data.ghostClasses[cls].dormant),
      ...Object.keys(audit.signoffs).filter(cls =>
        audit.signoffs[cls].status === 'approved' ||
        HomeroomAudit.pendingOpen(audit.signoffs[cls].pendingStudents || [], rows).length ||
        Object.keys(openDecisions[cls]).length)])]
      .filter(cls => Util.GRADE_KEYS.includes(Util.parseClass('', cls).gradeKey))
      .sort((a, b) => Util.ord(Util.parseClass('', a).gradeKey) - Util.ord(Util.parseClass('', b).gradeKey) ||
        Number(Util.parseClass('', a).num) - Number(Util.parseClass('', b).num));
    const approved = cls => audit.signoffs[cls]?.status === 'approved';
    return { audit, rows, classes, approved, openDecisions,
      gaps: HomeroomAudit.report(rows, audit.signoffs, CloudSync._teamNames) };
  }
  function canWrite(m) {
    return m.audit.ready && !!m.audit.snapshotId && CloudSync.configured() && CloudSync._ready &&
      !CloudSync._engine.main.dirty && !CloudSync._batchActive &&
      m.audit.rev <= CloudSync._engine.main.rev && navigator.onLine !== false && !state.busy;
  }
  const newStudentBadge = (row, approvedIds) => row && approvedIds && row.homeroom === state.cls &&
    !approvedIds.has(Util.normId(row.tz)) ? ' <span class="ha-new-student">חדש במצבת</span>' : '';
  function studentRow(row, m, approvedIds) {
    return `<tr><td>${E(HomeroomAudit.name(row))}${newStudentBadge(row, approvedIds)}</td><td><div class="ha-row-actions">
      <button type="button" class="ha-btn ha-move-trigger" data-ha-action="move-menu" data-tz="${E(row.tz)}" role="combobox"
        aria-label="עבר לכיתה אחרת — ${E(HomeroomAudit.name(row))}" aria-expanded="false" aria-haspopup="listbox" aria-controls="ha-move-listbox"
        ${canWrite(m) && m.classes.some(cls => cls !== row.homeroom) ? '' : 'disabled'}>עבר לכיתה אחרת <span aria-hidden="true">⌄</span></button>
      <button type="button" class="ha-btn ha-btn-secondary" data-ha-action="inquiry" data-tz="${E(row.tz)}" title="יישלח למזכירות להוצאה מהכיתה" ${canWrite(m) ? '' : 'disabled'}>לא אצלי</button>
      <button type="button" class="ha-btn ha-left-school" data-ha-action="left" data-tz="${E(row.tz)}" ${canWrite(m) ? '' : 'disabled'}>עזב בית ספר</button>
      </div></td></tr>`;
  }
  function closeMoveMenu() {
    const root = document.getElementById('homeroom-audit-root');
    root?.querySelector('#ha-move-listbox')?.setAttribute('hidden', '');
    root?.querySelectorAll('.ha-move-trigger').forEach(trigger => {
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-activedescendant');
    });
    state.move = null;
  }
  function moveTrigger(root, tz) {
    return [...root.querySelectorAll('.ha-move-trigger')].find(trigger => trigger.dataset.tz === tz);
  }
  function showMoveMenu(trigger, active = 0) {
    const m = model(), row = m.rows.find(student => student.tz === trigger.dataset.tz);
    if (!row || !canWrite(m)) return;
    const options = m.classes.filter(cls => cls !== row.homeroom);
    if (!options.length) return;
    closeMoveMenu();
    state.move = { tz: row.tz, options, active: active < 0 ? options.length - 1 : active };
    const menu = document.getElementById('ha-move-listbox');
    menu.innerHTML = options.map((cls, i) => `<div id="ha-move-option-${i}" role="option" aria-selected="${i === state.move.active}"
      data-ha-action="move-target" data-tz="${E(row.tz)}" data-class="${E(cls)}" title="${E(fullLabel(cls, ' — '))}">${E(fullLabel(cls, ' — '))}</div>`).join('');
    menu.hidden = false;
    const rect = trigger.getBoundingClientRect(), width = Math.min(340, window.innerWidth - 24);
    const below = window.innerHeight - rect.bottom - 12, above = rect.top - 12;
    const useBelow = below >= Math.min(240, options.length * 42) || below >= above;
    const height = Math.min(280, Math.max(60, useBelow ? below : above));
    menu.style.width = `${width}px`;
    menu.style.maxHeight = `${height}px`;
    menu.style.left = `${Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12))}px`;
    menu.style.top = useBelow ? `${rect.bottom + 6}px` : 'auto';
    menu.style.bottom = useBelow ? 'auto' : `${window.innerHeight - rect.top + 6}px`;
    trigger.setAttribute('aria-expanded', 'true');
    trigger.focus({ preventScroll: true });
    setMoveActive(state.move.active);
  }
  function setMoveActive(index) {
    if (!state.move) return;
    state.move.active = (index + state.move.options.length) % state.move.options.length;
    const root = document.getElementById('homeroom-audit-root');
    root.querySelectorAll('#ha-move-listbox [role="option"]').forEach((option, i) =>
      option.setAttribute('aria-selected', String(i === state.move.active)));
    const id = `ha-move-option-${state.move.active}`;
    moveTrigger(root, state.move.tz)?.setAttribute('aria-activedescendant', id);
    document.getElementById(id).scrollIntoView({ block: 'nearest' });
  }
  function selectMove(tz, cls) {
    const allowed = state.move?.tz === tz && state.move.options.includes(cls) && canWrite(model());
    closeMoveMenu();
    if (!allowed) {
      state.error = 'יש לבדוק את כיתת היעד ואת חיבור הענן מחדש';
      render(state.app);
      return;
    }
    return saveDecision(tz, 'transfer', cls);
  }
  function rosterCandidates(m) {
    const counts = new Map();
    m.rows.forEach(row => counts.set(row.tz, (counts.get(row.tz) || 0) + 1));
    return m.rows.filter(row => {
      const decision = m.openDecisions[row.homeroom]?.[row.tz];
      return m.classes.includes(row.homeroom) && Util.normId(row.tz) === row.tz &&
        /^[A-Z0-9]+$/.test(row.tz) && counts.get(row.tz) === 1 &&
        (row.homeroom !== state.cls || decision) &&
        !(decision?.action === 'transfer' && decision.targetClass === state.cls);
    });
  }
  function decisionHint(decision) {
    if (!decision) return '';
    if (decision.action === 'transfer') return `דווח: עבר ל${fullLabel(decision.targetClass, ' — ')}`;
    return decision.action === 'left_school' ? 'דווח: עזב בית ספר' : 'דווח: לא אצלי';
  }
  function updateRosterOptions(root, open = true) {
    const input = root.querySelector('#ha-roster-search'), list = root.querySelector('#ha-roster-list');
    if (!input || !list) return;
    const query = Util.norm(input.value).toLowerCase(), m = model();
    const rows = query ? rosterCandidates(m).filter(row =>
      Util.norm(`${HomeroomAudit.name(row)} ${row.tz}`).toLowerCase().includes(query)) : [];
    list.innerHTML = rows.map((row, i) => `<div id="ha-roster-option-${i}" role="option" aria-selected="false"
      data-ha-action="roster-option" data-tz="${E(row.tz)}">${E(HomeroomAudit.name(row))} · ${E(fullLabel(row.homeroom, ' — '))}${m.openDecisions[row.homeroom]?.[row.tz] ? ` · <span class="ha-muted">${E(decisionHint(m.openDecisions[row.homeroom][row.tz]))}</span>` : ''} · ${E(row.tz)}</div>`).join('');
    list.hidden = !open || !rows.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    input.removeAttribute('aria-activedescendant');
  }
  function selectRosterOption(root, id) {
    const row = rosterCandidates(model()).find(candidate => candidate.tz === id);
    if (!row) return;
    state.rosterDraft.id = id;
    state.rosterDraft.query = `${HomeroomAudit.name(row)} · ${fullLabel(row.homeroom, ' — ')} · ${row.tz}`;
    const input = root.querySelector('#ha-roster-search');
    input.value = state.rosterDraft.query;
    updateRosterOptions(root, false);
    input.focus();
  }
  function saveDecision(studentId, action, targetClass = '') {
    const m = model(), cls = state.cls;
    return perform(() => saveSignoff(cls, {
      snapshotId: m.audit.snapshotId, expectedRev: m.audit.rev, decision: { studentId, action, targetClass }
    }));
  }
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
  function secretaryReport(m) {
    const sheets = [];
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
    let missing = 0;
    m.classes.forEach(cls => {
      const decisions = m.openDecisions[cls] || {};
      const pending = HomeroomAudit.pendingOpen(m.audit.signoffs[cls]?.pendingStudents || [], m.rows);
      if (!Object.keys(decisions).length && !pending.length) return;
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
        missing++;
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
    return { sheets, missing };
  }
  function secretarySignature(m) {
    return JSON.stringify({ rows: m.rows, classes: m.classes, decisions: m.openDecisions,
      pending: m.classes.map(cls => HomeroomAudit.pendingOpen(m.audit.signoffs[cls]?.pendingStudents || [], m.rows)) });
  }
  function rosterChangeText(change) {
    if (!change || (!change.added && !change.removed)) return '';
    if (change.added && change.removed)
      return `שינוי ממשו״ב: נוספו ${change.added}, ירדו ${change.removed} — לבדיקתך`;
    if (change.added)
      return `${change.added === 1 ? 'נוסף תלמיד' : `נוספו ${change.added} תלמידים`} ממשו״ב — לבדיקתך`;
    return `${change.removed === 1 ? 'ירד תלמיד' : `ירדו ${change.removed} תלמידים`} ממשו״ב — לבדיקתך`;
  }
  function warnMissing(missing) {
    if (missing) state.app.toast(`${missing} החלטות פתוחות מתייחסות לחניכים שאינם בכיתת המקור במצבת; יש לבדוק את השורות.`, 'warn');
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
  function bind(root) {
    root.addEventListener('input', event => {
      const field = event.target.dataset.haField;
      if (field) {
        const draft = event.target.closest('#ha-pending-form') ? state.pendingDraft : state.rosterDraft;
        draft[field] = event.target.value;
        if (field === 'query') {
          draft.id = '';
          updateRosterOptions(root);
        }
      }
    });
    root.addEventListener('change', event => {
      if (event.target.id === 'ha-pending-class') state.pendingDraft.cls = event.target.value;
    });
    root.addEventListener('keydown', event => {
      if (event.target.id === 'ha-roster-search') {
        const list = root.querySelector('#ha-roster-list');
        if (event.key === 'Escape') { updateRosterOptions(root, false); return; }
        if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
        if (list.hidden && event.key !== 'Enter') updateRosterOptions(root);
        const options = [...list.querySelectorAll('[role="option"]')];
        if (list.hidden || !options.length) return;
        const active = options.findIndex(option => option.getAttribute('aria-selected') === 'true');
        if (event.key === 'Enter' && active < 0) return;
        event.preventDefault();
        if (event.key === 'Enter') return selectRosterOption(root, options[active].dataset.tz);
        const next = active < 0 ? (event.key === 'ArrowUp' ? options.length - 1 : 0) :
          (active + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
        options.forEach((option, i) => option.setAttribute('aria-selected', String(i === next)));
        event.target.setAttribute('aria-activedescendant', options[next].id);
        options[next].scrollIntoView?.({ block: 'nearest' });
        return;
      }
      const trigger = event.target.closest('.ha-move-trigger');
      if (!trigger || trigger.disabled) return;
      const open = state.move?.tz === trigger.dataset.tz;
      if (event.key === 'Tab') { closeMoveMenu(); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Escape') return closeMoveMenu();
      if (!open) return showMoveMenu(trigger, event.key === 'ArrowUp' || event.key === 'End' ? -1 : 0);
      if (event.key === 'Enter' || event.key === ' ')
        return selectMove(state.move.tz, state.move.options[state.move.active]);
      setMoveActive(event.key === 'Home' ? 0 : event.key === 'End' ? state.move.options.length - 1 :
        state.move.active + (event.key === 'ArrowUp' ? -1 : 1));
    });
    root.addEventListener('click', event => {
      const el = event.target.closest('[data-ha-action]');
      if (!el || el.disabled) return;
      const action = el.dataset.haAction, m = model();
      if (action === 'roster-option') return selectRosterOption(root, el.dataset.tz);
      if (action === 'move-target') return selectMove(el.dataset.tz, el.dataset.class);
      if (action === 'move-menu') {
        if (state.move?.tz === el.dataset.tz) return closeMoveMenu();
        return showMoveMenu(el);
      }
      if (action === 'class') { state.cls = el.dataset.cls; state.rosterDraft = {}; state.report = false; state.error = ''; return render(state.app); }
      if (action === 'report' || action === 'report-back') {
        state.report = action === 'report' ? !state.report : false;
        root.querySelector('.ha-class-panel').scrollTop = 0;
        render(state.app);
        root.querySelector('[data-ha-action="report"]')?.focus({ preventScroll: true });
        return;
      }
      if (action === 'pending-toggle') {
        state.pendingOpen = !state.pendingOpen;
        if (state.pendingOpen && !state.pendingDraft.name && !state.pendingDraft.tz && !state.pendingDraft.note)
          state.pendingDraft.cls = state.cls;
        return render(state.app);
      }
      if (action === 'truth' || action === 'work') {
        state.truth = action === 'truth';
        render(state.app);
        root.querySelector(`[data-ha-action="${action}"]`)?.focus({ preventScroll: true });
        return;
      }
      if (action === 'excel') {
        state.excelExporting = true;
        return perform(async () => {
          const { sheets, missing } = secretaryReport(m);
          await downloadExcel(sheets);
          warnMissing(missing);
        }, false).finally(() => { state.excelExporting = false; });
      }
      if (action === 'refresh') {
        CloudSync._stopHomeroomAudit();
        CloudSync._watchHomeroomAudit(CloudSync._authGeneration);
        return;
      }
      if (action === 'send-secretary') {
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
        const retryPrevious = !m.gaps.length && state.shareError && state.spreadsheetId;
        state.shareError = ''; state.sharing = true;
        return perform(async () => {
          try {
            const signature = secretarySignature(m);
            if (!retryPrevious && (!state.spreadsheetId || state.sharedWithSecretary || state.sheetSignature !== signature)) {
              const { sheets, missing } = secretaryReport(m);
              const result = await CloudSync.exportHomeroomAuditToSheet(sheets);
              if (!sameSession()) throw new Error('החשבון השתנה במהלך יצירת הגיליון; יש לנסות שוב');
              state.sheetUrl = result.url; state.spreadsheetId = result.spreadsheetId;
              state.sheetSignature = signature; state.sharedWithSecretary = false;
              state.sheetSummary = { classes: sheets.length,
                requests: sheets.reduce((count, sheet) => count + sheet.rows.slice(3).filter(row => row[7]).length, 0) };
              warnMissing(missing);
            }
            const { classes, requests } = state.sheetSummary;
            const classText = classes === 1 ? 'כיתה אחת' : `${classes} כיתות`;
            const gapText = requests === 1 ? 'ובקשה אחת' : `ו-${requests} בקשות`;
            const message = `שלום, מצורף דוח עדכון כיתות אם (${new Date().toLocaleDateString('he-IL')}) הכולל ${classText} ${gapText}. תודה!`;
            try {
              await CloudSync.shareSpreadsheetWithSecretary(state.spreadsheetId, email, message);
              if (sameSession()) { state.sharedWithSecretary = true; state.sharedAddress = email; }
            } catch (error) {
              console.error('Homeroom secretary sharing', error);
              if (sameSession())
                state.shareError = 'הגיליון נוצר, אך לא הצלחנו לשתף אותו אוטומטית. אפשר לפתוח אותו ולשתף ידנית, או לנסות שוב.';
            }
          } finally { state.sharing = false; }
        }, false);
      }
      if (action === 'truth-sheets') {
        if (state.busy) return;
        state.busy = true; state.truthExporting = true; state.error = ''; state.truthSheetUrl = '';
        render(state.app);
        (async () => {
          try {
            const groups = HomeroomAudit.trueRoster(m.rows, m.audit.signoffs);
            state.truthSheetUrl = await CloudSync.exportTrueRosterToSheet(groups);
          } catch (error) {
            if (error.code !== 'popup_closed') {
              console.error('True roster export', error);
              state.error = error.message || 'יצירת הגיליון נכשלה';
              state.app.toast(state.error, 'error');
            }
          } finally {
            state.busy = false; state.truthExporting = false; render(state.app);
          }
        })();
        return;
      }
      if (!canWrite(m)) {
        state.error = 'יש להשלים התחברות וסנכרון לפני שינוי מצבת';
        return render(state.app);
      }
      if (action === 'approve') {
        const cls = state.cls, snapshotId = m.audit.snapshotId;
        return perform(() => CloudSync.saveHomeroomSignoff(cls, {
          status: 'approved', snapshotId, expectedRev: m.audit.rev,
          expectedDecisionRev: m.audit.signoffs[cls]?.decisionRev || 0,
          approvedName: CloudSync._firebase.auth.currentUser?.displayName || CloudSync.identity().email
        }));
      }
      if (action === 'unapprove') {
        const cls = state.cls;
        return perform(() => CloudSync.saveHomeroomSignoff(cls, {
          status: 'pending', snapshotId: m.audit.snapshotId, expectedRev: m.audit.rev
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
      const decisions = { inquiry: 'unassigned_inquiry', left: 'left_school', undo: null };
      if (Object.prototype.hasOwnProperty.call(decisions, action))
        return saveDecision(el.dataset.tz, decisions[action]);
    });
    root.addEventListener('submit', event => {
      if (!['ha-pending-form', 'ha-roster-form'].includes(event.target.id)) return;
      event.preventDefault();
      const m = model();
      if (!canWrite(m)) {
        state.error = 'יש להשלים התחברות וסנכרון לפני שינוי מצבת';
        return render(state.app);
      }
      const snapshotId = m.audit.snapshotId, expectedRev = m.audit.rev;
      if (event.target.id === 'ha-roster-form') {
        const row = rosterCandidates(m).find(candidate => candidate.tz === state.rosterDraft.id);
        if (!row) {
          state.error = 'יש לבחור חניך מתוך המצבת';
          return render(state.app);
        }
        const targetClass = state.cls, note = String(state.rosterDraft.note || '').trim();
        return perform(async () => {
          await saveSignoff(row.homeroom, { snapshotId, expectedRev,
            decision: row.homeroom === targetClass ? { studentId: row.tz, action: null } :
              { studentId: row.tz, action: 'transfer', targetClass, note } });
          state.rosterDraft = {};
        });
      }
      const draft = state.pendingDraft, cls = draft.cls, name = String(draft.name || '').trim();
      const tz = Util.normId(draft.tz || '');
      if (!m.classes.includes(cls) || !name || (draft.tz && !tz)) {
        state.error = !m.classes.includes(cls) ? 'יש לבחור כיתה בפועל' : !name ? 'יש להזין שם מלא' : 'ת״ז אינה תקינה';
        return render(state.app);
      }
      perform(async () => {
        const student = {
          id: Util.uid('pending'), name, tz, note: String(draft.note || '').trim(),
          reportedBy: CloudSync.identity().email, addedByName: CloudSync.currentUserDisplayName(), reportedAt: Date.now()
        };
        await saveSignoff(cls, { snapshotId, expectedRev, pendingStudent: student });
        state.pendingDraft = { cls };
        state.nextNameClass = cls;
      });
    });
    document.addEventListener('pointerdown', event => {
      if (state.move && !event.target.closest('.ha-move-trigger, #ha-move-listbox')) closeMoveMenu();
      if (!event.target.closest('#ha-roster-form')) updateRosterOptions(root, false);
    });
    document.addEventListener('focusin', event => {
      if (state.move && !event.target.closest('.ha-move-trigger, #ha-move-listbox')) closeMoveMenu();
      if (!event.target.closest('#ha-roster-form')) updateRosterOptions(root, false);
    });
    document.addEventListener('scroll', event => {
      if (state.move && !(event.target.closest && event.target.closest('#ha-move-listbox'))) closeMoveMenu();
    }, true);
    window.addEventListener('resize', closeMoveMenu);
  }
  function render(app) {
    state.app = app;
    const root = document.getElementById('homeroom-audit-root');
    if (!root || app.state.groupsViewMode !== 'audit') return;
    if (!root.dataset.bound) { bind(root); root.dataset.bound = 'true'; }
    const m = model(), count = m.classes.filter(m.approved).length;
    if (!m.classes.includes(state.cls)) state.cls = m.classes[0] || '';
    const classChanged = state.renderedClass !== state.cls;
    const approved = m.approved(state.cls);
    const approvedIds = approved && Array.isArray(m.audit.signoffs[state.cls]?.approvedIds) ?
      new Set(m.audit.signoffs[state.cls].approvedIds) : null;
    const rosterChange = approved ? HomeroomAudit.rosterChange(state.cls, m.audit.signoffs[state.cls], m.rows) : null;
    const changed = rosterChange && (rosterChange.added || rosterChange.removed);
    if (classChanged || (approved && !state.wasApproved)) state.truth = approved;
    state.wasApproved = approved;
    state.renderedClass = state.cls;
    const scroll = classChanged ? 0 : root.querySelector('.ha-class-panel')?.scrollTop || 0;
    const stripScroll = root.querySelector('.ha-class-strip')?.scrollLeft || 0;
    const exceptionsOpen = !classChanged && (root.querySelector('#ha-exceptions')?.open || false);
    const selected = m.rows.filter(row => row.homeroom === state.cls);
    const decisions = m.openDecisions[state.cls] || {};
    const active = selected.filter(row => !decisions[row.tz]);
    const exceptions = Object.entries(decisions).map(([id, decision]) => ({
      ...(m.rows.find(row => row.tz === id) || { tz: id, name: 'חניך שאינו במצבת הנוכחית' }), decision
    }));
    const pending = HomeroomAudit.pendingOpen(m.audit.signoffs[state.cls]?.pendingStudents || [], m.rows);
    const byId = new Map(m.rows.map(row => [Util.normId(row.tz), row]));
    const incoming = Object.entries(m.openDecisions).flatMap(([source, decisions]) =>
      Object.entries(decisions).filter(([, decision]) => decision.action === 'transfer' && decision.targetClass === state.cls)
        .map(([id, decision]) => ({ id, source, decision, row: byId.get(id) })));
    const arrivals = [
      ...incoming.map(({ id, source, decision, row }) => ({
        name: row ? HomeroomAudit.name(row) : id, origin: `עובר מ־${Config.getHomeroomDisplayName(source)}`,
        note: decision.note, reporter: HomeroomAudit.reporterName(decision.updatedBy, decision.updatedByName, CloudSync._teamNames || {}),
        action: 'undo-incoming', id, source
      })),
      ...pending.map(student => ({
        name: student.name, origin: 'טרם נקלט במשו״ב', note: student.note,
        reporter: HomeroomAudit.reporterName(student.reportedBy || student.addedBy || m.audit.signoffs[state.cls]?.updatedBy,
          student.addedByName || student.reportedByName, CloudSync._teamNames || {}),
        action: 'undo-pending', id: student.id
      }))
    ];
    const decisionCount = exceptions.length + pending.length;
    const truthRows = [
      ...active.map(row => ({ name: HomeroomAudit.name(row), student: row, status: 'מאושר בכיתה', matched: true })),
      ...exceptions.map(row => ({ name: HomeroomAudit.name(row), student: row,
        status: row.decision.action === 'transfer' ? `עבר לכיתה ${fullLabel(row.decision.targetClass, ' — ')}` :
          row.decision.action === 'left_school' ? 'עזב בית ספר' : 'לא אצלי — טעון בירור', matched: false })),
      ...pending.map(student => ({ name: student.name, status: 'חניך חסר', matched: false }))
    ];
    const draft = state.rosterDraft, pendingDraft = state.pendingDraft;
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    const focusField = focused?.dataset.haField;
    const focusForm = focused?.closest('form')?.id;
    const focusMoveTz = focused?.classList.contains('ha-move-trigger') ? focused.dataset.tz : '';
    const selection = focusField ? [focused.selectionStart, focused.selectionEnd] : null;
    closeMoveMenu();
    const disabled = canWrite(m) ? '' : 'disabled';
    const exportReady = m.audit.ready && CloudSync._ready && !CloudSync._engine.main.dirty &&
      m.audit.rev <= CloudSync._engine.main.rev && !state.busy;
    const canExport = exportReady && m.gaps.length > 0;
    const canRetryPrevious = exportReady && !m.gaps.length && state.shareError && state.spreadsheetId;
    const canExportTruth = m.audit.ready && !!m.audit.snapshotId && CloudSync.configured() && CloudSync._ready &&
      !CloudSync._engine.main.dirty && !CloudSync._batchActive && m.audit.rev <= CloudSync._engine.main.rev &&
      navigator.onLine !== false && !state.busy;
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
      m.gaps.length === 1 ? 'בקשה אחת עדיין ממתינה' : `${m.gaps.length} בקשות עדיין ממתינות`);
    const currentSheet = state.sheetSignature && state.sheetSignature === secretarySignature(m);
    const sentCurrent = state.sharedWithSecretary && currentSheet && state.sharedAddress === CloudSync._secretaryEmail;
    root.innerHTML = `<div class="ha-progress"><strong>אושרו <span>${count}</span> מתוך <span>${m.classes.length}</span> כיתות אם</strong>
      <progress max="${m.classes.length || 1}" value="${count}" aria-label="התקדמות אישור כיתות אם"></progress>
      <button type="button" class="ha-btn ha-btn-secondary ha-report-toggle" data-ha-action="report" aria-pressed="${state.report}">עדכונים למזכירות (${m.gaps.length})</button></div>
      <p class="ha-sync-pulse">${E(pulse.join(' · '))}</p>
      <div class="ha-class-strip" aria-label="כיתות אם">${m.classes.map(cls => {
        const signoff = m.audit.signoffs[cls] || {}, approved = m.approved(cls);
        const change = approved ? HomeroomAudit.rosterChange(cls, signoff, m.rows) : null;
        const changeText = rosterChangeText(change);
        const text = approved ? `${signoff.approvedName || signoff.approvedBy || ''} · ${new Date(signoff.approvedAt).toLocaleDateString('he-IL')}` : 'ממתין לאישור';
        const displayName = Config.getHomeroomDisplayName(cls);
        const descriptive = Util.norm(displayName) !== Util.norm(label(cls));
        return `<button type="button" class="ha-class ${approved ? 'ha-approved' : 'ha-waiting'}" data-ha-action="class" data-cls="${E(cls)}" aria-pressed="${cls === state.cls}" title="${E(`${fullLabel(cls)} — ${text}${changeText ? ` · ${changeText}` : ''}`)}">
          <strong>${E(label(cls))}</strong><span class="ha-class-name">${descriptive ? E(displayName) : '&nbsp;'}</span><small>${E(text)}</small>${changeText ? `<small class="ha-roster-change">${E(changeText)}</small>` : ''}</button>`;
      }).join('')}</div>
      <div class="ha-notice" role="status" aria-live="polite">${E(state.error || m.audit.error ||
        (!CloudSync.configured() ? 'יש להתחבר עם Google כדי לטעון ולאשר מצבת' :
          !m.audit.ready ? 'טוען אישורי כיתות מהענן…' : !canWrite(m) ? state.busy ? state.sharing ? 'מכין ושולח למזכירה…' : state.truthExporting ? 'מכין גיליון…' : state.excelExporting ? 'מכין קובץ Excel…' : 'שומר בענן…' : 'יש להשלים התחברות וסנכרון כדי לערוך ולאשר' : ''))}
        ${m.audit.error && CloudSync.configured() ? '<button type="button" class="ha-btn ha-btn-secondary" data-ha-action="refresh">נסה שוב</button>' : ''}</div>
      <div class="ha-class-panel">${state.report ? `<div class="ha-heading"><button type="button" class="nav-back" data-ha-action="report-back">→ חזרה לכיתה</button><h3>עדכונים למזכירות — לעדכון בשחף</h3></div>
        <p class="ha-muted">פערים פתוחים מול מצבת המשו״ב האחרונה הממתינים לעדכון בשחף.</p>
        <div class="ha-actions"><button type="button" class="ha-btn ha-btn-primary ha-secretary-share" data-ha-action="send-secretary" aria-live="polite"
          title="בפעם הראשונה גוגל יבקש אישור ליצור ולשתף את הגיליון מהחשבון שלך" ${(!canExport && !canRetryPrevious) || sentCurrent ? 'disabled' : ''}>${state.sharing ? 'מכין ושולח למזכירה...' : sentCurrent ? 'נשלח למזכירה ✓' : canRetryPrevious ? 'נסה לשתף את הגיליון הקודם' : state.shareError && currentSheet ? 'נסה שוב' : 'שלח עדכון למזכירה'}</button>
        <button type="button" class="ha-btn ha-btn-secondary" data-ha-action="excel" ${canExport ? '' : 'disabled'}>הורד לאקסל</button>
        ${state.sheetUrl ? `<a class="ha-btn ha-btn-secondary" href="${E(state.sheetUrl)}" target="_blank" rel="noopener noreferrer">פתח גיליון</a>${currentSheet ? '' : '<span class="ha-muted">גיליון מעדכון קודם</span>'}` : ''}</div>
        ${state.shareError ? `<p class="ha-share-error" role="status">${E(state.shareError)}</p>` : ''}
        <div class="ha-table-wrap"><table><thead><tr>${headers.map(h => `<th>${E(h)}</th>`).join('')}</tr></thead>
        <tbody>${m.gaps.map(row => `<tr>${row.map(value => `<td>${E(value)}</td>`).join('')}</tr>`).join('') ||
          '<tr><td colspan="7">אין פערים פתוחים</td></tr>'}</tbody></table></div>` :
        !state.cls ? '<p>יש לקלוט ולסנכרן מצבת משו״ב כדי להתחיל באישור כיתות.</p>' : `
        <div class="ha-heading"><h3 title="${E(fullLabel(state.cls))}">מצבת ${E(fullLabel(state.cls))}</h3>
        <span>${approved ? `הכיתה מאושרת${rosterChange && !changed ? ' · תואם למצבת' : ''}` : 'הכיתה ממתינה לאישור'}</span></div>
        <nav class="ha-subnav" aria-label="תצוגת מצבת הכיתה">
          <button type="button" class="ha-btn" data-ha-action="truth" aria-pressed="${state.truth}">רשימת אמת</button>
          <button type="button" class="ha-btn" data-ha-action="work" aria-pressed="${!state.truth}">דיווח שינויים</button>
        </nav>
        ${arrivals.length ? `<section class="ha-arrivals" aria-labelledby="ha-arrivals-title">
          <h4 id="ha-arrivals-title">מצטרפים לכיתה זו (${arrivals.length})</h4>
          <ul>${arrivals.map(item => `<li><strong>${E(item.name)}</strong>
            <span class="ha-status">${E(item.origin)}</span>
            ${item.note ? `<span class="ha-muted">${E(item.note)}</span>` : ''}
            ${item.reporter ? `<span class="ha-muted">דווח על ידי ${E(item.reporter)}</span>` : ''}
            <button type="button" class="ha-btn ha-btn-secondary" data-ha-action="${item.action}"
              ${item.source ? `data-source="${E(item.source)}" data-tz="${E(item.id)}"` : `data-pending-id="${E(item.id)}"`} ${disabled}>בטל שיוך</button>
          </li>`).join('')}</ul>
        </section>` : ''}
        ${state.truth ? `<section aria-labelledby="ha-truth-title">
          <div class="ha-actions"><button type="button" class="ha-btn ha-btn-secondary" data-ha-action="truth-sheets" ${canExportTruth ? '' : 'disabled'}>${state.truthExporting ? 'מכין גיליון...' : 'ייצא לגוגל שיטס'}</button></div>
          ${state.truthSheetUrl ? `<div class="ha-export-success" role="status">הגיליון נוצר בהצלחה · <a href="${E(state.truthSheetUrl)}" target="_blank" rel="noopener noreferrer">פתח גיליון</a></div>` : ''}
          <h4 id="ha-truth-title" class="ha-truth-title">רשימת אמת — דיווח המחנך</h4>
          ${approved ? '' : '<p class="ha-muted">הרשימה טרם אושרה לכיתה זו.</p>'}
          <div class="ha-table-wrap"><table class="ha-truth-table"><thead><tr><th>שם מלא</th><th>דיווח המחנך</th><th>מול מצבת משו״ב</th></tr></thead>
            <tbody>${truthRows.map(row => `<tr><td>${E(row.name)}${newStudentBadge(row.student, approvedIds)}</td>
              <td>${E(row.status)}</td><td><span class="${row.matched ? 'ha-truth-matched' : 'ha-truth-waiting'}">${row.matched ? 'תואם למשו״ב' : 'טרם עודכן במשו״ב'}</span></td></tr>`).join('') ||
                '<tr><td colspan="3">אין חניכים או דיווחים בכיתה</td></tr>'}</tbody></table></div>
        </section>` : `
        <div class="ha-heading"><span>חניכים פעילים: ${active.length} • התקבלה החלטה: ${decisionCount}</span>
        ${approved && changed ? `<button type="button" class="ha-btn ha-btn-secondary" data-ha-action="approve" ${disabled}>רענן אישור מצבת</button>` : ''}
        <button type="button" class="ha-btn ${approved ? 'ha-btn-secondary ha-unapprove' : 'ha-btn-primary'}"
          data-ha-action="${approved ? 'unapprove' : 'approve'}" ${disabled}>${approved ? 'בטל אישור מצבת' : 'אישור מצבת הכיתה'}</button></div>
        <div class="ha-table-wrap"><table class="ha-roster-table"><thead><tr><th>שם מלא</th><th>פעולות מחנך</th></tr></thead>
        <tbody>${active.map(row => studentRow(row, m, approvedIds)).join('') || '<tr><td colspan="2">אין חניכים פעילים בכיתה</td></tr>'}</tbody></table></div>
        <section class="ha-add" aria-labelledby="ha-add-title"><h4 id="ha-add-title">חניך מהמצבת שיושב בכיתה זו</h4>
        <form id="ha-roster-form" class="ha-form">
          <label class="ha-roster-picker">חיפוש במצבת
            <input id="ha-roster-search" data-ha-field="query" value="${E(draft.query || '')}" placeholder="חיפוש לפי שם או ת״ז מתוך המצבת..."
              role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="ha-roster-list" autocomplete="off" ${disabled}>
            <div id="ha-roster-list" class="ha-roster-list" role="listbox" aria-label="חניכים מהמצבת" hidden></div>
          </label>
          <label>הערה קצרה (אופציונלית)<input data-ha-field="note" value="${E(draft.note || '')}" maxlength="200" ${disabled}></label>
          <button type="submit" class="ha-btn ha-btn-primary" ${disabled}>שייך לכיתה זו</button>
        </form></section>
        <details id="ha-exceptions" ${exceptionsOpen ? 'open' : ''}><summary>התקבלה החלטה (${decisionCount})</summary>
          <ul>${exceptions.map(row => `<li>${E(HomeroomAudit.name(row))}${newStudentBadge(row, approvedIds)}
          <span class="ha-status">${row.decision.action === 'transfer' ? `עבר לכיתה ${E(fullLabel(row.decision.targetClass, ' — '))}` :
            row.decision.action === 'left_school' ? 'עזב בית ספר' : 'לא אצלי — טעון בירור'}</span>
          <button type="button" class="ha-btn ha-btn-secondary" data-ha-action="undo" data-tz="${E(row.tz)}" ${disabled}>ביטול החלטה</button></li>`).join('')}</ul>
          ${pending.length ? `<ul class="ha-pending">${pending.map(student => `<li>${E(student.name)}
            <span class="ha-status">חניך חסר — טרם נקלט במשו״ב</span> ${E(student.note || '')}
            <button type="button" class="ha-btn ha-btn-secondary" data-ha-action="undo-pending" data-pending-id="${E(student.id)}" ${disabled}>ביטול החלטה</button></li>`).join('')}</ul>` : ''}
        </details>`}`}</div>
      <section class="ha-pending-entry">
        <button type="button" class="ha-btn ha-btn-secondary" data-ha-action="pending-toggle" aria-expanded="${state.pendingOpen}" aria-controls="ha-pending-area">+ חניך שאינו במצבת</button>
        <div id="ha-pending-area" ${state.pendingOpen ? '' : 'hidden'}>
          <h4>חניך חדש שטרם נקלט במשו״ב</h4>
          <form id="ha-pending-form" class="ha-form">
            <label>כיתה בפועל<select id="ha-pending-class" required ${disabled}>
              <option value="">בחירת כיתה</option>${m.classes.map(cls => `<option value="${E(cls)}" ${cls === pendingDraft.cls ? 'selected' : ''}>${E(fullLabel(cls, ' — '))}</option>`).join('')}
            </select></label>
            <label>שם מלא<input data-ha-field="name" value="${E(pendingDraft.name || '')}" maxlength="150" required ${disabled}></label>
            <label>ת״ז (אופציונלית)<input data-ha-field="tz" value="${E(pendingDraft.tz || '')}" maxlength="30" ${disabled}></label>
            <label>הערה קצרה<input data-ha-field="note" value="${E(pendingDraft.note || '')}" maxlength="200" ${disabled}></label>
            <button type="submit" class="ha-btn ha-btn-secondary" ${disabled}>הוסף חניך</button>
          </form>
        </div>
      </section>
      <div id="ha-move-listbox" class="ha-move-menu" role="listbox" aria-label="כיתת יעד" hidden></div>`;
    root.querySelector('.ha-class-panel').scrollTop = scroll;
    root.querySelector('.ha-class-strip').scrollLeft = stripScroll;
    if (state.nextNameClass && !state.busy) {
      if (state.pendingOpen && app.state.tab === 'groups') {
        const field = root.querySelector('#ha-pending-form [data-ha-field="name"]');
        if (field && !field.disabled) {
          state.nextNameClass = '';
          field.focus({ preventScroll: true });
        }
      } else state.nextNameClass = '';
    } else if (focusField && !state.busy) {
      const field = root.querySelector(`#${focusForm} [data-ha-field="${focusField}"]`);
      if (field && !field.disabled) { field.focus({ preventScroll: true }); field.setSelectionRange(...selection); }
    } else if (focusMoveTz && !state.busy) {
      const trigger = moveTrigger(root, focusMoveTz);
      if (trigger && !trigger.disabled) trigger.focus({ preventScroll: true });
    }
  }
  window.addEventListener('sd:homeroom-audit', () => { if (state.app) render(state.app); });
  window.addEventListener('sd:secretary-email', () => { if (state.app) render(state.app); });
  window.addEventListener('sd:cloud-status', () => { if (state.app) render(state.app); });
  window.addEventListener('sd:config-changed', () => { if (state.app) render(state.app); });
  window.addEventListener('sd:roster-changed', () => { if (state.app) render(state.app); });
  window.addEventListener('sd:cloud-signedout', () => {
    closeMoveMenu();
    state.pendingDraft = {}; state.rosterDraft = {}; state.pendingOpen = false; state.savedSignoffs = {}; state.nextNameClass = ''; state.sheetUrl = ''; state.spreadsheetId = ''; state.sheetSummary = null; state.sheetSignature = ''; state.sharedWithSecretary = false; state.sharedAddress = ''; state.shareError = ''; state.truthSheetUrl = ''; state.error = '';
    if (state.app) render(state.app);
  });
  window.HomeroomAuditView = { render, currentSignoffs };
})();
