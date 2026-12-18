(function () {
  'use strict';

  const Engine = window.AccommodationsEngine;
  const SNAPSHOT_COLLECTION = 'accommodationsPortal';
  const SNAPSHOT_DOC = 'index';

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
      overlay.className = 'xl-pin-overlay';
      overlay.innerHTML = `<div class="xl-pin-card" role="dialog" aria-modal="true" aria-labelledby="pinTitle">
        <h2 id="pinTitle" style="margin:0 0 6px;color:#1b365d;font-size:16px;">קוד גישה</h2>
        <p style="margin:0;color:#475569;font-size:12.5px;">יש להזין קוד בן 4 ספרות לצפייה בהתאמות</p>
        <input id="pinInput" class="xl-pin-input" type="password" inputmode="numeric" maxlength="4" autocomplete="off" aria-label="קוד גישה בן 4 ספרות">
        <p id="pinError" style="color:#b91c1c;font-size:12px;min-height:1.2em;margin:0 0 10px;"></p>
        <button id="pinSubmit" type="button" class="xl-btn xl-btn-primary" style="width:100%;height:36px;">כניסה</button>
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
    tab: isDesktop() ? 'report' : 'search', // 'report' | 'search' | 'group'
    snapshot: null,
    loading: true,
    error: '',
    // Tab: report (Excel Matrix)
    repGrade: 'all',
    repCategory: Engine.OFFICIAL_CATEGORIES[0], // 'רבי מלל'
    repScope: 'all', // 'all' | 'class:<homeroom>' | 'group:<groupId>'
    repHideEmpty: false,
    // Tab: search
    searchQuery: '',
    searchGrade: 'all',
    searchCategory: 'all', // 'all' | one of 5 official categories
    selectedStudentId: '',
    // Tab: group / class
    grpGrade: 'all',
    grpCategory: Engine.OFFICIAL_CATEGORIES[0],
    grpScope: 'all', // 'all' | 'class:<homeroom>' | 'group:<groupId>'
    grpShowAll: false
  };

  let toastTimer = null;
  function toast(msg) {
    const el = $('xlToast');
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
    const badge = $('xlUpdatedBadge');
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

  function buildScopeSelectMarkup(grade, category, selectedScope) {
    const homerooms = availableHomerooms(grade);
    const groups = Engine.groupsForCategory(state.snapshot, { grade, category });
    const validKeys = new Set([
      'all',
      ...homerooms.map(([k]) => `class:${k}`),
      ...groups.map(g => `group:${g.id}`)
    ]);
    const effective = validKeys.has(selectedScope) ? selectedScope : 'all';

    let html = `<option value="all"${effective === 'all' ? ' selected' : ''}>${grade === 'all' ? 'כל השכבות והקבוצות' : 'כל השכבה'}</option>`;
    if (homerooms.length) {
      html += `<optgroup label="כיתות אם">`;
      for (const [key, label] of homerooms) {
        const val = `class:${key}`;
        html += `<option value="${esc(val)}"${effective === val ? ' selected' : ''}>${esc(label)}</option>`;
      }
      html += `</optgroup>`;
    }
    if (groups.length) {
      html += `<optgroup label="קבוצות לימוד (משו״ב)">`;
      for (const g of groups) {
        const val = `group:${g.id}`;
        html += `<option value="${esc(val)}"${effective === val ? ' selected' : ''}>${esc(g.label)}</option>`;
      }
      html += `</optgroup>`;
    }
    return { html, effective, homerooms, groups };
  }

  function scopeDisplayLabel(scope, grade, homerooms, groups) {
    if (scope === 'all') return grade === 'all' ? 'הכל' : 'כל השכבה';
    if (scope.startsWith('class:')) {
      const k = scope.slice(6);
      return homerooms.find(([id]) => id === k)?.[1] || k;
    }
    if (scope.startsWith('group:')) {
      const id = scope.slice(6);
      return groups.find(g => g.id === id)?.label || id;
    }
    return 'הכל';
  }

  function scopeToFilterArgs(scope) {
    if (scope.startsWith('class:')) return { homeroom: scope.slice(6), groupId: 'all' };
    if (scope.startsWith('group:')) return { homeroom: 'all', groupId: scope.slice(6) };
    return { homeroom: 'all', groupId: 'all' };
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

  // ==================== TAB 1 (Desktop Default): Excel Matrix Report ====================
  function renderReportTab(host) {
    const grades = availableGrades();
    const scopeInfo = buildScopeSelectMarkup(state.repGrade, state.repCategory, state.repScope);
    state.repScope = scopeInfo.effective;
    const scopeArgs = scopeToFilterArgs(state.repScope);

    const matrix = Engine.buildExcelMatrix(state.snapshot, {
      grade: state.repGrade,
      category: state.repCategory,
      homeroom: scopeArgs.homeroom,
      groupId: scopeArgs.groupId,
      hideEmpty: state.repHideEmpty
    });

    const gradeText = state.repGrade === 'all' ? 'כל השכבות' : Engine.gradeLabel(state.repGrade);
    const scopeText = scopeDisplayLabel(state.repScope, state.repGrade, scopeInfo.homerooms, scopeInfo.groups);
    const statusText = `שכבה: ${gradeText} | מקצוע: ${state.repCategory} | כיתה/קבוצה: ${scopeText}`;
    const updatedText = formatDate(state.snapshot?.updatedAt);
    const displayRows = Math.max(matrix.rowCount, 1);

    host.innerHTML = `
      <div class="xl-sheet-banner">
        <span>דוח ריכוז התאמות שכבתי למבחן | כלי עבודה לרכזי מקצוע ומשגיחים (A4 לרוחב)</span>
        <span class="xl-sheet-banner-sub">תיכון אתגרי העתיד</span>
      </div>

      <div class="xl-print-meta">
        <span><strong>סטטוס סינון:</strong> ${esc(statusText)}</span>
        <span class="tabular"><strong>נבחנים זכאים:</strong> ${matrix.eligibleStudentsCount} | <strong>התאמות מוקצות:</strong> ${matrix.totalAllocationsCount} | <strong>עודכן:</strong> ${esc(updatedText)}</span>
      </div>

      <div class="xl-ribbon xl-no-print">
        <div class="xl-ribbon-row">
          <div class="xl-cell xl-cell-label">בחר שכבה</div>
          <div class="xl-cell">
            <select id="repGrade" class="xl-select" aria-label="בחר שכבה">
              ${selectOptions([['all', 'כל השכבות'], ...grades.map(g => [g, Engine.gradeLabel(g)])], state.repGrade)}
            </select>
          </div>
          <div class="xl-cell xl-cell-label">מקצוע המבחן</div>
          <div class="xl-cell">
            <select id="repCategory" class="xl-select" aria-label="מקצוע המבחן (5 קטגוריות משרד החינוך)">
              ${selectOptions(Engine.OFFICIAL_CATEGORIES.map(c => [c, c]), state.repCategory)}
            </select>
          </div>
          <div class="xl-cell xl-cell-kpi">
            סה״כ נבחנים זכאים: <span class="xl-kpi-num">${matrix.eligibleStudentsCount}</span>
          </div>
          <div class="xl-cell xl-cell-kpi">
            סה״כ התאמות מוקצות: <span class="xl-kpi-num">${matrix.totalAllocationsCount}</span>
          </div>
          <div class="xl-cell" style="margin-inline-start:auto;gap:8px;border-left:0;">
            <label class="xl-check">
              <input type="checkbox" id="repHideEmpty"${state.repHideEmpty ? ' checked' : ''}>
              <span>הסתר עמודות ריקות</span>
            </label>
            <button type="button" class="xl-btn" data-act="copyMatrix">העתק</button>
            <button type="button" class="xl-btn xl-btn-primary" data-act="printView">🖨️ הדפסה לרוחב (PDF)</button>
          </div>
        </div>
        <div class="xl-ribbon-row">
          <div class="xl-cell xl-cell-label">בחר כיתה / קבוצה</div>
          <div class="xl-cell">
            <select id="repScope" class="xl-select xl-select-wide" aria-label="בחר כיתה או קבוצת לימוד">
              ${scopeInfo.html}
            </select>
          </div>
          <div class="xl-cell xl-cell-grow" style="border-left:0;justify-content:space-between;flex-wrap:wrap;">
            <span class="xl-status-line"><strong>סטטוס סינון:</strong> ${esc(statusText)}</span>
            <span class="xl-status-line tabular">עודכן לאחרונה: ${esc(updatedText)}</span>
          </div>
        </div>
      </div>

      ${matrix.columns.length === 0 ? `
        <div class="xl-notice">
          <strong>אין התאמות להצגה בסינון הנוכחי</strong>
          <span>נסו לבטל את "הסתר עמודות ריקות" או להרחיב את השכבה/הקבוצה.</span>
        </div>
      ` : `
        <div class="xl-table-wrap">
          <table class="xl-table" aria-label="מטריצת התאמות שכבתי">
            <thead>
              <tr>
                <th class="xl-col-num" scope="col">#</th>
                ${matrix.columns.map(col => `
                  <th scope="col" class="${col.isExtra ? 'xl-extra-th' : ''}">
                    <div>${esc(col.title)}</div>
                    <span class="xl-col-count">${col.cells.length}</span>
                  </th>
                `).join('')}
              </tr>
            </thead>
            <tbody>
              ${Array.from({ length: displayRows }, (_, rowIdx) => `
                <tr>
                  <td class="xl-col-num">${rowIdx + 1}</td>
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
                      <button type="button" class="xl-student-btn" data-act="openStudent" data-id="${esc(s.id)}">${esc(s.name)}</button>${s.homeroomLabel ? `<span class="xl-student-cls">(${esc(s.homeroomLabel)})</span>` : ''}
                    </td>`;
                  }).join('')}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    `;
  }

  // ==================== TAB 2 (Mobile Default): Student Search ====================
  function renderSearchTab(host) {
    const grades = availableGrades();
    const matches = state.searchQuery.trim()
      ? Engine.searchStudents(state.snapshot, state.searchQuery, state.searchGrade)
      : [];

    let activeStudent = studentById(state.selectedStudentId);
    if (matches.length === 1) activeStudent = matches[0];

    const focused = host.contains(document.activeElement) && document.activeElement.id === 'xlSearchInput'
      ? [document.activeElement.selectionStart, document.activeElement.selectionEnd]
      : null;

    const categoryFilter = state.searchCategory;
    const configured = state.snapshot?.configuredClusters || {};
    const filteredAccs = activeStudent
      ? (activeStudent.accommodations || []).filter(a =>
          categoryFilter === 'all' || Engine.matchesCategory(a, categoryFilter, configured))
      : [];

    host.innerHTML = `
      <div class="xl-sheet-banner">
        <span>${activeStudent ? `כרטיס התאמות חניך · ${esc(activeStudent.name)}` : 'איתור חניך · התאמות לבחינות'}</span>
        <span class="xl-sheet-banner-sub">תיכון אתגרי העתיד</span>
      </div>

      ${activeStudent ? `
        <div class="xl-print-meta">
          <span><strong>חניך/ה:</strong> ${esc(activeStudent.name)} (${esc(activeStudent.homeroomLabel || '')})</span>
          <span class="tabular"><strong>קטגוריה:</strong> ${esc(categoryFilter === 'all' ? 'כל הקטגוריות' : categoryFilter)} | <strong>עודכן:</strong> ${esc(formatDate(state.snapshot?.updatedAt))}</span>
        </div>
      ` : ''}

      <div class="xl-search-box xl-no-print">
        <div class="xl-search-input-wrap">
          <input id="xlSearchInput" class="xl-search-input" type="search" value="${esc(state.searchQuery)}"
            placeholder="הקלד שם פרטי, שם משפחה (בכל סדר) או ת.ז..." autocomplete="off" aria-label="חיפוש חניך לפי שם או ת.ז">
          <button type="button" class="xl-search-clear" data-act="clearSearch" aria-label="ניקוי חיפוש"${state.searchQuery ? '' : ' hidden'}>×</button>
        </div>
        <div class="xl-cell">
          <select id="xlSearchGrade" class="xl-select" aria-label="סינון לפי שכבה">
            ${selectOptions([['all', 'כל השכבות'], ...grades.map(g => [g, `שכבה ${Engine.gradeLabel(g)}`])], state.searchGrade)}
          </select>
        </div>
        <div class="xl-cell" style="border-left:0;">
          <select id="xlSearchCategory" class="xl-select" aria-label="סינון לפי קטגוריית מבחן">
            ${selectOptions([['all', 'כל הקטגוריות'], ...Engine.OFFICIAL_CATEGORIES.map(c => [c, c])], state.searchCategory)}
          </select>
        </div>
      </div>

      ${!state.searchQuery.trim() && !activeStudent ? `
        <div class="xl-notice">
          <strong>חיפוש חניך מהיר</strong>
          <span>התחילו להקליד שם פרטי, שם משפחה או מספר ת.ז לצפייה בכל ההתאמות המאושרות.</span>
        </div>
      ` : ''}

      ${state.searchQuery.trim() && matches.length === 0 ? `
        <div class="xl-notice">
          <strong>לא נמצאו חניכים התואמים לחיפוש</strong>
          <span>בדקו את האיות או העבירו את סינון השכבה ל"כל השכבות".</span>
        </div>
      ` : ''}

      ${matches.length > 1 ? `
        <div class="xl-data-table-wrap xl-no-print">
          <table class="xl-data-table" aria-label="תוצאות חיפוש חניכים">
            <thead>
              <tr>
                <th>שם חניך/ה</th>
                <th style="width:120px;">שכבה / כיתה</th>
                <th style="width:120px;">התאמות</th>
              </tr>
            </thead>
            <tbody>
              ${matches.slice(0, 30).map(s => {
                const count = s.accommodations?.length || 0;
                return `<tr>
                  <td><button type="button" class="xl-student-btn" data-act="pickStudent" data-id="${esc(s.id)}"><strong>${esc(s.name)}</strong></button></td>
                  <td class="tabular">${esc([s.grade ? Engine.gradeLabel(s.grade) : '', s.homeroomLabel].filter(Boolean).join(' · '))}</td>
                  <td class="tabular">${count ? `<strong>${count}</strong> התאמות` : 'ללא התאמות'}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}

      ${activeStudent ? `
        <div class="xl-ribbon xl-no-print" style="margin-top:10px;">
          <div class="xl-ribbon-row">
            <div class="xl-cell xl-cell-label">חניך/ה</div>
            <div class="xl-cell"><strong>${esc(activeStudent.name)}</strong></div>
            <div class="xl-cell xl-cell-label">כיתה</div>
            <div class="xl-cell tabular">${esc(activeStudent.homeroomLabel || 'לא שויך')}</div>
            <div class="xl-cell xl-cell-kpi">התאמות מוצגות: <span class="xl-kpi-num">${filteredAccs.length}</span></div>
            <div class="xl-cell" style="margin-inline-start:auto;gap:6px;border-left:0;">
              <button type="button" class="xl-btn" data-act="copyStudent" data-id="${esc(activeStudent.id)}">העתק</button>
              <button type="button" class="xl-btn xl-btn-primary" data-act="printView">🖨️ הדפס כרטיס</button>
            </div>
          </div>
        </div>

        ${filteredAccs.length ? `
          <div class="xl-data-table-wrap">
            <table class="xl-data-table" aria-label="פירוט התאמות חניך">
              <thead>
                <tr>
                  <th class="xl-col-num">#</th>
                  <th>סוג ההתאמה</th>
                  <th>מקצועות / אשכול</th>
                  <th>מקור / אישור</th>
                </tr>
              </thead>
              <tbody>
                ${filteredAccs.map((a, i) => `
                  <tr>
                    <td class="xl-col-num">${i + 1}</td>
                    <td><strong>${esc(a.type || a.category)}</strong></td>
                    <td>${(a.subjects || []).map(s => `<span class="xl-tag">${esc(s)}</span>`).join('')}</td>
                    <td>${esc(a.source || '—')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : `
          <div class="xl-calm-box">
            ${activeStudent.accommodations?.length
              ? `אין לחניך/ה התאמות ספציפיות לקטגוריה "${esc(categoryFilter)}" (יש ${activeStudent.accommodations.length} התאמות בקטגוריות אחרות — בחרו "כל הקטגוריות").`
              : 'לא רשומות התאמות מאושרות לחניך/ה.'}
          </div>
        `}
      ` : ''}
    `;

    if (focused && $('xlSearchInput')) {
      const inp = $('xlSearchInput');
      inp.focus({ preventScroll: true });
      inp.setSelectionRange(focused[0], focused[1]);
    }
  }

  // ==================== TAB 3: By Class / Study Group ====================
  function renderGroupTab(host) {
    const grades = availableGrades();
    const scopeInfo = buildScopeSelectMarkup(state.grpGrade, state.grpCategory, state.grpScope);
    state.grpScope = scopeInfo.effective;
    const scopeArgs = scopeToFilterArgs(state.grpScope);

    const records = Engine.filterStudentsWithAccommodations(state.snapshot, {
      grade: state.grpGrade,
      category: state.grpCategory,
      homeroom: scopeArgs.homeroom,
      groupId: scopeArgs.groupId,
      showAllAccommodations: state.grpShowAll
    });

    const gradeText = state.grpGrade === 'all' ? 'כל השכבות' : Engine.gradeLabel(state.grpGrade);
    const scopeText = scopeDisplayLabel(state.grpScope, state.grpGrade, scopeInfo.homerooms, scopeInfo.groups);
    const statusText = `שכבה: ${gradeText} | מקצוע: ${state.grpCategory} | כיתה/קבוצה: ${scopeText}`;

    host.innerHTML = `
      <div class="xl-sheet-banner">
        <span>התאמות לפי כיתה / קבוצת לימוד</span>
        <span class="xl-sheet-banner-sub">${esc(scopeText)}</span>
      </div>

      <div class="xl-print-meta">
        <span><strong>סטטוס סינון:</strong> ${esc(statusText)}</span>
        <span class="tabular"><strong>נבחנים זכאים:</strong> ${records.length} | <strong>עודכן:</strong> ${esc(formatDate(state.snapshot?.updatedAt))}</span>
      </div>

      <div class="xl-ribbon xl-no-print">
        <div class="xl-ribbon-row">
          <div class="xl-cell xl-cell-label">בחר שכבה</div>
          <div class="xl-cell">
            <select id="grpGrade" class="xl-select" aria-label="בחר שכבה">
              ${selectOptions([['all', 'כל השכבות'], ...grades.map(g => [g, Engine.gradeLabel(g)])], state.grpGrade)}
            </select>
          </div>
          <div class="xl-cell xl-cell-label">מקצוע המבחן</div>
          <div class="xl-cell">
            <select id="grpCategory" class="xl-select" aria-label="מקצוע המבחן (5 קטגוריות משרד החינוך)">
              ${selectOptions(Engine.OFFICIAL_CATEGORIES.map(c => [c, c]), state.grpCategory)}
            </select>
          </div>
          <div class="xl-cell xl-cell-label">בחר כיתה / קבוצה</div>
          <div class="xl-cell">
            <select id="grpScope" class="xl-select xl-select-wide" aria-label="בחר כיתה או קבוצת לימוד">
              ${scopeInfo.html}
            </select>
          </div>
        </div>
        <div class="xl-ribbon-row">
          <div class="xl-cell xl-cell-kpi">
            נבחנים עם התאמות: <span class="xl-kpi-num">${records.length}</span>
          </div>
          <div class="xl-cell">
            <label class="xl-check">
              <input type="checkbox" id="grpShowAll"${state.grpShowAll ? ' checked' : ''}>
              <span>הצג את כל ההתאמות של החניך</span>
            </label>
          </div>
          <div class="xl-cell" style="margin-inline-start:auto;gap:6px;border-left:0;">
            <button type="button" class="xl-btn" data-act="copyGroup">העתק רשימה</button>
            <button type="button" class="xl-btn xl-btn-primary" data-act="printView">🖨️ הדפסה</button>
          </div>
        </div>
      </div>

      ${records.length === 0 ? `
        <div class="xl-notice">
          <strong>אין חניכים עם התאמות בסינון שנבחר</strong>
          <span>נסו לבחור קבוצה אחרת או לסמן "הצג את כל ההתאמות של החניך".</span>
        </div>
      ` : `
        <div class="xl-data-table-wrap">
          <table class="xl-data-table" aria-label="רשימת חניכים עם התאמות">
            <thead>
              <tr>
                <th class="xl-col-num">#</th>
                <th style="width:24%;">שם חניך/ה</th>
                <th style="width:12%;">כיתה</th>
                <th>התאמות מאושרות</th>
              </tr>
            </thead>
            <tbody>
              ${records.map(({ student, accommodations }, i) => `
                <tr>
                  <td class="xl-col-num">${i + 1}</td>
                  <td><button type="button" class="xl-student-btn" data-act="openStudent" data-id="${esc(student.id)}"><strong>${esc(student.name)}</strong></button></td>
                  <td class="tabular">${esc(student.homeroomLabel || '')}</td>
                  <td>${accommodations.map(a => `<span class="xl-tag">${esc(a.type || a.category)}</span>`).join('')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    `;
  }

  function buildMatrixPlainText() {
    const scopeArgs = scopeToFilterArgs(state.repScope);
    const matrix = Engine.buildExcelMatrix(state.snapshot, {
      grade: state.repGrade,
      category: state.repCategory,
      homeroom: scopeArgs.homeroom,
      groupId: scopeArgs.groupId,
      hideEmpty: state.repHideEmpty
    });
    const lines = [
      `דוח ריכוז התאמות שכבתי למבחן | ${state.repCategory} | ${state.repGrade === 'all' ? 'כל השכבות' : Engine.gradeLabel(state.repGrade)}`,
      `סה״כ נבחנים זכאים: ${matrix.eligibleStudentsCount} | סה״כ התאמות מוקצות: ${matrix.totalAllocationsCount}`,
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

  function buildStudentPlainText(student) {
    const header = `${student.name}${student.homeroomLabel ? ` (${student.homeroomLabel})` : ''}`;
    if (!student.accommodations?.length) return `${header}\nלא רשומות התאמות מאושרות לחניך/ה.`;
    return `${header}\n${student.accommodations.map(a =>
      `- ${a.type || a.category}${a.subjects?.length ? ` (${a.subjects.join(', ')})` : ''}${a.source ? ` [${a.source}]` : ''}`
    ).join('\n')}`;
  }

  function buildGroupPlainText() {
    const scopeArgs = scopeToFilterArgs(state.grpScope);
    const records = Engine.filterStudentsWithAccommodations(state.snapshot, {
      grade: state.grpGrade,
      category: state.grpCategory,
      homeroom: scopeArgs.homeroom,
      groupId: scopeArgs.groupId,
      showAllAccommodations: state.grpShowAll
    });
    const lines = [`התאמות (${state.grpCategory}) — סה״כ ${records.length} חניכים`, ''];
    for (const { student, accommodations } of records) {
      lines.push(`• ${student.name}${student.homeroomLabel ? ` (${student.homeroomLabel})` : ''} — ${accommodations.map(a => a.type || a.category).join(', ')}`);
    }
    return lines.join('\n').trim();
  }

  function render() {
    updateHeaderBadge();
    document.querySelectorAll('.xl-tab').forEach(btn => {
      btn.setAttribute('aria-selected', String(btn.dataset.tab === state.tab));
    });
    const host = $('xlMain');
    if (!host) return;

    if (state.loading) {
      host.innerHTML = `<div class="xl-notice"><strong>טוען נתוני התאמות...</strong><span>רגע אחד, הגיליון נטען.</span></div>`;
      return;
    }
    if (state.error) {
      host.innerHTML = `<div class="xl-notice"><strong>לא ניתן לטעון כרגע את הנתונים</strong><span>${esc(state.error)}</span></div>`;
      return;
    }
    if (!state.snapshot || !Array.isArray(state.snapshot.students) || state.snapshot.students.length === 0) {
      host.innerHTML = `<div class="xl-notice"><strong>תמצית ההתאמות טרם פורסמה מהדשבורד</strong><span>יש לפתוח את הדשבורד הראשי ולרענן את נתוני המשו״ב או ההתאמות.</span></div>`;
      return;
    }

    if (state.tab === 'report') renderReportTab(host);
    else if (state.tab === 'search') renderSearchTab(host);
    else renderGroupTab(host);
  }

  function bindEvents() {
    document.addEventListener('click', e => {
      const tabBtn = e.target.closest('.xl-tab');
      if (tabBtn) {
        state.tab = tabBtn.dataset.tab;
        render();
        window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }

      const actEl = e.target.closest('[data-act]');
      if (!actEl) return;
      const act = actEl.dataset.act;

      if (act === 'clearSearch') {
        state.searchQuery = '';
        state.selectedStudentId = '';
        render();
        $('xlSearchInput')?.focus();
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
      } else if (act === 'copyStudent') {
        const s = studentById(actEl.dataset.id);
        if (s) copyText(buildStudentPlainText(s));
      } else if (act === 'copyGroup') {
        copyText(buildGroupPlainText());
      } else if (act === 'printView') {
        window.print();
      }
    });

    document.addEventListener('input', e => {
      if (e.target.id === 'xlSearchInput') {
        state.searchQuery = e.target.value;
        state.selectedStudentId = '';
        renderSearchTab($('xlMain'));
      }
    });

    document.addEventListener('change', e => {
      const id = e.target.id;
      if (id === 'repGrade') { state.repGrade = e.target.value; state.repScope = 'all'; render(); }
      else if (id === 'repCategory') { state.repCategory = e.target.value; state.repScope = 'all'; render(); }
      else if (id === 'repScope') { state.repScope = e.target.value; render(); }
      else if (id === 'repHideEmpty') { state.repHideEmpty = e.target.checked; render(); }
      else if (id === 'xlSearchGrade') { state.searchGrade = e.target.value; render(); }
      else if (id === 'xlSearchCategory') { state.searchCategory = e.target.value; render(); }
      else if (id === 'grpGrade') { state.grpGrade = e.target.value; state.grpScope = 'all'; render(); }
      else if (id === 'grpCategory') { state.grpCategory = e.target.value; state.grpScope = 'all'; render(); }
      else if (id === 'grpScope') { state.grpScope = e.target.value; render(); }
      else if (id === 'grpShowAll') { state.grpShowAll = e.target.checked; render(); }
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
