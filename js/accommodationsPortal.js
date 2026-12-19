(function (root) {
  'use strict';

  const Engine = (typeof window !== 'undefined' && window.AccommodationsEngine)
    || (typeof require === 'function' ? require('./accommodationsEngine.js') : null);

  const SNAPSHOT_COLLECTION = 'accommodationsPortal';
  const SNAPSHOT_DOC = 'index';
  const COL_PREFS_KEY = 'ac.portal.colPrefs.v1';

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

  const exportedApi = { buildStudentCheckMatrix };
  if (typeof module === 'object' && module.exports) {
    module.exports = exportedApi;
  }
  if (root) {
    root.AccommodationsPortal = exportedApi;
  }

  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  // תשתית רדומה לקוד 4 ספרות (עבור QR בכיתות בעתיד). כבויה כברירת מחדל.
  const PinGate = {
    enabled: false,
    expectedPin: '',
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
        <h2 id="pinTitle" style="margin:0 0 6px;color:#355747;font-size:1.1rem;">קוד גישה</h2>
        <p style="margin:0;color:#55665d;font-size:0.85rem;">יש להזין קוד בן 4 ספרות לצפייה בהתאמות</p>
        <input id="pinInput" class="ac-pin-input" type="password" inputmode="numeric" maxlength="4" autocomplete="off" aria-label="קוד גישה בן 4 ספרות">
        <p id="pinError" style="color:#b91c1c;font-size:0.8rem;min-height:1.2em;margin:0 0 10px;"></p>
        <button id="pinSubmit" type="button" class="ac-action-btn" style="width:100%;background:#355747;color:#fff;border-color:#355747;">כניסה</button>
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
      const label = cell.student.homeroomLabel
        ? `${cell.student.name} ${cell.student.homeroomLabel}`
        : cell.student.name;
      const w = measureTextPx(label, '600 12.5px Rubik, sans-serif') + 22;
      if (w > maxW) maxW = w;
    }
    return Math.max(110, Math.min(340, maxW));
  }

  function computeCheckColWidth(col) {
    const manual = Number(colPrefs.widths[col.key]);
    if (Number.isFinite(manual) && manual >= 72) return Math.round(manual);
    const headerW = measureTextPx(`${col.title} (${col.count})`, '700 12px Rubik, sans-serif') + 26;
    return Math.max(96, Math.min(260, headerW));
  }

  const state = {
    tab: isDesktop() ? 'report' : 'search', // 'report' | 'homeroom' | 'search'
    snapshot: null,
    loading: true,
    error: '',
    // Tab 1: דוח היערכות למבחן (Exam Prep — subjects & multi-select study groups ONLY)
    repGrade: '',
    repSelection: '', // 'subject:<mashovSubject>'
    repGroupIds: [],  // empty = all groups of selected subject
    repShowExtraGroups: false,
    repHideEmpty: false,
    // Tab 2: התאמות לפי כיתת אם (Homeroom — homerooms ONLY, no study groups)
    hrGrade: 'all',
    hrHomeroom: 'all',
    hrCategory: 'all', // 'all' (default: כל ההתאמות) | one of 5 official categories
    hrShowAllCols: false,
    // Tab 3: איתור חניך
    searchQuery: '',
    searchGrade: 'all',
    searchCategory: 'all',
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

  function updateHeaderBadge() {
    const badge = $('acUpdatedBadge');
    if (!badge) return;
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
    try { document.execCommand('copy'); toast('הועתק ללוח'); }
    catch { toast('לא ניתן להעתיק אוטומטית'); }
    ta.remove();
  }

  function studentById(id) {
    return (state.snapshot?.students || []).find(s => s.id === id) || null;
  }

  function topShellMarkup({ showActions = true, copyAct = '', printLabel = '🖨️ הדפסה לרוחב (PDF)' } = {}) {
    return `
      <div class="ac-heading">
        <div class="ac-heading-copy">
          <h1>התאמות לבחינות</h1>
          <p>5 אשכולות משרד החינוך · מעודכן אוטומטית מהמשו״ב</p>
        </div>
        ${showActions ? `
          <div class="ac-actions">
            <button type="button" class="ac-action-btn" data-act="${esc(copyAct)}">העתק</button>
            <button type="button" class="ac-action-btn" data-act="printView">${esc(printLabel)}</button>
          </div>
        ` : ''}
      </div>
      <div class="ac-tabs-row">
        <div class="ac-mode-bar" role="tablist" aria-label="תצוגות התאמות">
          <button type="button" class="ac-mode-btn" role="tab" data-tab="report" aria-selected="${state.tab === 'report'}">דוח היערכות למבחן</button>
          <button type="button" class="ac-mode-btn" role="tab" data-tab="homeroom" aria-selected="${state.tab === 'homeroom'}">התאמות לפי כיתת אם</button>
          <button type="button" class="ac-mode-btn" role="tab" data-tab="search" aria-selected="${state.tab === 'search'}">איתור חניך</button>
        </div>
      </div>
    `;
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

    // Per-group eligible counts so each chip displays its exact count (including 0)
    const groupCounts = new Map();
    for (const g of subjectGroups) {
      const cnt = Engine.filterStudentsWithAccommodations(state.snapshot, {
        grade,
        category: cluster,
        mashovSubject: selectedSubject,
        groupIds: [g.id]
      }).length;
      groupCounts.set(g.id, cnt);
    }

    const totalSubjectEligible = selectedSubject
      ? Engine.filterStudentsWithAccommodations(state.snapshot, {
          grade,
          category: cluster,
          mashovSubject: selectedSubject
        }).length
      : 0;

    const selectedGroupObjs = state.repGroupIds.length
      ? subjectGroups.filter(g => state.repGroupIds.includes(g.id))
      : [];

    const extraSelectedCount = extraGroups.filter(g => state.repGroupIds.includes(g.id)).length;

    // Multi-grade detection across selected group(s)
    const otherGradesSet = new Set();
    if (grade !== 'all' && selectedGroupObjs.length) {
      const curG = Engine.normGrade(grade);
      for (const g of selectedGroupObjs) {
        const gks = Array.isArray(g.gradeKeys) && g.gradeKeys.length ? g.gradeKeys : (g.grade ? [g.grade] : []);
        for (const k of gks) {
          const nk = Engine.normGrade(k);
          if (nk && nk !== curG) otherGradesSet.add(nk);
        }
      }
    }
    const otherGrades = [...otherGradesSet].sort((a, b) => Engine.gradeOrd(a) - Engine.gradeOrd(b));

    const gradeText = grade === 'all' ? 'כל השכבות' : Engine.gradeLabel(grade);
    const groupsSummaryText = selectedGroupObjs.length
      ? selectedGroupObjs.map(g => Engine.formatGroupLabel(g, { omitSubject: true })).join(' + ')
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
      groupCounts,
      totalSubjectEligible,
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
    const displayRows = Math.max(matrix.rowCount, 1);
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

    const renderGroupChip = g => {
      const selected = state.repGroupIds.includes(g.id);
      const cnt = exam.groupCounts.get(g.id) || 0;
      const lbl = Engine.formatGroupLabel(g, { omitSubject: true });
      return `<button type="button" class="ac-grp-chip${selected ? ' is-active' : ''}${cnt === 0 ? ' is-zero' : ''}" data-act="toggleGroupChip" data-id="${esc(g.id)}" aria-pressed="${selected}">
        <span class="ac-grp-chip-lbl">${esc(lbl)}</span><span class="ac-grp-badge">${cnt}</span>
      </button>`;
    };

    const colWidths = matrix.columns.map(col => computeMatrixColWidth(col));
    const showResetCols = hasCustomColPrefs();

    host.innerHTML = `
      <div class="ac-print-header">
        <h2>תיכון אתגרי העתיד · דוח היערכות למבחן · ${esc(exam.subjectTitle)}</h2>
        <p>${esc(exam.statusLine)} | נבחנים זכאים: ${matrix.eligibleStudentsCount} | התאמות מוקצות: ${matrix.totalAllocationsCount} | עודכן: ${esc(updatedText)}</p>
      </div>

      ${topShellMarkup({ showActions: true, copyAct: 'copyMatrix', printLabel: '🖨️ הדפסה לרוחב (PDF)' })}

      <div class="ac-filter-pill ac-exam-bar">
        <div class="ac-filter-group">
          <span class="ac-filter-label">שכבה</span>
          <select id="repGrade" class="ac-pill-select" aria-label="בחר שכבה">
            ${selectOptions([...grades.map(g => [g, Engine.gradeLabel(g)]), ['all', 'כל השכבות']], state.repGrade)}
          </select>
        </div>
        <span class="ac-filter-sep" aria-hidden="true"></span>
        <div class="ac-core-pills" role="group" aria-label="מקצועות ליבה">
          ${exam.catalog.core.map(item => {
            const active = exam.selectedSubject === item.subject;
            return `<button type="button" class="ac-core-pill${active ? ' is-active' : ''}" data-act="pickCoreSubject" data-subject="${esc(item.subject)}" aria-pressed="${active}">${esc(item.subject)}</button>`;
          }).join('')}
        </div>
        ${hasExtraSubjects ? `
          <div class="ac-filter-group ac-extra-subject-wrap">
            <select id="repExtraSubject" class="ac-pill-select ac-extra-select${extraDropdownValue ? ' is-active' : ''}" aria-label="מגמות ומקצועות נוספים">
              ${extraOptions}
            </select>
          </div>
        ` : ''}
      </div>

      ${exam.selectedSubject && exam.subjectGroups.length ? `
        <div class="ac-group-chips-block ac-no-print">
          <div class="ac-group-chips-strip" role="group" aria-label="קבוצות לימוד של ${esc(exam.selectedSubject)}">
            <button type="button" class="ac-grp-chip${state.repGroupIds.length === 0 ? ' is-active' : ''}" data-act="clearGroupSelection" aria-pressed="${state.repGroupIds.length === 0}">
              <span class="ac-grp-chip-lbl">כל הקבוצות</span><span class="ac-grp-badge">${exam.totalSubjectEligible}</span>
            </button>
            ${exam.primaryGroups.map(renderGroupChip).join('')}
            ${exam.extraGroups.length ? `
              <button type="button" class="ac-grp-more-btn${state.repShowExtraGroups || exam.extraSelectedCount ? ' is-open' : ''}" data-act="toggleExtraGroups" aria-expanded="${state.repShowExtraGroups}">
                קבוצות נוספות (${exam.extraGroups.length}${exam.extraSelectedCount ? ` · ${exam.extraSelectedCount}` : ''}) ${state.repShowExtraGroups ? '▴' : '▾'}
              </button>
            ` : ''}
          </div>
          ${exam.extraGroups.length && state.repShowExtraGroups ? `
            <div class="ac-group-chips-extra" role="group" aria-label="קבוצות נוספות">
              ${exam.extraGroups.map(renderGroupChip).join('')}
            </div>
          ` : ''}
        </div>
      ` : ''}

      <div class="ac-subbar">
        <div class="ac-metrics">
          <span class="ac-kpi-pill is-primary">נבחנים זכאים <span>${matrix.eligibleStudentsCount}</span></span>
          <span class="ac-kpi-pill is-sage">התאמות מוקצות <span>${matrix.totalAllocationsCount}</span></span>
          <span class="ac-kpi-pill is-sky">אשכול: ${esc(exam.cluster)}</span>
          <label class="ac-check">
            <input type="checkbox" id="repHideEmpty"${state.repHideEmpty ? ' checked' : ''}>
            <span>הסתר עמודות ריקות</span>
          </label>
          ${showResetCols ? `<button type="button" class="ac-reset-cols-btn" data-act="resetColumns">איפוס עמודות</button>` : ''}
        </div>
        <span class="ac-status-caption">
          ${exam.otherGrades.length ? `<span style="color:#355747;">קבוצה רב-שכבתית (כוללת גם ${esc(exam.otherGrades.map(g => Engine.gradeLabel(g)).join(', '))})</span> · <button type="button" class="ac-student-link" style="font-size:0.78rem;text-decoration:underline;" data-act="viewFullGroupInExam">הצג את כלל חניכי הקבוצה</button>` : esc(exam.groupsSummaryText)}
        </span>
      </div>

      ${matrix.eligibleStudentsCount === 0 && exam.selectedGroupObjs.length ? `
        <div class="ac-calm-empty">
          לא רשומות התאמות מאושרות בקבוצה שנבחרה עבור אשכול ${esc(exam.cluster)}.
        </div>
      ` : matrix.columns.length === 0 ? `
        <div class="ac-notice">
          <strong>אין התאמות להצגה בסינון הנוכחי</strong>
          <span>נסו לבטל את "הסתר עמודות ריקות" או להרחיב את השכבה/הקבוצות.</span>
        </div>
      ` : `
        <div class="ac-table-card">
          <div class="ac-table-scroll">
            <table class="ac-grid-table is-excel-sheet is-matrix" data-excel-table="report" aria-label="דוח היערכות למבחן">
              <colgroup>
                <col style="width:36px;">
                ${matrix.columns.map((col, i) => `<col data-col-key="${esc(col.key)}" style="width:${colWidths[i]}px;">`).join('')}
              </colgroup>
              <thead>
                <tr>
                  <th class="ac-col-num ac-sticky-num" scope="col">#</th>
                  ${matrix.columns.map(col => `
                    <th scope="col" draggable="true" data-col-key="${esc(col.key)}" class="ac-draggable-th">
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
                      const cell = col.cells[rowIdx];
                      if (!cell) return '<td></td>';
                      const s = cell.student;
                      const sources = [...new Set(cell.accommodations.map(a => a.source).filter(Boolean))].join(' · ');
                      const types = [...new Set(cell.accommodations.map(a => a.type).filter(Boolean))].join(', ');
                      const tip = [
                        s.name,
                        s.homeroomLabel ? `כיתה: ${s.homeroomLabel}` : '',
                        col.isExtra && types ? `התאמה: ${types}` : '',
                        sources ? `מקור: ${sources}` : ''
                      ].filter(Boolean).join(' | ');
                      return `<td title="${esc(tip)}">
                        <button type="button" class="ac-student-link" data-act="openStudent" data-id="${esc(s.id)}">${esc(s.name)}</button>${s.homeroomLabel ? `<span class="ac-student-cls">${esc(s.homeroomLabel)}</span>` : ''}
                      </td>`;
                    }).join('')}
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `}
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

    host.innerHTML = `
      <div class="ac-print-header">
        <h2>תיכון אתגרי העתיד · התאמות לפי כיתת אם</h2>
        <p>${esc(statusLine)} | נבחנים זכאים: ${checkMatrix.eligibleStudentsCount} | התאמות מוקצות: ${checkMatrix.totalAllocationsCount} | עודכן: ${esc(updatedText)}</p>
      </div>

      ${topShellMarkup({ showActions: true, copyAct: 'copyHomeroom', printLabel: '🖨️ הדפסה לרוחב (PDF)' })}

      <div class="ac-filter-pill">
        <div class="ac-filter-group">
          <span class="ac-filter-label">שכבה</span>
          <select id="hrGrade" class="ac-pill-select" aria-label="בחר שכבה">
            ${selectOptions([['all', 'כל השכבות'], ...grades.map(g => [g, Engine.gradeLabel(g)])], state.hrGrade)}
          </select>
        </div>
        <span class="ac-filter-sep" aria-hidden="true"></span>
        <div class="ac-filter-group">
          <span class="ac-filter-label">כיתת אם</span>
          <select id="hrHomeroom" class="ac-pill-select ac-pill-select-wide" aria-label="בחר כיתת אם">
            ${selectOptions([['all', 'כל הכיתות'], ...homerooms], state.hrHomeroom)}
          </select>
        </div>
        <span class="ac-filter-sep" aria-hidden="true"></span>
        <div class="ac-filter-group">
          <span class="ac-filter-label">אשכול התאמות</span>
          <select id="hrCategory" class="ac-pill-select" aria-label="סינון לפי אשכול התאמות">
            ${selectOptions([['all', 'כל ההתאמות'], ...Engine.OFFICIAL_CATEGORIES.map(c => [c, c])], state.hrCategory)}
          </select>
        </div>
      </div>

      <div class="ac-subbar">
        <div class="ac-metrics">
          <span class="ac-kpi-pill is-primary">נבחנים זכאים <span>${checkMatrix.eligibleStudentsCount}</span></span>
          <span class="ac-kpi-pill is-sage">התאמות מוקצות <span>${checkMatrix.totalAllocationsCount}</span></span>
          <label class="ac-check">
            <input type="checkbox" id="hrShowAllCols"${state.hrShowAllCols ? ' checked' : ''}>
            <span>הצג את כל העמודות</span>
          </label>
          ${showResetCols ? `<button type="button" class="ac-reset-cols-btn" data-act="resetColumns">איפוס עמודות</button>` : ''}
        </div>
        <span class="ac-status-caption">${esc(statusLine)}</span>
      </div>

      ${checkMatrix.rows.length === 0 ? `
        <div class="ac-calm-empty">
          לא רשומות התאמות מאושרות בסינון הכיתתי שנבחר.
        </div>
      ` : `
        <div class="ac-table-card">
          <div class="ac-table-scroll">
            <table class="ac-grid-table is-excel-sheet is-check-matrix" data-excel-table="homeroom" aria-label="מטריצת התאמות לפי כיתת אם">
              <colgroup>
                <col style="width:36px;">
                <col style="width:185px;">
                <col style="width:88px;">
                ${checkMatrix.columns.map((col, i) => `<col data-col-key="${esc(col.key)}" style="width:${colWidths[i]}px;">`).join('')}
              </colgroup>
              <thead>
                <tr>
                  <th class="ac-col-num ac-sticky-num" scope="col">#</th>
                  <th class="is-right ac-sticky-name" scope="col">שם חניך/ה</th>
                  <th class="is-right ac-sticky-class" scope="col">כיתה</th>
                  ${checkMatrix.columns.map(col => `
                    <th scope="col" draggable="true" data-col-key="${esc(col.key)}" class="ac-draggable-th">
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
                    <td class="ac-sticky-name" title="${esc(row.student.name)}">
                      <button type="button" class="ac-student-link" data-act="openStudent" data-id="${esc(row.student.id)}">${esc(row.student.name)}</button>
                    </td>
                    <td class="ac-sticky-class tabular">${esc(row.student.homeroomLabel || '')}</td>
                    ${checkMatrix.columns.map(col => {
                      const matched = row.cells.get(col.title);
                      if (!matched || !matched.length) {
                        return `<td class="ac-check-cell"><span class="ac-check-dash" aria-label="אין">–</span></td>`;
                      }
                      const details = matched.map(a => {
                        const subjs = (a.subjects || []).join(', ');
                        return [a.type || a.category, subjs ? `(${subjs})` : '', a.source ? `· ${a.source}` : ''].filter(Boolean).join(' ');
                      }).join(' | ');
                      return `<td class="ac-check-cell" title="${esc(details)}"><span class="ac-check-mark" aria-label="זכאי">✓</span></td>`;
                    }).join('')}
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `}
    `;
  }

  // ==================== TAB 3 (Mobile Default): איתור חניך ====================
  function renderSearchTab(host, { autoFocus = false } = {}) {
    const grades = availableGrades();
    const matches = state.searchQuery.trim()
      ? Engine.searchStudents(state.snapshot, state.searchQuery, state.searchGrade)
      : [];

    let activeStudent = studentById(state.selectedStudentId);
    if (matches.length === 1) activeStudent = matches[0];

    const focused = host.contains(document.activeElement) && document.activeElement.id === 'acSearchInput'
      ? [document.activeElement.selectionStart, document.activeElement.selectionEnd]
      : null;

    const categoryFilter = state.searchCategory;
    const configured = state.snapshot?.configuredClusters || {};
    const filteredAccs = activeStudent
      ? (activeStudent.accommodations || []).filter(a =>
          categoryFilter === 'all' || Engine.matchesCategory(a, categoryFilter, configured))
      : [];

    host.innerHTML = `
      <div class="ac-print-header">
        <h2>תיכון אתגרי העתיד · ${activeStudent ? `כרטיס התאמות · ${esc(activeStudent.name)}` : 'איתור חניך'}</h2>
        <p>${activeStudent ? `כיתה: ${esc(activeStudent.homeroomLabel || 'לא שויך')} | אשכול: ${esc(categoryFilter === 'all' ? 'כל האשכולות' : categoryFilter)} | ` : ''}עודכן: ${esc(formatDate(state.snapshot?.updatedAt))}</p>
      </div>

      ${topShellMarkup({ showActions: false })}

      <div class="ac-search-stage">
        <section class="ac-search-card ac-no-print" aria-label="איתור חניך">
          <div class="ac-search-field">
            <span class="ac-search-icon" aria-hidden="true">🔍</span>
            <input id="acSearchInput" class="ac-search-input-lg" type="search" value="${esc(state.searchQuery)}"
              placeholder="הקלידו שם חניך/ה או מספר ת.ז..." autocomplete="off" aria-label="חיפוש חניך לפי שם או מספר ת.ז">
            <button type="button" class="ac-search-clear-lg" data-act="clearSearch" aria-label="ניקוי חיפוש"${state.searchQuery ? '' : ' hidden'}>×</button>
          </div>
          <div class="ac-search-opt-filters">
            <label class="ac-opt-filter">
              <span>שכבה:</span>
              <select id="acSearchGrade" class="ac-opt-select" aria-label="סינון לפי שכבה">
                ${selectOptions([['all', 'כל השכבות'], ...grades.map(g => [g, Engine.gradeLabel(g)])], state.searchGrade)}
              </select>
            </label>
            <span class="ac-opt-dot" aria-hidden="true">·</span>
            <label class="ac-opt-filter">
              <span>אשכול התאמות:</span>
              <select id="acSearchCategory" class="ac-opt-select" aria-label="סינון לפי אשכול התאמות">
                ${selectOptions([['all', 'כל האשכולות'], ...Engine.OFFICIAL_CATEGORIES.map(c => [c, c])], state.searchCategory)}
              </select>
            </label>
          </div>
        </section>

        ${state.searchQuery.trim() && matches.length === 0 ? `
          <div class="ac-notice ac-search-results-wrap">
            <strong>לא נמצאו חניכים התואמים לחיפוש</strong>
            <span>בדקו את האיות או העבירו את סינון השכבה ל"כל השכבות".</span>
          </div>
        ` : ''}

        ${matches.length > 1 ? `
          <div class="ac-table-card ac-search-results-wrap ac-no-print">
            <div class="ac-table-scroll">
              <table class="ac-grid-table" aria-label="תוצאות חיפוש חניכים">
                <thead>
                  <tr>
                    <th class="is-right">שם חניך/ה</th>
                    <th class="is-right" style="width:130px;">שכבה / כיתה</th>
                    <th class="is-right" style="width:120px;">התאמות</th>
                  </tr>
                </thead>
                <tbody>
                  ${matches.slice(0, 30).map(s => {
                    const count = s.accommodations?.length || 0;
                    return `<tr>
                      <td><button type="button" class="ac-student-link" data-act="pickStudent" data-id="${esc(s.id)}">${esc(s.name)}</button></td>
                      <td class="tabular">${esc([s.grade ? Engine.gradeLabel(s.grade) : '', s.homeroomLabel].filter(Boolean).join(' · '))}</td>
                      <td class="tabular">${count ? `${count} התאמות` : 'ללא התאמות'}</td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : ''}

        ${activeStudent ? `
          <div class="ac-student-card-head ac-search-results-wrap ac-no-print">
            <div class="ac-metrics">
              <span class="ac-kpi-pill is-primary">${esc(activeStudent.name)}${activeStudent.homeroomLabel ? ` · ${esc(activeStudent.homeroomLabel)}` : ''}</span>
              <span class="ac-kpi-pill is-sage">התאמות מאושרות <span>${filteredAccs.length}</span></span>
            </div>
            <div class="ac-actions">
              <button type="button" class="ac-action-btn" data-act="copyStudentCurrent">העתק</button>
              <button type="button" class="ac-action-btn" data-act="printView">🖨️ הדפסת כרטיס</button>
            </div>
          </div>

          ${filteredAccs.length ? `
            <div class="ac-table-card ac-search-results-wrap">
              <div class="ac-table-scroll">
                <table class="ac-grid-table" aria-label="פירוט התאמות חניך">
                  <thead>
                    <tr>
                      <th class="ac-col-num" scope="col">#</th>
                      <th class="is-right" scope="col">התאמה מאושרת</th>
                      <th class="is-right" scope="col">מקצועות / אשכול</th>
                      <th class="is-right" scope="col">מקור</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${filteredAccs.map((a, i) => `
                      <tr>
                        <td class="ac-col-num">${i + 1}</td>
                        <td><strong>${esc(a.type || a.category)}</strong></td>
                        <td>${esc((a.subjects || []).join(', ') || '—')}</td>
                        <td>${esc(a.source || '—')}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          ` : `
            <div class="ac-calm-empty ac-search-results-wrap">
              ${activeStudent.accommodations?.length
                ? `אין לחניך/ה התאמות ספציפיות לאשכול "${esc(categoryFilter)}" (יש ${activeStudent.accommodations.length} התאמות באשכולות אחרים — בחרו "כל האשכולות").`
                : 'לא רשומות התאמות מאושרות לחניך/ה.'}
            </div>
          `}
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
  }

  // ==================== Plain Text Export ====================
  function buildMatrixPlainText() {
    const exam = resolveExamSelection(state.repGrade);
    const matrix = Engine.buildExcelMatrix(state.snapshot, {
      ...exam.filterArgs,
      hideEmpty: state.repHideEmpty,
      columnOrder: colPrefs.order
    });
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
    const matches = state.searchQuery.trim()
      ? Engine.searchStudents(state.snapshot, state.searchQuery, state.searchGrade)
      : [];
    const student = studentById(state.selectedStudentId) || (matches.length === 1 ? matches[0] : null);
    if (!student) return '';
    const header = `${student.name}${student.homeroomLabel ? ` (${student.homeroomLabel})` : ''}`;
    if (!student.accommodations?.length) return `${header}\nלא רשומות התאמות מאושרות לחניך/ה.`;
    return `${header}\n${student.accommodations.map(a =>
      `- ${a.type || a.category}${a.subjects?.length ? ` (${a.subjects.join(', ')})` : ''}${a.source ? ` [${a.source}]` : ''}`
    ).join('\n')}`;
  }

  function render({ autoFocusSearch = false } = {}) {
    updateHeaderBadge();
    const host = $('acMain');
    if (!host) return;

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
      const tabBtn = e.target.closest('.ac-mode-btn');
      if (tabBtn) {
        state.tab = tabBtn.dataset.tab;
        render({ autoFocusSearch: state.tab === 'search' });
        return;
      }

      const actEl = e.target.closest('[data-act]');
      if (!actEl) return;
      const act = actEl.dataset.act;

      if (act === 'pickCoreSubject') {
        state.repSelection = `subject:${actEl.dataset.subject}`;
        state.repGroupIds = [];
        state.repShowExtraGroups = false;
        render();
      } else if (act === 'clearGroupSelection') {
        state.repGroupIds = [];
        render();
      } else if (act === 'toggleExtraGroups') {
        state.repShowExtraGroups = !state.repShowExtraGroups;
        render();
      } else if (act === 'toggleGroupChip') {
        const gid = actEl.dataset.id;
        if (state.repGroupIds.includes(gid)) {
          state.repGroupIds = state.repGroupIds.filter(id => id !== gid);
        } else {
          state.repGroupIds = [...state.repGroupIds, gid];
        }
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
        render({ autoFocusSearch: true });
      } else if (act === 'pickStudent') {
        state.selectedStudentId = actEl.dataset.id;
        render();
      } else if (act === 'openStudent') {
        state.selectedStudentId = actEl.dataset.id;
        state.searchQuery = studentById(actEl.dataset.id)?.name || '';
        state.searchCategory = 'all';
        state.tab = 'search';
        render();
        window.scrollTo({ top: 0, behavior: 'auto' });
      } else if (act === 'copyMatrix') {
        copyText(buildMatrixPlainText());
      } else if (act === 'copyHomeroom') {
        copyText(buildHomeroomPlainText());
      } else if (act === 'copyStudentCurrent') {
        const txt = buildCurrentStudentPlainText();
        if (txt) copyText(txt);
      } else if (act === 'printView') {
        window.print();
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
      if (id === 'repGrade') {
        state.repGrade = e.target.value;
        state.repGroupIds = [];
        state.repShowExtraGroups = false;
        render();
      } else if (id === 'repExtraSubject') {
        if (e.target.value) {
          state.repSelection = e.target.value;
          state.repGroupIds = [];
          state.repShowExtraGroups = false;
          render();
        }
      } else if (id === 'repHideEmpty') {
        state.repHideEmpty = e.target.checked;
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
      } else if (id === 'acSearchGrade') {
        state.searchGrade = e.target.value;
        render();
      } else if (id === 'acSearchCategory') {
        state.searchCategory = e.target.value;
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
      if (!auth.currentUser) await auth.signInAnonymously();

      db.collection(SNAPSHOT_COLLECTION).doc(SNAPSHOT_DOC).onSnapshot(doc => {
        state.loading = false;
        state.error = '';
        state.snapshot = doc.exists ? Engine.hydrateSnapshot(doc.data()) : null;
        render({ autoFocusSearch: state.tab === 'search' });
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
})(typeof window !== 'undefined' ? window : globalThis);
