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
  const date = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('he-IL') : 'לא ידוע';
  const status = () => {
    const s = Accommodations.state;
    if (s.error) return `<p class="accom-status" role="status">${E(s.error)}${s.stale ? ' · מוצג מטמון קודם' : ''}</p>`;
    if (s.loading) return '<p class="accom-status" role="status">טוען התאמות...</p>';
    if (!s.configured) return '<p class="accom-status">גיליון ההתאמות טרם הוגדר או טרם נטען.</p>';
    return `<p class="accom-status">עדכון הגיליון: ${E(date(s.updatedAt))}</p>`;
  };
  const schoolGroups = () => [...Store.groups.values()].filter(g => g.inFile && g.subject);
  const mappedSubjects = () => Object.entries(Config.data.accommodationClusters)
    .filter(([name, cluster]) => name && Config.ACCOMMODATION_CLUSTERS.includes(cluster))
    .sort((a, b) => natural(a[0], b[0]));
  const reportSubject = app => {
    const state = app.state.accomReport, subjects = mappedSubjects();
    let selection = state.subject || '';
    if (!subjects.some(([name]) => selection === `school:${name}`) &&
        !Config.ACCOMMODATION_CLUSTERS.some(cluster => selection === `cluster:${cluster}`)) {
      selection = subjects.length ? `school:${subjects[0][0]}` : `cluster:${Config.ACCOMMODATION_CLUSTERS[0]}`;
      state.subject = selection;
      state.scope = 'all';
    }
    if (selection.startsWith('school:')) {
      const name = selection.slice(7), cluster = Config.data.accommodationClusters[name];
      return cluster ? { name, cluster, school: name } : null;
    }
    if (selection.startsWith('cluster:')) {
      const cluster = selection.slice(8);
      return Config.ACCOMMODATION_CLUSTERS.includes(cluster) ? { name: cluster, cluster, school: '' } : null;
    }
    return null;
  };
  const reportGroups = subject => {
    if (!subject || !subject.cluster) return [];
    return schoolGroups().filter(g => subject.school ? g.subject === subject.school :
      Config.data.accommodationClusters[g.subject] === subject.cluster);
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
      if ((subject.school || selectedGroup) && !enrolled.has(t.tz)) return false;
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
  const reportTable = (model, view, hideEmpty, printing = false) => {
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
    if (view === 'categories') {
      const count = Math.max(0, ...categories.map(c => c.students.length));
      return `<table class="accom-report-table accom-report-categories"><thead><tr><th scope="col">#</th>${categories.map(c =>
        `<th scope="col">${heading(c)}</th>`).join('')}</tr></thead><tbody>${Array.from({ length: count }, (_, i) =>
        `<tr><td class="accom-report-number">${i + 1}</td>${categories.map(c => {
          const item = c.students[i];
          return `<td>${item ? `${person(item.trainee, item.names)} <span class="accom-report-class">${E(Config.classLabel(item.trainee.classKey))}</span>` : ''}</td>`;
        }).join('')}</tr>`).join('')}</tbody></table>`;
    }
    const students = new Map();
    categories.forEach(category => category.students.forEach(item => {
      if (!students.has(item.trainee.tz)) students.set(item.trainee.tz, { trainee: item.trainee, categories: [] });
      students.get(item.trainee.tz).categories.push({ name: category.name, names: item.names });
    }));
    const ordered = [...students.values()].sort((a, b) => Util.ord(a.trainee.gradeKey) - Util.ord(b.trainee.gradeKey) ||
      natural(a.trainee.classKey, b.trainee.classKey) || natural(a.trainee.name, b.trainee.name));
    return `<table class="accom-report-table"><thead><tr><th scope="col">#</th><th scope="col">שם החניך</th><th scope="col">כיתה</th><th scope="col">ההתאמות למבחן</th></tr></thead><tbody>${ordered.map((item, i) =>
      `<tr><td class="accom-report-number">${i + 1}</td><td>${person(item.trainee, [])}</td><td>${E(Config.classLabel(item.trainee.classKey))}</td><td>${item.categories.map(c =>
        `<span class="accom-tag" title="${E([...c.names].join(' · '))}">${E(c.name)}</span>`).join(' ')}</td></tr>`).join('')}</tbody></table>`;
  };
  const unmatchedMarkup = () => {
    const unmatched = Accommodations.matched(Store).unmatched;
    const people = new Set(unmatched.map(row => row.id)).size;
    return people ? `<details class="accom-unmatched"><summary>${people} חניכים מגיליון ההתאמות שאינם במצבת הנוכחית</summary><ul>${unmatched.map(row =>
      `<li><bdi>${E(row.name || row.id)}</bdi> · <bdi>${E(row.id)}</bdi> · ${E(row.type)} · ${E(row.subjects.join(', '))} · ${E(row.source)}</li>`).join('')}</ul></details>` : '';
  };

  window.AccommodationsView = {
    render() {
      const host = $('accommodationsBody');
      if (!host) return;
      const focused = host.contains(document.activeElement) ? document.activeElement : null;
      const searchSelection = focused && focused.id === 'accomSearch' ? [focused.selectionStart, focused.selectionEnd] : null;
      const focusAct = focused && focused.dataset.act, focusValue = focused && focused.dataset.value, focusChange = focused && focused.dataset.chg;
      const report = this.state.accomReport;
      const tabs = `<div class="accom-toolbar" role="tablist" aria-label="תצוגות התאמות">
        <button type="button" class="accom-pill" role="tab" data-act="accomMode" data-value="search" aria-selected="${report.mode === 'search'}" aria-pressed="${report.mode === 'search'}">איתור מידע</button>
        <button type="button" class="accom-pill" role="tab" data-act="accomMode" data-value="report" aria-selected="${report.mode === 'report'}" aria-pressed="${report.mode === 'report'}">דוח היערכות למבחן</button></div>`;
      if (report.mode === 'report') {
        const model = reportModel(this), grade = this.state.filters.grade;
        const subjects = mappedSubjects();
        const classes = Store.classes().filter(key => grade === 'all' || Util.parseClass('', key).gradeKey === grade);
        const groupOptions = model.groups.sort((a, b) => natural(a.name || a.subject, b.name || b.subject));
        host.innerHTML = `<div class="accom-page"><header><h2>התאמות בחינה</h2>${status()}</header>${tabs}
          <div class="accom-filters">
            <label>שכבה<select class="inp" data-chg="accomGrade">${options([['all', 'כל השכבות'], ...Util.GRADE_KEYS.map(g => [g, Util.gl(g)])], grade)}</select></label>
            <label>מקצוע המבחן<select class="inp" data-chg="accomReportSubject">${options([...subjects.map(([name, cluster]) => [`school:${name}`, `${name} (${cluster})`]),
              ...Config.ACCOMMODATION_CLUSTERS.map(c => [`cluster:${c}`, c])], report.subject)}</select></label>
            <label>כיתה / קבוצת לימוד<select class="inp" data-chg="accomReportScope">${options([['all', 'הכל'], ['regular', 'שכבה רגילה (ללא חנ"מ)'],
              ...classes.map(c => [`class:${c}`, Config.classLabel(c)]), ...groupOptions.map(g => [`group:${g.groupId}`, [g.name || g.subject, g.teacher].filter(Boolean).join(' · ')])], report.scope)}</select></label>
            <label class="accom-check"><input type="checkbox" data-chg="accomReportHideEmpty"${report.hideEmpty ? ' checked' : ''}> הסתר קטגוריות ריקות</label>
          </div>
          <p class="accom-report-status">${E(model.statusLine)}</p>
          <div class="accom-report-toolbar">
            <p class="accom-count" role="status">סה"כ נבחנים זכאים: ${model.people} · סה"כ התאמות מוקצות: ${model.assignments}</p>
            <div class="accom-report-switch" role="group" aria-label="תצוגת דוח">
              <button type="button" class="accom-pill" data-act="accomReportView" data-value="students" aria-pressed="${report.view !== 'categories'}">רשימה לפי חניך</button>
              <button type="button" class="accom-pill" data-act="accomReportView" data-value="categories" aria-pressed="${report.view === 'categories'}">טבלה לפי התאמות</button>
            </div>
            <button type="button" class="btn btn-ghost btn-sm accom-report-print-button" data-act="accomPrintReport"${!Accommodations.state.configured || Accommodations.state.loading ? ' disabled' : ''}>הדפסה לרוחב (A4 PDF)</button>
          </div>
          ${model.subject && model.subject.school && !model.groups.length ? '<p class="accom-status">לא נמצאו קבוצות משוב למקצוע זה. יש לבדוק את השיבוץ ואת שם המקצוע.</p>' : ''}
          ${model.people || (report.view === 'categories' && !report.hideEmpty) ? `<div class="accom-report-wrap">${reportTable(model, report.view, report.hideEmpty)}</div>` : '<p class="accom-empty">אין התאמות להצגה בסינון הנוכחי.</p>'}
          ${unmatchedMarkup()}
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
      showPrint(`<h1>כרטיס התאמות · ${E(trainee.name)}</h1><p>${E(Config.classLabel(trainee.classKey))} · עדכון גיליון: ${E(date(Accommodations.state.updatedAt))}</p>${printTable(rows)}`);
    },
    printReport() {
      const model = reportModel(this);
      showPrint(`<h1>דוח היערכות למבחן</h1>${status()}<p>${E(model.statusLine)}</p><p>סה"כ נבחנים זכאים: ${model.people} · סה"כ התאמות מוקצות: ${model.assignments}</p>
        <p>הודפס: ${E(date(new Date().toISOString()))} · עדכון גיליון: ${E(date(Accommodations.state.updatedAt))}</p>${reportTable(model, this.state.accomReport.view, true, true)}`, true);
    },
    reportModel
  };
})();
