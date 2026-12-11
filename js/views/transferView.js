const TransferView = (() => {
  const E = Util.esc;
  const state = { index: null, requests: [], requestsReady: false, requestsError: '', step: 1, student: null, from: new Set(), to: new Set(),
    drafts: [], query: '', allGrades: false, teacher: '', editingName: false, busy: false,
    error: '', message: '', wizard: false, route: '', targetPhase: false, done: false, transitioning: false };
  let root, mobile = false, unsubscribes = [], generation = 0, portalRefreshStarted = false, leaveTimer = null;
  const routes = {
    swap: { label: 'החלפת קבוצה', description: 'יציאה מקבוצה קיימת וכניסה לקבוצה חלופית' },
    add: { label: 'הוספה לקבוצה', description: 'שיבוץ לקבוצה חדשה, ללא יציאה מקבוצה קיימת' },
    remove: { label: 'הסרה מקבוצה', description: 'פרישה מקבוצה קיימת, ללא כניסה לקבוצה אחרת' }
  };
  const button = (action, label, primary = false, disabled = false) => `<button type="button" data-transfer="${action}" class="btn ${primary ? 'btn-primary' : 'btn-ghost'}"${state.busy || disabled ? ' disabled' : ''}>${label}</button>`;
  const selectingSource = () => state.route === 'remove' || (state.route === 'swap' && !state.targetPhase);
  const currentSelection = () => selectingSource() ? state.from : state.to;
  const groupMap = () => new Map((state.index?.groups || []).map(g => [g.key, g]));
  const open = request => ['pending', 'partial'].includes(request.status);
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
  function wizard(extraStageClass = '') {
    const nameForm = !state.teacher || state.editingName;
    const ready = !nameForm && Boolean(state.index);
    const names = ['איתור חניך', 'בחירת סוג העדכון', 'בחירת קבוצות', 'סיכום ושליחה'];
    const stepLabels = mobile ? ['חניך', 'סוג עדכון', 'קבוצות', 'סיכום'] : names;
    const actionTitle = ['בחירת חניך/ה', 'מה תרצה/י לעדכן?',
      selectingSource() ? 'מאילו קבוצות להסיר?' : 'לאילו קבוצות להוסיף?', 'סיכום ושליחה'][state.step - 1];
    const logo = mobile ? document.querySelector('#brandBanner .brand-logo')?.outerHTML || '' : '';
    const heading = mobile ? `<header class="transfer-brand">
      <div class="transfer-brand-main">${logo}<div class="transfer-brand-copy"><h1>תיכון אתגרי העתיד</h1><p>דיווח מעברי קבוצות</p></div></div>
      <button type="button" class="btn transfer-reporter" data-transfer="edit-name" aria-label="עריכת שם המדווח" title="${E(state.teacher || 'הזנת שם המדווח')}"${state.busy ? ' disabled' : ''}><span>${E(state.teacher || 'שם המדווח')}</span><span aria-hidden="true">✎</span></button>
      </header>` : `<header><h1>מעברי קבוצות לימוד</h1><p>${E(state.teacher)}</p>${state.teacher ? button('edit-name', 'עריכת שם המורה') : ''}</header>`;
    const stageClass = extraStageClass ? `transfer-stage ${extraStageClass}` : 'transfer-stage';
    const stepsHtml = ready ? `<ol class="transfer-steps" aria-label="שלבי הדיווח">${stepLabels.map((name, i) => {
      const complete = state.done || i < state.step - 1;
      const current = !state.done && state.step === i + 1;
      return `<li${complete ? ' class="is-complete"' : ''}${current ? ' aria-current="step"' : ''}>${mobile ? `<span class="transfer-step-number">${i + 1}</span><span>${name}</span>` : `${i + 1}. ${name}`}</li>`;
    }).join('')}</ol>` : '';
    const stageBody = nameForm
      ? `<form data-teacher-form><label>שם מלא של המורה<input name="teacher" autocomplete="name" value="${E(state.teacher)}" required></label>${button('save-name', 'שמירת שם', true)}</form>`
      : !state.index
        ? `<p>טוען את רשימת החניכים והקבוצות...</p>${button('retry', 'נסה שוב')}`
        : state.done
          ? `<section class="transfer-done"><div class="transfer-done-icon" aria-hidden="true">✓</div><h2>הבקשה נשלחה למזכירה</h2><p>הדיווח נקלט ויועבר לטיפול המזכירה.</p>${button('another', 'דיווח נוסף', true)}</section>`
          : `<h2>${mobile ? actionTitle : `שלב ${state.step} — ${names[state.step - 1]}`}</h2>
            ${state.student && state.step !== 4 ? `<p>${E(state.student.name)} · ${E(state.student.homeroomLabel)}</p>` : ''}
            ${state.step === 1 && state.drafts.length ? button('same-student', `עדכון נוסף עבור ${E(state.drafts[state.drafts.length - 1].student.name)}`) : ''}
            ${state.step === 3 && mobile ? `<span class="transfer-route-tag transfer-selection-title transfer-route-${state.route}">${routes[state.route].label}</span>` : ''}
            ${state.step === 3 && !mobile ? `<h3 class="transfer-selection-title"><span class="transfer-route-tag transfer-route-${state.route}">${routes[state.route].label}</span> ${selectingSource() ? 'בחירת קבוצות להוצאה' : 'בחירת קבוצות יעד להוספה'}</h3>` : ''}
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
      ${mobile ? '' : button('close-wizard', 'סגירת האשף')}
    </div>`;
  }
  function timestamp(value) {
    const date = value?.toDate?.();
    return date ? `<bdi dir="ltr">${E(`${date.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}, ${date.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false })}`)}</bdi>` : '—';
  }
  function requestRow(request) {
    const status = request.status === 'partial' ? 'pending' : request.status;
    const labels = { pending: 'ממתין לקליטה', applied: 'נקלט במשו"ב', cancelled: 'בוטל' };
    const actions = { swap: 'החלפה', add: 'הוספה', remove: 'הסרה' };
    const group = (key, name) => {
      const label = key ? GroupTransfers.formatGroupHumanLabel(name) : '—';
      return `<td class="transfer-group-cell" title="${E(label)}">${E(label)}</td>`;
    };
    return `<tr class="transfer-row" data-transfer-id="${E(request.id)}">
      <td><div class="transfer-student"><strong title="${E(request.studentName)}">${E(request.studentName)}</strong><span class="transfer-homeroom">${E(GroupTransfers.formatClassLabels(request.homeroomLabel))}</span></div></td>
      <td><span class="transfer-route-tag transfer-route-${actions[request.action] ? request.action : 'unknown'}">${E(actions[request.action] || request.action)}</span></td>
      ${group(request.fromGroupKey, request.fromGroupName)}${group(request.toGroupKey, request.toGroupName)}
      <td class="transfer-report" title="${E(request.teacherName)}">${E(request.teacherName)} · ${timestamp(request.createdAt)}</td>
      <td><span class="transfer-status transfer-status-${E(status)}" title="${E(labels[status] || status)}" aria-label="${E(labels[status] || status)}">${E(labels[status] || status)}</span></td>
      <td>${open(request) ? `<button type="button" class="transfer-cancel" data-cancel="${E(request.id)}" aria-label="ביטול בקשה עבור ${E(request.studentName)}">ביטול</button>` : timestamp(request.appliedAt)}</td>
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
  function render(extraStageClass = '') {
    if (!root) return;
    if (mobile) root.innerHTML = wizard(extraStageClass);
    else {
      if (!root.querySelector('[data-transfer-tracking]')) root.innerHTML = `<div class="transfer-desktop" dir="rtl">
        <h1>מעברי קבוצות</h1><div class="transfer-actions">
          <div class="sd-share-pill" role="group" aria-label="שיתוף קישור למורים">
            <button type="button" data-transfer="copy" title="העתקת קישור לדיווח מעברי קבוצות"><span aria-hidden="true">🔗</span> קישור למורים</button>
            <span class="sd-share-pill-sep" aria-hidden="true"></span>
            <button type="button" data-transfer="qr" title="קוד QR לשיתוף בוואטסאפ"><span aria-hidden="true">⊞</span> QR</button>
          </div>
          ${button('new', 'דיווח מעבר חדש', true)}
        </div>
        <div data-transfer-wizard></div><div data-transfer-tracking></div></div>`;
      root.querySelector('[data-transfer-wizard]').innerHTML = state.wizard ? wizard(extraStageClass) : '';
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
    }, 120);
  }
  function refreshChoices() {
    const target = root?.querySelector('.transfer-choices');
    if (target) target.innerHTML = choices();
  }
  function needsPortalRefresh(index) {
    return !mobile && CloudSync.configured() && (!index ? CloudSync.isAdmin() :
      typeof Store !== 'undefined' && Store.groups?.size > 0 && Config.getRows('groupsData').length > 0 &&
      index.groups.some(group => typeof group.groupNum !== 'string'));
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
      render();
      refreshPortalIfNeeded();
    }, error));
    if (mobile) return;
    unsubscribes.push(GroupTransfers.watchTransferRequests(db, requests => {
      if (current !== generation) return;
      state.requests = requests;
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
    if (name === 'save-name') {
      const value = root.querySelector('[name="teacher"]').value.trim();
      if (value.split(/\s+/).length < 2) throw new Error('יש להזין שם מלא (פרטי ומשפחה)');
      localStorage.setItem('sd.transfer.teacherName', value);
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
      const target = event.target.closest('[data-transfer]');
      if (target) action(target.dataset.transfer).catch(fail);
    });
    root.addEventListener('submit', event => {
      event.preventDefault();
      if (state.busy || state.transitioning) return;
      action('save-name').catch(fail);
    });
    root.addEventListener('input', event => {
      if (event.target.matches('[data-transfer-search]')) { state.query = event.target.value; refreshChoices(); }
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
    });
  }
  function initialize(element, isMobile) {
    root = element; mobile = isMobile;
    try { state.teacher = localStorage.getItem('sd.transfer.teacherName') || ''; }
    catch (error) { fail(error); }
    if (CloudSync._transferAuthError) state.error = CloudSync._transferAuthError;
    bind(); render();
    window.addEventListener('sd:transfer-auth', () => { subscribe().catch(fail); });
    window.addEventListener('sd:cloud-signedout', () => {
      clearTimeout(leaveTimer); state.transitioning = false;
      unsubscribes.forEach(fn => fn()); unsubscribes = []; generation++;
      state.index = null; state.requests = []; state.requestsReady = false; state.requestsError = '';
      state.drafts = []; resetStudent(); render();
    });
    window.addEventListener('sd:transfer-error', event => fail(new Error(event.detail.message)));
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
