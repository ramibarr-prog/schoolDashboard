(function (root) {
  'use strict';

  const Core = root.DocShareCore || {};
  const Drive = root.DocShareDrive || {};
  const esc = typeof Core.escapeHtml === 'function' ? Core.escapeHtml : (v => String(v ?? ''));
  const $ = id => document.getElementById(id);

  const APP_NAME = 'docShareTeacher';
  const TEACHER_GROUPS_STORAGE_PREFIX = 'docShare.teacher.groups.v1.';
  const MAX_VISIBLE_GROUPS = 40;
  const MAX_VISIBLE_PINS = 15;
  const DOC_CHECK_DEBOUNCE_MS = 400;
  const DRIVE_PICKER_DEBOUNCE_MS = 350;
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

  /* Clean inline monoline SVGs (stroke="currentColor") */
  const ICONS = {
    drawerClosed: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="9.5" y1="8" x2="14.5" y2="8"/><line x1="9.5" y1="16" x2="14.5" y2="16"/></svg>`,
    stackedPapers: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 3.5 8l8.5 4.5L20.5 8 12 3.5Z"/><path d="M3.5 12.2 12 16.7l8.5-4.5"/><path d="M3.5 16.3 12 20.8l8.5-4.5"/></svg>`,
    lock: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`,
    unlock: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.4-2"/></svg>`,
    pinTag: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="6.5" width="19" height="11" rx="2.5"/><circle cx="7" cy="12" r="1" fill="currentColor"/><circle cx="10.33" cy="12" r="1" fill="currentColor"/><circle cx="13.67" cy="12" r="1" fill="currentColor"/><circle cx="17" cy="12" r="1" fill="currentColor"/></svg>`,
    qrCode: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/><path d="M20 14v3"/><path d="M14 20h7"/></svg>`,
    users: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
    docFile: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5L14 2.5Z"/><path d="M14 2.5v5h5"/><line x1="8.5" y1="12.5" x2="15.5" y2="12.5"/><line x1="8.5" y1="16" x2="13.5" y2="16"/></svg>`,
    dotsVertical: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="19" r="1.2" fill="currentColor"/></svg>`,
    refresh: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`,
    trash: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,
    closeX: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    broom: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 5 9.5 14.5"/><path d="M6.5 12.5 11.5 17.5"/><path d="M6.5 12.5 3.5 18.5 5.5 20.5 11.5 17.5"/><path d="M5.2 15.8 8.2 18.8"/></svg>`
  };

  const state = {
    authReady: false,
    user: null,
    isAdmin: false,
    authError: '',
    loadingData: false,
    config: null,
    roster: null,
    pinsMap: null,
    indexes: EMPTY_INDEXES,
    assignments: [],

    // Step 1: Study group & students
    selectedTarget: '',
    groupQuery: '',
    groupDropdownOpen: false,
    groupActiveIdx: -1,
    showAllGroups: false,
    selectedKeys: new Set(),

    // Step 2: Document link, live verification & auto-detected title
    templateUrl: '',
    title: '',
    verifiedDocId: '',
    verifiedDocName: '',
    titleEditedForDocId: '',
    editingDocTitle: false,
    docCheckStatus: 'idle', // 'idle' | 'checking' | 'ok' | 'not_doc' | 'no_access' | 'no_drive' | 'invalid_url' | 'error'
    docCheckError: '',
    distributing: false,
    distProgress: null, // { completed, total, text }

    // Student picker & Group PINs modals
    studentModalOpen: false,
    studentModalQuery: '',
    groupPinsModalOpen: false,

    // Recent Drive Docs picker modal
    drivePickerOpen: false,
    drivePickerQuery: '',
    drivePickerLoading: false,
    drivePickerNeedsDrive: false,
    drivePickerError: '',
    drivePickerDocs: [],

    // Assignments list state ("הדפים שלי" — collapsed by default)
    assignmentsExpanded: false,
    filterScope: 'mine', // 'mine' | 'all' (admin only)
    listSearch: '',      // admin only
    busyAssignmentId: '',
    busyAssignmentMsg: '',
    justSealedId: '',
    openMenuAssignmentId: '',
    addStudentAssignmentId: '',
    addStudentKey: '',
    addStudentTemplateOverride: '',
    deleteModalAssignmentId: '',
    deletingAssignment: false,

    // Live student tracking modal
    trackingAssignmentId: '',
    trackingLoading: false,
    trackingError: '',
    trackingNeedsDrive: false,
    trackingFilesById: new Map(),

    // Quick PIN lookup modal ("איתור קוד חניך")
    pinModalOpen: false,
    pinQuery: '',
    pinSelectedKey: '',

    // Student portal link & QR modal ("קישור לחניכים")
    studentLinkModalOpen: false,
    studentLinkCopied: false
  };

  let fbAuth = null;
  let fbDb = null;
  let unsubAssignments = null;
  let toastTimer = null;
  let stampTimer = null;
  let docCheckTimer = null;
  let docCheckSeq = 0;
  let drivePickerTimer = null;
  let drivePickerSeq = 0;
  let linkCopyTimer = null;

  function buildStudentPortalUrl(locationHref) {
    const base = String(locationHref || (typeof root?.location?.href === 'string' ? root.location.href : '')).trim();
    if (!base) return 'docs.html';
    return new URL('docs.html', base).href;
  }

  function renderQrSvg(text, qrFactory = null) {
    let factory = typeof qrFactory === 'function' ? qrFactory : (typeof root?.qrcode === 'function' ? root.qrcode : null);
    if (!factory && typeof require === 'function') {
      try {
        factory = require('./vendor/qrcodegen.js');
      } catch {
        factory = null;
      }
    }
    if (typeof factory !== 'function') throw new Error('ספריית יצירת QR אינה זמינה');
    if (factory.stringToBytesFuncs && factory.stringToBytesFuncs['UTF-8']) {
      factory.stringToBytes = factory.stringToBytesFuncs['UTF-8'];
    }
    const qr = factory(0, 'M');
    qr.addData(String(text ?? ''), 'Byte');
    qr.make();

    const count = qr.getModuleCount();
    const margin = 4;
    const size = count + margin * 2;
    const paths = [];
    for (let row = 0; row < count; row++) {
      let col = 0;
      while (col < count) {
        if (!qr.isDark(row, col)) { col++; continue; }
        let run = 1;
        while (col + run < count && qr.isDark(row, col + run)) run++;
        paths.push(`M${col + margin},${row + margin}h${run}v1h-${run}z`);
        col += run;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="קוד QR לדף המגירה שלי"><rect width="${size}" height="${size}" fill="#ffffff"/><path d="${paths.join('')}" fill="#000000"/></svg>`;
  }

  async function copyTextToClipboard(text) {
    const value = String(text ?? '');
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(value);
        return true;
      } catch {
        // Fall through to execCommand fallback
      }
    }
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function toast(msg, isError = false) {
    const el = $('dsToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('is-err', Boolean(isError));
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 4000);
  }

  function teacherGroupsStorageKey(email) {
    const clean = String(email || '').trim().toLowerCase();
    return clean ? `${TEACHER_GROUPS_STORAGE_PREFIX}${clean}` : '';
  }

  function loadSavedTeacherGroups(email) {
    const key = teacherGroupsStorageKey(email);
    if (!key) return [];
    try {
      const raw = root.localStorage ? root.localStorage.getItem(key) : null;
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string' && x.trim()) : [];
    } catch {
      return [];
    }
  }

  function saveTeacherGroup(email, groupValue) {
    const key = teacherGroupsStorageKey(email);
    const val = String(groupValue || '').trim();
    if (!key || !val) return;
    try {
      const existing = loadSavedTeacherGroups(email);
      if (!existing.includes(val)) {
        existing.push(val);
        if (root.localStorage) root.localStorage.setItem(key, JSON.stringify(existing));
      }
    } catch {
      // Ignore storage quota / private mode errors
    }
  }

  function classDisplay(cls) {
    return Core.formatClassLabel(cls, state.indexes.classNicknames) || cls || '';
  }

  function groupDisplay(groupName) {
    return state.indexes.groupLabelByName.get(groupName) || groupName || '';
  }

  function getTeacherGroupsContext() {
    const all = state.indexes.groupOptions || [];
    const myEmail = (state.user?.email || '').toLowerCase();
    const pastTargets = [];
    for (const a of state.assignments) {
      if ((a.teacherEmail || '').toLowerCase() !== myEmail) continue;
      if (a.targetGroup) pastTargets.push(a.targetGroup);
      if (a.targetLabel) pastTargets.push(a.targetLabel);
    }
    const savedGroups = loadSavedTeacherGroups(myEmail);
    const result = Core.filterTeacherGroups({
      groupOptions: all,
      teacherName: state.user?.displayName || '',
      pastTargets,
      savedGroups
    });
    const canToggleAll = result.hasMatches && result.matched.length < all.length;
    const activeList = (result.hasMatches && !state.showAllGroups) ? result.matched : all;
    return {
      all,
      matched: result.matched,
      hasMatches: result.hasMatches,
      canToggleAll,
      activeList
    };
  }

  function activeGroupOptionsList() {
    return getTeacherGroupsContext().activeList;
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
        <span class="ds-combo-opt-count tabular">${esc(Core.formatStudentCount(opt.count))}</span>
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

  function studentsForGroup(target) {
    if (!target) return [];
    return state.indexes.studentsByGroup.get(target) || [];
  }

  function syncSelectedTargetStudents() {
    const list = studentsForGroup(state.selectedTarget);
    state.selectedKeys = new Set(list.map(s => s.dsKey));
  }

  function hasValidDriveConnection() {
    return Boolean(state.config?.oauthClientId && Drive.hasValidDriveToken(state.config.oauthClientId, state.user?.email || ''));
  }

  async function ensureDriveToken(forcePrompt = false) {
    const clientId = state.config?.oauthClientId || '';
    if (!clientId) {
      throw new Error('המערכת עדיין לא הוגדרה להפצה בדרייב (חסר OAuth Client ID בהגדרות המנהל).');
    }
    return Drive.requestDriveToken(clientId, state.user?.email || '', { forcePrompt });
  }

  function canSubmitDistribute() {
    const configMissing = !state.config?.sharedDriveId || !state.config?.oauthClientId;
    const targetStudents = studentsForGroup(state.selectedTarget);
    const selectedCount = targetStudents.filter(s => state.selectedKeys.has(s.dsKey)).length;
    const effectiveTitle = (state.title || state.verifiedDocName || '').trim();
    return !state.distributing && !configMissing && Boolean(state.selectedTarget) && selectedCount > 0
      && state.docCheckStatus === 'ok' && Boolean(state.verifiedDocId) && Boolean(effectiveTitle);
  }

  /* ==================== Top Bar ==================== */
  function renderTopbar() {
    const host = $('dsTeacherBarActions');
    if (!host) return;
    if (!state.user) {
      host.innerHTML = '';
      return;
    }
    const driveReady = hasValidDriveConnection();
    const userLabel = state.user.displayName || state.user.email || '';
    host.innerHTML = `
      <button type="button" class="ds-nav-btn is-pin-secondary" data-act="openStudentLinkModal">
        ${ICONS.qrCode}
        <span>קישור לחניכים</span>
      </button>
      <button type="button" class="ds-nav-btn is-pin-secondary" data-act="openPinModal">
        ${ICONS.pinTag}
        <span>איתור קוד חניך</span>
      </button>
      ${!driveReady ? `<button type="button" class="ds-nav-btn is-drive-connect" data-act="connectDrive" title="חיבור ל-Google Drive">חיבור לדרייב</button>` : ''}
      <button type="button" class="ds-nav-btn is-quiet-signout" data-act="signOut" title="${esc(userLabel ? `יציאה (${userLabel})` : 'יציאה')}">יציאה</button>
    `;
  }

  /* ==================== Auth Gate ==================== */
  function renderAuthGate() {
    return `<div class="ds-auth-wrap">
      <section class="ds-paper-card" style="padding:30px 28px;align-items:center;">
        <div class="ds-auth-icon" aria-hidden="true">${ICONS.drawerClosed}</div>
        <h2 class="ds-card-heading" style="font-size:1.6rem;">שולחן מורה</h2>
        <p class="ds-card-sub" style="margin-bottom:8px;">התחבר עם חשבון בית הספר (<strong><bdi dir="ltr">@${esc(Core.ORG_DOMAIN)}</bdi></strong>) כדי להניח דפים במגירות החניכים, לעקוב אחר עריכות ולאתר קודי כניסה.</p>
        ${state.authError ? `<div class="ds-alert ds-alert-err" role="alert" style="width:100%;">${esc(state.authError)}</div>` : ''}
        <button type="button" class="ds-btn ds-btn-primary ds-btn-lg" data-act="signIn" style="width:100%;">התחברות עם חשבון בית הספר</button>
        <div class="ds-colophon-wrap">
          <span class="ds-colophon">${ICONS.broom}<span>המגירה שלי · מבית מאחז מטאטא</span></span>
        </div>
      </section>
    </div>`;
  }

  /* ==================== PIN Lookup Modal ("איתור קוד חניך") ==================== */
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
          <h2 id="dsPinModalTitle" class="ds-pin-modal-title">${ICONS.pinTag}<span>איתור קוד חניך</span></h2>
          <button type="button" class="ds-pin-modal-close" data-act="closePinModal" aria-label="סגור חלונית איתור קוד חניך">${ICONS.closeX}</button>
        </div>
        <input type="search" id="dsPinSearch" class="ds-input ds-pin-modal-input" value="${esc(state.pinQuery)}" placeholder="הקלד שם חניך..." autocomplete="off" aria-label="חיפוש קוד אישי לפי שם חניך">
        <div id="dsPinResultsWrap" class="ds-pin-modal-results">${renderPinResultsInner()}</div>
        <div class="ds-drawer-pull-wrap" aria-hidden="true">
          <div class="ds-drawer-pull"></div>
        </div>
      </div>
    </div>`;
  }

  /* ==================== Group PINs Modal ("קודי הכניסה של הקבוצה") ==================== */
  function renderGroupPinsModal() {
    if (!state.groupPinsModalOpen || !state.selectedTarget) return '';
    const targetStudents = studentsForGroup(state.selectedTarget);
    const pinRows = Core.buildGroupPinsList(targetStudents, state.pinsMap, state.indexes.duplicateNames);
    const grpLabel = groupDisplay(state.selectedTarget);

    return `<div class="ds-modal-backdrop" data-act="closeGroupPinsModalBackdrop" role="presentation">
      <div class="ds-modal-card ds-group-pins-modal" role="dialog" aria-modal="true" aria-labelledby="dsGroupPinsModalTitle">
        <div class="ds-modal-head">
          <div style="min-width:0;">
            <h3 id="dsGroupPinsModalTitle" class="ds-modal-title" style="margin-bottom:2px;">קודי הכניסה של הקבוצה</h3>
            <div class="ds-modal-subtitle">${esc(grpLabel)}</div>
          </div>
          <button type="button" class="ds-icon-close-btn" data-act="closeGroupPinsModal" aria-label="סגור">${ICONS.closeX}</button>
        </div>

        <div class="ds-group-pins-list">
          ${pinRows.length
            ? pinRows.map(r => `<div class="ds-group-pin-row">
                <span class="ds-group-pin-name">${esc(r.displayName)}</span>
                <span class="ds-group-pin-code tabular" dir="ltr">${esc(r.pin)}</span>
              </div>`).join('')
            : '<div class="ds-empty">אין חניכים בקבוצה זו.</div>'
          }
        </div>

        <div class="ds-modal-actions">
          <button type="button" class="ds-btn ds-btn-paper" data-act="closeGroupPinsModal">סגור</button>
        </div>
      </div>
    </div>`;
  }

  /* ==================== Student Picker Modal ==================== */
  function renderStudentModalListInner() {
    const targetStudents = studentsForGroup(state.selectedTarget);
    const normQ = Core.normalizeSearchText(state.studentModalQuery);
    const tokens = normQ ? normQ.split(' ').filter(Boolean) : [];
    const visible = tokens.length
      ? targetStudents.filter(s => {
          const name = Core.studentTeacherLabel(s, state.indexes.duplicateNames);
          const rev = Core.studentDisplayName(s, true);
          const clsLabel = s.cls ? classDisplay(s.cls) : '';
          const hay = Core.normalizeSearchText(`${name} ${rev} ${s.cls || ''} ${clsLabel}`);
          return tokens.every(t => hay.includes(t));
        })
      : targetStudents;

    if (!visible.length) {
      return '<div class="ds-combo-empty">לא נמצאו חניכים התואמים לחיפוש</div>';
    }

    return visible.map(s => {
      const checked = state.selectedKeys.has(s.dsKey);
      const clsLabel = s.cls ? classDisplay(s.cls) : '';
      return `<label class="ds-student-pick-row${checked ? ' is-checked' : ''}">
        <input type="checkbox" data-student-key="${esc(s.dsKey)}"${checked ? ' checked' : ''}>
        <span class="ds-student-pick-name">${esc(Core.studentTeacherLabel(s, state.indexes.duplicateNames))}</span>
        ${clsLabel ? `<span class="ds-student-pick-cls tabular">${esc(clsLabel)}</span>` : ''}
      </label>`;
    }).join('');
  }

  function renderStudentPickerModal() {
    if (!state.studentModalOpen || !state.selectedTarget) return '';
    const targetStudents = studentsForGroup(state.selectedTarget);
    const selectedCount = targetStudents.filter(s => state.selectedKeys.has(s.dsKey)).length;
    const summaryLabel = Core.formatSelectedStudentsLabel(selectedCount, targetStudents.length);

    return `<div class="ds-modal-backdrop" data-act="closeStudentModalBackdrop" role="presentation">
      <div class="ds-modal-card ds-student-modal" role="dialog" aria-modal="true" aria-labelledby="dsStudentModalTitle">
        <div class="ds-modal-head">
          <div>
            <h3 id="dsStudentModalTitle" class="ds-modal-title" style="margin-bottom:2px;">בחירת חניכים</h3>
            <div id="dsStudentModalCount" class="ds-modal-subtitle tabular">${esc(summaryLabel)}</div>
          </div>
          <button type="button" class="ds-icon-close-btn" data-act="closeStudentModal" aria-label="סגור">${ICONS.closeX}</button>
        </div>

        <input type="search" id="dsStudentModalSearch" class="ds-input" value="${esc(state.studentModalQuery)}" placeholder="חיפוש לפי שם חניך..." autocomplete="off" aria-label="חיפוש חניך בקבוצה">

        <div class="ds-student-modal-toolbar">
          <button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="selectAllStudents">סמן הכול</button>
          <button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="clearAllStudents">נקה בחירה</button>
        </div>

        <div id="dsStudentModalList" class="ds-student-pick-list">
          ${renderStudentModalListInner()}
        </div>

        <div class="ds-modal-actions">
          <button type="button" class="ds-btn ds-btn-soft" data-act="closeStudentModal">אישור</button>
        </div>
      </div>
    </div>`;
  }

  /* ==================== Recent Drive Docs Picker Modal ==================== */
  function renderDrivePickerListInner() {
    if (state.drivePickerLoading) {
      return '<div class="ds-empty">טוען מסמכים אחרונים מהדרייב המוסדי...</div>';
    }
    if (state.drivePickerNeedsDrive) {
      return `<div class="ds-drive-picker-connect">
        <p style="margin:0 0 10px;font-size:0.9rem;color:var(--ds-ink-muted);">יש להתחבר לחשבון הדרייב המוסדי (<bdi dir="ltr">@${esc(Core.ORG_DOMAIN)}</bdi>) כדי לבחור מסמך.</p>
        <button type="button" class="ds-btn ds-btn-soft ds-btn-sm" data-act="connectDriveForPicker">חיבור לדרייב</button>
      </div>`;
    }
    if (state.drivePickerError) {
      return `<div class="ds-alert ds-alert-err" role="alert">${esc(state.drivePickerError)}</div>`;
    }
    if (!state.drivePickerDocs.length) {
      return `<div class="ds-empty">${state.drivePickerQuery.trim() ? 'לא נמצאו מסמכי Google Docs תואמים לחיפוש.' : 'לא נמצאו מסמכי Google Docs אחרונים.'}</div>`;
    }
    return state.drivePickerDocs.map(doc => {
      const dateStr = doc.modifiedTime ? Core.formatDateDDMMYY(doc.modifiedTime) : '';
      return `<button type="button" class="ds-drive-doc-row" data-act="pickDriveDoc" data-doc-id="${esc(doc.id)}" data-doc-name="${esc(doc.name || '')}" data-doc-url="${esc(doc.webViewLink || '')}">
        <span class="ds-drive-doc-icon">${ICONS.docFile}</span>
        <span class="ds-drive-doc-name">${esc(doc.name || 'מסמך ללא שם')}</span>
        ${dateStr ? `<span class="ds-drive-doc-date tabular">${esc(dateStr)}</span>` : ''}
      </button>`;
    }).join('');
  }

  function renderDrivePickerModal() {
    if (!state.drivePickerOpen) return '';
    return `<div class="ds-modal-backdrop" data-act="closeDrivePickerBackdrop" role="presentation">
      <div class="ds-modal-card ds-drive-picker-modal" role="dialog" aria-modal="true" aria-labelledby="dsDrivePickerTitle">
        <div class="ds-modal-head">
          <div>
            <h3 id="dsDrivePickerTitle" class="ds-modal-title" style="margin-bottom:2px;">בחר מהדרייב המוסדי</h3>
            <div class="ds-modal-subtitle">15 מסמכי Google Docs האחרונים ששונו</div>
          </div>
          <button type="button" class="ds-icon-close-btn" data-act="closeDrivePicker" aria-label="סגור">${ICONS.closeX}</button>
        </div>

        <input type="search" id="dsDrivePickerSearch" class="ds-input" value="${esc(state.drivePickerQuery)}" placeholder="חיפוש לפי שם מסמך..." autocomplete="off" aria-label="חיפוש מסמך בדרייב המוסדי">

        <div id="dsDrivePickerList" class="ds-drive-picker-list">
          ${renderDrivePickerListInner()}
        </div>

        <div class="ds-modal-actions">
          <button type="button" class="ds-btn ds-btn-paper" data-act="closeDrivePicker">סגור</button>
        </div>
      </div>
    </div>`;
  }

  /* ==================== Step 2 Live Verification Strip ==================== */
  function renderDocCheckStatusInner() {
    if (state.docCheckStatus === 'checking') {
      return '<div class="ds-doc-status is-checking">בודק גישה למסמך...</div>';
    }
    if (state.docCheckStatus === 'ok' && state.verifiedDocId) {
      const displayTitle = state.title || state.verifiedDocName || 'מסמך Google Docs';
      return `<div class="ds-verified-doc">
        <div class="ds-verified-doc-row">
          <span class="ds-verified-doc-text">✓ זוהה: &quot;${esc(displayTitle)}&quot;</span>
          <button type="button" class="ds-inline-action-link" data-act="toggleEditDocTitle"${state.distributing ? ' disabled' : ''}>${state.editingDocTitle ? 'סיום עריכה' : 'ערוך שם'}</button>
        </div>
        ${state.editingDocTitle ? `<input type="text" id="dsTitle" class="ds-input ds-verified-title-input" value="${esc(state.title)}" placeholder="שם הדף שיופיע לחניכים..." autocomplete="off"${state.distributing ? ' disabled' : ''}>` : ''}
      </div>`;
    }
    if (state.docCheckStatus === 'not_doc') {
      return '<div class="ds-doc-status is-err">הקישור אינו מסמך Google Docs — יש להדביק קישור למסמך Google Docs בלבד.</div>';
    }
    if (state.docCheckStatus === 'no_access') {
      return `<div class="ds-doc-status is-err">
        <span>אין גישה למסמך — אם הוא בדרייב הפרטי, שנו בו את השיתוף ל&#39;כל מי שקיבל את הקישור&#39; ולחצו &#39;בדוק שוב&#39;</span>
        <button type="button" class="ds-inline-action-link is-retry" data-act="recheckDoc">בדוק שוב</button>
      </div>`;
    }
    if (state.docCheckStatus === 'no_drive') {
      return `<div class="ds-doc-status is-warn">
        <span>יש להתחבר לדרייב כדי לאמת גישה למסמך.</span>
        <button type="button" class="ds-btn ds-btn-soft ds-btn-sm" data-act="connectDriveForDocCheck">חיבור לדרייב</button>
      </div>`;
    }
    if (state.docCheckStatus === 'invalid_url') {
      return '<div class="ds-doc-status is-err">הקישור לא נראה כמו מסמך Google Docs תקין — בדקו שהועתק במלואו.</div>';
    }
    if (state.docCheckStatus === 'error') {
      return `<div class="ds-doc-status is-err">
        <span>${esc(state.docCheckError || 'בדיקת הגישה למסמך נכשלה.')}</span>
        <button type="button" class="ds-inline-action-link is-retry" data-act="recheckDoc">בדוק שוב</button>
      </div>`;
    }
    return '';
  }

  /* ==================== Right Column: 2-Step Distribute Card ==================== */
  function renderDistributeCard() {
    const configMissing = !state.config?.sharedDriveId || !state.config?.oauthClientId;
    const groupsCtx = getTeacherGroupsContext();
    const matches = Core.filterGroupOptions(groupsCtx.activeList, state.groupQuery);
    const targetStudents = studentsForGroup(state.selectedTarget);
    const selectedCount = targetStudents.filter(s => state.selectedKeys.has(s.dsKey)).length;
    const canSubmit = canSubmitDistribute();

    const studentsBtnLabel = Core.formatSelectedStudentsLabel(selectedCount, targetStudents.length);
    const groupActionsHtml = state.selectedTarget ? `
      <div class="ds-group-actions-row">
        <button type="button" class="ds-soft-chip-btn${selectedCount < targetStudents.length ? ' is-partial' : ''}" data-act="openStudentModal"${state.distributing ? ' disabled' : ''}>
          ${ICONS.users}
          <span class="tabular">${esc(studentsBtnLabel)}</span>
        </button>
        <button type="button" class="ds-soft-chip-btn" data-act="openGroupPinsModal"${state.distributing ? ' disabled' : ''}>
          ${ICONS.pinTag}
          <span>קודי הכניסה של הקבוצה</span>
        </button>
      </div>
    ` : '';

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

    return `<section class="ds-distribute-card" aria-label="הנח דף חדש">
      <div class="ds-distribute-accent" aria-hidden="true"></div>
      <div class="ds-card-head">
        <h2 class="ds-card-heading">${ICONS.stackedPapers}<span>הנח דף חדש</span></h2>
      </div>

      ${configMissing ? `<div class="ds-alert ds-alert-warn">ההגדרות הראשוניות (תיקיית Shared Drive ו-OAuth Client ID) עדיין לא הוזנו בלוח הבקרה. פנה לרכזת/מנהל המערכת להשלמת החיבור.</div>` : ''}

      <div class="ds-two-step-form">
        <div class="ds-step-block">
          <div class="ds-step-head">
            <label class="ds-step-title" for="dsGroupSearch">1. למי?</label>
            ${groupsCtx.canToggleAll ? `<button type="button" class="ds-step-toggle-link" data-act="toggleShowAllGroups"${state.distributing ? ' disabled' : ''}>${state.showAllGroups ? 'הצג רק את הקבוצות שלי' : 'לא רואה קבוצה? הצג הכול'}</button>` : ''}
          </div>
          <div class="ds-combo" id="dsGroupCombo">
            <div class="ds-combo-input-wrap">
              <input type="text" id="dsGroupSearch" class="ds-input ds-combo-input" role="combobox" aria-autocomplete="list" aria-expanded="${state.groupDropdownOpen}" aria-controls="dsGroupListbox" value="${esc(state.groupQuery)}" placeholder="בחר קבוצת לימוד..." autocomplete="off"${state.distributing ? ' disabled' : ''}>
              <button type="button" id="dsGroupClearBtn" class="ds-combo-clear" data-act="clearGroupSearch" aria-label="נקה בחירת קבוצה"${!state.groupQuery || state.distributing ? ' hidden' : ''}>✕</button>
            </div>
            <div id="dsGroupListbox" class="ds-combo-list" role="listbox" aria-label="קבוצות לימוד תואמות"${state.groupDropdownOpen ? '' : ' hidden'}>
              ${renderGroupListboxInner(matches)}
            </div>
          </div>
          ${groupActionsHtml}
        </div>

        <div class="ds-step-block">
          <div class="ds-step-head">
            <label class="ds-step-title" for="dsTemplateUrl">2. איזה דף?</label>
          </div>
          <input type="url" id="dsTemplateUrl" class="ds-input ds-input-ltr" value="${esc(state.templateUrl)}" placeholder="https://docs.google.com/document/d/..." autocomplete="off"${state.distributing ? ' disabled' : ''}>
          <div class="ds-doc-picker-row">
            <button type="button" class="ds-soft-chip-btn" data-act="openDrivePicker"${state.distributing ? ' disabled' : ''}>
              ${ICONS.docFile}
              <span>בחר מהדרייב המוסדי</span>
            </button>
          </div>
          <div id="dsDocCheckWrap">${renderDocCheckStatusInner()}</div>
        </div>
      </div>

      ${progressHtml}

      <div class="ds-form-submit-row">
        <button type="button" id="dsDistributeBtn" class="ds-btn ds-btn-primary ds-btn-lg" data-act="distribute"${canSubmit ? '' : ' disabled'}>
          ${ICONS.stackedPapers}
          <span>${state.distributing ? 'מניח במגירות...' : 'הנח במגירות'}</span>
        </button>
      </div>
    </section>`;
  }

  /* ==================== Left Column: Calm Tracking Panel ("הדפים שלי") ==================== */
  function renderAssignmentsCard() {
    const myEmail = (state.user?.email || '').toLowerCase();
    const effectiveScope = state.isAdmin ? state.filterScope : 'mine';
    const q = state.isAdmin ? state.listSearch.trim().toLowerCase() : '';

    const filtered = state.assignments.filter(a => {
      if (effectiveScope === 'mine' && (a.teacherEmail || '').toLowerCase() !== myEmail) return false;
      if (!q) return true;
      const targetDisplay = assignmentTargetDisplay(a);
      const hay = `${a.title || ''} ${a.subject || ''} ${a.targetLabel || ''} ${targetDisplay} ${a.teacherName || ''}`.toLowerCase();
      return hay.includes(q);
    });

    const allStudents = rosterStudentsList();

    const listHtml = !filtered.length
      ? `<div class="ds-empty-desk">
          ${state.assignments.length && state.isAdmin && q
            ? `<div class="ds-empty">לא נמצאו מטלות בסינון הנוכחי.</div>`
            : `<strong class="ds-empty-desk-title">עדיין לא הונחו דפים במגירות</strong>
               <span class="ds-empty-desk-sub">בחרו קבוצה ומסמך למעלה כדי להניח את הדף הראשון.</span>`
          }
        </div>`
      : `<div class="ds-assignment-rows">${filtered.map(a => {
          const copiesMap = a.copies && typeof a.copies === 'object' ? a.copies : {};
          const copyCount = Object.keys(copiesMap).length;
          const isLocked = a.status === 'locked';
          const isHidden = a.visible === false;
          const isBusy = state.busyAssignmentId === a.id;
          const isJustSealed = state.justSealedId === a.id;
          const menuOpen = state.openMenuAssignmentId === a.id;
          const addOpen = state.addStudentAssignmentId === a.id;
          const missingStudents = addOpen ? allStudents.filter(s => !copiesMap[s.dsKey]) : [];
          const subjIdx = subjectColorIndex(a.subject);

          return `<article class="ds-assignment-row is-clickable ${isLocked ? 'is-sealed' : 'is-live'}${menuOpen ? ' has-menu-open' : ''}" data-card-track-id="${esc(a.id)}" tabindex="0" role="button" aria-label="מעקב חניכים עבור ${esc(a.title || 'מטלה ללא שם')}">
            <div class="ds-assignment-row-main">
              <div class="ds-assignment-main">
                ${isLocked
                  ? `<span class="ds-stamp ds-stamp-compact${isJustSealed ? ' is-stamping' : ''}" aria-label="נעול לצפייה בלבד">נעול</span>`
                  : `<span class="ds-live-pill"><span class="ds-live-dot" aria-hidden="true"></span><span>פתוח</span></span>`
                }
                <div style="min-width:0;">
                  <h3 class="ds-assignment-title">${esc(a.title || 'מטלה ללא שם')}</h3>
                  <div class="ds-assignment-meta">
                    ${a.subject ? `<span class="ds-subject-tab ds-subj-${subjIdx}">${esc(a.subject)}</span>` : ''}
                    <span class="ds-meta-pill">${esc(assignmentTargetDisplay(a))}</span>
                    <span class="ds-meta-dot">·</span>
                    <span class="tabular">${esc(Core.formatDateDDMMYY(a.createdAt))}</span>
                    <span class="ds-meta-dot">·</span>
                    <span class="tabular">${esc(Core.formatDrawerCount(copyCount))}</span>
                    ${effectiveScope === 'all' && a.teacherName ? `<span class="ds-meta-dot">·</span><span>${esc(a.teacherName)}</span>` : ''}
                    ${isHidden ? '<span class="ds-badge-hidden">מוסתר מחניכים</span>' : ''}
                  </div>
                </div>
              </div>

              <div class="ds-card-controls" data-no-track="true">
                <button type="button" class="ds-btn ${isLocked ? 'ds-btn-paper' : 'ds-btn-seal'} ds-btn-sm" data-act="toggleLock" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>
                  ${isLocked ? ICONS.unlock : ICONS.lock}
                  <span>${isLocked ? 'פתח עריכה' : 'נעל עריכה'}</span>
                </button>
                <div class="ds-menu-wrap">
                  <button type="button" class="ds-menu-trigger" data-act="toggleCardMenu" data-id="${esc(a.id)}" aria-haspopup="menu" aria-expanded="${menuOpen}" aria-label="פעולות נוספות"${isBusy ? ' disabled' : ''}>
                    ${ICONS.dotsVertical}
                  </button>
                  ${menuOpen ? `<div class="ds-card-menu" role="menu">
                    <button type="button" class="ds-card-menu-item" role="menuitem" data-act="toggleAddStudent" data-id="${esc(a.id)}">+ הוסף חניך למטלה</button>
                    <button type="button" class="ds-card-menu-item" role="menuitem" data-act="toggleVisible" data-id="${esc(a.id)}">${isHidden ? 'הצג לחניכים' : 'הסתר מחניכים'}</button>
                    ${canDeleteAssignment(a) ? `<button type="button" class="ds-card-menu-item is-danger" role="menuitem" data-act="openDeleteModal" data-id="${esc(a.id)}">${ICONS.trash}<span>מחק מטלה</span></button>` : ''}
                  </div>` : ''}
                </div>
              </div>
            </div>

            ${isBusy && state.busyAssignmentMsg ? `<div class="ds-hint is-ok">${esc(state.busyAssignmentMsg)}</div>` : ''}

            <div class="ds-card-foot-hint" aria-hidden="true">
              <span>למעקב חניכים ←</span>
            </div>

            ${addOpen ? `<div class="ds-add-student-box" data-no-track="true">
              <select class="ds-select" id="dsAddStudentSelect" aria-label="בחירת חניך להוספה למטלה">
                <option value="">בחר חניך מהרשימה...</option>
                ${missingStudents.map(s => `<option value="${esc(s.dsKey)}"${s.dsKey === state.addStudentKey ? ' selected' : ''}>${esc(Core.studentTeacherLabel(s, state.indexes.duplicateNames))}${s.cls ? ` (${esc(classDisplay(s.cls))})` : ''}</option>`).join('')}
              </select>
              ${!a.templateId ? `<input type="url" id="dsAddStudentTemplate" class="ds-input ds-input-ltr" style="flex:1 1 220px;min-height:36px;" value="${esc(state.addStudentTemplateOverride)}" placeholder="קישור למסמך התבנית ב-Google Docs">` : ''}
              <button type="button" class="ds-btn ds-btn-soft ds-btn-sm" data-act="confirmAddStudent" data-id="${esc(a.id)}"${isBusy ? ' disabled' : ''}>הפק עותק לחניך</button>
              <button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="toggleAddStudent" data-id="${esc(a.id)}">סגור</button>
            </div>` : ''}
          </article>`;
        }).join('')}</div>`;

    const adminControlsHtml = state.isAdmin ? `
      <div class="ds-list-controls ds-tracking-admin-bar">
        <div class="ds-seg" role="group" aria-label="סינון בעלות מטלות">
          <button type="button" data-act="filterScope" data-scope="mine" aria-pressed="${state.filterScope === 'mine'}">המטלות שלי</button>
          <button type="button" data-act="filterScope" data-scope="all" aria-pressed="${state.filterScope === 'all'}">כלל בית הספר</button>
        </div>
        <input type="search" id="dsListSearch" class="ds-search-pill" value="${esc(state.listSearch)}" placeholder="חיפוש דף, מקצוע או קבוצה..." autocomplete="off" aria-label="חיפוש במטלות">
      </div>
    ` : '';

    return `<section class="ds-tracking-panel${state.assignmentsExpanded ? ' is-open' : ''}" aria-label="הדפים שלי">
      <button type="button" class="ds-tracking-toggle" data-act="toggleAssignmentsPanel" aria-expanded="${state.assignmentsExpanded}" aria-controls="dsAssignmentsBody">
        <span class="ds-tracking-toggle-title">
          <span class="ds-tracking-heading">הדפים שלי</span>
          <span class="ds-tracking-count tabular">(${filtered.length})</span>
        </span>
        <span class="ds-tracking-chevron" aria-hidden="true">${state.assignmentsExpanded ? '▴' : '▾'}</span>
      </button>
      ${state.assignmentsExpanded ? `<div id="dsAssignmentsBody" class="ds-tracking-body">
        ${adminControlsHtml}
        ${listHtml}
      </div>` : ''}
    </section>`;
  }

  /* ==================== Live Student Tracking Modal ==================== */
  function buildTrackingRows(assignment) {
    const copies = assignment?.copies && typeof assignment.copies === 'object' ? assignment.copies : {};
    const rosterStudents = state.roster?.students && typeof state.roster.students === 'object' ? state.roster.students : {};
    const rows = [];

    for (const [dsKey, copy] of Object.entries(copies)) {
      if (!copy || typeof copy !== 'object') continue;
      const rosterStu = rosterStudents[dsKey];
      const name = rosterStu
        ? Core.studentTeacherLabel(Object.assign({ dsKey }, rosterStu), state.indexes.duplicateNames)
        : (String(copy.studentName || '').trim() || dsKey);
      const docId = String(copy.docId || '').trim();
      const fileMeta = docId ? state.trackingFilesById.get(docId) : null;
      const docUrl = String(copy.docUrl || fileMeta?.webViewLink || (docId ? `https://docs.google.com/document/d/${docId}/edit` : '')).trim();
      const status = fileMeta
        ? Core.detectCopyEditStatus(fileMeta, copy.initialModifiedTime || null)
        : null;
      rows.push({
        dsKey,
        name,
        docId,
        docUrl,
        edited: status ? status.edited : false,
        modifiedAt: status ? status.modifiedAt : null,
        hasFileStatus: Boolean(status)
      });
    }

    rows.sort((a, b) => Core.naturalCompare(a.name, b.name));
    return rows;
  }

  function renderTrackingModal() {
    if (!state.trackingAssignmentId) return '';
    const assignment = state.assignments.find(a => a.id === state.trackingAssignmentId);
    if (!assignment) return '';

    const rows = buildTrackingRows(assignment);
    const hasStatusData = !state.trackingLoading && !state.trackingNeedsDrive && !state.trackingError;
    const editedCount = hasStatusData ? rows.filter(r => r.edited).length : 0;
    const notStartedCount = hasStatusData ? (rows.length - editedCount) : 0;
    const subjIdx = subjectColorIndex(assignment.subject);

    let summaryText = '';
    if (state.trackingLoading) {
      summaryText = 'בודק סטטוס עריכה בדרייב...';
    } else if (state.trackingNeedsDrive || state.trackingError) {
      summaryText = `${Core.formatStudentCount(rows.length)} במטלה`;
    } else {
      summaryText = `${editedCount} ערכו · ${notStartedCount} טרם התחילו`;
    }

    const drivePromptHtml = state.trackingNeedsDrive ? `
      <div class="ds-track-drive-banner">
        <span>להצגת סטטוס עריכה חי יש להתחבר לדרייב. ניתן כבר עכשיו לפתוח כל מסמך בלחיצה על שם החניך.</span>
        <button type="button" class="ds-btn ds-btn-soft ds-btn-sm" data-act="connectDriveForTracking">התחבר לדרייב לבדיקת עריכות</button>
      </div>
    ` : '';

    const errHtml = state.trackingError ? `
      <div class="ds-alert ds-alert-err" role="alert">${esc(state.trackingError)}</div>
    ` : '';

    const rowsHtml = !rows.length
      ? '<div class="ds-empty">אין חניכים משויכים למטלה זו.</div>'
      : `<div class="ds-track-list">${rows.map(r => {
          let pillHtml = '';
          if (state.trackingLoading) {
            pillHtml = '<span class="ds-track-pill is-pending">בודק...</span>';
          } else if (hasStatusData) {
            if (r.edited) {
              const timeStr = Core.formatTimeHHMM(r.modifiedAt);
              pillHtml = `<span class="ds-track-pill is-edited">בוצעה עריכה${timeStr ? ` · <span class="tabular">${esc(timeStr)}</span>` : ''}</span>`;
            } else {
              pillHtml = '<span class="ds-track-pill is-unstarted">לא בוצעה עריכה</span>';
            }
          }
          if (r.docUrl) {
            return `<a class="ds-track-row" href="${esc(r.docUrl)}" target="_blank" rel="noopener noreferrer">
              <span class="ds-track-name">${esc(r.name)}</span>
              <span class="ds-track-right">
                ${pillHtml}
                <span class="ds-track-open" aria-hidden="true">↗</span>
              </span>
            </a>`;
          }
          return `<div class="ds-track-row is-static">
            <span class="ds-track-name">${esc(r.name)}</span>
            <span class="ds-track-right">${pillHtml}</span>
          </div>`;
        }).join('')}</div>`;

    return `<div class="ds-modal-backdrop" data-act="closeTrackingModalBackdrop" role="presentation">
      <div class="ds-modal-card ds-track-modal" role="dialog" aria-modal="true" aria-labelledby="dsTrackModalTitle">
        <div class="ds-modal-head">
          <div style="min-width:0;">
            <h3 id="dsTrackModalTitle" class="ds-modal-title" style="margin-bottom:4px;">${esc(assignment.title || 'מטלה ללא שם')}</h3>
            <div class="ds-track-meta">
              ${assignment.subject ? `<span class="ds-subject-tab ds-subj-${subjIdx}">${esc(assignment.subject)}</span>` : ''}
              <span class="ds-meta-pill">${esc(assignmentTargetDisplay(assignment))}</span>
            </div>
          </div>
          <button type="button" class="ds-icon-close-btn" data-act="closeTrackingModal" aria-label="סגור מעקב">${ICONS.closeX}</button>
        </div>

        <div class="ds-track-summary-bar">
          <span class="ds-track-summary-text tabular">${esc(summaryText)}</span>
          <button type="button" class="ds-btn ds-btn-paper ds-btn-sm" data-act="refreshTracking"${state.trackingLoading ? ' disabled' : ''}>
            ${ICONS.refresh}
            <span>רענן</span>
          </button>
        </div>

        ${drivePromptHtml}
        ${errHtml}
        ${rowsHtml}
      </div>
    </div>`;
  }

  /* ==================== Student Portal Link & QR Modal ==================== */
  function renderStudentLinkModal() {
    if (!state.studentLinkModalOpen) return '';
    const portalUrl = buildStudentPortalUrl();
    let qrHtml = '';
    try {
      qrHtml = renderQrSvg(portalUrl);
    } catch {
      qrHtml = '<div class="ds-empty" style="padding:20px;">לא ניתן להציג קוד QR כרגע</div>';
    }

    return `<div class="ds-modal-backdrop" data-act="closeStudentLinkModalBackdrop" role="presentation">
      <div class="ds-modal-card ds-student-link-modal" role="dialog" aria-modal="true" aria-labelledby="dsStudentLinkModalTitle">
        <div class="ds-modal-head">
          <h3 id="dsStudentLinkModalTitle" class="ds-modal-title" style="margin-bottom:0;">המגירה שלי — קישור לחניכים</h3>
          <button type="button" class="ds-icon-close-btn" data-act="closeStudentLinkModal" aria-label="סגור">${ICONS.closeX}</button>
        </div>

        <div class="ds-qr-frame">${qrHtml}</div>

        <div class="ds-student-link-url" dir="ltr" title="קישור למגירה שלי">${esc(portalUrl)}</div>

        <button type="button" id="dsCopyStudentLinkBtn" class="ds-btn ds-btn-copy-link ds-btn-lg${state.studentLinkCopied ? ' is-copied' : ''}" data-act="copyStudentLink">
          ${state.studentLinkCopied ? '✓ הקישור הועתק' : 'העתק קישור'}
        </button>
      </div>
    </div>`;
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
          המטלה <strong>"${esc(a.title || 'מטלה ללא שם')}"</strong> (<span class="tabular">${esc(Core.formatCopyCount(copyCount))}</span>) תוסר משולחן המורה וממגירות החניכים.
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
      <div class="ds-teacher-workspace">
        ${renderDistributeCard()}
        ${renderAssignmentsCard()}
        <footer class="ds-colophon-wrap is-workspace-footer">
          <span class="ds-colophon is-on-wall">${ICONS.broom}<span>המגירה שלי · מבית מאחז מטאטא</span></span>
        </footer>
      </div>
      ${renderStudentPickerModal()}
      ${renderGroupPinsModal()}
      ${renderDrivePickerModal()}
      ${renderTrackingModal()}
      ${renderPinModal()}
      ${renderStudentLinkModal()}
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
        const matches = Core.filterGroupOptions(activeGroupOptionsList(), state.groupQuery);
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
    updateDistributeSubmitBtnOnly();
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

  function updateStudentModalListOnly() {
    const list = $('dsStudentModalList');
    if (list) list.innerHTML = renderStudentModalListInner();
    const countEl = $('dsStudentModalCount');
    if (countEl && state.selectedTarget) {
      const targetStudents = studentsForGroup(state.selectedTarget);
      const selectedCount = targetStudents.filter(s => state.selectedKeys.has(s.dsKey)).length;
      countEl.textContent = Core.formatSelectedStudentsLabel(selectedCount, targetStudents.length);
    }
  }

  function updateDrivePickerListOnly() {
    const list = $('dsDrivePickerList');
    if (list) list.innerHTML = renderDrivePickerListInner();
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

  function updateDistributeSubmitBtnOnly() {
    const btn = $('dsDistributeBtn');
    if (btn) btn.disabled = !canSubmitDistribute();
  }

  function updateDocCheckUiOnly() {
    const wrap = $('dsDocCheckWrap');
    if (wrap) wrap.innerHTML = renderDocCheckStatusInner();
    updateDistributeSubmitBtnOnly();
  }

  /* ==================== Live Document Verification ==================== */
  async function verifyTemplateDoc(docId, { interactiveAuth = false } = {}) {
    const cleanId = String(docId || '').trim();
    if (!cleanId) return;

    const mySeq = ++docCheckSeq;

    if (!hasValidDriveConnection() && !interactiveAuth) {
      state.docCheckStatus = 'no_drive';
      state.verifiedDocId = '';
      state.docCheckError = '';
      updateDocCheckUiOnly();
      return;
    }

    state.docCheckStatus = 'checking';
    state.verifiedDocId = '';
    state.docCheckError = '';
    updateDocCheckUiOnly();

    try {
      const token = await ensureDriveToken(false);
      renderTopbar();
      const meta = await Drive.fetchDocMetadata(token, cleanId);
      if (mySeq !== docCheckSeq) return;

      if (meta.mimeType !== Drive.GOOGLE_DOC_MIME) {
        state.docCheckStatus = 'not_doc';
        state.verifiedDocId = '';
        state.verifiedDocName = '';
        updateDocCheckUiOnly();
        return;
      }

      state.docCheckStatus = 'ok';
      state.verifiedDocId = meta.id || cleanId;
      state.verifiedDocName = meta.name || 'מסמך Google Docs';
      if (state.titleEditedForDocId !== state.verifiedDocId) {
        state.title = state.verifiedDocName;
      }
      updateDocCheckUiOnly();
    } catch (err) {
      if (mySeq !== docCheckSeq) return;
      const status = Number(err?.status);
      if (status === 401) {
        state.docCheckStatus = 'no_drive';
        state.verifiedDocId = '';
        renderTopbar();
      } else if (status === 403 || status === 404) {
        state.docCheckStatus = 'no_access';
        state.verifiedDocId = '';
      } else {
        state.docCheckStatus = 'error';
        state.verifiedDocId = '';
        state.docCheckError = err?.message || 'בדיקת הגישה למסמך נכשלה.';
      }
      updateDocCheckUiOnly();
    }
  }

  function scheduleTemplateDocCheck(rawUrl) {
    clearTimeout(docCheckTimer);
    docCheckSeq++;
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) {
      state.docCheckStatus = 'idle';
      state.verifiedDocId = '';
      state.verifiedDocName = '';
      state.title = '';
      state.titleEditedForDocId = '';
      state.editingDocTitle = false;
      state.docCheckError = '';
      updateDocCheckUiOnly();
      return;
    }

    const docId = Drive.extractFileId(trimmed);
    if (!docId) {
      state.docCheckStatus = 'invalid_url';
      state.verifiedDocId = '';
      state.verifiedDocName = '';
      state.editingDocTitle = false;
      updateDocCheckUiOnly();
      return;
    }

    if (docId === state.verifiedDocId && state.docCheckStatus === 'ok') {
      updateDocCheckUiOnly();
      return;
    }

    state.docCheckStatus = 'checking';
    state.verifiedDocId = '';
    state.docCheckError = '';
    updateDocCheckUiOnly();
    docCheckTimer = setTimeout(() => {
      verifyTemplateDoc(docId, { interactiveAuth: false });
    }, DOC_CHECK_DEBOUNCE_MS);
  }

  /* ==================== Recent Drive Docs Picker Actions ==================== */
  async function loadDrivePickerDocs({ interactiveAuth = false } = {}) {
    const mySeq = ++drivePickerSeq;
    if (!hasValidDriveConnection() && !interactiveAuth) {
      state.drivePickerLoading = false;
      state.drivePickerNeedsDrive = true;
      state.drivePickerError = '';
      updateDrivePickerListOnly();
      return;
    }

    state.drivePickerLoading = true;
    state.drivePickerNeedsDrive = false;
    state.drivePickerError = '';
    updateDrivePickerListOnly();

    try {
      const token = await ensureDriveToken(false);
      renderTopbar();
      const docs = await Drive.listRecentGoogleDocs(token, {
        query: state.drivePickerQuery,
        pageSize: 15
      });
      if (mySeq !== drivePickerSeq || !state.drivePickerOpen) return;
      state.drivePickerDocs = docs;
      state.drivePickerNeedsDrive = false;
      state.drivePickerError = '';
    } catch (err) {
      if (mySeq !== drivePickerSeq || !state.drivePickerOpen) return;
      if (Number(err?.status) === 401) {
        state.drivePickerNeedsDrive = true;
        state.drivePickerError = '';
        renderTopbar();
      } else {
        state.drivePickerError = err?.message || 'לא הצלחנו לטעון את המסמכים מהדרייב המוסדי.';
      }
    } finally {
      if (mySeq === drivePickerSeq && state.drivePickerOpen) {
        state.drivePickerLoading = false;
        updateDrivePickerListOnly();
      }
    }
  }

  function openDrivePickerModal() {
    state.drivePickerOpen = true;
    state.drivePickerQuery = '';
    state.drivePickerDocs = [];
    state.drivePickerError = '';
    state.drivePickerNeedsDrive = false;
    render();
    const inp = $('dsDrivePickerSearch');
    if (inp) inp.focus();
    loadDrivePickerDocs({ interactiveAuth: false });
  }

  /* ==================== Live Tracking Actions ==================== */
  async function refreshTrackingStatus(assignmentId, { interactiveAuth = false } = {}) {
    const assignment = state.assignments.find(a => a.id === assignmentId);
    if (!assignment) return;

    if (!hasValidDriveConnection() && !interactiveAuth) {
      state.trackingLoading = false;
      state.trackingNeedsDrive = true;
      state.trackingError = '';
      render();
      return;
    }

    state.trackingLoading = true;
    state.trackingNeedsDrive = false;
    state.trackingError = '';
    render();

    try {
      const token = await ensureDriveToken(false);
      renderTopbar();
      const files = await Drive.listFolderFiles(token, assignment.folderId);
      const map = new Map();
      for (const f of files) {
        if (f && f.id) map.set(f.id, f);
      }
      if (state.trackingAssignmentId !== assignmentId) return;
      state.trackingFilesById = map;
      state.trackingNeedsDrive = false;
      state.trackingError = '';
    } catch (err) {
      if (state.trackingAssignmentId !== assignmentId) return;
      if (Number(err?.status) === 401) {
        state.trackingNeedsDrive = true;
        state.trackingError = '';
        renderTopbar();
      } else {
        state.trackingError = Drive.formatDriveErrorMessage(err, 'לא הצלחנו לבדוק את סטטוס העריכה בדרייב.');
      }
    } finally {
      if (state.trackingAssignmentId === assignmentId) {
        state.trackingLoading = false;
        render();
      }
    }
  }

  function openTrackingModal(assignmentId) {
    if (!assignmentId) return;
    state.trackingAssignmentId = assignmentId;
    state.openMenuAssignmentId = '';
    state.trackingFilesById = new Map();
    state.trackingError = '';
    state.trackingNeedsDrive = false;
    refreshTrackingStatus(assignmentId, { interactiveAuth: false });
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
    state.pinsMap = null;
    if (fbAuth) await fbAuth.signOut().catch(() => {});
    render();
  }

  async function handleDistribute() {
    if (state.distributing) return;
    const rawTarget = state.selectedTarget;
    const targetLabel = groupDisplay(rawTarget);
    const title = (state.title || state.verifiedDocName || '').trim();
    const subject = Core.resolveGroupSubject(rawTarget);
    const templateId = state.verifiedDocId || Drive.extractFileId(state.templateUrl);
    const chosen = studentsForGroup(rawTarget).filter(s => state.selectedKeys.has(s.dsKey));

    if (!title || !targetLabel || !templateId || state.docCheckStatus !== 'ok' || !chosen.length) {
      toast('יש לבחור קבוצת לימוד ומסמך Google Docs מאומת.', true);
      return;
    }

    state.distributing = true;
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

      state.distProgress = { completed: 0, total: chosen.length, text: `0 מתוך ${Core.formatDrawerCount(chosen.length)}` };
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
            initialModifiedTime: copy.modifiedTime || '',
            studentName: Core.studentDisplayName(student)
          };
        },
        {
          concurrency: 7,
          onProgress: p => {
            state.distProgress = {
              completed: p.completed,
              total: p.total,
              text: `${p.succeeded} מתוך ${Core.formatDrawerCount(p.total)}`
            };
            if (!updateDistProgressInPlace()) render();
          }
        }
      );

      if (!batch.succeeded.length) {
        const firstErr = batch.failed[0]?.error;
        if (Number(firstErr?.status) === 401) renderTopbar();
        throw new Error(Drive.formatDriveErrorMessage(
          firstErr,
          "אין גישה למסמך — אם הוא בדרייב הפרטי, שנו בו את השיתוף ל'כל מי שקיבל את הקישור' ולחצו 'בדוק שוב'"
        ));
      }

      const copies = {};
      for (const item of batch.succeeded) {
        const r = item.result;
        copies[r.dsKey] = {
          docId: r.docId,
          docUrl: r.docUrl,
          permissionId: r.permissionId,
          initialModifiedTime: r.initialModifiedTime || '',
          studentName: r.studentName
        };
      }

      await fbDb.collection('docShareAssignments').add({
        title,
        subject,
        targetLabel,
        targetGroup: rawTarget,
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

      saveTeacherGroup(state.user.email, rawTarget);

      state.templateUrl = '';
      state.title = '';
      state.verifiedDocId = '';
      state.verifiedDocName = '';
      state.titleEditedForDocId = '';
      state.editingDocTitle = false;
      state.docCheckStatus = 'idle';
      state.docCheckError = '';

      const successMsg = Core.formatDistributionSuccessToast(title, batch.succeeded.length);
      toast(batch.failed.length ? `${successMsg} (${batch.failed.length} לא נוצרו)` : successMsg);
    } catch (err) {
      if (Number(err?.status) === 401) renderTopbar();
      toast(Drive.formatDriveErrorMessage(err, 'ההפצה נכשלה. נסו שוב.'), true);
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
          state.busyAssignmentMsg = `${nextLock ? 'נועל' : 'פותח'} ${p.completed} מתוך ${p.total} מסמכים...`;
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
        ? `העריכה ננעלה לצפייה בלבד (${res.succeeded.length}/${copyCount})`
        : `העריכה נפתחה מחדש (${res.succeeded.length}/${copyCount})`);
    } catch (err) {
      if (Number(err?.status) === 401) renderTopbar();
      toast(Drive.formatDriveErrorMessage(err, 'עדכון הנעילה נכשל.'), true);
    } finally {
      state.busyAssignmentId = '';
      state.busyAssignmentMsg = '';
      render();
    }
  }

  async function handleToggleVisible(assignmentId) {
    const assignment = state.assignments.find(a => a.id === assignmentId);
    if (!assignment || state.busyAssignmentId) return;
    state.openMenuAssignmentId = '';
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
          initialModifiedTime: copy.modifiedTime || '',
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
      if (Number(err?.status) === 401) renderTopbar();
      toast(Drive.formatDriveErrorMessage(err, 'הפקת העותק לחניך נכשלה.'), true);
    } finally {
      state.busyAssignmentId = '';
      state.busyAssignmentMsg = '';
      render();
    }
  }

  async function handleConfirmDeleteAssignment(assignmentId) {
    const assignment = state.assignments.find(a => a.id === assignmentId);
    if (!assignment || state.deletingAssignment) return;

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
      if (Number(err?.status) === 401) renderTopbar();
      toast(Drive.formatDriveErrorMessage(err, 'מחיקת המטלה נכשלה.'), true);
    } finally {
      state.deletingAssignment = false;
      render();
    }
  }

  async function loadDataForTeacher() {
    state.loadingData = true;
    state.isAdmin = false;
    state.filterScope = 'mine';
    state.listSearch = '';
    render();
    try {
      const emailLower = (state.user?.email || '').toLowerCase();
      const [cfgSnap, rosterSnap, pinsSnap, allowedSnap] = await Promise.all([
        fbDb.collection('docShareMeta').doc('config').get(),
        fbDb.collection('docShareMeta').doc('roster').get(),
        fbDb.collection('docShareMeta').doc('pins').get().catch(() => null),
        emailLower ? fbDb.collection('allowedUsers').doc(emailLower).get().catch(() => null) : Promise.resolve(null)
      ]);
      state.config = cfgSnap.exists ? cfgSnap.data() : null;
      state.roster = rosterSnap.exists ? rosterSnap.data() : null;
      state.pinsMap = (pinsSnap && pinsSnap.exists && pinsSnap.data()?.pins) ? pinsSnap.data().pins : null;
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
      if (btn) {
        const act = btn.dataset.act;
        if (act === 'signIn') handleSignIn();
        else if (act === 'signOut') handleSignOut();
        else if (act === 'connectDrive') {
          ensureDriveToken(true).then(() => {
            renderTopbar();
            toast('Google Drive מחובר ומוכן להפצה');
            const pendingId = Drive.extractFileId(state.templateUrl);
            if (pendingId && state.docCheckStatus === 'no_drive') {
              verifyTemplateDoc(pendingId, { interactiveAuth: false });
            }
          }).catch(err => toast(err?.message || 'חיבור הדרייב נכשל', true));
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
        } else if (act === 'toggleShowAllGroups') {
          state.showAllGroups = !state.showAllGroups;
          state.groupActiveIdx = -1;
          state.groupDropdownOpen = true;
          render();
          const inp = $('dsGroupSearch');
          if (inp) inp.focus();
        } else if (act === 'openStudentModal') {
          state.studentModalOpen = true;
          state.studentModalQuery = '';
          render();
          const inp = $('dsStudentModalSearch');
          if (inp) inp.focus();
        } else if (act === 'closeStudentModal') {
          state.studentModalOpen = false;
          render();
        } else if (act === 'closeStudentModalBackdrop') {
          if (e.target === btn) {
            state.studentModalOpen = false;
            render();
          }
        } else if (act === 'selectAllStudents') {
          syncSelectedTargetStudents();
          updateStudentModalListOnly();
        } else if (act === 'clearAllStudents') {
          state.selectedKeys = new Set();
          updateStudentModalListOnly();
        } else if (act === 'openGroupPinsModal') {
          state.groupPinsModalOpen = true;
          render();
        } else if (act === 'closeGroupPinsModal') {
          state.groupPinsModalOpen = false;
          render();
        } else if (act === 'closeGroupPinsModalBackdrop') {
          if (e.target === btn) {
            state.groupPinsModalOpen = false;
            render();
          }
        } else if (act === 'openDrivePicker') {
          openDrivePickerModal();
        } else if (act === 'closeDrivePicker') {
          state.drivePickerOpen = false;
          render();
        } else if (act === 'closeDrivePickerBackdrop') {
          if (e.target === btn) {
            state.drivePickerOpen = false;
            render();
          }
        } else if (act === 'connectDriveForPicker') {
          loadDrivePickerDocs({ interactiveAuth: true });
        } else if (act === 'pickDriveDoc') {
          const docId = btn.dataset.docId || '';
          const docName = btn.dataset.docName || 'מסמך Google Docs';
          const docUrl = btn.dataset.docUrl || (docId ? `https://docs.google.com/document/d/${docId}/edit` : '');
          clearTimeout(docCheckTimer);
          docCheckSeq++;
          state.templateUrl = docUrl;
          state.verifiedDocId = docId;
          state.verifiedDocName = docName;
          state.title = docName;
          state.titleEditedForDocId = '';
          state.editingDocTitle = false;
          state.docCheckStatus = 'ok';
          state.docCheckError = '';
          state.drivePickerOpen = false;
          render();
        } else if (act === 'toggleEditDocTitle') {
          state.editingDocTitle = !state.editingDocTitle;
          updateDocCheckUiOnly();
          if (state.editingDocTitle) {
            const inp = $('dsTitle');
            if (inp) { inp.focus(); try { inp.select(); } catch {} }
          }
        } else if (act === 'recheckDoc') {
          const docId = Drive.extractFileId(state.templateUrl);
          if (docId) verifyTemplateDoc(docId, { interactiveAuth: false });
        } else if (act === 'connectDriveForDocCheck') {
          const docId = Drive.extractFileId(state.templateUrl);
          if (docId) verifyTemplateDoc(docId, { interactiveAuth: true });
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
        } else if (act === 'openStudentLinkModal') {
          state.studentLinkModalOpen = true;
          state.studentLinkCopied = false;
          clearTimeout(linkCopyTimer);
          render();
        } else if (act === 'closeStudentLinkModal') {
          state.studentLinkModalOpen = false;
          state.studentLinkCopied = false;
          clearTimeout(linkCopyTimer);
          render();
        } else if (act === 'closeStudentLinkModalBackdrop') {
          if (e.target === btn) {
            state.studentLinkModalOpen = false;
            state.studentLinkCopied = false;
            clearTimeout(linkCopyTimer);
            render();
          }
        } else if (act === 'copyStudentLink') {
          const url = buildStudentPortalUrl();
          copyTextToClipboard(url).then(ok => {
            if (!ok) {
              toast('לא הצלחנו להעתיק אוטומטית — סמנו והעתיקו את הקישור.', true);
              return;
            }
            state.studentLinkCopied = true;
            const copyBtn = $('dsCopyStudentLinkBtn');
            if (copyBtn) {
              copyBtn.textContent = '✓ הקישור הועתק';
              copyBtn.classList.add('is-copied');
            }
            clearTimeout(linkCopyTimer);
            linkCopyTimer = setTimeout(() => {
              state.studentLinkCopied = false;
              const curBtn = $('dsCopyStudentLinkBtn');
              if (curBtn) {
                curBtn.textContent = 'העתק קישור';
                curBtn.classList.remove('is-copied');
              }
            }, 2000);
          });
        } else if (act === 'distribute') {
          handleDistribute();
        } else if (act === 'toggleAssignmentsPanel') {
          state.assignmentsExpanded = !state.assignmentsExpanded;
          state.openMenuAssignmentId = '';
          render();
        } else if (act === 'filterScope') {
          if (state.isAdmin) {
            state.filterScope = btn.dataset.scope === 'all' ? 'all' : 'mine';
            render();
          }
        } else if (act === 'toggleLock') {
          state.openMenuAssignmentId = '';
          handleToggleLock(btn.dataset.id);
        } else if (act === 'toggleCardMenu') {
          const id = btn.dataset.id || '';
          state.openMenuAssignmentId = state.openMenuAssignmentId === id ? '' : id;
          render();
        } else if (act === 'toggleVisible') {
          handleToggleVisible(btn.dataset.id);
        } else if (act === 'toggleAddStudent') {
          const id = btn.dataset.id;
          state.openMenuAssignmentId = '';
          state.addStudentAssignmentId = state.addStudentAssignmentId === id ? '' : id;
          state.addStudentKey = '';
          state.addStudentTemplateOverride = '';
          render();
        } else if (act === 'confirmAddStudent') {
          handleAddStudent(btn.dataset.id);
        } else if (act === 'openDeleteModal') {
          state.openMenuAssignmentId = '';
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
        } else if (act === 'closeTrackingModal') {
          state.trackingAssignmentId = '';
          render();
        } else if (act === 'closeTrackingModalBackdrop') {
          if (e.target === btn) {
            state.trackingAssignmentId = '';
            render();
          }
        } else if (act === 'refreshTracking' || act === 'connectDriveForTracking') {
          if (state.trackingAssignmentId) {
            refreshTrackingStatus(state.trackingAssignmentId, { interactiveAuth: true });
          }
        }
        return;
      }

      // Close open card menu when clicking outside
      if (state.openMenuAssignmentId && !e.target.closest('.ds-menu-wrap')) {
        state.openMenuAssignmentId = '';
        render();
        return;
      }

      // Clicking an assignment row opens live tracking modal (unless clicking controls/add-student box)
      const trackCard = e.target.closest && e.target.closest('[data-card-track-id]');
      if (trackCard && !e.target.closest('[data-no-track="true"]')) {
        openTrackingModal(trackCard.dataset.cardTrackId);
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
      if (e.key === 'Escape') {
        if (state.drivePickerOpen) {
          state.drivePickerOpen = false;
          render();
          return;
        }
        if (state.groupPinsModalOpen) {
          state.groupPinsModalOpen = false;
          render();
          return;
        }
        if (state.studentModalOpen) {
          state.studentModalOpen = false;
          render();
          return;
        }
        if (state.trackingAssignmentId) {
          state.trackingAssignmentId = '';
          render();
          return;
        }
        if (state.pinModalOpen) {
          state.pinModalOpen = false;
          render();
          return;
        }
        if (state.studentLinkModalOpen) {
          state.studentLinkModalOpen = false;
          state.studentLinkCopied = false;
          clearTimeout(linkCopyTimer);
          render();
          return;
        }
        if (state.deleteModalAssignmentId && !state.deletingAssignment) {
          state.deleteModalAssignmentId = '';
          render();
          return;
        }
        if (state.openMenuAssignmentId) {
          state.openMenuAssignmentId = '';
          render();
          return;
        }
      }

      // Keyboard activation for clickable assignment row
      if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.dataset && e.target.dataset.cardTrackId) {
        e.preventDefault();
        openTrackingModal(e.target.dataset.cardTrackId);
        return;
      }

      if (e.target && e.target.id === 'dsGroupSearch') {
        const matches = Core.filterGroupOptions(activeGroupOptionsList(), state.groupQuery);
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
        if (state.verifiedDocId) state.titleEditedForDocId = state.verifiedDocId;
        const textEl = document.querySelector('.ds-verified-doc-text');
        if (textEl) textEl.textContent = `✓ זוהה: "${state.title || state.verifiedDocName || 'מסמך Google Docs'}"`;
        updateDistributeSubmitBtnOnly();
      } else if (id === 'dsTemplateUrl') {
        state.templateUrl = e.target.value;
        scheduleTemplateDocCheck(state.templateUrl);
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
      } else if (id === 'dsStudentModalSearch') {
        state.studentModalQuery = e.target.value;
        updateStudentModalListOnly();
      } else if (id === 'dsDrivePickerSearch') {
        state.drivePickerQuery = e.target.value;
        clearTimeout(drivePickerTimer);
        drivePickerTimer = setTimeout(() => {
          loadDrivePickerDocs({ interactiveAuth: false });
        }, DRIVE_PICKER_DEBOUNCE_MS);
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
      if (target.id === 'dsAddStudentSelect') {
        state.addStudentKey = target.value;
      } else if (target.dataset && target.dataset.studentKey) {
        const key = target.dataset.studentKey;
        if (target.checked) state.selectedKeys.add(key);
        else state.selectedKeys.delete(key);
        updateStudentModalListOnly();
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

  const api = {
    buildStudentPortalUrl,
    renderQrSvg
  };
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DocShareTeacher = api;
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
      bindEvents();
      render();
      initFirebase();
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
