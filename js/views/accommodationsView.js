(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const options = (values, selected) => values.map(([value, label]) =>
    `<option value="${E(value)}"${value === selected ? ' selected' : ''}>${E(label)}</option>`).join('');
  const subjectTags = row => row.subjects.map(subject =>
    `<span class="accom-tag" title="${E(subject)}">${E(Accommodations.subjectLabel(subject))}</span>`).join(' ');
  const printTable = rows => `<table><thead><tr><th>חניך</th><th>כיתה</th><th>התאמה</th><th>מקצועות / קבוצה</th><th>מקור / סיבה</th></tr></thead><tbody>${rows.map(row =>
    `<tr><td>${E(row.trainee.name)}</td><td>${E(Config.classLabel(row.trainee.classKey))}</td><td>${E(row.type)}</td><td>${E(row.subjects.join(', '))}</td><td>${E(row.source)}</td></tr>`).join('')}</tbody></table>`;
  const showPrint = (html, report = false) => {
    const old = $('accomPrint');
    if (old) old.remove();
    const host = document.createElement('div');
    host.id = 'accomPrint';
    if (report) host.className = 'accom-report-print';
    host.dir = 'rtl';
    host.innerHTML = html;
    document.body.appendChild(host);
    document.body.classList.add('accom-printing');
    const cleanup = () => { document.body.classList.remove('accom-printing'); host.remove(); };
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
  };
  const date = value => {
    const timestamp = typeof value === 'number' ? value : Date.parse(value);
    return value && Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString('he-IL') : 'לא ידוע';
  };
  const status = () => {
    const s = Accommodations.state;
    const synced = s.configured ? `עודכן לאחרונה: ${E(date(s.lastSyncedAt || s.updatedAt))}${s.stale ? ' · נתונים שמורים במכשיר' : ''}` : '';
    if (s.loading) return `<p class="accom-status" role="status">טוען התאמות... ${synced}</p>`;
    if (s.error) return `<p class="accom-status" role="status">${synced}${synced ? ' · ' : ''}${E(s.error)} <button type="button" class="btn btn-ghost btn-sm" data-act="accomRefresh">נסה שוב</button></p>`;
    if (!s.configured) return '<p class="accom-status">גיליון ההתאמות טרם הוגדר או טרם נטען. <button type="button" class="btn btn-ghost btn-sm" data-act="accomRefresh">טעינת התאמות</button></p>';
    return `<p class="accom-status">${synced} <button type="button" class="btn btn-ghost btn-sm" data-act="accomRefresh">רענון התאמות</button></p>`;
  };
  const schoolGroups = () => [...Store.groups.values()].filter(g => g.inFile && g.subject);
  const reportSubject = app => {
    const state = app.state.accomReport;
    let selection = state.subject || '';
    if (selection.startsWith('school:')) selection = `cluster:${Accommodations.resolveAccommodationCluster(selection.slice(7))}`;
    if (!Config.ACCOMMODATION_CLUSTERS.some(cluster => selection === `cluster:${cluster}`)) {
      selection = `cluster:${Config.ACCOMMODATION_CLUSTERS[0]}`;
      state.subject = selection;
      state.scope = 'all';
    }
    state.subject = selection;
    if (selection.startsWith('cluster:')) {
      const cluster = selection.slice(8);
      return Config.ACCOMMODATION_CLUSTERS.includes(cluster) ? { name: cluster, cluster } : null;
    }
    return null;
  };
  const reportGroups = subject => {
    if (!subject || !subject.cluster) return [];
    return schoolGroups().filter(g => Accommodations.resolveAccommodationCluster(g.subject) === subject.cluster);
  };
  const reportModel = app => {
    const state = app.state.accomReport, subject = reportSubject(app), grade = app.state.filters.grade;
    const groups = reportGroups(subject), scope = state.scope;
    const selectedGroup = scope.startsWith('group:') ? groups.find(g => String(g.groupId) === scope.slice(6)) : null;
    const selectedClass = scope.startsWith('class:') ? scope.slice(6) : '';
    const invalidScope = scope.startsWith('group:') && !selectedGroup;
    const enrolled = new Set((selectedGroup ? [selectedGroup] : groups).flatMap(g => [...g.members]));
    const matchesSubject = row => row.appliesToAllSubjects || (subject && subject.cluster && row.subjects.some(s => {
      const value = Util.norm(s), wanted = Util.norm(subject.cluster);
      return value === wanted || value.startsWith(wanted + ':');
    }));
    const rows = Accommodations.matched(Store).matched.filter(row => {
      const t = row.trainee;
      if (!subject || invalidScope || !matchesSubject(row)) return false;
      if (grade !== 'all' && t.gradeKey !== grade) return false;
      if (scope === 'regular' && Config.isSpecialEdClass(t.classKey)) return false;
      if (selectedClass && t.classKey !== selectedClass) return false;
      if (selectedGroup && !enrolled.has(t.tz)) return false;
      return true;
    }).sort((a, b) => Util.ord(a.trainee.gradeKey) - Util.ord(b.trainee.gradeKey) ||
      natural(a.trainee.classKey, b.trainee.classKey) || natural(a.trainee.name, b.trainee.name));
    const extra = [...new Set(rows.map(r => r.category).filter(c => c && !Accommodations.categories.includes(c)))].sort(natural);
    const categories = [...Accommodations.categories, ...extra].map(name => {
      const students = new Map();
      rows.filter(r => r.category === name).forEach(row => {
        if (!students.has(row.trainee.tz)) students.set(row.trainee.tz, { trainee: row.trainee, names: new Set() });
        students.get(row.trainee.tz).names.add(row.accommodation);
      });
      return { name, students: [...students.values()] };
    });
    const scopeLabel = scope === 'all' ? 'הכל' : scope === 'regular' ? 'שכבה רגילה (ללא חנ"מ)' :
      selectedClass ? Config.classLabel(selectedClass) : selectedGroup ? [selectedGroup.name || selectedGroup.subject, selectedGroup.teacher].filter(Boolean).join(' · ') : 'בחירה לא תקינה';
    const statusLine = `שכבה: ${grade === 'all' ? 'הכל' : Util.gl(grade)} | מקצוע: ${subject ? subject.name : 'לא זמין'} (אשכול: ${subject && subject.cluster || 'כל המקצועות'}) | כיתה/קבוצה: ${scopeLabel}`;
    return { subject, groups, rows, categories, statusLine, people: new Set(rows.map(r => r.trainee.tz)).size,
      assignments: categories.reduce((sum, c) => sum + c.students.length, 0) };
  };
  const reportTable = (model, hideEmpty, printing = false) => {
    const categories = model.categories.filter(c => !hideEmpty || c.students.length);
    const heading = category => {
      const words = category.name.split(' '), last = words.pop();
      return `${E(words.join(' '))}${words.length ? ' ' : ''}<span class="accom-report-badge">${E(last)} (${category.students.length})</span>`;
    };
    const person = (trainee, names) => {
      const name = E(trainee.name), title = E([...names].join(' · '));
      return printing ? `<strong title="${title}">${name}</strong>` :
        `<button type="button" class="accom-name" data-act="openProfile" data-section="accommodations" data-tz="${E(trainee.tz)}" title="${title}">${name}</button>`;
    };
    const count = Math.max(0, ...categories.map(c => c.students.length));
    return `<table class="accom-report-table accom-report-categories"><thead><tr><th scope="col">#</th>${categories.map(c =>
      `<th scope="col">${heading(c)}</th>`).join('')}</tr></thead><tbody>${Array.from({ length: count }, (_, i) =>
      `<tr><td class="accom-report-number">${i + 1}</td>${categories.map(c => {
        const item = c.students[i];
        return `<td>${item ? `${person(item.trainee, item.names)} <span class="accom-report-class">${E(Config.classLabel(item.trainee.classKey))}</span>` : ''}</td>`;
      }).join('')}</tr>`).join('')}</tbody></table>`;
  };
  const unmatchedMarkup = () => {
    const unmatched = Accommodations.matched(Store).unmatched;
    const people = new Set(unmatched.map(row => row.id)).size;
    return people ? `<details class="accom-unmatched"><summary>${people} חניכים מגיליון ההתאמות שאינם במצבת הנוכחית</summary><ul>${unmatched.map(row =>
      `<li><bdi>${E(row.name || row.id)}</bdi> · <bdi>${E(row.id)}</bdi> · ${E(row.type)} · ${E(row.subjects.join(', '))} · ${E(row.source)}</li>`).join('')}</ul></details>` : '';
  };
  const collectSchoolSubjects = () => {
    const configured = Config.data.accommodationClusters || {};
    const groupSubjects = Store.groups instanceof Map
      ? [...Store.groups.values()].filter(g => g.inFile && g.subject).map(g => String(g.subject).trim())
      : [];
    const gradeSubjects = typeof Config.getRows === 'function'
      ? Config.getRows('gradesData').map(r => String(r?.subject || '').trim())
      : [];
    return [...new Set([...groupSubjects, ...gradeSubjects, ...Object.keys(configured)].filter(Boolean))].sort(natural);
  };
  const subjectMappingPanel = (isOpen = false) => {
    const categories = typeof AccommodationsEngine !== 'undefined'
      ? AccommodationsEngine.OFFICIAL_CATEGORIES
      : Config.ACCOMMODATION_CLUSTERS;
    const configured = Config.data.accommodationClusters || {};
    const overrideCount = Object.keys(configured).length;
    const subjects = collectSchoolSubjects();
    const buckets = new Map([...categories.map(c => [c, []]), ['', []]]);
    for (const subject of subjects) {
      const resolved = Accommodations.resolveAccommodationCluster(subject);
      const target = buckets.has(resolved) ? resolved : '';
      buckets.get(target).push(subject);
    }
    const unassignedCount = buckets.get('').length;
    const selectFor = (subject, current) => `<select class="inp" style="min-height:30px;padding:2px 6px;font-size:.8rem;" data-chg="accomClusterSetting" data-subject="${E(subject)}" aria-label="${E(`קטגוריית משרד החינוך עבור ${subject}`)}">
      ${[['', 'לא משויך'], ...categories.map(c => [c, c])].map(([val, lbl]) =>
        `<option value="${E(val)}"${current === val ? ' selected' : ''}>${E(lbl)}</option>`).join('')}</select>`;
    const card = (title, list, currentKey, highlight = false) => `<section style="background:${highlight ? '#fffbeb' : '#f8fafc'};border:1px solid ${highlight ? '#f59e0b' : '#cbd5e1'};border-radius:10px;padding:10px 12px;">
      <header style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;padding-bottom:6px;border-bottom:1px solid #e2e8f0;">
        <strong style="font-size:.88rem;color:#1b365d;">${E(title)}</strong>
        <span class="accom-tag">${list.length}</span>
      </header>
      ${list.length ? `<ul style="list-style:none;margin:0;padding:0;display:grid;gap:6px;">${list.map(subj => {
        const isOverridden = Object.prototype.hasOwnProperty.call(configured, subj);
        return `<li style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:.84rem;">
          <span>${E(subj)}${isOverridden ? ' <small style="color:#1d4ed8;font-weight:600;">(ידני)</small>' : ''}</span>
          ${selectFor(subj, currentKey)}
        </li>`;
      }).join('')}</ul>` : '<p style="margin:0;font-size:.8rem;color:#64748b;">אין מקצועות בקטגוריה זו.</p>'}
    </section>`;

    return `<details id="accomMappingPanel" class="accom-mapping-panel" style="margin-top:16px;background:#ffffff;border:1px solid #cbd5e1;border-radius:12px;padding:10px 14px;"${isOpen ? ' open' : ''}>
      <summary style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-weight:700;color:#1b365d;">
        <span>ניהול שיוך מקצועות לקטגוריות משרד החינוך (${subjects.length} מקצועות${unassignedCount ? ` · ${unassignedCount} לא משויכים` : ''}${overrideCount ? ` · ${overrideCount} עריכות ידניות` : ''})</span>
        <span style="font-size:.78rem;font-weight:500;color:#475569;">משפיע מיידית על הדו״ח ועל פורטל הצוות</span>
      </summary>
      <div style="margin-top:12px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
          <p style="margin:0;font-size:.83rem;color:#475569;">העבירו כל מקצוע משו״ב לאחת מ-5 הקטגוריות הרשמיות. השינוי נשמר בענן ומתעדכן אוטומטית בפורטל ההתאמות.</p>
          <button type="button" class="btn btn-ghost btn-sm" data-act="accomClustersReset"${overrideCount ? '' : ' disabled'}>איפוס לברירת מחדל</button>
        </div>
        ${subjects.length ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;">
          ${categories.map(c => card(c, buckets.get(c), c, false)).join('')}
          ${unassignedCount ? card('לא משויך', buckets.get(''), '', true) : ''}
        </div>` : '<p class="accom-empty">יש לייבא קבוצות לימוד או ציונים מהמשו״ב כדי לנהל את שיוך המקצועות.</p>'}
      </div>
    </details>`;
  };

  window.AccommodationsView = {
    render() {
      const host = $('accommodationsBody');
      if (!host) return;
      Accommodations.restore(this.cloudService ? this.cloudService() : CloudSync);
      const focused = host.contains(document.activeElement) ? document.activeElement : null;
      const mappingOpen = !!$('accomMappingPanel')?.open;
      const searchSelection = focused && focused.id === 'accomSearch' ? [focused.selectionStart, focused.selectionEnd] : null;
      const focusAct = focused && focused.dataset.act, focusValue = focused && focused.dataset.value, focusChange = focused && focused.dataset.chg;
      const report = this.state.accomReport;
      const tabs = `<div class="accom-toolbar" role="tablist" aria-label="תצוגות התאמות">
        <button type="button" class="accom-pill" role="tab" data-act="accomMode" data-value="search" aria-selected="${report.mode === 'search'}" aria-pressed="${report.mode === 'search'}">איתור מידע</button>
        <button type="button" class="accom-pill" role="tab" data-act="accomMode" data-value="report" aria-selected="${report.mode === 'report'}" aria-pressed="${report.mode === 'report'}">דוח היערכות למבחן</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="accomCopyPortalLink" style="margin-inline-start:auto;">העתק קישור לצוות</button></div>`;
      if (report.mode === 'report') {
        const model = reportModel(this), grade = this.state.filters.grade;
        const classes = Store.classes().filter(key => grade === 'all' || Util.parseClass('', key).gradeKey === grade);
        const groupOptions = model.groups.sort((a, b) => natural(a.name || a.subject, b.name || b.subject));
        host.innerHTML = `<div class="accom-page"><header><h2>התאמות בחינה</h2>${status()}</header>${tabs}
          <div class="accom-filters">
            <label>שכבה<select class="inp" data-chg="accomGrade">${options([['all', 'כל השכבות'], ...Util.GRADE_KEYS.map(g => [g, Util.gl(g)])], grade)}</select></label>
            <label>מקצוע המבחן<select class="inp" data-chg="accomReportSubject">${options(Config.ACCOMMODATION_CLUSTERS.map(c => [`cluster:${c}`, c]), report.subject)}</select></label>
            <label>כיתה / קבוצת לימוד<select class="inp" data-chg="accomReportScope">${options([['all', 'הכל'], ['regular', 'שכבה רגילה (ללא חנ"מ)'],
              ...classes.map(c => [`class:${c}`, Config.classLabel(c)]), ...groupOptions.map(g => [`group:${g.groupId}`, [g.name || g.subject, g.teacher].filter(Boolean).join(' · ')])], report.scope)}</select></label>
            <label class="accom-check"><input type="checkbox" data-chg="accomReportHideEmpty"${report.hideEmpty ? ' checked' : ''}> הסתר קטגוריות ריקות</label>
          </div>
          <p class="accom-report-status">${E(model.statusLine)}</p>
          <div class="accom-report-toolbar">
            <p class="accom-count" role="status">סה"כ נבחנים זכאים: ${model.people}</p>
            <button type="button" class="btn btn-ghost btn-sm accom-report-print-button" data-act="accomPrintReport"${!Accommodations.state.configured || Accommodations.state.loading ? ' disabled' : ''}>הדפסה לרוחב (A4 PDF)</button>
          </div>
          ${model.people || !report.hideEmpty ? `<div class="accom-report-wrap">${reportTable(model, report.hideEmpty)}</div>` : '<p class="accom-empty">אין התאמות להצגה בסינון הנוכחי.</p>'}
          ${unmatchedMarkup()}
          ${subjectMappingPanel(mappingOpen)}
        </div>`;
      } else {
      const st = this.state.accommodations;
      host.innerHTML = `<div class="accom-page">
        <header><h2>התאמות בחינה</h2>${status()}</header>${tabs}
        <div class="accom-search">
          <div class="accom-search-input">
            <input id="accomSearch" class="inp" type="search" value="${E(st.query)}" placeholder="הקלד שם חניך לחיפוש מהיר..." autocomplete="off" role="combobox" aria-label="חיפוש חניך לפי שם" aria-autocomplete="list" aria-expanded="false" aria-controls="accomSearchResults">
            <button type="button" class="accom-search-clear" data-act="accomSearchClear" aria-label="ניקוי החיפוש"${st.query ? '' : ' hidden'}>×</button>
          </div>
          <div id="accomResults"></div>
        </div>
        ${subjectMappingPanel(mappingOpen)}
      </div>`;
      this.renderAccommodationsResults();
      }
      if (focused && (focusAct || focusChange)) {
        const next = [...host.querySelectorAll('[data-act], [data-chg]')].find(el =>
          focusAct ? el.dataset.act === focusAct && el.dataset.value === focusValue : el.dataset.chg === focusChange);
        if (next) next.focus({ preventScroll: true });
      } else if (searchSelection && $('accomSearch')) {
        $('accomSearch').focus({ preventScroll: true });
        $('accomSearch').setSelectionRange(...searchSelection);
      }
    },
    renderResults() {
      const host = $('accomResults'), input = $('accomSearch'), st = this.state.accommodations;
      if (!host || !input) return;
      const selected = Store.trainees.get(st.selectedTz);
      const query = Util.norm(st.query).toLocaleLowerCase().trim();
      const matches = query && st.open ? [...Store.trainees.values()].filter(t => t.inRoster === true &&
        query.split(/\s+/).every(word => Util.norm(t.name).toLocaleLowerCase().includes(word)))
        .sort((a, b) => natural(a.name, b.name) || natural(a.classKey, b.classKey)) : [];
      const counts = new Map();
      if (matches.length) Accommodations.matched(Store).matched.forEach(row =>
        counts.set(row.trainee.tz, (counts.get(row.trainee.tz) || 0) + 1));
      const open = !!query && st.open;
      input.setAttribute('aria-expanded', String(open));
      if (open && matches[st.active]) input.setAttribute('aria-activedescendant', `accom-option-${st.active}`);
      else input.removeAttribute('aria-activedescendant');
      const clear = document.querySelector('[data-act="accomSearchClear"]');
      if (clear) clear.hidden = !st.query;
      host.innerHTML = `${open ? `<ul id="accomSearchResults" class="accom-search-results" role="listbox" aria-label="תוצאות חיפוש חניכים">${matches.map((t, i) =>
        `<li id="accom-option-${i}" role="option" aria-selected="${i === st.active}" data-act="accomSearchPick" data-tz="${E(t.tz)}"><strong>${E(t.name)}</strong><span>${E(Config.classLabel(t.classKey))}</span>${counts.has(t.tz) ? `<span class="accom-tag">${counts.get(t.tz)} התאמות</span>` : ''}</li>`).join('')}</ul>${matches.length ? '' : '<p class="accom-empty" role="status">לא נמצאו חניכים בשם זה.</p>'}` : ''}
        ${selected && selected.inRoster === true ? `<section class="accom-search-selected"><div class="accom-search-heading"><strong>${E(selected.name)} · ${E(Config.classLabel(selected.classKey))}</strong><button type="button" class="accom-link" data-act="openProfile" data-section="accommodations" data-tz="${E(selected.tz)}">פתח כרטיס חניך 360</button></div>${AccommodationsView.profileMarkup(selected)}</section>` : ''}`;
    },
    profileMarkup(trainee) {
      const rows = Accommodations.forTrainee(trainee.tz), tags = [...new Set(rows.flatMap(row => row.tags))];
      return `<div class="accom-profile">${status()}<div class="accom-profile-head"><strong>סה"כ ${rows.length} התאמות מאושרות</strong> ${tags.map(tag => `<span class="accom-tag">${E(tag)}</span>`).join(' ')}
        <button type="button" class="btn btn-ghost btn-sm" data-act="accomPrintProfile" data-tz="${E(trainee.tz)}">הדפסת כרטיס התאמות</button></div>
        ${rows.length ? `<ul>${rows.map(row => `<li><strong>${E(row.type)}</strong><div>${subjectTags(row)}</div>${row.source ? `<small>${E(row.source)}</small>` : ''}</li>`).join('')}</ul>` :
        '<p class="accom-empty">אין התאמות רשומות לחניך בגיליון הזמין.</p>'}</div>`;
    },
    selectTrainee(tz) {
      const trainee = Store.trainees.get(tz);
      if (!trainee || trainee.inRoster !== true) return;
      Object.assign(this.state.accommodations, { query: trainee.name, selectedTz: tz, active: -1, open: false });
      const input = $('accomSearch');
      if (input) input.value = trainee.name;
      this.renderAccommodationsResults();
    },
    searchKeydown(event) {
      const st = this.state.accommodations;
      if (!st.open) return;
      const items = [...document.querySelectorAll('#accomSearchResults [role="option"]')];
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); st.open = false; st.active = -1;
      } else if (items.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        st.active = st.active < 0 ? (event.key === 'ArrowDown' ? 0 : items.length - 1) :
          (st.active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      } else if (items.length && event.key === 'Enter') {
        event.preventDefault();
        return AccommodationsView.selectTrainee.call(this, items[Math.max(0, st.active)].dataset.tz);
      } else return;
      this.renderAccommodationsResults();
      const active = $('accom-option-' + st.active);
      if (active) active.scrollIntoView({ block: 'nearest' });
    },
    printProfile(el) {
      const trainee = Store.trainees.get(el.dataset.tz);
      if (!trainee) return;
      const rows = Accommodations.forTrainee(trainee.tz).map(row => ({ ...row, trainee }));
      showPrint(`<h1>כרטיס התאמות · ${E(trainee.name)}</h1><p>${E(Config.classLabel(trainee.classKey))} · עודכן לאחרונה: ${E(date(Accommodations.state.lastSyncedAt || Accommodations.state.updatedAt))}</p>${printTable(rows)}`);
    },
    printReport() {
      const model = reportModel(this);
      showPrint(`<h1>דוח היערכות למבחן</h1>${status()}<p>${E(model.statusLine)}</p><p>סה"כ נבחנים זכאים: ${model.people}</p>
        <p>הודפס: ${E(date(new Date().toISOString()))} · עודכן לאחרונה: ${E(date(Accommodations.state.lastSyncedAt || Accommodations.state.updatedAt))}</p>${reportTable(model, true, true)}`, true);
    },
    reportModel
  };
})();
