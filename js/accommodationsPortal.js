(function (root) {
  'use strict';

  const Engine = (typeof window !== 'undefined' && window.AccommodationsEngine)
    || (typeof require === 'function' ? require('./accommodationsEngine.js') : null);

  const SNAPSHOT_COLLECTION = 'accommodationsPortal';
  const SNAPSHOT_DOC = 'index';
  const COL_PREFS_KEY = 'ac.portal.colPrefs.v1';
  const ORG_DOMAIN = 'edu-haifa.org.il';

  function isOrgEmail(email) {
    if (typeof email !== 'string') return false;
    const trimmed = email.trim().toLowerCase();
    return trimmed.length > ORG_DOMAIN.length + 1 && trimmed.endsWith('@' + ORG_DOMAIN);
  }

  /**
   * Pure builder for the student-by-row × accommodation-by-column ✓ matrix
   * used in the "התאמות לפי כיתת אם" tab.
   */
  function buildStudentCheckMatrix(records, { showAllColumns = false, columnOrder = null } = {}) {
    const list = Array.isArray(records) ? records : [];
    const fixedCols = Engine.EXCEL_COLUMNS;
    const extraTitle = Engine.EXTRA_COLUMN_TITLE;
    const colCounts = new Map(fixedCols.map(c => [c, 0]));
    let extraCount = 0;

    const rows = list.map(({ student, accommodations }) => {
      const cells = new Map();
      const accs = Array.isArray(accommodations) ? accommodations : [];
      for (const acc of accs) {
        const mapped = Engine.mapToExcelColumn(acc.type || acc.category, acc.source, acc.tags);
        const key = colCounts.has(mapped) ? mapped : extraTitle;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(acc);
      }
      for (const key of cells.keys()) {
        if (colCounts.has(key)) colCounts.set(key, colCounts.get(key) + 1);
        else extraCount++;
      }
      return { student, cells };
    }).sort((a, b) =>
      Engine.naturalSort(a.student.name, b.student.name) ||
      Engine.naturalSort(a.student.homeroomLabel, b.student.homeroomLabel)
    );

    const allCols = fixedCols.map(title => ({ key: title, title, count: colCounts.get(title), isExtra: false }));
    if (extraCount > 0) {
      allCols.push({ key: extraTitle, title: extraTitle, count: extraCount, isExtra: true });
    }

    const ordered = Engine.orderColumns(allCols, columnOrder);
    const columns = showAllColumns ? ordered : ordered.filter(c => c.count > 0);
    const totalMarks = rows.reduce((sum, r) => sum + r.cells.size, 0);

    return {
      columns,
      rows,
      eligibleStudentsCount: rows.length,
      totalAllocationsCount: totalMarks,
      hasExtraColumn: extraCount > 0
    };
  }

  /**
   * Pure state transition helper for the Excel Slicer group strip.
   * Single-select by default; multi-select via toggle or Ctrl/Cmd+Click.
   */
  function applyGroupSelection({ selectedGroupIds = [], multiSelectGroups = false } = {}, action = {}) {
    const current = Array.isArray(selectedGroupIds) ? [...selectedGroupIds] : [];
    const multi = Boolean(multiSelectGroups);

    if (action.type === 'clear') {
      return { selectedGroupIds: [], multiSelectGroups: multi };
    }
    if (action.type === 'toggleMulti') {
      const nextMulti = !multi;
      const nextIds = !nextMulti && current.length > 1 ? [current[0]] : current;
      return { selectedGroupIds: nextIds, multiSelectGroups: nextMulti };
    }
    if (action.type === 'click') {
      const gid = String(action.groupId ?? '');
      if (!gid) return { selectedGroupIds: current, multiSelectGroups: multi };
      const useMulti = multi || Boolean(action.ctrlOrMeta);
      if (useMulti) {
        const nextIds = current.includes(gid)
          ? current.filter(id => id !== gid)
          : [...current, gid];
        return { selectedGroupIds: nextIds, multiSelectGroups: true };
      }
      // Single-select default: clicking active sole group clears back to all; otherwise replaces
      if (current.length === 1 && current[0] === gid) {
        return { selectedGroupIds: [], multiSelectGroups: false };
      }
      return { selectedGroupIds: [gid], multiSelectGroups: false };
    }
    return { selectedGroupIds: current, multiSelectGroups: multi };
  }

  /**
   * Pure builder that aligns an Excel matrix so each row belongs to one student
   * across all columns (sorting/rearranging only — zero filtering or data loss).
   */
  function buildRowPerStudentMatrix(matrix) {
    const columns = Array.isArray(matrix?.columns) ? matrix.columns : [];
    const byStudent = new Map();

    for (const col of columns) {
      const colKey = col.key || col.title;
      const cells = Array.isArray(col.cells) ? col.cells : [];
      for (const cell of cells) {
        if (!cell?.student) continue;
        const sid = cell.student.id || cell.student.name;
        if (!byStudent.has(sid)) {
          byStudent.set(sid, { student: cell.student, cellsByCol: new Map() });
        }
        byStudent.get(sid).cellsByCol.set(colKey, cell);
      }
    }

    const rows = [...byStudent.values()].sort((a, b) =>
      Engine.naturalSort(a.student.name, b.student.name) ||
      Engine.naturalSort(a.student.homeroomLabel, b.student.homeroomLabel)
    );

    return {
      columns,
      rows,
      rowCount: rows.length,
      eligibleStudentsCount: matrix?.eligibleStudentsCount ?? rows.length,
      totalAllocationsCount: matrix?.totalAllocationsCount ?? 0,
      hasExtraColumn: Boolean(matrix?.hasExtraColumn)
    };
  }

  function defaultRememberMe(win) {
    const w = win || (typeof window !== 'undefined' ? window : null);
    if (!w) return false;
    const coarse = typeof w.matchMedia === 'function'
      ? Boolean(w.matchMedia('(pointer: coarse)')?.matches)
      : false;
    const narrow = Number(w.innerWidth) > 0 && Number(w.innerWidth) <= 768;
    return coarse || narrow;
  }

  function resolveAuthPersistence(rememberMe, persistenceEnum) {
    const p = persistenceEnum || {};
    return rememberMe ? p.LOCAL : p.SESSION;
  }

  function buildGoogleAuthProviderParams() {
    return { prompt: 'select_account' };
  }

  function classifyAuthError(err) {
    const code = err?.code || '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return {
        kind: 'info',
        message: 'חלון ההתחברות נסגר לפני השלמת הכניסה. ניתן לנסות שוב.'
      };
    }
    if (code === 'auth/popup-blocked') {
      return {
        kind: 'error',
        message: 'חלון ההתחברות נחסם. נסו שוב או פתחו את הקישור בגלישה בסתר.'
      };
    }
    return {
      kind: 'error',
      message: 'ההתחברות לא הושלמה. נסו שוב או פתחו את הקישור בגלישה בסתר.'
    };
  }

  const exportedApi = {
    buildStudentCheckMatrix,
    buildRowPerStudentMatrix,
    applyGroupSelection,
    defaultRememberMe,
    resolveAuthPersistence,
    buildGoogleAuthProviderParams,
    classifyAuthError
  };
  if (typeof module === 'object' && module.exports) {
    module.exports = exportedApi;
  }
  if (root) {
    root.AccommodationsPortal = exportedApi;
  }

  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const esc = v => String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const $ = id => document.getElementById(id);
  const isDesktop = () => window.innerWidth >= 960;

  // ==================== Column Order & Manual Width Persistence ====================
  function loadColPrefs() {
    try {
      const raw = localStorage.getItem(COL_PREFS_KEY);
      if (!raw) return { order: [], widths: {} };
      const parsed = JSON.parse(raw);
      return {
        order: Array.isArray(parsed?.order) ? parsed.order.filter(k => typeof k === 'string') : [],
        widths: parsed?.widths && typeof parsed.widths === 'object' && !Array.isArray(parsed.widths) ? parsed.widths : {}
      };
    } catch {
      return { order: [], widths: {} };
    }
  }

  function saveColPrefs(prefs) {
    try { localStorage.setItem(COL_PREFS_KEY, JSON.stringify(prefs)); } catch {}
  }

  let colPrefs = loadColPrefs();

  function hasCustomColPrefs() {
    return colPrefs.order.length > 0 || Object.keys(colPrefs.widths).length > 0;
  }

  function resetColPrefs() {
    colPrefs = { order: [], widths: {} };
    saveColPrefs(colPrefs);
  }

  // Fast canvas text measurement for true Excel auto-fit column widths
  let measureCtx = null;
  function measureTextPx(str, font = '500 12.5px Rubik, sans-serif') {
    const s = String(str ?? '');
    if (!s) return 0;
    try {
      if (!measureCtx) {
        const c = document.createElement('canvas');
        measureCtx = c.getContext('2d');
      }
      if (measureCtx) {
        measureCtx.font = font;
        return Math.ceil(measureCtx.measureText(s).width);
      }
    } catch {}
    return Math.ceil(s.length * 7.6);
  }

  function computeMatrixColWidth(col) {
    const manual = Number(colPrefs.widths[col.key]);
    if (Number.isFinite(manual) && manual >= 72) return Math.round(manual);
    let maxW = measureTextPx(`${col.title} (${col.cells.length})`, '700 12px Rubik, sans-serif') + 26;
    for (const cell of col.cells) {
      const w = measureTextPx(cell.student.name, '600 12.5px Rubik, sans-serif') + 22;
      if (w > maxW) maxW = w;
    }
    return Math.max(110, Math.min(320, maxW));
  }

  function computeCheckColWidth(col) {
    const manual = Number(colPrefs.widths[col.key]);
    if (Number.isFinite(manual) && manual >= 72) return Math.round(manual);
    const headerW = measureTextPx(`${col.title} (${col.count})`, '700 12px Rubik, sans-serif') + 26;
    return Math.max(96, Math.min(260, headerW));
  }

  const state = {
    authReady: false,
    user: null,
    authError: '',
    authErrorKind: 'error',
    rememberMe: defaultRememberMe(),
    tab: isDesktop() ? 'report' : 'search', // 'report' | 'homeroom' | 'search'
    snapshot: null,
    loading: false,
    error: '',
    // Tab 1: דוח היערכות למבחן (Exam Prep — subjects & Excel Slicer study groups ONLY)
    repGrade: '',
    repSelection: '', // 'subject:<mashovSubject>'
    repGroupIds: [],  // empty = all groups of selected subject
    multiSelectGroups: false,
    repShowExtraGroups: false,
    repHideEmpty: false,
    repRowPerStudent: false,
    // Tab 2: התאמות לפי כיתת אם (Homeroom — homerooms ONLY, no study groups)
    hrGrade: 'all',
    hrHomeroom: 'all',
    hrCategory: 'all', // 'all' (default: כל ההתאמות) | one of 5 official categories
    hrShowAllCols: false,
    // Tab 3: איתור חניך
    searchQuery: '',
    searchOpen: false,
    searchActiveIdx: -1,
    selectedStudentId: ''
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

  let fbAuth = null;
  let fbDb = null;
  let unsubSnapshot = null;

  function renderAuthActions() {
    const host = $('acAuthActions');
    if (!host) return;
    if (!state.user) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML = `
      <span class="ac-user-chip">${esc(state.user.displayName || state.user.email)}</span>
      <button type="button" class="ac-topbar-btn" data-act="signOut">יציאה</button>
    `;
  }

  function renderAuthGate() {
    const errClass = state.authErrorKind === 'info' ? 'ac-auth-info' : 'ac-auth-err';
    const errRole = state.authErrorKind === 'info' ? 'status' : 'alert';
    return `<div class="ac-auth-wrap">
      <section class="ac-auth-card" aria-label="כניסה לדף ההתאמות לצוות">
        <div class="ac-auth-icon" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
        </div>
        <h1 class="ac-auth-title">דף ההתאמות לצוות</h1>
        <p class="ac-auth-sub">התחברו עם חשבון בית הספר (<strong>@${ORG_DOMAIN}</strong>) לצפייה בהתאמות לבחינות לפי מקצוע, כיתת אם או חניך.</p>
        ${state.authError ? `<div class="${errClass}" role="${errRole}">${esc(state.authError)}</div>` : ''}
        <button type="button" class="ac-auth-btn" data-act="signIn">התחברות עם חשבון בית הספר</button>
        <label class="ac-auth-remember">
          <input type="checkbox" id="acRememberMe"${state.rememberMe ? ' checked' : ''}>
          <span>זכור אותי במכשיר זה</span>
        </label>
        <p class="ac-auth-hint">יש לבחור בחשבון המוסדי (@${ORG_DOMAIN}). אם מופיעה שגיאת 'כתובת אימייל לא חוקית' — לחצו 'התנתקות' בפינה השמאלית למעלה ונסו שוב, או פתחו את הקישור בגלישה בסתר.</p>
      </section>
    </div>`;
  }

  function updateHeaderBadge() {
    const badge = $('acUpdatedBadge');
    if (!badge) return;
    if (!state.authReady) { badge.textContent = 'טוען...'; return; }
    if (!state.user) { badge.textContent = 'נדרשת התחברות'; return; }
    if (state.loading) { badge.textContent = 'טוען נתונים...'; return; }
    if (state.error) { badge.textContent = 'לא מחובר'; return; }
    badge.textContent = state.snapshot?.updatedAt
      ? `עודכן: ${formatDate(state.snapshot.updatedAt)}`
      : 'ממתין לעדכון';
  }

  function availableGrades() {
    const grades = new Set();
    for (const s of state.snapshot?.students || []) {
      const g = Engine.normGrade(s.grade);
      if (g) grades.add(g);
    }
    return [...grades].sort((a, b) => Engine.gradeOrd(a) - Engine.gradeOrd(b));
  }

  function availableHomerooms(grade = 'all') {
    const gFilter = grade && grade !== 'all' ? Engine.normGrade(grade) : '';
    const map = new Map();
    for (const s of state.snapshot?.students || []) {
      if (s.unmatched || !s.homeroomLabel) continue;
      if (gFilter && Engine.normGrade(s.grade) !== gFilter) continue;
      const key = s.homeroom || s.homeroomLabel;
      if (!map.has(key)) map.set(key, s.homeroomLabel);
    }
    return [...map.entries()].sort((a, b) => Engine.naturalSort(a[1], b[1]));
  }

  function selectOptions(items, selected) {
    return items.map(([value, label]) =>
      `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`
    ).join('');
  }

  function copyText(text, triggerEl) {
    if (!text) return;
    const onCopied = () => {
      if (triggerEl && typeof UiMicro !== 'undefined') UiMicro.flashSent(triggerEl, 'הועתק ✓');
      toast('הועתק ללוח');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(onCopied)
        .catch(() => fallbackCopy(text, triggerEl));
    } else {
      fallbackCopy(text, triggerEl);
    }
  }

  function fallbackCopy(text, triggerEl) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      if (triggerEl && typeof UiMicro !== 'undefined') UiMicro.flashSent(triggerEl, 'הועתק ✓');
      toast('הועתק ללוח');
    }
    catch { toast('לא ניתן להעתיק אוטומטית'); }
    ta.remove();
  }

  function studentById(id) {
    return (state.snapshot?.students || []).find(s => s.id === id) || null;
  }

  function syncTopNavTabs() {
    document.querySelectorAll('.ac-top-tab').forEach(btn => {
      btn.setAttribute('aria-selected', String(btn.dataset.tab === state.tab));
    });
  }

  // ==================== TAB 1 (Desktop Default): דוח היערכות למבחן ====================
  function resolveExamSelection(grade) {
    const catalog = Engine.catalogSubjectsForGrade(state.snapshot, grade);
    const validSubjects = new Set(catalog.all.map(x => x.subject));

    let sel = state.repSelection;
    if (!sel.startsWith('subject:') || !validSubjects.has(sel.slice(8))) sel = '';
    if (!sel) {
      if (catalog.core.length) sel = `subject:${catalog.core[0].subject}`;
      else if (catalog.all.length) sel = `subject:${catalog.all[0].subject}`;
    }
    state.repSelection = sel;

    const selectedSubject = sel.startsWith('subject:') ? sel.slice(8) : '';
    const configured = state.snapshot?.configuredClusters || {};
    const cluster = selectedSubject
      ? (state.snapshot?.categoryBySubject?.[selectedSubject] || Engine.resolveCluster(selectedSubject, configured) || 'כל המקצועות')
      : 'כל המקצועות';

    const subjectGroups = selectedSubject
      ? Engine.groupsForSubject(state.snapshot, { grade, category: 'all', subject: selectedSubject })
      : [];

    const validGroupIds = new Set(subjectGroups.map(g => g.id));
    state.repGroupIds = (state.repGroupIds || []).filter(id => validGroupIds.has(id));

    const { primary: primaryGroups, extra: extraGroups } = Engine.partitionGroupsForGrade(subjectGroups, grade);
    const groupLabels = Engine.buildGroupChipLabels(subjectGroups, selectedSubject);

    // Keep per-group zero-eligible state for soft styling (no counts displayed on chips)
    const groupHasEligible = new Map();
    for (const g of subjectGroups) {
      const cnt = Engine.filterStudentsWithAccommodations(state.snapshot, {
        grade,
        category: cluster,
        mashovSubject: selectedSubject,
        groupIds: [g.id]
      }).length;
      groupHasEligible.set(g.id, cnt > 0);
    }

    const selectedGroupObjs = state.repGroupIds.length
      ? subjectGroups.filter(g => state.repGroupIds.includes(g.id))
      : [];

    const extraSelectedCount = extraGroups.filter(g => state.repGroupIds.includes(g.id)).length;

    // Multi-grade detection ONLY when a single multi-grade group is selected
    const otherGradesSet = new Set();
    if (grade !== 'all' && selectedGroupObjs.length === 1) {
      const curG = Engine.normGrade(grade);
      const g = selectedGroupObjs[0];
      const gks = Array.isArray(g.gradeKeys) && g.gradeKeys.length ? g.gradeKeys : (g.grade ? [g.grade] : []);
      for (const k of gks) {
        const nk = Engine.normGrade(k);
        if (nk && nk !== curG) otherGradesSet.add(nk);
      }
    }
    const otherGrades = [...otherGradesSet].sort((a, b) => Engine.gradeOrd(a) - Engine.gradeOrd(b));

    const gradeText = grade === 'all' ? 'כל השכבות' : Engine.gradeLabel(grade);
    const groupsSummaryText = selectedGroupObjs.length
      ? selectedGroupObjs.map(g => groupLabels.get(g.id) || Engine.formatGroupLabel(g, { omitSubject: true })).join(' + ')
      : 'כל הקבוצות';
    const subjectTitle = selectedSubject || 'אין מקצועות זמינים';
    const statusLine = selectedSubject
      ? `שכבה: ${gradeText} | מקצוע: ${selectedSubject} (אשכול: ${cluster}) | קבוצות: ${groupsSummaryText}`
      : `שכבה: ${gradeText}`;

    return {
      catalog,
      selectedSubject,
      cluster,
      subjectGroups,
      primaryGroups,
      extraGroups,
      extraSelectedCount,
      groupLabels,
      groupHasEligible,
      selectedGroupObjs,
      otherGrades,
      subjectTitle,
      groupsSummaryText,
      statusLine,
      filterArgs: {
        grade,
        category: cluster,
        mashovSubject: selectedSubject || 'all',
        groupIds: state.repGroupIds.length ? state.repGroupIds : null
      }
    };
  }

  function renderReportTab(host) {
    const grades = availableGrades();
    if (!state.repGrade || (state.repGrade !== 'all' && grades.length && !grades.includes(state.repGrade))) {
      state.repGrade = grades[grades.length - 1] || 'all';
    }

    const exam = resolveExamSelection(state.repGrade);
    const matrix = Engine.buildExcelMatrix(state.snapshot, {
      ...exam.filterArgs,
      hideEmpty: state.repHideEmpty,
      columnOrder: colPrefs.order
    });

    const updatedText = formatDate(state.snapshot?.updatedAt);
    const useRowPerStudent = Boolean(state.repRowPerStudent && isDesktop());
    const alignedMatrix = useRowPerStudent ? buildRowPerStudentMatrix(matrix) : null;
    const displayRows = Math.max(useRowPerStudent ? alignedMatrix.rowCount : matrix.rowCount, 1);
    const isCoreSelected = exam.selectedSubject && exam.catalog.core.some(c => c.subject === exam.selectedSubject);
    const extraDropdownValue = isCoreSelected ? '' : state.repSelection;
    const hasExtraSubjects = exam.catalog.ravMelalMajors.length > 0 ||
      exam.catalog.dalMelalMajors.length > 0 ||
      exam.catalog.otherSubjects.length > 0;

    let extraOptions = `<option value=""${!extraDropdownValue ? ' selected' : ''}>מגמות ומקצועות נוספים ▾</option>`;
    if (exam.catalog.ravMelalMajors.length) {
      extraOptions += `<optgroup label="מגמות · רבי מלל">`;
      for (const item of exam.catalog.ravMelalMajors) {
        const val = `subject:${item.subject}`;
        extraOptions += `<option value="${esc(val)}"${extraDropdownValue === val ? ' selected' : ''}>${esc(item.subject)}</option>`;
      }
      extraOptions += `</optgroup>`;
    }
    if (exam.catalog.dalMelalMajors.length) {
      extraOptions += `<optgroup label="מגמות · דלי מלל">`;
      for (const item of exam.catalog.dalMelalMajors) {
        const val = `subject:${item.subject}`;
        extraOptions += `<option value="${esc(val)}"${extraDropdownValue === val ? ' selected' : ''}>${esc(item.subject)}</option>`;
      }
      extraOptions += `</optgroup>`;
    }
    if (exam.catalog.otherSubjects.length) {
      extraOptions += `<optgroup label="מקצועות נוספים">`;
      for (const item of exam.catalog.otherSubjects) {
        const val = `subject:${item.subject}`;
        extraOptions += `<option value="${esc(val)}"${extraDropdownValue === val ? ' selected' : ''}>${esc(item.subject)}</option>`;
      }
      extraOptions += `</optgroup>`;
    }

    const renderGroupTag = g => {
      const selected = state.repGroupIds.includes(g.id);
      const hasEligible = exam.groupHasEligible.get(g.id);
      const lbl = exam.groupLabels.get(g.id) || Engine.formatGroupLabel(g, { omitSubject: true });
      const tip = g.composition ? ` title="${esc(g.composition)}"` : '';
      const checkBox = state.multiSelectGroups
        ? `<span class="ac-grp-check" aria-hidden="true">${selected ? '☑' : '☐'}</span>`
        : '';
      return `<button type="button" class="ac-grp-tag${selected ? ' is-active' : ''}${!hasEligible ? ' is-zero' : ''}" data-act="toggleGroupChip" data-id="${esc(g.id)}" aria-pressed="${selected}"${tip}>${checkBox}<span>${esc(lbl)}</span></button>`;
    };

    const colWidths = matrix.columns.map(col => computeMatrixColWidth(col));
    const showResetCols = hasCustomColPrefs();
    const gradeHeading = state.repGrade === 'all' ? 'כל השכבות' : `שכבת ${Engine.gradeLabel(state.repGrade)}`;
    const sheetTitle = exam.selectedSubject ? `${exam.selectedSubject} · ${gradeHeading}` : gradeHeading;

    host.innerHTML = `
      <div class="ac-print-header">
        <h2>תיכון אתגרי העתיד · דוח היערכות למבחן · ${esc(exam.subjectTitle)}${useRowPerStudent ? ' · שורה לכל חניך' : ''}</h2>
        <p>${esc(exam.statusLine)} | נבחנים זכאים: ${matrix.eligibleStudentsCount} | התאמות מוקצות: ${matrix.totalAllocationsCount} | עודכן: ${esc(updatedText)}</p>
      </div>

      <section class="ac-canvas-filters ac-no-print" aria-label="בחירת שכבה ומקצוע מבחן">
        <div class="ac-canvas-pill-select">
          <span class="ac-filter-label">שכבה</span>
          <select id="repGrade" class="ac-pill-select" aria-label="בחר שכבה">
            ${selectOptions([...grades.map(g => [g, Engine.gradeLabel(g)]), ['all', 'כל השכבות']], state.repGrade)}
          </select>
        </div>
        <div class="ac-core-pills" role="group" aria-label="מקצועות ליבה">
          ${exam.catalog.core.map(item => {
            const active = exam.selectedSubject === item.subject;
            return `<button type="button" class="ac-core-pill${active ? ' is-active' : ''}" data-act="pickCoreSubject" data-subject="${esc(item.subject)}" aria-pressed="${active}">${esc(item.subject)}</button>`;
          }).join('')}
        </div>
        ${hasExtraSubjects ? `
          <select id="repExtraSubject" class="ac-extra-select${extraDropdownValue ? ' is-active' : ''}" aria-label="מגמות ומקצועות נוספים">
            ${extraOptions}
          </select>
        ` : ''}
      </section>

      <section class="ac-table-card" aria-label="גיליון דוח היערכות למבחן">
        <header class="ac-sheet-toolbar ac-no-print">
          <div class="ac-sheet-title-wrap">
            <h2 class="ac-sheet-title">${esc(sheetTitle)}</h2>
            ${exam.cluster && exam.cluster !== 'כל המקצועות' ? `<span class="ac-cluster-pill">${esc(exam.cluster)}</span>` : ''}
          </div>
          <div class="ac-sheet-tools">
            <label class="ac-check">
              <input type="checkbox" id="repHideEmpty"${state.repHideEmpty ? ' checked' : ''}>
              <span>הסתר עמודות ריקות</span>
            </label>
            <label class="ac-check ac-desktop-only">
              <input type="checkbox" id="repRowPerStudent"${state.repRowPerStudent ? ' checked' : ''}>
              <span>שורה לכל חניך</span>
            </label>
            ${showResetCols ? `<button type="button" class="ac-reset-cols-btn" data-act="resetColumns">איפוס עמודות</button>` : ''}
            <span class="ac-tool-sep" aria-hidden="true"></span>
            <button type="button" class="ac-tool-btn" data-act="copyMatrix">העתק</button>
            <button type="button" class="ac-tool-btn" data-act="printView">🖨️ הדפסה (PDF)</button>
          </div>
        </header>

        ${exam.selectedSubject && exam.subjectGroups.length ? `
          <div class="ac-sheet-slicer ac-no-print">
            <div class="ac-slicer-row" role="group" aria-label="קבוצות לימוד של ${esc(exam.selectedSubject)}">
              <span class="ac-groups-label">קבוצות:</span>
              <button type="button" class="ac-multi-toggle${state.multiSelectGroups ? ' is-active' : ''}" data-act="toggleMultiSelect" aria-pressed="${state.multiSelectGroups}" title="הפעלת בחירה מרובה (או Ctrl+לחיצה על קבוצה)">
                <span class="ac-multi-icon" aria-hidden="true">${state.multiSelectGroups ? '☑' : '☐'}</span>
                <span>בחירה מרובה</span>
              </button>
              ${state.repGroupIds.length > 0 ? `
                <button type="button" class="ac-slicer-clear" data-act="clearGroupSelection">הצג הכל ×</button>
              ` : ''}
              <span class="ac-slicer-sep" aria-hidden="true"></span>
              ${exam.primaryGroups.map(renderGroupTag).join('')}
              ${exam.extraGroups.length ? `
                <button type="button" class="ac-grp-more-btn${state.repShowExtraGroups || exam.extraSelectedCount ? ' is-open' : ''}" data-act="toggleExtraGroups" aria-expanded="${state.repShowExtraGroups}">
                  קבוצות נוספות (${exam.extraGroups.length}${exam.extraSelectedCount ? ` · ${exam.extraSelectedCount}` : ''}) ${state.repShowExtraGroups ? '▴' : '▾'}
                </button>
              ` : ''}
              ${exam.otherGrades.length ? `
                <span class="ac-slicer-multigrade">
                  <span>קבוצה רב-שכבתית (כוללת גם ${esc(exam.otherGrades.map(g => Engine.gradeLabel(g)).join(', '))})</span>
                  <button type="button" class="ac-student-link" style="font-size:0.78rem;text-decoration:underline;" data-act="viewFullGroupInExam">הצג את כלל חניכי הקבוצה</button>
                </span>
              ` : ''}
            </div>
            ${exam.extraGroups.length && state.repShowExtraGroups ? `
              <div class="ac-slicer-extra" role="group" aria-label="קבוצות נוספות">
                ${exam.extraGroups.map(renderGroupTag).join('')}
              </div>
            ` : ''}
          </div>
        ` : ''}

        ${matrix.eligibleStudentsCount === 0 && exam.selectedGroupObjs.length ? `
          <div class="ac-sheet-empty">
            לא רשומות התאמות מאושרות בקבוצה שנבחרה עבור אשכול ${esc(exam.cluster)}.
          </div>
        ` : matrix.columns.length === 0 ? `
          <div class="ac-sheet-empty">
            <strong>אין התאמות להצגה בסינון הנוכחי</strong>
            <span>נסו לבטל את "הסתר עמודות ריקות" או להרחיב את השכבה/הקבוצות.</span>
          </div>
        ` : `
          <div class="ac-table-scroll">
            <table class="ac-grid-table is-excel-sheet is-matrix${useRowPerStudent ? ' is-row-per-student' : ''}" data-excel-table="report" aria-label="דוח היערכות למבחן">
              <colgroup>
                <col style="width:36px;">
                ${matrix.columns.map((col, i) => `<col data-col-key="${esc(col.key)}" style="width:${colWidths[i]}px;">`).join('')}
              </colgroup>
              <thead>
                <tr>
                  <th class="ac-col-num ac-sticky-num" scope="col">#</th>
                  ${matrix.columns.map(col => `
                    <th scope="col" draggable="true" data-col-key="${esc(col.key)}" class="ac-draggable-th">
                      <span class="ac-col-drag-handle" aria-hidden="true">⋮⋮</span>
                      <span class="ac-th-label">${esc(col.title)} <span class="ac-col-count">(${col.cells.length})</span></span>
                      <span class="ac-col-resizer" data-resize-col="${esc(col.key)}" title="גרירה לשינוי רוחב · דאבל-קליק להתאמה אוטומטית" aria-hidden="true"></span>
                    </th>
                  `).join('')}
                </tr>
              </thead>
              <tbody>
                ${Array.from({ length: displayRows }, (_, rowIdx) => `
                  <tr>
                    <td class="ac-col-num ac-sticky-num">${rowIdx + 1}</td>
                    ${matrix.columns.map(col => {
                      const cell = useRowPerStudent
                        ? alignedMatrix.rows[rowIdx]?.cellsByCol.get(col.key || col.title)
                        : col.cells[rowIdx];
                      if (!cell) return '<td></td>';
                      const s = cell.student;
                      const types = [...new Set(cell.accommodations.map(a => a.type).filter(Boolean))].join(', ');
                      const tip = [
                        s.homeroomLabel ? `כיתה: ${s.homeroomLabel}` : '',
                        col.isExtra && types ? `התאמה: ${types}` : ''
                      ].filter(Boolean).join(' | ');
                      return `<td${tip ? ` title="${esc(tip)}"` : ''}>
                        <button type="button" class="ac-student-link" data-act="openStudent" data-id="${esc(s.id)}">${esc(s.name)}</button>
                      </td>`;
                    }).join('')}
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </section>
    `;
  }

  // ==================== TAB 2: התאמות לפי כיתת אם (Homerooms ONLY, ✓ Matrix) ====================
  function renderHomeroomTab(host) {
    const grades = availableGrades();
    const homerooms = availableHomerooms(state.hrGrade);
    if (state.hrHomeroom !== 'all' && !homerooms.some(([k]) => k === state.hrHomeroom)) {
      state.hrHomeroom = 'all';
    }

    const records = Engine.filterStudentsWithAccommodations(state.snapshot, {
      grade: state.hrGrade,
      homeroom: state.hrHomeroom,
      category: state.hrCategory,
      showAllAccommodations: state.hrCategory === 'all'
    });

    const checkMatrix = buildStudentCheckMatrix(records, {
      showAllColumns: state.hrShowAllCols,
      columnOrder: colPrefs.order
    });

    const gradeText = state.hrGrade === 'all' ? 'כל השכבות' : Engine.gradeLabel(state.hrGrade);
    const homeroomText = state.hrHomeroom === 'all'
      ? 'כל הכיתות'
      : (homerooms.find(([k]) => k === state.hrHomeroom)?.[1] || state.hrHomeroom);
    const categoryText = state.hrCategory === 'all' ? 'כל ההתאמות' : state.hrCategory;
    const statusLine = `שכבה: ${gradeText} | כיתת אם: ${homeroomText} | אשכול: ${categoryText}`;
    const updatedText = formatDate(state.snapshot?.updatedAt);
    const colWidths = checkMatrix.columns.map(col => computeCheckColWidth(col));
    const showResetCols = hasCustomColPrefs();
    const showClassCol = state.hrHomeroom === 'all';

    const gradeHeading = state.hrGrade === 'all' ? 'כל השכבות' : `שכבת ${Engine.gradeLabel(state.hrGrade)}`;
    const sheetTitle = `${homeroomText} · ${gradeHeading}`;

    host.innerHTML = `
      <div class="ac-print-header">
        <h2>תיכון אתגרי העתיד · התאמות לפי כיתת אם</h2>
        <p>${esc(statusLine)} | נבחנים זכאים: ${checkMatrix.eligibleStudentsCount} | התאמות מוקצות: ${checkMatrix.totalAllocationsCount} | עודכן: ${esc(updatedText)}</p>
      </div>

      <section class="ac-canvas-filters ac-no-print" aria-label="סינון התאמות לפי כיתת אם">
        <div class="ac-canvas-pill-select">
          <span class="ac-filter-label">שכבה</span>
          <select id="hrGrade" class="ac-pill-select" aria-label="בחר שכבה">
            ${selectOptions([['all', 'כל השכבות'], ...grades.map(g => [g, Engine.gradeLabel(g)])], state.hrGrade)}
          </select>
        </div>
        <div class="ac-canvas-pill-select">
          <span class="ac-filter-label">כיתת אם</span>
          <select id="hrHomeroom" class="ac-pill-select ac-pill-select-wide" aria-label="בחר כיתת אם">
            ${selectOptions([['all', 'כל הכיתות'], ...homerooms], state.hrHomeroom)}
          </select>
        </div>
        <div class="ac-canvas-pill-select">
          <span class="ac-filter-label">אשכול התאמות</span>
          <select id="hrCategory" class="ac-pill-select" aria-label="סינון לפי אשכול התאמות">
            ${selectOptions([['all', 'כל ההתאמות'], ...Engine.OFFICIAL_CATEGORIES.map(c => [c, c])], state.hrCategory)}
          </select>
        </div>
      </section>

      <section class="ac-table-card" aria-label="גיליון התאמות לפי כיתת אם">
        <header class="ac-sheet-toolbar ac-no-print">
          <div class="ac-sheet-title-wrap">
            <h2 class="ac-sheet-title">${esc(sheetTitle)}</h2>
            <span class="ac-cluster-pill">${esc(categoryText)}</span>
          </div>
          <div class="ac-sheet-tools">
            <label class="ac-check">
              <input type="checkbox" id="hrShowAllCols"${state.hrShowAllCols ? ' checked' : ''}>
              <span>הצג את כל העמודות</span>
            </label>
            ${showResetCols ? `<button type="button" class="ac-reset-cols-btn" data-act="resetColumns">איפוס עמודות</button>` : ''}
            <span class="ac-tool-sep" aria-hidden="true"></span>
            <button type="button" class="ac-tool-btn" data-act="copyHomeroom">העתק</button>
            <button type="button" class="ac-tool-btn" data-act="printView">🖨️ הדפסה (PDF)</button>
          </div>
        </header>

        ${checkMatrix.rows.length === 0 ? `
          <div class="ac-sheet-empty">
            לא רשומות התאמות מאושרות בסינון הכיתתי שנבחר.
          </div>
        ` : `
          <div class="ac-table-scroll">
            <table class="ac-grid-table is-excel-sheet is-check-matrix" data-excel-table="homeroom" aria-label="מטריצת התאמות לפי כיתת אם">
              <colgroup>
                <col style="width:36px;">
                <col style="width:185px;">
                ${showClassCol ? '<col style="width:88px;">' : ''}
                ${checkMatrix.columns.map((col, i) => `<col data-col-key="${esc(col.key)}" style="width:${colWidths[i]}px;">`).join('')}
              </colgroup>
              <thead>
                <tr>
                  <th class="ac-col-num ac-sticky-num" scope="col">#</th>
                  <th class="is-right ac-sticky-name${showClassCol ? '' : ' is-sticky-edge'}" scope="col">שם חניך/ה</th>
                  ${showClassCol ? '<th class="is-right ac-sticky-class" scope="col">כיתה</th>' : ''}
                  ${checkMatrix.columns.map(col => `
                    <th scope="col" draggable="true" data-col-key="${esc(col.key)}" class="ac-draggable-th">
                      <span class="ac-col-drag-handle" aria-hidden="true">⋮⋮</span>
                      <span class="ac-th-label">${esc(col.title)} <span class="ac-col-count">(${col.count})</span></span>
                      <span class="ac-col-resizer" data-resize-col="${esc(col.key)}" title="גרירה לשינוי רוחב · דאבל-קליק להתאמה אוטומטית" aria-hidden="true"></span>
                    </th>
                  `).join('')}
                </tr>
              </thead>
              <tbody>
                ${checkMatrix.rows.map((row, idx) => `
                  <tr>
                    <td class="ac-col-num ac-sticky-num">${idx + 1}</td>
                    <td class="ac-sticky-name${showClassCol ? '' : ' is-sticky-edge'}" title="${esc(row.student.name)}">
                      <button type="button" class="ac-student-link" data-act="openStudent" data-id="${esc(row.student.id)}">${esc(row.student.name)}</button>
                    </td>
                    ${showClassCol ? `<td class="ac-sticky-class tabular">${esc(row.student.homeroomLabel || '')}</td>` : ''}
                    ${checkMatrix.columns.map(col => {
                      const matched = row.cells.get(col.title);
                      if (!matched || !matched.length) {
                        return `<td class="ac-check-cell"><span class="ac-check-dash" aria-label="אין">–</span></td>`;
                      }
                      const details = matched.map(a => {
                        const subjs = (a.subjects || []).join(', ');
                        return [a.type || a.category, subjs ? `(${subjs})` : ''].filter(Boolean).join(' ');
                      }).join(' | ');
                      return `<td class="ac-check-cell" title="${esc(details)}"><span class="ac-check-mark" aria-label="זכאי">✓</span></td>`;
                    }).join('')}
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </section>
    `;
  }

  // ==================== TAB 3 (Mobile Default): איתור חניך ====================
  function formatAccomCountLabel(count) {
    if (!count) return 'ללא התאמות';
    if (count === 1) return 'התאמה אחת';
    return `${count} התאמות`;
  }

  function highlightQueryInName(name, query) {
    const raw = String(name ?? '');
    const words = String(query ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return esc(raw);
    const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(${words.map(escRe).join('|')})`, 'gi');
    return raw.split(pattern).map((part, i) =>
      i % 2 === 1 ? `<mark class="ac-hl">${esc(part)}</mark>` : esc(part)
    ).join('');
  }

  function renderSearchTab(host, { autoFocus = false } = {}) {
    const queryTrimmed = state.searchQuery.trim();
    const matches = queryTrimmed && state.searchOpen
      ? Engine.searchStudents(state.snapshot, queryTrimmed, 'all')
      : [];

    if (matches.length && state.searchActiveIdx >= matches.length) {
      state.searchActiveIdx = matches.length - 1;
    }

    const activeStudent = studentById(state.selectedStudentId);
    const focused = host.contains(document.activeElement) && document.activeElement.id === 'acSearchInput'
      ? [document.activeElement.selectionStart, document.activeElement.selectionEnd]
      : null;

    const studentAccs = activeStudent && Array.isArray(activeStudent.accommodations)
      ? activeStudent.accommodations
      : [];
    const showSuggestions = Boolean(queryTrimmed && state.searchOpen);
    const cappedMatches = matches.slice(0, 25);

    host.innerHTML = `
      <div class="ac-print-header">
        <h2>תיכון אתגרי העתיד · ${activeStudent ? `כרטיס התאמות · ${esc(activeStudent.name)}` : 'איתור חניך'}</h2>
        <p>${activeStudent ? `כיתה: ${esc(activeStudent.homeroomLabel || 'לא שויך')} | ` : ''}עודכן: ${esc(formatDate(state.snapshot?.updatedAt))}</p>
      </div>

      <div class="ac-search-stage">
        <div class="ac-search-combo ac-no-print">
          <div class="ac-search-field">
            <span class="ac-search-icon" aria-hidden="true">🔍</span>
            <input id="acSearchInput" class="ac-search-input-lg" type="search" value="${esc(state.searchQuery)}"
              placeholder="הקלידו שם חניך/ה או מספר ת.ז..." autocomplete="off"
              role="combobox" aria-autocomplete="list" aria-expanded="${showSuggestions && cappedMatches.length > 0}"
              aria-controls="acSuggestList" aria-label="חיפוש חניך לפי שם או מספר ת.ז">
            <button type="button" class="ac-search-clear-lg" data-act="clearSearch" aria-label="ניקוי חיפוש"${state.searchQuery ? '' : ' hidden'}>×</button>
          </div>

          ${showSuggestions && cappedMatches.length > 0 ? `
            <div id="acSuggestList" class="ac-suggest-list" role="listbox" aria-label="הצעות חיפוש חניכים">
              <div class="ac-suggest-head">בחרו חניך/ה (${matches.length} תוצאות)</div>
              ${cappedMatches.map((s, idx) => {
                const count = s.accommodations?.length || 0;
                const isSelected = idx === state.searchActiveIdx;
                const meta = [s.grade ? Engine.gradeLabel(s.grade) : '', s.homeroomLabel].filter(Boolean).join(' · ');
                return `<button type="button" id="ac-suggest-${idx}" class="ac-suggest-item${isSelected ? ' is-active' : ''}"
                  role="option" aria-selected="${isSelected}" data-act="pickStudent" data-id="${esc(s.id)}">
                  <span class="ac-suggest-main">
                    <span class="ac-suggest-name">${highlightQueryInName(s.name, queryTrimmed)}</span>
                    ${meta ? `<span class="ac-suggest-meta">${esc(meta)}</span>` : ''}
                  </span>
                  <span class="ac-suggest-side">
                    <span class="ac-suggest-count${count ? ' has-accom' : ''}">${esc(formatAccomCountLabel(count))}</span>
                    <span class="ac-suggest-chev" aria-hidden="true">‹</span>
                  </span>
                </button>`;
              }).join('')}
            </div>
          ` : ''}

          ${showSuggestions && cappedMatches.length === 0 ? `
            <div class="ac-suggest-empty" role="status">לא נמצאו חניכים התואמים לחיפוש.</div>
          ` : ''}
        </div>

        ${activeStudent ? `
          <section class="ac-table-card ac-search-results-wrap" aria-label="כרטיס התאמות חניך">
            <header class="ac-sheet-toolbar ac-no-print">
              <div class="ac-sheet-title-wrap">
                <h2 class="ac-sheet-title">${esc(activeStudent.name)}${activeStudent.homeroomLabel ? ` · ${esc(activeStudent.homeroomLabel)}` : ''}</h2>
                <span class="ac-cluster-pill">${esc(formatAccomCountLabel(studentAccs.length))}</span>
              </div>
              <div class="ac-sheet-tools">
                <button type="button" class="ac-tool-btn" data-act="copyStudentCurrent">העתק</button>
                <button type="button" class="ac-tool-btn" data-act="printView">🖨️ הדפסת כרטיס</button>
              </div>
            </header>
            ${studentAccs.length ? `
              <div class="ac-table-scroll">
                <table class="ac-grid-table" aria-label="פירוט התאמות חניך">
                  <thead>
                    <tr>
                      <th class="ac-col-num" scope="col">#</th>
                      <th class="is-right" scope="col">התאמה מאושרת</th>
                      <th class="is-right" scope="col">מקצועות / אשכול</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${studentAccs.map((a, i) => `
                      <tr>
                        <td class="ac-col-num">${i + 1}</td>
                        <td><strong>${esc(a.type || a.category)}</strong></td>
                        <td>${esc((a.subjects || []).join(', ') || '—')}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            ` : `
              <div class="ac-sheet-empty">
                לא רשומות התאמות מאושרות לחניך/ה.
              </div>
            `}
          </section>
        ` : ''}
      </div>
    `;

    const inp = $('acSearchInput');
    if (inp) {
      if (focused) {
        inp.focus({ preventScroll: true });
        inp.setSelectionRange(focused[0], focused[1]);
      } else if (autoFocus && isDesktop()) {
        inp.focus({ preventScroll: true });
      }
    }
    if (showSuggestions && state.searchActiveIdx >= 0) {
      $(`ac-suggest-${state.searchActiveIdx}`)?.scrollIntoView({ block: 'nearest' });
    }
  }

  // ==================== Plain Text Export ====================
  function buildMatrixPlainText() {
    const exam = resolveExamSelection(state.repGrade);
    const matrix = Engine.buildExcelMatrix(state.snapshot, {
      ...exam.filterArgs,
      hideEmpty: state.repHideEmpty,
      columnOrder: colPrefs.order
    });
    if (state.repRowPerStudent && isDesktop()) {
      const aligned = buildRowPerStudentMatrix(matrix);
      const lines = [
        `דוח היערכות למבחן | ${exam.statusLine} | שורה לכל חניך`,
        `נבחנים זכאים: ${matrix.eligibleStudentsCount} | התאמות מוקצות: ${matrix.totalAllocationsCount}`,
        ''
      ];
      for (const row of aligned.rows) {
        const cols = aligned.columns
          .filter(col => row.cellsByCol.has(col.key || col.title))
          .map(col => col.title);
        lines.push(`• ${row.student.name}${row.student.homeroomLabel ? ` (${row.student.homeroomLabel})` : ''} — ${cols.join(', ')}`);
      }
      return lines.join('\n').trim();
    }
    const lines = [
      `דוח היערכות למבחן | ${exam.statusLine}`,
      `נבחנים זכאים: ${matrix.eligibleStudentsCount} | התאמות מוקצות: ${matrix.totalAllocationsCount}`,
      ''
    ];
    for (const col of matrix.columns) {
      if (!col.cells.length) continue;
      lines.push(`■ ${col.title} (${col.cells.length})`);
      for (const cell of col.cells) {
        lines.push(`  • ${cell.student.name}${cell.student.homeroomLabel ? ` (${cell.student.homeroomLabel})` : ''}`);
      }
      lines.push('');
    }
    return lines.join('\n').trim();
  }

  function buildHomeroomPlainText() {
    const records = Engine.filterStudentsWithAccommodations(state.snapshot, {
      grade: state.hrGrade,
      homeroom: state.hrHomeroom,
      category: state.hrCategory,
      showAllAccommodations: state.hrCategory === 'all'
    });
    const cm = buildStudentCheckMatrix(records, {
      showAllColumns: state.hrShowAllCols,
      columnOrder: colPrefs.order
    });
    const lines = [`התאמות לפי כיתת אם — ${cm.eligibleStudentsCount} נבחנים`, ''];
    for (const row of cm.rows) {
      const list = [...row.cells.keys()].join(', ');
      lines.push(`• ${row.student.name}${row.student.homeroomLabel ? ` (${row.student.homeroomLabel})` : ''} — ${list}`);
    }
    return lines.join('\n').trim();
  }

  function buildCurrentStudentPlainText() {
    const student = studentById(state.selectedStudentId);
    if (!student) return '';
    const header = `${student.name}${student.homeroomLabel ? ` (${student.homeroomLabel})` : ''}`;
    if (!student.accommodations?.length) return `${header}\nלא רשומות התאמות מאושרות לחניך/ה.`;
    return `${header}\n${student.accommodations.map(a =>
      `- ${a.type || a.category}${a.subjects?.length ? ` (${a.subjects.join(', ')})` : ''}`
    ).join('\n')}`;
  }

  function render({ autoFocusSearch = false } = {}) {
    updateHeaderBadge();
    syncTopNavTabs();
    const host = $('acMain');
    if (!host) return;

    renderAuthActions();
    document.querySelectorAll('.ac-top-tab').forEach(btn => {
      btn.disabled = !state.user;
    });

    if (!state.authReady) {
      host.innerHTML = `<div class="ac-notice"><strong>טוען...</strong><span>מתחבר למערכת.</span></div>`;
      return;
    }
    if (!state.user) {
      host.innerHTML = renderAuthGate();
      return;
    }
    if (state.loading) {
      host.innerHTML = `<div class="ac-notice"><strong>טוען נתוני התאמות...</strong><span>רגע אחד, הנתונים נטענים.</span></div>`;
      return;
    }
    if (state.error) {
      host.innerHTML = `<div class="ac-notice"><strong>לא ניתן לטעון כרגע את הנתונים</strong><span>${esc(state.error)}</span></div>`;
      return;
    }
    if (!state.snapshot || !Array.isArray(state.snapshot.students) || state.snapshot.students.length === 0) {
      host.innerHTML = `<div class="ac-notice"><strong>תמצית ההתאמות טרם פורסמה מהדשבורד</strong><span>יש לפתוח את הדשבורד הראשי ולרענן את נתוני המשו״ב או ההתאמות.</span></div>`;
      return;
    }

    if (state.tab === 'report') renderReportTab(host);
    else if (state.tab === 'homeroom') renderHomeroomTab(host);
    else renderSearchTab(host, { autoFocus: autoFocusSearch });
  }

  // ==================== Excel Column Resize & Reorder Interactions ====================
  let resizeState = null;
  let dragSourceKey = '';

  function clearDropIndicators() {
    document.querySelectorAll('.ac-col-drop-before, .ac-col-drop-after, .ac-col-dragging')
      .forEach(el => el.classList.remove('ac-col-drop-before', 'ac-col-drop-after', 'ac-col-dragging'));
  }

  function bindColumnInteractions() {
    // 1. Column Resize (pointer/mouse on left edge of RTL <th>)
    document.addEventListener('mousedown', e => {
      const handle = e.target.closest('.ac-col-resizer');
      if (!handle) return;
      e.preventDefault();
      e.stopPropagation();
      const key = handle.dataset.resizeCol;
      const th = handle.closest('th');
      const table = handle.closest('table');
      const col = table?.querySelector(`col[data-col-key="${CSS.escape(key)}"]`);
      if (!th || !col) return;
      th.setAttribute('draggable', 'false');
      resizeState = {
        key,
        th,
        col,
        startX: e.clientX,
        startWidth: th.getBoundingClientRect().width
      };
      document.body.classList.add('ac-is-resizing');
    });

    document.addEventListener('mousemove', e => {
      if (!resizeState) return;
      // In RTL, left edge drags left -> smaller clientX -> wider column
      const delta = resizeState.startX - e.clientX;
      const nextWidth = Math.max(72, Math.min(520, Math.round(resizeState.startWidth + delta)));
      resizeState.col.style.width = `${nextWidth}px`;
      resizeState.currentWidth = nextWidth;
    });

    document.addEventListener('mouseup', () => {
      if (!resizeState) return;
      const { key, th, currentWidth } = resizeState;
      th.setAttribute('draggable', 'true');
      document.body.classList.remove('ac-is-resizing');
      resizeState = null;
      if (Number.isFinite(currentWidth)) {
        colPrefs.widths[key] = currentWidth;
        saveColPrefs(colPrefs);
        render();
      }
    });

    // Double-click resizer resets this single column to auto-fit width
    document.addEventListener('dblclick', e => {
      const handle = e.target.closest('.ac-col-resizer');
      if (!handle) return;
      e.preventDefault();
      e.stopPropagation();
      const key = handle.dataset.resizeCol;
      if (Object.prototype.hasOwnProperty.call(colPrefs.widths, key)) {
        delete colPrefs.widths[key];
        saveColPrefs(colPrefs);
        render();
      }
    });

    // 2. Column Reorder (Drag & Drop on draggable accommodation <th>)
    document.addEventListener('dragstart', e => {
      if (resizeState || e.target.closest('.ac-col-resizer')) {
        e.preventDefault();
        return;
      }
      const th = e.target.closest('th.ac-draggable-th');
      if (!th) return;
      dragSourceKey = th.dataset.colKey || '';
      th.classList.add('ac-col-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', dragSourceKey);
      }
    });

    document.addEventListener('dragover', e => {
      if (!dragSourceKey) return;
      const th = e.target.closest('th.ac-draggable-th');
      if (!th || th.dataset.colKey === dragSourceKey) return;
      e.preventDefault();
      clearDropIndicators();
      const rect = th.getBoundingClientRect();
      // In RTL, right half = before, left half = after
      const isBefore = e.clientX > rect.left + rect.width / 2;
      th.classList.add(isBefore ? 'ac-col-drop-before' : 'ac-col-drop-after');
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    });

    document.addEventListener('drop', e => {
      if (!dragSourceKey) return;
      const targetTh = e.target.closest('th.ac-draggable-th');
      const sourceKey = dragSourceKey;
      dragSourceKey = '';
      clearDropIndicators();
      if (!targetTh || targetTh.dataset.colKey === sourceKey) return;
      e.preventDefault();

      const targetKey = targetTh.dataset.colKey;
      const rect = targetTh.getBoundingClientRect();
      const placeBefore = e.clientX > rect.left + rect.width / 2;

      const baseOrder = colPrefs.order.length
        ? [...colPrefs.order]
        : [...Engine.EXCEL_COLUMNS, Engine.EXTRA_COLUMN_TITLE];
      for (const k of [...Engine.EXCEL_COLUMNS, Engine.EXTRA_COLUMN_TITLE]) {
        if (!baseOrder.includes(k)) baseOrder.push(k);
      }

      const without = baseOrder.filter(k => k !== sourceKey);
      const idx = without.indexOf(targetKey);
      if (idx === -1) return;
      without.splice(placeBefore ? idx : idx + 1, 0, sourceKey);
      colPrefs.order = without;
      saveColPrefs(colPrefs);
      render();
    });

    document.addEventListener('dragend', () => {
      dragSourceKey = '';
      clearDropIndicators();
    });
  }

  function bindEvents() {
    bindColumnInteractions();

    document.addEventListener('click', e => {
      const tabBtn = e.target.closest('.ac-top-tab');
      if (tabBtn) {
        if (!state.user) return;
        state.tab = tabBtn.dataset.tab;
        render({ autoFocusSearch: state.tab === 'search' });
        return;
      }

      const actEl = e.target.closest('[data-act]');
      if (!actEl) return;
      const act = actEl.dataset.act;

      if (act === 'signIn') {
        handleSignIn();
        return;
      }
      if (act === 'signOut') {
        handleSignOut();
        return;
      }

      if (act === 'pickCoreSubject') {
        state.repSelection = `subject:${actEl.dataset.subject}`;
        state.repGroupIds = [];
        state.multiSelectGroups = false;
        state.repShowExtraGroups = false;
        render();
      } else if (act === 'clearGroupSelection') {
        const next = applyGroupSelection({ selectedGroupIds: state.repGroupIds, multiSelectGroups: state.multiSelectGroups }, { type: 'clear' });
        state.repGroupIds = next.selectedGroupIds;
        render();
      } else if (act === 'toggleMultiSelect') {
        const next = applyGroupSelection({ selectedGroupIds: state.repGroupIds, multiSelectGroups: state.multiSelectGroups }, { type: 'toggleMulti' });
        state.repGroupIds = next.selectedGroupIds;
        state.multiSelectGroups = next.multiSelectGroups;
        render();
      } else if (act === 'toggleExtraGroups') {
        state.repShowExtraGroups = !state.repShowExtraGroups;
        render();
      } else if (act === 'toggleGroupChip') {
        const next = applyGroupSelection(
          { selectedGroupIds: state.repGroupIds, multiSelectGroups: state.multiSelectGroups },
          { type: 'click', groupId: actEl.dataset.id, ctrlOrMeta: Boolean(e.ctrlKey || e.metaKey) }
        );
        state.repGroupIds = next.selectedGroupIds;
        state.multiSelectGroups = next.multiSelectGroups;
        render();
      } else if (act === 'viewFullGroupInExam') {
        state.repGrade = 'all';
        render();
      } else if (act === 'resetColumns') {
        resetColPrefs();
        render();
        toast('סדר ורוחב העמודות אופסו');
      } else if (act === 'clearSearch') {
        state.searchQuery = '';
        state.selectedStudentId = '';
        state.searchOpen = false;
        state.searchActiveIdx = -1;
        render({ autoFocusSearch: true });
      } else if (act === 'pickStudent') {
        const picked = studentById(actEl.dataset.id);
        state.selectedStudentId = actEl.dataset.id;
        if (picked) state.searchQuery = picked.name;
        state.searchOpen = false;
        state.searchActiveIdx = -1;
        render();
      } else if (act === 'openStudent') {
        state.selectedStudentId = actEl.dataset.id;
        state.searchQuery = studentById(actEl.dataset.id)?.name || '';
        state.searchOpen = false;
        state.searchActiveIdx = -1;
        state.tab = 'search';
        render();
        window.scrollTo({ top: 0, behavior: 'auto' });
      } else if (act === 'copyMatrix') {
        copyText(buildMatrixPlainText(), actEl);
      } else if (act === 'copyHomeroom') {
        copyText(buildHomeroomPlainText(), actEl);
      } else if (act === 'copyStudentCurrent') {
        const txt = buildCurrentStudentPlainText();
        if (txt) copyText(txt, actEl);
      } else if (act === 'printView') {
        window.print();
      }
    });

    document.addEventListener('input', e => {
      if (e.target.id === 'acSearchInput') {
        state.searchQuery = e.target.value;
        state.selectedStudentId = '';
        state.searchOpen = Boolean(e.target.value.trim());
        state.searchActiveIdx = -1;
        renderSearchTab($('acMain'));
      }
    });

    document.addEventListener('keydown', e => {
      if (e.target.id !== 'acSearchInput' || !state.searchOpen) return;
      const matches = Engine.searchStudents(state.snapshot, state.searchQuery.trim(), 'all').slice(0, 25);
      if (e.key === 'Escape') {
        e.preventDefault();
        state.searchOpen = false;
        state.searchActiveIdx = -1;
        renderSearchTab($('acMain'));
      } else if (matches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        state.searchActiveIdx = state.searchActiveIdx < 0
          ? (e.key === 'ArrowDown' ? 0 : matches.length - 1)
          : (state.searchActiveIdx + delta + matches.length) % matches.length;
        renderSearchTab($('acMain'));
      } else if (matches.length && e.key === 'Enter') {
        e.preventDefault();
        const chosen = matches[state.searchActiveIdx >= 0 ? state.searchActiveIdx : 0];
        if (chosen) {
          state.selectedStudentId = chosen.id;
          state.searchQuery = chosen.name;
          state.searchOpen = false;
          state.searchActiveIdx = -1;
          renderSearchTab($('acMain'));
        }
      }
    });

    document.addEventListener('change', e => {
      const id = e.target.id;
      if (id === 'repGrade') {
        state.repGrade = e.target.value;
        state.repGroupIds = [];
        state.multiSelectGroups = false;
        state.repShowExtraGroups = false;
        render();
      } else if (id === 'repExtraSubject') {
        if (e.target.value) {
          state.repSelection = e.target.value;
          state.repGroupIds = [];
          state.multiSelectGroups = false;
          state.repShowExtraGroups = false;
          render();
        }
      } else if (id === 'repHideEmpty') {
        state.repHideEmpty = e.target.checked;
        render();
      } else if (id === 'repRowPerStudent') {
        state.repRowPerStudent = e.target.checked;
        render();
      } else if (id === 'hrGrade') {
        state.hrGrade = e.target.value;
        state.hrHomeroom = 'all';
        render();
      } else if (id === 'hrHomeroom') {
        state.hrHomeroom = e.target.value;
        render();
      } else if (id === 'hrCategory') {
        state.hrCategory = e.target.value;
        render();
      } else if (id === 'hrShowAllCols') {
        state.hrShowAllCols = e.target.checked;
        render();
      } else if (id === 'acRememberMe') {
        state.rememberMe = e.target.checked;
      }
    });
  }

  async function handleSignIn() {
    if (!fbAuth) return;
    const rememberEl = $('acRememberMe');
    if (rememberEl) state.rememberMe = Boolean(rememberEl.checked);
    state.authError = '';
    state.authErrorKind = 'error';
    render();
    try {
      const persistence = resolveAuthPersistence(state.rememberMe, firebase.auth?.Auth?.Persistence);
      if (persistence && typeof fbAuth.setPersistence === 'function') {
        await fbAuth.setPersistence(persistence);
      }
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters(buildGoogleAuthProviderParams());
      try {
        await fbAuth.signInWithPopup(provider);
      } catch (popupErr) {
        if (popupErr?.code === 'auth/operation-not-supported-in-this-environment') {
          await fbAuth.signInWithRedirect(provider);
          return;
        }
        throw popupErr;
      }
    } catch (err) {
      const info = classifyAuthError(err);
      state.authError = info.message;
      state.authErrorKind = info.kind;
      render();
    }
  }

  async function handleSignOut() {
    if (unsubSnapshot) { unsubSnapshot(); unsubSnapshot = null; }
    state.user = null;
    state.snapshot = null;
    state.loading = false;
    state.error = '';
    if (fbAuth) await fbAuth.signOut().catch(() => {});
    render();
  }

  async function isAllowedStaffUser(user) {
    if (!user || !user.email || user.emailVerified !== true) return false;
    if (isOrgEmail(user.email)) return true;
    if (!fbDb) return false;
    try {
      const snap = await fbDb.collection('allowedUsers').doc(user.email.trim().toLowerCase()).get();
      return Boolean(snap && snap.exists && snap.data()?.active !== false);
    } catch {
      return false;
    }
  }

  function subscribeSnapshot() {
    if (unsubSnapshot) { unsubSnapshot(); unsubSnapshot = null; }
    state.loading = true;
    state.error = '';
    render();
    unsubSnapshot = fbDb.collection(SNAPSHOT_COLLECTION).doc(SNAPSHOT_DOC).onSnapshot(doc => {
      state.loading = false;
      state.error = '';
      state.snapshot = doc.exists ? Engine.hydrateSnapshot(doc.data()) : null;
      render({ autoFocusSearch: state.tab === 'search' });
    }, err => {
      state.loading = false;
      state.error = err?.code === 'permission-denied'
        ? `דף ההתאמות לצוות פתוח לחשבון בית הספר (@${ORG_DOMAIN}) בלבד.`
        : (err?.message || 'שגיאה בקריאת נתוני ההתאמות');
      render();
    });
  }

  async function initFirebase() {
    if (!window.firebase || !window.FIREBASE_CONFIG) {
      state.authReady = true;
      state.loading = false;
      state.authError = 'הגדרות החיבור למערכת אינן זמינות.';
      render();
      return;
    }
    try {
      const PORTAL_APP_NAME = 'accommodationsPortal';
      const app = firebase.apps.find(a => a.name === PORTAL_APP_NAME)
        || firebase.initializeApp(window.FIREBASE_CONFIG, PORTAL_APP_NAME);
      fbAuth = app.auth();
      fbDb = app.firestore();

      fbAuth.onAuthStateChanged(async user => {
        state.authReady = true;
        if (!user) {
          if (unsubSnapshot) { unsubSnapshot(); unsubSnapshot = null; }
          state.user = null;
          state.snapshot = null;
          state.loading = false;
          render();
          return;
        }
        const ok = await isAllowedStaffUser(user);
        if (!ok) {
          const email = user.email || '';
          await fbAuth.signOut().catch(() => {});
          state.user = null;
          state.snapshot = null;
          state.loading = false;
          state.authErrorKind = 'error';
          state.authError = email
            ? `נכנסת עם החשבון ${email}. יש לבחור בחשבון המוסדי (@${ORG_DOMAIN}). במקרה של תקלה אחרי הזדהות אחידה, נסו לפתוח את הקישור בגלישה בסתר.`
            : `יש לבחור בחשבון המוסדי (@${ORG_DOMAIN}). במקרה של תקלה אחרי הזדהות אחידה, נסו לפתוח את הקישור בגלישה בסתר.`;
          render();
          return;
        }
        state.user = user;
        state.authError = '';
        state.authErrorKind = 'error';
        subscribeSnapshot();
      });
    } catch (err) {
      state.authReady = true;
      state.loading = false;
      state.authError = err?.message || 'החיבור לשרת נכשל';
      render();
    }
  }

  function start() {
    bindEvents();
    render();
    initFirebase();
  }

  document.addEventListener('DOMContentLoaded', start);
})(typeof window !== 'undefined' ? window : globalThis);
