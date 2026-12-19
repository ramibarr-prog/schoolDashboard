(function (root) {
  'use strict';

  const Engine = (typeof window !== 'undefined' && window.AccommodationsEngine)
    || (typeof require === 'function' ? require('./accommodationsEngine.js') : null);

  const SNAPSHOT_COLLECTION = 'accommodationsPortal';
  const SNAPSHOT_DOC = 'index';

  /**
   * Pure builder for the student-by-row × accommodation-by-column ✓ matrix
   * used in the "לפי כיתה / קבוצה" tab.
   */
  function buildStudentCheckMatrix(records, { showAllColumns = false } = {}) {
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

    const allCols = fixedCols.map(title => ({ title, count: colCounts.get(title), isExtra: false }));
    if (extraCount > 0) {
      allCols.push({ title: extraTitle, count: extraCount, isExtra: true });
    }

    const columns = showAllColumns ? allCols : allCols.filter(c => c.count > 0);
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

  const state = {
    tab: isDesktop() ? 'report' : 'search', // 'report' | 'group' | 'search'
    snapshot: null,
    loading: true,
    error: '',
    // Tab: report (13-column Excel sheet)
    repGrade: '', // defaults to first available grade once snapshot loads
    repCategory: Engine.OFFICIAL_CATEGORIES[0],
    repScope: 'all', // 'all' | 'subject:<mashovSubject>' | 'class:<homeroom>'
    repGroupId: 'all', // 'all' | '<groupId>' (active only when repScope starts with 'subject:')
    repHideEmpty: false,
    // Tab: group (✓ checkmark Excel matrix)
    grpGrade: 'all',
    grpCategory: Engine.OFFICIAL_CATEGORIES[0],
    grpScope: 'all', // 'all' | 'subject:<mashovSubject>' | 'class:<homeroom>'
    grpGroupId: 'all',
    grpShowAllCols: false,
    grpShowAllAccs: false,
    // Tab: search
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
      if (s.grade) grades.add(Engine.normGrade(s.grade));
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

  function resolveCascadeState({ grade, category, scope, groupId }) {
    const subjects = Engine.subjectsForCategory(state.snapshot, { grade, category });
    const homerooms = availableHomerooms(grade);
    const validScopes = new Set([
      'all',
      ...subjects.map(s => `subject:${s}`),
      ...homerooms.map(([k]) => `class:${k}`)
    ]);
    const effectiveScope = validScopes.has(scope) ? scope : 'all';
    const selectedSubject = effectiveScope.startsWith('subject:') ? effectiveScope.slice(8) : '';
    const selectedHomeroom = effectiveScope.startsWith('class:') ? effectiveScope.slice(6) : '';
    const subjectGroups = selectedSubject
      ? Engine.groupsForSubject(state.snapshot, { grade, category, subject: selectedSubject })
      : [];
    const effectiveGroupId = selectedSubject && subjectGroups.some(g => g.id === groupId)
      ? groupId
      : 'all';

    let scopeHtml = `<option value="all"${effectiveScope === 'all' ? ' selected' : ''}>${grade === 'all' ? 'כל השכבות' : 'כל השכבה'}</option>`;
    if (subjects.length) {
      scopeHtml += `<optgroup label="לפי מקצוע (משו״ב)">`;
      for (const s of subjects) {
        const val = `subject:${s}`;
        scopeHtml += `<option value="${esc(val)}"${effectiveScope === val ? ' selected' : ''}>${esc(s)}</option>`;
      }
      scopeHtml += `</optgroup>`;
    }
    if (homerooms.length) {
      scopeHtml += `<optgroup label="לפי כיתת אם">`;
      for (const [key, label] of homerooms) {
        const val = `class:${key}`;
        scopeHtml += `<option value="${esc(val)}"${effectiveScope === val ? ' selected' : ''}>${esc(label)}</option>`;
      }
      scopeHtml += `</optgroup>`;
    }

    let groupHtml = '';
    if (selectedSubject) {
      groupHtml = `<option value="all"${effectiveGroupId === 'all' ? ' selected' : ''}>כל קבוצות ${esc(selectedSubject)}</option>`;
      for (const g of subjectGroups) {
        const lbl = Engine.formatGroupLabel(g, { omitSubject: true }) || selectedSubject;
        groupHtml += `<option value="${esc(g.id)}"${effectiveGroupId === g.id ? ' selected' : ''}>${esc(lbl)}</option>`;
      }
    }

    const activeGroupObj = effectiveGroupId !== 'all'
      ? subjectGroups.find(g => g.id === effectiveGroupId)
      : null;
    const homeroomLabel = selectedHomeroom
      ? (homerooms.find(([k]) => k === selectedHomeroom)?.[1] || selectedHomeroom)
      : '';

    const statusParts = [
      `שכבה: ${grade === 'all' ? 'כל השכבות' : Engine.gradeLabel(grade)}`,
      `אשכול: ${category}`
    ];
    if (selectedSubject) {
      statusParts.push(`מקצוע: ${selectedSubject}`);
      if (activeGroupObj) {
        statusParts.push(`קבוצה: ${Engine.formatGroupLabel(activeGroupObj, { omitSubject: true })}`);
      } else {
        statusParts.push(`קבוצה: כל הקבוצות`);
      }
    } else if (homeroomLabel) {
      statusParts.push(`כיתת אם: ${homeroomLabel}`);
    } else {
      statusParts.push(grade === 'all' ? 'היקף: כל השכבות' : 'היקף: כל השכבה');
    }

    const activeGroupGrades = Array.isArray(activeGroupObj?.gradeKeys) && activeGroupObj.gradeKeys.length
      ? activeGroupObj.gradeKeys
      : (Array.isArray(activeGroupObj?.grades) ? activeGroupObj.grades : []);
    const otherGrades = activeGroupObj && grade !== 'all'
      ? activeGroupGrades.filter(gr => Engine.normGrade(gr) !== Engine.normGrade(grade))
      : [];

    return {
      effectiveScope,
      effectiveGroupId,
      selectedSubject,
      selectedHomeroom,
      subjectGroups,
      activeGroupObj,
      otherGrades,
      scopeHtml,
      groupHtml,
      statusLine: statusParts.join(' | '),
      filterArgs: {
        grade,
        category,
        homeroom: selectedHomeroom || 'all',
        mashovSubject: selectedSubject || 'all',
        groupId: effectiveGroupId
      }
    };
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
          <button type="button" class="ac-mode-btn" role="tab" data-tab="report" aria-selected="${state.tab === 'report'}">דו״ח התאמות שכבתי</button>
          <button type="button" class="ac-mode-btn" role="tab" data-tab="group" aria-selected="${state.tab === 'group'}">לפי כיתה / קבוצה</button>
          <button type="button" class="ac-mode-btn" role="tab" data-tab="search" aria-selected="${state.tab === 'search'}">איתור חניך</button>
        </div>
      </div>
    `;
  }

  // ==================== TAB 1 (Desktop Default): 13-Column Excel Matrix ====================
  function renderReportTab(host) {
    const grades = availableGrades();
    if (!state.repGrade || (grades.length && !grades.includes(state.repGrade))) {
      state.repGrade = grades[grades.length - 1] || 'all';
    }

    const cascade = resolveCascadeState({
      grade: state.repGrade,
      category: state.repCategory,
      scope: state.repScope,
      groupId: state.repGroupId
    });
    state.repScope = cascade.effectiveScope;
    state.repGroupId = cascade.effectiveGroupId;

    const matrix = Engine.buildExcelMatrix(state.snapshot, {
      ...cascade.filterArgs,
      hideEmpty: state.repHideEmpty
    });

    const updatedText = formatDate(state.snapshot?.updatedAt);
    const displayRows = Math.max(matrix.rowCount, 1);

    host.innerHTML = `
      <div class="ac-print-header">
        <h2>תיכון אתגרי העתיד · דוח התאמות שכבתי</h2>
        <p>${esc(cascade.statusLine)} | נבחנים זכאים: ${matrix.eligibleStudentsCount} | התאמות מוקצות: ${matrix.totalAllocationsCount} | עודכן: ${esc(updatedText)}</p>
      </div>

      ${topShellMarkup({ showActions: true, copyAct: 'copyMatrix', printLabel: '🖨️ הדפסה לרוחב (PDF)' })}

      <div class="ac-filter-pill">
        <div class="ac-filter-group">
          <span class="ac-filter-label">שכבה</span>
          <select id="repGrade" class="ac-pill-select" aria-label="בחר שכבה">
            ${selectOptions(grades.length ? grades.map(g => [g, Engine.gradeLabel(g)]) : [['all', 'כל השכבות']], state.repGrade)}
          </select>
        </div>
        <span class="ac-filter-sep" aria-hidden="true"></span>
        <div class="ac-filter-group">
          <span class="ac-filter-label">אשכול התאמות</span>
          <select id="repCategory" class="ac-pill-select" aria-label="אשכול התאמות (5 קטגוריות משרד החינוך)">
            ${selectOptions(Engine.OFFICIAL_CATEGORIES.map(c => [c, c]), state.repCategory)}
          </select>
        </div>
        <span class="ac-filter-sep" aria-hidden="true"></span>
        <div class="ac-filter-group">
          <span class="ac-filter-label">מקצוע / כיתת אם</span>
          <select id="repScope" class="ac-pill-select ac-pill-select-wide" aria-label="סינון לפי מקצוע או כיתת אם">
            ${cascade.scopeHtml}
          </select>
        </div>
        ${cascade.selectedSubject ? `
          <span class="ac-filter-sep" aria-hidden="true"></span>
          <div class="ac-filter-group">
            <span class="ac-filter-label">קבוצת לימוד</span>
            <select id="repGroupId" class="ac-pill-select ac-pill-select-wide" aria-label="סינון לפי קבוצת לימוד">
              ${cascade.groupHtml}
            </select>
          </div>
        ` : ''}
      </div>

      <div class="ac-subbar">
        <div class="ac-metrics">
          <span class="ac-kpi-pill is-primary">נבחנים זכאים <span>${matrix.eligibleStudentsCount}</span></span>
          <span class="ac-kpi-pill is-sage">התאמות מוקצות <span>${matrix.totalAllocationsCount}</span></span>
          <label class="ac-check">
            <input type="checkbox" id="repHideEmpty"${state.repHideEmpty ? ' checked' : ''}>
            <span>הסתר עמודות ריקות</span>
          </label>
        </div>
        <span class="ac-status-caption">
          ${esc(cascade.statusLine)}
          ${cascade.otherGrades.length ? ` · <span style="color:#355747;">קבוצה רב-שכבתית (כוללת גם ${esc(cascade.otherGrades.map(g => Engine.gradeLabel(g)).join(', '))})</span> <button type="button" class="ac-student-link" style="font-size:0.78rem;text-decoration:underline;" data-act="viewFullGroup" data-category="${esc(state.repCategory)}" data-subject="${esc(cascade.selectedSubject)}" data-group="${esc(cascade.effectiveGroupId)}">הצג את כלל חניכי הקבוצה</button>` : ''}
        </span>
      </div>

      ${matrix.eligibleStudentsCount === 0 && cascade.activeGroupObj ? `
        <div class="ac-calm-empty">
          לא רשומות התאמות מאושרות בקבוצה זו עבור אשכול ${esc(state.repCategory)}.
        </div>
      ` : matrix.columns.length === 0 ? `
        <div class="ac-notice">
          <strong>אין התאמות להצגה בסינון הנוכחי</strong>
          <span>נסו לבטל את "הסתר עמודות ריקות" או להרחיב את השכבה/המקצוע.</span>
        </div>
      ` : `
        <div class="ac-table-card">
          <div class="ac-table-scroll">
            <table class="ac-grid-table is-matrix" aria-label="דו״ח התאמות שכבתי">
              <thead>
                <tr>
                  <th class="ac-col-num" scope="col">#</th>
                  ${matrix.columns.map(col => `
                    <th scope="col">${esc(col.title)} <span class="ac-col-count">(${col.cells.length})</span></th>
                  `).join('')}
                </tr>
              </thead>
              <tbody>
                ${Array.from({ length: displayRows }, (_, rowIdx) => `
                  <tr>
                    <td class="ac-col-num">${rowIdx + 1}</td>
                    ${matrix.columns.map(col => {
                      const cell = col.cells[rowIdx];
                      if (!cell) return '<td></td>';
                      const s = cell.student;
                      const sources = [...new Set(cell.accommodations.map(a => a.source).filter(Boolean))].join(' · ');
                      const types = [...new Set(cell.accommodations.map(a => a.type).filter(Boolean))].join(', ');
                      const tip = [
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

  // ==================== TAB 2: By Class / Group (Clean ✓ Excel Matrix) ====================
  function renderGroupTab(host) {
    const grades = availableGrades();
    const cascade = resolveCascadeState({
      grade: state.grpGrade,
      category: state.grpCategory,
      scope: state.grpScope,
      groupId: state.grpGroupId
    });
    state.grpScope = cascade.effectiveScope;
    state.grpGroupId = cascade.effectiveGroupId;

    const records = Engine.filterStudentsWithAccommodations(state.snapshot, {
      ...cascade.filterArgs,
      showAllAccommodations: state.grpShowAllAccs
    });

    const checkMatrix = buildStudentCheckMatrix(records, { showAllColumns: state.grpShowAllCols });
    const updatedText = formatDate(state.snapshot?.updatedAt);

    host.innerHTML = `
      <div class="ac-print-header">
        <h2>תיכון אתגרי העתיד · דוח התאמות לפי כיתה / קבוצה</h2>
        <p>${esc(cascade.statusLine)} | נבחנים זכאים: ${checkMatrix.eligibleStudentsCount} | התאמות מוקצות: ${checkMatrix.totalAllocationsCount} | עודכן: ${esc(updatedText)}</p>
      </div>

      ${topShellMarkup({ showActions: true, copyAct: 'copyGroup', printLabel: '🖨️ הדפסה לרוחב (PDF)' })}

      <div class="ac-filter-pill">
        <div class="ac-filter-group">
          <span class="ac-filter-label">שכבה</span>
          <select id="grpGrade" class="ac-pill-select" aria-label="בחר שכבה">
            ${selectOptions([['all', 'כל השכבות'], ...grades.map(g => [g, Engine.gradeLabel(g)])], state.grpGrade)}
          </select>
        </div>
        <span class="ac-filter-sep" aria-hidden="true"></span>
        <div class="ac-filter-group">
          <span class="ac-filter-label">אשכול התאמות</span>
          <select id="grpCategory" class="ac-pill-select" aria-label="אשכול התאמות (5 קטגוריות משרד החינוך)">
            ${selectOptions(Engine.OFFICIAL_CATEGORIES.map(c => [c, c]), state.grpCategory)}
          </select>
        </div>
        <span class="ac-filter-sep" aria-hidden="true"></span>
        <div class="ac-filter-group">
          <span class="ac-filter-label">מקצוע / כיתת אם</span>
          <select id="grpScope" class="ac-pill-select ac-pill-select-wide" aria-label="סינון לפי מקצוע או כיתת אם">
            ${cascade.scopeHtml}
          </select>
        </div>
        ${cascade.selectedSubject ? `
          <span class="ac-filter-sep" aria-hidden="true"></span>
          <div class="ac-filter-group">
            <span class="ac-filter-label">קבוצת לימוד</span>
            <select id="grpGroupId" class="ac-pill-select ac-pill-select-wide" aria-label="סינון לפי קבוצת לימוד">
              ${cascade.groupHtml}
            </select>
          </div>
        ` : ''}
      </div>

      <div class="ac-subbar">
        <div class="ac-metrics">
          <span class="ac-kpi-pill is-primary">נבחנים זכאים <span>${checkMatrix.eligibleStudentsCount}</span></span>
          <span class="ac-kpi-pill is-sage">התאמות מוקצות <span>${checkMatrix.totalAllocationsCount}</span></span>
          <label class="ac-check">
            <input type="checkbox" id="grpShowAllCols"${state.grpShowAllCols ? ' checked' : ''}>
            <span>הצג את כל העמודות</span>
          </label>
          <label class="ac-check">
            <input type="checkbox" id="grpShowAllAccs"${state.grpShowAllAccs ? ' checked' : ''}>
            <span>הצג את כל ההתאמות של החניך</span>
          </label>
        </div>
        <span class="ac-status-caption">
          ${esc(cascade.statusLine)}
          ${cascade.otherGrades.length ? ` · <span style="color:#355747;">קבוצה רב-שכבתית (כוללת גם ${esc(cascade.otherGrades.map(g => Engine.gradeLabel(g)).join(', '))})</span> <button type="button" class="ac-student-link" style="font-size:0.78rem;text-decoration:underline;" data-act="viewFullGroup" data-category="${esc(state.grpCategory)}" data-subject="${esc(cascade.selectedSubject)}" data-group="${esc(cascade.effectiveGroupId)}">הצג את כלל חניכי הקבוצה</button>` : ''}
        </span>
      </div>

      ${checkMatrix.rows.length === 0 ? (cascade.activeGroupObj ? `
        <div class="ac-calm-empty">
          לא רשומות התאמות מאושרות בקבוצה זו עבור אשכול ${esc(state.grpCategory)}.
        </div>
      ` : `
        <div class="ac-notice">
          <strong>אין חניכים עם התאמות בסינון שנבחר</strong>
          <span>נסו לבחור מקצוע/קבוצה אחרת או לסמן "הצג את כל ההתאמות של החניך".</span>
        </div>
      `) : `
        <div class="ac-table-card">
          <div class="ac-table-scroll">
            <table class="ac-grid-table is-check-matrix" aria-label="מטריצת התאמות לפי חניך">
              <thead>
                <tr>
                  <th class="ac-col-num ac-sticky-num" scope="col">#</th>
                  <th class="is-right ac-sticky-name" scope="col">שם חניך/ה</th>
                  <th class="is-right ac-sticky-class" scope="col">כיתה</th>
                  ${checkMatrix.columns.map(col => `
                    <th scope="col">${esc(col.title)} <span class="ac-col-count">(${col.count})</span></th>
                  `).join('')}
                </tr>
              </thead>
              <tbody>
                ${checkMatrix.rows.map((row, idx) => `
                  <tr>
                    <td class="ac-col-num ac-sticky-num">${idx + 1}</td>
                    <td class="ac-sticky-name">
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

  // ==================== TAB 3 (Mobile Default): Prominent Search Card ====================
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

  function buildMatrixPlainText() {
    const cascade = resolveCascadeState({
      grade: state.repGrade,
      category: state.repCategory,
      scope: state.repScope,
      groupId: state.repGroupId
    });
    const matrix = Engine.buildExcelMatrix(state.snapshot, {
      ...cascade.filterArgs,
      hideEmpty: state.repHideEmpty
    });
    const lines = [
      `דוח ריכוז התאמות שכבתי | ${cascade.statusLine}`,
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

  function buildGroupPlainText() {
    const cascade = resolveCascadeState({
      grade: state.grpGrade,
      category: state.grpCategory,
      scope: state.grpScope,
      groupId: state.grpGroupId
    });
    const records = Engine.filterStudentsWithAccommodations(state.snapshot, {
      ...cascade.filterArgs,
      showAllAccommodations: state.grpShowAllAccs
    });
    const cm = buildStudentCheckMatrix(records, { showAllColumns: state.grpShowAllCols });
    const lines = [`התאמות | ${cascade.statusLine} — ${cm.eligibleStudentsCount} נבחנים`, ''];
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
    else if (state.tab === 'group') renderGroupTab(host);
    else renderSearchTab(host, { autoFocus: autoFocusSearch });
  }

  function bindEvents() {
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

      if (act === 'clearSearch') {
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
      } else if (act === 'viewFullGroup') {
        state.tab = 'group';
        state.grpGrade = 'all';
        state.grpCategory = actEl.dataset.category || state.grpCategory;
        state.grpScope = actEl.dataset.subject ? `subject:${actEl.dataset.subject}` : 'all';
        state.grpGroupId = actEl.dataset.group || 'all';
        render();
        window.scrollTo({ top: 0, behavior: 'auto' });
      } else if (act === 'copyMatrix') {
        copyText(buildMatrixPlainText());
      } else if (act === 'copyGroup') {
        copyText(buildGroupPlainText());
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
      if (id === 'repGrade') { state.repGrade = e.target.value; state.repScope = 'all'; state.repGroupId = 'all'; render(); }
      else if (id === 'repCategory') { state.repCategory = e.target.value; state.repScope = 'all'; state.repGroupId = 'all'; render(); }
      else if (id === 'repScope') { state.repScope = e.target.value; state.repGroupId = 'all'; render(); }
      else if (id === 'repGroupId') { state.repGroupId = e.target.value; render(); }
      else if (id === 'repHideEmpty') { state.repHideEmpty = e.target.checked; render(); }
      else if (id === 'grpGrade') { state.grpGrade = e.target.value; state.grpScope = 'all'; state.grpGroupId = 'all'; render(); }
      else if (id === 'grpCategory') { state.grpCategory = e.target.value; state.grpScope = 'all'; state.grpGroupId = 'all'; render(); }
      else if (id === 'grpScope') { state.grpScope = e.target.value; state.grpGroupId = 'all'; render(); }
      else if (id === 'grpGroupId') { state.grpGroupId = e.target.value; render(); }
      else if (id === 'grpShowAllCols') { state.grpShowAllCols = e.target.checked; render(); }
      else if (id === 'grpShowAllAccs') { state.grpShowAllAccs = e.target.checked; render(); }
      else if (id === 'acSearchGrade') { state.searchGrade = e.target.value; render(); }
      else if (id === 'acSearchCategory') { state.searchCategory = e.target.value; render(); }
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
