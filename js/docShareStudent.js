(function (root) {
  'use strict';

  const Core = root.DocShareCore;
  const esc = Core.escapeHtml;
  const $ = id => document.getElementById(id);

  const APP_NAME = 'docShareStudent';
  const SESSION_KEY = 'docShare.student.session.v2';

  const state = {
    loading: true,
    error: '',
    roster: null,
    assignments: [],

    // Login form state
    selectedClass: '',
    selectedKey: '',
    pinInput: '',
    pinError: '',

    // Active student session (stored in sessionStorage only)
    activeKey: ''
  };

  let fbDb = null;
  let unsubAssignments = null;

  function loadSessionKey() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return '';
      const parsed = JSON.parse(raw);
      return typeof parsed?.dsKey === 'string' ? parsed.dsKey : '';
    } catch {
      return '';
    }
  }

  function saveSessionKey(dsKey) {
    try {
      if (dsKey) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ dsKey }));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore storage restrictions
    }
  }

  function rosterClassNicknames() {
    return (state.roster && state.roster.classNicknames && typeof state.roster.classNicknames === 'object')
      ? state.roster.classNicknames
      : {};
  }

  function classDisplay(cls) {
    return Core.formatClassLabel(cls, rosterClassNicknames()) || cls || '';
  }

  function allStudents() {
    const map = state.roster?.students || {};
    return Object.entries(map).map(([dsKey, s]) => Object.assign({ dsKey }, s));
  }

  function classList() {
    const set = new Set();
    for (const s of allStudents()) {
      if (s.cls) set.add(s.cls);
    }
    return [...set].sort(Core.naturalCompare);
  }

  function studentsInClass(cls) {
    if (!cls) return [];
    return allStudents()
      .filter(s => s.cls === cls)
      .sort((a, b) => Core.naturalCompare(Core.studentDisplayName(a), Core.studentDisplayName(b)));
  }

  function activeStudent() {
    if (!state.activeKey) return null;
    const s = state.roster?.students?.[state.activeKey];
    return s ? Object.assign({ dsKey: state.activeKey }, s) : null;
  }

  function studentAssignments(dsKey) {
    if (!dsKey) return [];
    return state.assignments
      .filter(a => a.visible !== false && a.copies && a.copies[dsKey] && a.copies[dsKey].docUrl)
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  }

  function renderTopbar() {
    const host = $('dsStudentBarActions');
    if (!host) return;
    const student = activeStudent();
    if (!student) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML = `
      <span class="ds-user-chip">${esc(Core.studentDisplayName(student))}${student.cls ? ` · ${esc(classDisplay(student.cls))}` : ''}</span>
      <button type="button" class="ds-topbar-btn" data-act="logout" style="background:rgba(255,255,255,0.24);">יציאה</button>
    `;
  }

  function renderLoginGate() {
    const classes = classList();
    const classStudents = studentsInClass(state.selectedClass);
    const usePills = classes.length > 0 && classes.length <= 16;

    if (!classes.length) {
      return `<div class="ds-student-gate">
        <section class="ds-card">
          <div class="ds-empty">המסמכים עדיין לא מוכנים לכניסה. נסו שוב בעוד רגע או פנו למורה.</div>
        </section>
      </div>`;
    }

    const classPickerHtml = usePills
      ? `<div class="ds-class-pills" role="group" aria-label="בחירת כיתה">
          ${classes.map(cls => `<button type="button" class="ds-class-pill" data-act="pickClass" data-cls="${esc(cls)}" aria-pressed="${cls === state.selectedClass}">${esc(classDisplay(cls))}</button>`).join('')}
        </div>`
      : `<select id="dsClassSelect" class="ds-select" aria-label="בחירת כיתה">
          <option value="">בחרו כיתה...</option>
          ${classes.map(cls => `<option value="${esc(cls)}"${cls === state.selectedClass ? ' selected' : ''}>${esc(classDisplay(cls))}</option>`).join('')}
        </select>`;

    const canSubmit = Boolean(state.selectedClass && state.selectedKey && state.pinInput.length === 4);

    return `<div class="ds-student-gate">
      <section class="ds-card" aria-label="כניסה למסמכים שלי">
        <h1 class="ds-card-title" style="font-size:1.4rem;margin-bottom:6px;">שלום! בואו ניכנס למסמכים</h1>
        <p class="ds-card-sub" style="margin-bottom:22px;">בחרו כיתה ושם, והקלידו את הקוד האישי שלכם.</p>

        <div style="display:flex;flex-direction:column;gap:18px;">
          <div class="ds-field">
            <span class="ds-label">1. בחירת כיתה</span>
            ${classPickerHtml}
          </div>

          <div class="ds-field">
            <label class="ds-label" for="dsStudentSelect">2. בחירת שם</label>
            <select id="dsStudentSelect" class="ds-select"${state.selectedClass ? '' : ' disabled'}>
              <option value="">${state.selectedClass ? 'בחרו את השם שלכם...' : 'בחרו קודם כיתה'}</option>
              ${classStudents.map(s => `<option value="${esc(s.dsKey)}"${s.dsKey === state.selectedKey ? ' selected' : ''}>${esc(Core.studentDisplayName(s))}</option>`).join('')}
            </select>
          </div>

          <div class="ds-field">
            <label class="ds-label" for="dsPinInput">3. קוד אישי (4 ספרות)</label>
            <input
              type="password"
              id="dsPinInput"
              class="ds-pin-input tabular"
              inputmode="numeric"
              pattern="[0-9]*"
              maxlength="4"
              autocomplete="off"
              placeholder="••••"
              value="${esc(state.pinInput)}"
              ${state.selectedKey ? '' : 'disabled'}
              aria-label="קוד אישי בן 4 ספרות"
            >
            <div id="dsPinError" class="ds-hint is-err" role="alert">${esc(state.pinError)}</div>
          </div>

          <button type="button" id="dsEnterBtn" class="ds-btn ds-btn-primary ds-btn-lg" data-act="submitPin" style="width:100%;"${canSubmit ? '' : ' disabled'}>
            כניסה למסמכים
          </button>
        </div>
      </section>
    </div>`;
  }

  function renderStudentDocs(student) {
    const docs = studentAssignments(student.dsKey);

    const gridHtml = !docs.length
      ? `<section class="ds-card"><div class="ds-empty">אין כרגע מסמכים פתוחים עבורך. כשיופץ מסמך חדש הוא יופיע כאן אוטומטית.</div></section>`
      : `<div class="ds-doc-grid">${docs.map(a => {
          const copy = a.copies[student.dsKey];
          const isLocked = a.status === 'locked';
          return `<a class="ds-doc-card" href="${esc(copy.docUrl)}" target="_blank" rel="noopener noreferrer">
            <div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span class="ds-doc-subject">${esc(a.subject || 'מטלה')}</span>
                ${isLocked ? '<span class="ds-badge ds-badge-locked">לקריאה בלבד</span>' : ''}
              </div>
              <h2 class="ds-doc-title">${esc(a.title || 'מסמך מטלה')}</h2>
              <div class="ds-doc-meta">
                ${a.teacherName ? `<span>${esc(a.teacherName)}</span><span> · </span>` : ''}
                <span class="tabular">${esc(Core.formatDateDDMMYY(a.createdAt))}</span>
              </div>
            </div>
            <div class="ds-doc-footer">
              <span>${isLocked ? 'פתיחה לצפייה' : 'פתיחת המסמך שלי'}</span>
              <span aria-hidden="true">↗</span>
            </div>
          </a>`;
        }).join('')}</div>`;

    return `
      <div class="ds-student-header">
        <div>
          <h1 class="ds-student-greeting">שלום ${esc(student.firstName || Core.studentDisplayName(student))}</h1>
          <p class="ds-student-sub">כאן מחכים לך המסמכים האישיים שלך. לחיצה על כרטיסייה תפתח את המסמך בלשונית חדשה.</p>
        </div>
        <button type="button" class="ds-btn ds-btn-ghost" data-act="logout">יציאה מהמחשב</button>
      </div>
      ${gridHtml}
    `;
  }

  function render({ focusPin = false } = {}) {
    renderTopbar();
    const main = $('dsStudentMain');
    if (!main) return;

    if (state.loading) {
      main.innerHTML = `<div class="ds-empty">טוען...</div>`;
      return;
    }

    if (state.error) {
      main.innerHTML = `<div class="ds-student-gate"><section class="ds-card"><div class="ds-alert ds-alert-err">${esc(state.error)}</div></section></div>`;
      return;
    }

    const student = activeStudent();
    if (!student) {
      main.innerHTML = renderLoginGate();
      if (focusPin) {
        const inp = $('dsPinInput');
        if (inp && !inp.disabled) inp.focus();
      }
      return;
    }

    main.innerHTML = renderStudentDocs(student);
  }

  function submitPin() {
    const dsKey = state.selectedKey;
    const student = state.roster?.students?.[dsKey];
    if (!student) return;
    const entered = state.pinInput.trim();
    if (entered === String(student.pin || '')) {
      state.activeKey = dsKey;
      state.pinError = '';
      state.pinInput = '';
      saveSessionKey(dsKey);
      render();
    } else {
      state.pinError = 'הקוד לא תואם — אפשר לשאול את המורה';
      state.pinInput = '';
      render({ focusPin: true });
    }
  }

  function logout() {
    state.activeKey = '';
    state.selectedKey = '';
    state.pinInput = '';
    state.pinError = '';
    saveSessionKey('');
    render();
  }

  function bindEvents() {
    document.addEventListener('click', e => {
      const btn = e.target.closest && e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'pickClass') {
        state.selectedClass = btn.dataset.cls || '';
        state.selectedKey = '';
        state.pinInput = '';
        state.pinError = '';
        render();
        const sel = $('dsStudentSelect');
        if (sel) sel.focus();
      } else if (act === 'submitPin') {
        submitPin();
      } else if (act === 'logout') {
        logout();
      }
    });

    document.addEventListener('change', e => {
      const target = e.target;
      if (target.id === 'dsClassSelect') {
        state.selectedClass = target.value;
        state.selectedKey = '';
        state.pinInput = '';
        state.pinError = '';
        render();
      } else if (target.id === 'dsStudentSelect') {
        state.selectedKey = target.value;
        state.pinInput = '';
        state.pinError = '';
        render({ focusPin: Boolean(target.value) });
      }
    });

    document.addEventListener('input', e => {
      if (e.target.id === 'dsPinInput') {
        const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
        e.target.value = digits;
        state.pinInput = digits;
        state.pinError = '';
        const errEl = $('dsPinError');
        if (errEl) errEl.textContent = '';
        const enterBtn = $('dsEnterBtn');
        if (enterBtn) enterBtn.disabled = !(state.selectedClass && state.selectedKey && digits.length === 4);
      }
    });

    document.addEventListener('keydown', e => {
      if (e.target.id === 'dsPinInput' && e.key === 'Enter' && state.pinInput.length === 4) {
        e.preventDefault();
        submitPin();
      }
    });
  }

  async function initFirebase() {
    if (!root.firebase || !root.FIREBASE_CONFIG) {
      state.loading = false;
      state.error = 'לא הצלחנו להתחבר כרגע. נסו לרענן את הדף.';
      render();
      return;
    }
    try {
      const app = firebase.apps.find(a => a.name === APP_NAME)
        || firebase.initializeApp(root.FIREBASE_CONFIG, APP_NAME);
      const auth = app.auth();
      fbDb = app.firestore();
      if (firebase.auth?.Auth?.Persistence?.NONE && typeof auth.setPersistence === 'function') {
        await auth.setPersistence(firebase.auth.Auth.Persistence.NONE);
      }
      if (!auth.currentUser) {
        await auth.signInAnonymously();
      }

      const rosterSnap = await fbDb.collection('docShareMeta').doc('roster').get();
      state.roster = rosterSnap.exists ? rosterSnap.data() : null;

      const restoredKey = loadSessionKey();
      if (restoredKey && state.roster?.students?.[restoredKey]) {
        state.activeKey = restoredKey;
      } else if (restoredKey) {
        saveSessionKey('');
      }

      if (unsubAssignments) unsubAssignments();
      unsubAssignments = fbDb.collection('docShareAssignments').onSnapshot(snap => {
        const list = [];
        snap.forEach(doc => list.push(Object.assign({ id: doc.id }, doc.data())));
        state.assignments = list;
        state.loading = false;
        state.error = '';
        render();
      }, () => {
        state.loading = false;
        state.error = 'לא הצלחנו לטעון את רשימת המסמכים. נסו לרענן את הדף.';
        render();
      });
    } catch {
      state.loading = false;
      state.error = 'לא הצלחנו להתחבר כרגע. נסו לרענן את הדף.';
      render();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    render();
    initFirebase();
  });
})(typeof window !== 'undefined' ? window : globalThis);
