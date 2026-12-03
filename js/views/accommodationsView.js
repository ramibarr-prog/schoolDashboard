(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const options = (values, selected) => values.map(([value, label]) =>
    `<option value="${E(value)}"${value === selected ? ' selected' : ''}>${E(label)}</option>`).join('');
  const subjectTags = row => row.subjects.map(subject =>
    `<span class="accom-tag" title="${E(subject)}">${E(Accommodations.subjectLabel(subject))}</span>`).join(' ');
  const rowsFor = app => {
    const state = app.state.accommodations, grade = app.state.filters.grade;
    return Accommodations.matched(Store).matched.filter(row => {
      const t = row.trainee;
      if (grade !== 'all' && t.gradeKey !== grade) return false;
      if (state.classes !== null && !state.classes.includes(t.classKey)) return false;
      if (state.types !== null && !state.types.includes(row.type)) return false;
      if (state.source !== 'all' && !row.tags.includes(state.source)) return false;
      if (state.group !== 'all') {
        const group = Store.groups.get(state.group);
        if (!group || !group.inFile || !group.members.has(t.tz)) return false;
      }
      if (state.subject !== 'all') {
        const wanted = Util.norm(state.subject);
        const direct = row.subjects.some(subject => {
          const value = Util.norm(subject);
          return value === wanted || value.startsWith(wanted + ':');
        });
        if (!direct && !(state.includeAll && wanted !== 'כל המקצועות' && row.appliesToAllSubjects)) return false;
      }
      if (state.query && !app.matchTrainee(t, state.query)) return false;
      return true;
    }).sort((a, b) => Util.ord(a.trainee.gradeKey) - Util.ord(b.trainee.gradeKey) ||
      natural(a.trainee.classKey, b.trainee.classKey) || natural(a.trainee.name, b.trainee.name) || natural(a.type, b.type));
  };
  const table = rows => `<table class="grid w-full accom-table"><thead><tr><th>חניך</th><th>כיתת אם</th><th>התאמה</th><th>מקצועות / קבוצה</th><th>מקור / סיבה</th></tr></thead><tbody>${rows.map(row =>
    `<tr><td><button type="button" class="accom-name" data-act="openProfile" data-section="accommodations" data-tz="${E(row.trainee.tz)}">${E(row.trainee.name)}</button></td><td>${E(Config.classLabel(row.trainee.classKey))}</td><td><strong>${E(row.type)}</strong></td><td>${subjectTags(row)}</td><td>${E(row.source || '—')}</td></tr>`).join('')}</tbody></table>`;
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
  const reportSubject = app => {
    const selection = app.state.accomReport.subject;
    if (selection.startsWith('school:')) {
      const name = selection.slice(7), cluster = Config.data.accommodationClusters[name];
      return cluster ? { name, cluster, school: name } : null;
    }
    if (selection.startsWith('cluster:')) {
      const cluster = selection.slice(8);
      return Config.ACCOMMODATION_CLUSTERS.includes(cluster) ? { name: cluster, cluster, school: '' } : null;
    }
    return selection === 'global' ? { name: 'כל המקצועות', cluster: '', school: '' } : null;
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
      const focusAct = focused && focused.dataset.act, focusValue = focused && focused.dataset.value, focusChange = focused && focused.dataset.chg;
      const report = this.state.accomReport;
      const tabs = `<div class="accom-toolbar" role="tablist" aria-label="תצוגות התאמות">
        <button type="button" class="accom-pill" role="tab" data-act="accomMode" data-value="search" aria-selected="${report.mode === 'search'}" aria-pressed="${report.mode === 'search'}">איתור מידע</button>
        <button type="button" class="accom-pill" role="tab" data-act="accomMode" data-value="report" aria-selected="${report.mode === 'report'}" aria-pressed="${report.mode === 'report'}">דוח היערכות למבחן</button></div>`;
      if (report.mode === 'report') {
        const model = reportModel(this), grade = this.state.filters.grade;
        const subjects = Object.entries(Config.data.accommodationClusters).sort((a, b) => natural(a[0], b[0]));
        const classes = Store.classes().filter(key => grade === 'all' || Util.parseClass('', key).gradeKey === grade);
        const groupOptions = model.groups.sort((a, b) => natural(a.name || a.subject, b.name || b.subject));
        host.innerHTML = `<div class="accom-page"><header><h2>התאמות בחינה</h2>${status()}</header>${tabs}
          <div class="accom-filters">
            <label>שכבה<select class="inp" data-chg="accomGrade">${options([['all', 'כל השכבות'], ...Util.GRADE_KEYS.map(g => [g, Util.gl(g)])], grade)}</select></label>
            <label>מקצוע המבחן<select class="inp" data-chg="accomReportSubject">${options([['global', 'כל המקצועות'], ...Config.ACCOMMODATION_CLUSTERS.map(c => [`cluster:${c}`, c]),
              ...subjects.map(([name, cluster]) => [`school:${name}`, `${name} (${cluster})`])], report.subject)}</select></label>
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
      const st = this.state.accommodations, grade = this.state.filters.grade;
      const classes = Store.classes().filter(key => grade === 'all' || Util.parseClass('', key).gradeKey === grade);
      const data = Accommodations.state.rows;
      const types = [...new Set(data.map(row => row.type).filter(Boolean))].sort(natural);
      const subjects = [...new Set(['כל המקצועות', 'אנגלית', 'עברית', 'מתמטיקה', 'רבי מלל', 'דלי מלל', ...data.flatMap(row => row.subjects)])].sort(natural);
      const groups = [...Store.groups.values()].filter(g => g.inFile).sort((a, b) => natural(a.name || a.subject, b.name || b.subject));
      const pill = (act, key, label, active) => `<button type="button" class="accom-pill" data-act="${act}" data-value="${E(key)}" aria-pressed="${active}">${E(label)}</button>`;
      host.innerHTML = `<div class="accom-page">
        <header><h2>התאמות בחינה</h2>${status()}</header>${tabs}
        <div class="accom-filters">
          <label>שכבה<select class="inp" data-chg="accomGrade">${options([['all', 'כל השכבות'], ...Util.GRADE_KEYS.map(g => [g, Util.gl(g)])], grade)}</select></label>
          <label>מקצוע / אשכול<select class="inp" data-chg="accomSubject">${options([['all', 'כל המקצועות והאשכולות'], ...subjects.map(s => [s, Accommodations.subjectLabel(s)])], st.subject)}</select></label>
          <label>מקור / סיבה<select class="inp" data-chg="accomSource">${options([['all', 'הכל'], ['חנ"מ', 'חנ"מ'], ['מל"ל', 'מל"ל'], ['עולים', 'עולים'], ['מב"ר', 'מב"ר']], st.source)}</select></label>
          <label>קבוצת לימוד / מורה<select class="inp" data-chg="accomGroup">${options([['all', 'כל הקבוצות'], ...groups.map(g => [String(g.groupId), [g.name || g.subject, g.teacher].filter(Boolean).join(' · ')])], st.group)}</select></label>
          <label>חיפוש לפי שם או ת.ז<input id="accomSearch" class="inp" type="search" value="${E(st.query)}"></label>
          <label class="accom-check"><input type="checkbox" data-chg="accomIncludeAll"${st.includeAll ? ' checked' : ''}> כלול "כל המקצועות"</label>
        </div>
        <div class="accom-filter-row"><strong>כיתות אם</strong>
          <button type="button" class="accom-link" data-act="accomClassesAll">בחר הכל</button>
          <button type="button" class="accom-link" data-act="accomClassesNone">נקה</button>
          <button type="button" class="accom-link" data-act="accomRegular">שכבה רגילה (ללא חנ"מ)</button>
          <div class="accom-pills">${classes.map(c => pill('accomClass', c, Config.classLabel(c), st.classes === null || st.classes.includes(c))).join('') || '<span>אין כיתות במצבת</span>'}</div>
        </div>
        <div class="accom-filter-row"><strong>סוג התאמה</strong>
          <button type="button" class="accom-link" data-act="accomTypesAll">בחר הכל</button>
          <button type="button" class="accom-link" data-act="accomTypesNone">נקה</button>
          <div class="accom-pills">${types.map(t => pill('accomType', t, t, st.types === null || st.types.includes(t))).join('') || '<span>אין סוגי התאמות</span>'}</div>
        </div>
        <div class="accom-toolbar">
          <button type="button" class="accom-pill" data-act="accomView" data-value="list" aria-pressed="${st.view === 'list'}">רשימת פילוח</button>
          <button type="button" class="accom-pill" data-act="accomView" data-value="board" aria-pressed="${st.view === 'board'}">לוח לפי התאמות</button>
          <button type="button" class="accom-link" data-act="accomClear">נקה סינון</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="accomPrintList">הדפסת רשימה (PDF)</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="accomCsv">ייצוא CSV</button>
        </div>
        <div id="accomResults"></div><div id="accomUnmatched"></div>
      </div>`;
      this.renderAccommodationsResults();
      }
      if (focused && (focusAct || focusChange)) {
        const next = [...host.querySelectorAll('[data-act], [data-chg]')].find(el =>
          focusAct ? el.dataset.act === focusAct && el.dataset.value === focusValue : el.dataset.chg === focusChange);
        if (next) next.focus({ preventScroll: true });
      }
    },
    renderResults() {
      const host = $('accomResults'), unmatchedHost = $('accomUnmatched');
      if (!host || !unmatchedHost) return;
      const rows = rowsFor(this), st = this.state.accommodations;
      const count = new Set(rows.map(row => row.trainee.tz)).size;
      let content = '<p class="accom-empty">אין התאמות להצגה בסינון הנוכחי.</p>';
      if (rows.length && st.view === 'list') content = `<div class="tbl-wrap">${table(rows)}</div>`;
      if (rows.length && st.view === 'board') {
        const types = [...new Set(rows.map(row => row.type))];
        content = `<div class="accom-board">${types.map(type => `<section><h3>${E(type)}</h3><ul>${rows.filter(row => row.type === type).map(row =>
          `<li><button type="button" class="accom-name" data-act="openProfile" data-section="accommodations" data-tz="${E(row.trainee.tz)}">${E(row.trainee.name)}</button> · ${E(Config.classLabel(row.trainee.classKey))}<div>${subjectTags(row)}</div></li>`).join('')}</ul></section>`).join('')}</div>`;
      }
      host.innerHTML = `<p class="accom-count" role="status">${count} חניכים • ${rows.length} רשומות</p>${content}`;
      unmatchedHost.innerHTML = unmatchedMarkup();
    },
    profileMarkup(trainee) {
      const rows = Accommodations.forTrainee(trainee.tz), tags = [...new Set(rows.flatMap(row => row.tags))];
      return `<div class="accom-profile">${status()}${rows.length ? `<div class="accom-profile-head"><strong>סה"כ ${rows.length} התאמות מאושרות</strong> ${tags.map(tag => `<span class="accom-tag">${E(tag)}</span>`).join(' ')}
        <button type="button" class="btn btn-ghost btn-sm" data-act="accomPrintProfile" data-tz="${E(trainee.tz)}">הדפסת כרטיס התאמות</button></div>
        <ul>${rows.map(row => `<li><strong>${E(row.type)}</strong><div>${subjectTags(row)}</div>${row.source ? `<small>${E(row.source)}</small>` : ''}</li>`).join('')}</ul>` :
        '<p class="accom-empty">אין התאמות רשומות לחניך בגיליון הזמין.</p>'}</div>`;
    },
    updateSelection(key, value, allValues) {
      const state = this.state.accommodations;
      const selected = state[key] === null ? allValues.slice() : state[key].slice();
      state[key] = selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value];
      this.renderAccommodations();
    },
    printList() {
      const st = this.state.accommodations, rows = rowsFor(this);
      const filters = [`שכבה: ${this.state.filters.grade === 'all' ? 'הכל' : Util.gl(this.state.filters.grade)}`,
        `כיתות: ${st.classes === null ? 'הכל' : st.classes.map(c => Config.classLabel(c)).join(', ') || 'ללא בחירה'}`,
        `התאמות: ${st.types === null ? 'הכל' : st.types.join(', ') || 'ללא בחירה'}`,
        `מקצוע: ${st.subject === 'all' ? 'הכל' : st.subject}`, `כלול כל המקצועות: ${st.includeAll ? 'כן' : 'לא'}`,
        `מקור: ${st.source === 'all' ? 'הכל' : st.source}`,
        `קבוצה: ${st.group === 'all' ? 'הכל' : (Store.groups.get(st.group)?.name || st.group)}`,
        `חיפוש: ${st.query || 'ללא'}`].join(' · ');
      showPrint(`<h1>רשימת התאמות בחינה</h1><p>${E(filters)}</p><p>הודפס: ${E(date(new Date().toISOString()))} · עדכון גיליון: ${E(date(Accommodations.state.updatedAt))}</p>${printTable(rows)}`);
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
    csv() {
      const cell = value => {
        let s = String(value ?? '');
        if (/^[\s]*[=+\-@\t\r]/.test(s)) s = "'" + s;
        return `"${s.replace(/"/g, '""')}"`;
      };
      const data = [['חניך', 'ת.ז', 'כיתת אם', 'התאמה', 'מקצועות / קבוצה', 'מקור / סיבה'],
        ...rowsFor(this).map(row => [row.trainee.name, row.trainee.tz, Config.classLabel(row.trainee.classKey), row.type, row.subjects.join(', '), row.source])];
      const blob = new Blob(['\ufeff' + data.map(row => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = 'accommodations.csv'; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    rowsFor, reportModel
  };
})();
