(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const subjectTags = row => row.subjects.map(subject =>
    `<span class="accom-tag" title="${E(subject)}">${E(Accommodations.subjectLabel(subject))}</span>`).join(' ');
  const countLabel = count => count === 0 ? 'ללא התאמות' : count === 1 ? 'התאמה אחת' : `${count} התאמות`;
  const highlightName = (name, query) => {
    const raw = String(name ?? '');
    const words = String(query ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return E(raw);
    const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(${words.map(escRe).join('|')})`, 'gi');
    return raw.split(re).map((part, i) => i % 2 === 1 ? `<mark class="accom-hl">${E(part)}</mark>` : E(part)).join('');
  };
  const isNonExam = (subject, configured) => {
    if (typeof AccommodationsEngine !== 'undefined' && typeof AccommodationsEngine.isNonExamSubject === 'function') {
      return AccommodationsEngine.isNonExamSubject(subject, configured);
    }
    const key = String(subject ?? '').trim();
    if (!key) return true;
    if (configured && Object.prototype.hasOwnProperty.call(configured, key) &&
        Config.ACCOMMODATION_CLUSTERS.includes(configured[key])) return false;
    return /חינוך|מפגש בוקר|גוף ונפש|חנג מעשי|פרטני/.test(Util.norm(key));
  };
  const printTable = rows => `<table><thead><tr><th>חניך</th><th>כיתה</th><th>התאמה</th><th>מקצועות / קבוצה</th><th>מקור / אבחון</th></tr></thead><tbody>${rows.map(row =>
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
    return `<p class="accom-status">${synced} <button type="button" class="btn btn-ghost btn-sm" data-act="accomRefresh">רענון התאמות</button></p>
      <p class="accom-status text-xs text-slate-500" style="margin-top:2px;">המצבת והקבוצות מתעדכנות בדף ההתאמות לצוות אוטומטית אחרי ייבוא משו״ב · לשינויים בגיליון ההתאמות השתמשו ברענון הידני.</p>`;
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
  const unmatchedMarkup = () => {
    const unmatched = Accommodations.matched(Store).unmatched;
    const people = new Set(unmatched.map(row => row.id)).size;
    return people ? `<details class="accom-unmatched ui-disclosure"><summary>${people} חניכים מגיליון ההתאמות שאינם במצבת הנוכחית</summary><ul>${unmatched.map(row =>
      `<li><bdi>${E(row.name || row.id)}</bdi> · <bdi>${E(row.id)}</bdi> · ${E(row.type)} · ${E(row.subjects.join(', '))}${row.source ? ` · ${E(row.source)}` : ''}</li>`).join('')}</ul></details>` : '';
  };
  const collectExamSubjects = () => {
    const configured = Config.data.accommodationClusters || {};
    const groupSubjects = Store.groups instanceof Map
      ? [...Store.groups.values()].filter(g => g.inFile && g.subject).map(g => String(g.subject).trim())
      : [];
    const gradeSubjects = typeof Config.getRows === 'function'
      ? Config.getRows('gradesData').map(r => String(r?.subject || '').trim())
      : [];
    return [...new Set([...groupSubjects, ...gradeSubjects, ...Object.keys(configured)].filter(Boolean))]
      .filter(subject => !isNonExam(subject, configured))
      .sort(natural);
  };
  const subjectMappingPanel = (isOpen = false) => {
    const categories = typeof AccommodationsEngine !== 'undefined'
      ? AccommodationsEngine.OFFICIAL_CATEGORIES
      : Config.ACCOMMODATION_CLUSTERS;
    const configured = Config.data.accommodationClusters || {};
    const overrideCount = Object.keys(configured).length;
    const subjects = collectExamSubjects();
    const buckets = new Map([...categories.map(c => [c, []]), ['', []]]);
    for (const subject of subjects) {
      const resolved = Accommodations.resolveAccommodationCluster(subject);
      const target = buckets.has(resolved) ? resolved : '';
      buckets.get(target).push(subject);
    }
    const unassignedCount = buckets.get('').length;
    const selectFor = (subject, current) => `<select class="inp accom-map-select" data-chg="accomClusterSetting" data-subject="${E(subject)}" aria-label="${E(`קטגוריית משרד החינוך עבור ${subject}`)}">
      ${[['', 'לא משויך'], ...categories.map(c => [c, c])].map(([val, lbl]) =>
        `<option value="${E(val)}"${current === val ? ' selected' : ''}>${E(lbl)}</option>`).join('')}</select>`;
    const card = (title, list, currentKey, highlight = false) => `<section class="accom-map-card${highlight ? ' is-unassigned' : ''}">
      <header class="accom-map-card-head">
        <strong>${E(title)}</strong>
        <span class="accom-tag">${list.length}</span>
      </header>
      ${list.length ? `<ul class="accom-map-list">${list.map(subj => {
        const isOverridden = Object.prototype.hasOwnProperty.call(configured, subj);
        return `<li>
          <span class="accom-map-subj">${E(subj)}${isOverridden ? ' <small class="accom-map-manual">(ידני)</small>' : ''}</span>
          ${selectFor(subj, currentKey)}
        </li>`;
      }).join('')}</ul>` : '<p class="accom-map-empty">אין מקצועות בקטגוריה זו.</p>'}
    </section>`;

    return `<details id="accomMappingPanel" class="accom-mapping-panel ui-disclosure"${isOpen ? ' open' : ''}>
      <summary class="accom-mapping-summary">
        <span class="accom-mapping-title">ניהול שיוך מקצועות ל-5 אשכולות משרד החינוך (${subjects.length} מקצועות${unassignedCount ? ` · ${unassignedCount} לא משויכים` : ''}${overrideCount ? ` · ${overrideCount} עריכות ידניות` : ''})</span>
        <span class="accom-mapping-sub">משפיע מיידית על דף ההתאמות לצוות</span>
      </summary>
      <div class="accom-mapping-body">
        <div class="accom-mapping-bar">
          <p>העבירו כל מקצוע מבחן לאחד מ-5 האשכולות הרשמיים. השינוי נשמר בענן ומתעדכן אוטומטית בדף ההתאמות לצוות.</p>
          <button type="button" class="btn btn-ghost btn-sm" data-act="accomClustersReset"${overrideCount ? '' : ' disabled'}>איפוס לברירת מחדל</button>
        </div>
        ${subjects.length ? `<div class="accom-mapping-grid">
          ${categories.map(c => card(c, buckets.get(c), c, false)).join('')}
          ${unassignedCount ? card('לא משויך', buckets.get(''), '', true) : ''}
        </div>` : '<p class="accom-empty">יש לייבא קבוצות לימוד או ציונים מהמשו"ב כדי לנהל את שיוך המקצועות.</p>'}
      </div>
    </details>`;
  };

  window.AccommodationsView = {
    render() {
      const host = $('accommodationsBody');
      if (!host) return;
      const cloud = this.cloudService ? this.cloudService() : CloudSync;
      Accommodations.restore(cloud);
      const focused = host.contains(document.activeElement) ? document.activeElement : null;
      const mappingOpen = !!$('accomMappingPanel')?.open;
      const searchSelection = focused && focused.id === 'accomSearch' ? [focused.selectionStart, focused.selectionEnd] : null;
      const focusAct = focused && focused.dataset.act, focusValue = focused && focused.dataset.value, focusChange = focused && focused.dataset.chg;
      const st = this.state.accommodations;
      const sourceOpen = !!st.sourceOpen;
      const isAdmin = !!(cloud && typeof cloud.isAdmin === 'function' && cloud.isAdmin());
      const sheetSettings = cloud && typeof cloud.accommodationsSheetSettings === 'function'
        ? cloud.accommodationsSheetSettings()
        : { id: '', sheetName: '' };
      const sheetUrl = sheetSettings.id ? `https://docs.google.com/spreadsheets/d/${sheetSettings.id}/edit` : '';
      const sourcePanelHtml = sourceOpen ? `<section id="accomSourcePanel" class="card p-4 accom-source-panel" aria-label="מקור גיליון ההתאמות">
        ${isAdmin ? `<div class="accom-source-grid">
          <label class="flex flex-col gap-1 text-xs" for="cloudAccommodationsSheet">קישור או מזהה של גיליון Google Sheets
            <input id="cloudAccommodationsSheet" class="inp" dir="ltr" autocomplete="off" value="${E(sheetSettings.id)}"></label>
          <label class="flex flex-col gap-1 text-xs" for="cloudAccommodationsTab">שם הלשונית בגיליון
            <input id="cloudAccommodationsTab" class="inp" autocomplete="off" value="${E(sheetSettings.sheetName)}"></label>
          <div class="accom-source-actions">
            <button type="button" class="btn btn-primary btn-sm" data-act="cloudAccommodationsSave">שמירת גיליון</button>
            ${sheetUrl ? `<a href="${E(sheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">פתח בגוגל שיטס ↗</a>` : ''}
          </div>
        </div>
        <p id="cloudAccommodationsStatus" class="text-xs text-slate-500 mt-2" role="status"></p>`
        : `<div class="accom-source-readonly">
          <span>${sheetUrl ? `מקור ההתאמות מחובר (${E(sheetSettings.sheetName || 'גיליון ראשי')}).` : 'גיליון ההתאמות מוגדר על ידי מנהל המערכת.'}</span>
          ${sheetUrl ? `<a href="${E(sheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">פתח בגוגל שיטס ↗</a>` : ''}
        </div>`}
      </section>` : '';
      host.innerHTML = `<div class="accom-page">
        <header class="accom-head-bar">
          <div class="accom-head-main">
            <h2>התאמות בחינה</h2>
            ${status()}
          </div>
          <div class="accom-head-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-act="accomToggleSource" aria-expanded="${String(sourceOpen)}" aria-controls="accomSourcePanel">מקור הגיליון</button>
            <a href="accommodations.html" target="_blank" rel="noopener" class="btn btn-primary btn-sm accom-staff-link">דף ההתאמות לצוות ↗</a>
            <button type="button" class="btn btn-ghost btn-sm" data-act="accomCopyPortalLink">העתק קישור לצוות</button>
          </div>
        </header>
        ${sourcePanelHtml}
        <section class="accom-search-card" aria-label="איתור חניך מוגן">
          <div class="accom-search">
            <div class="accom-search-input">
              <span class="accom-search-icon" aria-hidden="true">🔍</span>
              <input id="accomSearch" class="inp" type="search" value="${E(st.query)}" placeholder="הקלד שם חניך או ת.ז לחיפוש מהיר..." autocomplete="off" role="combobox" aria-label="חיפוש חניך לפי שם או ת.ז" aria-autocomplete="list" aria-expanded="false" aria-controls="accomSearchResults">
              <button type="button" class="accom-search-clear" data-act="accomSearchClear" aria-label="ניקוי החיפוש"${st.query ? '' : ' hidden'}>×</button>
            </div>
            <div id="accomResults"></div>
          </div>
        </section>
        ${subjectMappingPanel(mappingOpen)}
        ${unmatchedMarkup()}
      </div>`;
      this.renderAccommodationsResults();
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
      const qDigits = Accommodations.idKey(st.query);
      const matches = query && st.open ? [...Store.trainees.values()].filter(t => t.inRoster === true && (
        (qDigits && qDigits.length >= 3 && Accommodations.idKey(t.tz).includes(qDigits)) ||
        query.split(/\s+/).every(word => Util.norm(t.name).toLocaleLowerCase().includes(word))
      )).sort((a, b) => natural(a.name, b.name) || natural(a.classKey, b.classKey)) : [];
      const counts = new Map();
      if (matches.length) Accommodations.matched(Store).matched.forEach(row =>
        counts.set(row.trainee.tz, (counts.get(row.trainee.tz) || 0) + 1));
      const open = !!query && st.open;
      input.setAttribute('aria-expanded', String(open && matches.length > 0));
      if (open && matches[st.active]) input.setAttribute('aria-activedescendant', `accom-option-${st.active}`);
      else input.removeAttribute('aria-activedescendant');
      const clear = document.querySelector('[data-act="accomSearchClear"]');
      if (clear) clear.hidden = !st.query;
      host.innerHTML = `${open ? (matches.length ? `<ul id="accomSearchResults" class="accom-search-results" role="listbox" aria-label="תוצאות חיפוש חניכים">
        <li class="accom-suggest-head" role="presentation">בחרו חניך/ה (${matches.length} תוצאות)</li>
        ${matches.slice(0, 25).map((t, i) => {
          const cnt = counts.get(t.tz) || 0;
          return `<li id="accom-option-${i}" role="option" aria-selected="${i === st.active}" data-act="accomSearchPick" data-tz="${E(t.tz)}">
            <span class="accom-opt-main"><strong>${highlightName(t.name, st.query)}</strong><span class="accom-opt-cls">${E(Config.classLabel(t.classKey))}</span></span>
            <span class="accom-opt-side"><span class="accom-tag${cnt ? ' is-has' : ' is-none'}">${E(countLabel(cnt))}</span><span class="accom-opt-chev" aria-hidden="true">‹</span></span>
          </li>`;
        }).join('')}</ul>` : '<p class="accom-empty" role="status">לא נמצאו חניכים בשם זה.</p>') : ''}
        ${selected && selected.inRoster === true ? `<section class="accom-search-selected"><div class="accom-search-heading"><strong>${E(selected.name)} · ${E(Config.classLabel(selected.classKey))}</strong><button type="button" class="accom-link" data-act="openProfile" data-section="accommodations" data-tz="${E(selected.tz)}">פתח תיק חניך</button></div>${AccommodationsView.profileMarkup(selected)}</section>` : ''}`;
    },
    toggleSource() {
      this.state.accommodations.sourceOpen = !this.state.accommodations.sourceOpen;
      AccommodationsView.render.call(this);
      const cloud = this.cloudService ? this.cloudService() : CloudSync;
      const input = $('cloudAccommodationsSheet'), tab = $('cloudAccommodationsTab');
      if (this.state.accommodations.sourceOpen && input && cloud && cloud.isAdmin && cloud.isAdmin() && cloud.getAccommodationsSheetSettings) {
        const identity = cloud.identity();
        cloud.getAccommodationsSheetSettings().then(settings => {
          if (input === $('cloudAccommodationsSheet') && identity === cloud.identity()) {
            input.value = settings.id || '';
            if (tab) tab.value = settings.sheetName || '';
          }
        }).catch(err => {
          const stEl = $('cloudAccommodationsStatus');
          if (stEl) stEl.textContent = `טעינת ההגדרה נכשלה: ${err.message}`;
        });
      }
    },
    async cloudAccommodationsSave(el) {
      const input = $('cloudAccommodationsSheet'), tab = $('cloudAccommodationsTab');
      const statusEl = $('cloudAccommodationsStatus');
      const cloud = this.cloudService ? this.cloudService() : CloudSync;
      if (!input || input.disabled || !cloud) return;
      try {
        input.disabled = true;
        if (tab) tab.disabled = true;
        input.value = await cloud.setAccommodationsSheetId(input.value, tab ? tab.value : undefined);
        if (tab) tab.value = cloud.accommodationsSheetSettings().sheetName;
        Accommodations.settingsChanged(cloud);
        if (statusEl) statusEl.textContent = 'ההגדרה נשמרה';
        if (el && typeof UiMicro !== 'undefined') UiMicro.flashSent(el, 'נשמר ✓');
      } catch (error) {
        if (statusEl) statusEl.textContent = `שמירת ההגדרה נכשלה: ${error.message}`;
      } finally {
        input.disabled = false;
        if (tab) tab.disabled = false;
      }
    },
    profileMarkup(trainee) {
      const rows = Accommodations.forTrainee(trainee.tz), tags = [...new Set(rows.flatMap(row => row.tags))];
      return `<div class="accom-profile">${status()}<div class="accom-profile-head"><strong>${E(countLabel(rows.length))}</strong> ${tags.map(tag => `<span class="accom-tag">${E(tag)}</span>`).join(' ')}
        <button type="button" class="btn btn-ghost btn-sm" data-act="accomPrintProfile" data-tz="${E(trainee.tz)}">הדפסת כרטיס התאמות</button></div>
        ${rows.length ? `<table class="accom-profile-table"><thead><tr><th>התאמה מאושרת</th><th>מקצועות / אשכול</th><th>מקור / אבחון</th></tr></thead><tbody>${rows.map(row =>
          `<tr><td><strong>${E(row.type)}</strong></td><td>${subjectTags(row)}</td><td>${E(row.source || '—')}</td></tr>`).join('')}</tbody></table>` :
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
    reportModel
  };
})();
