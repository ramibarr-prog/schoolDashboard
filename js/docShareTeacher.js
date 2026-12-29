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

  /* Clean inline monoline SVGs (stroke="currentColor") matching assets/docshare/icons/ */
  const ICONS = {
    drawerClosed: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="9.5" y1="8" x2="14.5" y2="8"/><line x1="9.5" y1="16" x2="14.5" y2="16"/></svg>`,
    stackedPapers: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 3.5 8l8.5 4.5L20.5 8 12 3.5Z"/><path d="M3.5 12.2 12 16.7l8.5-4.5"/><path d="M3.5 16.3 12 20.8l8.5-4.5"/></svg>`,
    stamp: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 11.5V8.8c0-.9-.5-1.6-1.1-2.2a2.8 2.8 0 0 1-.4-3.1A2.7 2.7 0 0 1 11 2h2a2.7 2.7 0 0 1 2.5 1.5 2.8 2.8 0 0 1-.4 3.1c-.6.6-1.1 1.3-1.1 2.2v2.7"/><path d="M5.5 11.5h13a2 2 0 0 1 2 2v2a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-2a2 2 0 0 1 2-2Z"/><line x1="4.5" y1="20" x2="19.5" y2="20"/></svg>`,
    pinTag: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="6.5" width="19" height="11" rx="2.5"/><circle cx="7" cy="12" r="1" fill="currentColor"/><circle cx="10.33" cy="12" r="1" fill="currentColor"/><circle cx="13.67" cy="12" r="1" fill="currentColor"/><circle cx="17" cy="12" r="1" fill="currentColor"/></svg>`,
    paperSheet: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5L14 2.5Z"/><path d="M14 2.5v5h5"/><line x1="8.5" y1="12.5" x2="15.5" y2="12.5"/><line x1="8.5" y1="16" x2="13.5" y2="16"/></svg>`,
    sliders: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>`,
    trash: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,
    closeX: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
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

    // Distribute form state (checklist collapsed by default for single-screen compactness)
    title: '',
    subject: '',
    audienceMode: 'class', // 'class' | 'group'
    selectedTarget: '',
    groupQuery: '',
    groupDropdownOpen: false,
    groupActiveIdx: -1,
    selectedKeys: new Set(),
    templateUrl: '',
    checklistOpen: false,
    distributing: false,
    distProgress: null, // { completed, total, text }
    distResult: null,   // { title, folderUrl, okCount, failedNames }

    // Assignments list state
    filterScope: 'mine', // 'mine' | 'all'
    listSearch: '',
    busyAssignmentId: '',
    busyAssignmentMsg: '',
    justSealedId: '',
    addStudentAssignmentId: '',
    addStudentKey: '',
    addStudentTemplateOverride: '',
    deleteModalAssignmentId: '',
    deletingAssignment: false,

    // Quick PIN lookup modal
    pinModalOpen: false,
    pinQuery: '',
    pinSelectedKey: ''
  };

  let fbAuth = null;
  let fbDb = null;
  let unsubAssignments = null;
  let toastTimer = null;
  let stampTimer = null;

  function toast(msg, isError = false) {
    const el = $('dsToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('is-err', Boolean(isError));
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 3600);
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

  function subjectColorIndex(subject) {
    const str = String(subject || '').trim();
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return Math.abs(h) % 6;
  }

  function renderPinBoxesHtml(pin) {
    const raw = String(pin || '').trim().padEnd(4, '—').slice(0, 4);
    const digits = raw.split('');
    return `<div class="ds-pin-modal-slots" dir="ltr" aria-label="קוד אישי ${esc(String(pin || '').trim())}">
      ${digits.map(d => `<span class="ds-pin-modal-slot tabular">${esc(d)}</span>`).join('')}
    </div>`;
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

  /* ==================== Top Bar ==================== */
  function renderTopbar() {
    const host = $('dsTeacherBarActions');
    if (!host) return;
    if (!state.user) {
      host.innerHTML = '';
      return;
    }
    const driveReady = Boolean(state.config?.oauthClientId && Drive.hasValidDriveToken(state.config.oauthClientId, state.user.email));
    const userLabel = state.user.displayName || state.user.email || '';
    host.innerHTML = `
      <button type="button" class="ds-nav-btn is-pin-trigger" data-act="openPinModal">
        ${ICONS.pinTag}
        <span>קוד PIN של חניך</span>
      </button>
      <button type="button" class="ds-nav-btn${driveReady ? ' is-connected' : ''}" data-act="connectDrive" title="${driveReady ? 'Google Drive מחובר' : 'חיבור ל-Google Drive'}">
        ${driveReady ? 'דרייב מחובר ✓' : 'חיבור דרייב'}
      </button>
      <a class="ds-nav-btn" href="docs.html" target="_blank" rel="noopener noreferrer">
        <span>קיר המגירות ↗</span>
      </a>
      <button type="button" class="ds-nav-btn" data-act="signOut" title="${esc(userLabel ? `יציאה (${userLabel})` : 'יציאה')}">יציאה</button>
    `;
  }

  /* ==================== Auth Gate ==================== */
  function renderAuthGate() {
    return `<div class="ds-auth-wrap">
      <section class="ds-paper-card" style="padding:30px 28px;align-items:center;">
        <div class="ds-auth-icon" aria-hidden="true">${ICONS.drawerClosed}</div>
        <h2 class="ds-card-heading" style="font-size:1.6rem;">שולחן מורה</h2>
        <p class="ds-card-sub" style="margin-bottom:8px;">התחבר עם חשבון בית הספר (<strong>@${esc(Core.ORG_DOMAIN)}</strong>) כדי להניח דפים במגירות החניכים, לחתום עריכה ולהציץ בקודי PIN.</p>
        ${state.authError ? `<div class="ds-alert ds-alert-err" role="alert" style="width:100%;">${esc(state.authError)}</div>` : ''}
        <button type="button" class="ds-btn ds-btn-primary ds-btn-lg" data-act="signIn" style="width:100%;">התחברות עם חשבון בית הספר</button>
      </section>
    </div>`;
  }

  /* ==================== PIN Peek Modal (Wooden Drawer Front) ==================== */
  function matchPinItems() {
    const items = state.indexes.pinSearchItems;
    const normQ = Core.normalizeSearchText(state.pinQuery);
    if (!normQ) return [];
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
    return matches;
  }

  function renderPinSpotlightCard(item) {
    return `<div class="ds-pin-spotlight" aria-live="polite">
      <div class="ds-masking-tape ds-masking-tape-sm" aria-hidden="true"></div>
      <div class="ds-pin-spotlight-head">
        <span class="ds-pin-spotlight-name">${esc(item.displayName)}</span>
        ${item.clsLabel ? `<span class="ds-animal-tag tabular">${esc(item.clsLabel)}</span>` : ''}
      </div>
      ${renderPinBoxesHtml(item.pin)}
    </div>`;
  }

  function renderPinResultsInner() {
    const items = state.indexes.pinSearchItems;
    if (!items.length) {
      return `<div class="ds-pin-placeholder">רשימת החניכים עדיין לא סונכרנה מלוח הבקרה.</div>`;
    }

    const normQ = Core.normalizeSearchText(state.pinQuery);
    if (!normQ) {
      const picked = state.pinSelectedKey ? items.find(s => s.dsKey === state.pinSelectedKey) : null;
      if (picked) {
        return renderPinSpotlightCard(picked);
      }
      return `<div class="ds-pin-placeholder">
        <span>הקלד שם חניך כדי להציג את קוד הכניסה למגירה</span>
      </div>`;
    }

    const matches = matchPinItems();
    if (!matches.length) {
      return `<div class="ds-pin-placeholder">לא נמצאו חניכים התואמים לחיפוש.</div>`;
    }

    // Automatically spotlight when 1 match, or when teacher clicked a student in the match list
    const spotlightItem = matches.length === 1
      ? matches[0]
      : (state.pinSelectedKey ? matches.find(s => s.dsKey === state.pinSelectedKey) : null);

    const spotlightHtml = spotlightItem ? renderPinSpotlightCard(spotlightItem) : '';

    if (matches.length === 1) {
      return spotlightHtml;
    }

    const visible = matches.length > MAX_VISIBLE_PINS ? matches.slice(0, MAX_VISIBLE_PINS) : matches;
    const rowsHtml = visible.map(s => {
      const isPicked = spotlightItem && spotlightItem.dsKey === s.dsKey;
      return `<button type="button" class="ds-pin-row${isPicked ? ' is-picked' : ''}" data-act="pickPinStudent" data-key="${esc(s.dsKey)}">
        <div>
          <div class="ds-pin-name">${esc(s.displayName)}</div>
          <div class="ds-pin-cls">${esc(s.clsLabel || 'ללא כיתה')}</div>
        </div>
        <div class="ds-pin-code-sm tabular" dir="ltr" aria-label="קוד אישי ${esc(s.pin)}">${esc(s.pin || '----')}</div>
      </button>`;
    }).join('');

    const capHtml = matches.length > MAX_VISIBLE_PINS
      ? `<div class="ds-combo-cap tabular">מציג ${MAX_VISIBLE_PINS} מתוך ${matches.length} חניכים — המשך להקליד לצמצום</div>`
      : '';

    return `${spotlightHtml}<div class="ds-pin-results">${rowsHtml}${capHtml}</div>`;
  }

  function renderPinModal() {
    if (!state.pinModalOpen) return '';
    return `<div class="ds-modal-backdrop" data-act="closePinModalBackdrop" role="presentation">
      <div class="ds-pin-modal-drawer" role="dialog" aria-modal="true" aria-labelledby="dsPinModalTitle">
        <div class="ds-drawer-accent-bar" aria-hidden="true"></div>
        <div class="ds-pin-modal-head">
          <h2 id="dsPinModalTitle" class="ds-pin-modal-title">${ICONS.pinTag}<span>קוד PIN של חניך</span></h2>
          <button type="button" class="ds-pin-modal-close" data-act="closePinModal" aria-label="סגור חלונית קוד PIN">${ICONS.closeX}</button>
        </div>
        <input type="search" id="dsPinSearch" class="ds-input ds-pin-modal-input" value="${esc(state.pinQuery)}" placeholder="הקלד שם חניך..." autocomplete="off" aria-label="חיפוש קוד אישי לפי שם חניך">
        <div id="dsPinResultsWrap" class="ds-pin-modal-results">${renderPinResultsInner()}</div>
        <div class="ds-drawer-pull-wrap" aria-hidden="true">
          <div class="ds-drawer-pull"></div>
        </div>
      </div>
    </div>`;
  }

  /* ==================== Compact Single-Screen Distribute Form ==================== */
  function renderDistributeCard() {
    const configMissing = !state.config?.sharedDriveId || !state.config?.oauthClientId;
    const targets = state.audienceMode === 'class' ? availableClasses() : availableGroups();
    const targetStudents = studentsForTarget(state.audienceMode, state.selectedTarget);
    const selectedCount = targetStudents.filter(s => state.selectedKeys.has(s.dsKey)).length;
    const templateId = Drive.extractFileId(state.templateUrl);
    const hasUrlInput = state.templateUrl.trim().length > 0;
    const subjects = suggestedSubjects();

    let templateHint = '';
    if (hasUrlInput && templateId) {
      templateHint = '<span class="ds-hint is-ok">✓ הקישור תקין וזוהה בהצלחה</span>';
    } else if (hasUrlInput && !templateId) {
      templateHint = '<span class="ds-hint is-err">הקישור לא נראה כמו מסמך Google Docs תקין — בדוק שהועתק במלואו</span>';
    }

    const canSubmit = !state.distributing && !configMissing && state.title.trim() && state.subject.trim()
      && state.selectedTarget && selectedCount > 0 && Boolean(templateId);

    const customizePillHtml = state.selectedTarget ? `
      <button type="button" class="ds-customize-pill" data-act="toggleChecklist" aria-expanded="${state.checklistOpen}"${state.distributing ? ' disabled' : ''}>
        ${ICONS.sliders}
        <span class="tabular">${selectedCount} חניכים · בחירה פרטנית</span>
      </button>
    ` : '';

    const checklistHtml = state.selectedTarget && state.checklistOpen ? `
      <div class="ds-checklist-box ds-span-2">
        <div class="ds-checklist-head">
          <span class="ds-checklist-count">נבחרו ${selectedCount} מתוך ${targetStudents.length} חניכים</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="selectAllStudents"${state.distributing ? ' disabled' : ''}>סמן הכול</button>
            <button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="clearAllStudents"${state.distributing ? ' disabled' : ''}>נקה בחירה</button>
            <button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="toggleChecklist">סגור רשימה ▴</button>
          </div>
        </div>
        <div class="ds-checklist-grid">
          ${targetStudents.map(s => {
            const checked = state.selectedKeys.has(s.dsKey);
            return `<label class="ds-check-item">
              <input type="checkbox" data-student-key="${esc(s.dsKey)}"${checked ? ' checked' : ''}${state.distributing ? ' disabled' : ''}>
              <span>${esc(Core.studentTeacherLabel(s, state.indexes.duplicateNames))}</span>
            </label>`;
          }).join('')}
        </div>
      </div>` : '';

    const progressHtml = state.distProgress ? (() => {
      const pct = state.distProgress.total > 0
        ? Math.round((state.distProgress.completed / state.distProgress.total) * 100)
        : 10;
      return `<div id="dsDistProgressWrap" class="ds-progress-wrap" role="status" aria-live="polite">
        <div class="ds-progress-label">
          <span id="dsDistProgressText">${esc(state.distProgress.text)}</span>
          <span id="dsDistProgressPct" class="tabular">${pct}%</span>
        </div>
        <div class="ds-progress-track"><div id="dsDistProgressFill" class="ds-progress-fill" style="width:${pct}%"></div></div>
      </div>`;
    })() : '';

    const successHtml = state.distResult ? `<div class="ds-success-box" role="status">
      <div>
        <strong>הדף "${esc(state.distResult.title)}" הונח ב-<span class="tabular">${state.distResult.okCount}</span> מגירות!</strong>
        ${state.distResult.failedNames.length ? `<div style="font-size:0.84rem;color:var(--ds-terra-ink);margin-top:2px;">לא נוצרו עותקים עבור: ${esc(state.distResult.failedNames.join(', '))}</div>` : ''}
      </div>
      <a class="ds-btn ds-btn-primary ds-btn-sm" href="${esc(state.distResult.folderUrl)}" target="_blank" rel="noopener noreferrer">פתח תיקייה בדרייב ↗</a>
    </div>` : '';

    return `<section class="ds-paper-card ds-distribute-card" aria-label="הנח דף חדש במגירות">
      <div class="ds-distribute-accent" aria-hidden="true"></div>
      <div class="ds-card-head">
        <h2 class="ds-card-heading">${ICONS.stackedPapers}<span>הנח דף חדש במגירות</span></h2>
      </div>

      ${configMissing ? `<div class="ds-alert ds-alert-warn">ההגדרות הראשוניות (תיקיית Shared Drive ו-OAuth Client ID) עדיין לא הוזנו בלוח הבקרה. פנה לרכזת/מנהל המערכת להשלמת החיבור.</div>` : ''}

      <div class="ds-form-compact">
        <div class="ds-field ds-span-2">
          <div class="ds-audience-bar">
            <div class="ds-seg" role="group" aria-label="סוג קהל יעד">
              <button type="button" data-act="audienceMode" data-mode="class" aria-pressed="${state.audienceMode === 'class'}"${state.distributing ? ' disabled' : ''}>כיתת אם</button>
              <button type="button" data-act="audienceMode" data-mode="group" aria-pressed="${state.audienceMode === 'group'}"${state.distributing ? ' disabled' : ''}>קבוצת לימוד</button>
            </div>
            ${state.audienceMode === 'class' ? `<select id="dsTargetSelect" class="ds-select" style="flex:1 1 200px;" aria-label="בחירת כיתת אם"${state.distributing ? ' disabled' : ''}>
              <option value="">בחר כיתת אם...</option>
              ${targets.map(t => `<option value="${esc(t)}"${t === state.selectedTarget ? ' selected' : ''}>${esc(classDisplay(t))}</option>`).join('')}
            </select>` : (() => {
              const matches = Core.filterGroupOptions(groupOptionsList(), state.groupQuery);
              return `<div class="ds-combo" id="dsGroupCombo">
                <input type="text" id="dsGroupSearch" class="ds-input ds-combo-input" role="combobox" aria-autocomplete="list" aria-expanded="${state.groupDropdownOpen}" aria-controls="dsGroupListbox" value="${esc(state.groupQuery)}" placeholder="בחר קבוצת לימוד..." autocomplete="off"${state.distributing ? ' disabled' : ''}>
                <button type="button" id="dsGroupClearBtn" class="ds-combo-clear" data-act="clearGroupSearch" aria-label="נקה בחירת קבוצה"${!state.groupQuery || state.distributing ? ' hidden' : ''}>✕</button>
                <div id="dsGroupListbox" class="ds-combo-list" role="listbox" aria-label="קבוצות לימוד תואמות"${state.groupDropdownOpen ? '' : ' hidden'}>
                  ${renderGroupListboxInner(matches)}
                </div>
              </div>`;
            })()}
            ${customizePillHtml}
          </div>
        </div>

        ${checklistHtml}

        <div class="ds-field">
          <label class="ds-label" for="dsTitle">שם הדף</label>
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
          <label class="ds-label" for="dsTemplateUrl">קישור למסמך Google Docs</label>
          <div class="ds-url-submit-row">
            <input type="url" id="dsTemplateUrl" class="ds-input ds-input-ltr" value="${esc(state.templateUrl)}" placeholder="https://docs.google.com/document/d/..." autocomplete="off"${state.distributing ? ' disabled' : ''}>
            <button type="button" id="dsDistributeBtn" class="ds-btn ds-btn-primary ds-btn-lg" data-act="distribute"${canSubmit ? '' : ' disabled'}>
              ${ICONS.stackedPapers}
              <span>${state.distributing ? 'מניח במגירות...' : 'הנח במגירות'}</span>
            </button>
          </div>
          <div id="dsTemplateHint">${templateHint}</div>
        </div>
      </div>

      ${progressHtml}
      ${successHtml}
    </section>`;
  }

  /* ==================== Assignments List (Live vs Sealed) ==================== */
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

    const liveCount = filtered.filter(a => a.status !== 'locked').length;
    const sealedCount = filtered.length - liveCount;
    const allStudents = rosterStudentsList();

    const listHtml = !filtered.length
      ? `<div class="ds-paper-card ds-empty-paper">
          ${state.assignments.length
            ? `<div class="ds-empty">לא נמצאו מטלות בסינון הנוכחי.</div>`
            : `<div class="ds-empty-desk">
                <strong class="ds-empty-desk-title">עדיין לא הונחו דפים במגירות</strong>
                <span class="ds-empty-desk-sub">מלא את הטופס למעלה כדי להניח את הדף הראשון.</span>
              </div>`
          }
        </div>`
      : `<div class="ds-assignment-list">${filtered.map(a => {
          const copiesMap = a.copies && typeof a.copies === 'object' ? a.copies : {};
          const copyCount = Object.keys(copiesMap).length;
          const isLocked = a.status === 'locked';
          const isHidden = a.visible === false;
          const isBusy = state.busyAssignmentId === a.id;
          const isJustSealed = state.justSealedId === a.id;
          const addOpen = state.addStudentAssignmentId === a.id;
          const missingStudents = addOpen ? allStudents.filter(s => !copiesMap[s.dsKey]) : [];
          const subjIdx = subjectColorIndex(a.subject);

          return `<article class="ds-assignment-card ${isLocked ? 'is-sealed' : 'is-live'}">
            ${!isLocked ? '<div class="ds-masking-tape ds-masking-tape-sm" aria-hidden="true"></div>' : ''}
            <div class="ds-assignment-top">
              <div class="ds-assignment-main">
                ${isLocked
                  ? `<span class="ds-subject-tab ds-subj-${subjIdx}" style="margin-top:2px;">${esc(a.subject || 'מטלה')}</span>`
                  : `<span class="ds-live-pill"><span class="ds-live-dot" aria-hidden="true"></span><span>פתוח</span></span>`
                }
                <div style="min-width:0;">
                  <h3 class="ds-assignment-title">${esc(a.title || 'מטלה ללא שם')}</h3>
                  <div class="ds-assignment-meta">
                    ${!isLocked && a.subject ? `<span class="ds-subject-tab ds-subj-${subjIdx}">${esc(a.subject)}</span>` : ''}
                    <span class="ds-meta-pill">${esc(assignmentTargetDisplay(a))}</span>
                    <span class="ds-meta-dot">·</span>
                    <span class="tabular">${esc(Core.formatDateDDMMYY(a.createdAt))}</span>
                    <span class="ds-meta-dot">·</span>
                    <span class="tabular">${copyCount} מגירות</span>
                    ${state.filterScope === 'all' && a.teacherName ? `<span class="ds-meta-dot">·</span><span>${esc(a.teacherName)}</span>` : ''}
                  </div>
                </div>
              </div>

              <div class="ds-status-group">
                ${isHidden ? '<span class="ds-badge-hidden">מוסתר מחניכים</span>' : ''}
                ${isLocked
                  ? `<span class="ds-stamp ds-stamp-compact${isJustSealed ? ' is-stamping' : ''}" aria-label="נחתם לצפייה בלבד">נחתם</span>`
                  : `<button type="button" class="ds-btn ds-btn-seal ds-btn-sm" data-act="toggleLock" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>
                      ${ICONS.stamp}
                      <span>חתום עריכה</span>
                    </button>`
                }
              </div>
            </div>

            ${isBusy && state.busyAssignmentMsg ? `<div class="ds-hint is-ok">${esc(state.busyAssignmentMsg)}</div>` : ''}

            <div class="ds-assignment-actions">
              ${a.folderUrl ? `<a class="ds-btn ds-btn-soft ds-btn-sm" href="${esc(a.folderUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.paperSheet}<span>תיקייה בדרייב ↗</span></a>` : ''}
              ${isLocked ? `<button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="toggleLock" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>פתח עריכה</button>` : ''}
              <button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="toggleVisible" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>
                ${isHidden ? 'הצג לחניכים' : 'הסתר מחניכים'}
              </button>
              <button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="toggleAddStudent" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>
                + הוסף חניך למטלה
              </button>
              ${canDeleteAssignment(a) ? `<button type="button" class="ds-btn ds-btn-danger-subtle ds-btn-sm" data-act="openDeleteModal" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>
                ${ICONS.trash}
                <span>מחק מטלה</span>
              </button>` : ''}
            </div>

            ${addOpen ? `<div class="ds-add-student-box">
              <select class="ds-select" id="dsAddStudentSelect" aria-label="בחירת חניך להוספה למטלה">
                <option value="">בחר חניך מהרשימה...</option>
                ${missingStudents.map(s => `<option value="${esc(s.dsKey)}"${s.dsKey === state.addStudentKey ? ' selected' : ''}>${esc(Core.studentTeacherLabel(s, state.indexes.duplicateNames))}${s.cls ? ` (${esc(classDisplay(s.cls))})` : ''}</option>`).join('')}
              </select>
              ${!a.templateId ? `<input type="url" id="dsAddStudentTemplate" class="ds-input ds-input-ltr" style="flex:1 1 220px;min-height:36px;" value="${esc(state.addStudentTemplateOverride)}" placeholder="קישור למסמך התבנית ב-Google Docs">` : ''}
              <button type="button" class="ds-btn ds-btn-primary ds-btn-sm" data-act="confirmAddStudent" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>הפק עותק לחניך</button>
              <button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="toggleAddStudent" data-id="${esc(a.id)}">סגור</button>
            </div>` : ''}
          </article>`;
        }).join('')}</div>`;

    return `<section class="ds-assignments-section" aria-label="דפים שהונחו במגירות">
      <div class="ds-list-head">
        <div class="ds-list-title-row">
          <h2 class="ds-card-heading" style="font-size:1.3rem;">דפים שהונחו במגירות</h2>
          <span class="ds-pill-chip tabular">${liveCount} פתוחים · ${sealedCount} חתומים</span>
        </div>
        <div class="ds-list-controls">
          <div class="ds-seg" role="group" aria-label="סינון בעלות מטלות">
            <button type="button" data-act="filterScope" data-scope="mine" aria-pressed="${state.filterScope === 'mine'}">המטלות שלי</button>
            <button type="button" data-act="filterScope" data-scope="all" aria-pressed="${state.filterScope === 'all'}">כלל בית הספר</button>
          </div>
          <input type="search" id="dsListSearch" class="ds-search-pill" value="${esc(state.listSearch)}" placeholder="חיפוש דף, מקצוע או כיתה..." autocomplete="off" aria-label="חיפוש במטלות">
        </div>
      </div>
      ${listHtml}
    </section>`;
  }

  /* ==================== Delete Modal ==================== */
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
          המטלה <strong>"${esc(a.title || 'מטלה ללא שם')}"</strong> (<span class="tabular">${copyCount}</span> עותקים) תוסר משולחן המורה וממגירות החניכים.
        </p>
        <p class="ds-modal-note">
          תיקיית המסמכים ב-Google Drive תועבר לאשפה בלבד (ניתן לשחזר אותה במשך 30 יום מתוך האשפה בדרייב).
        </p>
        <div class="ds-modal-actions">
          <button type="button" class="ds-btn ds-btn-paper" data-act="closeDeleteModal"${dis}>ביטול</button>
          <button type="button" class="ds-btn ds-btn-danger-solid" data-act="confirmDeleteAssignment" data-id="${esc(a.id)}"${dis}>
            ${state.deletingAssignment ? 'מעביר לאשפה...' : 'העבר לאשפה ומחק מטלה'}
          </button>
        </div>
      </div>
    </div>`;
  }

  /* ==================== Master Render ==================== */
  function render() {
    renderTopbar();
    const main = $('dsTeacherMain');
    if (!main) return;

    if (!state.authReady) {
      main.innerHTML = `<div class="ds-paper-card"><div class="ds-empty">טוען...</div></div>`;
      return;
    }

    if (!state.user) {
      main.innerHTML = renderAuthGate();
      return;
    }

    if (state.loadingData) {
      main.innerHTML = `<div class="ds-paper-card"><div class="ds-empty">טוען את נתוני המגירות והחניכים...</div></div>`;
      return;
    }

    main.innerHTML = `
      ${renderDistributeCard()}
      ${renderAssignmentsCard()}
      ${renderPinModal()}
      ${renderDeleteModal()}
    `;
  }

  /* ==================== Targeted DOM Updates (Zero Typing Lag) ==================== */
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
    state.checklistOpen = false;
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
      else if (hasUrl) hint.innerHTML = '<span class="ds-hint is-err">הקישור לא נראה כמו מסמך Google Docs תקין — בדוק שהועתק במלואו</span>';
      else hint.innerHTML = '';
    }
    if (btn) {
      const configMissing = !state.config?.sharedDriveId || !state.config?.oauthClientId;
      const targetStudents = studentsForTarget(state.audienceMode, state.selectedTarget);
      const selectedCount = targetStudents.filter(s => state.selectedKeys.has(s.dsKey)).length;
      btn.disabled = state.distributing || configMissing || !state.title.trim() || !state.subject.trim()
        || !state.selectedTarget || selectedCount === 0 || !templateId;
    }
  }

  /* ==================== Auth & Drive Actions ==================== */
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

      state.distProgress = { completed: 0, total: chosen.length, text: `0 מתוך ${chosen.length} מגירות` };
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
              text: `${p.succeeded} מתוך ${p.total} מגירות`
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
      toast(`הדף הונח ב-${batch.succeeded.length} מגירות בהצלחה!`);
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
    state.busyAssignmentMsg = nextLock ? 'חותם עריכה בדרייב...' : 'פותח עריכה בדרייב...';
    render();

    try {
      const token = await ensureDriveToken(false);
      renderTopbar();

      const res = await Drive.setAssignmentLock(token, assignment.copies || {}, nextLock, {
        concurrency: 10,
        onProgress: p => {
          state.busyAssignmentMsg = `${nextLock ? 'חותם' : 'פותח'} ${p.completed} מתוך ${p.total} מסמכים...`;
          render();
        }
      });

      if (copyCount > 0 && res.succeeded.length === 0) {
        throw new Error('לא הצלחנו לעדכן את ההרשאות בדרייב.');
      }

      await fbDb.collection('docShareAssignments').doc(assignmentId).update({
        status: nextLock ? 'locked' : 'open'
      });

      if (nextLock) {
        state.justSealedId = assignmentId;
        clearTimeout(stampTimer);
        stampTimer = setTimeout(() => { state.justSealedId = ''; }, 900);
      }

      toast(nextLock
        ? `המטלה נחתמה לצפייה בלבד (${res.succeeded.length}/${copyCount})`
        : `העריכה נפתחה מחדש (${res.succeeded.length}/${copyCount})`);
    } catch (err) {
      toast(err?.message || 'עדכון החתימה נכשל.', true);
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
      toast(nextVisible ? 'הדף מוצג כעת במגירות החניכים' : 'הדף הוסתר ממגירות החניכים');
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

  /* ==================== Event Delegation ==================== */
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
          state.checklistOpen = false;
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
        state.checklistOpen = false;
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
      } else if (act === 'openPinModal') {
        state.pinModalOpen = true;
        state.pinQuery = '';
        state.pinSelectedKey = '';
        render();
        const inp = $('dsPinSearch');
        if (inp) inp.focus();
      } else if (act === 'closePinModal') {
        state.pinModalOpen = false;
        render();
      } else if (act === 'closePinModalBackdrop') {
        if (e.target === btn) {
          state.pinModalOpen = false;
          render();
        }
      } else if (act === 'pickPinStudent') {
        state.pinSelectedKey = btn.dataset.key || '';
        updatePinResultsOnly();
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
      if (e.key === 'Escape' && state.pinModalOpen) {
        state.pinModalOpen = false;
        render();
        return;
      }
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
          state.checklistOpen = false;
          const pos = e.target.selectionStart;
          render();
          const inp = $('dsGroupSearch');
          if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch {} }
        } else {
          updateGroupComboUi();
        }
      } else if (id === 'dsPinSearch') {
        state.pinQuery = e.target.value;
        if (!state.pinQuery.trim()) state.pinSelectedKey = '';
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
        state.checklistOpen = false;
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

  /* ==================== Firebase Bootstrap ==================== */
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
