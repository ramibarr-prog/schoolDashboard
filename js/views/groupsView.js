(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const setHtml = (id, html) => { const el = $(id); if (el) el.innerHTML = html; return el; };
  const treatedByApp = new WeakMap();
  const deferredOpenByApp = new WeakMap();
  const transfersByApp = new WeakMap();
  const duplicateSubjectsByApp = new WeakMap();
  const popoverStateByApp = new WeakMap();
  const DUPLICATE_SUBJECTS_KEY = 'schoolDashboard.duplicateSubjectExclusions.v1';
  const MAP_ICON_SVG = '<svg class="ga-map-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.5 7.5 3.5 12.5 5.5 17 3.5v11L12.5 16.5 7.5 14.5 3 16.5z"/><path d="M7.5 3.5v11M12.5 5.5v11"/></svg>';
  let duplicateMenuApp = null;

  const byTraineeName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he') || natural(a.tz, b.tz);

  function popoverState(app) {
    if (!popoverStateByApp.has(app)) {
      popoverStateByApp.set(app, { list: [], source: 'single', scope: 'anomalies', openTileKey: null, tableTzs: [], reviewTzs: [] });
    }
    return popoverStateByApp.get(app);
  }

  function reviewAnomalyTzs(app, am) {
    const byTz = new Map();
    ['missing', 'missing_major', 'duplicate', 'suspect'].forEach(c => {
      GroupsView.anomalyCategoryRows.call(app, am, c).forEach(r => {
        if (!byTz.has(r.tz)) byTz.set(r.tz, r.t);
      });
    });
    return [...byTz.values()].sort(byTraineeName).map(t => t.tz);
  }

  function bindAnomalyActionControls(container, transfers, scrollContainer) {
    if (!container) return;
    container.querySelectorAll('.ga-anomaly-actions').forEach(root => root.addEventListener('click', event => {
      if (!event.target.closest('button')) event.stopPropagation();
    }));
    container.querySelectorAll('.ga-transfer-select').forEach(select => {
      const root = select.closest('[data-anomaly-key]'), key = root.dataset.anomalyKey;
      const submit = root.querySelector('[data-act="anomalyTransfer"][data-action="add"], [data-act="anomalyTransfer"][data-action="swap"]');
      if (!submit) return;
      const sync = () => { submit.disabled = !transfers.ready || transfers.busy.has(key) || !select.value; };
      sync();
      select.addEventListener('change', sync);
    });
    container.querySelectorAll('.ga-major-picker').forEach(picker => {
      const root = picker.closest('[data-anomaly-key]'), key = root.dataset.anomalyKey;
      picker.querySelector('summary').addEventListener('click', () => {
        if (picker.open) transfers.majorOpen.delete(key); else transfers.majorOpen.add(key);
      });
      picker.addEventListener('change', event => {
        if (!event.target.matches('[data-major-group]')) return;
        const selected = new Set([...picker.querySelectorAll('[data-major-group]:checked')].map(input => input.dataset.majorGroup));
        transfers.majorSelections.set(key, selected);
        picker.querySelector('.ga-major-summary').textContent = selected.size ? `נבחרו ${selected.size} קבוצות` : 'בחירת קבוצות מגמה';
        const submit = root.querySelector('.ga-major-submit');
        submit.textContent = selected.size ? `שבץ (${selected.size})` : 'שבץ';
        submit.disabled = !transfers.ready || transfers.busy.has(key) || !selected.size;
      });
      picker.addEventListener('toggle', () => {
        if (!picker.isConnected) return;
        if (!picker.open) { transfers.majorOpen.delete(key); return; }
        transfers.majorOpen.add(key);
        if (!scrollContainer) return;
        const list = picker.querySelector('.ga-major-list'), area = scrollContainer.getBoundingClientRect();
        const bottom = list.getBoundingClientRect().bottom;
        if (bottom > area.bottom) scrollContainer.scrollTop += bottom - area.bottom;
      });
    });
  }

  function transferState(app) {
    const uid = typeof CloudSync === 'undefined' ? '' : CloudSync._firebase?.auth.currentUser?.uid || '';
    let st = transfersByApp.get(app);
    if (st?.uid === uid) return st;
    st?.unsubscribe?.();
    st = { uid, ready: false, error: '', busy: new Set(), heights: new Map(),
      majorSelections: new Map(), majorOpen: new Set(), unsubscribe: null };
    transfersByApp.set(app, st);
    if (uid) {
      const refresh = () => {
        app.dirty.add('groups');
        if (app.state.tab === 'groups') app.renderTab('groups');
      };
      const fail = error => {
        console.error('Anomaly transfer requests', error);
        st.ready = false; st.error = error.message || 'טעינת הבקשות נכשלה';
        refresh();
      };
      try {
        st.unsubscribe = GroupTransfers.watchOpenRequests(ready => {
          st.ready = ready; st.error = ''; refresh();
        }, fail);
      } catch (error) { fail(error); }
    }
    return st;
  }

  function majorChoices(row) {
    return [...Store.groups.values()].filter(group =>
      group.inFile && group.subject && GroupAnalyzer.isMajorGroup(group) && !GroupAnalyzer.coreOf(group.subject) &&
      (group.gradeKey || Util.parseClass('', group.targetClasses).gradeKey) === row.t.gradeKey)
      .sort((a, b) => natural(a.subject, b.subject) ||
        natural(GroupTransfers.extractGroupNumber(a) || a.groupId, GroupTransfers.extractGroupNumber(b) || b.groupId));
  }

  function openAnomalyRequest(row, majors) {
    const studentSid = GroupTransfers.sid(row.tz);
    if (row.kind === 'nomajor') {
      for (const group of (majors || majorChoices(row))) {
        const match = GroupTransfers.findOpenRequestFor(studentSid, group.subject, group.groupId, 'add');
        if (match) return match;
      }
      return null;
    }
    const ids = row.sourceGroupId ? [row.sourceGroupId] : row.groups.map(group => group.groupId);
    if (ids.length) {
      for (const id of ids) {
        const match = GroupTransfers.findOpenRequestFor(studentSid, row.subject, id);
        if (match) return match;
      }
      return null;
    }
    return GroupTransfers.findOpenRequestFor(studentSid, row.subject);
  }

  function openRequestBadgeText(req) {
    if (req?.sheetSyncStatus === 'synced') return 'בגיליון לטיפול';
    if (req?.sheetSyncStatus === 'pending') return 'בדרך לגיליון…';
    return 'נשלח למזכירה';
  }

  function anomalyActions(row, st, majors) {
    const key = GroupAnalyzer.anomalyKey(row);
    const button = (action, label, from = '', to = '', title = '', extraDisabled = false) =>
      `<button type="button" class="ga-transfer-button" data-act="anomalyTransfer" data-action="${action}" data-from="${E(from)}" data-to="${E(to)}" title="${E(title)}"${!st.ready || st.busy.has(key) || extraDisabled ? ' disabled' : ''}>${label}</button>`;
    const groupMembers = group => {
      if (!group?.members?.size || typeof Store === 'undefined') return [];
      const list = [];
      for (const tz of group.members) {
        const trainee = Store.trainees.get(tz);
        if (!trainee) continue;
        list.push({
          classKey: trainee.classKey,
          classLabel: Config.classLabel(trainee.classKey),
          gradeKey: trainee.gradeKey
        });
      }
      return list;
    };
    const groupTitle = group => GroupTransfers.formatGroupCompositionLabel(group, groupMembers(group), {
      includeTeacher: true,
      includeGroupNum: true
    });
    let controls = '';
    const openReq = openAnomalyRequest(row, majors);
    if (openReq) controls = `<span class="ga-sent" role="status">${openRequestBadgeText(openReq)}</span>`;
    else if (row.kind === 'nomajor' && majors.length) {
      const selected = st.majorSelections.get(key) || new Set();
      const count = majors.filter(group => selected.has(group.groupId)).length;
      const disabled = !st.ready || st.busy.has(key);
      controls = `<details class="ga-major-picker" aria-label="בחירת קבוצות מגמה עבור ${E(row.t.name)}"${st.majorOpen.has(key) ? ' open' : ''}>
        <summary><span class="ga-major-summary">${count ? `נבחרו ${count} קבוצות` : 'בחירת קבוצות מגמה'}</span><span aria-hidden="true">▾</span></summary>
        <div class="ga-major-list">${majors.map(group => `<label><input type="checkbox" data-major-group="${E(group.groupId)}"${selected.has(group.groupId) ? ' checked' : ''}${disabled ? ' disabled' : ''}>
          <span>${E(`${group.subject} · ${group.teacher || 'ללא מורה'} [${GroupTransfers.extractGroupNumber(group) || group.groupId}]`)}</span></label>`).join('')}</div>
        </details><button type="button" class="ga-transfer-button ga-major-submit" data-act="anomalyTransfer" data-action="add"${disabled || !count ? ' disabled' : ''}>${count ? `שבץ (${count})` : 'שבץ'}</button>`;
    }
    else if (row.kind === 'dup') controls = `<div class="ga-transfer-groups">${row.groups.map(group => {
      const full = Store.groups.get(group.groupId) || group;
      const number = GroupTransfers.extractGroupNumber(full) || group.groupId;
      return `<div class="ga-transfer-group"><span class="ga-transfer-group-label" title="${E(groupTitle(full))}">קבוצה ${E(number)} · ${E(group.teacher || full.teacher || 'ללא מורה')}</span>${button('remove', 'הסר', group.groupId)}</div>`;
    }).join('')}</div>`;
    else if (['none', 'outlier', 'grade'].includes(row.kind)) {
      const { home, candidates } = GroupAnalyzer.anomalyTargets(row);
      const from = row.sourceGroupId || '', action = from ? 'swap' : 'add';
      const enriched = candidates.map(group => {
        const members = groupMembers(group);
        const comp = GroupTransfers.summarizeGroupComposition(members);
        const myClassCount = comp ? (comp.classCounts.find(c => c.classKey === row.t.classKey)?.count || 0) : 0;
        const sameDomGrade = comp ? comp.dominantGradeKey === row.t.gradeKey : (group.gradeKey === row.t.gradeKey);
        return {
          group,
          comp,
          isHome: Boolean(home && group.groupId === home.groupId),
          myClassCount,
          sameDomGrade,
          label: GroupTransfers.formatGroupCompositionLabel(group, members, { includeTeacher: true, includeGroupNum: true })
        };
      }).sort((a, b) =>
        (Number(b.isHome) - Number(a.isHome)) ||
        (b.myClassCount - a.myClassCount) ||
        (Number(b.sameDomGrade) - Number(a.sameDomGrade)) ||
        ((b.comp?.total || 0) - (a.comp?.total || 0)) ||
        natural(a.group.groupId, b.group.groupId)
      );
      if (enriched.length) controls = `<select class="ga-transfer-select" aria-label="קבוצת יעד עבור ${E(row.t.name)} במקצוע ${E(row.subject)}"${st.busy.has(key) ? ' disabled' : ''}>
        <option value="">בחירת קבוצה</option>${enriched.map(({ group, comp, label }) => `<option value="${E(group.groupId)}"${comp?.fullBreakdown ? ` title="${E(comp.fullBreakdown)}"` : ''}>${E(label)}</option>`).join('')}</select>${button(action, from ? 'העבר' : 'שבץ', from, '', '', true)}`;
      else controls = '<span class="ga-action-note">אין קבוצת יעד בשכבה</span>';
      if (from) controls += button('remove', 'הסר', from);
    }
    return `<div class="ga-anomaly-actions" data-anomaly-key="${E(key)}"${st.heights.has(key) ? ` style="min-height:${st.heights.get(key)}px"` : ''}><div class="ga-action-controls">${controls}</div>
      <button type="button" class="ga-approve" data-act="anomalyDismiss" data-key="${E(key)}">תקין</button></div>`;
  }

  function duplicateSubjects(app) {
    if (!duplicateSubjectsByApp.has(app)) {
      let excluded = [];
      try {
        const saved = window.localStorage.getItem(DUPLICATE_SUBJECTS_KEY);
        if (saved !== null) {
          excluded = JSON.parse(saved);
          if (!Array.isArray(excluded) || excluded.some(subject => typeof subject !== 'string'))
            throw new Error('מבנה העדפות המקצועות אינו תקין');
        }
      } catch (error) {
        console.error('Duplicate subject preferences load', error);
        app.toast?.(`העדפות סינון הכפילויות לא נטענו; מוצגים כל המקצועות: ${error.message}`, 'warn');
        excluded = [];
      }
      duplicateSubjectsByApp.set(app, { excluded: new Set(excluded), open: false, scroll: 0, userCleared: false, groupsRef: typeof Store !== 'undefined' ? Store.groups : null });
    }
    return duplicateSubjectsByApp.get(app);
  }

  function ensureDuplicateDefaults(app, am) {
    const st = duplicateSubjects(app);
    if (typeof Store !== 'undefined' && st.groupsRef !== Store.groups) {
      st.groupsRef = Store.groups;
      st.userCleared = false;
    }
    if (!st.userCleared && st.excluded.size && am?.rows?.length) {
      const dupSubjects = new Set(am.rows.filter(r => r.category === 'duplicate').map(r => r.subject));
      if (dupSubjects.size && [...dupSubjects].every(s => st.excluded.has(s))) {
        st.excluded.clear();
        try { window.localStorage.removeItem(DUPLICATE_SUBJECTS_KEY); } catch (_) {}
      }
    }
    return st;
  }

  function closeDuplicateMenu(restoreFocus = false) {
    if (!duplicateMenuApp) return;
    duplicateSubjects(duplicateMenuApp).open = false;
    duplicateMenuApp = null;
    const root = $('ga-duplicate-filter'), button = root?.querySelector('.ga-duplicate-trigger');
    $('ga-duplicate-menu')?.setAttribute('hidden', '');
    button?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) button?.focus({ preventScroll: true });
  }

  function positionDuplicateMenu(root) {
    const button = root.querySelector('.ga-duplicate-trigger'), menu = $('ga-duplicate-menu');
    const rect = button.getBoundingClientRect(), width = Math.min(340, window.innerWidth - 24);
    const below = window.innerHeight - rect.bottom - 12, above = rect.top - 12;
    const useBelow = below >= 220 || below >= above;
    menu.style.width = `${width}px`;
    menu.style.maxHeight = `${Math.max(80, Math.min(420, useBelow ? below : above))}px`;
    menu.style.left = `${Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12))}px`;
    menu.style.top = useBelow ? `${rect.bottom + 6}px` : 'auto';
    menu.style.bottom = useBelow ? 'auto' : `${window.innerHeight - rect.top + 6}px`;
  }

  function saveDuplicateSubjects(app, excluded, focusSubject) {
    const st = duplicateSubjects(app), list = $('ga-duplicate-menu')?.querySelector('.ga-duplicate-list');
    if (list) st.scroll = list.scrollTop;
    let saved = false;
    try {
      window.localStorage.setItem(DUPLICATE_SUBJECTS_KEY, JSON.stringify([...excluded]));
      saved = true;
    } catch (error) {
      console.error('Duplicate subject preferences save', error);
      app.toast(`שמירת סינון הכפילויות נכשלה: ${error.message}`, 'error');
    }
    if (saved) {
      st.excluded = excluded;
      app.state.anomalySubject = 'all';
      app.dirty.add('overview');
      if (app.state.anomalyExport.cat === 'duplicate') {
        app.state.anomalyExport.result = null;
        app.state.anomalyExport.error = '';
      }
    }
    app.dirty.add('groups');
    app.renderTab('groups');
    const next = $('ga-duplicate-menu');
    if (focusSubject !== undefined)
      [...(next?.querySelectorAll('[data-dup-subject]') || [])].find(input => input.dataset.dupSubject === focusSubject)?.focus({ preventScroll: true });
  }

  function bindDuplicateMenu(app, subjects) {
    const root = $('ga-duplicate-filter'), st = duplicateSubjects(app);
    const button = root.querySelector('.ga-duplicate-trigger'), menu = root.querySelector('.ga-duplicate-menu');
    // The sticky header's backdrop-filter creates a containing block for fixed descendants.
    document.body.appendChild(menu);
    if (st.open) {
      duplicateMenuApp = app;
      positionDuplicateMenu(root);
      menu.querySelector('.ga-duplicate-list').scrollTop = st.scroll;
    }
    button.addEventListener('click', () => {
      if (st.open) return closeDuplicateMenu();
      st.open = true; duplicateMenuApp = app;
      menu.hidden = false; button.setAttribute('aria-expanded', 'true');
      positionDuplicateMenu(root);
      menu.querySelector('button').focus({ preventScroll: true });
    });
    menu.addEventListener('change', event => {
      const subject = event.target.dataset.dupSubject;
      if (subject === undefined) return;
      const selected = app.state.anomalySubject;
      const excluded = new Set(st.excluded);
      if (selected !== 'all') subjects.forEach(s => { if (s === selected) excluded.delete(s); else excluded.add(s); });
      if (event.target.checked) excluded.delete(subject); else excluded.add(subject);
      st.userCleared = subjects.length > 0 && subjects.every(s => excluded.has(s));
      saveDuplicateSubjects(app, excluded, subject);
    });
    menu.querySelectorAll('[data-dup-action]').forEach(action => action.addEventListener('click', () => {
      const excluded = new Set(st.excluded);
      subjects.forEach(subject => {
        if (action.dataset.dupAction === 'all') excluded.delete(subject); else excluded.add(subject);
      });
      st.userCleared = action.dataset.dupAction !== 'all';
      const value = action.dataset.dupAction;
      saveDuplicateSubjects(app, excluded);
      $('ga-duplicate-menu')?.querySelector(`[data-dup-action="${value}"]`)?.focus({ preventScroll: true });
    }));
  }

  function insideDuplicateMenu(target) {
    return $('ga-duplicate-filter')?.contains(target) || $('ga-duplicate-menu')?.contains(target);
  }
  document.addEventListener('pointerdown', event => {
    if (duplicateMenuApp && !insideDuplicateMenu(event.target)) closeDuplicateMenu();
  });
  document.addEventListener('focusin', event => {
    if (duplicateMenuApp && !insideDuplicateMenu(event.target)) closeDuplicateMenu();
  });
  document.addEventListener('keydown', event => {
    if (duplicateMenuApp && event.key === 'Escape') { event.preventDefault(); closeDuplicateMenu(true); }
  });
  document.addEventListener('scroll', event => {
    if (duplicateMenuApp && !insideDuplicateMenu(event.target)) closeDuplicateMenu();
  }, true);
  window.addEventListener('resize', () => closeDuplicateMenu());

  const ANOMALY_EXPORT_TYPES = [['duplicate', 'כפילויות'], ['missing', 'חסר מקצוע ליבה'], ['missing_major', 'חסר מגמה']];
  const ANOMALY_EXPORT_HEADERS = ['שם מלא', 'כיתה', 'מקצוע', 'מצב קיים', 'איזה קבוצה נכונה (רשום מספר קבוצה)'];
  const ANOMALY_EXPORT_PROMPT = `הנחיה לביצוע (אל תסביר ואל תוסיף הקדמות):
קרא את טבלת החניכים בלשונית "חריגות_לטיפול". בעמודה האחרונה ("איזה קבוצה נכונה (רשום מספר קבוצה)") רכז השכבה רשם מספר קבוצה.

ארגן את הפלט עבור המזכירה לפי מספר קבוצה בלבד, בפורמט הבא בדיוק:

[מספר קבוצה]
להוציא
[שם פרטי ושם משפחה]
להוסיף
[שם פרטי ושם משפחה]

איפה להציג את התוצאה:
- הצג את הפלט הסופי ישירות בתוך תשובתך בצ'אט בתוך בלוק קוד נקי (להעתקה בלחיצה אחת), ואל תשנה או תמחק את טבלת המקור.

כללים מחייבים:
- התייחס רק לשורות שבהן רשום מספר קבוצה ברור בעמודה האחרונה. שורות ריקות או שורות עם הערה מילולית בלבד — התעלם מהן לחלוטין.
- בכפילות שיבוץ: המספר שבעמודה האחרונה הוא הקבוצה הנכונה (שבה החניך נשאר). רשום "להוציא" תחת הקבוצה/הקבוצות האחרות שבהן הופיע החניך.
- בחסר שיבוץ: המספר שבעמודה האחרונה הוא הקבוצה שאליה יש לשבץ. רשום "להוסיף" תחת מספר קבוצה זה.
- כתוב רק שם פרטי ושם משפחה בכל שורה (ללא ת"ז, ללא כיתה, ללא מספרי קבוצות ליד השם).
- אם לקבוצה מסוימת אין פריטים תחת "להוציא" או אין פריטים תחת "להוסיף" — השמט את הכותרת הריקה הזו.`;

  function signalSummary(list, outside, opts) {
    const all = SignalEngine.computeAll(opts), details = [];
    list.forEach(t => {
      const signal = all.byTz.get(t.tz);
      const data = signal.dataQuality.filter(f => f.id === 'data.sadin_not_enrolled');
      if (data.length) details.push(`<li><button type="button" class="underline" data-act="openProfile" data-tz="${E(t.tz)}">${E(t.name)}</button> · ${E(data.map(f => f.detail || f.label).join(' · '))}</li>`);
    });
    const unmatched = outside.unmatchedList || [];
    if (!details.length && !unmatched.length) return '';
    return `<details class="p-3 text-sm text-slate-600 ui-disclosure" aria-label="איכות נתוני שיבוץ">
      <summary class="font-semibold">איכות נתונים: ${details.length} חניכים עם ציונים ללא שיבוץ · ${unmatched.length} חניכים מחוץ למצבת בכלל הקבצים</summary>
      ${details.length ? `<ul class="mt-1 text-xs space-y-1">${details.join('')}</ul>` : ''}
      ${unmatched.length ? `<ul class="mt-1 text-xs space-y-1">${unmatched.map(u => `<li><span class="tz-col">${E(u.tz)}</span> ${E(u.name || '—')} · ${E(u.sources.join(' • '))}</li>`).join('')}</ul>` : ''}
      </details>`;
  }

  window.GroupsView = {
  placementAnomaliesModel(list) {
    const ready = Store.loaded.groups || Store.loaded.grades;
    const source = ready ? GroupAnalyzer.placementAnomalies(list) : { rows: [], outside: { unmatched: 0, unmatchedList: [] } };
    const dismissedRows = source.rows.filter(r => Config.data.dismissedGroupAnomalies?.[GroupAnalyzer.anomalyKey(r)]);
    const active = source.rows.filter(r => !Config.data.dismissedGroupAnomalies?.[GroupAnalyzer.anomalyKey(r)]);
    const hiddenRoutineCount = active.filter(r => r.isRoutineDuplicate).length;
    const rows = this.state.showRoutineDuplicates ? active : active.filter(r => !r.isRoutineDuplicate);
    const byCategory = { missing: 0, duplicate: 0, suspect: 0 }, byTrainee = new Map();
    rows.forEach(r => {
      byCategory[r.category === 'missing_major' ? 'missing' : r.category]++;
      if (!byTrainee.has(r.tz)) byTrainee.set(r.tz, { tz: r.tz, items: [], severe: false, text: '' });
      const a = byTrainee.get(r.tz);
      a.items.push(r);
      if (r.kind !== 'nomajor') a.severe = true;
    });
    byTrainee.forEach(a => {
      a.text = a.items.map(r => `${GroupAnalyzer.ANOMALY_LABEL[r.kind] || r.kindLabel}: ${r.subject}`).join(' • ');
    });
    return { ready, rows, dismissedRows, total: rows.length, studentsCount: byTrainee.size, byCategory, byTrainee, hiddenRoutineCount, outside: source.outside };
  },

  anomalyCategoryRows(am, category) {
    const excluded = ensureDuplicateDefaults(this, am).excluded;
    return am.rows.filter(r => r.category === category && (category !== 'duplicate' || !excluded.has(r.subject)));
  },
  confirmedAnomalyRows(am) {
    const excluded = ensureDuplicateDefaults(this, am).excluded;
    return (am && am.rows ? am.rows : []).filter(r =>
      r.category === 'missing' || r.category === 'missing_major' ||
      (r.category === 'duplicate' && !excluded.has(r.subject))
    );
  },
  duplicateSubjectExclusions() {
    return new Set(duplicateSubjects(this).excluded);
  },

  async anomalyTransfer(el) {
    const root = el.closest('[data-anomaly-key]'), key = root.dataset.anomalyKey;
    const st = transferState(this);
    if (st.busy.has(key)) return;
    const fallbackTrainee = this.state.studentMapTz ? Store.trainees.get(this.state.studentMapTz) : null;
    const row = this.placementAnomaliesModel(this.filtered()).rows.find(item => GroupAnalyzer.anomalyKey(item) === key) ||
      (fallbackTrainee ? this.placementAnomaliesModel([fallbackTrainee]).rows.find(item => GroupAnalyzer.anomalyKey(item) === key) : null);
    if (!row) { this.toast('החריג השתנה. יש לרענן את הרשימה', 'warn'); return; }
    const majors = row.kind === 'nomajor' ? majorChoices(row) : [];
    const chosenIds = [...root.querySelectorAll('[data-major-group]:checked')].map(input => input.dataset.majorGroup);
    const selectedMajors = majors.filter(group => chosenIds.includes(group.groupId));
    if (row.kind === 'nomajor' && (!chosenIds.length || selectedMajors.length !== chosenIds.length)) {
      this.toast('יש לבחור קבוצות מגמה תקינות', 'warn'); return;
    }
    const to = el.dataset.to || root.querySelector('select')?.value || '';
    if (row.kind !== 'nomajor' && el.dataset.action !== 'remove' && !to) { this.toast('יש לבחור קבוצת יעד', 'warn'); return; }
    st.busy.add(key);
    st.heights.set(key, (root.querySelector('.ga-major-picker summary') || root).getBoundingClientRect().height);
    root.querySelectorAll('button, select, input').forEach(control => { control.disabled = true; });
    try {
      const base = { sid: GroupTransfers.sid(row.tz), studentName: row.t.name,
        homeroomLabel: Config.classLabel(row.t.classKey) };
      let alreadyQueued = false;
      if (row.kind === 'nomajor') alreadyQueued = !await GroupTransfers.createFromAnomalyBatch(selectedMajors.map(group => ({
        ...base, action: 'add', subject: group.subject, toGroup: group.groupId
      })), majors.map(group => group.groupId));
      else await GroupTransfers.createFromAnomaly({ ...base, action: el.dataset.action, subject: row.subject,
        fromGroup: el.dataset.from || null, toGroup: to || null });
      if (row.kind === 'nomajor') { st.majorSelections.delete(key); st.majorOpen.delete(key); }
      this.toast(alreadyQueued ? 'כבר קיימת בקשה פתוחה למגמה' : 'נשמר בתור לגיליון המזכירה');
    } catch (error) {
      console.error('Create anomaly transfer', error);
      this.toast(`שליחת הבקשה נכשלה: ${error.message}`, 'error');
    } finally {
      st.busy.delete(key); this.dirty.add('groups'); this.renderTab('groups');
    }
  },

  anomalyDismiss(el) {
    const result = Config.setGroupAnomalyDismissed(el.dataset.key, el.dataset.undo !== 'true');
    if (!result.ok) { this.toast(result.error, 'error'); return; }
    this.dirty.add('groups'); this.dirty.add('overview');
    this.renderTab('groups');
  },

  anomalyRetry() {
    transfersByApp.get(this)?.unsubscribe?.();
    transfersByApp.delete(this);
    this.dirty.add('groups');
    if (this.state.tab === 'groups') this.renderTab('groups');
  },

  /** מקור אמת יחיד למוקדי שיבוץ בולטים לפי הצמד המדויק (קטגוריית טאב ודאית, מקצוע) — תואם 1:1 לגלולות ולסינוני ההחרגה */
  topAnomalyHotspots(am, limit = 3) {
    const validCats = ['missing', 'missing_major', 'duplicate'];
    const sourceRows = this && this.state && typeof GroupsView.confirmedAnomalyRows === 'function'
      ? GroupsView.confirmedAnomalyRows.call(this, am)
      : (am && am.rows ? am.rows : []).filter(r => validCats.includes(r.category));
    const byPair = new Map();
    sourceRows.forEach(r => {
      if (!validCats.includes(r.category)) return;
      const subject = r.subject || '';
      const key = `${r.category}::${subject}`;
      let e = byPair.get(key);
      if (!e) { e = { category: r.category, subject, tzs: new Set(), rowsCount: 0 }; byPair.set(key, e); }
      e.tzs.add(r.tz);
      e.rowsCount++;
    });
    const all = [...byPair.values()]
      .map(e => ({ category: e.category, subject: e.subject, count: e.rowsCount, rowsCount: e.rowsCount, studentsCount: e.tzs.size, tzs: [...e.tzs].sort() }))
      .sort((a, b) => b.rowsCount - a.rowsCount || b.studentsCount - a.studentsCount || natural(a.subject, b.subject) || natural(a.category, b.category));
    return { total: all.length, items: all.slice(0, limit), all };
  },

  groupSubjectChange(value) {
    const st = this.state.groups;
    st.subjectKey = value;
    st.strip = 'all';
    st.missingSelected = false;
    if (value !== 'all' && st.teacher !== 'all' && !GroupAnalyzer.explorerModel().groups.some(g => g.teacher === st.teacher && g.cat.key === value)) st.teacher = 'all';
    this.groupsRerender();
  },

  groupTeacherChange(value) {
    const st = this.state.groups;
    st.teacher = value;
    if (st.teacher !== 'all') { st.strip = 'all'; st.missingSelected = false; }
    this.groupsRerender();
  },

  groupsMode(el) {
    this.state.groupsViewMode = el.dataset.mode === 'explorer' ? 'explorer' : 'anomalies';
    this.dirty.add('groups');
    this.renderTab('groups');
  },

  anCat(el) {
    this.state.anomalyCategoryFilter = el.dataset.cat;
    this.state.anomalySubject = 'all';
    this.state.overviewAllAnomalies = false;
    this.dirty.add('groups');
    this.renderTab('groups');
    const active = document.querySelector(`#groups-kpis [data-cat="${el.dataset.cat}"]`);
    if (active) active.focus();
  },

  grpAnomSort(el) {
    const st = this.state.groups, col = el.dataset.col;
    if (st.anomSort === col) st.anomDir = -st.anomDir; else { st.anomSort = col; st.anomDir = 1; }
    this.dirty.add('groups');
    this.renderTab('groups');
  },

  inspectGroups(el) { this.openTargetGroupInspector(el.dataset.tz, el.dataset.subject); },

  toggleRoutine() {
    this.state.showRoutineDuplicates = !this.state.showRoutineDuplicates;
    this.dirty.add('groups');
    this.dirty.add('overview');
    this.renderTab('groups');
    const btn = document.querySelector('#panel-groups [data-act="toggleRoutine"]');
    if (btn) btn.focus();
  },

  inspectOpenGroup(el) { this.closeModal(); this.selectGroup(el.dataset.id); },
  rosterSort(el) { this.state.groups.rosterSort = el.dataset.sort; this.groupsRerender(); },

  gStrip(el) {
    const st = this.state.groups;
    st.strip = el.dataset.k;
    st.missingSelected = st.strip === 'missing';
    this.groupsRerender();
    const active = document.querySelector(`#groups-strip [data-k="${st.strip}"]`);
    if (active) active.focus();
  },

  gPick(el) {
    this.state.groups.groupId = el.dataset.id;
    this.state.groups.missingSelected = false;
    this.groupsRerender();
    const active = [...document.querySelectorAll('#groups-master [data-act="gPick"]')].find(button => button.dataset.id === this.state.groups.groupId);
    if (active) active.focus();
  },

  gMissing() {
    this.state.groups.missingSelected = true;
    this.groupsRerender();
    const active = document.querySelector('#groups-master [data-act="gMissing"]');
    if (active) active.focus();
  },

  openBoardProfile(el, filteredTabs) {
    const t = Store.trainees.get(el.dataset.tz);
    if (!t) return;
    const f = this.state.filters;
    if (f.grade !== 'all' && f.grade !== t.gradeKey) f.grade = 'all';
    if (f.cls !== 'all' && f.cls !== t.classKey) f.cls = 'all';
    if (f.track !== 'all' && f.track !== this.trackOf(t)) f.track = 'all';
    if (!this.filtered().some(person => person.tz === t.tz)) f.q = '';
    this.syncFilters();
    filteredTabs.forEach(tab => this.dirty.add(tab));
    this.openProfile(t.tz, el);
  },

  renderGroupsPanel() {
    try { return GroupsView.renderGroupsBody.call(this); } finally { GroupsView.renderStudentMapPopover.call(this); }
  },

  renderGroupsBody() {
    if ($('groups-reconciliation')) Reconciliation.render(this, 'groups-reconciliation', false);
    if ($('panel-groups') && !$('weakness-styles')) {
      const link = document.createElement('link');
      link.id = 'weakness-styles'; link.rel = 'stylesheet'; link.href = 'css/style.css';
      document.head.appendChild(link);
    }
    this.syncGroupLayout();
    this.renderFreshnessBar('groups');
    const st = this.state.groups;
    this.state.groupsViewMode = 'anomalies';
    const show = (id, on) => { const el = $(id); if (el) el.classList.toggle('hidden', !on); };
    const hideAll = () => ['groups-explorer', 'groups-table', 'groups-kpis', 'groups-strip', 'gctl-explorer', 'groups-mode', 'groups-head'].forEach(id => show(id, false));
    const message = (text, signals = '') => {
      closeDuplicateMenu();
      this._explorerView = []; this._boardMissing = [];
      hideAll(); show('groups-table', true); show('groups-mode', true); show('groups-head', true);
      setHtml('groups-table', `<div class="p-8 text-center text-slate-500">${text}</div>${signals}`);
    };
    if (!Store.hasData()) {
      closeDuplicateMenu();
      this._explorerView = []; this._boardMissing = [];
      this.noRoster(['groups-kpis', 'groups-master', 'groups-detail', 'groups-mode'], 'groups-table');
      hideAll(); show('groups-table', true);
      return;
    }
    const list = this.filtered();
    const am = this.placementAnomaliesModel(list);
    const grades = new Set(list.map(t => t.gradeKey));
    if (this.state.filters.grade !== 'all') grades.add(this.state.filters.grade);
    const missingGrades = [...grades].filter(grade => !SignalEngine.prerequisitesFor(grade).hasGroups);
    const incomplete = missingGrades.length > 0 || !Store.loaded.groups;
    this.renderGroupsModeBar();
    if (incomplete) {
      const grades = missingGrades.map(grade => E(Util.gl(grade))).join(', ');
      return message(`לא ניתן לקבוע — חסר קובץ קבוצות${grades ? ` לשכבות ${grades}` : ''}.`,
        signalSummary(list, am.outside, this.state.sim, this.state.showRoutineDuplicates));
    }
    show('groups-head', true); show('groups-mode', true);
    show('groups-explorer', false); show('gctl-explorer', false);
    show('groups-table', true);
    show('groups-kpis', true);
    $('groups-kpis').classList.add('grid');
    show('groups-strip', false);
    this.renderAnomalyWorkspace(am);
    this.syncGroupsHeadHeight();
  },

  /** מספר הקבוצות בסייר לפי הסינון הגלובלי (קבוצות מקובץ הקבוצות שיש בהן חניך מהסינון) */
  visibleGroupCount() {
    const f = this.state.filters;
    const scoped = f.grade !== 'all' || f.cls !== 'all';
    const people = new Set(this.filtered(false).map(t => t.tz));
    let n = 0;
    Store.groups.forEach(g => { if (g.inFile && (!scoped || [...g.members].some(tz => people.has(tz)))) n++; });
    return n;
  },

  /** כותרת תמציתית ומקום פקדי הסינון של מסך שיבוצים לתיקון (מאוחדים עם שכבה וכיתת אם בשורה אחת) */
  renderGroupsModeBar() {
    const box = $('groups-mode');
    if (!box) return;
    box.innerHTML = `<div class="gm-row ga-toolbar">
      <h2 class="ga-screen-title">שיבוצים לתיקון</h2>
      <div id="groups-mode-extra" class="gm-extra ga-tools"></div></div>`;
  },

  /** מוקד חריגי שיבוץ: כרטיסי קטגוריה, סינון מקצוע וטבלת חריגים */
  renderAnomalyWorkspace(am) {
    const state = this.state, rows = am.rows;
    const transfers = transferState(this);
    if (state.anomalyCategoryFilter === 'all' && !state.overviewAllAnomalies)
      state.anomalyCategoryFilter = 'missing';
    if (!['all', 'missing', 'missing_major', 'duplicate', 'suspect'].includes(state.anomalyCategoryFilter))
      state.anomalyCategoryFilter = 'missing';
    const cat = state.anomalyCategoryFilter;
    const duplicate = ensureDuplicateDefaults(this, am);
    if (duplicateMenuApp && duplicateMenuApp !== this) closeDuplicateMenu();
    const previousMenu = $('ga-duplicate-menu');
    if (previousMenu) duplicate.scroll = previousMenu.querySelector('.ga-duplicate-list').scrollTop;
    previousMenu?.remove();
    if (cat !== 'duplicate') closeDuplicateMenu();
    const forCategory = c => GroupsView.anomalyCategoryRows.call(this, am, c);
    const studentCount = items => new Set(items.map(r => r.tz)).size;
    const categoryRows = cat === 'all' ? GroupsView.confirmedAnomalyRows.call(this, am) : rows.filter(r => r.category === cat);
    const subjects = [...new Set(categoryRows.map(r => r.subject))].sort(natural);
    if (cat !== 'duplicate' && state.anomalySubject !== 'all' && !subjects.includes(state.anomalySubject)) state.anomalySubject = 'all';
    const subject = state.anomalySubject;
    if (!treatedByApp.has(this)) treatedByApp.set(this, new Map());
    if (!deferredOpenByApp.has(this)) deferredOpenByApp.set(this, new Set());
    const categories = treatedByApp.get(this);
    if (!categories.has(cat)) categories.set(cat, new Set());
    const treated = categories.get(cat);
    const openDeferred = deferredOpenByApp.get(this);

    const explanations = {
      all: 'כל חריגי השיבוץ הפעילים',
      missing: 'סף שיבוץ כיתתי (30%): חסר במקצוע שבו לפחות 30% מהכיתה משובצים',
      missing_major: 'חניכים ללא קבוצת מגמה',
      duplicate: 'רשומים ב-2 קבוצות ויותר',
      suspect: 'כולל חניכים שהוזן להם ציון בקבוצה אחרת'
    };
    const card = (id, cls, label) => {
      const items = forCategory(id), n = studentCount(items);
      const explanation = explanations[id];
      const countLabel = id === 'suspect' ? `${items.length} לבדיקה` : `${items.length} חריגות`;
      return `<button type="button" class="an-card ${cls}" data-act="anCat" data-cat="${id}" aria-pressed="${cat === id}" title="${E(explanation)}">
        <span class="top"><span class="t"><span class="ga-dot" aria-hidden="true"></span>${label}</span><span class="ga-count"><span class="n">${n}</span> חניכים</span></span>
        <span class="s">${countLabel} <span class="ga-visually-hidden">· ${explanation}</span></span></button>`;
    };
    setHtml('groups-kpis',
      card('missing', 'an-sage', 'היעדר מקצוע ליבה') +
      card('missing_major', 'an-terra', 'ללא שיבוץ מגמה') +
      card('duplicate', 'an-mustard', 'כפילות קבוצה במקצוע') +
      card('suspect', 'an-peach', 'חשד לשיבוץ שגוי') +
      `<p class="ga-category-note">${E(explanations[cat])}</p>`);

    const filteredRows = categoryRows.filter(r => cat === 'duplicate'
      ? subject !== 'all' ? r.subject === subject : !duplicate.excluded.has(r.subject)
      : subject === 'all' || r.subject === subject);
    const VALID_SORTS = ['', 'name', 'cls', 'count'];
    const sortCol = VALID_SORTS.includes(state.groups.anomSort) ? state.groups.anomSort : '';
    const sortDir = state.groups.anomDir || 1;
    const shown = this.sortAnomalyRows(filteredRows, sortCol, sortDir);
    const byTrainee = new Map();
    shown.forEach(r => {
      if (!byTrainee.has(r.tz)) byTrainee.set(r.tz, []);
      byTrainee.get(r.tz).push(r);
    });
    const help = 'כל כרטיס סופר חניכים ייחודיים בקטגוריה; חניך יכול להופיע בכמה קטגוריות, ולכן סכומן עשוי לעלות על סך החניכים. סימון כטופל הוא זמני ולכל קטגוריה בנפרד.';
    const duplicateSelected = s => subject !== 'all' ? s === subject : !duplicate.excluded.has(s);
    const pickedCount = subjects.filter(duplicateSelected).length;
    const duplicateLabel = !pickedCount ? 'לא נבחרו מקצועות' : pickedCount === subjects.length ?
      `כל המקצועות (${subjects.length})` : `נבחרו ${pickedCount} מתוך ${subjects.length} מקצועות`;
    if (!subjects.length && cat === 'duplicate') closeDuplicateMenu();
    const subjectFilter = cat === 'duplicate' ? `<div id="ga-duplicate-filter" class="ga-duplicate-filter ga-subject-wrap">
      <span class="ga-filter-label">מקצוע</span>
      <button type="button" class="ga-duplicate-trigger" aria-haspopup="dialog" aria-expanded="${duplicate.open}" aria-controls="ga-duplicate-menu" title="סינון לפי מקצוע" ${subjects.length ? '' : 'disabled'}>${duplicateLabel}<span aria-hidden="true">⌄</span></button>
      <div id="ga-duplicate-menu" class="ga-duplicate-menu" role="dialog" aria-label="סינון מקצועות בכפילות קבוצה במקצוע" ${duplicate.open ? '' : 'hidden'}>
        <div class="ga-duplicate-actions"><button type="button" data-dup-action="all">בחר הכל</button><button type="button" data-dup-action="none">נקה הכל</button></div>
        <div class="ga-duplicate-list">${subjects.map(s => `<label class="ga-duplicate-option"><input type="checkbox" data-dup-subject="${E(s)}" ${duplicateSelected(s) ? 'checked' : ''}><span>${E(s)} <small>(${categoryRows.filter(r => r.subject === s).length} חריגים)</small></span></label>`).join('')}</div>
      </div></div>` :
      `<label class="ga-subject-wrap"><span class="ga-filter-label">מקצוע</span><select class="inp ga-subject" data-chg="anSubject" aria-label="סינון לפי מקצוע" title="סינון לפי מקצוע"><option value="all">כל המקצועות</option>${subjects.map(s => `<option value="${E(s)}" ${s === subject ? 'selected' : ''}>${E(s)} (${categoryRows.filter(r => r.subject === s).length} ${cat === 'suspect' ? 'לבדיקה' : 'חריגות'})</option>`).join('')}</select></label>`;
    const routineToggleBtn = `<button type="button" class="routine-toggle ga-routine" data-act="toggleRoutine" aria-pressed="${state.showRoutineDuplicates}" title="כפילות רישום במקצועות שגרתיים היא בדרך כלל תקינה"><span class="ga-routine-check" aria-hidden="true">${state.showRoutineDuplicates ? '✓' : '☐'}</span><span>הצג גם חינוך / מגדר / מפגש בוקר (${am.hiddenRoutineCount})</span></button>`;
    setHtml('groups-mode-extra', `${subjectFilter}
      <button type="button" class="ga-help" title="${E(help)}" aria-label="${E(help)}">i</button>`);
    if (cat === 'duplicate') bindDuplicateMenu(this, subjects);

    const groupTxt = g => `<span dir="ltr" class="font-semibold">[${E(g.groupId)}]</span> ${E(g.teacher || 'ללא מורה')}`;
    const currentText = r => {
      if (r.kind === 'sadin') {
        const src = r.groups.find(g => g.groupId === r.sourceGroupId) || Store.groups.get(r.sourceGroupId);
        const enrolledPart = src ? `רשום ב־${groupTxt(src)} (ללא ציונים)` : (r.groups.length ? `רשום ב־${r.groups.map(groupTxt).join(' · ')}` : '');
        const gradesPart = r.sadinGroups.length ? `ציונים ב־${r.sadinGroups.map(groupTxt).join(' · ')}` : '';
        return [enrolledPart, gradesPart].filter(Boolean).join(' · ');
      }
      const current = r.groups.map(groupTxt).join(' · ');
      const sadin = r.sadinGroups.map(g => ` · בסדין: <span dir="ltr">[${E(g.groupId)}]</span>${g.teacher ? ` ${E(g.teacher)}` : ''}`).join('');
      return `${current}${sadin}`;
    };
    const ordered = [...byTrainee.values()];
    const majorsByGrade = new Map();
    const pending = ordered.filter(items => !treated.has(items[0].tz));
    const completed = ordered.filter(items => treated.has(items[0].tz));
    const renderFindings = (items, r) => items.map(item => {
      const key = item.category === 'missing_major' ? GroupAnalyzer.MAJOR_KEY : item.subject;
      const label = item.subject;
      const title = key === GroupAnalyzer.MAJOR_KEY ? 'השוואת מגמות בשכבה' : `השוואת קבוצות במקצוע ${label}`;
      const description = item.kind === 'sadin' ? UI.signalBadge('data.sadin_not_enrolled', 'הוזן ציון בקבוצה אחרת') :
        item.kind === 'outlier' ? '<span class="an-k an-k-suspect">בודד מכיתתו</span>' :
        item.kind === 'grade' ? '<span class="an-k an-k-suspect">קבוצה משכבה אחרת</span>' :
        item.category === 'suspect' ? `<span class="an-k an-k-suspect">${E(item.kindLabel)}</span>` : '';
      const findingDetails = [description, item.isRoutineDuplicate ? '<span class="routine-tag">מקצוע מערכתי</span>' : '',
        item.kind === 'dup' && !openAnomalyRequest(item) ? '' : currentText(item)].filter(Boolean).join(' · ');
      if (item.kind === 'nomajor' && !majorsByGrade.has(item.t.gradeKey))
        majorsByGrade.set(item.t.gradeKey, majorChoices(item));
      const labelClass = item.kind === 'nomajor' ? 'ga-major-finding' : 'ga-subject-chip';
      const displayLabel = item.kind === 'nomajor' ? 'לא משובץ למגמה' : label;
      return `<div class="ga-finding"><div class="ga-finding-info">
        <button type="button" class="${labelClass}" data-act="inspectGroups" data-tz="${E(r.tz)}" data-subject="${E(key)}" title="${E(title)}" aria-label="${E(`${title} עבור ${r.t.name}`)}">${E(displayLabel)}</button>${findingDetails ? ` <span class="ga-finding-details">${findingDetails}</span>` : ''}
        </div>${anomalyActions(item, transfers, majorsByGrade.get(item.t.gradeKey))}</div>`;
    }).join('');
    const rowCountLabel = n => cat === 'suspect' ? `${n} לבדיקה` : `${n} חריגות`;
    const renderRow = (items, index) => {
      const r = items[0], isTreated = treated.has(r.tz);
      return `<tr class="ga-clickable-row${index % 2 ? ' ga-striped' : ''}${isTreated ? ' ga-treated' : ''}" data-act="studentMap" data-tz="${E(r.tz)}">
        <td class="text-right"><div class="ga-cell ga-student-cell">
          <button type="button" class="ga-row-button" data-groups-treated="${E(r.tz)}" aria-pressed="${isTreated}" title="${isTreated ? 'החזר לראש הרשימה' : 'הורד לסוף הרשימה'}" aria-label="${isTreated ? `החזר את ${E(r.t.name)} לראש הרשימה` : `הורד את ${E(r.t.name)} לסוף הרשימה`}">${isTreated ? '↑' : '↓'}</button>
          <button type="button" class="ga-student" data-act="openProfile" data-tz="${E(r.tz)}" title="ת.ז ${E(r.tz)}">${E(r.t.name)}</button>
        </div></td>
        <td class="text-right whitespace-nowrap"><div class="ga-cell">${E(Config.classLabel(r.t.classKey))}${this.overrideBadge(r.tz)}</div></td>
        <td class="text-right whitespace-nowrap"><div class="ga-cell"><button type="button" class="ga-map-trigger" data-act="studentMap" data-tz="${E(r.tz)}" title="פתיחת מפת שיבוצים" aria-label="פתיחת מפת שיבוצים עבור ${E(r.t.name)}">${MAP_ICON_SVG}<span>${rowCountLabel(items.length)}</span></button></div></td>
        <td class="text-right ga-findings">${renderFindings(items, r)}</td></tr>`;
    };
    const renderDeferredRow = (items, index) => {
      const r = items[0], expanded = openDeferred.has(r.tz);
      const summary = `<tr class="ga-deferred-summary${index % 2 ? ' ga-striped' : ''}${expanded ? ' is-expanded' : ''}" data-groups-defer-row="${E(r.tz)}">
        <td class="text-right"><div class="ga-cell ga-student-cell">
          <button type="button" class="ga-row-button" data-groups-treated="${E(r.tz)}" aria-pressed="true" title="החזר לראש הרשימה" aria-label="החזר את ${E(r.t.name)} לראש הרשימה">↑</button>
          <button type="button" class="ga-student" data-act="openProfile" data-tz="${E(r.tz)}" title="ת.ז ${E(r.tz)}">${E(r.t.name)}</button>
        </div></td>
        <td class="text-right whitespace-nowrap"><div class="ga-cell">${E(Config.classLabel(r.t.classKey))}${this.overrideBadge(r.tz)}</div></td>
        <td class="text-right whitespace-nowrap"><div class="ga-cell"><button type="button" class="ga-map-trigger ga-deferred-count" data-act="studentMap" data-tz="${E(r.tz)}" title="פתיחת מפת שיבוצים" aria-label="פתיחת מפת שיבוצים עבור ${E(r.t.name)}">${MAP_ICON_SVG}<span>${rowCountLabel(items.length)}</span></button></div></td>
        <td class="text-right"><div class="ga-cell"><button type="button" class="ga-defer-toggle" data-groups-defer-toggle="${E(r.tz)}" aria-expanded="${expanded}">${expanded ? 'הסתר ▴' : 'הצג ▾'}</button></div></td></tr>`;
      return expanded ? `${summary}<tr class="ga-deferred-details" data-act="studentMap" data-tz="${E(r.tz)}"><td colspan="4" class="text-right ga-findings">${renderFindings(items, r)}</td></tr>` : summary;
    };
    const shownPending = pending;
    const ps = popoverState(this);
    ps.tableTzs = [...shownPending.map(items => items[0].tz), ...completed.map(items => items[0].tz)];
    ps.reviewTzs = reviewAnomalyTzs(this, am);
    const body = shownPending.map(renderRow).join('') +
      (completed.length ? `<tr class="ga-treated-heading"><th scope="rowgroup" colspan="4">הורדו לסוף הרשימה (${completed.length})</th></tr>${completed.map((items, index) => renderDeferredRow(items, shownPending.length + index)).join('')}` : '');
    const th = (col, label) => {
      const active = sortCol === col;
      return `<th class="text-right cursor-pointer select-none" aria-sort="${active ? (sortDir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="font-semibold cursor-pointer select-none" data-act="grpAnomSort" data-col="${col}" title="מיון לפי ${E(label)}">${E(label)}<span class="${active ? '' : 'opacity-40'}" aria-hidden="true"> ${active ? (sortDir > 0 ? '▲' : '▼') : '⇅'}</span></button></th>`;
    };
    const signals = signalSummary(this.filtered(), am.outside, this.state.sim, state.showRoutineDuplicates);
    const hasHomeroom = !!(state.filters.cls && state.filters.cls !== 'all');
    const canReview = ps.reviewTzs.length > 0 || (hasHomeroom && this.filtered().length > 0);
    const reviewHint = hasHomeroom
      ? `סקירת מפת השיבוצים של כיתה ${Config.classLabel(state.filters.cls)} (${ps.reviewTzs.length} חניכים עם ממצאים מכל הקטגוריות)`
      : `סקירה רציפה של ${ps.reviewTzs.length} חניכים עם ממצאים פתוחים (חריגות ומקרים לבדיקה)`;
    const filteredSummary = `<div class="ga-table-bar">
      <div class="ga-table-bar-start">
        <div class="ga-table-summary">${byTrainee.size} חניכים</div>
        <span class="ga-table-bar-sep" aria-hidden="true"></span>
        ${routineToggleBtn}
      </div>
      <button type="button" class="ga-review-btn${hasHomeroom ? ' is-featured' : ''}" data-act="studentMapReview"${canReview ? '' : ' disabled'} title="${E(reviewHint)}">${MAP_ICON_SVG}<span>סקירה עם מחנך</span>${ps.reviewTzs.length ? `<span class="ga-review-count">${ps.reviewTzs.length}</span>` : ''}</button>
    </div>`;
    const dismissed = am.dismissedRows || [];
    const displayKind = row => row.kind === 'grade' ? 'קבוצה משכבה אחרת' : row.kind === 'sadin' ? 'הוזן ציון בקבוצה אחרת' : row.kindLabel;
    const approved = dismissed.length ? `<details class="ga-approved ui-disclosure"><summary>חריגים שאושרו כתקין (${dismissed.length})</summary>
      <ul>${dismissed.map(row => `<li><span>${E(row.t.name)} · ${E(Config.classLabel(row.t.classKey))} · ${E(row.subject)} · ${E(displayKind(row))}</span>
        <button type="button" class="ga-approve" data-act="anomalyDismiss" data-key="${E(GroupAnalyzer.anomalyKey(row))}" data-undo="true">בטל אישור</button></li>`).join('')}</ul></details>` : '';
    const transferNotice = transfers.error ? `<p role="alert" class="ga-action-note">טעינת בקשות המעבר נכשלה: ${E(transfers.error)} <button type="button" class="ga-approve" data-act="anomalyRetry">נסה שוב</button></p>` :
      !transfers.ready ? `<p class="ga-action-note" role="status">${transfers.uid ? 'טוען בקשות מעבר מהענן...' : 'יש להתחבר כדי לשלוח בקשות מעבר'}</p>` : '';
    const previousScroll = $('groups-table').querySelector('.ga-table-scroll');
    const scrollTop = previousScroll?.scrollTop || 0, scrollLeft = previousScroll?.scrollLeft || 0;
    setHtml('groups-table', `${filteredSummary}${transferNotice}
      <div class="ga-table-scroll" role="region" aria-label="טבלת חריגי שיבוץ לטיפול" tabindex="0"><table class="grid w-full ga-anomalies-table" data-category="${E(cat)}" aria-label="טבלת חריגי שיבוץ לטיפול"><thead><tr>
        ${th('name', 'שם החניך')}${th('cls', 'כיתת אם')}${th('count', cat === 'suspect' ? 'לבדיקה' : "מס' חריגות")}<th class="text-right">ממצאים ופעולות</th></tr></thead>
        <tbody>${body || `<tr><td colspan="4" class="text-center text-[#355747] py-8"><span${this.filtered().length ? ' class="feel-calm"' : ''}>${cat === 'suspect' ? 'לא נמצאו מקרים לבדיקה בסינון הנוכחי' : 'לא נמצאו חריגות שיבוץ בסינון הנוכחי'}</span></td></tr>`}</tbody></table></div>${signals}${approved}`);
    const tableScroll = $('groups-table').querySelector('.ga-table-scroll');
    tableScroll.scrollTop = scrollTop; tableScroll.scrollLeft = scrollLeft;
    bindAnomalyActionControls($('groups-table'), transfers, tableScroll);
    this._anExAm = am;
    $('groups-table').querySelectorAll('[data-groups-treated]').forEach(button => button.addEventListener('click', e => {
      e.stopPropagation();
      const tz = button.dataset.groupsTreated;
      if (treated.has(tz)) { treated.delete(tz); openDeferred.delete(tz); } else treated.add(tz);
      this.dirty.add('groups');
      this.renderTab('groups');
      const next = [...$('groups-table').querySelectorAll('[data-groups-treated]')].find(el => el.dataset.groupsTreated === tz);
      if (next) next.focus();
    }));
    const toggleDeferred = tz => {
      if (openDeferred.has(tz)) openDeferred.delete(tz); else openDeferred.add(tz);
      this.dirty.add('groups');
      this.renderTab('groups');
      const next = [...$('groups-table').querySelectorAll('[data-groups-defer-toggle]')].find(el => el.dataset.groupsDeferToggle === tz);
      if (next) next.focus();
    };
    $('groups-table').querySelectorAll('[data-groups-defer-row]').forEach(row => row.addEventListener('click', e => {
      if (e.target.closest('button')) return;
      toggleDeferred(row.dataset.groupsDeferRow);
    }));
    $('groups-table').querySelectorAll('[data-groups-defer-toggle]').forEach(button => button.addEventListener('click', e => {
      e.stopPropagation();
      toggleDeferred(button.dataset.groupsDeferToggle);
    }));
  },

  /** מיון עותק של שורות חריגי השיבוץ לפי עמודה; ללא עמודה נשמר סדר placementAnomalies */
  sortAnomalyRows(rows, col, dir = 1) {
    if (!col) return rows;
    const name = (a, b) => String(a.t.name || '').localeCompare(String(b.t.name || ''), 'he');
    const cls = (a, b) => Util.ord(a.t.gradeKey) - Util.ord(b.t.gradeKey) || natural(a.t.classKey, b.t.classKey);
    const subject = (a, b) => natural(a.subject, b.subject);
    const kind = (a, b) => natural(a.kindLabel, b.kindLabel);
    const countsByTz = new Map();
    if (col === 'count') rows.forEach(r => countsByTz.set(r.tz, (countsByTz.get(r.tz) || 0) + 1));
    const count = (a, b) => (countsByTz.get(a.tz) || 0) - (countsByTz.get(b.tz) || 0);
    const currentKey = r => {
      const ids = [...r.groups.map(g => g.groupId)].sort(natural).map(id => `[${id}]`).join('+');
      const sadin = [...r.sadinGroups.map(g => g.groupId)].sort(natural).map(id => `[${id}]`).join('+');
      return `${ids || 'ללא שיבוץ'}${sadin ? ` / ${sadin}` : ''}`;
    };
    const current = (a, b) => natural(currentKey(a), currentKey(b));
    const chains = {
      name: [name, subject, kind], cls: [cls, name, subject], count: [count, name, subject],
      subject: [subject, kind, cls, name], kind: [kind, subject, cls, name], current: [current, subject, cls, name]
    };
    const chain = chains[col];
    if (!chain) return rows;
    return [...rows].sort((a, b) => {
      for (const cmp of chain) { const v = cmp(a, b); if (v) return v * dir; }
      return 0;
    });
  },

  /** מודל הייצוא ל-Google Sheets: שורות החריגה שנבחרו (סוג חריגה אחד + מקצועות) ומפתח הקבוצות הפעילות בשכבה */
  anomalyExportModel(am) {
    const ex = this.state.anomalyExport;
    const excluded = ex.cat === 'duplicate' ? duplicateSubjects(this).excluded : new Set();
    const catRows = am.rows.filter(r => r.category === ex.cat && !excluded.has(r.subject));
    const subjects = [...new Set(catRows.map(r => r.subject))].sort(natural);
    const picked = subjects.filter(s => !ex.excluded.includes(s));
    const groupName = g => { const full = Store.groups.get(g.groupId); return (full && full.name) || g.subject || ''; };
    const seen = new Set();
    const rows = catRows.filter(r => {
      const key = `${r.tz}|${r.subject}`;
      if (!picked.includes(r.subject) || seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => Util.ord(a.t.gradeKey) - Util.ord(b.t.gradeKey) || natural(a.t.classKey, b.t.classKey) ||
      a.t.name.localeCompare(b.t.name, 'he') || natural(a.subject, b.subject));
    const grade = this.state.filters.grade;
    const reference = [];
    if (rows.length) Store.groups.forEach(g => {
      if (!g.inFile || (grade !== 'all' && g.gradeKey !== grade)) return;
      const inScope = ex.cat === 'missing_major' ? GroupAnalyzer.isMajorGroup(g) : picked.includes(GroupAnalyzer.categoryOf(g).label);
      if (inScope) reference.push([String(g.groupId), GroupAnalyzer.categoryOf(g).label, g.name || g.subject || '']);
    });
    reference.sort((a, b) => natural(a[0], b[0]));
    const label = ANOMALY_EXPORT_TYPES.find(([key]) => key === ex.cat)[1];
    const date = new Date().toLocaleDateString('en-CA');
    return {
      subjects, picked, count: rows.length,
      payload: {
        title: `שיבוצים לתיקון - ${grade === 'all' ? 'כל השכבות' : `שכבת ${Util.gl(grade)}`} - ${label} (${date})`,
        headers: ANOMALY_EXPORT_HEADERS,
        rows: rows.map(r => [r.t.name, Config.classLabel(r.t.classKey), r.subject,
          r.category === 'duplicate' ? r.groups.map(g => `${g.groupId} (${groupName(g)})`).join(' | ') : 'חסר שיבוץ', '']),
        groupReference: reference,
        aiPrompt: ANOMALY_EXPORT_PROMPT
      }
    };
  },

  /** גובה הכותרת הדביקה (סרגל + כרטיסים) נמדד ומועבר ל-CSS כדי שכותרות העמודות ידבקו מתחתיה */
  syncGroupsHeadHeight() {
    const head = $('groups-head'), table = $('groups-table');
    if (head && table) table.style.setProperty('--groups-head-h', `${head.offsetHeight}px`);
  },

  /** בדיקת קבוצת יעד ותפוסה: כל קבוצות המקצוע לחניך – תפוסה, התאמה לכיתת האם, הרכב ורשימה שמית */
  openTargetGroupInspector(tz, subjectName) {
    const m = GroupAnalyzer.targetGroupInspector(tz, subjectName);
    if (!m) return;
    const t = m.t, room = Config.classLabel(t.classKey);
    const groupTxt = g => `<span dir="ltr">[${E(g.groupId)}]</span> ${E(g.teacher || 'ללא מורה')}`;
    const statusLine = (m.current.length ? `רשום כיום ב: ${m.current.map(groupTxt).join(', ')}` : m.isMajor ? 'ללא מגמה רשומה' : 'ללא שיבוץ') +
      (m.sadin.length ? ` · ציונים בסדין ב: ${m.sadin.map(groupTxt).join(', ')}` : '');
    const card = g => {
      const comp = g.composition.map(c => `<bdi dir="rtl">${E(Config.classLabel(c.classKey))}</bdi> (${c.n})`).join(', ');
      const roster = g.members.map(x => `<li class="${x.sameRoom ? 'ti-same' : ''} ${x.self ? 'font-bold' : ''}">${E(x.t.name)} <span class="text-slate-500"><bdi dir="rtl">${E(Config.classLabel(x.t.classKey))}</bdi></span>${x.self ? ' (החניך)' : ''}</li>`).join('');
      return `<article class="ti-card ${g.enrolled ? 'is-current' : ''}">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="font-bold text-[#355747]">${E(g.subject)} • ${E(g.teacher || 'ללא מורה')} <span dir="ltr">[${E(g.groupId)}]</span></div>
            <div class="flex flex-wrap items-center gap-1.5 mt-1">
              ${g.homeroomN > 0 ? `<span class="ti-match">★ ${g.homeroomN} מכיתתו</span>` : ''}
              ${g.enrolled ? '<span class="ti-tag">הקבוצה הרשומה כיום</span>' : g.inSadin ? '<span class="ti-tag sadin">מקבל בה ציונים בסדין</span>' : ''}
            </div>
          </div>
          <div class="text-sm font-semibold text-[#355747] whitespace-nowrap">${g.total} חניכים</div>
        </div>
        ${comp ? `<div class="text-xs text-slate-600 mt-1.5">הרכב: ${comp}</div>` : ''}
        <details class="ti-roster mt-2"><summary>רשימת חניכים בקבוצה</summary><ul class="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-x-4 text-xs leading-5">${roster || '<li class="text-slate-500">אין חניכים</li>'}</ul></details>
      </article>`;
    };
    const others = m.otherGrades.length ? `<details class="mt-3"><summary class="cursor-pointer font-semibold text-[#355747]">${m.isMajor ? 'קבוצות מגמה' : 'קבוצות במקצוע'} בשכבות אחרות (${m.otherGrades.length})</summary><div class="space-y-2 mt-2">${m.otherGrades.map(card).join('')}</div></details>` : '';
    this.openModal(`
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-lg font-bold text-[#355747]">${E(m.subject)} • ${E(t.name)} (<bdi dir="rtl">${E(room)}</bdi>)</h3>
          <div class="text-xs text-slate-600 mt-0.5">${statusLine}</div>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-act="closeModal" aria-label="סגירה">סגירה</button>
      </div>
      <div class="space-y-2 mt-3">${m.sameGrade.map(card).join('') || `<div class="text-sm text-slate-500">${m.isMajor ? 'לא נמצאו קבוצות מגמה בשכבת החניך' : 'לא נמצאו קבוצות במקצוע זה בשכבת החניך'}</div>`}</div>
      ${others}`, true);
  },

  studentMap(el) {
    const t = Store.trainees.get(el.dataset.tz);
    if (!t) return;
    const ps = popoverState(this);
    const fromTable = !!(el.closest && el.closest('#groups-table'));
    ps.source = fromTable ? 'table' : 'single';
    ps.scope = 'anomalies';
    ps.list = fromTable && ps.tableTzs.includes(t.tz) ? [...ps.tableTzs] : [t.tz];
    ps.openTileKey = null;
    this.state.studentMapTz = t.tz;
    this._studentMapTrigger = el;
    GroupsView.renderStudentMapPopover.call(this, true);
  },

  studentMapReview(el) {
    const ps = popoverState(this);
    const list = this.filtered();
    const am = this.placementAnomaliesModel(list);
    const reviewTzs = reviewAnomalyTzs(this, am);
    ps.reviewTzs = reviewTzs;
    const hasHomeroom = !!(this.state.filters.cls && this.state.filters.cls !== 'all');
    let queue = reviewTzs, scope = 'anomalies';
    if (!queue.length && hasHomeroom) {
      queue = list.slice().sort(byTraineeName).map(t => t.tz);
      scope = 'all';
    }
    if (!queue.length) return;
    ps.source = 'review';
    ps.scope = scope;
    ps.list = [...queue];
    ps.openTileKey = null;
    this.state.studentMapTz = ps.list[0];
    this._studentMapTrigger = el;
    GroupsView.renderStudentMapPopover.call(this, true);
  },

  studentMapNav(el) {
    const dir = Number(el.dataset.dir) || 0;
    if (!dir) return;
    GroupsView.studentMapStep.call(this, dir);
  },

  studentMapStep(dir) {
    const ps = popoverState(this);
    const idx = ps.list.indexOf(this.state.studentMapTz);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= ps.list.length) return;
    this.state.studentMapTz = ps.list[nextIdx];
    ps.openTileKey = null;
    GroupsView.renderStudentMapPopover.call(this, false);
  },

  studentMapScope(el) {
    const ps = popoverState(this);
    const nextScope = el.dataset.scope === 'all' ? 'all' : 'anomalies';
    if (ps.scope === nextScope) return;
    const list = this.filtered();
    ps.scope = nextScope;
    ps.openTileKey = null;
    if (nextScope === 'all') {
      ps.list = list.slice().sort(byTraineeName).map(t => t.tz);
    } else {
      const am = this.placementAnomaliesModel(list);
      ps.reviewTzs = reviewAnomalyTzs(this, am);
      ps.list = [...ps.reviewTzs];
    }
    if (ps.list.length && !ps.list.includes(this.state.studentMapTz)) {
      this.state.studentMapTz = ps.list[0];
    }
    GroupsView.renderStudentMapPopover.call(this, false);
  },

  studentMapTile(el) {
    const ps = popoverState(this);
    const key = el.dataset.tileKey || '';
    ps.openTileKey = ps.openTileKey === key ? null : key;
    GroupsView.renderStudentMapPopover.call(this, false);
  },

  /** סוגר את חלונית מפת השיבוצים; restoreFocus מחזיר את המיקוד לכפתור שפתח אותה */
  closeStudentMap(restoreFocus = true) {
    const was = this.state.studentMapTz;
    this.state.studentMapTz = null;
    popoverState(this).openTileKey = null;
    const box = $('groups-student-map');
    if (box) { box.innerHTML = ''; box.classList.add('hidden'); }
    const trigger = this._studentMapTrigger;
    this._studentMapTrigger = null;
    if (was && restoreFocus && trigger && trigger.isConnected) trigger.focus();
  },

  /**
   * מודל "מפת שיבוצים": עונה רק על השאלה אם החניך משובץ נכון בכל מקצוע. ללא ציונים, סדין או זכאות.
   * status לכל מקצוע: ok (תקין) / warn (לבדיקה: כפול, חריג שכבה, בודד מכיתתו) / missing (ללא שיבוץ: חסר שיבוץ או מגמה).
   * כפילות במקצוע שגרתי (חינוך / מגדר / מפגש בוקר) אינה חריגה כשההצגה שלהן כבויה; חריגות סדין טהורות אינן חלק מהמפה.
   */
  studentMapModel(tz) {
    const m = GroupAnalyzer.studentPlacementMap(tz);
    if (!m) return null;
    const showRoutine = !!this.state.showRoutineDuplicates;
    const dismissed = Config.data.dismissedGroupAnomalies || {};
    const rawAnomalies = GroupAnalyzer.placementAnomalies([m.t]).rows;
    const activeAnomalies = rawAnomalies.filter(row =>
      !dismissed[GroupAnalyzer.anomalyKey(row)] && (showRoutine || !row.isRoutineDuplicate));
    const isDismissedIssue = (r, issue) => {
      const kind = issue.kind === 'missing' ? 'none' : issue.kind;
      const matches = rawAnomalies.filter(a =>
        a.kind === kind && (kind === 'nomajor' ? r.key === 'major:none' : a.subject === r.label));
      return matches.length > 0 && matches.every(a => !!dismissed[GroupAnalyzer.anomalyKey(a)]);
    };
    const groupNum = g => {
      const full = Store.groups.get(g.groupId) || g;
      return (typeof GroupTransfers !== 'undefined' && GroupTransfers.extractGroupNumber(full)) || g.groupId;
    };
    const fmtGroup = g => `${g.teacher || 'ללא מורה'} [${groupNum(g)}]`;
    const REASON = { missing: 'אין קבוצה', nomajor: 'ללא מגמה', dup: i => `כפול (${i.count} קבוצות)`, grade: 'קבוצה משכבה אחרת', outlier: 'בודד מכיתתו' };
    const reasonOf = i => typeof REASON[i.kind] === 'function' ? REASON[i.kind](i) : (REASON[i.kind] || i.text);
    const tiles = [];
    m.rows.forEach(r => {
      const groups = r.enrolled.filter(g => g.inFile);
      const regularGroups = groups.filter(g => !g.reinforcement);
      const issues = r.issues.filter(i =>
        i.kind !== 'sadin' && !(i.kind === 'dup' && r.routine && !showRoutine) && !isDismissedIssue(r, i));
      const status = issues.some(i => i.kind === 'missing' || i.kind === 'nomajor') ? 'missing' : issues.length ? 'warn' : groups.length ? 'ok' : '';
      if (!status) return;
      const main = groups.find(g => !g.reinforcement) || groups[0];
      const teacher = (main && main.teacher) || '';
      const sub = status === 'ok' ? (teacher || 'ללא מורה') : issues.map(reasonOf).join(' · ');
      let meta = '';
      if (status === 'warn') {
        if (issues.some(i => i.kind === 'dup')) {
          meta = (regularGroups.length ? regularGroups : groups).map(fmtGroup).join(' · ');
        } else {
          const flagged = groups.filter(g => g.diag?.some(d => d.kind === 'outlier' || d.kind === 'grade'));
          const source = flagged.length ? flagged : (main ? [main] : []);
          meta = source.map(fmtGroup).join(' · ');
        }
      }
      const anomalies = activeAnomalies.filter(a =>
        a.kind !== 'sadin' && (r.key === 'major:none' ? a.kind === 'nomajor' : a.subject === r.label));
      tiles.push({ key: r.key, label: r.label, subject: r.key === 'major:none' ? GroupAnalyzer.MAJOR_KEY : r.label, status, sub, meta, teacher, groups, issues, anomalies });
    });
    const counts = { ok: 0, warn: 0, missing: 0 };
    tiles.forEach(x => { counts[x.status]++; });
    const problems = counts.warn + counts.missing;
    const verdict = !tiles.length ? null : !problems ? { cls: 'ok', text: 'הכול תקין' } :
      !counts.missing && counts.ok >= counts.warn ? { cls: 'mostly', text: 'רוב השיבוצים תקינים' } : { cls: 'attention', text: 'דורש טיפול' };
    return { t: m.t, tiles, counts, verdict };
  },

  /** חלונית צפה קומפקטית "מפת שיבוצים": כותרת, פס ניווט יציב, שלושה מונים ורשת אריחי מקצועות עם פעולות ישירות */
  renderStudentMapPopover(focus = false) {
    const box = $('groups-student-map');
    if (!box) return;
    const tz = this.state.studentMapTz, t = tz ? Store.trainees.get(tz) : null;
    if (!t) { this.state.studentMapTz = null; box.innerHTML = ''; box.classList.add('hidden'); return; }
    const ps = popoverState(this);
    if (!ps.list.includes(t.tz)) ps.list = [t.tz];
    const transfers = transferState(this);
    const ICON = { ok: '✓', warn: '!', missing: '−' };
    const STATUS_TEXT = { ok: 'משובץ כראוי', warn: 'לבדיקה', missing: 'ללא שיבוץ' };
    const unknown = !SignalEngine.prerequisitesFor(t.gradeKey).hasGroups;
    const m = unknown ? null : GroupsView.studentMapModel.call(this, tz);
    if (!m || !m.tiles.some(x => x.key === ps.openTileKey && x.status !== 'ok')) ps.openTileKey = null;
    let body;
    if (unknown) body = `<p class="sm-note">${UI.signalBadge('placement.unknown')}</p>`;
    else if (!m || !m.tiles.length) body = '<p class="sm-note">לא נמצאו שיבוצים לחניך זה</p>';
    else {
      const majorsByGrade = new Map();
      const majorsFor = row => {
        if (row.kind !== 'nomajor') return undefined;
        if (!majorsByGrade.has(row.t.gradeKey)) majorsByGrade.set(row.t.gradeKey, majorChoices(row));
        return majorsByGrade.get(row.t.gradeKey);
      };
      const tile = x => {
        const tip = x.status !== 'ok' && x.teacher ? `השוואת קבוצות במקצוע ${x.label} · מורה: ${x.teacher}` : `השוואת קבוצות במקצוע ${x.label}`;
        if (x.status === 'ok') {
          return `<button type="button" class="sm-tile sm-tile-ok" data-act="inspectGroups" data-tz="${E(t.tz)}" data-subject="${E(x.subject)}" title="${E(tip)}" aria-label="${E(`${x.label}: ${STATUS_TEXT[x.status]} · ${x.sub}`)}">
            <span class="sm-tile-top"><span class="sm-tile-name">${E(x.label)}</span><span class="sm-icon sm-icon-ok" aria-hidden="true">${ICON.ok}</span></span>
            <span class="sm-tile-sub">${E(x.sub)}</span></button>`;
        }
        const isOpen = ps.openTileKey === x.key;
        const openReqs = x.anomalies.map(row => openAnomalyRequest(row, majorsFor(row)));
        const sent = x.anomalies.length > 0 && openReqs.every(Boolean);
        const sentLabel = sent
          ? (openReqs.some(r => r.sheetSyncStatus === 'pending') ? 'בדרך לגיליון…'
            : openReqs.every(r => r.sheetSyncStatus === 'synced') ? 'בגיליון לטיפול'
            : 'נשלח למזכירה')
          : '';
        const actionsHtml = isOpen ? `<div class="sm-tile-body">
          ${x.anomalies.map(row => anomalyActions(row, transfers, majorsFor(row))).join('')}
          ${!transfers.ready ? `<p class="sm-tile-note">${transfers.uid ? 'טוען בקשות מעבר מהענן...' : 'יש להתחבר כדי לשלוח בקשות מעבר'}</p>` : ''}
          <div class="sm-tile-foot"><button type="button" class="sm-tile-compare" data-act="inspectGroups" data-tz="${E(t.tz)}" data-subject="${E(x.subject)}">השוואת קבוצות ↗</button></div>
        </div>` : '';
        return `<div class="sm-tile sm-tile-${x.status}${isOpen ? ' is-open' : ''}" data-tile-key="${E(x.key)}" data-subject="${E(x.subject)}">
          <button type="button" class="sm-tile-head" data-act="studentMapTile" data-tile-key="${E(x.key)}" aria-expanded="${isOpen}" title="${E(tip)}" aria-label="${E(`${x.label}: ${STATUS_TEXT[x.status]} · ${x.sub}`)}">
            <span class="sm-tile-top"><span class="sm-tile-name">${E(x.label)}</span><span class="sm-icon sm-icon-${x.status}" aria-hidden="true">${ICON[x.status]}</span></span>
            <span class="sm-tile-sub">${E(x.sub)}</span>
            ${x.meta ? `<span class="sm-tile-meta">${E(x.meta)}</span>` : ''}
            ${sent && !isOpen ? `<span class="sm-tile-sent" role="status">${sentLabel}</span>` : ''}
          </button>${actionsHtml}</div>`;
      };
      const c = m.counts;
      body = `<div class="sm-counts" role="group" aria-label="סיכום שיבוצים">
          <div class="sm-count sm-count-ok"><strong>${c.ok}</strong><span>תקינים</span></div>
          <div class="sm-count sm-count-warn"><strong>${c.warn}</strong><span>לבדיקה</span></div>
          <div class="sm-count sm-count-missing"><strong>${c.missing}</strong><span>ללא שיבוץ</span></div></div>
        <h3 class="sm-section">מפת שיבוצים</h3>
        <div class="sm-grid">${m.tiles.map(tile).join('')}</div>`;
    }
    const verdict = m && m.verdict ? `<span class="sm-verdict sm-verdict-${m.verdict.cls}">${m.verdict.text}</span>` : '';
    const hasHomeroom = !!(this.state.filters.cls && this.state.filters.cls !== 'all');
    const hasClassAnomalies = ps.reviewTzs.length > 0;
    const scopeToggle = hasHomeroom ? `<div class="sm-scope-toggle" role="group" aria-label="היקף דפדוף בכיתה">
      <button type="button" class="sm-scope-btn" data-act="studentMapScope" data-scope="anomalies" aria-pressed="${ps.scope === 'anomalies'}"${hasClassAnomalies ? '' : ' disabled title="אין חריגים בכיתה"'}>חריגים בלבד</button>
      <button type="button" class="sm-scope-btn" data-act="studentMapScope" data-scope="all" aria-pressed="${ps.scope === 'all'}">כל הכיתה</button>
    </div>` : '';
    const idx = ps.list.indexOf(t.tz), total = ps.list.length;
    const navBar = `<div class="sm-nav" role="navigation" aria-label="ניווט בין חניכים">
      <button type="button" class="sm-nav-btn" data-act="studentMapNav" data-dir="-1"${idx <= 0 ? ' disabled' : ''} title="חניך קודם (חץ ימינה)">→ הקודם</button>
      <span class="sm-nav-counter" aria-live="polite">${idx + 1} מתוך ${total}</span>
      <button type="button" class="sm-nav-btn" data-act="studentMapNav" data-dir="1"${idx >= total - 1 ? ' disabled' : ''} title="חניך הבא (חץ שמאלה)">הבא ←</button>
    </div>`;
    box.innerHTML = `<div class="card student-map-popover" role="dialog" aria-label="${E(`מפת שיבוצים · ${t.name}`)}" tabindex="-1" data-tz="${E(t.tz)}">
      <header class="sm-head">
        <div class="sm-title"><h2>${E(t.name)}</h2><p>שכבה ${E(Util.gl(t.gradeKey))} · כיתת אם ${E(Config.classLabel(t.classKey))}</p></div>
        <div class="sm-head-side">${verdict}<button type="button" class="sm-close" data-act="studentMapClose" aria-label="סגירת מפת שיבוצים" title="סגירה">✕</button></div>
      </header>
      ${scopeToggle}
      ${navBar}
      ${body}
      <footer class="sm-foot">
        <button type="button" class="sm-link" data-act="studentMapProfile" data-tz="${E(t.tz)}">מעבר לכרטיס 360°</button>
      </footer></div>`;
    box.classList.remove('hidden');
    bindAnomalyActionControls(box, transfers, box.firstElementChild);
    if (focus) { const pop = box.firstElementChild; if (pop) pop.focus({ preventScroll: true }); }
  },

  groupsRerender() {
    const scrollTop = $('groups-master') ? $('groups-master').scrollTop : 0;
    this.dirty.add('groups');
    this.renderTab('groups');
    if ($('groups-master')) $('groups-master').scrollTop = scrollTop;
    this.scrollActiveGroup();
  },

  scrollActiveGroup() {
    const list = $('groups-master'), active = list && list.querySelector('[aria-pressed="true"]');
    if (!active || list.scrollHeight <= list.clientHeight + 1) return;
    const bounds = list.getBoundingClientRect(), item = active.getBoundingClientRect();
    if (item.top < bounds.top || item.bottom > bounds.bottom) list.scrollTop += item.top - bounds.top - (list.clientHeight - item.height) / 2;
  },

  renderGroupsExplorer() {
    const st = this.state.groups, f = this.state.filters;
    const groups = GroupAnalyzer.explorerModel().groups;
    const lockT = this.lockedTrainee();
    const population = lockT ? [lockT] : this.filtered(false), populationIds = new Set(population.map(t => t.tz));
    const scoped = !!lockT || f.grade !== 'all' || f.cls !== 'all';
    const visible = groups.filter(g => !scoped || g.members.some(m => populationIds.has(m.t.tz)));
    /* סינון מדורג (Cascading): מקצועות נגזרים מהשכבה/כיתה המסוננת, ומורים נגזרים גם מהמקצוע הנבחר */
    const cats = new Map();
    visible.forEach(g => { if (!cats.has(g.cat.key)) cats.set(g.cat.key, { ...g.cat }); });
    const opt = (v, label, current) => `<option value="${E(v)}" ${v === current ? 'selected' : ''}>${E(label)}</option>`;
    const labels = { core: 'מקצועות ליבה', major: 'מגמות', internal: 'פנימי ואחר', other: 'פנימי ואחר' };
    const catList = [...cats.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'he'));
    if (st.subjectKey !== 'all' && !cats.has(st.subjectKey)) { st.subjectKey = 'all'; st.strip = 'all'; }
    setHtml('groupSubjectSelect', opt('all', 'כל המקצועות', st.subjectKey) +
      ['מקצועות ליבה', 'מגמות', 'פנימי ואחר'].map(label => {
        const items = catList.filter(c => labels[c.kind] === label);
        return items.length ? `<optgroup label="${E(label)}">${items.map(c => opt(c.key, c.label, st.subjectKey)).join('')}</optgroup>` : '';
      }).join(''));
    const teachers = new Set();
    visible.forEach(g => {
      if ((st.subjectKey === 'all' || g.cat.key === st.subjectKey) && g.teacher) teachers.add(g.teacher);
    });
    if (st.teacher !== 'all' && !teachers.has(st.teacher)) st.teacher = 'all';
    setHtml('groupTeacherSelect', opt('all', 'כל המורים', st.teacher) +
      [...teachers].sort((a, b) => a.localeCompare(b, 'he')).map(t => opt(t, t, st.teacher)).join(''));

    const cat = cats.get(st.subjectKey);
    this._boardCategory = cat ? cat.label : '';
    const health = cat ? GroupAnalyzer.subjectHealth(cat, groups, population, f.grade !== 'all' || f.cls !== 'all') : null;
    this.renderGroupsStrip(cat, health);
    const hit = t => !!lockT && t.tz === lockT.tz;
    let scope = visible.filter(g => (st.subjectKey === 'all' || g.cat.key === st.subjectKey) && (st.teacher === 'all' || g.teacher === st.teacher));
    const dupGroups = new Set(health ? health.dup.flatMap(d => d.groups.map(g => g.groupId)) : []);
    const strayIds = new Set(health ? health.stray.map(s => `${s.g.groupId}\u0000${s.t.tz}`) : []);
    if (st.strip === 'missing') scope = [];
    if (st.strip === 'dup') scope = scope.filter(g => dupGroups.has(g.groupId));
    if (st.strip === 'stray') scope = scope.filter(g => g.members.some(m => strayIds.has(`${g.groupId}\u0000${m.t.tz}`)));
    scope.sort((a, b) => a.cat.order - b.cat.order || a.subject.localeCompare(b.subject, 'he') || (a.teacher || 'תת').localeCompare(b.teacher || 'תת', 'he') || natural(a.groupId, b.groupId));
    this._explorerView = scope;
    const missing = health && (st.strip === 'all' || st.strip === 'missing') ? health.missing.filter(t => !lockT || hit(t)) : [];
    this._boardMissing = missing;
    if (st.strip === 'missing') st.missingSelected = true;
    if (st.missingSelected && !missing.length && st.strip !== 'missing') st.missingSelected = false;
    if (!scope.some(g => g.groupId === st.groupId)) st.groupId = scope.length ? scope[0].groupId : '';
    if (!scope.length && missing.length) st.missingSelected = true;
    const missingItem = missing.length ? `<button type="button" data-act="gMissing" aria-pressed="${st.missingSelected}"
      class="w-full text-right rounded-xl border border-r-4 py-2 px-3 transition ${st.missingSelected ? 'bg-slate-900 text-white border-slate-900 border-r-rose-400 shadow-lg' : 'bg-white border-slate-300 border-r-rose-600 hover:border-indigo-500 hover:shadow-md text-slate-900'}">
      <span class="font-bold">לא משובצים ל${E(cat.label)}</span><span class="block text-xs mt-1">${missing.length} חניכים</span></button>` : '';
    setHtml('groups-master', missingItem + scope.map(g => this.groupListItem(g, !st.missingSelected && g.groupId === st.groupId)).join('') ||
      '<div class="card p-6 text-center text-slate-700 text-sm">אין קבוצות או חניכים להצגה בסינון הנוכחי</div>');
    if (st.missingSelected) this.renderGroupDetail(null, missing, hit, cat);
    else this.renderGroupDetail(scope.find(g => g.groupId === st.groupId), [], hit, cat);
    this.scrollActiveGroup();
  },

  renderGroupsStrip(cat, h) {
    const box = $('groups-strip'), st = this.state.groups;
    if (!cat || !h) { box.classList.add('hidden'); box.innerHTML = ''; st.strip = 'all'; return; }
    box.classList.remove('hidden');
    const pill = (key, cls, label, value) => `<button type="button" class="gstat ${cls}" data-act="gStrip" data-k="${key}" aria-pressed="${st.strip === key}" title="${E(label)}">
      <span class="text-xs font-bold text-slate-700 truncate">${E(label)}</span><span class="text-sm font-extrabold px-2 py-0.5 rounded bg-slate-100 whitespace-nowrap">${value}</span></button>`;
    box.innerHTML = `<div class="grid grid-cols-2 lg:grid-cols-4 gap-2">${[
      pill('all', 'gstat-ok', '🟢 הכל / משובצים תקין', `${h.ok} מתוך ${h.total} חניכים`),
      pill('missing', 'gstat-bad', `לא משובצים כלל ל${cat.label}`, `${h.missing.length} חניכים`),
      pill('dup', 'gstat-violet', `🔀 רשומים ל-2 קבוצות ב${cat.label}`, `${h.dup.length} חניכים`),
      pill('stray', 'gstat-amber', `חריגי שכבה/כיתה ב${cat.label}`, `${h.stray.length} שיבוצים · ${new Set(h.stray.map(x => x.t.tz)).size} חניכים`)
    ].join('')}</div>`;
  },

  /** הרכב כיתות הקבוצה בקצרה: "יב1: 15, יב2: 12" (עד max כיתות, והשאר כמספר) */
  compositionText(g, max = 4) {
    const parts = g.classes.slice(0, max).map(c => `<bdi dir="rtl">${E(Config.classLabel(c.classKey))}</bdi>: ${c.n}`);
    return parts.join(', ') + (g.classes.length > max ? ` · +${g.classes.length - max}` : '');
  },

  groupListItem(g, selected) {
    const sub = [E(g.subject), g.targetClasses ? `<bdi dir="rtl">${E(g.targetClasses)}</bdi>` : ''].filter(Boolean).join(' • ');
    const badges = selected ? 'bg-white/15 text-white border-white/30' : 'bg-slate-100 text-slate-900 border-slate-300';
    const muted = selected ? 'text-indigo-100' : 'text-slate-700';
    return `<button type="button" data-act="gPick" data-id="${E(g.groupId)}" aria-pressed="${selected}"
      class="w-full text-right rounded-xl border py-2 px-3 transition ${selected ? 'bg-slate-900 text-white border-slate-900 border-r-4 border-r-indigo-400 shadow-lg' : 'bg-white border-slate-300 hover:border-indigo-500 hover:shadow-md text-slate-900'}">
      <span class="flex items-center justify-between gap-2">
        <span class="min-w-0"><span class="text-sm leading-4 font-bold block truncate">${E(g.teacher || 'ללא מורה')}</span><span class="text-xs leading-4 block truncate ${muted}">${sub}</span></span>
        <span class="flex flex-wrap justify-end gap-1 shrink-0"><span class="badge font-mono ${badges}">[${E(g.groupId)}]</span><span class="badge ${badges}">תפוסה: ${g.total} חניכים</span></span>
      </span>
      <span class="block text-[11px] leading-4 mt-1 truncate ${muted}">${g.classes.length ? `הרכב: ${this.compositionText(g)}` : 'אין חניכים רשומים'}${g.anomalyCount ? ` · ${g.anomalyCount} חניכים עם ממצאים` : ''}</span></button>`;
  },

  renderGroupDetail(g, missing, hit, cat) {
    const st = this.state.groups;
    if (!g && !st.missingSelected) return setHtml('groups-detail', '<div class="card p-10 text-center text-slate-700">בחרו קבוצה מהרשימה כדי לראות את הרשימה השמית שלה</div>');
    const members = g ? g.members : missing.map(t => ({ t, diag: [], severity: 9 }));
    const byName = st.rosterSort === 'name';
    const anomalies = byName ? [] : members.filter(m => m.diag.length).sort((a, b) => a.severity - b.severity);
    const rooms = new Map();
    (byName ? [] : members.filter(m => !m.diag.length)).forEach(m => {
      if (!rooms.has(m.t.classKey)) rooms.set(m.t.classKey, []);
      rooms.get(m.t.classKey).push(m);
    });
    const row = m => {
      const t = m.t, count = Store.currentOf(t.tz).reduce((n, e) => n + e.events.length, 0);
      const tint = hit(t) ? 'bg-yellow-100' : m.diag.some(d => d.kind !== 'sadin-other') ? 'an-row' : '';
      const notes = m.diag.map(d => d.kind === 'sadin-other' ? UI.signalBadge('data.sadin_not_enrolled', d.text) : this.flatNote(d.kind === 'outlier' ? 'warn' : 'severe', d.text, d.title)).join('');
      return `<tr class="${tint}"><td class="tz-col">${E(t.tz)}</td><td><button type="button" class="font-semibold text-indigo-800 hover:underline text-right" data-act="openBoardProfile" data-tz="${E(t.tz)}" title="${E(`סדין: ${count} אירועים`)}">${E(t.name)}</button></td>
        <td><bdi dir="rtl">${E(Config.classLabel(t.classKey))}</bdi>${this.overrideBadge(t.tz)}</td><td>${notes || (g ? '<span class="text-emerald-800">✓ תקין</span>' : 'ללא שיבוץ')}</td></tr>`;
    };
    const divider = (text, cls = '') => `<tr class="room-divider ${cls}"><td colspan="4">${text}</td></tr>`;
    const body = byName ? [...members].sort((a, b) => a.t.name.localeCompare(b.t.name, 'he')).map(row).join('') :
      (anomalies.length ? divider(`${anomalies.some(m => m.diag.some(d => d.kind === 'sadin-other')) ? 'ממצאי שיבוץ ואיכות נתונים' : 'חריגי שיבוץ'} בקבוצה זו (${anomalies.length} חניכים)`, 'anomaly-divider') + anomalies.map(row).join('') : '') +
      [...rooms.entries()].map(([key, items]) => divider(`כיתה <bdi dir="rtl">${E(Config.classLabel(key))}</bdi> (${items.length} חניכים)`) + items.map(row).join('')).join('');
    const title = g ? `${E(g.subject)} • ${E(g.teacher || 'ללא מורה')} <span class="font-mono">[${E(g.groupId)}]</span>` : `לא משובצים ל${E(cat ? cat.label : '')}`;
    const declared = g && g.declared != null && g.declared !== g.total ? `<span class="badge tier-3">מוצהר ${g.declared}</span>` : '';
    const sortBtn = (id, label) => `<button type="button" class="chip" data-act="rosterSort" data-sort="${id}" aria-pressed="${(st.rosterSort || 'room') === id}">${label}</button>`;
    setHtml('groups-detail', `<article class="card overflow-hidden lg:h-full lg:flex lg:flex-col lg:min-h-0">
      <header class="bg-gradient-to-l from-slate-900 to-slate-800 text-white px-4 py-2.5 rounded-t-xl flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div><h3 class="text-lg font-bold">${title}</h3>${g && g.targetClasses ? `<div class="text-xs text-indigo-100 mt-1">כיתות יעד: <bdi dir="rtl">${E(g.targetClasses)}</bdi></div>` : ''}</div>
        <div class="flex flex-wrap items-center gap-2"><span class="badge bg-indigo-500 text-white border-indigo-300">תפוסה: ${members.length} חניכים</span>${declared}        ${g && g.reinforcement ? '<span class="badge bg-white/15 text-white border-white/30">תגבור</span>' : ''}</div>
      </header>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1.5 bg-[#FAF7EF] border-b border-[#E6ECE6] text-xs shrink-0">
        ${g && g.classes.length ? `<span class="text-slate-700">הרכב כיתות: ${this.compositionText(g, 12)}</span>` : ''}
        <span class="mr-auto flex items-center gap-1"><span class="text-slate-600">מיון:</span>${sortBtn('room', 'לפי כיתה')}${sortBtn('name', 'לפי שם')}</span>
      </div>
      <div class="sticky-scroll lg:flex-1 lg:min-h-0 overscroll-contain">${signalSummary(members.map(m => m.t), { unmatchedList: [] }, this.state.sim, this.state.showRoutineDuplicates)}<table class="grid w-full"><thead><tr><th>ת.ז</th><th>שם חניך</th><th>כיתת אם</th><th>חיווי בקרה</th></tr></thead>
      <tbody>${body || '<tr><td colspan="4" class="text-center text-slate-700 py-6">אין חניכים להצגה</td></tr>'}</tbody></table></div></article>`);
  },

  /** ממצא שטוח: טקסט בלבד בלי רקע, מסגרת או ריפוד; חמור בבורדו, בינוני בענבר. כל ממצא בשורה משלו */
  flatNote(level, text, title = '') {
    return `<span class="block text-xs font-medium ${level === 'severe' ? 'text-rose-900' : 'text-amber-800'}"${title ? ` title="${E(title)}"` : ''}>${E(text)}</span>`;
  },

  };
})();
