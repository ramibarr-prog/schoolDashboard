(function (root) {
  'use strict';

  const Core = root.DocShareCore || {};
  const esc = typeof Core.escapeHtml === 'function' ? Core.escapeHtml : (v => String(v ?? ''));
  const $ = id => document.getElementById(id);

  const APP_NAME = 'docShareStudent';
  const SESSION_KEY = 'docShare.student.session.v2';
  const FRESH_WINDOW_MS = 48 * 60 * 60 * 1000;
  const IOS_DOCS_APP_URL = 'https://apps.apple.com/app/id842842640';
  const ANDROID_DOCS_APP_URL = 'https://play.google.com/store/apps/details?id=com.google.android.apps.docs.editors.docs';

  /**
   * Detects iOS/iPadOS or Android mobile browsers and returns the direct Google Docs
   * app store link. Returns null on desktop browsers so no hint is shown.
   */
  function getMobileDocsAppLink(userAgent, platform, maxTouchPoints) {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    const ua = String(userAgent !== undefined ? userAgent : (nav?.userAgent || ''));
    const plat = String(platform !== undefined ? platform : (nav?.platform || ''));
    const touch = Number(maxTouchPoints !== undefined ? maxTouchPoints : (nav?.maxTouchPoints || 0));

    if (/iPad|iPhone|iPod/i.test(ua) || (plat === 'MacIntel' && touch > 1)) {
      return { os: 'ios', url: IOS_DOCS_APP_URL };
    }
    if (/Android/i.test(ua)) {
      return { os: 'android', url: ANDROID_DOCS_APP_URL };
    }
    return null;
  }

  /* Clean inline monoline SVGs (stroke="currentColor") matching assets/docshare/icons/ */
  const ICONS = {
    drawerClosed: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="9.5" y1="8" x2="14.5" y2="8"/><line x1="9.5" y1="16" x2="14.5" y2="16"/></svg>`,
    drawerOpen: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10V6.5A1.5 1.5 0 0 1 6.5 5h11A1.5 1.5 0 0 1 19 6.5V10"/><path d="M7.5 10V8.5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1V10"/><path d="M3.5 11.5h17l-1.3 7.2a2 2 0 0 1-2 1.6H6.8a2 2 0 0 1-2-1.6L3.5 11.5Z"/><line x1="9.5" y1="15.5" x2="14.5" y2="15.5"/></svg>`,
    paperSheet: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5L14 2.5Z"/><path d="M14 2.5v5h5"/><line x1="8.5" y1="12.5" x2="15.5" y2="12.5"/><line x1="8.5" y1="16" x2="13.5" y2="16"/></svg>`,
    pinTag: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="6.5" width="19" height="11" rx="2.5"/><circle cx="7" cy="12" r="1" fill="currentColor"/><circle cx="10.33" cy="12" r="1" fill="currentColor"/><circle cx="13.67" cy="12" r="1" fill="currentColor"/><circle cx="17" cy="12" r="1" fill="currentColor"/></svg>`,
    arrowRight: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>`,
    closeX: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    broom: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 5 9.5 14.5"/><path d="M6.5 12.5 11.5 17.5"/><path d="M6.5 12.5 3.5 18.5 5.5 20.5 11.5 17.5"/><path d="M5.2 15.8 8.2 18.8"/></svg>`
  };

  /* Natural grade metadata (dynamically supports ז׳–י״ב) */
  const GRADE_META = {
    'ז':  { order: 7,  label: 'שכבת ז׳',  short: 'ז׳',  accent: 'var(--ds-grade-zayin)' },
    'ח':  { order: 8,  label: 'שכבת ח׳',  short: 'ח׳',  accent: 'var(--ds-grade-chet)' },
    'ט':  { order: 9,  label: 'שכבת ט׳',  short: 'ט׳',  accent: 'var(--ds-grade-tet)' },
    'י':  { order: 10, label: 'שכבת י׳',  short: 'י׳',  accent: 'var(--ds-grade-yud)' },
    'יא': { order: 11, label: 'שכבת י״א', short: 'י״א', accent: 'var(--ds-grade-yudalef)' },
    'יב': { order: 12, label: 'שכבת י״ב', short: 'י״ב', accent: 'var(--ds-grade-yudbet)' }
  };

  const state = {
    loading: true,
    error: '',
    roster: null,
    assignments: [],

    // Drawer navigation state: 'wall' -> 'names' -> 'pin' (or activeKey for inside drawer)
    selectedGrade: '',
    selectedClass: '',
    nameQuery: '',
    selectedKey: '',
    pinDigits: ['', '', '', ''],
    pinError: '',
    pinShaking: false,
    unlocking: false,

    // Active student session (stored in sessionStorage only)
    activeKey: ''
  };

  let fbDb = null;
  let unsubAssignments = null;
  let unlockTimer = null;
  let shakeTimer = null;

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

  function allStudents() {
    const map = state.roster?.students || {};
    return Object.entries(map).map(([dsKey, s]) => Object.assign({ dsKey }, s));
  }

  function normalizeGradeKey(raw) {
    const clean = String(raw ?? '').replace(/["״׳'\s]/g, '').trim();
    const m = clean.match(/^(יב|יא|[זחטי])/);
    return m ? m[1] : clean;
  }

  function gradeInfo(gradeKey) {
    const g = normalizeGradeKey(gradeKey);
    if (GRADE_META[g]) return Object.assign({ key: g }, GRADE_META[g]);
    return {
      key: g || 'other',
      order: 99,
      label: g ? `שכבת ${g}` : 'כל הכיתות',
      short: g || '',
      accent: 'var(--ds-grade-stone)'
    };
  }

  function formatClassCode(cls) {
    const clean = String(cls ?? '').replace(/["״׳']/g, '').trim();
    const m = clean.match(/^(יב|יא|[זחטי])\s*(\d+)?$/);
    if (!m) return String(cls ?? '').trim();
    const gMeta = GRADE_META[m[1]];
    const gShort = gMeta ? gMeta.short : m[1];
    return m[2] ? `${gShort} ${m[2]}` : gShort;
  }

  /**
   * Parses a homeroom class into animal display name + compact class code + grade info.
   * Handles formats like "שועל", "י 1 (שועל)", "שועל (י')", or raw "י1".
   */
  function parseClassInfo(cls, fallbackGrade = '') {
    const rawCls = String(cls ?? '').trim();
    const nickMap = rosterClassNicknames();
    const rawLabel = Core.formatClassLabel(rawCls, nickMap) || rawCls;
    const gKey = normalizeGradeKey(rawCls) || normalizeGradeKey(fallbackGrade);
    const gInfo = gradeInfo(gKey);
    const code = formatClassCode(rawCls);

    let animal = '';
    if (rawLabel && rawLabel !== rawCls) {
      const parenMatch = rawLabel.match(/\(([^)]+)\)/);
      const beforeParen = rawLabel.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
      const insideParen = parenMatch ? parenMatch[1].trim() : '';
      const beforeIsCode = /^(?:יב|יא|[זחטי])["״׳']?\s*\d*$/.test(beforeParen);
      if (insideParen && beforeIsCode) {
        animal = insideParen;
      } else if (beforeParen && !beforeIsCode) {
        animal = beforeParen;
      } else {
        animal = rawLabel;
      }
    }

    const numMatch = rawCls.replace(/["״׳']/g, '').match(/(\d+)$/);
    return {
      cls: rawCls,
      gradeKey: gInfo.key,
      gradeOrder: gInfo.order,
      gradeLabel: gInfo.label,
      accent: gInfo.accent,
      animal: animal || code || rawCls,
      hasAnimal: Boolean(animal),
      code,
      classNum: numMatch ? Number(numMatch[1]) : 999
    };
  }

  function buildGradeShelves() {
    const byGrade = new Map();
    const countByClass = new Map();
    const gradeFallbackByClass = new Map();

    for (const s of allStudents()) {
      const cls = String(s.cls || '').trim();
      if (!cls) continue;
      countByClass.set(cls, (countByClass.get(cls) || 0) + 1);
      if (s.grade && !gradeFallbackByClass.has(cls)) gradeFallbackByClass.set(cls, s.grade);
    }

    for (const [cls, count] of countByClass.entries()) {
      const info = parseClassInfo(cls, gradeFallbackByClass.get(cls) || '');
      info.studentCount = count;
      if (!byGrade.has(info.gradeKey)) {
        byGrade.set(info.gradeKey, {
          key: info.gradeKey,
          order: info.gradeOrder,
          label: info.gradeLabel,
          accent: info.accent,
          classes: []
        });
      }
      byGrade.get(info.gradeKey).classes.push(info);
    }

    const shelves = [...byGrade.values()].sort((a, b) => a.order - b.order || Core.naturalCompare(a.key, b.key));
    for (const shelf of shelves) {
      shelf.classes.sort((a, b) => a.classNum - b.classNum || Core.naturalCompare(a.cls, b.cls));
    }
    return shelves;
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

  function selectedStudentObj() {
    if (!state.selectedKey) return null;
    const s = state.roster?.students?.[state.selectedKey];
    return s ? Object.assign({ dsKey: state.selectedKey }, s) : null;
  }

  function studentAssignments(dsKey) {
    if (!dsKey) return [];
    return state.assignments
      .filter(a => a.visible !== false && a.copies && a.copies[dsKey] && a.copies[dsKey].docUrl)
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  }

  function subjectColorIndex(subject) {
    const str = String(subject || '').trim();
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return Math.abs(h) % 6;
  }

  function currentView() {
    if (activeStudent()) return 'inside';
    if (state.selectedKey && selectedStudentObj()) return 'pin';
    if (state.selectedClass) return 'names';
    return 'wall';
  }

  function ensureActiveGrade(shelves) {
    if (!shelves.length) return null;
    const found = shelves.find(s => s.key === state.selectedGrade);
    if (found) return found;
    state.selectedGrade = shelves[0].key;
    return shelves[0];
  }

  /* ==================== Header & Footer Rendering ==================== */
  function renderHeaderAndFooter(shelves, activeShelf) {
    const header = $('dsStudentHeader');
    const footer = $('dsStudentFooter');
    if (!header || !footer) return;

    const view = currentView();
    if (state.loading || state.error || view === 'inside') {
      header.hidden = true;
      footer.hidden = true;
      return;
    }

    header.hidden = false;
    footer.hidden = false;

    if (view === 'wall') {
      const tabsHtml = shelves.length > 1
        ? `<div class="ds-grade-shelves" role="tablist" aria-label="בחירת שכבה">
            ${shelves.map(sh => `<button type="button" role="tab" class="ds-grade-tab" data-act="pickGrade" data-grade="${esc(sh.key)}" aria-selected="${sh.key === activeShelf?.key}" style="--grade-accent:${sh.accent}">
              <span class="ds-grade-tab-dot" aria-hidden="true"></span>
              <span>${esc(sh.label)}</span>
            </button>`).join('')}
          </div>`
        : (activeShelf ? `<span class="ds-pill-chip">${esc(activeShelf.label)}</span>` : '');

      header.innerHTML = `
        <div class="ds-brand">
          <div class="ds-brand-icon">${ICONS.drawerClosed}</div>
          <div class="ds-brand-text">
            <h1 class="ds-brand-title">המגירה שלי</h1>
            <span class="ds-brand-sub">תיכון אתגרי העתיד</span>
          </div>
        </div>
        ${tabsHtml}
      `;
      footer.hidden = false;
      footer.innerHTML = `<div class="ds-colophon-wrap"><span class="ds-colophon is-on-wall">${ICONS.broom}<span>המגירה שלי · מבית מאחז מטאטא</span></span></div>`;
      return;
    }

    const clsInfo = parseClassInfo(state.selectedClass);
    const clsTag = clsInfo.hasAnimal ? `${clsInfo.animal} · ${clsInfo.code}` : clsInfo.code;

    if (view === 'names') {
      header.innerHTML = `
        <button type="button" class="ds-back-link" data-act="backToWall">
          ${ICONS.arrowRight}
          <span>חזרה לכיתות</span>
        </button>
        <div class="ds-brand">
          <div class="ds-brand-icon">${ICONS.drawerClosed}</div>
          <div class="ds-brand-text">
            <span class="ds-brand-title" style="font-size:1.35rem;">המגירה שלי</span>
          </div>
        </div>
        <div class="ds-header-actions">
          <span class="ds-pill-chip tabular">${esc(clsTag)}</span>
        </div>
      `;
      footer.innerHTML = `
        <span class="ds-footer-pill tabular" style="margin-inline-start:auto;">${esc(clsInfo.gradeLabel)} · ${esc(clsTag)}</span>
      `;
      return;
    }

    // view === 'pin'
    header.innerHTML = `
      <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
        <button type="button" class="ds-back-link" data-act="backToNames">
          ${ICONS.arrowRight}
          <span>חזרה לשמות</span>
        </button>
        <button type="button" class="ds-back-link" data-act="backToWall" style="font-weight:500;opacity:0.82;">
          לכל הכיתות
        </button>
      </div>
      <div class="ds-brand">
        <div class="ds-brand-icon">${ICONS.drawerClosed}</div>
        <div class="ds-brand-text">
          <span class="ds-brand-title" style="font-size:1.35rem;">המגירה שלי</span>
        </div>
      </div>
      <div class="ds-header-actions">
        <span class="ds-pill-chip tabular">${esc(clsTag)}</span>
      </div>
    `;
    footer.hidden = true;
    footer.innerHTML = '';
  }

  /* ==================== View 1: Class Drawer Wall ==================== */
  function renderDrawerWall(shelves, activeShelf) {
    if (!shelves.length || !activeShelf) {
      return `<section class="ds-empty-card">
        <div class="ds-empty-drawer-icon" style="margin:0 auto 12px;">${ICONS.drawerClosed}</div>
        <h2 class="ds-empty-drawer-title" style="font-size:1.35rem;">קיר המגירות עדיין לא מוכן</h2>
        <p class="ds-empty-drawer-sub" style="margin:6px auto 0;">נסו שוב בעוד רגע או פנו למורה.</p>
      </section>`;
    }

    return `<section class="ds-drawer-wall" role="tabpanel" aria-label="${esc(activeShelf.label)}">
      ${activeShelf.classes.map(c => `
        <button type="button" class="ds-drawer-front" data-act="pickClass" data-cls="${esc(c.cls)}" style="--grade-accent:${c.accent}" aria-label="כיתת ${esc(c.animal)} ${esc(c.code)}">
          <div class="ds-drawer-accent-bar" aria-hidden="true"></div>
          <div class="ds-drawer-label">
            <div class="ds-drawer-label-top">
              <h2 class="ds-drawer-animal">${esc(c.animal)}</h2>
              ${c.hasAnimal ? `<span class="ds-drawer-code tabular">${esc(c.code)}</span>` : ''}
            </div>
            <div class="ds-drawer-label-foot">
              <span class="ds-drawer-open-cta">פתח <span aria-hidden="true">◂</span></span>
            </div>
          </div>
          <div class="ds-drawer-pull-wrap" aria-hidden="true">
            <div class="ds-drawer-pull"></div>
          </div>
        </button>
      `).join('')}
    </section>`;
  }

  /* ==================== View 2: Student Name Picker ==================== */
  function renderNameGridInner(students) {
    const normQ = Core.normalizeSearchText(state.nameQuery);
    const tokens = normQ ? normQ.split(' ').filter(Boolean) : [];
    const filtered = !tokens.length
      ? students
      : students.filter(s => {
          const hay = Core.normalizeSearchText(Core.studentDisplayName(s));
          return tokens.every(t => hay.includes(t));
        });

    if (!filtered.length) {
      return `<div class="ds-empty" style="padding:24px 8px;">לא נמצאו שמות תואמים בכיתה זו.</div>`;
    }

    return `<div class="ds-name-grid">
      ${filtered.map(s => `
        <button type="button" class="ds-name-btn" data-act="pickStudent" data-key="${esc(s.dsKey)}">
          <span>${esc(Core.studentDisplayName(s))}</span>
          <span class="ds-name-btn-arrow" aria-hidden="true">◂</span>
        </button>
      `).join('')}
    </div>`;
  }

  function renderNamePicker() {
    const clsInfo = parseClassInfo(state.selectedClass);
    const students = studentsInClass(state.selectedClass);
    const subLabel = clsInfo.hasAnimal ? `כיתת ${clsInfo.animal} (${clsInfo.code})` : `כיתה ${clsInfo.code}`;

    return `<section class="ds-name-picker-card" aria-label="בחירת שם חניך">
      <div class="ds-drawer-accent-bar" style="--grade-accent:${clsInfo.accent}" aria-hidden="true"></div>
      <div class="ds-name-picker-head">
        <div>
          <h2 class="ds-name-picker-title">מי פותח את המגירה?</h2>
          <p class="ds-name-picker-sub tabular">${esc(subLabel)} · ${students.length} חניכים</p>
        </div>
        <div class="ds-name-filter-wrap">
          <input type="search" id="dsNameFilter" class="ds-input" value="${esc(state.nameQuery)}" placeholder="חיפוש שם מהיר..." autocomplete="off" aria-label="חיפוש שם בכיתה">
        </div>
      </div>
      <div id="dsNameGridWrap">${renderNameGridInner(students)}</div>
    </section>`;
  }

  /* ==================== View 3: Focused Drawer + 4-Slot PIN ==================== */
  function renderFocusedPinDrawer() {
    const student = selectedStudentObj();
    if (!student) return '';
    const clsInfo = parseClassInfo(student.cls || state.selectedClass, student.grade || '');
    const classTitle = clsInfo.hasAnimal ? `${clsInfo.animal} (${clsInfo.code})` : clsInfo.code;
    const labelText = `${Core.studentDisplayName(student)}${classTitle ? ` · ${classTitle}` : ''}`;

    const drawerClasses = [
      'ds-drawer-focused',
      state.pinShaking ? 'is-shaking' : '',
      state.unlocking ? 'is-unlocking' : ''
    ].filter(Boolean).join(' ');

    return `<section class="ds-pin-stage" aria-label="פתיחת מגירה אישית באמצעות קוד">
      <div id="dsFocusedDrawer" class="${drawerClasses}" style="--grade-accent:${clsInfo.accent}">
        <div class="ds-drawer-accent-bar" aria-hidden="true"></div>

        <div class="ds-focused-label">
          <div class="ds-masking-tape ds-masking-tape-sm" aria-hidden="true"></div>
          <div class="ds-focused-kicker">${ICONS.pinTag}<span>מגירה אישית</span></div>
          <h2 class="ds-focused-name">${esc(labelText)}</h2>
        </div>

        <div style="display:flex;flex-direction:column;align-items:center;gap:14px;width:100%;">
          <p class="ds-pin-prompt">הקוד האישי שלך (4 ספרות)</p>
          <div class="ds-pin-slots" dir="ltr" role="group" aria-label="קוד אישי בן 4 ספרות">
            ${[0, 1, 2, 3].map(idx => `
              <input
                type="password"
                id="dsPinSlot${idx}"
                class="ds-pin-slot tabular${state.pinError ? ' is-error' : ''}"
                data-pin-slot="${idx}"
                dir="ltr"
                inputmode="numeric"
                pattern="[0-9]*"
                maxlength="1"
                autocomplete="off"
                value="${esc(state.pinDigits[idx] || '')}"
                ${state.unlocking ? 'disabled' : ''}
                aria-label="ספרה ${idx + 1} מתוך 4"
              >
            `).join('')}
          </div>
          <p class="ds-pin-help">שכחת את הקוד? המורה רואה אותו אצלו</p>
          <div id="dsPinFeedback" class="ds-pin-feedback" role="alert" aria-live="assertive">${esc(state.pinError)}</div>
        </div>

        <div class="ds-drawer-pull-wrap" aria-hidden="true">
          <div class="ds-drawer-pull" style="width:116px;height:14px;"></div>
        </div>
      </div>
    </section>`;
  }

  /* ==================== View 4: Inside the Drawer ==================== */
  function renderInsideDrawer(student) {
    const clsInfo = parseClassInfo(student.cls || '', student.grade || '');
    const tagText = clsInfo.hasAnimal ? `${clsInfo.animal} · ${clsInfo.code}` : clsInfo.code;
    const docs = studentAssignments(student.dsKey);
    const now = Date.now();

    const openDocs = docs.filter(a => a.status !== 'locked');
    const freshOpen = openDocs.filter(a => {
      const ts = Number(a.createdAt) || 0;
      return ts > 0 && (now - ts) <= FRESH_WINDOW_MS;
    });

    // Top active zone: fresh open assignments (48h); if none fresh, surface up to 3 open assignments so active work stays on top
    const activeTop = freshOpen.length ? freshOpen : openDocs.slice(0, 3);
    const activeIds = new Set(activeTop.map(a => a.id));
    const quietBottom = docs.filter(a => !activeIds.has(a.id));

    let bodyHtml = '';
    if (!docs.length) {
      bodyHtml = `<div class="ds-empty-drawer">
        <div class="ds-empty-drawer-icon">${ICONS.drawerOpen}</div>
        <h2 class="ds-empty-drawer-title">המגירה ריקה להיום</h2>
        <p class="ds-empty-drawer-sub">כשמורה יניח דף חדש במגירה שלך, הוא יופיע כאן אוטומטית.</p>
      </div>`;
    } else {
      const topZoneHtml = activeTop.length ? `
        <section aria-label="דפים פתוחים">
          <div class="ds-active-sheets">
            ${activeTop.map(a => {
              const copy = a.copies[student.dsKey];
              const subjIdx = subjectColorIndex(a.subject);
              return `<a class="ds-active-sheet" href="${esc(copy.docUrl)}" target="_blank" rel="noopener noreferrer">
                <div class="ds-sheet-info">
                  <div class="ds-sheet-kicker">
                    <span class="ds-subject-tab ds-subj-${subjIdx}">${esc(a.subject || 'מטלה')}</span>
                  </div>
                  <h3 class="ds-sheet-title">${esc(a.title || 'דף עבודה')}</h3>
                  <div class="ds-sheet-meta">
                    ${a.teacherName ? `<span>${esc(a.teacherName)}</span><span>·</span>` : ''}
                    <span class="tabular">${esc(Core.formatDateDDMMYY(a.createdAt))}</span>
                  </div>
                </div>
                <span class="ds-sheet-open-icon" aria-hidden="true">↗</span>
              </a>`;
            }).join('')}
          </div>
        </section>` : '';

      const bottomZoneHtml = quietBottom.length ? `
        <section aria-labelledby="dsHeadingEarlier">
          <div class="ds-section-head">
            <h2 id="dsHeadingEarlier" class="ds-section-title">עמוק יותר במגירה</h2>
            <span class="ds-section-count tabular">${quietBottom.length} ${quietBottom.length === 1 ? 'דף' : 'דפים'}</span>
          </div>
          <div class="ds-quiet-list">
            ${quietBottom.map(a => {
              const copy = a.copies[student.dsKey];
              const isLocked = a.status === 'locked';
              const subjIdx = subjectColorIndex(a.subject);
              return `<a class="ds-quiet-row${isLocked ? ' is-locked' : ''}" href="${esc(copy.docUrl)}" target="_blank" rel="noopener noreferrer">
                <div class="ds-quiet-main">
                  <span class="ds-subject-tab ds-subj-${subjIdx}">${esc(a.subject || 'מטלה')}</span>
                  <div style="min-width:0;">
                    <h3 class="ds-quiet-title">${esc(a.title || 'דף עבודה')}</h3>
                    <div class="ds-quiet-meta">
                      ${a.teacherName ? `${esc(a.teacherName)} · ` : ''}<span class="tabular">${esc(Core.formatDateDDMMYY(a.createdAt))}</span>
                    </div>
                  </div>
                </div>
                ${isLocked
                  ? `<span class="ds-stamp" aria-label="נחתם לצפייה בלבד">נחתם · לצפייה בלבד</span>`
                  : `<span class="ds-sheet-open-icon ds-sheet-open-icon-sm" aria-hidden="true">↗</span>`
                }
              </a>`;
            }).join('')}
          </div>
        </section>` : '';

      bodyHtml = topZoneHtml + bottomZoneHtml;
    }

    const mobileApp = getMobileDocsAppLink();
    const mobileHintHtml = mobileApp
      ? `<p class="ds-mobile-docs-hint">עובדים מהטלפון? כדי לכתוב בדף צריך את אפליקציית <a href="${esc(mobileApp.url)}" target="_blank" rel="noopener noreferrer">Google Docs</a></p>`
      : '';

    return `<div class="ds-drawer-interior" style="--grade-accent:${clsInfo.accent}">
      <header class="ds-interior-header">
        <div class="ds-interior-identity">
          <div class="ds-interior-bar" aria-hidden="true"></div>
          <div class="ds-interior-name-row">
            <h1 class="ds-interior-name">${esc(Core.studentDisplayName(student))}</h1>
            ${tagText ? `<span class="ds-animal-tag tabular">${esc(tagText)}</span>` : ''}
          </div>
        </div>
      </header>
      ${bodyHtml}
      ${mobileHintHtml}
    </div>`;
  }

  /* ==================== Master Render ==================== */
  function focusPinSlot(index) {
    const el = $(`dsPinSlot${index}`);
    if (el && !el.disabled) {
      el.focus();
      try { el.select(); } catch {}
    }
  }

  function render({ focusSlot = -1 } = {}) {
    const main = $('dsStudentMain');
    if (!main) return;

    const shelves = buildGradeShelves();
    const activeShelf = ensureActiveGrade(shelves);
    renderHeaderAndFooter(shelves, activeShelf);

    if (state.loading) {
      main.innerHTML = `<div class="ds-empty-card">טוען את קיר המגירות...</div>`;
      return;
    }

    if (state.error) {
      main.innerHTML = `<div class="ds-empty-card"><div class="ds-alert ds-alert-err">${esc(state.error)}</div></div>`;
      return;
    }

    const view = currentView();
    if (view === 'inside') {
      main.innerHTML = renderInsideDrawer(activeStudent());
      return;
    }
    if (view === 'pin') {
      main.innerHTML = renderFocusedPinDrawer();
      if (focusSlot >= 0) focusPinSlot(focusSlot);
      return;
    }
    if (view === 'names') {
      main.innerHTML = renderNamePicker();
      return;
    }
    main.innerHTML = renderDrawerWall(shelves, activeShelf);
  }

  /* ==================== PIN Validation & Auto-Unlock ==================== */
  function attemptAutoUnlock() {
    if (state.unlocking) return;
    const dsKey = state.selectedKey;
    const student = state.roster?.students?.[dsKey];
    if (!student) return;

    const entered = state.pinDigits.join('');
    if (entered.length < 4) return;

    if (entered === String(student.pin || '')) {
      state.pinError = '';
      state.pinShaking = false;
      state.unlocking = true;
      const drawerEl = $('dsFocusedDrawer');
      if (drawerEl) drawerEl.classList.add('is-unlocking');
      for (let i = 0; i < 4; i++) {
        const slot = $(`dsPinSlot${i}`);
        if (slot) slot.disabled = true;
      }
      clearTimeout(unlockTimer);
      unlockTimer = setTimeout(() => {
        state.unlocking = false;
        state.activeKey = dsKey;
        state.pinDigits = ['', '', '', ''];
        state.pinError = '';
        saveSessionKey(dsKey);
        render();
      }, 260);
    } else {
      state.pinError = 'הקוד לא תואם — אפשר לשאול את המורה';
      state.pinDigits = ['', '', '', ''];
      state.pinShaking = true;
      render({ focusSlot: 0 });
      clearTimeout(shakeTimer);
      shakeTimer = setTimeout(() => {
        state.pinShaking = false;
        const drawerEl = $('dsFocusedDrawer');
        if (drawerEl) drawerEl.classList.remove('is-shaking');
      }, 380);
    }
  }

  function applyPastedPin(rawText) {
    const digits = String(rawText || '').replace(/\D/g, '').slice(0, 4);
    if (!digits) return;
    state.pinError = '';
    const fb = $('dsPinFeedback');
    if (fb) fb.textContent = '';
    for (let i = 0; i < 4; i++) {
      state.pinDigits[i] = digits[i] || '';
      const slot = $(`dsPinSlot${i}`);
      if (slot) {
        slot.value = state.pinDigits[i];
        slot.classList.remove('is-error');
      }
    }
    if (digits.length === 4) {
      attemptAutoUnlock();
    } else {
      focusPinSlot(digits.length);
    }
  }

  /* ==================== Event Delegation ==================== */
  function bindEvents() {
    document.addEventListener('click', e => {
      const btn = e.target.closest && e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;

      if (act === 'pickGrade') {
        const g = btn.dataset.grade || '';
        if (g && g !== state.selectedGrade) {
          state.selectedGrade = g;
          render();
        }
      } else if (act === 'pickClass') {
        state.selectedClass = btn.dataset.cls || '';
        state.nameQuery = '';
        state.selectedKey = '';
        state.pinDigits = ['', '', '', ''];
        state.pinError = '';
        render();
      } else if (act === 'pickStudent') {
        state.selectedKey = btn.dataset.key || '';
        state.pinDigits = ['', '', '', ''];
        state.pinError = '';
        state.pinShaking = false;
        state.unlocking = false;
        render({ focusSlot: 0 });
      } else if (act === 'backToWall') {
        state.selectedClass = '';
        state.selectedKey = '';
        state.nameQuery = '';
        state.pinDigits = ['', '', '', ''];
        state.pinError = '';
        render();
      } else if (act === 'backToNames') {
        state.selectedKey = '';
        state.pinDigits = ['', '', '', ''];
        state.pinError = '';
        render();
      }
    });

    document.addEventListener('input', e => {
      const target = e.target;
      if (!target) return;

      if (target.id === 'dsNameFilter') {
        state.nameQuery = target.value;
        const wrap = $('dsNameGridWrap');
        if (wrap) wrap.innerHTML = renderNameGridInner(studentsInClass(state.selectedClass));
        return;
      }

      if (target.dataset && target.dataset.pinSlot !== undefined) {
        const idx = Number(target.dataset.pinSlot);
        const rawDigits = target.value.replace(/\D/g, '');
        if (rawDigits.length > 1) {
          applyPastedPin(rawDigits);
          return;
        }
        const digit = rawDigits.slice(-1);
        target.value = digit;
        state.pinDigits[idx] = digit;
        if (state.pinError) {
          state.pinError = '';
          const fb = $('dsPinFeedback');
          if (fb) fb.textContent = '';
          for (let i = 0; i < 4; i++) {
            const s = $(`dsPinSlot${i}`);
            if (s) s.classList.remove('is-error');
          }
        }
        if (digit) {
          if (idx < 3) {
            focusPinSlot(idx + 1);
          } else if (state.pinDigits.every(d => d.length === 1)) {
            attemptAutoUnlock();
          }
        }
      }
    });

    document.addEventListener('keydown', e => {
      const target = e.target;
      if (!target) return;

      if (target.id === 'dsNameFilter' && e.key === 'Enter') {
        const students = studentsInClass(state.selectedClass);
        const normQ = Core.normalizeSearchText(state.nameQuery);
        const tokens = normQ ? normQ.split(' ').filter(Boolean) : [];
        const matches = !tokens.length
          ? students
          : students.filter(s => tokens.every(t => Core.normalizeSearchText(Core.studentDisplayName(s)).includes(t)));
        if (matches.length === 1) {
          e.preventDefault();
          state.selectedKey = matches[0].dsKey;
          state.pinDigits = ['', '', '', ''];
          state.pinError = '';
          render({ focusSlot: 0 });
        }
        return;
      }

      if (target.dataset && target.dataset.pinSlot !== undefined) {
        const idx = Number(target.dataset.pinSlot);
        if (e.key === 'Backspace') {
          e.preventDefault();
          if (state.pinDigits[idx]) {
            state.pinDigits[idx] = '';
            target.value = '';
          } else if (idx > 0) {
            state.pinDigits[idx - 1] = '';
            const prev = $(`dsPinSlot${idx - 1}`);
            if (prev) prev.value = '';
            focusPinSlot(idx - 1);
          }
        } else if (e.key === 'ArrowLeft' && idx > 0) {
          e.preventDefault();
          focusPinSlot(idx - 1);
        } else if (e.key === 'ArrowRight' && idx < 3) {
          e.preventDefault();
          focusPinSlot(idx + 1);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          state.selectedKey = '';
          state.pinDigits = ['', '', '', ''];
          state.pinError = '';
          render();
        }
      }
    });

    document.addEventListener('paste', e => {
      const target = e.target;
      if (target && target.dataset && target.dataset.pinSlot !== undefined) {
        const text = (e.clipboardData || root.clipboardData)?.getData('text') || '';
        if (text) {
          e.preventDefault();
          applyPastedPin(text);
        }
      }
    });
  }

  /* ==================== Firebase Bootstrap ==================== */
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
        // Avoid interrupting PIN typing if student is mid-entry
        const isTypingPin = currentView() === 'pin' && document.activeElement?.dataset?.pinSlot !== undefined;
        if (!isTypingPin) render();
      }, () => {
        state.loading = false;
        state.error = 'לא הצלחנו לטעון את רשימת הדפים. נסו לרענן את הדף.';
        render();
      });
    } catch {
      state.loading = false;
      state.error = 'לא הצלחנו להתחבר כרגע. נסו לרענן את הדף.';
      render();
    }
  }

  const api = { getMobileDocsAppLink };
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DocShareStudent = api;
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
      bindEvents();
      render();
      initFirebase();
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
