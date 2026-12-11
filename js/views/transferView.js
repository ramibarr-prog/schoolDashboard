const TransferView = (() => {
  const E = Util.esc;
  const TEACHER_KEY = 'sd.transfer.teacherName';
  const state = {
    index: null, requests: [], requestsReady: false, requestsError: '',
    step: 1, student: null, from: new Set(), to: new Set(), drafts: [],
    query: '', allGrades: false, teacher: '', editingName: false,
    busy: false, error: '', message: '', wizard: false, route: '', targetPhase: false,
    done: false, transitioning: false, choosingTeacher: false,
    teacherQuery: '', groupKey: '', removals: new Set(), additions: [],
    addOpen: false, addQuery: '', addAllGrades: false, lastSummary: null,
    digestExpanded: false, digestSaved: false, digestBusy: false
  };
  let root, mobile = false, unsubscribes = [], generation = 0, portalRefreshStarted = false, leaveTimer = null, digestSavedTimer = null;
  const routes = {
    swap: { label: 'החלפת קבוצה', description: 'יציאה מקבוצה קיימת וכניסה לקבוצה חלופית' },
    add: { label: 'הוספה לקבוצה', description: 'שיבוץ לקבוצה חדשה, ללא יציאה מקבוצה קיימת' },
    remove: { label: 'הסרה מקבוצה', description: 'פרישה מקבוצה קיימת, ללא כניסה לקבוצה אחרת' }
  };
  const button = (action, label, primary = false, disabled = false) => `<button type="button" data-transfer="${action}" class="btn ${primary ? 'btn-primary' : 'btn-ghost'}"${state.busy || disabled ? ' disabled' : ''}>${label}</button>`;
  const selectingSource = () => state.route === 'remove' || (state.route === 'swap' && !state.targetPhase);
  const currentSelection = () => selectingSource() ? state.from : state.to;
  const groupMap = () => new Map((state.index?.groups || []).map(g => [g.key, g]));
  const studentMap = () => new Map((state.index?.students || []).map(s => [s.sid, s]));
  const open = request => ['pending', 'partial'].includes(request.status);

  function catalogTeachers() {
    const names = new Set();
    for (const group of state.index?.groups || []) {
      const name = String(group.teacher || '').trim();
      if (name) names.add(name);
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'he'));
  }

  function groupStudents(group) {
    if (!group) return [];
    const sids = Array.isArray(group.studentSids) ? new Set(group.studentSids) : null;
    return (state.index?.students || [])
      .filter(s => (sids ? sids.has(s.sid) : s.groupKeys.includes(group.key)))
      .sort((a, b) => a.name.localeCompare(b.name, 'he') || a.sid.localeCompare(b.sid));
  }

  function groupMeta(group, count) {
    const countText = count === 1 ? 'חניך אחד' : `${count} חניכים`;
    return [
      group.groupNum ? `קבוצה ${group.groupNum}` : '',
      group.grade ? `שכבת ${Util.gl(group.grade)}` : '',
      countText
    ].filter(Boolean).join(' · ');
  }

  function fail(error) {
    console.error('Group transfers', error);
    clearTimeout(leaveTimer);
    state.transitioning = false;
    const message = error.message || 'שירות המעברים אינו זמין';
    state.error = mobile ? message.replace(/באינדקס/g, 'ברשימת החניכים והקבוצות') : message;
    render();
  }

  function resetStudent() {
    state.step = 1; state.student = null; state.from = new Set(); state.to = new Set();
    state.query = ''; state.allGrades = false;
    state.route = ''; state.targetPhase = false; state.done = false;
  }

  function resetMobileGroup() {
    state.groupKey = '';
    state.removals = new Set();
    state.additions = [];
    state.addOpen = false;
    state.addQuery = '';
    state.addAllGrades = false;
  }

  function candidates() {
    const query = Util.norm(state.query).toLocaleLowerCase();
    if (state.step === 1) return (state.index?.students || []).filter(s =>
      !query || Util.norm(s.name).toLocaleLowerCase().includes(query));
    const subjects = new Set([...state.from].map(key => GroupTransfers.subjectKey(groupMap().get(key)?.subject)));
    return (state.index?.groups || []).filter(g =>
      !state.student.groupKeys.includes(g.key) &&
      (state.allGrades || g.grade === state.student.grade) &&
      (!query || Util.norm(`${g.subject} ${g.name} ${g.teacher} ${g.displayLabel}`).toLocaleLowerCase().includes(query)))
      .sort((a, b) => Number(subjects.has(GroupTransfers.subjectKey(b.subject))) - Number(subjects.has(GroupTransfers.subjectKey(a.subject))) ||
        a.displayLabel.localeCompare(b.displayLabel, 'he'));
  }

  function choices() {
    if (state.step === 2) return Object.entries(routes).map(([key, route]) =>
      `<button type="button" class="transfer-route transfer-route-${key}" data-route="${key}"${state.busy ? ' disabled' : ''}><strong>${route.label}</strong><span>${route.description}</span></button>`).join('');
    if (state.step === 1) return candidates().map(s => {
      const pending = !mobile && state.requests.some(r => r.sid === s.sid && open(r));
      return `<button type="button" class="transfer-choice" data-student="${E(s.sid)}"><strong>${E(s.name)}</strong><span>${E(s.homeroomLabel)}</span>${pending ? '<small class="transfer-tag">כבר קיימת בקשה פתוחה</small>' : ''}</button>`;
    }).join('') || '<p>לא נמצאו חניכים.</p>';
    const groups = selectingSource() ? state.student.groupKeys.map(key => groupMap().get(key)).filter(Boolean) : candidates();
    if (!groups.length) {
      if (!state.index.groups.length) return '<p>עדיין אין קבוצות לימוד במערכת. יש לבקש מההנהלה לייבא קבוצות מהמשו״ב.</p>';
      if (selectingSource()) return '<p>אין לחניך/ה קבוצות לימוד רשומות להסרה.</p>';
      if (state.index.groups.every(g => state.student.groupKeys.includes(g.key)))
        return '<p>החניך/ה כבר רשום/ה לכל קבוצות הלימוד הזמינות.</p>';
      return `<p>לא נמצאו קבוצות התואמות לחיפוש ולסינון. ניקוי החיפוש יציג קבוצות יעד מכל השכבות.</p>${button('clear-search', 'ניקוי חיפוש')}`;
    }
    const selected = currentSelection();
    return groups.map(g => {
      const title = GroupTransfers.formatGroupHumanLabel(g, { includeTeacher: false });
      const detail = [g.teacher, g.grade ? `שכבת ${Util.gl(g.grade)}` : ''].filter(Boolean).join(' · ');
      const copy = mobile ? `<span class="transfer-group-copy"><strong>${E(title)}</strong><small>${E(detail)}</small></span>` :
        `<span>${E(GroupTransfers.buildGroupDisplayLabel(g))}</span>`;
      return `<label class="transfer-choice${selected.has(g.key) ? ' selected' : ''}"><input type="checkbox" data-group="${E(g.key)}"${selected.has(g.key) ? ' checked' : ''}${state.busy ? ' disabled' : ''}>${copy}</label>`;
    }).join('');
  }

  function summary() {
    const groups = groupMap();
    const label = key => groups.has(key) ? GroupTransfers.buildGroupDisplayLabel(groups.get(key)) : key;
    return state.drafts.map((draft, i) => `<article class="transfer-summary"><h3>${E(draft.student.name)} · ${E(draft.student.homeroomLabel)}</h3>
      <span class="transfer-route-tag transfer-route-${draft.route}">${routes[draft.route].label}</span>
      ${draft.from.map(key => `<p class="transfer-summary-row transfer-summary-from"><span class="transfer-dir-badge transfer-dir-from">יוצא מ־</span><span>${E(label(key))}</span></p>`).join('')}
      ${draft.to.map(key => `<p class="transfer-summary-row transfer-summary-to"><span class="transfer-dir-badge transfer-dir-to">נכנס ל־</span><span>${E(label(key))}</span></p>`).join('')}
      <button type="button" class="btn btn-ghost" data-edit-draft="${i}"${state.busy ? ' disabled' : ''}>עריכת בחירה</button></article>`).join('');
  }

  function desktopWizard(extraStageClass = '') {
    const nameForm = !state.teacher || state.editingName;
    const ready = !nameForm && Boolean(state.index);
    const names = ['איתור חניך', 'בחירת סוג העדכון', 'בחירת קבוצות', 'סיכום ושליחה'];
    const heading = `<header><h1>מעברי קבוצות לימוד</h1><p>${E(state.teacher)}</p>${state.teacher ? button('edit-name', 'עריכת שם המורה') : ''}</header>`;
    const stageClass = extraStageClass ? `transfer-stage ${extraStageClass}` : 'transfer-stage';
    const stepsHtml = ready ? `<ol class="transfer-steps" aria-label="שלבי הדיווח">${names.map((name, i) => {
      const complete = state.done || i < state.step - 1;
      const current = !state.done && state.step === i + 1;
      return `<li${complete ? ' class="is-complete"' : ''}${current ? ' aria-current="step"' : ''}>${i + 1}. ${name}</li>`;
    }).join('')}</ol>` : '';
    const stageBody = nameForm
      ? `<form data-teacher-form><label>שם מלא של המורה<input name="teacher" autocomplete="name" value="${E(state.teacher)}" required></label>${button('save-name', 'שמירת שם', true)}</form>`
      : !state.index
        ? `<p>טוען את רשימת החניכים והקבוצות...</p>${button('retry', 'נסה שוב')}`
        : state.done
          ? `<section class="transfer-done"><div class="transfer-done-icon" aria-hidden="true">✓</div><h2>הבקשה נשלחה למזכירה</h2><p>הדיווח נקלט ויועבר לטיפול המזכירה.</p>${button('another', 'דיווח נוסף', true)}</section>`
          : `<h2>שלב ${state.step} — ${names[state.step - 1]}</h2>
            ${state.student && state.step !== 4 ? `<p>${E(state.student.name)} · ${E(state.student.homeroomLabel)}</p>` : ''}
            ${state.step === 1 && state.drafts.length ? button('same-student', `עדכון נוסף עבור ${E(state.drafts[state.drafts.length - 1].student.name)}`) : ''}
            ${state.step === 3 ? `<h3 class="transfer-selection-title"><span class="transfer-route-tag transfer-route-${state.route}">${routes[state.route].label}</span> ${selectingSource() ? 'בחירת קבוצות להוצאה' : 'בחירת קבוצות יעד להוספה'}</h3>` : ''}
            ${state.step === 1 || (state.step === 3 && !selectingSource()) ? `<label>${state.step === 1 ? 'חיפוש לפי שם חניך' : 'חיפוש מקצוע, מורה או קבוצה'}<input type="search" data-transfer-search value="${E(state.query)}" autocomplete="off"></label>` : ''}
            ${state.step === 3 && !selectingSource() ? `<label class="transfer-cross"><input type="checkbox" data-all-grades${state.allGrades ? ' checked' : ''}>הצג גם משכבות אחרות</label>${state.route === 'swap' ? '<p>קבוצות מאותו מקצוע מופיעות ראשונות.</p>' : ''}` : ''}
            ${state.step < 4 ? `<div class="transfer-choices">${choices()}</div>` : summary()}`;
    const actionsHtml = ready && !state.done ? [
      state.step > 1 ? button('back', 'חזרה') : '',
      state.step === 3 ? button('next', state.route === 'swap' && !state.targetPhase ? 'המשך לבחירת קבוצת יעד' : 'המשך לסיכום', true, !currentSelection().size) : '',
      state.step === 4 ? button('another', '+ הוסף עדכון נוסף') + button('send', state.busy ? 'שולח...' : 'שלח למזכירה', true) : ''
    ].join('') : '';
    return `<div class="transfer-wizard" dir="rtl">
      ${heading}
      <p class="transfer-error" role="alert">${E(state.error)}</p><p role="status">${E(state.message)}</p>
      ${stepsHtml}
      <div class="${stageClass}">${stageBody}</div>
      ${ready && !state.done ? `<div class="transfer-actions">${actionsHtml}</div>` : ''}
      ${button('close-wizard', 'סגירת האשף')}
    </div>`;
  }

  function teacherListHtml() {
    const teachers = catalogTeachers();
    if (!teachers.length) return '<p class="transfer-empty-msg">עדיין אין קבוצות לימוד עם מורה משויך בקטלוג.</p>';
    const normQuery = Util.norm(state.teacherQuery).toLocaleLowerCase('he');
    const filtered = normQuery.length >= 2
      ? teachers.filter(name => Util.norm(name).toLocaleLowerCase('he').includes(normQuery))
      : teachers;
    if (!filtered.length) return '<p class="transfer-empty-msg">לא נמצאו מורים התואמים לחיפוש.</p>';
    const counts = new Map();
    for (const group of state.index?.groups || []) {
      const t = String(group.teacher || '').trim();
      if (t) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return filtered.map(name => {
      const count = counts.get(name) || 0;
      const countText = count === 1 ? 'קבוצה אחת' : `${count} קבוצות`;
      return `<button type="button" class="transfer-teacher-card" data-teacher="${E(name)}"${state.busy ? ' disabled' : ''}><strong>${E(name)}</strong><span>${countText}</span></button>`;
    }).join('');
  }

  function addSuggestionsHtml(group) {
    if (!group) return '';
    const enrolled = new Set(groupStudents(group).map(s => s.sid));
    const added = new Set(state.additions);
    const q = Util.norm(state.addQuery).toLocaleLowerCase('he');
    const matches = (state.index?.students || []).filter(s => {
      if (enrolled.has(s.sid) || added.has(s.sid)) return false;
      if (!state.addAllGrades && group.grade && s.grade !== group.grade) return false;
      if (!q) return true;
      return Util.norm(`${s.name} ${s.homeroomLabel}`).toLocaleLowerCase('he').includes(q);
    });
    if (q) {
      matches.sort((a, b) => {
        const aStarts = Util.norm(a.name).toLocaleLowerCase('he').startsWith(q);
        const bStarts = Util.norm(b.name).toLocaleLowerCase('he').startsWith(q);
        if (aStarts !== bStarts) return aStarts ? -1 : 1;
        return a.name.localeCompare(b.name, 'he') || a.sid.localeCompare(b.sid);
      });
    }
    if (!matches.length) return '<p class="transfer-sheet-empty">לא נמצאו חניכים זמינים להוספה.</p>';
    return matches.slice(0, 40).map(s => {
      const detail = [s.homeroomLabel, state.addAllGrades && s.grade ? `שכבת ${Util.gl(s.grade)}` : ''].filter(Boolean).join(' · ');
      return `<button type="button" class="transfer-suggest-item" role="option" data-pick-add="${E(s.sid)}"${state.busy ? ' disabled' : ''}><strong>${E(s.name)}</strong><span>${E(detail)}</span></button>`;
    }).join('');
  }

  function mobileBrandHeader() {
    const logo = document.querySelector('#brandBanner .brand-logo')?.outerHTML || '';
    return `<header class="transfer-brand">
      <div class="transfer-brand-main">${logo}<div class="transfer-brand-copy"><h1>תיכון אתגרי העתיד</h1><p>דיווח מעברי קבוצות</p></div></div>
    </header>`;
  }

  function mobileStageBody(group) {
    if (!state.index) {
      return `<section class="transfer-step-card"><p>טוען את רשימת החניכים והקבוצות...</p>${button('retry', 'נסה שוב')}</section>`;
    }
    if (state.done) {
      const { groupLabel = '', removed = 0, added = 0 } = state.lastSummary || {};
      const parts = [];
      if (removed) parts.push(removed === 1 ? 'הוסר חניך אחד' : `הוסרו ${removed} חניכים`);
      if (added) parts.push(added === 1 ? 'נוסף חניך אחד' : `נוספו ${added} חניכים`);
      return `<section class="transfer-done">
        <div class="transfer-done-icon" aria-hidden="true">✓</div>
        <h2>העדכון נשלח למזכירה</h2>
        ${groupLabel ? `<p class="transfer-done-group">${E(groupLabel)}</p>` : ''}
        <p class="transfer-done-counts">${E(parts.join(' · ') || 'הבקשות נקלטו')}</p>
        <button type="button" class="transfer-primary transfer-done-btn" data-transfer="another-group"${state.busy ? ' disabled' : ''}>עדכון לקבוצה נוספת</button>
      </section>`;
    }
    if (state.step === 1) {
      return `<header class="transfer-heading">
          <h2>מי מדווח/ת?</h2>
          <p>בחרו את שמכם מהרשימה כדי לראות את הקבוצות שלכם.</p>
        </header>
        <label class="transfer-search-field"><input type="search" data-transfer-teacher-search value="${E(state.teacherQuery)}" placeholder="סינון מהיר לפי שם מורה..." autocomplete="off"></label>
        <div class="transfer-teacher-list">${teacherListHtml()}</div>`;
    }
    if (state.step === 2) {
      const myGroups = (state.index.groups || [])
        .filter(g => String(g.teacher || '').trim() === state.teacher)
        .sort((a, b) => a.displayLabel.localeCompare(b.displayLabel, 'he'));
      return `<header class="transfer-heading">
          <div class="transfer-heading-top">
            <h2>הקבוצות שלי</h2>
            <button type="button" class="transfer-quiet" data-transfer="change-teacher"${state.busy ? ' disabled' : ''}>החלף מורה</button>
          </div>
          <div class="transfer-heading-meta"><span class="transfer-reporter-pill">מורה: ${E(state.teacher)}</span></div>
        </header>
        <div class="transfer-group-list">${myGroups.map(g => {
          const title = GroupTransfers.formatGroupHumanLabel(g, { includeTeacher: false });
          const count = groupStudents(g).length;
          return `<button type="button" class="transfer-group-card" data-pick-group="${E(g.key)}"${state.busy ? ' disabled' : ''}><strong>${E(title)}</strong><span>${E(groupMeta(g, count))}</span></button>`;
        }).join('') || '<p class="transfer-empty-msg">לא נמצאו קבוצות לימוד המשויכות למורה זה.</p>'}</div>`;
    }
    if (!group) {
      return `<button type="button" class="transfer-back" data-transfer="back-groups">→ חזרה לקבוצות שלי</button><p class="transfer-empty-msg">הקבוצה שנבחרה אינה זמינה.</p>`;
    }
    const title = GroupTransfers.formatGroupHumanLabel(group, { includeTeacher: false });
    const students = groupStudents(group);
    const studentsBySid = studentMap();
    return `<button type="button" class="transfer-back" data-transfer="back-groups"${state.busy ? ' disabled' : ''}>→ חזרה לקבוצות שלי</button>
      <header class="transfer-heading">
        <h2>${E(title)}</h2>
        <p>${E(groupMeta(group, students.length))}</p>
      </header>
      <div class="transfer-students">${students.map((s, idx) => {
        const marked = state.removals.has(s.sid);
        return `<article class="transfer-student${marked ? ' is-removing' : ''}">
          <span class="transfer-student-name"><span class="transfer-idx">${idx + 1}</span><span class="transfer-student-copy"><strong>${E(s.name)}</strong><small>${E(s.homeroomLabel)}</small></span></span>
          <button type="button" class="${marked ? 'transfer-undo-btn' : 'transfer-remove-btn'}" data-toggle-remove="${E(s.sid)}"${state.busy ? ' disabled' : ''}>${marked ? 'בטל' : 'הסר'}</button>
        </article>`;
      }).join('') || '<p class="transfer-empty-msg">אין חניכים רשומים בקבוצה זו.</p>'}</div>
      ${state.additions.length ? `<section class="transfer-pending-section" aria-label="חניכים שסומנו להוספה">
        <h3 class="transfer-pending-heading">יתווספו לקבוצה (${state.additions.length})</h3>
        <div class="transfer-pending-list">${state.additions.map(sid => {
          const s = studentsBySid.get(sid);
          if (!s) return '';
          return `<article class="transfer-pending-card">
            <span class="transfer-pending-main">
              <span class="transfer-add-badge" aria-hidden="true">+</span>
              <span class="transfer-student-copy"><strong>${E(s.name)}</strong><small>${E(s.homeroomLabel)}</small></span>
            </span>
            <span class="transfer-pending-actions">
              <span class="transfer-status transfer-pending-tag">להוספה לקבוצה</span>
              <button type="button" class="transfer-undo-x" data-remove-add="${E(s.sid)}" aria-label="הסרת ${E(s.name)}"${state.busy ? ' disabled' : ''}>×</button>
            </span>
          </article>`;
        }).join('')}</div>
      </section>` : ''}
      <section class="transfer-add-wrap">
        <button type="button" class="transfer-add-btn" data-transfer="open-add"${state.busy ? ' disabled' : ''}>+ הוספת חניך</button>
      </section>`;
  }

  function mobileBarHtml(group) {
    if (!state.index || state.step !== 3 || state.done || !group) return '';
    const count = state.removals.size + state.additions.length;
    const label = !count
      ? 'בחרו שינויים לשליחה'
      : count === 1
        ? 'שלח עדכון (שינוי 1)'
        : `שלח עדכון (${count} שינויים)`;
    return `<div class="transfer-bar"><button type="button" class="transfer-primary transfer-send-full" data-transfer="send-group"${state.busy || !count ? ' disabled' : ''}>${state.busy ? 'שולח...' : label}</button></div>`;
  }

  function mobileAddModalHtml(group) {
    if (!state.addOpen || state.step !== 3 || state.done || !group) return '';
    const title = GroupTransfers.formatGroupHumanLabel(group, { includeTeacher: false });
    return `<div class="transfer-sheet-backdrop transfer-modal-backdrop" data-transfer="close-add">
      <section class="transfer-modal" role="dialog" aria-modal="true" aria-labelledby="transferAddTitle">
        <div class="transfer-sheet-head">
          <div><span class="transfer-sheet-kicker">${E(title)}</span><h3 id="transferAddTitle">הוספת חניך לקבוצה</h3></div>
          <button type="button" class="transfer-sheet-close" data-transfer="close-add" aria-label="סגירה">×</button>
        </div>
        <label class="transfer-modal-field">חיפוש חניך
          <input type="search" data-transfer-add-search value="${E(state.addQuery)}" placeholder="הקלידו שם חניך..." autocomplete="off">
        </label>
        <label class="transfer-cross"><input type="checkbox" data-transfer-add-all-grades${state.addAllGrades ? ' checked' : ''}>חפש בכל השכבות</label>
        <div class="transfer-suggest-list" role="listbox" aria-label="רשימת חניכים">${addSuggestionsHtml(group)}</div>
        <div class="transfer-modal-actions">
          <button type="button" class="transfer-secondary" data-transfer="close-add">ביטול</button>
        </div>
      </section>
    </div>`;
  }

  function mobileWizard(extraStageClass = '') {
    const group = state.step === 3 && !state.done ? groupMap().get(state.groupKey) : null;
    const stageClass = extraStageClass ? `transfer-stage ${extraStageClass}` : 'transfer-stage';
    return `<div class="transfer-content" dir="rtl">
      ${mobileBrandHeader()}
      <p class="transfer-error" role="alert">${E(state.error)}</p>
      <div class="${stageClass}">${mobileStageBody(group)}</div>
    </div>${mobileBarHtml(group)}${mobileAddModalHtml(group)}`;
  }

  function timestamp(value) {
    const date = value?.toDate?.();
    return date ? `<bdi dir="ltr">${E(`${date.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}, ${date.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false })}`)}</bdi>` : '—';
  }

  function formatDateOnly(value) {
    if (!value) return '';
    const date = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return '';
    return date.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
  }

  function requestRow(request) {
    const normalized = GroupTransfers.normalizeRequest(request);
    const status = normalized.status === 'partial' ? 'pending' : normalized.status;
    const labels = { pending: 'ממתין לקליטה', applied: 'נקלט במשו"ב', cancelled: 'בוטל' };
    const actions = { swap: 'החלפה', add: 'הוספה', remove: 'הסרה' };
    const group = (key, name) => {
      const label = key ? GroupTransfers.formatGroupHumanLabel(name) : '—';
      return `<td class="transfer-group-cell" title="${E(label)}">${E(label)}</td>`;
    };
    const maxReminders = CloudSync.transferDigest?.()?.maxReminders ?? GroupTransfers.DEFAULT_DIGEST.maxReminders;
    const reminderCount = normalized.reminderCount;
    const lastReminded = formatDateOnly(normalized.lastRemindedAt);
    const reminderTip = lastReminded ? `תזכורת אחרונה: ${lastReminded}` : '';
    let reminderBadge = '';
    if (open(normalized) && reminderCount >= maxReminders) {
      reminderBadge = `<span class="transfer-reminder-pill is-due" title="${E(reminderTip || `נשלחו ${reminderCount} תזכורות`)}">ממתין לבדיקה · ${reminderCount} תזכורות</span>`;
    } else if (open(normalized) && reminderCount >= 1) {
      reminderBadge = `<span class="transfer-reminder-meta" title="${E(reminderTip)}">${reminderCount === 1 ? 'תזכורת 1' : `${reminderCount} תזכורות`}${lastReminded ? ` · ${E(lastReminded)}` : ''}</span>`;
    }
    return `<tr class="transfer-row" data-transfer-id="${E(normalized.id)}">
      <td><div class="transfer-student"><strong title="${E(normalized.studentName)}">${E(normalized.studentName)}</strong><span class="transfer-homeroom">${E(GroupTransfers.formatClassLabels(normalized.homeroomLabel))}</span></div></td>
      <td><span class="transfer-route-tag transfer-route-${actions[normalized.action] ? normalized.action : 'unknown'}">${E(actions[normalized.action] || normalized.action)}</span></td>
      ${group(normalized.fromGroupKey, normalized.fromGroupName)}${group(normalized.toGroupKey, normalized.toGroupName)}
      <td class="transfer-report" title="${E(normalized.teacherName)}">${E(normalized.teacherName)} · ${timestamp(normalized.createdAt)}</td>
      <td class="transfer-status-td"><div class="transfer-status-cell"><span class="transfer-status transfer-status-${E(status)}" title="${E(labels[status] || status)}" aria-label="${E(labels[status] || status)}">${E(labels[status] || status)}</span>${reminderBadge}</div></td>
      <td>${open(normalized) ? `<button type="button" class="transfer-cancel" data-cancel="${E(normalized.id)}" aria-label="ביטול בקשה עבור ${E(normalized.studentName)}">ביטול</button>` : timestamp(normalized.appliedAt)}</td>
    </tr>`;
  }

  function requestTable(requests, label, empty) {
    return `<div class="transfer-table-wrap" role="region" aria-label="${E(label)}" tabindex="0">
      <table class="grid transfer-table" aria-label="${E(label)}"><colgroup><col class="transfer-col-student"><col class="transfer-col-action"><col class="transfer-col-group"><col class="transfer-col-group"><col class="transfer-col-report"><col class="transfer-col-status"><col class="transfer-col-update"></colgroup>
        <thead><tr>${['חניך/ה', 'סוג פעולה', 'יוצא/ת מ', 'נכנס/ת ל', 'דיווח', 'סטטוס', 'פעולה / עדכון'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
        <tbody>${requests.map(requestRow).join('') || `<tr><td class="transfer-empty" colspan="7">${empty}</td></tr>`}</tbody>
      </table></div>`;
  }

  function renderTracking() {
    const target = root?.querySelector('[data-transfer-tracking]');
    if (!target) return;
    const sorted = [...state.requests].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    target.innerHTML = `<p class="transfer-error" role="alert">${E(state.requestsError || state.error)}</p><p role="status">${E(state.message)}</p>
      ${state.requestsError ? button('retry', 'טעינה מחדש') : !state.requestsReady ? '<p role="status">טוען בקשות...</p>' : `
      <h2>בקשות פתוחות</h2>${requestTable(sorted.filter(open), 'בקשות פתוחות', 'אין בקשות פתוחות כרגע')}
      <details><summary>יומן ביצוע (${sorted.filter(r => !open(r)).length})</summary>${requestTable(sorted.filter(r => !open(r)), 'יומן ביצוע', 'אין רשומות ביומן הביצוע')}</details>`}`;
  }

  function digestBarHtml() {
    const digest = CloudSync.transferDigest?.() || GroupTransfers.DEFAULT_DIGEST;
    const email = CloudSync._secretaryEmail || '';
    const disabled = state.digestBusy || !CloudSync.configured?.();
    let summaryText = 'השליחה היומית למזכירה מושהית';
    if (digest.autoEmailEnabled) {
      if (!digest.remindersEnabled) {
        summaryText = 'תזכורות כבויות';
      } else {
        const daysText = digest.reminderWorkdays === 1 ? 'יום עבודה אחד' : `${digest.reminderWorkdays} ימי עבודה`;
        const maxText = digest.maxReminders === 1 ? 'תזכורת אחת' : `${digest.maxReminders} תזכורות`;
        summaryText = `תזכורת כל ${daysText}${digest.requireNewerMashovImport ? ' לאחר ייבוא משו״ב' : ''} · עד ${maxText}`;
      }
    }
    const emailHtml = email
      ? `<span class="transfer-digest-email">אל: <bdi dir="ltr">${E(email)}</bdi></span>`
      : '<span class="transfer-digest-email is-missing">לא הוגדרה כתובת מזכירה</span>';
    const drawerHtml = state.digestExpanded ? `<div class="transfer-digest-drawer">
      <label class="transfer-digest-opt"><input type="checkbox" data-digest-toggle="remindersEnabled"${digest.remindersEnabled ? ' checked' : ''}${disabled ? ' disabled' : ''}><span>שליחת תזכורות לבקשות פתוחות</span></label>
      <div class="transfer-digest-stepper">
        <span>תזכורת כל (ימי עבודה)</span>
        <div class="transfer-stepper-ctrl">
          <button type="button" data-digest-step="reminderWorkdays:-1"${disabled || !digest.remindersEnabled || digest.reminderWorkdays <= 1 ? ' disabled' : ''} aria-label="הפחת ימי עבודה">-</button>
          <span class="transfer-stepper-val">${digest.reminderWorkdays}</span>
          <button type="button" data-digest-step="reminderWorkdays:1"${disabled || !digest.remindersEnabled || digest.reminderWorkdays >= 10 ? ' disabled' : ''} aria-label="הוסף ימי עבודה">+</button>
        </div>
      </div>
      <div class="transfer-digest-stepper">
        <span>מקסימום תזכורות</span>
        <div class="transfer-stepper-ctrl">
          <button type="button" data-digest-step="maxReminders:-1"${disabled || !digest.remindersEnabled || digest.maxReminders <= 1 ? ' disabled' : ''} aria-label="הפחת מקסימום תזכורות">-</button>
          <span class="transfer-stepper-val">${digest.maxReminders}</span>
          <button type="button" data-digest-step="maxReminders:1"${disabled || !digest.remindersEnabled || digest.maxReminders >= 5 ? ' disabled' : ''} aria-label="הוסף מקסימום תזכורות">+</button>
        </div>
      </div>
      <label class="transfer-digest-opt"><input type="checkbox" data-digest-toggle="requireNewerMashovImport"${digest.requireNewerMashovImport ? ' checked' : ''}${disabled || !digest.remindersEnabled ? ' disabled' : ''}><span>תזכורת רק לאחר ייבוא משו״ב חדש יותר</span></label>
    </div>` : '';
    return `<section class="transfer-digest-bar" aria-label="שליטה במייל האוטומטי">
      <div class="transfer-digest-row">
        <span class="transfer-digest-status ${digest.autoEmailEnabled ? 'is-active' : 'is-paused'}">
          <span class="transfer-digest-dot" aria-hidden="true"></span>
          <strong>${digest.autoEmailEnabled ? 'מייל אוטומטי פעיל' : 'מייל אוטומטי מושהה'}</strong>
        </span>
        <span class="transfer-digest-summary">${E(summaryText)}</span>
        ${emailHtml}
        <div class="transfer-digest-controls">
          ${state.digestSaved ? '<span class="transfer-digest-saved" role="status">נשמר</span>' : ''}
          <label class="transfer-switch" title="הפעלה או השהיה של המייל האוטומטי">
            <input type="checkbox" data-digest-toggle="autoEmailEnabled"${digest.autoEmailEnabled ? ' checked' : ''}${disabled ? ' disabled' : ''}>
            <span class="transfer-switch-track" aria-hidden="true"></span>
          </label>
          <button type="button" class="transfer-digest-tune" data-transfer="toggle-digest" aria-expanded="${state.digestExpanded ? 'true' : 'false'}">התאמה</button>
        </div>
      </div>
      ${drawerHtml}
    </section>`;
  }

  function renderDigestBar() {
    const target = root?.querySelector('[data-transfer-digest]');
    if (target) target.innerHTML = digestBarHtml();
  }

  async function updateDigest(patch) {
    if (state.digestBusy) return;
    state.digestBusy = true;
    state.error = '';
    renderDigestBar();
    try {
      await CloudSync.setTransferDigest(patch);
      state.digestSaved = true;
      clearTimeout(digestSavedTimer);
      digestSavedTimer = setTimeout(() => {
        state.digestSaved = false;
        renderDigestBar();
      }, 2000);
    } finally {
      state.digestBusy = false;
      renderDigestBar();
      renderTracking();
    }
  }

  function render(extraStageClass = '') {
    if (!root) return;
    if (mobile) root.innerHTML = mobileWizard(extraStageClass);
    else {
      if (!root.querySelector('[data-transfer-tracking]')) root.innerHTML = `<div class="transfer-desktop" dir="rtl">
        <div data-transfer-digest></div>
        <h1>מעברי קבוצות</h1><div class="transfer-actions">
          <div class="sd-share-pill" role="group" aria-label="שיתוף קישור למורים">
            <button type="button" data-transfer="copy" title="העתקת קישור לדיווח מעברי קבוצות"><span aria-hidden="true">🔗</span> קישור למורים</button>
            <span class="sd-share-pill-sep" aria-hidden="true"></span>
            <button type="button" data-transfer="qr" title="קוד QR לשיתוף בוואטסאפ"><span aria-hidden="true">⊞</span> QR</button>
          </div>
          ${button('new', 'דיווח מעבר חדש', true)}
        </div>
        <div data-transfer-wizard></div><div data-transfer-tracking></div></div>`;
      renderDigestBar();
      root.querySelector('[data-transfer-wizard]').innerHTML = state.wizard ? desktopWizard(extraStageClass) : '';
      renderTracking();
    }
  }

  function transitionTo(applyChange) {
    if (state.transitioning) return;
    clearTimeout(leaveTimer);
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stage = root?.querySelector('.transfer-stage');
    if (!mobile || reduced || !stage) {
      applyChange();
      if (root) root.scrollTop = 0;
      render();
      return;
    }
    state.transitioning = true;
    stage.classList.add('is-leaving');
    leaveTimer = setTimeout(() => {
      applyChange();
      state.transitioning = false;
      if (root) root.scrollTop = 0;
      render('is-entering');
      const nextStage = root?.querySelector('.transfer-stage');
      if (nextStage) {
        void nextStage.offsetWidth;
        nextStage.classList.remove('is-entering');
      }
    }, 140);
  }

  function refreshChoices() {
    const target = root?.querySelector('.transfer-choices');
    if (target) target.innerHTML = choices();
  }

  function refreshTeacherList() {
    const target = root?.querySelector('.transfer-teacher-list');
    if (target) target.innerHTML = teacherListHtml();
  }

  function refreshAddSuggestions() {
    const target = root?.querySelector('.transfer-suggest-list');
    if (target) target.innerHTML = addSuggestionsHtml(groupMap().get(state.groupKey));
  }

  function needsPortalRefresh(index) {
    return !mobile && CloudSync.configured() && (!index ? CloudSync.isAdmin() :
      typeof Store !== 'undefined' && Store.groups?.size > 0 && Config.getRows('groupsData').length > 0 &&
      index.groups.some(group => typeof group.groupNum !== 'string' || !Array.isArray(group.studentSids)));
  }

  function refreshPortalIfNeeded() {
    if (portalRefreshStarted || !needsPortalRefresh(state.index)) return;
    portalRefreshStarted = true;
    const current = generation;
    CloudSync._firebase.db.collection('transferPortal').doc('index').get({ source: 'server' }).then(async saved => {
      if (current !== generation || !needsPortalRefresh(saved.exists ? saved.data() : null)) return;
      await CloudSync.refreshTransferPortal();
    }).catch(error => { if (current === generation) fail(error); });
  }

  async function subscribe() {
    const current = ++generation;
    unsubscribes.forEach(fn => fn()); unsubscribes = [];
    portalRefreshStarted = false;
    state.index = null; state.requests = []; state.requestsReady = false; state.requestsError = '';
    render();
    const cloud = CloudSync, user = cloud._firebase?.auth.currentUser;
    if (!user) { render(); return; }
    const db = cloud._firebase.db;
    const error = e => { if (current === generation) fail(e); };
    unsubscribes.push(db.collection('transferPortal').doc('index').onSnapshot(doc => {
      if (current !== generation) return;
      state.index = doc.exists ? doc.data() : null;
      state.error = doc.exists || (!mobile && cloud.isAdmin()) ? '' : 'רשימת החניכים והקבוצות טרם נוצרה. יש לבקש מההנהלה לייבא נתונים.';
      if (mobile && state.index && !state.choosingTeacher && !state.groupKey && !state.done) {
        if (state.teacher && catalogTeachers().includes(state.teacher)) state.step = 2;
        else state.step = 1;
      }
      if (mobile && document.activeElement &&
          (document.activeElement.hasAttribute('data-transfer-teacher-search') ||
           document.activeElement.hasAttribute('data-transfer-add-search'))) {
        return;
      }
      render();
      refreshPortalIfNeeded();
    }, error));
    if (mobile) return;
    unsubscribes.push(GroupTransfers.watchTransferRequests(db, requests => {
      if (current !== generation) return;
      state.requests = requests;
      if (typeof CloudSync !== 'undefined' && !CloudSync._transferWatchStop) CloudSync.transferRequests = requests;
      if (typeof App !== 'undefined' && typeof App.renderTransfersBadge === 'function') App.renderTransfersBadge();
      state.requestsReady = true; state.requestsError = '';
      renderTracking();
    }, e => {
      if (current !== generation) return;
      state.requestsReady = true;
      state.requestsError = 'לא ניתן לטעון את הבקשות כרגע. יש לנסות שוב.';
      error(e);
    }));
  }

  function advance() {
    if (state.step === 3) {
      if (!currentSelection().size) throw new Error('יש לבחור לפחות קבוצה אחת כדי להמשיך');
      if (state.route === 'swap' && !state.targetPhase) {
        transitionTo(() => { state.error = ''; state.query = ''; state.targetPhase = true; });
        return;
      }
      GroupTransfers.normalize(state.student, [...state.from], [...state.to], state.index.groups,
        state.teacher, CloudSync._firebase?.auth.currentUser?.uid);
      transitionTo(() => {
        state.error = ''; state.query = '';
        state.drafts.push({ student: state.student, from: [...state.from], to: [...state.to], route: state.route });
        state.step = 4;
      });
      return;
    }
    state.error = ''; state.query = '';
    render();
  }

  async function action(name) {
    if (state.busy || state.transitioning) return;
    state.error = ''; state.message = '';
    if (name === 'change-teacher') {
      return transitionTo(() => {
        state.choosingTeacher = true;
        state.teacherQuery = '';
        resetMobileGroup();
        state.step = 1;
      });
    } else if (name === 'back-groups') {
      return transitionTo(() => { resetMobileGroup(); state.step = 2; });
    } else if (name === 'open-add') {
      state.addOpen = true; state.addQuery = ''; state.addAllGrades = false;
      render();
      root?.querySelector('[data-transfer-add-search]')?.focus();
      return;
    } else if (name === 'close-add') {
      state.addOpen = false; state.addQuery = '';
    } else if (name === 'another-group') {
      return transitionTo(() => { state.done = false; resetMobileGroup(); state.step = 2; });
    } else if (name === 'send-group') {
      if (!state.removals.size && !state.additions.length) throw new Error('יש לבחור לפחות שינוי אחד לשליחה');
      state.busy = true; render();
      let summaryInfo = null;
      try {
        const doc = await CloudSync._firebase.db.collection('transferPortal').doc('index').get({ source: 'server' });
        if (!doc.exists) throw new Error('רשימת החניכים והקבוצות אינה זמינה');
        const index = doc.data(), uid = CloudSync._firebase.auth.currentUser?.uid;
        const freshGroup = (index.groups || []).find(g => g.key === state.groupKey);
        if (!freshGroup) throw new Error('הקבוצה שנבחרה אינה זמינה');
        const bySid = new Map((index.students || []).map(s => [s.sid, s]));
        const items = [];
        for (const sid of state.removals) {
          const student = bySid.get(sid);
          if (!student) throw new Error('חניך הוסר מהמצבת. יש לדווח מחדש');
          items.push(...GroupTransfers.normalize(student, [state.groupKey], [], index.groups, state.teacher, uid));
        }
        for (const sid of state.additions) {
          const student = bySid.get(sid);
          if (!student) throw new Error('חניך הוסר מהמצבת. יש לדווח מחדש');
          items.push(...GroupTransfers.normalize(student, [], [state.groupKey], index.groups, state.teacher, uid));
        }
        await CloudSync.submitTransfers(items);
        summaryInfo = {
          groupLabel: GroupTransfers.formatGroupHumanLabel(freshGroup, { includeTeacher: false }),
          removed: state.removals.size,
          added: state.additions.length
        };
      } finally { state.busy = false; }
      return transitionTo(() => {
        state.lastSummary = summaryInfo;
        resetMobileGroup();
        state.done = true;
      });
    } else if (name === 'toggle-digest') {
      state.digestExpanded = !state.digestExpanded;
      renderDigestBar();
      return;
    } else if (name === 'save-name') {
      const value = root.querySelector('[name="teacher"]').value.trim();
      if (value.split(/\s+/).length < 2) throw new Error('יש להזין שם מלא (פרטי ומשפחה)');
      localStorage.setItem(TEACHER_KEY, value);
      return transitionTo(() => { state.teacher = value; state.editingName = false; });
    } else if (name === 'edit-name') return transitionTo(() => { state.editingName = true; });
    else if (name === 'clear-search') { state.query = ''; state.allGrades = true; }
    else if (name === 'next') return advance();
    else if (name === 'back') {
      return transitionTo(() => {
        if (state.step === 4) { state.drafts.pop(); state.step = 3; }
        else if (state.step === 3 && state.route === 'swap' && state.targetPhase) state.targetPhase = false;
        else state.step--;
        state.query = '';
      });
    } else if (name === 'another') return transitionTo(() => { resetStudent(); });
    else if (name === 'same-student') {
      const previous = state.drafts[state.drafts.length - 1].student;
      const student = state.index.students.find(s => s.sid === previous.sid);
      if (!student) throw new Error('חניך הוסר מהמצבת. יש לדווח מחדש');
      return transitionTo(() => { resetStudent(); state.student = student; state.step = 2; });
    } else if (name === 'new') { state.wizard = true; resetStudent(); }
    else if (name === 'close-wizard') state.wizard = false;
    else if (name === 'retry') {
      await CloudSync.signInTransfer();
      return subscribe();
    } else if (name === 'copy') {
      const url = new URL(location.href); url.search = '?mode=transfer'; url.hash = '';
      await navigator.clipboard.writeText(url.href);
      state.message = 'הקישור למורים הועתק';
    } else if (name === 'qr') {
      const url = new URL(location.href); url.search = '?mode=transfer'; url.hash = '';
      window.QrShare?.openModal({
        title: 'מעברי קבוצות',
        message: 'קישור לדיווח על מעבר קבוצת לימוד:',
        url: url.href
      });
      return;
    } else if (name === 'send') {
      state.busy = true; render();
      try {
        const doc = await CloudSync._firebase.db.collection('transferPortal').doc('index').get({ source: 'server' });
        if (!doc.exists) throw new Error('רשימת החניכים והקבוצות אינה זמינה');
        const index = doc.data(), uid = CloudSync._firebase.auth.currentUser?.uid;
        const items = state.drafts.flatMap(draft => {
          const student = index.students.find(s => s.sid === draft.student.sid);
          if (!student) throw new Error('חניך הוסר מהמצבת. יש לדווח מחדש');
          return GroupTransfers.normalize(student, draft.from, draft.to, index.groups, state.teacher, uid);
        });
        await CloudSync.submitTransfers(items);
      } finally { state.busy = false; }
      return transitionTo(() => {
        state.drafts = []; resetStudent();
        state.done = true; state.message = '';
      });
    }
    render();
  }

  function bind() {
    root.addEventListener('click', event => {
      const cancel = event.target.closest('[data-cancel]');
      if (cancel) {
        if (window.confirm('לבטל את בקשת המעבר?')) CloudSync.cancelTransfer(cancel.dataset.cancel).catch(fail);
        return;
      }
      if (state.busy || state.transitioning) return;

      const pickedTeacher = event.target.closest('[data-teacher]');
      if (pickedTeacher) {
        const name = pickedTeacher.dataset.teacher;
        try { localStorage.setItem(TEACHER_KEY, name); } catch (e) {}
        transitionTo(() => {
          state.teacher = name;
          state.teacherQuery = '';
          state.choosingTeacher = false;
          resetMobileGroup();
          state.step = 2;
        });
        return;
      }
      const pickedGroup = event.target.closest('[data-pick-group]');
      if (pickedGroup) {
        const key = pickedGroup.dataset.pickGroup;
        transitionTo(() => {
          resetMobileGroup();
          state.groupKey = key;
          state.step = 3;
        });
        return;
      }
      const toggleRemove = event.target.closest('[data-toggle-remove]');
      if (toggleRemove) {
        const sid = toggleRemove.dataset.toggleRemove;
        if (state.removals.has(sid)) state.removals.delete(sid);
        else state.removals.add(sid);
        render();
        return;
      }
      const removeAdd = event.target.closest('[data-remove-add]');
      if (removeAdd) {
        const sid = removeAdd.dataset.removeAdd;
        state.additions = state.additions.filter(id => id !== sid);
        render();
        return;
      }
      const pickAdd = event.target.closest('[data-pick-add]');
      if (pickAdd) {
        const sid = pickAdd.dataset.pickAdd;
        if (!state.additions.includes(sid)) state.additions.push(sid);
        state.addOpen = false;
        state.addQuery = '';
        render();
        return;
      }

      const edit = event.target.closest('[data-edit-draft]');
      if (edit) {
        const index = Number(edit.dataset.editDraft), draft = state.drafts[index];
        const student = state.index.students.find(s => s.sid === draft.student.sid);
        if (!student) { fail(new Error('חניך הוסר מהמצבת. יש לדווח מחדש')); return; }
        transitionTo(() => {
          state.drafts.splice(index, 1);
          state.student = student;
          state.from = new Set(draft.from); state.to = new Set(draft.to); state.step = 3; state.query = '';
          state.route = draft.route; state.targetPhase = false;
          state.error = '';
        });
        return;
      }
      const selected = event.target.closest('[data-student]');
      if (selected) {
        const student = state.index.students.find(s => s.sid === selected.dataset.student);
        if (!student) return;
        transitionTo(() => { resetStudent(); state.student = student; state.step = 2; });
        return;
      }
      const route = event.target.closest('[data-route]');
      if (route) {
        transitionTo(() => {
          state.route = route.dataset.route; state.targetPhase = false;
          state.from.clear(); state.to.clear(); state.query = ''; state.allGrades = false;
          state.step = 3;
        });
        return;
      }
      const digestStep = event.target.closest('[data-digest-step]');
      if (digestStep) {
        const [field, delta] = digestStep.dataset.digestStep.split(':');
        const current = CloudSync.transferDigest?.() || GroupTransfers.DEFAULT_DIGEST;
        updateDigest({ [field]: current[field] + Number(delta) }).catch(fail);
        return;
      }
      const target = event.target.closest('[data-transfer]');
      if (target) {
        if (target.dataset.transfer === 'close-add' &&
            target.classList.contains('transfer-modal-backdrop') &&
            event.target !== target) return;
        action(target.dataset.transfer).catch(fail);
      }
    });
    root.addEventListener('submit', event => {
      event.preventDefault();
      if (state.busy || state.transitioning || mobile) return;
      action('save-name').catch(fail);
    });
    root.addEventListener('input', event => {
      if (event.target.matches('[data-transfer-search]')) { state.query = event.target.value; refreshChoices(); }
      if (event.target.matches('[data-transfer-teacher-search]')) { state.teacherQuery = event.target.value; refreshTeacherList(); }
      if (event.target.matches('[data-transfer-add-search]')) { state.addQuery = event.target.value; refreshAddSuggestions(); }
    });
    root.addEventListener('change', event => {
      if (event.target.matches('[data-group]')) {
        const set = currentSelection(), key = event.target.dataset.group;
        if (event.target.checked) set.add(key); else set.delete(key);
        refreshChoices();
        const next = root.querySelector('[data-transfer="next"]');
        if (next) next.disabled = state.busy || !set.size;
      }
      if (event.target.matches('[data-all-grades]')) { state.allGrades = event.target.checked; refreshChoices(); }
      if (event.target.matches('[data-transfer-add-all-grades]')) { state.addAllGrades = event.target.checked; refreshAddSuggestions(); }
      if (event.target.matches('[data-digest-toggle]')) {
        updateDigest({ [event.target.dataset.digestToggle]: event.target.checked }).catch(fail);
      }
    });
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && state.addOpen) {
        state.addOpen = false; state.addQuery = ''; render();
      }
    });
  }

  function initialize(element, isMobile) {
    root = element; mobile = isMobile;
    try { state.teacher = localStorage.getItem(TEACHER_KEY) || ''; }
    catch (error) { fail(error); }
    if (CloudSync._transferAuthError) state.error = CloudSync._transferAuthError;
    bind(); render();
    window.addEventListener('sd:transfer-auth', () => { subscribe().catch(fail); });
    window.addEventListener('sd:cloud-signedout', () => {
      clearTimeout(leaveTimer); state.transitioning = false;
      unsubscribes.forEach(fn => fn()); unsubscribes = []; generation++;
      state.index = null; state.requests = []; state.requestsReady = false; state.requestsError = '';
      state.drafts = []; state.choosingTeacher = false;
      resetStudent(); resetMobileGroup(); render();
    });
    window.addEventListener('sd:transfer-error', event => fail(new Error(event.detail.message)));
    if (!mobile) {
      window.addEventListener('sd:transfer-digest', () => { renderDigestBar(); renderTracking(); });
      window.addEventListener('sd:secretary-email', () => { renderDigestBar(); });
    }
    subscribe().catch(fail);
  }

  function initMobile() {
    document.documentElement.classList.add('transfer-mode');
    document.body.classList.remove('lg:h-screen', 'lg:overflow-hidden');
    const element = document.createElement('main');
    element.id = 'transferMobile'; document.body.appendChild(element);
    initialize(element, true);
  }

  function renderDesktop() {
    const element = document.getElementById('panel-transfers');
    if (root !== element) initialize(element, false);
    else { render(); if (state.index) refreshPortalIfNeeded(); }
  }

  return { initMobile, renderDesktop };
})();
