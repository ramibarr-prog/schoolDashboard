(function (root) {
  'use strict';

  const Core = root.DocShareCore;
  const Drive = root.DocShareDrive;
  const esc = Core.escapeHtml;
  const $ = id => document.getElementById(id);

  const APP_NAME = 'docShareTeacher';
  const MAX_VISIBLE_GROUPS = 40;
  const MAX_VISIBLE_PINS = 15;
  const EMPTY_INDEXES = {
    classNicknames: {},
    classes: [],
    allStudents: [],
    duplicateNames: new Set(),
    studentsByGroup: new Map(),
    studentsByClass: new Map(),
    groupLabelByName: new Map(),
    groupOptions: [],
    pinSearchItems: []
  };

  const state = {
    authReady: false,
    user: null,
    isAdmin: false,
    authError: '',
    loadingData: false,
    config: null,
    roster: null,
    indexes: EMPTY_INDEXES,
    assignments: [],

    // Distribute form state
    title: '',
    subject: '',
    audienceMode: 'class', // 'class' | 'group'
    selectedTarget: '',
    groupQuery: '',
    groupDropdownOpen: false,
    groupActiveIdx: -1,
    selectedKeys: new Set(),
    templateUrl: '',
    checklistOpen: true,
    distributing: false,
    distProgress: null, // { completed, total, text }
    distResult: null,   // { title, folderUrl, okCount, failedNames }

    // Assignments list state
    filterScope: 'mine', // 'mine' | 'all'
    listSearch: '',
    busyAssignmentId: '',
    busyAssignmentMsg: '',
    addStudentAssignmentId: '',
    addStudentKey: '',
    addStudentTemplateOverride: '',
    deleteModalAssignmentId: '',
    deletingAssignment: false,

    // Quick PIN lookup
    pinQuery: ''
  };

  let fbAuth = null;
  let fbDb = null;
  let unsubAssignments = null;
  let toastTimer = null;

  function toast(msg, isError = false) {
    const el = $('dsToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('is-err', Boolean(isError));
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 3600);
  }

  function rosterClassNicknames() {
    return state.indexes.classNicknames;
  }

  function classDisplay(cls) {
    return Core.formatClassLabel(cls, state.indexes.classNicknames) || cls || '';
  }

  function groupDisplay(groupName) {
    return state.indexes.groupLabelByName.get(groupName) || groupName || '';
  }

  function groupOptionsList() {
    return state.indexes.groupOptions;
  }

  function renderGroupListboxInner(matches) {
    if (!matches.length) {
      return '<div class="ds-combo-empty">לא נמצאו קבוצות תואמות</div>';
    }
    const visible = matches.length > MAX_VISIBLE_GROUPS ? matches.slice(0, MAX_VISIBLE_GROUPS) : matches;
    const rowsHtml = visible.map((opt, idx) => {
      const isActive = idx === state.groupActiveIdx;
      const isSelected = opt.value === state.selectedTarget;
      return `<button type="button" class="ds-combo-opt${isActive ? ' is-active' : ''}${isSelected ? ' is-selected' : ''}" role="option" aria-selected="${isSelected}" data-act="pickGroupOption" data-idx="${idx}" data-value="${esc(opt.value)}" data-label="${esc(opt.label)}">
        <span class="ds-combo-opt-label">${esc(opt.label)}</span>
        <span class="ds-combo-opt-count tabular">${opt.count} חניכים</span>
      </button>`;
    }).join('');
    const capHtml = matches.length > MAX_VISIBLE_GROUPS
      ? `<div class="ds-combo-cap tabular" aria-live="polite">מציג ${MAX_VISIBLE_GROUPS} מתוך ${matches.length} קבוצות — המשיכו להקליד לצמצום</div>`
      : '';
    return rowsHtml + capHtml;
  }

  function assignmentTargetDisplay(assignment) {
    const raw = String(assignment?.targetLabel || '').trim();
    if (!raw) return '';
    const grpLabel = state.indexes.groupLabelByName.get(raw);
    if (grpLabel) return grpLabel;
    return classDisplay(raw);
  }

  function canDeleteAssignment(assignment) {
    if (!assignment || !state.user) return false;
    const myEmail = (state.user.email || '').toLowerCase();
    const ownerEmail = (assignment.teacherEmail || '').toLowerCase();
    return Boolean(state.isAdmin || (myEmail && ownerEmail && myEmail === ownerEmail));
  }

  function rosterStudentsList() {
    return state.indexes.allStudents;
  }

  function availableClasses() {
    return state.indexes.classes;
  }

  function availableGroups() {
    return state.indexes.groupOptions.map(o => o.value);
  }

  function studentsForTarget(mode, target) {
    if (!target) return [];
    if (mode === 'class') return state.indexes.studentsByClass.get(target) || [];
    return state.indexes.studentsByGroup.get(target) || [];
  }

  function suggestedSubjects() {
    const set = new Set();
    for (const a of state.assignments) {
      if (a.subject) set.add(a.subject.trim());
    }
    for (const g of availableGroups()) {
      const firstWord = String(g).trim().split(/[\s\-[\](]/)[0];
      if (firstWord && firstWord.length >= 2) set.add(firstWord);
    }
    return [...set].sort(Core.naturalCompare);
  }

  function syncSelectedTargetStudents() {
    const list = studentsForTarget(state.audienceMode, state.selectedTarget);
    state.selectedKeys = new Set(list.map(s => s.dsKey));
  }

  async function ensureDriveToken(forcePrompt = false) {
    const clientId = state.config?.oauthClientId || '';
    if (!clientId) {
      throw new Error('המערכת עדיין לא הוגדרה להפצה בדרייב (חסר OAuth Client ID בהגדרות המנהל).');
    }
    return Drive.requestDriveToken(clientId, state.user?.email || '', { forcePrompt });
  }

  function renderTopbar() {
    const host = $('dsTeacherBarActions');
    if (!host) return;
    if (!state.user) {
      host.innerHTML = '';
      return;
    }
    const driveReady = Boolean(state.config?.oauthClientId && Drive.hasValidDriveToken(state.config.oauthClientId, state.user.email));
    host.innerHTML = `
      <a class="ds-topbar-btn" href="docs.html" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">דף החניכים ↗</a>
      <button type="button" class="ds-topbar-btn${driveReady ? ' is-connected' : ''}" data-act="connectDrive">
        ${driveReady ? 'דרייב מחובר ✓' : 'חיבור דרייב'}
      </button>
      <span class="ds-user-chip">${esc(state.user.displayName || state.user.email)}</span>
      <button type="button" class="ds-topbar-btn" data-act="signOut">יציאה</button>
    `;
  }

  function renderAuthGate() {
    return `<div class="ds-auth-wrap">
      <section class="ds-card">
        <div class="ds-auth-icon" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>
        </div>
        <h1 class="ds-card-title" style="font-size:1.35rem;">הפצת מסמכים לכיתה</h1>
        <p class="ds-card-sub" style="margin-bottom:20px;">התחברו עם חשבון בית הספר (<strong>@edu-haifa.org.il</strong>) כדי להפיץ עותקים אישיים לחניכים, לנעול עריכה ולבדוק קודי כניסה.</p>
        ${state.authError ? `<div class="ds-alert ds-alert-err" role="alert">${esc(state.authError)}</div>` : ''}
        <button type="button" class="ds-btn ds-btn-primary ds-btn-lg" data-act="signIn" style="width:100%;">התחברות עם חשבון בית הספר</button>
      </section>
    </div>`;
  }

  function renderPinResultsInner() {
    const items = state.indexes.pinSearchItems;
    if (!items.length) {
      return `<div class="ds-empty" style="padding:18px 8px;">רשימת החניכים עדיין לא סונכרנה מלוח הבקרה.</div>`;
    }
    const normQ = Core.normalizeSearchText(state.pinQuery);
    if (!normQ) {
      return `<p class="ds-hint" style="margin:10px 0 0;">הקלידו שם פרטי או משפחה כדי לראות מיד את הכיתה והקוד האישי של החניך.</p>`;
    }
    const tokens = normQ.split(' ').filter(Boolean);
    const matches = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      let ok = true;
      for (let t = 0; t < tokens.length; t++) {
        if (!it.searchNorm.includes(tokens[t])) { ok = false; break; }
      }
      if (ok) matches.push(it);
    }

    if (!matches.length) {
      return `<div class="ds-empty" style="padding:18px 8px;">לא נמצאו חניכים התואמים לחיפוש.</div>`;
    }
    const visible = matches.length > MAX_VISIBLE_PINS ? matches.slice(0, MAX_VISIBLE_PINS) : matches;
    const rowsHtml = visible.map(s => `
      <div class="ds-pin-row">
        <div>
          <div class="ds-pin-name">${esc(s.displayName)}</div>
          <div class="ds-pin-cls">${esc(s.clsLabel || 'ללא כיתה')}</div>
        </div>
        <div class="ds-pin-code tabular" aria-label="קוד אישי ${esc(s.pin)}">${esc(s.pin || '----')}</div>
      </div>
    `).join('');
    const capHtml = matches.length > MAX_VISIBLE_PINS
      ? `<div class="ds-combo-cap tabular">מציג ${MAX_VISIBLE_PINS} מתוך ${matches.length} חניכים — המשיכו להקליד לצמצום</div>`
      : '';
    return `<div class="ds-pin-results">${rowsHtml}${capHtml}</div>`;
  }

  function renderPinLookupCard() {
    return `<aside class="ds-card ds-pin-card" aria-label="הצצת קוד אישי מהירה">
      <h2 class="ds-card-title">הצצת קוד אישי (PIN)</h2>
      <p class="ds-card-sub">חניך שכח קוד בכיתה? אתרו אותו כאן בשנייה.</p>
      <input type="search" id="dsPinSearch" class="ds-input" value="${esc(state.pinQuery)}" placeholder="חיפוש לפי שם חניך..." autocomplete="off" aria-label="חיפוש קוד אישי לפי שם חניך">
      <div id="dsPinResultsWrap">${renderPinResultsInner()}</div>
    </aside>`;
  }

  function renderDistributeCard() {
    const configMissing = !state.config?.sharedDriveId || !state.config?.oauthClientId;
    const targets = state.audienceMode === 'class' ? availableClasses() : availableGroups();
    const targetStudents = studentsForTarget(state.audienceMode, state.selectedTarget);
    const selectedCount = targetStudents.filter(s => state.selectedKeys.has(s.dsKey)).length;
    const templateId = Drive.extractFileId(state.templateUrl);
    const hasUrlInput = state.templateUrl.trim().length > 0;
    const subjects = suggestedSubjects();

    let templateHint = '<span class="ds-hint">הדביקו קישור רגיל למסמך Google Docs שישמש כתבנית.</span>';
    if (hasUrlInput && templateId) {
      templateHint = '<span class="ds-hint is-ok">✓ הקישור תקין וזוהה בהצלחה</span>';
    } else if (hasUrlInput && !templateId) {
      templateHint = '<span class="ds-hint is-err">הקישור לא נראה כמו מסמך Google Docs תקין — בדקו שהועתק במלואו</span>';
    }

    const canSubmit = !state.distributing && !configMissing && state.title.trim() && state.subject.trim()
      && state.selectedTarget && selectedCount > 0 && Boolean(templateId);

    const checklistHtml = state.selectedTarget ? `
      <div class="ds-checklist-box ds-span-2">
        <div class="ds-checklist-head">
          <span class="ds-checklist-count">נבחרו ${selectedCount} מתוך ${targetStudents.length} חניכים</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="ds-btn ds-btn-ghost ds-btn-sm" data-act="selectAllStudents"${state.distributing ? ' disabled' : ''}>סמן הכול</button>
            <button type="button" class="ds-btn ds-btn-ghost ds-btn-sm" data-act="clearAllStudents"${state.distributing ? ' disabled' : ''}>נקה בחירה</button>
            <button type="button" class="ds-btn ds-btn-ghost ds-btn-sm" data-act="toggleChecklist">${state.checklistOpen ? 'הסתר רשימה ▴' : 'הצג רשימה ▾'}</button>
          </div>
        </div>
        ${state.checklistOpen ? `<div class="ds-checklist-grid">
          ${targetStudents.map(s => {
            const checked = state.selectedKeys.has(s.dsKey);
            return `<label class="ds-check-item">
              <input type="checkbox" data-student-key="${esc(s.dsKey)}"${checked ? ' checked' : ''}${state.distributing ? ' disabled' : ''}>
              <span>${esc(Core.studentTeacherLabel(s, state.indexes.duplicateNames))}</span>
            </label>`;
          }).join('')}
        </div>` : ''}
      </div>` : '';

    const progressHtml = state.distProgress ? (() => {
      const pct = state.distProgress.total > 0
        ? Math.round((state.distProgress.completed / state.distProgress.total) * 100)
        : 10;
      return `<div id="dsDistProgressWrap" class="ds-progress-wrap" role="status" aria-live="polite">
        <div class="ds-progress-label">
          <span id="dsDistProgressText">${esc(state.distProgress.text)}</span>
          <span id="dsDistProgressPct">${pct}%</span>
        </div>
        <div class="ds-progress-track"><div id="dsDistProgressFill" class="ds-progress-fill" style="width:${pct}%"></div></div>
      </div>`;
    })() : '';

    const successHtml = state.distResult ? `<div class="ds-success-box" role="status">
      <div>
        <strong>המטלה "${esc(state.distResult.title)}" הופצה בהצלחה!</strong>
        <div style="font-size:0.86rem;color:var(--ds-muted);margin-top:2px;">
          נוצרו ${state.distResult.okCount} עותקים אישיים${state.distResult.failedNames.length ? ` · לא נוצרו עותקים עבור: ${esc(state.distResult.failedNames.join(', '))}` : ''}.
        </div>
      </div>
      <a class="ds-btn ds-btn-primary ds-btn-sm" href="${esc(state.distResult.folderUrl)}" target="_blank" rel="noopener noreferrer">פתח תיקייה בדרייב ↗</a>
    </div>` : '';

    return `<section class="ds-card" aria-label="הפצת מטלה חדשה">
      <h2 class="ds-card-title">הפצת מטלה חדשה</h2>
      <p class="ds-card-sub">כל חניך מקבל עותק אישי משלו בתיקייה מסודרת בדרייב, וניגש אליו מדף החניכים עם הקוד האישי שלו.</p>

      ${configMissing ? `<div class="ds-alert ds-alert-warn">ההגדרות הראשוניות (תיקיית Shared Drive ו-OAuth Client ID) עדיין לא הוזנו בלוח הבקרה. פנו לרכזת/מנהל המערכת להשלמת החיבור.</div>` : ''}

      <div class="ds-form-grid">
        <div class="ds-field">
          <label class="ds-label" for="dsTitle">שם המטלה</label>
          <input type="text" id="dsTitle" class="ds-input" value="${esc(state.title)}" placeholder="למשל: דף עבודה — המהפכה התעשייתית" autocomplete="off"${state.distributing ? ' disabled' : ''}>
        </div>

        <div class="ds-field">
          <label class="ds-label" for="dsSubject">מקצוע</label>
          <input type="text" id="dsSubject" class="ds-input" list="dsSubjectList" value="${esc(state.subject)}" placeholder="למשל: היסטוריה, אזרחות, עברית..." autocomplete="off"${state.distributing ? ' disabled' : ''}>
          <datalist id="dsSubjectList">
            ${subjects.map(sub => `<option value="${esc(sub)}"></option>`).join('')}
          </datalist>
        </div>

        <div class="ds-field ds-span-2">
          <span class="ds-label">קהל יעד</span>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <div class="ds-seg" role="group" aria-label="סוג קהל יעד">
              <button type="button" data-act="audienceMode" data-mode="class" aria-pressed="${state.audienceMode === 'class'}"${state.distributing ? ' disabled' : ''}>כיתת אם</button>
              <button type="button" data-act="audienceMode" data-mode="group" aria-pressed="${state.audienceMode === 'group'}"${state.distributing ? ' disabled' : ''}>קבוצת לימוד</button>
            </div>
            ${state.audienceMode === 'class' ? `<select id="dsTargetSelect" class="ds-select" style="flex:1 1 240px;max-width:420px;" aria-label="בחירת כיתת אם"${state.distributing ? ' disabled' : ''}>
              <option value="">בחרו כיתת אם...</option>
              ${targets.map(t => `<option value="${esc(t)}"${t === state.selectedTarget ? ' selected' : ''}>${esc(classDisplay(t))}</option>`).join('')}
            </select>` : (() => {
              const matches = Core.filterGroupOptions(groupOptionsList(), state.groupQuery);
              return `<div class="ds-combo" id="dsGroupCombo">
                <input type="text" id="dsGroupSearch" class="ds-input ds-combo-input" role="combobox" aria-autocomplete="list" aria-expanded="${state.groupDropdownOpen}" aria-controls="dsGroupListbox" value="${esc(state.groupQuery)}" placeholder="הקלידו מקצוע, שם מורה או שם כיתה..." autocomplete="off"${state.distributing ? ' disabled' : ''}>
                <button type="button" id="dsGroupClearBtn" class="ds-combo-clear" data-act="clearGroupSearch" aria-label="נקה בחירת קבוצה"${!state.groupQuery || state.distributing ? ' hidden' : ''}>✕</button>
                <div id="dsGroupListbox" class="ds-combo-list" role="listbox" aria-label="קבוצות לימוד תואמות"${state.groupDropdownOpen ? '' : ' hidden'}>
                  ${renderGroupListboxInner(matches)}
                </div>
              </div>`;
            })()}
          </div>
        </div>

        ${checklistHtml}

        <div class="ds-field ds-span-2">
          <label class="ds-label" for="dsTemplateUrl">קישור למסמך התבנית ב-Google Docs</label>
          <input type="url" id="dsTemplateUrl" class="ds-input ds-input-ltr" value="${esc(state.templateUrl)}" placeholder="https://docs.google.com/document/d/..." autocomplete="off"${state.distributing ? ' disabled' : ''}>
          <div id="dsTemplateHint">${templateHint}</div>
        </div>
      </div>

      <div style="margin-top:16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
        <button type="button" id="dsDistributeBtn" class="ds-btn ds-btn-primary ds-btn-lg" data-act="distribute"${canSubmit ? '' : ' disabled'}>
          ${state.distributing ? 'מפיץ עותקים...' : 'הפץ עותקים לכיתה'}
        </button>
      </div>

      ${progressHtml}
      ${successHtml}
    </section>`;
  }

  function renderAssignmentsCard() {
    const myEmail = (state.user?.email || '').toLowerCase();
    const q = state.listSearch.trim().toLowerCase();

    const filtered = state.assignments.filter(a => {
      if (state.filterScope === 'mine' && (a.teacherEmail || '').toLowerCase() !== myEmail) return false;
      if (!q) return true;
      const targetDisplay = assignmentTargetDisplay(a);
      const hay = `${a.title || ''} ${a.subject || ''} ${a.targetLabel || ''} ${targetDisplay} ${a.teacherName || ''}`.toLowerCase();
      return hay.includes(q);
    });

    const allStudents = rosterStudentsList();

    const listHtml = !filtered.length
      ? `<div class="ds-empty">${state.assignments.length ? 'לא נמצאו מטלות בסינון הנוכחי.' : 'עדיין לא הופצו מטלות. מלאו את הטופס למעלה כדי להפיץ את המטלה הראשונה.'}</div>`
      : `<div class="ds-assignment-list">${filtered.map(a => {
          const copiesMap = a.copies && typeof a.copies === 'object' ? a.copies : {};
          const copyCount = Object.keys(copiesMap).length;
          const isLocked = a.status === 'locked';
          const isHidden = a.visible === false;
          const isBusy = state.busyAssignmentId === a.id;
          const addOpen = state.addStudentAssignmentId === a.id;
          const missingStudents = addOpen ? allStudents.filter(s => !copiesMap[s.dsKey]) : [];

          return `<article class="ds-assignment-card">
            <div class="ds-assignment-top">
              <div>
                <h3 class="ds-assignment-title">${esc(a.title || 'מטלה ללא שם')}</h3>
                <div class="ds-assignment-meta">
                  <span>${esc(a.subject || '')}</span>
                  <span class="ds-meta-dot">•</span>
                  <span>${esc(assignmentTargetDisplay(a))}</span>
                  <span class="ds-meta-dot">•</span>
                  <span>${esc(Core.formatDateDDMMYY(a.createdAt))}</span>
                  <span class="ds-meta-dot">•</span>
                  <span>${copyCount} עותקים</span>
                  ${state.filterScope === 'all' && a.teacherName ? `<span class="ds-meta-dot">•</span><span>${esc(a.teacherName)}</span>` : ''}
                </div>
              </div>
              <div class="ds-badges">
                <span class="ds-badge ${isLocked ? 'ds-badge-locked' : 'ds-badge-open'}">${isLocked ? 'נעול לקריאה' : 'פתוח לעריכה'}</span>
                ${isHidden ? '<span class="ds-badge ds-badge-hidden">מוסתר מחניכים</span>' : ''}
              </div>
            </div>

            ${isBusy && state.busyAssignmentMsg ? `<div class="ds-hint is-ok" style="margin-top:8px;">${esc(state.busyAssignmentMsg)}</div>` : ''}

            <div class="ds-assignment-actions">
              ${a.folderUrl ? `<a class="ds-btn ds-btn-soft ds-btn-sm" href="${esc(a.folderUrl)}" target="_blank" rel="noopener noreferrer">פתח תיקייה בדרייב ↗</a>` : ''}
              <button type="button" class="ds-btn ${isLocked ? 'ds-btn-soft' : 'ds-btn-warn'} ds-btn-sm" data-act="toggleLock" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>
                ${isLocked ? 'פתח עריכה' : 'נעל עריכה'}
              </button>
              <button type="button" class="ds-btn ds-btn-ghost ds-btn-sm" data-act="toggleVisible" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>
                ${isHidden ? 'הצג לחניכים' : 'הסתר מחניכים'}
              </button>
              <button type="button" class="ds-btn ds-btn-ghost ds-btn-sm" data-act="toggleAddStudent" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>
                + הוסף חניך למטלה
              </button>
              ${canDeleteAssignment(a) ? `<button type="button" class="ds-btn ds-btn-delete-subtle ds-btn-sm" data-act="openDeleteModal" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                <span>מחק מטלה</span>
              </button>` : ''}
            </div>

            ${addOpen ? `<div class="ds-add-student-box">
              <select class="ds-select" id="dsAddStudentSelect" aria-label="בחירת חניך להוספה למטלה">
                <option value="">בחרו חניך מהרשימה...</option>
                ${missingStudents.map(s => `<option value="${esc(s.dsKey)}"${s.dsKey === state.addStudentKey ? ' selected' : ''}>${esc(Core.studentTeacherLabel(s, state.indexes.duplicateNames))}${s.cls ? ` (${esc(classDisplay(s.cls))})` : ''}</option>`).join('')}
              </select>
              ${!a.templateId ? `<input type="url" id="dsAddStudentTemplate" class="ds-input ds-input-ltr" style="flex:1 1 220px;min-height:36px;" value="${esc(state.addStudentTemplateOverride)}" placeholder="קישור למסמך התבנית ב-Google Docs">` : ''}
              <button type="button" class="ds-btn ds-btn-primary ds-btn-sm" data-act="confirmAddStudent" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>הפק עותק לחניך</button>
              <button type="button" class="ds-btn ds-btn-ghost ds-btn-sm" data-act="toggleAddStudent" data-id="${esc(a.id)}">סגור</button>
            </div>` : ''}
          </article>`;
        }).join('')}</div>`;

    return `<section class="ds-card" aria-label="המטלות שהופצו">
      <div class="ds-list-head">
        <div>
          <h2 class="ds-card-title" style="margin-bottom:2px;">המטלות שהופצו</h2>
          <p class="ds-card-sub" style="margin-bottom:0;">שליטה מהירה בנעילת עריכה, הצגה לחניכים והוספת חניכים מאוחרים.</p>
        </div>
        <div class="ds-list-controls">
          <div class="ds-seg" role="group" aria-label="סינון בעלות מטלות">
            <button type="button" data-act="filterScope" data-scope="mine" aria-pressed="${state.filterScope === 'mine'}">המטלות שלי</button>
            <button type="button" data-act="filterScope" data-scope="all" aria-pressed="${state.filterScope === 'all'}">כלל בית הספר</button>
          </div>
          <input type="search" id="dsListSearch" class="ds-search-input" value="${esc(state.listSearch)}" placeholder="חיפוש מטלה, מקצוע או כיתה..." autocomplete="off" aria-label="חיפוש במטלות">
        </div>
      </div>
      ${listHtml}
    </section>`;
  }

  function renderDeleteModal() {
    if (!state.deleteModalAssignmentId) return '';
    const a = state.assignments.find(item => item.id === state.deleteModalAssignmentId);
    if (!a) return '';
    const copyCount = Object.keys(a.copies || {}).length;
    const dis = state.deletingAssignment ? ' disabled' : '';

    return `<div class="ds-modal-backdrop" data-act="closeDeleteModalBackdrop" role="presentation">
      <div class="ds-modal-card" role="dialog" aria-modal="true" aria-labelledby="dsDeleteModalTitle">
        <h3 id="dsDeleteModalTitle" class="ds-modal-title">מחיקת מטלה והעברה לאשפה</h3>
        <p class="ds-modal-body">
          המטלה <strong>"${esc(a.title || 'מטלה ללא שם')}"</strong> (<span class="tabular">${copyCount}</span> עותקים) תוסר מרשימת המורים ומדף החניכים.
        </p>
        <p class="ds-modal-note">
          תיקיית המסמכים ב-Google Drive תועבר לאשפה בלבד (ניתן לשחזר אותה במשך 30 יום מתוך האשפה בדרייב).
        </p>
        <div class="ds-modal-actions">
          <button type="button" class="ds-btn ds-btn-ghost" data-act="closeDeleteModal"${dis}>ביטול</button>
          <button type="button" class="ds-btn ds-btn-danger-solid" data-act="confirmDeleteAssignment" data-id="${esc(a.id)}"${dis}>
            ${state.deletingAssignment ? 'מעביר לאשפה...' : 'העבר לאשפה ומחק מטלה'}
          </button>
        </div>
      </div>
    </div>`;
  }

  function render() {
    renderTopbar();
    const main = $('dsTeacherMain');
    if (!main) return;

    if (!state.authReady) {
      main.innerHTML = `<div class="ds-empty">טוען...</div>`;
      return;
    }

    if (!state.user) {
      main.innerHTML = renderAuthGate();
      return;
    }

    if (state.loadingData) {
      main.innerHTML = `<div class="ds-empty">טוען את נתוני המטלות והחניכים...</div>`;
      return;
    }

    main.innerHTML = `<div class="ds-teacher-grid">
      <div>
        ${renderDistributeCard()}
        ${renderAssignmentsCard()}
      </div>
      ${renderPinLookupCard()}
    </div>${renderDeleteModal()}`;
  }

  function updateGroupActiveClass(prevIdx, nextIdx) {
    const listEl = $('dsGroupListbox');
    if (!listEl) return;
    const prevEl = prevIdx >= 0 ? listEl.querySelector(`.ds-combo-opt[data-idx="${prevIdx}"]`) : null;
    if (prevEl) prevEl.classList.remove('is-active');
    const nextEl = nextIdx >= 0 ? listEl.querySelector(`.ds-combo-opt[data-idx="${nextIdx}"]`) : null;
    if (nextEl) {
      nextEl.classList.add('is-active');
      if (typeof nextEl.scrollIntoView === 'function') nextEl.scrollIntoView({ block: 'nearest' });
    }
  }

  function updateGroupComboUi() {
    const inp = $('dsGroupSearch');
    const listEl = $('dsGroupListbox');
    const clearBtn = $('dsGroupClearBtn');
    if (inp) inp.setAttribute('aria-expanded', String(state.groupDropdownOpen));
    if (clearBtn) clearBtn.hidden = !state.groupQuery || state.distributing;
    if (listEl) {
      if (state.groupDropdownOpen) {
        const matches = Core.filterGroupOptions(groupOptionsList(), state.groupQuery);
        listEl.innerHTML = renderGroupListboxInner(matches);
      }
      listEl.hidden = !state.groupDropdownOpen;
      if (state.groupDropdownOpen && state.groupActiveIdx >= 0) {
        const activeEl = listEl.querySelector(`.ds-combo-opt[data-idx="${state.groupActiveIdx}"]`);
        if (activeEl && typeof activeEl.scrollIntoView === 'function') {
          activeEl.scrollIntoView({ block: 'nearest' });
        }
      }
    }
    updateTemplateHintOnly();
  }

  function pickGroupOption(value, label) {
    state.selectedTarget = value;
    state.groupQuery = label || groupDisplay(value);
    state.groupDropdownOpen = false;
    state.groupActiveIdx = -1;
    syncSelectedTargetStudents();
    render();
  }

  function updatePinResultsOnly() {
    const wrap = $('dsPinResultsWrap');
    if (wrap) wrap.innerHTML = renderPinResultsInner();
  }

  function updateDistProgressInPlace() {
    const wrap = $('dsDistProgressWrap');
    if (!wrap || !state.distProgress) return false;
    const pct = state.distProgress.total > 0
      ? Math.round((state.distProgress.completed / state.distProgress.total) * 100)
      : 10;
    const textEl = $('dsDistProgressText');
    const pctEl = $('dsDistProgressPct');
    const fillEl = $('dsDistProgressFill');
    if (textEl) textEl.textContent = state.distProgress.text;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (fillEl) fillEl.style.width = `${pct}%`;
    return true;
  }

  function updateTemplateHintOnly() {
    const hint = $('dsTemplateHint');
    const btn = $('dsDistributeBtn');
    const templateId = Drive.extractFileId(state.templateUrl);
    const hasUrl = state.templateUrl.trim().length > 0;
    if (hint) {
      if (hasUrl && templateId) hint.innerHTML = '<span class="ds-hint is-ok">✓ הקישור תקין וזוהה בהצלחה</span>';
      else if (hasUrl) hint.innerHTML = '<span class="ds-hint is-err">הקישור לא נראה כמו מסמך Google Docs תקין — בדקו שהועתק במלואו</span>';
      else hint.innerHTML = '<span class="ds-hint">הדביקו קישור רגיל למסמך Google Docs שישמש כתבנית.</span>';
    }
    if (btn) {
      const configMissing = !state.config?.sharedDriveId || !state.config?.oauthClientId;
      const targetStudents = studentsForTarget(state.audienceMode, state.selectedTarget);
      const selectedCount = targetStudents.filter(s => state.selectedKeys.has(s.dsKey)).length;
      btn.disabled = state.distributing || configMissing || !state.title.trim() || !state.subject.trim()
        || !state.selectedTarget || selectedCount === 0 || !templateId;
    }
  }

  async function handleSignIn() {
    if (!fbAuth) return;
    state.authError = '';
    render();
    try {
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ hd: Core.ORG_DOMAIN, prompt: 'select_account' });
      const cred = await fbAuth.signInWithPopup(provider);
      const user = cred?.user;
      if (user && !Core.isOrgEmail(user.email)) {
        await fbAuth.signOut();
        state.user = null;
        state.authError = `נכנסת עם החשבון ${user.email}. כדי להפיץ מסמכים יש להתחבר עם חשבון בית הספר (@${Core.ORG_DOMAIN}).`;
        render();
      }
    } catch (err) {
      if (err?.code === 'auth/popup-closed-by-user') return;
      state.authError = 'ההתחברות לא הושלמה. נסו שוב עם חשבון בית הספר.';
      render();
    }
  }

  async function handleSignOut() {
    Drive.clearDriveToken();
    if (unsubAssignments) { unsubAssignments(); unsubAssignments = null; }
    state.user = null;
    state.assignments = [];
    if (fbAuth) await fbAuth.signOut().catch(() => {});
    render();
  }

  async function handleDistribute() {
    if (state.distributing) return;
    const title = state.title.trim();
    const subject = state.subject.trim();
    const rawTarget = state.selectedTarget;
    const targetLabel = state.audienceMode === 'class' ? classDisplay(rawTarget) : groupDisplay(rawTarget);
    const templateId = Drive.extractFileId(state.templateUrl);
    const chosen = studentsForTarget(state.audienceMode, rawTarget).filter(s => state.selectedKeys.has(s.dsKey));

    if (!title || !subject || !targetLabel || !templateId || !chosen.length) {
      toast('יש למלא את כל השדות ולבחור לפחות חניך אחד.', true);
      return;
    }

    state.distributing = true;
    state.distResult = null;
    state.distProgress = { completed: 0, total: chosen.length, text: 'מתחבר ל-Google Drive...' };
    render();

    try {
      const token = await ensureDriveToken(false);
      renderTopbar();

      const now = Date.now();
      const folderName = `${title} (${Core.formatDateDDMMYY(now)})`;
      state.distProgress = { completed: 0, total: chosen.length, text: 'מכין תיקיית מטלה בדרייב...' };
      render();

      const { folderId, folderUrl } = await Drive.ensureFolderPath(
        token,
        state.config.sharedDriveId,
        [subject, targetLabel, folderName]
      );

      state.distProgress = { completed: 0, total: chosen.length, text: `0 / ${chosen.length} עותקים נוצרו` };
      render();

      const batch = await Drive.runBatched(
        chosen,
        async student => {
          const studentName = Core.studentDisplayName(student, true) || student.dsKey;
          const fileName = `${studentName} - ${title}`;
          const copy = await Drive.copyAndShareForStudent(token, templateId, folderId, fileName);
          return {
            dsKey: student.dsKey,
            docId: copy.docId,
            docUrl: copy.docUrl,
            permissionId: copy.permissionId,
            studentName: Core.studentDisplayName(student)
          };
        },
        {
          concurrency: 7,
          onProgress: p => {
            state.distProgress = {
              completed: p.completed,
              total: p.total,
              text: `${p.succeeded} / ${p.total} עותקים נוצרו`
            };
            if (!updateDistProgressInPlace()) render();
          }
        }
      );

      if (!batch.succeeded.length) {
        throw new Error('לא הצלחנו ליצור עותקים בדרייב. בדקו שיש לכם הרשאת גישה למסמך התבנית ולתיקייה המשותפת.');
      }

      const copies = {};
      for (const item of batch.succeeded) {
        const r = item.result;
        copies[r.dsKey] = {
          docId: r.docId,
          docUrl: r.docUrl,
          permissionId: r.permissionId,
          studentName: r.studentName
        };
      }

      await fbDb.collection('docShareAssignments').add({
        title,
        subject,
        targetLabel,
        teacherName: state.user.displayName || state.user.email,
        teacherEmail: state.user.email,
        templateId,
        folderId,
        folderUrl,
        status: 'open',
        visible: true,
        createdAt: now,
        copies
      });

      const failedNames = batch.failed.map(f => Core.studentDisplayName(f.item) || f.item.dsKey);
      state.distResult = {
        title,
        folderUrl,
        okCount: batch.succeeded.length,
        failedNames
      };
      state.title = '';
      state.templateUrl = '';
      toast(`נוצרו ${batch.succeeded.length} עותקים אישיים בהצלחה!`);
    } catch (err) {
      toast(err?.message || 'ההפצה נכשלה. נסו שוב.', true);
    } finally {
      state.distributing = false;
      state.distProgress = null;
      render();
    }
  }

  async function handleToggleLock(assignmentId) {
    const assignment = state.assignments.find(a => a.id === assignmentId);
    if (!assignment || state.busyAssignmentId) return;
    const nextLock = assignment.status !== 'locked';
    const copyCount = Object.keys(assignment.copies || {}).length;

    state.busyAssignmentId = assignmentId;
    state.busyAssignmentMsg = nextLock ? 'נועל עריכה בדרייב...' : 'פותח עריכה בדרייב...';
    render();

    try {
      const token = await ensureDriveToken(false);
      renderTopbar();

      const res = await Drive.setAssignmentLock(token, assignment.copies || {}, nextLock, {
        concurrency: 10,
        onProgress: p => {
          state.busyAssignmentMsg = `${nextLock ? 'נועל' : 'פותח'} ${p.completed} / ${p.total} מסמכים...`;
          render();
        }
      });

      if (copyCount > 0 && res.succeeded.length === 0) {
        throw new Error('לא הצלחנו לעדכן את ההרשאות בדרייב.');
      }

      await fbDb.collection('docShareAssignments').doc(assignmentId).update({
        status: nextLock ? 'locked' : 'open'
      });

      toast(nextLock
        ? `המטלה ננעלה לקריאה בלבד (${res.succeeded.length}/${copyCount})`
        : `העריכה נפתחה מחדש (${res.succeeded.length}/${copyCount})`);
    } catch (err) {
      toast(err?.message || 'עדכון הנעילה נכשל.', true);
    } finally {
      state.busyAssignmentId = '';
      state.busyAssignmentMsg = '';
      render();
    }
  }

  async function handleToggleVisible(assignmentId) {
    const assignment = state.assignments.find(a => a.id === assignmentId);
    if (!assignment || state.busyAssignmentId) return;
    const nextVisible = assignment.visible === false;
    try {
      await fbDb.collection('docShareAssignments').doc(assignmentId).update({
        visible: nextVisible
      });
      toast(nextVisible ? 'המטלה הוצגה לחניכים' : 'המטלה הוסתרה מדף החניכים');
    } catch (err) {
      toast(err?.message || 'עדכון הנראות נכשל.', true);
    }
  }

  async function handleAddStudent(assignmentId) {
    const assignment = state.assignments.find(a => a.id === assignmentId);
    if (!assignment || state.busyAssignmentId) return;
    const dsKey = state.addStudentKey;
    const student = state.roster?.students?.[dsKey];
    if (!dsKey || !student) {
      toast('יש לבחור חניך מהרשימה.', true);
      return;
    }
    const templateId = assignment.templateId || Drive.extractFileId(state.addStudentTemplateOverride);
    if (!templateId) {
      toast('יש להדביק קישור למסמך התבנית כדי להפיק עותק נוסף.', true);
      return;
    }

    state.busyAssignmentId = assignmentId;
    state.busyAssignmentMsg = `מפיק עותק אישי עבור ${Core.studentDisplayName(student)}...`;
    render();

    try {
      const token = await ensureDriveToken(false);
      renderTopbar();

      const fileName = `${Core.studentDisplayName(student, true) || dsKey} - ${assignment.title}`;
      const copy = await Drive.copyAndShareForStudent(token, templateId, assignment.folderId, fileName);

      if (assignment.status === 'locked') {
        await Drive.setAssignmentLock(token, [{ dsKey, docId: copy.docId, permissionId: copy.permissionId }], true);
      }

      const nextCopies = Object.assign({}, assignment.copies || {}, {
        [dsKey]: {
          docId: copy.docId,
          docUrl: copy.docUrl,
          permissionId: copy.permissionId,
          studentName: Core.studentDisplayName(student)
        }
      });

      const updatePayload = { copies: nextCopies };
      if (!assignment.templateId) updatePayload.templateId = templateId;
      await fbDb.collection('docShareAssignments').doc(assignmentId).update(updatePayload);

      state.addStudentAssignmentId = '';
      state.addStudentKey = '';
      state.addStudentTemplateOverride = '';
      toast(`נוצר עותק אישי עבור ${Core.studentDisplayName(student)}`);
    } catch (err) {
      toast(err?.message || 'הפקת העותק לחניך נכשלה.', true);
    } finally {
      state.busyAssignmentId = '';
      state.busyAssignmentMsg = '';
      render();
    }
  }

  async function handleConfirmDeleteAssignment(assignmentId) {
    const assignment = state.assignments.find(a => a.id === assignmentId);
    if (!assignment || state.deletingAssignment) return;

    // Request Drive token immediately inside user click gesture to prevent popup blocking
    let token;
    try {
      token = await ensureDriveToken(false);
      renderTopbar();
    } catch (err) {
      toast(err?.message || 'נדרש חיבור ל-Google Drive כדי להעביר את תיקיית המטלה לאשפה.', true);
      return;
    }

    state.deletingAssignment = true;
    render();

    try {
      const trashRes = await Drive.trashFolder(token, assignment.folderId);
      await fbDb.collection('docShareAssignments').doc(assignmentId).delete();
      state.deleteModalAssignmentId = '';
      toast(trashRes.alreadyGone
        ? 'המטלה הוסרה מהרשימה (התיקייה כבר לא הייתה קיימת בדרייב).'
        : 'המטלה הועברה לאשפה ונמחקה מהרשימה.');
    } catch (err) {
      toast(err?.message || 'מחיקת המטלה נכשלה.', true);
    } finally {
      state.deletingAssignment = false;
      render();
    }
  }

  async function loadDataForTeacher() {
    state.loadingData = true;
    state.isAdmin = false;
    render();
    try {
      const emailLower = (state.user?.email || '').toLowerCase();
      const [cfgSnap, rosterSnap, allowedSnap] = await Promise.all([
        fbDb.collection('docShareMeta').doc('config').get(),
        fbDb.collection('docShareMeta').doc('roster').get(),
        emailLower ? fbDb.collection('allowedUsers').doc(emailLower).get().catch(() => null) : Promise.resolve(null)
      ]);
      state.config = cfgSnap.exists ? cfgSnap.data() : null;
      state.roster = rosterSnap.exists ? rosterSnap.data() : null;
      state.indexes = Core.buildDocShareIndexes(state.roster);
      state.isAdmin = Boolean(allowedSnap && allowedSnap.exists && allowedSnap.data()?.active !== false && allowedSnap.data()?.role === 'admin');

      if (unsubAssignments) unsubAssignments();
      unsubAssignments = fbDb.collection('docShareAssignments').onSnapshot(snap => {
        const list = [];
        snap.forEach(doc => list.push(Object.assign({ id: doc.id }, doc.data())));
        list.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
        state.assignments = list;
        state.loadingData = false;
        render();
      }, err => {
        state.loadingData = false;
        toast(err?.message || 'שגיאה בטעינת המטלות.', true);
        render();
      });
    } catch (err) {
      state.loadingData = false;
      toast(err?.message || 'טעינת הנתונים נכשלה.', true);
      render();
    }
  }

  function bindEvents() {
    document.addEventListener('click', e => {
      const btn = e.target.closest && e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'signIn') handleSignIn();
      else if (act === 'signOut') handleSignOut();
      else if (act === 'connectDrive') {
        ensureDriveToken(true).then(() => {
          renderTopbar();
          toast('Google Drive מחובר ומוכן להפצה');
        }).catch(err => toast(err?.message || 'חיבור הדרייב נכשל', true));
      } else if (act === 'audienceMode') {
        const mode = btn.dataset.mode === 'group' ? 'group' : 'class';
        if (state.audienceMode !== mode) {
          state.audienceMode = mode;
          state.selectedTarget = '';
          state.groupQuery = '';
          state.groupDropdownOpen = false;
          state.groupActiveIdx = -1;
          state.selectedKeys = new Set();
          render();
        }
      } else if (act === 'pickGroupOption') {
        pickGroupOption(btn.dataset.value || '', btn.dataset.label || '');
      } else if (act === 'clearGroupSearch') {
        state.selectedTarget = '';
        state.groupQuery = '';
        state.groupDropdownOpen = true;
        state.groupActiveIdx = -1;
        state.selectedKeys = new Set();
        render();
        const inp = $('dsGroupSearch');
        if (inp) inp.focus();
      } else if (act === 'selectAllStudents') {
        syncSelectedTargetStudents();
        render();
      } else if (act === 'clearAllStudents') {
        state.selectedKeys = new Set();
        render();
      } else if (act === 'toggleChecklist') {
        state.checklistOpen = !state.checklistOpen;
        render();
      } else if (act === 'distribute') {
        handleDistribute();
      } else if (act === 'filterScope') {
        state.filterScope = btn.dataset.scope === 'all' ? 'all' : 'mine';
        render();
      } else if (act === 'toggleLock') {
        handleToggleLock(btn.dataset.id);
      } else if (act === 'toggleVisible') {
        handleToggleVisible(btn.dataset.id);
      } else if (act === 'toggleAddStudent') {
        const id = btn.dataset.id;
        state.addStudentAssignmentId = state.addStudentAssignmentId === id ? '' : id;
        state.addStudentKey = '';
        state.addStudentTemplateOverride = '';
        render();
      } else if (act === 'confirmAddStudent') {
        handleAddStudent(btn.dataset.id);
      } else if (act === 'openDeleteModal') {
        state.deleteModalAssignmentId = btn.dataset.id || '';
        state.deletingAssignment = false;
        render();
      } else if (act === 'closeDeleteModal') {
        if (!state.deletingAssignment) {
          state.deleteModalAssignmentId = '';
          render();
        }
      } else if (act === 'closeDeleteModalBackdrop') {
        if (e.target === btn && !state.deletingAssignment) {
          state.deleteModalAssignmentId = '';
          render();
        }
      } else if (act === 'confirmDeleteAssignment') {
        handleConfirmDeleteAssignment(btn.dataset.id);
      }
    });

    document.addEventListener('click', e => {
      if (state.groupDropdownOpen) {
        const combo = $('dsGroupCombo');
        if (combo && !combo.contains(e.target)) {
          state.groupDropdownOpen = false;
          state.groupActiveIdx = -1;
          updateGroupComboUi();
        }
      }
    });

    document.addEventListener('focusin', e => {
      if (e.target && e.target.id === 'dsGroupSearch' && !state.groupDropdownOpen) {
        state.groupDropdownOpen = true;
        state.groupActiveIdx = -1;
        updateGroupComboUi();
      }
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && state.deleteModalAssignmentId && !state.deletingAssignment) {
        state.deleteModalAssignmentId = '';
        render();
        return;
      }
      if (e.target && e.target.id === 'dsGroupSearch') {
        const matches = Core.filterGroupOptions(groupOptionsList(), state.groupQuery);
        const visibleCount = Math.min(matches.length, MAX_VISIBLE_GROUPS);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const wasOpen = state.groupDropdownOpen;
          const prevIdx = state.groupActiveIdx;
          state.groupDropdownOpen = true;
          if (visibleCount) {
            state.groupActiveIdx = (state.groupActiveIdx + 1) % visibleCount;
          }
          if (!wasOpen) updateGroupComboUi();
          else updateGroupActiveClass(prevIdx, state.groupActiveIdx);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const wasOpen = state.groupDropdownOpen;
          const prevIdx = state.groupActiveIdx;
          state.groupDropdownOpen = true;
          if (visibleCount) {
            state.groupActiveIdx = state.groupActiveIdx <= 0 ? visibleCount - 1 : state.groupActiveIdx - 1;
          }
          if (!wasOpen) updateGroupComboUi();
          else updateGroupActiveClass(prevIdx, state.groupActiveIdx);
        } else if (e.key === 'Enter' && state.groupDropdownOpen && visibleCount) {
          e.preventDefault();
          const chosen = matches[state.groupActiveIdx >= 0 ? state.groupActiveIdx : 0];
          if (chosen) pickGroupOption(chosen.value, chosen.label);
        } else if (e.key === 'Escape' && state.groupDropdownOpen) {
          e.preventDefault();
          state.groupDropdownOpen = false;
          state.groupActiveIdx = -1;
          updateGroupComboUi();
        }
      }
    });

    document.addEventListener('input', e => {
      const id = e.target.id;
      if (id === 'dsTitle') {
        state.title = e.target.value;
        updateTemplateHintOnly();
      } else if (id === 'dsSubject') {
        state.subject = e.target.value;
        updateTemplateHintOnly();
      } else if (id === 'dsTemplateUrl') {
        state.templateUrl = e.target.value;
        updateTemplateHintOnly();
      } else if (id === 'dsGroupSearch') {
        const val = e.target.value;
        const hadSelection = Boolean(state.selectedTarget);
        state.groupQuery = val;
        state.groupDropdownOpen = true;
        state.groupActiveIdx = -1;
        if (hadSelection && val !== groupDisplay(state.selectedTarget)) {
          state.selectedTarget = '';
          state.selectedKeys = new Set();
          const pos = e.target.selectionStart;
          render();
          const inp = $('dsGroupSearch');
          if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch {} }
        } else {
          updateGroupComboUi();
        }
      } else if (id === 'dsPinSearch') {
        state.pinQuery = e.target.value;
        updatePinResultsOnly();
      } else if (id === 'dsListSearch') {
        state.listSearch = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const inp = $('dsListSearch');
        if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch {} }
      } else if (id === 'dsAddStudentTemplate') {
        state.addStudentTemplateOverride = e.target.value;
      }
    });

    document.addEventListener('change', e => {
      const target = e.target;
      if (target.id === 'dsTargetSelect') {
        state.selectedTarget = target.value;
        syncSelectedTargetStudents();
        render();
      } else if (target.id === 'dsAddStudentSelect') {
        state.addStudentKey = target.value;
      } else if (target.dataset && target.dataset.studentKey) {
        const key = target.dataset.studentKey;
        if (target.checked) state.selectedKeys.add(key);
        else state.selectedKeys.delete(key);
        render();
      }
    });
  }

  async function initFirebase() {
    if (!root.firebase || !root.FIREBASE_CONFIG) {
      state.authReady = true;
      state.authError = 'הגדרות החיבור למערכת אינן זמינות.';
      render();
      return;
    }
    try {
      const app = firebase.apps.find(a => a.name === APP_NAME)
        || firebase.initializeApp(root.FIREBASE_CONFIG, APP_NAME);
      fbAuth = app.auth();
      fbDb = app.firestore();
      if (firebase.auth?.Auth?.Persistence?.SESSION && typeof fbAuth.setPersistence === 'function') {
        await fbAuth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
      }

      fbAuth.onAuthStateChanged(async user => {
        state.authReady = true;
        if (user && !Core.isOrgEmail(user.email)) {
          const email = user.email;
          await fbAuth.signOut().catch(() => {});
          state.user = null;
          state.authError = `נכנסת עם החשבון ${email}. כדי להפיץ מסמכים יש להתחבר עם חשבון בית הספר (@${Core.ORG_DOMAIN}).`;
          render();
          return;
        }
        state.user = user || null;
        if (user) {
          state.authError = '';
          loadDataForTeacher();
        } else {
          if (unsubAssignments) { unsubAssignments(); unsubAssignments = null; }
          render();
        }
      });
    } catch (err) {
      state.authReady = true;
      state.authError = err?.message || 'החיבור למערכת נכשל.';
      render();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    render();
    initFirebase();
  });
})(typeof window !== 'undefined' ? window : globalThis);
