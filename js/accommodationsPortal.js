(function () {
  'use strict';

  const Engine = window.AccommodationsEngine;
  const SNAPSHOT_COLLECTION = 'accommodationsPortal';
  const SNAPSHOT_DOC = 'index';

  // תשתית רדומה לקוד 4 ספרות (עבור QR בכיתות בעתיד). כבויה כברירת מחדל.
  const PinGate = {
    enabled: false,
    expectedPin: '', // להגדרה עתידית בלבד (למשל '1234')
    storageKey: 'sd.accom.pin.ok',
    isUnlocked() {
      if (!this.enabled || !/^\d{4}$/.test(this.expectedPin)) return true;
      try { return sessionStorage.getItem(this.storageKey) === this.expectedPin; } catch { return false; }
    },
    mount(onUnlock) {
      if (this.isUnlocked()) return false;
      const overlay = document.createElement('div');
      overlay.className = 'ac-pin-overlay';
      overlay.innerHTML = `<div class="ac-pin-card" role="dialog" aria-modal="true" aria-labelledby="pinTitle">
        <h2 id="pinTitle" style="margin:0 0 6px;color:#355747;font-size:1.2rem;">קוד גישה</h2>
        <p style="margin:0;color:#52635A;font-size:0.88rem;">יש להזין קוד בן 4 ספרות לצפייה בהתאמות</p>
        <input id="pinInput" class="ac-pin-input" type="password" inputmode="numeric" maxlength="4" autocomplete="off" aria-label="קוד גישה בן 4 ספרות">
        <p id="pinError" style="color:#b42318;font-size:0.82rem;min-height:1.2em;margin:0 0 10px;"></p>
        <button id="pinSubmit" type="button" class="ac-btn ac-btn-primary" style="width:100%;">כניסה</button>
      </div>`;
      document.body.appendChild(overlay);
      const input = overlay.querySelector('#pinInput');
      const err = overlay.querySelector('#pinError');
      const check = () => {
        if (input.value === this.expectedPin) {
          try { sessionStorage.setItem(this.storageKey, this.expectedPin); } catch {}
          overlay.remove();
          onUnlock();
        } else {
          err.textContent = 'קוד שגוי, נסו שוב';
          input.value = '';
          input.focus();
        }
      };
      overlay.querySelector('#pinSubmit').addEventListener('click', check);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') check(); });
      input.focus();
      return true;
    }
  };
  window.AccommodationsPinGate = PinGate;

  const esc = v => String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const $ = id => document.getElementById(id);

  const state = {
    tab: 'search', // 'search' | 'group' | 'report'
    snapshot: null,
    loading: true,
    error: '',
    // Tab 1: search
    searchQuery: '',
    searchGrade: 'all',
    selectedStudentId: '',
    // Tab 2: by group / class
    grpGrade: 'all',
    grpMode: 'study', // 'study' | 'homeroom'
    grpSubject: 'all',
    grpId: 'all',
    grpHomeroom: 'all',
    grpShowAll: false,
    // Tab 3: report
    repGrade: 'all',
    repSubject: 'all',
    repCategories: [], // empty = all
    repHomeroom: 'all',
    repMode: 'study' // 'study' | 'type'
  };

  let toastTimer = null;
  function toast(msg) {
    const el = $('acToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2200);
  }

  function formatDate(ts) {
    if (!ts || !Number.isFinite(Number(ts))) return 'לא ידוע';
    return new Date(Number(ts)).toLocaleString('he-IL', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function updateHeaderBadge() {
    const badge = $('acUpdatedBadge');
    if (!badge) return;
    if (state.loading) {
      badge.textContent = 'טוען נתונים...';
      badge.classList.add('is-loading');
      return;
    }
    badge.classList.remove('is-loading');
    if (state.error) {
      badge.textContent = 'לא מחובר';
      return;
    }
    if (state.snapshot?.updatedAt) {
      badge.textContent = `עודכן: ${formatDate(state.snapshot.updatedAt)}`;
    } else {
      badge.textContent = 'ממתין לעדכון';
    }
  }

  function availableGrades() {
    const grades = new Set();
    for (const s of state.snapshot?.students || []) {
      if (s.grade) grades.add(Engine.normGrade(s.grade));
    }
    return [...grades].sort((a, b) => Engine.gradeOrd(a) - Engine.gradeOrd(b));
  }

  function availableHomerooms(grade = 'all') {
    const gFilter = grade !== 'all' ? Engine.normGrade(grade) : '';
    const map = new Map();
    for (const s of state.snapshot?.students || []) {
      if (s.unmatched || !s.homeroomLabel) continue;
      if (gFilter && Engine.normGrade(s.grade) !== gFilter) continue;
      const key = s.homeroom || s.homeroomLabel;
      if (!map.has(key)) map.set(key, s.homeroomLabel);
    }
    return [...map.entries()].sort((a, b) => Engine.naturalSort(a[1], b[1]));
  }

  function availableSubjects(grade = 'all') {
    const gFilter = grade !== 'all' ? Engine.normGrade(grade) : '';
    const set = new Set();
    for (const g of state.snapshot?.groups || []) {
      if (gFilter && Engine.normGrade(g.grade) !== gFilter) continue;
      if (g.subject) set.add(g.subject);
    }
    return [...set].sort(Engine.naturalSort);
  }

  function availableGroups({ grade = 'all', subject = 'all' } = {}) {
    const gFilter = grade !== 'all' ? Engine.normGrade(grade) : '';
    const sFilter = subject !== 'all' ? Engine.norm(subject) : '';
    return (state.snapshot?.groups || []).filter(g => {
      if (gFilter && Engine.normGrade(g.grade) !== gFilter) return false;
      if (sFilter && Engine.norm(g.subject) !== sFilter) return false;
      return true;
    });
  }

  function allCategoriesInSnapshot() {
    const set = new Set();
    for (const s of state.snapshot?.students || []) {
      for (const a of s.accommodations || []) {
        if (a.category) set.add(a.category);
      }
    }
    return [...set].sort((a, b) => {
      const ia = Engine.CATEGORIES.indexOf(a);
      const ib = Engine.CATEGORIES.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return Engine.naturalSort(a, b);
    });
  }

  function selectOptions(items, selected) {
    return items.map(([value, label]) =>
      `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`
    ).join('');
  }

  function copyText(text) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => toast('הועתק ללוח'))
        .catch(() => fallbackCopy(text));
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('הועתק ללוח');
    } catch {
      toast('לא ניתן להעתיק אוטומטית');
    }
    ta.remove();
  }

  function studentById(id) {
    return (state.snapshot?.students || []).find(s => s.id === id) || null;
  }

  function setPrintHeader(title, subtitle) {
    const el = $('acPrintHeader');
    if (!el) return;
    el.innerHTML = `<h1>${esc(title)}</h1><p>${esc(subtitle)}</p>`;
  }

  function renderProfileCard(student) {
    if (!student) return '';
    const gradeText = student.grade ? `שכבה ${Engine.gradeLabel(student.grade)}` : '';
    const classText = student.homeroomLabel && student.homeroomLabel !== 'לא שויך'
      ? `כיתה ${student.homeroomLabel}`
      : (student.unmatched ? 'לא שויך למצבת המשו״ב' : '');
    const meta = [gradeText, classText].filter(Boolean).join(' · ');
    const accs = Array.isArray(student.accommodations) ? student.accommodations : [];

    return `<section class="ac-profile-card" aria-label="כרטיס התאמות חניך">
      <div class="ac-profile-head">
        <div>
          <h2 class="ac-profile-name">${esc(student.name)}</h2>
          <p class="ac-profile-meta">${esc(meta || 'חניך/ה')}${accs.length ? ` · <span class="tabular">${accs.length}</span> התאמות מאושרות` : ''}</p>
        </div>
        <div class="ac-profile-actions ac-no-print">
          <button type="button" class="ac-btn ac-btn-sm" data-act="copyStudent" data-id="${esc(student.id)}">העתק</button>
          <button type="button" class="ac-btn ac-btn-sm ac-btn-primary" data-act="printStudent" data-id="${esc(student.id)}">הדפס כרטיס</button>
        </div>
      </div>
      ${accs.length ? `
        <ul class="ac-acc-list">
          ${accs.map(a => `
            <li class="ac-acc-item">
              <div class="ac-acc-title">${esc(a.type || a.category)}</div>
              <div class="ac-acc-subjects">
                ${(a.subjects || []).map(subj => `<span class="ac-subj-pill">${esc(subj)}</span>`).join('')}
              </div>
              ${a.source ? `<div class="ac-acc-source">מקור: ${esc(a.source)}</div>` : ''}
            </li>
          `).join('')}
        </ul>
      ` : `
        <div class="ac-calm-empty">
          <strong>לא רשומות התאמות מאושרות לחניך/ה</strong>
          <span>נכון לעדכון האחרון מגיליון ההתאמות.</span>
        </div>
      `}
      ${student.noGroup ? `<p class="ac-note-hint">לתשומת לב: החניך/ה טרם שויכו לקבוצת לימוד פעילה במשו״ב.</p>` : ''}
    </section>`;
  }

  function renderSearchTab(host) {
    const grades = availableGrades();
    const matches = state.searchQuery.trim()
      ? Engine.searchStudents(state.snapshot, state.searchQuery, state.searchGrade)
      : [];

    // אם יש התאמה אחת בלבד — נבחר אותה אוטומטית כדי לעבור את "מבחן 2 השניות"
    let activeStudent = studentById(state.selectedStudentId);
    if (matches.length === 1) activeStudent = matches[0];

    setPrintHeader(
      activeStudent ? `כרטיס התאמות · ${activeStudent.name}` : 'התאמות לבחינות · תיכון אתגרי העתיד',
      activeStudent
        ? [activeStudent.grade ? `שכבה ${Engine.gradeLabel(activeStudent.grade)}` : '', activeStudent.homeroomLabel, `עודכן: ${formatDate(state.snapshot?.updatedAt)}`].filter(Boolean).join(' · ')
        : `עודכן: ${formatDate(state.snapshot?.updatedAt)}`
    );

    const focused = host.contains(document.activeElement) && document.activeElement.id === 'acSearchInput'
      ? [document.activeElement.selectionStart, document.activeElement.selectionEnd]
      : null;

    host.innerHTML = `
      <div class="ac-search-sticky">
        <div class="ac-search-bar">
          <div class="ac-search-input-wrap">
            <input id="acSearchInput" class="ac-search-input" type="search" value="${esc(state.searchQuery)}"
              placeholder="הקלד שם פרטי, משפחה או ת.ז..." autocomplete="off" aria-label="חיפוש חניך לפי שם או ת.ז">
            <button type="button" class="ac-search-clear" data-act="clearSearch" aria-label="ניקוי חיפוש"${state.searchQuery ? '' : ' hidden'}>×</button>
          </div>
          <select id="acSearchGrade" class="ac-select ac-search-grade" aria-label="סינון לפי שכבה">
            ${selectOptions([['all', 'כל השכבות'], ...grades.map(g => [g, `שכבה ${Engine.gradeLabel(g)}`])], state.searchGrade)}
          </select>
        </div>
      </div>

      ${!state.searchQuery.trim() && !activeStudent ? `
        <div class="ac-state-card">
          <strong>חיפוש מהיר לפני שיעור או מבחן</strong>
          <span>התחילו להקליד שם פרטי, שם משפחה (בכל סדר) או מספר תעודת זהות.</span>
        </div>
      ` : ''}

      ${state.searchQuery.trim() && matches.length === 0 ? `
        <div class="ac-state-card">
          <strong>לא נמצאו חניכים התואמים לחיפוש</strong>
          <span>נסו לבדוק את האיות או לבחור "כל השכבות".</span>
        </div>
      ` : ''}

      ${matches.length > 1 ? `
        <div class="ac-results-list" role="list" aria-label="תוצאות חיפוש">
          ${matches.slice(0, 30).map(s => {
            const count = s.accommodations?.length || 0;
            const meta = [s.grade ? `שכבה ${Engine.gradeLabel(s.grade)}` : '', s.homeroomLabel].filter(Boolean).join(' · ');
            return `<button type="button" class="ac-result-item${activeStudent && activeStudent.id === s.id ? ' is-selected' : ''}" data-act="pickStudent" data-id="${esc(s.id)}">
              <span class="ac-result-main">
                <span class="ac-result-name">${esc(s.name)}</span>
                <span class="ac-result-meta">${esc(meta || 'חניך/ה')}</span>
              </span>
              <span class="ac-count-pill ${count ? 'has-accom' : 'no-accom'}">${count ? `${count} התאמות` : 'ללא התאמות'}</span>
            </button>`;
          }).join('')}
        </div>
      ` : ''}

      ${activeStudent ? renderProfileCard(activeStudent) : ''}
    `;

    if (focused && $('acSearchInput')) {
      const inp = $('acSearchInput');
      inp.focus({ preventScroll: true });
      inp.setSelectionRange(focused[0], focused[1]);
    }
  }

  function renderGroupTab(host) {
    const grades = availableGrades();
    const subjects = availableSubjects(state.grpGrade);
    const homerooms = availableHomerooms(state.grpGrade);
    const groups = availableGroups({ grade: state.grpGrade, subject: state.grpSubject });

    // Validate selections when parent filter changes
    if (state.grpSubject !== 'all' && !subjects.includes(state.grpSubject)) {
      state.grpSubject = 'all';
    }
    if (state.grpMode === 'study') {
      if (state.grpId !== 'all' && !groups.some(g => g.id === state.grpId)) state.grpId = 'all';
    } else {
      if (state.grpHomeroom !== 'all' && !homerooms.some(([k]) => k === state.grpHomeroom)) state.grpHomeroom = 'all';
    }

    const filterArgs = {
      grade: state.grpGrade,
      subject: state.grpMode === 'study' ? state.grpSubject : 'all',
      groupId: state.grpMode === 'study' ? state.grpId : 'all',
      homeroom: state.grpMode === 'homeroom' ? state.grpHomeroom : 'all',
      groupMode: state.grpMode,
      showAllAccommodations: state.grpShowAll
    };

    const grouped = Engine.groupByStudyGroup(state.snapshot, filterArgs);
    const selectedLabel = state.grpMode === 'study'
      ? (state.grpId !== 'all' ? (groups.find(g => g.id === state.grpId)?.label || 'קבוצת לימוד') : (state.grpSubject !== 'all' ? state.grpSubject : 'כל הקבוצות'))
      : (state.grpHomeroom !== 'all' ? (homerooms.find(([k]) => k === state.grpHomeroom)?.[1] || state.grpHomeroom) : 'כל כיתות האם');

    setPrintHeader(
      `התאמות · ${selectedLabel}`,
      `תיכון אתגרי העתיד · ${state.grpGrade === 'all' ? 'כל השכבות' : `שכבה ${Engine.gradeLabel(state.grpGrade)}`} · סה״כ ${grouped.totalStudents} חניכים · עודכן: ${formatDate(state.snapshot?.updatedAt)}`
    );

    host.innerHTML = `
      <div class="ac-card ac-no-print">
        <div class="ac-filters-grid">
          <label class="ac-field">
            <span class="ac-field-label">שכבה</span>
            <select id="grpGrade" class="ac-select">
              ${selectOptions([['all', 'כל השכבות'], ...grades.map(g => [g, `שכבה ${Engine.gradeLabel(g)}`])], state.grpGrade)}
            </select>
          </label>
          <div class="ac-field">
            <span class="ac-field-label">סוג שיוך</span>
            <div class="ac-seg" role="group" aria-label="סוג שיוך">
              <button type="button" class="ac-seg-btn${state.grpMode === 'study' ? ' is-active' : ''}" data-act="grpMode" data-val="study">קבוצת לימוד</button>
              <button type="button" class="ac-seg-btn${state.grpMode === 'homeroom' ? ' is-active' : ''}" data-act="grpMode" data-val="homeroom">כיתת אם</button>
            </div>
          </div>
          ${state.grpMode === 'study' ? `
            <label class="ac-field">
              <span class="ac-field-label">מקצוע</span>
              <select id="grpSubject" class="ac-select">
                ${selectOptions([['all', 'כל המקצועות'], ...subjects.map(s => [s, s])], state.grpSubject)}
              </select>
            </label>
            <label class="ac-field">
              <span class="ac-field-label">מורה / קבוצה</span>
              <select id="grpId" class="ac-select">
                ${selectOptions([['all', 'כל הקבוצות'], ...groups.map(g => [g.id, g.label])], state.grpId)}
              </select>
            </label>
          ` : `
            <label class="ac-field">
              <span class="ac-field-label">כיתת אם</span>
              <select id="grpHomeroom" class="ac-select">
                ${selectOptions([['all', 'כל הכיתות'], ...homerooms], state.grpHomeroom)}
              </select>
            </label>
          `}
        </div>
        <div class="ac-toolbar-row">
          <label class="ac-check">
            <input type="checkbox" id="grpShowAll"${state.grpShowAll ? ' checked' : ''}>
            <span>הצג את כל ההתאמות של החניך</span>
          </label>
          <div class="ac-actions-group">
            <button type="button" class="ac-btn ac-btn-sm" data-act="copyGroup">העתק רשימה</button>
            <button type="button" class="ac-btn ac-btn-sm ac-btn-primary" data-act="printView">הדפסה</button>
          </div>
        </div>
      </div>

      <div class="ac-summary-bar ac-no-print">
        <span class="ac-summary-total">סה״כ חניכים עם התאמות: ${grouped.totalStudents}</span>
      </div>

      ${grouped.groups.length === 0 ? `
        <div class="ac-state-card">
          <strong>אין חניכים עם התאמות בסינון שנבחר</strong>
          <span>נסו לבחור מקצוע אחר או לסמן "הצג את כל ההתאמות של החניך".</span>
        </div>
      ` : grouped.groups.map(renderGroupCard).join('')}
    `;
  }

  function renderReportTab(host) {
    const grades = availableGrades();
    const subjects = availableSubjects(state.repGrade);
    const homerooms = availableHomerooms(state.repGrade);
    const categories = allCategoriesInSnapshot();
    const subjectOptions = [
      ['all', 'כל המקצועות'],
      ...Engine.CLUSTERS.map(c => [c, `אשכול: ${c}`]),
      ...subjects.map(s => [s, s])
    ];

    const baseFilters = {
      grade: state.repGrade,
      subject: state.repSubject,
      homeroom: state.repHomeroom
    };
    // Category counts BEFORE category filter so quick-pills always show real counts
    const preFilterByType = Engine.groupByType(state.snapshot, baseFilters);

    const activeFilters = {
      ...baseFilters,
      categories: state.repCategories.length ? state.repCategories : null
    };

    const byType = Engine.groupByType(state.snapshot, activeFilters);
    const byStudy = Engine.groupByStudyGroup(state.snapshot, activeFilters);
    const totalStudents = state.repMode === 'type' ? byType.totalStudents : byStudy.totalStudents;

    const subjectLabel = state.repSubject === 'all' ? 'כל המקצועות' : state.repSubject;
    const gradeLabel = state.repGrade === 'all' ? 'כל השכבות' : `שכבה ${Engine.gradeLabel(state.repGrade)}`;
    const modeLabel = state.repMode === 'type' ? 'פילוח לפי סוג התאמה' : 'פילוח לפי קבוצות לימוד';

    setPrintHeader(
      `דו״ח התאמות לבחינות · תיכון אתגרי העתיד`,
      `${gradeLabel} · ${subjectLabel} · ${modeLabel} · סה״כ ${totalStudents} חניכים · עודכן: ${formatDate(state.snapshot?.updatedAt)}`
    );

    const catBtnLabel = state.repCategories.length === 0
      ? 'כל סוגי ההתאמות'
      : state.repCategories.length === 1
        ? state.repCategories[0]
        : `${state.repCategories.length} סוגים נבחרו`;

    host.innerHTML = `
      <div class="ac-card ac-no-print">
        <div class="ac-filters-grid">
          <label class="ac-field">
            <span class="ac-field-label">שכבה</span>
            <select id="repGrade" class="ac-select">
              ${selectOptions([['all', 'כל השכבות'], ...grades.map(g => [g, `שכבה ${Engine.gradeLabel(g)}`])], state.repGrade)}
            </select>
          </label>
          <label class="ac-field">
            <span class="ac-field-label">מקצוע</span>
            <select id="repSubject" class="ac-select">
              ${selectOptions(subjectOptions, state.repSubject)}
            </select>
          </label>
          <div class="ac-field">
            <span class="ac-field-label">סוג התאמה</span>
            <details class="ac-multi-cat" id="repCatDetails">
              <summary>${esc(catBtnLabel)} <span aria-hidden="true">▾</span></summary>
              <div class="ac-multi-pop">
                <label>
                  <input type="checkbox" data-act="repCatAll"${state.repCategories.length === 0 ? ' checked' : ''}>
                  <strong>הכל</strong>
                </label>
                ${categories.map(cat => `
                  <label>
                    <input type="checkbox" data-act="repCatToggle" value="${esc(cat)}"${state.repCategories.includes(cat) ? ' checked' : ''}>
                    <span>${esc(cat)}</span>
                  </label>
                `).join('')}
              </div>
            </details>
          </div>
          <label class="ac-field">
            <span class="ac-field-label">כיתת אם (אופציונלי)</span>
            <select id="repHomeroom" class="ac-select">
              ${selectOptions([['all', 'כל הכיתות'], ...homerooms], state.repHomeroom)}
            </select>
          </label>
        </div>
        <div class="ac-toolbar-row">
          <div class="ac-seg" style="max-width:340px;" role="group" aria-label="מצב תצוגת דו״ח">
            <button type="button" class="ac-seg-btn${state.repMode === 'study' ? ' is-active' : ''}" data-act="repMode" data-val="study">לפי קבוצות לימוד</button>
            <button type="button" class="ac-seg-btn${state.repMode === 'type' ? ' is-active' : ''}" data-act="repMode" data-val="type">לפי סוג התאמה</button>
          </div>
          <div class="ac-actions-group">
            <button type="button" class="ac-btn ac-btn-sm" data-act="copyReport">העתק רשימה</button>
            <button type="button" class="ac-btn ac-btn-sm ac-btn-primary" data-act="printView">הדפסה / שמירה ל-PDF</button>
          </div>
        </div>
      </div>

      <div class="ac-summary-bar ac-no-print">
        <span class="ac-summary-total">סה״כ חניכים עם התאמות בסינון: ${totalStudents}</span>
        ${preFilterByType.groups.slice(0, 8).map(g => `
          <button type="button" class="ac-filter-pill${state.repCategories.includes(g.category) ? ' is-active' : ''}"
            data-act="quickCatPill" data-val="${esc(g.category)}">
            ${esc(g.category)} (${g.students.length})
          </button>
        `).join('')}
        ${state.repCategories.length ? `<button type="button" class="ac-filter-pill" data-act="clearRepCats">נקה סינון סוג</button>` : ''}
      </div>

      ${totalStudents === 0 ? `
        <div class="ac-state-card">
          <strong>אין התאמות להצגה בסינון הנוכחי</strong>
          <span>נסו להרחיב את השכבה, המקצוע או סוגי ההתאמה.</span>
        </div>
      ` : state.repMode === 'type'
        ? byType.groups.map(renderTypeCard).join('')
        : byStudy.groups.map(renderGroupCard).join('')
      }
    `;
  }

  function renderGroupCard(grp) {
    return `<article class="ac-group-card${grp.unmatched ? ' is-unmatched' : ''}">
      <div class="ac-group-head">
        <div>
          <h3 class="ac-group-title">${esc(grp.label)}</h3>
          ${grp.unmatched ? `<div class="ac-group-sub">חניכים אלה שמורים במערכת אך טרם שויכו לקבוצה מתאימה</div>` : ''}
        </div>
        <span class="ac-count-pill has-accom">${grp.students.length} חניכים</span>
      </div>
      <table class="ac-student-rows">
        <thead>
          <tr>
            <th style="width:28%;">שם חניך/ה</th>
            <th style="width:16%;">כיתה</th>
            <th>התאמות מאושרות</th>
          </tr>
        </thead>
        <tbody>
          ${grp.students.map(({ student, accommodations }) => `
            <tr>
              <td>
                <button type="button" class="ac-name-btn" data-act="openStudent" data-id="${esc(student.id)}">${esc(student.name)}</button>
              </td>
              <td class="tabular">${esc(student.homeroomLabel || '')}</td>
              <td>
                <div class="ac-chip-row">
                  ${accommodations.map(a => `<span class="ac-chip">${esc(a.type || a.category)}</span>`).join('')}
                </div>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </article>`;
  }

  function renderTypeCard(grp) {
    return `<article class="ac-group-card">
      <div class="ac-group-head">
        <h3 class="ac-group-title">${esc(grp.category)}</h3>
        <span class="ac-count-pill has-accom">${grp.students.length} חניכים</span>
      </div>
      <table class="ac-student-rows">
        <thead>
          <tr>
            <th style="width:30%;">שם חניך/ה</th>
            <th style="width:16%;">כיתה</th>
            <th>פירוט ומקצועות</th>
          </tr>
        </thead>
        <tbody>
          ${grp.students.map(({ student, accommodations }) => `
            <tr>
              <td>
                <button type="button" class="ac-name-btn" data-act="openStudent" data-id="${esc(student.id)}">${esc(student.name)}</button>
              </td>
              <td class="tabular">${esc(student.homeroomLabel || '')}</td>
              <td>
                ${accommodations.map(a => {
                  const subjs = (a.subjects || []).join(', ');
                  return `<div style="margin-bottom:3px;"><strong>${esc(a.type)}</strong>${subjs ? ` · <span style="color:#52635A;font-size:0.82rem;">${esc(subjs)}</span>` : ''}</div>`;
                }).join('')}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </article>`;
  }

  function buildStudentPlainText(student) {
    const header = `${student.name}${student.homeroomLabel ? ` (${student.homeroomLabel})` : ''}`;
    if (!student.accommodations?.length) return `${header}\nלא רשומות התאמות מאושרות לחניך/ה.`;
    const lines = student.accommodations.map(a =>
      `- ${a.type || a.category}${a.subjects?.length ? ` (${a.subjects.join(', ')})` : ''}${a.source ? ` [${a.source}]` : ''}`
    );
    return `${header}\n${lines.join('\n')}`;
  }

  function buildGroupPlainText(grouped, title) {
    const lines = [title, `עודכן: ${formatDate(state.snapshot?.updatedAt)}`, ''];
    for (const grp of grouped.groups) {
      lines.push(`■ ${grp.label || grp.category} (${grp.students.length})`);
      for (const { student, accommodations } of grp.students) {
        const list = accommodations.map(a => a.type || a.category).join(', ');
        lines.push(`  • ${student.name}${student.homeroomLabel ? ` (${student.homeroomLabel})` : ''} — ${list}`);
      }
      lines.push('');
    }
    return lines.join('\n').trim();
  }

  function render() {
    updateHeaderBadge();
    document.querySelectorAll('.ac-tab').forEach(btn => {
      btn.setAttribute('aria-selected', String(btn.dataset.tab === state.tab));
    });
    const host = $('acMain');
    if (!host) return;

    if (state.loading) {
      host.innerHTML = `<div class="ac-state-card"><strong>טוען נתוני התאמות...</strong><span>רגע אחד, אנחנו מכינים את הרשימות.</span></div>`;
      return;
    }
    if (state.error) {
      host.innerHTML = `<div class="ac-state-card"><strong>לא ניתן לטעון כרגע את הנתונים</strong><span>${esc(state.error)}</span></div>`;
      return;
    }
    if (!state.snapshot || !Array.isArray(state.snapshot.students) || state.snapshot.students.length === 0) {
      host.innerHTML = `<div class="ac-state-card"><strong>תמצית ההתאמות טרם פורסמה מהדשבורד</strong><span>יש לפתוח את הדשבורד הראשי ולרענן את נתוני המשו״ב או ההתאמות.</span></div>`;
      return;
    }

    if (state.tab === 'search') renderSearchTab(host);
    else if (state.tab === 'group') renderGroupTab(host);
    else renderReportTab(host);
  }

  function bindEvents() {
    document.addEventListener('click', e => {
      const tabBtn = e.target.closest('.ac-tab');
      if (tabBtn) {
        state.tab = tabBtn.dataset.tab;
        render();
        window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }

      const actEl = e.target.closest('[data-act]');
      if (!actEl) {
        const details = $('repCatDetails');
        if (details && details.open && !details.contains(e.target)) details.open = false;
        return;
      }
      const act = actEl.dataset.act;

      if (act === 'clearSearch') {
        state.searchQuery = '';
        state.selectedStudentId = '';
        render();
        $('acSearchInput')?.focus();
      } else if (act === 'pickStudent') {
        state.selectedStudentId = actEl.dataset.id;
        render();
      } else if (act === 'openStudent') {
        state.selectedStudentId = actEl.dataset.id;
        state.searchQuery = studentById(actEl.dataset.id)?.name || '';
        state.tab = 'search';
        render();
        window.scrollTo({ top: 0, behavior: 'auto' });
      } else if (act === 'copyStudent') {
        const s = studentById(actEl.dataset.id);
        if (s) copyText(buildStudentPlainText(s));
      } else if (act === 'printStudent' || act === 'printView') {
        window.print();
      } else if (act === 'grpMode') {
        state.grpMode = actEl.dataset.val;
        render();
      } else if (act === 'repMode') {
        state.repMode = actEl.dataset.val;
        render();
      } else if (act === 'quickCatPill') {
        const val = actEl.dataset.val;
        if (state.repCategories.includes(val)) {
          state.repCategories = state.repCategories.filter(c => c !== val);
        } else {
          state.repCategories = [...state.repCategories, val];
        }
        render();
      } else if (act === 'clearRepCats') {
        state.repCategories = [];
        render();
      } else if (act === 'copyGroup') {
        const grouped = Engine.groupByStudyGroup(state.snapshot, {
          grade: state.grpGrade,
          subject: state.grpMode === 'study' ? state.grpSubject : 'all',
          groupId: state.grpMode === 'study' ? state.grpId : 'all',
          homeroom: state.grpMode === 'homeroom' ? state.grpHomeroom : 'all',
          groupMode: state.grpMode,
          showAllAccommodations: state.grpShowAll
        });
        copyText(buildGroupPlainText(grouped, 'התאמות לפי קבוצה / כיתה'));
      } else if (act === 'copyReport') {
        const filters = {
          grade: state.repGrade,
          subject: state.repSubject,
          homeroom: state.repHomeroom,
          categories: state.repCategories.length ? state.repCategories : null
        };
        const grouped = state.repMode === 'type'
          ? Engine.groupByType(state.snapshot, filters)
          : Engine.groupByStudyGroup(state.snapshot, filters);
        copyText(buildGroupPlainText(grouped, 'דו״ח התאמות לבחינות'));
      }
    });

    document.addEventListener('input', e => {
      if (e.target.id === 'acSearchInput') {
        state.searchQuery = e.target.value;
        state.selectedStudentId = '';
        renderSearchTab($('acMain'));
      }
    });

    document.addEventListener('change', e => {
      const id = e.target.id;
      if (id === 'acSearchGrade') { state.searchGrade = e.target.value; render(); }
      else if (id === 'grpGrade') { state.grpGrade = e.target.value; state.grpId = 'all'; state.grpHomeroom = 'all'; render(); }
      else if (id === 'grpSubject') { state.grpSubject = e.target.value; state.grpId = 'all'; render(); }
      else if (id === 'grpId') { state.grpId = e.target.value; render(); }
      else if (id === 'grpHomeroom') { state.grpHomeroom = e.target.value; render(); }
      else if (id === 'grpShowAll') { state.grpShowAll = e.target.checked; render(); }
      else if (id === 'repGrade') { state.repGrade = e.target.value; state.repHomeroom = 'all'; render(); }
      else if (id === 'repSubject') { state.repSubject = e.target.value; render(); }
      else if (id === 'repHomeroom') { state.repHomeroom = e.target.value; render(); }
      else if (e.target.dataset.act === 'repCatAll') {
        state.repCategories = [];
        render();
      } else if (e.target.dataset.act === 'repCatToggle') {
        const val = e.target.value;
        if (e.target.checked) {
          if (!state.repCategories.includes(val)) state.repCategories = [...state.repCategories, val];
        } else {
          state.repCategories = state.repCategories.filter(c => c !== val);
        }
        render();
      }
    });
  }

  async function initFirebase() {
    if (!window.firebase || !window.FIREBASE_CONFIG) {
      state.loading = false;
      state.error = 'הגדרות Firebase אינן זמינות';
      render();
      return;
    }
    try {
      const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(window.FIREBASE_CONFIG);
      const auth = firebase.auth(app);
      const db = firebase.firestore(app);

      if (!auth.currentUser) {
        await auth.signInAnonymously();
      }

      db.collection(SNAPSHOT_COLLECTION).doc(SNAPSHOT_DOC).onSnapshot(doc => {
        state.loading = false;
        state.error = '';
        state.snapshot = doc.exists ? doc.data() : null;
        render();
      }, err => {
        state.loading = false;
        state.error = err?.message || 'שגיאה בקריאת נתוני ההתאמות';
        render();
      });
    } catch (err) {
      state.loading = false;
      state.error = err?.message || 'החיבור לשרת נכשל';
      render();
    }
  }

  function start() {
    bindEvents();
    render();
    initFirebase();
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!PinGate.mount(start)) start();
  });
})();
