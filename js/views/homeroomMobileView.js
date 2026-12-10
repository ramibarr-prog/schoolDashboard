const HomeroomMobileView = (() => {
  const E = Util.esc;
  const labels = { transfer: 'עבר/ה כיתה', left_school: 'עזב/ה את בית הספר',
    unassigned_inquiry: 'לא מוכר/ת לי בכיתה' };
  const state = {
    index: null, cls: new URLSearchParams(location.search).get('class') || '', grade: 'י',
    decisionRev: 0, snapshotId: '', decisions: {}, pending: [], editing: '', draft: {},
    pendingOpen: false, pendingDraft: {}, reporter: '', error: '', busy: false, done: false, chosen: false
  };
  let root, unsubscribe;
  function chooseClass(id) {
    const cls = state.index?.classes.find(item => item.id === id);
    if (!cls) return;
    state.cls = id; state.grade = cls.grade; state.snapshotId = state.index.snapshotId;
    state.decisionRev = cls.decisionRev; state.chosen = true;
    state.decisions = {}; state.pending = []; state.editing = ''; state.pendingOpen = false;
    state.error = ''; state.done = false;
  }
  function status(cls) {
    if (cls.status !== 'approved') return '<span class="hm-status hm-waiting">ממתינה לאישור</span>';
    const date = cls.approvedAt ? new Date(cls.approvedAt).toLocaleDateString('he-IL') : '';
    return `<span class="hm-status hm-approved">מאושרת${cls.approvedName ? ` · ${E(cls.approvedName)}` : ''}${date ? ` · ${E(date)}` : ''}</span>`;
  }
  function button(action, label, extra = '') {
    return `<button type="button" data-hm="${action}" ${extra} ${state.busy ? 'disabled' : ''}>${label}</button>`;
  }
  function pendingSuggestions(query) {
    const q = String(query || '').trim().toLocaleLowerCase('he');
    if (q.length < 2 || !state.index?.students) return [];
    const currentSids = new Set(state.index.students.filter(s => s.homeroomId === state.cls).map(s => s.sid));
    const currentNames = new Set(state.index.students.filter(s => s.homeroomId === state.cls).map(s => String(s.name || '').trim()));
    const pendingNames = new Set(state.pending.map(s => String(s.name || '').trim()));
    const seen = new Set();
    const matches = [];
    for (const student of state.index.students) {
      const name = String(student.name || '').trim();
      if (!name || currentSids.has(student.sid) || currentNames.has(name) || pendingNames.has(name) || seen.has(name)) continue;
      const lower = name.toLocaleLowerCase('he');
      if (!lower.includes(q)) continue;
      seen.add(name);
      matches.push({ name, prefix: lower.startsWith(q) });
    }
    matches.sort((a, b) => (a.prefix !== b.prefix ? (a.prefix ? -1 : 1) : a.name.localeCompare(b.name, 'he')));
    return matches.slice(0, 5).map(item => item.name);
  }
  function closeSuggestions() {
    const list = root?.querySelector('.hm-suggest');
    if (!list) return;
    list.innerHTML = '';
    list.hidden = true;
  }
  function updateSuggestions() {
    const list = root?.querySelector('.hm-suggest');
    if (!list) return;
    const names = pendingSuggestions(state.pendingDraft.name);
    if (!names.length) { closeSuggestions(); return; }
    list.innerHTML = names.map(name => `<button type="button" class="hm-suggest-item" role="option" data-hm-suggest="${E(name)}">${E(name)}</button>`).join('');
    list.hidden = false;
  }
  function pickSuggestion(item) {
    const name = item.dataset.hmSuggest || item.textContent || '';
    state.pendingDraft.name = name;
    const inputEl = root?.querySelector('[data-hm-pending="name"]');
    if (inputEl) inputEl.value = name;
    closeSuggestions();
  }
  function brandHeader() {
    const logo = document.querySelector('#brandBanner .brand-logo')?.outerHTML ||
      (typeof window.brandEmblem === 'function' ? window.brandEmblem('#355747', 40).outerHTML : '');
    return `<header class="hm-brand"><div class="hm-brand-main">${logo}<div class="hm-brand-copy"><h1>תיכון אתגרי העתיד</h1><p>אישור כיתות אם</p></div></div></header>`;
  }
  function render() {
    if (!root) return;
    const index = state.index, cls = index?.classes.find(item => item.id === state.cls);
    if (index && cls && !state.chosen) chooseClass(cls.id);
    let body;
    if (state.done) {
      body = `<section class="hm-thanks"><h2>תודה רבה!</h2><p>הדיווח נשלח לרכזת השכבה.</p>
        ${button('classes', 'חזרה לרשימת הכיתות', 'class="hm-primary"')}
        ${button('close', 'סגירה', 'class="hm-quiet"')}</section>`;
    } else if (!index) {
      body = '<p>טוען את רשימת הכיתות...</p>';
    } else if (!cls) {
      const classes = index.classes.filter(item => item.grade === state.grade);
      body = `<p>בחרו שכבה וכיתה כדי לבדוק את הרשימה.</p>
        <nav class="hm-grades" aria-label="בחירת שכבה">${Util.GRADE_KEYS.map(grade =>
          button('grade', E(Util.gl(grade)), `data-grade="${E(grade)}" aria-pressed="${grade === state.grade}"`)).join('')}</nav>
        <div class="hm-classes">${classes.map(item => `<button type="button" class="hm-class" data-hm="class" data-class="${E(item.id)}">
          <strong>${E(item.label)}</strong><span>${item.studentCount} חניכים</span>${status(item)}</button>`).join('') || '<p>אין כיתות בשכבה זו.</p>'}</div>`;
    } else {
      const students = index.students
        .filter(student => student.homeroomId === cls.id)
        .sort((a, b) => a.name.localeCompare(b.name, 'he') || a.sid.localeCompare(b.sid));
      const count = Object.keys(state.decisions).length + state.pending.length;
      const removedCount = students.filter(student => state.decisions[student.sid]).length;
      const effectiveCount = students.length - removedCount + state.pending.length;
      const studentCountText = effectiveCount === 1 ? 'חניך אחד' : `${effectiveCount} חניכים`;
      const updatesText = count === 1 ? 'עדכון אחד' : `${count} עדכונים`;
      const sendLabel = count ? `שלח ${updatesText} · ${studentCountText}` : `✓ אשר רשימה · ${studentCountText}`;
      const targets = index.classes.filter(item => item.grade === cls.grade && item.id !== cls.id);
      body = `${button('classes', '← כל הכיתות', 'class="hm-back"')}
        <header class="hm-heading"><h2>${E(cls.label)}</h2><p>${studentCountText}</p>${status(cls)}</header>
        <div class="hm-students">${students.map((student, idx) => {
          const decision = state.decisions[student.sid], editing = state.editing === student.sid;
          return `<article class="hm-student"><div class="hm-student-head"><span class="hm-student-name"><span class="hm-idx">${idx + 1}</span><strong>${E(student.name)}</strong></span>
            ${decision ? button('undo', 'ביטול', `class="hm-quiet" data-sid="${E(student.sid)}"`) :
              button('edit', 'דווח שינוי', `class="hm-quiet" data-sid="${E(student.sid)}"` )}</div>
            ${decision ? `<span class="hm-status hm-change">${E(labels[decision.action])}${decision.targetClass ?
              ` · ${E(index.classes.find(item => item.id === decision.targetClass)?.label || decision.targetClass)}` : ''}</span>` : ''}
            ${editing ? `<div class="hm-editor">
              <label>סוג השינוי<select data-hm-field="action"><option value="">בחירת שינוי</option>${Object.entries(labels).map(([key, label]) =>
                `<option value="${key}" ${state.draft.action === key ? 'selected' : ''}>${E(label)}</option>`).join('')}</select></label>
              ${state.draft.action === 'transfer' ? `<label>כיתת יעד<select data-hm-field="targetClass"><option value="">בחירת כיתה</option>${targets.map(target =>
                `<option value="${E(target.id)}" ${state.draft.targetClass === target.id ? 'selected' : ''}>${E(target.label)}</option>`).join('')}</select></label>` : ''}
              <label>הערה קצרה (לא חובה)<input data-hm-field="note" maxlength="200" value="${E(state.draft.note || '')}"></label>
              ${button('save-decision', 'שמירת שינוי', 'class="hm-primary"')}
              ${button('cancel-edit', 'סגירה', 'class="hm-quiet"')}</div>` : ''}</article>`;
        }).join('') || '<p>אין חניכים ברשימה.</p>'}</div>
        <section class="hm-add">${button('pending-toggle', '+ חניך/ה שחסר/ה ברשימה', 'class="hm-quiet"')}
          ${state.pendingOpen ? `<div class="hm-editor"><label>שם מלא<div class="hm-suggest-wrap"><input data-hm-pending="name" maxlength="150" autocomplete="off" value="${E(state.pendingDraft.name || '')}"><div class="hm-suggest" role="listbox" hidden></div></div></label>
            <label>הערה קצרה (לא חובה)<input data-hm-pending="note" maxlength="200" value="${E(state.pendingDraft.note || '')}"></label>
            ${button('add-pending', 'הוספה לרשימה', 'class="hm-primary"')}</div>` : ''}
          ${state.pending.map((student, i) => `<div class="hm-added"><span>${E(student.name)}</span>${button('remove-pending', 'הסרה', `class="hm-quiet" data-index="${i}"`)}</div>`).join('')}
        </section>
        <div class="hm-bar"><label>שם המחנך/ת<input data-hm-reporter maxlength="80" autocomplete="name" value="${E(state.reporter)}"></label>
          ${button('send', sendLabel, 'class="hm-primary"')}</div>`;
    }
    root.innerHTML = `<div class="hm-content" dir="rtl">${brandHeader()}${body}<p class="hm-error" role="alert">${E(state.error)}</p></div>`;
  }
  function subscribe() {
    if (unsubscribe) unsubscribe();
    if (!CloudSync._firebase?.auth.currentUser) { render(); return; }
    unsubscribe = CloudSync._firebase.db.collection('homeroomPortal').doc('index').onSnapshot(doc => {
      state.index = doc.exists ? doc.data() : null;
      state.error = doc.exists ? '' : 'רשימת הכיתות עדיין אינה זמינה. יש לפנות לרכזת.';
      render();
    }, error => { state.error = error.message || 'טעינת הכיתות נכשלה'; render(); });
  }
  async function action(element) {
    const action = element.dataset.hm;
    state.error = '';
    if (action === 'grade') state.grade = element.dataset.grade;
    else if (action === 'class') { chooseClass(element.dataset.class); const hm = document.getElementById('homeroomMobile'); if (hm) hm.scrollTop = 0; }
    else if (action === 'classes') { state.cls = ''; state.chosen = false; state.done = false; const hm = document.getElementById('homeroomMobile'); if (hm) hm.scrollTop = 0; }
    else if (action === 'close') window.close();
    else if (action === 'edit') { state.editing = element.dataset.sid; state.draft = {}; }
    else if (action === 'undo') delete state.decisions[element.dataset.sid];
    else if (action === 'cancel-edit') { state.editing = ''; state.draft = {}; }
    else if (action === 'save-decision') {
      const { action: type, targetClass = '', note = '' } = state.draft;
      const cls = state.index.classes.find(item => item.id === state.cls);
      if (!labels[type] || (type === 'transfer' && !state.index.classes.some(item =>
        item.id === targetClass && item.id !== cls.id && item.grade === cls.grade)))
        throw new Error('יש לבחור סוג שינוי וכיתת יעד מתאימה');
      if (!state.decisions[state.editing] && Object.keys(state.decisions).length >= 20)
        throw new Error('ניתן לדווח עד 20 שינויים בדיווח אחד');
      state.decisions[state.editing] = { sid: state.editing, action: type,
        targetClass: type === 'transfer' ? targetClass : '', note: note.trim() };
      state.editing = ''; state.draft = {};
    } else if (action === 'pending-toggle') state.pendingOpen = !state.pendingOpen;
    else if (action === 'add-pending') {
      const name = String(state.pendingDraft.name || '').trim(), note = String(state.pendingDraft.note || '').trim();
      if (!name) throw new Error('יש להזין שם מלא');
      if (state.pending.length >= 10) throw new Error('ניתן להוסיף עד 10 חניכים חסרים');
      state.pending.push({ name, note }); state.pendingDraft = {}; state.pendingOpen = false;
    } else if (action === 'remove-pending') state.pending.splice(Number(element.dataset.index), 1);
    else if (action === 'send') {
      if (state.editing || state.pendingOpen) throw new Error('יש לשמור או לסגור את הטופס לפני השליחה');
      const reporterName = state.reporter.trim();
      if (reporterName.length < 2 || reporterName.length > 80) throw new Error('יש להזין שם מחנך או מחנכת');
      localStorage.setItem('sd.homeroom.reporterName', reporterName);
      state.busy = true; render();
      try {
        await CloudSync.submitHomeroomReport({ homeroomId: state.cls, snapshotId: state.snapshotId,
          decisionRev: state.decisionRev, reporterName,
          decisions: Object.values(state.decisions), pendingStudents: state.pending });
        state.done = true;
      } finally { state.busy = false; }
    }
    render();
  }
  function init() {
    document.documentElement.classList.add('homeroom-mobile-mode');
    document.body.classList.remove('lg:h-screen', 'lg:overflow-hidden');
    root = document.createElement('main'); root.id = 'homeroomMobile'; document.body.appendChild(root);
    try { state.reporter = localStorage.getItem('sd.homeroom.reporterName') || ''; }
    catch (error) { state.error = error.message; }
    const handleSuggestDown = event => {
      const item = event.target.closest('[data-hm-suggest]');
      if (item && root.contains(item)) { event.preventDefault(); pickSuggestion(item); return; }
      if (!event.target.closest('.hm-suggest-wrap')) closeSuggestions();
    };
    root.addEventListener('pointerdown', handleSuggestDown);
    root.addEventListener('mousedown', handleSuggestDown);
    document.addEventListener('pointerdown', event => { if (!event.target.closest('.hm-suggest-wrap')) closeSuggestions(); });
    root.addEventListener('click', event => {
      const suggest = event.target.closest('[data-hm-suggest]');
      if (suggest) { pickSuggestion(suggest); return; }
      const element = event.target.closest('[data-hm]');
      if (element && !state.busy) action(element).catch(error => { state.error = error.message; render(); });
    });
    root.addEventListener('input', event => {
      if (event.target.dataset.hmField) state.draft[event.target.dataset.hmField] = event.target.value;
      if (event.target.dataset.hmPending) {
        state.pendingDraft[event.target.dataset.hmPending] = event.target.value;
        if (event.target.dataset.hmPending === 'name') updateSuggestions();
      }
      if (event.target.hasAttribute('data-hm-reporter')) state.reporter = event.target.value;
    });
    root.addEventListener('focusin', event => {
      if (event.target.dataset.hmPending === 'name') updateSuggestions();
    });
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeSuggestions();
    });
    root.addEventListener('change', event => {
      if (event.target.dataset.hmField === 'action') { state.draft.action = event.target.value; render(); }
      if (event.target.dataset.hmField === 'targetClass') state.draft.targetClass = event.target.value;
    });
    window.addEventListener('sd:transfer-auth', subscribe);
    window.addEventListener('sd:cloud-signedout', () => { if (unsubscribe) unsubscribe(); state.index = null; render(); });
    window.addEventListener('sd:transfer-error', event => { state.error = event.detail.message; render(); });
    subscribe();
  }
  return { init };
})();
