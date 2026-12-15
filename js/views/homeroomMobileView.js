const HomeroomMobileView = (() => {
  const E = Util.esc;
  const REPORTER_KEY = 'sd.homeroom.reporterName';
  const labels = {
    transfer: 'עבר',
    left_school: 'עזב',
    unassigned_inquiry: 'לא בכיתה'
  };
  const state = {
    step: 1,
    index: null,
    cls: '',
    grade: '',
    decisionRev: 0,
    snapshotId: '',
    decisions: {},
    pending: [],
    pickerSid: '',
    pendingOpen: false,
    pendingDraft: {},
    reporter: '',
    error: '',
    busy: false,
    done: false,
    transitioning: false
  };
  let root, unsubscribe, leaveTimer;

  const validReporter = name => String(name || '').replace(/\s+/g, '').length >= 2 && String(name || '').trim().length <= 80;

  function chooseClass(id) {
    const cls = state.index?.classes.find(item => item.id === id);
    if (!cls) return;
    state.cls = id;
    state.grade = cls.grade;
    state.snapshotId = state.index.snapshotId;
    state.decisionRev = cls.decisionRev;
    state.decisions = {};
    state.pending = [];
    state.pickerSid = '';
    state.pendingOpen = false;
    state.error = '';
    state.done = false;
  }

  function status(cls) {
    if (cls.status === 'approved') {
      const date = cls.approvedAt ? new Date(cls.approvedAt).toLocaleDateString('he-IL') : '';
      return `<span class="hm-status hm-approved">מאושרת${cls.approvedName ? ` · ${E(cls.approvedName)}` : ''}${date ? ` · ${E(date)}` : ''}</span>`;
    }
    if (cls.status === 'resolved') {
      const date = cls.resolvedAt ? new Date(cls.resolvedAt).toLocaleDateString('he-IL') : '';
      return `<span class="hm-status hm-resolved">כל הבקשות הקודמות טופלו${date ? ` · ${E(date)}` : ''} — ניתן לאשר או לדווח</span>`;
    }
    return '<span class="hm-status hm-waiting">ממתינה לאישור</span>';
  }

  function button(action, label, extra = '') {
    return `<button type="button" data-hm="${action}" ${extra} ${state.busy ? 'disabled' : ''}>${label}</button>`;
  }

  function decisionTagText(decision) {
    if (!decision) return '';
    if (decision.action === 'transfer') {
      const targetLabel = state.index?.classes.find(item => item.id === decision.targetClass)?.label || decision.targetClass;
      return `עבר ל${targetLabel}`;
    }
    return labels[decision.action] || '';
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
    const addBtn = root?.querySelector('[data-hm="add-pending"]');
    if (addBtn) addBtn.disabled = !String(name).trim() || state.busy;
    closeSuggestions();
  }

  function brandHeader() {
    const logo = document.querySelector('#brandBanner .brand-logo')?.outerHTML ||
      (typeof window.brandEmblem === 'function' ? window.brandEmblem('#355747', 40).outerHTML : '');
    return `<header class="hm-brand"><div class="hm-brand-main">${logo}<div class="hm-brand-copy"><h1>תיכון אתגרי העתיד</h1><p>אישור כיתות אם</p></div></div></header>`;
  }

  function pendingModalHtml(cls) {
    if (!state.pendingOpen || !cls) return '';
    const hasName = String(state.pendingDraft.name || '').trim().length > 0;
    return `<div class="hm-sheet-backdrop hm-modal-backdrop" data-hm="pending-close">
      <section class="hm-modal" role="dialog" aria-modal="true" aria-labelledby="hmPendingTitle">
        <div class="hm-sheet-head">
          <h3 id="hmPendingTitle">הוספת חניך חסר</h3>
          <button type="button" class="hm-sheet-close" data-hm="pending-close" aria-label="סגירה">×</button>
        </div>
        <label class="hm-modal-field">שם מלא של החניך
          <div class="hm-suggest-wrap">
            <input data-hm-pending="name" maxlength="150" autocomplete="off" placeholder="שם פרטי ושם משפחה" value="${E(state.pendingDraft.name || '')}">
            <div class="hm-suggest" role="listbox" hidden></div>
          </div>
        </label>
        <div class="hm-modal-actions">
          <button type="button" class="hm-primary" data-hm="add-pending" ${hasName && !state.busy ? '' : 'disabled'}>הוסף לרשימה</button>
          <button type="button" class="hm-secondary" data-hm="pending-close" ${state.busy ? 'disabled' : ''}>ביטול</button>
        </div>
      </section>
    </div>`;
  }

  function renderStepBody() {
    const index = state.index;
    if (state.step === 1) {
      const canContinue = validReporter(state.reporter);
      return `<section class="hm-step-card">
        <h2>הזדהות בשם מלא</h2>
        <p>הזינו את שמכם המלא כדי להתחיל באישור רשימת הכיתה.</p>
        <label class="hm-field-lg">שם מלא
          <input data-hm-reporter maxlength="80" autocomplete="name" placeholder="לדוגמה: דנה כהן" value="${E(state.reporter)}">
        </label>
        <button type="button" class="hm-primary hm-full" data-hm="step1-next" ${canContinue && !state.busy ? '' : 'disabled'}>המשך</button>
      </section>`;
    }
    if (!index) return '<p>טוען את רשימת הכיתות...</p>';
    if (state.step === 2) {
      const availableGrades = Util.GRADE_KEYS.filter(g => index.classes.some(c => c.grade === g));
      const grades = availableGrades.length ? availableGrades : Util.GRADE_KEYS;
      return `${button('back-step1', '→ חזרה לעריכת השם', 'class="hm-back"')}
        <header class="hm-heading"><h2>בחירת שכבה</h2><p>שלום ${E(state.reporter.trim())}, בחרו שכבה להמשך.</p></header>
        <div class="hm-grade-cards">${grades.map(grade => {
          const count = index.classes.filter(c => c.grade === grade).length;
          return `<button type="button" class="hm-grade-card" data-hm="grade" data-grade="${E(grade)}" ${state.busy ? 'disabled' : ''}>
            <strong>שכבה ${E(Util.gl(grade))}</strong>
            <span>${count === 1 ? 'כיתה אחת' : `${count} כיתות`}</span>
          </button>`;
        }).join('')}</div>`;
    }
    if (state.step === 3) {
      const classes = index.classes.filter(item => item.grade === state.grade);
      return `${button('back-step2', '→ חזרה לבחירת שכבה', 'class="hm-back"')}
        <header class="hm-heading"><h2>בחירת כיתה · שכבה ${E(Util.gl(state.grade))}</h2><p>בחרו כיתה כדי לבדוק ולאשר את הרשימה.</p></header>
        <div class="hm-classes">${classes.map(item => `<button type="button" class="hm-class" data-hm="class" data-class="${E(item.id)}" ${state.busy ? 'disabled' : ''}>
          <strong>${E(item.label)}</strong><span>${item.studentCount} חניכים</span>${status(item)}</button>`).join('') || '<p>אין כיתות בשכבה זו.</p>'}</div>`;
    }
    const cls = index.classes.find(item => item.id === state.cls);
    if (!cls) {
      return `${button('back-step2', '→ חזרה לבחירת שכבה', 'class="hm-back"')}<p>הכיתה שנבחרה אינה זמינה.</p>`;
    }
    if (state.done) {
      return `<section class="hm-thanks"><h2>תודה רבה!</h2><p>הדיווח נשלח לרכזת השכבה.</p>
        <div class="hm-thanks-actions">
          ${button('back-step3', 'חזרה לרשימת הכיתות', 'class="hm-primary"')}
          ${button('close', 'סגירה', 'class="hm-quiet"')}
        </div></section>`;
    }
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
    return `${button('back-step3', '→ חזרה לרשימת הכיתות', 'class="hm-back"')}
      <header class="hm-heading">
        <h2>${E(cls.label)}</h2>
        <p>${studentCountText}</p>
        <div class="hm-heading-meta">${status(cls)}<span class="hm-reporter-pill">מדווח/ת: ${E(state.reporter.trim())}</span></div>
      </header>
      <div class="hm-students">${students.map((student, idx) => {
        const decision = state.decisions[student.sid];
        const isOpen = state.pickerSid === student.sid;
        return `<article class="hm-student${isOpen ? ' is-picker-open' : ''}" data-student-sid="${E(student.sid)}"><div class="hm-student-head">
          <span class="hm-student-name"><span class="hm-idx">${idx + 1}</span><strong>${E(student.name)}</strong></span>
          ${decision
            ? `<span class="hm-decision-wrap">
                <button type="button" class="hm-status hm-change hm-change-btn" data-hm="toggle-picker" data-sid="${E(student.sid)}" aria-expanded="${isOpen}" ${state.busy ? 'disabled' : ''}>${E(decisionTagText(decision))}</button>
                <button type="button" class="hm-undo-x" data-hm="undo" data-sid="${E(student.sid)}" aria-label="ביטול שינוי עבור ${E(student.name)}" ${state.busy ? 'disabled' : ''}>×</button>
              </span>`
            : `<button type="button" class="hm-quiet hm-not-here-btn${isOpen ? ' is-open' : ''}" data-hm="toggle-picker" data-sid="${E(student.sid)}" aria-expanded="${isOpen}" ${state.busy ? 'disabled' : ''}>לא אצלי</button>`}
        </div>${isOpen ? `<div class="hm-picker" role="region" aria-label="דיווח שינוי עבור ${E(student.name)}">
          <div class="hm-picker-primary">
            <span class="hm-picker-label">לאן עבר?</span>
            <div class="hm-picker-pills">
              ${targets.map(target => `<button type="button" class="hm-picker-pill${decision?.action === 'transfer' && decision.targetClass === target.id ? ' is-active' : ''}" data-hm="pick-transfer" data-sid="${E(student.sid)}" data-target="${E(target.id)}" ${state.busy ? 'disabled' : ''}>${E(target.label)}</button>`).join('') ||
                '<span class="hm-picker-empty">אין כיתות נוספות בשכבה</span>'}
            </div>
          </div>
          <div class="hm-picker-secondary">
            <button type="button" class="hm-picker-subpill${decision?.action === 'unassigned_inquiry' ? ' is-active' : ''}" data-hm="pick-action" data-sid="${E(student.sid)}" data-action="unassigned_inquiry" ${state.busy ? 'disabled' : ''}>לא יודע לאן</button>
            <button type="button" class="hm-picker-subpill${decision?.action === 'left_school' ? ' is-active' : ''}" data-hm="pick-action" data-sid="${E(student.sid)}" data-action="left_school" ${state.busy ? 'disabled' : ''}>עזב את בי״ס</button>
          </div>
        </div>` : ''}</article>`;
      }).join('') || '<p>אין חניכים ברשימה.</p>'}</div>
      ${state.pending.length ? `<section class="hm-pending-list" aria-label="חניכים חסרים שנוספו">${state.pending.map((student, i) => `
        <article class="hm-pending-card">
          <div class="hm-pending-info">
            <strong>${E(student.name)}</strong>
            <span class="hm-status hm-pending-tag">חניך חסר שנוסף</span>
          </div>
          <button type="button" class="hm-undo-x" data-hm="remove-pending" data-index="${i}" aria-label="הסרת ${E(student.name)}" ${state.busy ? 'disabled' : ''}>×</button>
        </article>`).join('')}</section>` : ''}
      <section class="hm-add-wrap">
        ${state.pending.length >= 10
          ? '<p class="hm-pending-limit">ניתן להוסיף עד 10 חניכים בדיווח אחד.</p>'
          : `<button type="button" class="hm-add-btn" data-hm="pending-open" ${state.busy ? 'disabled' : ''}><span class="hm-add-icon" aria-hidden="true">+</span><span>הוספת חניך חסר</span></button>`}
      </section>`;
  }

  function barHtml(cls) {
    if (!cls || state.step !== 4 || state.done) return '';
    const students = state.index.students.filter(student => student.homeroomId === cls.id);
    const count = Object.keys(state.decisions).length + state.pending.length;
    const removedCount = students.filter(student => state.decisions[student.sid]).length;
    const effectiveCount = students.length - removedCount + state.pending.length;
    const studentCountText = effectiveCount === 1 ? 'חניך אחד' : `${effectiveCount} חניכים`;
    const updatesText = count === 1 ? 'עדכון אחד' : `${count} עדכונים`;
    const sendLabel = count ? `שלח ${updatesText} · ${studentCountText}` : `✓ אשר רשימה · ${studentCountText}`;
    return `<div class="hm-bar">${button('send', sendLabel, 'class="hm-primary hm-send-full"')}</div>`;
  }

  function ensurePickerVisible() {
    const panel = root?.querySelector('.hm-student.is-picker-open .hm-picker');
    const footer = root?.querySelector('.hm-bar');
    if (!panel || !footer) return;
    const overflow = panel.getBoundingClientRect().bottom - (footer.getBoundingClientRect().top - 16);
    if (overflow <= 0) return;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior = reduced ? 'auto' : 'smooth';
    const scroller = root.scrollHeight > root.clientHeight && typeof root.scrollBy === 'function' ? root : window;
    if (typeof scroller.scrollBy === 'function') scroller.scrollBy({ top: overflow, behavior });
  }

  function render(extraStageClass = '') {
    if (!root) return;
    const cls = state.step === 4 && !state.done ? state.index?.classes.find(item => item.id === state.cls) : null;
    const stageClass = extraStageClass ? `hm-stage ${extraStageClass}` : 'hm-stage';
    root.innerHTML = `<div class="hm-content" dir="rtl">${brandHeader()}<div class="${stageClass}">${renderStepBody()}</div><p class="hm-error" role="alert">${E(state.error)}</p></div>${barHtml(cls)}${pendingModalHtml(cls)}`;
  }

  function transitionTo(applyChange) {
    if (state.transitioning) return;
    clearTimeout(leaveTimer);
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stage = root?.querySelector('.hm-stage');
    if (reduced || !stage) {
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
      const nextStage = root?.querySelector('.hm-stage');
      if (nextStage) {
        void nextStage.offsetWidth;
        nextStage.classList.remove('is-entering');
      }
    }, 220);
  }

  function saveDecision(sid, actionType, targetClass = '') {
    const cls = state.index?.classes.find(item => item.id === state.cls);
    if (!cls || !labels[actionType]) throw new Error('יש לבחור סוג שינוי מתאים');
    if (actionType === 'transfer' && !state.index.classes.some(item =>
      item.id === targetClass && item.id !== cls.id && item.grade === cls.grade)) {
      throw new Error('יש לבחור כיתת יעד מתאימה');
    }
    if (!state.decisions[sid] && Object.keys(state.decisions).length >= 20) {
      state.pickerSid = '';
      throw new Error('ניתן לדווח עד 20 שינויים בדיווח אחד');
    }
    state.decisions[sid] = {
      sid,
      action: actionType,
      targetClass: actionType === 'transfer' ? targetClass : '',
      note: ''
    };
    state.pickerSid = '';
  }

  function subscribe() {
    if (unsubscribe) unsubscribe();
    if (!CloudSync._firebase?.auth.currentUser) { render(); return; }
    unsubscribe = CloudSync._firebase.db.collection('homeroomPortal').doc('index').onSnapshot(doc => {
      state.index = doc.exists ? doc.data() : null;
      state.error = doc.exists ? '' : 'רשימת הכיתות עדיין אינה זמינה. יש לפנות לרכזת.';
      if (document.activeElement && (document.activeElement.hasAttribute('data-hm-reporter') || document.activeElement.dataset.hmPending)) return;
      render();
    }, error => { state.error = error.message || 'טעינת הכיתות נכשלה'; render(); });
  }

  async function action(element) {
    const act = element.dataset.hm;
    state.error = '';
    if (act === 'step1-next') {
      if (!validReporter(state.reporter)) throw new Error('יש להזין שם מלא (לפחות 2 תווים)');
      const trimmed = state.reporter.trim();
      state.reporter = trimmed;
      try { localStorage.setItem(REPORTER_KEY, trimmed); } catch (e) {}
      transitionTo(() => { state.step = 2; });
      return;
    }
    if (act === 'back-step1') { transitionTo(() => { state.step = 1; }); return; }
    if (act === 'grade') {
      const nextGrade = element.dataset.grade;
      transitionTo(() => { state.grade = nextGrade; state.step = 3; });
      return;
    }
    if (act === 'back-step2') { transitionTo(() => { state.step = 2; }); return; }
    if (act === 'class') {
      const nextClass = element.dataset.class;
      transitionTo(() => { chooseClass(nextClass); state.step = 4; });
      return;
    }
    if (act === 'back-step3') { transitionTo(() => { state.cls = ''; state.done = false; state.pickerSid = ''; state.step = 3; }); return; }
    if (act === 'close') { window.close(); return; }
    if (act === 'toggle-picker') {
      const sid = element.dataset.sid;
      state.pickerSid = state.pickerSid === sid ? '' : sid;
      render();
      if (state.pickerSid) requestAnimationFrame(ensurePickerVisible);
      return;
    }
    if (act === 'pick-transfer') {
      saveDecision(element.dataset.sid, 'transfer', element.dataset.target);
      render();
      return;
    }
    if (act === 'pick-action') {
      saveDecision(element.dataset.sid, element.dataset.action, '');
      render();
      return;
    }
    if (act === 'undo') {
      const sid = element.dataset.sid;
      delete state.decisions[sid];
      if (state.pickerSid === sid) state.pickerSid = '';
      render();
      return;
    }
    if (act === 'pending-open') {
      if (state.pending.length >= 10) throw new Error('ניתן להוסיף עד 10 חניכים חסרים');
      state.pendingDraft = {};
      state.pendingOpen = true;
      render();
      root?.querySelector('[data-hm-pending="name"]')?.focus();
      return;
    }
    if (act === 'pending-close') {
      state.pendingOpen = false;
      state.pendingDraft = {};
      closeSuggestions();
      render();
      return;
    }
    if (act === 'add-pending') {
      const name = String(state.pendingDraft.name || '').trim();
      if (!name) throw new Error('יש להזין שם מלא');
      if (state.pending.length >= 10) throw new Error('ניתן להוסיף עד 10 חניכים חסרים');
      state.pending.push({ name, note: '' });
      state.pendingDraft = {};
      state.pendingOpen = false;
      closeSuggestions();
      render();
      return;
    }
    if (act === 'remove-pending') { state.pending.splice(Number(element.dataset.index), 1); render(); return; }
    if (act === 'send') {
      if (state.pendingOpen) throw new Error('יש לשמור או לסגור את הוספת החניך החסר לפני השליחה');
      const reporterName = state.reporter.trim();
      if (!validReporter(reporterName)) throw new Error('יש להזין שם מחנך או מחנכת');
      try { localStorage.setItem(REPORTER_KEY, reporterName); } catch (e) {}
      state.busy = true;
      render();
      try {
        await CloudSync.submitHomeroomReport({
          homeroomId: state.cls,
          snapshotId: state.snapshotId,
          decisionRev: state.decisionRev,
          reporterName,
          decisions: Object.values(state.decisions),
          pendingStudents: state.pending
        });
        state.done = true;
      } finally { state.busy = false; }
      render();
    }
  }

  function init() {
    document.documentElement.classList.add('homeroom-mobile-mode');
    document.body.classList.remove('lg:h-screen', 'lg:overflow-hidden');
    root = document.createElement('main');
    root.id = 'homeroomMobile';
    document.body.appendChild(root);
    try { state.reporter = localStorage.getItem(REPORTER_KEY) || ''; }
    catch (error) { state.error = error.message; }

    root.addEventListener('mousedown', event => {
      if (event.target.closest('[data-hm-suggest]')) event.preventDefault();
    });
    document.addEventListener('pointerdown', event => {
      if (!event.target.closest('.hm-suggest-wrap')) closeSuggestions();
    });
    root.addEventListener('click', event => {
      if (state.transitioning) return;
      const suggest = event.target.closest('[data-hm-suggest]');
      if (suggest) { pickSuggestion(suggest); return; }
      const element = event.target.closest('[data-hm]');
      if (!element) return;
      if ((element.dataset.hm === 'sheet-close' || element.dataset.hm === 'pending-close') &&
          element.classList.contains('hm-sheet-backdrop') && event.target !== element) return;
      if (!state.busy) action(element).catch(error => { state.error = error.message; render(); });
    });
    root.addEventListener('input', event => {
      if (event.target.dataset.hmPending) {
        state.pendingDraft[event.target.dataset.hmPending] = event.target.value;
        if (event.target.dataset.hmPending === 'name') {
          updateSuggestions();
          const addBtn = root.querySelector('[data-hm="add-pending"]');
          if (addBtn) addBtn.disabled = !String(event.target.value || '').trim() || state.busy;
        }
      }
      if (event.target.hasAttribute('data-hm-reporter')) {
        state.reporter = event.target.value;
        const nextBtn = root.querySelector('[data-hm="step1-next"]');
        if (nextBtn) nextBtn.disabled = !validReporter(state.reporter) || state.busy;
      }
    });
    root.addEventListener('focusin', event => {
      if (event.target.dataset.hmPending === 'name') updateSuggestions();
    });
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        closeSuggestions();
        if (state.pickerSid || state.pendingOpen) { state.pickerSid = ''; state.pendingOpen = false; render(); }
      } else if (event.key === 'Enter' && event.target.hasAttribute('data-hm-reporter') && validReporter(state.reporter) && !state.busy && !state.transitioning) {
        const nextBtn = root.querySelector('[data-hm="step1-next"]');
        if (nextBtn) action(nextBtn).catch(error => { state.error = error.message; render(); });
      } else if (event.key === 'Enter' && event.target.dataset.hmPending === 'name' && String(state.pendingDraft.name || '').trim() && !state.busy) {
        event.preventDefault();
        const addBtn = root.querySelector('[data-hm="add-pending"]');
        if (addBtn) action(addBtn).catch(error => { state.error = error.message; render(); });
      }
    });
    window.addEventListener('sd:transfer-auth', subscribe);
    window.addEventListener('sd:cloud-signedout', () => { if (unsubscribe) unsubscribe(); state.index = null; render(); });
    window.addEventListener('sd:transfer-error', event => { state.error = event.detail.message; render(); });
    subscribe();
  }

  return { init };
})();
