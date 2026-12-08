const TransferView = (() => {
  const E = Util.esc;
  const state = { index: null, requests: [], step: 1, student: null, from: new Set(), to: new Set(),
    drafts: [], query: '', allGrades: false, teacher: '', editingName: false, busy: false,
    error: '', message: '', wizard: false, route: '', targetPhase: false };
  let root, mobile = false, unsubscribes = [], generation = 0;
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
    state.error = error.message || 'שירות המעברים אינו זמין';
    render();
  }
  function resetStudent() {
    state.step = 1; state.student = null; state.from = new Set(); state.to = new Set();
    state.query = ''; state.allGrades = false;
    state.route = ''; state.targetPhase = false;
  }
  function candidates() {
    const query = Util.norm(state.query).toLocaleLowerCase();
    if (state.step === 1) return (state.index?.students || []).filter(s =>
      !query || Util.norm(s.name).toLocaleLowerCase().includes(query));
    const subjects = new Set([...state.from].map(key => GroupTransfers.subjectKey(groupMap().get(key)?.subject)));
    return (state.index?.groups || []).filter(g =>
      !state.student.groupKeys.includes(g.key) &&
      (state.allGrades || g.grade === state.student.grade) &&
      (!query || Util.norm(`${g.subject} ${g.name} ${g.teacher}`).toLocaleLowerCase().includes(query)))
      .sort((a, b) => Number(subjects.has(GroupTransfers.subjectKey(b.subject))) - Number(subjects.has(GroupTransfers.subjectKey(a.subject))) ||
        a.displayLabel.localeCompare(b.displayLabel, 'he'));
  }
  function choices() {
    if (state.step === 2) return Object.entries(routes).map(([key, route]) =>
      `<button type="button" class="transfer-route transfer-route-${key}" data-route="${key}"${state.busy ? ' disabled' : ''}><strong>${route.label}</strong><span>${route.description}</span></button>`).join('');
    if (state.step === 1) return candidates().map(s => {
      const pending = state.requests.some(r => r.sid === s.sid && open(r));
      return `<button type="button" class="transfer-choice" data-student="${E(s.sid)}"><strong>${E(s.name)}</strong><span>${E(s.homeroomLabel)}</span>${pending ? '<small class="transfer-tag">כבר קיימת בקשה פתוחה</small>' : ''}</button>`;
    }).join('') || '<p>לא נמצאו חניכים.</p>';
    const groups = selectingSource() ? state.student.groupKeys.map(key => groupMap().get(key)).filter(Boolean) : candidates();
    const selected = currentSelection();
    return groups.map(g => {
      const name = String(g.name || '').replace(/\s+/g, ' ').trim();
      const teacher = String(g.teacher || '').replace(/\s+/g, ' ').trim();
      const cleanName = teacher ? name.replace(teacher, '').replace(/\s+/g, ' ').trim() : name;
      const title = GroupTransfers.buildGroupDisplayLabel({ ...g, name: cleanName, teacher: '' });
      const detail = [g.teacher, g.grade ? `שכבת ${Util.gl(g.grade)}` : ''].filter(Boolean).join(' · ');
      const copy = mobile ? `<span class="transfer-group-copy"><strong>${E(title)}</strong><small>${E(detail)}</small></span>` :
        `<span>${E(GroupTransfers.buildGroupDisplayLabel(g))}</span>`;
      return `<label class="transfer-choice${selected.has(g.key) ? ' selected' : ''}"><input type="checkbox" data-group="${E(g.key)}"${selected.has(g.key) ? ' checked' : ''}${state.busy ? ' disabled' : ''}>${copy}</label>`;
    }).join('') || '<p>אין קבוצות להצגה.</p>';
  }
  function summary() {
    const groups = groupMap();
    const label = key => groups.has(key) ? GroupTransfers.buildGroupDisplayLabel(groups.get(key)) : key;
    return state.drafts.map((draft, i) => `<article class="transfer-summary"><h3>${E(draft.student.name)} · ${E(draft.student.homeroomLabel)}</h3>
      <span class="transfer-route-tag transfer-route-${draft.route}">${routes[draft.route].label}</span>
      ${draft.from.map(key => `<p>יוצא מ־${E(label(key))}</p>`).join('')}
      ${draft.to.map(key => `<p>נכנס ל־${E(label(key))}</p>`).join('')}
      <button type="button" class="btn btn-ghost" data-edit-draft="${i}"${state.busy ? ' disabled' : ''}>עריכת בחירה</button></article>`).join('');
  }
  function wizard() {
    const nameForm = !state.teacher || state.editingName;
    const names = ['איתור חניך', 'בחירת סוג העדכון', 'בחירת קבוצות', 'סיכום ושליחה'];
    const stepLabels = mobile ? ['חניך', 'סוג עדכון', 'קבוצות', 'סיכום'] : names;
    const logo = mobile ? document.querySelector('#brandBanner .brand-logo')?.outerHTML || '' : '';
    const heading = mobile ? `<header class="transfer-brand">
      <div class="transfer-brand-main">${logo}<div class="transfer-brand-copy"><h1>תיכון אתגרי העתיד</h1><p>דיווח מעברי קבוצות</p></div></div>
      <button type="button" class="btn transfer-reporter" data-transfer="edit-name" aria-label="עריכת שם המדווח" title="${E(state.teacher || 'הזנת שם המדווח')}"${state.busy ? ' disabled' : ''}><span>${E(state.teacher || 'שם המדווח')}</span><span aria-hidden="true">✎</span></button>
      </header>` : `<header><h1>מעברי קבוצות לימוד</h1><p>${E(state.teacher)}</p>${state.teacher ? button('edit-name', 'עריכת שם המורה') : ''}</header>`;
    return `<div class="transfer-wizard" dir="rtl">
      ${heading}
      <p class="transfer-error" role="alert">${E(state.error)}</p><p role="status">${E(state.message)}</p>
      ${nameForm ? `<form data-teacher-form><label>שם מלא של המורה<input name="teacher" autocomplete="name" value="${E(state.teacher)}" required></label>${button('save-name', 'שמירת שם', true)}</form>` : !state.index ? `<p>טוען את אינדקס החניכים והקבוצות...</p>${button('retry', 'נסה שוב')}` : `
      <ol class="transfer-steps" aria-label="שלבי הדיווח">${stepLabels.map((name, i) => `<li${i < state.step - 1 ? ' class="is-complete"' : ''}${state.step === i + 1 ? ' aria-current="step"' : ''}>${mobile ? `<span class="transfer-step-number">${i + 1}</span><span>${name}</span>` : `${i + 1}. ${name}`}</li>`).join('')}</ol>
      <h2>שלב ${state.step} — ${names[state.step - 1]}</h2>
      ${state.student && state.step !== 4 ? `<p>${E(state.student.name)} · ${E(state.student.homeroomLabel)}</p>` : ''}
      ${state.step === 1 && state.drafts.length ? button('same-student', `עדכון נוסף עבור ${E(state.drafts[state.drafts.length - 1].student.name)}`) : ''}
      ${state.step === 3 ? `<h3 class="transfer-selection-title"><span class="transfer-route-tag transfer-route-${state.route}">${routes[state.route].label}</span> ${selectingSource() ? 'בחירת קבוצות להוצאה' : 'בחירת קבוצות יעד להוספה'}</h3>` : ''}
      ${state.step === 1 || (state.step === 3 && !selectingSource()) ? `<label>${state.step === 1 ? 'חיפוש לפי שם חניך' : 'חיפוש מקצוע, מורה או קבוצה'}<input type="search" data-transfer-search value="${E(state.query)}" autocomplete="off"></label>` : ''}
      ${state.step === 3 && !selectingSource() ? `<label class="transfer-cross"><input type="checkbox" data-all-grades${state.allGrades ? ' checked' : ''}>הצג גם משכבות אחרות</label>${state.route === 'swap' ? '<p>קבוצות מאותו מקצוע מופיעות ראשונות.</p>' : ''}` : ''}
      ${state.step < 4 ? `<div class="transfer-choices">${choices()}</div>` : summary()}
      <div class="transfer-actions">
      ${state.step > 1 ? button('back', 'חזרה') : ''}
      ${state.step === 3 ? button('next', state.route === 'swap' && !state.targetPhase ? 'המשך לבחירת קבוצת יעד' : 'המשך לסיכום', true, !currentSelection().size) : ''}
      ${state.step === 4 ? button('another', '+ הוסף עדכון נוסף') + button('send', state.busy ? 'שולח...' : 'שלח למזכירה', true) : ''}
      </div>`}
      ${mobile ? '<footer><a href="?mode=full">כניסת הנהלה לדשבורד המלא</a></footer>' : button('close-wizard', 'סגירת האשף')}
    </div>`;
  }
  function requestCard(request) {
    const labels = { pending: 'ממתין לקליטה', partial: 'נקלט חלקית — עדיין רשום בקבוצת המקור',
      applied: 'נקלט', cancelled: 'בוטל' };
    const date = request.createdAt?.toDate?.();
    return `<article class="transfer-request${request.status === 'partial' ? ' partial' : ''}">
      <h3>${E(request.studentName)} · ${E(request.homeroomLabel)}</h3>
      ${request.fromGroupKey ? `<p>יוצא מ־${E(request.fromGroupName)}</p>` : ''}
      ${request.toGroupKey ? `<p>נכנס ל־${E(request.toGroupName)}</p>` : ''}
      <p>${E(request.teacherName)}${date ? ` · ${E(date.toLocaleString('he-IL'))}` : ''}</p>
      <strong>${labels[request.status] || E(request.status)}</strong>
      ${open(request) ? `<button type="button" class="btn btn-ghost" data-cancel="${E(request.id)}">בטל בקשה</button>` : ''}
    </article>`;
  }
  function renderTracking() {
    const target = root?.querySelector('[data-transfer-tracking]');
    if (!target) return;
    const sorted = [...state.requests].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    target.innerHTML = `<p class="transfer-error" role="alert">${E(state.error)}</p><p role="status">${E(state.message)}</p>
      <h2>בקשות פתוחות</h2>${sorted.filter(open).map(requestCard).join('') || '<p>אין בקשות פתוחות.</p>'}
      <details><summary>היסטוריית מעברים (${sorted.filter(r => !open(r)).length})</summary>${sorted.filter(r => !open(r)).map(requestCard).join('')}</details>`;
  }
  function render() {
    if (!root) return;
    if (mobile) root.innerHTML = wizard();
    else {
      if (!root.querySelector('[data-transfer-tracking]')) root.innerHTML = `<div class="transfer-desktop" dir="rtl">
        <h1>מעברי קבוצות</h1><div class="transfer-actions">${button('copy', 'העתק קישור למורים')}${button('refresh', 'רענון אינדקס')}${button('new', 'דיווח מעבר חדש', true)}</div>
        <div data-transfer-wizard></div><div data-transfer-tracking></div></div>`;
      root.querySelector('[data-transfer-wizard]').innerHTML = state.wizard ? wizard() : '';
      renderTracking();
    }
  }
  function refreshChoices() {
    const target = root?.querySelector('.transfer-choices');
    if (target) target.innerHTML = choices();
  }
  async function subscribe() {
    const current = ++generation;
    unsubscribes.forEach(fn => fn()); unsubscribes = [];
    state.index = null; state.requests = [];
    const cloud = CloudSync, user = cloud._firebase?.auth.currentUser;
    if (!user) { render(); return; }
    const db = cloud._firebase.db;
    const error = e => { if (current === generation) fail(e); };
    unsubscribes.push(db.collection('transferPortal').doc('index').onSnapshot(doc => {
      if (current !== generation) return;
      state.index = doc.exists ? doc.data() : null;
      state.error = doc.exists ? '' : 'האינדקס טרם נוצר. יש לבקש מההנהלה לייבא נתונים או לרענן את האינדקס.';
      render();
    }, error));
    unsubscribes.push(db.collection('groupTransfers').onSnapshot(snapshot => {
      if (current !== generation) return;
      state.requests = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
      if (mobile) { if (state.step === 1) refreshChoices(); }
      else renderTracking();
    }, error));
  }
  function advance() {
    state.error = ''; state.query = '';
    if (state.step === 3) {
      if (!currentSelection().size) throw new Error('יש לבחור לפחות קבוצה אחת כדי להמשיך');
      if (state.route === 'swap' && !state.targetPhase) {
        state.targetPhase = true;
        render();
        return;
      }
      GroupTransfers.normalize(state.student, [...state.from], [...state.to], state.index.groups,
        state.teacher, CloudSync._firebase?.auth.currentUser?.uid);
      state.drafts.push({ student: state.student, from: [...state.from], to: [...state.to], route: state.route });
      state.step = 4;
    }
    render();
  }
  async function action(name) {
    if (state.busy) return;
    state.error = ''; state.message = '';
    if (name === 'save-name') {
      const value = root.querySelector('[name="teacher"]').value.trim();
      if (value.split(/\s+/).length < 2) throw new Error('יש להזין שם מלא (פרטי ומשפחה)');
      localStorage.setItem('sd.transfer.teacherName', value);
      state.teacher = value; state.editingName = false;
    } else if (name === 'edit-name') state.editingName = true;
    else if (name === 'next') return advance();
    else if (name === 'back') {
      if (state.step === 4) { state.drafts.pop(); state.step = 3; }
      else if (state.step === 3 && state.route === 'swap' && state.targetPhase) state.targetPhase = false;
      else state.step--;
      state.query = '';
    } else if (name === 'another') resetStudent();
    else if (name === 'same-student') {
      const previous = state.drafts[state.drafts.length - 1].student;
      const student = state.index.students.find(s => s.sid === previous.sid);
      if (!student) throw new Error('חניך הוסר מהמצבת. יש לדווח מחדש');
      resetStudent(); state.student = student; state.step = 2;
    } else if (name === 'new') { state.wizard = true; resetStudent(); }
    else if (name === 'close-wizard') state.wizard = false;
    else if (name === 'retry') {
      await CloudSync.signInTransfer();
      return subscribe();
    } else if (name === 'refresh') {
      state.busy = true; render();
      try {
        await CloudSync.refreshTransferPortal();
        state.message = 'אינדקס המעברים עודכן';
      } finally { state.busy = false; }
    } else if (name === 'copy') {
      const url = new URL(location.href); url.search = '?mode=transfer'; url.hash = '';
      await navigator.clipboard.writeText(url.href);
      state.message = 'הקישור למורים הועתק';
    } else if (name === 'send') {
      state.busy = true; render();
      try {
        const doc = await CloudSync._firebase.db.collection('transferPortal').doc('index').get({ source: 'server' });
        if (!doc.exists) throw new Error('אינדקס המעברים אינו זמין');
        const index = doc.data(), uid = CloudSync._firebase.auth.currentUser?.uid;
        const items = state.drafts.flatMap(draft => {
          const student = index.students.find(s => s.sid === draft.student.sid);
          if (!student) throw new Error('חניך הוסר מהמצבת. יש לדווח מחדש');
          return GroupTransfers.normalize(student, draft.from, draft.to, index.groups, state.teacher, uid);
        });
        await CloudSync.submitTransfers(items);
        state.drafts = []; resetStudent();
        state.message = 'הבקשות נשלחו למזכירה';
      } finally { state.busy = false; }
    }
    render();
  }
  function bind() {
    root.addEventListener('click', event => {
      const edit = event.target.closest('[data-edit-draft]');
      if (edit && !state.busy) {
        const index = Number(edit.dataset.editDraft), draft = state.drafts[index];
        const student = state.index.students.find(s => s.sid === draft.student.sid);
        if (!student) { fail(new Error('חניך הוסר מהמצבת. יש לדווח מחדש')); return; }
        state.drafts.splice(index, 1);
        state.student = student;
        state.from = new Set(draft.from); state.to = new Set(draft.to); state.step = 3; state.query = '';
        state.route = draft.route; state.targetPhase = false;
        state.error = ''; render(); return;
      }
      const selected = event.target.closest('[data-student]');
      if (selected && !state.busy) {
        const student = state.index.students.find(s => s.sid === selected.dataset.student);
        resetStudent(); state.student = student;
        state.step = 2; render(); return;
      }
      const route = event.target.closest('[data-route]');
      if (route && !state.busy) {
        state.route = route.dataset.route; state.targetPhase = false;
        state.from.clear(); state.to.clear(); state.query = ''; state.allGrades = false;
        state.step = 3; render(); return;
      }
      const cancel = event.target.closest('[data-cancel]');
      if (cancel) {
        if (window.confirm('לבטל את בקשת המעבר?')) CloudSync.cancelTransfer(cancel.dataset.cancel).catch(fail);
        return;
      }
      const target = event.target.closest('[data-transfer]');
      if (target) action(target.dataset.transfer).catch(fail);
    });
    root.addEventListener('submit', event => { event.preventDefault(); action('save-name').catch(fail); });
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
      unsubscribes.forEach(fn => fn()); unsubscribes = []; generation++;
      state.index = null; state.requests = []; state.drafts = []; resetStudent(); render();
    });
    window.addEventListener('sd:transfer-error', event => fail(new Error(event.detail.message)));
    subscribe().catch(fail);
  }
  function initMobile() {
    document.documentElement.classList.add('transfer-mode');
    const element = document.createElement('main');
    element.id = 'transferMobile'; document.body.appendChild(element);
    initialize(element, true);
  }
  function renderDesktop() {
    const element = document.getElementById('panel-transfers');
    if (root !== element) initialize(element, false);
    else render();
  }
  return { initMobile, renderDesktop };
})();
